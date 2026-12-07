// spec-lens-deferral — Faz 4 kör nokta merceği otomatik onayda onayı bekletmez (prompt 193).
//
// CANLI KANIT (deneme 173): onay otomatikken mercek 1 dk 59 sn sürdü, bu sürede başka iş yürümedi; çıktısı onayı etkilemedi.
// Artık onay otomatikse (otomatik onay ya da "hiçbir şey sorma") mercek başlar ama onaydan önce beklenmez; sonucu en geç Faz 8 ve
// Faz 9 başlamadan bugünkü yazımla kayda geçer. Onayı insan veriyorsa sıra aynen kalır.
//
// Gerçek arka uç, LLM ya da denetim dosyası yok: arka uç fabrikası sahte (kancayı bekler, sonra "onay" anını kaydeder; gerçek iki
// arka uç da kancayı onaydan önce bekler, kaynak metninden denetlenir). Mercek, sohbet ve denetim kaydı taklit edilir.

import { readFileSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { codeText } from "./helpers/source-text.js";

interface CapturedEvent {
  ts: number;
  phase: number;
  event: string;
  detail?: string;
}

const h = vi.hoisted(() => ({
  log: [] as string[],
  events: [] as CapturedEvent[],
  lens: vi.fn(),
  drafts: [] as Array<Record<string, unknown>>,
  answers: [] as Array<"approve" | "revise" | "cancel">,
  onApproval: null as null | ((i: number) => void),
  specHash: "hash-1",
}));

vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: (_role: string, text: string) => {
    h.log.push(`chat:${text}`);
  },
  emitError: () => {},
  emitClaudeStream: () => {},
  emitAskq: () => {},
}));
vi.mock("../src/audit.js", async (orig) => ({
  ...(await orig<typeof import("../src/audit.js")>()),
  appendAudit: async (_root: string, e: CapturedEvent) => {
    h.events.push(e);
    h.log.push(`audit:${e.event}`);
  },
  appendDecision: async () => {},
}));
vi.mock("../src/translator.js", async (orig) => ({
  ...(await orig<typeof import("../src/translator.js")>()),
  translate: async (_c: unknown, text: string) => ({ text }),
}));
vi.mock("../src/pre-commit-lens.js", async (orig) => ({
  ...(await orig<typeof import("../src/pre-commit-lens.js")>()),
  runBlindspotLens: h.lens,
}));
vi.mock("../src/pre-commit-lens-gate.js", async (orig) => ({
  ...(await orig<typeof import("../src/pre-commit-lens-gate.js")>()),
  blindspotLensDecision: () => "run",
}));
vi.mock("../src/relevance/injectors.js", async (orig) => ({
  ...(await orig<typeof import("../src/relevance/injectors.js")>()),
  buildRelevantEngineeringBrief: async () => "",
}));
vi.mock("../src/conversation-context.js", async (orig) => ({
  ...(await orig<typeof import("../src/conversation-context.js")>()),
  buildConversationContext: async () => ({}),
  renderConversationSection: () => "",
}));
vi.mock("../src/escalation.js", async (orig) => ({
  ...(await orig<typeof import("../src/escalation.js")>()),
  escalatedModelEffort: () => ({ modelId: "m", modelLabel: "M", effort: "low" }),
}));
vi.mock("../src/model-catalog.js", async (orig) => ({
  ...(await orig<typeof import("../src/model-catalog.js")>()),
  modelChoiceLineIfChanged: () => null,
}));
vi.mock("../src/phase-artifacts.js", async (orig) => ({
  ...(await orig<typeof import("../src/phase-artifacts.js")>()),
  saveApprovedSpec: async () => h.specHash,
}));
vi.mock("../src/base/production-schema-cli-backend.js", async (orig) => ({
  ...(await orig<typeof import("../src/base/production-schema-cli-backend.js")>()),
  // Sahte arka uç: her taslakta kancayı bekler (gerçek SDK ve CLI arka uçları gibi), sonra onay anını kaydeder.
  createProductionSchemaBackend: (opts: { preApprovalHook?: (w: Record<string, unknown>) => Promise<void> }) => ({
    run: async () => {
      for (let i = 0; i < h.drafts.length; i++) {
        const draft = h.drafts[i]!;
        try {
          await opts.preApprovalHook?.(draft);
        } catch {
          // gerçek arka uçlar gibi: kanca hatası onayı durdurmaz
        }
        h.log.push(`approval:${i}`);
        h.onApproval?.(i);
        const a = h.answers[i] ?? "approve";
        if (a === "approve") return { kind: "approved", artifact_path: "/x/spec.md", artifact_hash: h.specHash, writeInput: draft };
        if (a === "cancel") return { kind: "cancelled" };
      }
      return { kind: "failed", reason: "taslak kalmadı" };
    },
    abort: () => {},
    submitAskqAnswer: () => {},
  }),
}));

import { Phase4Controller, SPEC_LENS_LOST_DETAIL, settleDeferredSpecLens } from "../src/phase-4.js";
import { autoAnswerPick, setAutoAnswerSuggested, setIntegrateModeSuppression, setNeverAsk } from "../src/auto-answer.js";
import { approvalAnswerCategory, approvalIsAutomatic } from "../src/base/production-schema-controller.js";
import { lensDebateFindings } from "../src/phase-9.js";
import type { LensResult } from "../src/pre-commit-lens.js";
import type { MyclConfig } from "../src/config.js";
import type { PhaseId, PhaseSpec, State } from "../src/types.js";

const ITER = 1_700_000_000_000;
let root = "";
let tmplPath = "";

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "mycl-spec-lens-"));
  tmplPath = join(root, "phase-04.md");
  await writeFile(tmplPath, "Spec for {{INTENT_SUMMARY}}", "utf-8");
});

const cfg = {
  claude_code_flags: { blindspot_lens: "always", betas: [] },
  api_keys: { main: "k", translator: "t" },
} as unknown as MyclConfig;

function state(over: Partial<State> = {}): State {
  return {
    project_root: root,
    intent_summary: "todo app",
    iteration_started_at: ITER,
    spec_approved: false,
    current_phase: 4,
    ...over,
  } as unknown as State;
}

function controller(st: State = state()): Phase4Controller {
  return new Phase4Controller({
    state: st,
    config: cfg,
    spec: {
      prompt_template_path: tmplPath,
      production_config: {
        write_tool_name: "write_spec",
        approval_tool_name: "request_spec_approval",
        output_artifact_path: "spec.md",
      },
    } as unknown as PhaseSpec,
  });
}

/** Boru hattının açtığı denetleyici (index.ts ana döngüsü gibi). */
function pipelineController(st: State = state()): Phase4Controller {
  const p4 = controller(st);
  p4.deferLensOnAutoApproval();
  return p4;
}

function draft(title: string, assumptions?: Array<{ assumption: string; why: string }>): Record<string, unknown> {
  return {
    title,
    scope: "Scope text for the spec.",
    acceptance_criteria: [{ id: "AC1", statement: "works" }],
    out_of_scope: ["x"],
    risks: [{ title: "r", detail: "d" }],
    ...(assumptions ? { assumptions } : {}),
  };
}

function highLens(note: string): LensResult {
  return { ran: true, clean: false, blindspots: [{ severity: "high", note, recommendation: "Check it." }] };
}

function gate<T>(): { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void } {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Kayıt sırası: denetim olayı ve onay anı tam eşleşir; sohbet iletisi metin parçasıyla (emoji baytlarına bağlanmaz). */
function at(entry: string): number {
  return h.log.indexOf(entry);
}
function chatAt(part: string): number {
  return h.log.findIndex((x) => x.startsWith("chat:") && x.includes(part));
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const FINDINGS = "Bağımsız kör-nokta merceği (bunu yazan ajan değil), olası kör noktalar:";

function lensEvents(): string[] {
  return h.events.filter((e) => e.event.startsWith("blindspot-lens")).map((e) => e.event);
}

/** Boru hattı gibi: onaydan sonra durum yamasıyla Faz 8 öncesi yazım. */
function approvedState(p4: Phase4Controller, over: Partial<State> = {}): State {
  return { ...state(), ...p4.statePatch, ...over };
}

beforeEach(() => {
  h.log.length = 0;
  h.events.length = 0;
  h.lens.mockReset();
  h.drafts = [draft("D1")];
  h.answers = [];
  h.onApproval = null;
  h.specHash = "hash-1";
  setAutoAnswerSuggested(false);
  setNeverAsk(false);
  setIntegrateModeSuppression(false);
});

afterEach(async () => {
  // Tutulan kaydı düşür (uyuşmayan spec özetiyle çağrı yazmaz, yalnız siler); ayarları sıfırla.
  await settleDeferredSpecLens(state({ spec_hash: "temizlik" }));
  setAutoAnswerSuggested(false);
  setNeverAsk(false);
  setIntegrateModeSuppression(false);
});

describe("onay kararı tek kaynakta", () => {
  it("approvalIsAutomatic her ayar bileşiminde askApproval'ın kararıyla aynı (Faz 3, 4, 7)", () => {
    for (const enabled of [false, true]) {
      for (const suppressed of [false, true]) {
        for (const neverAsk of [false, true]) {
          setAutoAnswerSuggested(enabled);
          setIntegrateModeSuppression(suppressed);
          setNeverAsk(neverAsk);
          for (const phase of [3, 4, 7] as PhaseId[]) {
            const pick = autoAnswerPick(["Onayla", "Düzelt", "İptal"], undefined, approvalAnswerCategory(phase), {
              isApproval: true,
            });
            expect(approvalIsAutomatic(phase)).toBe(pick !== null);
          }
        }
      }
    }
  });

  it("Faz 4: kapalıyken insan, otomatik onay ya da hiçbir şey sorma açıkken otomatik; entegre projede de otomatik", () => {
    expect(approvalIsAutomatic(4)).toBe(false);
    setAutoAnswerSuggested(true);
    expect(approvalIsAutomatic(4)).toBe(true);
    setIntegrateModeSuppression(true);
    expect(approvalIsAutomatic(4)).toBe(true);
    expect(approvalIsAutomatic(7)).toBe(false); // DB onayı entegre projede kullanıcıda (bugünkü kural)
    setAutoAnswerSuggested(false);
    setIntegrateModeSuppression(false);
    setNeverAsk(true);
    expect(approvalIsAutomatic(4)).toBe(true);
  });
});

describe("otomatik onayda mercek onayı bekletmez", () => {
  it("onay mercek bitmeden verilir; varsayım iletisi onaydan önce kalır; sonuç Faz 8 öncesi yazılır, Faz 9 görüşü bulur", async () => {
    setAutoAnswerSuggested(true);
    h.drafts = [draft("D1", [{ assumption: "tek kullanıcı", why: "söylenmedi" }])];
    const lens = gate<LensResult>();
    h.lens.mockReturnValueOnce(lens.promise);
    const p4 = pipelineController();
    const r = await Promise.race([p4.run(), new Promise((res) => setTimeout(() => res("bekledi"), 2000))]);
    expect(r).toBe("complete");
    expect(h.lens).toHaveBeenCalledTimes(1);
    expect(chatAt("Spec yazarken şu varsayımları yaptım")).toBeGreaterThanOrEqual(0);
    expect(chatAt("Spec yazarken şu varsayımları yaptım")).toBeLessThan(at("approval:0"));
    expect(lensEvents()).toEqual([]); // onaya kadar mercek sonucu yazılmadı
    expect(p4.statePatch.spec_lens_deferred).toEqual({ iteration_started_at: ITER, spec_hash: "hash-1" });

    lens.resolve(highLens("Spec assumes a single user."));
    await tick(); // mercek bitti (Faz 8'e gelindiğinde çoktan bitmiş olur)
    const before = h.log.length;
    const patch = await settleDeferredSpecLens(approvedState(p4));
    expect("spec_lens_deferred" in patch && patch.spec_lens_deferred === undefined).toBe(true);
    const written = h.log.slice(before);
    expect(written[0]?.startsWith("chat:") && written[0].includes(FINDINGS)).toBe(true);
    expect(written.slice(1)).toEqual(["audit:blindspot-lens", "audit:blindspot-lens-high"]);
    const lensOnly = h.events.filter((e) => e.event.startsWith("blindspot-lens"));
    expect(lensOnly.every((e) => e.phase === 4 && e.ts >= ITER)).toBe(true);
    expect(lensDebateFindings(h.events, ITER).map((f) => f.risk)).toEqual(["Spec assumes a single user."]);
    // İkinci çağrı (Faz 9 başı) iş yapmaz.
    const again = h.log.length;
    expect(await settleDeferredSpecLens({ ...approvedState(p4), ...patch })).toEqual({});
    expect(h.log.length).toBe(again);
  });

  it('"hiçbir şey sorma" kipinde de onay merceği beklemez', async () => {
    setNeverAsk(true);
    h.lens.mockReturnValueOnce(new Promise<LensResult>(() => {}));
    const p4 = pipelineController();
    const r = await Promise.race([p4.run(), new Promise((res) => setTimeout(() => res("bekledi"), 2000))]);
    expect(r).toBe("complete");
    expect(p4.statePatch.spec_lens_deferred?.spec_hash).toBe("hash-1");
  });

  it("Faz 8 öncesi mercek hâlâ sürüyorsa görünür bekleme satırı, sonra sonuç", async () => {
    setAutoAnswerSuggested(true);
    const lens = gate<LensResult>();
    h.lens.mockReturnValueOnce(lens.promise);
    const p4 = pipelineController();
    expect(await p4.run()).toBe("complete");
    const settling = settleDeferredSpecLens(approvedState(p4));
    await vi.waitFor(() => expect(chatAt("sonucunu Faz 8'den önce bekliyorum")).toBeGreaterThanOrEqual(0));
    expect(lensEvents()).toEqual([]);
    lens.resolve({ ran: true, clean: true, blindspots: [] });
    await settling;
    expect(lensEvents()).toEqual(["blindspot-lens"]); // temiz sonuç: sohbet iletisi yok (bugünkü gibi), sayım olayı var
    // bekleme satırından başka mercek iletisi yok
    expect(h.log.filter((x) => x.startsWith("chat:") && x.includes("merceği"))).toHaveLength(1);
  });
});

describe("onayı insan veriyorsa davranış aynen kalır", () => {
  it("mercek biter, bulgular görünür ve kayda geçer, sonra onay sorulur; işaret yok, Faz 8 öncesi ek yazım yok", async () => {
    const lens = gate<LensResult>();
    h.lens.mockReturnValueOnce(lens.promise);
    const p4 = pipelineController();
    const run = p4.run();
    await vi.waitFor(() => expect(h.lens).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 30));
    expect(at("approval:")).toBe(-1); // mercek bitmeden onay sorulmaz
    lens.resolve(highLens("Spec skips the empty list case."));
    expect(await run).toBe("complete");
    const approval = at("approval:0");
    expect(chatAt(FINDINGS)).toBeGreaterThanOrEqual(0);
    expect(chatAt(FINDINGS)).toBeLessThan(approval);
    expect(at("audit:blindspot-lens")).toBeGreaterThanOrEqual(0);
    expect(at("audit:blindspot-lens")).toBeLessThan(approval);
    expect(at("audit:blindspot-lens-high")).toBeLessThan(approval);
    expect(p4.statePatch.spec_lens_deferred).toBeUndefined();
    const before = h.log.length;
    expect(await settleDeferredSpecLens(approvedState(p4))).toEqual({});
    expect(h.log.length).toBe(before);
  });

  it("tek faz koşusu (boru hattı açmadı): onay otomatik olsa da mercek bugünkü gibi onaydan önce beklenir", async () => {
    setAutoAnswerSuggested(true);
    const lens = gate<LensResult>();
    h.lens.mockReturnValueOnce(lens.promise);
    const p4 = controller();
    const run = p4.run();
    await vi.waitFor(() => expect(h.lens).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 30));
    expect(at("approval:")).toBe(-1);
    lens.resolve(highLens("Only-run concern."));
    expect(await run).toBe("complete");
    expect(at("audit:blindspot-lens-high")).toBeGreaterThanOrEqual(0);
    expect(at("audit:blindspot-lens-high")).toBeLessThan(at("approval:0"));
    expect(p4.statePatch.spec_lens_deferred).toBeUndefined();
  });
});

describe("mercek hatası görünür not üretir, akışı durdurmaz", () => {
  it("hata sonucu: Faz 8 öncesi bugünkü not ve hata sayımı", async () => {
    setAutoAnswerSuggested(true);
    h.lens.mockResolvedValueOnce({ ran: true, clean: false, blindspots: [], error: "sağlayıcı hatası" });
    const p4 = pipelineController();
    expect(await p4.run()).toBe("complete");
    await settleDeferredSpecLens(approvedState(p4));
    expect(chatAt("Bağımsız mercek çalışmadı (sağlayıcı hatası)")).toBeGreaterThanOrEqual(0);
    expect(chatAt("normal akışla devam edildi")).toBeGreaterThanOrEqual(0);
    expect(h.events.find((e) => e.event === "blindspot-lens")?.detail).toBe("error=sağlayıcı hatası");
  });

  it("beklenmeyen ret: yine hata notu, Faz 8 öncesi yazım reddetmez", async () => {
    setAutoAnswerSuggested(true);
    // Ret mercek çağrılınca üretilir (kanca onu aynı anda arka plana alır; yakalanmamış ret yok).
    h.lens.mockImplementationOnce(() => Promise.reject(new Error("boom")));
    const p4 = pipelineController();
    expect(await p4.run()).toBe("complete");
    await expect(settleDeferredSpecLens(approvedState(p4))).resolves.toBeDefined();
    expect(chatAt("Bağımsız mercek çalışmadı (Error: boom)")).toBeGreaterThanOrEqual(0);
    expect(h.events.find((e) => e.event === "blindspot-lens")?.detail).toBe("error=Error: boom");
  });
});

describe("eski spec'in mercek sonucu yazılmaz", () => {
  it("düzelt: ilk taslağın ertelenen merceği düşer, yeni taslağınki yazılır", async () => {
    setAutoAnswerSuggested(true);
    h.drafts = [draft("D1"), draft("D2")];
    h.answers = ["revise", "approve"];
    h.onApproval = (i) => {
      if (i === 0) setAutoAnswerSuggested(false); // ikinci taslağı insan onaylar
    };
    const first = gate<LensResult>();
    h.lens.mockReturnValueOnce(first.promise).mockResolvedValueOnce(highLens("Draft two concern."));
    const p4 = pipelineController();
    expect(await p4.run()).toBe("complete");
    first.resolve(highLens("Draft one concern."));
    await settleDeferredSpecLens(approvedState(p4));
    expect(h.log.some((x) => x.includes("Draft one concern."))).toBe(false);
    expect(h.events.some((e) => e.detail?.includes("Draft one concern."))).toBe(false);
    expect(lensDebateFindings(h.events, ITER).map((f) => f.risk)).toEqual(["Draft two concern."]);
    expect(p4.statePatch.spec_lens_deferred).toBeUndefined();
  });

  it("iptal: onaylanmayan taslağın merceği yazılmaz", async () => {
    setAutoAnswerSuggested(true);
    h.answers = ["cancel"];
    h.lens.mockResolvedValueOnce(highLens("Cancelled concern."));
    const p4 = pipelineController();
    expect(await p4.run()).toBe("fail");
    await settleDeferredSpecLens(state({ spec_hash: "hash-1" }));
    expect(lensEvents()).toEqual([]);
    expect(h.log.some((x) => x.includes("Cancelled concern."))).toBe(false);
  });

  it("Faz 4 yeniden koşup yeni spec onaylanırsa yalnız yeni spec'in merceği yazılır (otomatik ve insan onayı)", async () => {
    setAutoAnswerSuggested(true);
    h.lens.mockResolvedValueOnce(highLens("Old spec concern."));
    const first = pipelineController();
    expect(await first.run()).toBe("complete");
    // Yeniden koşu, otomatik onay: eski kayıt yenisiyle değişir.
    h.specHash = "hash-2";
    h.lens.mockResolvedValueOnce(highLens("New spec concern."));
    const second = pipelineController();
    expect(await second.run()).toBe("complete");
    await settleDeferredSpecLens(approvedState(second));
    expect(h.log.some((x) => x.includes("Old spec concern."))).toBe(false);
    expect(lensDebateFindings(h.events, ITER).map((f) => f.risk)).toEqual(["New spec concern."]);

    // Yeniden koşu, insan onayı: merceği onaydan önce yazılır, eski ertelenmiş kayıt düşer.
    h.events.length = 0;
    h.log.length = 0;
    h.specHash = "hash-3";
    h.lens.mockResolvedValueOnce(highLens("Third old concern."));
    const third = pipelineController();
    expect(await third.run()).toBe("complete");
    setAutoAnswerSuggested(false);
    h.specHash = "hash-4";
    h.lens.mockResolvedValueOnce(highLens("Human approved concern."));
    const fourth = pipelineController();
    expect(await fourth.run()).toBe("complete");
    const before = h.log.length;
    expect(await settleDeferredSpecLens(approvedState(fourth))).toEqual({});
    expect(h.log.length).toBe(before);
    expect(h.log.some((x) => x.includes("Third old concern."))).toBe(false);
    expect(lensDebateFindings(h.events, ITER).map((f) => f.risk)).toEqual(["Human approved concern."]);
  });

  it("yineleme ya da proje değiştiyse yazılmaz; proje değişimi öteki projenin kaydını silmez", async () => {
    setAutoAnswerSuggested(true);
    h.lens.mockResolvedValueOnce(highLens("Iteration concern."));
    const p4 = pipelineController();
    expect(await p4.run()).toBe("complete");
    // Başka proje: bu projenin kaydına dokunulmaz.
    expect(await settleDeferredSpecLens(state({ project_root: `${root}-baska`, spec_hash: "hash-1" }))).toEqual({});
    expect(lensEvents()).toEqual([]);
    // Yeni yineleme: eski yinelemenin sonucu yazılmaz; işaret eski yinelemeye ait, kayıp satırı da yok.
    const patch = await settleDeferredSpecLens(approvedState(p4, { iteration_started_at: ITER + 1 }));
    expect("spec_lens_deferred" in patch).toBe(true);
    expect(lensEvents()).toEqual([]);
    expect(chatAt("kayboldu")).toBe(-1);
  });
});

describe("koşu Faz 4 ile Faz 8 arasında MyCL yeniden başlarsa", () => {
  it("bellekteki sonuç yok, işaret bu spec'e ait: kayıp görünür söylenir ve mercek hatası olarak kaydedilir", async () => {
    const st = state({ spec_hash: "hash-9", spec_lens_deferred: { iteration_started_at: ITER, spec_hash: "hash-9" } });
    const patch = await settleDeferredSpecLens(st);
    expect("spec_lens_deferred" in patch && patch.spec_lens_deferred === undefined).toBe(true);
    expect(
      chatAt(
        "Faz 4'ün bağımsız kör nokta merceğinin sonucu MyCL yeniden başladığı için kayboldu; Faz 9 bu spec için mercek görüşü almayacak.",
      ),
    ).toBeGreaterThanOrEqual(0);
    expect(h.events).toEqual([expect.objectContaining({ phase: 4, event: "blindspot-lens", detail: SPEC_LENS_LOST_DETAIL })]);
  });

  it("işaret başka spec'e ya da yinelemeye aitse kayıp satırı yok, yalnız işaret silinir", async () => {
    const other = state({ spec_hash: "hash-9", spec_lens_deferred: { iteration_started_at: ITER, spec_hash: "hash-8" } });
    expect("spec_lens_deferred" in (await settleDeferredSpecLens(other))).toBe(true);
    const oldIter = state({ spec_hash: "hash-9", spec_lens_deferred: { iteration_started_at: ITER - 1, spec_hash: "hash-9" } });
    expect("spec_lens_deferred" in (await settleDeferredSpecLens(oldIter))).toBe(true);
    expect(h.log).toEqual([]);
    expect(h.events).toEqual([]);
  });
});

describe("kablolama (kaynak metni)", () => {
  const read = (f: string) => codeText(readFileSync(new URL(f, import.meta.url), "utf-8"));
  const idx = read("../src/index.ts");
  const p4 = read("../src/phase-4.ts");

  it("yalnız boru hattının Faz 4'ü ertelemeyi açar; tek faz koşusu açmaz", () => {
    expect(idx.split("deferLensOnAutoApproval()").length - 1).toBe(1);
    expect(idx).toContain(
      "const p4 = new Phase4Controller({ state, config: cfg, spec }); p4.deferLensOnAutoApproval(); const r = await runController(p4, () => p4.run(), \"Spec yazılıyor\");",
    );
  });

  it("boru hattı Faz 8 ve Faz 9'dan önce sonucu yazar (Faz 8 dalındaki davranış onayından önce)", () => {
    const settle = idx.indexOf("if (next === 8 || next === 9) { state = await settleSpecLensBeforeCode(state); }");
    const branch8 = idx.indexOf("if (next === 8) { if (!(await runBehaviorConsentGate(state, cfg))) return;");
    expect(settle).toBeGreaterThan(0);
    expect(branch8).toBeGreaterThan(settle);
  });

  it("tek faz koşusu Faz 8 ve Faz 9'dan önce yazar; yerel durum yeni nesneye bağlanır", () => {
    const fn = idx.indexOf("async function runPhaseOnce(");
    const settle = idx.indexOf("if (phaseId === 8 || phaseId === 9) state = await settleSpecLensBeforeCode(state);", fn);
    const sw = idx.indexOf("switch (phaseId) {", fn);
    expect(fn).toBeGreaterThan(0);
    expect(settle).toBeGreaterThan(fn);
    expect(sw).toBeGreaterThan(settle);
    expect(idx).toContain(
      "async function settleSpecLensBeforeCode(state: State): Promise<State> { const patch = await settleDeferredSpecLens(state); " +
        "if (Object.keys(patch).length === 0) return state; const cur = runtime.state ?? state; " +
        "runtime.state = { ...cur, ...patch, updated_at: Date.now() }; await saveState(runtime.state); return runtime.state; }",
    );
  });

  it("iki arka uç kancayı onaydan önce bekler; onay kategorisi tek kaynaktan", () => {
    const sdk = read("../src/base/production-schema-controller.ts");
    const cli = read("../src/base/production-schema-cli-backend.ts");
    expect(sdk.indexOf("await opts.preApprovalHook?.(this.lastWriteInput);")).toBeGreaterThan(0);
    expect(sdk.indexOf("result = await this.askApproval(pitch_en);")).toBeGreaterThan(
      sdk.indexOf("await opts.preApprovalHook?.(this.lastWriteInput);"),
    );
    expect(cli.indexOf("await this.opts.preApprovalHook?.(this.lastWriteInput);")).toBeGreaterThan(0);
    expect(cli.indexOf("decision = await this.askApproval(pitch_en);")).toBeGreaterThan(
      cli.indexOf("await this.opts.preApprovalHook?.(this.lastWriteInput);"),
    );
    expect(sdk).toContain("const auto = autoAnswerPick(options_tr, undefined, approvalAnswerCategory(this.opts.phaseId), { isApproval: true, });");
  });

  it("karar kancanın içinde; merceğe süre sınırı eklenmedi", () => {
    expect(p4).toContain("if (this.lensDeferral && approvalIsAutomatic(4)) { this.deferredLens = inBackground(lens); return; }");
    expect(p4).toContain("await writeSpecLensResult(this.state.project_root, await lens);");
    expect(p4).not.toContain("setTimeout");
    expect(p4).not.toContain("Promise.race");
  });
});
