// phase-0 — Debug Triage (multi-stage state machine D1 → D2 → D3).
//
// Akış (YZLLM 2026-05-21; D2 oto-seçim 2026-06-09):
//   D1: Claude Read/Grep/Bash ile araştırır → `report_root_cause` tool ile
//       root cause + 2-4 çözüm + recommended_index döner → orchestrator EN→TR çevirir →
//       chat'e "🔍 Tespit" + "🤖 En iyi çözüm otomatik seçildi" yazar (askq YOK).
//   D2: YZLLM 2026-06-09 "hata çözümünü sorma, kendin çöz" → önerilen seçenek
//       index.ts'te otomatik route edilir (handleAskqAnswer ile aynı yol).
//       Eski state.json'da auto_selected_label yoksa geriye-uyumlu askq açılır.
//
// Phase 0 standalone — iteration_count + current_phase korunur. D2_WAITING
// state'inde Phase 0 "askıya alınmış" sayılır; phase event'i complete YAPMAZ.

import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { appendAudit, appendWtf, formatDecisions, readDecisions } from "./audit.js";
import { extractKindBlock } from "./cli-json.js";
import { runClaudeCli } from "./cli-run.js";
import { READ_ONLY_DISALLOWED_TOOLS, withReadOnlyProject } from "./tool-policy.js";
import { warnReadOnlyUnenforcedOnce } from "./agent-sandbox.js";
import { createCodegenBackend, type CodegenBackend } from "./codegen/backend.js";
import { selectModelForTask, formatModelChoice, modelChoiceLineIfChanged } from "./model-catalog.js";
import { isClaudeAvailable } from "./codegen/cli-backend.js";
import { runPreD1UiProbe } from "./phase-0-ui-probe.js";
import { runTurn, type ToolDef } from "./claude-api.js";
import { runHypothesisFanout } from "./design-fanout.js";
import { runHypothesisInvestigations } from "./hypothesis-investigation.js";
import { backendForRole, effortBaseForModel, type MyclConfig, cliMissingRemedy, isTurkishMode } from "./config.js";
import { ensureErrorCatalog } from "./errors-db.js";
import { buildReverseImportGraph, getAffected } from "./fix/dep-graph/index.js";
import { buildFixEvidence, extractFilePaths } from "./fix/evidence.js";
import { clearHistory } from "./history.js";
// v15.7 (2026-05-26): runtime-error-watcher / vite-runtime-injector /
// dev-server-launcher / command handler import'ları kaldırıldı — Phase 0 D3
// silinince bu helper'lar bu modülde gereksiz. Faz 5 (UI tweak mode) ve
// command handler kendi modüllerinde reuse ediyor.
import { autoAnswerSuggested } from "./auto-answer.js";
import {
  emitAskq,
  emitChatMessage,
  emitClaudeStream,
  emitError,
  emitPhaseChanged,
  emitPhaseIdle,
  emitPhaseRunning,
} from "./ipc.js";
import { mainAgentLanguageRule } from "./agent-language.js";
import { log } from "./logger.js";
import { buildRelevantProjectContext } from "./relevance/injectors.js";
import { substitute } from "./template-engine.js";
import { TOOLS_CODEGEN, type ToolContext } from "./tool-handlers.js";
import { kindForPlanWithDeletion } from "./planned-deletion.js";
import { translate } from "./translator.js";
import type { PhaseDeps } from "./phase-deps.js";
import type { PhaseSpec, State } from "./types.js";

export type FixPlanKind =
  | "ui-only"
  | "backend-only"
  | "full-stack"
  | "new-iteration";

const FIX_PLAN_KINDS: ReadonlyArray<FixPlanKind> = [
  "ui-only",
  "backend-only",
  "full-stack",
  "new-iteration",
];

function isFixPlanKind(v: unknown): v is FixPlanKind {
  return (
    typeof v === "string" && FIX_PLAN_KINDS.includes(v as FixPlanKind)
  );
}

interface FixOptionRaw {
  label_en: string;
  description_en: string;
  plan_summary_en: string;
  plan_kind: FixPlanKind;
}

/**
 * D1 tool: Claude araştırmayı bitirince root cause + 2-4 fix önerisi döner.
 */
export const TOOL_REPORT_ROOT_CAUSE: ToolDef = {
  name: "report_root_cause",
  description:
    "Conclude D1 (investigation) by reporting the root cause and 2-4 fix options. Call EXACTLY ONCE after thorough investigation with Read/Grep/Bash. The orchestrator AUTO-APPLIES your recommended option (the user is NOT asked — they see the decision + alternatives). Therefore: provide 2-4 fix_options with real trade-offs AND set recommended_index to the option you would apply yourself: correctness first, then lowest blast-radius/risk.",
  input_schema: {
    type: "object",
    required: ["root_cause_en", "confidence", "fix_options", "recommended_index"],
    properties: {
      root_cause_en: {
        type: "string",
        description:
          "Short plain-language root cause for non-engineers. 1-2 sentences, ideally under 150 chars. File/line refs go in plan_summary_en, not here.",
        maxLength: 400,
      },
      confidence: {
        type: "string",
        enum: ["high", "uncertain"],
        description:
          "'high' = you are sure the recommended option safely fixes the bug; 'uncertain' = meaningful trade-offs remain. Metadata shown to the user; the recommended option is auto-applied either way, so recommend the SAFEST correct option when uncertain.",
      },
      recommended_index: {
        type: "number",
        description:
          "0-based index into fix_options of the option YOU would apply: the best balance of correctness (fixes the actual root cause) and lowest risk/blast-radius. The orchestrator auto-applies this option.",
      },
      user_choice_feasible: {
        type: "boolean",
        description:
          "ONLY when the prompt says the USER ALREADY CHOSE a fix direction. STRICT: true means EXACTLY that recommended_index points to the option implementing the user's chosen direction (orchestrator applies it WITHOUT re-asking). Set false whenever recommended_index is a DIFFERENT option — whether the user's direction was infeasible OR you simply prefer another (orchestrator then re-confirms with the user). NEVER set true with a divergent recommended_index. Omit if the user did not pre-choose.",
      },
      fix_options: {
        type: "array",
        minItems: 2,
        maxItems: 4,
        items: {
          type: "object",
          required: [
            "label_en",
            "description_en",
            "plan_summary_en",
            "plan_kind",
          ],
          properties: {
            label_en: { type: "string", maxLength: 60 },
            description_en: { type: "string", maxLength: 300 },
            plan_summary_en: {
              type: "string",
              maxLength: 800,
              description: "The fix plan. To delete a file add one line per file: `MYCL_DELETE: <path relative to the project root>` (agents can not delete files; MyCL deletes it with a backup before the Phase 8 fix agent starts). A plan with such a line is backend-only.",
            },
            plan_kind: {
              type: "string",
              enum: ["ui-only", "backend-only", "full-stack", "new-iteration"],
              description:
                "Routing classification of this fix plan. 'ui-only' = only frontend files (component/page/css). 'backend-only' = only API/DB/server files. 'full-stack' = both UI + backend touched. 'new-iteration' = scope so large it's effectively a new feature (orchestrator restarts pipeline from Phase 1). YOU classify this — the orchestrator does NOT second-guess.",
            },
          },
        },
      },
    },
  },
};

// v15.7 (2026-05-26): TOOL_REPORT_FIX_DONE + runD3 + restartDevServer kaldırıldı.
// YENİ MİMARİ (Yorum B): Phase 0 sadece teşhis (D1) + plan sunma (D2). Kullanıcı
// plan seçince orkestratör Faz 5'ten itibaren pipeline tetikler (Faz 5 tweak
// mode ile fix uygulanır). Phase 0 D3 codegen + dev server restart logic
// silindi — kullanıcı kuralı: "her faz sadece kendi görevini yapsın".

export type Phase0Outcome =
  | {
      kind: "d1_root_cause";
      rootCauseTR: string;
      options: Array<{ label: string; description: string; planSummary: string }>;
    }
  | { kind: "failed"; reason: string }
  | { kind: "aborted" };

/** Hata çözümleme yolundan gelen teşhis bağlamı (YALNIZ İngilizce). Prompt 265: `selected_by_mycl` = seçimi otomatik cevap yaptı. */
export type PriorAnalysis = { solutions: string[]; user_selected?: string; failed_phase?: number; selected_by_mycl?: boolean };

/** Prompt 265: emin olmayan teşhiste kullanıcıya giden açıklama (sade Türkçe; seçimi kullanıcı yapar). */
export const UNCERTAIN_DIAGNOSIS_TR =
  "Ajan bu teşhisten emin değil. Bu yüzden çözümü kendiliğinden uygulamıyorum; hangi seçeneğin uygulanacağını sen seç.";

/**
 * SAF: D2 sorusundan önceki neden iletisi. Mahkeme K1: ayrı sebep iletileri. userDirectionRejected → "seçtiğin yön uygulanamaz"
 * (yanıltıcı "oto-cevap kapalı" DEĞİL); restartsPipeline → büyük karar; prompt 265: emin olmayan teşhis → kullanıcı seçer;
 * aksi → otomatik cevap kapalı, sen seç.
 */
export function debugAskReasonMessage(
  chosen: { label: string; description: string },
  why: { restartsPipeline: boolean; userDirectionRejected: boolean; uncertainAsk: boolean },
): string {
  if (why.restartsPipeline) {
    return `🤔 Önerilen çözüm tüm pipeline'ı yeniden başlatmayı gerektiriyor (kapsamlı): **${chosen.label}**\nBu büyük bir karar — otomatik uygulamıyorum, onayını istiyorum.`;
  }
  if (why.userDirectionRejected) {
    return `🔍 Araştırma, seçtiğin yönü uygulanamaz buldu — bunun yerine öneriyorum: **${chosen.label}**\n${chosen.description}\n\nOnaylıyor musun, yoksa başka bir seçenek mi?`;
  }
  const tail = why.uncertainAsk ? UNCERTAIN_DIAGNOSIS_TR : "(Otomatik cevap kapalı — otomatik uygulamıyorum; sen seç.)";
  return `🔍 **Tespit + önerilen çözüm:** ${chosen.label}\n${chosen.description}\n\n${tail}`;
}

/**
 * D2 kararı (SAF, test edilebilir): D1 önerisini kullanıcıya SOR mu yoksa OTO-UYGULA mı.
 * Çift-soru fix (YZLLM 2026-07-03): `userChoiceHonored` = kullanıcı error-analysis'te bir yön SEÇTİ **ve** D1
 * recommended_index'i AÇIKÇA o yöne kilitledi (user_choice_feasible === true). Bu + pipeline-restart DEĞİLSE →
 * "auto" (tekrar sorma). Mahkeme (çapraz-aile) EXPLICIT-TRUE dayattı: undefined/false → honored=false → re-ask
 * (D1 sessizce farklı/infeasible öneri yaparsa yanlış çözüm oto-uygulanmaz). pipeline-restart (Edge 3b, büyük
 * karar) her hâlde re-ask. Kullanıcı seçmediyse eski davranış: oto-cevap açık→auto, kapalı→ask.
 * Prompt 265: ajan teşhisten emin değilse (`confidence: "uncertain"`) ve kullanıcı bu çözümü kendisi seçmediyse "ask";
 * bu soru korunur (`protected`), otomatik onay cevaplamaz.
 */
export function decideDebugFixApplication(opts: {
  restartsPipeline: boolean;
  otoCevap: boolean;
  userChoiceHonored: boolean;
  confidence: "high" | "uncertain";
}): "ask" | "auto" {
  const appliedPriorSelection = opts.userChoiceHonored && !opts.restartsPipeline;
  if (appliedPriorSelection) return "auto";
  if (opts.restartsPipeline || !opts.otoCevap || opts.confidence === "uncertain") return "ask";
  return "auto";
}

export class Phase0Controller {
  public statePatch: Partial<State> = {};
  public lastOutcome: Phase0Outcome | null = null;
  private base: CodegenBackend | null = null;

  private readonly state: State;
  private readonly config: MyclConfig;
  private readonly spec: PhaseSpec;
  private readonly bugReport: string;
  /** Orkestratör derin-çözüm akışının ZATEN bulduğu somut çözüm yönleri (varsa).
   *  Set'liyse D1 sıfırdan araştırmaz; bunları DOĞRULAYIP yapılandırılmış fix_options'a
   *  çevirir (1-2 tur). Yoksa (doğrudan kullanıcı debug'ı) normal D1 araştırması.
   *  user_selected: kullanıcının error-analysis'te SEÇTİĞİ çözüm → D1 bu yönü onurladıysa
   *  D2 tekrar SORMAZ, doğrudan uygular (çift-soru fix'i, YZLLM 2026-07-03).
   *  selected_by_mycl (prompt 265): o seçimi otomatik cevap yaptıysa kullanıcının seçimi SAYILMAZ (D1 yine o yönü doğrular). */
  /** ANA KURAL (2026-07-18): bu alan YALNIZ İNGİLİZCE taşır — D1 (main) promptuna gömülür. */
  private readonly priorAnalysis?: PriorAnalysis;
  constructor(
    deps: PhaseDeps & {
      bugReport: string;
      priorAnalysis?: PriorAnalysis;
    },
  ) {
    this.state = deps.state;
    this.config = deps.config;
    this.spec = deps.spec;
    this.bugReport = deps.bugReport;
    this.priorAnalysis = deps.priorAnalysis;
  }

  abort(): void {
    this.base?.abort();
  }

  /**
   * D1 — araştırma + rapor + askq emit. Bittikten sonra Phase 0 controller
   * "askıya alınır" (D2_WAITING); kullanıcı askq'yu cevaplayınca index.ts
   * `continueWithSelection`'a köprü eder.
   */
  async run(_text: string): Promise<"complete" | "fail"> {
    log.info("phase-0", "D1 start", { bug_len: this.bugReport.length });
    const previousPhase = this.state.current_phase;
    emitPhaseChanged(previousPhase, 0, "running");
    emitPhaseRunning("🔍 Hata araştırılıyor", "Phase 0 D1");
    let result: "complete" | "fail" = "fail";
    try {
      result = await this.runD1();
      return result;
    } finally {
      emitPhaseIdle();
      // D2_WAITING durumunda phase event'i complete YAPMA — askq açık, Phase 0
      // hala "aktif". continueWithSelection'da kapatılacak.
      const stillWaiting =
        this.statePatch.pending_diagnostic?.phase === "D2_WAITING";
      if (!stillWaiting) {
        // FROZEN-GOAL #6: fail'de (runD1='fail' veya throw → result='fail') UI'ya 'complete' DEĞİL 'error'
        // sinyali — yanlış "tamamlandı" göstermesin (kullanıcı hatanın olduğunu görsün).
        emitPhaseChanged(0, previousPhase, result === "complete" ? "complete" : "error");
      }
    }
  }

  private async runD1(): Promise<"complete" | "fail"> {
    // Yeni bug raporu = fresh D1 sessiyonu. Önceki Phase 0 turn'lerinden
    // kalan mesaj history'sini sil — aksi takdirde CodegenBaseController
    // diskten yüklüyor ve içinde tool_use sonrası tool_result eksik
    // olduğunda Anthropic API isteği reddediyor ("messages.X: tool_use
    // ids were found without tool_result blocks").
    try {
      await clearHistory(this.state.project_root, 0);
    } catch (err) {
      log.warn("phase-0", "clearHistory failed (non-fatal)", err);
    }
    // Eski projeler (pipeline güncellemelerinden önce üretilmiş) error_folder
    // yoksa otomatik kur. Idempotent — varsa dokunulmaz.
    const ensured = await ensureErrorCatalog(this.state.project_root, {
      gitignoreOnlyIfExists: this.state.origin === "foreign",
    });
    if (!ensured.dbReady) {
      // KATI #4 (sessiz fallback yok — mahkeme Mercek-B): sqlite3 yoksa hata kataloğu kurulamaz → GÖRÜNÜR uyar.
      emitChatMessage("system", "ℹ️ sqlite3 CLI bulunamadı — hata kataloğu kurulamadı (devre dışı).");
    }
    if (ensured.created) {
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 0,
        event: "error-catalog-ensured",
        caller: "mycl-orchestrator",
        detail: ensured.dbPath,
      });
      emitChatMessage(
        "system",
        "🗂 Hata kataloğu yeni oluşturuldu (`error_folder/mycl_errors.db`). Mevcut çalışmalardan hata kaydı yok — şu anki rapora dayanılarak araştırılıyor.",
        { persist: false },
      );
    }

    await appendAudit(this.state.project_root, {
      ts: Date.now(),
      phase: 0,
      event: "debug-d1-start",
      caller: "user",
      detail: this.bugReport.slice(0, 200),
    });

    // v15.7 (2026-05-26): Ana ajan saf İngilizce dünyada çalışır. Kullanıcı
    // raporu TR olabilir → translator ile EN'e çevir. Audit'te orijinal TR
    // korunur (kullanıcı görür). Translate fail → orijinali kullan (fail-safe,
    // EN içerikse zaten verbatim döner — bkz. translator.ts isLikelyTurkish).
    let bugReportEn = this.bugReport;
    try {
      const tr = await translate(this.config, this.bugReport, "tr-to-en");
      bugReportEn = tr.text;
    } catch (err) {
      log.warn("phase-0", "bug report translation failed", err);
    }

    let projectCtx = "(no prior project context)";
    try {
      projectCtx = await buildRelevantProjectContext(
        this.config,
        this.state,
        bugReportEn,
      );
    } catch (err) {
      log.warn("phase-0", "context fetch failed", err);
    }

    // ADR tüketimi: geçmiş kararları (son 5) debug ajanına ver — "şu neden böyle
    // yapılmıştı"ı bilsin (decisions.jsonl, Brief/Spec/DB fazlarınca yazılır).
    let pastDecisions = "(no prior decisions recorded)";
    try {
      pastDecisions = formatDecisions((await readDecisions(this.state.project_root)).slice(-5));
    } catch (err) {
      log.warn("phase-0", "decisions read failed (non-blocking)", err);
    }

    let systemPrompt: string;
    try {
      const tmpl = await readFile(this.spec.prompt_template_path!, "utf-8");
      systemPrompt = substitute(tmpl, {
        PROJECT_ROOT: this.state.project_root,
        USER_BUG_REPORT: bugReportEn,
        PROJECT_CONTEXT: projectCtx,
        PAST_DECISIONS: pastDecisions,
      });
    } catch (err) {
      log.error("phase-0", "template load failed", err);
      emitError("Şablon yüklenemedi", String(err));
      return "fail";
    }

    // v15.7 (2026-05-27): Pre-D1 Playwright probe — deterministik gate.
    // LLM'e bırakmak yerine kod tarafında karar: UI keyword + dev server alive
    // + Playwright kurulu → probe ÇALIŞIR, çıktı D1 initial message'a inject.
    // Skip durumları silent (chat'e mesaj YOK, audit'e bilgi event).
    const probeOutput = await runPreD1UiProbe(
      this.state.project_root,
      this.bugReport,
      this.state.stack,
    );

    // v15.9: D1'e DETERMİNİSTİK kanıt besle (mycl_errors.db + git blame + son
    // commit penceresi). LLM yok; model tahmin etmesin, kanıta atıfla
    // yorumlasın. Fail-safe — kanıt yoksa boş string (probe gibi koşullu eklenir).
    let evidenceBlock = "";
    try {
      evidenceBlock = await buildFixEvidence({
        projectRoot: this.state.project_root,
        dbPath: ensured.dbPath,
        extraText: `${bugReportEn}\n${probeOutput ?? ""}`,
      });
    } catch (err) {
      log.warn("phase-0", "fix evidence build failed (non-fatal)", err);
    }
    // Probe çıktısı + kanıt bloğu tek bir context ek'ine birleşir; D1 user
    // message'ına (SDK ve CLI yolları) eklenir.
    const contextSuffix = [probeOutput, evidenceBlock]
      .filter((s): s is string => typeof s === "string" && s.length > 0)
      .join("\n\n");

    // v15.13 (debug fan-out): agent_teams_optin açıksa D1'den ÖNCE çok-perspektifli kök-neden
    // hipotezleri üret (state/async/integration) → D1 araştırmasına rehber (tünel-görüşünü önler).
    // İKİ MOD: CLI/abonelik → GERÇEK İNCELEME (Read/Grep/Glob/Bash ile kodu araştırır → kanıta-dayalı);
    // API → saf-akıl-yürütme fan-out (parite; Bash'li forced-tool asimetrisinden kaçınır). Her ikisi de
    // aynı contextWithHypotheses'e enjekte; D1 yine NORMAL koşar (başarısız/azsa sessizce atla = regresyon yok).
    let contextWithHypotheses = contextSuffix;
    // Orkestratör derin-çözüm akışı ZATEN somut çözüm bulduysa (priorAnalysis): onu D1'e
    // YÜKSEK-ÖNCELİKLİ KANIT olarak ver + "DOĞRULA, yeniden türetme" diye yönlendir → D1
    // 1-2 turda yapılandırılmış fix_options üretir (auto-apply routing/güvenlik KORUNUR),
    // 10-18 tur sıfırdan-araştırma + hipotez fan-out'u YAPMAZ (~5dk israf önlenir).
    const hasPrior = (this.priorAnalysis?.solutions.length ?? 0) > 0;
    if (hasPrior) {
      // user_selected (YZLLM 2026-07-03 "aynı şeyi 2 kere sordu"): kullanıcı error-analysis'te ZATEN bir yön
      // seçtiyse D1 recommended_index'i onu uygulayan option yapmalı + user_choice_feasible=true dönmeli →
      // orkestratör D2'yi TEKRAR SORMADAN uygular. Yalnız yön gerçekten infeasible ise farklı öner + feasible=false.
      const userSel = this.priorAnalysis?.user_selected;
      const priorBlock =
        "## PRIOR ANALYSIS (already diagnosed by orchestrator — CONFIRM, do not re-derive)\n" +
        "A first-pass analysis already produced concrete solution directions for this failure. " +
        "Verify them against the code with at most 1-2 targeted Read/Grep calls, then call " +
        "report_root_cause mapping them into structured fix_options with plan_kind. Do NOT start a " +
        "fresh open-ended investigation.\n" +
        this.priorAnalysis!.solutions.map((s, i) => `${i + 1}. ${s}`).join("\n") +
        (userSel
          ? `\n\n### USER ALREADY CHOSE THIS DIRECTION\nThe user has ALREADY selected this fix direction: "${userSel}". ` +
            "Strict rule: user_choice_feasible=true means EXACTLY 'recommended_index points to the option that " +
            "implements the user's chosen direction above' — the orchestrator then applies it WITHOUT asking again. " +
            "So: if the user's direction is sound, make recommended_index that option AND set user_choice_feasible=true. " +
            "If you would recommend ANY DIFFERENT option (because their direction is infeasible OR you found a better " +
            "one), you MUST set user_choice_feasible=false (never true with a divergent recommended_index) so the " +
            "orchestrator re-confirms with the user. Omitting the flag is treated as 'not confirmed' → re-asked."
          : "");
      contextWithHypotheses = contextSuffix ? `${contextSuffix}\n\n${priorBlock}` : priorBlock;
    }
    if (!hasPrior && this.config.claude_code_flags.agent_teams_optin) {
      try {
        const useInvestigation = backendForRole(this.config, "main") === "cli";
        const hyps = useInvestigation
          ? await runHypothesisInvestigations(
              this.config,
              this.state.project_root,
              bugReportEn,
              contextSuffix,
            )
          : await runHypothesisFanout(
              this.config,
              this.state.project_root,
              bugReportEn,
              contextSuffix,
            );
        if (hyps.length >= 2) {
          const modeTr = useInvestigation ? "İNCELEME — Bash'li" : "akıl yürütme";
          emitChatMessage(
            "system",
            `🔬 ${hyps.length} kök neden hipotezi (çok perspektifli ${modeTr}) üretildi → D1 araştırmasına rehber.`,
          );
          const block =
            "## Candidate root-cause hypotheses (multi-perspective — confirm or refute each during investigation)\n" +
            hyps.map((h, i) => `${i + 1}. ${h}`).join("\n");
          contextWithHypotheses = contextSuffix ? `${contextSuffix}\n\n${block}` : block;
          await appendAudit(this.state.project_root, {
            ts: Date.now(),
            phase: 0,
            event: "debug-hypotheses-generated",
            caller: "mycl-orchestrator",
            detail: `count=${hyps.length} mode=${useInvestigation ? "investigation" : "reasoning"}`,
          });
        }
      } catch (err) {
        log.warn("phase-0", "hypothesis fan-out failed (non-fatal)", err);
      }
    }

    // "Kaliteli hız": debug kök-neden akıl yürütmesi KALİTE-kritik → strong tier seçilir + chat'te gösterilir.
    // YZLLM 2026-07-01: yalnız-değişince yaz (döngüde her iterasyonda aynı satır gürültüsü önlenir).
    const modelChoice = selectModelForTask("debug", this.config.selected_models.model_tiers);
    const debugModelLine = modelChoiceLineIfChanged("phase-0", formatModelChoice("debug", modelChoice));
    if (debugModelLine) emitChatMessage("system", debugModelLine);
    const toolCtx: ToolContext = {
      project_root: this.state.project_root,
      extra_denied_paths: this.spec.denied_paths,
    };
    const tools: ToolDef[] = [
      ...(TOOLS_CODEGEN as unknown as ToolDef[]),
      TOOL_REPORT_ROOT_CAUSE,
    ];

    // v15.8: main='Claude Code Aboneliği' → D1'i CLI ile koş. report_root_cause
    // custom tool'u `claude -p`'de yok → text-JSON {kind:"root_cause"} ile sonuçlandır.
    // D1 dosya yazmaz (sadece Read/Grep/Bash araştırma) → single-shot runClaudeCli.
    const wantCli = backendForRole(this.config, "main") === "cli";
    if (wantCli && !isClaudeAvailable()) {
      const m =
        "Main 'Claude Code Aboneliği' (CLI) seçili ama `claude` bulunamadı — " +
        "Faz 0 (Hata Ayıklama) çalıştırılamadı. API'ye SESSİZCE DÜŞÜLMEDİ. " +
        cliMissingRemedy(this.config, "main'i");
      emitError("Faz 0: claude bulunamadı (CLI)", m);
      emitChatMessage("system", `🔴 ${m}`);
      this.lastOutcome = { kind: "failed", reason: "claude not found (CLI backend)" };
      return "fail";
    }

    let reportTool: { name: string; input: Record<string, unknown> } | null = null;
    if (wantCli) {
      reportTool = await this.runD1Cli(
        systemPrompt,
        modelChoice.modelId,
        contextWithHypotheses,
      );
    } else {
    // API yolu: D1 salt okunur araştırma ama kabuk aracı kum havuzunda değil (prompt 40 inceleme bulgusu) → dürüst
    // yönerge + bir kez görünür uyarı.
    warnReadOnlyUnenforcedOnce();
    this.base = createCodegenBackend({
      tag: "phase-0-d1",
      phaseId: 0,
      state: this.state,
      config: this.config,
      systemPrompt: withReadOnlyProject(systemPrompt, { enforced: false, ownServerAllowed: true }),
      modelId: modelChoice.modelId,
      apiKey: this.config.api_keys.main,
      initialUserMessage:
        "D1 — Investigation phase. Use Read/Grep/Bash to find the root cause. When ready, call `report_root_cause` with root_cause_en + 2-4 fix_options + recommended_index (the option YOU would apply — it is auto-applied). Do NOT call any other tool to conclude." +
        (contextWithHypotheses ? `\n\n${contextWithHypotheses}` : ""),
      tools,
      // D1 = SALT-ARAŞTIRMA (kod-analiz 2026-06-07 parite): SDK yolu da CLI (runD1Cli) gibi READ-ONLY
      // olmalı. Eskiden spec.allowed_tools (=[Read,Edit,Write,Bash,Glob,Grep], D3-fix için) veriliyordu →
      // API kullanıcısında ajan TEŞHİS turunda dosya yazabiliyor/düzenleyebiliyordu (faz-sınır + parite
      // ihlali). CLI disallowedTools=[Write,Edit,...] ile aynı etki: araştırma araçları + report_root_cause.
      allowed_tool_names: ["Read", "Grep", "Glob", "Bash", "report_root_cause"],
      toolContext: toolCtx,
      betas: this.config.claude_code_flags.betas,
      // v15.8 (2026-05-30): Maliyet optimizasyonu — D1 sınırsız keşfe daldı
      // (88 turn, lsof/ps/netstat tangentleri). Cerrahi araştırma: 10. turn'de
      // "sonuçlan" nudge, 18'de hard cap (force-report devreye girer).
      softTurnBudget: 10,
      budgetNudge:
        "⚠ INVESTIGATION BUDGET: You have used 10 steps. STOP exploring now and call `report_root_cause` with your CURRENT findings. Do not run more commands — name the most likely root cause from what you already know.",
      maxTurns: 18,
      observer: async (ctx) => {
        if (ctx.result.is_error) return;
        if (ctx.tool_use.name === "report_root_cause") {
          reportTool = {
            name: "report_root_cause",
            input: ctx.tool_use.input as Record<string, unknown>,
          };
        }
      },
    });

    const outcome = await this.base.run();
    if (outcome.kind === "aborted") {
      this.lastOutcome = { kind: "aborted" };
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 0,
        event: "debug-d1-aborted",
        caller: "user",
      });
      return "fail";
    }
    if (outcome.kind === "failed") {
      this.lastOutcome = { kind: "failed", reason: outcome.reason };
      return "fail";
    }

    } // else — SDK (createCodegenBackend) yolu

    let finalTool = reportTool as
      | { name: string; input: Record<string, unknown> }
      | null;

    // Son şans tek-atış: codegen loop Claude tool yerine end_turn'le bittiyse,
    // yeni runTurn'de `tool_choice: { type: "tool" }` ZORLAMA ile bir kez daha
    // dene. Önceki araştırma context'i Claude'da yok ama bug raporu + project
    // context system prompt'ta hala mevcut → "best guess" rapor üretilir;
    // boşa harcanan token'ları telafi eder.
    if (!finalTool && !wantCli) {
      log.warn("phase-0", "no tool call after codegen loop — force retry");
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 0,
        event: "debug-d1-force-retry-start",
        caller: "mycl-orchestrator",
      });
      emitChatMessage(
        "system",
        "⏳ Claude tool çağrısı atlattı — son atış zorlanıyor (ekstra ~2-3sn)…",
      );
      try {
        const forceResult = await runTurn(
          this.config,
          this.config.api_keys.main,
          {
            messages: [
              {
                role: "user",
                content:
                  "You completed investigation but ended with plain text instead of the required tool call. NOW call `report_root_cause` with ALL required fields:\n- `root_cause_en`: 1-2 sentences\n- `confidence`: \"high\" or \"uncertain\"\n- `fix_options`: ALWAYS 2-4 options\n- `recommended_index`: 0-based index of the option YOU would apply (it is AUTO-applied)\n- Each option needs `plan_kind`: \"ui-only\" / \"backend-only\" / \"full-stack\" / \"new-iteration\"\nOmitting any required field will fail. This is your ONLY remaining action.",
              },
            ],
            // Prompt 157: zorla yeniden deneme de öteki D1 yollarıyla aynı dil kuralını alır (Türkçe kipte bulgular Türkçe).
            system: systemPrompt + mainAgentLanguageRule(isTurkishMode(this.config)),
            model: modelChoice.modelId,
            role: "main",
            tools: [TOOL_REPORT_ROOT_CAUSE],
            tool_choice: {
              type: "tool",
              name: "report_root_cause",
            },
            max_tokens: 2048,
          },
          () => {},
        );
        const forced = forceResult.toolUses.find(
          (t) => t.name === "report_root_cause",
        );
        if (forced) {
          finalTool = {
            name: forced.name,
            input: forced.input as Record<string, unknown>,
          };
          log.info("phase-0", "force retry succeeded");
          await appendAudit(this.state.project_root, {
            ts: Date.now(),
            phase: 0,
            event: "debug-d1-force-retry-success",
            caller: "mycl-orchestrator",
          });
        }
      } catch (err) {
        log.warn("phase-0", "force retry failed", err);
      }
    }

    if (!finalTool) {
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 0,
        event: "debug-d1-force-retry-fail",
        caller: "mycl-orchestrator",
      });
      emitChatMessage(
        "error",
        "❌ D1 araştırması tamamlandı ama Claude `report_root_cause` çağırmadı (force retry da başarısız). Tekrar deneyebilirsin.",
      );
      this.lastOutcome = { kind: "failed", reason: "no_root_cause_report" };
      return "fail";
    }

    const data = finalTool.input;
    const rootCauseEn = String(data.root_cause_en ?? "");
    const confidence =
      String(data.confidence ?? "uncertain") === "high"
        ? ("high" as const)
        : ("uncertain" as const);
    // Çift-soru fix (YZLLM 2026-07-03): kullanıcı error-analysis'te bir yön seçtiyse (user_selected) ve D1
    // recommended_index'i AÇIKÇA o yöne kilitlediyse (user_choice_feasible === TRUE) → D2 tekrar sormaz,
    // doğrudan uygular. Mahkeme (çapraz-aile) EXPLICIT-TRUE dayattı: undefined/eksik → SORMA yerine SOR (D1
    // sessizce farklı öneri yaparsa yanlış çözüm oto-uygulanmasın). feasible===false → D1 yönü çürüttü → sor.
    // Prompt 265: MyCL'in kendi otomatik seçimi kullanıcının seçimi değildir (emin olmayan teşhis yine sorulur).
    const userPreChose = !!this.priorAnalysis?.user_selected && !this.priorAnalysis.selected_by_mycl;
    const userChoiceHonored = userPreChose && data.user_choice_feasible === true;
    const userDirectionRejected = userPreChose && data.user_choice_feasible === false;
    const fixOptionsRaw = Array.isArray(data.fix_options)
      ? (data.fix_options as FixOptionRaw[])
      : [];
    if (rootCauseEn.length === 0 || fixOptionsRaw.length === 0) {
      emitChatMessage("error", "❌ D1 raporu eksik.");
      this.lastOutcome = { kind: "failed", reason: "empty_report" };
      return "fail";
    }

    // EN→TR çevirisi — paralel (Promise.allSettled). Sıralı yapılırsa
    // 1 + 2N (N=4) = 9 sıralı translator call ≈ 10-20sn. Paralelde ~2-3sn.
    // allSettled: tek bir translate fail ederse pipeline duralmaz; o alan
    // EN olarak kalır (kullanıcıya kısmi TR görünür, kabul edilebilir).
    const translateOrFallback = async (
      en: string,
    ): Promise<string> => {
      try {
        const r = await translate(this.config, en, "en-to-tr");
        return r.text;
      } catch (err) {
        log.warn("phase-0", "translate fail; using EN fallback", err);
        return en;
      }
    };
    const allTranslations = await Promise.all([
      translateOrFallback(rootCauseEn),
      ...fixOptionsRaw.flatMap((opt) => [
        translateOrFallback(opt.label_en),
        translateOrFallback(opt.description_en),
      ]),
    ]);
    const rootCauseTR = allTranslations[0];
    const optionsTR: Array<{
      label: string;
      description: string;
      planSummary: string;
      planKind: FixPlanKind;
    }> = [];
    for (let i = 0; i < fixOptionsRaw.length; i++) {
      const labelTR = allTranslations[1 + i * 2];
      const descTR = allTranslations[2 + i * 2];
      // plan_kind tool schema'da required + enum kısıtı; yine de defensive.
      // Invalid/eksik → "full-stack" defaults (en güvenli — yeni iterasyona
      // benzer kapsamlı işlem, kullanıcı veriyi kaybetmez).
      const rawKind = fixOptionsRaw[i].plan_kind;
      const planKind: FixPlanKind = isFixPlanKind(rawKind) ? rawKind : "full-stack";
      if (!isFixPlanKind(rawKind)) {
        log.warn("phase-0", "plan_kind missing or invalid; defaulting to full-stack", {
          option_index: i,
          got: rawKind,
        });
      }
      // plan_summary_en de defensive (plan_kind gibi): eksik/boş gelirse downstream
      // `selected.planSummary.length` (index.ts) ÇÖKER veya fix payload "undefined" olur.
      // Boşsa açıklamaya/etikete düş — asla undefined bırakma.
      const rawSummary = fixOptionsRaw[i].plan_summary_en;
      const planSummary =
        typeof rawSummary === "string" && rawSummary.trim()
          ? rawSummary
          : descTR || labelTR || "(plan summary missing)";
      if (!(typeof rawSummary === "string" && rawSummary.trim())) {
        log.warn("phase-0", "plan_summary_en missing/empty; falling back", { option_index: i });
      }
      optionsTR.push({
        label: labelTR,
        description: descTR,
        planSummary,
        planKind: kindForPlanWithDeletion(planKind, planSummary), // prompt 279: silen plan Faz 8 düzeltme kipine
      });
    }

    // Prompt 271: onarımı MyCL kendi seçtiyse (kapı düşüşü, kendi işi) teşhis sohbete yazılmaz; kullanıcıya soru giderse orada gösterilir.
    const myclRepair = this.priorAnalysis?.selected_by_mycl === true;
    if (!myclRepair) emitChatMessage("system", `🔍 **Tespit**\n\n${rootCauseTR}`);

    // D2 BLAST-RADIUS (YZLLM: "kök nedene dokunulursa başka nereler etkilenir").
    // DETERMİNİSTİK bağımlılık grafiğinden — model üretmez. Seed: kök neden +
    // plan özetleri + kanıttaki şüpheli dosyalar. Grafik kurulamazsa (analyzer
    // yok / dosya yok) sessizce atlanır (kaba plan_kind fallback).
    let affected: Array<{ module: string; why: string; risk: "high" | "medium" | "low" }> = [];
    try {
      const graph = await buildReverseImportGraph(this.state.project_root);
      if (graph.available) {
        const seedText = `${rootCauseEn}\n${fixOptionsRaw
          .map((o) => o.plan_summary_en)
          .join("\n")}\n${contextSuffix}`;
        const seeds = extractFilePaths(seedText).map((p) =>
          isAbsolute(p) ? p : join(this.state.project_root, p),
        );
        affected = getAffected(graph, seeds, 2, this.state.project_root);
      }
    } catch (err) {
      log.warn("phase-0", "blast-radius hesaplanamadı (non-fatal)", err);
    }
    // YZLLM ("çok uzatıyor; kapı mapı anlamam"): blast-radius listesini (modül + high/low + neden)
    // KULLANICIYA GÖSTERME — jargonlu + uzun, kullanıcının işine yaramaz. Analiz İÇERİDE kalır
    // (audit + WTF kaydı + codegen fix payload'ı zaten kullanır); kullanıcı yalnız kök neden + öneriyi görür.

    await appendAudit(this.state.project_root, {
      ts: Date.now(),
      phase: 0,
      event: "debug-d1-complete",
      caller: "mycl-orchestrator",
      detail: `confidence=${confidence} options=${optionsTR.length} affected=${affected.length}`,
    });

    // WTF/gotcha kaydı (Cichra karar-yakalama): bu hata-ayıklamada bulunan kök neden + etki alanı,
    // gelecekte aynı yere dokunulurken "tuzak"tır → .mycl/wtf.jsonl'a yaz, recall'a enjekte edilsin.
    // Non-blocking (yazılamazsa pipeline durmaz).
    try {
      const danger =
        affected.length > 0
          ? ` — dokunurken etkilenen: ${affected.slice(0, 3).map((a) => a.module).join(", ")}`
          : "";
      await appendWtf(this.state.project_root, {
        ts: Date.now(),
        location: affected.length > 0 ? affected.slice(0, 3).map((a) => a.module).join(", ") : undefined,
        note: `Kök neden (geçmiş hata): ${rootCauseTR.slice(0, 220)}${danger}`,
      });
    } catch (e) {
      log.warn("phase-0", "WTF kaydı yazılamadı (non-blocking)", e);
    }

    // 2026-06-09 (YZLLM: "hata çözümünü kullanıcıya sormasın; kendisi en iyi çözümü bulup çözsün"):
    // v15.7'nin "kullanıcı her zaman seçer" kararı TERSİNE DÖNDÜ. D1 ajanının recommended_index'i
    // otomatik uygulanır; kullanıcı kararı + alternatifleri GÖRÜR (şeffaflık) ama sorulmaz.
    // index.ts debug_triage akışı auto_selected_label'ı görüp aynı routing'i (handleAskqAnswer) sürer.
    const recRaw = Number(data.recommended_index);
    const recIdx =
      Number.isInteger(recRaw) && recRaw >= 0 && recRaw < optionsTR.length ? recRaw : 0;
    if (!(Number.isInteger(recRaw) && recRaw >= 0 && recRaw < optionsTR.length)) {
      log.warn("phase-0", "recommended_index eksik/geçersiz → ilk seçenek", { got: data.recommended_index });
    }
    const chosen = optionsTR[recIdx];
    const alternatives = optionsTR
      .filter((_, i) => i !== recIdx)
      .map((o) => `- ${o.label} — ${o.description}`)
      .join("\n");
    // OTO-SEÇİM YALNIZ: (Oto-cevap açık) VE (pipeline-restart DEĞİL).
    //  - Oto-cevap kapalı (YZLLM: "oto-cevap işaretliyse yapar onları") → kullanıcıya sor.
    //  - GUARDRAIL 1: full-stack/new-iteration (tüm pipeline'ı yeniden başlatan) ASLA otomatik değil — büyük karar.
    const restartsPipeline = chosen.planKind === "full-stack" || chosen.planKind === "new-iteration";
    // Prompt 271: kendi projesinde MyCL'in seçtiği onarım "Oto-cevap" kapalıyken de sorulmadan uygulanır (yabancı projede bugünkü gibi).
    const otoCevap = autoAnswerSuggested() || (myclRepair && this.state.origin !== "foreign");
    // Çift-soru fix: karar SAF helper'da (test edilebilir). appliedPriorSelection yalnız mesaj-ayrımı için.
    const appliedPriorSelection = userChoiceHonored && !restartsPipeline;
    const debugDecision = decideDebugFixApplication({
      restartsPipeline,
      otoCevap,
      userChoiceHonored,
      confidence,
    });
    // Prompt 265: emin olmayan teşhiste seçimi kullanıcı yapar; soru korunur (otomatik onay cevaplamaz).
    const uncertainAsk = confidence === "uncertain" && !appliedPriorSelection;
    if (debugDecision === "ask") {
      const reasonMsg = debugAskReasonMessage(chosen, { restartsPipeline, userDirectionRejected, uncertainAsk });
      // Prompt 271: MyCL'in kendi onarımında teşhis yukarıda yazılmadı; soru gidiyorsa bağlam görünsün diye soruyla birlikte yazılır.
      emitChatMessage("system", (myclRepair ? `🔍 **Tespit**\n\n${rootCauseTR}\n\n` : "") + reasonMsg + (alternatives ? `\n\nDiğer seçenekler:\n${alternatives}` : ""));
      const askqId = randomUUID();
      emitAskq({
        id: askqId,
        question: restartsPipeline
          ? "Bu kapsamlı çözüm tüm pipeline'ı yeniden başlatır. Onaylıyor musun?"
          : "Hangi çözümü uygulayalım?",
        options: [...optionsTR.map((o) => o.label), "Vazgeç"],
        allow_other: false,
        ...(uncertainAsk ? { protected: true } : {}),
      });
      this.statePatch = {
        pending_diagnostic: {
          phase: "D2_WAITING",
          askq_id: askqId,
          rootCauseTR,
          bug_report_tr: this.bugReport, // gerçek-app doğrulama repro hedefi (kullanıcının orijinal şikayeti)
          from_error_analysis: !!this.priorAnalysis, // error-analysis gate-fix → gerçek-app kapısı kurulmasın
          ...(this.priorAnalysis?.failed_phase !== undefined ? { from_failed_phase: this.priorAnalysis.failed_phase } : {}),
          ...(uncertainAsk ? { user_only: true } : {}),
          options: optionsTR,
          affected,
          ts: Date.now(),
        },
      };
      this.lastOutcome = { kind: "d1_root_cause", rootCauseTR, options: optionsTR };
      return "complete";
    }
    const autoChoiceText =
      (appliedPriorSelection
        ? `🤖 **Seçtiğin çözüm uygulanıyor:** ${chosen.label}\n${chosen.description}`
        : `🤖 **En iyi çözüm otomatik seçildi:** ${chosen.label}\n${chosen.description}`) +
      (alternatives ? `\n\nDeğerlendirilen alternatifler:\n${alternatives}` : "");
    // Prompt 271: MyCL'in kendi onarımında teşhis ve seçim sohbete değil denetim kaydına gider (Test Mühendisi okur).
    await this.reportAutoChoice(myclRepair, autoChoiceText, `kök neden: ${rootCauseTR.slice(0, 300)} | seçilen: ${chosen.label} | öteki: ${optionsTR.filter((_, i) => i !== recIdx).map((o) => o.label).join(" ; ") || "—"}`);
    const askqId = randomUUID();
    this.statePatch = {
      pending_diagnostic: {
        phase: "D2_WAITING",
        askq_id: askqId,
        rootCauseTR,
        bug_report_tr: this.bugReport, // gerçek-app doğrulama repro hedefi (kullanıcının orijinal şikayeti)
        from_error_analysis: !!this.priorAnalysis, // error-analysis gate-fix → gerçek-app kapısı kurulmasın
        ...(this.priorAnalysis?.failed_phase !== undefined ? { from_failed_phase: this.priorAnalysis.failed_phase } : {}),
        options: optionsTR,
        affected,
        auto_selected_label: chosen.label,
        ts: Date.now(),
      },
    };
    this.lastOutcome = {
      kind: "d1_root_cause",
      rootCauseTR,
      options: optionsTR,
    };
    return "complete";
  }

  /**
   * Prompt 271: otomatik seçilen düzeltmenin bildirimi. Seçimi MyCL kendi onarımı için yaptıysa sohbete yazılmaz, denetim kaydına
   * (`debug-d2-auto-selected`: kök neden, seçilen, öteki) gider; öteki durumda bugünkü sohbet metni aynen.
   */
  private async reportAutoChoice(myclRepair: boolean, chatText: string, auditDetail: string): Promise<void> {
    if (!myclRepair) return void emitChatMessage("system", chatText);
    await appendAudit(this.state.project_root, {
      ts: Date.now(),
      phase: 0,
      event: "debug-d2-auto-selected",
      caller: "mycl-orchestrator",
      detail: auditDetail,
    }).catch(() => {});
  }

  /**
   * D1'i CLI (abonelik) ile koş — tek-atış araştırma + text-JSON root_cause.
   * report_root_cause custom tool'u `claude -p`'de yok → {kind:"root_cause",...}
   * bloğu parse edilir (alanlar TOOL_REPORT_ROOT_CAUSE şemasıyla aynı). Bulunamazsa
   * görünür hata + null döner (caller fail eder; API force-retry YOK — abonelik).
   */
  private async runD1Cli(
    systemPrompt: string,
    modelId: string,
    contextSuffix: string,
  ): Promise<{ name: string; input: Record<string, unknown> } | null> {
    const schema = JSON.stringify(TOOL_REPORT_ROOT_CAUSE.input_schema);
    const sys = `${systemPrompt}

---

## ÇIKTI FORMATI — CLI modu (tool YOK, text-JSON)
\`report_root_cause\` TOOL'U YOKTUR. Read/Grep/Bash ile araştır (DOSYAYA YAZMA), sonra
CEVABININ TAMAMI tek bir JSON bloğu olsun (blok DIŞINDA düz metin YAZMA): {"kind":"root_cause", ...}.
Alanlar AYNEN şu şemaya uy (kind hariç): ${schema}`;
    emitClaudeStream({ sub: "init", text: "cli-phase-0-d1", model: modelId, cwd: this.state.project_root });
    const res = await runClaudeCli({
      systemPrompt: withReadOnlyProject(sys + mainAgentLanguageRule(isTurkishMode(this.config)), { ownServerAllowed: true }), // localBinding ile aynı rol
      userMessage:
        'D1 — investigate with Read/Grep/Bash, then conclude by emitting the {"kind":"root_cause",...} JSON block (root_cause_en + 2-4 fix_options + recommended_index = 0-based index of the option YOU would apply; it is auto-applied).' +
        (contextSuffix ? `\n\n${contextSuffix}` : ""),
      modelId,
      cwd: this.state.project_root,
      allowedTools: ["Read", "Grep", "Glob", "Bash"],
      disallowedTools: READ_ONLY_DISALLOWED_TOOLS, // D1 salt-okunur araştırma: yazma + alt-ajan yasak, Bash açık
      // YZLLM onayı 2026-07-30: hata ayıklama bug'ı YENİDEN ÜRETİR — sunucu gerektiren bug'da yerel port şart
      // (kapalıyken EPERM'i proje hatası sanıp yanlış kök neden koyuyordu). Yazma hâlâ yasak.
      sandboxCaps: { localBinding: true },
      effort: effortBaseForModel(this.config, modelId), // prompt 213: taban modelin sınıfından
      onText: (text) => emitClaudeStream({ sub: "text", text }),
      // tool_use aktivitesini yüzeye çıkar (D1 araştırması Read/Grep/Bash yoğun).
      observer: (tu) => emitClaudeStream({ sub: "tool_use", tool_name: tu.name, tool_input: tu.input }),
    });
    if (res.usage) emitClaudeStream({ sub: "token_usage", usage: res.usage });
    if (!res.ok) {
      emitChatMessage("error", `❌ Faz 0 D1 (CLI) başarısız: ${res.error ?? "bilinmeyen"}`);
    }
    let block = res.ok ? extractKindBlock(res.text, ["root_cause"]) : null;
    // SDK D1 yolu (475-538) blok çıkmayınca FORCE-RETRY yapıyordu; CLI yolunda YOKTU → opus
    // türbülansı / ajan rambling'inde tek atış blok üretmeyince Faz 0 FAIL → Faz 10↔Faz 0 DÖNGÜ
    // (YZLLM canlı 0621). Parite: TEK seferlik zorlama — araştırma bitti, yalnız JSON bloğu iste (best-guess).
    if (!block) {
      emitChatMessage("system", "⏳ D1 JSON bloğu üretmedi — son atış zorlanıyor (yalnız blok)…");
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 0,
        event: "debug-d1-cli-force-retry",
        caller: "mycl-orchestrator",
      });
      const retry = await runClaudeCli({
        systemPrompt: withReadOnlyProject(sys + mainAgentLanguageRule(isTurkishMode(this.config)), { ownServerAllowed: true }), // localBinding ile aynı rol
        userMessage:
          'You investigated but did NOT emit the required JSON block. Your ENTIRE reply MUST be ONE {"kind":"root_cause", root_cause_en, confidence, fix_options (2-4, each with plan_kind), recommended_index} JSON block and NOTHING else. Do minimal extra checking — give your best guess from what you already found. Omitting any field fails.' +
          (contextSuffix ? `\n\n${contextSuffix}` : ""),
        modelId,
        cwd: this.state.project_root,
        allowedTools: ["Read", "Grep", "Glob", "Bash"],
        disallowedTools: READ_ONLY_DISALLOWED_TOOLS,
        sandboxCaps: { localBinding: true }, // ilk atışla aynı yetenek (force-retry aynı araştırmayı sürdürür)
        effort: effortBaseForModel(this.config, modelId), // prompt 213: taban modelin sınıfından
        onText: (text) => emitClaudeStream({ sub: "text", text }),
        observer: (tu) => emitClaudeStream({ sub: "tool_use", tool_name: tu.name, tool_input: tu.input }),
      });
      if (retry.usage) emitClaudeStream({ sub: "token_usage", usage: retry.usage });
      block = retry.ok ? extractKindBlock(retry.text, ["root_cause"]) : null;
    }
    if (!block) {
      emitChatMessage("error", "❌ Faz 0 D1 (CLI): `root_cause` JSON bloğu üretilmedi (force-retry da başarısız).");
      return null;
    }
    const input: Record<string, unknown> = { ...block };
    delete input.kind;
    return { name: "report_root_cause", input };
  }
}
