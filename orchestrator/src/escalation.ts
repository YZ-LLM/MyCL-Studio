// escalation — faz model+efor seçimi (tek choke-point: escalatedModelEffort).
//
// YZLLM 2026-06-16 ("merdiven kullanmıcaz"): adaptif MERDİVEN (cheap→balanced→strong, başarısızlıkta tırman)
// KALDIRILDI. Canlı kanıt: E2BIG yanlış-pozitifinde merdiven 3 tur boşa tırmandı. Artık model+efor İŞ-TÜRÜNE
// göre seçilir (config kral; selectModelForTask/selectEffortForTask) — her faz kendi işine uygun modelle TEK
// seferde çalışır, başarısızlıkta model yükseltme YOK (caller normal fail/derin-çözüm akışına düşer).
//
// Saf + deterministik (test edilebilir). Dosya adı tarihsel ("escalation") korundu — çoke-point imzası değişmedi.

import { modelForTier, selectModelForTask, selectEffortForTask, type ModelTier, type TaskKind } from "./model-catalog.js";
import type { State } from "./types.js";
import type { MyclConfig } from "./config.js";

/**
 * Faz domain'i → iş-türü (TaskKind). Kalite-kritik fazlar strong tier'a, hafif fazlar balanced'a eşlenir
 * (TASK_RELEVANCE üzerinden). Bilinmeyen domain → "codegen" (strong; kaliteyi riske atmayan güvenli taraf).
 */
const DOMAIN_TO_TASK: Record<string, TaskKind> = {
  intent: "intent", // Faz 1 — niyet/clarify (balanced)
  audit: "review", // Faz 2 — hassasiyet denetimi (strong)
  briefing: "design", // Faz 3 — mühendislik brifingi (strong)
  spec: "spec", // Faz 4 — spec yazımı (strong)
  "ui-codegen": "codegen", // Faz 5 — UI kodu (strong)
  "db-design": "design", // Faz 7 — DB tasarımı (strong)
  "tdd-codegen": "codegen", // Faz 8 — TDD kodu (strong)
  // Prompt 153: Faz 8'in hata düzeltme kipi aynı iş türü (bugünkü seçim) ama faz planını KULLANMAZ — düzeltme hata analizinin
  // sonucudur ve hata analizi ucuz sınıfa inemez (alt sınır).
  "tdd-fix": "codegen",
  "risk-review": "review", // Faz 9 — risk incelemesi (strong)
};

// ───────── Prompt 153 (Ümit'in isteği): Faz 3'ün faz başına model SINIFI + efor planı ─────────
// Seçim model adı değil SINIF üzerinden (strong/balanced/cheap); sınıfın bugünkü modelini var olan katalog/ayar çözer
// (`modelForTier`) — yeni model çıkınca kod değişmez. İLK SÜRÜM DAR: plan yalnız Faz 8 ve Faz 9'da UYGULANIR; öteki fazlar
// için yalnız gösterilir ve kaydedilir.

export type PlanEffort = "low" | "medium" | "high";
export const PLAN_TIERS: readonly ModelTier[] = ["strong", "balanced", "cheap"];
export const PLAN_EFFORTS: readonly PlanEffort[] = ["low", "medium", "high"];
/** Planın uygulandığı fazlar (ilk sürüm) ve onları koşan domain'ler. */
export const PLAN_APPLIED_PHASES: ReadonlySet<number> = new Set([8, 9]);
const DOMAIN_TO_PLAN_PHASE: Record<string, number> = { "tdd-codegen": 8, "risk-review": 9 };
/**
 * Sabit alt sınırlar (Faz 3 ne derse desin). Mahkeme, hata analizi ve bağımsız düşman testi plandan hiç beslenmez (kendi
 * seçimleriyle koşar; düşman testi ana modeli kullanır) — ucuz sınıfa inemezler. Güvenlik düzeltmesi Faz 13'ün işidir: plan
 * orada ucuz derse dengeliye çekilir. Faz 8 ucuz + düşük olamaz.
 */
// Prompt 158 (koşu 146): Faz 9 ucuz + düşükle 10 dk 48 sn sürdü ve 0/2 bulgu doğruladı (önceki koşularda 1-5 dk, gerçek bulgu) →
// risk incelemesi yargı işidir (bulucu ve çürütücü dalgaları dahil), dengelinin altına inemez.
const PLAN_TIER_FLOOR: Record<number, ModelTier> = { 9: "balanced", 13: "balanced" };

export interface PhaseModelPlanItem {
  phase: number;
  tier: ModelTier;
  effort: PlanEffort;
  reason: string;
  /** Alt sınırla düzeltildiyse görünür not. */
  adjusted?: string;
}

const TIER_RANK: Record<ModelTier, number> = { cheap: 0, balanced: 1, strong: 2 };
const EFFORT_ORDER: Record<string, number> = { low: 0, medium: 1, high: 2, xhigh: 3, max: 4, ultracode: 5 };

/**
 * SAF: Faz 3'ün ham planını doğrular ve alt sınırları uygular. Geçersiz satır (bilinmeyen faz, sınıf ya da efor) atılır ve
 * not döner — o faz bugünkü seçime döner (kural 4: görünür). `phases`: bu yinelemede çalışacak fazlar.
 */
export function resolvePhaseModelPlan(
  raw: unknown,
  phases: readonly number[],
): { items: PhaseModelPlanItem[]; notes: string[] } {
  const notes: string[] = [];
  const items: PhaseModelPlanItem[] = [];
  if (!Array.isArray(raw)) {
    return { items, notes: ["Faz planı yok ya da biçimi geçersiz — bütün fazlar bugünkü seçimle koşar."] };
  }
  const want = new Set(phases);
  for (const r of raw as Array<Record<string, unknown>>) {
    const phase = Number(r?.phase);
    const tier = r?.tier as ModelTier;
    const effort = r?.effort as PlanEffort;
    if (!want.has(phase)) {
      notes.push(`Faz planında bu yinelemede çalışmayan faz (${String(r?.phase)}) — yok sayıldı.`);
      continue;
    }
    if (items.some((i) => i.phase === phase)) continue; // ilk satır geçerli
    if (!PLAN_TIERS.includes(tier) || !PLAN_EFFORTS.includes(effort)) {
      notes.push(`Faz ${phase} planı geçersiz (sınıf "${String(r?.tier)}", efor "${String(r?.effort)}") — bugünkü seçimle koşar.`);
      continue;
    }
    const item: PhaseModelPlanItem = { phase, tier, effort, reason: String(r?.reason ?? "").slice(0, 300) };
    const floor = PLAN_TIER_FLOOR[phase];
    if (floor && TIER_RANK[tier] < TIER_RANK[floor]) {
      item.tier = floor;
      item.adjusted = `alt sınır: ${tier} → ${floor}`;
    }
    if (phase === 8 && item.tier === "cheap" && item.effort === "low") {
      item.tier = "balanced";
      item.adjusted = "alt sınır: Faz 8 ucuz + düşük olamaz → balanced";
    }
    items.push(item);
  }
  for (const p of PLAN_APPLIED_PHASES) {
    if (want.has(p) && !items.some((i) => i.phase === p)) notes.push(`Faz ${p} için plan yok — bugünkü seçimle koşar.`);
  }
  items.sort((a, b) => a.phase - b.phase);
  return { items, notes };
}

/**
 * Prompt 153 (inceleme bulgusu): öğrenme kaydı planı değil fazın GERÇEKTEN kullandığı sınıf + eforu yazar. Faz 8/9 planı
 * uyguladığında bu olayı yazar; akış sonu kayıt yinelemenin olaylarından okur (ayar sonradan değişse, düzeltme kipi koşsa da doğru).
 */
export const PLAN_APPLIED_EVENT = "model-plan-applied";
export function planAppliedDetail(tier: ModelTier, effort: string): string {
  return `tier=${tier} effort=${effort}`;
}
/** SAF: yinelemenin olaylarından faz başına son uygulanan sınıf + efor (biçimi bozuk olay atlanır). */
export function planAppliedFromEvents(
  events: ReadonlyArray<{ event: string; phase: number; detail?: unknown }>,
): Map<number, { tier: ModelTier; effort: PlanEffort }> {
  const out = new Map<number, { tier: ModelTier; effort: PlanEffort }>();
  for (const e of events) {
    if (e.event !== PLAN_APPLIED_EVENT) continue;
    const m = /^tier=(\w+) effort=(\w+)$/.exec(String(e.detail ?? ""));
    const tier = m?.[1] as ModelTier;
    const effort = m?.[2] as PlanEffort;
    if (PLAN_TIERS.includes(tier) && PLAN_EFFORTS.includes(effort)) out.set(e.phase, { tier, effort });
  }
  return out;
}

/** Faz planı ayarı: "fixed" → kullanıcı seçimi sabit (plan uygulanmaz); yoksa ya da "auto" → Faz 3 seçer. */
function planModeIsAuto(config: MyclConfig): boolean {
  return config.selected_models.phase_plan_mode !== "fixed";
}

/** SAF: bu yinelemenin planından domain'in satırı (yalnız Faz 8 ve 9; ayar "otomatik" ise). Yoksa `undefined`. */
export function planItemForDomain(
  state: Pick<State, "phase_model_plan" | "iteration_count" | "iteration_started_at">,
  config: MyclConfig,
  domain: string,
): PhaseModelPlanItem | undefined {
  const phase = DOMAIN_TO_PLAN_PHASE[domain];
  if (phase === undefined || !planModeIsAuto(config)) return undefined;
  const plan = state.phase_model_plan;
  if (!plan || plan.iteration !== (state.iteration_count ?? 1)) return undefined;
  if ((plan.iteration_started_at ?? 0) !== (state.iteration_started_at ?? 0)) return undefined;
  return plan.items.find((i) => i.phase === phase);
}

/**
 * Bir fazın (domain'in) model+eforu — İŞ-TÜRÜNE göre çözülür (YZLLM 2026-06-16, merdiven KALDIRILDI). Tırmanma
 * yok: her faz kendi iş-türüne uygun model+eforla TEK seferde çalışır. config KRAL: tier→model config'ten,
 * efor config'ten. Tek choke-point — fazlar bunu çağırır (imza korundu; _state artık kullanılmıyor).
 */
/**
 * SAF (prompt 158): planın uygulanan eforu — plan eforu kullanıcının efor ayarını (iş türüne göre `selectEffortForTask`)
 * AŞMAZ. Plan iletisi ve `model-plan-applied` aynı değeri kullanır (gösterilen = uygulanan).
 */
export function appliedPlanEffort(item: PhaseModelPlanItem, config: MyclConfig, domain: string): { effort: string; capped: boolean } {
  const task: TaskKind = DOMAIN_TO_TASK[domain] ?? "codegen";
  const cap = selectEffortForTask(task, config.claude_code_flags.effort);
  const capped = EFFORT_ORDER[item.effort]! > (EFFORT_ORDER[cap] ?? 4);
  return { effort: capped ? cap : item.effort, capped };
}

/** Plan uygulanan fazın domain'i (Faz 8 → tdd-codegen, Faz 9 → risk-review). */
export function planDomainOfPhase(phase: number): string | undefined {
  return Object.entries(DOMAIN_TO_PLAN_PHASE).find(([, p]) => p === phase)?.[0];
}

export function escalatedModelEffort(
  state: State,
  config: MyclConfig,
  domain: string,
): { modelId: string; modelLabel: string; effort: string; planned?: boolean; planTier?: ModelTier } {
  const task: TaskKind = DOMAIN_TO_TASK[domain] ?? "codegen";
  const effort = selectEffortForTask(task, config.claude_code_flags.effort);
  // Prompt 153: Faz 3'ün planı (yalnız Faz 8/9, ayar "otomatik"): sınıf → model var olan ayar/katalogdan; efor plandaki,
  // ama kullanıcının efor ayarını AŞMAZ (açık düşük seçim yükseltilmez — `selectEffortForTask` ile aynı ilke).
  const item = planItemForDomain(state, config, domain);
  if (item) {
    const pm = modelForTier(item.tier, config.selected_models.model_tiers);
    return { modelId: pm.id, modelLabel: pm.label, effort: appliedPlanEffort(item, config, domain).effort, planned: true, planTier: item.tier };
  }
  const m = selectModelForTask(task, config.selected_models.model_tiers);
  // NOT: `m.fromCatalog` BİLEREK taşınmıyor. Katalog dışı model uyarısı config yüklenirken ve ayar
  // kaydedilirken TEK yerden basılıyor (emitUnknownModelWarning); buradan da taşımak, hiçbir fazın
  // okumadığı ölü bir alan olurdu (mahkeme: yarım bağlanmış boru). Gerekirse tek satırla geri gelir.
  return { modelId: m.modelId, modelLabel: m.label, effort };
}
