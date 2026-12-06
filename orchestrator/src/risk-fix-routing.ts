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

/**
 * Prompt 186 (deneme 158): iki kod bulgusu aynı dosyada ve ilk konumlarının satır farkı en çok bu kadarsa aynı yeri gösterir
 * (başka merceklerden gelen aynı kusur: `useAppointments.js:46`, `:46`, `:42-45`).
 */
export const RISK_FIX_SAME_SPOT_LINES = 5;

/** Prompt 170: yönlendirilmiş bir "düzelt" kararı (`index` = onaylanmış düzeltme listesindeki sıra, 0 tabanlı). */
export interface RoutedRiskFix {
  index: number;
  detail: string;
  target: RiskFixTarget;
  /** Prompt 186: bulgu metnindeki ilk kaynak konumu (`extractSourceLocations(detail)[0]`); yoksa alan yok. */
  spot?: { file: string; line: number };
}

/**
 * Prompt 170: Faz 9 dağıtımındaki tek geçiş. `fix`: o fazda düzeltilecek bulgular (arayüz ve veritabanında en çok
 * `RISK_FIX_GROUP_MAX`; kodda aynı yeri gösteren bulgular, prompt 186). Kod geçişinde `strengthen`: "final" → yoklama kaçan
 * bozukluk için test güçlendirme turunu açar; "defer" → yalnız ölçer. `strengthen` türü: hiç kod geçişi yokken sona eklenen
 * tek güçlendirme geçişi.
 */
export type RiskFixPass =
  | { kind: "fix"; target: 5 | 7; items: RoutedRiskFix[] }
  | { kind: "fix"; target: 8; items: RoutedRiskFix[]; strengthen: "final" | "defer" }
  | { kind: "strengthen"; target: 8 };

/** SAF (prompt 186): iki konum aynı yeri mi gösteriyor (aynı dosya, satır farkı en çok `RISK_FIX_SAME_SPOT_LINES`). */
function sameSpot(a: RoutedRiskFix["spot"], b: RoutedRiskFix["spot"]): boolean {
  return !!a && !!b && a.file === b.file && Math.abs(a.line - b.line) <= RISK_FIX_SAME_SPOT_LINES;
}

/**
 * SAF (prompt 170): geçiş planı. Sıra kesin: arayüz (Faz 5) → veritabanı (Faz 7) → kod (Faz 8) → güçlendirme. Arayüz ve
 * veritabanı bulguları karar sırasıyla en çok `RISK_FIX_GROUP_MAX`'lık geçişlerde birleşir. Kod bulguları karar sırasıyla
 * gezilir (prompt 186): `spot`'u açılmış bir kod geçişinin İLK üyesinin `spot`'uyla aynı yeri gösteren bulgu o geçişe katılır
 * (zincirleme yok, üst sınır yok); öteki her bulgu, `spot`'suz her bulgu da, yeni geçiş açar. Test güçlendirme bu istekte bir
 * kez: `alreadyStrengthened` değilse plan sırasındaki son kod geçişi "final"; hiç kod geçişi yoksa ve son yoklamada kaçan
 * bozukluk varsa (`pendingSurvivors`) sona tek güçlendirme geçişi.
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
  const codeGroups: RoutedRiskFix[][] = [];
  for (const f of fixes) {
    if (f.target !== 8) continue;
    const group = codeGroups.find((g) => sameSpot(g[0].spot, f.spot));
    if (group) group.push(f);
    else codeGroups.push([f]);
  }
  codeGroups.forEach((items, i) => {
    const last = i === codeGroups.length - 1;
    passes.push({ kind: "fix", target: 8, items, strengthen: last && !opts.alreadyStrengthened ? "final" : "defer" });
  });
  if (codeGroups.length === 0 && opts.pendingSurvivors && !opts.alreadyStrengthened) passes.push({ kind: "strengthen", target: 8 });
  return passes;
}

/**
 * Prompt 186: çok bulgulu KOD geçişinin numaralı listesinin altına eklenen paragraf. Bulgular aynı yeri gösterir; kapı geçiş başına
 * tek kırmızı test arar, ayrı kusurlar için ayrı kırmızı test ve bulgu başına özet satırı bu metinle istenir.
 */
export const RISK_FIX_SAME_SPOT_NOTE =
  "These findings point at the same place in the code and may describe the same defect seen through different lenses. Write a failing test first for each DISTINCT defect among them; findings that describe the same defect share one test. In your final summary say, per finding number, which test covers it.";

/**
 * SAF (prompt 170): geçişe giden düzeltme metni. Tek bulgu → bugünkü metin aynen (`detail + sınır + sertleştirme sınırı`);
 * birden çok → numaralı liste, sınır ekleri bir kez. Prompt 186: `codePass` (Faz 8 geçişi) ve birden çok bulgu → listenin altına
 * `RISK_FIX_SAME_SPOT_NOTE`; arayüz ve veritabanı metni değişmez.
 */
export function riskFixPassText(
  details: readonly string[],
  scopeBoundary: string,
  hardeningBoundary: string,
  /** Prompt 183: uçtan uca sözleşme bölümü (`e2eContractSection`; özellik kapalıyken "" → metin bugünkü gibi). */
  e2eContract = "",
  codePass = false,
): string {
  if (details.length === 1) return details[0] + scopeBoundary + hardeningBoundary + e2eContract;
  const list = details.map((d, i) => `${i + 1}. ${d}`).join("\n\n");
  const note = codePass ? `\n\n${RISK_FIX_SAME_SPOT_NOTE}` : "";
  return `Fix ALL of the following ${details.length} findings in this one pass:\n\n${list}` + note + scopeBoundary + hardeningBoundary + e2eContract;
}

/** SAF (prompt 170): sohbet satırındaki bulgu numaraları ("Risk 1, 3/6"); `index` 0 tabanlı. */
export function riskFixCounter(items: readonly { index: number }[], total: number): string {
  return `${items.map((it) => it.index + 1).join(", ")}/${total}`;
}
