// Tauri ↔ orchestrator event tipleri.
//
// Orchestrator stdout'a NDJSON yazar; Tauri Rust her satırı parse edip
// `orchestrator-event` Tauri event'i olarak frontend'e emit eder.

export type PhaseId =
  | 0  // Debug Triage — standalone, pipeline'a girmez
  | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10
  | 11 | 12 | 13 | 14 | 15 | 16 | 17;

export type PhaseType = "qa" | "production" | "codegen" | "mechanical" | "unknown";
export type ModelRole = "translator" | "main";

export interface PhaseSummary {
  id: PhaseId;
  type: PhaseType;
  name_tr: string;
  name_en: string;
  has_controller: boolean;
  model_role: ModelRole | null;
  allowed_tools: string[] | null;
  denied_paths: string[] | null;
  required_audits: string[];
  askq_config: Record<string, unknown> | null;
  production_config: Record<string, unknown> | null;
  mechanical_config: Record<string, unknown> | null;
  next_phase: PhaseId | null;
}

export interface PhasesListEvent {
  kind: "phases_list";
  data: { phases: PhaseSummary[] };
}

/** Faz kapsamı (YZLLM 2026-06-26): kapsam onaylanınca çalışacak fazlar. PhaseSidebar kapsam-dışı opsiyonelleri
 *  soluk gösterir. phases null/[] → kapsam henüz yok (vurgulama yok, normal görünüm). */
export interface NeededPhasesEvent {
  kind: "needed_phases";
  data: { phases: number[] | null };
}

// "idle" = faz tamamlanmadı ama iş de beklemiyor (açılışta boşta) → nötr render. Backend types.ts ile birebir ayna.
export type PhaseStatus = "running" | "waiting" | "complete" | "error" | "idle";

/** Orchestrator → UI event'leri.
 *  Bilinmeyen event'ler runtime'da kind === string literal'larını eşlemeyince
 *  default branch'e düşer. */
export type OrchestratorEvent =
  | ReadyEvent
  | ConfigStatusEvent
  | ChatMessageEvent
  | TranslationEvent
  | AskqEvent
  | AskqResolvedEvent
  | IterationIntentEvent
  | TokenTotalsEvent
  | CostPhaseEvent
  | CostHistoryEvent
  | CostForecastEvent
  | RuntimeErrorEvent
  | PhaseRunningEvent
  | PhaseIdleEvent
  | OutageWaitEvent
  | PhaseChangedEvent
  | PipelineEndEvent
  | ClaudeStreamEvent
  | ModelsListEvent
  | SelectedModelsEvent
  | PhasesListEvent
  | NeededPhasesEvent
  | HistoryChunkEvent
  | AgentEvent
  | TaskQueueLoadedEvent
  | TaskQueueChangedEvent
  | FeaturesValueEvent
  | Phase8WriterValueEvent
  | OllamaModelsEvent
  | TechDocEvent
  | SpecReviewEvent
  | OpenProjectRequestEvent
  | AutoAnswerModeEvent
  | DirectiveReplyEvent
  | ChatSummaryEvent
  | LogsLoadedEvent
  | ErrorEvent;

/** Orkestratör → frontend: bu projeyi aç (ör. okunamayan proje erişilebilir konuma kopyalandı → kopyayı aç). */
export interface OpenProjectRequestEvent {
  kind: "open_project_request";
  data: { path: string; integrate?: boolean };
}

/** Orkestratör → frontend: entegre (foreign-origin) projede oto-cevap bastırılıyor mu (checkbox devre-dışı görünsün). */
export interface AutoAnswerModeEvent {
  kind: "auto_answer_mode";
  data: { suppressed: boolean };
}

/** YZLLM 2026-06-27: kalıcı yönerge konuşması — ana chat'e DEĞİL, orkestratör panelinin yönerge dizisine gider.
 *  role="user" kullanıcının verdiği yönergenin yankısı, "assistant"/"system" orkestratörün cevabı (benimse/itiraz). */
export interface DirectiveReplyEvent {
  kind: "directive_reply";
  data: { role: "user" | "assistant" | "system"; text: string; ts: number };
}

/**
 * v15.6: Orkestrator ajan event'leri — frontend "🧠 Orkestrator" modalında
 * gösterilir. tool_use her Read/Grep/Bash çağrısında, decision son karar için.
 */
export interface AgentEvent {
  kind: "agent_event";
  data: {
    sub: "started" | "completed" | "tool_use" | "decision" | "error" | "token_usage";
    ts: number;
    /** YZLLM 2026-06-27 (mahkeme H2): monoton benzersiz id — reducer aynı olayı tekrar işlerse atlar (çift-sayım yok). */
    ev_id?: number;
    /** Agent Teams görünürlüğü: hangi ajan (örn. "Mimari"/"UX"/modül id). Tek orkestratörde boş. */
    agent_label?: string;
    /** YZLLM 2026-06-27 (Ajan Takımı): takım/grup adı ("Tasarım Paneli"/"Modül Codegen"...) — started'da. */
    agent_group?: string;
    /** YZLLM 2026-06-27: ajanın çalıştığı pipeline fazı — started'da. */
    phase?: number;
    /** YZLLM 2026-06-27: token kullanımı — sub="token_usage" turn-başı (popup ajan-başına biriktirir). */
    usage?: {
      input_tokens: number;
      output_tokens: number;
      cache_read_input_tokens: number;
      cache_creation_input_tokens: number;
    };
    turn?: number;
    tool_name?: string;
    tool_input?: Record<string, unknown>;
    decision?: Record<string, unknown>;
    error?: string;
  };
}

/** v15.7 (2026-05-24): İş kuyruğu — proje aç sırasında initial yükleme. */
/** split (prompt 194): iş Faz 2'den sonra iş parçalarına bölündü — kendisi koşmaz, parçaları bitince tamamlanır. */
export type TaskStatus = "pending" | "running" | "done" | "dropped" | "split";
export interface TaskQueueItem {
  id: string;
  ts: number;
  text: string;
  /** Öncelik: 1=en yüksek (çok-problem önceliklendirmesinden). Yoksa sona. */
  priority?: number;
  /** Yaşam döngüsü. Yoksa "pending" (geriye-uyumlu). */
  status?: TaskStatus;
  /** status="running" başlangıç zamanı (ms epoch) — süre = completed_at - started_at. */
  started_at?: number;
  /** status="done" tamamlanma zamanı (ms epoch) — KİLİT, tekrar uygulanamaz. */
  completed_at?: number;
  /** Kaynak: manuel (İş Ekle), auto (çok-problem ayrıştırma), security (güvenlik bulgusu),
   *  full-test (Full Test bulgusu), maintenance (bakım turu bulgusu), plan (plan modu adımı). */
  source?: "manual" | "auto" | "security" | "full-test" | "maintenance" | "plan";
  /** Tamamlanamayan otomatik deneme sayısı (2026-07-18 "düşürme, çöz"). MAX_TASK_AUTO_RETRIES'e
   *  ulaşınca otomatik seçilmez — panel "⏸️ Bekliyor" gösterir, "Tekrar Dene" canlandırır. */
  attempts?: number;
  /** Son tamamlanamama nedeni (kısa) — panelde ipucu olarak gösterilir. */
  last_fail?: string;
  /** Prompt 194: iş parçasının üst işi (yalnız parçalarda). */
  parent_id?: string;
  /** Prompt 194: parçanın sırası (1'den). */
  piece_index?: number;
  /** Prompt 194: üst işin parça sayısı (bölünmeyen işte 1). */
  piece_count?: number;
  /** Prompt 194: Faz 3'te verilen toplam süre tahmini (ms). */
  estimate_ms?: number;
}

/** Backend orchestrator/src/task-queue/types.ts MAX_TASK_AUTO_RETRIES aynası (tek anlam: otomatik deneme tavanı). */
export const MAX_TASK_AUTO_RETRIES = 3;
export interface TaskQueueLoadedEvent {
  kind: "task_queue_loaded";
  data: { items: TaskQueueItem[] };
}
export interface TaskQueueChangedEvent {
  kind: "task_queue_changed";
  data: { items: TaskQueueItem[] };
}

/** v15.7 (2026-05-25): Feature flags backend'den frontend'e push event. */
export interface FeaturesValueEvent {
  kind: "features_value";
  data: {
    features: {
      playwright_enabled: boolean;
      over_engineering_control?: boolean;
      advisor_enabled?: boolean;
      parallel_task_batching?: boolean;
      turkish?: boolean;
    };
  };
}

/** Prompt 233: Faz 8 kod yazarı ayarı (orkestratördeki `Phase8WriterConfig` ile aynı alanlar). */
export interface Phase8WriterConfig {
  kind: "remote" | "ollama";
  ollama_url: string;
  ollama_model: string;
  num_ctx: number;
  num_predict: number;
  temperature: number;
  input_limit: number;
}

/** Prompt 234: ısı bekçisinin durumu (yalnız yerel yazar seçiliyken okunur; orkestratördeki `HeatGuardStatus`). */
export interface HeatGuardStatus {
  supported: boolean;
  running: boolean;
  command: string | null;
  error: string | null;
}

export interface Phase8WriterValueEvent {
  kind: "phase8_writer_value";
  data: { writer: Phase8WriterConfig; heat_guard?: HeatGuardStatus };
}

/** Prompt 233: Ollama'nın kendi model listesi (GET /api/tags); model adı hiçbir yere sabit yazılmaz. */
export interface OllamaModelInfo {
  name: string;
  parameter_size?: string;
  quantization_level?: string;
  size?: number;
}

export interface OllamaModelsEvent {
  kind: "ollama_models";
  data: { url: string; ok: boolean; models: OllamaModelInfo[]; error?: string };
}

/** YZLLM 2026-06-15: Proje teknik dökümanı (.mycl/tech-doc.md) içeriği —
 * "Proje Dökümanı" butonu/modalında gösterilir. Faz 17 her iterasyonda üretir. */
export interface TechDocEvent {
  kind: "tech_doc";
  data: { content: string };
}

/** 2026-06-11 (YZLLM, #6): Spec okuma kapısı — onaydan önce spec'i biçimli popup'ta göster (okumadan onay yok). */
export interface SpecReviewEvent {
  kind: "spec_review";
  data: { spec_tr: string };
}

export interface ConfigStatusEvent {
  kind: "config_status";
  data:
    | { ready: true }
    | {
        ready: false;
        reason:
          | "api_keys_missing"
          | "model_selection_missing"
          | "load_failed"
          | "i18n_load_failed";
        detail?: string;
      };
}

export interface ModelInfo {
  id: string;
  display_name: string;
  created_at: string;
}

export interface ModelsListEvent {
  kind: "models_list";
  data: {
    which: "translator" | "main";
    models: ModelInfo[];
    fetched_at: number;
    cached: boolean;
  };
}

/**
 * v15.8: rol başına backend — "api" (Anthropic SDK) | "cli" (Claude Code Aboneliği).
 * v15.12: "auto" = Auto Mode — CLI ile başla, abonelik limiti dolunca API kullan,
 * limit açılınca CLI'ye dön.
 */
export type AgentBackend = "api" | "cli" | "auto";
export interface AgentBackends {
  orchestrator: AgentBackend;
  translator: AgentBackend;
  main: AgentBackend;
}

/** v15.13 (auto-model): iş-seviyesi model katmanları. Fan-out rolleri bunlara otomatik dağıtılır.
 *  Prompt 214: yalnız güçlü ve dengeli (düşük sınıf kaldırıldı; MyCL hiçbir işi düşük modelle koşturmaz). */
export interface ModelTiers {
  strong?: string;
  balanced?: string;
}
/** v15.13: Faz 5 çok-ajanlı tasarım fan-out kapsamı. */
export type DesignWorkflowMode = "off" | "create-only" | "always";
/**
 * Prompt 213: sınıf başına efor tabanı — yalnız güçlü ve dengeli sınıf (low/medium/high/xhigh/max).
 * Okurken yalnız seçili sınıflar gelir; kaydederken boş metin o sınıfı temizler (genel efora döner).
 */
export interface TierEffortMap {
  strong?: string;
  balanced?: string;
}
/**
 * Prompt 219: sınıf başına ultracode anahtarı — yalnız güçlü ve dengeli sınıf, varsayılan kapalı, yalnız abonelik (CLI).
 * Okurken yalnız açık sınıflar gelir; kaydederken false o sınıfı kapatır.
 */
export interface TierUltracodeMap {
  strong?: boolean;
  balanced?: boolean;
}

export interface SelectedModelsEvent {
  kind: "selected_models";
  data: {
    selected: { translator?: string; main?: string; orchestrator?: string } | null;
    effort?: string;
    /** Plan modunda planı yazan model (boş → varsayılan davranış). */
    plan_model?: string;
    /** v15.8: rol-backend'leri — Modeller sekmesindeki seçiciler için. */
    backends?: AgentBackends;
    /** v15.13 (auto-model): iş-seviyesi model katmanları — fan-out rolleri için. */
    model_tiers?: ModelTiers;
    /** Prompt 213: sınıf başına efor (yalnız seçili sınıflar). */
    tier_effort?: TierEffortMap;
    /** Prompt 219: sınıf başına ultracode anahtarı (yalnız açık sınıflar). */
    tier_ultracode?: TierUltracodeMap;
    /** v15.13: çok-ajanlı tasarım fan-out kapsamı. */
    design_workflow?: DesignWorkflowMode;
    /** v15.13: çatışma → gerçek Agent Teams müzakeresi opt-in. */
    agent_teams_optin?: boolean;
    /** v15.14 (F2): prompt cache ömrü (5m/1h). */
    cache_ttl?: "5m" | "1h";
  };
}

export interface ReadyEvent {
  kind: "ready";
  data: { version: string; pid: number; node: string };
}

export interface ChatMessageEvent {
  kind: "chat_message";
  data: {
    role: "user" | "assistant" | "system" | "error";
    text: string;
    ts: number;
    /** YZLLM 2026-06-30: opsiyonel ham teknik açıklama (dosya/satır/kod). Mesaj metni SADE kalır; UI altında
     *  "Detay göster" açılır bunu gösterir. Yoksa toggle çıkmaz (geriye uyumlu). */
    detail?: string;
    /** YZLLM 2026-07-05 (Feature B): detail'in yapısal hali — MyCL kodla ilgili bir cevap verdiğinde
     *  ilgili kod konumu. Doluysa UI "Kodu göster" butonu çıkarır (salt-okunur popup). Yoksa buton çıkmaz. */
    code_ref?: { file: string; startLine: number; endLine: number; snippet: string };
    /** YZLLM 2026-07-28: bu cevabı ÜRETEN model id'si (örn. "claude-opus-5") — balonda rozet olarak gösterilir.
     *  YALNIZ gerçekten bir LLM'in ürettiği mesajlarda dolu; mekanik/sistem mesajlarında yok (rozet çıkmaz). */
    model?: string;
    /** Rozet etiketi için rol: orkestratör / ana ajan / çevirmen / müfettiş. */
    model_role?: "orchestrator" | "main" | "translator" | "inspector";
  };
}

export interface TranslationEvent {
  kind: "translation";
  data: {
    dir: "tr-to-en" | "en-to-tr";
    input: string;
    output: string;
    model: string;
    elapsed_ms: number;
    ok: boolean;
    /** Cross-panel focus için backend Date.now() emit eder. */
    ts: number;
  };
}

export type AskqOptionWire = string | { label: string; value: string };

export interface PhaseRunningEvent {
  kind: "phase_running";
  data: { label: string; detail?: string; ts: number };
}

export interface PhaseIdleEvent {
  kind: "phase_idle";
  data: { ts: number };
}

/** ⏸️ LLM bekle-ve-devam durumu (2026-07-23): iki Claude kanalı da kapalıyken kuruldu/çözüldü.
 *  ActivityBar bunu "boşta" yerine "LLM erişimi bekleniyor — ~HH:MM'de otomatik devam" göstermek
 *  için okur (banner-yok ≠ boşta dersi; bekleme saatlerce sürebilir, şerit gerçeği söylemeli). */
export interface OutageWaitEvent {
  kind: "outage_wait";
  data: {
    active: boolean;
    /** Bilinen abonelik reset zamanı (ms) — yoksa 5 dk'da bir yoklama modu. */
    reset_ms?: number;
    ts: number;
  };
}

export interface RuntimeErrorEvent {
  kind: "runtime_error";
  data: {
    ts: number;
    error_code: string;
    location: string;
    description_tr: string;
  };
}

/**
 * Prompt 260: onay sorusunun (Onayla / Revize / İptal) belgesi — `askq` olayının isteğe bağlı `approval_document` alanı.
 * Orkestratör aynası: orchestrator/src/ipc.ts `ApprovalDocument` (alanlar birebir; eşleşme orchestrator/test/revise-notes.test.ts'te).
 */
export interface ApprovalDocument {
  /** Belgenin başlığı: Faz 3/4/7'de proje köküne göre dosya yolu, Faz 1/2'de "Faz N özeti". */
  title: string;
  /** Belgenin TAM metni (kısaltılmaz). */
  text: string;
  /** Revize görünümünü açan seçeneğin etiketi (sorunun seçeneklerinden biri, ör. "Revize"). */
  revise_option: string;
}

/**
 * Prompt 260: revize notu — `askq_answer` verisinin isteğe bağlı `revise_notes` listesinin öğesi; liste sıralıdır. Alıntısız
 * genel fikirde `quote` yoktur. Orkestratör aynası: orchestrator/src/ipc.ts `ReviseNote`.
 */
export interface ReviseNote {
  quote?: string;
  note: string;
}

export interface AskqEvent {
  kind: "askq";
  data: {
    id: string;
    question: string;          // TR'ye çevrilmiş
    options: AskqOptionWire[]; // TR'ye çevrilmiş
    allow_other?: boolean;
    multi_select?: boolean;
    /** v15.7 (2026-05-26): Faz 1/2 ana ajan önerisi (TR option label). UI highlight. */
    suggested_option?: string;
    /** Prompt 260: onay sorusunun belgesi — varsa "Revize" hemen gönderilmez, kart revize görünümüne geçer. */
    approval_document?: ApprovalDocument;
  };
}

/** v15.7 (2026-05-26): Askq cevap işlendi — frontend pendingAskq.id eşleşirse clear. */
export interface AskqResolvedEvent {
  kind: "askq_resolved";
  data: { id: string };
}

/** YZLLM 2026-06-12: İterasyonun Faz 1 hedefi (NİYET kutusu). text=null → temizle. Boot + Faz 1 onayında gelir. */
export interface IterationIntentEvent {
  kind: "iteration_intent";
  data: { text: string | null };
}

/** v15.7 (2026-05-26): Session token totals — header badge için (madde 13). */
export interface TokenTotalsEvent {
  kind: "token_totals";
  data: {
    input_tokens: number;
    output_tokens: number;
    cache_creation_input_tokens: number;
    cache_read_input_tokens: number;
    api_calls: number;
  };
}

export interface PhaseChangedEvent {
  kind: "phase_changed";
  data: {
    from: PhaseId;
    to: PhaseId;
    status: PhaseStatus;
  };
}

/** Akış sonu DÜRÜST hüküm (backend computeVerdict). Sidebar başarısız gate'lere
 *  ⚠️ basar, header kısmî/başarısız çipi gösterir — "sessizce TAMAMLANDI" yalanını
 *  önler. gateFailures = soft-complete olsa da gate'i patlayan fazlar. */
export interface PipelineEndEvent {
  kind: "pipeline_end";
  data: {
    verdict: "PASS" | "PARTIAL" | "FAIL";
    gateFailures: PhaseId[];
    securitySkipped: string[];
  };
}

/** Tek model için faz-içi token dökümü (CostRecord.model_usage değeri). */
export interface ModelTokenUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
}

/** Token-timeline: tek bir fazın token harcaması (cost.jsonl satırı). Backend
 *  CostRecord'un frontend kopyası. v15.14 (F1): total_cost_usd yalnız CLI'dan (API'de
 *  undefined → $ gösterilmez); model/model_usage per-model döküm için (hepsi opsiyonel). */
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
  total_cost_usd?: number;
  model?: string;
  model_usage?: Record<string, ModelTokenUsage>;
}

/** Token-timeline: faz tamamlanınca CANLI yayınlanan tek-faz cost (realtime). */
export interface CostPhaseEvent {
  kind: "cost_phase";
  data: CostRecord;
}

/** Token-timeline: load_costs yanıtı — proje açılışında tüm faz-cost geçmişi. */
export interface CostHistoryEvent {
  kind: "cost_history";
  data: { costs: CostRecord[] };
}

/** Tam-pipeline (1..17 faz) token+süre öngörüsü (cost-forecast.ts). Naif avg×17 yerine per-faz medyan. */
export interface PipelinePrediction {
  total_tokens: number;
  total_duration_ms: number;
  known_phases: number;
  pipeline_phases: number;
  reliable: boolean;
}

/** Öngörü olayı — cost değiştikçe (faz-sonu + panel açılışı) orkestratörden gelir. Yetersiz veri → forecast null. */
export interface CostForecastEvent {
  kind: "cost_forecast";
  data: { forecast: PipelinePrediction | null };
}

/** 🧾 Sohbet özeti (2026-07-19): AYRI event kanalı — chat/history'ye YAZILMAZ, yalnız sağ Özet
 *  panelinde gösterilir (iterasyonu ve gelecekteki özetleri kirletmez). */
export interface ChatSummaryEvent {
  kind: "chat_summary";
  data:
    | { state: "running"; count: number }
    | { state: "done"; text: string; ts: number }
    | { state: "error"; message: string };
}

/** Frontend mainState.chatSummary alanı — son özet durumu (null = hiç istenmedi). */
export type ChatSummaryState = ChatSummaryEvent["data"];

/** 📜 Kayıtlar görünümü (prompt 196): `load_logs` yanıtı — `.mycl/` kayıtlarından zamana göre sıralı satırlar
 *  (orchestrator/src/log-view.ts). Kimlik `<dosya>:<satır>`; yanıt en yeni satırlarla sınırlıdır, `matched` sınırdan öncedir. */
export interface LogsLoadedEvent {
  kind: "logs_loaded";
  data: {
    query: string;
    rows: Array<{ id: string; file: string; line: number; ts: number; text: string }>;
    matched: number;
    errors: string[];
  };
}

/** Frontend mainState.logView alanı — son kayıt yanıtı (null = hiç istenmedi). */
export type LogViewState = LogsLoadedEvent["data"];

export interface ClaudeUsage {
  input_tokens: number;
  output_tokens: number;
  /** Prompt caching aktifse: bu turda cache'e yazılan token miktarı. */
  cache_creation_input_tokens?: number;
  /** Prompt caching aktifse: bu turda cache'ten okunan token miktarı (%90 indirim). */
  cache_read_input_tokens?: number;
}

export interface ClaudeStreamEvent {
  kind: "claude_stream";
  data: {
    sub:
      | "init"
      | "request"
      | "text"
      | "tool_use"
      | "tool_result"
      | "retry"
      | "error"
      | "stop"
      | "token_usage"
      | "relevance_call";
    text?: string;
    tool_name?: string;
    tool_input?: Record<string, unknown>;
    is_error?: boolean;
    model?: string;
    cwd?: string;
    /** Codegen / qa-askq loop turn progress. */
    turn?: number;
    max_turns?: number;
    /**
     * `sub: "request"` payload — Claude API'ye giden istek (ilk turn'de):
     * system prompt (EN) + initial user message. UI'da ClaudeSimulator
     * collapsible blok olarak render eder. Bu sayede kullanıcı **gerçekten**
     * EN gittiğini görür (ADR-009 doğrulama).
     */
    system?: string;
    user_message?: string;
    /** `sub: "token_usage"` payload — runTurn sonrası emit. */
    usage?: ClaudeUsage;
    /** Cross-panel focus için backend Date.now() emit eder. */
    ts: number;
  };
}

export interface HistoryEntry {
  ts: number;
  kind: string;
  data: unknown;
}

export interface HistoryChunkEvent {
  kind: "history_chunk";
  data: {
    events: HistoryEntry[];
    older_available: boolean;
    oldest_returned_ts: number;
  };
}

export interface ErrorEvent {
  kind: "error";
  data: { reason: string; detail?: unknown };
}

/** UI → orchestrator komut tipleri. */
export type OrchestratorCommand =
  | { kind: "ping"; data?: unknown }
  | { kind: "open_project"; data: { path: string; integrate?: boolean } }
  /** keep_running (prompt 196): Kayıtlar görünümünden gelen fikir — iş koşuyorsa durdurmaz, iş bitince işlenir. */
  | { kind: "user_message"; data: { text: string; keep_running?: boolean } }
  /** YZLLM 2026-06-16: SORU modu — composer toggle açıkken mesaj buradan gider (user_message yerine).
   * Salt-okunur danışma: orkestratör-ajan devs/ + .mycl + kodu okuyup Türkçe cevaplar; pipeline TETİKLENMEZ. */
  | { kind: "ask_question"; data: { text: string } }
  /** YZLLM 2026-06-26 (req 4): Orkestra paneli composer'ı — KALICI YÖNERGE (görev değil, "işin nasıl yapılacağı"
   *  çapası). Orkestratör değerlendirir: itirazı varsa söyler (kaydetmez), yoksa benimser → ~/.mycl/directives.md. */
  | { kind: "orchestrator_directive"; data: { text: string } }
  /** YZLLM 2026-06-19: SORU modu aç/kapa. Backend oturum geçmişini siler (aç→hatırlatma+temiz; kapa→sil). */
  | { kind: "set_question_mode"; data: { enabled: boolean } }
  /** ▶ Çalıştır butonu gibi deterministic intent — classifier bypass.
   * v15.7 (2026-05-27): intent_kind eklendi; orchestrator metni regex'le
   * sınıflandırmıyor — UI butonu kind'ı doğrudan veriyor. */
  | {
      kind: "command_direct";
      data: {
        text: string;
        intent_kind: "run" | "test" | "build" | "install" | "lint";
      };
    }
  /** Sol sidebar — faz tıklaması: backend askq açar (Çalıştır / Vazgeç — v15.7 deterministik). */
  | { kind: "phase_run_request"; data: { id: PhaseId } }
  /** WP4 DAST: 🛡️ buton — backend açıklama + onay askq'ı açar; tarama ONAYDAN sonra
   *  (handleAskqAnswer pendingDast branch) çalışır. Buton doğrudan TARAMAZ. */
  | { kind: "run_dast" }
  | { kind: "run_full_test" }
  /** ⏹ Full Test iptal (2026-07-22): koşan işlevsel doğrulamayı durdur — çalışan özellik bitince kalanlar atlanır. */
  | { kind: "cancel_full_test" }
  | { kind: "run_maintenance" }
  | { kind: "summarize_chat" }
  | { kind: "set_plan_mode"; data: { enabled: boolean } }
  // v15.7 (2026-05-25): intent_direct kaldırıldı — classifier ve sidebar
  // intent button'ları yok artık.
  | {
      kind: "askq_answer";
      /** Prompt 260: `revise_notes` yalnız revize görünümünün "Gönder"iyle gelir (`selected` yine revize seçeneğidir). */
      data: { id: string; selected: string | string[]; revise_notes?: ReviseNote[] };
    }
  | {
      kind: "save_api_keys";
      // PATCH/merge semantiği: yalnız dolu alanlar gönderilir; boş alan mevcut key'i korur (silmez).
      data: {
        translator?: string;
        main?: string;
        orchestrator?: string;
      };
    }
  | { kind: "list_models"; data: { which: "translator" | "main"; force?: boolean } }
  | {
      kind: "save_settings";
      data: {
        translator: string;
        main: string;
        orchestrator?: string;
        effort?: string;
        /** Plan modunda planı yazan model. Boş string → AÇIK temizleme (varsayılana dön). */
        plan_model?: string;
        /** v15.8: rol başına backend (api/cli) — modellerle birlikte kaydedilir. */
        backends?: Partial<AgentBackends>;
        /** v15.13 (auto-model): iş-seviyesi model katmanları — fan-out rolleri için. */
        model_tiers?: ModelTiers;
        /** Prompt 213: sınıf başına efor. Boş metin o sınıfı temizler; geçersiz değer yazılmaz. */
        tier_effort?: TierEffortMap;
        /** Prompt 219: sınıf başına ultracode anahtarı. false o sınıfı kapatır. */
        tier_ultracode?: TierUltracodeMap;
        /** v15.13: çok-ajanlı tasarım fan-out kapsamı. */
        design_workflow?: DesignWorkflowMode;
        /** v15.13: çatışma → gerçek Agent Teams müzakeresi opt-in. */
        agent_teams_optin?: boolean;
        /** v15.14 (F2): prompt cache ömrü (5m/1h). */
        cache_ttl?: "5m" | "1h";
      };
    }
  | { kind: "read_selected_models" }
  | { kind: "list_phases" }
  | { kind: "check_config" }
  | { kind: "abort_phase" }
  | {
      kind: "load_messages";
      data: { since_ts: number; until_ts?: number; limit: number };
    }
  | { kind: "load_costs" }
  /** 📜 Kayıtlar görünümü (prompt 196): boş arama = en yeni kayıtlar; yanıt `logs_loaded`. */
  | { kind: "load_logs"; data: { query: string } }
  | { kind: "shutdown" }
  | { kind: "task_queue_add"; data: { text: string } }
  | { kind: "task_queue_remove"; data: { id: string } }
  | { kind: "set_auto_answer"; data: { enabled: boolean } }
  | { kind: "set_paused"; data: { paused: boolean } }
  | {
      kind: "save_features";
      data: {
        playwright_enabled?: boolean;
        over_engineering_control?: boolean;
        advisor_enabled?: boolean;
        parallel_task_batching?: boolean;
        turkish?: boolean;
      };
    }
  | { kind: "read_features" }
  | { kind: "read_phase8_writer" }
  | { kind: "save_phase8_writer"; data: Partial<Phase8WriterConfig> }
  | { kind: "list_ollama_models"; data: { url: string } }
  | { kind: "run_context_trim_doctor" }
  | { kind: "start_quality_audit"; data: { questions: string } };
