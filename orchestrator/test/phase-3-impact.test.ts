// Prompt 178 (Ümit'in isteği): Faz 3 etki analizi — istek projede var olan neleri bozar ya da değiştirir, kod yazılmadan önce.
// Harita ve genişletme kesin; ajanın hükmü yalnız verilen kimliklerden; bozulma ya da istenmemiş değişiklikte Faz 4'ten önce soru.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { State } from "../src/types.js";
import type { MyclConfig } from "../src/config.js";
import { specToMarkdown } from "../src/phase-4.js";
import { formatIterationTs } from "../src/devs-paths.js";
import { normalizeBehaviorSig, readBehaviorConsent, type AcRecord, type BehaviorConsentRecord } from "../src/behavior-consent.js";
import type { DependencyGraph } from "../src/fix/dep-graph/index.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const { translateMock } = vi.hoisted(() => ({ translateMock: vi.fn() }));
vi.mock("../src/translator.js", () => ({ translate: translateMock }));
vi.mock("../src/state.js", () => ({ save: vi.fn().mockResolvedValue(undefined), loadOrInit: vi.fn() }));

import {
  askImpactDecision,
  detectStaleConsentedArtifacts,
  impactAlreadyApproved,
  IMPACT_CANCEL,
  IMPACT_CONTINUE,
  IMPACT_REVISE,
  recordImpactApprovals,
  resolveConsentAnswer,
  runBehaviorConsentGate,
} from "../src/behavior-consent-gate.js";
import {
  buildExistingMap,
  buildPhase3Impact,
  briefToMarkdown,
  escalatedItems,
  expandImpact,
  IMPACT_MAP_MAX,
  impactContextForAgent,
  impactEscalation,
  impactMarkdown,
  readExistingMap,
  readImpact,
  renderExistingMapForAgent,
  writeBriefTool,
  type ExistingMap,
} from "../src/phase-3.js";

const CONFIG = {} as unknown as MyclConfig;
const ITER_TS = new Date("2026-07-03T10:00:00").getTime();

function specMd(acs: AcRecord[]): string {
  return specToMarkdown({
    title: "T",
    scope: "s",
    acceptance_criteria: acs.map((a) => ({ id: a.id, statement: a.statement, given: a.given, when: a.when, then: a.then })),
    out_of_scope: ["x"],
    risks: [{ title: "r", detail: "d" }],
  });
}

beforeEach(() => {
  translateMock.mockImplementation((_c: unknown, text: string) => Promise.resolve({ text, model: "m", attempts: 1, elapsed_ms: 0 }));
});

const FEE_OLD: AcRecord = { id: "AC1", statement: "Appointment fee is shown", then: "fee shows as 50 TL" };
const FEE_NEW: AcRecord = { id: "AC1", statement: "Appointment fee is shown", then: "fee shows as 50.00 TL" };
const PET: AcRecord = { id: "AC2", statement: "Pet name is required", then: "error under the field" };

describe("harita kurucusu (saf): kimlikli, tekilleştirilmiş, üst sınırlı", () => {
  it("aynı imzalı ölçütün en yenisi kalır; kimlikler E1…En; birim ve metin", () => {
    const map = buildExistingMap({
      units: [{ name: "page:appointments", files: ["src/pages/Appointments.tsx"] }],
      specs: [
        { label: "2026-02-01-00-00-00", md: specMd([PET, { ...FEE_OLD, id: "AC2" }]), units: ["page:pets"] },
        { label: "2026-01-01-00-00-00", md: specMd([FEE_OLD]), units: ["page:appointments"] },
      ],
      edd: [],
      intent: "x",
      foreign: false,
    });
    expect(map.kind).toBe("ok");
    if (map.kind !== "ok") return;
    expect(map.criteria.map((c) => [c.id, c.unit])).toEqual([
      ["E1", "page:pets"],
      ["E2", "page:pets"],
    ]);
    expect(map.criteria[1]!.statement).toBe("Appointment fee is shown (beklenen: fee shows as 50 TL)");
    expect(map.criteria[1]!.sig).toBe(normalizeBehaviorSig(FEE_OLD));
    expect(map.total).toBe(2);
  });
  it("60'tan fazlası istek metnine göre kesin ön süzmeyle seçilir; not toplamı söyler", () => {
    const acs: AcRecord[] = Array.from({ length: 70 }, (_, k) => ({ id: `AC${k + 1}`, statement: `widget ${k} renders label` }));
    acs[65] = { id: "AC66", statement: "invoice total includes tax" };
    const map = buildExistingMap({
      units: [],
      specs: [{ label: "2026-01-01-00-00-00", md: specMd(acs), units: [] }],
      edd: [],
      intent: "change the invoice total tax rounding",
      foreign: false,
    });
    if (map.kind !== "ok") throw new Error("map");
    expect(map.criteria).toHaveLength(IMPACT_MAP_MAX);
    expect(map.total).toBe(70);
    expect(map.criteria.some((c) => c.statement === "invoice total includes tax")).toBe(true);
    expect(renderExistingMapForAgent(map)).toContain("Note: 70 existing criteria exist; the 60 most related to this request are shown.");
    const imp = buildPhase3Impact(map, { touched_units: [], affected: [] }, { indirect_units: [], old_tests: [] }, ITER_TS);
    expect(imp.map_note).toBe("70 ölçütten 60'i gösterildi (istek metnine göre seçildi)");
  });
  it("önceki istek yok → var olan davranış yok; yabancı projede zemin yoksa hesaplanamadı; zemin varsa değişmezler ölçüttür", () => {
    expect(buildExistingMap({ units: [], specs: [], edd: [], intent: "", foreign: false })).toEqual({
      kind: "none",
      reason: "var olan davranış yok (projede önceki istek kaydı yok)",
    });
    const f = buildExistingMap({ units: [], specs: [], edd: [], intent: "", foreign: true });
    expect(f.kind === "none" && f.reason).toContain("var olan davranış haritası yok (hesaplanamadı");
    const e = buildExistingMap({ units: [], specs: [], edd: [{ file: "src/fee.py", invariants: ["fee is never negative"] }], intent: "", foreign: true });
    expect(e.kind === "ok" && e.criteria).toEqual([{ id: "E1", statement: "fee is never negative", sig: "fee is never negative", unit: "file:src/fee.py" }]);
    expect(renderExistingMapForAgent({ kind: "none", reason: "var olan davranış yok (projede önceki istek kaydı yok)" })).toContain(
      "Leave `impact` out of write_brief.",
    );
  });
});

describe("harita okuyucu (geçici dizin): birim kayıtları ve önceki iter-spec'ler", () => {
  it("birim dosyaları birleşir; bitmemiş (_pending) ve bu isteğin spec'i sayılmaz", async () => {
    const root = await fs.mkdtemp(join(tmpdir(), "p3map-"));
    const put = async (rel: string, body: string) => {
      await fs.mkdir(join(root, rel, ".."), { recursive: true });
      await fs.writeFile(join(root, rel), body, "utf-8");
    };
    const meta = (key: string, files: string[]) =>
      JSON.stringify({ ts: "x", intent: "i", unit: { type: "page", key }, files, all_units: [{ type: "page", key }] });
    await put("devs/pages/appointments/2026-01-01-00-00-00/meta.json", meta("appointments", ["src/pages/A.tsx"]));
    await put("devs/pages/appointments/2026-01-01-00-00-00/iter-spec.md", specMd([FEE_OLD]));
    await put("devs/pages/appointments/2026-02-01-00-00-00/meta.json", meta("appointments", ["src/lib/fee.ts"]));
    await put("devs/pages/appointments/2026-02-01-00-00-00/iter-spec.md", specMd([PET]));
    await put("devs/_pending/2026-03-01-00-00-00/iter-spec.md", specMd([{ id: "AC1", statement: "abandoned request" }]));
    await put(`devs/pages/appointments/${formatIterationTs(ITER_TS)}/iter-spec.md`, specMd([{ id: "AC1", statement: "this request" }]));
    const map = await readExistingMap({ project_root: root, iteration_started_at: ITER_TS, intent_summary: "fee" } as State);
    expect(map.kind).toBe("ok");
    if (map.kind !== "ok") return;
    expect(map.units).toEqual([{ name: "page:appointments", files: ["src/lib/fee.ts", "src/pages/A.tsx"] }]);
    expect(map.criteria.map((c) => c.statement)).toEqual([
      "Appointment fee is shown (beklenen: fee shows as 50 TL)",
      "Pet name is required (beklenen: error under the field)",
    ]);
    expect(map.criteria.every((c) => c.unit === "page:appointments")).toBe(true);
    await fs.rm(root, { recursive: true, force: true });
  });
  it("devs/ yok → var olan davranış yok", async () => {
    const root = await fs.mkdtemp(join(tmpdir(), "p3map-"));
    expect((await readExistingMap({ project_root: root, iteration_started_at: ITER_TS } as State)).kind).toBe("none");
    await fs.rm(root, { recursive: true, force: true });
  });
});

const MAP: ExistingMap = {
  kind: "ok",
  units: [
    { name: "page:appointments", files: ["src/pages/A.tsx", "src/lib/fee.ts"] },
    { name: "page:invoices", files: ["src/pages/Invoices.tsx"] },
  ],
  criteria: [
    { id: "E1", statement: "fee shows as 50 TL", sig: "fee shows as 50 tl", unit: "page:appointments" },
    { id: "E2", statement: "pet name required", sig: "pet name required" },
  ],
  total: 2,
};

describe("şema: zorunlu alan, uydurma kimlik reddi, boş liste geçerli", () => {
  it("harita boşken şema bugünkü; doluyken impact zorunlu ve kimlikler yalnız haritadakiler", () => {
    const none = writeBriefTool({ kind: "none", reason: "r" });
    expect((none.input_schema as { required: string[] }).required).not.toContain("impact");
    const t = writeBriefTool(MAP).input_schema as { required: string[]; properties: Record<string, { properties: Record<string, unknown> }> };
    expect(t.required).toContain("impact");
    expect(JSON.stringify(t.properties.impact)).toContain('"enum":["E1","E2"]');
  });
  it("uydurma kimlik, eksik alan, bilinmeyen birim reddedilir (ileti kısa ve düzeltilebilir)", () => {
    const bad = readImpact({ touched_units: ["page:appointments"], affected_existing: [{ id: "E9", effect: "breaks", requested: false, why: "x" }] }, MAP);
    expect(bad).toEqual({ ok: false, error: "unknown id(s) E9; use only listed ids (E1-E2)" });
    expect(readImpact(undefined, MAP).ok).toBe(false);
    expect(readImpact({ touched_units: ["page:nope"], affected_existing: [] }, MAP)).toEqual({
      ok: false,
      error: "unknown unit(s) page:nope: use map names or new:<name>",
    });
    expect(readImpact({ touched_units: [], affected_existing: [{ id: "E1", effect: "breaks", requested: "no", why: "x" }] }, MAP).ok).toBe(false);
    const short = readImpact({ touched_units: [], affected_existing: [{ id: "E77", effect: "breaks", requested: false, why: "x" }] }, MAP);
    expect(!short.ok && short.error.length).toBeLessThanOrEqual(120); // CLI yolu iletiyi 120 karakterde keser
  });
  it("boş liste geçerli; new:<ad> geçerli; harita yokken alan yok sayılır", () => {
    expect(readImpact({ touched_units: ["new:reports"], affected_existing: [] }, MAP)).toEqual({
      ok: true,
      impact: { touched_units: ["new:reports"], affected: [] },
    });
    expect(readImpact(undefined, { kind: "none", reason: "r" })).toEqual({ ok: true, impact: null });
  });
});

describe("kesin genişletme: dolaylı birim, ilgili eski test; grafik yok → hesaplanamadı", () => {
  const root = "/p";
  const graph = (edges: Array<[string, string]>, available = true): DependencyGraph => {
    const reverse = new Map<string, Set<string>>();
    for (const [file, importer] of edges) {
      const s = reverse.get(join(root, file)) ?? new Set<string>();
      s.add(join(root, importer));
      reverse.set(join(root, file), s);
    }
    return { reverse, forward: new Map(), fileCount: 10, available };
  };
  it("dokunulan birimin dosyasını içe aktaran başka birim ve eski test", () => {
    const g = graph([
      ["src/lib/fee.ts", "src/pages/Invoices.tsx"],
      ["src/lib/fee.ts", "tests/fee.test.ts"],
    ]);
    expect(expandImpact(MAP, ["page:appointments"], g, root)).toEqual({ indirect_units: ["page:invoices"], old_tests: ["tests/fee.test.ts"] });
  });
  it("prompt 275: istek başındaki E2E testleri (ürün kodunu içe aktarmaz) eski test listesine girer; dokunulan dosya yoksa girmez", () => {
    const g = graph([["src/lib/fee.ts", "tests/fee.test.ts"]]);
    const e2e = ["mycl-e2e/plate-search.e2e.ts"];
    expect(expandImpact(MAP, ["page:appointments"], g, root, e2e)).toEqual({
      indirect_units: [],
      old_tests: ["mycl-e2e/plate-search.e2e.ts", "tests/fee.test.ts"],
    });
    expect(expandImpact(MAP, ["new:reports"], g, root, e2e)).toEqual({ indirect_units: [], old_tests: [] });
    expect(expandImpact(MAP, ["page:appointments"], null, root, e2e)).toEqual({ indirect_units: null, old_tests: null });
  });
  it("grafik kurulamadı ya da kullanılamaz → null (boş liste değil); yalnız yeni birim → boş", () => {
    expect(expandImpact(MAP, ["page:appointments"], null, root)).toEqual({ indirect_units: null, old_tests: null });
    expect(expandImpact(MAP, ["page:appointments"], graph([], false), root)).toEqual({ indirect_units: null, old_tests: null });
    expect(expandImpact(MAP, ["new:reports"], graph([]), root)).toEqual({ indirect_units: [], old_tests: [] });
    // İnceleme bulgusu: birim kaydı yokken grafik hiç kurulmaz; genişletilecek dosya yok → boş, "hesaplanamadı" değil.
    expect(expandImpact({ ...MAP, units: [] } as ExistingMap, [], null, root)).toEqual({ indirect_units: [], old_tests: [] });
  });
});

describe("yükseltme kuralı (tablo)", () => {
  const cases: Array<[string, { effect: string; requested: boolean }[], boolean]> = [
    ["bozar, istenmedi", [{ effect: "breaks", requested: false }], true],
    // Prompt 287 (deneme 309): isteğin açıkça istediği kaldırma ya da bozma sorulmaz.
    ["bozar, istendi", [{ effect: "breaks", requested: true }], false],
    ["değiştirir, istenmedi", [{ effect: "changes", requested: false }], true],
    ["değiştirir, istendi", [{ effect: "changes", requested: true }], false],
    ["riske atar", [{ effect: "at_risk", requested: false }], false],
    ["boş", [], false],
  ];
  for (const [name, aff, esc] of cases) {
    it(name, () => {
      expect(impactEscalation(aff).escalate).toBe(esc);
      expect(escalatedItems(aff).length > 0).toBe(esc);
    });
  }
});

describe("brif bölümü ve ileri besleme", () => {
  const imp = buildPhase3Impact(
    MAP,
    {
      touched_units: ["page:appointments"],
      affected: [
        { id: "E1", effect: "changes", requested: false, why: "decimal format changes the text" },
        { id: "E2", effect: "at_risk", requested: false, why: "shared form helper" },
      ],
    },
    { indirect_units: null, old_tests: null },
    ITER_TS,
  );
  it("Etki analizi bölümü: birimler, etki türü ve neden, dolaylılar hesaplanamadı, soru uyarısı; brifte yer alır", () => {
    expect(imp.escalate).toBe(true);
    const md = impactMarkdown(imp);
    expect(md).toContain("## Etki analizi");
    expect(md).toContain("- Dokunulacak birimler: page:appointments");
    expect(md).toContain("E1 — **değiştirir** (istenmedi) [page:appointments]: fee shows as 50 TL — decimal format changes the text");
    expect(md).toContain("- Dolaylı etkilenen birimler: bağımlılar hesaplanamadı");
    expect(md).toContain("brif onayından sonra Faz 4'e geçmeden sana sorulacak");
    // Prompt 211: faz planı kalktığı için briefToMarkdown'ın plan parametreleri (sabit kip, config) kaldırıldı.
    const brief = briefToMarkdown(
      { title: "t", summary: "s", tags: [], stakeholders: [], constraints: [], needed_optional_phases: [], needed_optional_phases_reason: "r" },
      undefined,
      imp,
    );
    expect(brief.indexOf("## Etki analizi")).toBeGreaterThan(brief.indexOf("## Constraints"));
    expect(impactMarkdown(buildPhase3Impact({ kind: "none", reason: "var olan davranış yok (projede önceki istek kaydı yok)" }, null, { indirect_units: [], old_tests: [] }, ITER_TS))).toBe(
      "## Etki analizi\n\n- var olan davranış yok (projede önceki istek kaydı yok)\n",
    );
  });
  it("Faz 4 ve Faz 9 metni yalnız bu yinelemenin analizinden", () => {
    const t = impactContextForAgent({ phase3_impact: imp, iteration_started_at: ITER_TS });
    expect(t).toContain("## Phase 3 predicted impact on existing behavior");
    expect(t).toContain("- changes (NOT requested): fee shows as 50 TL — decimal format changes the text");
    expect(impactContextForAgent({ phase3_impact: imp, iteration_started_at: ITER_TS + 1 })).toBe("");
    expect(impactContextForAgent({ phase3_impact: undefined, iteration_started_at: ITER_TS })).toBe("");
  });
});

/** emitAskq stdout'a yazar → yakala, `decide` ile cevapla. */
async function drive<T>(run: () => Promise<T>, decide: (options: string[]) => string): Promise<{ result: T; asks: Array<{ question: string; options: string[] }> }> {
  const seen: Array<{ id: string; question: string; options: string[] }> = [];
  const spy = vi.spyOn(process.stdout, "write").mockImplementation(((chunk: unknown): boolean => {
    for (const l of String(chunk).split("\n")) {
      try {
        const o = JSON.parse(l) as { kind?: string; data?: { id?: string; question?: string; options?: string[] } };
        if (o.kind === "askq" && o.data?.id) seen.push({ id: o.data.id, question: o.data.question ?? "", options: o.data.options ?? [] });
      } catch {
        /* json değil */
      }
    }
    return true;
  }) as typeof process.stdout.write);
  try {
    let settled = false;
    const p = run().then((r) => {
      settled = true;
      return r;
    });
    let answered = 0;
    for (let i = 0; i < 500 && !settled; i++) {
      while (seen.length > answered) {
        const a = seen[answered++]!;
        resolveConsentAnswer(a.id, decide(a.options));
      }
      await new Promise((r) => setTimeout(r, 3));
    }
    return { result: await p, asks: seen.map(({ question, options }) => ({ question, options })) };
  } finally {
    spy.mockRestore();
  }
}

describe("soru ve üç seçenek", () => {
  const q = { items: [{ effect: "breaks", statement: "fee shows as 50 TL", why: "format changes", unit: "page:appointments" }], indirectUnits: ["page:invoices"] };
  it("seçenekler sabit; soru metin, neden ve dolaylıları gösterir; her seçeneğin sonucu", async () => {
    for (const [pick, want] of [
      [IMPACT_CONTINUE, "continue"],
      [IMPACT_REVISE, "revise"],
      [IMPACT_CANCEL, "cancel"],
    ] as const) {
      const { result, asks } = await drive(() => askImpactDecision(CONFIG, q), () => pick);
      expect(result).toBe(want);
      expect(asks).toHaveLength(1);
      expect(asks[0]!.options).toEqual(["Devam et, bu değişiklikleri kabul ediyorum", "İsteği değiştireceğim", "Vazgeç"]);
      expect(asks[0]!.question).toContain("• Bozulacak [page:appointments]: fee shows as 50 TL\n  Neden: format changes");
      expect(asks[0]!.question).toContain("Dolaylı etkilenen birimler: page:invoices");
    }
  });
});

describe("kayıt: aynı yinelemede ve aynı işin yeniden denemesinde yeniden kullanılır; Faz 8 kapısı ikinci kez sormaz", () => {
  it("impactAlreadyApproved: aynı yineleme, aynı iş başka yineleme; başka iş ya da eksik madde → sorulur", () => {
    const rec = (sig: string, iteration: number, taskId?: string): BehaviorConsentRecord => ({
      ts: 1,
      iteration,
      sig: `impact:${sig}`,
      decision: "yes",
      scope: "impact-analysis",
      priorStatement: "p",
      featureFiles: [],
      testFiles: [],
      ...(taskId ? { taskId } : {}),
    });
    const items = [{ sig: "a" }, { sig: "b" }];
    expect(impactAlreadyApproved([rec("a", 3), rec("b", 3)], items, 3, undefined)).toBe(true);
    expect(impactAlreadyApproved([rec("a", 2, "t1"), rec("b", 2, "t1")], items, 3, "t1")).toBe(true);
    expect(impactAlreadyApproved([rec("a", 2, "t1"), rec("b", 2, "t1")], items, 3, "t2")).toBe(false);
    expect(impactAlreadyApproved([rec("a", 3)], items, 3, undefined)).toBe(false);
    // Faz 3 kararı bayat artefakt sinyaline sayılmaz (o ölçütün Faz 8 kaydı ayrıca yazılır).
    expect(detectStaleConsentedArtifacts([rec("a", 3)], 3, 0)).toEqual([]);
  });

  it("Faz 3'te 'Devam et' denen değişiklik Faz 8 öncesi kapıda sorulmaz, onaylı yazılır", async () => {
    const root = await fs.mkdtemp(join(tmpdir(), "p3gate-"));
    const curLabel = formatIterationTs(ITER_TS);
    await fs.mkdir(join(root, "devs", "_pending", curLabel), { recursive: true });
    await fs.writeFile(join(root, "devs", "_pending", curLabel, "iter-spec.md"), specMd([FEE_NEW, { ...PET, id: "AC2", then: "error shown in red" }]));
    await fs.mkdir(join(root, "devs", "_pending", "2026-01-01-00-00-00"), { recursive: true });
    await fs.writeFile(join(root, "devs", "_pending", "2026-01-01-00-00-00", "iter-spec.md"), specMd([FEE_OLD, PET]));
    const state = { project_root: root, iteration_started_at: ITER_TS, iteration_count: 2, origin: "mycl" } as unknown as State;
    await recordImpactApprovals(state, [{ sig: normalizeBehaviorSig(FEE_OLD), statement: "fee shows as 50 TL" }], "t1");
    const { result, asks } = await drive(() => runBehaviorConsentGate(state, CONFIG), (o) => o[0]!);
    expect(result).toBe(true);
    // Yalnız Faz 3'te sorulmayan ikinci değişiklik sorulur.
    expect(asks).toHaveLength(1);
    expect(asks[0]!.question).toContain("Pet name is required");
    const recs = await readBehaviorConsent(root);
    const gateYes = recs.filter((r) => r.scope === "behavior-consent" && r.decision === "yes").map((r) => r.priorStatement);
    expect(gateYes).toContain("Appointment fee is shown (beklenen: fee shows as 50 TL)");
    expect(recs.find((r) => r.scope === "impact-analysis")).toMatchObject({ iteration: 2, taskId: "t1", decision: "yes" });
    await fs.rm(root, { recursive: true, force: true });
  });
});

describe("kablolama (kaynak metni)", () => {
  const idx = oneLine(codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8")));
  const p3 = oneLine(codeText(readFileSync(new URL("../src/phase-3.ts", import.meta.url), "utf-8")));
  it("denetim noktası Faz 3'ten Faz 4'e geçerken, faz değişmeden önce; durursa akış döner", () => {
    const hook = idx.indexOf("if (cur === 3 && next === 4) { const go = await runImpactCheckpoint(cfg); state = runtime.state ?? state; if (!go) return; }");
    expect(hook).toBeGreaterThan(0);
    expect(idx.indexOf("state = { ...state, current_phase: next };", hook)).toBeGreaterThan(hook);
  });
  it("önceki karar yeniden kullanılır; soru öncesi kalıcı işaret; kayıt", () => {
    expect(idx).toContain("if (impactAlreadyApproved(records, items, st.iteration_count ?? 1, taskId)) {");
    expect(idx).toContain("runtime.state = { ...st, phase3_impact: { ...imp, awaiting_decision: true } }; await saveState(runtime.state); decision = await askImpactDecision(cfg, { items, indirectUnits: imp.indirect_units });");
    expect(idx).toContain("if (decision === \"continue\") await recordImpactApprovals(st, items, taskId);");
  });
  it("denetim kaydı biçimi", () => {
    expect(idx).toContain('event: "phase-3-impact",');
    expect(idx).toContain("`affected=${imp.affected.length} breaks=${esc.breaks} unrequested=${esc.unrequested} ` + `escalated=${esc.escalate ? \"evet\" : \"hayır\"} decision=${how}");
  });
  it("değiştireceğim ve vazgeç: iş bırakılır (tamamlanmış sayılmaz), yineleme durumu sıfırlanır; sohbet iptali aynı işlevi kullanır", () => {
    expect(idx).toContain("if (decision === \"continue\") return true; await cancelCurrentWork(); if (runtime.state) { runtime.state = { ...runtime.state, ...droppedIterationReset() };");
    expect(idx).toContain('if (outcome.action === "cancel_pipeline") { log.info("orchestrator", "pipeline cancelled"); await cancelCurrentWork();');
    expect(idx).toContain("await patchTask(runtime.state.project_root, runtime.currentTaskId, { status: \"dropped\", });");
    expect(idx).toContain("runtime.state = { ...runtime.state, ...droppedIterationReset() }; await saveState(runtime.state);");
  });
  it("sürdürme: cevap beklenirken kapandıysa Faz 3 yeniden koşmaz, aynı soru sorulur", () => {
    expect(idx).toContain(
      "if (state.phase3_impact?.awaiting_decision && !state.phase3_impact.decision && state.phase3_impact.iteration_started_at === state.iteration_started_at) {",
    );
  });
  it("Faz 3: harita şablona, şema haritaya göre, oluşturucu geçersiz girdiyi reddeder, onaydan önce sohbette, onayda kayıt", () => {
    // Prompt 293: harita güncel özellik listesiyle birlikte gider (renderMapWithCurrentFeatures haritayı aynen içerir).
    expect(p3).toContain("EXISTING_PROJECT_MAP: renderMapWithCurrentFeatures(this.existingMap, await readCurrentFeatures(this.state.project_root)),");
    expect(p3).toContain("tools: [writeBriefTool(this.existingMap), TOOL_APPROVAL],");
    expect(p3).toContain("if (!r.ok) throw new Error(r.error);");
    expect(p3).toContain("preApprovalHook: async (input) => { await this.showImpact(this.impactOf(input)); },");
    expect(p3).toContain("this.statePatch.phase3_impact = this.impactOf(outcome.writeInput);");
    const tmpl = oneLine(readFileSync(new URL("../../assets/templates/phase-03-brief.md", import.meta.url), "utf-8"));
    expect(tmpl).toContain("For EACH existing criterion below: does this request break it, change it, or put it at risk? Choose only from the list");
    expect(tmpl).toContain("{{EXISTING_PROJECT_MAP}}");
  });
  it("SDK yolu: oluşturulamayan yazma girdisi ajana hata olarak döner (CLI ile parite), sınırlı", () => {
    const sdk = oneLine(codeText(readFileSync(new URL("../src/base/production-schema-controller.ts", import.meta.url), "utf-8")));
    expect(sdk).toContain("is_error: true, content: `Output could not be rendered (");
    expect(sdk).toContain("if (renderFailures > MAX_RENDER_FAILURES) {");
    // İnceleme bulgusu: aynı turda reddedilen yazmadan sonraki onay çağrısı kullanıcıya gitmez.
    expect(sdk).toContain("} else if (tu.name === opts.production.approval_tool_name && renderFailedThisTurn) {");
  });
  it("Faz 4 ve Faz 9 bağlamı", () => {
    const p4 = oneLine(codeText(readFileSync(new URL("../src/phase-4.ts", import.meta.url), "utf-8")));
    expect(p4).toContain("ENGINEERING_BRIEF: engineeringBrief + impactForSpec(impactContextForAgent(this.state)),");
    const p9 = oneLine(codeText(readFileSync(new URL("../src/phase-9.ts", import.meta.url), "utf-8")));
    expect(p9).toContain("systemPrompt += eddGrounding + impactContextForAgent(this.state) + e2eContractSection(e2eContractFor(this.config.features));");
  });
});
