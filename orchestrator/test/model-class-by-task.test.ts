// Prompt 211 (Ümit'in kararı, 2026-12-09): model sınıfı işin türünden gelir. Planlayan ve denetleyen işler güçlü, kodu yazan
// ve düzelten işler dengeli sınıfla koşar; işi yapan model işi denetlemez. Efor kuralı sınıftan ayrıldı, iş türüne bağlı
// (sonuç aynı; tek bilinen fark Faz 7'nin tavanı). Faz 3'ün faz planı tümüyle kalktı; eski kayıtlar hatasız yok sayılır.

import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type ConfigFile, type MyclConfig, resolveSelectedModels } from "../src/config.js";
import {
  appendSharedPhaseDurations,
  readSharedPhaseDurations,
  sharedRecordsForRun,
  type SharedPhaseDuration,
} from "../src/cost-forecast.js";
import { escalatedModelEffort, resolveRiskReviewer } from "../src/escalation.js";
import { modelForTier, selectEffortForTask, selectModelForTask, TASK_RELEVANCE, type TaskKind } from "../src/model-catalog.js";
import { writeBriefTool } from "../src/phase-3.js";
import type { State } from "../src/types.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const STRONG = "claude-strong-test";
const BALANCED = "claude-balanced-test";
const TIERS = { strong: STRONG, balanced: BALANCED }; // prompt 214: iş sınıfı yalnız güçlü ve dengeli
const cfg = (effort: string | undefined = "max", tiers: Record<string, string> | undefined = TIERS): MyclConfig =>
  ({ selected_models: { model_tiers: tiers }, claude_code_flags: { effort } }) as unknown as MyclConfig;
const st = {} as State;
const src = (rel: string) => oneLine(codeText(readFileSync(new URL(rel, import.meta.url), "utf-8")));
const ALL_KINDS: TaskKind[] = [
  "classification", "translation", "orchestration", "intent", "design", "spec", "codegen", "review", "debug", "verification",
];

describe("(a) sınıf dağılımı — tablo tek yer", () => {
  it("TASK_RELEVANCE: niyet güçlü, kod üretimi dengeli; öteki satırlar aynen", () => {
    expect(TASK_RELEVANCE.intent.tier).toBe("strong");
    expect(TASK_RELEVANCE.codegen.tier).toBe("balanced");
    for (const k of ["design", "spec", "review", "debug"] as const) expect(TASK_RELEVANCE[k].tier, k).toBe("strong");
    for (const k of ["classification", "translation", "orchestration", "verification"] as const) {
      expect(TASK_RELEVANCE[k].tier, k).toBe("balanced");
    }
    for (const k of ALL_KINDS) expect(TASK_RELEVANCE[k].tier, k).not.toBe("cheap");
  });
  it("Faz 1, 2, 3, 4, 9 güçlü; Faz 5, 7, 8 ve düzeltme kipi dengeli; bilinmeyen domain güçlü", () => {
    for (const d of ["intent", "audit", "briefing", "spec", "risk-review"]) {
      expect(escalatedModelEffort(st, cfg(), d).modelId, d).toBe(STRONG);
    }
    for (const d of ["ui-codegen", "db-design", "tdd-codegen", "tdd-fix"]) {
      expect(escalatedModelEffort(st, cfg(), d).modelId, d).toBe(BALANCED);
    }
    expect(escalatedModelEffort(st, cfg(), "bilinmeyen-xyz").modelId).toBe(STRONG);
  });
  it("fazların dışındaki kullanıcılar: görsel tasarım ajanı ve paralel modül yazıcısı dengeli; Faz 0, kapı katmanı ve modül incelemesi güçlü", () => {
    expect(src("../src/visual-design-agent.ts")).toContain('escalatedModelEffort(state, config, "ui-codegen")');
    expect(src("../src/module-parallel/worker.ts")).toContain('selectModelForTask("codegen", config.selected_models.model_tiers).modelId');
    expect(selectModelForTask("codegen", TIERS).modelId).toBe(BALANCED);
    expect(src("../src/phase-0.ts")).toContain('selectModelForTask("debug", this.config.selected_models.model_tiers)');
    expect(src("../src/gate-overlay/llm.ts")).toContain('selectModelForTask("review", config.selected_models.model_tiers).modelId');
    expect(src("../src/module-parallel/review.ts")).toContain('selectModelForTask("review", config.selected_models.model_tiers).modelId');
    expect(selectModelForTask("debug", TIERS).modelId).toBe(STRONG);
    expect(selectModelForTask("review", TIERS).modelId).toBe(STRONG);
  });
  it("varsayılan ayarda (katman seçilmemiş) kodu dengeli, denetimi güçlü katalog modeli yapar; ikisi farklı", () => {
    // Boş nesne: açık `undefined` varsayılan parametreyi (test katmanları) devreye sokardı.
    const writer = escalatedModelEffort(st, cfg("max", {}), "tdd-codegen").modelId;
    const reviewer = escalatedModelEffort(st, cfg("max", {}), "risk-review").modelId;
    expect(writer).toBe(modelForTier("balanced").id);
    expect(reviewer).toBe(modelForTier("strong").id);
    expect(writer).not.toBe(reviewer);
  });
});

describe("(b) efor kuralı iş türünden — sonuç aynı", () => {
  it("max ayarında: niyet high, kod üretimi ve inceleme xhigh, spec/tasarım/hata ayıklama max", () => {
    expect(selectEffortForTask("intent", "max")).toBe("high");
    expect(selectEffortForTask("codegen", "max")).toBe("xhigh");
    expect(selectEffortForTask("review", "max")).toBe("xhigh");
    for (const k of ["spec", "design", "debug"] as const) expect(selectEffortForTask(k, "max"), k).toBe("max");
    for (const k of ["classification", "translation", "orchestration", "verification"] as const) {
      expect(selectEffortForTask(k, "max"), k).toBe("high");
    }
  });
  it("açık düşük seçim hiçbir iş türünde yükseltilmez", () => {
    for (const k of ALL_KINDS) {
      expect(selectEffortForTask(k, "low"), k).toBe("low");
      expect(selectEffortForTask(k, "medium"), k).toBe("medium");
    }
  });
  it("ultracode bugünkü gibi: tam efor alan işlerde korunur, ötekilerde high", () => {
    for (const k of ["design", "spec", "debug", "codegen", "review"] as const) expect(selectEffortForTask(k, "ultracode"), k).toBe("ultracode");
    for (const k of ["intent", "classification", "translation", "orchestration", "verification"] as const) {
      expect(selectEffortForTask(k, "ultracode"), k).toBe("high");
    }
  });
  it("fazlarda: Faz 1 high (güçlü sınıfa geçse de), Faz 3 max, Faz 7 tavanı artık xhigh (bilinen tek fark)", () => {
    expect(escalatedModelEffort(st, cfg("max"), "intent").effort).toBe("high");
    expect(escalatedModelEffort(st, cfg("max"), "briefing").effort).toBe("max");
    expect(escalatedModelEffort(st, cfg("max"), "spec").effort).toBe("max");
    expect(escalatedModelEffort(st, cfg("max"), "db-design").effort).toBe("xhigh");
    expect(escalatedModelEffort(st, cfg("max"), "tdd-codegen").effort).toBe("xhigh");
    expect(escalatedModelEffort(st, cfg("max"), "risk-review").effort).toBe("xhigh");
  });
  it("efor kararı sınıf tablosuna bakmaz", () => {
    const mc = codeText(readFileSync(new URL("../src/model-catalog.ts", import.meta.url), "utf-8"));
    const start = mc.indexOf("export function selectEffortForTask(");
    const next = mc.indexOf("export ", start + 10);
    const body = mc.slice(start, next === -1 ? undefined : next);
    expect(body).toContain("FULL_EFFORT_TASKS.has(taskKind)");
    expect(body).not.toContain("TASK_RELEVANCE");
  });
});

describe("(c) üç çağrı yeri ana model yerine tabloya bağlı", () => {
  it("kapı düzeltmesi kod üretimi (dengeli); düşman testi ve gerçek uygulama doğrulaması inceleme (güçlü)", () => {
    const ga = src("../src/gate-autofix.ts");
    expect(ga).toContain('modelId: selectModelForTask("codegen", config.selected_models.model_tiers).modelId,');
    expect(ga).not.toContain("modelId: config.selected_models.main");
    const adv = src("../src/adversarial-test.ts");
    expect(adv).toContain('modelId: selectModelForTask("review", config.selected_models.model_tiers).modelId,');
    expect(adv).not.toContain("config.selected_models.main");
    const vf = src("../src/verify-feature.ts");
    const line = 'const modelId = selectModelForTask("review", config.selected_models.model_tiers).modelId;';
    expect(vf.split(line).length - 1).toBe(2);
    expect(vf).not.toContain("config.selected_models.main");
    // ayrı sınıf modelleriyle: düzeltici dengeli, denetleyen ikisi güçlü
    expect(selectModelForTask("codegen", TIERS).modelId).toBe(BALANCED);
    expect(selectModelForTask("review", TIERS).modelId).toBe(STRONG);
  });
  it("yalnız model değişti: anahtar, araç listesi ve süre sınırı aynen", () => {
    const ga = src("../src/gate-autofix.ts");
    expect(ga).toContain("apiKey: config.api_keys.main,");
    expect(ga).toContain('allowed_tool_names: ["Read", "Edit", "Grep", "Glob"],');
    const adv = src("../src/adversarial-test.ts");
    expect(adv).toContain('allowedTools: ["Read", "Write", "Edit", "Bash", "Glob", "Grep"],');
    expect(adv).toContain("wallClockMs: 900_000,");
    expect(src("../src/verify-feature.ts").split("const apiKey = config.api_keys.main;").length - 1).toBe(2);
  });
});

describe("(d) Faz 3 planı kalktı; eski kayıtlar hatasız yok sayılır", () => {
  it("Faz 3 şemasında plan alanı yok; ilk ileti plan girdisi taşımaz; brifte plan bölümü yok", () => {
    const props = (writeBriefTool({ kind: "none", reason: "x" }).input_schema as { properties: Record<string, unknown> }).properties;
    expect(Object.keys(props)).not.toContain("phase_model_plan");
    const p3 = src("../src/phase-3.ts");
    expect(p3).toContain('initialUserMessage: "Begin Phase 3: write the engineering brief.",');
    expect(p3).not.toContain("phase_model_plan");
    expect(p3).not.toContain("Faz model planı");
  });
  it("durumda eski plan olsa da Faz 8 dengeli, Faz 9 güçlü modelle ve Ayarlar'daki eforla koşar", () => {
    const old = {
      iteration_count: 2,
      iteration_started_at: 500,
      phase_model_plan: {
        iteration: 2,
        iteration_started_at: 500,
        items: [
          { phase: 8, tier: "cheap", effort: "low", reason: "r" },
          { phase: 9, tier: "balanced", effort: "low", reason: "r" },
        ],
      },
    } as unknown as State;
    expect(escalatedModelEffort(old, cfg("max"), "tdd-codegen")).toEqual(escalatedModelEffort(st, cfg("max"), "tdd-codegen"));
    expect(escalatedModelEffort(old, cfg("max"), "tdd-codegen")).toMatchObject({ modelId: BALANCED, effort: "xhigh" });
    expect(escalatedModelEffort(old, cfg("max"), "risk-review")).toMatchObject({ modelId: STRONG, effort: "xhigh" });
    const r = resolveRiskReviewer(old, cfg("max"));
    expect(r).toMatchObject({ writerId: BALANCED, reason: "unchanged" });
    expect(r.reviewer).toEqual({ modelId: STRONG, modelLabel: escalatedModelEffort(st, cfg(), "risk-review").modelLabel, effort: "xhigh" });
  });
  it("eski config alanları runtime'a ulaşmaz, hata da vermez", () => {
    const sel = resolveSelectedModels({
      selected_models: { translator: "t", main: "m", phase_plan_mode: "fixed", phase_plan_preference: "quality" },
    } as unknown as ConfigFile);
    expect(sel.main).toBe("m");
    expect(Object.keys(sel)).not.toContain("phase_plan_mode");
    expect(Object.keys(sel)).not.toContain("phase_plan_preference");
  });
  it("yeni süre kaydı plan alanlarını yazmaz", () => {
    const recs = sharedRecordsForRun({ verdict: "PASS", stack: "s", iteration: 2, actual: new Map([[8, 60_000], [9, 30_000]]), nowMs: 1 });
    for (const r of recs) {
      for (const k of ["tier", "effort", "first_pass"]) expect(Object.keys(r), k).not.toContain(k);
    }
  });
  describe("ortak süre kaydındaki eski satırlar", () => {
    let home = "";
    const prev = process.env.MYCL_HOME;
    beforeEach(async () => {
      home = await mkdtemp(join(tmpdir(), "mycl-p211-"));
      process.env.MYCL_HOME = home;
    });
    afterEach(async () => {
      if (prev === undefined) delete process.env.MYCL_HOME;
      else process.env.MYCL_HOME = prev;
      await rm(home, { recursive: true, force: true });
    });
    it("eski tier, effort, first_pass alanlı satır hatasız okunur; süre kullanılmaya devam eder", async () => {
      const oldRow = { ts: 1, stack: "s", kind: "later", phase: 8, duration_ms: 60_000, tier: "cheap", effort: "low", first_pass: true };
      await appendSharedPhaseDurations([oldRow as unknown as SharedPhaseDuration]);
      const rows = await readSharedPhaseDurations();
      expect(rows.map((r) => [r.phase, r.duration_ms])).toEqual([[8, 60_000]]);
    });
  });
  it("plan iletisi, plan olayı, '(Faz 3 planı)' eki ve iki Ayarlar kutusu yok; Faz 9 denetçi satırı ve kaydı duruyor", () => {
    const idx = src("../src/index.ts");
    for (const s of ["emitPhaseModelPlan", "phase_plan_mode", "phase_plan_preference", "planAppliedFromEvents", "failedPhasesOf"]) {
      expect(idx, s).not.toContain(s);
    }
    const p8 = src("../src/phase-8.ts");
    const p9 = src("../src/phase-9.ts");
    for (const s of ["PLAN_APPLIED_EVENT", "planAppliedDetail", "(Faz 3 planı"]) {
      expect(p8, s).not.toContain(s);
      expect(p9, s).not.toContain(s);
    }
    expect(p8).toContain("event: PHASE8_WRITER_EVENT,");
    expect(p9).toContain('event: "phase-9-reviewer-model",');
    expect(p9).toContain("const line = reviewerChoiceLine(r);");
    const settings = src("../../src/components/Settings.tsx");
    expect(settings).not.toContain("settings-phase-plan-mode");
    expect(settings).not.toContain("settings-phase-plan-preference");
    expect(src("../../src/App.tsx")).not.toContain("phase_plan_mode");
  });
});
