// mechanical-skip-signal — koşullu mekanik fazların (Faz 5 UI / DAST / perf / db) SPEC-SİNYALİ. SAF + test-edilebilir.
//
// Neden ayrı modül (YZLLM 2026-07-14 test-kapsamı denetimi): bu regex mantığı `shouldRunMechanical` (index.ts, 8000+
// satır, export edilmemiş) içinde gömülüydü → BİRİM TESTİ YAPILAMIYORDU. Var olan test (skip-ui-phases-flow) kararın
// bir KOPYASINI test ediyordu (gölge-test = sahte güven: gerçek regex sapsa test yine yeşil kalır). Bu SAHTE-YEŞİL
// kaynağı (bkz project_faz5_skip_false_green): regex bir mekanik gate'i yanlış atlatırsa boş-build sahte-geçer.
// Buraya çıkarıldı → shouldRunMechanical bunu ÇAĞIRIR (tek kaynak) + gerçek regex birim-testli.
//
// KULLANIM: yalnız POZİTİF sinyal (koşul VAR → gate KOŞ). Faz 5'te tek başına SKIP kararı VERMEZ (yapısal
// skip_ui_phases + bu pozitif-override birlikte; index.ts:5106). Belirsizlikte gate KOŞAR (fail-open, kuşkuda full).

export type SkipUnless = "has_ui" | "has_web_target" | "has_nfr" | "has_database" | "always";

/** has_ui: UI-spesifik terimler. 'web' BİLEREK yok (mahkeme: library/API spec'te "web browsers" → yanlış UI tetiği;
 *  'web' has_web_target'a ait).
 *  CANLI KÖK (YZLLM 2026-07-21, cave iter26 /wellcome): spec İngilizce ("the /wellcome page renders empty, the
 *  ejs view has no visible dom content") ama regex İngilizce markup terimlerini İÇERMİYORDU → has_ui=false → Faz 16
 *  (E2E) yanlış atlandı. Eklenen terimler UI-markup (ejs/html/css/dom/jsx/tsx/stylesheet/navbar/markup/viewport/
 *  tailwind); /wellcome bunlardan ejs/dom/html ile eşleşir. MAHKEME MEDIUM: "render"/"modal" ÇIKARILDI — "render a
 *  PDF report" / "modal value" gibi UI-DIŞI meşru anlamları var + has_ui Faz 5 (UI build) tüketicisinde FP pahalı.
 *  page/view/route/form/table BİLEREK yok (route=backend, table=DB). Kaçan nadir UI vakaları tam-develop gerçek-app
 *  kapısıyla (proje UI-dosyası var mı → sentez) yakalanır — o kapı regex FP'sinden bağımsız. */
const RE_HAS_UI =
  /\b(ui|frontend|görsel|ekran|sayfa|button|react|vue|svelte|angular|dashboard|panel|portal|widget|layout|component|screen|chart|ejs|html|css|dom|jsx|tsx|stylesheet|navbar|markup|viewport|tailwind)\b/;
/** has_web_target: HTTP sunan her proje (web VEYA api). UI + api/sunucu terimleri; yalnız CLI/library/ml (HTTP yok) → false. */
const RE_HAS_WEB_TARGET =
  /\b(ui|frontend|görsel|ekran|sayfa|button|web|react|vue|svelte|angular|next|api|rest|endpoint|http|server|sunucu|backend|express|fastapi|flask|django|rails|graphql|swagger|openapi)\b/;
/** has_nfr: performans/yük terimleri. */
const RE_HAS_NFR = /\b(load|performance|throughput|latency|nfr|tps|rps|p95|p99)\b/;
/** has_database: SQL/NoSQL/ORM/kalıcılık terimleri.
 *  NOT (YZLLM 2026-07-14, gerçek-regex testi yakaladı): `veritaban` (`veritabanı` DEĞİL) — trailing `\b` sonundaki
 *  Türkçe `ı` ASCII \w olmadığı için `veritabanı\b` HİÇ eşleşmiyordu (ölü terim; gölge-test kaçırmıştı). `veritaban`
 *  n→ı sınırında geçerli `\b` yakalar → "veritabanı", "veritabanında" eşleşir. */
const RE_HAS_DATABASE =
  /\b(database|veritaban|db|prisma|sql|postgres|mysql|sqlite|mongo|mongodb|redis|nosql|orm|persist|persistence|supabase|firestore|dynamodb)\b/;

/**
 * Spec (küçük-harfe çevrilmiş) verilen koşulu (skip_unless) taşıyor mu → mekanik gate koşulmalı mı.
 * SAF: yalnız string→boolean (spec-okuma/fs YOK; onu shouldRunMechanical yapar). `always`/undefined → her zaman true.
 * Bilinmeyen koşul → true (fail-open, kuşkuda gate'i koş). Tek doğruluk kaynağı — index.ts BUNU çağırır.
 */
export function specSignalMatches(specLower: string, skip_unless: SkipUnless | undefined): boolean {
  if (!skip_unless || skip_unless === "always") return true;
  if (skip_unless === "has_ui") return RE_HAS_UI.test(specLower);
  if (skip_unless === "has_web_target") return RE_HAS_WEB_TARGET.test(specLower);
  if (skip_unless === "has_nfr") return RE_HAS_NFR.test(specLower);
  if (skip_unless === "has_database") return RE_HAS_DATABASE.test(specLower);
  return true; // bilinmeyen → fail-open
}

/** HTTP sunan proje türleri (has_web_target için durum kanıtı). */
const HTTP_PROJECT_TYPES: ReadonlySet<string> = new Set(["web", "api"]);

/** SAF (prompt 92): proje türü HTTP sunuyor mu (`web`, `api`) — tek kaynak `HTTP_PROJECT_TYPES`. */
export function isHttpProjectType(projectType: string | undefined): boolean {
  return projectType !== undefined && HTTP_PROJECT_TYPES.has(projectType);
}

/**
 * Prompt 107: arayüz sunmayan proje türleri — `phase-08-tdd.md` "CLI / library / api-only / ml … Phase 16 (E2E) tamamen
 * atlanır" listesiyle aynı. `game` bilerek dışarıda (oyunun arayüzü var).
 */
const NON_UI_PROJECT_TYPES: ReadonlySet<string> = new Set(["api", "cli", "library", "ml"]);

/** SAF (prompt 107): proje türü arayüz sunmuyor mu (`api`, `cli`, `library`, `ml`). Tanımsız → false (bugünkü karar). */
export function isNonUiProjectType(projectType: string | undefined): boolean {
  return projectType !== undefined && NON_UI_PROJECT_TYPES.has(projectType);
}

/**
 * SAF (prompt 107): koşullu mekanik faz atlandığında denetim ayrıntısı ve görünür ileti. Ayrıntı her zaman
 * `skip_unless=` ile başlar (hükümde nötr); arayüz sunmayan türde `has_ui` atlamasına tür eklenir ve ileti nedeni söyler.
 */
export function mechanicalSkipText(
  phase: number,
  skipUnless: SkipUnless | undefined,
  projectType: string | undefined,
): { detail: string; message: string } {
  if (skipUnless === "has_ui" && isNonUiProjectType(projectType)) {
    return {
      detail: `skip_unless=has_ui project_type=${projectType}`,
      message: `⏭ Faz ${phase} atlandı — proje türü arayüz sunmuyor (${projectType}); tarayıcıda uçtan uca test bu türde yok.`,
    };
  }
  return { detail: `skip_unless=${skipUnless}`, message: `⏭ Faz ${phase} atlandı — bu proje için gerekli koşul sağlanmadı.` };
}

/**
 * SAF (prompt 92; koşu 73): gerçek uygulama gerektiren adım (Faz 12 sayfa ölçümü, Faz 17 sızma testi) için MyCL uygulamayı
 * açmayı denesin mi. Eskiden yalnız arayüzü boru hattı kurduysa; arayüzsüz API projesinde sunucu hiç başlatılmıyor, Faz 17
 * "no_dev_server" ile nötr atlanıyordu — oysa Faz 17'nin kendi koşulu (`has_web_target`) HTTP sunan her projeyi kapsar.
 * Artık: arayüz kurulduysa, ya da proje boru hattının (yabancı değil) ve HTTP sunan türdeyse. Yabancı projede açılmaz.
 */
export function realAppStepEligible(p: { uiBuiltByPipeline: boolean; origin?: string; projectType?: string }): boolean {
  return p.uiBuiltByPipeline || (p.origin !== "foreign" && isHttpProjectType(p.projectType));
}

/**
 * SAF (2026-11-28, prompt 45; koşu 47): koşullu mekanik faz koşsun mu? Durum kanıtı olumlu işarettir, şartname
 * sözcükleri yalnız EK olumlu işaret (tek başına atlatamaz):
 *  - has_ui: boru hattı bu projede arayüz kurduysa (prompt 30) ya da şartnamede arayüz sözcüğü.
 *  - has_web_target: arayüz kurulduysa, proje türü HTTP sunan bir türse (`web`, `api`) ya da şartnamede HTTP/sunucu
 *    sözcüğü. Koşu 47'de web projesinin şartnamesi "browser/cookie/SQLite" diyordu ama "web/server/api/http"
 *    demiyordu → Faz 17 (sızma testi) hiç koşmadı ve atlama hükümde nötr sayıldı (sahte yeşil riski).
 *  - öteki türler (has_nfr, has_database, always): bugünkü gibi yalnız şartname işareti.
 * Hiçbir kaynaktan olumlu işaret yoksa atla (CLI, kitaplık).
 */
export function mechanicalGateShouldRun(input: {
  skipUnless: SkipUnless | undefined;
  /** Şartname sözcük eşleşmesi (specSignalMatches; şartname okunamazsa çağıran true verir — fail-open). */
  specSignal: boolean;
  /** Boru hattı bu projede arayüz kurdu mu (index.ts uiBuiltByPipeline). */
  uiBuiltByPipeline: boolean;
  projectType?: string;
}): boolean {
  // Prompt 107 (koşu 73, 77, 79): arayüz sunmayan proje türünde şartname sözcükleri `has_ui` kapısını koşturmaz — "No UI"
  // gibi olumsuz cümle de `\bui\b` ile eşleşip Faz 16'yı (E2E) zorluyordu; araç yoktu, faz atlanıp hüküm KISMİ çıkıyordu.
  if (input.skipUnless === "has_ui" && isNonUiProjectType(input.projectType)) return false;
  if (input.specSignal) return true;
  if (input.skipUnless === "has_ui") return input.uiBuiltByPipeline;
  if (input.skipUnless === "has_web_target") {
    return input.uiBuiltByPipeline || isHttpProjectType(input.projectType);
  }
  return false;
}

/**
 * Prompt 152 (Ümit'in açık kararı: "11 ve 17 koşullu olsun. proje yaşı 6 ay olduğunda devreye girsinler."). Faz 11
 * (Sadeleştirme) genç projede yalnız testlerdeki kasıtlı tekrarı yakaladı (koşu 133, 143); Faz 17'nin sızma taraması her koşuda
 * ~1,5 dk sürüp 108-143 arasında hiç bulgu vermedi. Yaş = projenin MyCL'deki İLK kaydı (denetim kaydının ilk olayı) ile şimdi
 * arasındaki süre. Kullanıcının kenar çubuğundan bilerek başlattığı faz ve güvenlik taraması düğmesi bundan etkilenmez.
 * Prompt 265 (Ümit'in onayı, 2026-12-15): Faz 11 yaş kuralından ÇIKTI — her projede ilk istekten koşar. Yaşa bağlı başlasaydı
 * altı ayda biriken kopya, ölçümün ilk koşusunda temel olarak kabul edilirdi (temel çizgi ilk koşuda düşmez). Faz 17 kuralda kalır.
 */
export const AGE_GATED_PHASES: ReadonlySet<number> = new Set([17]);
export const PROJECT_MATURE_MONTHS = 6;
/** Atlama ayrıntısının öneki (hüküm ve özet bu önekle tanır). */
export const PROJECT_AGE_SKIP_PREFIX = "project_age<6mo";

/**
 * SAF: proje olgun mu (ilk kayıttan bu yana en az 6 takvim ayı, UTC). İlk kayıt bilinmiyorsa genç sayılır (`run: false`,
 * `ageDays: undefined`) — çağıran bunu görünür yazar.
 */
export function projectAgeDecision(firstTs: number | undefined, now: number): { run: boolean; ageDays: number | undefined } {
  if (firstTs === undefined || !Number.isFinite(firstTs) || firstTs <= 0) return { run: false, ageDays: undefined };
  // Ay sonu sıkıştırması (inceleme bulgusu): 31 Ağustos + 6 ay = 28 Şubat (3 Mart'a taşmaz).
  const d = new Date(firstTs);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + PROJECT_MATURE_MONTHS;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const mature = Date.UTC(y, m, Math.min(d.getUTCDate(), lastDay), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds());
  return { run: now >= mature, ageDays: Math.max(0, Math.floor((now - firstTs) / 86_400_000)) };
}

/**
 * Prompt 245 (Ümit, 2026-12-13: "tüm fazlar koşsun." ve "benim atlimatımla atlanan herşeyi atlamadan test et bundan sonra."):
 * deneme projeleri hep gençtir, Faz 11 ve 17 denemelerde hiç koşmuyordu. MyCL süreci bu ortam değişkeni "1" iken başlatıldıysa
 * yaş kuralı uygulanmaz — YALNIZ deneme içindir (`MYCL_TRIAL_SKIP_PHASE_9` düzeninin ikinci anahtarı). Ayarlar ve arayüz bunu
 * bilmez; anahtar yokken ürün davranışı aynen. Prompt 265: Faz 11 artık yaşa bağlı değil; anahtar yalnız Faz 17'yi etkiler.
 */
export const TRIAL_RUN_AGE_GATED_ENV = "MYCL_TRIAL_RUN_AGE_GATED";

/** SAF (prompt 245): deneme anahtarı açık mı. Yalnız tam "1" açar; yok, boş, "0", "true" kapalı (bugünkü davranış). */
export function trialRunsAgeGated(env: Readonly<Record<string, string | undefined>>): boolean {
  return env[TRIAL_RUN_AGE_GATED_ENV] === "1";
}

/**
 * SAF (prompt 245): yaş kararı ve deneme anahtarı birlikte. Anahtar kapalıysa `projectAgeDecision` aynen. Açıksa ve proje gençse
 * faz koşar ve `trialBypass` doğru olur (çağıran bunu görünür yazar); olgun projede anahtar bir şey değiştirmez.
 */
export function ageGateDecision(
  firstTs: number | undefined,
  now: number,
  env: Readonly<Record<string, string | undefined>>,
): { run: boolean; ageDays: number | undefined; trialBypass: boolean } {
  const age = projectAgeDecision(firstTs, now);
  const trialBypass = !age.run && trialRunsAgeGated(env);
  return { run: age.run || trialBypass, ageDays: age.ageDays, trialBypass };
}

/** SAF (prompt 245): anahtar yaş kuralını kaldırdığında denetim ayrıntısı ve tek satırlık sohbet iletisi. */
export function trialAgeBypassText(phase: number, ageDays: number | undefined): { detail: string; message: string } {
  return {
    detail: `phase=${phase} age=${ageDays ?? "unknown"} trial_switch ${TRIAL_RUN_AGE_GATED_ENV}=1`,
    message:
      `🧪 Deneme anahtarı: yaş kuralı uygulanmıyor (${TRIAL_RUN_AGE_GATED_ENV}=1) — Faz 17 proje genç olsa da ` +
      "olgun projedeki gibi koşar. Yalnız deneme içindir.",
  };
}

/** SAF: yaş nedeniyle atlanan fazın denetim ayrıntısı ve tek satırlık sohbet iletisi. */
export function projectAgeSkipText(phase: number, ageDays: number | undefined): { detail: string; message: string } {
  const detail = `${PROJECT_AGE_SKIP_PREFIX} age=${ageDays ?? "unknown"}`;
  const why =
    ageDays === undefined
      ? "proje yaşı bilinmiyor (denetim kaydının ilk olayı okunamadı)"
      : `proje ${ageDays} günlük`;
  return { detail, message: `⏭ Faz ${phase} atlandı — ${why}; bu faz proje 6 aylık olunca devreye girer.` };
}
