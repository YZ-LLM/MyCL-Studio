// production-schema-cli-backend — Faz 3/4/7 CLI backend (cli-session mock'lu).
// Gerçek spawn yok; write→approval→onay akışı + factory yönlendirmesi test edilir.

import { describe, expect, it, vi, beforeEach } from "vitest";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import type { MyclConfig } from "../../src/config.js";
import type { State } from "../../src/types.js";
import type { ProductionRunOpts } from "../../src/base/production-schema-controller.js";

const sessionMock = vi.fn();
vi.mock("../../src/cli-session.js", () => ({
  runClaudeCliSession: (...a: unknown[]) => sessionMock(...a),
}));
let claudeAvail = true;
vi.mock("../../src/codegen/cli-backend.js", () => ({
  isClaudeAvailable: () => claudeAvail,
}));
let lastAskqId: string | null = null;
let onAskqEmitted: (() => void) | null = null;
// Prompt 260: sırayla açılan soruların kuyruğu (onay → "Ne değişsin?" → onay); yarışsız beklemek için.
interface EmittedAskq {
  id: string;
  question: string;
  options: string[];
  allow_other?: boolean;
  approval_document?: { title: string; text: string; revise_option: string };
}
const emittedAskqs: EmittedAskq[] = [];
let askqWaiter: (() => void) | null = null;
vi.mock("../../src/ipc.js", () => ({
  emitAskq: vi.fn((o: EmittedAskq) => {
    lastAskqId = o.id;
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
  localizeOptionLabels: (en: string[]) => en, // passthrough → tr==en
  t: () => "",
}));
vi.mock("../../src/audit.js", () => ({ appendAudit: vi.fn() }));
vi.mock("../../src/logger.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  ProductionSchemaCliBackend,
  createProductionSchemaBackend,
} from "../../src/base/production-schema-cli-backend.js";
import { ProductionSchemaBaseController } from "../../src/base/production-schema-controller.js";
import { approvalCaller, REVISE_QUESTION_TR, REVISE_UNCHANGED_TR, stashReviseNotes } from "../../src/revise-notes.js";
import { emitChatMessage } from "../../src/ipc.js";
import { appendAudit } from "../../src/audit.js";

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

async function makeOpts(): Promise<ProductionRunOpts> {
  const root = await mkdtemp(join(tmpdir(), "prod-cli-"));
  const config = {
    selected_models: { translator: "m", main: "m" },
    api_keys: { translator: "k", main: "k" },
    claude_code_flags: { effort: "high", betas: [] },
    agent_backends: { orchestrator: "api", translator: "api", main: "cli" },
  } as unknown as MyclConfig;
  const state = { project_root: root } as unknown as State;
  return {
    tag: "phase-3",
    phaseId: 3,
    state,
    config,
    systemPrompt: "SYS",
    modelId: "m",
    apiKey: "k",
    initialUserMessage: "Begin.",
    tools: [
      {
        name: "write_brief",
        description: "write",
        input_schema: { type: "object", required: ["title", "summary"], properties: {} },
      },
      { name: "request_brief_approval", description: "ap", input_schema: { type: "object" } },
    ],
    production: {
      write_tool_name: "write_brief",
      approval_tool_name: "request_brief_approval",
      output_artifact_path: "brief.md",
    } as unknown as ProductionRunOpts["production"],
    artifactRenderer: (input) => `MD:${JSON.stringify(input)}`,
  };
}

/** run() başlat; askq emit edilince cevapla; outcome'u döndür. */
async function runAndAnswer(
  backend: { run: () => Promise<unknown>; submitAskqAnswer: (id: string, tr: string) => void },
  answer: string,
): Promise<unknown> {
  const emitted = new Promise<void>((r) => (onAskqEmitted = r));
  const p = backend.run();
  await emitted;
  onAskqEmitted = null;
  backend.submitAskqAnswer(lastAskqId!, answer);
  return p;
}

beforeEach(() => {
  sessionMock.mockReset();
  claudeAvail = true;
  lastAskqId = null;
  onAskqEmitted = null;
  emittedAskqs.length = 0;
  askqWaiter = null;
});

describe("ProductionSchemaCliBackend.run", () => {
  it("write → approval → Approve → approved (writeInput + dosya yazıldı)", async () => {
    sessionMock
      .mockResolvedValueOnce(ok(`{"kind":"write","title":"T","summary":"S","tags":["x"]}`))
      .mockResolvedValueOnce(ok(`{"kind":"approval","pitch_en":"hazır"}`));
    const opts = await makeOpts();
    const backend = new ProductionSchemaCliBackend(opts);
    const out = (await runAndAnswer(backend, "Approve")) as {
      kind: string;
      writeInput: Record<string, unknown>;
      artifact_path: string;
    };
    expect(out.kind).toBe("approved");
    expect(out.writeInput).toEqual({ title: "T", summary: "S", tags: ["x"] });
    // Dosya gerçekten yazıldı (renderer çıktısı).
    const md = await readFile(join(opts.state.project_root, "brief.md"), "utf-8");
    expect(md).toContain("MD:");
    expect(md).toContain('"title":"T"');
    // 1. tur ilk (resume false), 2. tur resume (approval iste)
    expect(sessionMock.mock.calls[0][0].resume).toBe(false);
    expect(sessionMock.mock.calls[1][0].resume).toBe(true);
    // Write izni VERİLMEZ (dosyayı MyCL yazar)
    expect(sessionMock.mock.calls[0][0].disallowedTools).toContain("Write");
  });

  it("Cancel → cancelled", async () => {
    sessionMock
      .mockResolvedValueOnce(ok(`{"kind":"write","title":"T","summary":"S"}`))
      .mockResolvedValueOnce(ok(`{"kind":"approval","pitch_en":"p"}`));
    const backend = new ProductionSchemaCliBackend(await makeOpts());
    const out = (await runAndAnswer(backend, "Cancel")) as { kind: string };
    expect(out.kind).toBe("cancelled");
  });

  it("Revise (notsuz) → 'Ne değişsin?' → not ajana aynen → yeni write → Approve → approved (güncel writeInput)", async () => {
    sessionMock
      .mockResolvedValueOnce(ok(`{"kind":"write","title":"v1","summary":"S"}`))
      .mockResolvedValueOnce(ok(`{"kind":"approval","pitch_en":"p1"}`))
      .mockResolvedValueOnce(ok(`{"kind":"write","title":"v2","summary":"S2"}`))
      .mockResolvedValueOnce(ok(`{"kind":"approval","pitch_en":"p2"}`));
    const backend = new ProductionSchemaCliBackend(await makeOpts());
    // 1. approval'da Revise (not yok) → prompt 260 (E): serbest metinli "Ne değişsin?" → not → 2. approval'da Approve
    const p = backend.run();
    const approval1 = await answerNext(backend, "Revise");
    // A: onay sorusu diskteki belgenin tamamını taşır (başlık = proje köküne göre yol).
    expect(approval1.approval_document?.title).toBe("brief.md");
    expect(approval1.approval_document?.text).toContain('"title":"v1"');
    expect(approval1.approval_document?.revise_option).toBe("Revise");
    const what = await answerNext(backend, "Başlığı v2 yap, özet aynı kalsın");
    expect(what.question).toBe(REVISE_QUESTION_TR);
    expect(what.options).toEqual([]);
    expect(what.allow_other).toBe(true);
    expect(what.approval_document).toBeUndefined();
    await answerNext(backend, "Approve");
    const out = (await p) as { kind: string; writeInput: Record<string, unknown> };
    expect(out.kind).toBe("approved");
    expect(out.writeInput).toEqual({ title: "v2", summary: "S2" });
    // E sorusu ajan turu harcamadı: dört oturum turu (write, approval, write, approval).
    expect(sessionMock).toHaveBeenCalledTimes(4);
    const reviseMsg = String(sessionMock.mock.calls[2][0].userMessage);
    expect(reviseMsg).toContain("Başlığı v2 yap, özet aynı kalsın");
    expect(reviseMsg).toContain("Change ONLY");
    expect(reviseMsg).not.toContain("The user requested a revision. Write an updated");
  });

  it("Revise notlarla gelirse 'Ne değişsin?' sorulmaz; alıntı ve fikir sırayla ajana gider", async () => {
    sessionMock
      .mockResolvedValueOnce(ok(`{"kind":"write","title":"v1","summary":"S"}`))
      .mockResolvedValueOnce(ok(`{"kind":"approval","pitch_en":"p1"}`))
      .mockResolvedValueOnce(ok(`{"kind":"write","title":"v2","summary":"S2"}`))
      .mockResolvedValueOnce(ok(`{"kind":"approval","pitch_en":"p2"}`));
    const backend = new ProductionSchemaCliBackend(await makeOpts());
    const p = backend.run();
    const approval1 = await nextAskq();
    // IPC kaydının yaptığı gibi: notlar sorunun kimliğiyle bırakılır, sonra "Revise" cevabı gelir.
    stashReviseNotes(approval1.id, [{ quote: '"title":"v1"', note: "v2 olsun" }, { note: "genel: kısa tut" }]);
    backend.submitAskqAnswer(approval1.id, "Revise");
    const next = await answerNext(backend, "Approve");
    expect(next.question).not.toBe(REVISE_QUESTION_TR); // sıradaki soru doğrudan 2. onay (E sorusu yok)
    expect(((await p) as { kind: string }).kind).toBe("approved");
    const reviseMsg = String(sessionMock.mock.calls[2][0].userMessage);
    expect(reviseMsg.indexOf("v2 olsun")).toBeLessThan(reviseMsg.indexOf("genel: kısa tut"));
    expect(reviseMsg).toContain('"title":"v1"');
  });

  it("revizeden sonra belge bayt bayt aynıysa görünür satır ve revise-no-change kaydı (F)", async () => {
    sessionMock
      .mockResolvedValueOnce(ok(`{"kind":"write","title":"v1","summary":"S"}`))
      .mockResolvedValueOnce(ok(`{"kind":"approval","pitch_en":"p1"}`))
      .mockResolvedValueOnce(ok(`{"kind":"write","title":"v1","summary":"S"}`)) // aynı belge
      .mockResolvedValueOnce(ok(`{"kind":"approval","pitch_en":"p2"}`));
    const backend = new ProductionSchemaCliBackend(await makeOpts());
    vi.mocked(emitChatMessage).mockClear();
    vi.mocked(appendAudit).mockClear();
    const p = backend.run();
    await answerNext(backend, "Revise");
    await answerNext(backend, "başlığı değiştir");
    await answerNext(backend, "Approve");
    expect(((await p) as { kind: string }).kind).toBe("approved");
    const lines = vi.mocked(emitChatMessage).mock.calls.map((c) => String(c[1]));
    expect(lines.some((l) => l.includes(REVISE_UNCHANGED_TR))).toBe(true);
    const events = vi.mocked(appendAudit).mock.calls.map((c) => (c[1] as { event: string }).event);
    expect(events).toContain("revise-no-change");
  });

  it("eksik zorunlu alan → nudge (askq açılmaz), sonra tam write → approval", async () => {
    sessionMock
      .mockResolvedValueOnce(ok(`{"kind":"write","title":"T"}`)) // summary eksik
      .mockResolvedValueOnce(ok(`{"kind":"write","title":"T","summary":"S"}`))
      .mockResolvedValueOnce(ok(`{"kind":"approval","pitch_en":"p"}`));
    const backend = new ProductionSchemaCliBackend(await makeOpts());
    const out = (await runAndAnswer(backend, "Approve")) as { kind: string };
    expect(out.kind).toBe("approved");
    // 3 oturum turu: eksik-write, tam-write, approval
    expect(sessionMock).toHaveBeenCalledTimes(3);
    expect(String(sessionMock.mock.calls[1][0].userMessage)).toContain("summary");
  });

  it("CLI turu ok:false → failed", async () => {
    sessionMock.mockResolvedValueOnce({ ok: false, text: "", toolUses: [], turns: 0, error: "exit 1" });
    const backend = new ProductionSchemaCliBackend(await makeOpts());
    const out = (await backend.run()) as { kind: string };
    expect(out.kind).toBe("failed");
  });
});

describe("createProductionSchemaBackend (factory)", () => {
  it("main=cli + claude var → CLI backend", async () => {
    claudeAvail = true;
    const b = createProductionSchemaBackend(await makeOpts());
    expect(b).toBeInstanceOf(ProductionSchemaCliBackend);
  });

  it("main=cli + claude YOK → görünür fail backend (run→failed, SDK değil)", async () => {
    claudeAvail = false;
    const b = createProductionSchemaBackend(await makeOpts());
    expect(b).not.toBeInstanceOf(ProductionSchemaCliBackend);
    expect(b).not.toBeInstanceOf(ProductionSchemaBaseController);
    const out = (await b.run()) as { kind: string };
    expect(out.kind).toBe("failed");
  });

  it("main=api → SDK ProductionSchemaBaseController", async () => {
    const opts = await makeOpts();
    (opts.config as unknown as { agent_backends: Record<string, string> }).agent_backends.main = "api";
    const b = createProductionSchemaBackend(opts);
    expect(b).toBeInstanceOf(ProductionSchemaBaseController);
  });
});

// Prompt 269 (Ümit, 2026-12-16: "tamam kaldır"): Faz 3 brifi onaya sunulmaz (`auto_conclude`); Faz 4 ve Faz 7 onayı aynen kalır.
describe("auto_conclude (prompt 269)", () => {
  it("Faz 3: write → approval → soru açılmadan approved; brif özeti sohbete düşer", async () => {
    sessionMock
      .mockResolvedValueOnce(ok(`{"kind":"write","title":"T","summary":"S"}`))
      .mockResolvedValueOnce(ok(`{"kind":"approval","pitch_en":"brief ready"}`));
    const opts = await makeOpts();
    opts.production = { ...opts.production, auto_conclude: true };
    const out = (await new ProductionSchemaCliBackend(opts).run()) as {
      kind: string;
      writeInput: Record<string, unknown>;
      autoConcluded?: true;
    };
    expect(out.kind).toBe("approved");
    expect(out.writeInput).toEqual({ title: "T", summary: "S" });
    expect(emittedAskqs).toHaveLength(0);
    // Prompt 270: onay sorulmadı → `phase-3-brief-approve` kaydı kararı MyCL'e yazar.
    expect(out.autoConcluded).toBe(true);
    expect(approvalCaller(out)).toBe("mycl-orchestrator");
    expect(vi.mocked(emitChatMessage).mock.calls.some(([, text]) => String(text).startsWith("📋 Faz 3 özeti: brief ready"))).toBe(true);
  });
  it("bayrak yoksa (Faz 4 şartnamesi gibi) onay sorusu bugünkü gibi açılır", async () => {
    sessionMock
      .mockResolvedValueOnce(ok(`{"kind":"write","title":"T","summary":"S"}`))
      .mockResolvedValueOnce(ok(`{"kind":"approval","pitch_en":"spec ready"}`));
    const backend = new ProductionSchemaCliBackend(await makeOpts());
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
