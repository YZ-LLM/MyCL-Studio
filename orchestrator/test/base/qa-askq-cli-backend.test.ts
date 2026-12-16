// qa-askq-cli-backend — Faz 1/2/9 CLI backend (cli-session mock'lu, interaktif).

import { describe, expect, it, vi, beforeEach } from "vitest";
import type { MyclConfig } from "../../src/config.js";
import type { State } from "../../src/types.js";
import type { QaAskqRunOpts } from "../../src/base/qa-askq-controller.js";

const sessionMock = vi.fn();
vi.mock("../../src/cli-session.js", () => ({
  runClaudeCliSession: (...a: unknown[]) => sessionMock(...a),
}));
let claudeAvail = true;
vi.mock("../../src/codegen/cli-backend.js", () => ({
  isClaudeAvailable: () => claudeAvail,
}));
let lastAskqId: string | null = null;
let lastAskqOpts: { options: string[]; allow_other: boolean } | null = null;
let onAskqEmitted: (() => void) | null = null;
// Prompt 260: sırayla açılan soruların kuyruğu (onay → "Ne değişsin?" → onay); yarışsız beklemek için.
interface EmittedAskq {
  id: string;
  question: string;
  options: string[];
  allow_other: boolean;
  approval_document?: { title: string; text: string; revise_option: string };
}
const emittedAskqs: EmittedAskq[] = [];
let askqWaiter: (() => void) | null = null;
vi.mock("../../src/ipc.js", () => ({
  emitAskq: vi.fn((o: EmittedAskq) => {
    lastAskqId = o.id;
    lastAskqOpts = { options: o.options, allow_other: o.allow_other };
    emittedAskqs.push(o);
    askqWaiter?.();
    onAskqEmitted?.();
  }),
  emitChatMessage: vi.fn(),
  emitClaudeStream: vi.fn(),
  emitError: vi.fn(),
}));
vi.mock("../../src/translator.js", () => ({
  translate: vi.fn(async (_c: unknown, text: string) => ({ text })),
}));
vi.mock("../../src/i18n.js", () => ({
  localizeOptionLabels: (en: string[]) => en,
  t: () => "",
}));
vi.mock("../../src/history-loader.js", () => ({ appendHistory: vi.fn(async () => {}) }));
vi.mock("../../src/logger.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  CliQaAskqBackend,
  createQaAskqBackend,
} from "../../src/base/qa-askq-cli-backend.js";
import { setAutoAnswerSuggested } from "../../src/auto-answer.js";
import { QaAskqBaseController } from "../../src/base/qa-askq-controller.js";
import { approvalCaller, REVISE_QUESTION_TR, stashReviseNotes } from "../../src/revise-notes.js";

/** Sıradaki açılan soruyu bekle (kuyruktan; soru cevaptan önce açılmış olsa da kaçmaz). */
async function nextAskq(): Promise<EmittedAskq> {
  while (emittedAskqs.length === 0) await new Promise<void>((r) => (askqWaiter = r));
  askqWaiter = null;
  return emittedAskqs.shift()!;
}

/** Sıradaki soruyu bekle ve cevapla; cevaplanan soruyu döndür. */
async function answerNext(
  backend: { submitAskqAnswer: (id: string, tr: string) => void },
  answer: string,
): Promise<EmittedAskq> {
  const q = await nextAskq();
  backend.submitAskqAnswer(q.id, answer);
  return q;
}

function ok(text: string) {
  return { ok: true, text, toolUses: [], turns: 1 };
}

function makeOpts(tag = "phase-2"): QaAskqRunOpts {
  const config = {
    selected_models: { translator: "m", main: "m" },
    api_keys: { translator: "k", main: "k" },
    claude_code_flags: { effort: "high", betas: [] },
    agent_backends: { orchestrator: "api", translator: "api", main: "cli" },
  } as unknown as MyclConfig;
  const state = { project_root: "/tmp/x" } as unknown as State;
  return {
    tag,
    state,
    config,
    systemPrompt: "SYS",
    modelId: "m",
    apiKey: "k",
    initialUserMessage: "Begin.",
    tools: [
      { name: "ask_clarifying", description: "c", input_schema: { type: "object" } },
      { name: "complete_audit", description: "a", input_schema: { type: "object" } },
      { name: "abandon_iteration", description: "ab", input_schema: { type: "object" } },
    ],
    askq: {
      approval_tool_name: "complete_audit",
      clarifying_tool_name: "ask_clarifying",
      abandon_tool_name: "abandon_iteration",
      approval_summary_field: "summary",
      max_questions: 6,
    } as unknown as QaAskqRunOpts["askq"],
  };
}

async function answerOnce(
  backend: { submitAskqAnswer: (id: string, tr: string) => void },
  answer: string,
): Promise<void> {
  const emitted = new Promise<void>((r) => (onAskqEmitted = r));
  await emitted;
  onAskqEmitted = null;
  backend.submitAskqAnswer(lastAskqId!, answer);
}

beforeEach(() => {
  sessionMock.mockReset();
  claudeAvail = true;
  lastAskqId = null;
  lastAskqOpts = null;
  onAskqEmitted = null;
  emittedAskqs.length = 0;
  askqWaiter = null;
  setAutoAnswerSuggested(false); // testler arası sızıntı olmasın
});

describe("CliQaAskqBackend.run", () => {
  it("clarifying → cevap → approval → Approve → approved (approvalInput)", async () => {
    sessionMock
      .mockResolvedValueOnce(ok(`{"kind":"askq","question":"hangi db?","options":["Postgres","MySQL"]}`))
      .mockResolvedValueOnce(ok(`{"kind":"approval","summary":"audit done","score":9}`));
    const backend = new CliQaAskqBackend(makeOpts());
    const p = backend.run();
    await answerOnce(backend, "Postgres"); // clarifying cevabı
    // clarifying askq allow_other=true olmalı
    expect(lastAskqOpts?.allow_other).toBe(true);
    await answerOnce(backend, "Approve"); // approval
    const out = (await p) as { kind: string; approvalInput: Record<string, unknown> };
    expect(out.kind).toBe("approved");
    expect(out.approvalInput).toEqual({ summary: "audit done", score: 9 });
    // clarifying cevabı (Postgres, EN) resume userMessage olarak gitti
    expect(sessionMock.mock.calls[1][0].resume).toBe(true);
    expect(sessionMock.mock.calls[1][0].userMessage).toBe("Postgres");
  });

  it("abandon bloğu → abandoned (askq açılmaz)", async () => {
    sessionMock.mockResolvedValueOnce(ok(`{"kind":"abandon","reason":"scope creep","concerns":["x"]}`));
    const out = (await new CliQaAskqBackend(makeOpts()).run()) as {
      kind: string;
      abandonInput: Record<string, unknown>;
    };
    expect(out.kind).toBe("abandoned");
    expect(out.abandonInput).toEqual({ reason: "scope creep", concerns: ["x"] });
  });

  it("approval → Cancel → cancelled", async () => {
    sessionMock.mockResolvedValueOnce(ok(`{"kind":"approval","summary":"s"}`));
    const backend = new CliQaAskqBackend(makeOpts());
    const p = backend.run();
    await answerOnce(backend, "Cancel");
    expect(((await p) as { kind: string }).kind).toBe("cancelled");
  });

  it("approval → Revise (notsuz) → 'Ne değişsin?' → not ajana aynen → approval → Approve → approved", async () => {
    sessionMock
      .mockResolvedValueOnce(ok(`{"kind":"approval","summary":"v1"}`))
      .mockResolvedValueOnce(ok(`{"kind":"approval","summary":"v2"}`));
    const backend = new CliQaAskqBackend(makeOpts());
    const p = backend.run();
    const approval1 = await answerNext(backend, "Revise");
    // A: Faz 1/2'de belge = soruda gösterilen özet.
    expect(approval1.approval_document).toEqual({ title: "Faz 2 özeti", text: "v1", revise_option: "Revise" });
    // E: not gelmedi → serbest metinli "Ne değişsin?" (seçeneksiz); boş cevap soruyu yineler.
    const what1 = await answerNext(backend, "   ");
    expect(what1.question).toBe(REVISE_QUESTION_TR);
    expect(what1.options).toEqual([]);
    expect(what1.allow_other).toBe(true);
    const what2 = await answerNext(backend, "Kapsamı yalnız giriş sayfası yap");
    expect(what2.question).toBe(REVISE_QUESTION_TR);
    await answerNext(backend, "Approve");
    const out = (await p) as { kind: string; approvalInput: Record<string, unknown> };
    expect(out.kind).toBe("approved");
    expect(out.approvalInput).toEqual({ summary: "v2" });
    // E sorusu ajan turu harcamadı: iki oturum turu.
    expect(sessionMock).toHaveBeenCalledTimes(2);
    const reviseMsg = String(sessionMock.mock.calls[1][0].userMessage);
    expect(reviseMsg).toContain("Kapsamı yalnız giriş sayfası yap");
    expect(reviseMsg).toContain("General note (no quote)");
    expect(reviseMsg).not.toContain("The user requested a revision. Write an updated");
  });

  it("approval → Revise notlarla → soru sorulmadan notlar sırayla ajana", async () => {
    sessionMock
      .mockResolvedValueOnce(ok(`{"kind":"approval","summary":"v1"}`))
      .mockResolvedValueOnce(ok(`{"kind":"approval","summary":"v2"}`));
    const backend = new CliQaAskqBackend(makeOpts());
    const p = backend.run();
    const approval1 = await nextAskq();
    stashReviseNotes(approval1.id, [{ quote: "v1", note: "birinci" }, { note: "ikinci" }]);
    backend.submitAskqAnswer(approval1.id, "Revise");
    const next = await answerNext(backend, "Approve");
    expect(next.question).not.toBe(REVISE_QUESTION_TR);
    expect(((await p) as { kind: string }).kind).toBe("approved");
    const reviseMsg = String(sessionMock.mock.calls[1][0].userMessage);
    expect(reviseMsg.indexOf("birinci")).toBeLessThan(reviseMsg.indexOf("ikinci"));
  });

  it("CLI turu ok:false → failed", async () => {
    sessionMock.mockResolvedValueOnce({ ok: false, text: "", toolUses: [], turns: 0, error: "x" });
    expect(((await new CliQaAskqBackend(makeOpts()).run()) as { kind: string }).kind).toBe("failed");
  });

  it("blok yok → nudge → sonra approval", async () => {
    sessionMock
      .mockResolvedValueOnce(ok(`düz metin, json yok`))
      .mockResolvedValueOnce(ok(`{"kind":"approval","summary":"s"}`));
    const backend = new CliQaAskqBackend(makeOpts());
    const p = backend.run();
    await answerOnce(backend, "Approve");
    expect(((await p) as { kind: string }).kind).toBe("approved");
    expect(String(sessionMock.mock.calls[1][0].userMessage)).toContain("JSON");
  });
});

describe("CliQaAskqBackend oto-cevap (saha 3/5)", () => {
  // YZLLM 2026-06-15: oto-cevap ON iken NETLEŞTİRME + ONAY otomatik (pipeline kendiliğinden
  // akar). Öneri varsa öneriyle, yoksa ilk seçenekle. Onay askq'larında ilk seçenek "Onayla".
  // YZLLM 2026-06-17: Faz 1/2 (niyet/precision) NETLEŞTİRME oto-cevaplanmaz (kullanıcı tercihi);
  // aşağıdaki iki mekanizma testi Faz 9 (risk) kullanır — orada netleştirme oto-cevabı KORUNUR.
  it("ON + öneri var → netleştirme + onay otomatik yanıtlanır (Faz 9; manuel cevap gerekmez)", async () => {
    setAutoAnswerSuggested(true);
    try {
      sessionMock
        .mockResolvedValueOnce(
          ok(`{"kind":"askq","question":"hangi db?","options":["Postgres","MySQL"],"suggested_answer":"MySQL"}`),
        )
        .mockResolvedValueOnce(ok(`{"kind":"approval","summary":"done"}`));
      const backend = new CliQaAskqBackend(makeOpts("phase-9"));
      // Netleştirme (öneri "MySQL") + onay OTOMATİK → hiç manuel cevap verilmeden tamamlanır.
      const r = (await backend.run()) as { kind: string };
      expect(r.kind).toBe("approved");
      // Önerilen cevap ("MySQL") resume userMessage olarak gitti (kullanıcı sorulmadan).
      expect(sessionMock.mock.calls[1][0].userMessage).toBe("MySQL");
    } finally {
      setAutoAnswerSuggested(false);
    }
  });

  it("ON ama öneri YOK → ilk seçenekle otomatik yanıtlanır (Faz 9; askıda kalmaz)", async () => {
    setAutoAnswerSuggested(true);
    try {
      sessionMock
        .mockResolvedValueOnce(ok(`{"kind":"askq","question":"q?","options":["A","B"]}`))
        .mockResolvedValueOnce(ok(`{"kind":"approval","summary":"s"}`));
      const backend = new CliQaAskqBackend(makeOpts("phase-9"));
      // Öneri yok → ilk seçenek ("A") otomatik; onay da otomatik → manuel cevap gerekmez.
      const r = (await backend.run()) as { kind: string };
      expect(r.kind).toBe("approved");
      expect(sessionMock.mock.calls[1][0].userMessage).toBe("A");
    } finally {
      setAutoAnswerSuggested(false);
    }
  });

  // YZLLM 2026-06-17: ÖNEMLİ kullanıcı-tercihi (Faz 1/2 niyet/precision NETLEŞTİRME —
  // "notlar nereye kaydedilsin" gibi mimari/ürün kararı) oto-cevapla GEÇİLMEZ; kullanıcı seçer.
  // Onay ise oto-cevaplanır (pipeline akıcı kalır).
  it("ON ama Faz 2 NETLEŞTİRME → oto-cevap ATLANIR, askq kullanıcıya sorulur", async () => {
    setAutoAnswerSuggested(true);
    try {
      sessionMock
        .mockResolvedValueOnce(
          ok(`{"kind":"askq","question":"notlar nereye?","options":["localStorage","backend"],"suggested_answer":"localStorage"}`),
        )
        .mockResolvedValueOnce(ok(`{"kind":"approval","summary":"done"}`));
      const backend = new CliQaAskqBackend(makeOpts("phase-2"));
      const runP = backend.run();
      // Faz 2 netleştirme → oto-cevap ATLANIR → askq emit edilir → manuel cevap gerekir.
      await answerOnce(backend, "backend");
      const r = (await runP) as { kind: string };
      expect(r.kind).toBe("approved");
      // Önerilen "localStorage" DEĞİL, kullanıcının manuel "backend" cevabı gitti (oto atlandı).
      expect(sessionMock.mock.calls[1][0].userMessage).toBe("backend");
    } finally {
      setAutoAnswerSuggested(false);
    }
  });
});

describe("createQaAskqBackend (factory)", () => {
  it("main=cli + claude var → CLI backend", () => {
    claudeAvail = true;
    expect(createQaAskqBackend(makeOpts())).toBeInstanceOf(CliQaAskqBackend);
  });
  it("main=cli + claude YOK → görünür fail (run→failed)", async () => {
    claudeAvail = false;
    const b = createQaAskqBackend(makeOpts());
    expect(b).not.toBeInstanceOf(CliQaAskqBackend);
    expect(b).not.toBeInstanceOf(QaAskqBaseController);
    expect(((await b.run()) as { kind: string }).kind).toBe("failed");
  });
  it("main=api → SDK QaAskqBaseController", () => {
    const opts = makeOpts();
    (opts.config as unknown as { agent_backends: Record<string, string> }).agent_backends.main = "api";
    expect(createQaAskqBackend(opts)).toBeInstanceOf(QaAskqBaseController);
  });
});

// v15.9: terminal blok zorunlu-alan doğrulaması + nudge (Faz 2 contract bug fix).
// complete_audit'in required'ı [enriched_summary, dimensions] → ajan generic
// {summary} emit ederse nudge; düzeltirse approved; düzeltmezse görünür fail.
function makeOptsRequired(): QaAskqRunOpts {
  const o = makeOpts();
  o.tools = o.tools.map((t) =>
    t.name === "complete_audit"
      ? {
          ...t,
          input_schema: {
            type: "object",
            required: ["enriched_summary", "dimensions"],
            properties: {
              enriched_summary: { type: "string" },
              dimensions: { type: "array", items: { type: "object" } },
            },
          },
        }
      : t,
  );
  return o;
}

describe("CliQaAskqBackend zorunlu-alan nudge", () => {
  it("approval eksik zorunlu alan → nudge → düzeltme → approved", async () => {
    sessionMock
      .mockResolvedValueOnce(ok(`{"kind":"approval","summary":"audit done"}`)) // eksik
      .mockResolvedValueOnce(
        ok(`{"kind":"approval","enriched_summary":"E","dimensions":[{"name":"SCOPE","decision":"covered"}]}`),
      ); // düzeltilmiş
    const backend = createQaAskqBackend(makeOptsRequired()) as CliQaAskqBackend;
    const p = backend.run();
    await answerOnce(backend, "Approve");
    const out = (await p) as { kind: string; approvalInput: Record<string, unknown> };
    expect(out.kind).toBe("approved");
    expect(out.approvalInput.enriched_summary).toBe("E");
    expect(sessionMock).toHaveBeenCalledTimes(2); // nudge resume edildi
  });

  it("v15.12: nudge'lardan sonra hâlâ eksik → coerce + DEVAM (takılma YOK)", async () => {
    // Ajan 3 turda da eksik blok yazıyor (2 nudge sonrası). Eski davranış: hard-fail.
    // Yeni davranış: coerce (summary→enriched_summary alias, dimensions→[]) + devam.
    sessionMock
      .mockResolvedValueOnce(ok(`{"kind":"approval","summary":"audit x"}`))
      .mockResolvedValueOnce(ok(`{"kind":"approval","summary":"audit x"}`))
      .mockResolvedValueOnce(ok(`{"kind":"approval","summary":"audit x"}`));
    const backend = createQaAskqBackend(makeOptsRequired()) as CliQaAskqBackend;
    const p = backend.run();
    await answerOnce(backend, "Approve");
    const out = (await p) as { kind: string; approvalInput: Record<string, unknown> };
    expect(out.kind).toBe("approved"); // ASLA takılma — coerce + devam
    expect(out.approvalInput.enriched_summary).toBe("audit x"); // alias'tan kurtarıldı
    expect(Array.isArray(out.approvalInput.dimensions)).toBe(true); // coerce → []
  });
});

// Prompt 269 (Ümit, 2026-12-16: "tamam kaldır"): Faz 1 ve Faz 2 özetleri onaya sunulmaz (`auto_conclude`, SDK ile aynı bayrak).
describe("CliQaAskqBackend auto_conclude (prompt 269)", () => {
  const concluding = (tag: string): QaAskqRunOpts => {
    const o = makeOpts(tag);
    o.askq = { ...o.askq, auto_conclude: true };
    return o;
  };
  it("Faz 1: onay sorusu açılmaz, özet sohbete düşer, akış approved ile sürer", async () => {
    sessionMock.mockResolvedValueOnce(ok(`{"kind":"approval","summary":"Build a notes app"}`));
    const out = (await new CliQaAskqBackend(concluding("phase-1")).run()) as {
      kind: string;
      approvalInput: Record<string, unknown>;
      autoConcluded?: true;
    };
    expect(out.kind).toBe("approved");
    expect(out.approvalInput).toEqual({ summary: "Build a notes app" });
    expect(emittedAskqs).toHaveLength(0);
    // Prompt 270: onay sorulmadı → faz kaydı kararı MyCL'e yazar.
    expect(out.autoConcluded).toBe(true);
    expect(approvalCaller(out)).toBe("mycl-orchestrator");
    const { emitChatMessage } = await import("../../src/ipc.js");
    expect(vi.mocked(emitChatMessage).mock.calls.some(([, text]) => String(text).startsWith("📋 Faz 1 özeti: Build a notes app"))).toBe(true);
  });
  it("Faz 2: netleştirme sorusu yine sorulur, yalnız sonuç onayı kalkar", async () => {
    sessionMock
      .mockResolvedValueOnce(ok(`{"kind":"askq","question":"hangi db?","options":["Postgres","MySQL"]}`))
      .mockResolvedValueOnce(ok(`{"kind":"approval","summary":"enriched"}`));
    const backend = new CliQaAskqBackend(concluding("phase-2"));
    const p = backend.run();
    const q = await answerNext(backend, "Postgres");
    expect(q.allow_other).toBe(true);
    expect(((await p) as { kind: string }).kind).toBe("approved");
    expect(emittedAskqs).toHaveLength(0);
  });
  it("eksik alanı doldurulmuş (düşük güven) blokta korunan onay yine sorulur", async () => {
    const o = makeOptsRequired();
    o.tag = "phase-2";
    o.askq = { ...o.askq, auto_conclude: true };
    sessionMock
      .mockResolvedValueOnce(ok(`{"kind":"approval","summary":"audit x"}`))
      .mockResolvedValueOnce(ok(`{"kind":"approval","summary":"audit x"}`))
      .mockResolvedValueOnce(ok(`{"kind":"approval","summary":"audit x"}`));
    const backend = createQaAskqBackend(o) as CliQaAskqBackend;
    const p = backend.run();
    const q = await answerNext(backend, "Approve");
    expect(q.options).toEqual(["Approve", "Revise", "Cancel"]);
    const out = (await p) as { kind: string; autoConcluded?: true };
    expect(out.kind).toBe("approved");
    // Prompt 270: kullanıcı gerçekten onayladı → kayıt `user` kalır.
    expect(out.autoConcluded).toBeUndefined();
    expect(approvalCaller(out)).toBe("user");
  });
});
