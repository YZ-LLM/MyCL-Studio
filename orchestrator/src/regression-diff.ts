// regression-diff — fix-modu için REGRESYON farkı. YZLLM 2026-06-12: gate, fix'i TÜM `npm test`'le yargılayıp
// ÖNCEDEN-VAR/alakasız kırmızılarda doğru fix'i "başarısız" sayıp geri alıyor + boş eskalasyon yapıyordu
// (adminpanel: 18 fail YouTube/Navigation + 2 boş suite, fix users-me GEÇMİŞTİ). Çözüm: fix ÖNCESİ baseline al,
// fix SONRASI yalnız YENİ düşen testte (gerçek regresyon) fail et. Önceden-kırık + bozuk-dosya fix'in suçu değil.
//
// KRİTİK İÇGÖRÜ: parser mükemmel olmak ZORUNDA DEĞİL — yalnız iki koşu arasında TUTARLI olması yeter. Fark
// (sonra ∖ önce) yeni kırılmaları verir; tutarlı gürültü iki tarafta da olur → farkta iptal olur. Çapraz-runner
// (vitest/jest/pytest/cargo/go) için yaygın fail-satır desenleri; runner anlaşılamazsa (kırmızı ama 0 fail
// ayrıştırıldı) ÇAĞIRAN mutlak davranışa düşer (sahte-yeşil önleme).

import { stripAnsi } from "./strip-ansi.js";

/** pytest "FAILED <nodeid>[ - <ileti>]"; unittest özeti "FAILED (failures=1)" kimlik DEĞİL (parantezle başlayan atlanır). */
const PYTEST_FAILED_RE = /^\s*FAILED\s+(?!\()(.+?)\s*$/;

/** Yaygın test-runner fail-satır desenleri. Yakalanan grup = testin (koşular arası sabit) kimliği. */
const FAIL_PATTERNS: RegExp[] = [
  // vitest/jest/mocha: "× Suite > test ... 5ms" / "✕ test" / "✗ test" — sondaki süre (12ms) soyulur.
  /^\s*[×✕✗✖]\s+(.+?)(?:\s+\d+\s*m?s)?\s*$/,
  // vitest/jest dosya: "FAIL path/to/file"
  /^\s*FAIL\s+(.+?)\s*$/,
  // pytest: "FAILED tests/x.py::test_y". unittest özeti "FAILED (failures=1)" kimlik DEĞİL (prompt 84: sayı değişince sahte
  // "yeni kırılma" üretirdi) → parantezle başlayan atlanır.
  PYTEST_FAILED_RE,
  // go: "--- FAIL: TestName (0.00s)"
  /^\s*---\s*FAIL:\s*(.+?)(?:\s*\(.*\))?\s*$/,
];

/**
 * Prompt 84 (koşu 69): Python unittest "FAIL: <ad> (<noktalı.kimlik>)" / "ERROR: <ad> (<noktalı.kimlik>)". Python 3.11+
 * kimlik yöntem adıyla biter (`tests.test_x.T.test_a`); eskiler yalnız sınıfı verir (`tests.test_x.T`) → ad eklenir.
 */
const UNITTEST_FAIL = /^\s*(?:FAIL|ERROR):\s+(\S+)\s+\(([\w.]+)\)\s*$/;

/**
 * Prompt 115: pytest özet satırı "FAILED <nodeid> - <ileti>" biçimindedir; ileti (ör. beklenen 400, gelen 500) kodla
 * değişir ve kimliğe girerse aynı kırık test iki koşu arasında "yeni kırılma" sayılır. Kimlik yalnız düğüm kimliği
 * (`yol::test`, varsa `[parametre]`); ileti yoksa ya da biçim tanınmazsa satır aynen.
 */
const PYTEST_NODE_WITH_MSG = /^(\S+?::[^\s[]+(?:\[.*?\])?) - /;

/**
 * SAF (prompt 115): pytest kimliğinden özet iletisini at. Diske yazılmış eski biçimli kimlikler (`.mycl/behavior-baseline.json`)
 * yeni biçimle karşılaştırılmadan önce bundan geçer; yoksa önceden kırık her test bir kez sahte regresyon görünürdü.
 */
export function withoutPytestMessage(id: string): string {
  return PYTEST_NODE_WITH_MSG.exec(id)?.[1] ?? id;
}

/**
 * Prompt 290 (deneme 313): Playwright liste raporu. Düşüş "✘  7 [chromium] › tests/e2e/x.spec.ts:76:1 › başlık (2.1s)", düşüş
 * bloğu başlığı "  1) [chromium] › tests/e2e/x.spec.ts:76:1 › başlık ─────" (satır ve nokta raporlarında ✘ yok), geçiş "✓ …".
 */
const PW_FAIL = /^\s*✘\s+(?:\d+\s+)?(.+?)\s*$/;
const PW_BLOCK = /^\s*\d+\)\s+(.+?)\s*─{3,}\s*$/;
const PW_PASS = /^\s*✓\s+(?:\d+\s+)?(.+?)\s*$/;

/**
 * SAF (prompt 290, inceleme bulgusu): koşular arası sabit Playwright test kimliği. Süre ("(2.1s)", "(1m 30.2s)"), yeniden deneme
 * ("(retry #1)") ve satır:sütun (dosya düzenlenince kayar) soyulur; kalan proje, dosya ve başlıktır. Yoksa aynı kırık test her
 * koşuda başka kimlikle "yeni kırılma" sayılırdı (pytest iletisinde prompt 115'teki sorunun eşi).
 */
export function playwrightTestId(cap: string): string {
  return cap
    .replace(/\s*\((?:\d+m\s*)?\d+(?:\.\d+)?m?s\)\s*$/, "")
    .replace(/\s*\(retry #\d+\)/g, "")
    .replace(/(\.[cm]?[jt]sx?):\d+:\d+/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** Çıktıdan fail-eden test kimliklerini çıkar (ANSI soy → normalize: trim + boşluk daralt). */
export function parseFailures(output: string): Set<string> {
  const out = new Set<string>();
  const pwFailed = new Set<string>();
  const pwPassed = new Set<string>();
  for (const raw of stripAnsi(output).split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, "");
    const pw = PW_FAIL.exec(line) ?? PW_BLOCK.exec(line);
    if (pw) {
      pwFailed.add(playwrightTestId(pw[1]!));
      continue;
    }
    const pass = PW_PASS.exec(line);
    if (pass) pwPassed.add(playwrightTestId(pass[1]!));
    const u = UNITTEST_FAIL.exec(line);
    if (u) {
      const [, name, dotted] = u as unknown as [string, string, string];
      out.add(dotted.endsWith(`.${name}`) ? dotted : `${dotted}.${name}`);
      continue;
    }
    for (const re of FAIL_PATTERNS) {
      const m = line.match(re);
      if (m && m[1]) {
        const cap = m[1].trim();
        const id = (re === PYTEST_FAILED_RE ? withoutPytestMessage(cap) : cap).replace(/\s+/g, " ");
        // Saf sayı (örn. "5") veya boş → gürültü, atla.
        if (id && !/^\d+$/.test(id)) out.add(id);
        break; // bir satır tek desene sayılır
      }
    }
  }
  // Yeniden denemede geçen (flaky) test düşmüş sayılmaz: Playwright onu da düşüş bloğuyla yazar.
  for (const id of pwFailed) if (id && !pwPassed.has(id)) out.add(id);
  return out;
}

export interface RegressionResult {
  /** Önce YOK (geçiyordu) ama şimdi VAR (düşüyor) = gerçek regresyon. */
  regressed: string[];
  /** İki koşuda da fail = önceden-var (fix'in suçu değil). */
  preExistingCount: number;
  baselineCount: number;
  afterCount: number;
}

/** after ∖ baseline = fix'in YENİ kırdığı testler. */
export function computeRegression(baseline: Set<string>, after: Set<string>): RegressionResult {
  const regressed: string[] = [];
  let preExistingCount = 0;
  for (const id of after) {
    if (baseline.has(id)) preExistingCount++;
    else regressed.push(id);
  }
  return {
    regressed,
    preExistingCount,
    baselineCount: baseline.size,
    afterCount: after.size,
  };
}

/** Düzeltme öncesi test temeli: hangi testler ZATEN kırık. `green` = takım yeşildi. */
export interface RegressionBaseline {
  failures: Set<string>;
  green: boolean;
  /**
   * Prompt 251: düzeltmeden hemen önce kırık olan ama bu isteğin son kabul edilen takım durumunda (çapa) geçen testler. Temelden
   * çıkarılmıştır (önceden var olan sayılmaz); düzeltmeden sonra da kırıksa yeni kırılma sayılır, metin nedenini söyler.
   */
  brokenInRequest?: string[];
}

/**
 * SAF: bir test koşusundan temel çıkar (Faz 8'in kuralı, tek kaynak). Yeşil → ayrıştırılan küme (çoğunlukla boş). Kırmızı ama hiç kırık test
 * ayrıştırılamadı → parser bu runner'ı anlamadı → temel GÜVENİLMEZ → null (çağıran mutlak davranışa düşer).
 */
export function baselineFromRun(code: number, output: string): RegressionBaseline | null {
  // Yeşil koşuda da ayrıştırılan küme SAKLANIR (Faz 8'in eski kodu böyleydi): geçen koşudaki tutarlı gürültü satırı
  // iki tarafta da olur ve farkta iptal olur (dosya başı ilkesi).
  const failures = parseFailures(output);
  if (code === 0) return { failures, green: true };
  return failures.size > 0 ? { failures, green: false } : null;
}

export type RegressionVerdict =
  | { kind: "green" }
  /** Kırmızı ama bütün kırıklar temelde de vardı. */
  | { kind: "no-new"; preExisting: number }
  /** Temelde olmayan kırık var (gerçek regresyon). */
  | { kind: "new"; regressed: string[]; preExisting: number }
  /** Temel yok ya da sonraki çıktı ayrıştırılamadı → kırmızı mutlak regresyon sayılır (Faz 8'deki kural). */
  | { kind: "absolute" };

/** SAF (2026-11-28, koşu 32): düzeltme sonrası koşunun hükmü, temele göre. */
export function regressionVerdict(baseline: RegressionBaseline | null, code: number, output: string): RegressionVerdict {
  if (code === 0) return { kind: "green" };
  if (!baseline) return { kind: "absolute" };
  const after = parseFailures(output);
  if (after.size === 0) return { kind: "absolute" };
  const reg = computeRegression(baseline.failures, after);
  return reg.regressed.length === 0
    ? { kind: "no-new", preExisting: reg.preExistingCount }
    : { kind: "new", regressed: reg.regressed, preExisting: reg.preExistingCount };
}

/**
 * SAF (2026-11-28, koşu 37): test fazı düşüşünün kısa nedeni. Eski hâl `stderr || stdout` alıp baştan kesiyordu;
 * test koşucuları geçen testlerin günlüklerini (console.error) stderr'in başına, kırık testleri ve özeti sona
 * yazıyor → iletiye, mahkemeye ve hata analizine kırık test hiç gitmiyordu. Bu metin kırık test adlarıyla başlar
 * (çağıranların hepsi baştan keser), ardından iki akışın da SONU gelir. Ad ayrıştırılamazsa iki akışın başı ve sonu.
 * Stack'e bağlı değil: ad ayrıştırma `parseFailures`'ın çapraz koşucu desenleriyle.
 *
 * `envLines` (çağıran verir): eski kısa neden penceresinde ortam hatası imzası taşıyan satırlar; ad satırının hemen
 * ardına konur. Eski metin çıktının başını taşıdığı için baştaki errno (ECONNREFUSED, EADDRINUSE…) ortam
 * durdurmasını tetikliyordu; özet başı atınca bu kaybolmasın.
 *
 * Bütçe: toplam ~1400 karakter — en dar çağıran (hata analizi) 1500'den keser; stderr sonu da sığmalı.
 */
export function testFailureDigest(
  stdout: string,
  stderr: string,
  envLines: readonly string[] = [],
  maxLen: number = DIGEST_MAX,
  /** Prompt 290: stdout sonundan atılacak satırlar (Faz 16: eski `gateFailureText` gibi ortam imzalı stdout satırı durdurma tetiklemez). */
  tailDrop?: (line: string) => boolean,
): string {
  const out = stripAnsi(stdout).trim();
  const err = stripAnsi(stderr).trim();
  const names = [...parseFailures(`${out}\n${err}`)];
  const tail = (s: string, n: number) => (s.length > n ? `…${s.slice(-n)}` : s);
  const head = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
  const parts: string[] = [];
  if (names.length > 0) {
    parts.push(testNamesLine(names));
  } else {
    parts.push("Kırık test adı ayrıştırılamadı; çıktının başı ve sonu:");
  }
  // Satırlar çağırandan imzanın çevresinden kesilmiş gelir (envSignatureExcerpt); burada yalnız güvenlik tavanı.
  const env = envLines.map((l) => stripAnsi(l).trim()).filter(Boolean).slice(0, 2).map((l) => head(l, 170));
  if (env.length > 0) parts.push(`[ortam izi]\n${env.join("\n")}`);
  if (names.length === 0) {
    // Baş yalnız sondan uzunsa ayrıca gösterilir (kısa çıktı iki kez yazılmasın).
    if (out.length > 400) parts.push(`[stdout başı]\n${head(out, 150)}`);
    if (err.length > 400) parts.push(`[stderr başı]\n${head(err, 150)}`);
  }
  const tails: string[] = [];
  const outTail = tailDrop ? out.split("\n").filter((l) => !tailDrop(l)).join("\n").trim() : out;
  if (outTail) tails.push(`[stdout sonu]\n${tail(outTail, 380)}`);
  if (err) tails.push(`[stderr sonu]\n${tail(err, 380)}`);
  // Prompt 290 (deneme 313): düşen testin hata iletisi (Playwright düşüş bloğu, vitest "Failed Tests" bölümü) çıktının ortasında
  // kalıyordu; baş geçen testlerle, son özetle doluydu. Geçen test satırları atılmış çıktının başı kalan yere sığdırılır —
  // geçenler kırpılır, düşenler değil. Toplam tavan aynı (en dar çağıran 1500'den keser).
  const room = maxLen - [...parts, ...tails].join("\n\n").length - 40;
  const detail = names.length > 0 ? detailSource(failureDetail(out), failureDetail(err), names) : "";
  if (detail && room > 120) parts.push(`${DETAIL_HEADER}\n${head(detail, room)}`);
  return [...parts, ...tails].join("\n\n");
}

/** Özetin toplam tavanı (prompt 290): hata analizi 1500'den keser, stderr sonu da sığmalı. */
const DIGEST_MAX = 1400;

/** Geçen test satırı (koşucudan bağımsız işaretler): ✓ ✔ √, "ok", PASS/PASSED, go "--- PASS:". */
const PASS_LINE = /^\s*(?:[✓✔√]|ok\b|PASS(?:ED)?\b|---\s*PASS:)/;

/**
 * SAF (prompt 290, inceleme bulgusu): ayrıntı hangi akıştan. Kırık test adını taşıyan akış seçilir (Playwright stdout'a, Jest
 * stderr'e yazar; npm başlığı stdout'u hiç boş bırakmaz); ikisi de taşımıyorsa uzun olanı.
 */
function detailSource(dOut: string, dErr: string, names: readonly string[]): string {
  const has = (d: string) => names.some((n) => d.includes(n.split(" › ").pop() ?? n));
  if (has(dOut)) return dOut;
  if (has(dErr)) return dErr;
  return dOut.length >= dErr.length ? dOut : dErr;
}

/** SAF (prompt 290): geçen test satırları atılmış, ardışık boş satırları teke inmiş çıktı. */
export function failureDetail(text: string): string {
  return text
    .split(/\r?\n/)
    .filter((l) => !PASS_LINE.test(l))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * SAF: kırık test adları satırı — ilk 12 ad (toplam 300 karakter), gerisi sayıyla. Satır `TEST_NAMES_PREFIX` ile başlar ki
 * `withoutTestNamesLine` onu ortam/hesap imzası taramasından çıkarsın. `testFailureDigest`'ten çıkarıldı (çıktısı aynen); prompt
 * 231'den beri Faz 8'in düz kırmızı tam koşusu da aynı satırı yazar.
 */
export function testNamesLine(names: readonly string[]): string {
  const shown = names.slice(0, 12);
  const joined = shown.join(" | ");
  return (
    `${TEST_NAMES_PREFIX}${names.length}): ${joined.length > 300 ? `${joined.slice(0, 300)}…` : joined}` +
    (names.length > shown.length ? ` (+${names.length - shown.length} daha)` : "")
  );
}

/** Gerileme düşüş metninin üst sınırı: çağıranlar önüne kısa bir ilk satır koyar, hata analizi 1500'den keser (prompt 58). */
export const REGRESSION_FAILURE_TEXT_MAX = 1400;

/**
 * SAF (2026-11-29, prompt 58): gerileme koruması düşünce hata analizine ve mahkemeye giden metin. Koşu 54'te düşüş nedeni
 * yalnız "regression-guard: fix broke tests" idi; mahkeme aynı testi 4 dk / 35 araç çağrısıyla yeniden buldu ve yanlış
 * hüküm verdi ("düzeltmeden önce de vardı" — oysa test temelde geçiyordu). Metin: yeni kırılan testler (birkaç tane,
 * gerisi sayıyla), önceden kırık sayısı, temelde geçtikleri; temel yoksa ya da çıktı ayrıştırılamadıysa bunu söyleyen satır;
 * ardından `testFailureDigest`. Yeşil / yeni kırık yok → boş.
 */
export function regressionFailureText(
  v: RegressionVerdict,
  hasBaseline: boolean,
  output: string,
  /** Prompt 251: temelden çıkarılan, bu istekte daha önce kırılmış testler (`RegressionBaseline.brokenInRequest`). */
  brokenInRequest: readonly string[] = [],
): string {
  if (v.kind === "green" || v.kind === "no-new") return "";
  const lines: string[] = [];
  if (v.kind === "new") {
    const shown = v.regressed.slice(0, 5).map((s) => (s.length > 100 ? `${s.slice(0, 100)}…` : s));
    // Satır `TEST_NAMES_PREFIX` ile başlar ki `withoutTestNamesLine` onu ortam/hesap/yoğunluk imzası taramasından çıkarsın
    // (test ADI "retries when Overloaded" gibi olabilir; inceleme bulgusu).
    lines.push(
      `${TEST_NAMES_PREFIX}newly broken by the fix, ${v.regressed.length}): ${shown.join(" | ")}` +
        (v.regressed.length > shown.length ? ` (+${v.regressed.length - shown.length} more)` : ""),
    );
    lines.push(`Already broken before the fix (not caused by it): ${v.preExisting}.`);
    const earlier = v.regressed.filter((t) => brokenInRequest.includes(t)).length;
    lines.push(
      earlier === 0
        ? "The newly broken tests PASSED in the baseline taken right before the fix — this fix broke them."
        : `${earlier} of them were already failing right before this fix, but PASSED at this request's last accepted test run — they ` +
            "were broken earlier in THIS request (not pre-existing) and must pass again; the rest PASSED right before the fix.",
    );
  } else {
    lines.push(
      hasBaseline
        ? "Tests are red after the fix, but no failing test could be parsed from the output — counted as a regression."
        : "Tests are red after the fix; no baseline was taken before the fix — counted as a regression.",
    );
  }
  // Prompt 290 (inceleme bulgusu): özetin ayrıntı bölümü önek satırlarıyla birlikte tavana sığar; yoksa kesim çıktının sonunu atardı.
  const head = lines.join("\n");
  return `${head}\n\n${testFailureDigest(output, "", [], REGRESSION_FAILURE_TEXT_MAX - head.length - 2)}`.slice(0, REGRESSION_FAILURE_TEXT_MAX);
}

/** `testFailureDigest`'in ad satırı öneki — `withoutTestNamesLine` ile AYNI sabit (ikisi ayrışmasın). */
const TEST_NAMES_PREFIX = "Kırık testler (";

/**
 * SAF (prompt 290, deneme 313): kapı düşüş kaydının (`<ad>-fail`) ayrıntısı. Özet kırık test adlarıyla başlıyorsa ad satırının
 * tamamı (en çok 400 karakter; `testNamesLine` adları zaten 300 karakterde keser) — eskiden ilk 200 karakter alınıyordu ve
 * Faz 16'da kayıt yalnız geçen testleri taşıyordu. Öteki metin bugünkü gibi ilk 200 karakter.
 */
export function failureRecordSnippet(text: string): string {
  if (!text.startsWith(TEST_NAMES_PREFIX)) return text.slice(0, 200);
  return text.split("\n", 1)[0]!.slice(0, 400);
}

/**
 * SAF (2026-11-28): hesap/ortam imzası denetiminden önce özetin ad satırını çıkar. Test ADLARI (`billing > …`,
 * `returns 503 on ECONNREFUSED`) hesap ya da ortam hatası değildir; yanlış durdurmaya yol açmasın.
 */
export function withoutTestNamesLine(text: string): string {
  // Prompt 290 (inceleme bulgusu): özetin ayrıntı bölümü (düşen testin hata iletisi, ör. Playwright'ın "connect ECONNREFUSED")
  // de imza taramasına girmez: o bölüm eklenmeden önce bu ileti ya çıktının ortasında kalıyordu ya da (Faz 16) ortam imzalı
  // stdout satırı süzülüyordu. Bölüm, sonraki "[stdout sonu]" / "[stderr sonu]" başlığına kadardır.
  const out: string[] = [];
  let inDetail = false;
  for (const l of text.split("\n")) {
    if (l === DETAIL_HEADER) inDetail = true;
    else if (inDetail && /^\[(?:stdout|stderr) sonu\]$/.test(l)) inDetail = false;
    if (!inDetail && !l.startsWith(TEST_NAMES_PREFIX)) out.push(l);
  }
  return out.join("\n");
}

/** Özetin düşen test ayrıntısı bölümünün başlığı (prompt 290). */
const DETAIL_HEADER = "[düşenlerin ayrıntısı]";

