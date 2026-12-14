// task-completion — bir kuyruk işi "Tamamlandı" (KİLİTLİ) damgalanabilir mi? SAF karar.
//
// KÖK NEDEN (canlı cave kanıtı 2026-07-30): tek ölçüt `hasDeliverable` idi — "proje klasöründe görünür
// bir dosya var mı". Mevcut bir projede bu HER ZAMAN doğru → süreç Faz 17'ye ulaştığı anda iş "done"
// damgalanıyordu, o iterasyonda hiçbir şey yapılmamış olsa bile. En açık kanıt: 13 Temmuz 15:52-15:58
// arasında altı standart iş (test altyapısı, responsive, güvenlik temeli, parmak izi, hata kataloğu,
// yardım kılavuzu) ortalama 70 saniyede "tamamlandı" işaretlendi; o dakikalarda audit'te tek bir dosya
// yazma olayı yok, bütün fazlar ya atlandı ya da denetim yapılamadan geçildi. Kullanıcı "37 işten hiçbiri
// bitmedi" diyor, kuyruk ise "26 tamamlandı" gösteriyordu.
//
// Yeni ölçüt: BU İTERASYONDA gerçekten iş yapıldığına dair POZİTİF kanıt. İki meşru kanıt türü var:
//   (a) dosya yazıldı/değiştirildi (codegen yazma olayları),
//   (b) "değişiklik gerekmedi" POZİTİF olarak kanıtlandı (inceleme yapıldı, kod zaten karşılıyor /
//       bulgu kanıtla false-positive çıktı / gerçek uygulamada sorun yok).
// Kanıt yoksa iş "done" DAMGALANMAZ; kuyruğa döner (mevcut yeniden deneme merdiveni; üç denemede
// otomatik durur, kaybolmaz). Bu, "atlama yok" ile çelişmez — iş kaybolmuyor, yalnız YALAN söylenmiyor.
//
// harness-verdict.ts'in kardeşi: aynı audit olay girdisi, aynı "yalnız bu iterasyon" pencere sözleşmesi.

import { allBlindspotLensTasks } from "./task-queue/system-task.js";
import { lastOutcomeByPhase, type GateFailure } from "./harness-verdict.js";
import type { AuditEvent } from "./types.js";
import { hasSourceExt, isBuildConfigFile, isTestPath, MYCL_E2E_DIR } from "./file-classify.js";
import { DENY_SEGMENTS } from "./prototype-cache.js";
import { isAbsolute, relative } from "node:path";

/** Audit olayının bu modül için gereken alanları (harness-verdict ile aynı gevşek şekil). */
export interface CompletionAuditEvent {
  event?: string;
  detail?: string;
  ts?: number;
  /** Prompt 124: hükümle aynı kapı sonucu hesabı (lastOutcomeByPhase) faz numarasını ister. */
  phase?: number;
}

/**
 * Dosyaya yazan/değiştiren audit olayları — fix/scope.ts ile AYNI küme (tek doğruluk kaynağı orası;
 * burada kopya tutmak yerine oradan import edilir).
 */
export type CompletionEvidence =
  | { kind: "code-write"; events: string[] }
  /** Prompt 220: yazma olayı yok ama bu isteğin tabanından beri ajan kaynaklı proje dosyaları değişti (kabukla yazılmış). */
  | { kind: "file-state"; files: string[] }
  | { kind: "no-change-needed"; signal: string }
  | { kind: "verification-no-change" }
  | { kind: "window-unknown" }
  | { kind: "none" };

export interface CompletionInput {
  /** BU İTERASYONA süzülmüş audit olayları (iteration_started_at sonrası). */
  events: readonly CompletionAuditEvent[];
  /** Audit gerçekten okunabildi mi (false → kanıt penceresi bilinmiyor). */
  auditReadable: boolean;
  /** state.iteration_started_at biliniyor mu (eski kayıtlarda yok). */
  iterationWindowKnown: boolean;
  /** hasDeliverable(projectRoot) — proje boş mu (bugünkü boş build kilidi). */
  deliverableExists: boolean;
  /**
   * Ajan kaynaklı değişen dosyalar (MyCL'in kendi çıktıları elenmiş). Prompt 220: çağıran, yazma olayı yoksa bu isteğin
   * tabanından beri eklenen ve değişen proje dosyalarını var olan ölçümle (`changedSinceIterationBase` + `filterAgentAuthored`)
   * verir; taban yoksa vermez (bugünkü yol).
   */
  agentAuthoredFiles?: readonly string[];
  /** Dosyaya yazan audit olaylarının adları (fix/scope.ts WRITE_EVENTS). */
  writeEvents: ReadonlySet<string>;
  /** Prompt 124: işin tekrar anahtarı (kuyruk kaydından; yoksa undefined → bugünkü kurallar). */
  dedupKey?: string;
}

export type CompletionDecision =
  | { verdict: "done"; evidence: CompletionEvidence; note?: string }
  | { verdict: "requeue"; reason: string; userMessage: string };

/**
 * "Değişiklik gerekmedi" POZİTİF kanıtları. Dikkat: escalate (müfettiş çözemedi) kanıt DEĞİLDİR —
 * o "bilmiyoruz" demektir. Yalnız gerçekten bir inceleme yapılıp "gerek yok" sonucuna varılan olaylar.
 */
const NO_CHANGE_NEEDED_EVENTS: ReadonlySet<string> = new Set([
  "phase-5-no-change-needed", // ajan inceledi: kod spec'i zaten karşılıyor
  "mahkeme-suppress-accept-continue", // iki bağımsız değerlendirme KANITLA false-positive dedi
  "realapp-verify-pass", // bildirilen sorun çalışan uygulamada YOK
]);

/**
 * MAHKEME DÜZELTMESİ (2026-07-30): iki meşru iş `phase-N-complete` olayını DETAY ile ayırt ediyor —
 * olay adı genel olduğu için (her fazda yazılır) yalnız bu detaylar kanıt sayılır:
 *  - `mahkeme_false_positive_suppressed`: gate döngüsündeki mahkeme bulguyu kanıtla false-positive ilan etti
 *    (çalışan koda dokunulmadı — meşru "değişiklik gerekmedi").
 *  - `gate_autofix_resolved`: gate kendi içinde oto-düzeltildi. Bu yolda codegen gözlemcisi bağlı olmadığı
 *    için dosya yazma olayı audit'e düşmüyor; kanıt bu olaydır (yoksa düzeltilmiş güvenlik işi
 *    "kanıtsız" sayılıp kuyruğa geri dönerdi).
 */
const COMPLETE_DETAIL_EVIDENCE: ReadonlySet<string> = new Set([
  "mahkeme_false_positive_suppressed",
  "gate_autofix_resolved",
]);

/**
 * BİLEREK kanıt sayılmayan olaylar: bunlar HER pipeline sonunda koşar (yaşayan dökümantasyon tazeleme,
 * kılavuz ekran görüntüleri, spec yenileme). Kanıt sayılsalardı düzeltme tamamen etkisiz olurdu —
 * hiçbir iş yapılmayan bir koşu bile "dosya yazıldı" görünürdü.
 */
export const NON_EVIDENCE_EVENTS: ReadonlySet<string> = new Set([
  "living-docs-update",
  "guide-shots-generated",
  "devs-spec-refresh",
  "prototype-cache-saved",
  "error-catalog-ensured",
  // Çalışma zamanı hatası kaydı bir İŞ KANITI değildir — tam tersi, uygulamanın hata verdiğini
  // söyler. Kanıt sayılırsa hata fırlatan boş bir tur "iş yapıldı" diye yeşile döner.
  "runtime-error-recorded",
]);

/** R2'nin olay kanıtı: penceredeki dosya yazma olayları (MyCL'in kendi akış sonu olayları hariç), tekilleştirilmiş. */
function writeEvidenceEvents(inp: Pick<CompletionInput, "events" | "writeEvents">): string[] {
  const writes = inp.events
    .map((e) => e.event ?? "")
    .filter((ev) => inp.writeEvents.has(ev) && !NON_EVIDENCE_EVENTS.has(ev));
  return [...new Set(writes)];
}

/**
 * SAF (prompt 220): karar dosya durumu kanıtına ulaşacak mı — proje dolu, pencere biliniyor ve penceredeki yazma olayı yok.
 * Çağıran ölçümü yalnız o zaman yapar; yazma olayı olan işte ölçüm de not da olmaz (karar birebir aynı).
 */
export function needsFileStateEvidence(inp: Omit<CompletionInput, "agentAuthoredFiles">): boolean {
  return inp.deliverableExists && inp.auditReadable && inp.iterationWindowKnown && writeEvidenceEvents(inp).length === 0;
}

/** SAF: iş "Tamamlandı" damgalanabilir mi? Karar sırası deterministik. */
export function decideTaskCompletion(inp: CompletionInput): CompletionDecision {
  // R0 — BUGÜNKÜ davranış birebir: proje boş → sahte tamamlanma kilidi (mesaj metni de korunur).
  if (!inp.deliverableExists) {
    return {
      verdict: "requeue",
      reason: "boş build — hiç uygulama/kaynak dosyası üretilmedi (sahte tamamlanma kilidi)",
      userMessage:
        "⛔ İş 'Tamamlandı' DAMGALANMADI — boş build (hiç uygulama/kaynak dosyası üretilmedi). İş kuyruğa geri kondu; bir sonraki denemede farklı yaklaşım kullanılacak.",
    };
  }
  // R1 — kanıt penceresi bilinmiyorsa eski davranışı sürdür ama SESSİZ kalma (KATI #4).
  if (!inp.auditReadable || !inp.iterationWindowKnown) {
    return {
      verdict: "done",
      evidence: { kind: "window-unknown" },
      note: "ℹ️ Bu işin çalışma kaydı okunamadı — 'Tamamlandı' damgalandı ama yapılan iş kayıttan doğrulanamadı.",
    };
  }
  // R2 — gerçek dosya kanıtı (codegen yazma olayları veya ajan kaynaklı değişen dosya).
  const writes = writeEvidenceEvents(inp);
  if (writes.length > 0) {
    return { verdict: "done", evidence: { kind: "code-write", events: writes } };
  }
  // Prompt 220 (deneme 228): kod yazan ajan dosyaları kabukla yazınca (heredoc, `sed -i`, betik) yazma olayı düşmüyor; dosya
  // durumu kanıtı R3'ten ÖNCE gelir (227'de altı dosya değiştiren iş "değişiklik gerekmedi" kanıtıyla bitmişti). Kör nokta
  // görünür kalır (kural 4): not sohbete, çağıran denetim kaydına yazar.
  const files = inp.agentAuthoredFiles ?? [];
  if (files.length > 0) {
    const shown = files.slice(0, 3).join(", ") + (files.length > 3 ? ` (+${files.length - 3})` : "");
    return {
      verdict: "done",
      evidence: { kind: "file-state", files: [...files] },
      note:
        `ℹ️ Bu turda ${files.length} proje dosyası değişti (${shown}) ama hiçbir dosya yazma kaydı yok — dosyalar dosya ` +
        "araçlarıyla değil kabuk komutuyla yazılmış görünüyor. İş, dosya durumundan doğrulanarak tamamlandı.",
    };
  }
  // R3 — "değişiklik gerekmedi" POZİTİF kanıtı.
  for (const e of inp.events) {
    const ev = e.event ?? "";
    if (NO_CHANGE_NEEDED_EVENTS.has(ev)) {
      return { verdict: "done", evidence: { kind: "no-change-needed", signal: ev } };
    }
    // Gerçek uygulama kapısı bu işe UYGULANAMADI (nötr) → ayrı bir eksiklik değil.
    if (ev === "realapp-verify-skipped" && String(e.detail ?? "").startsWith("not_applicable")) {
      return { verdict: "done", evidence: { kind: "no-change-needed", signal: `${ev}:not_applicable` } };
    }
    // Faz tamamlanma olayının DETAYI kanıt taşıyor mu (mahkeme false-positive / gate oto-düzeltmesi)?
    if (ev.startsWith("phase-") && ev.endsWith("-complete") && COMPLETE_DETAIL_EVIDENCE.has(String(e.detail ?? ""))) {
      return { verdict: "done", evidence: { kind: "no-change-needed", signal: `${ev}:${e.detail}` } };
    }
  }
  // R3b (prompt 124, deneme 97) — kör nokta merceğinin DOĞRULAMA işi: metni ajana "geçerliyse düzelt; değilse neden geçersiz
  // olduğunu yaz ve devam et" derdi → değişiklik gerektirmeyen sonuç meşrudur. (Prompt 130: mercek artık iş açmıyor; kural
  // kuyruklarda kalmış ESKİ mercek işleri bitebilsin diye durur.) Akış bütün kapılardan geçip bittiyse
  // (penceresinde phase-17-complete) ve dosya kanıtı yoksa iş tamamlanır; yoksa R4 onu kuyruğa döndürüp bütünüyle yeniden
  // koşturuyordu (17 dk, değer yok). Kullanıcı işleri ve öteki sistem işleri için R4 aynen.
  // İnceleme bulgusu: phase-17-complete yalnız akışın BİTTİĞİNİ söyler (KISMİ akışta da yazılır). Kapıların geçtiğinin kanıtı
  // hükümle aynı hesaptır: bu pencerede çözülmemiş kapı düşüşü yok (kabul / yumuşak tamamlanma düşüş sayılır) ve müfettişin
  // "çözemedim, devam" kararı yok (yukarıdaki başlık: kanıt değildir). Aksi hâlde R4 aynen.
  if (
    allBlindspotLensTasks([{ dedup_key: inp.dedupKey }]) &&
    inp.events.some((e) => e.event === "phase-17-complete") &&
    !inp.events.some((e) => e.event === "mahkeme-escalate-accept-continue") &&
    lastOutcomeByPhase(inp.events.map((e) => ({ ts: e.ts ?? 0, phase: e.phase ?? -1, event: e.event ?? "", caller: "mycl-orchestrator", detail: e.detail }) as AuditEvent))
      .gateFailures.length === 0
  ) {
    return {
      verdict: "done",
      evidence: { kind: "verification-no-change" },
      note: "🔎 Doğrulama işi: iddia kodda doğrulanmadı, değişiklik gerekmedi — iş tamamlandı.",
    };
  }
  // R4 — hiçbir kanıt yok: iterasyon boşa döndü. "Tamamlandı" demek yalan olur.
  return {
    verdict: "requeue",
    reason: "bu iterasyonda hiçbir dosya değişmedi ve 'değişiklik gerekmedi' kanıtı da yok",
    userMessage:
      "⛔ İş 'Tamamlandı' DAMGALANMADI — bu turda hiçbir dosya değişmedi ve 'değişikliğe gerek yok' diyen bir kanıt da üretilmedi (fazlar atlanmış/denetim yapılamamış olabilir). İş kuyrukta kaldı; farklı yaklaşımla yeniden denenecek.",
  };
}

/**
 * SAF: değişen dosya listesinden MyCL'in KENDİ pipeline sonu çıktılarını ele.
 * Gerekçe: living-docs (.md), kılavuz ekran görüntüleri (.png) ve devs/ kayıtları `onTaskMaybeComplete`
 * ÇAĞRILMADAN ÖNCE yazılıyor → git değişen dosya listesi her koşuda dolu görünür, kanıt değeri sıfırdır.
 */
export function filterAgentAuthored(files: readonly string[]): string[] {
  const out: string[] = [];
  for (const f of files) {
    const p = f.replace(/\\/g, "/");
    if (p.startsWith(".mycl/") || p.includes("/.mycl/")) continue;
    if (p.startsWith("devs/") || p.includes("/devs/")) continue;
    // 2026-08-03: kılavuz artık projenin İÇİNE de yazılıyor (docs/ + <statik>/docs/). Bunlar MyCL'in
    // KENDİ pipeline sonu çıktısı — "ajan iş yaptı" kanıtı SAYILMAZ, yoksa hiçbir iş yapılmayan bir tur
    // bile kılavuz tazelendiği için "tamamlandı" damgası alırdı (tam da kapattığımız sahte yeşil).
    // .json uzantısı aşağıdaki uzantı filtresine takılmadığı için yol bazlı elemek ŞART.
    if (p.includes("docs/guide-shots/")) continue;
    if (p.includes("docs/help-pages.json")) continue;
    if (p === "docs/kullanim-kilavuzu.md" || p === "docs/user-guide.md") continue;
    const lower = p.toLowerCase();
    if (lower.endsWith(".md") || lower.endsWith(".png") || lower.endsWith(".jpg")) continue;
    out.push(f);
  }
  return out;
}

/**
 * SAF (prompt 221): dosya durumu kanıtına (prompt 220) giren dosyalar — `filterAgentAuthored` ve yalnız kaynak kapsamı: kaynak
 * uzantılı, kök derleme ya da test ayarı değil (`isBuildConfigFile`), MyCL'in E2E klasöründe ya da test çıktısı klasöründe değil.
 * MyCL'in projeye tek seferlik yazdıkları (Playwright ayarı ve E2E klasörü, E2E bağımlılığı ve kilit dosyası, kapı ayarları, vite
 * eki, `.gitignore` satırları, CSP meta etiketi) böylece ajanın işi sayılmaz; yoksa var olan projede R4 delinir. Kaynak dosyası
 * olmayan değişiklik (yalnız stil, şablon, ayar) dosya durumundan kanıt olmaz: tamamlanma bugünkü olay kanıtına kalır.
 */
export function fileStateEvidenceFiles(files: readonly string[]): string[] {
  return filterAgentAuthored(files).filter((f) => {
    const p = f.replace(/\\/g, "/");
    const segs = p.split("/");
    return hasSourceExt(p) && !isBuildConfigFile(p) && !segs.includes(MYCL_E2E_DIR) && !segs.some((s) => DENY_SEGMENTS.has(s));
  });
}

/**
 * SAF (prompt 133; deneme 106 ve 103): Faz 11+ kapısının kapı içi düzeltmesi (kapının kendi düzeltmesi ya da mahkeme
 * düzeltmesi) geçtikten ve gerileme koruması yeşil olduktan SONRA ne yapılır? Geç düzeltme önceki bir kapının sağladığını
 * sessizce geri alabiliyordu: 106'da Faz 13 `package.json`'a override ekledi, Faz 16'nın düzeltmesi onu SİLDİ (açık geri
 * geldi, Faz 13 yeniden koşmadı); 103'te Faz 16'nın düzeltmesi CSP'ye `'unsafe-inline'` ekledi (Faz 13'ün CSP denetimi yeniden
 * koşmadı).
 * - Faz < 11 ya da değişen dosyaların HEPSİ test dosyası / MyCL'in kendi çıktısı → `none` (bugünkü davranış).
 * - Ürün dosyası değişti, bu yinelemede dönüş yapılmadı → `recheck` (Faz 10'dan o faza kesin kapılar yeniden koşar).
 * - Ürün dosyası değişti, dönüş zaten yapıldı → `refuse` (kapı içi kabul edilmez; normal hata yolu kapıları yeniden koşar).
 */
export function lateFixRecheckStep(p: {
  phase: number;
  projectRoot: string;
  editedFiles: readonly string[];
  alreadyRechecked: boolean;
}): { kind: "none" } | { kind: "recheck" | "refuse"; productFiles: string[] } {
  if (p.phase < 11) return { kind: "none" };
  const rel = p.editedFiles
    .map((f) => (isAbsolute(f) ? relative(p.projectRoot, f) : f).replace(/^\.\//, ""))
    .filter((f) => f && !f.startsWith(".."));
  const productFiles = filterAgentAuthored(rel).filter((f) => !isTestPath(f));
  if (productFiles.length === 0) return { kind: "none" };
  return { kind: p.alreadyRechecked ? "refuse" : "recheck", productFiles: [...new Set(productFiles)] };
}

/**
 * SAF (prompt 183/184; deneme 155): Faz 16 hazırlığı uçtan uca test bağımlılığını KURDUYSA (kurulum sonucu `installed` →
 * bildirim ve kilit dosyası değişti) önceki kesin kapılar bu değişikliği görmeden geçmiş olur. 155'te bir proje testi bu
 * değişiklikle kırmızıya döndü, hiçbir kapı birim testlerini yeniden koşmadı ve hüküm PASS oldu.
 * - Bildirim değişmedi (`already`; yalnız iskelet yazılmış olsa da) → `none` (bugünkü davranış).
 * - Kapı döngüsü dışında (tek faz koşusu, tam test, bakım) → `note` (yalnız görünür ileti ve olay; yeniden koşu yok).
 * - Kapı döngüsünde ilk sefer → `recheck` (Faz 10'dan kesin kapılar yeniden).
 * - Kapı döngüsünde bu döngü koşusunda zaten yeniden koşuldu (`alreadyRechecked`, yerel bayrak) → `note`, Faz 16 sürer.
 *   Prompt 184: 183'teki `refuse` kalktı ve sınır geç düzeltme damgasından ayrıldı — o damga önceden kullanılmışsa her ilk
 *   kurulum Faz 16'da düşüyordu; kurulum komutu kaydı yazmadan başarılı dönünce de dönüş sonsuz döngüye giriyordu.
 */
export function e2eSetupRecheckStep(p: {
  manifestChanged: boolean;
  gateLoop: boolean;
  alreadyRechecked: boolean;
}): "none" | "note" | "recheck" {
  if (!p.manifestChanged) return "none";
  if (!p.gateLoop || p.alreadyRechecked) return "note";
  return "recheck";
}

/**
 * SAF (prompt 254): bu yinelemede akış sonu eski test emniyeti düştüyse onaysız değişen eski testler (son `old-test-guard-fail`
 * kaydının dosyaları); düşmediyse null. Düşen işte iş "Tamamlandı" damgalanmaz: hüküm PASS değildir, iş kaydı ve son ileti de
 * aynı şeyi söyler.
 */
export function oldTestGuardFailFiles(events: ReadonlyArray<{ event?: string; detail?: string }>): string[] | null {
  let last: { detail?: string } | undefined;
  for (const e of events) if (e.event === "old-test-guard-fail") last = e;
  if (!last) return null;
  const m = /^files=\d+\s+(.*)$/.exec(String(last.detail ?? ""));
  return m?.[1] ? m[1].split(",").map((s) => s.trim()).filter(Boolean) : [];
}

/** SAF (prompt 254): eski test emniyeti düşen işin durma nedeni — neyin eksik olduğu ve kullanıcının ne yapabileceği tek cümle. */
export function oldTestGuardStopReason(files: readonly string[]): string {
  const which = files.length > 0 ? files.join(", ") : "bir eski test";
  return (
    `daha önce var olan testin beklentisi onaysız değişti (${which}); bu eski davranışın değişmesi isteniyorsa bunu yeni bir ` +
    "istekte açıkça yaz, istenmiyorsa işi yeniden dene"
  );
}

/** Kullanıcının soruya cevap vererek bilerek kabul ettiği bulgu (tamamlanma ayrıntısı); MyCL'in kendi kabulü bunlardan değildir. */
function userAcceptedDetail(detail: string | undefined): boolean {
  const d = String(detail ?? "");
  return d === "security_accepted_by_user" || d.startsWith("finding_accepted_permanently");
}

/**
 * SAF (prompt 255; 254'ün genel hâli): hüküm PASS değilken iş "Tamamlandı" damgalanmaz. Bu yinelemede açık kalan her kapı düşüşü
 * (`lastOutcomeByPhase`, hükmün kendi hesabı) işi durdurur. Kullanıcının soruya cevap vererek bilerek kabul ettiği kapı durdurmaz
 * (son tamamlanması `security_accepted_by_user` ya da `finding_accepted_permanently…`). Durdurmayan durumda null.
 * Akış sonu eski test emniyetinin düşüşü (Faz 17'de `old-test-guard-fail`) bu kuralın bir hâlidir; nedeni eski test cümlesidir.
 */
type LooseEvent = { event?: string; detail?: string; phase?: number; ts?: number };

/**
 * SAF (prompt 255): hükmün açık saydığı kapı düşüşleri iki kümede — kullanıcının soruya cevap vererek kabul ettikleri ve ötekiler
 * (işi durduranlar). Doğrulama özeti ve iş sonu kararı aynı ayrımı kullanır.
 */
export function openGateSplit(loose: ReadonlyArray<LooseEvent>): { blocking: GateFailure[]; userAccepted: GateFailure[] } {
  // Denetim kaydı satırları (okuyucunun tipi gevşek); hüküm hesabı tam olay tipini ister.
  const events = loose as ReadonlyArray<AuditEvent>;
  const lastComplete = new Map<number, string | undefined>();
  for (const e of events) if (e.event === `phase-${e.phase}-complete`) lastComplete.set(e.phase, e.detail);
  const all = lastOutcomeByPhase([...events]).gateFailures;
  const accepted = (f: GateFailure) => f.event !== "old-test-guard-fail" && userAcceptedDetail(lastComplete.get(f.phase));
  return { blocking: all.filter((f) => !accepted(f)), userAccepted: all.filter(accepted) };
}

export function verdictTaskStop(loose: ReadonlyArray<LooseEvent>): { phases: number[]; reason: string } | null {
  const events = loose as ReadonlyArray<AuditEvent>;
  const open = openGateSplit(loose).blocking;
  if (open.length === 0) return null;
  const oldTest = open.some((f) => f.event === "old-test-guard-fail") ? oldTestGuardFailFiles(events) : null;
  const others = open.filter((f) => f.event !== "old-test-guard-fail");
  const parts: string[] = [];
  if (others.length > 0) {
    parts.push(
      `hüküm KISMÎ, düşük kalan kapı: ${others.map((f) => `Faz ${f.phase} (${f.event})`).join(", ")}; nedenini doğrulama ` +
        "özetinde gör, düzeltilmesini istiyorsan işi yeniden dene",
    );
  }
  if (oldTest !== null) parts.push(oldTestGuardStopReason(oldTest));
  return { phases: open.map((f) => f.phase), reason: parts.join("; ") };
}
