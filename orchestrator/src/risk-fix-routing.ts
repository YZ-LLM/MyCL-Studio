// risk-fix-routing — Faz 9 risk-fix dispatch'inin SAF yönlendirme kararı (YZLLM 2026-06-13).
//
// Bir "fix" kararının fix_phase alanını (ui/db/code) hedef faza (5/7/8) çevirir + kapsam korumasını
// uygular (UI'sız projede UI riski, DB'siz projede DB riski → atla). Saf + yan-etkisiz → test edilebilir
// (dispatchRiskFixes'in side-effect'li gövdesinden ayrıldı; shouldFolderGuard deseni).

export type RiskFixTarget = 5 | 7 | 8;

export interface RiskFixRoute {
  /** Hedef faz; null → kapsam dışı, atla. */
  target: RiskFixTarget | null;
  /** target null ise neden atlandığı (görünür mesaj için). */
  skipReason?: "no-ui" | "no-db";
  /** fix_phase yok/bilinmiyordu → 'code' (Faz 8) varsayıldı (uyarı logu için). */
  assumedCode?: boolean;
}

/**
 * fix_phase → hedef faz. ui→5, db→7, code→8; yok/bilinmeyen/none ama "fix" → code (Faz 8, en genel) + assumedCode.
 * Sonra kapsam koruması: UI hedefi ama proje UI'sız → atla; DB hedefi ama proje DB'siz → atla.
 */
export function resolveRiskFixTarget(
  fixPhase: string | undefined,
  opts: { skipUi: boolean; noDb: boolean },
): RiskFixRoute {
  const dom = String(fixPhase ?? "").trim().toLowerCase();
  let target: RiskFixTarget;
  let assumedCode = false;
  if (dom === "ui") target = 5;
  else if (dom === "db") target = 7;
  else if (dom === "code") target = 8;
  else {
    target = 8;
    assumedCode = true;
  }

  if (target === 5 && opts.skipUi) {
    return { target: null, skipReason: "no-ui", ...(assumedCode ? { assumedCode } : {}) };
  }
  if (target === 7 && opts.noDb) {
    return { target: null, skipReason: "no-db", ...(assumedCode ? { assumedCode } : {}) };
  }
  return { target, ...(assumedCode ? { assumedCode } : {}) };
}

/** Prompt 170: bir arayüz ya da veritabanı geçişinde en çok kaç bulgu birleşir (fazlası sıradaki geçişe). */
export const RISK_FIX_GROUP_MAX = 4;

/** Prompt 170: yönlendirilmiş bir "düzelt" kararı (`index` = onaylanmış düzeltme listesindeki sıra, 0 tabanlı). */
export interface RoutedRiskFix {
  index: number;
  detail: string;
  target: RiskFixTarget;
}

/**
 * Prompt 170: Faz 9 dağıtımındaki tek geçiş. `fix`: o fazda düzeltilecek bulgular (arayüz ve veritabanında en çok
 * `RISK_FIX_GROUP_MAX`, kodda her zaman tek). Kod geçişinde `strengthen`: "final" → yoklama kaçan bozukluk için test
 * güçlendirme turunu açar; "defer" → yalnız ölçer. `strengthen` türü: hiç kod geçişi yokken sona eklenen tek güçlendirme geçişi.
 */
export type RiskFixPass =
  | { kind: "fix"; target: 5 | 7; items: RoutedRiskFix[] }
  | { kind: "fix"; target: 8; items: [RoutedRiskFix]; strengthen: "final" | "defer" }
  | { kind: "strengthen"; target: 8 };

/**
 * SAF (prompt 170): geçiş planı. Sıra kesin: arayüz (Faz 5) → veritabanı (Faz 7) → kod (Faz 8) → güçlendirme. Arayüz ve
 * veritabanı bulguları karar sırasıyla en çok `RISK_FIX_GROUP_MAX`'lık geçişlerde birleşir; kod bulguları tek tek kalır (her
 * biri kendi "önce kırmızı" kanıtını taşısın). Test güçlendirme bu istekte bir kez: `alreadyStrengthened` değilse son kod
 * geçişi "final"; hiç kod geçişi yoksa ve son yoklamada kaçan bozukluk varsa (`pendingSurvivors`) sona tek güçlendirme geçişi.
 */
export function planRiskFixPasses(
  fixes: readonly RoutedRiskFix[],
  opts: { pendingSurvivors: boolean; alreadyStrengthened: boolean },
): RiskFixPass[] {
  const passes: RiskFixPass[] = [];
  for (const target of [5, 7] as const) {
    const group = fixes.filter((f) => f.target === target);
    for (let i = 0; i < group.length; i += RISK_FIX_GROUP_MAX) {
      passes.push({ kind: "fix", target, items: group.slice(i, i + RISK_FIX_GROUP_MAX) });
    }
  }
  const code = fixes.filter((f) => f.target === 8);
  code.forEach((f, i) => {
    const last = i === code.length - 1;
    passes.push({ kind: "fix", target: 8, items: [f], strengthen: last && !opts.alreadyStrengthened ? "final" : "defer" });
  });
  if (code.length === 0 && opts.pendingSurvivors && !opts.alreadyStrengthened) passes.push({ kind: "strengthen", target: 8 });
  return passes;
}

/**
 * SAF (prompt 170): geçişe giden düzeltme metni. Tek bulgu → bugünkü metin aynen (`detail + sınır + sertleştirme sınırı`);
 * birden çok → numaralı liste, sınır ekleri bir kez.
 */
export function riskFixPassText(
  details: readonly string[],
  scopeBoundary: string,
  hardeningBoundary: string,
  /** Prompt 183: uçtan uca sözleşme bölümü (`e2eContractSection`; özellik kapalıyken "" → metin bugünkü gibi). */
  e2eContract = "",
): string {
  if (details.length === 1) return details[0] + scopeBoundary + hardeningBoundary + e2eContract;
  const list = details.map((d, i) => `${i + 1}. ${d}`).join("\n\n");
  return `Fix ALL of the following ${details.length} findings in this one pass:\n\n${list}` + scopeBoundary + hardeningBoundary + e2eContract;
}

/** SAF (prompt 170): sohbet satırındaki bulgu numaraları ("Risk 1, 3/6"); `index` 0 tabanlı. */
export function riskFixCounter(items: readonly { index: number }[], total: number): string {
  return `${items.map((it) => it.index + 1).join(", ")}/${total}`;
}
