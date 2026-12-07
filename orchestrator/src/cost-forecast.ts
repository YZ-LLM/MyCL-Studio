// cost-forecast — tam pipeline (1-17 faz) token+süre öngörüsü.
//
// YZLLM 2026-07-01: eski öngörü `avgTotal × 17` (TokenTimelinePanel) tekdüze ekstrapolasyondu —
// koşan fazların ortalaması (ağır Faz 8/9/15 ile şişer) × 17 → tüm fazlara yayılıp %54 fazla verdi.
// Fazlar ÇOK farklı maliyet profilli (ağır LLM 70-112K; mekanik gate 0-16K). Doğru öngörü:
// HER fazın KENDİ geçmiş maliyetini (medyan — outlier-dayanıklı) topla; hiç koşmamış fazı
// bilinen fazların GENEL medyanıyla doldur (sınıf-medyanı DEĞİL: LLM sınıfı ucuz-pahalı ayırmıyor →
// ağır-ekstrapolasyon regresyonu; genel medyan regresyon-güvenli, kısmi-iterasyonda şişmez).
// Güvenilirlik (kaç faz gerçek veriye dayanıyor) GÖRÜNÜR (uydurma kesinlik yok).

import type { CostRecord } from "./types.js";
import { promises as fsp } from "node:fs";
import { join as pathJoin } from "node:path";
import { globalConfigDir } from "./paths.js";
import { fmtMin, PHASE_BUDGET_MIN } from "./phase-budget.js";

export interface PipelinePrediction {
  /** Öngörülen toplam token (giriş+çıkış). */
  total_tokens: number;
  /** Öngörülen toplam LLM süresi (ms). */
  total_duration_ms: number;
  /** Kaç faz GERÇEK cost verisine dayandı (kalanı genel-medyan tahmini). */
  known_phases: number;
  /** Öngörüye giren toplam faz sayısı (tam pipeline = 17). */
  pipeline_phases: number;
  /** Yeterli veri var mı (az veride "kaba" işaretlensin — uydurma kesinlik yok). */
  reliable: boolean;
}

/** Medyan (outlier-dayanıklı; ortalama tek ağır koşuyla şişer). Boş → 0. */
function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

/**
 * SAF: cost geçmişinden tam-pipeline öngörüsü. `pipelinePhaseIds` = öngörüye girecek fazlar (tam build = 1..17;
 * Faz 0 debug hariç). Her faz için o fazın TÜM iterasyonlardaki medyan token+süresi; hiç verisi olmayan faz →
 * bilinen fazların genel medyanı (regresyon-güvenli). Veri yoksa null (panel "yeterli veri yok" gösterir).
 */
export function predictPipelineCost(
  costs: CostRecord[],
  pipelinePhaseIds: number[],
): PipelinePrediction | null {
  if (pipelinePhaseIds.length === 0 || costs.length === 0) return null;
  const ids = new Set(pipelinePhaseIds);

  // Faz bazlı grupla (yalnız pipeline fazları; Faz 0 gibi pipeline-dışı kayıtlar öngörüye girmez).
  const byPhase = new Map<number, { totals: number[]; durs: number[] }>();
  for (const c of costs) {
    if (!ids.has(c.phase)) continue;
    const e = byPhase.get(c.phase) ?? { totals: [], durs: [] };
    e.totals.push(c.input_tokens + c.output_tokens);
    e.durs.push(c.duration_ms ?? 0);
    byPhase.set(c.phase, e);
  }
  if (byPhase.size === 0) return null;

  const phaseTotal = new Map<number, number>();
  const phaseDur = new Map<number, number>();
  for (const [p, e] of byPhase) {
    phaseTotal.set(p, median(e.totals));
    phaseDur.set(p, median(e.durs));
  }
  // Hiç-koşmamış faz için genel medyan (bilinen faz-medyanları üzerinden). Sınıf-medyanı DEĞİL —
  // ağır LLM fazları (codegen/qa) eksik fazlara yayılıp şişirmesin (kısmi-iterasyon regresyon önlemi).
  const overallTotal = median([...phaseTotal.values()]);
  const overallDur = median([...phaseDur.values()]);

  let total = 0;
  let dur = 0;
  let known = 0;
  for (const id of ids) {
    if (phaseTotal.has(id)) {
      total += phaseTotal.get(id)!;
      dur += phaseDur.get(id)!;
      known++;
    } else {
      total += overallTotal;
      dur += overallDur;
    }
  }

  return {
    total_tokens: Math.round(total),
    total_duration_ms: Math.round(dur),
    known_phases: known,
    pipeline_phases: ids.size,
    reliable: known >= 3,
  };
}

// ───────── Faz başına süre tahmini ve karşılaştırma (prompt 149) ─────────
// Ümit'in isteği: "faz 3 ya da faz 4 de yapılacak işin her adımının zaman maliyetini de söylese harika olurdu … faz 17 bitince
// de zaman maliyetleri tuttu mu ona bakarız. böylece zamanla hangi işi ne kadar zamanda yaptığını daha iyi bilir mycl." Model
// tahmin ETMEZ; MyCL kayıttan hesaplar. Kaynak sırası: (a) bu projenin `cost.jsonl`'ı (aynı iş türü), (b) ortak kayıt
// (`~/.mycl/phase-durations.jsonl`; yığın + iş türü anahtarlı), (c) `phase-budget.ts` tablosundan başlangıç değeri (bütçenin üçte
// biri; tablo tek kaynak). Faz 6 tahmine girmez (kullanıcı bekler); atlanacak faz 0.


/** İş türü: projenin ilk yinelemesi (sıfırdan kurulum) ile sonraki yinelemeler (var olan projede fazlar kısa) ayrı tutulur. */
export type IterationKind = "first" | "later";
export function iterationKindOf(iteration: number): IterationKind {
  return iteration <= 1 ? "first" : "later";
}

/** Ortak kayıt satırı (yalnız PASS biten akışların gerçek süreleri). */
export interface SharedPhaseDuration {
  ts: number;
  stack: string;
  kind: IterationKind;
  phase: number;
  duration_ms: number;
  /** Kabul ölçütü sayısı (Faz 8 tahminini orantılamak için; biliniyorsa). */
  ac_count?: number;
  /** Prompt 153: fazın kullandığı model sınıfı ve efor (Faz 3 planı uygulandıysa) — Faz 3 planı bu kayıttan öğrenir. */
  tier?: "strong" | "balanced" | "cheap";
  effort?: "low" | "medium" | "high";
  /** Prompt 153: faz bu yinelemede düşüş olmadan ilk seferde geçti mi (`-fail` olayı yok). */
  first_pass?: boolean;
}

export type EstimateSource = "project" | "shared" | "baseline" | "skipped";

export interface PhaseEstimate {
  phase: number;
  ms: number;
  source: EstimateSource;
}

/** Tahmine giren fazlar: 1-17, Faz 6 hariç (kullanıcının incelemesini bekler). */
export const ESTIMATE_PHASES: readonly number[] = [1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];

/** SAF: bir yinelemedeki faz süreleri (aynı fazın birden çok girişi toplanır). */
export function phaseDurationsOfIteration(costs: readonly CostRecord[], iteration: number): Map<number, number> {
  const out = new Map<number, number>();
  for (const c of costs) {
    if (c.iteration !== iteration || typeof c.duration_ms !== "number") continue;
    out.set(c.phase, (out.get(c.phase) ?? 0) + c.duration_ms);
  }
  return out;
}

/**
 * SAF: faz başına tahmin. `projectCosts`'tan şimdiki yineleme hariç, AYNI iş türündeki yinelemelerin faz süreleri (yineleme
 * başına toplam) medyanlanır; yoksa ortak kaydın bu yığın + iş türü medyanı; o da yoksa bütçenin üçte biri. `skip` fazları 0.
 */
export function estimatePhaseDurations(input: {
  projectCosts: readonly CostRecord[];
  currentIteration: number;
  shared: readonly SharedPhaseDuration[];
  stack: string;
  skip: ReadonlySet<number>;
}): PhaseEstimate[] {
  const kind = iterationKindOf(input.currentIteration);
  const iters = new Set<number>();
  for (const c of input.projectCosts) {
    if (c.iteration !== input.currentIteration && iterationKindOf(c.iteration) === kind) iters.add(c.iteration);
  }
  const perIter = [...iters].map((it) => phaseDurationsOfIteration(input.projectCosts, it));
  return ESTIMATE_PHASES.map((phase): PhaseEstimate => {
    if (input.skip.has(phase)) return { phase, ms: 0, source: "skipped" };
    const proj = perIter.map((m) => m.get(phase)).filter((v): v is number => typeof v === "number" && v > 0);
    if (proj.length > 0) return { phase, ms: median(proj), source: "project" };
    // Yığın henüz belli değilse (yeni projede Faz 5/8'e kadar "unknown") benzer projelerin bütün yığınları sayılır — yoksa yeni
    // projede ortak kayıt hiç eşleşmezdi (inceleme bulgusu).
    const anyStack = input.stack === "unknown" || input.stack === "";
    const sh = input.shared
      .filter((r) => (anyStack || r.stack === input.stack) && r.kind === kind && r.phase === phase && r.duration_ms > 0)
      .map((r) => r.duration_ms);
    if (sh.length > 0) return { phase, ms: median(sh), source: "shared" };
    return { phase, ms: Math.round(((PHASE_BUDGET_MIN[phase] ?? 0) * 60_000) / 3), source: "baseline" };
  });
}

/**
 * SAF: Faz 4 spec onayında Faz 8 tahmini kabul ölçütü sayısıyla orantılanır — yalnız tahmin ortak kayıttan geldiyse ve orada
 * ölçüt sayısı bilinen kayıt varsa (proje kaydı ölçüt sayısı taşımaz). Aksi hâlde aynen (null = değişmedi).
 */
export function adjustPhase8ForAcceptanceCriteria(input: {
  estimate: PhaseEstimate;
  acCount: number;
  shared: readonly SharedPhaseDuration[];
  stack: string;
  kind: IterationKind;
}): PhaseEstimate | null {
  if (input.estimate.phase !== 8 || input.estimate.source !== "shared" || input.acCount <= 0) return null;
  const perAc = input.shared
    .filter((r) => r.stack === input.stack && r.kind === input.kind && r.phase === 8 && r.duration_ms > 0 && (r.ac_count ?? 0) > 0)
    .map((r) => r.duration_ms / (r.ac_count as number));
  if (perAc.length === 0) return null;
  const ms = Math.round(median(perAc) * input.acCount);
  return ms === input.estimate.ms ? null : { ...input.estimate, ms };
}

/** SAF: kullanıcıya dakika (bir ondalık) — faz bütçesiyle aynı biçim (tek kaynak). */
export const fmtMinutes = fmtMin;

const SOURCE_TR: Record<EstimateSource, string> = {
  project: "bu projenin geçmişi",
  shared: "benzer projeler",
  baseline: "başlangıç tahmini",
  skipped: "atlanacak",
};

/**
 * SAF: Faz 3 sonrası tahmin iletisi. Toplam 20 dakikayı aşıyorsa açıkça söyler.
 * Prompt 194: kuyruk işinde `label` (iş parçasının ya da işin adı) başlığa eklenir ve geçmiş kaydı olmayan
 * fazlar "Kayıt yetersiz" satırıyla açıkça söylenir. `label` yoksa ileti bugünküyle bayt bayt aynıdır.
 */
export function renderEstimateMessage(estimates: readonly PhaseEstimate[], opts?: { label?: string }): string {
  const total = estimates.reduce((a, e) => a + e.ms, 0);
  const lines = estimates
    .filter((e) => e.source !== "skipped")
    .map((e) => `• Faz ${e.phase}: ~${fmtMinutes(e.ms)} dk (${SOURCE_TR[e.source]})`);
  const skipped = estimates.filter((e) => e.source === "skipped").map((e) => e.phase);
  const label = opts?.label ? opts.label : undefined;
  const baseline = estimates.filter((e) => e.source === "baseline").map((e) => e.phase);
  return (
    `⏳ Süre tahmini${label ? ` — ${label}` : ""} (kayıtlardan; Faz 6 incelemesi senin süren olduğu için dahil değil): toplam ~${fmtMinutes(total)} dk\n` +
    lines.join("\n") +
    (skipped.length > 0 ? `\n• Atlanacak: Faz ${skipped.join(", ")}` : "") +
    (label && baseline.length > 0
      ? `\n⚠️ Kayıt yetersiz: Faz ${baseline.join(", ")} için geçmiş süre kaydı yok — bu fazların tahmini ölçüm değil, faz bütçesinin üçte biri olan başlangıç değeri.`
      : "") +
    (total > 20 * 60_000 ? `\n⚠️ Tahmin 20 dakikayı aşıyor (~${fmtMinutes(total)} dk).` : "")
  );
}

export interface PhaseComparisonRow {
  phase: number;
  estimate_ms: number;
  actual_ms: number;
  diff_ms: number;
  /** Tahminin iki katını aşan fazda kayıttan neden (düşüş olayları ve kapı içi düzeltme sayısı). */
  reason?: string;
}

/**
 * SAF: tahmin ile gerçeğin karşılaştırması. `audit` bu yinelemenin olayları: tahminin İKİ KATINI aşan fazda neden = o fazın
 * `-fail` olayları (adlarıyla) ve kapı içi düzeltme sayısı (`gate_autofix_resolved` tamamlanmaları + mahkeme düzeltme denemeleri).
 */
export function comparePhaseDurations(
  estimates: readonly PhaseEstimate[],
  actual: ReadonlyMap<number, number>,
  audit: readonly { phase: number; event: string; detail?: string }[],
): PhaseComparisonRow[] {
  const rows: PhaseComparisonRow[] = [];
  for (const e of estimates) {
    const act = actual.get(e.phase) ?? 0;
    if (e.source === "skipped" && act === 0) continue;
    const row: PhaseComparisonRow = { phase: e.phase, estimate_ms: e.ms, actual_ms: act, diff_ms: act - e.ms };
    if (e.ms > 0 && act > 2 * e.ms) {
      const evs = audit.filter((a) => a.phase === e.phase);
      const fails = evs.filter((a) => a.event.endsWith("-fail")).map((a) => a.event);
      const fixes = evs.filter(
        (a) => (a.event === `phase-${e.phase}-complete` && a.detail === "gate_autofix_resolved") || a.event === "mahkeme-escalate-fix-attempt",
      ).length;
      const uniq = [...new Set(fails)];
      row.reason =
        fails.length > 0 || fixes > 0
          ? `${fails.length} düşüş${uniq.length > 0 ? ` (${uniq.slice(0, 3).join(", ")})` : ""}, ${fixes} kapı içi düzeltme`
          : "kayıtta düşüş ya da düzeltme yok";
    }
    rows.push(row);
  }
  return rows;
}

/** SAF: Faz 17 sonu karşılaştırma tablosu (sohbet). */
export function renderComparisonTable(rows: readonly PhaseComparisonRow[]): string {
  const sign = (ms: number): string => `${ms >= 0 ? "+" : "−"}${fmtMinutes(Math.abs(ms))}`;
  const totalEst = rows.reduce((a, r) => a + r.estimate_ms, 0);
  const totalAct = rows.reduce((a, r) => a + r.actual_ms, 0);
  return [
    "⏱️ Süre: tahmin ve gerçek (dk; soru bekleme hariç)",
    "| Faz | Tahmin | Gerçek | Fark |",
    "|---|---|---|---|",
    ...rows.map(
      (r) =>
        `| ${r.phase} | ${fmtMinutes(r.estimate_ms)} | ${fmtMinutes(r.actual_ms)} | ${sign(r.diff_ms)}${r.reason ? ` — ${r.reason}` : ""} |`,
    ),
    `| Toplam | ${fmtMinutes(totalEst)} | ${fmtMinutes(totalAct)} | ${sign(totalAct - totalEst)} |`,
  ].join("\n");
}

/**
 * SAF: ortak kayda eklenecek satırlar — YALNIZ PASS biten akış (düşen akış tahmini bozmasın); süresi olan tahmin fazları.
 */
export function sharedRecordsForRun(input: {
  verdict: string | undefined;
  stack: string;
  iteration: number;
  actual: ReadonlyMap<number, number>;
  acCount?: number;
  nowMs: number;
  /** Prompt 153: plan uygulanan fazların sınıf + eforu (faz → değer). */
  applied?: ReadonlyMap<number, { tier: "strong" | "balanced" | "cheap"; effort: "low" | "medium" | "high" }>;
  /** Prompt 153: bu yinelemede `-fail` olayı yazılan fazlar (ilk seferde geçmedi). */
  failedPhases?: ReadonlySet<number>;
}): SharedPhaseDuration[] {
  if (input.verdict !== "PASS") return [];
  const kind = iterationKindOf(input.iteration);
  const out: SharedPhaseDuration[] = [];
  for (const phase of ESTIMATE_PHASES) {
    const d = input.actual.get(phase);
    if (!d || d <= 0) continue;
    const used = input.applied?.get(phase);
    out.push({
      ts: input.nowMs,
      stack: input.stack,
      kind,
      phase,
      duration_ms: d,
      ...(phase === 8 && input.acCount && input.acCount > 0 ? { ac_count: input.acCount } : {}),
      ...(used ? { tier: used.tier, effort: used.effort } : {}),
      ...(input.failedPhases ? { first_pass: !input.failedPhases.has(phase) } : {}),
    });
  }
  return out;
}

/** SAF (prompt 153): bu yinelemede `-fail` olayı yazılan fazlar (olay listesi zaten yineleme kapsamlı). */
export function failedPhasesOf(events: ReadonlyArray<{ event: string; phase: number }>): Set<number> {
  const out = new Set<number>();
  for (const e of events) if (e.event.endsWith("-fail")) out.add(e.phase);
  return out;
}

/**
 * SAF (prompt 153): Faz 3 planına girdi — aynı yığın (bilinmiyorsa hepsi) ve iş türü için plan uygulanmış kayıtların özeti:
 * faz · sınıf · efor başına koşu sayısı, ilk seferde geçme oranı, medyan süre. Kayıt yoksa boş dizi.
 */
export function summarizeModelHistory(
  shared: readonly SharedPhaseDuration[],
  stack: string,
  kind: IterationKind,
): string[] {
  const anyStack = stack === "unknown" || stack === "";
  const groups = new Map<string, { phase: number; tier: string; effort: string; n: number; firstPass: number; ms: number[] }>();
  for (const r of shared) {
    if (!r.tier || !r.effort || r.kind !== kind || (!anyStack && r.stack !== stack)) continue;
    const key = `${r.phase}|${r.tier}|${r.effort}`;
    const g = groups.get(key) ?? { phase: r.phase, tier: r.tier, effort: r.effort, n: 0, firstPass: 0, ms: [] };
    g.n++;
    if (r.first_pass === true) g.firstPass++;
    g.ms.push(r.duration_ms);
    groups.set(key, g);
  }
  return [...groups.values()]
    .sort((a, b) => a.phase - b.phase || b.n - a.n)
    .map((g) => {
      const sorted = [...g.ms].sort((a, b) => a - b);
      const mid = sorted.length % 2 ? sorted[(sorted.length - 1) / 2]! : (sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2;
      return `Phase ${g.phase} · ${g.tier} · ${g.effort}: ${g.n} run(s), first-pass ${g.firstPass}/${g.n}, median ${fmtMin(mid)} min`;
    });
}

/** Ortak kaydın yolu (`~/.mycl/phase-durations.jsonl`). */
export function sharedDurationsPath(): string {
  return pathJoin(globalConfigDir(), "phase-durations.jsonl");
}

/** Ortak kaydı oku (yoksa boş; bozuk satır atlanır). Okunamazsa throw — çağıran görünür yazar. */
export async function readSharedPhaseDurations(): Promise<SharedPhaseDuration[]> {
  let raw: string;
  try {
    raw = await fsp.readFile(sharedDurationsPath(), "utf-8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  const out: SharedPhaseDuration[] = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as SharedPhaseDuration;
      if (typeof r.phase === "number" && typeof r.duration_ms === "number" && typeof r.stack === "string") out.push(r);
    } catch {
      // bozuk satır atlanır (append-only kayıt; yarım yazılmış son satır olabilir)
    }
  }
  return out;
}

/** Ortak kayda ekle (append-only). */
export async function appendSharedPhaseDurations(records: readonly SharedPhaseDuration[]): Promise<void> {
  if (records.length === 0) return;
  await fsp.mkdir(globalConfigDir(), { recursive: true });
  await fsp.appendFile(sharedDurationsPath(), records.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf-8");
}
