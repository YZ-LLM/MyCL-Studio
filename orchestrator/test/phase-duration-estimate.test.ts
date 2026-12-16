// Prompt 149 (Ümit'in isteği): iş başlamadan faz başına süre tahmini (kayıtlardan; model tahmin etmez), iş bitince tahmin ile
// gerçeğin karşılaştırılması, yalnız PASS biten akışların sürelerinin ortak kayda eklenmesi (tahmin zamanla öğrenir).

import { mkdtemp, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  adjustPhase8ForAcceptanceCriteria,
  appendSharedPhaseDurations,
  comparePhaseDurations,
  ESTIMATE_PHASES,
  estimatePhaseDurations,
  iterationKindOf,
  phaseDurationsOfIteration,
  predictPipelineCost,
  readSharedPhaseDurations,
  renderComparisonTable,
  renderEstimateMessage,
  runComparisonTable,
  sharedRecordsForRun,
  type SharedPhaseDuration,
} from "../src/cost-forecast.js";
import { PHASE_BUDGET_MIN } from "../src/phase-budget.js";
import type { CostRecord, PhaseId } from "../src/types.js";

const MIN = 60_000;
const cost = (phase: number, iteration: number, duration_ms: number): CostRecord =>
  ({ ts: 1, phase: phase as PhaseId, iteration, duration_ms, turns: 0, input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }) as CostRecord;
const shared = (phase: number, kind: "first" | "later", duration_ms: number, stack = "node-npm", ac_count?: number): SharedPhaseDuration => ({
  ts: 1,
  stack,
  kind,
  phase,
  duration_ms,
  ...(ac_count ? { ac_count } : {}),
});
const est = (input: Partial<Parameters<typeof estimatePhaseDurations>[0]> = {}) =>
  estimatePhaseDurations({ projectCosts: [], currentIteration: 1, shared: [], stack: "node-npm", skip: new Set(), ...input });

describe("estimatePhaseDurations — kaynak sırası proje → ortak kayıt → başlangıç", () => {
  it("Faz 6 dışarıda; atlanan faz 0", () => {
    expect(ESTIMATE_PHASES).not.toContain(6);
    const r = est({ skip: new Set([5, 7]) });
    expect(r.find((e) => e.phase === 6)).toBeUndefined();
    expect(r.find((e) => e.phase === 5)).toEqual({ phase: 5, ms: 0, source: "skipped" });
  });
  it("kayıt yoksa başlangıç: bütçenin üçte biri (tablo tek kaynak)", () => {
    expect(est().find((e) => e.phase === 8)).toEqual({ phase: 8, ms: Math.round((PHASE_BUDGET_MIN[8] * MIN) / 3), source: "baseline" });
  });
  it("ortak kayıt: aynı yığın + iş türü medyanı; başka yığın ya da iş türü sayılmaz", () => {
    const sh = [shared(8, "first", 6 * MIN), shared(8, "first", 8 * MIN), shared(8, "first", 10 * MIN), shared(8, "later", 1 * MIN), shared(8, "first", 99 * MIN, "python-pip")];
    expect(est({ shared: sh }).find((e) => e.phase === 8)).toEqual({ phase: 8, ms: 8 * MIN, source: "shared" });
    expect(est({ shared: sh, currentIteration: 3 }).find((e) => e.phase === 8)).toEqual({ phase: 8, ms: 1 * MIN, source: "shared" });
  });
  it("yığın henüz belli değilse (yeni proje, Faz 3'te \"unknown\") bütün yığınların aynı iş türü kayıtları sayılır", () => {
    const sh = [shared(8, "first", 6 * MIN), shared(8, "first", 10 * MIN, "python-pip"), shared(8, "later", 99 * MIN)];
    expect(est({ shared: sh, stack: "unknown" }).find((e) => e.phase === 8)).toEqual({ phase: 8, ms: 8 * MIN, source: "shared" });
  });
  it("proje kaydı önce gelir; yineleme başına girişler toplanır; şimdiki yineleme ve öteki iş türü sayılmaz", () => {
    const costs = [cost(8, 2, 2 * MIN), cost(8, 2, 1 * MIN), cost(8, 3, 5 * MIN), cost(8, 1, 40 * MIN), cost(8, 4, 30 * MIN)];
    // şimdiki yineleme 4 (sonraki tür): 2 → 3 dk, 3 → 5 dk; 1 (ilk tür) ve 4 (şimdiki) sayılmaz → medyan 4 dk
    expect(est({ projectCosts: costs, currentIteration: 4, shared: [shared(8, "later", 99 * MIN)] }).find((e) => e.phase === 8)).toEqual({
      phase: 8,
      ms: 4 * MIN,
      source: "project",
    });
    expect(iterationKindOf(1)).toBe("first");
    expect(iterationKindOf(2)).toBe("later");
    expect(phaseDurationsOfIteration(costs, 2).get(8)).toBe(3 * MIN);
  });
});

describe("Faz 8 kabul ölçütü orantısı ve ileti", () => {
  it("yalnız ortak kayıttan gelen tahmin ve ölçüt sayısı bilinen kayıt varsa orantılanır", () => {
    const sh = [shared(8, "first", 10 * MIN, "node-npm", 5), shared(8, "first", 12 * MIN, "node-npm", 6)];
    const adj = adjustPhase8ForAcceptanceCriteria({ estimate: { phase: 8, ms: 11 * MIN, source: "shared" }, acCount: 10, shared: sh, stack: "node-npm", kind: "first" });
    expect(adj).toEqual({ phase: 8, ms: 20 * MIN, source: "shared" });
    expect(adjustPhase8ForAcceptanceCriteria({ estimate: { phase: 8, ms: 11 * MIN, source: "project" }, acCount: 10, shared: sh, stack: "node-npm", kind: "first" })).toBeNull();
    expect(adjustPhase8ForAcceptanceCriteria({ estimate: { phase: 8, ms: 11 * MIN, source: "shared" }, acCount: 10, shared: [shared(8, "first", 10 * MIN)], stack: "node-npm", kind: "first" })).toBeNull();
  });
  it("tahmin iletisi kaynağı yazar; 20 dakikayı aşınca açıkça söyler", () => {
    const m = renderEstimateMessage(est({ skip: new Set([7]) }));
    expect(m).toContain("• Faz 8: ~10 dk (başlangıç tahmini)");
    expect(m).toContain("• Atlanacak: Faz 7");
    expect(m).toContain("⚠️ Tahmin 20 dakikayı aşıyor");
    const small = renderEstimateMessage([{ phase: 1, ms: 2 * MIN, source: "project" }]);
    expect(small).toContain("• Faz 1: ~2 dk (bu projenin geçmişi)");
    expect(small).not.toContain("20 dakikayı aşıyor");
  });
});

describe("karşılaştırma ve ortak kayıt", () => {
  it("tahminin iki katını aşan fazda kayıttan neden (düşüş olayları + kapı içi düzeltme)", () => {
    const estimates = [
      { phase: 10, ms: 1 * MIN, source: "project" as const },
      { phase: 13, ms: 2 * MIN, source: "shared" as const },
      { phase: 7, ms: 0, source: "skipped" as const },
    ];
    const actual = new Map([[10, 3 * MIN], [13, 3 * MIN]]);
    const audit = [
      { phase: 10, event: "code-quality-fail" },
      { phase: 10, event: "phase-10-complete", detail: "gate_autofix_resolved" },
      { phase: 13, event: "security-pass" },
    ];
    const rows = comparePhaseDurations(estimates, actual, audit);
    expect(rows.map((r) => r.phase)).toEqual([10, 13]); // atlanan ve koşmayan faz tabloya girmez
    expect(rows[0].reason).toBe("1 düşüş (code-quality-fail), 1 kapı içi düzeltme");
    expect(rows[1].reason).toBeUndefined(); // 3 dk ≤ 2×2 dk
    const t = renderComparisonTable(rows);
    expect(t).toContain("| Faz | Tahmin | Gerçek | Fark |");
    expect(t).toContain("| 10 | 1 | 3 | +2 — 1 düşüş (code-quality-fail), 1 kapı içi düzeltme |");
    expect(t).toContain("| Toplam | 3 | 6 | +3 |");
  });
  it("yalnız PASS biten akışın süreleri ortak kayda girer; Faz 8'e ölçüt sayısı eklenir", () => {
    const actual = new Map([[1, 1 * MIN], [6, 9 * MIN], [8, 5 * MIN]]);
    expect(sharedRecordsForRun({ verdict: "PARTIAL", stack: "s", iteration: 1, actual, nowMs: 5 })).toEqual([]);
    expect(sharedRecordsForRun({ verdict: undefined, stack: "s", iteration: 1, actual, nowMs: 5 })).toEqual([]);
    expect(sharedRecordsForRun({ verdict: "PASS", stack: "s", iteration: 2, actual, acCount: 4, nowMs: 5 })).toEqual([
      { ts: 5, stack: "s", kind: "later", phase: 1, duration_ms: 1 * MIN },
      { ts: 5, stack: "s", kind: "later", phase: 8, duration_ms: 5 * MIN, ac_count: 4 },
    ]);
  });
  describe("ortak kayıt dosyası (~/.mycl; testte geçici ev)", () => {
    let home = "";
    const prev = process.env.MYCL_HOME;
    beforeEach(async () => {
      home = await mkdtemp(join(tmpdir(), "mycl-pd-"));
      process.env.MYCL_HOME = home;
    });
    afterEach(async () => {
      if (prev === undefined) delete process.env.MYCL_HOME;
      else process.env.MYCL_HOME = prev;
      await rm(home, { recursive: true, force: true });
    });
    it("yoksa boş; eklenen satırlar okunur (append-only)", async () => {
      expect(await readSharedPhaseDurations()).toEqual([]);
      await appendSharedPhaseDurations([shared(1, "first", 60_000)]);
      await appendSharedPhaseDurations([shared(2, "first", 30_000)]);
      expect((await readSharedPhaseDurations()).map((r) => r.phase)).toEqual([1, 2]);
    });
  });
});

describe("davranış regresyonu ve kablolama", () => {
  it("predictPipelineCost aynen", () => {
    expect(predictPipelineCost([cost(1, 1, 60_000)], [1, 2])).toEqual({ total_tokens: 0, total_duration_ms: 120_000, known_phases: 1, pipeline_phases: 2, reliable: false });
  });
  it("Faz 3 sonrası tahmin, Faz 4'te Faz 8 güncellemesi, akış sonunda karşılaştırma + kayıt", () => {
    const src = readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8");
    const f3 = src.indexOf('emitChatMessage("system", "Faz 3 tamamlandı — mühendislik brifi yazıldı.");');
    expect(src.indexOf("state = await emitPhaseEstimateAfterBrief(state);", f3)).toBeGreaterThan(f3);
    const f4 = src.indexOf('emitChatMessage("system", "Faz 4 tamamlandı — spec onaylandı.");');
    expect(src.indexOf("state = await adjustPhase8EstimateAfterSpec(state);", f4)).toBeGreaterThan(f4);
    const end = src.indexOf("const endVerdict = await emitPipelineEndSummary(state);");
    expect(src.indexOf("await reportPhaseEstimateAtPipelineEnd(state, endVerdict?.verdict);", end)).toBeGreaterThan(end);
    expect(src).toContain("tahmin için yeterli kayıt yok");
  });
  it("kapsam uygulanınca tahmin yenilenir (zorunlu Faz 7 dahil akışın kapsam kararıyla); kayıt yineleme başına bir kez", () => {
    const src = readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8");
    // Prompt 269: kapsam sorusu kalktı; önerilen set sormadan uygulanır, tahmin aynı yerde yenilenir, sonra Faz 3 kapanır.
    const scope = src.indexOf("emitChatMessage(\"system\", `🗺️ Bu istekte koşacak fazlar: ${proposed.map((p) => `Faz ${p}`).join(\", \")}.`);");
    expect(scope).toBeGreaterThan(0);
    const refresh = src.indexOf("state = await refreshPhaseEstimateForScope(state);", scope);
    expect(refresh).toBeGreaterThan(scope);
    expect(src.indexOf("await recordPhaseComplete(3);", scope)).toBeGreaterThan(refresh);
    const skipFn = src.slice(src.indexOf("async function estimateSkipSet("), src.indexOf("async function refreshPhaseEstimateForScope("));
    expect(skipFn).toContain("phaseScopeDecision(");
    expect(skipFn).toContain("collectSchemaFiles(");
    const report = src.slice(src.indexOf("async function reportPhaseEstimateAtPipelineEnd("));
    expect(report.indexOf("state.phase_durations_recorded === recordKey")).toBeGreaterThan(0);
    expect(report.indexOf("state.phase_durations_recorded === recordKey")).toBeLessThan(report.indexOf("appendSharedPhaseDurations("));
    expect(src).toContain("Faz 8 tahmini güncellenemedi");
  });
});

// Prompt 280 (deneme 299): sürdürülen işte tablo işin bütün ömrünü topluyordu (tablo 28 dk, koşunun duvar saati 14 dk).
describe("süre tablosu yalnız bu koşuyu sayar; ömür ayrı satır", () => {
  const at = (phase: number, ts: number, duration_ms: number): CostRecord => ({ ...cost(phase, 9, duration_ms), ts });
  const estimates = [1, 8, 9].map((phase) => ({ phase, ms: 5 * MIN, source: "project" as const }));
  const costs = [at(1, 100, 4 * MIN), at(8, 200, 10 * MIN), at(8, 1_000, 6 * MIN), at(9, 1_100, 3 * MIN)];
  it("pencere: yalnız o andan sonra yazılan kayıtlar; varsayılan bütün yineleme", () => {
    expect(phaseDurationsOfIteration(costs, 9).get(8)).toBe(16 * MIN);
    expect(phaseDurationsOfIteration(costs, 9, 500).get(8)).toBe(6 * MIN);
    expect(phaseDurationsOfIteration(costs, 9, 500).has(1)).toBe(false);
  });
  it("sürdürülen iş: bu koşunun satırları, önceden biten fazın tahmini düşer, ömür ayrı satır", () => {
    const audit = [
      { ts: 300, phase: 16, event: "realapp-verify-timing", detail: `ms=${2 * MIN}` },
      { ts: 1_200, phase: 16, event: "realapp-verify-timing", detail: `ms=${1 * MIN}` },
    ];
    const t = runComparisonTable({
      estimates,
      lifetimeActual: phaseDurationsOfIteration(costs, 9),
      runActual: phaseDurationsOfIteration(costs, 9, 500),
      audit,
      since: 500,
    });
    expect(t).not.toMatch(/^\| 1 \|/m);
    expect(t).toContain("| Toplam (bu koşu) | 10 | 10 |");
    expect(t).toContain("| İşin tamamı (önceki koşular dahil) | | 26 | |");
  });
  it("sürdürülmeyen koşu: tablo bugünküyle aynı, ömür satırı yok", () => {
    const life = phaseDurationsOfIteration(costs, 9);
    const t = runComparisonTable({ estimates, lifetimeActual: life, runActual: life, audit: [], since: 0 });
    expect(t).toBe(renderComparisonTable(comparePhaseDurations(estimates, life, [])));
    expect(t).not.toContain("İşin tamamı");
  });
  it("kablolama: iş bitti satırı bu koşuyu da yazar; ömür süresi aynen", () => {
    const idx = readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8");
    expect(idx).toContain("Math.max(task.started_at, PROCESS_STARTED_AT)");
    expect(idx).toContain("`, bu koşu ${fmtMinutes(runMs)} dk`");
    expect(idx).toContain("` sure_ms=${elapsedMs ?? \"?\"} kosu_ms=${runMs ?? \"?\"} tahmin_ms=${task.estimate_ms ?? \"?\"}`");
  });
});
