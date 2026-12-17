// phase-2 — Precision Audit (qa-askq).
//
// Faz 1'in intent_summary'sini alır, 7 boyutta belirsizlikleri sorar ve
// enriched_summary üretir. enriched_summary state.intent_summary üzerine yazılır
// (Phase 3/4 bunu kullanır).

import { escalatedModelEffort } from "./escalation.js";
import { readFile } from "node:fs/promises";
import { appendAudit, wasPipelineCompleted } from "./audit.js";
import type { QaAskqBackend } from "./base/qa-askq-controller.js";
import { createQaAskqBackend } from "./base/qa-askq-cli-backend.js";
import type { ToolDef } from "./claude-api.js";
import type { MyclConfig } from "./config.js";
import { emitChatMessage, emitError } from "./ipc.js";
import { log } from "./logger.js";
import { approvalCaller } from "./revise-notes.js";
import {
  classifyProjectType,
  mergeProjectFacts,
  shouldSkipUiPhases,
} from "./project-type-classifier.js";
import {
  buildRelevantAbandonedDigest,
  buildRelevantDecisionsDigest,
  buildRelevantFeatureDigest,
  buildRelevantSpecDigest,
} from "./relevance/injectors.js";
import { substitute } from "./template-engine.js";
import {
  buildConversationContext,
  renderConversationSection,
} from "./conversation-context.js";
import { buildClarifyResumeBlock } from "./clarify-log.js";
import type { PhaseDeps } from "./phase-deps.js";
import type { PhaseSpec, RequestedLanguage, State } from "./types.js";

const TOOL_ASK_CLARIFYING: ToolDef = {
  name: "ask_clarifying",
  description:
    "Ask the user a single clarifying question about one of the 7 precision dimensions.",
  input_schema: {
    type: "object",
    required: ["question", "options"],
    properties: {
      question: { type: "string" },
      options: {
        type: "array",
        items: { type: "string" },
        minItems: 2,
        maxItems: 4,
        // Prompt 289 (deneme 312): Türkçe soru İngilizce "Continue"/"Abandon" seçenekleriyle geldi.
        description: "Answer labels in the SAME language as the question (Turkish question → Turkish labels).",
      },
      suggested_answer: {
        type: "string",
        description:
          "OPTIONAL but RECOMMENDED — your best guess of the most likely answer for this user, based on intent_summary and project context. MUST EXACTLY MATCH one of the option labels (case-sensitive). Used to highlight a suggested choice in the UI.",
      },
    },
  },
};

const TOOL_ABANDON: ToolDef = {
  name: "abandon_iteration",
  description:
    "Call this when the user, after seeing compliance concerns, chose to abandon this iteration. Pass the concise reason + the listed concerns that drove the decision. After this, MyCL resets state to Phase 1 and persists the abandoned intent to disk.",
  input_schema: {
    type: "object",
    required: ["reason", "concerns"],
    properties: {
      reason: {
        type: "string",
        description: "One or two sentences explaining why the user abandoned.",
      },
      concerns: {
        type: "array",
        items: { type: "string" },
        description:
          "The compliance concerns surfaced during the COMPLIANCE pass that influenced the user's decision.",
      },
    },
  },
};

const TOOL_COMPLETE: ToolDef = {
  name: "complete_precision_audit",
  description:
    "After all 7 dimensions are addressed, submit the enriched intent summary and per-dimension decisions.",
  input_schema: {
    type: "object",
    required: ["enriched_summary", "dimensions"],
    properties: {
      enriched_summary: {
        type: "string",
        description: "4-6 sentence summary preserving user's literal choices.",
      },
      dimensions: {
        type: "array",
        items: {
          type: "object",
          required: ["name", "decision"],
          properties: {
            name: {
              type: "string",
              description: "SCOPE / USERS / DATA / SUCCESS / EDGE / PERFORMANCE / SECURITY",
            },
            decision: {
              type: "string",
              description: "covered | defaulted | asked",
            },
            detail: { type: "string" },
          },
        },
      },
    },
  },
};

interface AuditDimension {
  name: string;
  decision: string;
  detail?: string;
}

export class Phase2Controller {
  private base: QaAskqBackend | null = null;
  /** Fail durumunda kullanıcıya gösterilecek mesaj için error context. */
  public lastFailReason?: string;
  public statePatch: Partial<State> = {};
  /**
   * Compliance check sonrası kullanıcı vazgeçerse Claude'un abandon_iteration
   * tool'una verdiği reason + concerns. Orchestrator bu alanı okuyup
   * abandoned-intents.jsonl'a + audit'e kalıcı kayıt yazar.
   */
  public abandonInput?: { reason: string; concerns: string[] };

  private readonly state: State;
  private readonly config: MyclConfig;
  private readonly spec: PhaseSpec;
  private readonly userRequestText: string | undefined;
  constructor(deps: PhaseDeps) {
    this.state = deps.state;
    this.config = deps.config;
    this.spec = deps.spec;
    this.userRequestText = deps.userRequestText;
  }

  submitAskqAnswer(askqId: string, selected_tr: string): void {
    this.base?.submitAskqAnswer(askqId, selected_tr);
  }

  abort(): void {
    this.base?.abort();
  }

  async run(): Promise<"complete" | "fail" | "abandoned"> {
    log.info("phase-2", "run start");

    // YZLLM 2026-06-12 (saçma soru bug'ı): Faz 2 HER ZAMAN Faz 1'in HAM niyetini (intent_summary_raw) denetler —
    // intent_summary'yi DEĞİL. Çünkü Faz 2 enriched çıktısını intent_summary'ye yazar; yeniden koşunca (escalation/
    // verify-up/yeni-iter) o enriched/kısmi çıktıyı "denetlenecek niyet" sanıp DÖNGÜSEL self-audit yapıyordu →
    // "boyutlar/belirtim sağlanmadı, BLOCKED" → saçma onay sorusu. raw = Faz 1'in temiz niyeti (recovery alanı).
    const auditIntent = this.state.intent_summary_raw ?? this.state.intent_summary;
    if (!auditIntent) {
      emitError("Faz 2: niyet özeti eksik — önce Faz 1 tamamlanmalı", null);
      this.lastFailReason = "intent_summary missing (Phase 1 incomplete)";
      return "fail";
    }
    if (!this.spec.askq_config) {
      emitError("Faz 2 soru yapılandırması eksik", null);
      this.lastFailReason = "askq_config missing in spec";
      return "fail";
    }

    // Compliance pass context'i — relevance engine ile mevcut intent'e
    // alakalı geçmiş bilgileri seçer. Eskiden hardcoded truncate (spec.md
    // ilk 1500 char + son 5 abandoned) idi; şimdi LLM-based scoring ile
    // yalnızca **bu istekle ilgili** section'lar ve abandoned entry'ler.
    //
    // Fail policy: relevance API fail → injector "(no relevant ... found)"
    // sentinel döner; faz çökmez. relevance-engine emitError + log.warn
    // yapar — hata GİZLENMEZ ama compliance pass context'siz devam eder.
    // YZLLM 2026-06-12 (perf): 3 digest BAĞIMSIZ relevance-LLM çağrısı — ardışık beklemek yerine PARALEL (3× hız).
    // Her biri kendi fail-policy'sini taşır (sentinel döner, faz çökmez) → Promise.all güvenli.
    const [existingSpecDigest, abandonedDigest, featuresDigest, decisionsDigest] = await Promise.all([
      buildRelevantSpecDigest(this.config, this.state, auditIntent),
      buildRelevantAbandonedDigest(this.config, this.state, auditIntent),
      // v15.11: mevcut özellik dökümantasyonu — ajan gereksiz/kapsam-dışı soru sormasın.
      buildRelevantFeatureDigest(this.config, this.state, auditIntent),
      // ADR: mevcut mimari kararlar — ajan önceki kararla çelişmesin / gereksiz yeniden-karar vermesin.
      buildRelevantDecisionsDigest(this.config, this.state, auditIntent),
    ]);

    let systemPrompt: string;
    try {
      const tmpl = await readFile(this.spec.prompt_template_path!, "utf-8");
      const convSection = await buildConversationContext(this.config, this.state, { recentLanguage: "en" })
        .then((c) => renderConversationSection(c, { forMainAgent: true }))
        .catch((e) => {
          log.warn("phase-2", "konuşma-bağlamı kurulamadı — prompt bölümü boş (degraded)", { error: String(e) });
          return "";
        });
      systemPrompt = substitute(tmpl, {
        INTENT_SUMMARY: auditIntent,
        EXISTING_SPEC_DIGEST: existingSpecDigest,
        EXISTING_FEATURES_DIGEST: featuresDigest,
        RELEVANT_DECISIONS: decisionsDigest,
        ABANDONED_INTENTS_DIGEST: abandonedDigest,
        CONVERSATION_CONTEXT: convSection,
      });
    } catch (err) {
      log.error("phase-2", "template load failed", err);
      emitError("Şablon yüklenemedi", String(err));
      this.lastFailReason = `template load failed: ${String(err)}`;
      return "fail";
    }
    const escMe = escalatedModelEffort(this.state, this.config, "audit");
    // YZLLM 2026-07-03: yarım iterasyon kapat-aç → bu iterasyonda ZATEN yanıtlanan Faz 2 netleştirme Q&A'sını
    // enjekte et (clarify-log) → aynı boyut soruları tekrar sorulmaz. Boşsa "" → değişmez (geriye uyumlu).
    const clarifyResume = await buildClarifyResumeBlock(this.state.project_root, this.state.iteration_count ?? 1);
    this.base = createQaAskqBackend({
      tag: "phase-2",
      state: this.state,
      config: this.config,
      systemPrompt,
      modelId: escMe.modelId,
      effortOverride: escMe.effort,
      apiKey: this.config.api_keys.main,
      initialUserMessage:
        "Begin Phase 2 Precision Audit. Walk through the 8 dimensions; COMPLIANCE is last." + clarifyResume,
      tools: [TOOL_ASK_CLARIFYING, TOOL_ABANDON, TOOL_COMPLETE],
      askq: this.spec.askq_config,
    });

    const outcome = await this.base.run();

    if (outcome.kind === "abandoned") {
      // Yan etkileri (kalıcı kayıt + state reset) orchestrator yapar — tek
      // sorumluluk: kontrolör sadece sonucu raporlar.
      const reason = String(outcome.abandonInput.reason ?? "");
      const concernsRaw = outcome.abandonInput.concerns;
      const concerns = Array.isArray(concernsRaw)
        ? concernsRaw.map((c) => String(c))
        : [];
      this.abandonInput = { reason, concerns };
      log.info("phase-2", "abandoned by user", {
        concerns_count: concerns.length,
        reason_len: reason.length,
      });
      return "abandoned";
    }

    if (outcome.kind !== "approved") {
      log.warn("phase-2", "did not complete", { kind: outcome.kind });
      this.lastFailReason =
        outcome.kind === "failed"
          ? outcome.reason
          : `outcome kind=${outcome.kind}`;
      return "fail";
    }

    const enriched = String(outcome.approvalInput.enriched_summary ?? "");
    // v15.10: `?? []` yalnız null/undefined'ı yakalar; ajan (CLI text-JSON)
    // `dimensions`'ı non-array (obje/string) emit ederse for...of çöker
    // (TypeError: dimensions is not iterable). Array.isArray ile katı guard —
    // malformed dimensions audit detayını düşürür ama pipeline'ı bozmaz.
    const rawDims = outcome.approvalInput.dimensions;
    const dimensions = (Array.isArray(rawDims) ? rawDims : []) as AuditDimension[];
    if (rawDims !== undefined && !Array.isArray(rawDims)) {
      // Şema ihlali (sessiz-fallback denetimi): bozuk dimensions sessizce [] → denetim detayı düşer. Görünür kıl
      // (phase-9 ile tutarlı). Pipeline'ı bozmaz ama şema-ihlali kaydedilir.
      log.error("phase-2", "denetim dimensions array DEĞİL — şema ihlali, denetim detayı düştü", { type: typeof rawDims });
      emitChatMessage("system", `⚠️ Faz 2: denetim boyutları bozuk şema ile geldi (${typeof rawDims}) — denetim detayı bu tur eksik.`);
    }
    if (!enriched) {
      emitError("Faz 2: zenginleştirilmiş özet tamamlamada eksik", null);
      this.lastFailReason = "enriched_summary missing";
      return "fail";
    }

    // FROZEN-GOAL #9: appendAudit I/O hatası (disk/izin) yakalanmazsa statePatch uygulanmadan fırlar →
    // pipeline sessizce durabilir. .catch ile yut (diğer kontrolcülerdeki appendAuditModule(...).catch deseni).
    for (const d of dimensions) {
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 2,
        event: "precision-dimension",
        caller: "mycl-orchestrator",
        detail: `${d.name}=${d.decision}`,
      }).catch(() => {});
    }
    await appendAudit(this.state.project_root, {
      ts: Date.now(),
      phase: 2,
      event: "phase-2-precision-complete",
      caller: approvalCaller(outcome), // prompt 270: onay sorulmadıysa karar MyCL'in
      detail: enriched.slice(0, 200),
    }).catch(() => {});
    await appendAudit(this.state.project_root, {
      ts: Date.now(),
      phase: 2,
      event: "phase-2-complete",
      caller: "mycl-orchestrator",
    }).catch(() => {});
    // v15.0 Batch D: project_type sınıflandırma. Haiku ile spec özetinden
    // tip türetilir; state'e yazılır. Faz 16 (E2E) runner seçimi + Faz 17 (pentest)
    // kapsamı + Faz 5/7 skip kararı buna bağlı. Tespiti kullanıcıya onaylatan bir confirm
    // askq YOK (planlanmadı) — şimdilik auto + chat'e bilgi mesajı; yanlış tespit edilirse
    // kullanıcı sonraki fazlarda fark edip sidebar üzerinden müdahale eder.
    // Prompt 98: kullanıcının kendi metni de verilir — istenen dil özette düşse bile kaynakta duruyor.
    const classification = await classifyProjectType(this.config, enriched, this.userRequestText);
    const requestedLanguage = classification.requested_language ?? "unspecified";
    const uiComplexity = classification.ui_complexity;
    // Prompt 122: proje türü, veritabanı ve arayüz fazları PROJENİN özellikleridir — daha önce bir yineleme tamamlandıysa
    // bilinen bilgiyi yalnız daha kesin bir sınıflandırma değiştirir; arayüzlü projede arayüz fazları kapanmaz (kural 9).
    // İlk yinelemede (tamamlanmış yineleme yok) sınıflandırma aynen. requested_language ve ui_complexity her yinelemede yenilenir.
    // Okuma hatası sessiz kalmaz (kural 4): görünür yazılır, sınıflandırma bugünkü gibi aynen uygulanır.
    const priorDone = await wasPipelineCompleted(this.state.project_root).catch((e: unknown) => {
      log.warn("phase-2", "önceki yineleme bilgisi okunamadı", { error: String(e) });
      emitChatMessage(
        "system",
        "⚠️ Denetim kaydı okunamadı — var olan projenin önceki bilgisi korunamadı; bu yinelemenin sınıflandırması aynen uygulanıyor.",
      );
      return false;
    });
    const facts = mergeProjectFacts(
      priorDone
        ? {
            ...(this.state.project_type !== undefined ? { project_type: this.state.project_type } : {}),
            ...(this.state.has_database !== undefined ? { has_database: this.state.has_database } : {}),
            ...(this.state.skip_ui_phases !== undefined ? { skip_ui_phases: this.state.skip_ui_phases } : {}),
          }
        : null,
      {
        project_type: classification.project_type,
        ...(classification.has_database !== undefined ? { has_database: classification.has_database } : {}),
        skip_ui_phases: shouldSkipUiPhases(classification.project_type),
      },
    );
    const projectType = facts.project_type;
    const hasDatabase = facts.has_database;
    const skipUi = facts.skip_ui_phases;
    if (facts.kept.length > 0) {
      emitChatMessage("system", `ℹ️ Var olan projenin bilgisi korundu: ${facts.kept.join("; ")}.`);
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 2,
        event: "project-facts-kept",
        caller: "mycl-orchestrator",
        detail: facts.kept.join("; ").slice(0, 300),
      }).catch(() => {});
    }
    // QC C: "unknown" durumunda kullanıcı sessiz miscategorization fark
    // etmesin — net uyarı mesajı. Diğer tipler için tespit + skip kararı bildir.
    if (projectType === "unknown") {
      emitChatMessage(
        "system",
        `⚠️ Proje tipi otomatik belirlenemedi. UI fazları varsayılan olarak çalıştırılacak. ` +
          `Yanlışsa Phase 5 öncesi mesaj yazarak yönlendirme yapabilirsin.` +
          requestedLanguageNote(requestedLanguage),
      );
    } else {
      const dbNote =
        hasDatabase === false
          ? " Veritabanı yok — Faz 7 atlanacak."
          : hasDatabase === true
            ? " Veritabanı var — Faz 7 çalışacak."
            : "";
      emitChatMessage(
        "system",
        `🧭 Proje tipi: **${PROJECT_TYPE_TR[projectType]}** (${projectType}). ` +
          (skipUi
            ? `Arayüz fazları (5 ve 6) atlanacak.`
            : `UI fazları çalıştırılacak.`) +
          dbNote +
          requestedLanguageNote(requestedLanguage),
      );
    }
    log.info("phase-2", "project_type classified", {
      project_type: projectType,
      skip_ui_phases: skipUi,
      has_database: hasDatabase,
      ui_complexity: uiComplexity,
      requested_language: requestedLanguage,
    });

    this.statePatch = {
      intent_summary: enriched,
      project_type: projectType,
      skip_ui_phases: skipUi,
      ...(hasDatabase !== undefined ? { has_database: hasDatabase } : {}),
      ...(uiComplexity !== undefined ? { ui_complexity: uiComplexity } : {}),
      // Prompt 98: her Faz 2 koşusunda yazılır (yeni yinelemede yeniden hesaplanır; bayat değer kalmaz).
      requested_language: requestedLanguage,
    };
    log.info("phase-2", "complete", {
      enriched_len: enriched.length,
      dim_count: dimensions.length,
      project_type: projectType,
      has_database: hasDatabase,
      ui_complexity: uiComplexity,
    });
    return "complete";
  }
}

/** SAF (prompt 98): Faz 2 sohbet satırının dil eki — `unspecified` iken boş (bugünkü satır birebir). */
export function requestedLanguageNote(lang: RequestedLanguage): string {
  return lang === "unspecified" ? "" : ` İstenen dil: ${lang}.`;
}

/** Türkçe etiketler — kullanıcıya gösterilen chat mesajları için. */
const PROJECT_TYPE_TR: Record<string, string> = {
  web: "Web Uygulaması",
  api: "REST/GraphQL Servisi",
  cli: "Komut Satırı Aracı",
  library: "Kütüphane / SDK",
  mobile: "Mobil Uygulama",
  desktop: "Masaüstü Uygulaması",
  ml: "ML Modeli / Pipeline",
  game: "Oyun",
  unknown: "Belirsiz",
};
