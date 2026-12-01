// security-convergence — Faz 13 güvenlik fix-loop yakınsama-kırıcısı (YZLLM 2026-06-14: "MyCL'e yakınsama-kırıcı ekle").
//
// SORUN (gerçek-koşu): Faz 13 güvenlik bulgularını (semgrep owasp/secrets/audit) oto-düzeltmeye çalışırken bulgular
// HİÇ azalmıyordu (owasp 52 / semgrep 57 sabit) ama orkestratör fix→re-scan→fix sonsuz döngüsüne girip kotayı yakıyordu.
// Mevcut attempt-cap (_securityAutoResolveCount < 3) iterasyon başında sıfırlandığı için (deep-solution yeni iterasyon
// açınca) hiç dolmuyordu. ÇÖZÜM: deneme-sayısı yerine BULGU-AZALMASINA bak — azalmıyorsa yakınsamıyor → DUR, insana devret.
//
// Bu modül SAF karar mantığıdır (index.ts run-loop'undan ayrı) → orchestrator boot side-effect'i olmadan test edilir.

/** stderr'deki tüm "N Code Findings" (semgrep çıktısı) sayılarını topla. null → hiç sayı yok (parse edilemedi). */
export function sumSecurityFindings(stderr: string | undefined | null): number | null {
  if (!stderr) return null;
  const matches = [...stderr.matchAll(/(\d+)\s+Code Findings/gi)];
  if (matches.length === 0) return null;
  return matches.reduce((n, m) => n + Number(m[1]), 0);
}

export interface ConvergenceState {
  /** Önceki denemedeki toplam bulgu sayısı (null → ilk deneme / parse edilemedi). */
  prevFindings: number | null;
  /** Art arda "bulgu azalmadı" deneme sayısı. */
  noProgress: number;
}

export interface ConvergenceStep extends ConvergenceState {
  /** Hâlâ yakınsıyor mu — true: oto-düzeltmeye devam; false: DUR, bulguları insana devret. */
  converging: boolean;
}

/**
 * SAF: mevcut bulgu sayısını önceki duruma göre değerlendirir.
 * - Bulgu AZALDIYSA → ilerleme var, noProgress sıfırlanır.
 * - Bulgu azalmadıysa (>= önceki) → noProgress artar.
 * - noProgress >= threshold → yakınsamıyor (converging=false → oto-düzeltmeyi durdur, insana devret).
 * - curFindings null (parse edilemedi) → durum DEĞİŞMEZ; güvenli: var olan attempt-cap devreye girer, erken-durdurma yok.
 */
export function stepSecurityConvergence(
  state: ConvergenceState,
  curFindings: number | null,
  threshold = 2,
): ConvergenceStep {
  // curFindings null (bulgu sayısı ölçülemedi — örn. extra-scan'lar outcome.stderr'de değil) → İLERLEME YOK say
  // (noProgress++). Aksi halde breaker hiç tetiklenmez + cap kaldırıldığı için sonsuz auto-fix döngüsü olur.
  // Konservatif: belirsizken escalate/auto-accept'e doğru ittir (escalate zararsız, auto-accept loud-raporlu).
  if (curFindings === null) {
    const noProgress = state.noProgress + 1;
    return { prevFindings: state.prevFindings, noProgress, converging: noProgress < threshold };
  }
  const noProgress =
    state.prevFindings !== null && curFindings >= state.prevFindings ? state.noProgress + 1 : 0;
  return { prevFindings: curFindings, noProgress, converging: noProgress < threshold };
}

/** Faz 13'ün kendi düzeltmesinin bir koşudaki deneme tavanı (prompt 47). */
export const SECURITY_AUTOFIX_MAX = 3;

/**
 * SAF (2026-11-28, prompt 47): kapının çıktısından KAPIYI DÜŞÜREN bulgu sayısı. Çıktı mekanik koşucunun birleşimidir:
 * ana tarama çıktısı + her düşen ek tarama için `[ad]\n…` bloğu, `\n\n---\n\n` ile ayrılmış. Blok başına: semgrep
 * "N Code Findings" toplamı, MyCL osv sarmalayıcısının "N bulgu kapıyı düşürüyor" sayısı, öteki her düşen tarama (ve
 * başlıksız ana tarama çıktısı) 1; pip-audit'in "Found N known vulnerabilities" satırı varsa N (prompt 111). Boş/okunamayan çıktı → null (karar "dur" — tahminle yineleme yok).
 */
export function countBlockingSecurityFindings(stderr: string | undefined | null): number | null {
  if (!stderr || !stderr.trim()) return null;
  const parts = stderr.split("\n\n---\n\n").filter((p) => p.trim());
  if (parts.length === 0) return null;
  let n = 0;
  for (const p of parts) {
    const sem = [...p.matchAll(/(\d+)\s+Code Findings/gi)];
    if (sem.length > 0) {
      n += sem.reduce((a, m) => a + Number(m[1]), 0);
      continue;
    }
    const osv = /osv-scanner:\s+(\d+)\s+bulgu kapıyı düşürüyor/.exec(p);
    if (osv) {
      n += Number(osv[1]);
      continue;
    }
    // Prompt 111: pip-audit kendi sayısını yazar — 4 → 6 kötüleşme ile 6 → 2 iyileşme ayırt edilsin.
    const pip = /Found\s+(\d+)\s+known\s+vulnerabilit(?:y|ies)/i.exec(p);
    if (pip) {
      n += Number(pip[1]);
      continue;
    }
    n += 1;
  }
  return n;
}

/**
 * SAF (prompt 47): Faz 13'ün kendi düzeltmesi bir kez daha denensin mi? İlk düşüşte (0 deneme) her zaman dene;
 * sonra yalnız kapıyı düşüren bulgu sayısı bir önceki denemeye göre KESİN azaldıysa ve tavana varılmadıysa. Sayı
 * okunamıyorsa dur (bugünkü analiz yolu). Sonsuz döngü yok: kesin azalma şartı + tavan.
 */
export function securityAutofixNext(input: {
  attempts: number;
  prevCount: number | null;
  curCount: number | null;
  max?: number;
}): "try" | "stop" {
  const max = input.max ?? SECURITY_AUTOFIX_MAX;
  if (input.attempts === 0) return "try";
  if (input.attempts >= max) return "stop";
  if (input.prevCount === null || input.curCount === null) return "stop";
  return input.curCount < input.prevCount ? "try" : "stop";
}
