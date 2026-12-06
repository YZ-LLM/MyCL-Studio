// phase-budget — faz başına üst süre bütçesi (prompt 146; Ümit'in açık isteği: "her fazın max timeout kaç olmalıdır düşün.
// her faz ayrı iş yapıyor" → kural 15'in istisnası, yeni mekanizma).
//
// NEDEN: yalnız tek tek çağrıların sınırı vardı (cli-run/cli-session sessizlik 10 dk + duvar saati 30 dk, hata analizi ve düşman
// testi 15 dk). Fazın bütününe bütçe yoktu; düzeltme + mahkeme + hata analizi zincirleri sınırsız uzuyordu (koşu 116: Faz 8
// düşüşleri 17/31/34 dk, iş 2 saatte bitmedi; koşu 138: Faz 16 33 dk; koşu 123: Faz 13 semgrep döngüsü ~17 dk).
//
// ÖLÇÜM: fazın her girişi bir DİLİMDİR — girişten bir sonraki faz girişine ya da akışın durmasına kadar, işe ait soru bekleme
// süresi düşülerek. Dilimler toplanır: düzeltme için fazın kendine dönmesi aynı bütçeye sayılır; akış dururken geçen boşta
// bekleme (Faz 6 incelemesi bütçesiz fazdır; LLM erişim beklemesi, işletim sistemi engeli parkı) sayılmaz. Denetim yalnız karar
// noktalarında ve O AN KOŞAN dilim için yapılır (koşan çağrı ortasında öldürülmez; onun kendi sınırı var). Süreç yeniden başlarsa
// bellekteki sayım sıfırlanır (bilinen sınır).

/** Faz bütçeleri (dakika) — sağlıklı koşuların p90'ının yaklaşık üç katı (108-138 ölçümü). Faz 6: yok (kullanıcıyı bekler). */
export const PHASE_BUDGET_MIN: Readonly<Record<number, number>> = {
  1: 8,
  2: 4,
  3: 2,
  4: 6,
  5: 25,
  7: 6,
  8: 30,
  9: 10,
  10: 5,
  11: 5,
  12: 6,
  13: 15,
  14: 5,
  15: 5,
  16: 10,
  17: 8,
};

/** SAF: fazın bütçesi (ms); bütçesi olmayan faz (6, 0) → null. */
export function phaseBudgetMs(phase: number): number | null {
  const m = PHASE_BUDGET_MIN[phase];
  return typeof m === "number" ? m * 60_000 : null;
}

export interface PhaseBudgetStatus {
  phase: number;
  elapsedMs: number;
  budgetMs: number;
  exceeded: boolean;
}

/** SAF: harcanan süre = önceki dilimler + bu dilim (şimdi − giriş) − bu dilimdeki soru bekleme; bütçeyi AŞTIYSA exceeded. */
export function evaluatePhaseBudget(i: {
  phase: number;
  priorMs: number;
  segStartMs: number;
  nowMs: number;
  segAskqWaitMs: number;
}): PhaseBudgetStatus | null {
  const budgetMs = phaseBudgetMs(i.phase);
  if (budgetMs === null) return null;
  const elapsedMs = Math.max(0, i.priorMs + (i.nowMs - i.segStartMs) - Math.max(0, i.segAskqWaitMs));
  return { phase: i.phase, elapsedMs, budgetMs, exceeded: elapsedMs > budgetMs };
}

/** SAF: kullanıcıya gösterilen dakika (bir ondalık). */
export function fmtMin(ms: number): string {
  return (Math.round(ms / 6_000) / 10).toFixed(1).replace(/\.0$/, "");
}

interface Entry {
  phase: number;
  priorMs: number;
  /** Açık dilim (fazın şu an koşan girişi); kapalıysa null. */
  seg: { startMs: number; askqBase: number } | null;
}
const entries = new Map<string, Entry>();
/** O an koşan dilimin anahtarı (yoksa null: akış durmuş ya da bütçesiz faz koşuyor). */
let activeKey: string | null = null;

const key = (iterationKey: string, phase: number): string => `${iterationKey}|${phase}`;

function closeActive(nowMs: number, askqTotalMs: number): void {
  if (activeKey === null) return;
  const e = entries.get(activeKey);
  if (e?.seg) {
    e.priorMs += Math.max(0, nowMs - e.seg.startMs - Math.max(0, askqTotalMs - e.seg.askqBase));
    e.seg = null;
  }
  activeKey = null;
}

/**
 * Bir faz girişi (dilim) başlıyor. O an koşan dilim (başka faz ya da aynı fazın önceki girişi) ŞİMDİ kapatılır — mahkeme, hata
 * analizi gibi araya giren iş düşen fazın diliminde sayılmış olur. Bütçesiz fazda (6) yeni dilim açılmaz. `askqTotalMs`: süreç
 * boyu işe ait soru bekleme toplamı (ipc `askqWaitTotalMs`).
 */
export function phaseBudgetBegin(iterationKey: string, phase: number, nowMs: number, askqTotalMs: number): void {
  closeActive(nowMs, askqTotalMs);
  if (phaseBudgetMs(phase) === null) return;
  const k = key(iterationKey, phase);
  const e = entries.get(k) ?? { phase, priorMs: 0, seg: null };
  e.seg = { startMs: nowMs, askqBase: askqTotalMs };
  entries.set(k, e);
  activeKey = k;
}

/** Akış durdu (dış döngü bitti): koşan dilim ŞİMDİ kapanır; sonraki girişe kadarki boşta bekleme sayılmaz. */
export function phaseBudgetPause(nowMs: number, askqTotalMs: number): void {
  closeActive(nowMs, askqTotalMs);
}

/**
 * O an KOŞAN dilimin fazının bütçe durumu (önceki girişler dahil). Koşan dilim yoksa (akış durmuş; ör. kenar çubuğundan tek
 * faz koşturma ya da açılıştan sonra) null — o anda başlatılan iş bütçe denetimine girmez. Faz içinden başka bir fazın
 * denetleyicisi çağrılsa da (Faz 9 risk düzeltmesi Faz 5/8'i koşturur) ölçülen KOŞAN fazdır.
 */
export function phaseBudgetActiveStatus(nowMs: number, askqTotalMs: number): PhaseBudgetStatus | null {
  if (activeKey === null) return null;
  const e = entries.get(activeKey);
  if (!e?.seg) return null;
  return evaluatePhaseBudget({
    phase: e.phase,
    priorMs: e.priorMs,
    segStartMs: e.seg.startMs,
    nowMs,
    segAskqWaitMs: askqTotalMs - e.seg.askqBase,
  });
}

/** Proje değişiminde (ve testlerde) bütün sayımı sil. */
export function resetPhaseBudgets(): void {
  entries.clear();
  activeKey = null;
}

// Karar noktası denetimini fazların içinden (ör. `runGateAutofix`) çağırabilmek için index.ts açılışta yineleme anahtarını ve
// soru bekleme toplamını bilen bir denetim kaydeder. Kayıt yoksa (birim testleri) denetim yapılmaz → bugünkü davranış.
let _guard: (() => PhaseBudgetStatus | null) | null = null;
export function registerPhaseBudgetGuard(fn: (() => PhaseBudgetStatus | null) | null): void {
  _guard = fn;
}
/**
 * Karar noktası: O AN KOŞAN fazın bütçesi aşılmış mı (dönen durumun `phase`'i o fazdır). Kayıtlı denetim yoksa ya da koşan dilim
 * yoksa null.
 */
export function phaseBudgetExceededNow(): PhaseBudgetStatus | null {
  const s = _guard ? _guard() : null;
  return s && s.exceeded ? s : null;
}

// ───────── Kesin kapıya yeniden giriş ölçümdür (prompt 181, prompt 185) ─────────
// Deneme 153 (prompt 181): Faz 16 düştü, mahkeme + hata analizi + düzeltme (20 dk) ödendi; akış kapılara dönünce Faz 16'ya
// yeniden girişte bütçe zaten aşıldığı için kapı HİÇ koşmadı (düzeltme ölçülmedi, iş Faz 1'den yeniden). 181 yalnız düzeltme
// dönüşünün hedefine, yineleme ve faz başına bir kez izin verdi.
// Prompt 185: karar fazın son sonucuna bakmıyordu — süresini aşıp yine de GEÇMİŞ bir kapıya aynı yinelemede yeniden girilince
// (Faz 16 kurulumundan sonraki yeniden koşu, geç düzeltme yeniden denetimi, sonraki bir kapının düzeltme dönüşü, Faz 16'nın
// kurulumdan sonraki ikinci varışı) iş "bütçe aşıldı" diye duruyordu. Kural artık: kesin kapıya yeniden giriş her zaman
// ölçümdür, kapı koşar; yeşilse akış sürer, kırmızıysa fazın içindeki karar noktaları (kapı içi düzeltme, mahkeme ve düzeltme,
// Faz 13 yolu, `failPhase`) yeni iş başlatmadan durdurur. Model çalıştıran fazlarda (1–9) bütçe aşılmışken yeniden giriş
// bugünkü gibi başlamaz. Yeni kapı, yeni modül, durum alanı ya da sayaç yok.

/** Bütçe aşılmışken kesin kapıya yeniden girildi, kapı ölçülüyor (hükmü etkilemez; adında hüküm soneki yok). */
export const PHASE_BUDGET_VERIFY_RUN_EVENT = "phase-budget-verify-run";

/** SAF: ilk işi komut koşmak olan kesin kapı fazı mı (10–17). Model çalıştıran fazlar (1–9) değil. */
export function isGatePhase(phase: number): boolean {
  return phase >= 10 && phase <= 17;
}

export type BudgetReentryDecision = "run" | "stop" | "verify-run";

/**
 * SAF: fazın yeniden giriş karar noktası. Bütçe aşılmadıysa "run" (bugünkü yol). Aşıldıysa kesin kapı fazında (10–17)
 * "verify-run" — kapı koşar, bu yeni iş değil ölçümdür (kırmızıysa fazın içindeki karar noktaları durdurur); model çalıştıran
 * fazda (1–9) "stop" (bugünkü ret).
 */
export function budgetReentryDecision(i: { phase: number; exceeded: boolean }): BudgetReentryDecision {
  if (!i.exceeded) return "run";
  return isGatePhase(i.phase) ? "verify-run" : "stop";
}

/**
 * SAF: düzeltme dönüşü işareti tüketilirken (`fixReturnStep` "consume") hedef kapı fazına girene kadar taşınır mı. Bu yinelemenin
 * işareti, hedef kesin kapı fazı ve giriş hedeften önce ya da hedefteyse atlanacak fazları boşaltılmış işaret döner (artık faz
 * atlatmaz); yoksa undefined (bugünkü gibi silinir).
 */
export function carriedFixReturn<T extends { skip_phases: number[]; iteration: number; failed_phase: number }>(
  flag: T | undefined,
  next: number,
  iteration: number,
): T | undefined {
  if (!flag || flag.iteration !== iteration || !isGatePhase(flag.failed_phase) || next > flag.failed_phase) return undefined;
  return { ...flag, skip_phases: [] };
}
