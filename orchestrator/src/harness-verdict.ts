// harness-verdict — akış sonunda audit.log'dan üretilen DÜRÜST hüküm (SAF). Adı, prompt 264'te (2026-12-15) depodan
// kaldırılan ekransız deneme betiğinden (harness.mjs) kalır; depoda hükmü artık yalnız uygulama çağırır.
//
// Kritik: mekanik gate'ler (Faz 10-17) SOFT — başarısız olsa bile orchestrator
// `phase-N-complete` (detail:"soft_complete_after_fail") yazıp devam eder; üst bar
// "TAMAMLANDI" der. Bu modül o gerçeği yüzeye çıkarır: gate patladıysa hüküm PASS değil
// PARTIAL'dır. Saf → test edilebilir; akış sonu özeti ve prototip kaydı bunu audit event'leriyle çağırır.

import type { AuditEvent } from "./types.js";
import type { RealAppGateOutcome } from "./verify-feature.js";
import { isNonUiProjectType, PROJECT_AGE_SKIP_PREFIX } from "./mechanical-skip-signal.js";
import { TRIAL_SKIP_PHASE_9_REASON } from "./resume-decision.js";

export type Verdict = "PASS" | "PARTIAL" | "FAIL";

export interface GateFailure {
  phase: number;
  event: string;
  detail?: string;
}

export interface HarnessVerdict {
  verdict: Verdict;
  /** phase-17-complete (veya -20) görüldü mü — pipeline sonuna ulaştı mı. */
  completed: boolean;
  /** Başarısız gate'ler (faz başına bir kayıt): bu yinelemedeki SON sonucu başarısız olan fazlar. */
  gateFailures: GateFailure[];
  /**
   * Düştü, düzeltildi (2026-11-28, prompt 28): bu yinelemede düşüp sonra TEMİZ tamamlanan fazlar (faz başına
   * bir kayıt; son çözülen düşüş). Hükmü düşürmez; akış özeti ayrı ve doğru adla anar.
   */
  resolvedFailures: GateFailure[];
  /**
   * Atlanan GÜVENLİK taramaları (örn. csp-evaluator-skipped, semgrep-skipped,
   * phase-13-skipped). Boş değilse: tool eksikti → "tarandı" denemez → false-green
   * koruması (PASS yerine PARTIAL).
   */
  securitySkipped: string[];
  /** Faz 16 (E2E) atlandı ve bu MyCL'in kapatabileceği bir boşluk (ortam/ayar kaynaklı DEĞİL). */
  e2eSkipped: string[];
  /**
   * Gerçek-app doğrulama kapısı KOŞMASI gerekiyordu ama koşamadı ya da sonucu kanıt sayılmadı (`realapp-verify-skipped`;
   * prompt 30'dan beri `app-open-unavailable` de). Boş değilse: fix yalnız birim-doğrulandı, çalışan uygulamada
   * kanıtlanmadı → çıplak PASS değil PARTIAL (false-green koruması, KATI #4). Olay adları; biçimi `pipeline_end` ile aynı.
   */
  realAppSkipped: string[];
  /**
   * Prompt 186: `realAppSkipped`'a giren `realapp-verify-skipped` olaylarının benzersiz ayrıntıları (neden). Özet metni
   * `realAppSkipPhrase` ile bunlardan kurulur ("koşamadı (…)" ya da "sayılmadı (…)").
   */
  realAppSkipDetails: string[];
  /**
   * İşletim sisteminin başlar başlamaz durdurduğu kapı araçları (prompt 108, `killed_at_start` atlamaları; hangi fazda
   * olursa olsun). Boş değilse: o boyut ölçülmedi → PASS yerine PARTIAL.
   */
  blockedTools: string[];
  /**
   * Prompt 110: proje türü arayüz sunmuyor (api, cli, library, ml) ve Faz 15 entegrasyon testi bulamadı
   * (`missing_command` / `stub_script`). Bu türlerde Faz 16 atlandığı için uçtan uca davranışın tek kanıtı budur → PARTIAL.
   */
  integrationMissing: boolean;
  /**
   * Prompt 200: Faz 9'dan sonra yapılan düzeltmelerin farkı risk incelemesinden geçmedi (neden; `postReviewStatus`). Doluysa
   * PASS yerine PARTIAL. Yoksa alan yok (Faz 9 bu yinelemede koşmadı, fark boştu ya da odaklı inceleme koştu).
   */
  postReviewGap?: string;
  /**
   * Prompt 217: Faz 9 (risk incelemesi) deneme anahtarıyla atlandı (`phase-9-skipped`, ayrıntı `TRIAL_SKIP_PHASE_9_REASON` ile
   * başlar; değer o ayrıntı). Doluysa PASS yerine PARTIAL: incelemesiz geçiş tam geçişle karışmaz. Başka nedenli Faz 9 atlaması
   * bu alanı açmaz (bugünkü davranış).
   */
  riskReviewSkipped?: string;
  /** Süreç çıkış kodu: 0=PASS, 2=PARTIAL, 1=FAIL. */
  exitCode: 0 | 1 | 2;
  summary: string;
}

const COMPLETE_EVENTS = new Set(["phase-17-complete", "phase-20-complete"]);

/** Prompt 200: risk incelemesinin (Faz 9 ya da akış sonundaki odaklı incelemesi) gördüğü ağaç kaydedildi (ayrıntı `ref=` ya da `error=`). */
export const RISK_REVIEW_BASE_EVENT = "risk-review-base";
/**
 * Prompt 200: akış sonu kontrolü — Faz 9'dan sonraki düzeltmelerin farkı. Ayrıntı: `none` (fark boş), `reviewed …` (odaklı inceleme
 * koştu, yeni düzeltme yok), `fixing …` (odaklı inceleme düzeltme çıkardı, kapılar Faz 10'dan yeniden koşuyor), `unreviewed reason=…`
 * (inceleme koşamadı). Farkın dosya ve satır aralıkları `diff=` ile yazılır.
 */
export const POST_REVIEW_CHECK_EVENT = "post-review-check";

export type PostReviewStatus =
  | { kind: "not-applicable" | "clean" }
  | { kind: "unreviewed" | "pending"; reason: string };

/**
 * SAF (prompt 200): Faz 9'dan sonra yapılan düzeltmelerin odaklı incelemesinin durumu (olaylar kayıt sırasıyla). Risk incelemesinin
 * ağacı hiç kaydedilmediyse (Faz 9 koşmadı ya da bu özellikten önceki kayıt) `not-applicable`. Kaydedildiyse son kayıttan SONRAKİ
 * son akış sonu kontrolüne bakılır: `none`/`reviewed` → `clean`; `unreviewed` → nedeniyle; kontrol yoksa ya da son kontrol düzeltmeye
 * döndüyse (`fixing`) → `pending`. Hüküm `clean` ve `not-applicable` dışında PASS olamaz; açılıştaki tamamlanma `pending`'de işi
 * sessizce bitirmez.
 */
export function postReviewStatus(events: readonly AuditEvent[]): PostReviewStatus {
  let base = false;
  let check: AuditEvent | null = null;
  for (const e of events) {
    if (e.event === RISK_REVIEW_BASE_EVENT) {
      base = true;
      check = null;
    } else if (e.event === POST_REVIEW_CHECK_EVENT) {
      check = e;
    }
  }
  if (!base) return { kind: "not-applicable" };
  if (!check) return { kind: "pending", reason: "akış sonu kontrolü koşmadı" };
  const d = String(check.detail ?? "");
  if (d === "none" || d.startsWith("reviewed")) return { kind: "clean" };
  if (d.startsWith("unreviewed")) {
    const reason = d.replace(/^unreviewed(?: reason=)?/, "").split(" | diff=")[0].trim();
    return { kind: "unreviewed", reason: reason || "inceleme koşamadı" };
  }
  return { kind: "pending", reason: "odaklı incelemenin düzeltmelerinden sonra fark yeniden ölçülmedi" };
}

/**
 * Güvenlik-baseline Unit 2 (false-green koruması): bir güvenlik tarayıcısı atlandıysa
 * (tool eksik / komut yok) sonuç "yeşil" sayılamaz — taranmadı. Lint/test skip'i
 * (faz 10/14...) güvenlik değil; yalnız güvenlik scan'lerini yakala (regex'siz, sade).
 */
function isSecuritySkip(e: AuditEvent): boolean {
  if (!e.event.endsWith("-skipped")) return false;
  // Prompt 108: işletim sisteminin durdurduğu araç `blockedTools` ile bir kez sayılır ("araç eksikti" yanlış neden olurdu).
  if (String(e.detail ?? "").startsWith("killed_at_start")) return false;
  // KÖK FİX (kod-analiz 2026-06-07): Faz 13 = güvenlik fazı → oradaki HER `-skipped` bir güvenlik
  // tarayıcısının atlanmasıdır (csp-evaluator, semgrep*, security-headers, data-sanitization,
  // web-security, gitleaks, phase-13-skipped...). Eskiden SABİT isim-listesi (csp/secret-scan/
  // semgrep) security-headers/data-sanitization/web-security'yi KAÇIRIYOR + "secret-scan" hiçbir
  // gerçek event'le eşleşmiyordu → güvenlik fazı atlansa bile PASS verilebiliyordu (false-green).
  // Phase'e bağlamak (mechanical-runner skip'leri phase=opts.phaseId yazar) drift-proof.
  if (e.phase === 13) return true;
  // 2026-08-03: Faz 17 (sizma testi) de bir GUVENLIK boyutudur. Eskiden kosulsuz "complete" yaziyordu
  // (hic tarama yapmadan) ve hukme HIC yansimiyordu → sahte yesil.
  // AMA hangi atlama hukmu dusurur, hangisi notr kalir — ayrimi onemli (yanlis alarm da yasak):
  //  - ARAC EKSIK / TARAMA COKTU  → MyCL'in duzeltebilecegi gercek eksik → KISMI.
  //  - Ortam/kapsam kaynakli (proje web hedefi sunmuyor, calisan uygulama yok, kaynak degismedi,
  //    platform desteklenmiyor) → NOTR. Bunlar zaten dogrulama ozetinde "DOGRULANMADI" olarak GORUNUR;
  //    ayrica hukmu dusurmek hem ikinci kez ayni seyi sayar (calisan uygulama yoklugunu gercek-app kapisi
  //    ZATEN dusuruyor) hem de her kosuyu kalici KISMI yapip prototip kaydini olduruyordu.
  if (e.phase === 17) {
    const d = String(e.detail ?? "");
    if (d.startsWith("skip_unless=")) return false;
    // Prompt 152: genç projede (6 aydan küçük) Faz 17 bilerek koşmaz (Ümit'in kararı) → kapsam kaynaklı, NÖTR.
    if (d.startsWith(PROJECT_AGE_SKIP_PREFIX)) return false;
    if (d === "no_dev_server" || d === "unsupported_platform" || d === "unchanged_since_last_scan")
      return false;
    // 2026-11-28 (prompt 30): uygulama açılamadı → boşluk `app-open-unavailable` olayıyla (realAppSkipped) BİR kez
    // sayılır; burada da sayılsa özet aynı nedeni "araç eksikti" diye ikinci kez yazardı (inceleme bulgusu).
    if (d.startsWith("dev_server_start_failed")) return false;
    return true; // missing_command / scan_failed / bilinmeyen → gercek bosluk
  }
  return false;
}

/**
 * SAF (2026-09-18): Faz 16 (E2E) ATLANDI mı — ve bu atlama hükmü düşürmeli mi?
 *
 * KANIT: üç atlama yolu da `phase-16-skipped` yazıp hemen ardından düz `phase-16-complete` yazıyordu;
 * `computeVerdict` yalnız `*-fail` aradığı için E2E hiç koşmasa bile hüküm temiz kalıyordu. Hasar
 * YALNIZ hükümdeydi — doğrulama özeti atlamayı kullanıcıya zaten "DOĞRULANMADI" diye gösteriyor.
 *
 * Faz 17'nin taksonomisi burada birebir tekrarlanıyor: hükmü YALNIZ "MyCL'in düzeltebileceği boşluk"
 * düşürür. Ortam/kapsam/kullanıcı ayarı NÖTR kalır — aksi halde kalıcı bir ayar kalıcı KISMİ üretir,
 * bu da prototip kaydını ve modül stoklamasını sessizce öldürür (yaşanmış regresyon).
 *
 * Detay iki formatta gelebilir: eski kayıtlarda çıplak (`playwright_disabled ...`), yeni damga
 * kapısından geçenlerde `via=skipped reason=<...>`. İkisi de aynı şekilde sınıflandırılır.
 */
function isE2ESkip(e: AuditEvent): boolean {
  if (e.event !== "phase-16-skipped") return false;
  const ham = String(e.detail ?? "");
  const d = ham.startsWith("via=skipped reason=") ? ham.slice("via=skipped reason=".length) : ham;
  if (d.startsWith("skip_unless=")) return false; // proje UI sunmuyor → NÖTR
  if (d.startsWith("killed_at_start")) return false; // prompt 108: blockedTools ile bir kez sayılır
  if (d.startsWith("playwright_disabled")) return false; // kullanıcı ayarı → NÖTR
  if (d.startsWith("precheck_fail reason=unsupported")) return false; // stack E2E'ye çevrilemez → NÖTR
  if (d === "no_controller") return false; // pipeline dışı stub → NÖTR
  return true; // install_failed / scaffold_failed / bilinmeyen → gerçek boşluk
}

/**
 * SAF (prompt 108; koşu 81): işletim sisteminin başlar başlamaz öldürdüğü kapı aracı (`killed_at_start`). Hangi fazda
 * olursa olsun gerçek boşluk: Faz 10, 14 ve 15 atlamaları başka kural tarafından sayılmıyor; engellenen linter ya da
 * test koşucusu bu kural olmadan PASS üretirdi. Döner: aracın adı (ayrıntıdaki `tool="…"`), değilse null.
 */
export function killedAtStartTool(e: AuditEvent): string | null {
  if (!e.event.endsWith("-skipped")) return null;
  const d = String(e.detail ?? "");
  if (!d.startsWith("killed_at_start")) return null;
  return /tool="([^"]+)"/.exec(d)?.[1] ?? e.event.slice(0, -"-skipped".length);
}

/**
 * SAF (YZLLM 2026-07-21): gerçek-app doğrulama kapısı KOŞAMADI mı (ortamsal engel). Yalnız
 * `realapp-verify-skipped` — `realapp-verify-fail` zaten `-fail`→PARTIAL yolundan geçer, burada değil.
 * `not_applicable_*` detayı HARİÇ (YZLLM onayı 2026-07-24): sentezlenmiş kapı UI senaryosuna çevrilemeyen
 * işe (güvenlik/test-altyapı) uygulanamadı → NÖTR; PARTIAL damgalamak yanlış sarı üretirdi.
 */
function isRealAppSkip(e: AuditEvent): boolean {
  // 2026-11-28 (prompt 30): arayüzü boru hattının kurduğu projede çalışan uygulama gereken adım (Faz 12 sayfa ölçümü,
  // Faz 17) için uygulama AÇILAMADI → MyCL'in kapatabileceği boşluk, nötr değil.
  if (e.event === "app-open-unavailable") return true;
  return e.event === "realapp-verify-skipped" && !String(e.detail ?? "").startsWith("not_applicable");
}

// ───────── Prompt 186: gerçek uygulama doğrulamasının atlama nedeni (tek ifade kaynağı) ─────────
// Deneme 158: test koştu ve onarımdan sonra geçti, onarım bir beklentinin türünü değiştirdi; sohbet "üretilen test hileliydi",
// akış ve hüküm özeti her nedende aynı sabit "araç yok" metnini yazdı. Neden artık denetim ayrıntısından okunur; beş yer bu
// işlevi kullanır (sohbet iletisi, `last_fail`, doğrulama özeti, akış özeti, hüküm özeti).

type RealAppCannotRunReason = Extract<RealAppGateOutcome, { outcome: "cannot_run" }>["reason"];

/** Test hiç koşmadan duran nedenlerin metni (index.ts `reasonTR`'den taşındı; yeni bir neden eklenirse derleyici metin ister). */
const REALAPP_NEVER_RAN: Record<Exclude<RealAppCannotRunReason, "guard_tripped" | "repair_changed_expectation">, string> = {
  no_dev_server: "dev server ayağa kalkmadı",
  no_playwright: "Playwright kurulamadı",
  codegen_failed: "doğrulama testi üretilemedi",
  aborted: "doğrulama kesinti/iptalle yarıda kaldı",
  not_found: "senaryo/sayfa bulunamadı",
  error: "doğrulama beklenmedik hata verdi",
};
const REALAPP_NEVER_RAN_BY_DETAIL = new Map<string, string>([
  ...Object.entries(REALAPP_NEVER_RAN),
  // index.ts kapı gövdesinin istisna yolu (`realapp-verify-skipped` ayrıntısı `gate-error`).
  ["gate-error", REALAPP_NEVER_RAN.error],
]);

/** Denetim ayrıntısının öneki: onarım beklentiyi değiştirdi (`repair_changed_expectation: <kayıp>`). */
export const REALAPP_REPAIR_CHANGED_EXPECTATION: RealAppCannotRunReason = "repair_changed_expectation";

/**
 * SAF (prompt 186): `realapp-verify-skipped` ayrıntılarından Türkçe ifade. Test hiç koşmadıysa "koşamadı (<neden>)"; koştu ama
 * sonucu kanıt sayılmadıysa "sayılmadı (<neden>)"; tanınmayan ayrıntı ham hâliyle "koşamadı (neden: <ayrıntı>)". Birden çok
 * ayrıntı → benzersiz ifadeler "; " ile; boş liste ya da boş ayrıntı → "koşamadı (neden: kayıtta yok)".
 */
export function realAppSkipPhrase(details: readonly string[]): string {
  const one = (raw: string): string => {
    const d = raw.trim();
    if (d === "guard_tripped") return "sayılmadı (üretilen test hileliydi: mock/boş)";
    if (d === REALAPP_REPAIR_CHANGED_EXPECTATION || d.startsWith(`${REALAPP_REPAIR_CHANGED_EXPECTATION}:`)) {
      const loss = d.slice(REALAPP_REPAIR_CHANGED_EXPECTATION.length + 1).trim();
      return (
        "sayılmadı (doğrulama testi onarımdan sonra geçti ama onarım testin bir beklentisini değiştirdi" +
        `${loss ? `: ${loss}` : ""}; değiştirilmiş testin geçmesi kanıt değil)`
      );
    }
    const known = REALAPP_NEVER_RAN_BY_DETAIL.get(d);
    return known ? `koşamadı (${known})` : `koşamadı (neden: ${d || "kayıtta yok"})`;
  };
  return [...new Set((details.length > 0 ? details : [""]).map(one))].join("; ");
}

/**
 * SAF (prompt 110; koşu 79, 82): arayüz sunmayan türde Faz 15 entegrasyon testi bulamadı mı. Fazın bu iterasyondaki SON
 * sonucuna bakılır (atlama, geçiş ya da düşüş olayı): son olay `phase-15-skipped` ve nedeni `missing_command` ya da
 * `stub_script` ise true. Arayüzlü tür, öteki atlama nedenleri (`profile_resolve_null`, `killed_at_start` — o
 * `blockedTools` ile sayılır) ve tür bilinmiyorsa false.
 */
export function integrationTestsMissing(events: readonly AuditEvent[], projectType: string | undefined): boolean {
  if (!isNonUiProjectType(projectType)) return false;
  let last: AuditEvent | undefined;
  for (const e of events) {
    if (e.phase !== 15) continue;
    if (e.event.endsWith("-skipped") || e.event.endsWith("-pass") || e.event.endsWith("-fail")) last = e;
  }
  if (!last || last.event !== "phase-15-skipped") return false;
  const reason = String(last.detail ?? "").trim().split(/\s+/)[0];
  return reason === "missing_command" || reason === "stub_script";
}

/**
 * SAF (YZLLM 2026-06-20, canlı remax_BO iter#2 sarı-gate kök fix): audit event'lerini BU İTERASYONA süz
 * (ts >= iterStart). audit.jsonl append-only + tüm iterasyonları tutar → computeVerdict'e SÜZÜLMEMİŞ log
 * verilince ÖNCEKİ iterasyonun gate-fail'leri (örn. iter#1'de sarı kalan Faz 11/12/16) BU iterasyona
 * taşınıyor → gate gerçekte temiz geçse bile "yine sarı"/PARTIAL. iterStart=0/yok → tümü (ilk-ever, geriye-uyumlu).
 */
export function eventsSince(events: AuditEvent[], iterStart: number): AuditEvent[] {
  if (!iterStart || iterStart <= 0) return events;
  return events.filter((e) => (e.ts ?? 0) >= iterStart);
}

/**
 * `phase-N-complete` ayrıntısının sınıfı (2026-11-28, prompt 28). Liste koddaki BÜTÜN yazıcılardan çıkarıldı
 * (`index.ts`, `phase-complete.ts`, faz denetleyicileri); her biri açıkça sınıflandı:
 * - `accepted`: faz bulgusu ÇÖZÜLMEDEN geçildi → düşüş işareti (başarısız kalır).
 *   `soft_complete_after_fail` (yumuşak geçiş, döngü kırıcının kabulü, eksik çıktı, Faz 17 kısmi),
 *   `security_accepted_by_user` (kullanıcı kabulü, bulgu kuyruğu kabulü), `security_accepted_auto` (MyCL'in otomatik kabulü), `finding_accepted_permanently …`,
 *   `mahkeme_false_positive_suppressed` (bugün de başarısız sayılıyordu: önünde kapının `-fail` olayı durur — aynı kalır).
 * - `clean`: kapı/faz gerçekten geçti. Ayrıntısız (mekanik geçiş, Faz 17), `gate_autofix_resolved` (kapı yeniden koştu
 *   ve geçti), faz denetleyicilerinin kendi
 *   ölçü metinleri (Faz 3/4 `sha256=`, Faz 5 `output_verified`, Faz 7 `DB şeması
 *   yazıldı`, Faz 8 `green=`) ve serbest metinli onaylar (Faz 1 niyet, Faz 2 zenginleştirme, Faz 6 kullanıcı onayı,
 *   Faz 9 risk kararı).
 * - `skipped`: koşmadı ya da kanıt üretmedi (`via=skipped reason=`, Faz 5 `external dev server detected`; atlama
 *   olayının öneklerini de tanır) → düşüşü çözmez, tek başına düşüş de sayılmaz.
 * - `unknown`: listede yok → GÜVENLİ TARAF: düşüş işareti (yeni bir ayrıntı sessizce yeşil sayılmasın).
 */
export type CompletionClass = "clean" | "accepted" | "skipped" | "unknown";

const ACCEPTED_EXACT = new Set([
  "soft_complete_after_fail",
  "security_accepted_by_user",
  "security_accepted_auto", // prompt 89: MyCL'in otomatik kabulü — kullanıcı kabulüyle aynı sınıf (PARTIAL)
  "mahkeme_false_positive_suppressed",
]);
const ACCEPTED_PREFIX = ["finding_accepted_permanently"];
const CLEAN_EXACT = new Set(["", "gate_autofix_resolved"]);
// `via=skipped reason=` damga kapısının atlaması. Ötekiler bugün atlama OLAYININ ayrıntısında durur (tamamlanma
// ayrıntısız yazılır, atlama olayı korur); yine de tamamlanmaya taşınırsa atlama sayılsın diye listede.
// `external dev server detected`: Faz 5 dışarıda koşan bir sunucu buldu, kurulum ve başlatma KOŞMADI → kapının
// geçtiğini kanıtlamaz: önceki düşüşü çözmez, tek başına düşüş de sayılmaz (inceleme bulgusu).
const SKIPPED_PREFIX = [
  "via=skipped reason=",
  "skip_unless=",
  "needed_phases=",
  "scoped_run:",
  "origin=foreign",
  "external dev server detected",
];
/** Faz denetleyicisinin kendi tamamlanma ölçüsü (faz → önekler). */
const CLEAN_PREFIX_BY_PHASE: Record<number, string[]> = {
  3: ["sha256="],
  4: ["sha256="],
  5: ["output_verified"],
  7: ["DB şeması yazıldı"],
  // Prompt 195: iş parçalarının paralel kümesi — ayrıntı yalnız birleşik sonuçta tam takım ve ölçüt testi kapıları geçince yazılır.
  8: ["green=", "parallel_pieces="],
};
/** Ayrıntısı serbest metin olan onay fazları (niyet özeti, zenginleştirme, kullanıcı onay metni, risk kararı). */
const FREE_TEXT_CLEAN_PHASES = new Set([1, 2, 6, 9]);

/** SAF: tamamlanma ayrıntısını sınıfla. Önce ayrılmış (kabul / atlama) ayrıntılar, sonra fazın kendi ölçüsü. */
export function classifyCompletionDetail(phase: number, detail: string | undefined): CompletionClass {
  const d = String(detail ?? "");
  if (ACCEPTED_EXACT.has(d) || ACCEPTED_PREFIX.some((p) => d.startsWith(p))) return "accepted";
  if (SKIPPED_PREFIX.some((p) => d.startsWith(p))) return "skipped";
  if (CLEAN_EXACT.has(d)) return "clean";
  if ((CLEAN_PREFIX_BY_PHASE[phase] ?? []).some((p) => d.startsWith(p))) return "clean";
  if (FREE_TEXT_CLEAN_PHASES.has(phase)) return "clean";
  return "unknown";
}

/**
 * Prompt 141: regresyon korumasının "tam takım yeşil" geçişinin ayrıntısı (`regression-guard.ts` bunu yazar; tek kaynak).
 * "no-new" geçişi (`no-regression (pre-existing N fail, …)`) bu DEĞİLDİR: önceden kırık sayılan testler arasında regresyon olabilir.
 */
export const REGRESSION_GUARD_GREEN_DETAIL = "fix sonrası tam test geçti";

/**
 * SAF (2026-11-28, prompt 28): her fazın bu yinelemedeki SON sonucu. Olaylar kayıt sırasıyla gezilir:
 * - Düşüş işareti: fazın `*-fail` olayı (bulgu olayları dahil: `adversarial-test-fail`, `regression-guard-fail`),
 *   ya da `accepted` / `unknown` sınıflı tamamlanma, ya da `soft_complete_after_fail` ayrıntılı herhangi bir `-complete`.
 * - Çözüm: son düşüşten SONRA fazın `clean` tamamlanması — o tamamlanmanın hemen önünde fazın atlaması
 *   (`phase-N-skipped`) yoksa. Atlamadan sonra gelen tamamlanma kapının geçtiğini kanıtlamaz; atlama o tamamlanmayla
 *   tüketilir, sonraki gerçek koşu yeniden sınar.
 * - Prompt 141: açık düşüş işaretlerinin HEPSİ `regression-guard-fail` olan faz, ondan SONRA gelen tam takım yeşil kanıtıyla
 *   (`regression-guard-pass` + `REGRESSION_GUARD_GREEN_DETAIL`, hangi fazda yazılmış olursa olsun) çözülür.
 * Çözülmemiş düşüş → `gateFailures`; çözülmüş → `resolvedFailures` (faz yeniden düşerse yine başarısız).
 */
/**
 * SAF (prompt 207): gerçek uygulama kapısının bu yinelemedeki SON sonucu (`realapp-verify-pass|fail|skipped` olaylarının sonuncusu).
 * Faz 16'ya dönüşten sonra geçen işte ilk düşüş kayıtta kalır ama sonuç "geçti"dir. Olay yoksa null.
 */
export function lastRealAppVerdict<E extends { event: string; detail?: string }>(events: readonly E[]): E | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.event === "realapp-verify-pass" || e.event === "realapp-verify-fail" || e.event === "realapp-verify-skipped") return e;
  }
  return null;
}

export function lastOutcomeByPhase(events: AuditEvent[]): {
  gateFailures: GateFailure[];
  resolvedFailures: GateFailure[];
} {
  const open = new Map<number, GateFailure>();
  const skippedSince = new Set<number>();
  const resolved = new Map<number, GateFailure>();
  // Prompt 117: fazın açık düşüşüne katılan BÜTÜN düşüş işaretleri (open faz başına yalnız birini tutar).
  const openMarks = new Map<number, Set<string>>();
  const mark = (e: AuditEvent) => {
    const marks = openMarks.get(e.phase) ?? new Set<string>();
    marks.add(e.event);
    openMarks.set(e.phase, marks);
    const prev = open.get(e.phase);
    // Faz başına tek kayıt; açıklayıcı `-fail` olayını kabul/soft tamamlanmaya tercih et (eski davranış).
    if (!prev || (e.event.endsWith("-fail") && !prev.event.endsWith("-fail"))) {
      open.set(e.phase, { phase: e.phase, event: e.event, detail: e.detail });
    }
    skippedSince.delete(e.phase);
  };
  // Prompt 207: akış sonundaki gerçek uygulama kapısının düşüşü (`realapp-verify-fail`) yalnız SONRAKİ bir `realapp-verify-pass` ile
  // çözülür; Faz 16'ya dönüşte Faz 16'nın kendi tamamlanması onu çözmez (kapı yeniden geçmeden "geçti" denmez). Dönüş olmayan akışta
  // kapı son olaydır ve düşüşü bugünkü gibi açık kalır.
  let realappOpen: GateFailure | null = null;
  let realappResolved: GateFailure | null = null;
  for (const e of events) {
    const exactComplete = e.event === `phase-${e.phase}-complete`;
    if (e.event === "realapp-verify-fail") {
      realappOpen ??= { phase: e.phase, event: e.event, detail: e.detail };
      continue;
    }
    if (e.event === "realapp-verify-pass") {
      if (realappOpen) realappResolved = realappOpen;
      realappOpen = null;
      continue;
    }
    if (e.event.endsWith("-fail")) {
      mark(e);
      continue;
    }
    // Atlama olayı: `phase-N-skipped` ve türevleri (`-skipped-by-scope`, `-skipped-integrate`): ardından ayrıntısız
    // bir tamamlanma yazılır; o tamamlanma kapının geçtiğini kanıtlamaz (inceleme bulgusu).
    // Prompt 292: ek ölçümler koşunca ana komutun koşmaması bilgi olayıdır (`phase-N-main-not-run`); hükümde atlama gibi okunur.
    if (e.event.startsWith(`phase-${e.phase}-skipped`) || e.event === `phase-${e.phase}-main-not-run`) {
      if (open.has(e.phase)) skippedSince.add(e.phase);
      continue;
    }
    // Prompt 117: ana komut atlandı AMA ek taramalar koştu (`phase-N-covered-by-extras`, ayrıntı = koşan adlar). Açık düşüş
    // bu koşan ek taramalardan birinin kendi düşüşüyse (`<ad>-fail`) o tarama gerçekten yeniden sınandı → ardından gelen
    // tamamlanma onu çözer. Ana aracın düşüşü ya da koşmayan taramanın düşüşü atlamadan sonra bugünkü gibi açık kalır.
    // Temkinli: açık düşüşe katılan HER işaret koşan bir ek taramanın kendi düşüşü olmalı (inceleme bulgusu: ilk düşüş ek
    // taramanınken sonradan ana araç da düştüyse, ana araç hiç yeniden koşmadan çözülmüş sayılmasın).
    if (e.event === `phase-${e.phase}-covered-by-extras`) {
      const marks = openMarks.get(e.phase);
      const ran = new Set(String(e.detail ?? "").split(",").map((s) => s.trim()).filter(Boolean));
      if (open.has(e.phase) && marks && [...marks].every((m) => [...ran].some((n) => m === `${n}-fail`))) {
        skippedSince.delete(e.phase);
      }
      continue;
    }
    // Prompt 141 (koşu 133): Faz 11'in düzeltmesi iki testi bozdu (`regression-guard-fail`, faz 11), Faz 14'ün düzeltmesi onardı
    // ve tam takım yeşile döndü ("fix sonrası tam test geçti"); faz 11 yalnız temiz bir `phase-11-complete` ile kapandığı için
    // hüküm PARTIAL kaldı (ürün doğru). Açık düşüşe katılan HER işaret regresyonsa sonraki tam yeşil kanıt onu çözer. Fazın kendi
    // kapısının düşüşü de açıksa faz açık kalır. "no-new" geçişi çözmez. `unit-pass` de çözmez (inceleme kararı, brifin ötesinde):
    // Faz 14 değişen dosyalara daraltılmış koşabilir ve olay bunu ayırt etmez — regresyona uğrayan test kapsam dışında kalabilir.
    if (e.event === "regression-guard-pass") {
      if (e.detail === REGRESSION_GUARD_GREEN_DETAIL) {
        for (const [ph, marks] of openMarks) {
          const o = open.get(ph);
          if (!o || marks.size === 0 || ![...marks].every((m) => m === "regression-guard-fail")) continue;
          open.delete(ph);
          openMarks.delete(ph);
          skippedSince.delete(ph);
          resolved.set(ph, o);
        }
      }
      continue;
    }
    if (!e.event.endsWith("-complete")) continue;
    if (!exactComplete) {
      if (e.detail === "soft_complete_after_fail") mark(e); // eski davranış: herhangi bir soft tamamlanma
      continue;
    }
    const cls = classifyCompletionDetail(e.phase, e.detail);
    if (cls === "accepted" || cls === "unknown") {
      mark(e);
    } else if (cls === "skipped") {
      // Atlama damgası (önünde `phase-N-skipped` durur) bu atlamayı TÜKETİR; düşüş açık kalır, sonraki koşu yeniden sınar.
      skippedSince.delete(e.phase);
    } else {
      const o = open.get(e.phase);
      if (o && skippedSince.has(e.phase)) {
        // Atlamanın ardından gelen tamamlanma (mekanik atlama, yeniden koşunun atlanması) kapının geçtiğini kanıtlamaz.
        skippedSince.delete(e.phase);
      } else if (o) {
        open.delete(e.phase);
        openMarks.delete(e.phase);
        resolved.set(e.phase, o);
      }
    }
  }
  if (realappOpen && !open.has(realappOpen.phase)) open.set(realappOpen.phase, realappOpen);
  if (realappResolved && !open.has(realappResolved.phase) && !resolved.has(realappResolved.phase)) {
    resolved.set(realappResolved.phase, realappResolved);
  }
  const byPhase = (a: GateFailure, b: GateFailure) => a.phase - b.phase;
  return {
    gateFailures: [...open.values()].sort(byPhase),
    resolvedFailures: [...resolved.values()].filter((r) => !open.has(r.phase)).sort(byPhase),
  };
}

/**
 * SAF: audit event'lerinden hüküm. completed + gate-fail yok → PASS; completed ama
 * en az bir gate-fail → PARTIAL (sessiz "tamamlandı" değil); completed değil → FAIL.
 * Gate-fail: fazın bu yinelemedeki SON sonucu başarısızlık (`lastOutcomeByPhase`; 2026-11-28'den önce HERHANGİ bir
 * `*-fail` olayı yetiyordu → düşüp düzelen faz da kalıcı kırmızıydı). skipped başarısızlık SAYILMAZ.
 * NOT: çapraz-iterasyon carryover'ı önlemek için ÇAĞIRMADAN ÖNCE eventsSince ile süz.
 */
/**
 * SAF (2026-11-28, prompt 48; koşu 48): "isteğin kendisi çalışan uygulamada sınandı mı" boşlukları. Özet ve hüküm
 * AYNI listeden beslenir (koşu 48'de aynı saniyede iz kaydı PASS, sohbet özeti KISMÎ dedi). Bu yinelemede
 * `realapp-verify-pass` varsa (temel senaryo gerçek uygulamada, gerçek arka uçla sınandı) boşluk yok. Yoksa: Faz 16'da
 * koşan tek test MyCL'in genel açılış testiyse ya da giriş bilgisi yer tutucuysa bugünkü iki uyarı. `phase16` verilmezse
 * boş liste — eski davranış.
 */
export function featureVerificationGaps(
  events: readonly AuditEvent[],
  phase16?: { smokeKind: string; authStatus: string },
): string[] {
  if (!phase16) return [];
  if (events.some((e) => e.event === "realapp-verify-pass")) return [];
  const gaps: string[] = [];
  if (phase16.smokeKind === "placeholder") {
    gaps.push("E2E testi genel bir sayfa kontrolüydü; istediğin özellik **özel olarak test edilmedi**.");
  }
  if (phase16.authStatus === "placeholder") gaps.push("Giriş yapılmadı (giriş bilgisi yer tutucu).");
  return gaps;
}

export function computeVerdict(
  events: AuditEvent[],
  opts?: {
    deliverableExists?: boolean;
    auditTampered?: boolean;
    /** featureVerificationGaps çıktısı (prompt 48). Doluysa PASS yerine PARTIAL; verilmezse eski davranış. */
    verificationGaps?: readonly string[];
    /** Durumun proje türü (prompt 110: arayüzsüz türde eksik entegrasyon testi). Verilmezse eski davranış. */
    projectType?: string;
  },
): HarnessVerdict {
  const completed = events.some((e) => COMPLETE_EVENTS.has(e.event));

  // KAYIT BÜTÜNLÜĞÜ (adli öz denetim, 2026-09-10): bu fonksiyon canlı ölçümlere değil, diskten GERİ
  // OKUNAN denetim satırlarına bakıyor. Mahkeme geçici bir dizinde kanıtladı: yedi satır
  // değiştirilince (`-fail` → `-complete`) hüküm KISMİ'den GEÇTİ'ye döndü — kapıyı geçmek değil,
  // kapının KAYDINI geçmek yetiyordu. Kayıt kurcalanmışsa buradaki hiçbir hesap anlamlı değildir:
  // en yüksek öncelikli FAIL. (undefined → çağıran doğrulama yapmadı → ESKİ DAVRANIŞ; çapası
  // olmayan projeler bu yüzden bir gecede kırmızıya dönmez — geriye uyum, KATI #14.)
  if (opts?.auditTampered === true) {
    return {
      verdict: "FAIL",
      completed,
      gateFailures: [],
      resolvedFailures: [],
      securitySkipped: [],
      e2eSkipped: [],
      realAppSkipped: [],
      realAppSkipDetails: [],
      blockedTools: [],
      integrationMissing: false,
      exitCode: 1,
      summary:
        "Çalışma kaydının bütünlüğü DOĞRULANAMADI — kayıt üretildikten sonra değiştirilmiş görünüyor. Hüküm bu kayıttan üretildiği için bu koşu yeşil sayılamaz.",
    };
  }

  // BOŞ-BUILD SAHTE-YEŞİL KORUMASI (2026-06-24, canlı kanıt): pipeline tamamlandı AMA hiçbir deliverable
  // üretilmedi (caller hasDeliverable=false geçti — örn. Faz 5 yanlış atlanıp app HİÇ kurulmadı). Gate'ler
  // yoklukta sahte-geçer → bu en yüksek-öncelik FAIL'dir. (deliverableExists undefined → caller kontrol
  // etmedi → eski davranış; geriye-uyumlu.)
  if (completed && opts?.deliverableExists === false) {
    return {
      verdict: "FAIL",
      completed,
      gateFailures: [],
      resolvedFailures: [],
      securitySkipped: [],
      e2eSkipped: [],
      realAppSkipped: [],
      realAppSkipDetails: [],
      blockedTools: [],
      integrationMissing: false,
      exitCode: 1,
      summary:
        "Pipeline tamamlandı AMA hiçbir deliverable/uygulama dosyası üretilmedi — boş build YEŞİL sayılamaz (gate'ler yoklukta sahte-geçti).",
    };
  }

  const { gateFailures, resolvedFailures } = lastOutcomeByPhase(events);

  // false-green koruması: atlanan güvenlik taramaları (dedup).
  const securitySkipped = [
    ...new Set(events.filter((e) => isSecuritySkip(e)).map((e) => e.event)),
  ];

  // false-green koruması: E2E atlandı ve bu MyCL'in kapatabileceği bir boşluk (ortam/ayar DEĞİL).
  const e2eSkipped = [...new Set(events.filter((e) => isE2ESkip(e)).map((e) => String(e.detail ?? e.event)))];

  // false-green koruması: gerçek-app doğrulama kapısı koşamadı (ortamsal) — birim yeşil ama app kanıtlanmadı.
  const realAppSkipped = [
    ...new Set(events.filter((e) => isRealAppSkip(e)).map((e) => e.event)),
  ];
  // Prompt 186: aynı olayların nedeni — özet "koşamadı" ile "sayılmadı"yı ayırsın (`realAppSkipped` biçimi değişmez).
  const realAppSkipDetails = [
    ...new Set(
      events.filter((e) => e.event === "realapp-verify-skipped" && isRealAppSkip(e)).map((e) => String(e.detail ?? "")),
    ),
  ];

  // false-green koruması (prompt 108): işletim sisteminin engellediği kapı araçları (dedup).
  const blockedTools = [
    ...new Set(events.map((e) => killedAtStartTool(e)).filter((t): t is string => t !== null)),
  ];

  const integrationMissing = integrationTestsMissing(events, opts?.projectType);

  // Prompt 200: Faz 9'dan sonra yapılan düzeltmeler odaklı risk incelemesinden geçmediyse PASS olamaz.
  const postReview = postReviewStatus(events);
  const postReviewGap = postReview.kind === "unreviewed" || postReview.kind === "pending" ? postReview.reason : undefined;
  // Prompt 217: Faz 9 deneme anahtarıyla atlandıysa risk incelemesi hiç yapılmadı → PASS olamaz (ayrı ve doğru adla).
  const riskReviewSkipped = events.find(
    (e) => e.event === "phase-9-skipped" && String(e.detail ?? "").startsWith(TRIAL_SKIP_PHASE_9_REASON),
  )?.detail;

  let verdict: Verdict;
  let exitCode: 0 | 1 | 2;
  let summary: string;
  if (!completed) {
    verdict = "FAIL";
    exitCode = 1;
    summary = "Pipeline TAMAMLANMADI (phase-17-complete yok / hard hata).";
  } else if (gateFailures.length > 0) {
    verdict = "PARTIAL";
    exitCode = 2;
    summary = `Pipeline tamamlandı AMA ${gateFailures.length} gate başarısız: ${gateFailures
      .map((g) => `Faz ${g.phase}`)
      .join(", ")}.`;
  } else if (blockedTools.length > 0) {
    // Gate'ler patlamadı AMA en az bir kapı aracı işletim sistemince başlar başlamaz durduruldu → o boyut ölçülmedi.
    verdict = "PARTIAL";
    exitCode = 2;
    summary = `Pipeline tamamlandı ve gate'ler patlamadı AMA bazı kapı araçları koşamadı — işletim sistemi engelledi: ${blockedTools.join(
      ", ",
    )}. Bu boyutlar doğrulanmadı.`;
  } else if (securitySkipped.length > 0) {
    // Gate'ler patlamadı AMA en az bir güvenlik tarayıcısı atlandı (tool eksik) →
    // "tarandı" denemez → çıplak PASS değil PARTIAL (mükemmel/dürüst hedefi).
    verdict = "PARTIAL";
    exitCode = 2;
    summary = `Pipeline tamamlandı ve gate'ler patlamadı AMA güvenlik taraması atlandı (${securitySkipped.join(
      ", ",
    )}) — "tam tarandı" sayılmaz.`;
  } else if (e2eSkipped.length > 0) {
    // Gate'ler patlamadı AMA E2E koşamadı ve nedeni MyCL'in kapatabileceği bir boşluk (araç
    // kurulamadı / iskelet kurulamadı) → "uçtan uca doğrulandı" denemez.
    verdict = "PARTIAL";
    exitCode = 2;
    summary = `Pipeline tamamlandı ve gate'ler patlamadı AMA uçtan uca test koşamadı (${e2eSkipped.join(
      ", ",
    )}) — "E2E doğrulandı" sayılmaz.`;
  } else if (realAppSkipped.length > 0) {
    // Gate'ler patlamadı AMA gerçek-app doğrulama kapısı koşamadı ya da sonucu kanıt sayılmadı (neden ayrıntıdan, prompt 186) →
    // fix yalnız birim-doğrulandı, çalışan uygulamada kanıtlanmadı → çıplak PASS değil PARTIAL (KATI #4).
    verdict = "PARTIAL";
    exitCode = 2;
    summary = realAppSkipped.every((x) => x === "app-open-unavailable")
      ? "Pipeline tamamlandı ve gate'ler patlamadı AMA çalışan uygulama gereken adım için uygulama açılamadı — o ölçüm doğrulanmadı."
      : `Pipeline tamamlandı ve gate'ler patlamadı AMA gerçek uygulama doğrulaması ${realAppSkipPhrase(realAppSkipDetails)} — fix yalnız birim-doğrulandı, çalışan app'te kanıtlanmadı.`;
  } else if (integrationMissing) {
    verdict = "PARTIAL";
    exitCode = 2;
    summary =
      "Pipeline tamamlandı ve gate'ler patlamadı AMA entegrasyon testi koşmadı — bu proje türünde uçtan uca davranışın tek kanıtı entegrasyon testleridir.";
  } else if (postReviewGap !== undefined) {
    verdict = "PARTIAL";
    exitCode = 2;
    summary = `Pipeline tamamlandı ve gate'ler patlamadı AMA Faz 9'dan sonra yapılan düzeltmeler risk incelemesinden geçmedi (${postReviewGap}).`;
  } else if (opts?.verificationGaps && opts.verificationGaps.length > 0) {
    // Gate'ler yeşil AMA isteğin kendisi çalışan uygulamada sınanmadı (prompt 48) → özetle aynı: PASS değil PARTIAL.
    verdict = "PARTIAL";
    exitCode = 2;
    summary = `Pipeline tamamlandı ve gate'ler yeşil AMA isteğin kendisi çalışan uygulamada sınanmadı: ${opts.verificationGaps.join(" ")}`;
  } else if (riskReviewSkipped !== undefined) {
    // Son KISMİ dalı: özet deneme nedenini yalnız başka neden yoksa söyler (anahtar olmasa koşu PASS olurdu); başka nedenler
    // varsa özet onları söyler, deneme uyarısı akış özetinde ayrıca görünür.
    verdict = "PARTIAL";
    exitCode = 2;
    summary =
      "Pipeline tamamlandı ve gate'ler patlamadı AMA Faz 9 risk incelemesi deneme anahtarıyla atlandı " +
      `(${riskReviewSkipped}) — inceleme yapılmadı, sonuç tam geçiş sayılmaz.`;
  } else {
    verdict = "PASS";
    exitCode = 0;
    summary = "Pipeline tamamlandı; tüm gate'ler yeşil.";
  }

  return {
    verdict,
    completed,
    gateFailures,
    resolvedFailures,
    securitySkipped,
    e2eSkipped,
    realAppSkipped,
    realAppSkipDetails,
    blockedTools,
    integrationMissing,
    ...(postReviewGap !== undefined ? { postReviewGap } : {}),
    ...(riskReviewSkipped !== undefined ? { riskReviewSkipped } : {}),
    exitCode,
    summary,
  };
}

/**
 * SAF: bu iterasyonun olaylarından "uygulama gerçekten çalıştı mı" kanıtlarını topla.
 *
 * Hiçbiri yeni ölçüm yapmaz — hepsi ZATEN üretilen sinyaller. Bugüne kadar pipeline sonunda bu
 * soruyu soran bir şey yoktu; yerine geçen ölçüt "klasörde görünür bir şey var mı"ydı ve içeriğe
 * bakmıyordu (canlı kanıt: 27 dosyalık proje, hiç açılmayan uygulama).
 *
 * Her alan POZİTİF kanıt arar: "kanıt yok" ile "çalışmıyor" farklı şeylerdir ve özet metni bu
 * ayrımı korur.
 */
export function collectRunEvidence(events: AuditEvent[]): {
  e2ePassed: boolean;
  screenNotBlank: boolean;
  entryGraphOk: boolean;
  noRuntimeErrors: boolean;
} {
  const has = (p: (e: AuditEvent) => boolean): boolean => events.some(p);
  return {
    e2ePassed: has((e) => e.event === "phase-16-complete" && !String(e.detail ?? "").includes("skipped"))
      && !has((e) => e.event === "phase-16-skipped"),
    // Faz 6 görsel taraması koştu VE boş bulmadı. Hiç koşmadıysa kanıt YOK (iddia da yok).
    screenNotBlank:
      has((e) => e.event === "visual-diff") && !has((e) => String(e.detail ?? "").includes("blank_screen")),
    entryGraphOk: has((e) => e.event === "entry-graph-pass"),
    noRuntimeErrors: !has((e) => e.event === "runtime-error-recorded"),
  };
}
