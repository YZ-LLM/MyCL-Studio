// Prompt 153 (Ümit'in isteği): Faz 3 her faz için model SINIFI + efor seçer; ilk sürümde plan yalnız Faz 8 ve Faz 9'da
// uygulanır. Sabit alt sınırlar, geçersiz planın görünür geri dönüşü, ayarlarda "sabit" seçimin ezilmemesi, öğrenme kaydı.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type ConfigFile, type MyclConfig, resolveSelectedModels } from "../src/config.js";
import { failedPhasesOf, sharedRecordsForRun, summarizeModelHistory, type SharedPhaseDuration } from "../src/cost-forecast.js";
import {
  escalatedModelEffort,
  appliedPlanEffort,
  PLAN_APPLIED_EVENT,
  planDomainOfPhase,
  PLAN_APPLIED_PHASES,
  planAppliedDetail,
  planAppliedFromEvents,
  planItemForDomain,
  resolvePhaseModelPlan,
} from "../src/escalation.js";
import type { State } from "../src/types.js";

const cfg = (sel: Record<string, unknown> = {}, effort = "max"): MyclConfig =>
  ({
    selected_models: { model_tiers: { strong: "claude-opus-5", balanced: "claude-sonnet-5", cheap: "claude-haiku-4-5" }, ...sel },
    claude_code_flags: { effort },
  }) as unknown as MyclConfig;
const plan = (items: Array<{ phase: number; tier: "strong" | "balanced" | "cheap"; effort: "low" | "medium" | "high" }>) =>
  ({
    iteration_count: 2,
    iteration_started_at: 500,
    phase_model_plan: { iteration: 2, iteration_started_at: 500, items: items.map((i) => ({ ...i, reason: "r" })) },
  }) as unknown as State;

describe("resolvePhaseModelPlan — doğrulama ve sabit alt sınırlar", () => {
  const phases = [4, 8, 9, 10, 13];
  it("Faz 8 ucuz + düşük olamaz; Faz 13 (güvenlik düzeltmesi) ucuz olamaz — görünür biçimde düzeltilir", () => {
    const r = resolvePhaseModelPlan(
      [
        { phase: 8, tier: "cheap", effort: "low", reason: "x" },
        { phase: 13, tier: "cheap", effort: "medium", reason: "y" },
        { phase: 9, tier: "cheap", effort: "high", reason: "z" },
      ],
      phases,
    );
    expect(r.items.find((i) => i.phase === 8)).toMatchObject({ tier: "balanced", effort: "low" });
    expect(r.items.find((i) => i.phase === 8)?.adjusted).toContain("Faz 8 ucuz + düşük olamaz");
    expect(r.items.find((i) => i.phase === 13)).toMatchObject({ tier: "balanced", adjusted: "alt sınır: cheap → balanced" });
    // prompt 158 (koşu 146): Faz 9 da dengelinin altına inemez
    expect(r.items.find((i) => i.phase === 9)).toMatchObject({ tier: "balanced", effort: "high", adjusted: "alt sınır: cheap → balanced" });
    expect(resolvePhaseModelPlan([{ phase: 9, tier: "strong", effort: "low", reason: "" }], phases).items[0]?.adjusted).toBeUndefined();
    // ucuz + orta Faz 8'de serbest
    expect(resolvePhaseModelPlan([{ phase: 8, tier: "cheap", effort: "medium", reason: "" }], phases).items[0]).toMatchObject({ tier: "cheap" });
  });
  it("geçersiz satır (bilinmeyen sınıf/efor, çalışmayan faz) atılır ve not düşer; o faz bugünkü seçime döner", () => {
    const r = resolvePhaseModelPlan(
      [
        { phase: 8, tier: "mythos", effort: "high", reason: "" },
        { phase: 9, tier: "strong", effort: "max", reason: "" },
        { phase: 6, tier: "strong", effort: "high", reason: "" },
      ],
      phases,
    );
    expect(r.items).toEqual([]);
    expect(r.notes.join(" | ")).toContain('Faz 8 planı geçersiz (sınıf "mythos"');
    expect(r.notes.join(" | ")).toContain('efor "max"');
    expect(r.notes.join(" | ")).toContain("çalışmayan faz (6)");
    expect(r.notes.join(" | ")).toContain("Faz 8 için plan yok — bugünkü seçimle koşar.");
  });
  it("plan yok ya da dizi değil → bütün fazlar bugünkü seçimle (görünür not)", () => {
    expect(resolvePhaseModelPlan(undefined, phases)).toEqual({
      items: [],
      notes: ["Faz planı yok ya da biçimi geçersiz — bütün fazlar bugünkü seçimle koşar."],
    });
  });
});

describe("escalatedModelEffort — plan yalnız Faz 8 ve 9'da uygulanır", () => {
  const st = plan([
    { phase: 4, tier: "cheap", effort: "low" },
    { phase: 8, tier: "balanced", effort: "medium" },
    { phase: 9, tier: "strong", effort: "high" },
  ]);
  it("Faz 8 ve 9 planı kullanır (sınıf → ayardaki model); öteki fazlar bugünkü seçim", () => {
    expect([...PLAN_APPLIED_PHASES].sort()).toEqual([8, 9]);
    expect(escalatedModelEffort(st, cfg(), "tdd-codegen")).toEqual({ modelId: "claude-sonnet-5", modelLabel: "Sonnet 5", effort: "medium", planned: true, planTier: "balanced" });
    expect(escalatedModelEffort(st, cfg(), "risk-review")).toMatchObject({ modelId: "claude-opus-5", effort: "high", planned: true });
    // Faz 4 planı uygulanmaz (yalnız kayıt) → bugünkü seçimle aynen
    expect(escalatedModelEffort(st, cfg(), "spec")).toEqual(escalatedModelEffort({} as State, cfg(), "spec"));
  });
  it("hata düzeltme kipi (tdd-fix) planı kullanmaz; bugünkü Faz 8 seçimiyle aynı", () => {
    expect(escalatedModelEffort(st, cfg(), "tdd-fix")).toEqual(escalatedModelEffort({} as State, cfg(), "tdd-codegen"));
  });
  it("ayarlarda \"sabit\" seçim plan tarafından ezilmez", () => {
    const fixed = cfg({ phase_plan_mode: "fixed" });
    expect(escalatedModelEffort(st, fixed, "tdd-codegen")).toEqual(escalatedModelEffort({} as State, fixed, "tdd-codegen"));
    expect(planItemForDomain(st, fixed, "tdd-codegen")).toBeUndefined();
  });
  it("prompt 158: gösterilen efor = uygulanan efor (ayar sınırı tek işlevde; ileti ve olay aynı değeri kullanır)", () => {
    const item = { phase: 8, tier: "balanced" as const, effort: "medium" as const, reason: "" };
    expect(appliedPlanEffort(item, cfg({}, "low"), "tdd-codegen")).toEqual({ effort: "low", capped: true });
    expect(appliedPlanEffort(item, cfg({}, "max"), "tdd-codegen")).toEqual({ effort: "medium", capped: false });
    expect(escalatedModelEffort(st, cfg({}, "low"), "tdd-codegen").effort).toBe(appliedPlanEffort(item, cfg({}, "low"), "tdd-codegen").effort);
    expect(planDomainOfPhase(8)).toBe("tdd-codegen");
    expect(planDomainOfPhase(9)).toBe("risk-review");
    expect(planDomainOfPhase(4)).toBeUndefined();
    const idx = readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8");
    expect(idx).toContain("const eff = applied && domain ? appliedPlanEffort(i, cfg, domain) : { effort: i.effort, capped: false };");
    expect(idx).toContain("(Ayarlar'daki efor sınırı)");
    // brifteki plan bölümü de aynı işlevden
    const p3 = readFileSync(new URL("../src/phase-3.ts", import.meta.url), "utf-8");
    expect(p3).toContain("const eff = applied && domain && config ? appliedPlanEffort(i, config, domain) : { effort: i.effort, capped: false };");
  });
  it("prompt 158: kayıt yokken Faz 3 varsayılanı korur; ucuzlatma yalnız kayıtta ilk seferde geçme varsa", () => {
    const p3 = readFileSync(new URL("../src/phase-3.ts", import.meta.url), "utf-8");
    expect(p3).toContain("If the history has NO result for a phase with a given class/effort, KEEP today's default for that phase");
    expect(p3).toContain("move a phase to a cheaper class ONLY when the history shows that phase passing first time");
    expect(p3).toContain("Phases 9 and 13 can not be cheap.");
    expect(p3).toContain("the applied effort of a phase can not exceed it.");
  });
  it("plan başka yinelemenin ise kullanılmaz; plan eforu kullanıcının efor ayarını aşmaz", () => {
    const stale = { ...st, iteration_started_at: 999 } as State;
    expect(planItemForDomain(stale, cfg(), "tdd-codegen")).toBeUndefined();
    expect(escalatedModelEffort(st, cfg({}, "low"), "risk-review").effort).toBe("low");
  });
  it("plan yokken bütün çağrılar bugünkü seçimle aynen (davranış regresyonu)", () => {
    for (const d of ["intent", "audit", "briefing", "spec", "ui-codegen", "db-design", "tdd-codegen", "risk-review"]) {
      const r = escalatedModelEffort({} as State, cfg(), d);
      expect(r.planned, d).toBeUndefined();
    }
  });
});

describe("öğrenme: ortak süre kaydına sınıf, efor ve ilk seferde geçme", () => {
  it("kayıt fazın GERÇEKTEN kullandığı sınıf + eforu olaydan okur (son olay; bozuk olay atlanır)", () => {
    const m = planAppliedFromEvents([
      { event: PLAN_APPLIED_EVENT, phase: 8, detail: planAppliedDetail("strong", "high") },
      { event: PLAN_APPLIED_EVENT, phase: 8, detail: planAppliedDetail("balanced", "low") },
      { event: PLAN_APPLIED_EVENT, phase: 9, detail: "tier=mythos effort=max" },
      { event: "phase-8-complete", phase: 8, detail: "tier=strong effort=high" },
    ]);
    expect([...m.entries()]).toEqual([[8, { tier: "balanced", effort: "low" }]]);
  });
  it("plan uygulanan fazda sınıf + efor, her fazda first_pass yazılır", () => {
    const recs = sharedRecordsForRun({
      verdict: "PASS",
      stack: "node-npm",
      iteration: 2,
      actual: new Map([
        [8, 60_000],
        [9, 30_000],
        [10, 10_000],
      ]),
      nowMs: 1,
      applied: new Map([[8, { tier: "balanced", effort: "medium" }]]),
      failedPhases: failedPhasesOf([
        { event: "phase-9-fail", phase: 9 },
        { event: "phase-8-complete", phase: 8 },
      ]),
    });
    expect(recs.find((r) => r.phase === 8)).toMatchObject({ tier: "balanced", effort: "medium", first_pass: true });
    expect(recs.find((r) => r.phase === 9)).toMatchObject({ first_pass: false });
    expect(recs.find((r) => r.phase === 9)?.tier).toBeUndefined();
    expect(recs.find((r) => r.phase === 10)).toMatchObject({ first_pass: true });
  });
  it("Faz 3 girdisi: aynı yığın + iş türü özeti (koşu, ilk seferde geçme, medyan)", () => {
    const r = (phase: number, tier: "strong" | "balanced", ms: number, fp: boolean, stack = "node-npm"): SharedPhaseDuration => ({
      ts: 1, stack, kind: "later", phase, duration_ms: ms, tier, effort: "medium", first_pass: fp,
    });
    const lines = summarizeModelHistory(
      [r(8, "balanced", 60_000, true), r(8, "balanced", 120_000, false), r(8, "strong", 60_000, true, "python-pip"), { ts: 1, stack: "node-npm", kind: "later", phase: 8, duration_ms: 1 }],
      "node-npm",
      "later",
    );
    expect(lines).toEqual(["Phase 8 · balanced · medium: 2 run(s), first-pass 1/2, median 1.5 min"]);
  });
});

const p8Src = () => readFileSync(new URL("../src/phase-8.ts", import.meta.url), "utf-8");

describe("ayarlar ve kablolama", () => {
  it("yeni ayarlar runtime'a taşınır; geçersiz değer düşer", () => {
    const base = { translator: "t", main: "m" };
    const ok = resolveSelectedModels({ selected_models: { ...base, phase_plan_mode: "fixed", phase_plan_preference: "quality" } } as ConfigFile);
    expect(ok.phase_plan_mode).toBe("fixed");
    expect(ok.phase_plan_preference).toBe("quality");
    const bad = resolveSelectedModels({ selected_models: { ...base, phase_plan_mode: "x", phase_plan_preference: "y" } } as unknown as ConfigFile);
    expect(bad.phase_plan_mode).toBeUndefined();
    expect(bad.phase_plan_preference).toBeUndefined();
  });
  it("Faz 3 planı duruma yazar; plan süre tahmininin yanında gösterilir; Faz 8 düzeltme kipi planı kullanmaz", () => {
    const p3 = readFileSync(new URL("../src/phase-3.ts", import.meta.url), "utf-8");
    expect(p3).toContain("const plan = resolvePhaseModelPlan(outcome.writeInput.phase_model_plan, proposed);");
    expect(p3).toContain("this.statePatch.phase_model_plan = {");
    expect(p3).toContain("initialUserMessage: `Begin Phase 3: write the engineering brief.\\n\\n${planInputs}`,");
    const idx = readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8");
    const est = idx.indexOf("state = await emitPhaseEstimateAfterBrief(state); // prompt 149");
    expect(idx.indexOf("emitPhaseModelPlan(state, cfg);", est)).toBeGreaterThan(est);
    expect(idx).toContain("failedPhases: failedPhasesOf(iterEvents),");
    expect(idx).toContain("const applied = planAppliedFromEvents(iterEvents);");
    const p9 = readFileSync(new URL("../src/phase-9.ts", import.meta.url), "utf-8");
    for (const src of [p8Src(), p9]) expect(src).toContain("event: PLAN_APPLIED_EVENT,");
    // brif "uygulanır" işareti ayara bağlı
    // prompt 158'den beri "uygulanır" koşulu tek değişkende (inceleme bulgusu: eski dize 158 sonrası kaynakta yoktu)
    expect(p3).toContain("const applied = PLAN_APPLIED_PHASES.has(i.phase) && !fixed;");
    expect(p3).toContain('(applied ? " *(uygulanır)*" : " *(yalnız kayıt)*")');
    const p8 = p8Src();
    expect(p8).toContain('escalatedModelEffort(this.state, this.config, this.isFixMode ? "tdd-fix" : "tdd-codegen")');
  });
});
