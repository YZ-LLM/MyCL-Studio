// escalation — faz model+efor seçimi (tek choke-point: escalatedModelEffort).
//
// YZLLM 2026-06-16 ("merdiven kullanmıcaz"): adaptif MERDİVEN (cheap→balanced→strong, başarısızlıkta tırman)
// KALDIRILDI. Canlı kanıt: E2BIG yanlış-pozitifinde merdiven 3 tur boşa tırmandı. Artık model+efor İŞ-TÜRÜNE
// göre seçilir (config kral; selectModelForTask/selectEffortForTask) — her faz kendi işine uygun modelle TEK
// seferde çalışır, başarısızlıkta model yükseltme YOK (caller normal fail/derin-çözüm akışına düşer).
//
// Saf + deterministik (test edilebilir). Dosya adı tarihsel ("escalation") korundu — çoke-point imzası değişmedi.

import {
  describeModel,
  MODEL_CATALOG,
  modelForTier,
  selectModelForTask,
  selectEffortForTask,
  type ModelTier,
  type TaskKind,
} from "./model-catalog.js";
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

// ───────── Prompt 160 (Ümit'in isteği): Faz 9 denetçisi kodu yazan Faz 8 modelinden FARKLI ─────────
// "farklı aileden seçeriz ya da farklı model seçeriz. hiç bişey yapamazsa bi alt ya da üst versiyon numarasını seçer mycl."
// Kendi kendini denetleme denetim değildir. Yeni modül yok: var olan seçim hattında saf bir kural. Efor değişmez.

export type ReviewerReason = "unchanged" | "other-family" | "other-model" | "adjacent-version" | "none-available";
export interface PoolModel {
  id: string;
  tier: ModelTier;
}

/** SAF: model ailesi = kimlikteki ad (`claude-opus-4-8` → "opus", `claude-fable-5` → "fable"). */
export function modelFamily(id: string): string {
  return (id ?? "").toLowerCase().replace(/^claude-/, "").split(/[-_.]/)[0] ?? "";
}

/**
 * SAF: denetçi modeli. Aday yazarla aynı değilse dokunulmaz. Aynıysa sırayla: (a) aynı sınıftan başka aile; (b) Faz 9 alt
 * sınırını (`PLAN_TIER_FLOOR[9]`) çiğnemeyen başka ailenin herhangi bir modeli, en güçlü sınıftan başlayarak; (c) aynı ailenin
 * başka sürümü (alt sınırı çiğnemeden, en güçlüden). Hiç aday yoksa aynı model ve "none-available" (çağıran görünür uyarır).
 * Havuz sırası tercih sırasıdır (çağıran: kullanıcının ayarı → katalog → keşif).
 */
export function distinctReviewerModel(
  writerId: string,
  candidateId: string,
  pool: readonly PoolModel[],
): { id: string; reason: ReviewerReason } {
  if (candidateId !== writerId) return { id: candidateId, reason: "unchanged" };
  const floor = PLAN_TIER_FLOOR[9] ?? "balanced";
  const tierOf = (id: string): ModelTier => pool.find((p) => p.id === id)?.tier ?? describeModel(id).tier;
  const candTier = tierOf(candidateId);
  const fam = modelFamily(writerId);
  const others = pool.filter((p) => p.id !== writerId && TIER_RANK[p.tier] >= TIER_RANK[floor]);
  const byStrength = (xs: PoolModel[]) => [...xs].sort((a, b) => TIER_RANK[b.tier] - TIER_RANK[a.tier]);
  const a = others.find((p) => p.tier === candTier && modelFamily(p.id) !== fam);
  if (a) return { id: a.id, reason: "other-family" };
  const b = byStrength(others.filter((p) => modelFamily(p.id) !== fam))[0];
  if (b) return { id: b.id, reason: "other-model" };
  const c = byStrength(others.filter((p) => modelFamily(p.id) === fam))[0];
  if (c) return { id: c.id, reason: "adjacent-version" };
  return { id: writerId, reason: "none-available" };
}

/** Denetçi adayı havuzu: kullanıcının iş seviyesi modelleri → statik katalog → bu oturumda keşfedilenler (tekrar yok). */
export function reviewerPool(
  config: MyclConfig,
  discovered: ReadonlyArray<{ id: string; tier?: ModelTier }> = [],
): PoolModel[] {
  const out: PoolModel[] = [];
  const add = (id: string | undefined, tier: ModelTier | undefined) => {
    if (!id || out.some((p) => p.id === id)) return;
    out.push({ id, tier: tier ?? describeModel(id).tier });
  };
  const tiers = config.selected_models?.model_tiers ?? {};
  for (const t of ["strong", "balanced", "cheap"] as const) add(tiers[t], t);
  for (const m of MODEL_CATALOG) add(m.id, m.tier);
  for (const d of discovered) add(d.id, d.tier);
  return out;
}

/**
 * Faz 9 denetçisinin çözümü: yazar = Faz 8'in bu yinelemede GERÇEKTEN kullandığı model (Faz 8'in yazdığı `phase-8-writer-model`
 * olayı; düzeltme kipi planı kullanmadığı için plandan hesaplamak yanlış yazarı verebilirdi — inceleme bulgusu); olay yoksa
 * `tdd-codegen` çözümü. Aday = `risk-review` çözümü. Efor değişmez.
 * "Sabit" plan ayarında da uygulanır (Ümit'in isteği genel).
 */
export function resolveRiskReviewer(
  state: State,
  config: MyclConfig,
  discovered: ReadonlyArray<{ id: string; tier?: ModelTier }> = [],
  /** Faz 8'in GERÇEKTEN kullandığı model (`phase-8-writer-model` olayı); yoksa `tdd-codegen` çözümü. */
  writerOverride?: string,
): {
  writerId: string;
  reviewer: { modelId: string; modelLabel: string; effort: string; planned?: boolean; planTier?: ModelTier };
  reason: ReviewerReason;
} {
  const writerId = writerOverride ?? escalatedModelEffort(state, config, "tdd-codegen").modelId;
  const cand = escalatedModelEffort(state, config, "risk-review");
  const pool = reviewerPool(config, discovered);
  const pick = distinctReviewerModel(writerId, cand.modelId, pool);
  if (pick.id === cand.modelId) return { writerId, reviewer: cand, reason: pick.reason };
  const pickTier = pool.find((p) => p.id === pick.id)?.tier ?? describeModel(pick.id).tier;
  return {
    writerId,
    // Plan uygulandıysa öğrenme kaydı gerçekten kullanılan sınıfı taşısın (inceleme ilkesi: kayıt = uygulanan).
    reviewer: { ...cand, modelId: pick.id, modelLabel: describeModel(pick.id).label, ...(cand.planTier ? { planTier: pickTier } : {}) },
    reason: pick.reason,
  };
}

/** SAF: Faz 9 başlarken sohbete gidecek tek satır (değişmediyse null). */
export function reviewerChoiceLine(r: { writerId: string; reviewer: { modelLabel: string }; reason: ReviewerReason }): string | null {
  const writer = describeModel(r.writerId).label;
  if (r.reason === "unchanged") return null;
  if (r.reason === "none-available") {
    return `⚠️ Faz 9 denetçisi: ${writer} — kodu yazan modelden farklı bir model bulunamadı, aynı modelle denetleniyor.`;
  }
  const why = r.reason === "other-family" ? "başka aile" : r.reason === "other-model" ? "başka model" : "aynı ailenin başka sürümü";
  return `🔎 Faz 9 denetçisi: ${r.reviewer.modelLabel} — kodu yazan modelden (${writer}) farklı olsun diye seçildi (${why}).`;
}

/** SAF (prompt 160): plan iletisi ve brif için Faz 9 satırına eklenecek kısa not (gösterilen = uygulanan). Değişmediyse "". */
export function reviewerPlanNote(r: { reviewer: { modelLabel: string }; reason: ReviewerReason }): string {
  if (r.reason === "unchanged") return "";
  if (r.reason === "none-available") return " — ⚠️ kodu yazandan farklı denetçi bulunamadı";
  return ` — denetçi: ${r.reviewer.modelLabel} (kodu yazandan farklı)`;
}

/**
 * Prompt 160: Faz 3 anında (plan henüz duruma yazılmadan da) Faz 9 denetçisinin notu. Faz 8 bu yinelemede çalışmayacaksa
 * (planda yok) kural uygulanmaz → "".
 */
export function reviewerPlanNoteFor(
  state: State,
  config: MyclConfig,
  items: readonly PhaseModelPlanItem[],
  discovered: ReadonlyArray<{ id: string; tier?: ModelTier }> = [],
): string {
  if (!items.some((i) => i.phase === 8)) return "";
  const withPlan: State = {
    ...state,
    phase_model_plan: {
      iteration: state.iteration_count ?? 1,
      ...(state.iteration_started_at !== undefined ? { iteration_started_at: state.iteration_started_at } : {}),
      items: items.map((i) => ({ ...i })),
    },
  };
  return reviewerPlanNote(resolveRiskReviewer(withPlan, config, discovered));
}

/** Prompt 160: Faz 8'in kodu yazdığı modeli bildiren denetim olayı (Faz 9 denetçisi bundan farklı seçilir). */
export const PHASE8_WRITER_EVENT = "phase-8-writer-model";
/** SAF: yinelemenin olaylarından Faz 8'in son kullandığı model (yoksa undefined). */
export function lastPhase8Writer(events: ReadonlyArray<{ event: string; phase: number; detail?: unknown }>): string | undefined {
  let id: string | undefined;
  for (const e of events) {
    if (e.phase !== 8 || e.event !== PHASE8_WRITER_EVENT) continue;
    const m = /^model=(\S+)$/.exec(String(e.detail ?? ""));
    if (m) id = m[1];
  }
  return id;
}
