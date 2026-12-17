// Domain tipleri — spec §5.2'den.

export type PhaseId =
  | 0  // Debug Triage — standalone, pipeline'a girmez
  | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10
  | 11 | 12 | 13 | 14 | 15 | 16 | 17;

/**
 * Proje stack'i — `detectStack(projectRoot)` çıktısı. v15.0'da state'e yazılır,
 * Phase 5/7/9 + mechanical fazlar (10-17) buradan okur ve stack-spesifik
 * komutları `assets/profiles/<stack>.json`'dan resolve eder.
 *
 * Bu tip command.ts'den buraya taşındı (v15.0); command.ts re-export ediyor.
 */
export type StackId =
  | "node-npm"
  | "node-yarn"
  | "node-pnpm"
  | "node-bun"
  | "deno"
  | "rust"
  | "python-poetry"
  | "python-uv"
  | "python-pip"
  | "go"
  | "ruby"
  | "php"
  | "maven"
  | "gradle"
  | "elixir"
  | "dart"
  | "flutter"
  | "swift"
  | "dotnet"
  | "unknown";

/**
 * Profili OLAN tüm stack'ler ("unknown" hariç) — profil-birleşimi gereken yerler
 * (ör. stack bilinmezken eksik-bağımlılık imza birleşimi) buradan yürür.
 * Derleme zamanı bütünlük: StackId'ye eleman eklenip bu dizi unutulursa tsc kırmızı.
 */
export const ALL_STACK_IDS = [
  "node-npm",
  "node-yarn",
  "node-pnpm",
  "node-bun",
  "deno",
  "rust",
  "python-poetry",
  "python-uv",
  "python-pip",
  "go",
  "ruby",
  "php",
  "maven",
  "gradle",
  "elixir",
  "dart",
  "flutter",
  "swift",
  "dotnet",
] as const satisfies readonly StackId[];

// Bütünlük kontrolü: ALL_STACK_IDS ∪ {"unknown"} tam olarak StackId olmalı.
// StackId'ye yeni eleman eklenip dizi unutulursa bu satır derlenmez.
type _AllStackIdsExhaustive = Exclude<StackId, (typeof ALL_STACK_IDS)[number] | "unknown"> extends never
  ? true
  : never;
const _allStackIdsExhaustive: _AllStackIdsExhaustive = true;
void _allStackIdsExhaustive;

/**
 * Prompt 98: kullanıcının AÇIKÇA istediği (ya da adı geçen çerçevenin gerektirdiği) programlama dili — Faz 2
 * sınıflandırıcısının kapalı listesi. `unspecified`: ikisi de yok (bugünkü davranış).
 */
export const REQUESTED_LANGUAGES = [
  "javascript-typescript",
  "python",
  "go",
  "rust",
  "ruby",
  "php",
  "java-kotlin",
  "csharp",
  "dart",
  "elixir",
  "swift",
  "unspecified",
] as const;
export type RequestedLanguage = (typeof REQUESTED_LANGUAGES)[number];

/** Prompt 98: stack → dil ailesi (TEK yer). `Record` her stack'i zorunlu kılar; StackId'ye eleman eklenince tsc kırmızı. */
const STACK_LANGUAGE: Record<(typeof ALL_STACK_IDS)[number], Exclude<RequestedLanguage, "unspecified">> = {
  "node-npm": "javascript-typescript",
  "node-yarn": "javascript-typescript",
  "node-pnpm": "javascript-typescript",
  "node-bun": "javascript-typescript",
  deno: "javascript-typescript",
  "python-pip": "python",
  "python-poetry": "python",
  "python-uv": "python",
  go: "go",
  rust: "rust",
  ruby: "ruby",
  php: "php",
  maven: "java-kotlin",
  gradle: "java-kotlin",
  dotnet: "csharp",
  dart: "dart",
  flutter: "dart",
  elixir: "elixir",
  swift: "swift",
};

/** SAF (prompt 98): bir stack'in dil ailesi; bilinmeyen/`unknown` stack → null. */
export function stackLanguage(stack: string): Exclude<RequestedLanguage, "unspecified"> | null {
  return Object.prototype.hasOwnProperty.call(STACK_LANGUAGE, stack)
    ? STACK_LANGUAGE[stack as (typeof ALL_STACK_IDS)[number]]
    : null;
}

/**
 * Prompt 100: istenen dil → o dilin VARSAYILAN stack'i (yeni projede stack henüz bilinmiyorken Faz 8 ajanına o profilin
 * sözleşmesi söylenir). `Record` her dili zorunlu kılar. Aile eşlemesinin (`STACK_LANGUAGE`) yanında, tek yer.
 */
const LANGUAGE_DEFAULT_STACK: Record<Exclude<RequestedLanguage, "unspecified">, (typeof ALL_STACK_IDS)[number]> = {
  python: "python-pip",
  "javascript-typescript": "node-npm",
  go: "go",
  rust: "rust",
  ruby: "ruby",
  php: "php",
  "java-kotlin": "maven",
  csharp: "dotnet",
  dart: "dart",
  elixir: "elixir",
  swift: "swift",
};

/** SAF (prompt 100): istenen dilin varsayılan stack'i; `unspecified`/yok → null. */
export function defaultStackForLanguage(lang: RequestedLanguage | undefined): (typeof ALL_STACK_IDS)[number] | null {
  return lang === undefined || lang === "unspecified" ? null : LANGUAGE_DEFAULT_STACK[lang];
}

/** SAF (prompt 98): ham değeri kapalı listeye indir — geçersiz/eksik → `unspecified`. */
export function parseRequestedLanguage(raw: unknown): RequestedLanguage {
  return typeof raw === "string" && (REQUESTED_LANGUAGES as readonly string[]).includes(raw)
    ? (raw as RequestedLanguage)
    : "unspecified";
}

/**
 * Proje tipi — Phase 2 hassasiyet sonu Haiku ile sınıflandırılır. Faz 16 (E2E)
 * test runner seçimi, Faz 17 (sızma testi/pentest) kapsamı + Faz 5/7 skip
 * kararı buna bağlıdır.
 * Web app → Playwright, API → hurl/supertest, CLI → shell, library → null vb.
 */
export type ProjectType =
  | "web"      // browser UI uygulaması (React/Vue/Svelte/Angular ...)
  | "api"      // backend REST/GraphQL service (Express/FastAPI/Actix/Gin ...)
  | "cli"      // komut satırı aracı
  | "library"  // SDK / paket — UI yok, E2E yok
  | "mobile"   // iOS/Android (React Native / Flutter / native)
  | "desktop"  // Electron / Tauri / Qt
  | "ml"       // ML modeli / training pipeline
  | "game"     // oyun (Unity / Godot / browser oyun)
  | "unknown";

/**
 * Projenin MyCL'e geliş yolu (non-destructive onboarding garantisi — "Proje Aç").
 *  - "mycl"    : MyCL'in ürettiği/yönettiği proje (eski/varsayılan davranış; kaynak düzenleme serbest).
 *  - "foreign" : "Proje Aç" ile entegre edilen YABANCI proje. MyCL kaynak dosyalarını onaysız DEĞİŞTİRMEZ.
 *  undefined = eski state'ler → "mycl" gibi davranır (backward-compat).
 */
export type ProjectOrigin = "mycl" | "foreign";

/**
 * UI karmaşıklık seviyesi (v15.13 spec gate). Faz 2 sınıflandırıcı üretir;
 * Faz 5 tasarım paneli gate'i kullanır. Yalnız UI tipleri için anlamlı.
 * undefined → fan-out KOŞAR (regresyon-güvenli; yalnız "simple" atlar).
 */
export type UiComplexity = "simple" | "moderate" | "complex";

/**
 * Frontend build tool — Phase 5 sonrası runtime injector seçimi için.
 * v15.0'da sadece "vite" implement; diğerleri v15.1+ mini sprint'lerde.
 */
export type BuildTool =
  | "vite"
  | "webpack"
  | "next"
  | "astro"
  | "esbuild"
  | "rollup"
  | "parcel"
  | "unknown";

export type PhaseType =
  | "qa"           // AskUserQuestion (Haiku micro-call)
  | "production"   // JSON schema strict output
  | "codegen"      // Read/Edit/Write/Bash
  | "mechanical";  // MyCL lokal komut, Claude'a gitmez

/** Faz hangi model tier'ını kullanır (config.selected_models.translator vs .main).
 *  NOT: Bu API key seçimi DEĞİL. Tüm Claude API çağrıları daima
 *  `config.api_keys.main` kullanır; `config.api_keys.translator` yalnızca
 *  `translator.ts` içinde (TR↔EN çevirisi) kullanılır.
 *  Yani Phase 1 askq:
 *    model = config.selected_models.translator (hafif tier — Sonnet 4.6)
 *    api   = config.api_keys.main              (Claude iş yaptırma key'i)
 */
export type ModelRole = "translator" | "main";

/** qa-askq tipi fazların ortak ayarları. Generic base controller okur. */
export interface AskqConfig {
  /** approval tool adı (örn. "request_intent_approval"). */
  approval_tool_name: string;
  /** clarifying tool adı; opsiyonel — bazı fazlar sadece approval kullanır. */
  clarifying_tool_name?: string;
  /**
   * Opsiyonel "abandon" tool adı — Claude bunu çağırırsa qa-askq outcome
   * `{ kind: "abandoned", abandonInput }` ile döner. Faz 2 compliance check
   * için: kullanıcı askq'da "Vazgeç" derse Claude bu tool'u çağırır. Set
   * edilmemişse abandon yolu kapalıdır (Phase 1/19 backward compat).
   */
  abandon_tool_name?: string;
  /**
   * Opsiyonel "UI tweak" tool adı — Claude bunu çağırırsa qa-askq outcome
   * `{ kind: "ui_tweak", tweakInput }` ile döner. Faz 6 UI Review için:
   * kullanıcı "şu butonu büyült" gibi tweak isterse Claude bu tool'u çağırır.
   * Orchestrator state.pending_ui_tweak set edip Faz 5'ya döner (mini-loop).
   * Set edilmemişse tweak yolu kapalıdır (backward compat).
   */
  tweak_tool_name?: string;
  /**
   * Opsiyonel "AC failure" tool adı — Claude bunu çağırırsa qa-askq outcome
   * `{ kind: "ac_failure", failureInput }` ile döner. Faz 6 UI Review için:
   * kullanıcı bir AC için functional failure raporlarsa Claude bu tool'u
   * çağırır; Phase 6 controller `runSingleFix` ile fix uygular, sonra aynı
   * AC için askq base'i yeniden çalıştırır (re-emit). Set edilmemişse
   * failure bridge kapalıdır (default davranış: Claude kendi promptu ile karar verir).
   */
  failure_tool_name?: string;
  /** approve sırasında özet alanının input key adı (örn. "summary", "pitch"). */
  approval_summary_field?: string;
  /** Pitch'in i18n suffix anahtarı (örn. "intent", "spec"). default: "generic". */
  approval_suffix_key?: string;
  /** Max askq döngüsü — sonsuza karşı koruma. */
  max_questions: number;
  /** İsteğe bağlı boyut listesi (örn. P2'nin 7 hassasiyet boyutu). */
  dimensions?: string[];
  /**
   * YZLLM 2026-06-13: approval tool çağrılınca AYRI onay askq'ı AÇMA — otomatik onayla
   * (toggle'dan bağımsız). Faz 9 risk-review için: her risk-kararı (ask_risk_decision) zaten
   * yanıtlandı → sonuç-onayı ("Onaylıyor musunuz?") REDUNDANT. "Cevap zaten verilmiş, arkasından
   * gereksiz onay isteme." Yalnız sonuç-onayı bir-sonraki-adım-özeti olan fazlarda set edilir.
   * Prompt 269 (Ümit, 2026-12-16): Faz 1 niyet ve Faz 2 kesinleştirme özetleri de böyle geçer (CLI ve SDK); kullanıcının
   * düzeltme yeri Faz 4 spec onayıdır, o KAPALI kalır. Eksik alanı doldurulmuş (düşük güven) blokta onay yine sorulur.
   */
  auto_conclude?: boolean;
}

/** production-schema fazlarının çıktı artifact ayarı. */
export interface ProductionConfig {
  /** "write_X" tool adı (örn. "write_spec", "write_brief"). */
  write_tool_name: string;
  /** approval tool adı — onay askq için. */
  approval_tool_name: string;
  /** approval suffix i18n key. */
  approval_suffix_key?: string;
  /** Çıktı dosyasının proje köküne göre yolu (örn. ".mycl/spec.md"). */
  output_artifact_path: string;
  /** spec.md gibi Markdown çıktı için audit event adı (örn. "spec-block"). */
  artifact_audit_event?: string;
  /** Prompt 269: `AskqConfig.auto_conclude` ile aynı anlam — onay sorusu açılmaz, özet sohbete düşer (Faz 3 brifi). */
  auto_conclude?: boolean;
}

/**
 * Mechanical fazın çalıştırdığı komutun spec'i. Üç biçim (v15.0 Batch A):
 *
 *   1. **string** (backward-compat) — literal komut, örn. `"npm run lint"`.
 *      v14 davranışı; v15.0'da `assets/profiles/*.json` migration tamamlanana
 *      kadar mevcut spec'ler için kullanılır.
 *
 *   2. **`{ type: "profile_key", key }`** — `state.stack` profiline bakar
 *      ve `commands[key]`'i çözer. Stack tespit edilmemişse veya key tanımsızsa
 *      `null` → mechanical-runner `phase-N-skipped` yazar (mevcut isMissingCommand
 *      path'iyle paralel ama erken; subprocess spawn denemesi yok).
 *
 *   3. **`{ type: "project_type", which: "e2e" | "load" }`** — Faz 16 (E2E) için;
 *      `state.stack` + `state.project_type` kombinasyonundan profil'in
 *      `e2e_by_project_type` bloğundan resolve. `load` ucu Faz 17'nin scan_cmd'inde
 *      tanımlı ama Faz 17 sızma testine (pentest) geçtiğinden (index.ts
 *      runPhase17Pentest) üretimde hiç koşmuyor — yalnız birim testlerinde tetiklenir.
 */
export type MechanicalCommandSpec =
  | string
  | {
      type: "profile_key";
      key: string;
      /**
       * v15.9: Scoped varyant profil anahtarı (örn. "lint_scoped"). Değişen
       * kapsam (changedScope) doluysa + profilde bu key + `{files}` şablonu
       * varsa, komut yalnız değişen dosyalara daraltılır. Yoksa `key`
       * (tüm-proje) fallback. Sadece scope'lanabilir gate'lerde (lint/test).
       */
      scoped_key?: string;
    }
  | { type: "project_type"; which: "e2e" | "load" };

/** mechanical faz konfigü — lokal komut. */
export interface MechanicalConfig {
  /** Tarama komutu — literal string veya profile resolver spec'i. */
  scan_cmd: MechanicalCommandSpec;
  /** Düzeltme komutu — literal string veya profile resolver spec'i; opsiyonel. */
  fix_cmd?: MechanicalCommandSpec;
  /** Maks tarama+düzelt+yeniden-tara döngüsü. */
  max_rescans: number;
  /** Spec'te bu fazı aktive eden koşul — yoksa skip. örn. "has_ui".
   *  has_web_target: web VEYA API (HTTP sunan) proje — sızma testi UI gerektirmez. */
  skip_unless?: "has_ui" | "has_web_target" | "has_nfr" | "has_database" | "always";
  /**
   * ANA TARAMA ATLANSA BİLE ek taramalar koşsun mu (2026-08-03).
   *
   * KÖK NEDEN: `run()` "ana tarama skipped → hemen dön" diyordu. Faz 13'te ana komut stack profilinden
   * gelir ve dart/deno/flutter/swift profillerinde BOŞ → ana tarama atlanıyor → SEMGREP dahil TÜM ek
   * güvenlik taramaları (gizli anahtar, veri temizliği, güvenlik başlıkları, içerik güvenlik politikası)
   * hiç koşmuyordu. Yani o dört stack'te güvenlik doğrulaması SIFIRDI — kullanıcının "hiçbir katmanda
   * açık olmasın" hedefinin tam tersi.
   *
   * Bayrak OPT-IN (varsayılan false = eski davranış birebir): yalnız ek taramaları stack'ten BAĞIMSIZ
   * olan fazlar (Faz 13) açar. Ana taramanın atlandığı GÖRÜNÜR kalmaya devam eder.
   */
  run_extras_when_main_skipped?: boolean;
  /**
   * 2026-11-29 (prompt 62): ana taramadan ve ek taramalardan ÖNCE profilin `build` komutu koşsun. Koşu 49-55'in beşinde de
   * Faz 12 paket boyutu ölçümü "build çıktısı bulunamadı" diye atlandı: boru hattında hiçbir faz projeyi derlemiyordu
   * (üretim derlemesi kırık bir proje PASS alabiliyordu). Derleme düşerse faz düşer (neden: derleme çıktısının sonu);
   * profilde `build` yoksa ya da proje betiği yoksa görünür atlama. Denetim: `build-pass` / `build-fail` / `build-skipped`.
   * Verilmezse eski davranış birebir.
   */
  build_before_scans?: boolean;
  /**
   * Opsiyonel ek scan komutları — Faz 13'te npm audit'in yanında semgrep
   * (SAST) gibi araçları paralel çalıştırmak için. Her entry için ayrı
   * audit event'i (`{name}-pass` / `{name}-fail` / `{name}-skipped`),
   * ayrı isMissingCommand detection. `require_file` set ise dosya
   * project_root'ta yoksa scan skip (örn. snyk için ".snyk").
   *
   * Backward compat: undefined ise mevcut akış değişmez.
   */
  extra_scans?: Array<{
    /** ASCII-safe; audit event prefix olarak kullanılır (semgrep, snyk, ...). */
    name: string;
    /** Çalıştırılacak komut (mevcut execCmd ile aynı pattern). */
    cmd: string;
    /** Project root'ta bu dosya yoksa scan skipped (missing_file). */
    require_file?: string;
    /**
     * v15.9: Scoped şablon (örn. "semgrep --config auto {files} --error").
     * changedScope doluysa `{files}` değişen dosyalarla genişler; yoksa `cmd`
     * (tüm-proje) fallback.
     */
    scoped_cmd_template?: string;
    /**
     * Güvenlik-baseline Unit 3: "araç düzgün çalışmadı" exit kodları — BULGU
     * (fail) DEĞİL, SKIP olarak işlenir. Örn. semgrep fatal/bozuk-kural=2,
     * gitleaks eski-sürümde bilinmeyen-komut=126. Bunlar olmadan bozuk bir custom
     * kural ya da uyumsuz araç sürümü her projeyi yanlış-bloklardı. Atlanan güvenlik
     * taraması harness-verdict'te securitySkipped→PARTIAL ile dürüstçe yüzeye çıkar.
     */
    tool_error_codes?: number[];
    /**
     * `tool_error_codes` tetiklendiğinde kullanıcıya söylenecek GERÇEK neden. Varsayılan mesaj
     * "araç düzgün çalışmadı" der; bu her zaman doğru değildir — örn. stack bağımsız sadeleştirme
     * taraması, taranacak kaynak dosya bulamadığında da atlanır ve orada araçta bir sorun YOKTUR.
     * Verilmezse eski mesaj aynen kullanılır (geriye uyumlu).
     */
    tool_error_note?: string;
    /**
     * Geçti durumunda tarayıcının stdout'u da sohbete yazılsın mı (2026-11-28, prompt 37: osv-scanner kapıyı
     * düşürmeyen 7.0 altı bulguları "bilgi" olarak listeler — "sessiz temiz" olmasın). Verilmezse eski "geçti" satırı.
     */
    show_output_on_pass?: boolean;
  }>;
}

/**
 * Bir fazın koşabilmesi için gereken önkoşul. Bildirimsel: faz neye ihtiyaç duyduğunu SÖYLER,
 * kontrolü `phase-preconditions.ts` tek yerden yapar.
 *
 * `severity` "warn" → görünür uyarı ama akış sürer. Bugün kontrolü hiç olmayan bir faza kontrol
 * eklerken kullanılır: davranışı bir anda sertleştirmek bugüne kadar geçen koşuları kırardı.
 */
export interface PhaseRequirement {
  kind: "artifact_of_phase";
  phase: PhaseId;
  severity?: "block" | "warn";
}

export interface PhaseSpec {
  id: PhaseId;
  /** Bu faz koşmadan önce var olması gereken çıktılar (bkz. phase-preconditions.ts). */
  requires?: PhaseRequirement[];
  type: PhaseType;
  /** i18n anahtarı — runtime t(`phase.N.name`, locale) ile resolve edilir. */
  name_i18n_key: string;
  /** Kullanıcının Settings'te seçtiği model rolü. mechanical/validation için undefined. */
  model_role?: ModelRole;
  allowed_tools?: string[];
  denied_paths?: string[];
  prompt_template_path?: string;
  output_schema_path?: string;
  required_audits: string[];
  /** Faz tipi başına ayar — sadece o tipte dolu olur. */
  askq_config?: AskqConfig;
  production_config?: ProductionConfig;
  mechanical_config?: MechanicalConfig;
}

export interface State {
  /**
   * State şeması versiyonu (v15.0). Migration framework bu alanı okur,
   * eksik migrator'ları sırayla uygular. Yeni alanlar eklendiğinde
   * `state-migrations.ts` içine yeni migrator + bump.
   * Eski state'lerde undefined = v0.
   */
  schema_version?: number;
  /**
   * Proje stack'i — open_project sırasında `detectStack(projectRoot)` bir
   * kere çalışır, state'e yazılır. Tüm fazlar (özellikle 6/9 + mechanical
   * 11-18) buradan okur ve `assets/profiles/<stack>.json`'dan komut
   * resolve eder. v15.0 öncesi state'lerde undefined olabilir → migration.
   */
  stack?: StackId;
  /**
   * Proje tipi (web/api/cli/library/mobile/desktop/ml/game/unknown). Phase 2
   * hassasiyet sonu Haiku ile sınıflandırılır + confirm askq ile kullanıcıya
   * doğrulattırılır. Faz 16 (E2E) runner seçimi, Faz 17 (pentest) kapsamı ve
   * Faz 5/7 skip kararı buna bağlı.
   */
  project_type?: ProjectType;
  /**
   * Projenin MyCL'e geliş yolu (non-destructive onboarding garantisi).
   *  - undefined / "mycl": MyCL'in ürettiği/yönettiği proje — kaynak düzenleme serbest (eski davranış).
   *  - "foreign": "Proje Aç" ile entegre edilen YABANCI proje. MyCL bu projenin KAYNAK dosyalarını
   *    (vite.config gibi) ONAYSIZ DEĞİŞTİRMEZ (vite-injector kaynak-edit'i atlar) + mevcut .gitignore'a
   *    yalnız VARSA ekler (yeni .gitignore oluşturmaz). handleOpenProject 'foreign' sınıfında set eder.
   */
  origin?: ProjectOrigin;
  /**
   * REZERVE forward-hook: yabancı-köken projede kullanıcı MyCL'in KAYNAK dosyalarını düzenlemesine (build
   * config'e runtime-error plugin enjeksiyonu vb.) onay verdi mi? false/undefined → kaynak-edit ATLANIR.
   * origin!=="foreign" iken yok sayılır. Yabancı projede var olan davranış koruması davranış-onay kapısıyla
   * DEĞİL (fuzzy olurdu) baseline yüzeyiyle sağlanır (behavior-baseline; Faz 8 sonrası regresyon bayrağı) →
   * bu hook rezerve kalır (set eden üretim kodu yok; ileride açık bir kaynak-edit onayı eklenince set edilir).
   */
  source_edit_approved?: boolean;
  /**
   * Davranış-onay kapısı (YZLLM 2026-07-03) → Faz 8 initialMessage enjeksiyonu. Kapı, Faz 8 KURULMADAN
   * önce koşup değişen var olan davranışları kullanıcıya tek tek sorar; ONAYLANAN ("feature+test+kod
   * birlikte güncelle") ve REDDEDİLEN ("dokunma") davranışları İngilizce bir talimat bloğu olarak buraya
   * yazar; Phase8Controller bunu initialMessage'a ekler (pendingMigrationNote deseni). GEÇİCİ: kapı her
   * kuruluşta consent kayıtlarından yeniden üretir → retry/yeniden-koşta hayatta kalır (kaynak: consent.jsonl).
   */
  pending_behavior_consent_note?: string;
  /**
   * Davranış-onay kapısı: REDDEDİLEN davranışların DOKUNULMAMASI gereken dosya yolları (proje-relative).
   * observeTool bu yollara yazma girişimini görünür `behavior-consent-violation` audit'i olarak işaretler
   * (gözlemci ağı; birincil savunma initialMessage talimatıdır — dosya-yasağı davranış-onayını zorlayamaz,
   * çünkü bir dosya hem onaylı hem reddedilmiş davranış taşıyabilir). Yol çözülemezse boş (uydurulmaz).
   */
  behavior_consent_no_paths?: string[];
  /**
   * EDD (Entegrasyon Driven Define, yalnız foreign köken): Faz 8 codegen'e enjekte edilecek MEVCUT-davranış
   * bağlam notu. EDD analizinin (`.mycl/edd-analysis.md` + edd-progress.jsonl) anahtar birimlerinin davranış
   * sözleşmelerini + tam haritaya on-demand işareti içerir. GEÇİCİ + Faz 8'e özgü (consent-note deseni); her Faz 8
   * öncesi progress'ten yeniden üretilir. ÇERÇEVE: bu BAĞLAM'dır, kısıt değil — spec bir davranışı değiştirmek
   * istiyorsa SPEC KAZANIR (aktif consent "değiştir" kararı da EDD "koru"dan üstün). Kaynak: edd-progress.jsonl.
   */
  pending_edd_context_note?: string;
  // NOT: onboarding "tamamlandı" işareti artık state alanı DEĞİL, `.mycl/onboarded.json` dosyasıdır
  // (yalnız MyCL projeyi GERÇEKTEN okuyabildiyse yazılır). Eski `onboarded_at` (her denemede damgalanıyordu →
  // başarısız apology koşusu da "yapıldı" sanılıyordu, cave5 bug) KALDIRILDI. Bkz onboarding/onboard-existing.ts.
  /**
   * Frontend build tool (vite/webpack/next/astro/...). Phase 5 sonrası
   * runtime injector seçimi için. v15.0'da sadece vite implement.
   */
  build_tool?: BuildTool;
  /**
   * `project_type === "library" | "cli"` ise Faz 5 (UI Yapımı) + Faz 6 (UI
   * İnceleme) skip edilir. Phase 2 sonunda set edilir, advanceToNextPhase
   * Faz 5 → Faz 7'e atlar.
   */
  skip_ui_phases?: boolean;
  /**
   * v15.6 (2026-05-24): Bu iterasyonda çalışacak fazlar listesi. Faz 3 LLM
   * needed_optional_phases ⊆ {5,6,7,8} üretir → kullanıcı onaylayınca burada
   * kalıcı saklanır = [4, ...optional, 9, 10, 11, 12, 13, 14, 15, 16, 17].
   * `undefined` → eski davranış (tüm fazlar). Yeni iterasyon başlarken
   * Phase 1 controller temizler. Auto-advance loop bunu kontrol edip kapsamı
   * dışındaki fazları sessizce atlar (audit: phase-N-skipped-by-scope).
   */
  needed_phases?: number[];
  /**
   * Prompt 149: Faz 3 brif onayından sonra kayıtlardan hesaplanan faz başına süre tahmini (yineleme kapsamlı). Faz 17 sonunda
   * gerçek sürelerle karşılaştırılır. Bütçeyi DEĞİŞTİRMEZ.
   */
  phase_estimate?: {
    iteration: number;
    iteration_started_at?: number;
    items: { phase: number; ms: number; source: "project" | "shared" | "baseline" | "skipped" }[];
  };
  /**
   * Prompt 149 (inceleme bulgusu): bu yinelemenin akış sonu süreleri karşılaştırıldı/kaydedildi (`<iteration>-<started_at>`).
   * Aynı yinelemede akış sonuna yeniden varılırsa (hata düzeltmesi, paralel küme) süreler ikinci kez — toplanmış hâliyle —
   * ortak kayda yazılmaz.
   */
  phase_durations_recorded?: string;
  /**
   * v15.6: Faz 3 LLM önerisi — kullanıcı henüz onaylamadı. Faz 3 sonrası
   * scope-confirm askq emit edilir; kullanıcı "Önerilen seti onayla" derse
   * `needed_phases = needed_phases_proposed` set edilir + temizlenir.
   * "Tüm fazları çalıştır" → needed_phases undefined (skip yok) + temizlenir.
   */
  needed_phases_proposed?: number[];
  /**
   * Prompt 178: Faz 3'ün etki analizi (bu yinelemenin; `iteration_started_at` eşleşmezse bayattır). Faz 3 ile Faz 4 arasındaki
   * denetim noktası bozulan ya da istenmeden değişen davranış varsa kullanıcıya sorar; karar `decision`a yazılır. Cevap
   * beklenirken uygulama kapanırsa `awaiting_decision` açılışta aynı soruyu Faz 3'ü yeniden koşmadan yeniden sordurur.
   * Faz 4 (riskler) ve Faz 9 (gerileme merceği) bağlamına metin olarak girer.
   */
  phase3_impact?: Phase3Impact;
  /**
   * Faz 7 (Veritabanı Tasarımı) için yapısal gate (v15.2.3 borç C-3).
   * Phase 2 classifier Haiku ile spec'ten türetir; false ise Faz 7 atlanır.
   * undefined: classifier henüz çalışmamış → spec.md "has_database" heuristic
   * fallback'i devreye girer. Eski state'ler undefined kalır (backward-compat).
   */
  has_database?: boolean;
  /**
   * UI karmaşıklık seviyesi (v15.13 spec gate). Phase 2 classifier üretir;
   * Faz 5 tasarım paneli gate'i kullanır (yalnız "simple" → çok-perspektifli
   * fan-out ATLANIR, tek-ajan tasarım). undefined/moderate/complex → fan-out
   * KOŞAR. Eski state'ler undefined kalır (backward-compat; regresyon yok).
   */
  ui_complexity?: UiComplexity;
  /**
   * Prompt 98: kullanıcının açıkça istediği programlama dili (Faz 2 sınıflandırıcısı; her yinelemede yeniden hesaplanır).
   * Boş projede (stack bilinmiyor) Faz 8 kod haritası araması bu dilin stack'leriyle sınırlanır, Faz 8 ajanına şart olarak
   * söylenir. undefined/`unspecified` → bugünkü davranış.
   */
  requested_language?: RequestedLanguage;
  current_phase: PhaseId;
  /**
   * Prompt 256: bu işte "şu faza kadar kapandı" (0 = hiçbir faz kapanmadı). Faz N ancak `N ≤ closed_through + 1` ise başlar
   * (`phaseEntryDecision`). Yalnız gerçek kapanış artırır (denetçi tamam, sırası gelince kayıtla atlama, kabul edip geçme,
   * Faz 6 onayı, Faz 3 kapsam cevabı, Faz 1 bitişi); geri dönüş düşürmez; yeni iş başında 0. Eski durum dosyasında yoksa
   * göç bir kez türetir (`deriveClosedThrough`).
   */
  closed_through?: number;
  session_id: string;                 // UUIDv4
  spec_approved: boolean;
  spec_hash?: string;
  /**
   * Prompt 193: Faz 4 onayı otomatikti, kör nokta merceği beklenmedi; sonucu bellekte tutuluyor ve henüz yazılmadı. Faz 8 ya da
   * Faz 9 başlamadan sonuç yazılınca silinir. Bu spec ve yineleme için işaret var ama bellekte sonuç yoksa (MyCL arada yeniden
   * başladı) kayıp görünür söylenir.
   */
  spec_lens_deferred?: { iteration_started_at?: number; spec_hash: string };
  /** Prompt 180: bu yinelemenin mühürlü yapı planının özeti (`.mycl/structure-plan.json`; tek okuyucu `sealedStructurePlan`). */
  structure_plan?: { iteration_started_at: number; spec_hash: string; hash: string };
  /** Prompt 180: yapı planı adımı bu yineleme ve onaylı spec için koştu (plan çıksa da çıkmasa da); rötuş, yeniden deneme ve
   *  sürdürme girişleri adımı yeniden koşturmaz. */
  structure_plan_checked?: { iteration_started_at: number; spec_hash: string };
  tdd_compliance_score?: number;      // 0-100, Phase 8 sonrası
  /**
   * Faz 5 dev server'ı arka planda spawn ettiğinde pid burada saklanır.
   * Orchestrator startup'ta (open_project) yaşıyor mu kontrol eder; zombi
   * dev server'lar için kullanıcıyı uyarır.
   */
  dev_server_pid?: number;
  project_root: string;
  created_at: number;
  updated_at: number;
  /**
   * Phase 1 onaylı niyet özeti (EN). Faz 2 enriched_summary üretirse bu alan
   * üzerine yazılır — Faz 4+ son hâli kullanır.
   */
  intent_summary?: string;
  /**
   * Phase 1'in HAM özeti (translate çıktısı + onaylı). Faz 2 enriched üretip
   * intent_summary'ı güncellese bile bu alan değişmez — recovery / debug için.
   */
  intent_summary_raw?: string;
  /**
   * Pipeline iterasyon sayacı. İlk run = 1; Faz 17 tamamlandıktan sonra
   * kullanıcı yeni mesaj yazınca artırılır. Eski artefact'lar (spec.md, kod)
   * yerinde kalır — Claude yeni iterasyonda Read ile referans alabilir.
   */
  iteration_count?: number;
  /**
   * Bu iterasyonun başlangıç timestamp'i (Date.now). Boot-resume'da hangi
   * audit event'lerinin BU iterasyona ait olduğunu belirler — audit tail'i
   * (son 300) iteration-N-start'ı kaçırırsa bile resume scope'u doğru kalır
   * (uzun iterasyonda önceki koşunun phase-complete'ini yanlış saymaz). iter=1'de
   * gereksiz (scope 0'dan başlar); yeni iterasyon reset'inde set edilir.
   */
  iteration_started_at?: number;
  /**
   * Prompt 165: istek tabanı — isteğin başladığı andaki proje ağacını saran commit nesnesi (sha; `refs/mycl/iteration-base`).
   * "Bu istekte değişenler" bununla şimdiki ağacın farkıdır. `iteration_base_ts` `iteration_started_at` ile eşleşmezse taban
   * başka bir isteğindir ve kullanılmaz (bayat taban sızmaz; her sıfırlama noktasında ayrıca temizlemeye gerek kalmaz).
   */
  iteration_base_ref?: string;
  iteration_base_ts?: number;
  /**
   * Prompt 232: bu denemenin ait olduğu kuyruk işi ve isteğin damgası. Kuyruğa dönüp yeniden başlayan iş aynı istektir: `ts`
   * ilk denemenin `iteration_started_at` damgasıdır (ilk denemede ikisi aynı). `attempt_ts` kaydın yazıldığı denemenin
   * `iteration_started_at` damgasıdır; eşleşmezse kayıt bayattır ve yok sayılır (`iteration_base_ts` deseni: başka işe ya da
   * yeni isteğe sızmaz, her sıfırlama noktasında ayrıca temizlemeye gerek kalmaz). Okuma yalnız `requestIdentityOf` ile.
   */
  request_identity?: { task_id: string; ts: number; attempt_ts: number };
  /**
   * Prompt 167: Faz 6 arayüz onayı anındaki proje ağacı (`refs/mycl/ui-review-base`; `ts` = bu isteğin `iteration_started_at`).
   * Kaydedilemediyse `ref` yok, `error` var (denetim noktası güvenli tarafta yeniden açar).
   */
  ui_review_base?: { ts: number; ref?: string; error?: string };
  /**
   * Prompt 200: risk incelemesinin (Faz 9 ve dağıtımı, ya da akış sonundaki odaklı incelemesi) en son gördüğü proje ağacı
   * (`refs/mycl/risk-review-base`; `ts` = bu isteğin `iteration_started_at`, yoksa 0). Akış sonunda bu ağaçtan bu yana değişen
   * ürün satırları odaklı risk incelemesine girer. Kaydedilemediyse `ref` yok, `error` var (akış sonu hükmü görünür KISMİ).
   * `at`: ağacın kaydedildiği an (odaklı incelemeye bu andan sonraki dış bulgular girer). `rounds`: bu istekte akış sonunda koşan
   * odaklı inceleme sayısı (en çok iki).
   */
  risk_review_base?: { ts: number; at: number; ref?: string; error?: string; rounds: number };
  /**
   * Prompt 207: akış sonundaki gerçek uygulama doğrulaması düştü ve iş kuyruğa dönmeden bir kez Faz 16'ya dönüldü. Yinelemeye
   * bağlıdır (`ts` = bu isteğin `iteration_started_at`, yoksa 0; `iter` = yineleme sayısı); başka yinelemenin işareti yok sayılır.
   * Dönüşten önce kaydedilir: süreç dönüşün ortasında ölürse sürdürmede ikinci dönüş olmaz.
   */
  realapp_phase16_return?: { ts: number; iter: number; at: number };
  /** Prompt 167: onaydan sonra arayüz değişti → Faz 6 bu istekte yeniden açıldı (`ts`); `pending` onaya kadar (onayda Faz 10'a geçilir). */
  ui_rereview?: { ts: number; pending: boolean };
  /**
   * Prompt 170: test güçlendirme bu istekte bir kez, kod kesinleşince (`ts` = bu isteğin `iteration_started_at`; başka isteğe
   * aitse yok sayılır). `pending`: ertelenen son yoklamada kaçan bozukluk vardı; `done`: Faz 9 dağıtımında güçlendirme turu
   * açıldı (sürdürmede ikinci kez açılmaz); `cmd`: ertelenen ölçümün test komutu (profilde komut yoksa sona eklenen geçiş kullanır).
   * Prompt 261: `survivors`: bu istekte kaçan ve henüz yakalandığı ölçülmemiş bozukluklar (geçişler boyunca birikir; son geçişte
   * taze adaylardan önce denenir). Yoksa boş liste sayılır (eski durum dosyası).
   */
  probe_strengthen?: {
    ts: number;
    pending: boolean;
    done: boolean;
    cmd?: string;
    survivors?: Array<{ file: string; line: number; rule: string; before: string; after: string }>;
    /** Prompt 266: bu istekte yakalandığı ölçülen bozukluklar; satırı (`before`) değişmediyse sonraki geçişte yeniden denenmez. */
    caught?: Array<{ file: string; line: number; rule: string; before: string; after: string }>;
  };
  /**
   * Prompt 170: Faz 9 dağıtımının o anki kod geçişi için yoklama kipi (dağıtım koyar, geçiş bitince temizler). "final" →
   * güçlendirme açılabilir; "defer" → yalnız ölçülür. Yoksa: ana geçiş ölçer, Faz 9 dışındaki düzeltme geçişleri bugünkü gibi.
   */
  probe_strengthen_mode?: "defer" | "final";
  /**
   * Phase 6'de kullanıcı UI tweak isterse Claude `request_ui_tweak` tool'una
   * verdiği description burada saklanır. Outer loop Phase 5'ya döner; Phase 5
   * tweak mode'da bu alanı okur ve statePatch'inde temizler.
   */
  pending_ui_tweak?: string;
  /**
   * 2026-11-28 (koşu 33, inceleme): Faz 5 düşüşünün düzeltmesi D1'de `backend-only` planlandı ve rötuş kipine çevrildi
   * → BU rötuş isteği için Faz 5'in arka uç yol yasağı kalkar (plan arka uç dosyasını düzeltiyor). Değer isteğin metnidir;
   * yalnız `pending_ui_tweak` aynı metinken geçerlidir (başka bir rötuşa sızmaz, temizlenmesi gerekmez).
   */
  ui_tweak_allow_backend_for?: string;
  /**
   * YZLLM 2026-06-15 (canlı test #2): bu iterasyon iş-listesindeki TEK işi işliyor
   * (intake-böl sonrası). true iken `buildConversationContext` BOŞ döner → HİÇBİR faz
   * (1,2,3,4,7,9) orijinal çok-bug'lı kullanıcı mesajını konuşma geçmişinden çekip iki işi
   * BİRLEŞTİREMEZ. FIX-4 yalnız Faz 1'i izole etmişti; Faz 2 hassasiyet-denetimi geçmişi
   * okuyup "her iki hata da" kapsamını seçtirip işleri birleştiriyordu. runDevelopIteration
   * set eder; yeni kullanıcı turu (handleUserMessage) / restartPhase1WithIntent temizler.
   */
  iteration_isolated?: boolean;
  /**
   * YZLLM 2026-06-15 (yeniden-inceleme #1): Faz 6 (UI incelemesi) DEFERRED modda
   * BAŞARIYLA dönüp kullanıcı incelemesini beklerken true olur. `isPipelineParked()`
   * bunu okur (eski `current_phase===6` heuristiği yerine — o, Faz 6 controller'ı
   * THROW ederse de "park" sanıp kuyruk işini sonsuza kilitliyordu). YALNIZ başarılı
   * deferred'da set edilir; controller çökerse set EDİLMEZ → orphan-drop devreye girer.
   * approve_ui / revise_ui / cancel_pipeline + yeni iterasyon reset'inde temizlenir.
   */
  pending_ui_review?: boolean;
  /**
   * Prompt 114 (koşu 88): işletim sistemi bir programı başlar başlamaz öldürdü (`[ENV] blocked by OS`). Bu işin
   * başarısızlığı değil, kullanıcıyı bekleyen bir park: `isPipelineParked()` okur → iş düşürülmez, deneme sayılmaz,
   * niyet ve spec silinmez; canlılık bekçisi ve kuyruk hiçbir işi başlatmaz. Kullanıcı `devam` deyince temizlenir ve
   * akış `phase`'den sürer; `iptal`, yeni iterasyon ve faz ilerlemesi de temizler. Açılışta korunur. `task_id`: parktaki
   * kuyruk işi — proje değişince iş "pending"e döner; yeniden açılışta bu kimlikle yeniden bağlanır (iki kez koşmaz).
   */
  pending_env_block?: { program: string; signal: string; phase: number; task_id?: string };
  /**
   * Prompt 133: geç kapı içi düzeltme (Faz 11+) ürün dosyasına dokunduğu için önceki kesin kapıların yeniden koşturulduğu
   * yinelemenin `iteration_started_at` damgası. Yinelemede EN ÇOK bir dönüş: aynı damga varsa ikinci ürün dokunuşu kapı
   * içinde kabul edilmez (normal hata yolu). Süreç yeniden başlasa da sınır tutsun diye durumda.
   */
  late_fix_recheck_iter?: number;
  /**
   * Faz 6 incelemesinde uygulamanın ekranı BOŞ göründü mü (görsel tarama `nearlyBlank`).
   * Onay kapısı bunu okur: boş bir ekran "gördüm ve beğendim" anlamına gelemez, bu yüzden çıplak
   * bir "tamam/devam et" onayı doğrudan kabul edilmez — bir kez açıkça sorulur.
   * CANLI KANIT (cüzdan koşusu, 2026-09-16): giriş dosyası hiç yazılmadığı için ekran bomboştu;
   * inceleme yine de onaylandı ve akış ilerledi (sahte yeşil).
   */
  ui_review_blank?: boolean;
  /**
   * Faz 6 incelemesi sırasında kaydedilmiş çalışma zamanı hatası sayısı (INFRA hariç).
   * Onay kapısı bunu okur: uygulama açılırken hata fırlatıyorsa çıplak onay bir kez geri çevrilir.
   */
  ui_review_runtime_errors?: number;
  /**
   * v15.7 (2026-05-27): Phase 7 onaylanınca yazılan migration SQL dosyalarının
   * relative path listesi. Phase 8 başlangıcında bu migration'lar uygulanır
   * (apply komutu stack profile'a göre). Boş array Phase 7 atlandıysa veya
   * migration yoksa.
   */
  pending_migrations?: string[];
  /**
   * v15.7 (2026-05-27): Phase 0 D2 backend-only fix routing. D1 ana ajanı
   * `report_root_cause.fix_options[].plan_kind = "backend-only"` set ederse
   * orkestratör bu alanı set eder ve Phase 8'i fix mode'da başlatır. Phase 8
   * başlangıcında initialUserMessage'a inject edilir, statePatch ile
   * temizlenir.
   */
  pending_backend_fix?: string;
  /**
   * Düzeltme dönüşü işareti (2026-11-28, prompt 46): geç bir fazın (10+) hata analizinden gelen düzeltmesinden sonra
   * ana döngünün atlayacağı fazlar (ana geçişte bu iterasyonda tamamlandılar). Yalnız `iteration` iterasyonunda ve son
   * atlanacak fazdan önce geçerli (resume-decision fixReturnStep); iptal, yeni iterasyon, yönlendirme, yeni yeni hata
   * ayıklama ve süreç açılışında temizlenir.
   * Prompt 181: düşen faz kesin kapı fazıysa (10–17) işaret atlanacak faz olmasa da kurulur ve son atlanacak fazdan sonra
   * atlama listesi boşaltılmış olarak hedef kapı fazına girene kadar taşınır (`carriedFixReturn`); hedef girişte yeniden giriş
   * karar noktası okur ve tüketir (`budgetVerifyRunAtReentry`), akış hedefi geçerse de silinir. Boş liste faz atlatmaz.
   * Prompt 185: bütçesi aşılmış kesin kapıya her yeniden giriş ölçüm koşusudur; işaret yalnız görünür iletiyi ve olay
   * ayrıntısını seçer (düzeltme dönüşünün hedefi mi, öteki bir yeniden giriş mi).
   */
  fix_return?: { skip_phases: number[]; iteration: number; failed_phase: number };
  /**
   * Prompt 75: hata analizinin seçtiği arka uç düzeltmesinin KÖKENİ — Faz 10+ kesin kapısının düşüşünden geldiyse düşen faz.
   * `fix_return`'den ayrı tutulur: o işaret hedef kapıda tüketilir (prompt 181), köken ise Faz 8 muafiyeti için düzeltme metnine bağlıdır. Yalnız `iteration` iterasyonunda ve `for_fix` metni o anki
   * `pending_backend_fix` ile AYNIYSA geçerlidir (başka düzeltmeye, ör. Faz 9 risk düzeltmesine, devredilmez). Faz 8 bunu
   * "önce kırmızı" muafiyetine çevirir: kanıt, düzeltmeden sonra o kapının MyCL tarafından yeniden koşup geçmesidir.
   */
  fix_origin?: { failed_phase: number; iteration: number; for_fix: string };
  /**
   * YZLLM 2026-06-13: Faz 9 risk-fix dispatch'i DB-alanı bir riski Faz 7'ye yönlendirince set eder.
   * Phase 7 başlangıcında okunur → tüm şemayı yeniden tasarlamak yerine YALNIZ bu hedefli düzeltmeyi
   * uygular; statePatch ile temizlenir (tek-seferlik). Faz 5'in pending_ui_tweak + Faz 8'in
   * pending_backend_fix deseninin DB karşılığı.
   */
  pending_db_fix?: string;
  /**
   * v15.9: Scoped mekanik gate'ler için "değişen kapsam" — fix/development
   * sonrası computeChangedScope (git diff ∪ blast-radius) ile set edilir.
   * Faz 10/13/14 bunu okuyup lint/güvenlik/birim-test'i bu dosyalara daraltır;
   * scope'lanamayan gate'ler (11/12/15/17) scoped-touch modunda atlanır.
   * undefined → full mod (tüm-proje, mevcut davranış). Pipeline sonu temizlenir.
   */
  changed_scope?: {
    /** Değişen kaynak dosyalar ∪ blast-radius (projectRoot-relative). */
    files: string[];
    /** Diff tabanı (fix checkpoint ref'i, varsa). */
    since?: string;
    /** Hesaplanma zamanı (stale scope koruması). */
    computed_at: number;
  };
  /**
   * v15.9: Faz 8 fix mode'da alınan git checkpoint ref'i (createCheckpoint).
   * Fix bittikten sonra computeChangedScope'a `since` olarak verilir → tam fix
   * diff'i. Tüketilince (scope hesaplanınca) temizlenir.
   */
  fix_checkpoint_ref?: string;
  /**
   * GERÇEK-APP DOĞRULAMA KAPISI (YZLLM 2026-07-21): UI/runtime-gözlenen bir bug-fix iterasyonunun sonunda
   * (pipeline-end) gerçek çalışan uygulamada (Playwright E2E, orijinal buga karşı) doğrulama koşulacağını
   * işaretler. fix-routing set eder; pipeline-end kapısı tüketir. `fix_checkpoint_ref` gate'ten ÖNCE
   * tüketildiği için değişen-dosya tespiti için checkpoint'i BURADA taşırız. `pending_ui_tweak` deseninin ikizi.
   */
  pending_realapp_verify?: {
    /** Orijinal bug raporu (verify testinin hedefi; kullanıcının şikayeti). */
    bug_intent_tr: string;
    /** Zaten-İngilizce repro hedefi (tam-develop sentezinde intent_summary) — verilirse çeviri ATLANIR. */
    bug_intent_en?: string;
    root_cause_tr?: string;
    fix_label?: string;
    /** Fix-öncesi git checkpoint (değişen-dosya tespiti; yoksa fail-open). */
    checkpoint_ref?: string;
    /** Bayat-marker koruması: farklı iterasyonda tüketilmesin. */
    created_iter: number;
  };
  /**
   * Toplam UI tweak iterasyon sayısı; Phase 6 başarıyla tamamlandığında
   * sıfırlanır. MAX_UI_TWEAKS (5) aşıldığında force-complete Phase 7'e geçer.
   */
  ui_tweak_count?: number;
  /**
   * Phase 0 (Debug Triage) state machine. v15.7 (2026-05-26) sonrası sadece
   * D1 (investigate) + D2_WAITING (kullanıcı plan seçimi bekleniyor) var.
   * D3 (codegen fix) kaldırıldı — kullanıcı plan seçince orkestratör Faz 5'ten
   * itibaren pipeline tetikler (pending_ui_tweak + advanceToNextPhase(4)).
   * Phase 0 success/abort'ta `undefined` set edilir.
   *
   * `D3_RUNNING` variant geriye-uyumluluk için tutulur (eski state.json
   * dosyalarında olabilir); yeni kod asla set etmez.
   */
  pending_diagnostic?:
    | {
        phase: "D2_WAITING";
        askq_id: string;
        rootCauseTR: string;
        /**
         * Kullanıcının ORİJİNAL bug şikayeti (gözlenen semptom, TR) — gerçek-app doğrulama kapısının repro
         * hedefi. rootCauseTR teknik teşhistir ("fonksiyon X tarih aralığını yanlış karşılaştırıyor");
         * bug_report_tr kullanıcının gördüğüdür ("profil aramasında sonuç gelmiyor") → E2E'nin reprodükleyeceği
         * senaryo BUDUR. Eski state.json'da olmayabilir → tüketen taraf rootCauseTR'ye düşer (geriye-uyumlu).
         */
        bug_report_tr?: string;
        /**
         * Bu teşhis error-analysis akışından mı geldi (bir gate FAİLİNİ düzeltmek için, priorAnalysis ile) yoksa
         * kullanıcının doğrudan bug bildiriminden mi. Error-analysis'te bug_report_tr sentetik "Phase N failed…"
         * metnidir (repro senaryosu YOK) → gerçek-app doğrulama kapısı bu fix'lerde KURULMAZ (gate zaten yeniden
         * koşup doğrular; anlamsız repro hedefiyle iş gereksiz bloklanmasın). MAHKEME v2 HIGH regresyon fix'i.
         */
        from_error_analysis?: boolean;
        /**
         * Error-analysis akışında düşen fazın numarası (2026-11-28, koşu 33). Faz 5 düşüşünün düzeltmesi D1'in kapsam
         * etiketinden bağımsız olarak Faz 5'ten yeniden koşar (kapı: CSP taraması, kurulum, uygulamanın açılması).
         */
        from_failed_phase?: number;
        /** Prompt 265: soru kullanıcıya ait (ajan teşhisten emin değil) — açılışta yeniden sorulurken de `protected` kalır,
         *  otomatik onay cevaplamaz. Eski state.json'da yok → bugünkü gibi korumasız. */
        user_only?: boolean;
        options: Array<{
          label: string;
          description: string;
          planSummary: string;
          /**
           * D1 ana ajan tarafından plan_kind tool field'ı üzerinden set edilir.
           * Eski state.json'larda olmayabilir; runtime'da kullanılırken
           * `?? "full-stack"` defansif default uygulanır. v15.7 (2026-05-27)
           * öncesi regex'le post-hoc classify ediliyordu.
           */
          planKind?:
            | "ui-only"
            | "backend-only"
            | "full-stack"
            | "new-iteration";
        }>;
        /**
         * D2 blast-radius — kök nedene dokunulursa etkilenen modüller.
         * Deterministik bağımlılık grafiğinden (fix/dep-graph) üretilir, model
         * üretmez. Grafik kurulamazsa (analyzer yok / dosya yok) undefined.
         */
        affected?: Array<{
          module: string;
          why: string;
          risk: "high" | "medium" | "low";
        }>;
        /**
         * 2026-06-09 (YZLLM: "hata çözümünü sorma, kendin çöz"): D1 ajanının önerdiği (otomatik
         * uygulanacak) seçeneğin label'ı. Set ise index.ts askq YERİNE doğrudan bu seçeneği
         * route eder. Eski state.json'larda yok → askq fallback (geriye uyumlu).
         */
        auto_selected_label?: string;
        ts: number;
      }
    | {
        phase: "D3_RUNNING";
        selectedLabel: string;
        planSummary: string;
        ts: number;
      };
}

export type AuditCaller = "mycl-orchestrator" | "mycl-bridge" | "user";

export interface AuditEvent {
  ts: number;
  phase: PhaseId;
  event: string;                      // "phase-N-complete", "tdd-test-write", ...
  caller: AuditCaller;
  detail?: string;
}

/**
 * ADR (Architecture Decision Record) — dayanıklı, append-only "neden" kaydı.
 * Yer: <project_root>/.mycl/decisions.jsonl (audit.log'un kardeşi). Karar veren
 * fazlar (Brief/Spec/DB) onay anında OTOMATİK yazar; bellek/agent bağımlılığı yok.
 * audit.log "ne oldu" (event) tutar; bu "neden öyle karar verildi" tutar.
 */
export interface DecisionRecord {
  ts: number;
  phase: PhaseId;
  iteration: number;                  // state.iteration_count ?? 1
  title: string;                      // brief/spec/schema başlığı
  context: string;                    // 1-2 cümle (scope / özet)
  alternatives_considered: string[];  // atlanan fazlar / out-of-scope / [] yoksa
  chosen: string;                     // verilen karar
  reason: string;                     // gerekçe (needed_optional_phases_reason / risk özeti / "")
}

/** Tek model için faz-içi token dökümü (CostRecord.model_usage değeri). */
export interface ModelTokenUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
}

/**
 * Per-faz token gözlemi — `.mycl/cost.jsonl` (append-only, audit/decisions kardeşi).
 * Faz tamamlanınca o fazın tüm turn'lerinin token toplamı yazılır. Maliyet
 * regresyonu (örn. Faz 0'ın 185k→90k optimizasyonu) bu kayıttan görünür.
 *
 * v15.14 (F1): TOKEN her zaman; `total_cost_usd` yalnız CLI/abonelik result'tan gelir
 * (API yolu USD vermez → undefined; uydurma $ yok). `model`/`model_usage` per-model
 * döküm için (recordTokenUsage akışından birikir). Tümü opsiyonel → JSONL additive,
 * eski kayıtlarda undefined (migration yok).
 */
export interface CostRecord {
  ts: number;
  phase: PhaseId;
  iteration: number;
  /** Fazın LLM süresi (ms) — YZLLM 2026-06-16 token çizelgesi. Eski kayıtlarda undefined. */
  duration_ms?: number;
  turns: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
  /** Gerçek $ — yalnız CLI result'tan; API/eksikse undefined (token-only gösterilir). */
  total_cost_usd?: number;
  /** Bu fazda en çok token üreten (birincil) model — kısa gösterim için. */
  model?: string;
  /** Per-model token dökümü (faz birden çok model kullanabilir). */
  model_usage?: Record<string, ModelTokenUsage>;
}

// Saf gate fonksiyonu — yan etki yok, sadece karar.
export type GateResult = "complete" | "incomplete" | "fail";
export type GateFunction = (state: State, audit: AuditEvent[]) => GateResult;

// Mechanical runner — yan etkili, exec yapar, audit event ÖNERİR (yazmaz).
export interface MechResult {
  success: boolean;
  audit_event: string;
  detail?: string;
}
export type MechanicalRunner = (state: State) => Promise<MechResult>;

// Translator yönü.
export type TranslationDir = "tr-to-en" | "en-to-tr";

// Faz durumu — UI faz indicator için.
// "idle" (YZLLM 2026-07-22): faz tamamlanmadı AMA iş de beklemiyor (açılışta boşta) → nötr render (mavi/yeşil değil).
// Açılış tutarsızlığı fix'i: boot'ta koşulsuz "running" yerine open-status'un idle/aktif kararıyla aynı statü yayılır.
export type PhaseStatus = "running" | "waiting" | "complete" | "error" | "idle";

// Orchestrator IPC mesajları (Tauri ↔ Node).
export interface IncomingMessage {
  kind: string;
  data?: unknown;
}

export interface OutgoingEvent {
  kind: string;
  data?: unknown;
}

/** Prompt 178: Faz 3 etki analizinin bir maddesi (var olan ölçüt, ajanın hükmü). */
export interface Phase3ImpactItem {
  /** Harita kimliği (E1…En; yalnız bu Faz 3 çağrısına özel). */
  id: string;
  effect: "breaks" | "changes" | "at_risk";
  /** Kullanıcı bu değişikliği isteğinde açıkça istedi mi. */
  requested: boolean;
  why: string;
  /** Var olan ölçütün metni (önceki spec'teki hâli). */
  statement: string;
  /** Önceki ölçütün imzası (`normalizeBehaviorSig`; Faz 8 kapısıyla eşleşme). */
  sig: string;
  unit?: string;
  /**
   * Prompt 287: ölçütün yazıldığı önceki istekler (iter-spec etiketi ve AC kimliği). Bu isteğin istediği ya da kullanıcının kabul
   * ettiği değişiklikte o isteğin MyCL imzalı doğrulama testindeki aynı AC bloğu şartname onayıyla güncellenir ya da silinir.
   */
  sources?: Array<{ label: string; ac: string }>;
}

/** Prompt 178: Faz 3 etki analizi (bkz. `State.phase3_impact`). */
export interface Phase3Impact {
  iteration_started_at?: number;
  /** "none": var olan davranış haritası yok (ilk istek) ya da hesaplanamadı — `map_note` nedeni söyler; soru açılmaz. */
  map: "ok" | "none";
  map_note?: string;
  touched_units: string[];
  affected: Phase3ImpactItem[];
  /** null: bağımlılar hesaplanamadı (bağımlılık grafiği kurulamadı). */
  indirect_units: string[] | null;
  old_tests: string[] | null;
  escalate: boolean;
  awaiting_decision?: boolean;
  decision?: "continue" | "revise" | "cancel";
  /** Prompt 162: dokunulan var olan birimlerin dosyaları (haritadan; `new:` birimin dosyası yok). Yalnız harita varken. */
  touched_files?: string[];
  /** Prompt 162: iş paketi — etki denetim noktasında "Devam" ile kurulur (diskte olan dosyalar); Faz 5 ve Faz 8 ajanına gider. */
  work_packet?: WorkPacket;
}

/** Prompt 162: Faz 3 etki analizinden kod yazan ajana giden dosya listesi (ölçülür, yazmayı engellemez). */
export interface WorkPacket {
  files: string[];
  /** null: bağımlılık grafiği kurulamadı (hesaplanamadı; boş liste değil). */
  old_tests: string[] | null;
  indirect_units: string[] | null;
}
