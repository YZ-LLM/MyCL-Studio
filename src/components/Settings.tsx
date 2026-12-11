// Settings — ayarlar paneli. Tab'lar: Modeller, API Keys, Özellikler, Hakkında.

import { useEscapeToClose } from "../hooks/useDismissable";
import { useEffect, useMemo, useState } from "react";
import { t as i18nT } from "../i18n";
import type {
  ModelInfo,
  AgentBackend,
  AgentBackends,
  ModelTiers,
  DesignWorkflowMode,
  TierEffortMap,
  TierUltracodeMap,
} from "../types/events";
import { isAutoUpdateOnBootEnabled } from "./UpdateButton";
import { Phase8WriterSettings, type OllamaModelsState } from "./Phase8WriterSettings";
import type { HeatGuardStatus, Phase8WriterConfig } from "../types/events";

/**
 * Hakkında tab'ında auto-update toggle — localStorage flag (L8).
 * Default true; user kapatabilir.
 */
function AutoUpdateToggle() {
  const [enabled, setEnabled] = useState(isAutoUpdateOnBootEnabled());
  const onToggle = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.checked;
    setEnabled(v);
    try {
      localStorage.setItem("mycl.auto_update_on_boot", v ? "true" : "false");
    } catch {
      // localStorage erişimi başarısızsa sessizce yut
    }
  };
  return (
    <p style={{ marginTop: 12 }}>
      <label style={{ display: "inline-flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
        <input type="checkbox" checked={enabled} onChange={onToggle} />
        <span>Açılışta otomatik güncelle</span>
      </label>
      <span style={{ display: "block", fontSize: 10, color: "var(--fg-dim)", marginTop: 4 }}>
        Kaynak değiştiğinde uygulama açılırken 1.5 sn sonra rebuild + restart başlar.
        Kapatırsan sağ üst ↻ butonuyla manuel yaparsın.
      </span>
    </p>
  );
}

type Tab = "models" | "api_keys" | "features" | "about";

interface ModelsList {
  models: ModelInfo[];
  fetched_at: number;
  loading: boolean;
}

interface Props {
  open: boolean;
  initialTab?: Tab;
  /** Settings ekranı zorla açıldıysa (model selection missing gibi) kapatılamasın. */
  forceModelSetup?: boolean;
  currentSelected: { translator?: string; main?: string; orchestrator?: string } | null;
  modelsTranslator: ModelsList;
  modelsMain: ModelsList;
  onFetchModels: (which: "translator" | "main", force: boolean) => void;
  onSaveModels: (
    translator: string,
    main: string,
    orchestrator?: string,
    effort?: string,
    backends?: AgentBackends,
    modelTiers?: ModelTiers,
    designWorkflow?: DesignWorkflowMode,
    agentTeamsOptIn?: boolean,
    cacheTtl?: "5m" | "1h",
    opts?: {
      planModel?: string;
      /** Prompt 213: sınıf başına efor; boş metin o sınıfı temizler. */
      tierEffort?: TierEffortMap;
      /** Prompt 219: sınıf başına ultracode anahtarı; false o sınıfı kapatır. */
      tierUltracode?: TierUltracodeMap;
    },
  ) => void;
  /** v15.8: rol başına backend (api/cli) mevcut değerleri — seçiciler için. */
  currentBackends?: AgentBackends;
  onSaveApiKeys: (
    translator: string,
    main: string,
    orchestrator?: string,
  ) => void;
  onClose: () => void;
  savingModels: boolean;
  savingKeys: boolean;
  errorDetail?: string;
  /** v15.7 (2026-05-25): Feature flags */
  features?: {
    playwright_enabled: boolean;
    over_engineering_control?: boolean;
    advisor_enabled?: boolean;
    parallel_task_batching?: boolean;
    turkish?: boolean;
  };
  onSaveFeatures?: (features: {
    playwright_enabled?: boolean;
    over_engineering_control?: boolean;
    advisor_enabled?: boolean;
    parallel_task_batching?: boolean;
    turkish?: boolean;
  }) => void;
  /** Bağlam sadeleştirme doktoru: enjekte-bağlamı ölç + kesim öner (non-destructive; chat + .mycl raporu). */
  onRunContextTrim?: () => void;
  /** Prompt 233: Faz 8 kod yazarı ayarı ve Ollama'nın model listesi. */
  phase8Writer?: Phase8WriterConfig | null;
  /** Prompt 234: ısı bekçisinin durumu (yalnız yerel yazar seçiliyken gelir). */
  heatGuard?: HeatGuardStatus | null;
  ollamaModels?: OllamaModelsState | null;
  onSavePhase8Writer?: (writer: Phase8WriterConfig) => void;
  onListOllamaModels?: (url: string) => void;
  /** v15.8 (2026-05-30): Main model efor seçimi (CLI backend için). */
  effort?: string;
  /** v15.13 (auto-model): mevcut iş-seviyesi model katmanları (seçiciler için). */
  currentModelTiers?: ModelTiers;
  /** Plan modunda planı yazan model (boş = varsayılan). */
  currentPlanModel?: string;
  /** Prompt 213: mevcut sınıf başına efor (güçlü, dengeli; boş = genel efor). */
  currentTierEffort?: TierEffortMap;
  /** Prompt 219: mevcut sınıf başına ultracode anahtarı (yalnız açık sınıflar). */
  currentTierUltracode?: TierUltracodeMap;
  /** v15.13: mevcut çok-ajanlı tasarım fan-out kapsamı. */
  currentDesignWorkflow?: DesignWorkflowMode;
  /** v15.13: mevcut Agent Teams müzakere opt-in. */
  currentAgentTeamsOptIn?: boolean;
  /** v15.14 (F2): mevcut prompt cache ömrü (5m/1h). */
  currentCacheTtl?: "5m" | "1h";
}

function ModelDropdown({
  label,
  selected,
  models,
  loading,
  onChange,
  onRefresh,
}: {
  label: string;
  selected: string | undefined;
  models: ModelInfo[];
  loading: boolean;
  onChange: (id: string) => void;
  onRefresh: () => void;
}) {
  // YZLLM 2026-06-16 ("merdiven kullanmıcaz"): model seçimi artık kullanıcıya AÇIK — picker kilidi kaldırıldı.
  // İş-türü hangi tier'ı kullanacağına karar verir (TASK_RELEVANCE), tier'ın modeli buradan seçilir (config kral).
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <span
        style={{
          fontSize: 11,
          color: "var(--fg-dim)",
          textTransform: "uppercase",
          letterSpacing: "0.08em",
        }}
      >
        {label}
      </span>
      <div style={{ display: "flex", gap: 6 }}>
        <select
          value={selected ?? ""}
          onChange={(e) => onChange(e.target.value)}
          disabled={loading}
          style={{ flex: 1, fontFamily: "var(--font-mono)", fontSize: 12 }}
        >
          {!selected && <option value="">— seçin —</option>}
          <optgroup label="Claude (Anthropic)">
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.display_name} ({m.id})
              </option>
            ))}
          </optgroup>
        </select>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          style={{ fontSize: 11 }}
          title="Modelleri yeniden çek"
        >
          {loading ? "..." : "↻"}
        </button>
      </div>
      <span style={{ fontSize: 10, color: "var(--fg-dim)" }}>
        {loading
          ? "Modeller yükleniyor..."
          : models.length === 0
            ? "Liste boş — 'Yenile' butonuna basın"
            : `${models.length} model · en yeni başta`}
      </span>
    </div>
  );
}

/**
 * 2026-06-11 (YZLLM): "tırmanılan ayarı göster orada" — escalation merdiveninde her iş-alanının (domain) o anki
 * model+efor basamağı read-only listelenir. Veri yoksa açıklayıcı not.
 */

export function Settings({
  open,
  initialTab = "models",
  forceModelSetup,
  currentSelected,
  modelsTranslator,
  modelsMain,
  onFetchModels,
  onSaveModels,
  onSaveApiKeys,
  onClose,
  savingModels,
  savingKeys,
  errorDetail,
  features,
  onSaveFeatures,
  onRunContextTrim,
  phase8Writer,
  heatGuard,
  ollamaModels,
  onSavePhase8Writer,
  onListOllamaModels,
  effort,
  currentModelTiers,
  currentPlanModel,
  currentTierEffort,
  currentTierUltracode,
  currentBackends,
  currentDesignWorkflow,
  currentAgentTeamsOptIn,
  currentCacheTtl,
}: Props) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [translatorSel, setTranslatorSel] = useState<string>(
    currentSelected?.translator ?? "",
  );
  const [mainSel, setMainSel] = useState<string>(currentSelected?.main ?? "");
  // v15.5 Orkestrator agent — opsiyonel; boş bırakılırsa main model fallback.
  const [orchestratorSel, setOrchestratorSel] = useState<string>(
    currentSelected?.orchestrator ?? "",
  );
  // v15.8 (2026-05-30): Main model efor seçimi (CLI backend için).
  const [effortSel, setEffortSel] = useState<string>(effort ?? "max");
  // YZLLM 2026-06-12: "her zaman auto olsun." Default hepsi "auto" (sistem ulaşabildiğini çalıştırır;
  // CLI ile başlar, limit dolunca API'ye geçer). Kullanıcı yine de API/CLI'ye sabitleyebilir.
  const DEFAULT_BACKENDS: AgentBackends = {
    orchestrator: "auto",
    translator: "auto",
    main: "auto",
  };
  // Rol-başına Sağlayıcı combobox'ı: Otomatik/Claude API/Claude Abonelik (z.ai 2026-07-16'da kaldırıldı).
  const [backends, setBackends] = useState<AgentBackends>(currentBackends ?? DEFAULT_BACKENDS);
  const setBackend = (role: keyof AgentBackends, v: AgentBackend) =>
    setBackends((prev) => ({ ...prev, [role]: v }));
  // v15.13 (auto-model + çok-ajanlı tasarım): iş-seviyesi model katmanları + tasarım flag'leri.
  const [modelTiersSel, setModelTiersSel] = useState<ModelTiers>(currentModelTiers ?? {});
  const [planModelSel, setPlanModelSel] = useState<string>(currentPlanModel ?? "");
  const setTier = (tier: keyof ModelTiers, v: string) =>
    setModelTiersSel((prev) => ({ ...prev, [tier]: v || undefined }));
  // Prompt 213: sınıf başına efor (yalnız güçlü ve dengeli); "" = genel efor.
  const [tierEffortSel, setTierEffortSel] = useState<TierEffortMap>(currentTierEffort ?? {});
  const setTierEffort = (tier: keyof TierEffortMap, v: string) =>
    setTierEffortSel((prev) => ({ ...prev, [tier]: v || undefined }));
  // Prompt 219: sınıf başına ultracode anahtarı (varsayılan kapalı).
  const [tierUltracodeSel, setTierUltracodeSel] = useState<TierUltracodeMap>(currentTierUltracode ?? {});
  const setTierUltracode = (tier: keyof TierUltracodeMap, on: boolean) =>
    setTierUltracodeSel((prev) => ({ ...prev, [tier]: on || undefined }));
  // SABİT (YZLLM 2026-06-22): bu 2 ayar kullanıcı-değiştirilemez (config read-force ezer). Setter YOK +
  // interaktif kontroller UI'dan kaldırıldı; değer yalnız onSaveModels'a (no-op) geçer. Default'lar = sabit değer.
  const [designWorkflowSel] = useState<DesignWorkflowMode>(currentDesignWorkflow ?? "create-only");
  const [agentTeamsOptInSel] = useState<boolean>(currentAgentTeamsOptIn ?? false);
  // v15.14 (F2): prompt cache ömrü (5m/1h).
  const [cacheTtlSel, setCacheTtlSel] = useState<"5m" | "1h">(currentCacheTtl ?? "5m");

  // API Keys form state
  const [apiKeyTranslator, setApiKeyTranslator] = useState("");
  const [apiKeyMain, setApiKeyMain] = useState("");
  // v15.5 Orkestrator agent API key — opsiyonel; boş bırakılırsa main key
  // kullanılır (orchestratorApiKey), agent yine çalışır.
  const [apiKeyOrchestrator, setApiKeyOrchestrator] = useState("");
  const [showSecret, setShowSecret] = useState(false);

  // Modeller tabı ilk açılıştaysa auto-fetch.
  useEffect(() => {
    if (!open) return;
    if (tab === "models") {
      if (modelsTranslator.models.length === 0 && !modelsTranslator.loading) {
        onFetchModels("translator", false);
      }
      if (modelsMain.models.length === 0 && !modelsMain.loading) {
        onFetchModels("main", false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab]);

  // Current selected değişince form state'i güncelle.
  useEffect(() => {
    setTranslatorSel(currentSelected?.translator ?? "");
    setMainSel(currentSelected?.main ?? "");
    setOrchestratorSel(currentSelected?.orchestrator ?? "");
  }, [currentSelected]);
  // v15.8: efor prop'u değişince senkronize et.
  useEffect(() => {
    if (effort) setEffortSel(effort);
  }, [effort]);
  /**
   * Katman + plan modeli prop'ları geldiğinde form state'ini senkronize et (YZLLM 2026-08-04).
   *
   * Bu bileşen KOŞULSUZ render ediliyor (App.tsx `settingsView`), yani `useState` başlangıç değerleri
   * uygulama açılırken — `config_status` → `read_selected_models` → `selected_models` olayı GELMEDEN —
   * bir kez çalışıyor. Senkronizasyon olmadan seçiciler boş kalıyor ve kullanıcı Ayarlar'da başka bir
   * şeyi değiştirip kaydettiğinde bu alanlar BOŞ gönderiliyordu:
   *   · plan modeli → boş string = açık temizleme → kullanıcının seçtiği model SESSİZCE siliniyordu,
   *   · katmanlar  → boş nesne, merge'de "tanımlı" sayıldığı için mevcut katmanları EZİYORDU.
   * İkisi de sessiz veri kaybı. Mevcut `currentSelected` senkronizasyonunun aynı deseni.
   */
  useEffect(() => {
    if (currentModelTiers) setModelTiersSel(currentModelTiers);
  }, [currentModelTiers]);
  useEffect(() => {
    setPlanModelSel(currentPlanModel ?? "");
  }, [currentPlanModel]);
  // Prompt 213: aynı sessiz kayıp riski — olay gelmeden kaydedilen boş seçim kullanıcının sınıf eforunu silerdi.
  useEffect(() => {
    setTierEffortSel(currentTierEffort ?? {});
  }, [currentTierEffort]);
  // Prompt 219: aynı kural — olay gelmeden kaydedilen boş seçim kullanıcının açık anahtarını kapatmasın.
  useEffect(() => {
    setTierUltracodeSel(currentTierUltracode ?? {});
  }, [currentTierUltracode]);

  // Çevirmen modeli sabittir (aşağıda kilitli gösterilir) ve kullanıcı seçemez → kayıt için yalnız ana model gerekir;
  // boş çevirmen alanını orkestratör sabit modelle doldurur.
  const modelsValid = !!mainSel;
  // Kayıt bir PATCH (merge): en az bir alan doluysa kaydet aktif (kısmi güncelleme mümkün).
  // Yetkili merge-validasyon orkestratörde (hasUsableKeysAfterMerge); yetersizse görünür hata döner.
  const apiKeysValid = [apiKeyTranslator, apiKeyMain, apiKeyOrchestrator].some(
    (k) => k.trim().length > 0,
  );

  const overlayStyle = useMemo(
    () => ({
      position: "fixed" as const,
      inset: 0,
      background: "rgba(0,0,0,0.7)",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      zIndex: 1000,
    }),
    [],
  );

  // ESC ile kapat (forceModelSetup hariç) — 2026-07-18'de ortak hook'a taşındı (LIFO).
  useEscapeToClose(open, onClose, !forceModelSetup);

  if (!open) return null;

  return (
    <div style={overlayStyle} onClick={forceModelSetup ? undefined : onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        onClick={(e) => e.stopPropagation()}
        style={{
          background: "var(--bg-panel)",
          border: "1px solid var(--border)",
          borderRadius: 8,
          padding: 24,
          width: 560,
          maxWidth: "90vw",
          maxHeight: "85vh",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 16 }}>
          <h2 id="settings-title" style={{ margin: 0, fontSize: 18, color: "var(--fg-bright)" }}>
            {i18nT("settings.title")}
          </h2>
          {!forceModelSetup && (
            <button
              type="button"
              onClick={onClose}
              style={{
                marginLeft: "auto",
                fontSize: 12,
                background: "transparent",
                border: "1px solid var(--border)",
              }}
            >
              {i18nT("settings.close")}
            </button>
          )}
        </div>

        <div style={{ display: "flex", gap: 4, marginBottom: 16, borderBottom: "1px solid var(--border)" }}>
          {(["models", "api_keys", "features", "about"] as Tab[]).map((tabId) => (
            <button
              key={tabId}
              type="button"
              onClick={() => setTab(tabId)}
              style={{
                background: tab === tabId ? "var(--bg-elev)" : "transparent",
                borderBottom: tab === tabId ? "2px solid var(--accent)" : "2px solid transparent",
                border: "none",
                padding: "8px 14px",
                fontSize: 13,
                color: tab === tabId ? "var(--fg-bright)" : "var(--fg-dim)",
                cursor: "pointer",
              }}
            >
              {i18nT(`settings.tab.${tabId}`)}
            </button>
          ))}
        </div>

        <div style={{ overflowY: "auto", flex: 1 }}>
          {tab === "models" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <p style={{ fontSize: 12, color: "var(--fg-dim)", margin: 0 }}>
                Translator: Phase 1 (askq) + TR↔EN çeviri için kullanılır. Main: Phase 4/9
                (production, codegen) için kullanılır. Liste Anthropic API'den çekilir; API anahtarı
                yoksa MyCL'in yerleşik model kataloğu gösterilir.
              </p>
              <div>
                {/* YZLLM 2026-06-11: Translator modeli değiştirilemez. Prompt 214: dengeli sınıfın modeli (iş tablosunun
                    çeviri satırı; teknik token'lar verbatim geçer). Backend (API/Abonelik) seçilebilir. */}
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <span style={{ fontSize: 11, color: "var(--fg-dim)", textTransform: "uppercase", letterSpacing: "0.08em" }}>
                    Translator Modeli
                  </span>
                  <div
                    style={{
                      fontSize: 12,
                      color: "var(--fg-dim)",
                      padding: "7px 9px",
                      border: "1px solid var(--fg-dim)",
                      borderRadius: 4,
                      opacity: 0.7,
                      fontFamily: "var(--font-mono)",
                    }}
                    title="Çeviri dengeli sınıfın modeliyle yapılır. Değiştirilemez."
                  >
                    🔒 Sabit — dengeli sınıfın modeli (otomatik, değiştirilemez)
                  </div>
                </div>
              </div>
              {/* Rol-başına SAĞLAYICI combobox'ı.
                  Otomatik = claude CLI↔API yönetir. */}
              <div style={{ marginTop: 4, paddingTop: 8, borderTop: "1px solid var(--border)" }}>
                <span style={{ fontSize: 11, color: "var(--fg-dim)", textTransform: "uppercase", letterSpacing: "0.06em", display: "block", marginBottom: 6 }}>
                  Sağlayıcı (rol-başına)
                </span>
                {(["translator", "main", "orchestrator"] as const).map((role) => (
                  <div key={role} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 5 }}>
                    <span style={{ fontSize: 11, width: 96, color: "var(--fg-dim)", textTransform: "capitalize" }}>
                      {role === "orchestrator" ? "Orkestratör" : role === "translator" ? "Translator" : "Main"}
                    </span>
                    <select
                      value={backends[role]}
                      onChange={(e) => setBackend(role, e.target.value as AgentBackend)}
                      style={{ flex: 1, fontSize: 12 }}
                    >
                      <option value="auto">Otomatik (Claude CLI↔API · önerilen)</option>
                      <option value="api">Claude API</option>
                      <option value="cli">Claude Abonelik</option>
                    </select>
                  </div>
                ))}
                <p style={{ fontSize: 10, color: "var(--fg-dim)", margin: "2px 0 0" }}>
                  Default Otomatik: abonelik (CLI) ile başlar, limit dolunca API'ye geçer, limit açılınca CLI'ye döner.
                  API anahtarı yoksa API'ye geçilmez: MyCL bekler ve limit açılınca kaldığı yerden devam eder.
                </p>
              </div>
              {/* YZLLM 2026-06-16 ("merdiven kullanmıcaz"): Main + Orkestrator model seçimi AÇIK (kilit kaldırıldı).
                  Model iş-türüne göre seçilen tier'dan çözülür (config kral); kullanıcı tier modellerini buradan belirler. */}
              <div>
                <ModelDropdown
                  label="Main Modeli"
                  selected={mainSel}
                  models={modelsMain.models}
                  loading={modelsMain.loading}
                  onChange={setMainSel}
                  onRefresh={() => onFetchModels("main", true)}
                />
              </div>
              <div>
                <ModelDropdown
                  label="Orkestrator Ajan Model"
                  selected={orchestratorSel || undefined}
                  models={modelsMain.models}
                  loading={modelsMain.loading}
                  onChange={setOrchestratorSel}
                  onRefresh={() => onFetchModels("main", true)}
                />
              </div>
              <p style={{ fontSize: 10, color: "var(--fg-dim)", margin: 0 }}>
                Orkestratör ajanının KARAR modeli her zaman en güçlü katmandan
                (strong tier) gelir — bu seçim onu değiştirmez. Buradaki model
                yardımcı orkestratör işlerinde kullanılır (modül stoğu, yaşayan
                dökümantasyon, kalite denetimi, spec tazeleme); boş bırakırsan
                main model kullanılır.
                <br />
                <strong>Backend</strong>: API = Anthropic (çağrı başına faturalı);
                Claude Code Aboneliği = `claude` CLI ile çalışır, API faturası yok
                (abonelik kullanılır). Her ajan ayrı ayarlanır.
              </p>
              {/* v15.8 (2026-05-30): Main model efor seçimi — Claude Code CLI
                  backend aktifse `--effort` olarak kullanılır. */}
              <div style={{ marginTop: 4 }}>
                <label
                  style={{
                    fontSize: 11,
                    textTransform: "uppercase",
                    letterSpacing: "0.06em",
                    color: "var(--fg-dim)",
                    display: "block",
                    marginBottom: 4,
                  }}
                >
                  Main Model Eforu (CLI aktifse)
                </label>
                <select
                  value={effortSel}
                  onChange={(e) => setEffortSel(e.target.value)}
                  style={{ width: "100%" }}
                >
                  {(["low", "medium", "high", "xhigh", "max", "ultracode"] as const).map((lvl) => (
                    <option key={lvl} value={lvl}>
                      {lvl}
                    </option>
                  ))}
                </select>
                <p style={{ fontSize: 10, color: "var(--fg-dim)", margin: "4px 0 0" }}>
                  Sadece Main backend "Claude Code Aboneliği" seçiliyken etkili.
                  Yüksek efor = daha derin akıl yürütme, daha çok token.
                  <strong> ultracode</strong> = dinamik iş akışları; efor seviyesi değil, ayrı bir Claude Code ayarı.
                  Burada seçilirse bütün abonelik çağrılarına gider ve efor bayrağı verilmez; modelin xhigh eforu
                  desteklemesi gerekir. Sınıf başına ultracode için aşağıdaki kutuları kullan.
                  Aşağıda strong ya da balanced için efor seçilirse, o sınıfın modeliyle koşan işlerde bu efor
                  yerine o sınıfın eforu geçerli olur.
                </p>
              </div>
              {/* Çok-ajanlı tasarım ayarları SABİTLENDİ (YZLLM 2026-06-22) — UI'dan kaldırıldı. Bu div
                  iş-seviyesi model katmanlarını da sarar (aşağıda korunur). */}
              <div style={{ marginTop: 8, paddingTop: 8, borderTop: "1px solid var(--border)" }}>
                <p style={{ fontSize: 10, color: "var(--fg-dim)", margin: "0 0 8px" }}>
                  ℹ️ Çok-ajanlı tasarım sabitlendi: tasarım paneli <strong>create-only</strong> (yeni proje +
                  kompleks işler) · Agent Teams kapalı.
                </p>
                <p
                  style={{
                    fontSize: 11,
                    textTransform: "uppercase",
                    letterSpacing: "0.06em",
                    color: "var(--fg-dim)",
                    margin: "8px 0 4px",
                  }}
                >
                  İş-seviyesi modelleri (boş = main)
                </p>
                {/* Prompt 214: iş sınıfı yalnız strong ve balanced (MyCL hiçbir işi düşük modelle koşturmaz). */}
                {(["strong", "balanced"] as const).map((tier) => (
                  <div key={tier} style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
                    <span style={{ fontSize: 11, width: 72, color: "var(--fg-dim)" }}>{tier}</span>
                    <select
                      value={modelTiersSel[tier] ?? ""}
                      onChange={(e) => setTier(tier, e.target.value)}
                      style={{ flex: 1 }}
                    >
                      <option value="">(main)</option>
                      <optgroup label="Claude (Anthropic)">
                        {modelsMain.models.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.display_name || m.id}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                    {/* Prompt 213: sınıf başına efor. */}
                    <select
                      value={tierEffortSel[tier] ?? ""}
                      onChange={(e) => setTierEffort(tier, e.target.value)}
                      style={{ width: 110 }}
                      title={`${tier} sınıfının modeliyle koşan işlerin eforu`}
                      data-testid={`settings-tier-effort-${tier}`}
                    >
                      <option value="">(genel efor)</option>
                      {(["low", "medium", "high", "xhigh", "max"] as const).map((lvl) => (
                        <option key={lvl} value={lvl}>
                          {lvl}
                        </option>
                      ))}
                    </select>
                    {/* Prompt 219: sınıf başına ultracode anahtarı (yalnız abonelik; efor aynen kalır). */}
                    <label
                      style={{ fontSize: 11, display: "flex", alignItems: "center", gap: 3, color: "var(--fg-dim)" }}
                      title={`${tier} sınıfının modeliyle koşan uygun abonelik çağrılarına ultracode; efor aynen kalır`}
                    >
                      <input
                        type="checkbox"
                        checked={tierUltracodeSel[tier] === true}
                        onChange={(e) => setTierUltracode(tier, e.target.checked)}
                        data-testid={`settings-tier-ultracode-${tier}`}
                      />
                      ultracode
                    </label>
                  </div>
                ))}
                <p style={{ fontSize: 10, color: "var(--fg-dim)", margin: "2px 0 0" }}>
                  ultracode kutusu yalnız abonelikte geçerlidir ve eforu değiştirmez. Bugün yalnız Faz 3, Faz 4 ve
                  Faz 7 ajanına verilir; öteki çağrılara neden verilmediği sohbete bir kez yazılır.
                </p>
                <p style={{ fontSize: 10, color: "var(--fg-dim)", margin: "2px 0 0" }}>
                  Fan-out rolleri işe göre OTOMATİK dağıtılır: architect/synthesizer/verifier→strong,
                  ux/security/data→balanced.
                </p>
                <p
                  style={{
                    fontSize: 11,
                    textTransform: "uppercase",
                    letterSpacing: "0.06em",
                    color: "var(--fg-dim)",
                    margin: "8px 0 4px",
                  }}
                >
                  Plan modeli
                </p>
                <select
                  value={planModelSel}
                  onChange={(e) => setPlanModelSel(e.target.value)}
                  style={{ width: "100%" }}
                  data-testid="settings-plan-model"
                >
                  <option value="">— varsayılan —</option>
                  <optgroup label="Claude (Anthropic)">
                    {modelsMain.models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.display_name || m.id}
                      </option>
                    ))}
                  </optgroup>
                </select>
                <p style={{ fontSize: 10, color: "var(--fg-dim)", margin: "4px 0 0" }}>
                  🗺️ Plan modunda planı bu model yazar. Boş bırakırsan bugünkü davranış sürer (dengeli
                  katman). Onaylanan planı UYGULAYAN fazlar bundan etkilenmez — onlar her zamanki gibi
                  iş türlerinin katmanını kullanır.
                </p>
                <p
                  style={{
                    fontSize: 11,
                    textTransform: "uppercase",
                    letterSpacing: "0.06em",
                    color: "var(--fg-dim)",
                    margin: "8px 0 4px",
                  }}
                >
                  Prompt cache ömrü
                </p>
                <select
                  value={cacheTtlSel}
                  onChange={(e) => setCacheTtlSel(e.target.value as "5m" | "1h")}
                  style={{ width: "100%" }}
                >
                  <option value="5m">5 dakika (varsayılan)</option>
                  <option value="1h">1 saat (uzun koşularda maliyet ↓)</option>
                </select>
                <p style={{ fontSize: 10, color: "var(--fg-dim)", margin: "4px 0 0" }}>
                  1 saat: tekrar eden istem önekleri daha uzun cache'te kalır (cache-write 2x, cache-read 0.1x).
                </p>
              </div>
              <button
                type="button"
                className="primary"
                disabled={!modelsValid || savingModels}
                onClick={() =>
                  onSaveModels(
                    translatorSel,
                    mainSel,
                    orchestratorSel.trim() || undefined,
                    effortSel,
                    backends,
                    modelTiersSel,
                    designWorkflowSel,
                    agentTeamsOptInSel,
                    cacheTtlSel,
                    {
                      planModel: planModelSel,
                      // Boş metin BİLEREK gider: "(genel efor)" o sınıfı temizler.
                      tierEffort: { strong: tierEffortSel.strong ?? "", balanced: tierEffortSel.balanced ?? "" },
                      // Prompt 219: false BİLEREK gider — boş kutu o sınıfın ultracode'unu kapatır.
                      tierUltracode: {
                        strong: tierUltracodeSel.strong === true,
                        balanced: tierUltracodeSel.balanced === true,
                      },
                    },
                  )
                }
              >
                {savingModels ? "Kaydediliyor..." : "Modelleri Kaydet"}
              </button>
              {errorDetail && (
                <p style={{ fontSize: 12, color: "var(--error)", margin: 0 }}>
                  {errorDetail}
                </p>
              )}
            </div>
          )}

          {tab === "api_keys" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <p style={{ fontSize: 12, color: "var(--fg-dim)", margin: 0 }}>
                API anahtarı zorunlu değildir: anahtar yoksa bütün roller Claude Code aboneliğiyle
                (<strong>claude</strong> komutu) çalışır. Anahtar girilirse çevirmen ve ana anahtarın ikisi
                de gerekir; <strong>secrets.json</strong> dosyasına chmod 600 olarak kaydedilir.
              </p>
              <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <span style={{ fontSize: 11, color: "var(--fg-dim)", textTransform: "uppercase" }}>
                  Translator API Key
                </span>
                <input
                  type={showSecret ? "text" : "password"}
                  placeholder="sk-ant-..."
                  value={apiKeyTranslator}
                  onChange={(e) => setApiKeyTranslator(e.target.value)}
                  style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}
                />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <span style={{ fontSize: 11, color: "var(--fg-dim)", textTransform: "uppercase" }}>
                  Main API Key
                </span>
                <input
                  type={showSecret ? "text" : "password"}
                  placeholder="sk-ant-..."
                  value={apiKeyMain}
                  onChange={(e) => setApiKeyMain(e.target.value)}
                  style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}
                />
              </label>
              {/* v15.5 Orkestrator Agent API Key — opsiyonel. Boş bırakılırsa
                  main key kullanılır, agent yine çalışır. */}
              <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <span style={{ fontSize: 11, color: "var(--fg-dim)", textTransform: "uppercase" }}>
                  Orkestrator Ajan API Key (opsiyonel)
                </span>
                <input
                  type={showSecret ? "text" : "password"}
                  placeholder="sk-ant-... (boş bırak → main key kullanılır, agent yine çalışır)"
                  value={apiKeyOrchestrator}
                  onChange={(e) => setApiKeyOrchestrator(e.target.value)}
                  style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}
                />
                <span style={{ fontSize: 10, color: "var(--fg-dim)" }}>
                  Ayarlanırsa agent her mesajı main model ile yorumlar — daha
                  akıllı niyet anlama, askq atlama, Phase 6'da "onayla" direkt
                  approve. Latency +3-6sn her mesaj için.
                </span>
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--fg-dim)" }}>
                <input
                  type="checkbox"
                  checked={showSecret}
                  onChange={(e) => setShowSecret(e.target.checked)}
                />
                Key'leri göster
              </label>
              <button
                type="button"
                className="primary"
                disabled={!apiKeysValid || savingKeys}
                onClick={() =>
                  onSaveApiKeys(
                    apiKeyTranslator.trim(),
                    apiKeyMain.trim(),
                    apiKeyOrchestrator.trim() || undefined,
                  )
                }
              >
                {savingKeys ? "Kaydediliyor..." : "API Key'leri Kaydet"}
              </button>
              <p style={{ fontSize: 11, color: "var(--fg-dim)", margin: 0 }}>
                Key'leri <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener noreferrer" style={{ color: "var(--accent)" }}>console.anthropic.com</a>'dan alabilirsiniz.
              </p>
            </div>
          )}

          {tab === "features" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <p style={{ fontSize: 12, color: "var(--fg-dim)", margin: 0 }}>
                Pipeline özellikleri açıp kapatabilirsin. Kapalı özellikler
                ilgili fazlarda atlanır.
              </p>
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: 12,
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={features?.turkish ?? true}
                  onChange={(e) => onSaveFeatures?.({ turkish: e.target.checked })}
                  style={{ width: 18, height: 18 }}
                  data-testid="settings-turkish"
                />
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 13, color: "var(--fg-bright)" }}>🇹🇷 Türkçe</div>
                  <div style={{ fontSize: 11, color: "var(--fg-dim)", marginTop: 2 }}>
                    Açıkken çevirmen atlanır, MyCL modellerle Türkçe konuşur. Kapalı: modeller İngilizce çalışır,
                    araya çevirmen girer.
                  </div>
                </div>
              </label>
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: 12,
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={features?.playwright_enabled ?? true}
                  onChange={(e) =>
                    onSaveFeatures?.({ playwright_enabled: e.target.checked })
                  }
                  style={{ width: 18, height: 18 }}
                />
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 13, color: "var(--fg-bright)" }}>
                    🎭 Playwright (E2E Testler)
                  </div>
                  <div
                    style={{
                      fontSize: 11,
                      color: "var(--fg-dim)",
                      marginTop: 2,
                    }}
                  >
                    Açık: Faz 16 E2E testleri Playwright ile çalışır, Faz 5
                    codegen `@playwright/test` install eder. Kapalı: Faz 16
                    atlanır, install yapılmaz.
                  </div>
                </div>
              </label>

              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: 12,
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={features?.over_engineering_control ?? false}
                  onChange={(e) =>
                    onSaveFeatures?.({ over_engineering_control: e.target.checked })
                  }
                  style={{ width: 18, height: 18 }}
                />
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 13, color: "var(--fg-bright)" }}>
                    🧮 Over Engineering Kontrolü
                  </div>
                  <div
                    style={{
                      fontSize: 11,
                      color: "var(--fg-dim)",
                      marginTop: 2,
                    }}
                  >
                    Açık: kod-yazan fazlar (Faz 5/8) işe başlamadan önce sessizce
                    “gerçekten ne gerekiyor?” diye düşünür; gereksiz mühendisliği
                    (gold-plating, erken soyutlama, istenmeyen özellik) atlar.
                    Gerekli işi, testleri veya güvenliği ASLA kesmez. Kapalı:
                    davranış değişmez.
                  </div>
                </div>
              </label>

              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: 12,
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={features?.parallel_task_batching ?? false}
                  onChange={(e) =>
                    onSaveFeatures?.({ parallel_task_batching: e.target.checked })
                  }
                  style={{ width: 18, height: 18 }}
                />
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 13, color: "var(--fg-bright)" }}>
                    ⚡ İş parçaları ve paralel iş kümeleme
                  </div>
                  <div
                    style={{
                      fontSize: 11,
                      color: "var(--fg-dim)",
                      marginTop: 2,
                    }}
                  >
                    Açık: bir mesajdaki ve Faz 2 sonucundaki ayrı işler iş parçası olur
                    (parçalar Faz 7'ye kadar sırayla koşar; kapsamı ayrık parçaların
                    kodu sonra ayrı çalışma kopyalarında aynı anda yazılır). Ayrıca iş kuyruğunda
                    birbirinden bağımsız 2-3 iş beklerken kod
                    yazma kısımları ayrı çalışma kopyalarında AYNI ANDA yapılır,
                    birleştirme sonrası kalite fazları (risk incelemesi + tüm
                    mekanik kapılar + E2E) birleşik sonuçta koşar; UI incelemesi
                    (Faz 6) bu birleşik koşuda otomatik açılmaz — sonunda
                    çalıştırıp bakabilirsin. Bağımsızlık kanıtlanamazsa veya git
                    deposu temiz değilse görünür şekilde SIRALI akışa dönülür — iş
                    kaybolmaz. Kapalı: işler her zaman tek tek işlenir.
                  </div>
                </div>
              </label>

              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: 12,
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={features?.advisor_enabled ?? false}
                  onChange={(e) =>
                    onSaveFeatures?.({ advisor_enabled: e.target.checked })
                  }
                  style={{ width: 18, height: 18 }}
                />
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 13, color: "var(--fg-bright)" }}>
                    🧭 Advisor (danışman)
                  </div>
                  <div
                    style={{
                      fontSize: 11,
                      color: "var(--fg-dim)",
                      marginTop: 2,
                    }}
                  >
                    Açık: strong-altı CLI akıl-yürütme ajanları (tasarım fan-out
                    gibi) kritik karar anlarında güçlü (Opus) bir danışmana danışır
                    — model seviyesi düşmeden karar kalitesi artar (küçük ek
                    maliyet). Yalnız Claude Code aboneliği (CLI) + güncel `claude`
                    ile çalışır; API modunda ve mahkeme/müfettiş’te
                    (çapraz-aile bağımsızlığı korunur) uygulanmaz. Kapalı:
                    davranış değişmez.
                  </div>
                </div>
              </label>

              <Phase8WriterSettings
                value={phase8Writer ?? null}
                heatGuard={heatGuard ?? null}
                models={ollamaModels ?? null}
                onSave={(w) => onSavePhase8Writer?.(w)}
                onListModels={(url) => onListOllamaModels?.(url)}
              />

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: 12,
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                }}
              >
                <button
                  type="button"
                  onClick={() => onRunContextTrim?.()}
                  style={{
                    padding: "6px 12px",
                    borderRadius: 6,
                    border: "1px solid var(--border)",
                    background: "var(--bg-elevated)",
                    color: "var(--fg-bright)",
                    cursor: "pointer",
                    fontSize: 12,
                    whiteSpace: "nowrap",
                  }}
                >
                  🩺 Bağlamı sadeleştir
                </button>
                <div style={{ flex: 1, fontSize: 11, color: "var(--fg-dim)" }}>
                  Ajana her turda enjekte edilen bağlamı (sistem-prompt + yönergeler)
                  ölçer ve “koddan türetilebilir / tekrar eden” bölümler için kesim
                  ÖNERİR — hiçbir şey otomatik silinmez; öneri chat’e + bir rapor
                  dosyasına yazılır, kararı sen verirsin.
                </div>
              </div>

              {/* v15.8: Claude Code CLI backend artık Modeller sekmesinde rol
                  başına seçilir (her ajan için API / Claude Code Aboneliği).
                  Eski tek-checkbox kaldırıldı — main backend seçici devraldı. */}
              <p style={{ fontSize: 11, color: "var(--fg-dim)", margin: 0 }}>
                🤖 Backend seçimi (API / Claude Code Aboneliği) artık her ajan için
                ayrı ayrı <strong>Modeller</strong> sekmesinde yapılır.
              </p>
            </div>
          )}

          {tab === "about" && (
            <div style={{ fontSize: 12, color: "var(--fg-dim)", lineHeight: 1.7 }}>
              <p><strong style={{ color: "var(--fg-bright)" }}>MyCL Studio v14</strong> · 0.1.0-e1</p>
              <AutoUpdateToggle />
              <p style={{ marginTop: 12 }}>Log dosyaları:</p>
              <ul style={{ fontFamily: "var(--font-mono)", fontSize: 11, paddingLeft: 18 }}>
                <li>~/.mycl/trace.log (boot)</li>
                <li>&lt;project&gt;/.mycl/trace.log (per-proje)</li>
                <li>~/.mycl/tauri-stderr.log (Tauri Rust stderr)</li>
              </ul>
              <p>Ayarlar: ~/.mycl/config.json (chmod 600)</p>
              <p>Secrets: ~/.mycl/secrets.json (chmod 600)</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
