// escalation — faz model+efor seçimi (tek choke-point: escalatedModelEffort).
//
// YZLLM 2026-06-16 ("merdiven kullanmıcaz"): adaptif MERDİVEN (cheap→balanced→strong, başarısızlıkta tırman)
// KALDIRILDI. Canlı kanıt: E2BIG yanlış-pozitifinde merdiven 3 tur boşa tırmandı. Artık model+efor İŞ-TÜRÜNE
// göre seçilir (config kral; selectModelForTask/selectEffortForTask) — her faz kendi işine uygun modelle TEK
// seferde çalışır, başarısızlıkta model yükseltme YOK (caller normal fail/derin-çözüm akışına düşer).
//
// Saf + deterministik (test edilebilir). Dosya adı tarihsel ("escalation") korundu — çoke-point imzası değişmedi.

import { describeModel, MODEL_CATALOG, selectModelForTask, selectEffortForTask, type ModelTier, type TaskKind } from "./model-catalog.js";
import type { State } from "./types.js";
import { effortBaseForModel, type MyclConfig } from "./config.js";

/**
 * Faz domain'i → iş türü (TaskKind). Sınıf iş türünden gelir (`TASK_RELEVANCE`, prompt 211): planlayan ve denetleyen fazlar
 * (Faz 1, 2, 3, 4, 9) güçlü, kodu yazan ve düzelten fazlar (Faz 5, 7, 8 ve Faz 8'in düzeltme kipi) dengeli sınıfla koşar.
 * Bilinmeyen domain → "review" (güçlü; kaliteyi riske atmayan güvenli taraf).
 */
const DOMAIN_TO_TASK: Record<string, TaskKind> = {
  intent: "intent", // Faz 1 — niyet/clarify (güçlü)
  audit: "review", // Faz 2 — hassasiyet denetimi (güçlü)
  briefing: "design", // Faz 3 — mühendislik brifingi (güçlü)
  spec: "spec", // Faz 4 — spec yazımı (güçlü)
  "ui-codegen": "codegen", // Faz 5 — UI kodu (dengeli)
  "db-design": "codegen", // Faz 7 — şemayı ve göçleri yazar (dengeli; prompt 211)
  "tdd-codegen": "codegen", // Faz 8 — TDD kodu (dengeli)
  "tdd-fix": "codegen", // Faz 8'in hata düzeltme kipi — kodu düzelten iş (dengeli)
  "risk-review": "review", // Faz 9 — risk incelemesi (güçlü)
};
const UNKNOWN_DOMAIN_TASK: TaskKind = "review";

/**
 * Bir fazın (domain'in) model+eforu — İŞ TÜRÜNE göre çözülür (YZLLM 2026-06-16, merdiven KALDIRILDI). Tırmanma yok: her faz
 * kendi iş türüne uygun model+eforla TEK seferde çalışır. config KRAL: sınıf→model config'ten (`model_tiers`), efor
 * config'ten (taban çözülen sınıf modelinin eforu — prompt 213 `effortBaseForModel`; iş türüne göre tavanla). Tek choke-point — fazlar bunu çağırır (imza korundu; `_state` kullanılmıyor).
 * Prompt 211: Faz 3'ün faz planı kaldırıldı — Faz 8 ve Faz 9 da sınıfı bu tablodan, eforu Ayarlar'dan alır.
 */
export function escalatedModelEffort(
  _state: State,
  config: MyclConfig,
  domain: string,
): { modelId: string; modelLabel: string; effort: string } {
  const task: TaskKind = DOMAIN_TO_TASK[domain] ?? UNKNOWN_DOMAIN_TASK;
  const m = selectModelForTask(task, config.selected_models.model_tiers);
  // Prompt 213: taban, işlevin döndürdüğü sınıf modelinden (sınıf eforu seçiliyse o, değilse genel efor); iş türü kuralı üstüne.
  const effort = selectEffortForTask(task, effortBaseForModel(config, m.modelId));
  // NOT: `m.fromCatalog` BİLEREK taşınmıyor. Katalog dışı model uyarısı config yüklenirken ve ayar
  // kaydedilirken TEK yerden basılıyor (emitUnknownModelWarning); buradan da taşımak, hiçbir fazın
  // okumadığı ölü bir alan olurdu (mahkeme: yarım bağlanmış boru). Gerekirse tek satırla geri gelir.
  return { modelId: m.modelId, modelLabel: m.label, effort };
}

// ───────── Prompt 160 (Ümit'in isteği): Faz 9 denetçisi kodu yazan Faz 8 modelinden FARKLI ─────────
// "farklı aileden seçeriz ya da farklı model seçeriz. hiç bişey yapamazsa bi alt ya da üst versiyon numarasını seçer mycl."
// Kendi kendini denetleme denetim değildir. Yeni modül yok: var olan seçim hattında saf bir kural. Efor değişmez.

/**
 * Faz 9 denetçisinin alt sınırı: denetçi ucuz sınıftan olamaz. Prompt 158 (koşu 146): Faz 9 ucuz + düşükle 10 dk 48 sn sürdü
 * ve 0/2 bulgu doğruladı (önceki koşularda 1-5 dk, gerçek bulgu) → risk incelemesi yargı işidir (bulucu ve çürütücü dalgaları
 * dahil), dengelinin altına inemez. (Prompt 211: eski faz planı alt sınırlarından yalnız bu kaldı.)
 */
const REVIEWER_TIER_FLOOR: ModelTier = "balanced";
const TIER_RANK: Record<ModelTier, number> = { cheap: 0, balanced: 1, strong: 2 };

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
 * sınırını (`REVIEWER_TIER_FLOOR`) çiğnemeyen başka ailenin herhangi bir modeli, en güçlü sınıftan başlayarak; (c) aynı ailenin
 * başka sürümü (alt sınırı çiğnemeden, en güçlüden). Hiç aday yoksa aynı model ve "none-available" (çağıran görünür uyarır).
 * Havuz sırası tercih sırasıdır (çağıran: kullanıcının ayarı → katalog → keşif).
 */
export function distinctReviewerModel(
  writerId: string,
  candidateId: string,
  pool: readonly PoolModel[],
): { id: string; reason: ReviewerReason } {
  if (candidateId !== writerId) return { id: candidateId, reason: "unchanged" };
  const floor = REVIEWER_TIER_FLOOR;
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
  // Prompt 214: sınıf ayarı yalnız güçlü ve dengeli; katalogdan gelen düşük modeli alt sınır (`REVIEWER_TIER_FLOOR`) eler.
  for (const t of ["strong", "balanced"] as const) add(tiers[t], t);
  for (const m of MODEL_CATALOG) add(m.id, m.tier);
  for (const d of discovered) add(d.id, d.tier);
  return out;
}

/**
 * Faz 9 denetçisinin çözümü: yazar = Faz 8'in bu yinelemede GERÇEKTEN kullandığı model (Faz 8'in yazdığı `phase-8-writer-model`
 * olayı; Faz 8 koşudan sonra ayar değişse de doğru yazar — inceleme bulgusu); olay yoksa `tdd-codegen` çözümü. Aday =
 * `risk-review` çözümü. Efor değişmez. Prompt 211'den beri varsayılanda yazar dengeli, aday güçlü sınıftandır (farklı
 * modeller); iki sınıfa aynı model seçilirse kural başka modele geçer.
 */
export function resolveRiskReviewer(
  state: State,
  config: MyclConfig,
  discovered: ReadonlyArray<{ id: string; tier?: ModelTier }> = [],
  /** Faz 8'in GERÇEKTEN kullandığı model (`phase-8-writer-model` olayı); yoksa `tdd-codegen` çözümü. */
  writerOverride?: string,
): {
  writerId: string;
  reviewer: { modelId: string; modelLabel: string; effort: string };
  reason: ReviewerReason;
} {
  const writerId = writerOverride ?? escalatedModelEffort(state, config, "tdd-codegen").modelId;
  const cand = escalatedModelEffort(state, config, "risk-review");
  const pool = reviewerPool(config, discovered);
  const pick = distinctReviewerModel(writerId, cand.modelId, pool);
  if (pick.id === cand.modelId) return { writerId, reviewer: cand, reason: pick.reason };
  return {
    writerId,
    reviewer: { ...cand, modelId: pick.id, modelLabel: describeModel(pick.id).label },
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
