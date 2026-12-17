// phase-9-debate-review — Faz 9 çok-ajanlı "bulan + çürüten" risk incelemesi (YZLLM 2026-06-13).
//
// Anthropic'in dahili /ultrareview deseni (Code with Claude 2026): N uzman BULUCU her biri TEK kusur
// sınıfı arar (paralel, salt-okunur), sonra her bulguyu BAĞIMSIZ bir ÇÜRÜTÜCÜ gerçek koda karşı yeniden
// doğrular → yanlış-pozitifleri eler. Tek-ajan incelemeden çok daha kaliteli: kaliteyi yükselten asıl şey
// bu yanlış-pozitif ayıklama. hypothesis-investigation fan-out desenini taklit eder (Promise.allSettled ×
// N runClaudeCli, READ_ONLY_DISALLOWED_TOOLS, salt-okunur). ETKİLEŞİMSİZ: bulur → doğrular → decisions[]
// döner (kullanıcı onayı YOK — YZLLM "kendisi en iyisini bulsun"). Çıktı risk-fix dispatch'ine akar.
//
// Backend: CLI/abonelik (runClaudeCli). API modunda caller eski tek-ajan qa-askq'ya düşer (görünür notla;
// "review fan-out CLI-only" açık-maddesiyle tutarlı). FAIL-CLOSED: tüm bulucular patlarsa ok:false → Faz 9
// fail (boş bulgu listesini "risk yok" sayma = sahte-yeşil yasağı).

import { readFileSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { extractKindBlock } from "./cli-json.js";
import { bashCommandsOf, bashCommandTrace, runClaudeCli } from "./cli-run.js";
import { READ_ONLY_DISALLOWED_TOOLS, withReadOnlyProject } from "./tool-policy.js";
import { log } from "./logger.js";
import { dedupeFindings } from "./phase-9-debate-dedup.js";
import { emitAgentEvent, emitChatMessage } from "./ipc.js";
import { withAgentRun } from "./agent-cost-context.js";
import { extractFilePaths } from "./fix/evidence.js";
import { inNonSourceDir } from "./file-classify.js";
import { RISK_DELETE_RULE } from "./planned-deletion.js";

/** Bir bulucunun ürettiği (doğrulama öncesi) ya da doğrulanmış risk bulgusu. */
export interface DebateFinding {
  /** Risk ifadesi (kısa, somut). */
  risk: string;
  /** fix = düzeltilmeli; rule = sistemik, kural ekle. (skip bulguları RAPOR EDİLMEZ — bulucu yalnız gerçek riski döner.) */
  decision: "fix" | "rule";
  /** Kanıt + ne yapılacağı (dosya/satır). */
  detail?: string;
  /** "fix" ise hangi fazda uygulanır: ui→Faz 5, db→Faz 7, code→Faz 8. rule→none. */
  fix_phase: "ui" | "db" | "code" | "none";
  severity: "high" | "medium" | "low";
  /** Hangi eksenin bulucusu buldu (iz). */
  axis: string;
  /**
   * Prompt 224: kapsam nedeniyle kod değişikliğine dönmeyen bulguda çürütücünün "kullanıcıya şimdi sor" hükmü
   * (`attachScopeAsk`). Öteki bulgularda yok.
   */
  scope_ask?: ScopeAsk;
}

export interface DebateAxis {
  key: string;
  label: string;
  focus: string;
  /** YZLLM 2026-06-30: örtüşen eksenler dalgalara bölünür. Dalga 1 (temel) paralel koşar; Dalga 2 (rafine,
   *  örtüştüğü Dalga-1 eksenini tamamlar) Dalga-1 bulgularını GÖRÜR + onları TEKRAR ETMEZ → kendi açısına
   *  odaklanır (daha hızlı/ucuz/temiz). Correctness↔Error-paths, Security↔STRIDE, Maintainability↔Tech-debt. */
  wave: 1 | 2;
}

/** Prompt 173: "eski davranış bozuldu mu" merceğinin anahtarı (sert sinyal bulguları da bu eksenle gelir). */
export const REGRESSION_AXIS = "regression";

/**
 * Prompt 227 (Ümit, 2026-12-11: "faz 9 u en kötü senaryolarla sınayalım. mycl in kalbi burası çünkü"): deneme 236 ve 238'de
 * Faz 9 para gönderme işleminde aynı isteğin iki kez gelmesini (para iki kez gidiyordu) ne düzeltme ne not olarak yazdı; sekiz
 * odak metninin hiçbiri yinelenen isteği adlandırmıyordu. Yeni mercek değil: var olan hata ve uç yollar merceğinin odağına
 * eklenen tek cümle; API şablonu (`phase-09-risk.md`, 4. eksen) aynı cümleyi taşır. Zarar şartı bilerek dar: ikinci
 * uygulamanın gerçek zararı yoksa bulgu yazılmaz (amaç her yazma ucuna koruma istemek değil). DEBATE_AXES'ten önce durmalı
 * (dizi modül yüklenirken kurulur).
 * Prompt 229 (deneme 248): bulucu yüklemede çift istek korumasının olmadığını gördü ama bulgu yazmadı; gerekçesi, aynen: "it has
 * no idempotency key, but the new daily cap limits the harm, and the button is disabled while busy". Var olan cümle aynen kaldı;
 * sonuna koruma tanımı geldi: koruma yalnız durumun değiştiği yerde uygulanıyorsa sayılır; istemci tarafı denetim ve kaybı
 * yalnız sınırlayan üst sınır koruma değildir.
 * Prompt 240 (deneme 260: "Two withdrawals from the same request each deduct legitimately, so I'm not treating replay as a
 * double-apply bug"): ilk cümledeki "report it ONLY when … real harm" yargısı kalktı; yerine zararın olgu tanımı geldi (hangi
 * hareketler zarar sayılır, her isteğin tek başına geçerli olması bunu değiştirmez). Yazıp yazmama kararı artık bulucuda değil:
 * hata ve uç yollar merceği `DUPLICATE_REQUEST_INVENTORY_RULE` dökümünü verir, korumasız satırı MyCL bulguya çevirir.
 */
export const DUPLICATE_REQUEST_FOCUS =
  "A state-changing request delivered twice (retry, double click, replayed request) is real harm when applying it twice " +
  "moves money or stock twice, or makes a duplicate order, booking, message or record that can not be undone, and no guard " +
  "in the code stops the second one from being applied — that each request is valid on its own does not change this. A " +
  "guard counts only when it is enforced where the state changes (on the server or in the " +
  "data store). A disabled button or any other client-side check is not a guard: it does not stop a retried or replayed " +
  "request. A cap that only limits the size of the loss is not a guard: it does not remove the harm.";

/** Prompt 240: yinelenen istek dökümünü veren merceğin anahtarı. */
export const ERROR_PATHS_AXIS = "error-paths";

/**
 * Prompt 240 (Ümit, 2026-12-12: "evet versin tabi. mycl projenin herşeyine hakim olmalı"): hata ve uç yollar bulucusunun ZORUNLU
 * dökümü. Bulucu yargı vermez, iki olgu yazar: zarar veren giriş noktası nerede, aynı isteğin ikinci uygulamasını durduran koruma
 * nerede (ya da "none"). Korumasız satırı kesin kod bulguya çevirir (`duplicateInventoryFindings`). Yalnız bu merceğin istemine
 * girer (İngilizce; ajana gider).
 */
export const DUPLICATE_REQUEST_INVENTORY_RULE =
  "DUPLICATE REQUEST INVENTORY — required for this lens. In this iteration's changed files, list EVERY state-changing entry " +
  "point (route, handler, job, command, or a UI action that calls the server) whose second application moves money or " +
  "stock, or makes an order, booking, message or record that can not be undone. For each one write two facts only: where it " +
  "is (file:line and its name), and where the guard is that stops the same request from being applied a second time " +
  "(file:line, by the guard definition above), or \"none\". You do NOT decide whether a duplicate counts as harm, whether it " +
  "is in scope, or whether it is worth reporting: \"both requests are valid\", \"each one deducts legitimately\", \"it is " +
  "beyond this request's scope\", \"the client should not resend\" or \"a cap limits the loss\" never remove an entry point " +
  "from the list. MyCL turns every \"none\" (and every guard location that does not exist) into a finding for the checker. An " +
  "entry point whose second application changes nothing harmful (e.g. writing the same value again) stays out. When there is " +
  "no such entry point the list is empty, but the field itself is always required.";

/** Prompt 240: hata ve uç yollar bulucusunun çıktı biçimine eklenen satır (dökümün alanı ve örneği). */
export const DUPLICATE_REQUEST_INVENTORY_OUTPUT =
  "For this lens the same JSON block MUST also carry the inventory (empty array when there is no such entry point):\n" +
  '{"kind":"findings","findings":[…],"duplicate_request_inventory":[{"entry":"<file>:<line>","name":"<route or function>","guard":"<file>:<line> or none"}]}';

/** phase-09-risk.md'nin eksenleri — her birine bir uzman bulucu. (YZLLM 2026-06-15: STRIDE eklendi → 7 eksen.) */
export const DEBATE_AXES: DebateAxis[] = [
  { key: "correctness", wave: 1, label: "Correctness", focus: "Does the code actually satisfy EVERY acceptance criterion (not just run)? Unimplemented/partial ACs, wrong logic, off-by-one, broken edge cases." },
  { key: "security", wave: 1, label: "Security", focus: "Input validation, authz/authn boundaries, secrets, injection (SQL/cmd/XSS), unsafe deserialize, SSRF, path traversal, missing rate limits." },
  // YZLLM 2026-06-15 (gstack /cso esinli): yapısal STRIDE tehdit-modeli — düz "security" ekseninden farklı
  // olarak DEĞİŞEN her bileşen/endpoint/veri-akışı için 6 kategoriyi SİSTEMATİK yürür. Hafif: yalnız bu
  // iterasyonun saldırı yüzeyi + yalnız AZALTILMAMIŞ tehditleri bulgu yapar (akademik tam-model değil).
  // Dalga 2: Security bulucusunun bulgularını görür → onları tekrar etmez, yalnız sistematik STRIDE açığını arar.
  { key: "stride", wave: 2, label: "STRIDE threat model", focus: "Walk the 6 STRIDE categories for EACH changed endpoint / data flow / privilege boundary, name the concrete threat, and report ONLY the UNMITIGATED ones: Spoofing (faked identity — weak/missing authn, guessable tokens, no session validation); Tampering (modifiable data/requests — missing integrity/validation, mass-assignment, client-trusted fields); Repudiation (security-relevant actions not logged/auditable — no audit trail on create/delete/permission-change); Information disclosure (response/error/log leaks data the caller shouldn't see — IDOR, verbose stack traces, PII in logs, over-broad SELECT *); Denial of service (attacker-triggerable unbounded work — no pagination/rate-limit, expensive unindexed query, unbounded upload/loop); Elevation of privilege (lower-priv user reaches higher-priv action — missing/!=ownership authz check, insecure direct object reference, role check only in UI)." },
  { key: ERROR_PATHS_AXIS, wave: 2, label: "Error & edge paths", focus: "Failure handling, empty/null/huge/unicode inputs, partial writes/failures, swallowed errors, unhandled rejections, resource leaks. " + DUPLICATE_REQUEST_FOCUS },
  { key: "performance", wave: 1, label: "Performance & resources", focus: "N+1 queries, unbounded loops/allocations, missing indexes, memory/handle leaks, blocking I/O on hot paths." },
  { key: "maintainability", wave: 1, label: "Maintainability", focus: "Duplicated logic, dead code, unclear contracts, leaky/missing abstractions, over-complex flow, shotgun changes." },
  { key: "tech-debt", wave: 2, label: "Technical debt", focus: "TODO/FIXME/HACK markers, prod-mock, hardcoded credentials/config, empty catch, skipped/disabled tests, loosened assertions, lowered thresholds." },
  // Prompt 173 (Ümit, 2026-12-03): "projenin eski halinde ne bozuldu onu da bulması gerekiyor." Girdileri kesin hesaplanır
  // (bağımlı dosyalar, değişen ya da silinen eski testler; `renderRegressionInputs`). Dalga 1: kendi başına temel bir soru.
  { key: REGRESSION_AXIS, wave: 1, label: "Regression of existing behavior", focus: "Which EXISTING behavior did this request's changes break? Check (1) the files listed under 'Files that depend on the changed files': does any caller still assume what changed — function signature, return shape, field names, class or CSS selector names, ordering, default values? (2) every file under 'Pre-existing tests changed or deleted in THIS request': what did the old version expect (git show the base version or read the diff) and does the current production code still satisfy it? (3) earlier features on the same page or endpoint that the change touches. Report ONLY breaks with a demonstrable causal link: which changed line → which existing behavior. A regression is decision 'fix' aimed at RESTORING the old behavior, unless the spec explicitly asks for that behavior change; never propose editing the old test's expectation. ALSO, in the same JSON block, add an \"old_test_verdicts\" array with one entry per file listed under 'Pre-existing tests changed or deleted': {\"path\":\"<as listed>\",\"spec_asks\":true|false,\"reason\":\"<does the spec / user intent explicitly ask for the behavior change this test edit reflects?>\"}. Omit the array only when that list is empty or could not be computed." },
];

/**
 * Prompt 173: kapsam kuralının istisnası — bütün bulucular ve çürütücü AYNI metni görür. Dokunulmamış kod kapsam dışı kalır;
 * ama bu isteğin değişikliğinin dokunulmamış kodda ya da eski bir özellikte yol açtığı bozulma kapsam içidir.
 */
export const REGRESSION_SCOPE_EXCEPTION =
  "EXCEPTION: a breakage that THIS request's change causes in untouched code or in an earlier feature (a caller relying on a " +
  "changed signature, return shape, field/class/selector name, ordering or default; a pre-existing test whose expectation no " +
  "longer holds) IS in scope — it must name which changed line breaks which existing behavior.";

/** Prompt 173: regression bulgusunun düzeltme metnine HER ZAMAN eklenen sınır. */
export const REGRESSION_FIX_BOUNDARY =
  "\n\nDo NOT edit or delete a test that existed before this request to make it pass; fix the production code so the old expectation holds.";

/** Dalga 1 = temel eksenler (paralel, bağımsız). Dalga 2 = rafine eksenler (Dalga-1 bulgularını görür). */
export const WAVE1_AXES = DEBATE_AXES.filter((a) => a.wave === 1);
export const WAVE2_AXES = DEBATE_AXES.filter((a) => a.wave === 2);

export interface DebateReviewContext {
  specRisks: string;
  /**
   * Şartnamenin `Scope` ve `Out of Scope` bölümleri + niyet özeti (2026-11-29, prompt 53). Koşu 48'de istek "Giriş
   * olmasın" iken bulucu "kimlik denetimi yok" bulup giriş ekletti. Bölüm yoksa `getSpecSectionMarkdown`'ın tek satırlık
   * notu gelir. Verilmezse (eski çağıran) bölümler "(not provided)" yazılır.
   */
  specScope?: string;
  specOutOfScope?: string;
  intentSummary?: string;
  phase9Audit: string;
  techDebtFindings: string;
  changedFiles: string;
  /** EDD (foreign, Faz 3): mevcut davranışın kompakt zemini (yoksa ""/undefined). Bulucular değişikliği buna karşı tartar. */
  eddGrounding?: string;
  /**
   * Bulucuların DIŞINDAN gelen bulgular: Faz 8 düşman testinin bulguları (prompt 119, `adversarialDebateFindings`) ve Faz 4
   * kör nokta merceğinin `high` görüşleri (prompt 130, `lensDebateFindings`). Bulucular atlanır; bu bulgular ham listeye
   * girip aynı tekilleştirme, kapsam denetimi ve çürütücüden geçer. Yoksa bugünkü davranış.
   */
  externalFindings?: DebateFinding[];
  /**
   * Prompt 173: regression merceğinin kesin girdileri (`renderRegressionInputs` metni: bağımlı dosyalar + değişen ya da silinen
   * eski testler). Verilmezse bağlam bugünkü gibi.
   */
  regressionInputs?: string;
  /**
   * Prompt 173: bu istekte değişen ya da silinen eski testler (sert sinyal). Her biri için regression merceğinden açık hüküm
   * beklenir; hüküm yoksa ya da "şartname istemiyor" ise bulgu olur ve çürütücüden geçer. null/undefined → hesaplanamadı.
   */
  oldTestChanges?: ReadonlyArray<{ path: string; status: "M" | "D"; deleted: number | null }> | null;
  /**
   * Prompt 183: MyCL'in uçtan uca sözleşmesi (`e2eContractFor`; Playwright özelliği kapalıyken ""). Bulucu da çürütücü de
   * kapsam bölümüyle birlikte görür. Verilmezse bağlam bugünkü gibi.
   */
  e2eContract?: string;
}

export interface DebateReviewResult {
  /** false → tüm bulucular başarısız (fail-closed; caller Faz 9'u "fail" yapmalı, "risk yok" SAYMAMALI). */
  ok: boolean;
  findings: DebateFinding[];
  axisCount: number;
  axisOk: number;
  rawCount: number;
  confirmedCount: number;
  /** Doğrulanan ama şartnameyle çeliştiği için kod değişikliğine dönmeyen (`rule` + "Out of scope:") bulgu sayısı (prompt 53). */
  scopeBlockedCount: number;
  /**
   * Prompt 130: çürütülen (ya da çürütücüsü düşen) DIŞ bulgular — ekseniyle ve gerekçesiyle. Faz 9 mercek görüşleri için
   * denetim olayı ve sayım satırı yazar (sessiz düşüş yok). Yoksa boş.
   */
  /** Prompt 252: `verdict: "unreadable"` = çürütücü koşamadı ya da hükmü okunamadı (gerçek çürütme değil). */
  refutedExternal?: Array<{ axis: string; risk: string; reason: string; verdict?: "refuted" | "unreadable" }>;
  /**
   * Prompt 174 B: regression merceğinin "şartname bu değişikliği istiyor" dediği eski testler (yalnız `oldTestChanges` içindekiler).
   * Faz 9 bunları denetime yazar; akış sonu emniyeti onay sayar. Yoksa boş.
   */
  oldTestApproved?: string[];
  /**
   * Prompt 226: çürütücünün yanlış bulduğu kapsam dışı etiketleri — düzeltmeye dönenler ve (koruma, faz ya da gerekçe eksik
   * olduğu için) not kalanlar. Faz 9 her birini denetim kaydına yazar ve sayar. Yoksa boş.
   */
  scopeLabel?: ScopeLabelRecord[];
  /**
   * Prompt 226: çürütücüsü koştuğu hâlde okunabilir hükmü olmayan ya da çürütücüsü hiç koşamayan bulgular (kuşkuda düşürüldü;
   * gerçekten çürütülenlerden ayrı sayılır). Faz 9 denetim kaydına, sayıma ve tek uyarı satırına yazar. Yoksa boş.
   */
  unreadableVerdicts?: UnreadableVerdict[];
  /**
   * Prompt 240: hata ve uç yollar bulucusunun yinelenen istek dökümünün sayıları (`phase-9-complete` ayrıntısı ve Faz 9 özeti).
   * Mercek koşmadıysa "not-run", alan yok ya da okunamadıysa "unreadable" (neden ile). Eski çağıranlarda yok.
   */
  duplicateInventory?: DuplicateInventorySummary;
  reason?: string;
}

/**
 * Kapsam dışı işareti (prompt 53): şartnamenin dışarıda bıraktığı bir şeyi eklemeyi ya da açık bir isteğe aykırı davranmayı
 * gerektiren bulgu `rule` olur ve ayrıntısı bu önekle başlar. Bulucu, çürütücü dönüşümü ve API yolunun tek ajanı aynı öneki
 * kullanır; Faz 9 özeti ve sayım bunu okur (`isScopeBlockedRisk`).
 */
export const OUT_OF_SCOPE_PREFIX = "Out of scope:";

/** SAF: karar kapsam nedeniyle kod değişikliğine dönmeyen bir bulgu mu. */
export function isScopeBlockedRisk(d: { decision: string; detail?: string }): boolean {
  return d.decision === "rule" && (d.detail ?? "").trim().toLowerCase().startsWith(OUT_OF_SCOPE_PREFIX.toLowerCase());
}

// ───────── İstenmemiş davranış değiştiren sertleştirme (prompt 145 B) ─────────
// CANLI KANIT (koşu 129, "Giriş yok" diyen yerel klinik uygulaması): Faz 9'un risk düzeltmesi yazma uçlarına IP başına dakikada 20
// yazma sınırı (aşınca 429) ve listelere sayfalamasız `LIMIT 1000` ekledi; kullanıcı ikisini de istemedi. Koşu 138'de testin eklediği
// kayıt listede bulunamadı (hipotez: bu sınırlardan biri; doğrulanmadı). Hız sınırı ve sessiz liste kesmesi kullanıcının gördüğü
// davranışı değiştirir → şartname ya da kullanıcı açıkça istemedikçe UYGULANMAZ, özette öneri olarak gösterilir. Kural istem
// metnindedir (bulucu, çürütücü, API şablonu, düzeltme sınırı); çürütücünün `conflicts_with_spec` hükmü bulguyu kesin yoldan
// (`applyValidatorVerdict`) öneriye çevirir. Desene dayalı kesin bir dönüşüm denendi ve inceleme bulgusuyla KALDIRILDI: bulgu
// metnindeki "LIMIT 50", "all rows", "pagination", "429" gibi sözcükler SQL enjeksiyonu, veri kaybı ve "sessiz kesmeyi kaldır"
// düzeltmelerini de öneriye çeviriyordu; şartnamenin kapsam bölümündeki dışlamalar ("sayfalama yok") istek sayılıyordu.

/** Bulucu, çürütücü, API şablonu ve düzeltme sınırının paylaştığı kural metni (İngilizce; ajana gider). */
export const HARDENING_SCOPE_RULE =
  "Rate limiting / throttling (e.g. N requests per IP, HTTP 429) and silently capping list results (a LIMIT with no " +
  "pagination) CHANGE what the user sees. Unless the user intent or the spec Scope EXPLICITLY asks for them (or says the app " +
  "is multi-user / publicly reachable), they are NOT applied as a fix: report such a finding as decision 'rule', fix_phase " +
  `'none', detail starting with "${OUT_OF_SCOPE_PREFIX}" — a recommendation for the user. If a list limit is genuinely required, ` +
  "never truncate silently: it comes with pagination or a visible 'showing N of M'.";

/** Prompt 145 B: risk düzeltmesine giden metne HER ZAMAN eklenen sınır (şartnamede kapsam dışı bölümü olmasa da). */
export const RISK_FIX_HARDENING_BOUNDARY =
  "\n\nBEHAVIOR BOUNDARY — do NOT add rate limiting / throttling (per-IP request caps, 429) or a list LIMIT without " +
  "pagination unless the spec explicitly asks for it; a needed list limit must come with pagination or a visible 'showing N of M'. " +
  "If the fix would need one of these, stop and write that instead.";

// ───────── Kapsam dışı etiketi şartnameye karşı denetlenir (prompt 226) ─────────
// CANLI KANIT (deneme 234, e-cüzdan, şartname "giriş yok"): bulucu "sunucu bütün ağ arayüzlerine açık ve girişsiz; aynı ağdaki
// herkes başkasının parasını gönderebilir" bulgusunu `low` ve "Out of scope: … host-binding the spec excludes" diye yazdı. Şartnamenin
// kapsam dışı listesinde dinleme adresi yoktu; bulucu listeyi kendisi genişletti, iki ayrı şeyi (giriş yok, sunucu ağa açık) tek
// bulguda birleştirdi. Çürütücü etiketi sorgulamadı (şartname denetimi yalnız fix → not yönündeydi); tek satırlık koruma uygulanmadı.
// Ümit (2026-12-11): "bu çok büyük bir sorun. bunu anladı mı mycl ?" Kaynakta çözüm bulucu talimatında (`SCOPE_LABEL_RULE`; API
// şablonu aynı metni taşır), güvenlik ağı çürütücüde (`SCOPE_LABEL_CHECK_RULE`), kesin dönüşüm `applyValidatorVerdict` içinde (bugünkü
// fix → not dönüşümünün aynası). Yeni rol, kapı türü ya da yeniden deneme yok; sertleştirme kuralı (`HARDENING_SCOPE_RULE`) aynen.

// ───────── Gerçek zararlı risk her zaman yazılır (prompt 237) ─────────
// CANLI KANIT (deneme 256, e-cüzdan, spec yinelenen isteği dışlamıyor): "Error & edge paths" bulucusu "a replayed transfer request
// could move money twice" dedi, "adding a transaction-id scheme feels beyond this scope, so I'm leaning toward leaving it out" deyip
// yazmadı; eşzamanlılığı da "a race, which is out of scope" diye bıraktı. Aynı risk üçüncü kez başka bir gerekçeyle bırakıldı (236 ve
// 238, 248, 251). Cümleye yeni istisna eklenmez (`DUPLICATE_REQUEST_FOCUS` aynen); bulucunun gerçek zararlı riski bırakma yetkisi
// kapanır: karar doğrulayıcının, kapsam sorusunun ve kullanıcının. Zararsız bulgularda bugünkü serbestlik ve "boş liste" aynen.

/** Bulucunun ve API şablonunun paylaştığı kural metni (İngilizce; ajana gider). */
export const REAL_HARM_REPORT_RULE =
  "A risk with real harm (money, data, security, physical safety, or damage that can not be undone) MUST be reported: you do " +
  "not decide whether it is reported. Do NOT drop it because its fix looks large, because the fix seems beyond this request's " +
  "scope, because the app is small or local, or because triggering it needs a client to resend a request. Report it as 'fix', " +
  "or as an out-of-scope note when its fix needs something the spec or the user's own words NAME as excluded. The checker, the " +
  "scope question and the user decide what happens to it. Findings without such harm (style, convenience) stay optional.";

/** Bulucunun ve API şablonunun paylaştığı kural metni (İngilizce; ajana gider). */
export const SCOPE_LABEL_RULE =
  "OUT OF SCOPE is only what the spec OUT OF SCOPE section or the user's own explicit words NAME, plus the rate limiting and " +
  "list caps of the hardening rule — you can not extend that list. A protection they do not name is not excluded just because " +
  "it is related to, resembles or usually comes with an excluded item (e.g. the spec excludes login: adding login stays out of " +
  "scope, but that does not put every other protection out of scope with it). An out-of-scope note names the spec item or the " +
  "user's words that exclude its fix. When part of a risk can be removed or clearly reduced by a protection they do not name, " +
  "report that part as a SEPARATE 'fix' finding that describes only that protection; only the part that truly needs the " +
  "excluded thing stays an out-of-scope note. Severity follows what would be lost if the risk happens, not how big or how " +
  "in-scope the fix is: a risk to money, data, security, someone's safety or harm that cannot be undone is never 'low' " +
  "severity and never 'skip'.";

/** Çürütücünün etiket denetimi kuralı (İngilizce; ajana gider). */
export const SCOPE_LABEL_CHECK_RULE =
  "CHECK THE OUT-OF-SCOPE LABEL. When the claimed risk arrives as an out-of-scope note (\"Decision: rule\" and \"Evidence " +
  `claimed: ${OUT_OF_SCOPE_PREFIX} …\"), check that label against the spec OUT OF SCOPE section and the user intent below: out ` +
  "of scope is only what they NAME — the finder can not extend that list. If a protection they do not name would remove or " +
  "clearly reduce this risk, set scope_label_wrong=true, describe ONLY that protection in in_scope_fix (one sentence with the " +
  "file and line where it goes; never the excluded thing itself), give in_scope_fix_phase 'ui', 'db' or 'code', and write in " +
  "in_scope_why ONE sentence on why the spec does not exclude it (which OUT OF SCOPE items you checked). MyCL then turns the " +
  "note into a 'fix' for that protection alone; the excluded thing is still not added. All three are required with " +
  "scope_label_wrong=true: if one is empty or left as the template placeholder, the finding stays a note. Not for rate " +
  "limiting, list caps (the hardening rule above) or general hardening that does not remove this concrete risk. If the " +
  "label is right, or the only fix is the excluded thing itself, set scope_label_wrong=false and leave the three fields " +
  "empty; the same for a claimed risk that is not an out-of-scope note.";

/** Düzeltmeye dönen bulgunun ayrıntısı bu önekle başlar; ardından yalnız korumanın kendisi gelir (dışlanan şey yazılmaz). */
export const IN_SCOPE_FIX_PREFIX = "In-scope protection (the spec does not exclude it; add only this): ";

/** Çürütücünün yanlış bulduğu kapsam dışı etiketinin her sonucu bu olayla denetim kaydına yazılır (ayrıntı JSON). */
export const RISK_SCOPE_LABEL_EVENT = "risk-scope-label";

/** Okunabilir hükmü olmayan (ya da çürütücüsü koşamayan) her bulgu bu olayla denetim kaydına yazılır (ayrıntı JSON). */
export const RISK_VERDICT_UNREADABLE_EVENT = "risk-verdict-unreadable";

/**
 * `risk-scope-label` olayının ayrıntısı: düzeltmeye dönen bulguda koruma, faz ve şartnamede neden dışlanmadığı; not kalan bulguda
 * nedeni (hangi alan eksik).
 */
export type ScopeLabelRecord =
  | { outcome: "converted"; risk: string; axis: string; protection: string; fix_phase: "ui" | "db" | "code"; spec_why: string }
  | { outcome: "kept"; risk: string; axis: string; why: string };

/** `risk-verdict-unreadable` olayının ayrıntısı: bulgu, mercek ve neden (hüküm okunamadı ya da çürütücü koşamadı). */
export interface UnreadableVerdict {
  axis: string;
  risk: string;
  why: string;
}

/**
 * SAF: doğru ya da yanlış — JSON mantıksal değeri ya da "true"/"false" metni (prompt 226: çıktı şablonundaki yer tutucu tırnak
 * içinde olduğu için çürütücü metin yazabilir). Başka her şey (yer tutucunun kendisi dahil) undefined.
 */
function boolish(v: unknown): boolean | undefined {
  if (typeof v === "boolean") return v;
  if (typeof v !== "string") return undefined;
  const t = v.trim().toLowerCase();
  return t === "true" ? true : t === "false" ? false : undefined;
}

/** Çürütücünün yanlış bulduğu kapsam dışı etiketinin sonucu: düzeltmeye döndü ya da eksik alan yüzünden not kaldı. */
export type ScopeLabelCheck =
  | { kind: "converted"; protection: string; fixPhase: "ui" | "db" | "code"; specWhy: string }
  | { kind: "kept"; why: string };

/**
 * SAF (prompt 226): bulucunun kapsam dışı notunu çürütücü "etiket yanlış" diye işaretlediyse sonuç. Bulgu not değilse ya da
 * çürütücü etiketi yanlış demediyse (alan yok, yanlış ya da yer tutucu) null — bulgu bugünkü gibi. Dönüşüm yalnız koruma, faz ve
 * şartnamede neden dışlanmadığı birlikte yazıldığında; biri eksikse not kalır ve neden döner (kuşkuda not).
 */
export function scopeLabelCheck(f: DebateFinding, verdict: Record<string, unknown> | null): ScopeLabelCheck | null {
  if (!verdict || !isScopeBlockedRisk(f) || boolish(verdict.scope_label_wrong) !== true) return null;
  const text = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 400) : "");
  const protection = text(verdict.in_scope_fix);
  const specWhy = text(verdict.in_scope_why);
  const phase = text(verdict.in_scope_fix_phase).toLowerCase();
  const fixPhase = phase === "ui" || phase === "db" || phase === "code" ? phase : null;
  const gaps = [
    ...(unfilledSentence(protection) ? ["in_scope_fix (koruma) boş ya da yer tutucu"] : []),
    ...(fixPhase ? [] : [`in_scope_fix_phase geçersiz: ${String(JSON.stringify(verdict.in_scope_fix_phase)).slice(0, 40)}`]),
    ...(unfilledSentence(specWhy) ? ["in_scope_why (şartnamede neden dışlanmamış) boş ya da yer tutucu"] : []),
  ];
  if (gaps.length > 0 || !fixPhase) return { kind: "kept", why: `scope_label_wrong=true ama ${gaps.join(", ")}` };
  return { kind: "converted", protection, fixPhase, specWhy };
}

/**
 * SAF (prompt 226): çürütücü koştu ama okunabilir hükmü yok mu — hüküm bloğu yok (JSON okunamadı) ya da `is_real` doğru ya da
 * yanlış değil. Okunabiliyorsa null. Bulgu bugünkü gibi düşer (kuşkuda düşür); yalnız sayım ve neden gerçek çürütmeden ayrılır.
 */
export function verdictUnreadable(verdict: Record<string, unknown> | null): string | null {
  if (!verdict) return "hüküm bloğu yok ya da JSON okunamadı";
  if (verdict.is_real === undefined) return "is_real alanı yok";
  if (typeof verdict.is_real !== "boolean") {
    return `is_real doğru ya da yanlış değil: ${String(JSON.stringify(verdict.is_real)).slice(0, 40)}`;
  }
  return null;
}

/** SAF (prompt 226): `phase-9-complete` ayrıntısına eklenen sayılar (kapsam etiketi düzeltmesi, okunamayan hüküm). */
export function reviewCheckCounts(
  r: Pick<DebateReviewResult, "scopeLabel" | "unreadableVerdicts"> & Pick<Partial<DebateReviewResult>, "duplicateInventory">,
): string {
  const labels = r.scopeLabel ?? [];
  const converted = labels.filter((x) => x.outcome === "converted").length;
  return (
    `kapsam etiketi: ${converted} düzeltmeye döndü, ${labels.length - converted} not kaldı; ` +
    `okunamayan hüküm: ${(r.unreadableVerdicts ?? []).length}` +
    // Prompt 240: döküm sayıları sona (alan yoksa — eski çağıran — metin bugünkü gibi).
    (r.duplicateInventory ? `; ${duplicateInventoryCounts(r.duplicateInventory)}` : "")
  );
}

/**
 * SAF (prompt 53): çürütücü hükmünü bulguya uygula. Gerçek değilse düşer (null). Gerçek ama önerilen çözüm şartnameyle
 * çelişiyorsa `fix` doğrulanmaz → `rule`'a döner (bulgu kaybolmaz; var olan veri biçimine en az dokunan yol), ayrıntı
 * kapsam önekiyle çelişkiyi yazar. Prompt 226 (aynası): bulucunun kapsam dışı notunda çürütücü etiketi yanlış bulduysa ve
 * korumayı, fazı ve gerekçeyi yazdıysa not `fix` olur; faz hükümden, ayrıntı yalnız o koruma (`scopeLabelCheck`). Öteki
 * durumlarda bulgu aynen.
 */
export function applyValidatorVerdict(
  f: DebateFinding,
  verdict: {
    is_real?: unknown;
    conflicts_with_spec?: unknown;
    conflict?: unknown;
    reason?: unknown;
    scope_label_wrong?: unknown;
    in_scope_fix?: unknown;
    in_scope_fix_phase?: unknown;
    in_scope_why?: unknown;
  } | null,
): DebateFinding | null {
  if (!verdict || verdict.is_real !== true) return null;
  if (verdict.conflicts_with_spec === true && f.decision === "fix") {
    const why =
      (typeof verdict.conflict === "string" && verdict.conflict.trim()) ||
      (typeof verdict.reason === "string" && verdict.reason.trim()) ||
      "the proposed fix conflicts with the spec";
    return {
      ...f,
      decision: "rule",
      fix_phase: "none",
      detail: `${OUT_OF_SCOPE_PREFIX} ${why.slice(0, 300)}${f.detail ? ` — ${f.detail}` : ""}`,
    };
  }
  const label = scopeLabelCheck(f, verdict);
  if (label?.kind === "converted") {
    return { ...f, decision: "fix", fix_phase: label.fixPhase, detail: `${IN_SCOPE_FIX_PREFIX}${label.protection}` };
  }
  return f;
}

// ───────── Kapsam dışı koruma: kullanıcıya şimdi sor mu (prompt 224) ─────────
// Ümit (2026-12-11): "senin koşumun sırasında bulguyu bana gösterdiğinde onu nerde göreceğim. ben bulguyu cevaplamak istiyorum.
// cevabımı koşuma dahil etmelisin." ve "buna mycl karar verebilmeli. karar eşiği sabit birşey değil. duruma göre değişir. o anki
// koşulları doğru değerlendirmesi gerekiyor." Karar var olan çürütücü çağrısında verilir (API yolunda tek ajanın karar ögesinde);
// yeni denetçi rolü, kapı türü ya da depo yok. Kod yalnız iki sonucu uygular: sor ve bekle, ya da bugünkü gibi yalnız göster.
// Alan eksik ya da bozukken soru yok; görünür yazılır. «Ekle» demeden koruma eklenmez.

/**
 * Çürütücünün, API şablonunun ve tek ajanın karar ögesinin paylaştığı kural metni (İngilizce; ajana gider). Sabit eşik YOK.
 * Prompt 225 (deneme 234 kanıtı: dokuz hükmün dokuzu çıktı şablonundaki hazır değerleri kopyaladı, üç kapsam dışı bulgu gerekçesiz
 * "yalnız göster" oldu): karar kapsam dışı notta zorunlu, gerekçe iki yönde de zorunlu, bulucunun kendi etiketlediği not da kapsamda.
 */
export const SCOPE_ASK_RULE =
  "ASK THE USER NOW? This decision is REQUIRED for every finding that ends as an out-of-scope note: you set " +
  "conflicts_with_spec=true, or the claimed risk already arrives as an out-of-scope note (\"Decision: rule\" and \"Evidence " +
  `claimed: ${OUT_OF_SCOPE_PREFIX} …\" — the finder labeled it itself; it needs this decision too). For an out-of-scope note your ` +
  "verdict is not complete until you decide whether MyCL should ask the user right now whether to add the protection anyway " +
  "(ask_user=true; the run waits for the answer) or only show it in the end summary (ask_user=false). There is no fixed " +
  "threshold — weigh THIS case: (1) what is lost if the protection stays out: money, data, security, someone's safety, a legal " +
  "duty or harm that cannot be undone — or only convenience or hardening; (2) who left it out: the user's own explicit words, " +
  "or the spec's own scope or assumption choice that the user may not have made knowingly; (3) whether the user knew this " +
  "consequence when leaving it out; (4) the size of the fix: a small guard inside code this request already changes, or a " +
  "separate feature. Whichever way you decide, write BOTH sentences: ask_user_reason = ONE plain sentence for the user: what " +
  "is lost if the protection is not added; ask_user_why = ONE sentence that names which of the four conditions above decided " +
  "your choice, by number and words, and how. An out-of-scope note with either sentence empty or left as the template " +
  "placeholder is rejected as malformed: MyCL then does not ask and does not add the protection. If ask_user is true, also " +
  "give fix_phase_if_added: 'ui', 'db' or 'code' — where the protection would go. For every other finding: ask_user=false and " +
  "leave ask_user_reason, ask_user_why and fix_phase_if_added empty.";

/**
 * Kapsam dışı bulgunun "şimdi sor" alanı: geçerli iki sonuç, eksik ya da bozuk (ikisinde de soru yok, görünür not). Geçerli iki
 * sonuç iki gerekçeyi taşır (prompt 225): `reason` eklenmezse ne kaybedilir (soruda "Eklenmezse:" satırı), `decisionWhy` neden
 * soruldu ya da sorulmadı (dört koşuldan hangisi belirledi).
 */
export type ScopeAsk =
  | { kind: "ask"; reason: string; decisionWhy: string; fixPhase?: "ui" | "db" | "code" }
  | { kind: "show"; reason: string; decisionWhy: string }
  | { kind: "missing" }
  | { kind: "malformed"; why: string };

/** SAF: gerekçe cümlesi doldurulmamış mı — boş, şablondaki gibi açılı ayraç içinde tek yer tutucu, ya da yalnız üç nokta. */
function unfilledSentence(s: string | undefined): boolean {
  const t = (s ?? "").trim();
  return t === "" || /^<[^<>]*>$/.test(t) || t === "..." || t === "…";
}

/** SAF: doldurulmamış gerekçe alanları (sıra: eklenmezse ne kaybedilir, neden sordu ya da sormadı); hepsi doluysa boş. */
function unfilledRationale(reason: string | undefined, decisionWhy: string | undefined): string[] {
  return [
    ...(unfilledSentence(reason) ? ["ask_user_reason (eklenmezse ne kaybedilir)"] : []),
    ...(unfilledSentence(decisionWhy) ? ["ask_user_why (neden sordu ya da sormadı)"] : []),
  ];
}

/** Doldurulmamış gerekçenin kayda ve görünür uyarıya giden nedeni. */
function rationaleGapWhy(askUser: boolean, gaps: readonly string[]): string {
  return `ask_user=${askUser} ama gerekçe doldurulmadı (boş ya da şablondaki yer tutucu): ${gaps.join(", ")}`;
}

/**
 * SAF: çürütücü hükmünden (ya da API yolunun karar ögesinden) "şimdi sor" alanı. Prompt 225: iki gerekçe İKİ YÖNDE de zorunlu;
 * biri boşsa (ya da şablondaki yer tutucu aynen kaldıysa) karar bozuk — "sormamaya karar verdi" ile "şablonu kopyaladı" kayıtta
 * ayrışsın. Yalnız kapsam dışı bulguya uygulanır (`attachScopeAsk`, API yolunda aynı koşul); öteki bulguda alanlar okunmaz.
 */
export function parseScopeAsk(v: Record<string, unknown> | null | undefined): ScopeAsk {
  if (!v || v.ask_user === undefined) return { kind: "missing" };
  // Prompt 226: çıktı şablonunda yer tutucu tırnak içinde (geçerli JSON) → "true"/"false" metni de kabul; yer tutucu aynen kaldıysa bozuk.
  const askUser = boolish(v.ask_user);
  if (askUser === undefined) {
    return { kind: "malformed", why: `ask_user doğru ya da yanlış değil: ${String(JSON.stringify(v.ask_user)).slice(0, 40)}` };
  }
  const reason = typeof v.ask_user_reason === "string" ? v.ask_user_reason.trim().slice(0, 400) : "";
  const decisionWhy = typeof v.ask_user_why === "string" ? v.ask_user_why.trim().slice(0, 400) : "";
  const gaps = unfilledRationale(reason, decisionWhy);
  if (gaps.length > 0) return { kind: "malformed", why: rationaleGapWhy(askUser, gaps) };
  if (!askUser) return { kind: "show", reason, decisionWhy };
  const fp = typeof v.fix_phase_if_added === "string" ? v.fix_phase_if_added.trim().toLowerCase() : "";
  return fp === "ui" || fp === "db" || fp === "code"
    ? { kind: "ask", reason, decisionWhy, fixPhase: fp }
    : { kind: "ask", reason, decisionWhy };
}

/**
 * SAF (prompt 225): kararın geçersizlik nedeni — alan yok, bozuk, ya da sor ve göster sonucunda gerekçe doldurulmamış (karar
 * başka yerde kurulmuş olsa da aynı kesin denetim). Geçerliyse null. Kayıt ve görünür uyarı bu nedeni yazar.
 */
export function scopeAskProblem(s: ScopeAsk | undefined): string | null {
  if (!s || s.kind === "missing") return "alan yok";
  if (s.kind === "malformed") return s.why;
  const gaps = unfilledRationale(s.reason, s.decisionWhy);
  return gaps.length > 0 ? rationaleGapWhy(s.kind === "ask", gaps) : null;
}

/** SAF: kapsam nedeniyle koda dönmeyen bulguya çürütücünün hükmünü ekler; öteki bulgu aynen (aynı nesne). */
export function attachScopeAsk(f: DebateFinding, verdict: Record<string, unknown> | null): DebateFinding {
  return isScopeBlockedRisk(f) ? { ...f, scope_ask: parseScopeAsk(verdict) } : f;
}

/** Kapsam dışı bulgunun bu Faz 9'daki sonucu: sor, yalnız göster, alan eksik ya da bozuk. */
export type ScopeAskOutcome = "ask" | "show" | "missing" | "malformed";

/**
 * SAF: sor mu yalnız göster mi. Kapsam dışı olmayan bulguya uygulanmaz (null).
 * Prompt 225: gerekçesi doldurulmamış sor ya da göster kararı bozuk sayılır (`scopeAskProblem`); "yalnız göster" artık gerekçesiz
 * geçmez.
 */
export function scopeAskOutcome(d: { decision: string; detail?: string; scope_ask?: ScopeAsk }): ScopeAskOutcome | null {
  if (!isScopeBlockedRisk(d)) return null;
  const s = d.scope_ask;
  if (!s || s.kind === "missing") return "missing";
  if (scopeAskProblem(s) !== null) return "malformed";
  return s.kind !== "ask" ? "show" : "ask";
}

/** Sorunun seçenekleri (önerilen seçenek YOK: ne MyCL'in oto cevabı ne deneme sürücüsü yanıtlar). */
export const SCOPE_ADD = "Ekle";
export const SCOPE_SKIP = "Ekleme";

/** Yanıt: ekle (serbest metin kullanıcının talimatı olur), ekleme, ya da yanıt yok (durduruldu). */
export type ScopeAnswer = { kind: "add"; instruction?: string } | { kind: "skip" } | { kind: "none" };

/** SAF: soru yanıtını karara çevirir. Seçenek dışı serbest metin «Ekle» ve talimat sayılır (soru metni bunu söyler). */
export function scopeAnswerOf(selected: string | null): ScopeAnswer {
  const t = (selected ?? "").trim();
  if (t === "") return { kind: "none" };
  const low = t.toLocaleLowerCase("tr");
  if (low === SCOPE_ADD.toLocaleLowerCase("tr")) return { kind: "add" };
  if (low === SCOPE_SKIP.toLocaleLowerCase("tr")) return { kind: "skip" };
  return { kind: "add", instruction: t.slice(0, 1000) };
}

/** Düzeltme metnine giden onay cümlesi (danışmanın istediği Türkçe cümle aynen). */
export const SCOPE_APPROVAL_TR = "kullanıcı bu korumayı şartnamede kapsam dışı olmasına rağmen eklemeyi onayladı";

/**
 * SAF: «Ekle» yanıtlı bulgu aynı akışta düzeltmeye döner: karar `fix`, alan çürütücünün verdiği (yoksa `code`), ayrıntı onay
 * başlığıyla başlar (dağıtım ayrıntıyı 2000 karakterde keser; başlık başta kalır). Başlık kapsam ve davranış sınırının YALNIZ bu
 * korumayı yasaklamadığını söyler; sınırların geri kalanı geçerli.
 */
export function approvedScopeFix<T extends { risk: string; decision: string; detail?: string; fix_phase?: string; scope_ask?: ScopeAsk }>(
  d: T,
  instruction?: string,
): T {
  const ask: ScopeAsk | undefined = d.scope_ask;
  const phase = ask?.kind === "ask" && ask.fixPhase ? ask.fixPhase : "code";
  const header =
    `USER APPROVAL (${SCOPE_APPROVAL_TR}): the user explicitly approved adding this protection although the spec lists it as ` +
    "out of scope. The SCOPE BOUNDARY and BEHAVIOR BOUNDARY below do not forbid adding THIS protection; every other rule in them " +
    "still applies (nothing else out of scope is added; a list limit still needs pagination or a visible 'showing N of M'). If an " +
    "old test asserts the behavior this protection removes, that old expectation is invalidated by the user's approval — report " +
    "it as the old test rule says (MyCL asks the user).";
  const instr = instruction ? `\nUser instruction (the user's own words): ${instruction}` : "";
  return {
    ...d,
    decision: "fix",
    fix_phase: phase,
    detail: `${header}${instr}\nProtection to add: ${d.risk}\nPhase 9 note: ${d.detail ?? ""}`,
  } as T;
}

/** Her kapsam dışı bulgunun kararı, gerekçesi ve yanıtı bu olayla denetim kaydına yazılır (ayrıntı JSON). */
export const RISK_SCOPE_QUESTION_EVENT = "risk-scope-question";

/**
 * `risk-scope-question` olayının ayrıntısı. `answer` yalnız sorulanlarda. `reason` eklenmezse ne kaybedilir, `decision_why` neden
 * soruldu ya da sorulmadı (prompt 225; ikisi geçerli kararda birlikte), `why` bozuk kararın nedeni.
 */
export interface ScopeQuestionRecord {
  outcome: ScopeAskOutcome;
  risk: string;
  answer?: "add" | "skip" | "none";
  reason?: string;
  decision_why?: string;
  why?: string;
  instruction?: string;
  fix_phase?: string;
}

/** SAF: bu istekteki (`sinceTs`'den beri) `risk-scope-question` kayıtları; JSON'u bozuk satır atlanır. */
export function scopeQuestionRecords(
  events: ReadonlyArray<{ event?: string; ts?: number; detail?: unknown }>,
  sinceTs: number,
): ScopeQuestionRecord[] {
  const out: ScopeQuestionRecord[] = [];
  for (const e of events) {
    if (e.event !== RISK_SCOPE_QUESTION_EVENT || (e.ts ?? 0) < sinceTs) continue;
    try {
      const o = JSON.parse(String(e.detail ?? "")) as Partial<ScopeQuestionRecord>;
      if (typeof o.outcome === "string" && typeof o.risk === "string") out.push(o as ScopeQuestionRecord);
    } catch {
      // bozuk ayrıntı: o kayıt sayılmaz (yazan MyCL'in kendisi; JSON yazar)
    }
  }
  return out;
}

/**
 * SAF: bu istekte yanıtlanan kapsam dışı soruların bölümü — bulucu, çürütücü, gerileme merceği ve API ajanı şartnamenin kapsam
 * dışı bölümüyle birlikte görür. «Ekle» denenler artık istenmiş sayılır (kapsam çelişkisi değil; gerektirdiği davranış ya da eski
 * test değişikliği açıkça istenmiş: spec_asks=true); «Ekleme» denenler kapsam dışı kalır ve yeniden sorulmaz. Yanıt yoksa boş.
 */
export function scopeAnswersSection(records: readonly ScopeQuestionRecord[]): string {
  const asked = records.filter((r) => r.outcome === "ask");
  const added = asked.filter((r) => r.answer === "add");
  const declined = asked.filter((r) => r.answer === "skip");
  if (added.length === 0 && declined.length === 0) return "";
  const parts = ["", "", "### User answers to out-of-scope questions in THIS request (Phase 9) — these override the list above"];
  if (added.length > 0) {
    parts.push(
      "The user explicitly approved ADDING these although the spec lists them as out of scope. They are now REQUESTED: do not " +
        "report them as a scope conflict, and a behavior change or pre-existing test change they need counts as explicitly asked " +
        "(spec_asks=true):",
      ...added.map((r) => `- ${r.risk}${r.instruction ? ` (user instruction: ${r.instruction})` : ""}`),
    );
  }
  if (declined.length > 0) {
    parts.push(
      "The user explicitly declined adding these. They stay out of scope; the user already knows the consequence, so do not " +
        "ask again (ask_user=false):",
      ...declined.map((r) => `- ${r.risk}`),
    );
  }
  return parts.join("\n");
}

/** SAF: akış sonu şartname tazelemesine giden not — «Ekle» denenler bu istekte kuruldu, şartname onları kapsam dışı yazmasın. */
export function approvedScopeAdditionsSpecNote(records: readonly ScopeQuestionRecord[]): string {
  const added = records.filter((r) => r.outcome === "ask" && r.answer === "add");
  if (added.length === 0) return "";
  return (
    "\n\n## User-approved additions (Phase 9)\nThe user explicitly approved adding these protections although the spec above " +
    "lists them as out of scope; they are built in this iteration — describe them as part of the product, not as out of scope:\n" +
    added.map((r) => `- ${r.risk}${r.instruction ? ` (user instruction: ${r.instruction})` : ""}`).join("\n")
  );
}

/** Akış sonu özetinin sayıları. */
export interface ScopeQuestionCounts {
  total: number;
  asked: number;
  added: number;
  declined: number;
  unanswered: number;
  shown: number;
  invalid: number;
}

/** SAF: bu istekteki kapsam dışı bulguların sayıları (akış sonu özeti). */
export function scopeQuestionCounts(records: readonly ScopeQuestionRecord[]): ScopeQuestionCounts {
  const asked = records.filter((r) => r.outcome === "ask");
  return {
    total: records.length,
    asked: asked.length,
    added: asked.filter((r) => r.answer === "add").length,
    declined: asked.filter((r) => r.answer === "skip").length,
    unanswered: asked.filter((r) => r.answer !== "add" && r.answer !== "skip").length,
    shown: records.filter((r) => r.outcome === "show").length,
    invalid: records.filter((r) => r.outcome === "missing" || r.outcome === "malformed").length,
  };
}

// ───────── Çerçeve ya da bağımlılık klasörü bulgusu öneri olur (prompt 174 A) ─────────
// Ümit (2026-12-03): "performans için kendiliğinden düzeltilsin. node modules gibi framework klasörü hakkındaki bakım için öneri
// olarak yazılsın." Proje kaynağına dokunan bulgu (performans dahil) bugünkü gibi düzeltilir; bulgunun gösterdiği dosyaların
// HEPSİ kaynak olmayan dizinlerdeyse (`inNonSourceDir`: node_modules, vendor, site-packages, derleme çıktısı …) kod
// değişikliği yerine kullanıcıya öneri olur.

/** Öneriye çevrilen bulgunun ayrıntısının başındaki sabit önek. */
export const FRAMEWORK_SUGGESTION_PREFIX = "Suggestion (framework or dependency folder — not auto-fixed): ";

/**
 * Bu kuralla ASLA öneriye çevrilmeyen eksenler. Gerileme, doğruluk ve güvenlik (brif): bu bulgular çerçeve klasöründe görünse
 * de projenin davranışını ya da güvenliğini anlatır, düzeltme bulguyu kanıtla birlikte proje kaynağında arar. STRIDE güvenliğin
 * tehdit modeli; düşman testi testle kanıtlanmış şartname ihlalidir (doğruluk) — ikisi de aynı nedenle dışarıda.
 */
export const FRAMEWORK_RULE_EXEMPT_AXES: ReadonlySet<string> = new Set([
  REGRESSION_AXIS,
  "correctness",
  "security",
  "stride",
  "adversarial-test",
]);

/**
 * SAF (prompt 174 A): `fix` bulgusunun ayrıntısından (yoksa riskten) çıkarılan dosya yollarının HEPSİ kaynak olmayan dizinlerdeyse
 * karar `rule`, `fix_phase` `none`, ayrıntı sabit önekle başlar. Yol çıkarılamıyorsa, en az bir yol proje kaynağıysa ya da eksen
 * muafsa bulgu aynen (aynı nesne).
 */
export function frameworkFolderToSuggestion(f: DebateFinding): DebateFinding {
  if (f.decision !== "fix" || FRAMEWORK_RULE_EXEMPT_AXES.has(f.axis)) return f;
  const paths = extractFilePaths(`${f.risk}\n${f.detail ?? ""}`);
  if (paths.length === 0 || !paths.every((p) => inNonSourceDir(p))) return f;
  return { ...f, decision: "rule", fix_phase: "none", detail: `${FRAMEWORK_SUGGESTION_PREFIX}${f.detail ?? f.risk}` };
}

/** SAF (prompt 53): bulucu ve çürütücüye giden kapsam bölümü. */
export function scopeContextBlock(
  ctx: Pick<DebateReviewContext, "specScope" | "specOutOfScope" | "intentSummary" | "e2eContract">,
): string {
  return (
    "## User intent (summary)\n---\n" + (ctx.intentSummary?.trim() || "(not provided)") + "\n---\n\n" +
    "## Spec scope (from spec.md)\n---\n" + (ctx.specScope ?? "(not provided)") + "\n---\n\n" +
    "## Spec OUT OF SCOPE (from spec.md) — things the user deliberately left out\n---\n" +
    (ctx.specOutOfScope ?? "(not provided)") + "\n---\n\n" +
    // Prompt 183: uçtan uca sözleşmesi (yoksa boş → bölüm bugünkü gibi).
    (ctx.e2eContract ? ctx.e2eContract + "\n\n" : "")
  );
}

const FINDER_TIMEOUT_MS = 150_000;
const VALIDATOR_TIMEOUT_MS = 120_000;

export function contextBlock(ctx: DebateReviewContext): string {
  // EDD zemini (foreign): kompakt davranış özeti + (analiz dosyası yazılmışsa) on-demand pointer — İKİSİ DE eddGrounding
  // içinde HAZIR gelir (edd/grounding buildEddGroundingOverview: analysisExists guard'lı). Burada koşulsuz pointer basma
  // (mahkeme Major: var olmayan dosyaya yollamamak için tek-guard grounding'te; çift-guard/koşulsuz-pointer YOK).
  const edd = ctx.eddGrounding ? ctx.eddGrounding + "\n" : "";
  return (
    scopeContextBlock(ctx) +
    "## Spec risks (from spec.md)\n---\n" + ctx.specRisks + "\n---\n\n" +
    "## Phase 9 audit (recent events)\n---\n" + ctx.phase9Audit + "\n---\n\n" +
    "## Technical-debt deterministic scan (THIS iteration's changed files)\n---\n" + ctx.techDebtFindings + "\n---\n\n" +
    "## Changed files you may inspect (THIS iteration only)\n" + ctx.changedFiles + "\n" +
    (ctx.regressionInputs ? "\n" + ctx.regressionInputs : "") +
    edd
  );
}

export function finderSystemPrompt(axis: DebateAxis): string {
  return (
    "You are an ADVERSARIAL code-review FINDER agent with READ-ONLY tools: Read, Grep, Glob, Bash.\n" +
    "You are the LAST line before this code ships WITHOUT human review — assume there IS a bug and your job is to FIND it.\n\n" +
    `## YOUR SINGLE LENS: ${axis.label}\n${axis.focus}\n` +
    "Hunt ONLY this class of issue. Ignore other classes (other finders cover them). Going broad dilutes you.\n\n" +
    "## Discipline\n" +
    "- INSPECT the actual code (Grep/Glob to locate, Read to confirm, Bash for read-only checks only). DO NOT modify anything.\n" +
    "- Ground EVERY finding in concrete evidence you observed (file path, line, function, value). No speculation.\n" +
    "- Scope is STRICTLY this iteration's changed files (listed below). Do NOT raise issues about pre-existing untouched code. " +
    REGRESSION_SCOPE_EXCEPTION + "\n" +
    "- Hunt false greens: shallow/mock tests that pass without exercising the real path, skipped gates, loosened assertions.\n" +
    "- If you cannot point to the concrete guard/test that makes something safe, it is NOT safe — report it.\n" +
    "- Report ONLY real risks. If your lens finds nothing genuine, return an empty findings array (do NOT invent noise).\n" +
    // Prompt 237: gerçek zararlı riski bulucu bırakamaz (deneme 256: "feels beyond this scope").
    `- ${REAL_HARM_REPORT_RULE}\n\n` +
    "## Spec scope rule (the user's request wins)\n" +
    "- Read the user intent, the spec Scope and the spec OUT OF SCOPE sections below.\n" +
    "- A finding whose fix would ADD something the spec leaves out of scope, or act against an explicit request " +
    "(e.g. the spec says no login and the finding is 'no authentication'), can NOT be 'fix'. Report it (a must when it carries real harm, see above), " +
    `as decision 'rule' with fix_phase 'none', and its detail MUST start with "${OUT_OF_SCOPE_PREFIX}" and name the conflict ` +
    "(e.g. \"Out of scope: the spec deliberately excludes login — …\").\n" +
    // Prompt 226: liste genişletilemez, dışlanmayan koruma ayrı fix bulgusu, önem kaybedilecek şeye bakar.
    `- ${SCOPE_LABEL_RULE}\n` +
    "- In-scope real defects (missing validation, unbounded input, swallowed errors, …) stay 'fix' as before.\n" +
    `- ${HARDENING_SCOPE_RULE}\n\n` +
    "## For each finding classify:\n" +
    "- decision: 'fix' (must be addressed before shipping) or 'rule' (systemic — encode a convention so it's caught earlier).\n" +
    "- fix_phase: where the fix applies — 'ui' (Phase 5: component/page/styling), 'db' (Phase 7: schema/migration/index), " +
    "'code' (Phase 8: backend/logic/validation — the general case). Use 'none' only for 'rule'. When unsure, 'code'.\n" +
    `- ${RISK_DELETE_RULE}\n` + // prompt 280
    "- severity: 'high' | 'medium' | 'low'.\n\n" +
    "## OUTPUT — CLI mode (no custom tool)\n" +
    "Your ENTIRE final reply must be exactly ONE JSON block and nothing else:\n" +
    '{"kind":"findings","findings":[{"risk":"<concise>","decision":"fix","fix_phase":"code","severity":"high","detail":"<evidence: file:line + what + why unsafe>"}]}\n' +
    'Empty if nothing real: {"kind":"findings","findings":[]}' +
    // Prompt 240: yalnız hata ve uç yollar merceğine zorunlu döküm (öteki merceklerin istemi aynen).
    (axis.key === ERROR_PATHS_AXIS ? `\n\n## ${DUPLICATE_REQUEST_INVENTORY_RULE}\n${DUPLICATE_REQUEST_INVENTORY_OUTPUT}` : "")
  );
}

export function validatorSystemPrompt(f: DebateFinding, scopeText = ""): string {
  return (
    "You are an adversarial VERIFIER with READ-ONLY tools: Read, Grep, Glob, Bash.\n" +
    "Another agent claims the risk below. Your job is to REFUTE it: re-check it against the ACTUAL code and decide if it is REAL or a FALSE POSITIVE.\n\n" +
    "## Be skeptical by default\n" +
    "- Read the cited file/lines yourself. If the claimed problem is NOT actually present (already guarded, validated, " +
    "tested, or the claim misread the code), it is a FALSE POSITIVE → is_real=false.\n" +
    "- Only confirm is_real=true if you can SEE the concrete unsafe code/missing guard with your own eyes.\n" +
    "- If you cannot verify either way after reading, default to is_real=false (we drop unprovable findings — better than noise).\n" +
    "- Issues in pre-existing untouched code are not real findings for this review. " + REGRESSION_SCOPE_EXCEPTION + "\n\n" +
    "## Also check the spec (the user's request wins)\n" +
    "- Besides 'is it really in the code', check: does the PROPOSED FIX conflict with the spec — would it add something the " +
    "spec leaves OUT OF SCOPE, or act against an explicit request in the user intent? If so set conflicts_with_spec=true and " +
    "name the conflict; the finding is then NOT confirmed as a code fix (it is kept as a note for the user).\n" +
    "- In-scope real defects (missing validation, unbounded input, swallowed errors, …) are NOT a spec conflict even if " +
    "the spec defers a broad area (e.g. 'advanced validation'): fixing a defect in what IS built stays a code fix.\n" +
    `- ${HARDENING_SCOPE_RULE} If the proposed fix adds one of these and the spec does not ask for it, set conflicts_with_spec=true.\n` +
    // Prompt 226: bulucunun kapsam dışı etiketi şartnameye karşı denetlenir; yanlışsa not, adı konan korumanın düzeltmesine döner.
    `- ${SCOPE_LABEL_CHECK_RULE}\n` +
    // Prompt 224: kapsam dışı notta "kullanıcıya şimdi sor" kararı (sabit eşik yok; koşullar metinde).
    `- ${SCOPE_ASK_RULE}\n\n` +
    scopeText +
    `## Claimed risk\nLens: ${f.axis}\nDecision: ${f.decision} | fix_phase: ${f.fix_phase} | severity: ${f.severity}\n` +
    `Risk: ${f.risk}\nEvidence claimed: ${f.detail ?? "(none)"}\n\n` +
    "## OUTPUT — exactly ONE JSON block, nothing else:\n" +
    '{"kind":"verdict","is_real":true,"conflicts_with_spec":false,"conflict":"","reason":"<what you saw in the code that confirms or refutes>",' +
    // Prompt 225: "sor" alanlarında hazır değer YOK (deneme 234'te dokuz hükmün dokuzu hazır değeri kopyaladı); yer tutucu doldurulur.
    // Prompt 226: yer tutucular tırnak içinde (blok geçerli JSON kalır; "true"/"false" metni kabul edilir).
    '"scope_label_wrong":"<true|false>","in_scope_fix":"<only the protection the spec does not exclude, with file:line>",' +
    '"in_scope_fix_phase":"<ui|db|code>","in_scope_why":"<ONE sentence: why the spec OUT OF SCOPE section does not exclude it>",' +
    '"ask_user":"<true|false>","ask_user_reason":"<ONE plain sentence for the user: what is lost if the protection is not added>",' +
    '"ask_user_why":"<ONE sentence: which of the four conditions decided ask or not, and how>","fix_phase_if_added":"<ui|db|code when ask_user is true>"}\n' +
    "scope_label_wrong, in_scope_fix, in_scope_fix_phase and in_scope_why belong to CHECK THE OUT-OF-SCOPE LABEL above: when you " +
    "find the label wrong, all four are required; otherwise scope_label_wrong false and the three text fields empty (\"\").\n" +
    "ask_user, ask_user_reason and ask_user_why are REQUIRED for an out-of-scope note (ASK THE USER NOW above): fill the " +
    "decision and both sentences, whichever way you decide — an empty sentence or a placeholder left as written makes the " +
    "verdict malformed. For every other finding: ask_user false and the three text fields empty (\"\")."
  );
}

/** SAF (prompt 288): bulucu metninde okunabilir `findings` bloğu (dizisiyle) var mı. Boş dizi geçerli bir "bulgu yok" cevabıdır. */
export function hasFindingsBlock(text: string): boolean {
  return Array.isArray(extractKindBlock(text, ["findings"])?.findings);
}

/**
 * SAF (prompt 288, deneme 311): bu istekte değişen ya da silinen eski test varken gerileme merceği okunabilir hüküm vermediyse
 * Faz 9 geçmez. Onsuz ertelenen eski test kararı ("şartname istiyor") kayda geçmez; akış sonu emniyeti şartnamenin istediği
 * güncellemeyi geri yükler ve iş kırmızıda döner. Dönüş: düşüş nedeni ya da null.
 */
export function regressionVerdictMissing(regressionRan: boolean, oldTestChanges: readonly unknown[] | null | undefined): string | null {
  if (regressionRan || (oldTestChanges?.length ?? 0) === 0) return null;
  return (
    `Faz 9 gerileme merceği bu istekte değişen ${oldTestChanges!.length} eski test için okunabilir hüküm vermedi (bulucu düştüyse ya da blok vermediyse bir kez yeniden denendi) — ` +
    "eski test kararı kayda geçmeden akış sürmez (sessiz düşüş yok)"
  );
}

// export: Faz 9 son-savunma parser'ı — şekil-uyuşmazlığında bulguları düşürür; birim-testli (YZLLM 2026-07-14 denetim).
export function parseFindings(text: string, axis: string): DebateFinding[] {
  const block = extractKindBlock(text, ["findings"]);
  if (!block || !Array.isArray(block.findings)) return [];
  const out: DebateFinding[] = [];
  for (const raw of block.findings as unknown[]) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const risk = typeof r.risk === "string" ? r.risk.trim() : "";
    if (!risk) continue;
    const decision = r.decision === "rule" ? "rule" : "fix";
    const fpRaw = String(r.fix_phase ?? "").trim().toLowerCase();
    const fix_phase: DebateFinding["fix_phase"] =
      fpRaw === "ui" || fpRaw === "db" || fpRaw === "code" || fpRaw === "none" ? fpRaw : "code";
    const sevRaw = String(r.severity ?? "").trim().toLowerCase();
    const severity: DebateFinding["severity"] =
      sevRaw === "high" || sevRaw === "medium" || sevRaw === "low" ? sevRaw : "medium";
    out.push({
      risk,
      decision,
      detail: typeof r.detail === "string" ? r.detail.trim() : undefined,
      fix_phase: decision === "rule" ? "none" : fix_phase,
      severity,
      axis,
    });
  }
  return out;
}

/**
 * SAF (prompt 173): regression bulucusunun `old_test_verdicts` dizisi → yol başına hüküm. Biçimi bozuk girdi atlanır (hükmü
 * yok sayılır → sert sinyal bulguya döner; kuşkuda bulgu).
 */
export function parseOldTestVerdicts(text: string): Map<string, { specAsks: boolean; reason: string }> {
  const out = new Map<string, { specAsks: boolean; reason: string }>();
  const block = extractKindBlock(text, ["findings"]);
  const arr = block?.old_test_verdicts;
  if (!Array.isArray(arr)) return out;
  for (const raw of arr as unknown[]) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const path = typeof r.path === "string" ? r.path.trim() : "";
    if (!path || typeof r.spec_asks !== "boolean") continue;
    out.set(path, { specAsks: r.spec_asks, reason: typeof r.reason === "string" ? r.reason.trim() : "" });
  }
  return out;
}

/**
 * SAF (prompt 173): değişen ya da silinen eski testler SERT SİNYAL — her biri için regression merceğinin açık "şartname bu
 * değişikliği istiyor" hükmü yoksa (mercek koşmadı, hüküm vermedi ya da "hayır" dedi) bir `fix` bulgusu üretilir; çürütücüden
 * geçer. Mercek o dosyayı zaten bir bulguda adlandırdıysa ikinci bulgu üretilmez (aynı düzeltme iki kez koşmasın).
 */
export function oldTestSignalFindings(
  oldTests: ReadonlyArray<{ path: string; status: "M" | "D"; deleted: number | null }>,
  regressionText: string | null,
  regressionFindings: readonly DebateFinding[],
): DebateFinding[] {
  const verdicts = regressionText === null ? new Map<string, { specAsks: boolean; reason: string }>() : parseOldTestVerdicts(regressionText);
  const out: DebateFinding[] = [];
  for (const t of oldTests) {
    const v = verdicts.get(t.path);
    if (v?.specAsks === true) continue;
    if (regressionFindings.some((f) => f.risk.includes(t.path) || (f.detail ?? "").includes(t.path))) continue;
    const what = t.status === "D" ? "deleted" : `changed (${t.deleted ?? "?"} line(s) removed or changed)`;
    const verdictNote =
      regressionText === null
        ? "the regression lens did not run"
        : v
          ? `regression lens: the spec does not ask for this change — ${v.reason || "no reason given"}`
          : "the regression lens gave no verdict for this test";
    out.push({
      risk: `Pre-existing test ${t.path} was ${t.status === "D" ? "deleted" : "changed"} in this request without the spec asking for it — the old behavior it guarded may now be broken`,
      decision: "fix",
      fix_phase: "code",
      severity: "high",
      axis: REGRESSION_AXIS,
      detail:
        `${t.path} existed before this request and was ${what}; ${verdictNote}. Compare the old test expectation (base version) ` +
        "with the current production code; if the production change broke it, restore the old behavior so the original expectation holds.",
    });
  }
  return out;
}

// ───────── Yinelenen istek dökümü (prompt 240) ─────────

/** Dökümün bir satırı: giriş noktası ve bulucunun gösterdiği koruma (`guard` null → "none"). */
export interface DuplicateInventoryRow {
  entry: string;
  name: string;
  guard: { file: string; line: number } | null;
  /** Bulucunun yazdığı koruma metni (iz için; "none" ya da "<dosya>:<satır>" ya da okunamayan metin). */
  guardRaw: string;
}

export type DuplicateInventoryParse = { ok: true; rows: DuplicateInventoryRow[] } | { ok: false; why: string };

/** SAF: "<dosya>:<satır>" → konum; başka her şey (boş, "none", satırsız metin) null. */
export function parseLocation(s: string): { file: string; line: number } | null {
  const m = /^\s*(.+?):(\d+)(?:[-:]\d+)?\s*$/.exec(s);
  if (!m) return null;
  const line = Number(m[2]);
  return m[1].trim() && line > 0 ? { file: m[1].trim(), line } : null;
}

/**
 * SAF (prompt 240): hata ve uç yollar bulucusunun çıktısından döküm. Blok yok, alan yok ya da dizi değil → okunamadı (neden ile;
 * sessiz geçilmez). Giriş noktası yazılmamış satır atlanır (bir şey adlandırmıyor). Koruma "<dosya>:<satır>" değilse "none" sayılır.
 */
export function parseDuplicateInventory(text: string): DuplicateInventoryParse {
  const block = extractKindBlock(text, ["findings"]);
  if (!block) return { ok: false, why: "bulucu çıktısında findings bloğu yok ya da JSON okunamadı" };
  if (!("duplicate_request_inventory" in block)) return { ok: false, why: "duplicate_request_inventory alanı yok" };
  const arr = block.duplicate_request_inventory;
  if (!Array.isArray(arr)) return { ok: false, why: "duplicate_request_inventory bir dizi değil" };
  const rows: DuplicateInventoryRow[] = [];
  for (const raw of arr as unknown[]) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const entry = typeof r.entry === "string" ? r.entry.trim() : "";
    if (!entry) continue;
    const guardRaw = typeof r.guard === "string" ? r.guard.trim() : "";
    rows.push({ entry, name: typeof r.name === "string" ? r.name.trim() : "", guard: parseLocation(guardRaw), guardRaw });
  }
  return { ok: true, rows };
}

/**
 * Kesin denetim (prompt 240, 4. madde): gösterilen koruma yeri projede var mı — dosya proje kökünün içinde, okunabiliyor ve satır
 * aralıkta. Korumanın gerçekten koruyup korumadığı yargılanmaz (doğrulayıcının işi).
 */
export function guardLocationExists(projectRoot: string, loc: { file: string; line: number }): boolean {
  const abs = resolve(projectRoot, loc.file);
  const rel = relative(projectRoot, abs);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return false;
  try {
    const lines = readFileSync(abs, "utf-8").split("\n");
    const count = lines.length > 0 && lines[lines.length - 1] === "" ? lines.length - 1 : lines.length;
    return loc.line >= 1 && loc.line <= count;
  } catch {
    return false;
  }
}

/** Bulgu metni yinelenen isteği anlatıyor mu (eş bulgu denetimi için). */
const DUPLICATE_WORDS = /twice|duplicat|replay|idempot|double|retr(?:y|ied|ies)|resen[dt]|second (?:time|request|application)/i;

/** SAF: bulucunun bulgusu aynı giriş noktasını ve yinelenen isteği anlatıyor mu (dosya adı ve satır ya da ad, artı yineleme sözü). */
function findingCoversRow(f: DebateFinding, row: DuplicateInventoryRow): boolean {
  const text = `${f.risk}\n${f.detail ?? ""}`;
  if (!DUPLICATE_WORDS.test(text)) return false;
  const loc = parseLocation(row.entry);
  if (!loc) return text.includes(row.entry) || (row.name !== "" && text.includes(row.name));
  if (!text.includes(loc.file)) return false;
  return text.includes(`${loc.file}:${loc.line}`) || (row.name !== "" && text.includes(row.name)) || text.includes(`line ${loc.line}`);
}

/** Prompt 244: MyCL'in ürettiği bir döküm bulgusunu çürütücü düşürdü — giriş noktası ve çürütücünün gerekçesi (aynen, 300 karakter). */
export interface DuplicateInventoryRefuted {
  /** Kullanıcıya giden ad (rota ya da işlev; yoksa dosya:satır). */
  name: string;
  /** Ad ve dosya:satır birlikte (denetim kaydı). */
  entry: string;
  reason: string;
}

/**
 * Prompt 240: dökümün sayıları. Prompt 244: korumasız giriş noktalarının adları ve (çürütücüler koştuysa) üretilen bulguların
 * sonucu — doğrulanan sayısı ve çürütülenler. Çürütücü aşamasına gelinmediyse `confirmed`/`refuted` yok.
 */
export type DuplicateInventorySummary =
  | {
      status: "ok";
      rows: number;
      unguarded: number;
      missingGuard: number;
      generated: number;
      unguardedEntries: string[];
      confirmed?: number;
      refuted?: DuplicateInventoryRefuted[];
    }
  | { status: "unreadable"; why: string }
  | { status: "not-run" };

/**
 * SAF (prompt 240, 3. ve 4. madde): korumasız döküm satırları → bulgu. Koruma "none" ya da gösterilen yer yoksa satır korumasızdır;
 * hata ve uç yollar bulucusunun listesinde aynı yeri ve yinelemeyi anlatan bir bulgu yoksa MyCL bulguyu üretir (aynı mercek adına,
 * kanıtı döküm satırı). Üretilen bulgu öteki bulgular gibi doğrulayıcıya gider.
 */
export function duplicateInventoryFindings(
  rows: readonly DuplicateInventoryRow[],
  lensFindings: readonly DebateFinding[],
  guardExists: (loc: { file: string; line: number }) => boolean,
): {
  findings: DebateFinding[];
  unguarded: number;
  missingGuard: number;
  unguardedEntries: string[];
  generatedEntries: Array<{ name: string; entry: string }>;
} {
  const findings: DebateFinding[] = [];
  const unguardedEntries: string[] = [];
  const generatedEntries: Array<{ name: string; entry: string }> = [];
  let unguarded = 0;
  let missingGuard = 0;
  for (const row of rows) {
    const guardMissing = row.guard !== null && !guardExists(row.guard);
    if (row.guard !== null && !guardMissing) continue;
    unguarded++;
    unguardedEntries.push(row.name || row.entry);
    if (guardMissing) missingGuard++;
    if (lensFindings.some((f) => findingCoversRow(f, row))) continue;
    const where = row.name ? `${row.name} (${row.entry})` : row.entry;
    generatedEntries.push({ name: row.name || row.entry, entry: where });
    const guardNote = guardMissing
      ? `the guard the finder named (${row.guardRaw}) does not exist in the project, so it counts as none`
      : "guard: none";
    findings.push({
      risk: `The same request applied twice at ${where} is applied a second time: nothing stops a retried, double-clicked or replayed request`,
      decision: "fix",
      fix_phase: "code",
      severity: "high",
      axis: ERROR_PATHS_AXIS,
      detail:
        `Duplicate request inventory row from the Error & edge paths lens: entry ${where}; ${guardNote}. A second delivery of ` +
        "the same request repeats its effect (money, stock, order, booking, message or a record that can not be undone). Add a " +
        "guard where the state changes (on the server or in the data store) so the same request is applied only once.",
    });
  }
  return { findings, unguarded, missingGuard, unguardedEntries, generatedEntries };
}

/** SAF (prompt 240): `phase-9-complete` ayrıntısına eklenen döküm metni. Prompt 244: üretilen bulguların sonucu parantezde. */
export function duplicateInventoryCounts(s: DuplicateInventorySummary): string {
  if (s.status === "not-run") return "yinelenen istek dökümü: mercek koşmadı";
  if (s.status === "unreadable") return `yinelenen istek dökümü okunamadı (${s.why})`;
  return (
    `yinelenen istek dökümü: ${s.rows} giriş noktası, ${s.unguarded} korumasız` +
    (s.missingGuard > 0 ? ` (${s.missingGuard} gösterilen koruma yok)` : "") +
    `, ${s.generated} bulgu MyCL üretti` +
    generatedOutcome(s)
  );
}

/** Prompt 244: " (K doğrulandı, M çürütüldü[, U hükmü okunamadı])" — çürütücüler koşmadıysa ya da üretilen yoksa boş. */
function generatedOutcome(s: { generated: number; confirmed?: number; refuted?: DuplicateInventoryRefuted[] }): string {
  if (s.generated === 0 || s.confirmed === undefined) return "";
  const refuted = s.refuted?.length ?? 0;
  const unread = s.generated - s.confirmed - refuted;
  return ` (${s.confirmed} doğrulandı, ${refuted} çürütüldü${unread > 0 ? `, ${unread} hükmü okunamadı` : ""})`;
}

/** Özet satırında adı yazılan en çok giriş noktası; fazlası "… ve N tane daha". */
const INVENTORY_NAMES_MAX = 6;

function namesList(names: readonly string[]): string {
  const shown = names.slice(0, INVENTORY_NAMES_MAX).join(", ");
  return names.length > INVENTORY_NAMES_MAX ? `${shown} … ve ${names.length - INVENTORY_NAMES_MAX} tane daha` : shown;
}

/** Gerekçenin ilk cümlesi, aynen (çevrilmez, yorumlanmaz); 200 karakterde kesilir. */
function firstSentence(text: string): string {
  const t = text.trim().replace(/\s+/g, " ");
  const m = /^(.+?[.!?])(?:\s|$)/.exec(t);
  const s = m ? m[1] : t;
  return s.length > 200 ? `${s.slice(0, 200)}…` : s;
}

/** SAF (prompt 240): Faz 9 özetinde kullanıcıya giden tek satır. */
export function duplicateInventorySummaryLine(s: DuplicateInventorySummary | undefined): string | null {
  if (!s) return null;
  if (s.status === "not-run") return "⚠️ Yinelenen istek dökümü yok: hata ve uç yollar merceği koşmadı.";
  if (s.status === "unreadable") {
    return `⚠️ Yinelenen istek dökümü okunamadı (${s.why}); aynı isteğin iki kez uygulanması bu turda dökümle denetlenmedi.`;
  }
  const head = `🔁 Aynı isteğin iki kez gelmesi: ${s.rows} giriş noktası incelendi, ${s.unguarded} tanesinde koruma yok`;
  // Prompt 244: korumasız giriş noktaları adlarıyla; çürütülenler için ne olduğu ve çürütücünün ilk cümlesi aynen.
  if (s.unguarded === 0 || s.unguardedEntries.length === 0) return `${head}.`;
  const refuted = s.refuted ?? [];
  const refutedPart =
    refuted.length === 0
      ? ""
      : ` Bu istekte düzeltilmeyen: ${namesList(refuted.map((r) => r.name))} — inceleme bulguyu düşürdü, ilk gerekçe: ` +
        `"${firstSentence(refuted[0].reason)}" (tüm gerekçeler denetim kaydında).`;
  return `${head}: ${namesList(s.unguardedEntries)}.${refutedPart}`;
}

/** `dispatchRiskFixes` bulgu metnini bu uzunlukta keser (index.ts `.slice(0, 2000)`); sınır cümlesi kesilmesin diye gövde kısalır. */
export const RISK_FIX_DETAIL_MAX = 2000;

/**
 * SAF (prompt 173): regression `fix` bulgusunun düzeltme metnine sınır eklenir (öteki bulgular aynen). Gövde, sınırla birlikte
 * `RISK_FIX_DETAIL_MAX`'ı aşmayacak kadar kısaltılır — düzeltme dağıtımının kesmesi sınırı düşürmesin.
 */
export function withRegressionBoundary<T extends { axis?: string; decision: string; detail?: string; risk: string }>(f: T): T {
  if (f.axis !== REGRESSION_AXIS || f.decision !== "fix") return f;
  const body = (f.detail?.trim() || f.risk).slice(0, RISK_FIX_DETAIL_MAX - REGRESSION_FIX_BOUNDARY.length);
  return { ...f, detail: `${body}${REGRESSION_FIX_BOUNDARY}` };
}

/** YZLLM 2026-06-30: Dalga-2 bulucularına Dalga-1 bulgularını "zaten raporlandı, TEKRAR ETME" olarak enjekte et →
 *  rafine eksen kendi açısına odaklanır (mükerrer iş↓, daha hızlı/ucuz/temiz kafa). Boş → "" (enjeksiyon yok). */
function priorFindingsBlock(prior: DebateFinding[]): string {
  if (prior.length === 0) return "";
  const lines = prior
    .map((f, i) => `${i + 1}. [${f.axis}] ${f.risk}${f.detail ? ` — ${f.detail.slice(0, 160)}` : ""}`)
    .join("\n");
  return (
    "\n\n## ALREADY REPORTED by earlier review lenses — DO NOT re-report any of these (a duplicate wastes effort " +
    "and muddies dedup). Focus ONLY on risks from YOUR lens that these MISSED. If your lens finds nothing NEW, " +
    "return an empty findings array.\n" +
    "IMPORTANT: a DEEPER, MORE SEVERE, or DIFFERENTLY-LOCATED variant of a listed item is NOT a duplicate — REPORT " +
    "it. Only skip a finding if it is the IDENTICAL root issue at the IDENTICAL location as one already listed.\n" +
    lines +
    "\n"
  );
}

/** Bir bulucu dalgasını (eksen kümesi) PARALEL koşar → {bulgular, başarılı-eksen-sayısı}. userMessage dalgaya
 *  göre değişir (Dalga 2'ye prior-findings bloğu eklenir). Ajan Takımı görünürlüğü korunur (withAgentRun). */
async function runFinderWave(
  axes: DebateAxis[],
  userMessage: string,
  modelId: string,
  extraEnv: Record<string, string> | undefined,
  projectRoot: string,
  effort: string | undefined,
): Promise<{ findings: DebateFinding[]; axisOk: number; texts: Map<string, string> }> {
  const settled = await Promise.allSettled(
    axes.map((a) =>
      withAgentRun({ label: a.label, group: "Faz 9 İnceleme — Bulucular", phase: 9 }, async () => {
        emitAgentEvent({ sub: "started", agent_label: a.label, agent_group: "Faz 9 İnceleme — Bulucular", phase: 9 });
        try {
          const call = () =>
            runClaudeCli({
              systemPrompt: withReadOnlyProject(finderSystemPrompt(a)),
              userMessage,
              modelId,
              extraEnv,
              cwd: projectRoot,
              allowedTools: ["Read", "Grep", "Glob", "Bash"],
              disallowedTools: READ_ONLY_DISALLOWED_TOOLS,
              effort,
              timeoutMs: FINDER_TIMEOUT_MS,
            });
          let res = await call();
          // Prompt 288 (deneme 311): bulucu koştu ama okunabilir `findings` bloğu yok → bulguları ve eski test hükümleri sessizce
          // düşerdi (gerileme merceğinin bulgusu kayboldu, şartname onaylı eski testler akış sonunda geri yüklendi). Metnin sonu
          // izde görünür ve bulucu bir kez yeniden koşar; yine yoksa eksen başarısız sayılır (aşağıda).
          if (!res.ok || !hasFindingsBlock(res.text)) {
            log.warn("phase-9-debate", "bulucu düştü ya da okunabilir findings bloğu yok → bir kez yeniden", { axis: a.key, error: res.error, tail: res.text.slice(-1500) });
            res = await call();
          }
          // Prompt 190: bulucunun koşturduğu Bash komutları iz kaydına (yalnız gözlem; sonuç ve akış aynı).
          log.info("phase-9-debate", "bash komutları", {
            role: "bulucu",
            axis: a.key,
            ...bashCommandTrace(bashCommandsOf(res.toolUses)),
          });
          return res;
        } finally {
          emitAgentEvent({ sub: "completed", agent_label: a.label });
        }
      }),
    ),
  );
  const findings: DebateFinding[] = [];
  const texts = new Map<string, string>();
  let axisOk = 0;
  settled.forEach((r, i) => {
    const axis = axes[i].key;
    if (r.status !== "fulfilled") {
      log.warn("phase-9-debate", "bulucu reddedildi", { axis, reason: String(r.reason) });
      return;
    }
    if (!r.value.ok) {
      log.warn("phase-9-debate", "bulucu başarısız", { axis, error: r.value.error });
      return;
    }
    if (!hasFindingsBlock(r.value.text)) {
      log.warn("phase-9-debate", "bulucu iki denemede de okunabilir findings bloğu vermedi → eksen başarısız", { axis, tail: r.value.text.slice(-1500) });
      return;
    }
    axisOk++;
    texts.set(axis, r.value.text);
    findings.push(...parseFindings(r.value.text, axis));
  });
  return { findings, axisOk, texts };
}

/**
 * Çok-ajanlı risk incelemesi: 2-dalga bulucular → metin-dedup → paralel çürütücüler (bulgu başına).
 * Yalnız doğrulanan (is_real) bulgular döner. Tüm bulucular patlarsa ok:false (fail-closed).
 */
export async function runDebateReview(
  projectRoot: string,
  modelId: string,
  effort: string | undefined,
  ctx: DebateReviewContext,
  // extraEnv: genel altyapı (bugün çağıranlar geçmez → undefined = claude).
  extraEnv?: Record<string, string>,
): Promise<DebateReviewResult> {
  const ctxText = contextBlock(ctx);
  const userMsg =
    "Investigate THIS iteration's changed code from your lens and emit the findings JSON block.\n\n" + ctxText;

  // 1. BULUCULAR — 2 DALGA (YZLLM 2026-06-30, kullanıcı isteği: örtüşen eksenler sıralı çalışsın, önceki bulguları
  // bilsin, tekrar etmesin → daha hızlı/ucuz/temiz). Dalga 1 (temel: correctness/security/maintainability/
  // performance) PARALEL. Dalga 2 (rafine: error-paths/stride/tech-debt) Dalga-1 bulgularını GÖRÜR + tekrar ETMEZ,
  // yalnız kendi açısının kaçırılan riskini arar. Her bulucu Ajan Takımı popup'ında görünür (withAgentRun).
  const wave1 = await runFinderWave(WAVE1_AXES, userMsg, modelId, extraEnv, projectRoot, effort);
  const wave2 = await runFinderWave(
    WAVE2_AXES,
    userMsg + priorFindingsBlock(wave1.findings),
    modelId,
    extraEnv,
    projectRoot,
    effort,
  );
  // Prompt 119/130: dış bulgular (düşman testi, kör nokta merceği) buluculardan bağımsız olarak çürütücüye gider (fail-closed
  // kuralı aşağıda aynen).
  // Prompt 173: değişen ya da silinen eski testler sert sinyal — regression merceğinin açık hükmü yoksa bulgu olur.
  const oldTestFindings = oldTestSignalFindings(
    ctx.oldTestChanges ?? [],
    wave1.texts.get(REGRESSION_AXIS) ?? null,
    wave1.findings.filter((f) => f.axis === REGRESSION_AXIS),
  );
  // Prompt 240: hata ve uç yollar dökümünün korumasız satırları bulguya (eş bulgu yoksa); alan yoksa görünür sayım.
  const inv = duplicateInventoryStep(wave2.texts.get(ERROR_PATHS_AXIS), wave2.findings, projectRoot);
  const raw = [...wave1.findings, ...wave2.findings, ...oldTestFindings, ...(ctx.externalFindings ?? [])];
  raw.push(...inv.findings);
  // Prompt 174 B: "şartname istiyor" hükmü kayda geçsin diye döner (yalnız gerçekten değişen eski testler).
  const regressionText = wave1.texts.get(REGRESSION_AXIS);
  const askedPaths = new Set((ctx.oldTestChanges ?? []).map((t) => t.path));
  const oldTestApproved =
    regressionText === undefined
      ? []
      : [...parseOldTestVerdicts(regressionText)].filter(([p, v]) => v.specAsks && askedPaths.has(p)).map(([p]) => p);
  const externalAxes = new Set((ctx.externalFindings ?? []).map((f) => f.axis));
  const refutedExternal: Array<{ axis: string; risk: string; reason: string; verdict?: "refuted" | "unreadable" }> = [];
  const axisOk = wave1.axisOk + wave2.axisOk;

  // FAIL-CLOSED (mahkeme, sahte-yeşil yasağı): Dalga 1 (temel eksenler) TÜMÜ patladıysa — ya da hiçbir eksen
  // koşmadıysa — "risk yok" SAYMA, Faz 9 fail etmeli. Dalga 1 essential (correctness/security temeli); onsuz
  // "temiz" iddiası anlamsız. (Eski "axisOk===0" 2-dalgada Dalga-2'nin tek blip'te sıfırlanmasını kaçırıyordu.)
  // Prompt 288: değişen eski test varken gerileme merceğinin okunabilir hükmü yoksa da Faz 9 geçmez (`regressionVerdictMissing`).
  const failReason =
    wave1.axisOk === 0
      ? "Dalga-1 (temel) bulucular başarısız (CLI hatası?) — boş sonuç 'risk yok' sayılmaz (sahte-yeşil yasağı)"
      : regressionVerdictMissing(regressionText !== undefined, ctx.oldTestChanges);
  if (failReason) {
    return { ok: false, findings: [], axisCount: DEBATE_AXES.length, axisOk, rawCount: 0, confirmedCount: 0, scopeBlockedCount: 0, duplicateInventory: inv.summary, reason: failReason };
  }
  // GÖRÜNÜR kısmi-kapsam uyarısı (mahkeme, sessiz-atlama yasağı): bir eksen koşmadıysa "temiz" YANILTICI olabilir.
  if (axisOk < DEBATE_AXES.length) {
    const failedCount = DEBATE_AXES.length - axisOk;
    emitChatMessage(
      "system",
      `⚠️ Faz 9 incelemesi KISMİ: ${axisOk}/${DEBATE_AXES.length} inceleme merceği koştu (${failedCount} eksen ` +
        `başarısız — CLI/ağ hatası?). Bu mercek(ler)in kapsamı bu koşuda EKSİK; "risk yok" tam kapsam sayılmamalı.`,
    );
  }

  if (raw.length === 0) {
    return {
      ok: true,
      findings: [],
      axisCount: DEBATE_AXES.length,
      axisOk,
      rawCount: 0,
      confirmedCount: 0,
      scopeBlockedCount: 0,
      oldTestApproved,
      duplicateInventory: inv.summary,
    };
  }

  // 2. DEDUP — metin-birebir (saf, test edilebilir; muhafazakâr → yalnız AYNI riski birleştirir). YZLLM 2026-06-30:
  // semantik (LLM) dedup KALDIRILDI (over-engineering): 2-dalga örtüşmeyi zaten kaynakta önlüyor; az-dedup güvenli
  // (kaçan dupe iki kez çürütülür, ucuz), fazla-dedup ise gerçek bulgu düşürme = sahte-yeşil riski taşıyordu.
  const deduped = dedupeFindings(raw);

  // 3. ÇÜRÜTÜCÜLER — bulgu başına paralel; yanlış-pozitifleri ele. Ajan Takımı görünürlüğü (mahkeme #4).
  const valSettled = await Promise.allSettled(
    deduped.map((f, i) => {
      const vLabel = `Çürütücü ${i + 1} (${f.axis})`;
      return withAgentRun({ label: vLabel, group: "Faz 9 İnceleme — Çürütücüler", phase: 9 }, async () => {
        emitAgentEvent({ sub: "started", agent_label: vLabel, agent_group: "Faz 9 İnceleme — Çürütücüler", phase: 9 });
        try {
          const res = await runClaudeCli({
            systemPrompt: withReadOnlyProject(validatorSystemPrompt(f, scopeContextBlock(ctx))),
            userMessage:
              "Re-check the claimed risk against the actual code, then emit the verdict JSON block.",
            modelId,
            extraEnv,
            cwd: projectRoot,
            allowedTools: ["Read", "Grep", "Glob", "Bash"],
            disallowedTools: READ_ONLY_DISALLOWED_TOOLS,
            effort,
            timeoutMs: VALIDATOR_TIMEOUT_MS,
          });
          // Prompt 190: çürütücünün koşturduğu Bash komutları iz kaydına (yalnız gözlem; hüküm ve akış aynı).
          log.info("phase-9-debate", "bash komutları", {
            role: "çürütücü",
            label: vLabel,
            ...bashCommandTrace(bashCommandsOf(res.toolUses)),
          });
          return res;
        } finally {
          emitAgentEvent({ sub: "completed", agent_label: vLabel });
        }
      });
    }),
  );

  const confirmed: DebateFinding[] = [];
  // Prompt 226: çürütücünün yanlış bulduğu kapsam dışı etiketleri ve okunabilir hükmü olmayan bulgular ayrı kayda (Faz 9 yazar).
  const scopeLabel: ScopeLabelRecord[] = [];
  const unreadableVerdicts: UnreadableVerdict[] = [];
  const generatedRefuted: DuplicateInventoryRefuted[] = [];
  let generatedConfirmed = 0;
  valSettled.forEach((r, i) => {
    const f = deduped[i];
    if (r.status !== "fulfilled" || !r.value.ok) {
      // Çürütücü patladı → kuşkuda DÜŞÜR (refute-default; sahte bulguyu kullanıcıya/düzeltmeye taşıma).
      log.warn("phase-9-debate", "çürütücü başarısız → bulgu düşürüldü", {
        axis: f.axis,
        risk: f.risk.slice(0, 60),
      });
      unreadableVerdicts.push({ axis: f.axis, risk: f.risk, why: "çürütücü koşamadı" });
      if (externalAxes.has(f.axis)) {
        refutedExternal.push({ axis: f.axis, risk: f.risk, reason: "çürütücü koşamadı — kuşkuda düşürüldü", verdict: "unreadable" });
      }
      return;
    }
    const verdict = extractKindBlock(r.value.text, ["verdict"]);
    // Prompt 226: okunabilir hüküm yok → bulgu bugünkü gibi düşer (kuşkuda düşür), ama gerçek çürütmeden ayrı sayılır.
    const unreadable = verdictUnreadable(verdict);
    if (unreadable) {
      log.warn("phase-9-debate", "çürütücü hükmü okunamadı → bulgu düşürüldü", {
        axis: f.axis,
        risk: f.risk.slice(0, 60),
        why: unreadable,
      });
      unreadableVerdicts.push({ axis: f.axis, risk: f.risk, why: unreadable });
      if (externalAxes.has(f.axis)) {
        refutedExternal.push({ axis: f.axis, risk: f.risk, reason: "hüküm okunamadı — kuşkuda düşürüldü", verdict: "unreadable" });
      }
      return;
    }
    const verdictApplied = applyValidatorVerdict(f, verdict);
    if (verdictApplied) {
      const label = scopeLabelCheck(f, verdict);
      if (label?.kind === "converted") {
        log.info("phase-9-debate", "kapsam etiketi yanlış: not → fix", { axis: f.axis, risk: f.risk.slice(0, 60) });
        scopeLabel.push({
          outcome: "converted",
          risk: f.risk.slice(0, 300),
          axis: f.axis,
          protection: label.protection,
          fix_phase: label.fixPhase,
          spec_why: label.specWhy,
        });
      } else if (label?.kind === "kept") {
        log.warn("phase-9-debate", "kapsam etiketi yanlış dendi ama alan eksik: not kaldı", { axis: f.axis, why: label.why });
        scopeLabel.push({ outcome: "kept", risk: f.risk.slice(0, 300), axis: f.axis, why: label.why });
      } else if (verdictApplied !== f) {
        log.info("phase-9-debate", "kapsam çelişkisi: fix → rule", { axis: f.axis, risk: f.risk.slice(0, 60) });
      }
      // Prompt 174 A: yalnız çerçeve ya da bağımlılık klasörüne dokunan bulgu öneri olur.
      const applied = frameworkFolderToSuggestion(verdictApplied);
      if (applied !== verdictApplied) {
        log.info("phase-9-debate", "çerçeve klasörü: fix → öneri", { axis: f.axis, risk: f.risk.slice(0, 60) });
      }
      // Prompt 224: kapsam nedeniyle koda dönmeyen bulgu çürütücünün "şimdi sor" hükmünü taşır (öteki bulgu aynı nesne).
      confirmed.push(attachScopeAsk(applied, verdict));
      if (inv.generatedEntries?.has(f.risk)) generatedConfirmed++;
    } else {
      const why = typeof verdict?.reason === "string" ? verdict.reason.slice(0, 300) : "is_real!=true";
      log.info("phase-9-debate", "yanlış-pozitif elendi", {
        axis: f.axis,
        risk: f.risk.slice(0, 60),
        reason: why, // prompt 244: 100 → 300 karakter (gerekçe izde kesilmesin)
      });
      if (externalAxes.has(f.axis)) refutedExternal.push({ axis: f.axis, risk: f.risk, reason: why, verdict: "refuted" });
      // Prompt 244: MyCL'in dökümden ürettiği bulgu çürütülünce sessiz düşmez (Faz 9 denetim kaydına ve özete yazar).
      const gen = inv.generatedEntries?.get(f.risk);
      if (gen) generatedRefuted.push({ ...gen, reason: why });
    }
  });
  const duplicateInventory: DuplicateInventorySummary =
    inv.summary.status === "ok" && inv.summary.generated > 0
      ? { ...inv.summary, confirmed: generatedConfirmed, refuted: generatedRefuted }
      : inv.summary;

  return {
    ok: true,
    findings: confirmed,
    axisCount: DEBATE_AXES.length,
    axisOk,
    rawCount: deduped.length,
    confirmedCount: confirmed.length,
    scopeBlockedCount: confirmed.filter(isScopeBlockedRisk).length,
    refutedExternal,
    oldTestApproved,
    scopeLabel,
    unreadableVerdicts,
    duplicateInventory,
  };
}

/**
 * Prompt 240: hata ve uç yollar bulucusunun metninden döküm → MyCL'in ürettiği bulgular ve sayılar. Mercek koşmadıysa "not-run";
 * alan eksik ya da okunamıyorsa "unreadable" ve uyarı izi (yeniden deneme yok; görünürlük `phase-9-complete` ve Faz 9 özetinde).
 */
export function duplicateInventoryStep(
  lensText: string | undefined,
  wave2Findings: readonly DebateFinding[],
  projectRoot: string,
): {
  findings: DebateFinding[];
  summary: DuplicateInventorySummary;
  /** Prompt 244: üretilen bulgunun risk metni → giriş noktası (çürütücü sonucunu döküme bağlamak için). */
  generatedEntries?: Map<string, { name: string; entry: string }>;
} {
  if (lensText === undefined) return { findings: [], summary: { status: "not-run" } };
  const parsed = parseDuplicateInventory(lensText);
  if (!parsed.ok) {
    log.warn("phase-9-debate", "yinelenen istek dökümü okunamadı", { why: parsed.why });
    return { findings: [], summary: { status: "unreadable", why: parsed.why } };
  }
  const lensFindings = wave2Findings.filter((f) => f.axis === ERROR_PATHS_AXIS);
  const r = duplicateInventoryFindings(parsed.rows, lensFindings, (loc) => guardLocationExists(projectRoot, loc));
  return {
    findings: r.findings,
    summary: {
      status: "ok",
      rows: parsed.rows.length,
      unguarded: r.unguarded,
      missingGuard: r.missingGuard,
      generated: r.findings.length,
      unguardedEntries: r.unguardedEntries,
    },
    generatedEntries: new Map(r.findings.map((f, i) => [f.risk, r.generatedEntries[i]])),
  };
}
