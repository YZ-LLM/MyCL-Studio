// MyCL v14 orchestrator entry.
//
// Tauri shell bu process'i spawn eder. stdin'den NDJSON komutlar gelir,
// stdout'a NDJSON event'ler yazılır. Bu modül komut yönlendiricisi ve
// session sahibi.

import { App, type IncomingCommand } from "./app.js";
import { IpcRouter } from "./ipc-router.js";
import {
  ModelSelectionMissingError,
  hasApiKeys,
  rolesForcedToSubscription,
  loadConfig,
  persistApiKeys,
  hasUsableKeysAfterMerge,
  persistAgentBackends,
  persistFeatures,
  persistPhase8Writer,
  persistSelectedModels,
  persistDeclinedModelUpgrade,
  readAgentBackends,
  readClaudeCodeFlags,
  mergeTierEffort,
  mergeTierUltracode,
  tierUltracodeNotice,
  readFeatures,
  readPhase8Writer,
  readSelectedModels,
  orchestratorModelId,
  type AgentBackends,
  type ApiKeys,
  type ClaudeCodeFlags,
  type Phase8WriterConfig,
  type SelectedModels,
} from "./config.js";
import { listOllamaModels } from "./ollama.js";
import { heatGuardStatus, type HeatGuardStatus } from "./heat-guard.js";
import { loadOrInit, save as saveState } from "./state.js";
import { ensurePendingIterationDir, currentSpecPath, specRequiredMessage } from "./devs-paths.js";
import { readSpecForGate, saveApprovedSpec, verifyApprovedSpec } from "./phase-artifacts.js";
import {
  runBehaviorConsentGate,
  resolveConsentAnswer,
  isConsentAskqId,
  askImpactDecision,
  impactAlreadyApproved,
  recordImpactApprovals,
  askConsentChoice,
} from "./behavior-consent-gate.js";
import { readBehaviorConsent } from "./behavior-consent.js";
import { parseReviseNotes, stashReviseNotes } from "./revise-notes.js";
import {
  runForeignWriteConsentGate,
  resolveForeignWriteConsent,
  isForeignWriteConsentAskqId,
  seedFilesFromText,
  describeTouchedForFiles,
} from "./foreign-write-consent.js";
import { extractFilePaths, extractSourceLocations } from "./fix/evidence.js";
import { finalizeDevsArtifacts } from "./devs-finalize.js";
import { refreshDevsSpecs } from "./devs-spec-refresh.js";
import { clearHistory } from "./history.js";
import { appendAbandonedIntent } from "./abandoned-intents.js";
import {
  appendAudit as appendAuditModule,
  appendCost,
  appendAcceptedFinding,
  auditLogPath,
  acceptedFindingsPath,
  readCosts,
  readAuditLog,
  readAuditLogTail,
  readFirstAuditTimestamp,
  wasPipelineCompleted,
} from "./audit.js";
import {
  collectRunEvidence,
  classifyCompletionDetail,
  computeVerdict,
  eventsSince,
  featureVerificationGaps,
  POST_REVIEW_CHECK_EVENT,
  lastRealAppVerdict,
  postReviewStatus,
  realAppSkipPhrase,
  RISK_REVIEW_BASE_EVENT,
  type HarnessVerdict,
} from "./harness-verdict.js";
import { classifyOpenedFolder, hasDeliverable, buildCodebaseSnapshot } from "./phase-1-codebase-probe.js";
import { buildPipelineEndLines, oldTestChanges, removedAdversarialTests, type OldTestChange } from "./pipeline-end-summary.js";
import { adversarialTimingDetail } from "./adversarial-test.js"; // prompt 249: süre ve araç sayısı biçimi (aynı satır biçimi)
import {
  computeMidPipeline,
  bootRealAppGateStep,
  detectInterruptedPhase2To9Pure,
  decideBootQueueAction,
} from "./resume-detection.js";
import { clearClarifyLog } from "./clarify-log.js";
import { SerialWorkQueue } from "./serial-queue.js";
import {
  runDast,
  findingToTaskText,
  severityToPriority,
  dedupeFindingsByTemplate,
  toolInstalled,
  type DastSummary,
} from "./dast-runner.js";
import { decidePhase17, pentestFailureDetail } from "./phase-17-decision.js";
import { runDependencyAudit, dependencyAuditLine } from "./dependency-audit.js";
import { runSemgrepScans, sastLine } from "./sast-scan.js";
import { ensureSecurityToolOnce, ensureSecurityTools } from "./tool-ensure.js";
import { setRecordContext } from "./record-context.js";
import {
  appendTask,
  loopBreakQueueMessage,
  manualReviewNote,
  appendWorkPieces,
  hasRunnablePiece,
  isStagedPiece,
  readTasks,
  removeTask,
  patchTask,
  nextPendingTask,
  taskIntentText,
  taskStatus,
} from "./task-queue/store.js";
import {
  combinePieceSpecs,
  attributeBatchFail,
  decidePieceSplit,
  orphanedStagedPieces,
  pieceCodeBrief,
  pieceLabel,
  piecesToTasks,
  proposeWorkPieces,
  renumberAcIds,
  splitEligibility,
  splitParentOutcome,
} from "./task-queue/work-pieces.js";
import { closePhaseRows, markPhaseRowFailed, startPhaseRow, writeTaskLogs } from "./task-queue/piece-log.js";
import { intakeAndEnqueue, intakeTasks } from "./task-queue/intake.js";
import { MAX_TASK_AUTO_RETRIES, type PieceCodeInput, type TaskQueueItem } from "./task-queue/types.js";
import { textSimilarity } from "./task-queue/intake.js";
import {
  decideSystemTask,
  systemTaskKey,
  buildDeferredErrorTaskText,
  type DedupAction,
  type SystemTaskKind,
} from "./task-queue/system-task.js";
import {
  shouldPreserveIterationState,
  decideUserAbortOnFail,
  userAbortOutlivedPhase,
  fixRouteKind,
  fixReturnSkips,
  fixReturnStep,
  queuedBehindParkedMessage,
  MATCHED_TASK_NOT_STARTED,
  envBlockParkedNotice,
  parkWaitingKind,
  stateHeldPark,
  decideIterationStart,
  requestIdentityAtStart,
  requestTsToCarry,
  resumeEntryPoint,
  resumeWasStale,
  decisionFlowKind,
  flowAlreadyRunningMessage,
  isForeignFlowEntry,
  taskBelongsToOtherProject,
  phaseOutOfScope,
  phaseScopeDecision,
  trialSkipsPhase9,
  TRIAL_SKIP_PHASE_9_ENV,
  TRIAL_SKIP_PHASE_9_REASON,
  requestBaseGate,
  resumeOpensNewRequest,
  stoppedTasksToClose,
  clampClosedThrough,
  closedThroughAfter,
  fixRouteGate,
  FIX_ROUTE_REFUSED_EVENT,
  FLOW_END_REFUSED_EVENT,
  phaseEntryDecision,
  PHASE_ADVANCE_REFUSED_EVENT,
  PHASE_ORDER_REDIRECT_EVENT,
  type PhaseEntryRequest,
} from "./resume-decision.js";
import { collectSchemaFiles } from "./db-schema-rules.js";
import { decideTaskCompletion, e2eSetupRecheckStep, fileStateEvidenceFiles, lateFixRecheckStep, needsFileStateEvidence, oldTestGuardFailFiles, openGateSplit, verdictTaskStop } from "./task-completion.js";
import { WRITE_EVENTS } from "./fix/scope.js";
import {
  askqWaitTotalMs,
  beginPhaseCost,
  registerWorkIndependentAskq,
  clearActiveAskq,
  emit,
  emitAskq,
  emitAskqResolved,
  emitChatMessage,
  emitDirectiveReply,
  emitError,
  emitIterationIntent,
  emitPhaseChanged,
  emitNeededPhases,
  emitPhaseRunning,
  emitPhaseIdle,
  isPhaseIndicatorActive,
  emitTechDoc,
  getActiveAskq,
  getOpenAskqIds,
  setHistoryRoot,
  takePhaseCost,
  setChatModelIds,
} from "./ipc.js";
import {
  appendHistory,
  loadMessages as loadHistoryMessages,
} from "./history-loader.js";
import { readLogView } from "./log-view.js";
import {
  analyzeAndAskError,
  isAnalysisProviderUnreachable,
  type ErrorContext,
  OPT_ACCEPT_CONTINUE,
  OPT_ACCEPT_PERMANENT,
  OPT_STOP_MANUAL,
  OPT_QUEUE,
  OPT_REANALYZE,
  type PendingErrorAnalysis,
  emitBlockingFindingAskq,
  askqOffersAcceptOverride,
  securityAcceptanceRecord,
  securityAnalysisUnreadable,
  SECURITY_AUTO_ACCEPT_REFUSED_EVENT,
} from "./error-analysis.js";
import {
  type FindingQueue,
  findingKey,
  perFindingSig,
  advanceDecision,
  findingQueueAutoApply,
} from "./finding-queue.js";
import {
  recallAnswer,
  recordAnswer,
  markReuseApproved,
  classifyAnswer,
  REUSE_YES,
  REUSE_NO,
  type AnswerMemoryRecord,
} from "./answer-memory.js";
import { listModels } from "./models.js";
import {
  auditConfiguredModels,
  computeTiersFromModels,
  modelChoiceLineIfChanged,
  MODEL_CATALOG,
  resetModelChoiceCache,
  selectModelForTask,
} from "./model-catalog.js";
import {
  adjustPhase8ForAcceptanceCriteria,
  appendSharedPhaseDurations,
  comparePhaseDurations,
  ESTIMATE_PHASES,
  estimatePhaseDurations,
  fmtMinutes,
  iterationKindOf,
  phaseDurationsOfIteration,
  predictPipelineCost,
  readSharedPhaseDurations,
  renderComparisonTable,
  renderEstimateMessage,
  type PhaseEstimate,
  sharedRecordsForRun,
} from "./cost-forecast.js";
import {
  AC_EVIDENCE_UNMEASURED_EVENT,
  acTestEvidence,
  acTestFilesOf,
  countAcceptanceCriteria,
  languageRequirementLine,
  parseAcIds,
  refusedAcIds,
} from "./phase-8.js";
import { getLastTechDebtFindings, acceptedFindingKey, resetLastTechDebtFindings } from "./tech-debt-scanner.js";
import {
  countBlockingSecurityFindings,
  SECURITY_AUTOFIX_MAX,
  securityAutofixNext,
  stepSecurityConvergence,
  sumSecurityFindings,
} from "./security-convergence.js";
import { runQualityAudit, DEFAULT_QUALITY_QUESTIONS } from "./quality-audit.js";
import {
  captureRegressionBaseline,
  runRegressionGuard,
  captureFixSuiteBase,
  fixWithSuiteReturns,
  FIX_SUITE_MAX_RETURNS,
  gateFixRegressionReturns,
  recordFixSuiteOutcome,
  runFixSuite,
  type FixSuiteBase,
} from "./regression-guard.js";
import { baselineFromRun, withoutTestNamesLine, type RegressionBaseline } from "./regression-diff.js";
import { isApiAccountError, isEnvironmentError, environmentErrorAdvice, osBlockOf, isTimeoutHangOnly, overlayCompileFailureStep } from "./claude-api.js";
import { decideTimeoutDivert, runTimeoutMultiAngle, TIMEOUT_DIVERT_MAX } from "./timeout-diagnosis.js";
import { isClaudeAvailable } from "./codegen/cli-backend.js";
import {
  buildModelUpgradeAskq,
  discoverModelsViaWeb,
  isModelUpgradeAccepted,
  verifyModelCallable,
} from "./model-discovery.js";
import { ensureAgentSkills } from "./skills-setup.js";
import { ensureCodebaseMemoryMcp } from "./codebase-memory-setup.js";
import { ensureCognee } from "./cognee-setup.js";
import { fixChangedFiles, fixHeld, installAfterFixIfNeeded, runGateAutofix, runOldTestGuard, runRequestIntegrityGuard, type GateAutofixResult } from "./gate-autofix.js";
import { courtGateStep, courtTimeoutText, failPhaseCourtStep, inspectGateFinding, mahkemeRuling, inspectClarify, recordMahkemeLesson, INSPECTOR_MODEL_DEFAULT, type MahkemeAction, type MahkemeRuling } from "./inspector.js";
import { Phase0Controller } from "./phase-0.js";
import { snapshotPrototype } from "./prototype-cache.js";
import { runPhaseContributionReport } from "./phase-contribution.js";
import { runLayerCostReport } from "./layer-cost-report.js";
import {
  AGE_GATED_PHASES,
  PROJECT_AGE_SKIP_PREFIX,
  mechanicalGateShouldRun,
  mechanicalSkipText,
  ageGateDecision,
  projectAgeSkipText,
  trialAgeBypassText,
  realAppStepEligible,
  specSignalMatches,
} from "./mechanical-skip-signal.js";
import { generateGuideShots } from "./guide-shots.js";
import { promoteVisualBaseline } from "./visual-regression.js";
import {
  setRuntimeHttpTarget,
  startRuntimeHttpServer,
  stopRuntimeHttpServer,
} from "./runtime-http-server.js";
import { detachActiveWatcher, realAppRuntimeNote, runtimeLinesSince, setPentestActive } from "./runtime-error-watcher.js";
import { Phase1Controller } from "./phase-1.js";
import { Phase2Controller } from "./phase-2.js";
import {
  escalatedItems,
  impactEscalation,
  Phase3Controller,
  requestedChangesContextForAgent,
  workPacketCoverageEventDetail,
  workPacketDetail,
  workPacketOnDisk,
  type WorkPacketResult,
} from "./phase-3.js";
import { Phase4Controller, settleDeferredSpecLens } from "./phase-4.js";
import { runStructurePlanStep, STRUCTURE_PLAN_COVERAGE_EVENT, structurePlanCoverageEventDetail } from "./structure-plan.js";
import {
  planRiskFixPasses,
  resolveRiskFixTarget,
  riskFixCounter,
  riskFixPassText,
  type RiskFixPass,
  type RoutedRiskFix,
} from "./risk-fix-routing.js";
import { isUiTweakRun, Phase5Controller, uiTweakStaleOnEnter } from "./phase-5.js";
import {
  blankScreenGate,
  classifyUiImpact,
  isPhase6ApproveCommand,
  Phase6Controller,
  runtimeErrorGate,
  uiReReviewDecision,
} from "./phase-6.js";
import { resolveUnits } from "./fix/route-resolver.js";
import { stampPhaseCompletion } from "./phase-complete.js";
import {
  ensureDevServerForReview,
  restartAfterFixStep,
  restartManagedAppAfterFix,
  uiBuiltByPipeline,
} from "./smoke-test.js";
import { runFullTest, formatFullTestReport, fixTasksFromReport, type FullTestDeps } from "./full-test.js";
import { runMaintenance, formatMaintenanceReport } from "./maintenance.js";
import {
  formatPlanTR,
  generatePlan,
  isPlanMode,
  persistPlan,
  setPlanMode,
  type PlanProposal,
} from "./plan-mode.js";
import { Phase7Controller } from "./phase-7.js";
import { Phase8Controller, adversarialRedTestsSince, backendOutputTail, probeStrengthenFor } from "./phase-8.js";
import { stripAnsi } from "./strip-ansi.js";
import { ADVERSARIAL_TEST_AXIS, Phase9Controller, riskFixScopeBoundary } from "./phase-9.js";
import {
  budgetReentryDecision,
  carriedFixReturn,
  fmtMin,
  isGatePhase,
  PHASE_BUDGET_VERIFY_RUN_EVENT,
  phaseBudgetActiveStatus,
  phaseBudgetBegin,
  phaseBudgetExceededNow,
  phaseBudgetPause,
  registerPhaseBudgetGuard,
  resetPhaseBudgets,
} from "./phase-budget.js";
import { RISK_FIX_HARDENING_BOUNDARY, scopeQuestionCounts, scopeQuestionRecords, type ScopeQuestionCounts } from "./phase-9-debate-review.js";
import { getSpecSectionMarkdown } from "./relevance/injectors.js";
import { getSpec, PHASE_SPECS, PHASE_TRANSITIONS } from "./phase-registry.js";
import type { DispatchOutcome, IntentKind } from "./intent-router/types.js";
import { respondAsOrchestrator } from "./orchestrator-agent/respond.js";
import { hasOpenWorkQuestion, noWorkStarted, registerWorkStartProbe } from "./orchestrator-agent/context-builder.js";
import type { AgentDecision, MemoryProposal } from "./orchestrator-agent/decision.js";
import {
  appendProjectMemory,
  appendGeneralMemory,
  appendAgentDecisionLog,
} from "./agent-memory/store.js";
import { randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { handleCommandIntent, redetectStackIfUnknown } from "./intent-router/handlers/command.js";
import { createCheckpoint } from "./git.js";
import {
  snapshotBeforeAutofix,
  takeRollback,
  restoreSnapshotWithReport,
  describeSnapshot,
  disarmRollback,
  armFixSeriesRollback,
  type FixSnapshot,
} from "./fix-snapshot.js";
import {
  armLlmOutageWait,
  cancelLlmOutageWait,
  isLlmOutageWaiting,
  setHasApiChannel,
  type OutageResumeResult,
} from "./llm-outage.js";
import { loadGatePool, type GatePool } from "./gate-overlay/pool.js";
import {
  archiveActiveOverlay,
  buildOverlayInventory,
  compileOverlayFromProposal,
  overlayRequestChanges,
  computeBaselines,
  computeDirBaselines,
  getActiveOverlay,
  persistOverlay,
  loadVerifiedOverlayFromDisk,
  setActiveOverlay,
  type CompiledOverlay,
  type CompileResult,
  type OverlayInventory,
} from "./gate-overlay/compile.js";
import { runOverlayChecks, type OverlayCheckOutcome } from "./gate-overlay/checks.js";
import { runOverlaySelection } from "./gate-overlay/llm.js";
import { translate } from "./translator.js";
import { runChatSummary } from "./chat-summary.js";
import { shouldKickQueue, startLivenessWatchdog } from "./liveness-watchdog.js";
import { detectCliRateLimit, isCliUsageLimitError } from "./cli-rate-limit.js";
import { setSandboxPolicy } from "./agent-sandbox.js";
import { setCacheTtl } from "./codegen/cli-backend.js";
import { autoAnswerSuggested, autoAnswerPick, isAutoAnswerEnabled, setAutoAnswerSuggested, setIntegrateModeSuppression, routeComposerAskqAnswer } from "./auto-answer.js";
import { advisorStatusMessage } from "./advisor.js";
import { runContextTrimDoctor } from "./context-trim-doctor.js";
import { bootstrapLivingDocs, refreshDocsIfStale } from "./living-docs.js";
import { globalConfigDir } from "./paths.js";
import { appendUserDirective, buildDirectiveEvalPrompt, parseDirectiveVerdict } from "./user-directives.js";
import { pruneOldLogs } from "./log-retention.js";
import { getCachedProjectMap, clearProjectMapCache } from "./onboarding/project-map.js";
import { runOnboarding, onboardingSucceeded } from "./onboarding/onboard-existing.js";
import { refreshAuditAnchor, verifyAuditAnchor } from "./audit-anchor.js";
import { verifyLedger } from "./audit-ledger.js";
import {
  buildSourcePrompt,
  classifyGapOwner,
  persistSourcePrompt,
  sourceGapKey,
  type SourceGap,
} from "./mycl-source-gap.js";
import { copyProjectToAccessible } from "./onboarding/copy-to-accessible.js";
import {
  decideIntegrationRestart,
  findPriorIntegrations,
  RESTART_FRESH,
  RESTART_RESUME,
  restartQuestion,
  type PriorIntegration,
} from "./onboarding/prior-integration.js";
import { maybeRunEdd } from "./edd/engine.js";
import { readEddProgress, summarizeProgress } from "./edd/progress.js";
import { composeOpenStatus, formatOpenStatus, type OpenStatusInput } from "./open-status.js";
import { attachEddCodegenNote } from "./edd/codegen-note.js";
import { reviewMergedModules, formatReview } from "./module-parallel/review.js";
import { runParallelModules, type ParallelOutcome } from "./module-parallel/dispatch.js";
import { makeScopedCodegenWorker } from "./module-parallel/worker.js";
import { candidatesToModules, judgeBatch, MAX_BATCH, PIECE_JUDGE_NOTE, piecePrefix } from "./task-batch.js";
import {
  addedLinesSinceRefWithCopies,
  changedSinceIterationBase,
  ensureLocalGitRepo,
  getChangedFiles,
  isGitRepo,
  isWorkingTreeClean,
  iterationBaseOfRequest,
  recordIterationBase,
  recordParallelBase,
  recordRiskReviewBase,
  recordUiReviewBase,
} from "./git.js";
import { compactPostReviewDiff, postReviewFiles } from "./phase-9-tech-debt.js";
import { realAppGateDecision, buildRealAppVerifyMarker, decideFullDevelopGate } from "./realapp-gate-signal.js";
import { setAgentTraceRoot } from "./agent-trace.js";
import { buildTouchpointSummary } from "./fix/touch-map.js";
import { formatBlastRadius } from "./fix/dep-graph/index.js";
import { MechanicalRunnerBase, collectToolGaps, extrasCoverMainDimension, isNotApplicableSkip, isToolInstallableSkip } from "./base/mechanical-runner.js";
import {
  computeChangedScope,
  noteIterationBaseMissing,
  requestChangedFiles,
  shouldComputeScope,
  SCOPED_SKIP_PHASES,
} from "./fix/scope.js";
import {
  assessPhase16Verification,
  e2eContractFor,
  e2eContractSection,
  ensureAuthTemplate,
  ensurePlaywrightInstalled,
  configManagesServer,
  ensurePlaywrightScaffold,
  readPlaywrightConfig,
  isMyclScaffoldContent,
} from "./playwright-setup.js";
import {
  phase16RanThisIteration,
  realAppFailNote,
  realAppNotFoundIsNeutral,
  realAppPhase16ReturnDecision,
  realAppReturnedThisIteration,
  REALAPP_PHASE16_RETURN_EVENT,
  verifyFeatureHandler,
  runRealAppBugGate,
  verifyIntentAgainstApp,
  WAITING_STEP_UNKNOWN,
  type RealAppGateOutcome,
} from "./verify-feature.js";
import {
  blindspotLensDecision,
  decisionIsConsequential,
} from "./pre-commit-lens-gate.js";
import { runBlindspotLens, decisionLensOutput, type LensResult } from "./pre-commit-lens.js";
import { setPaused } from "./pause.js";
import { loadProfile } from "./profile-loader.js";
import { isProcessAlive, isProcessAliveSync, managedAppRecentOutput } from "./process-utils.js";
import { stopActiveDevServer } from "./dev-server-launcher.js";
import { loadI18n, t } from "./i18n.js";
import { log } from "./logger.js";
import { readFile as fsReadFile, stat as fsStat, readdir as fsReaddir, writeFile as fsWriteFile, mkdir as fsMkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { refreshCodeMapAtPipelineEnd } from "./code-map.js";
import { dirname as pathDirname, join as pathJoin, relative as pathRelative } from "node:path";
import type { CostRecord, PhaseId, PhaseSpec, PhaseStatus, RequestedLanguage, State } from "./types.js";
import type { MyclConfig } from "./config.js";

/**
 * Phase 6 → Phase 5 UI tweak mini-loop'unun maksimum iter sayısı. Aşıldığında
 * orchestrator warning emit eder ve Phase 7'e zorla geçer. Daha fazla tweak
 * isteyen kullanıcı yeni iterasyon başlatır.
 */
// MAX_UI_TWEAKS — Phase 6 AC bridge kaldırıldığı için (deferred mod) artık
// kullanılmıyor. Revise loop'una limit lazımsa router/phase7 handler'da set.

// IncomingCommand v15.1 Core'da app.ts'ye taşındı (DI signature için).

// v15.1.1: Module-global mutable state'ler `runtime` struct'a taşındı.
// Tek bir nokta → multi-session geçişi (v15.2.x), test mock'lanması ve
// constructor injection refactor için ön koşul. AnyPhaseController forward
// declaration ile ileride aşağıda tanımlanan tipe `runtime.controller`
// ile bağlanır.
interface OrchestratorRuntime {
  state: State | null;
  config: MyclConfig | null;
  controller: AnyPhaseController | null;
  // v15.7 (2026-05-25): pendingIntent kaldırıldı — classifier confirm askq
  // akışı yok artık (agent direkt karar veriyor).
  pendingPhaseRun: {
    askqId: string;
    phaseId: PhaseId;
  } | null;
  // v15.6: Agent decision confirmation flow — chat'e doğal teyit + askq
  // sonrası user "Evet" derse executeDispatchedIntent çağrılır.
  pendingAgentDecision: {
    askqId: string;
    decision: AgentDecision;
    text: string;
  } | null;
  // v15.6: Memory save proposal pending — agent save_memory_proposal seçtiğinde
  // user "Projeye özel / Genel / Her İkisi / Hayır" cevabı bekleniyor.
  pendingMemoryProposal: {
    askqId: string;
    proposal: MemoryProposal;
    topic_slug: string;
    user_text: string;
    decision_action: string;
  } | null;
  // v15.6 (2026-05-24): Faz 3 sonrası iterasyon scope onayı bekleniyor.
  // LLM brief.md'de needed_optional_phases önerdi → kullanıcıya "Önerilen seti
  // onayla / Tüm fazları çalıştır / Vazgeç" askq emit edildi. Cevap geldiğinde
  // state.needed_phases set + autoAdvanceFrom(3) çağrılır.
  pendingPhaseScope: {
    askqId: string;
    proposed: number[];
    // YZLLM 2026-07-03 (cevap-hatırlama): true → kayıtlı kapsam cevabının YENİDEN uygulanması (Kademe 2/3);
    // cevap dalı bunu answer-memory'ye TEKRAR kaydetmez (reuseApproved'ı sıfırlamasın).
    fromRecall?: boolean;
  } | null;
  // F1 (2026-06-04): Faz-fail sonrası LLM hata analizi askq'ı bekleniyor.
  // failPhase → analyzeAndAskError askq emit etti; cevap geldiğinde
  // handleAskqAnswer bu kaydı id ile eşleyip "Çöz" / "İş listesine kaydet" /
  // "Tekrar analiz et" dalını işler. null → açık analiz-askq'ı yok.
  pendingErrorAnalysis: PendingErrorAnalysis | null;
  // YZLLM 2026-07-03 (teker teker sor): bir gate-fail birden çok DISTINCT finding bulduğunda kurulan
  // bulgu-kuyruğu — her finding sırayla sorulur (sor→çöz→sonraki), kuyruk bitince gate bir kez yeniden koşar.
  // null → tek-finding (bugünkü davranış) veya kuyruk yok. pendingErrorAnalysis MEVCUT finding'i temsil eder.
  findingQueue: FindingQueue | null;
  // WP4 DAST (2026-06-04): 🛡️ buton emitAskq onay kartı açtı; "Başlat"/"İptal"
  // cevabı bekleniyor. null → açık DAST onay-askq'ı yok. handleAskqAnswer KATI
  // eşleşmeyle (askqId === id && selected === Başlat) işler; tarama yalnız buradan
  // tetiklenir (tek çağrı-noktası → onay-baypası imkânsız).
  pendingDast: { askqId: string } | null;
  /** 🧪 Full Test onayı bekliyor (2026-07-16) — DAST deseni: askq onaysız koşum imkânsız. */
  pendingFullTest: { askqId: string } | null;
  /** 🧪 Full Test KOŞARKEN iptal denetleyicisi (2026-07-22) — faz controller'ından AYRI (Full Test lock
   *  tutmaz; cancel_full_test IPC concurrent çalışıp bunu abort eder). Koşum-dışı null. */
  fullTestAbort: AbortController | null;
  /** 🔧 Bakım Turu onayı bekliyor (2026-07-16) — aynı desen (bağımlılık YAZAR → onay şart). */
  pendingMaintenance: { askqId: string } | null;
  /** 🗺️ Plan onayı bekliyor (2026-07-16) — plan_approve_* korumalı askq + plan gövdesi. */
  pendingPlan: { askqId: string; plan: PlanProposal } | null;
  /** 🗺️ Plan revizyonu bekliyor — sonraki kullanıcı mesajı geri bildirim olarak işlenir. */
  pendingPlanEdit: { plan: PlanProposal } | null;
  /** ⚡ Aktif paralel iş kümesi (2026-07-16) — currentTaskId'den AYRI slot; asla ikisi birden set olmaz.
   *  Birleşik pipeline (9→17) koşarken iş kimlikleri + iş-başına entegre dosyalar (teslimat kanıtı). */
  // Prompt 195: `acsByTask` yalnız iş parçalarının kümesinde — parça → birleşik ölçüt adları (düşen fazı parçaya bağlamak için).
  currentBatch: { taskIds: string[]; filesByTask: Record<string, string[]>; acsByTask?: Record<string, string[]> } | null;
  // İş kuyruğu (YZLLM 2026-06-14): şu an Faz 1'den işlenen kuyruk işinin id'si.
  // pipeline-end bunu "done"+tarih ile damgalar + sıradaki bekleyen işi başlatır.
  // null → kuyruk-dışı iterasyon (örn. resume) ya da çalışan iş yok.
  currentTaskId: string | null;
  /** Prompt 70: `currentTaskId`'nin ait olduğu projenin kökü (iş başlarken yazılır; id null iken anlamsız). */
  currentTaskRoot: string | null;
  // YZLLM 2026-06-26: ŞU AN işlenen Faz 1 niyet metni. iter=1'de audit'te `iteration-N-start` YOK
  // (detectInterruptedPhase1 null döner) → Faz 1'i PÜRÜZSÜZ tekrar koşabilmek için canlı niyeti
  // burada tut (taze proje senaryosu = bildirilen bug). null → Faz 1 aktif değil.
  lastPhase1Intent: string | null;
  // YZLLM 2026-07-03 (cevap-hatırlama merdiveni): Kademe 2 "aynı cevabı kullanayım mı?" onayı bekleniyor.
  // apply/fresh closure'ları aile-bağımsız yeniden-uygulama/taze-akış yollarını taşır (bellekte; persist YOK).
  // null → açık reuse-onay askq'ı yok. handleAskqAnswer id ile eşler.
  pendingAnswerReuse: {
    id: string;
    key: string;
    rec: AnswerMemoryRecord;
    apply: () => Promise<void>;
    fresh: () => Promise<void>;
  } | null;
}

let _runtimeController: AnyPhaseController | null = null;
const runtime: OrchestratorRuntime = {
  state: null,
  config: null,
  // 2026-11-28 (koşu 32, inceleme): kullanıcı durdurması durdurulan DENETLEYİCİYE bağlıdır. Yeni bir denetleyici
  // başlarken durdurma hâlâ kuruluysa, durdurulan iş `failPhase`'e uğramadan bitmiştir (ör. Faz 9 içindeki risk
  // düzeltmesi, Faz 1, Faz 0) → bayrak sonraki bir düşüşe taşınmasın diye atılır. Atama noktası tek: bu ayarlayıcı.
  get controller(): AnyPhaseController | null {
    return _runtimeController;
  },
  set controller(c: AnyPhaseController | null) {
    if (c !== null && c !== _runtimeController) dropUserAbortIfControllerEnded(c);
    _runtimeController = c;
  },
  pendingPhaseRun: null,
  pendingAgentDecision: null,
  pendingMemoryProposal: null,
  pendingPhaseScope: null,
  pendingErrorAnalysis: null,
  findingQueue: null,
  pendingDast: null,
  pendingFullTest: null,
  fullTestAbort: null,
  pendingMaintenance: null,
  pendingPlan: null,
  pendingPlanEdit: null,
  currentBatch: null,
  currentTaskId: null,
  currentTaskRoot: null,
  lastPhase1Intent: null,
  pendingAnswerReuse: null,
};

// WP4 DAST: onay-askq seçenek etiketi + "çalışıyor" banner etiketi. handleAskqAnswer
// taramayı YALNIZ selected === DAST_START_LABEL iken çalıştırır (kesin string eşleşme).
const DAST_START_LABEL = "🛡️ Başlat";
const DAST_RUNNING_LABEL = "🛡️ Güvenlik Taraması (DAST)";
const FULL_TEST_START_LABEL = "🧪 Başlat";
const FULL_TEST_RUNNING_LABEL = "🧪 Full Test";
const MAINTENANCE_START_LABEL = "🔧 Başlat";

/**
 * Full Test İŞLEVSEL DOĞRULAMA deps'i (2026-07-22) — her belgelenmiş özelliği çalışan app'te gerçek E2E ile
 * doğrulayan seam. snapshot + authConfigured BİR KEZ (lazy, promise-cache) hesaplanıp N özellik arası paylaşılır
 * (maliyet). Dev-server + Playwright scaffold'unu runFullTest'in ensureE2E'si kurar (verifyIntentAgainstApp hazır
 * varsayar). Full Test askq VE bakım turu AYNI helper'ı kullanır → tek kaynak. Seam beklenmedik istisna verirse
 * cannot_run("error") → verdict'i düşürMEZ (verifyDocumentedFeatures "kanıtlanamadı" sayar).
 */
function makeFunctionalVerifyDeps(
  st: State,
  ac: AbortController,
  runningLabel: string,
): Pick<FullTestDeps, "signal" | "onProgress" | "verifyIntent"> {
  let snapshotP: Promise<string> | null = null;
  let authP: Promise<boolean> | null = null;
  return {
    signal: ac.signal,
    // Banner LABEL'ı sabit tutulur (akışa göre: Full Test veya Bakım) — yalnız detay "i/N: özellik" değişir.
    // Yoksa bakım turunda banner Full Test'e kayıp maintenanceRunning'i düşürür (buton koşarken re-enable → regresyon).
    onProgress: (m: string) => emitPhaseRunning(runningLabel, m),
    verifyIntent: async (intentEn, opts): Promise<RealAppGateOutcome> => {
      if (!runtime.config) return { outcome: "cannot_run", reason: "error" };
      try {
        snapshotP ??= buildCodebaseSnapshot(st.project_root);
        authP ??= assessPhase16Verification(st.project_root).then((v) => v.authStatus === "configured");
        const [snapshot, authConfigured] = await Promise.all([snapshotP, authP]);
        const r = await verifyIntentAgainstApp(intentEn, {
          state: st,
          config: runtime.config,
          snapshot,
          authConfigured,
          slugPrefix: "verify",
          signal: opts?.signal ?? ac.signal,
        });
        return r.result;
      } catch (err) {
        log.warn("full-test", "işlevsel doğrulama seam istisna verdi — cannot_run(error)", { error: String(err) });
        return { outcome: "cannot_run", reason: "error" };
      }
    },
  };
}
const MAINTENANCE_RUNNING_LABEL = "🔧 Bakım Turu";

/**
 * TEST-ONLY seam (v15.8): runtime.state/config'i set eder + history root bağlar,
 * handleOpenProject'in boot/agent yan etkilerini ATLAYARAK. Yalnızca
 * pipeline-e2e integration testi `advanceToNextPhase(0)`'ı sürebilsin diye.
 * Production akışı bunu ÇAĞIRMAZ (IPC handler'ları handleOpenProject kullanır).
 */
export function __initRuntimeForTest(state: State, config: MyclConfig): void {
  runtime.state = state;
  runtime.config = config;
  runtime.controller = null;
  runtime.pendingPhaseScope = null;
  runtime.pendingErrorAnalysis = null;
  runtime.findingQueue = null;
  runtime.pendingDast = null;
  runtime.pendingFullTest = null;
  runtime.pendingMaintenance = null;
  runtime.pendingPlan = null;
  runtime.pendingPlanEdit = null;
  runtime.currentBatch = null;
  runtime.pendingAnswerReuse = null;
  // Prompt 70: yeni süreç gibi taze kuyruk durumu (önceki senaryonun iş kimliği ve kuyruk oturumu taşınmaz).
  runtime.currentTaskId = null;
  runtime.currentTaskRoot = null;
  _drainActive = false;
  setHistoryRoot(state.project_root);
  setAgentTraceRoot(state.project_root);
  setRecordContext({ phase: state.current_phase ?? 0 });
}

/**
 * Prompt 98: yürüyen kuyruk işinin Faz 1 girdisi (`taskIntentText`) — kuyruk dosyası kalıcı olduğu için yeniden açılışta da
 * bulunur. Önce `currentTaskId` (aynı projeye aitse), yoksa `running` durumundaki iş. Bulunamazsa ya da okuma hata verirse
 * undefined (çağıran yalnız özetle sürer — bugünkü girdi). ASLA throw etmez.
 */
async function currentTaskIntentText(root: string): Promise<string | undefined> {
  try {
    const tasks = await readTasks(root);
    const byId =
      runtime.currentTaskId && (runtime.currentTaskRoot === null || runtime.currentTaskRoot === root)
        ? tasks.find((t) => t.id === runtime.currentTaskId)
        : undefined;
    const task = byId ?? tasks.find((t) => t.status === "running");
    return task ? taskIntentText(task) : undefined;
  } catch (e) {
    log.warn("orchestrator", "kuyruk işinin metni okunamadı — sınıflandırıcı yalnız özetle sürer", e);
    return undefined;
  }
}

/**
 * TEST-ONLY seam (prompt 70): kuyruk sürücüsünün gördüğü yarım işi kur ve uzlaştırmayı doğrudan koş — proje değişince
 * önceki projenin yarım işi açık projenin durumunu silmesin (kararlı yeniden üretim; CI'daki kararsız e2e'nin kökü).
 */
export function __setCurrentTaskForTest(taskId: string | null, taskRoot: string | null): void {
  runtime.currentTaskId = taskId;
  runtime.currentTaskRoot = taskRoot;
}
export async function __reconcileForTest(): Promise<void> {
  await reconcileAndDrainTasks();
}
/**
 * TEST-ONLY seam (prompt 220): akış sonu iş damgası kararını çağıran yeri doğrudan koş (dosya durumu kanıtı uçtan uca).
 * Ürün çağrısı değildir; `boot-finish-completed-task` testi ürün akışındaki tek çağrıyı sayar, bu yüzden kapı `return` ile döner.
 */
export function __onTaskMaybeCompleteForTest(projectRoot: string): Promise<void> {
  return onTaskMaybeComplete(projectRoot);
}
/**
 * TEST-ONLY seam (prompt 70): senaryo bitince arka planda süren iş (akış sonunun açtığı kuyruk işi, uzlaştırma) BİTSİN —
 * sonraki senaryo süreç genelindeki durumu onunla paylaşmasın. Sabit süre değil koşul beklenir; sınırda görünür hata.
 * Kalan erişim beklemesi zamanlayıcısı da kapatılır (proje değişiminde olduğu gibi).
 */
export async function __settleBackgroundForTest(limitMs = 20_000): Promise<void> {
  const until = Date.now() + limitMs;
  for (;;) {
    await new Promise((r) => setImmediate(r)); // kuyruğa konmuş sürücü tetikleri (setImmediate) başlasın
    if (!_draining && _pipelineDepth === 0 && !_handlingUserMessage) break;
    if (Date.now() > until) {
      throw new Error(`[test] arka plan işi ${limitMs} ms içinde bitmedi (draining=${_draining}, depth=${_pipelineDepth})`);
    }
    await new Promise((r) => setTimeout(r, 10));
  }
  cancelLlmOutageWait();
}

/**
 * TEST-ONLY seam (F1, 2026-06-04): handleAskqAnswer'ın error-analysis branch'ini
 * sürebilmek için runtime.pendingErrorAnalysis'i set/oku. Production akışı bunu
 * ÇAĞIRMAZ (failPhase üretir, handleAskqAnswer tüketir).
 */
export function __setPendingErrorAnalysisForTest(p: PendingErrorAnalysis | null): void {
  runtime.pendingErrorAnalysis = p;
}
export function __getPendingErrorAnalysisForTest(): PendingErrorAnalysis | null {
  return runtime.pendingErrorAnalysis;
}
export function __setFindingQueueForTest(q: FindingQueue | null): void {
  runtime.findingQueue = q;
}
export function __getFindingQueueForTest(): FindingQueue | null {
  return runtime.findingQueue;
}

/**
 * YZLLM 2026-07-03 (teker teker sor): kuyruktaki MEVCUT finding'i sor — emitBlockingFindingAskq ile mesaj+askq
 * emit et, per-finding sig (answer-memory izolasyonu) ile pendingErrorAnalysis kur. Auto modda emitBlockingFindingAskq
 * auto_selected_solution set eder + askq açmaz (dispatch'i çağıran yapar).
 */
function emitQueuedFinding(queue: FindingQueue): PendingErrorAnalysis {
  const finding = queue.findings[queue.index];
  const key = findingKey(finding, queue.index);
  const pending = emitBlockingFindingAskq(finding, {
    phase: queue.phase,
    sig: perFindingSig(queue.sig_base, key),
    acceptContinuePhase: queue.acceptContinuePhase,
    // Faz 13 GÜVENLİK kuyruğu: entegre opt-in — oto-cevap AÇIK + bu tur YAKINSIYOR (queue.converging → döngü koruması
    // TÜM bulgulara tutarlı) ise emin fix'i otomatik uygula (emitBlockingFindingAskq best-çözüm kapısı = güven). Diğer
    // kuyruklar eski davranış (kategori-bastırmalı). Mahkeme blocker fix: converging kontrolü finding[1+]'e de uygulanır.
    auto: findingQueueAutoApply(queue, {
      autoAnswerEnabled: isAutoAnswerEnabled(),
      autoAnswerSuggested: autoAnswerSuggested(),
    }),
  });
  pending.findings = queue.findings; // izlenebilirlik — kuyruk asıl doğruluk kaynağı (index/awaitingRerun)
  runtime.pendingErrorAnalysis = pending;
  return pending;
}

/**
 * ENTEGRE (foreign) opt-in "ajan eminse otomatik düzelt": bir güvenlik düzeltmesi OTOMATİK uygulanmadan önce, fix'in
 * EDD'den dokunacağı BELGELENMİŞ mevcut davranışı GÖSTER (onay DEĞİL — bilgilendirme; kullanıcı neyin değiştiğini görsün,
 * behavior-baseline zaten regresyon bayrağı taşır). Non-foreign / code_ref yok / belgelenmiş dokunulan yok → sessiz.
 */
async function emitSecurityFixImpact(pending: PendingErrorAnalysis): Promise<void> {
  const st = runtime.state;
  const cfg = runtime.config;
  if (!st || !cfg || st.origin !== "foreign") return;
  const file = pending.code_ref?.file;
  if (!file) return;
  // light: güvenlik-fix kuyruğu birçok bulguyu tek tek işler → her impact'te import-grafiği kurma (kaynak koruması).
  const msg = await describeTouchedForFiles(st, cfg, [file], { light: true }).catch(() => undefined);
  if (msg) emitChatMessage("system", msg);
}

/** Prompt 89: şu an MyCL'in KENDİSİNİN cevapladığı askq kimlikleri (otomatik seçim, hatırlanan cevap). */
const _autoAnsweredAskqIds = new Set<string>();

/**
 * Prompt 89 (koşu 69): askq'yı MyCL adına cevapla — `handleAskqAnswer` ile aynı yol, ama cevap süresince kimlik
 * işaretlenir; kabul dalı denetime ve sohbete seçimi MyCL'in yaptığını yazar (`securityAcceptanceRecord`).
 */
async function answerAskqAutomatically(id: string, selected: string): Promise<void> {
  _autoAnsweredAskqIds.add(id);
  try {
    await handleAskqAnswer(id, selected);
  } finally {
    _autoAnsweredAskqIds.delete(id);
  }
}

/**
 * YZLLM 2026-07-03: mevcut finding fix'lendikten SONRA kuyruğu ilerlet. Sonraki finding varsa onu sor (auto ise
 * dispatch et → intercept bir sonrakine ilerletir), yoksa kuyruğu temizle → çağıran gate'i BİR kez yeniden koşar
 * (final doğrulama). Faz 13 intercept'i (next===13 + awaitingRerun) bunu çağırır.
 */
async function advanceFindingQueue(): Promise<"asked" | "exhausted"> {
  const queue = runtime.findingQueue;
  if (!queue) return "exhausted";
  const decision = advanceDecision(queue);
  queue.index++;
  queue.awaitingRerun = false;
  if (decision === "exhausted") {
    runtime.findingQueue = null;
    return "exhausted";
  }
  const pending = emitQueuedFinding(queue);
  // Auto modda sonraki finding de otomatik çözülür (askq açılmadı) → dispatch et; concrete-solution dalı
  // awaitingRerun'ı tekrar set eder → intercept bir sonrakine ilerletir (tam otonom teker teker).
  if (pending.auto_selected_solution) {
    await emitSecurityFixImpact(pending); // entegre opt-in: uygulamadan önce dokunulan davranışı göster (foreign)
    await answerAskqAutomatically(pending.id, pending.auto_selected_solution).catch((e: unknown) =>
      log.error("orchestrator", "finding-queue auto-solve routing failed", e),
    );
  } else if (autoAnswerSuggested()) {
    // GÜVENLİK AĞI (mahkeme, YZLLM 2026-07-03): oto-modda bu finding için çözüm ÜRETİLEMEDİ (solutions_tr boş →
    // emitBlockingFindingAskq GERÇEK askq açtı). finding[0] yolundakiyle SİMETRİK: headless'te askq'da asılı
    // kalma YOK → OTOMATİK "kabul et + devam" (bulgu rapora/audit'e yazıldı, YUTULMADI — KATI #4/frozen-goal).
    emitChatMessage(
      "error",
      `🔴 Faz 13: bir güvenlik sorunu otomatik çözülemedi — bulgu yutulmadı; "kabul et + devam" ile ilerliyorum (elle düzeltme istenmez).`,
    );
    await answerAskqAutomatically(pending.id, OPT_ACCEPT_CONTINUE).catch((e: unknown) =>
      log.error("orchestrator", "finding-queue auto-accept-continue failed", e),
    );
  }
  return "asked";
}

// v15.7 (2026-05-25): INTENT_TR_LABEL kaldırıldı (classifier confirm askq yok).
type AnyPhaseController =
  | Phase1Controller
  | Phase2Controller
  | Phase3Controller
  | Phase4Controller
  | Phase5Controller
  | Phase6Controller
  | Phase7Controller
  | Phase8Controller
  | Phase9Controller;
// activeController v15.1.1'de runtime.controller olarak taşındı.

/**
 * Faz controller'ı çalıştır + `runtime.controller`'ı GARANTİLİ temizle (try/finally).
 * KÖK FİX (kod-analiz 2026-06-07): `runtime.controller = pX; const r = await pX.run();
 * runtime.controller = null` deseni, `pX.run()` throw ederse (SDK timeout / ağ kopması)
 * null atamasını ATLIYOR → sistem bundan sonra her şeyi "faz zaten çalışıyor" diye reddedip
 * KALICI KİLİTLENİYORDU. finally throw'da da controller'ı bırakır. `runPhaseOnce` zaten
 * bu deseni içeriyordu; yeni faz siteleri de bu helper'ı kullanmalı (regresyonu önler).
 */
async function runController<T>(
  controller: AnyPhaseController,
  fn: () => Promise<T>,
  runningLabel?: string,
): Promise<T> {
  runtime.controller = controller;
  // YZLLM: "çalışırken ne yaptığını söylesin her zaman." Faz controller'ı çalıştığı SÜRECE
  // sticky banner (⏳ + ne yaptığı). try/finally ile zorunlu kapanış (takılı spinner yok).
  // askq'da fn() döner → finally → idle (bekleme ≠ çalışma). Sonraki turda tekrar açılır.
  // emitPhaseRunning/Idle = sticky banner + 30sn heartbeat (uzun işte "şu anki adım" bildirimi).
  if (runningLabel) emitPhaseRunning(runningLabel);
  try {
    return await fn();
  } finally {
    runtime.controller = null;
    if (runningLabel) emitPhaseIdle();
  }
}

let _shuttingDown = false;
/**
 * Tek temizlik noktası: TÜM çıkış yolları (SIGTERM/SIGINT/stdin-close/shutdown-IPC) bunu çağırır.
 * KÖK FİX (kod-analiz 2026-06-07): eskiden exit yolları doğrudan `process.exit(0)` idi →
 * `detached:true` dev-server (5173) + runtime HTTP listener + error-watcher arkada ZOMBİ kalıp
 * sonraki oturumda port çakıştırıyordu. Idempotent (çoklu sinyal güvenli); cleanup'lar fail-safe.
 */
function gracefulShutdown(reason: string): never {
  if (!_shuttingDown) {
    _shuttingDown = true;
    log.info("orchestrator", "graceful shutdown", { reason });
    try {
      if (runtime.state) stopActiveDevServer(runtime.state);
    } catch (e) {
      log.warn("orchestrator", "shutdown: dev-server stop failed", e);
    }
    try {
      stopRuntimeHttpServer();
    } catch (e) {
      log.warn("orchestrator", "shutdown: http server stop failed", e);
    }
    try {
      detachActiveWatcher();
    } catch (e) {
      log.warn("orchestrator", "shutdown: watcher detach failed", e);
    }
  }
  process.exit(0);
}

/**
 * Faz N başarısız olduğunda UI'ya gösterilen mesaj. Controller `lastFailReason`
 * field'ı doluysa kategori-bazlı deterministik mesaj (overloaded / rate_limit /
 * auth / generic). Yoksa kullanıcı talebi (2026-05-23) "yoğun olup olmadığını
 * bilmiyor mu?" — guess yapmak yerine açık fallback ver.
 */
interface FailReasonHolder {
  lastFailReason?: string;
  // YZLLM 2026-06-12: fail model+efor tırmanmasıyla düzelebilir mi? false → tırmanma (climb) BOŞA (örn. saf
  // AC-etiketleme/kapsama: kod doğru, model gücü çözmez). Tanımsız → eski davranış (tırmanabilir). Faz 8 set eder.
  lastFailEscalatable?: boolean;
  // YZLLM 2026-07-15 (faz-seviyesi döngü-kırıcı): bu fail'de test takımı YEŞİL mi (yalnız method/kalite-gate
  // blokladı — repro-first/AC/tech-debt gibi; testler kırmızı/bozuk DEĞİL)? Faz 8 set eder. Döngü-kırıcı oto-cevap
  // oto-kabul'ü YALNIZ true iken yapar (bozuk kodu sessizce "tamam" saymaz). Tanımsız → güvensiz (park).
  lastFailSuiteGreen?: boolean;
  // 4c (çift-inceleme dedup, YZLLM zaman-kaybı planı): gate-loop mahkemesi bu bulguyu ZATEN inceleyip escalate
  // ettiyse + outcome DEĞİŞMEDİYSE (fixRan=false) → failPhase aynı bulguyu YENİDEN incelemesin (redundant Sonnet
  // agentik pass + Bash repro). #1'in hükmü buraya taşınır; failPhase reuse eder. YALNIZ escalate taşınır
  // (fail-closed: autofix'e değil insana/rapora doğru; proceed→autofix→reOutcome durumunda outcome DEĞİŞİR →
  // taşınmaz, failPhase yeni post-autofix hatayı doğru şekilde YENİDEN inceler).
  // Prompt 192: "denetim yapılamadı" bayrağı (providerUnavailable) ve süre sınırı nedeni (timedOutMs) de taşınır. Reuse bunları
  // düşürünce Faz 10, 11 ve 12 hükümsüz turu (müfettişe ulaşılamadı) kabul edip geçiyordu.
  priorGateRuling?: Pick<MahkemeRuling, "action" | "summary" | "providerUnavailable" | "timedOutMs">;
}
function phaseFailMessage(phaseNum: number, controller?: FailReasonHolder): string {
  const reason = controller?.lastFailReason;
  if (reason) {
    // 2026-11-28: imza denetimleri test ADLARI satırını okumaz (withoutTestNamesLine); gösterilen metin aynı kalır.
    const sig = withoutTestNamesLine(reason);
    if (/overloaded_error|"status":\s*529|\bOverloaded\b/i.test(sig)) {
      return `Faz ${phaseNum} tamamlanamadı: Anthropic API yoğun (5 deneme + ~67s backoff sonrası 529 Overloaded). Birkaç dakika bekleyip aynı mesajı tekrar gönder.`;
    }
    if (/rate_limit_error/i.test(sig)) {
      return `Faz ${phaseNum} tamamlanamadı: Anthropic API rate limit'i aşıldı. Bir süre bekleyip tekrar dene.`;
    }
    if (/authentication_error/i.test(sig)) {
      return `Faz ${phaseNum} tamamlanamadı: Anthropic API anahtarı geçersiz. Ayarlar → API Keys'i kontrol et.`;
    }
    if (/permission_error/i.test(sig)) {
      return `Faz ${phaseNum} tamamlanamadı: Anthropic API anahtarın bu modele erişim izni vermiyor.`;
    }
    return `Faz ${phaseNum} tamamlanamadı: ${reason.slice(0, 200)}`;
  }
  return `Faz ${phaseNum} tamamlanamadı (detay ~/.mycl/orchestrator.log).`;
}

/**
 * F1 (2026-06-04): Faz N başarısız olduğunda TEK nokta. Hata mesajını emit eder,
 * faz durumunu "error" yapar, sonra NON-BLOCKING LLM hata analizini tetikler
 * (orkestratör rolü; askq açar, OS bildirimi mevcut askq yolundan otomatik gider).
 * Asla throw ETMEZ — analiz patlasa bile faz-fail akışı bozulmaz (fail-closed:
 * analiz null dönerse askq açılmamıştır, branch hiç tetiklenmez). Çağıran kalıbı
 * korur: loop içinde `await failPhase(n, pX); return;`.
 */
// 2026-06-10 (YZLLM: "bu kadar kolay bişeyi çözemedi, node_modules silmeyi düşündü") — faz-fail oto-çözüm
// döngü-kıranı İMZA bazlı: aynı faz + aynı hata-imzası AUTO_SOLVE_MAX kez otomatik denenip ÇÖZÜLEMEDİYSE,
// bir daha aynı hatayı otomatik tamir etmeye çalışma (fix işe yaramıyor → kök neden başka) → kullanıcıya sor.
// Zaman PENCERESİ YOK: logda aynı hata saatlerce tekrarladı, 45-dk pencere sıfırlanınca döngü sürdü.
// FARKLI hata imzası → sayaç sıfır (yeni sorun meşru, otomatik denenir).
// Oto-cevap KAPALI: zaten otomatik düzeltmiyor (kullanıcıya sorar). Oto-cevap AÇIK (YZLLM: "durmasın, darboğazda
// devam etsin"): aynı hata-imzasında bile yüksek tavana kadar (snapshot güvenliğiyle) DENEMEYE devam; farklı bir
// hata çıkarsa imza sıfırlanır (ilerleme = sınırsız sürer). Yalnız AYNI hata bu tavanı aşarsa "gerçekten takıldı"
// deyip kullanıcıya bırakır (sonsuz aynı-fix döngüsü = sahte-yeşil/kaynak israfı backstop).
const AUTO_SOLVE_MAX = 6;
// YZLLM 2026-07-01 (FIX A): manuel modda (oto-cevap KAPALI) aynı hata bu kadar denemeden sonra ARTIK körü körüne
// aynı soruyu sorMAZ — loop-review + farklı seçenek (kabul-kalıcı / farklı-yaklaşım / dur). Manuel round-trip pahalı
// (kullanıcı her seferinde bekleyip cevaplıyor) → oto-taban 6'dan düşük. FIX B: priorSolutions sig-başına önceki
// kararları tutar → error-analysis "bunlar denendi, tekrarlama" olarak enjekte eder (aynı-soru döngüsü kırılır).
const MANUAL_LOOP_MAX = 3;
/**
 * KANIT TAŞIYAN FAZLAR (YZLLM 2026-07-28: "hedefe ilerlerken karşısına çıkan engellerin önemini bilmesi lazım…
 * sonucu çok kötü olacak bir şey varsa durur ve bana söylerdi").
 *
 * Bir engelin AĞIRLIĞI vardır: lint bulgusu geçilebilir, ama "yazılım gerçekten çalışıyor mu" sorusunu yanıtlayan
 * kapılar geçilemez. Bu fazların hepsi ÇALIŞIRLIK KANITI üretir: 8 = uygulama kodu + testleri yazıldı, 14 = birim,
 * 15 = entegrasyon, 16 = uçtan uca. Bunlardan biri KIRMIZI iken "kabul edip devam" demek, doğrulanmamış işi
 * "tamamlandı" diye damgalamaktır (sahte yeşil) — sonucu en kötü olan hata sınıfı.
 *
 * CANLI KANIT (cave, iterasyon 51 ve 52): Faz 16 E2E kırmızı → mahkeme "escalate" → kabul-devam → Faz 17 complete.
 * 51'de müfettiş hatayı BİZZAT yeniden üretmişti ("playwright test --list → TypeError + 0 tests in 0 files") ve
 * sistem yine de yürüdü. Artık bu fazlarda "escalate" (müfettiş çözemedi/kararsız) kabul-devam ETMEZ: akış gerçek
 * çözüm yoluna düşer (oto-fix → hata analizi → Faz 0); o da tükenirse iş kuyruğa yazılıp pipeline PARK eder
 * (advanceToNextPhase YOK → sahte "tamamlandı" yok, kullanıcı görünür şekilde bilgilendirilir).
 *
 * "suppress" (iki bağımsız değerlendirme KANITLA false-positive dedi) bu fazlarda da geçerli kalır — orada kanıt var.
 *
 * 2026-11-28 (ekransız deneme koşusu 33): 5 = arayüz (CSP taraması + bağımlılık kurulumu + uygulamanın açılması).
 * Faz 5 kırmızıyken "escalate" kabul-devam etti; Faz 6 açılmayan uygulamayı incelemeye sundu. Faz 5'in gerçek çözüm
 * yolu Faz 5'i yeniden koşar: `ui-only` rötuş kipi (CSP taraması + başlatma iki kipte de koşar), tam yineleme Faz 1'den;
 * `backend-only` etiketi Faz 5 düşüşünde rötuş kipine çevrilir (aşağıda, `from_failed_phase`).
 */
const PROOF_BEARING_PHASES: ReadonlySet<number> = new Set([5, 8, 14, 15, 16]);
const autoSolveSig = new Map<number, { sig: string; count: number; priorSolutions: string[] }>();
// YZLLM 2026-07-09 (gate-timeout "atlama yok → çöz → orkestra → dürüst dur"): bir faz için timeout-divert deneme sayacı
// — sonsuz-döngü emniyeti. TIMEOUT_DIVERT_MAX aşılınca gerçek-çözüm/orkestra denemesi durur → dürüst görünür-dur. MODÜL-
// SEVİYE (Faz 0 re-run döngüsü boyunca yaşar — gateAutofixTried gibi local OLMAZ). Gerçek faz-tamamlanışta temizlenir.
const timeoutRetried = new Map<PhaseId, number>();
// Cevap-hatırlama Kademe 3 BACKSTOP (mahkeme YZLLM 2026-07-03): recall erken-return loop-guard'ı (autoSolveSig)
// atlar → onaylı cevap hatayı ÇÖZMÜYORSA aynı çözüm sessizce sonsuz tekrarlanabilirdi (frozen-goal ihlali). Aynı
// hata-imzası arka arkaya RECALL_AUTO_MAX kez oto-uygulandıysa sessiz tekrarı DURDUR → görünür dur + taze akışa
// dön (normal loop-guard/analiz devralır). Bellekte, sig-başına; taze karar (Hook B) sayacı sıfırlar.
const RECALL_AUTO_MAX = 3;
const recallAutoCount = new Map<string, number>();
// FAZ-SEVİYESİ DÖNGÜ-KIRICI (YZLLM 2026-07-15, cave 60-döngü): mevcut backstop'lar (recallAutoCount per-imza;
// _escalateAcceptChain her faz-tamamlanmasında reset) hata-İMZASI drift edince (tech-debt stderr tur-tur değişir)
// döngüyü kaçırıyor. Bu SAF faz-sayacı — imzadan/moddan bağımsız: bir faz PHASE_LOOP_MAX kez arka arkaya gate-fail
// ederse döngü var demektir → görünür kabul/park kararı (sessiz recall→Faz0 çevrimi yerine). Reset YALNIZ gerçek
// faz-tamamlanmasında (recordPhaseComplete / accept / yeni-proje). Ortam/timeout/abort fail'i buraya ulaşmadan return eder.
const PHASE_LOOP_MAX = 3;
const gateFailStreak = new Map<PhaseId, number>();

/** FIX B: kullanıcının/otonun bu hata-imzası için seçtiği çözümü kaydet → sonraki analizde "denendi, tekrarlama". */
function recordSolutionChoice(phase: PhaseId, sig: string, solution: string): void {
  const e = autoSolveSig.get(phase);
  const s = solution.trim();
  if (e && e.sig === sig && s && !e.priorSolutions.includes(s)) e.priorSolutions.push(s);
}

// Model yükseltme önerisi (YZLLM 2026-06-11): keşif yeni güçlü model bulunca OTOMATİK uygulamaz, SORAR.
// _pendingModelUpgrade: açık askq + önerilen model. _declinedModelUpgrades: bu oturumda "hayır" denenler (tekrar sorma).
let _pendingModelUpgrade: { askqId: string; model: string } | null = null;
/** Açılıştaki model yükseltme sorusunun kimlik öneki (prompt 35). */
const MODEL_UPGRADE_ASKQ_PREFIX = "model_upgrade_";
/** Proje işinden bağımsız açık soru mu (park sayılmaz)? Şimdilik yalnız model yükseltme sorusu. */
function isWorkIndependentAskqId(id: string): boolean {
  return id.startsWith(MODEL_UPGRADE_ASKQ_PREFIX);
}
/** Yığında bir İŞE ait açık soru var mı (işten bağımsız sorular hariç). Ölçüt, kuyruk parkı ve bekçi AYNI tanımı kullanır. */
function openWorkAskqPresent(): boolean {
  const ids = getOpenAskqIds();
  return hasOpenWorkQuestion(ids, ids.filter(isWorkIndependentAskqId));
}
const _declinedModelUpgrades = new Set<string>();

// YZLLM 2026-06-11: kullanıcı çalışan fazı başka faza yönlendirdi → abort tamamlanınca BU fazdan OTOMATİK devam
// (tekrar yazdırma yok). failPhase'in user-abort dalı tüketir.
let _resumePhaseAfterAbort: PhaseId | null = null;
/**
 * Kullanıcı BİLEREK başka bir faza yönlendirdi ve o faz HENÜZ BAŞLAMADI.
 *
 * `_resumePhaseAfterAbort`'tan farkı ÖMRÜ: o bayrak `failPhase` içinde hemen tüketiliyor, oysa
 * kuyruk uzlaştırması AYNI olay turunda koşuyor ve o ana kadar "bu bir kullanıcı yönlendirmesiydi"
 * bilgisi ortadan kalkmış oluyor. CANLI KANIT (cüzdan koşusu, 2026-09-17): Faz 7 koşarken Faz 5
 * istendi; uzlaştırma bunu terminal hata sayıp işi tavana çıkardı ve iterasyon durumunu sildi —
 * tek satır uyarı bile çıkmadan. Bu bayrak, hedef faz GERÇEKTEN başlayana kadar yaşar.
 */
let _userRedirectPending: PhaseId | null = null;
/**
 * Prompt 152 (inceleme bulgusu): kullanıcının kenar çubuğundan bilerek başlattığı yaşa bağlı faz (prompt 265'ten beri yalnız 17) genç projede de koşar —
 * kapsam dışı faza tıklamanın kapsama eklenmesiyle aynı ilke (kullanıcı niyeti). Yalnız aynı yinelemede ve bir kez geçerli.
 */
let _userRequestedAgeGatedPhase: { phase: number; iterKey: string } | null = null;
function ageGateIterKey(st: State): string {
  return `${st.project_root}|${st.iteration_count ?? 1}|${st.iteration_started_at ?? 0}`;
}
/** Prompt 257: yeni iş açacak ileri istekte istisnanın geçici anahtarı — iş başlarken o işin yinelemesine bağlanır. */
const AGE_GATE_NEXT_REQUEST = "next-request";
/** Prompt 257: bekleyen istisnayı yeni başlayan işin yinelemesine bağlar (yinelemenin damgası kesinleştikten sonra çağrılır). */
function bindAgeGateToNewRequest(): void {
  if (_userRequestedAgeGatedPhase?.iterKey !== AGE_GATE_NEXT_REQUEST || !runtime.state) return;
  _userRequestedAgeGatedPhase = { phase: _userRequestedAgeGatedPhase.phase, iterKey: ageGateIterKey(runtime.state) };
}

/** Hata imzası: faz + lastFailReason'ın ilk ~160 char'ı (sayılar normalize → port/pid/ts gürültüsü eşleşmeyi bozmasın). */
function failSignature(n: PhaseId, ctrl?: FailReasonHolder): string {
  const raw = (ctrl?.lastFailReason ?? "")
    .toLowerCase()
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ")
    .slice(0, 160);
  return `${n}:${raw}`;
}

/**
 * #1 deliği (YZLLM 2026-06-11): pipeline-end doğrulama şeffaflığı. Bu iterasyonda hangi kalite gate'i (10-17)
 * GEÇTİ vs hangisi ATLANDI (araç yok / uygulanamaz) — atlanan gate "geçti" gibi görünmesin. Audit'ten okur.
 */
async function emitVerificationSummary(state: State): Promise<void> {
  // BOŞ-BUILD KORUMASI (2026-06-24, canlı kanıt): hiçbir deliverable üretilmediyse gate'ler yoklukta
  // sahte-geçer → "✅ Doğrulandı: Güvenlik/Birim/E2E/..." YALAN olur. Bunun yerine GÖRÜNÜR uyarı.
  if (!(await hasDeliverable(state.project_root))) {
    emitChatMessage(
      "system",
      "⛔ **Doğrulama: boş build** — hiçbir uygulama/kaynak dosyası üretilmedi. Gate'ler yoklukta koştu; bu koşu YEŞİL DEĞİL. (UI build/Faz 5 yanlış atlandıysa spec'i/proje tipini kontrol et.)",
    );
    return;
  }
  const GATE_DIMS: Record<number, string> = {
    10: "Lint", 11: "Sadeleştirme", 12: "Performans", 13: "Güvenlik",
    14: "Birim test", 15: "Entegrasyon", 16: "E2E", 17: "Sızma testi",
  };
  let audit: Awaited<ReturnType<typeof readAuditLogTail>>;
  try {
    audit = await readAuditLogTail(state.project_root, 500);
  } catch (e) {
    // Doğrulama özeti için audit okunamadı (sessiz-fallback denetimi): sessiz return → kullanıcı hangi
    // gate'lerin atlandığını/koştuğunu göremez. Görünür kıl.
    log.warn("orchestrator", "doğrulama özeti için audit okunamadı", { error: String(e) });
    emitChatMessage("system", "ℹ️ Doğrulama özeti üretilemedi (audit okunamadı) — hangi gate'lerin atlandığını elle kontrol et.");
    return;
  }
  const since = state.iteration_started_at ?? 0;
  const thisIter = audit.filter((e) => (e.ts ?? 0) >= since);
  const passed: string[] = [];
  const skipped: string[] = []; // araç yok/stub/bozuk → GERÇEK boşluk, sarı uyar
  const notApplicable: string[] = []; // stack bu boyuta genuinely sahip değil → nötr (YZLLM 2026-07-01)
  const ageDeferred: string[] = []; // prompt 152: proje 6 aylık olunca devreye girecek boyutlar (bu koşuda atlandı)
  // Araç kurulumuyla OTO-ÇÖZÜLEBİLİR atlamalar (YZLLM 2026-07-24: "aracı eklemeye karar vermesi
  // gerekiyordu ve ekleyip çalıştırması gerekiyordu") — kullanıcıya "bilerek kabul et veya aracı ekle"
  // deyip DURMAK yerine karar verilir: kuyruğa "aracı kur + gate'i gerçekten koştur" işi açılır.
  const installable: Array<{ n: number; dim: string; detail: string }> = [];
  // Projede ÇÖZÜLEMEZ boşluklar (MyCL'in kendi kaynağı gerekiyor) — aşağıda prompta çevrilir.
  const sourceGaps: SourceGap[] = [];
  // Prompt 255: hükmün kendi hesabı (`lastOutcomeByPhase`) — özet hükümle aynı şeyi söyler.
  const { blocking: openGates, userAccepted } = openGateSplit(thisIter);
  const openGatePhases = new Set([...openGates, ...userAccepted].map((f) => f.phase));
  for (const [nStr, dim] of Object.entries(GATE_DIMS)) {
    const n = Number(nStr);
    const skip = thisIter.find((e) => e.event === `phase-${n}-skipped`);
    // Prompt 255: hükmün açık saydığı kapı (ör. otomatik kabulle geçilen güvenlik) "✅ Doğrulandı" listesine girmez; aşağıda ❌ satırı.
    const done = thisIter.some((e) => e.event === `phase-${n}-complete`) && !openGatePhases.has(n);
    // 2026-08-03 (mahkeme bulgusu): ana komut yoktu AMA stack bağımsız alt taramalar gerçekten koştuysa
    // bu boyut ÖLÇÜLDÜ — "DOĞRULANMADI" demek ve "aracı kur" işi açmak yanlış alarm olurdu (node
    // projelerinde `npm run perf` script'i yok; ölçümü bundle-budget + sayfa skoru yapıyor).
    const covered = thisIter.find((e) => e.event === `phase-${n}-covered-by-extras`);
    // Prompt 117: Faz 10'da ek kontroller dilin lint aracının yerini tutmaz → kapsama özeti değiştirmez (Lint bugünkü gibi
    // "atlandı", eksik lint aracının kurulum işi aynen açılır); ek kontroller yine koşar ve bulguları fazı düşürür.
    if (skip && covered && extrasCoverMainDimension(n)) {
      passed.push(`${dim} (${String(covered.detail ?? "alt taramalar")})`);
    } else if (skip && String(skip.detail ?? "").startsWith(PROJECT_AGE_SKIP_PREFIX)) {
      // Prompt 152: bilerek ertelenen faz — "araç kurulu değil" gerekçesiyle sarı satıra düşmez, iş açmaz; "geçti" de sayılmaz.
      ageDeferred.push(dim);
    } else if (skip) {
      const reason = skip.detail ? String(skip.detail).split(" ")[0] : "";
      const label = `${dim}${reason ? ` (${reason})` : ""}`;
      // KESİN-N/A (ts-prune JS'te / profil null) → nötr; şüpheli/araç-eksik → sarı (false-green önleme).
      // 2026-09-11 (YZLLM): "uygulanamaz" damgası burada BİTMİYOR. Bazıları gerçekten uygulanamaz
      // (stack o boyuta sahip değil), bazıları ise MyCL'in KENDİ aracının dar olmasından — boyut
      // geçerli ama ölçülemiyor. İkincisini projede çözmek İMKÂNSIZ; ayrı toplanıp geliştiriciye
      // yapıştırılabilir bir iş tanımına çevriliyor.
      if (isNotApplicableSkip(skip.detail)) {
        notApplicable.push(label);
        if (classifyGapOwner(skip.detail) === "mycl-source") {
          sourceGaps.push({ phase: n, dimension: dim, detail: String(skip.detail ?? "") });
        }
      }
      else {
        skipped.push(label);
        if (isToolInstallableSkip(skip.detail)) installable.push({ n, dim, detail: String(skip.detail ?? "") });
        else if (classifyGapOwner(skip.detail) === "mycl-source") {
          sourceGaps.push({ phase: n, dimension: dim, detail: String(skip.detail ?? "") });
        }
      }
    } else if (done) passed.push(dim);
  }
  // TARAYICI SEVİYESİ BOŞLUK (adli öz denetim, 2026-09-10): yukarıdaki döngü yalnız FAZ seviyesine
  // bakıyor. Bir fazın ek taramalarından BİRİ eksikse (aracı kurulu değil) faz yine tamamlanıyor —
  // çünkü öteki tarayıcılar koşuyor — ve o eksik araç "aracı kur" işine HİÇ ulaşmıyordu. Canlı kanıt:
  // cave'de `gitleaks-skipped` 47 kez yazılmış, 0 kez koşmuş, hiç iş açılmamış ve araç bugün hâlâ
  // kurulu değil. Boşluk fazın kendisinde değil, tespitin granülerliğindeydi.
  //
  // YANLIŞ ALARM YASAĞI: bu, "boyut doğrulanmadı" DEĞİLDİR (faz öteki tarayıcılarla geçti) — ayrı ve
  // daha yumuşak bir satırla, aracın adıyla bildirilir.
  const toolGaps = collectToolGaps(thisIter, new Set(installable.map((g) => g.n)));
  // GERÇEK-APP DOĞRULAMA (mekanik faz değil → ayrı event'ler; YZLLM 2026-07-21): fix'in bildirilen bug'ı
  // gerçek çalışan uygulamada çözdüğü kanıtlandı mı? pass=doğrulandı, skipped=araç yok (sarı), fail=aşağıda ❌.
  // Prompt 207: son kapı sonucu sayılır — Faz 16'ya dönüşten sonra geçen işte ilk düşüş "❌" satırı üretmez (kayıtta kalır).
  const realappLast = lastRealAppVerdict(thisIter);
  const realappPass = realappLast?.event === "realapp-verify-pass";
  const realappSkip = realappLast?.event === "realapp-verify-skipped" ? realappLast : undefined;
  const realappFail = realappLast?.event === "realapp-verify-fail";
  if (realappPass) passed.push("Gerçek uygulama (bildirilen sorun)");
  else if (realappSkip) {
    // not_applicable_* (YZLLM onayı 2026-07-24): sentezlenmiş kapı bu işe uygulanamadı (UI senaryosuna
    // çevrilemeyen iş — güvenlik/test-altyapı) → NÖTR ➖ (sarı "DOĞRULANMADI" korkutması yanlış olur).
    const d = String(realappSkip.detail ?? "");
    if (d.startsWith("not_applicable")) notApplicable.push("Gerçek uygulama (arayüz senaryosuna çevrilemedi)");
    // Prompt 186: ham ayrıntı yerine neden ("koşamadı (…)" ya da "sayılmadı (…)"; hüküm ve akış özetiyle aynı ifade).
    else skipped.push(`Gerçek uygulama doğrulaması ${realAppSkipPhrase([d])}`);
  }
  const lines = [`🔎 **Doğrulama özeti**`];
  if (passed.length) lines.push(`✅ Doğrulandı: ${passed.join(", ")}`);
  // Prompt 254 + 255: hükmün açık saydığı kapılar (akış sonu eski test emniyeti dahil) — özet hükümle aynı şeyi söyler.
  const failedDims = openGates
    .filter((f) => f.event !== "old-test-guard-fail" && f.event !== "realapp-verify-fail")
    .map((f) => `${GATE_DIMS[f.phase] ?? `Faz ${f.phase}`} (Faz ${f.phase}, ${f.event})`);
  if (failedDims.length > 0) {
    lines.push(`❌ **Düşük kalan kapı**: ${failedDims.join(", ")} — bu koşu YEŞİL DEĞİL, iş tamamlandı sayılmadı.`);
  }
  if (userAccepted.length > 0) {
    lines.push(
      `⚠️ **Senin kabulünle geçildi (doğrulanmadı)**: ${userAccepted.map((f) => `${GATE_DIMS[f.phase] ?? `Faz ${f.phase}`} (Faz ${f.phase})`).join(", ")}.`,
    );
  }
  const guardFiles = openGates.some((f) => f.event === "old-test-guard-fail") ? oldTestGuardFailFiles(thisIter) : null;
  if (guardFiles !== null) {
    lines.push(
      `❌ **Eski test koruması düştü** — daha önce var olan testin beklentisi onaysız değişti` +
        `${guardFiles.length > 0 ? ` (${guardFiles.join(", ")})` : ""}; bu koşu YEŞİL DEĞİL, iş tamamlandı sayılmadı.`,
    );
  }
  if (realappFail) {
    lines.push(
      `❌ **Gerçek uygulama doğrulaması BAŞARISIZ** — bildirilen sorun çalışan uygulamada hâlâ görülüyor; bu koşu YEŞİL DEĞİL (iş kuyruğa geri kondu).`,
    );
  }
  if (notApplicable.length) {
    // Nötr ton — uyarı DEĞİL. Stack bu boyuta sahip değil (ör. JS projesinde ts-prune) → "geçti sayılmaz" korkutması yanlış.
    lines.push(`➖ Uygulanamaz: ${notApplicable.join(", ")} — bu stack/proje türü için geçerli değil (eksiklik değil).`);
  }
  if (ageDeferred.length) {
    lines.push(`⏭ Atlandı (proje 6 aylık olunca devreye girer): ${ageDeferred.join(", ")} — bu koşuda kontrol edilmedi.`);
  }
  if (skipped.length) {
    lines.push(
      `⚠️ **DOĞRULANMADI (atlandı)**: ${skipped.join(", ")}`,
      `Bu boyutlar bu koşuda kontrol EDİLMEDİ (araç kurulu değil / stub / bozuk). "Geçti" anlamına gelmez.`,
    );
    // Araç-kurulabilir atlamalar → kuyruğa TEK-ATIŞ iş (YZLLM 2026-07-24: kararı kullanıcıya bırakma —
    // aracı ekle ve çalıştır). Dedup: aynı boyut için daha önce AÇILMIŞ (statüden bağımsız) verify-gap
    // işi varsa yeniden açılmaz — iş başarısız olsa da sonsuz açma döngüsü yok (özet dürüst kalır).
    const queuedDims: string[] = [];
    if (installable.length > 0) {
      try {
        for (const gap of installable) {
          const dedupKey = `Faz ${gap.n} (${gap.dim}) doğrulaması atlandı`;
          const cmd = /cmd="([^"]+)"/.exec(gap.detail)?.[1];
          // 2026-07-30: tekrar kontrolü artık kanonik anahtarla (metin şablonu değişse de kaymaz).
          // includeDone KORUNDU (eski davranış: bu boyut için daha önce AÇILMIŞ iş varsa — bitmiş olsa
          // bile — yenisi açılmaz; özet dürüst kalır, sonsuz açma döngüsü yok).
          const dec = await enqueueSystemFixTask(
            state.project_root,
            `${dedupKey} — neden: ${gap.detail || "araç yok"}. ` +
              `${cmd ? `Beklenen komut: ${cmd}. ` : ""}` +
              `Bu doğrulamanın gerçekten koşabilmesi için gerekli aracı/scripti projeye kur (bağımlılık + ` +
              `gerekli config + GERÇEK kontrol komutu; echo/stub YASAK) ve komutun gerçekten koşup anlamlı ` +
              `sonuç ürettiğini kanıtla.`,
            "verify-gap",
            { kind: "verify-gap", subject: String(gap.n), includeDone: true },
          );
          // Mahkeme düzeltmesi: zaten kuyrukta olan (refresh) boyut da "otomatik işleniyor" sayılır —
          // aksi halde özet "elle ekle" diyordu ama iş zaten kuyrukta işleniyordu.
          if (dec?.action === "create" || dec?.action === "refresh") queuedDims.push(gap.dim);
        }
      } catch (e) {
        // İş açma başarısız → görünür (sessiz fallback yok); özetin kendisi yine basılır.
        log.warn("orchestrator", "verify-gap işi kuyruğa eklenemedi", { error: String(e) });
        lines.push(`⚠️ Araç kurulum işi kuyruğa eklenemedi (${String(e).slice(0, 80)}) — aracı elle ekleyebilirsin.`);
      }
    }
    if (queuedDims.length > 0) {
      lines.push(`🔧 ${queuedDims.join(", ")} için "aracı kur + doğrulamayı koştur" işi kuyruğa eklendi — otomatik denenecek.`);
      if (skipped.length > queuedDims.length) lines.push(`Kalanlar için: bilerek kabul et veya aracı elle ekle.`);
    } else {
      lines.push(`Bilerek kabul et veya aracı ekle.`);
    }
  }
  if (toolGaps.size > 0) {
    const adlar = [...toolGaps.keys()].sort();
    lines.push(
      `🔍 Eksik tarama aracı: ${adlar.join(", ")} — ilgili faz öteki tarayıcılarla geçti, bu EK katman koşmadı.`,
    );
    const acilan: string[] = [];
    for (const [tool, info] of toolGaps) {
      try {
        const cmd = /cmd="([^"]+)"/.exec(info.detail)?.[1];
        const dec = await enqueueSystemFixTask(
          state.project_root,
          `"${tool}" tarama aracı kurulu değil (Faz ${info.phase} ek taraması) — neden: ${info.detail || "araç yok"}. ` +
            `${cmd ? `Beklenen komut: ${cmd}. ` : ""}` +
            `Bu ek doğrulamanın gerçekten koşabilmesi için aracı kur (bağımlılık + gerekli config + GERÇEK ` +
            `kontrol komutu; echo/stub YASAK) ve komutun gerçekten koşup anlamlı sonuç ürettiğini kanıtla.`,
          "verify-gap",
          { kind: "verify-gap", subject: `tool:${tool}`, includeDone: true },
        );
        if (dec?.action === "create" || dec?.action === "refresh") acilan.push(tool);
      } catch (e) {
        log.warn("orchestrator", "tarayıcı boşluğu işi kuyruğa eklenemedi", { tool, error: String(e) });
        lines.push(`⚠️ "${tool}" için araç kurulum işi açılamadı (${String(e).slice(0, 60)}) — elle kurabilirsin.`);
      }
    }
    if (acilan.length > 0) {
      lines.push(`🔧 ${acilan.join(", ")} için "aracı kur + taramayı koştur" işi kuyruğa eklendi.`);
    }
  }
  emitChatMessage("system", lines.join("\n"));

  // PROJEDE ÇÖZÜLEMEZ BOŞLUKLAR → yapıştırılabilir iş tanımı (YZLLM 2026-09-11: "sadece görünür
  // kılmakla kalmasın, çözümü için MyCL'de geliştirme gerekiyorsa onun promptunu da versin").
  // Ayrı mesaj: özet karışmasın, kullanıcı promptu tek parça kopyalayabilsin.
  if (sourceGaps.length > 0) {
    const stack = state.stack ?? undefined;
    for (const gap of sourceGaps) {
      const key = sourceGapKey({ ...gap, stack });
      // Aynı boşluk için her iterasyonda aynı promptu basma — ilk kez ve neden değişince yeter.
      if (_announcedSourceGaps.has(key)) continue;
      _announcedSourceGaps.add(key);
      // `occurrences` BİLEREK doldurulmuyor: burada yalnız BU iterasyonun olayları var, "kaç
      // iterasyondur sürüyor" bilgisi yok. Uydurulmuş bir sayı promptu zayıflatır (kanıtsız aciliyet).
      const full: SourceGap = { ...gap, ...(stack ? { stack } : {}) };
      const prompt = buildSourcePrompt(full);
      const file = await persistSourcePrompt(state.project_root, full, prompt);
      emitChatMessage(
        "system",
        `🧩 **Faz ${gap.phase} (${gap.dimension}) bu projede ölçülemiyor ve bunu proje tarafında çözmem mümkün değil** — ` +
          `düzeltme benim kaynağımda. Aşağıdaki iş tanımını kopyalayıp geliştiriciye (ya da Claude'a) ` +
          `yapıştırabilirsin${file ? `; ayrıca \`${file.slice(file.indexOf(".mycl"))}\` dosyasına da yazdım` : ""}:\n\n` +
          "```\n" + prompt + "\n```",
      );
    }
  }
}

/** Aynı kaynak boşluğu için promptu bir kez basmak üzere (oturum boyu). */
const _announcedSourceGaps = new Set<string>();

// Merdiven KALDIRILDI (YZLLM 2026-06-16 "merdiven kullanmıcaz"): faz model+eforu artık iş-türüne göre SABİT
// (escalatedModelEffort) → "hangi model hangi işte iyi" merdiven-öğrenme raporu anlamını yitirdi → no-op
// (faz-complete kanca yeri korunur; ileride audit/telemetri için kullanılabilir).
async function recordRungOutcome(_n: PhaseId, _success: boolean): Promise<void> {}

// (_securityAutoResolveCount KALDIRILDI — mahkeme denetimi 2026-07-11: merdiven kaldırılınca MAX kontrolü de gitmişti;
//  sayaç artırılıyor/sıfırlanıyor ama HİÇBİR kararda okunmuyordu — zombi durum. TEK otorite: security-convergence.ts
//  bulgu-azalması kırıcısı, aşağıdaki ikili onun kalıcı durumudur.)
// (CASCADE-GUARD _iterationIsSecurityFix KALDIRILDI 2026-06-22 — Faz 17 otomatik pentest çıkarıldı;
//  cascade riski yoktu artık. Manuel 🛡️ buton kendi cascade-guard'ını taşımaz, kullanıcı-tetikli.)
// Yakınsama-kırıcı (YZLLM 2026-06-14: "MyCL'e yakınsama-kırıcı ekle"): güvenlik fix'leri bulguları AZALTMIYORSA
// sonsuz döngüye girme. Bu ikili İTERASYONDAN BAĞIMSIZ kalıcı; yalnız proje açılışında / Faz 13 çözülünce sıfırlanır.
let _securityFindingsPrev: number | null = null; // önceki güvenlik denemesindeki toplam bulgu sayısı
let _securityNoProgress = 0; // art arda "bulgu azalmadı" deneme sayısı (≥2 → yakınsamıyor; mantık security-convergence.ts)

/**
 * Faz tamamlandı → (YZLLM 2026-06-11) "yetersizliği NET anla": işi bir ÜST basamağa (önce efor+1, efor tepedeyse
 * model+1) KONTROL ettir. Yeterli → basamak kalır + rapora başarı. Yetersiz → rapora başarısızlık + domain basamağı
 * KONTROLCÜYE yükselir + faz o seviyede yeniden koşar ("rerun"). Oto-cevap kapalı / merdiven-dışı faz / tepe →
 * yalnız başarı kaydı (kontrol yok).
 */
// YZLLM 2026-06-13: ÜST-BASAMAK KONTROLÜ (verify-up) KALDIRILDI — "anlamsız + Faz 7
// yanlış-negatif loop'unun kaynağıydı". Faz tamamlanınca yalnız escalation başarı
// kaydı tutulur (merdiven öğrenmeye devam etsin); üst-rung yeniden-koşumu YOK.
async function recordPhaseComplete(n: PhaseId): Promise<void> {
  // 2026-11-28 (koşu 32): durdurulmak istenen faz durmadan NORMAL bitti → durdurma tutmadı; bayrak sonraki bir
  // düşüşe taşınmasın. Başka faza yönlendirme uygulanamadıysa bu görünür söylenir (sessiz düşüş yok).
  if (userAbortOutlivedPhase({ flag: isUserInitiatedAbort(), abortedPhase: _userAbortPhase, completedPhase: n })) {
    dropStaleUserAbort(`Faz ${n} durdurma isteğine yetişmeden normal bitti`);
  }
  await recordRungOutcome(n, true);
  _escalateAcceptChain = 0; // gerçek faz-tamamlanması = müfettiş O fazda çalıştı → escalate 'art arda' semantiği korunur
  _inspectorUnavailableChain = 0; // faz gerçekten bitti → müfettiş-erişim zinciri de sıfır (aynı semantik)
  // (kaskat ara-tamamlanma ÜRETMEZ → bu reset devre-kesiciyi defeat etmez; mahkeme onayladı).
  gateFailStreak.delete(n); // gerçek tamamlanma → faz-seviyesi döngü sayacı sıfır (ardışık-fail semantiği korunur).
}

/**
 * FAZ-SEVİYESİ DÖNGÜ-KIRICI oto-kabul (oto-cevap + testler YEŞİL): bir faz PHASE_LOOP_MAX kez arka arkaya gate-fail
 * etti ama test takımı yeşil (yalnız method/kalite-gate blokladı) → KULLANICI SEÇİMİ = otomatik kabul + ilerle.
 * Gate-fail'e neden olan tech-debt bulgularını (varsa) accepted-findings'e yaz → kapı bir daha işaretlemez (döngü
 * İMZADAN BAĞIMSIZ kalıcı kırılır) + `phase-N-complete` (detail `accepted_after_loop` → verdict PARTIAL, çıplak
 * PASS DEĞİL) + advance. GÖRÜNÜR (çağıran mesaj basar) — sessiz sahte-yeşil değil.
 */
async function autoAcceptPhaseAfterLoop(p: PhaseId): Promise<void> {
  if (!runtime.state) return;
  const findings = getLastTechDebtFindings(runtime.state.project_root);
  const seen = new Set<string>();
  for (const f of findings) {
    const key = acceptedFindingKey(f.file, f.category, f.excerpt);
    if (seen.has(key)) continue;
    seen.add(key);
    await appendAcceptedFinding(runtime.state.project_root, {
      ts: Date.now(),
      scope: "tech-debt",
      file: f.file,
      category: f.category,
      snippet: f.excerpt,
      reason: `Faz ${p} döngü-kırıcı: test yeşil, otomatik kabul (accepted_after_loop)`,
    }).catch((e) => log.warn("orchestrator", "loop-accept finding write fail", e));
  }
  gateFailStreak.delete(p);
  // MAHKEME CRITICAL fix: phase-complete detail'i TAM OLARAK "soft_complete_after_fail" olmalı — computeVerdict
  // (harness-verdict.ts:97) yalnız BU string'i soft-fail sayıp verdict'i PARTIAL yapar. Başka detail → PASS →
  // "tüm gate'ler yeşil" sahte-yeşili + modül-stok/prototip'e "temiz" sızıntısı. Bilgi (accepted_after_loop) AYRI
  // event'te (phase-loop-break-accept) — denetim izi kaybolmaz, ama verdict dürüstçe PARTIAL ("mükemmel değil").
  await appendAuditModule(runtime.state.project_root, {
    ts: Date.now(),
    phase: p,
    event: `phase-${p}-complete`,
    caller: "mycl-orchestrator",
    detail: "soft_complete_after_fail",
  }).catch((e) => log.warn("orchestrator", "loop-accept complete audit fail", e));
  await appendAuditModule(runtime.state.project_root, {
    ts: Date.now(),
    phase: p,
    event: "phase-loop-break-accept",
    caller: "mycl-orchestrator",
    detail: `accepted_after_loop suite_green findings=${seen.size}`,
  }).catch((e) => log.warn("orchestrator", "loop-accept info audit fail", e));
  await advanceToNextPhase(p);
}

/**
 * TIMEOUT/asılma divert'i için errCtx'i GERÇEK-çözüm bağlamıyla zenginleştir (YZLLM 2026-07-09 "atlama YOK → gerçek
 * çözüm → çok-açılı orkestra"): HANG çerçevesi (kör-fix YASAK, yeniden-üreterek teşhis et) + E2E'de (Faz 16) dev-server
 * GERÇEK-GÖZLEM talimatı (`npm run dev`'i Bash ile çalıştır — statik tahmin değil) + rekürans/E2E'de çok-açılı orkestra
 * hipotezleri (işe/projeye uygun 3 mercek). `ctrl.lastFailReason`'a
 * DOKUNMAZ (failSignature imzası kararlı kalsın). Fail-soft (her parça hata yutar → çağıran derin-çözüm gövdesiyle devam).
 */
async function enrichTimeoutContext(errCtx: ErrorContext, n: PhaseId, ctrl?: FailReasonHolder): Promise<void> {
  const st = runtime.state;
  const cfg = runtime.config;
  if (!st || !cfg) return;
  const parts: string[] = [errCtx.detail ?? ""];
  const e2eHint =
    n === 16
      ? " Bu bir E2E gate'i: asılmanın EN sık sebebi dev-server'ın boot ETMEMESİdir (Playwright webServer 120s bekleyip " +
        "node:events 5xx). GERÇEK sebebi görmek için `npm run dev`'i (veya projenin dev komutunu) Bash ile ÇALIŞTIR, boot " +
        "hatasını/port durumunu gözlemle — statik tahmin DEĞİL, gerçek gözlem."
      : "";
  parts.push(
    "\n\n[TIMEOUT/HANG] Bu gate hata VERMEDİ — ASILDI/timeout (çıkış kodu yok). Olası kök: (a) uygulama/test kodunda " +
      "sonsuz döngü/runaway, (b) dev-server boot edemiyor, (c) gerçekten yavaş. KÖR DÜZELTME YASAK (asılmayı çözmez + " +
      "sahte-yeşil riski). Asılan komutu Bash ile YENİDEN ÜRETEREK gerçek sebebi teşhis et. Çözüm ancak GERÇEK yeniden-" +
      "koşuda geçer." +
      e2eHint,
  );
  // Çok-açılı orkestra ("bulamazsa"): rekürans (aynı asılma tekrar) VEYA E2E → işe/projeye uygun 3 mercek hipotez üretir.
  const prev = autoSolveSig.get(n);
  const recurring = !!prev && prev.sig === failSignature(n, ctrl) && prev.count >= 1;
  if (recurring || n === 16) {
    const bugReport =
      `Gate Faz ${n} hung/timed out (no exit code). Suspected: infinite loop / async race / dev-server boot-fail. ` +
      `Investigate THIS project's code (Read/Grep/Bash) to find the real cause, work- and project-appropriately.`;
    const hyps = await runTimeoutMultiAngle(cfg, st.project_root, bugReport, parts.join("\n"));
    if (hyps.length) {
      // TAZE kök-neden hipotezleri → yalnız detail (bilgi bağlamı). errCtx.priorAttempts'e YAZMA (mahkeme major fix): o alan
      // "zaten UYGULANDI, gate HÂLÂ fail → TEKRAR ÖNERME" anlamında; taze hipotezleri oraya koymak analizi kendi hipotezini
      // araştırmaktan MEN ederdi (yanlış çerçeve). Detail nötr bağlam olarak analyzeAndAskError/Faz 0 D1 prompt'una girer.
      parts.push(`\n\n[ÇOK-AÇILI KÖK-NEDEN HİPOTEZLERİ (taze — araştırılacak, denenmiş DEĞİL)]\n${hyps.join("\n")}`);
      emitChatMessage("system", `🔬 ${hyps.length} kök-neden hipotezi (çok açılı orkestra) üretildi → gerçek-çözüme rehber.`);
    }
  }
  errCtx.detail = parts.join("");
}

/**
 * FROZEN-GOAL FIX (sessiz-stall kapatma, 2026-06-25): hata analizi HİÇ üretilemediğinde (analyzeAndAskError null)
 * sessizce DÜŞME — pass-or-escalate. Eski hata: null → runtime.pendingErrorAnalysis null → isPipelineParked()
 * false → reconcileAndDrainTasks task'ı sessizce 'dropped' yapıp pipeline'ı öldürüyordu (bayat 'Model çalışıyor'
 * banner, kullanıcıya tıklanacak hiçbir şey yok). Bu yardımcı: pendingErrorAnalysis'e sentinel yazar (park =
 * isPipelineParked true → drop YOK) + eyleme dönük askq açar (OPT_REANALYZE/OPT_QUEUE). Oto-modda kullanıcı
 * izlemiyor → park = sessiz-stall → OPT_QUEUE OTO-route (hata iş listesine + görünür dur; OPT_REANALYZE
 * oto-seçilmediği için reanalyze→null→reanalyze sonsuz döngüsü YOK). Tüm failPhase null-yolları bunu çağırır.
 */
async function escalateUnanalyzableError(n: PhaseId, autoResolve: boolean, sig?: string): Promise<void> {
  // Savunmacı guard (sentinel-routing finding-e): mevcut gerçek bir bekleme varsa EZME.
  // 3 çağrı sitesinin hepsi bugün null garantili, ama gelecek site için kapıyı kapat.
  if (runtime.pendingErrorAnalysis !== null) {
    log.warn(
      "orchestrator",
      "escalateUnanalyzableError çağrıldı ama pendingErrorAnalysis zaten dolu — ezme korunuyor",
      { existingId: runtime.pendingErrorAnalysis.id, requestedPhase: n },
    );
    return;
  }
  const fbId = `error_analysis_fallback_${randomUUID()}`;
  const fallbackOptions = [OPT_REANALYZE, OPT_QUEUE]; // tek tanım — pending + emitAskq aynı listeyi kullanır (drift olmasın)
  runtime.pendingErrorAnalysis = {
    id: fbId,
    phase: n,
    blocking: true,
    options: fallbackOptions,
    solutions_tr: [],
    // FIX B (mahkeme): fallback pending'e de sig taşı → sonraki tur PREVIOUS ATTEMPTS hafızası tutarlı kalır.
    sig,
  };
  emitChatMessage(
    "system",
    `⚠️ Faz ${n}: hata analizi üretilemedi — sessizce durmuyorum. Seçenek: tekrar analiz, ya da iş listesine kaydedip devam.`,
  );
  if (autoResolve) {
    // Oto-çözüm: askq UI'a basmadan doğrudan "kaydet + devam" route et.
    await answerAskqAutomatically(fbId, OPT_QUEUE).catch((e: unknown) =>
      log.error("orchestrator", "escalateUnanalyzableError auto-route (queue) failed", e),
    );
    return;
  }
  // Oto-cevap KAPALI: askq'yı göster; kullanıcı seçer.
  emitAskq({
    id: fbId,
    question: `Faz ${n}: hata analizi üretilemedi. Ne yapalım?`,
    options: fallbackOptions,
  });
}

// (trySwitchSessionToZai + rerunPhaseAfterProviderSwitch KALDIRILDI — 2026-07-16, YZLLM: z.ai
// sağlayıcısı çıkarıldı. Fallback zinciri artık claude-CLI → claude-API'de biter; ikisi de
// tükendiyse GÖRÜNÜR mesaj + dürüst dur — sessiz sağlayıcı değişimi yok.)

/** YZLLM 2026-06-26: güncel faz kapsamını (needed_phases) frontend'e yolla — PhaseSidebar kapsam-dışı opsiyonelleri
 *  soluk göstersin. Scope değişen HER noktada + boot'ta çağrılır (tek doğruluk kaynağı runtime.state). */
function syncNeededPhases(): void {
  emitNeededPhases(runtime.state?.needed_phases ?? null);
}

// ── CEVAP-HATIRLAMA MERDİVENİ (YZLLM 2026-07-03) ─────────────────────────────────────────────────────
// Kademe 2 "aynı cevabı kullanayım mı?" onay askq'sı + Kademe 2/3 yeniden-uygulama. Aile-bağımsız: apply
// (kayıtlı cevabı uygula) ve fresh (taze soruya dön) closure'larını çağıran (failPhase / emit-site) taşır.

/**
 * Kademe 2: hafif onay askq'sı ("geçen sefer X demiştin, aynısını kullanayım mı?"). Oto-cevap AÇIKSA sessizce
 * TAZE soruya düşmez (merdivenin amacını bozar) → geçen seferki kararı (Evet) GÖRÜNÜR notla uygular.
 */
async function emitReuseConfirmAskq(args: {
  key: string;
  rec: AnswerMemoryRecord;
  intro: string;
  apply: () => Promise<void>;
  fresh: () => Promise<void>;
}): Promise<void> {
  const id = `answer_reuse_${randomUUID()}`;
  runtime.pendingAnswerReuse = {
    id,
    key: args.key,
    rec: args.rec,
    apply: args.apply,
    fresh: args.fresh,
  };
  emitChatMessage(
    "assistant",
    `${args.intro} Geçen sefer **${args.rec.answer}** demiştin. Aynı cevabı kullanayım mı?`,
  );
  const auto = autoAnswerPick([REUSE_YES, REUSE_NO], REUSE_YES);
  if (auto) {
    emitChatMessage(
      "system",
      `🤖 Oto-cevap açık — geçen seferki kararını (**${args.rec.answer}**) kullanıyorum.`,
    );
    await handleReuseConfirmAnswer(id, REUSE_YES);
    return;
  }
  emitAskq({
    id,
    question: "Aynı soru — geçen seferki cevabı kullanayım mı?",
    options: [REUSE_YES, REUSE_NO],
  });
}

/** Kademe 2 onay cevabını işle: Evet → onayla (kalıcı) + uygula; Hayır → taze soruya dön. */
async function handleReuseConfirmAnswer(id: string, sel: string): Promise<void> {
  const p = runtime.pendingAnswerReuse;
  if (!p || p.id !== id) return;
  runtime.pendingAnswerReuse = null;
  if (sel === REUSE_YES) {
    // Onayın KALICI yazıldığını doğrula: markReuseApproved disk hatasıyla başarısız olursa
    // reuseApproved=true diske geçmez → Kademe 3'e çıkamaz. O durumda kullanıcıya "otomatik
    // seçilecek" DEME (yanlış vaat + KATI #4 sessiz state uyumsuzluğu); dürüst mesaj ver.
    let approvedPersisted = true;
    if (runtime.state) {
      approvedPersisted = await markReuseApproved(runtime.state.project_root, p.key)
        .then(() => true)
        .catch((e) => {
          log.warn("orchestrator", "answer-memory markReuseApproved fail (non-fatal)", e);
          return false;
        });
    }
    emitChatMessage(
      "system",
      approvedPersisted
        ? `♻️ Aynı cevabı uyguluyorum: **${p.rec.answer}** — bundan sonra bu soru için otomatik seçilecek (sana söyleyerek).`
        : `♻️ Aynı cevabı uyguluyorum: **${p.rec.answer}** — ancak onay kalıcı kaydedilemedi; bu soru tekrar gelirse yeniden sorabilirim.`,
    );
    await p.apply();
  } else {
    emitChatMessage("system", "👍 Tamam, bu soruyu yeniden değerlendirelim.");
    await p.fresh();
  }
}

/**
 * Kademe 2/3: kayıtlı hata-analizi cevabını YENİDEN uygula. Sentetik pending kurup kanonik dispatch'i
 * (handleAskqAnswer) yeniden kullanır → kayıtlı metin doğrudan gönderilir (güncel seçenek listesine bakılmaz,
 * yeniden-ifadeye dayanıklı). fromRecall=true → handleAskqAnswer bu cevabı answer-memory'ye TEKRAR KAYDETMEZ.
 * DEĞİŞMEZ (mahkeme): Hook B YALNIZ answerKind="solution" kaydeder → buraya hep bir çözüm yönü gelir; sabit-etiket
 * (OPT_ACCEPT_CONTINUE/QUEUE/STOP_MANUAL) HİÇ ulaşmaz → blocking:false + acceptContinuePhase yokluğu güvenli
 * (çözüm yönü executeDispatchedIntent debug akışına gider; güvenlik-kabul dalı gerektirmez).
 */
/**
 * ANA KURAL SINIR ÇEVİRİSİ (YZLLM 2026-07-18: "main ajan ile iletişim tamamen İngilizce"): main'e
 * (Faz 0/8 promptları) gidecek TÜRKÇE kaynaklı metni (kullanıcının seçtiği/yazdığı çözüm, recall
 * kaydı) İngilizceye çevirir. Çeviri patlarsa ORİJİNAL metin + görünür not (sessiz fallback yok;
 * Faz 0'ın kendi bugReport tr-to-en ağı ikinci hat). Zaten İngilizce kısa metinde de zararsızdır
 * (translator EN→EN verbatim döner).
 */
async function toEnglishForMain(text: string): Promise<string> {
  const t = text.trim();
  if (!t || !runtime.config) return t;
  try {
    const r = await translate(runtime.config, t, "tr-to-en");
    return r.text;
  } catch (e) {
    log.warn("orchestrator", "main sınır çevirisi başarısız — orijinal iletildi", { error: String(e).slice(0, 120) });
    emitChatMessage("system", "🌐 Çevirmen erişilemedi — seçilen çözüm metni main ajana özgün haliyle iletildi (Faz 0 kendi çeviri ağıyla telafi eder).");
    return t;
  }
}

async function applyRecalledErrorAnswer(
  n: PhaseId,
  sig: string,
  rec: AnswerMemoryRecord,
): Promise<void> {
  const pid = `error_analysis_${randomUUID()}`;
  runtime.pendingErrorAnalysis = {
    id: pid,
    phase: n,
    blocking: false,
    sig,
    options: [rec.answer],
    solutions_tr: [rec.answer],
    // ANA KURAL: recall kaydı TR — main'e giden eşlenik burada çevrilir (gösterim TR kalır).
    solutions_en: [await toEnglishForMain(rec.answer)],
    fromRecall: true,
  };
  await answerAskqAutomatically(pid, rec.answer);
}

// ── CEVAP-HATIRLAMA — Faz 3 KAPSAM ailesi (YZLLM 2026-07-03) ─────────────────────────────────────────
// Kararlı anahtar: önerilen-faz-seti (sıralı). Sabit-etiket cevaplar ("onayla"/"tüm fazlar") ama recall'da
// güncel `proposed` ile pending YENİDEN kurulur → gate-error'daki bağlam-kaybı sorunu YOK (mahkeme dersi).

/** Faz 3 kapsam sorusu kararlı anahtarı — aynı önerilen-faz-seti → aynı soru. */
function phaseScopeKey(proposed: number[]): string {
  return `phase-scope:${[...proposed].sort((a, b) => a - b).join(",")}`;
}

/** Kademe 1 / "Hayır" (fresh): normal faz-kapsam askq'sını emit et (pending kur + soru). */
function emitPhaseScopeAskq(proposed: number[]): void {
  const phaseList = proposed.map((p) => `Faz ${p}`).join(", ");
  const askqId = `phase_scope_${randomUUID()}`;
  runtime.pendingPhaseScope = { askqId, proposed };
  emitChatMessage(
    "assistant",
    `Bu iterasyon için önerilen fazlar: **${phaseList}**.\n\n` +
      `Brief'te gerekçesi yazılı. Onaylar mısın?`,
  );
  emitAskq({
    id: askqId,
    question: "Faz kapsamı nasıl olsun?",
    options: ["✅ Önerilen seti onayla", "⚙️ Tüm fazları çalıştır", "Vazgeç"],
    multi_select: false,
    allow_other: false,
  });
}

/** Kademe 2/3: kayıtlı kapsam cevabını YENİDEN uygula. Güncel `proposed` ile sentetik pending → kanonik dispatch
 *  (handleAskqAnswer). fromRecall=true → cevap dalı answer-memory'ye TEKRAR kaydetmez. */
async function applyRecalledPhaseScope(proposed: number[], rec: AnswerMemoryRecord): Promise<void> {
  const askqId = `phase_scope_${randomUUID()}`;
  runtime.pendingPhaseScope = { askqId, proposed, fromRecall: true };
  await answerAskqAutomatically(askqId, rec.answer);
}

/**
 * CANLILIK GARANTİSİ (YZLLM 2026-07-18: "hiç bir zaman durmayacağını ve döngüye girmeyeceğini garanti
 * etmeliyiz"): otonom modda (oto-cevap) bir terminal-dur noktası işi ASKIDA BIRAKMAZ.
 *  - Kuyruk işi aktifse: hiçbir şey yapmaz — reconcile işi pending+attempts'e döndürür, merdiven sahiplenir.
 *  - Kuyruk-DIŞI akışsa (doğrudan mesaj/Çalıştır): işi kuyruğa alır (attempts=1 + neden) → merdiven
 *    (farklı yaklaşım + tavan 3 + canlandırma) sahiplenir; drain reconcile'da kendiliğinden sürer.
 * Manuel modda dokunmaz (dur + rehber = kullanıcı sürer; bu donma değil, tasarım). Döngü garantisi
 * merdivenin tavanından gelir (tavanlı iş otomatik seçilmez → aynı iş sonsuz dönemez).
 */
async function ensureAutonomousContinuation(reason: string): Promise<void> {
  if (!autoAnswerSuggested()) return;
  if (!runtime.state) return;
  if (runtime.currentTaskId || runtime.currentBatch) {
    // Kuyruk işi: reconcile pending+attempts'e döndürecek (merdiven sahiplenir). SOMUT rehberlik
    // (mahkeme MEDIUM 2026-07-18): jenerik "tamamlanmadan durdu" notu bu nedeni EZMESİN → sonraki
    // returnTaskToPending bu nedeni kullansın (tek seferlik).
    _pendingStopReason = reason;
    return;
  }
  const text = _lastDevelopText?.trim();
  if (!text) return; // devam ettirilecek somut iş metni yok → genel emniyet ağı (bekçi) kalır
  const root = runtime.state.project_root;
  // MAHKEME HIGH (2026-07-18): intake dedup'undan geçmeyen doğrudan append, tekrar eden STOP'ta aynı
  // işi kuyruğa katlayabilirdi (tavan 3×N'e çıkar). Bekleyenlerle benzerlik kontrolü — varsa ekleme.
  const pendingNow = (await readTasks(root).catch(() => [])).filter((t) => taskStatus(t) === "pending");
  if (pendingNow.some((t) => textSimilarity(t.text, text) > 0.7)) {
    emitChatMessage("system", "🧭 Durmuyorum: bu iş zaten kuyrukta bekliyor — merdiven sahiplenecek (çift kayıt eklemedim).");
    _drainActive = true;
    return;
  }
  await appendTask(root, {
    id: randomUUID(),
    ts: Date.now(),
    text: text.slice(0, 300),
    status: "pending",
    source: "auto",
    attempts: 1,
    last_fail: reason.slice(0, 200),
  }).catch((e) => log.warn("orchestrator", "canlılık: iş kuyruğa alınamadı", e));
  await emitQueueChangedFor(root);
  emitChatMessage(
    "system",
    "🧭 Durmuyorum: yarım kalan iş kuyruğa alındı — daraltılmış/farklı yaklaşımla otomatik yeniden denenecek.",
  );
  _drainActive = true;
}

// Son terminal-dur nedeni (tek seferlik) — reconcile'ın jenerik orphan notu yerine SOMUT rehberlik
// last_fail'e taşınsın (mahkeme MEDIUM 2026-07-18: 'farklı yaklaşım' notu tam gerektiği anda eziliyordu).
let _pendingStopReason: string | null = null;
/**
 * Prompt 146: iş süre bütçesi aşıldığı için durdu → kuyruğa dönerken deneme tavanına çekilir (kendiliğinden yeniden koşmaz).
 * Prompt 235: metin verilirse aynı kural, iletide o neden söylenir (kullanıcı "dur — elle inceleyeceğim" dedi).
 */
let _pendingNoAutoRetry: boolean | string = false;

/**
 * Prompt 235: kullanıcı "dur — elle inceleyeceğim" dedi. O anki kuyruk işi ya da küme varsa uzlaştırma onu kuyruğa
 * döndürürken kendiliğinden yeniden başlatmaz (var olan noAutoRetry; deneme tavanına çekilir, "Tekrar Dene" ile sürer).
 * Kuyruk işi yoksa hiçbir şey yapmaz. Dönüş: bir iş durduruldu mu.
 */
function holdCurrentTaskForManualReview(why: string): boolean {
  if (!runtime.currentTaskId && !runtime.currentBatch) return false;
  _pendingNoAutoRetry = `${why} (kullanıcı durdurdu)`;
  _pendingStopReason = `${why}: kullanıcı "dur — elle inceleyeceğim" seçti`;
  return true;
}

/**
 * Prompt 64 (koşu 54): hata analizi Claude'a AĞ üzerinden ulaşamadı → var olan erişim beklemesi (kredi, limit, 529 ve müfettiş
 * dallarıyla aynı kalıp): sıradaki işler denemelerini yakmasın (`_drainActive = false`), beklerken iş deneme sayılmaz ve
 * iterasyon durumu korunur, erişim dönünce kaldığı fazdan sürer.
 */
function waitForProviderNetwork(n: PhaseId): void {
  emitChatMessage(
    "system",
    "⛔ **Claude'a ağ üzerinden ulaşılamıyor** (internet ya da DNS) — hata analizi yapılamadı. Bu bir ortam sorunu, proje " +
      "hatası DEĞİL; işi deneme saymıyor, ilerlemeyi koruyorum. Bağlantı dönünce kaldığım fazdan otomatik devam edeceğim.",
  );
  _drainActive = false;
  armLlmOutageWait("Claude'a ağ üzerinden ulaşılamıyor", makePhaseOutageResume(n));
}

/**
 * LLM kesintisi devam kapanışı (YZLLM 2026-07-17 "5 dk'da bir denesin / reset saatinde devam etsin"):
 * kesilen fazı, erişim dönünce OTOMATİK yeniden koşar. Emniyetler: pipeline zaten koşuyorsa (kullanıcı
 * 'Çalıştır'a bastı) ya da faz manuel ilerletildiyse ÇİFT koşum yok — görünür not + atla.
 */
function makePhaseOutageResume(n: PhaseId): () => Promise<OutageResumeResult> {
  // MAHKEME CRITICAL (2026-07-23): meşgul/askq atlaması eskiden beklemeyi SESSİZCE sonlandırıyordu →
  // kuyruksuz faz-vuruş köşesinde (watchdog hasPending şartına takılır, kuyrukta iş yok) kalıcı durma.
  // Artık "skipped" dönülür → fire beklemeyi SESSİZCE yeniden kurar; mesaj yalnız İLK atlamada (spam yok,
  // şerit zaten "LLM erişimi bekleniyor" göstermeye devam eder — görünürlük orada).
  let skipNoticeShown = false;
  return async () => {
    if (_handlingUserMessage || _pipelineDepth > 0 || runtime.controller !== null || getActiveAskq() !== null) {
      if (!skipNoticeShown) {
        skipNoticeShown = true;
        emitChatMessage(
          "system",
          "ℹ️ Otomatik devam şimdilik atlandı — sistem meşgul (yeni mesaj/askq/faz sürüyor). Beklemeye devam ediyorum; meşguliyet çözülünce yeniden deneyeceğim.",
        );
      }
      return "skipped";
    }
    if (!runtime.state) {
      emitChatMessage("system", "ℹ️ Otomatik devam sonlandı — proje bu arada değişmiş.");
      return "resumed";
    }
    // KUYRUK YOLU (mahkeme CRITICAL 2026-07-18): kesinti bir kuyruk işini vurduysa reconcile işi çoktan
    // pending'e döndürmüştür (currentTaskId=null, drain kapalı) → fazı değil KUYRUĞU sürdür (iş, deneme
    // bağlamıyla baştan ele alınır; aynı ölü sağlayıcıya art arda faz koşup deneme yakılmaz).
    if (!runtime.currentTaskId && nextPendingTask(await readTasks(runtime.state.project_root).catch(() => []))) {
      emitChatMessage("system", "🔄 LLM erişimini yeniden deniyorum — açıldıysa kaldığım yerden devam edeceğim.");
      _drainActive = true;
      await reconcileAndDrainTasks();
      return "resumed";
    }
    if (runtime.state.current_phase !== n) {
      emitChatMessage("system", "ℹ️ Otomatik devam sonlandı — durum bu arada değişmiş (faz elle ilerletilmiş ya da proje değişmiş).");
      return "resumed";
    }
    if (n >= 1) {
      emitChatMessage("system", "🔄 LLM erişimini yeniden deniyorum — açıldıysa kaldığım yerden devam edeceğim.");
      await startPhase(n, "outage-resume"); // kesilen fazı yeniden koş (prompt 256: sıra kapısından)
    } else {
      emitChatMessage("system", "ℹ️ Faz 0 kesilmişti — devam için işi yeniden başlat ('Çalıştır' ya da mesaj).");
    }
    return "resumed";
  };
}

/**
 * Tutmayan kullanıcı durdurmasının bütün bayraklarını at (durdurma + otomatik devam + yönlendirme koruması).
 * Bir faza yönlendirme bekliyorduysa uygulanmadığı GÖRÜNÜR söylenir (sessiz düşüş yok); `why` nedeni verir.
 */
function dropStaleUserAbort(why: string): void {
  const resume = _resumePhaseAfterAbort;
  clearUserInitiatedAbort();
  _resumePhaseAfterAbort = null;
  // Yönlendirme koruması yalnız bu durdurmanın hedefi içinse at (başka bir yönlendirmeyi silme).
  if (resume !== null && _userRedirectPending === resume) _userRedirectPending = null;
  if (resume !== null) {
    emitChatMessage(
      "system",
      `ℹ️ ${why}; Faz ${resume}'e yönlendirme uygulanmadı, akış normal sürüyor. Hâlâ istiyorsan Faz ${resume}'i yeniden iste.`,
    );
  }
}

/** Prompt 149: bu yinelemenin tahmini (yoksa ya da başka yinelemeye aitse null). */
function currentPhaseEstimate(state: State): NonNullable<State["phase_estimate"]> | null {
  const e = state.phase_estimate;
  if (!e) return null;
  if (e.iteration !== (state.iteration_count ?? 1)) return null;
  if (e.iteration_started_at !== undefined && e.iteration_started_at !== state.iteration_started_at) return null;
  return e;
}

/** Prompt 149: spec'in kabul ölçütü sayısı (okunamazsa 0 — tahmin orantılanmaz). */
async function specAcceptanceCriteriaCount(state: State): Promise<number> {
  try {
    return countAcceptanceCriteria(await fsReadFile(currentSpecPath(state), "utf-8"));
  } catch (e) {
    // Spec okunamadı → ölçüt sayısı bilinmiyor; tahmin orantılanmaz, kayda ölçüt sayısı girmez (görünür log).
    log.warn("orchestrator", "süre tahmini: spec okunamadı — kabul ölçütü sayısı yok", { error: String(e) });
    return 0;
  }
}

/**
 * Prompt 152: projenin yaşı (denetim kaydının ilk olayı → şimdi). Kayıt okunamazsa yaş bilinmiyor → genç sayılır (fazlar
 * atlanır; ileti bunu söyler) ve log'a yazılır — sessiz değil (kural 4).
 */
async function projectAgeStatus(
  projectRoot: string,
): Promise<{ run: boolean; ageDays: number | undefined; trialBypass: boolean }> {
  let firstTs: number | undefined;
  try {
    firstTs = await readFirstAuditTimestamp(projectRoot);
  } catch (e) {
    log.warn("orchestrator", "proje yaşı: denetim kaydı okunamadı — yaş bilinmiyor, genç sayılıyor", { error: String(e) });
    firstTs = undefined;
  }
  // Prompt 245: deneme anahtarı açıksa genç projede de koşar (`trialBypass`); anahtar yokken karar aynen.
  return ageGateDecision(firstTs, Date.now(), process.env);
}

/** Prompt 245: deneme anahtarının sohbet satırı süreç başına bir kez (denetim kaydı her yaşa bağlı faz için yazılır). */
let _trialAgeBypassAnnounced = false;

/** Prompt 152: yaş nedeniyle atlanacaksa denetim ayrıntısı ve ileti; olgun projede `null` (faz bugünkü gibi koşar). */
async function projectAgeSkipFor(projectRoot: string, phase: number): Promise<{ detail: string; message: string } | null> {
  const age = await projectAgeStatus(projectRoot);
  if (age.trialBypass) {
    // Prompt 245: yaş kuralını deneme anahtarı kaldırdı — görünür kayıt ve (bir kez) sohbet satırı; faz koşar.
    const t = trialAgeBypassText(phase, age.ageDays);
    await appendAuditModule(projectRoot, {
      ts: Date.now(),
      phase: phase as PhaseId,
      event: "age-gate-trial-bypass",
      caller: "mycl-orchestrator",
      detail: t.detail,
    }).catch((e) => log.warn("orchestrator", "deneme anahtarı kaydı yazılamadı", { error: String(e) }));
    if (!_trialAgeBypassAnnounced) {
      _trialAgeBypassAnnounced = true;
      emitChatMessage("system", t.message);
    }
    log.info("orchestrator", "age gate bypassed (trial switch)", { phase, ageDays: age.ageDays });
    return null;
  }
  return age.run ? null : projectAgeSkipText(phase, age.ageDays);
}

/**
 * Prompt 149: tahminde atlanacak fazlar — akışın kendi kapsam kararıyla aynı (`phaseScopeDecision`: veritabanı var ve şema yoksa
 * Faz 7 kapsam dışında olsa da koşar) ve arayüzsüz projede Faz 5. Kapsam henüz onaylanmadıysa önerilen kapsam kullanılır.
 */
async function estimateSkipSet(state: State): Promise<Set<number>> {
  const scope = state.needed_phases ?? state.needed_phases_proposed;
  const skip = new Set<number>();
  // Prompt 152: genç projede yaşa bağlı faz (prompt 265'ten beri yalnız Faz 17) atlanır → tahminde 0 ve "Atlanacak" satırında (akışın kendi kararıyla aynı işlev).
  const age = await projectAgeStatus(state.project_root);
  // Prompt 194: iş parçası Faz 3'ten başlar (Faz 1-2 üst işte yapıldı) → parçanın tahmininde başlangıç fazından öncekiler 0.
  // Prompt 198: ileti girişinin parçası Faz 1'den başlar (`from_phase` yok) → tahmini bölünmeyen işinki gibidir.
  const queued = await currentQueueTask(state.project_root);
  const pieceFrom = queued?.parent_id !== undefined ? queued.from_phase : undefined;
  for (const p of ESTIMATE_PHASES) {
    if (pieceFrom !== undefined && p < pieceFrom) {
      skip.add(p);
      continue;
    }
    if (AGE_GATED_PHASES.has(p) && !age.run) {
      skip.add(p);
      continue;
    }
    if (p === 5 && state.skip_ui_phases === true) {
      skip.add(p);
      continue;
    }
    // Prompt 217: deneme anahtarı açıkken akış Faz 9'u atlar → tahminde de 0 ve "Atlanacak" satırında (akışın kendi kararı).
    if (p === 9 && trialSkipsPhase9(process.env)) {
      skip.add(p);
      continue;
    }
    if (!phaseOutOfScope(p, scope)) continue;
    const decision = phaseScopeDecision({
      phaseId: p,
      neededPhases: scope,
      hasDatabase: state.has_database,
      schemaPresent:
        p === 7 && state.has_database === true
          ? (await collectSchemaFiles(state.project_root).catch(() => [{ path: "?", content: "" }])).length > 0
          : null,
    });
    if (decision === "skip") skip.add(p);
  }
  return skip;
}

/**
 * Prompt 149 (inceleme bulgusu): kapsam sorusu cevaplanınca ("Tüm fazları çalıştır" ya da başka bir kapsam) atlanacak fazlar
 * değiştiyse tahmin yeniden hesaplanıp yeniden yazılır.
 */
async function refreshPhaseEstimateForScope(state: State): Promise<State> {
  const est = currentPhaseEstimate(state);
  if (!est) return state;
  const before = est.items.filter((i) => i.source === "skipped").map((i) => i.phase).join(",");
  const after = [...(await estimateSkipSet(state))].sort((a, b) => a - b).join(",");
  if (before === after) return state;
  emitChatMessage("system", "⏳ Kapsam netleşti — süre tahmini güncellendi:");
  return emitPhaseEstimateAfterBrief(state);
}

/**
 * Prompt 149 (Ümit'in isteği): Faz 3 brif onayından hemen sonra faz başına süre tahmini — model değil, kayıtlar (proje →
 * ortak kayıt → bütçe tablosu). Duruma yazılır (yineleme kapsamlı). Kayıt okunamazsa görünür not, akış durmaz.
 */
async function emitPhaseEstimateAfterBrief(state: State): Promise<State> {
  let costs: CostRecord[];
  let shared: Awaited<ReturnType<typeof readSharedPhaseDurations>>;
  try {
    [costs, shared] = await Promise.all([readCosts(state.project_root), readSharedPhaseDurations()]);
  } catch (e) {
    log.warn("orchestrator", "süre tahmini: kayıt okunamadı", { error: String(e) });
    const unread = await currentQueueTask(state.project_root); // prompt 194: kuyruk işinde ileti işin adını taşır
    emitChatMessage(
      "system",
      `⏳ Süre tahmini${unread ? ` — ${pieceLabel(unread)}` : ""}: tahmin için yeterli kayıt yok (kayıt okunamadı) — akış sürüyor.`,
    );
    return state;
  }
  const skip = await estimateSkipSet(state);
  const items = estimatePhaseDurations({
    projectCosts: costs,
    currentIteration: state.iteration_count ?? 1,
    shared,
    stack: state.stack ?? "unknown",
    skip,
  });
  // Prompt 194: kuyruk işinde (iş parçası ya da bölünmeyen iş) ileti işin adını taşır; kayıt yetersizse açıkça söyler.
  const task = await currentQueueTask(state.project_root);
  emitChatMessage("system", renderEstimateMessage(items, task ? { label: pieceLabel(task) } : undefined));
  const next: State = {
    ...state,
    phase_estimate: {
      iteration: state.iteration_count ?? 1,
      ...(state.iteration_started_at !== undefined ? { iteration_started_at: state.iteration_started_at } : {}),
      items,
    },
    updated_at: Date.now(),
  };
  await saveState(next);
  if (task) await recordTaskEstimate(state.project_root, task, items); // prompt 194: tahmin iş kaydına ve CSV'ye
  return next;
}

/** Prompt 149: Faz 4 spec onayında Faz 8 tahmini kabul ölçütü sayısıyla orantılanır (yalnız ortak kayıtta ölçüt sayısı varsa). */
async function adjustPhase8EstimateAfterSpec(state: State): Promise<State> {
  const est = currentPhaseEstimate(state);
  const item8 = est?.items.find((i) => i.phase === 8);
  if (!est || !item8) return state;
  const acCount = await specAcceptanceCriteriaCount(state);
  let shared: Awaited<ReturnType<typeof readSharedPhaseDurations>>;
  try {
    shared = await readSharedPhaseDurations();
  } catch (e) {
    // Sessiz geçiş yok (kural 4): ortak kayıt okunamadı → Faz 8 tahmini güncellenmedi, görünür not.
    log.warn("orchestrator", "süre tahmini: ortak kayıt okunamadı", { error: String(e) });
    emitChatMessage("system", "⏳ Faz 8 tahmini güncellenemedi: tahmin için yeterli kayıt yok (ortak kayıt okunamadı).");
    return state;
  }
  const adj = adjustPhase8ForAcceptanceCriteria({
    estimate: item8,
    acCount,
    shared,
    stack: state.stack ?? "unknown",
    kind: iterationKindOf(state.iteration_count ?? 1),
  });
  if (!adj) return state;
  emitChatMessage("system", `⏳ Faz 8 tahmini kabul ölçütü sayısına göre güncellendi: ~${fmtMinutes(adj.ms)} dk (${acCount} ölçüt).`);
  const next: State = {
    ...state,
    phase_estimate: { ...est, items: est.items.map((i) => (i.phase === 8 ? adj : i)) },
    updated_at: Date.now(),
  };
  await saveState(next);
  // Prompt 194: güncellenen tahmin koşan kuyruk işinin kaydına da yazılır.
  const task = await currentQueueTask(state.project_root);
  if (task && next.phase_estimate) await recordTaskEstimate(state.project_root, task, next.phase_estimate.items);
  return next;
}

/**
 * Prompt 149: akış sonunda tahmin ile gerçeğin tablosu (gerçek = `cost.jsonl` süresi, soru bekleme hariç); tahminin iki katını
 * aşan fazda kayıttan neden. YALNIZ PASS biten akışın süreleri ortak kayda eklenir. Hata akışı bozmaz ama görünür yazılır.
 */
async function reportPhaseEstimateAtPipelineEnd(state: State, verdict: string | undefined): Promise<void> {
  // İnceleme bulgusu: aynı yinelemede akış sonuna yeniden varılırsa (hata düzeltmesi, paralel küme) süreler toplanmış olurdu —
  // karşılaştırma ve kayıt yineleme başına BİR kez (ilk akış sonu; düzeltme koşusu kayda girmez).
  const recordKey = `${state.iteration_count ?? 1}-${state.iteration_started_at ?? 0}`;
  if (state.phase_durations_recorded === recordKey) {
    log.info("orchestrator", "süre tahmini: bu yinelemenin süreleri zaten karşılaştırıldı/kaydedildi", { recordKey });
    return;
  }
  if (runtime.state) {
    runtime.state = { ...runtime.state, phase_durations_recorded: recordKey, updated_at: Date.now() };
    await saveState(runtime.state).catch((e) => log.warn("orchestrator", "phase_durations_recorded yazılamadı", e));
  }
  try {
    const iteration = state.iteration_count ?? 1;
    const actual = phaseDurationsOfIteration(await readCosts(state.project_root), iteration);
    const est = currentPhaseEstimate(state);
    if (est) {
      const audit = eventsSince(await readAuditLog(state.project_root), state.iteration_started_at ?? 0);
      emitChatMessage("system", renderComparisonTable(comparePhaseDurations(est.items, actual, audit)));
    }
    const records = sharedRecordsForRun({
      verdict,
      stack: state.stack ?? "unknown",
      iteration,
      actual,
      acCount: await specAcceptanceCriteriaCount(state),
      nowMs: Date.now(),
    });
    await appendSharedPhaseDurations(records);
  } catch (e) {
    log.warn("orchestrator", "süre tahmini karşılaştırması/kaydı başarısız", { error: String(e) });
    emitChatMessage("system", "⚠️ Süre tahmini karşılaştırması ya da kaydı yapılamadı (kayıt okunamadı/yazılamadı) — akış sonucu etkilenmez.");
  }
}

/** Prompt 167: Faz 6 onayından sonra hangi faza geçilecek (yeniden açılan incelemede Faz 10, değilse Faz 7). */
function uiReviewPendingRereview(): boolean {
  const st = runtime.state;
  return !!st?.ui_rereview?.pending && st.ui_rereview.ts === st.iteration_started_at;
}
function uiReviewNextText(): string {
  return uiReviewPendingRereview() ? "Faz 10'a" : "Faz 7'e";
}

/**
 * Prompt 167: Faz 6 onayından sonra ilerleme. Yeniden açılan incelemenin onayında Faz 7-9 YENİDEN koşmaz (kod zaten kesinleşti):
 * işaret temizlenir ve Faz 10'a geçilir. Değilse bugünkü gibi Faz 7'ye.
 */
async function advanceAfterUiReview(): Promise<void> {
  if (runtime.state && uiReviewPendingRereview()) {
    runtime.state = { ...runtime.state, ui_rereview: { ts: runtime.state.ui_rereview!.ts, pending: false }, updated_at: Date.now() };
    await saveState(runtime.state);
    // İnceleme bulgusu: görsel taban terfisi `advanceToNextPhase(6)` içinde yalnız Faz 6'dan geçişte yapılır; yeniden açılan
    // incelemenin onayında da (kullanıcının onayladığı güncel görünüm) yeni taban olsun.
    await promoteVisualBaseline(runtime.state.project_root);
    await advanceToNextPhase(9);
    return;
  }
  await advanceToNextPhase(6);
}

/**
 * Prompt 193: Faz 8 ya da Faz 9 başlamadan (boru hattı ve tek faz koşusu) otomatik onayda beklenmeyen Faz 4 merceğinin sonucu
 * yazılır (`settleDeferredSpecLens`); durumdaki işaret temizlendiyse durum kaydedilir. Tutulan sonuç ya da işaret yoksa iş yok.
 */
async function settleSpecLensBeforeCode(state: State): Promise<State> {
  const patch = await settleDeferredSpecLens(state);
  if (Object.keys(patch).length === 0) return state;
  const cur = runtime.state ?? state;
  runtime.state = { ...cur, ...patch, updated_at: Date.now() };
  await saveState(runtime.state);
  return runtime.state;
}

/**
 * Prompt 167: Faz 6'dan çıkarken onay anının proje ağacını kaydeder (arayüzlü, MyCL projesi, istek başlamış). Kaydedilemezse
 * neden durumda kalır ve görünür yazılır; denetim noktası güvenli tarafta yeniden açar.
 */
async function recordUiReviewBaseIfNeeded(state: State): Promise<State> {
  const ts = state.iteration_started_at;
  if (state.skip_ui_phases || state.origin === "foreign" || ts === undefined) return state;
  const r = await recordUiReviewBase(state.project_root, ts);
  const base = r.ok ? { ts, ref: r.ref } : { ts, error: r.reason };
  if (!r.ok) {
    emitChatMessage("system", `ℹ️ Arayüz onayı anındaki proje durumu kaydedilemedi (${r.reason}) — onaydan sonraki arayüz değişikliği güvenli tarafta ele alınacak.`);
  }
  const cur = runtime.state ?? state;
  runtime.state = { ...cur, ui_review_base: base, updated_at: Date.now() };
  await saveState(runtime.state);
  return runtime.state;
}

/**
 * Prompt 167: Faz 9 bitip Faz 10 başlamadan önceki denetim noktası. Onay anının ağacı ile şimdiki ağaç karşılaştırılır (yazma
 * olaylarına güvenilmez — Bash ile yazılan dosya görünmezdi); değişenler saf `classifyUiImpact` ile sınıflanır, karar saf
 * `uiReReviewDecision`. "reopen" → kayıt + sohbet + işaret, true döner (çağıran Faz 6'ya döner). "measure" → yalnız kayıt.
 */
async function maybeReopenUiReview(state: State): Promise<boolean> {
  const ts = state.iteration_started_at;
  const base = state.ui_review_base;
  const reviewed = ts !== undefined && base?.ts === ts;
  // Prompt 181: atlama listesi boş işaret (kapı hedefine taşınan ya da atlanacak fazı olmayan düzeltme) bugünkü gibi
  // "işaret yok" sayılır; düzeltme akışı aşağıdaki denetim kaydı yoluyla anlaşılır.
  let fixFlow = (state.fix_return?.skip_phases.length ?? 0) > 0;
  if (!fixFlow && reviewed) {
    // Akış bu istekte zaten bitmişse (Faz 17), bu geçiş bir hata düzeltme akışıdır — bugünkü gibi Faz 6 yeniden açılmaz.
    const ev = await readAuditLog(state.project_root).catch(() => [] as Awaited<ReturnType<typeof readAuditLog>>);
    fixFlow = ev.some((e) => e.event === "phase-17-complete" && (e.ts ?? 0) >= (ts ?? 0));
  }
  let impact: { ui: number; unclassified: number } | "unknown" = { ui: 0, unclassified: 0 };
  let shown: string[] = [];
  let why = "";
  const skip = state.skip_ui_phases === true || state.origin === "foreign" || !reviewed || fixFlow;
  if (!skip) {
    if (!base?.ref) {
      impact = "unknown";
      why = base?.error ?? "onay anı kaydı yok";
    } else {
      const r = await changedSinceIterationBase(state.project_root, base.ref);
      if (!r.ok) {
        impact = "unknown";
        why = r.reason;
      } else {
        const units = r.files.length > 0 ? await resolveUnits(state.project_root, r.files).catch(() => null) : [];
        const c = classifyUiImpact(r.files, units);
        impact = { ui: c.ui.length, unclassified: c.unclassified.length };
        shown = [...c.ui, ...c.unclassified];
      }
    }
  }
  const decision = uiReReviewDecision({
    skipUi: state.skip_ui_phases === true,
    foreign: state.origin === "foreign",
    reviewed,
    fixFlow,
    phase5OutOfScope: phaseOutOfScope(5, state.needed_phases),
    alreadyReopened: state.ui_rereview?.ts === ts,
    impact,
  });
  if (decision === "none") return false;
  const n = impact === "unknown" ? 0 : impact.ui + impact.unclassified;
  if (decision === "measure") {
    await appendAuditModule(state.project_root, {
      ts: Date.now(),
      phase: 9,
      event: "ui-changed-after-review",
      caller: "mycl-orchestrator",
      detail: `files=${n} reopened=false`,
    }).catch((e) => log.warn("orchestrator", "ui-changed-after-review yazılamadı", e));
    return false;
  }
  await appendAuditModule(state.project_root, {
    ts: Date.now(),
    phase: 6,
    event: "phase-6-reopened",
    caller: "mycl-orchestrator",
    detail: `neden=ui-changed-after-review files=${impact === "unknown" ? `unknown (${why.slice(0, 80)})` : n}`,
  }).catch((e) => log.warn("orchestrator", "phase-6-reopened yazılamadı", e));
  const list = shown.slice(0, 6).join(", ") + (shown.length > 6 ? ` (+${shown.length - 6})` : "");
  emitChatMessage(
    "system",
    impact === "unknown"
      ? `🔁 Arayüz onayından sonra neyin değiştiği ölçülemedi (${why}) — güvenli tarafta kalıyorum: arayüzü yeniden incele.`
      : `🔁 Arayüz, onayından sonra değişti: ${list}. Yeniden incele.`,
  );
  const cur = runtime.state ?? state;
  runtime.state = { ...cur, ui_rereview: { ts: ts!, pending: true }, updated_at: Date.now() };
  await saveState(runtime.state);
  return true;
}

/**
 * Prompt 165: istek tabanını kaydeder — projenin isteğin başladığı andaki hâli (geçici indeksle git ağacı → `refs/mycl/
 * iteration-base`; HEAD, dallar, kullanıcının indeksi ve dosyaları değişmez). Bu isteğe ait taban zaten varsa dokunmaz
 * (sürdürme). Kaydedilemezse bugünkü yol çalışır, nedeni görünür yazılır (istek başına bir kez).
 */
async function ensureIterationBase(): Promise<{ ok: true } | { ok: false; reason: string }> {
  const st = runtime.state;
  if (!st) return { ok: false, reason: "aktif proje yok" };
  if (st.iteration_started_at === undefined) return { ok: false, reason: "istek başlangıcı yok" };
  if (st.iteration_base_ref && st.iteration_base_ts === st.iteration_started_at) return { ok: true };
  const r = await recordIterationBase(st.project_root, st.iteration_started_at);
  if (!r.ok) {
    await noteIterationBaseMissing(st.project_root, st.iteration_started_at, r.reason);
    return { ok: false, reason: r.reason };
  }
  // Kayıt sürerken durum başka yoldan değişmiş olabilir → en güncel durumun üstüne yaz (inceleme bulgusu); istek değiştiyse yazma.
  const cur = runtime.state;
  if (!cur || cur.project_root !== st.project_root || cur.iteration_started_at !== st.iteration_started_at) {
    return { ok: false, reason: "kayıt sürerken istek değişti" };
  }
  runtime.state = { ...cur, iteration_base_ref: r.ref, iteration_base_ts: st.iteration_started_at, updated_at: Date.now() };
  await saveState(runtime.state);
  await appendAuditModule(st.project_root, {
    ts: Date.now(),
    phase: st.current_phase,
    event: "iteration-base-recorded",
    caller: "mycl-orchestrator",
    detail: `ref=${r.ref.slice(0, 12)} files=${r.files}`,
  }).catch((e) => log.warn("orchestrator", "iteration-base-recorded yazılamadı", e));
  return { ok: true };
}

/**
 * Prompt 232: denemenin istek kimliğini kurar, sonra istek tabanını (`ensureIterationBase`). Kuyruk dışı akışta kimlik kaydı
 * silinir (bugünkü davranış). Kuyruğa dönüp yeniden başlayan işte istek damgası ilk denemeninkidir; `refs/mycl/iteration-base`
 * hâlâ o isteğin kaydıysa istek tabanı da ilk denemeninkidir (ilk denemenin işi bu isteğin değişikliği sayılır). Arada başka bir
 * istek taban kaydettiyse ya da kayıt okunamazsa bugünkü gibi bu denemenin başındaki ağaç kaydedilir ve nedeni görünür yazılır:
 * ilk denemenin tabanı arada koşan isteğin değişikliklerini de bu isteğinmiş gibi gösterirdi.
 */
async function beginRequestIdentity(task: { id: string; requestTs?: number } | undefined): Promise<void> {
  const st = runtime.state;
  if (!st || st.iteration_started_at === undefined) return;
  const attemptTs = st.iteration_started_at;
  const start = requestIdentityAtStart({
    task,
    attemptTs,
    baseIsCurrent: Boolean(st.iteration_base_ref) && st.iteration_base_ts === attemptTs,
  });
  let adopted: string | null = null;
  if (start.adoptBase && start.identity) {
    const b = await iterationBaseOfRequest(st.project_root, start.identity.ts);
    if (b.ok) adopted = b.ref;
    else
      emitChatMessage(
        "system",
        `ℹ️ Bu iş yeniden deneniyor ama ilk denemenin istek tabanı kullanılamadı (${b.reason}) — bu istekte değişenler bu ` +
          "denemenin başından ölçülecek; ilk denemede yazılan dosyalar önceden var olan sayılabilir.",
      );
  }
  // Kimlik yazılırken durum başka yoldan değişmiş olabilir → en güncel durumun üstüne yaz; deneme değiştiyse yazma (taban kaydı
  // bugünkü gibi o anki duruma göre koşar).
  const cur = runtime.state;
  if (cur && cur.project_root === st.project_root && cur.iteration_started_at === attemptTs) {
    runtime.state = {
      ...cur,
      request_identity: start.identity,
      ...(adopted !== null ? { iteration_base_ref: adopted, iteration_base_ts: attemptTs } : {}),
      updated_at: Date.now(),
    };
    await saveState(runtime.state);
    if (adopted !== null && start.identity)
      await appendAuditModule(st.project_root, {
        ts: Date.now(),
        phase: st.current_phase,
        event: "iteration-base-recorded",
        caller: "mycl-orchestrator",
        detail: `ref=${adopted.slice(0, 12)} ilk_deneme=${start.identity.ts} task=${start.identity.task_id}`,
      }).catch((e) => log.warn("orchestrator", "iteration-base-recorded yazılamadı", e));
  }
  await ensureIterationBase();
}

/** Prompt 146: faz bütçesi izleyicisinin yineleme anahtarı (aynı yinelemede fazın her girişi aynı bütçeye sayılır). */
function phaseBudgetIterKey(): string {
  return `${runtime.state?.project_root ?? ""}#${runtime.state?.iteration_count ?? 1}-${runtime.state?.iteration_started_at ?? 0}`;
}

/**
 * Prompt 146: karar noktasında fazın süre bütçesi aşıldıysa yeni bir analiz/mahkeme/deneme BAŞLATMAZ; faz görünür nedenle ve
 * son kanıtla düşer (`phase-budget-exceeded`), iş kendiliğinden yeniden koşmaz. Aşılmadıysa false (bugünkü yol aynen).
 */
// Prompt 146: fazların içindeki karar noktaları (ör. runGateAutofix) bütçeyi bu denetimle sorar. Kayıt modül yüklenirken yapılır;
// denetim yalnız çağrıldığında `runtime`'ı okur.
registerPhaseBudgetGuard(() => (runtime.state ? phaseBudgetActiveStatus(Date.now(), askqWaitTotalMs()) : null));
// Prompt 146: işten bağımsız açık soru (açılıştaki model yükseltme sorusu) soru beklemesi sayılmaz — park tanımıyla aynı ölçüt.
registerWorkIndependentAskq((id) => isWorkIndependentAskqId(id));

/** Prompt 146: fazın son düşüş nedeni (yeniden giriş reddinde "son durum" kanıtı olarak gösterilir). */
const _lastFailReasonByPhase = new Map<number, string>();

/**
 * Prompt 181 + 185: yeniden giriş karar noktası. Giriş bu yinelemede o fazın düşüşü için uygulanmış düzeltmenin dönüşüyse
 * (taşınan `fix_return.failed_phase`) işaret burada tüketilir. Bütçe aşılmış ve faz kesin kapı fazıysa kapı koşar (ölçüm):
 * görünür satır + `phase-budget-verify-run`, `verifyRun: true`; işaret yalnız metni seçer (düzeltme dönüşünün hedefi mi, öteki
 * bir yeniden giriş mi). Öteki her durumda false (çağıran bugünkü denetimi yapar). Dönen durum işaret tüketildiyse günceldir.
 */
async function budgetVerifyRunAtReentry(st: State, next: PhaseId): Promise<{ state: State; verifyRun: boolean }> {
  const fr = st.fix_return;
  const fixReturnTarget = !!fr && fr.failed_phase === next && fr.iteration === (st.iteration_count ?? 1);
  if (fixReturnTarget) {
    st = { ...st, fix_return: undefined };
    runtime.state = st;
    await saveState(st);
  }
  const b = phaseBudgetExceededNow();
  const decision = budgetReentryDecision({ phase: next, exceeded: !!b && b.phase === next });
  if (decision !== "verify-run" || !b) return { state: st, verifyRun: false };
  emitChatMessage(
    "system",
    fixReturnTarget
      ? `⏱️ Faz ${next} bütçesi aşıldı ama uygulanan düzeltme henüz ölçülmedi; kapıyı bir kez koşuyorum.`
      : `⏱️ Faz ${next} bütçesi bu işte aşılmıştı; kapıya yeniden girildi, yeni düzeltme ya da analiz başlatmadan yalnız ölçüyorum.`,
  );
  const spent = `elapsed=${Math.round(b.elapsedMs / 1000)}s budget=${Math.round(b.budgetMs / 1000)}s`;
  await appendAuditModule(st.project_root, {
    ts: Date.now(),
    phase: next,
    event: PHASE_BUDGET_VERIFY_RUN_EVENT,
    caller: "mycl-orchestrator",
    detail: `${spent} | ${fixReturnTarget ? "düzeltme dönüşü: kapı bir kez koşuyor" : "yeniden giriş: kapı yalnız ölçülüyor"}`,
  }).catch((e) => log.warn("orchestrator", "phase-budget-verify-run iz kaydı yazılamadı", e));
  return { state: st, verifyRun: true };
}

async function failIfPhaseBudgetExceeded(n: PhaseId, evidence: string): Promise<boolean> {
  // Ölçülen O AN KOŞAN fazdır (genelde n); koşan dilim yoksa (akış dışı çağrı) bütçe denetimi yok.
  const b = phaseBudgetExceededNow();
  if (!b || !runtime.state) return false;
  n = b.phase as PhaseId;
  const last = evidence.replace(/\s+/g, " ").trim().slice(0, 600);
  emitChatMessage(
    "error",
    `⏱️ Faz ${n} süre bütçesini aştı: ${fmtMin(b.elapsedMs)} dk (bütçe ${fmtMin(b.budgetMs)} dk); son durum: ${last || "(kanıt yok)"}\n` +
      "Yeni bir düzeltme, mahkeme ya da hata analizi başlatmıyorum; faz düştü. İş kendiliğinden yeniden koşmayacak — " +
      '"Tekrar Dene" ile yeniden başlatabilirsin.',
  );
  emitPhaseChanged(n, n, "error");
  if (runtime.state) markPhaseRowFailed(runtime.state.project_root, n, Date.now()); // prompt 194: faz satırı "düştü"
  await appendAuditModule(runtime.state.project_root, {
    ts: Date.now(),
    phase: n,
    event: "phase-budget-exceeded",
    caller: "mycl-orchestrator",
    detail: `elapsed=${Math.round(b.elapsedMs / 1000)}s budget=${Math.round(b.budgetMs / 1000)}s | ${last.slice(0, 300)}`,
  }).catch((e) => log.warn("orchestrator", "phase-budget-exceeded iz kaydı yazılamadı", e));
  // İnceleme bulgusu: bayrak YALNIZ kuyruk işi (ya da paralel küme) varken kurulur — kuyruksuz akışta sonraki ilgisiz bir işin
  // durmasına sızmasın; uzlaştırma bayrağı tüketir.
  if (runtime.currentTaskId || runtime.currentBatch) {
    _pendingStopReason = `Faz ${n} süre bütçesi aşıldı (${fmtMin(b.elapsedMs)}/${fmtMin(b.budgetMs)} dk): ${last.slice(0, 120)}`;
    _pendingNoAutoRetry = true;
  }
  return true;
}

async function failPhase(
  n: PhaseId,
  ctrl?: FailReasonHolder,
  opts?: { forceFresh?: boolean },
): Promise<void> {
  // Prompt 64 (inceleme bulgusu): sağlayıcıya ağdan ulaşılamayan tur döngü sayaçlarına yazılmamalı — erişim beklemesi fazı
  // her 5 dk yeniden koşar; sayılsaydı döngü kırıcı (eşik 3) ya da zaman aşımı sınırı ağ yokken tetiklenirdi. Girişteki
  // değerler saklanır, ulaşılamama dalında geri konur.
  const loopCountersAtEntry = { streak: gateFailStreak.get(n), timeout: timeoutRetried.get(n) };
  // Kullanıcı çalışan fazı yönlendirmeyle durdurduysa bu bir HATA değil — analiz/oto-çözüm BAŞLATMA.
  // (YZLLM: "beni dinlemedi" — durdurma sonrası MyCL kendi analizine dalmasın, kullanıcının isteğine geçsin.)
  const abortVerdict = decideUserAbortOnFail({ flag: isUserInitiatedAbort(), abortedPhase: _userAbortPhase, failedPhase: n });
  if (abortVerdict === "stale") {
    // 2026-11-28 (koşu 32): durdurma BAŞKA bir fazı hedeflemişti ve o faz durmadan bitti → bu düşüş kullanıcı
    // yönlendirmesi DEĞİL. Bayat bayrakları at, düşüşü normal işle (görünür).
    const staleFor = _userAbortPhase;
    dropStaleUserAbort(`Önceki durdurma isteği Faz ${staleFor} içindi`);
    emitChatMessage("system", `ℹ️ Önceki durdurma isteği Faz ${staleFor} içindi; Faz ${n}'in bu düşüşü yönlendirme sayılmadı.`);
  }
  if (abortVerdict === "redirect") {
    clearUserInitiatedAbort();
    emitChatMessage("system", `⏹ Faz ${n} durduruldu (sen yönlendirdin).`);
    // YZLLM 2026-06-11: kullanıcı hedef fazı zaten söyledi → OTOMATİK oradan devam (tekrar yazdırma yok).
    // setTimeout: önce bu (eski) advance-döngüsü tamamen kapansın, sonra yeni faz temiz başlasın.
    const resume = _resumePhaseAfterAbort;
    if (resume !== null) {
      _resumePhaseAfterAbort = null;
      setTimeout(() => {
        void handleRunPhase(resume, "advance", { fromAbortResume: true }).catch((e) => {
          // Devam denemesi patlarsa yönlendirme bayrağı ASILI KALMASIN → kuyruk kilitlenir
          // (iş bir daha pending'e düşmez). Bayrağın iki çıkışı var: hedef faz başladı, ya da burası.
          _userRedirectPending = null;
          log.error("orchestrator", "resume-after-abort failed", e);
        });
      }, 100);
    } else {
      // Yönlendirme vardı ama devam planlanamadı → bayrağı bırakma (yaşayan tek sahibi kalmadı).
      _userRedirectPending = null;
    }
    return;
  }
  const message = phaseFailMessage(n, ctrl);
  emitChatMessage("error", message);
  emitPhaseChanged(n, n, "error");
  if (runtime.state) markPhaseRowFailed(runtime.state.project_root, n, Date.now()); // prompt 194: faz satırı "düştü"
  if (!runtime.state || !runtime.config) return;
  const errCtx: ErrorContext = { phase: n, message, detail: ctrl?.lastFailReason };
  // TIMEOUT-DIVERT bayrağı (mahkeme 2026-07-09 sahte-yeşil fix): bu failPhase turu bir gate-timeout divert'i mi. Öyleyse
  // aşağıdaki mahkeme-escalate→ACCEPT-CONTINUE (advanceToNextPhase) dalı ATLANIR — çünkü timeout'ta gate hiç yeniden
  // koşulmadan "geçti" saymak SAHTE-YEŞİL olur (mahkeme escalate deseni gate-fail için, timeout için değil). Bunun yerine
  // GERÇEK-çözüm (analyzeAndAskError + Faz 0 D1) devralır → fix → gate GERÇEKTEN yeniden koşulur.
  let timeoutDivertActive = false;
  // HESAP/ORTAM hatası (YZLLM 2026-06-11): kredi/bakiye yetersiz, fatura, auth/kota → PROJE hatası DEĞİL, model
  // zayıflığı DEĞİL. Her API çağrısı aynı hatayı verir → escalation (modeli pahalıya tırmandırma) + hata-analizi
  // (o da API çağrısı) ANLAMSIZ ve kısır döngü. DUR + net söyle; tırmanma/analiz/fix YAPMA.
  // 2026-11-28: test fazı özetinin "Kırık testler" satırı test ADLARIDIR (örn. `billing > …`); hesap/ortam imzası
  // sayılmasın — yalnız çıktının kendisi. Satır yoksa metin aynen kalır.
  const failReasonForEnv = withoutTestNamesLine(ctrl?.lastFailReason ?? "");
  const messageForEnv = withoutTestNamesLine(message); // ileti kısa nedenin başını taşır → ad satırı oradan da sızmasın
  if (isApiAccountError(failReasonForEnv) || isApiAccountError(messageForEnv)) {
    // YZLLM 2026-06-11: "API hata verince aboneliğe OTOMATİK geçmeli." Abonelik (claude CLI) varsa + şu an API'deysek
    // → tüm rolleri CLI'ye geçir (restart'sız) + kaldığı fazdan devam. Yoksa dur + net söyle.
    // Anahtar yoksa "API'deyiz" denemez (ayar "api" ya da "auto" olsa da rol abonelikte koşuyor) → aşağıdaki
    // dürüst dur + bekle ve devam et dalına gidilir.
    const onApi = hasApiKeys(runtime.config) && (runtime.config.agent_backends?.main ?? "api") !== "cli";
    if (onApi && isClaudeAvailable()) {
      await persistAgentBackends({ orchestrator: "cli", translator: "cli", main: "cli" });
      runtime.config = null;
      await emitConfigStatus(); // reload + applyConfigDerivedSettings (restart'sız aktif)
      emitChatMessage(
        "system",
        "⚠️ Anthropic API krediniz/bakiyeniz yetersiz → **aboneliğe (Claude Code CLI) otomatik geçtim**, kaldığım " +
          "yerden devam ediyorum (API faturası kullanılmaz). Krediyi yükleyince Ayarlar'dan API'ye dönebilirsin.",
      );
      if (n >= 2) {
        await startPhase(n, "api-to-cli"); // aynı fazı CLI ile tekrar koş (prompt 256: sıra kapısından)
      }
      return;
    }
    // Claude (abonelik + API) İKİSİ DE tükendi/limitli → dürüst dur + BEKLE-VE-DEVAM (YZLLM 2026-07-17,
    // canlı cave 2 saat donması: z.ai sökümü "dur"u getirmiş, otomatik devamı getirmemişti — regresyon).
    const keylessHere = !hasApiKeys(runtime.config);
    emitChatMessage(
      "system",
      keylessHere
        ? "⛔ **Claude aboneliği (`claude`) hesap ya da oturum hatası verdi** ve API anahtarı da yok — bu bir ortam " +
            "sorunu, proje hatası DEĞİL. Otomatik tırmanma/analiz YAPMADIM — hepsi bir sağlayıcı gerektirir, aynı " +
            "hatayı verirdi. Çözmek için `claude auth login` ile oturumu yenile ya da Ayarlar → API Keys'ten anahtar " +
            "gir — erişim gelince kendiliğinden devam ederim."
        : "⛔ **Anthropic API krediniz/bakiyeniz yetersiz** ve çalışan abonelik (`claude`) da yok/limitli — bu " +
            "bir ortam sorunu, proje hatası DEĞİL. Otomatik tırmanma/analiz YAPMADIM — hepsi bir sağlayıcı " +
            "gerektirir, aynı hatayı verirdi. Beklemeden çözmek istersen **Plans & Billing'den kredi yükle** — " +
            "yüklersen ilk denemede kendiliğinden devam ederim.",
    );
    _drainActive = false; // MAHKEME CRITICAL: sıradaki işler aynı ölü sağlayıcıyla denemelerini yakmasın
    armLlmOutageWait(
      keylessHere ? "abonelik hesap/oturum hatası, API anahtarı yok" : "abonelik limitli + API kredisi yetersiz",
      makePhaseOutageResume(n),
    );
    return; // STOP — escalation YOK, analiz YOK, fix YOK; devam zamanlayıcısı kuruldu.
  }
  // CLI ABONELİK LİMİTİ (YZLLM 2026-07-23 canlı log — "aboneliğin tekrar açılacağını unuttu"): faz hatası
  // "You've hit your session limit · resets 6:20am" imzasıyla gelince yukarıdaki isApiAccountError dalı
  // TETİKLENMİYORDU (o regex yalnız API kredi/yetki kalıpları) → akış mahkeme + hata-analizi + oto-cevap
  // döngüsüne sapıyordu (hepsi LLM ister → hepsi çöker → asılı askq) ve bekle-ve-devam YENİDEN KURULMUYORDU
  // → reset saati unutuluyordu. Emsal desen: handleUserMessage catch'i (yukarıda ~3489) aynı birleşimi kullanır.
  // MAHKEME (2026-07-23): detectCliRateLimit DEĞİL isCliUsageLimitError — lastFailReason'a Faz 5 projenin kendi
  // stderr'ini de taşır; çıplak "usage limit" imzası proje çıktısıyla karışırdı. Claude'a çapalı imza şart.
  if (isCliUsageLimitError(`${failReasonForEnv}\n${messageForEnv}`)) {
    emitChatMessage(
      "system",
      "⛔ **Claude aboneliği kullanım limitine takıldı** — bu bir ortam sorunu, proje hatası DEĞİL. Otomatik " +
        "tırmanma/analiz YAPMADIM — hepsi bir sağlayıcı gerektirir, aynı hatayı verirdi. Limit açılınca " +
        "kaldığım yerden OTOMATİK devam edeceğim.",
    );
    _drainActive = false; // sıradaki işler aynı limitli sağlayıcıyla denemelerini yakmasın
    armLlmOutageWait("abonelik kullanım limiti", makePhaseOutageResume(n));
    return; // STOP — escalation YOK, analiz YOK; devam zamanlayıcısı kuruldu (reset biliniyorsa o saate).
  }
  // GEÇİCİ API YÜKÜ (YZLLM 2026-06-17 canlı bulgu): "529 Overloaded" = Anthropic API aşırı-yük, GEÇİCİ. 5-deneme +
  // ~67s backoff sonrası bile sürüyorsa PROJE/KOD hatası DEĞİL → oto-çözüm/debug/tweak ANLAMSIZ. (Canlı kanıt:
  // 529 → tweak-modu → ajan ne yapacağını bilemeyip 9 dk cache/transcript dosyalarını kurcaladı, UI yazmadı.)
  // DUR + net rehber; kullanıcı birkaç dakika sonra "Çalıştır" ile aynı işi tekrar başlatır (auth/ortam ile aynı kalıp).
  if (/overloaded_error|"status":\s*529|\bOverloaded\b/i.test(`${failReasonForEnv}\n${messageForEnv}`)) {
    emitChatMessage(
      "system",
      "⏳ **Anthropic API şu an çok yoğun (529 Overloaded)** — 5 deneme + backoff'a rağmen geçmedi. Bu GEÇİCİ bir " +
        "yük (proje/kod hatası DEĞİL). Debug/düzeltme YAPMADIM — hepsi yine API gerektirir, aynı hatayı verirdi.",
    );
    // BEKLE-VE-DEVAM (YZLLM 2026-07-17): geçici yükte de donup kullanıcıyı bekleme — 5 dk'da bir dene.
    _drainActive = false; // MAHKEME CRITICAL: 529 sürerken kuyruk denemeleri hızla yakılmasın
    armLlmOutageWait("API 529 Overloaded", makePhaseOutageResume(n));
    return; // STOP — oto-çözüm/debug/tweak YOK (geçici API yükü); devam zamanlayıcısı kuruldu.
  }
  // GENEL ORTAM hatası (YZLLM 2026-06-11, E2BIG-döngüsü logu): E2BIG/port-dolu/komut-yok/spawn → PROJE hatası DEĞİL,
  // model zayıflığı DEĞİL. Debug/oto-çözüm döngüsü (proje kodunu kurcalar) ANLAMSIZ + ajan döngüye girer (logda
  // AC-marker'ı stub/yorumla geçmeye çalışıp sahte-yeşile kaydı). DUR + ortama-özel net rehber; tırmanma/analiz/fix YOK.
  {
    const envReason = `${failReasonForEnv}\n${messageForEnv}`;
    if (isEnvironmentError(envReason)) {
      // YZLLM 2026-07-09 ("hiçbir sorunu atlama; en doğru çözümü bul; bulamazsa orkestra farklı açılardan — işe/projeye
      // uygun"): SAF-timeout/asılma (errno'suz) + MOD AÇIK → kör-STOP yerine GERÇEK-çözüm akışına düş. decideTimeoutDivert:
      //   stop     = gerçek env (port/errno) / mod kapalı / manuel → mevcut STOP (BYTE-AYNI parite).
      //   divert   = gerçek çözüm (mahkeme reproduce-first + error-analysis + Faz 0 D1) + çok-açılı orkestra.
      //   escalate = TIMEOUT_DIVERT_MAX tükendi → dürüst görünür-dur/kuyruk (escalateUnanalyzableError; ATLAMA/sahte-yeşil DEĞİL).
      const modeOn = autoAnswerSuggested();
      const decision = decideTimeoutDivert({
        isTimeoutHangOnly: isTimeoutHangOnly(envReason),
        modeOn,
        divertCount: timeoutRetried.get(n) ?? 0,
      });
      if (decision === "stop") {
        emitChatMessage("system", `⛔ ${environmentErrorAdvice(envReason, n)}`);
        // Prompt 114 (koşu 88): işletim sisteminin engellediği program işin başarısızlığı DEĞİL, kullanıcıyı bekleyen bir
        // park. Durumdaki bayrak `isPipelineParked()`'a girer: iş düşürülmez, deneme sayılmaz, niyet ve spec silinmez;
        // canlılık bekçisi ve kuyruk hiçbir işi başlatmaz. Kullanıcı izin verip `devam` yazınca aynı iş Faz n'den sürer.
        const osBlock = osBlockOf(envReason);
        if (osBlock) {
          if (runtime.state) {
            runtime.state = { ...runtime.state, pending_env_block: { ...osBlock, phase: n, ...(runtime.currentTaskId ? { task_id: runtime.currentTaskId } : {}) }, updated_at: Date.now() };
            await saveState(runtime.state);
            await appendAuditModule(runtime.state.project_root, {
              ts: Date.now(),
              phase: n,
              event: "env-block-park",
              caller: "mycl-orchestrator",
              detail: `program="${osBlock.program}" signal=${osBlock.signal}`,
            }).catch(() => {});
          }
          return;
        }
        // CANLILIK (YZLLM 2026-07-18): otonom modda ortam hatasında da donma — iş kuyruğa girer;
        // yeniden denemede ajan ortam engelini FARKLI yoldan aşmayı dener (ör. farklı port/araç kurulumu).
        await ensureAutonomousContinuation(
          `ortam hatası: ${envReason.slice(0, 120)} — aynı yolu tekrarlama, engeli farklı yoldan aş (ör. farklı port/eksik aracı kur/komutu değiştir)`,
        );
        return; // STOP — proje-fix döngüsüne GİRME (mevcut davranış birebir; devam kuyruk merdiveninde).
      }
      if (decision === "escalate") {
        emitChatMessage(
          "system",
          `⛔ Faz ${n} gate'i ${TIMEOUT_DIVERT_MAX} kez teşhis+çözüm denememe rağmen asılmaya devam ediyor — otomatik ` +
            `çözemedim (kör düzeltme sahte-yeşil olurdu). Bulguyu iş listesine kaydedip GÖRÜNÜR duruyorum (atlamıyorum); ` +
            `asılan komutu elle incele.`,
        );
        await escalateUnanalyzableError(n, true, failSignature(n, ctrl));
        return;
      }
      // decision === "divert": mevcut STOP yerine GERÇEK-çözüm akışına düş (aşağıdaki derin-çözüm gövdesi).
      timeoutDivertActive = true; // mahkeme-escalate→accept-continue'yu ATLA (sahte-yeşil önleme) → gerçek-çözüm devralır.
      timeoutRetried.set(n, (timeoutRetried.get(n) ?? 0) + 1);
      emitChatMessage(
        "system",
        `🔎 Faz ${n} gate'i asıldı/timeout — kör düzeltme yerine GERÇEK sebebini teşhis ediyorum (yeniden-üretme + ` +
          `çok açılı kök-neden). Sorunu ATLAMIYORUM.`,
      );
      await enrichTimeoutContext(errCtx, n, ctrl);
      // return YOK → mahkeme reproduce-first + error-analysis + Faz 0 D1 devralır (errCtx zenginleştirildi).
    }
  }
  // qa-askq (Faz 1/2/9 niyet/hassasiyet/risk) KEŞİF ZAMAN BÜTÇESİ aşımı (zaman-kaybı planı YZLLM 2026-07-07): ajan
  // projede çok arama yaptı, sonuçlandıramadı → PROJE/KOD hatası DEĞİL. error-analysis/derin-çözüm ANLAMSIZ
  // (düzeltilecek kod yok) + boşa ~6×15dk yakar VEYA mahkeme "escalate"iyle BOŞ NİYET ilerletebilir. DUR + net rehber
  // (KATI #4 sessiz değil; DONMUŞ HEDEF #1 "geç YA DA escalate" → burada escalate=insana yönlendir).
  if ((n === 1 || n === 2 || n === 9) && /keşif.*zaman bütçesi/i.test(ctrl?.lastFailReason ?? "")) {
    emitChatMessage(
      "system",
      `⏱️ Faz ${n} keşfi zaman bütçesini aştı — ajan projede çok arama yaptı, sonuçlandıramadı. Proje çok büyükse ya ` +
        `da istek çok genişse **daha net/dar bir istekle 'Çalıştır'** ile tekrar dene. (Kod hatası değil; otomatik ` +
        `düzeltme/ilerletme YAPMADIM.)`,
    );
    // CANLILIK (YZLLM 2026-07-18): otonom modda burada donma — iş kuyruğa girer, yeniden denemede ajana
    // "keşfi DAR tut" bağlamı gider (merdiven tavanı 3 → sonsuz bütçe yakımı da yok).
    await ensureAutonomousContinuation(
      `Faz ${n} keşif zaman bütçesi aşıldı — keşfi DAR tut: en fazla birkaç hedefli arama yap, sonra mevcut proje haritası/bilgiyle KARAR ver (açık uçlu tarama yapma)`,
    );
    return; // STOP — deep-solve/mahkeme/advance YOK (boşa döngü + boş-niyet ilerletme önlenir).
  }
  // Prompt 146: KARAR NOKTASI — fazın süre bütçesi aşıldıysa döngü kırıcı, mahkeme, hata analizi ve yeniden deneme zinciri
  // BAŞLAMAZ; faz son kanıtla dürüstçe düşer, iş kendiliğinden yeniden koşmaz. Hesap/ortam hatası, işletim sistemi engeli parkı
  // ve keşif bütçesi durması yukarıda kendi yollarıyla döndü (yeni iş başlatmadıkları için bütçe onları ezmez).
  _lastFailReasonByPhase.set(n, (ctrl?.lastFailReason ?? message).slice(0, 600));
  if (await failIfPhaseBudgetExceeded(n, ctrl?.lastFailReason ?? message)) return;
  // Merdiven KALDIRILDI (YZLLM 2026-06-16 "merdiven kullanmıcaz"): fail'de model yükseltme + aynı-fazı-tekrar YOK.
  // (Canlı kanıt: E2BIG yanlış-pozitifinde 3 tur boşa tırmandı.) Her faz iş-türüne uygun modelle TEK seferde çalışır
  // (escalatedModelEffort). Ortam/abort/API hataları yukarıda zaten return etti; geriye kalan gerçek proje/kod
  // hatası → doğrudan derin-çözüm (oto-çözüm) akışına düşülür (aşağıda, yalnız Oto-cevap açıkken).
  // Oto-çözüm YALNIZ "Oto-cevap" açıkken (YZLLM: "oto-cevap işaretliyse yapar onları"). Kapalıyken MyCL
  // otomatik kod değiştirmez — seçenekleri kullanıcıya sorar (otonomi = kullanıcı opt-in'i). Ek olarak
  // döngü-kıran: AYNI imza AUTO_SOLVE_MAX kez denendiyse yine sor (sahte-yeşil/sonsuz-döngü önleme).
  const otoCevap = autoAnswerSuggested();
  const sig = failSignature(n, ctrl);
  // FAZ-SEVİYESİ DÖNGÜ-KIRICI (YZLLM 2026-07-15, cave 60-döngü): saf faz-sayacı — imzadan/moddan bağımsız.
  // sig drift edince (tech-debt stderr tur-tur değişir) per-imza backstop'lar (recallAutoCount/_escalateAcceptChain)
  // döngüyü kaçırıyordu. forceFresh (recall re-entry) çift saymasın. Ortam/abort/API/qa fail'i yukarıda RETURN etti
  // (sayılmaz); timeout-divert return ETMEZ ama TIMEOUT_DIVERT_MAX=2 ile sınırlı → tek başına eşiğe (3) ULAŞAMAZ,
  // yalnız gerçek gate-fail'lerle birlikte katkı verir (haklı: asılıp+fail eden faz da döngüdür). Eşik aşılınca:
  // oto-cevap+testler-yeşil → oto-kabul (kullanıcı seçimi); oto-cevap+testler-kırmızı → dürüst park; manuel → görünür
  // kabul/dur seçenekleri (sessiz recall→Faz0 çevrimini ATLA).
  let looped = false;
  if (!opts?.forceFresh && runtime.state) {
    const streak = (gateFailStreak.get(n) ?? 0) + 1;
    gateFailStreak.set(n, streak);
    if (streak >= PHASE_LOOP_MAX) {
      looped = true;
      gateFailStreak.delete(n); // devre bir kez ateşlensin (kabul/park sonrası taze başlasın)
      await appendAuditModule(runtime.state.project_root, {
        ts: Date.now(),
        phase: n,
        event: "phase-loop-break",
        caller: "mycl-orchestrator",
        detail: `${streak} ardışık gate-fail; suiteGreen=${ctrl?.lastFailSuiteGreen ?? "?"} sig=${sig.slice(0, 80)}`,
      }).catch(() => {});
      const suiteGreen = ctrl?.lastFailSuiteGreen === true;
      if (otoCevap && suiteGreen) {
        // oto-cevap + testler YEŞİL (yalnız method/kalite-gate blokladı) → KULLANICI SEÇİMİ: oto-kabul + ilerle.
        // GÖRÜNÜR + PARTIAL (autoAcceptPhaseAfterLoop accepted-findings yazar + phase-complete + advance) — sessiz PASS DEĞİL.
        emitChatMessage(
          "system",
          `⚠️ Faz ${n} art arda ${streak} kez aynı kapıdan geçemedi ama test takımı YEŞİL — otomatik kabul edip ` +
            `ilerliyorum. Bu iş "mükemmel" sayılmaz (PARTIAL; denetim izi: phase-loop-break).`,
        );
        await autoAcceptPhaseAfterLoop(n);
        return;
      }
      if (otoCevap && !suiteGreen) {
        // oto-cevap AMA testler kırmızı/bozuk → oto-kabul ETME (bozuk kodu sessizce "tamam" saymak çıtayı düşürür).
        // İş listesine dürüstçe park + GÖRÜNÜR dur (KATI #4; DONMUŞ HEDEF — atlamıyoruz, sessizce geçmiyoruz).
        const loopNote = `Faz ${n} art arda ${streak} kez geçemedi + testler yeşil değil (elle incele): ${(ctrl?.lastFailReason ?? "").slice(0, 200)}`;
        const queueTaskId = runtime.currentTaskId;
        if (queueTaskId && !runtime.currentBatch) {
          // Prompt 235: düşen faz bir kuyruk işine ait → ayrı not açılmaz (aynı sorun için ikinci kayıt); neden işin `last_fail`
          // alanına girer (uzlaştırma `_pendingStopReason`'ı returnTaskToPending'e taşır). Yeniden deneme davranışı aynen; ileti
          // kuyruğun gerçekte yapacağını söyler (deneme 250: "durdurdum" derken iş 140 ms sonra baştan başladı).
          _pendingStopReason = loopNote;
          const cur = (await readTasks(runtime.state.project_root).catch(() => [])).find((t) => t.id === queueTaskId);
          emitChatMessage("system", loopBreakQueueMessage(n, streak, cur?.attempts ?? 0, isLlmOutageWaiting()));
          return;
        }
        await appendTask(runtime.state.project_root, manualReviewNote(randomUUID(), Date.now(), loopNote)).catch((e) =>
          log.warn("orchestrator", "loop-break park task fail", e),
        );
        emitChatMessage(
          "system",
          `⛔ Faz ${n} art arda ${streak} kez geçemedi VE test takımı yeşil değil (kod bozuk olabilir) — otomatik ` +
            `tekrarı durdurdum. Sessizce "tamam" saymıyorum (çıta düşmez); iş listesine yazdım (kendiliğinden başlamaz), elle inceleyip devam et.`,
        );
        return;
      }
      // MANUEL mod → görünür kabul/dur: loopExhausted → error-analysis askq OPT_ACCEPT_PERMANENT+OPT_STOP_MANUAL sunar.
      // Sessiz recall→Faz0 çevrimini ATLA (aşağıdaki recall bloğu `!looped` ile atlanır).
      errCtx.loopExhausted = true;
      emitChatMessage(
        "system",
        `⚠️ Faz ${n} art arda ${streak} kez aynı kapıdan geçemedi — otomatik tekrarı durdurdum; "kalıcı kabul et / ` +
          `elle incele" seçeneklerini sunuyorum.`,
      );
    }
  }
  // Prompt 195 (madde 4): iş parçalarının paralel kümesinde birleşik sonuç düştü → düşüş tek parçaya bağlanırsa o parça Faz 0 ile
  // ayıklanır (Faz 0'ın düzeltmesi düşen faza döner); bağlanamazsa görünür not ve aşağıdaki bugünkü yol. Döngü kırıcı yukarıda
  // sayar: eşik dolunca bu dal atlanır, bugünkü yol devralır.
  if (!looped && !opts?.forceFresh && !timeoutDivertActive && runtime.currentBatch?.acsByTask) {
    if (await debugBatchPieceOnFail(n, ctrl?.lastFailReason ?? message)) return;
  }
  // ── CEVAP-HATIRLAMA MERDİVENİ (YZLLM 2026-07-03): MANUEL modda (oto-cevap kapalı) aynı hata-imzası yine
  // geldiyse kullanıcının önceki cevabını hatırla → Kademe 3 (onaylı) oto-uygula, yoksa Kademe 2 "aynısını
  // kullanayım mı?" onayı. Oto-cevap AÇIKKEN atlanır → mevcut auto-resolve/loop-guard (priorSolutions ile
  // farklı yaklaşım dener) sahiplenir; recall onu kısa devre yaptırıp aynı çözümü tekrarlatmamalı. forceFresh
  // (Kademe 2 "Hayır") → recall bir kez atlanır (sonsuz onay döngüsü olmaz). looped → recall ATLA (döngü kır).
  if (!otoCevap && !opts?.forceFresh && !looped && runtime.state) {
    const recalled = await recallAnswer(runtime.state.project_root, sig).catch(() => null);
    if (recalled) {
      const apply = () => applyRecalledErrorAnswer(n, sig, recalled);
      const fresh = () => failPhase(n, ctrl, { forceFresh: true });
      if (recalled.reuseApproved && !recalled.sensitive) {
        // Kademe 3 — onaylı + hassas değil → hiç sorma, oto-uygula + GÖRÜNÜR bildir (KATI#4; "bana söyleyerek devam et").
        // BACKSTOP (mahkeme): recall erken-return loop-guard'ı atlar → onaylı cevap hatayı ÇÖZMÜYORSA sessizce
        // sonsuz tekrarlanabilir. Aynı sig RECALL_AUTO_MAX kez oto-uygulandıysa DUR → görünür + taze akışa dön.
        const applied = recallAutoCount.get(sig) ?? 0;
        if (applied >= RECALL_AUTO_MAX) {
          recallAutoCount.delete(sig);
          emitChatMessage(
            "system",
            `⚠️ Onayladığın cevap (**${recalled.answer}**) Faz ${n} hatasını ${applied} otomatik denemede çözmedi — ` +
              `otomatik tekrarı durdurup yeniden değerlendiriyorum.`,
          );
          await appendAuditModule(runtime.state.project_root, {
            ts: Date.now(),
            phase: n,
            event: "answer-recall-exhausted",
            caller: "mycl-orchestrator",
            detail: recalled.answer.slice(0, 160),
          }).catch(() => {});
          await failPhase(n, ctrl, { forceFresh: true });
          return;
        }
        recallAutoCount.set(sig, applied + 1);
        emitChatMessage(
          "system",
          `♻️ Aynı hata yine oluştu (Faz ${n}) — önceki kararını uyguluyorum: **${recalled.answer}**`,
        );
        await appendAuditModule(runtime.state.project_root, {
          ts: Date.now(),
          phase: n,
          event: "answer-recall-auto",
          caller: "mycl-orchestrator",
          detail: recalled.answer.slice(0, 160),
        }).catch(() => {});
        await apply();
        return;
      }
      // Kademe 2 — kayıt var ama onaylı değil (VEYA onaylı-ama-hassas) → hafif "aynı cevabı kullanayım mı?" onayı.
      await appendAuditModule(runtime.state.project_root, {
        ts: Date.now(),
        phase: n,
        event: "answer-recall-offer",
        caller: "mycl-orchestrator",
        detail: recalled.answer.slice(0, 160),
      }).catch(() => {});
      await emitReuseConfirmAskq({
        key: sig,
        rec: recalled,
        intro: `Faz ${n}'de aynı hata yine oluştu.`,
        apply,
        fresh,
      });
      return;
    }
  }
  const prev = autoSolveSig.get(n);
  const sameSig = prev?.sig === sig;
  const priorCount = sameSig ? prev!.count : 0;
  const priorSolutions = sameSig ? prev!.priorSolutions : []; // FIX B: bu sig için önceki kararlar (aynı hataysa)
  // FIX A (YZLLM 2026-07-01): sayacı MOD-BAĞIMSIZ artır (manuel modda da). Eski set YALNIZ oto-çözüm dalındaydı
  // (satır ~899) → manuel modda priorCount hep 0 → loop-guard hiç tetiklenmez → sonsuz aynı-soru. Artık girişte
  // tek noktadan sayılır (aşağıdaki eski set kaldırıldı; çift-say yok). Farklı sig → priorCount 0'dan (reset).
  autoSolveSig.set(n, { sig, count: priorCount + 1, priorSolutions });
  // FIX B: önceki denemeleri analize taşı (aynı hataysa) → LLM aynı çözüme dönmesin.
  if (priorSolutions.length) errCtx.priorAttempts = priorSolutions;
  let autoResolve = otoCevap && priorCount < AUTO_SOLVE_MAX;
  // FIX A: exhausted manuel modda DA — MANUAL_LOOP_MAX denemeden sonra körü körüne aynı soruyu sorma; mevcut
  // exhausted yolu (rollback + mahkeme döngü-incelemesi) manuel modda da çalışır + farklı seçenek askq'sı gelir.
  const exhausted =
    (otoCevap && priorCount >= AUTO_SOLVE_MAX) || (!otoCevap && priorCount >= MANUAL_LOOP_MAX);
  // FIX A: manuel-loop tükendiyse askq eski çözümleri TEKRAR sunmasın (farklı seçenek seti).
  if (exhausted && !otoCevap) errCtx.loopExhausted = true;
  // ⚖️ MAHKEME (sorun-zamanı / problem-triggered, YZLLM tasarımı): otomatik fix dispatch'inden ÖNCE müfettiş bu
  // faz-hatasını BAĞLAYICI inceler — gerçek kod sorunu mu, false-positive/gereksiz mi. Merkezi yol KUTSAL →
  // force-pass YOK: suppress/escalate (fix gereksiz/riskli/false-positive) → otomatik fix YERİNE İNSANA yönlendir
  // (autoResolve=false; mevcut askq makinesi devralır). proceed → normal oto-çözüm. Flag KAPALIYSA atlanır
  // (davranış değişmez, sıfır risk). Yalnız oto-çözüm GERÇEKTEN denenecekken konuşur (gereksiz mahkeme yok).
  // Prompt 212 (Ümit'in onayıyla): kesin ölçünün kırmızısını bir model hükmü yeşile çevirmez; önce düzeltilir, yeniden ölçülür.
  // Kanıt taşıyan fazda kapı döngüsünden hüküm gelmediyse mahkeme burada toplanmaz, akış doğrudan hata analizine gider;
  // düzeltmeler tükenince aşağıdaki döngü mahkemesi bugünkü gibi toplanır. (103 denemede bu fazlarda düzeltmeden önce
  // toplanan 28 turun hiçbiri yolu değiştirmedi.) Karar saf işlevde: `failPhaseCourtStep`.
  let mahkemeDiverted = false;
  const courtStep = failPhaseCourtStep({
    proofBearing: PROOF_BEARING_PHASES.has(n),
    gateLoopRuling: ctrl?.priorGateRuling !== undefined,
    autoResolve,
    inspectorEnabled: runtime.config.features.inspector_enabled === true,
  });
  if (courtStep !== "none") {
    try {
      // 4c (çift-inceleme dedup): gate-loop bu bulguyu ZATEN escalate olarak inceleyip mechHolder'a taşıdıysa
      // (outcome DEĞİŞMEDİ) → yeniden inceleme (tam Sonnet agentik pass + Bash repro) REDUNDANT → #1'in hükmünü
      // reuse et. Aksi (proceed→reOutcome yeni hata / inceleme koşmadı) normal incele + dersi kaydet (reuse'da #1
      // zaten kaydetti → çift-kayıt yok). Reuse yalnız escalate → fail-closed (autofix'e değil insana/rapora doğru).
      let ruling: MahkemeRuling;
      if (courtStep === "reuse" && ctrl?.priorGateRuling) {
        ruling = { convened: true, ...ctrl.priorGateRuling }; // prompt 192: providerUnavailable ve timedOutMs de geri gelir
        log.info("orchestrator", "4c: gate-loop mahkeme hükmü reuse edildi (çift-inceleme atlandı)", { phase: n, action: ruling.action });
      } else {
        const insp = await inspectGateFinding(runtime.config, {
          projectRoot: runtime.state.project_root,
          gateLabel: `Faz ${n}`,
          errors: ctrl?.lastFailReason ?? message,
          impactSection: requestedChangesContextForAgent(runtime.state),
        });
        ruling = mahkemeRuling(insp);
        // TECRÜBE-RECORD (Parça 2): mahkeme kararını derse çevir (sorun→kanıtlı-çözüm→ilke; best-effort).
        await recordMahkemeLesson({
          projectRoot: runtime.state.project_root,
          config: runtime.config,
          signature: `Faz ${n} ${(ctrl?.lastFailReason ?? message).slice(0, 100)}`,
          problem: ctrl?.lastFailReason ?? message,
          result: insp,
          ruling,
          ts: Date.now(),
        });
      }
      // ENGEL AĞIRLIĞI (YZLLM 2026-07-28): kanıt taşıyan fazda "escalate" (müfettiş çözemedi/kararsız) kabul-devam
      // ETMEZ — doğrulanmamış işi "tamamlandı" damgalamak en kötü sonuç. Gerçek çözüm yoluna düşülür (aşağıdaki
      // oto-fix/hata-analizi akışı); tükenirse iş kuyruğa yazılıp pipeline park eder (sahte yeşil yok).
      // "suppress" HARİÇ: orada iki bağımsız değerlendirme KANITLA false-positive demiştir.
      // DENETİM YAPILAMADI ≠ KUŞKULU BULGU (YZLLM kararı 2026-07-30, canlı cave: "değerlendirme üretilemedi"
      // 129 kez → hepsi "kabul-devam" ile geçti, hiçbir denetim olmadan). Müfettişe SAĞLAYICI yüzünden hiç
      // ulaşılamadıysa ortada bir hüküm YOKTUR; bunu "otomatik modda akış bloklanmadı" diye geçmek, kontrol
      // edilmemiş işi kontrol edilmiş göstermektir. Bu dal kanıt taşıyan faz dalıyla AYNI yola gider: gerçek
      // çözüm denenir. Art arda 3 kez ulaşılamazsa dürüstçe durur (aşağıdaki devre kesici).
      const providerEscalate = ruling.action === "escalate" && ruling.providerUnavailable === true;
      if (providerEscalate) {
        // Prompt 192: süre sınırında kesilen tur sağlayıcı kesintisi DEĞİL → "ulaşılamadı" zincirine sayılmaz, sağlayıcı
        // beklemesi kurulmaz. Yol aynı (kabul-devam yok, gerçek çözüm); yalnız sayaç ve iletinin nedeni ayrılır.
        const cutMs = ruling.timedOutMs;
        if (cutMs === undefined) _inspectorUnavailableChain++;
        await appendAuditModule(runtime.state.project_root, {
          ts: Date.now(),
          phase: n,
          event: "mahkeme-escalate-refused-provider",
          caller: "mycl-orchestrator",
          detail:
            cutMs === undefined
              ? `müfettişe ulaşılamadı (${_inspectorUnavailableChain}. kez) — kabul-devam reddedildi, gerçek çözüme yönlendirildi`
              : `${courtTimeoutText(cutMs)} — kabul-devam reddedildi, gerçek çözüme yönlendirildi`,
        }).catch(() => {});
        if (cutMs === undefined && _inspectorUnavailableChain > INSPECTOR_UNAVAILABLE_MAX) {
          emitChatMessage(
            "system",
            `⛔ Müfettişe art arda ${_inspectorUnavailableChain} kez ulaşılamadı (sağlayıcı sınırı/kredi). Denetim ` +
              `yapılamadan devam etmiyorum — bu iş "tamamlandı" SAYILMADI. Erişim dönünce KALDIĞIM FAZDAN otomatik süreceğim.`,
          );
          _drainActive = false;
          armLlmOutageWait("müfettişe erişilemiyor", makePhaseOutageResume(n));
          return; // advance YOK → halt; ilerleme korunur (reconcile kesintide state'i sıfırlamaz)
        }
        emitChatMessage(
          "system",
          `⚠️ Faz ${n}: bağımsız denetim yapılamadı (${cutMs === undefined ? "müfettişe ulaşılamadı" : courtTimeoutText(cutMs)}) — ` +
            `bunu "geçti" saymıyorum. Hatanın gerçek çözümünü deniyorum.`,
        );
        // proofGateEscalate ile aynı yola düş: aşağıdaki kabul-devam dalı ATLANIR, gerçek çözüm akışı sürer.
      } else if (ruling.action !== "escalate") {
        _inspectorUnavailableChain = 0; // müfettiş konuştu (agree/suppress/flag) → sağlayıcı zinciri kırıldı
      }
      // Prompt 212: kanıt taşıyan fazda buraya yalnız kapı döngüsünün hükmü yeniden kullanılınca gelinir (Faz 14, 15, 16).
      const proofGateEscalate = ruling.action === "escalate" && PROOF_BEARING_PHASES.has(n);
      if (proofGateEscalate) {
        await appendAuditModule(runtime.state.project_root, {
          ts: Date.now(),
          phase: n,
          event: "mahkeme-escalate-refused-proof-gate",
          caller: "mycl-orchestrator",
          detail: `kanıt taşıyan faz — kabul-devam reddedildi, gerçek çözüme yönlendirildi: ${ruling.summary.slice(0, 300)}`,
        }).catch(() => {});
        emitChatMessage(
          "system",
          `⛔ Faz ${n} bu işin ÇALIŞTIĞINI kanıtlayan kapılardan biri ve kırmızı. Müfettiş kesin hüküm veremedi ` +
            `("escalate") — bunu kabul edip devam ETMİYORUM, çünkü doğrulanmamış işi "tamamlandı" saymak en kötü ` +
            `sonuç olurdu. Gerçek çözümü deniyorum; çözemezsem işi kuyruğa yazıp duracağım ve sana söyleyeceğim.` +
            `\n${ruling.summary}`,
          { modelRole: "inspector" },
        );
      }
      if (
        ruling.convened &&
        ruling.action !== "proceed" &&
        !timeoutDivertActive &&
        !proofGateEscalate &&
        !providerEscalate // denetim hiç yapılamadı → kabul-devam YOK (gerçek çözüme gider)
      ) {
        // TIMEOUT-DIVERT İSTİSNASI (mahkeme 2026-07-09 sahte-yeşil fix): timeout-divert'te bu accept-continue dalı
        // ATLANIR — gate hiç yeniden koşulmadan "escalate → advanceToNextPhase" ile geçmek SAHTE-YEŞİL olurdu (E2E
        // koşmadı). Timeout-divert'te mahkeme escalate/suppress dese bile GERÇEK-çözüm (analyzeAndAskError + Faz 0 D1)
        // devralır → fix → gate GERÇEKTEN yeniden koşulur (index.ts:5257 pass / reOutcome doğrulaması).
        // FROZEN-GOAL (escalate-stall fix, canlı Arcelik_BO 2026-06-22): bu noktada otoCevap ZATEN açık
        // (mahkeme yalnız autoResolve=otoCevap iken koşar). Oto-modda askq'da BLOKLAMAK = SESSİZ STALL
        // (kullanıcı izlemiyor → soru cevapsız asılı kalır; frozen-goal "asla sessizce tıkanma" ihlali —
        // canlı kanıt: Faz 10 false-positive/auth bulgusunda donma). Çözüm: LOUD ACCEPT-CONTINUE — bulgu
        // RAPORA/audit'e yazılır (YUTULMAZ), çalışan kod riske atılmaz (oto-fix YOK), faz kabul-devam eder
        // (insan sonra raporu inceler). Faz 13 güvenlik yolundaki kanıtlı desenin genel failPhase'e taşınması.
        mahkemeDiverted = true;
        // DÖNGÜ EMNİYETİ (YZLLM 2026-07-13, canlı sahte-tamamlanma): "escalate" = müfettiş ÇÖZEMEDİ/erişilemedi
        // (suppress'ten FARKLI — o kanıtlı false-positive). Art arda escalate-accept = SİSTEMATİK müfettiş-fail
        // (rate-limit/LLM-fail) → tüm pipeline'ı sahte-"done" yapmadan DÜRÜST DUR. suppress sayılmaz (yalnız escalate).
        if (ruling.action === "escalate") {
          _escalateAcceptChain++;
          if (_escalateAcceptChain > ESCALATE_ACCEPT_MAX) {
            await appendAuditModule(runtime.state.project_root, {
              ts: Date.now(),
              phase: n,
              event: "escalate-accept-circuit-break",
              caller: "mycl-orchestrator",
              detail: `art arda ${_escalateAcceptChain} faz müfettiş-fail escalate → sistematik erişim sorunu; sahte-tamamlanma önlendi (halt)`,
            }).catch(() => {});
            emitChatMessage(
              "system",
              `⛔ Müfettiş art arda ${_escalateAcceptChain} fazda değerlendirme üretemedi (sistematik erişim sorunu — sağlayıcı ` +
                `sınırı/anahtar olabilir). Pipeline'ı DURDURDUM: bu iş "tamamlandı" SAYILMADI (sahte-yeşil önlendi). ` +
                "İş kuyruğa geri dönecek; erişim düzelince kaldığı yerden OTOMATİK denenecek.",
            );
            // YZLLM 2026-07-18: drain'i kapat (aynı ölü sağlayıcıyla sıradaki işleri de yakmasın) +
            // bekle-ve-devam kur — erişim dönünce kuyruk kendiliğinden sürer (iş düşürülmez, pending'e döner).
            _drainActive = false;
            armLlmOutageWait("müfettiş sistematik erişim sorunu", makePhaseOutageResume(n));
            return; // advanceToNextPhase YOK → halt; görev done sayılmaz (reconcile pending'e döndürür)
          }
        }
        await appendAuditModule(runtime.state.project_root, {
          ts: Date.now(),
          phase: n,
          event: `mahkeme-${ruling.action}-accept-continue`,
          caller: "mycl-orchestrator",
          detail: ruling.summary.slice(0, 400),
        }).catch(() => {});
        // Sonnet müfettiş düzeltmesi: suppress (false-positive KANITLANDI) ile escalate (KUŞKULU/çözülmedi)
        // davranışı aynı (oto-modda kabul-devam, frozen-goal) AMA ANLAMI farklı → mesajı ayrıştır (kullanıcı
        // suppress'i "kanıtlı geçti", escalate'i "kuşkulu, sonra incele" olarak görsün; yanlış sinyal verme).
        emitChatMessage(
          "system",
          ruling.action === "suppress"
            ? `⚖️ Mahkeme (suppress): Faz ${n} bulgusu FALSE-POSITIVE kanıtlandı (iki bağımsız değerlendirme kanıtla ` +
                `hemfikir) — oto-fix yapılmadı, geçti sayıldı.\n${ruling.summary}`
            : `⚖️ Mahkeme (escalate): Faz ${n} bulgusu KUŞKULU/çözülmedi — otomatik modda akış bloklanmadı (sessiz ` +
                `tıkanma önleme), RAPORA yazıldı, çalışan kod riske atılmadı; sonra incele.\n${ruling.summary}`,
          { modelRole: "inspector" },
        );
        await advanceToNextPhase(n);
        return;
      }
    } catch (e) {
      log.warn("orchestrator", "mahkeme failPhase incelemesi hata (yutuldu → normal akış)", { error: String(e) });
      // SESSİZ FALLBACK YOK (CLAUDE.md #4): mahkeme erişilemezse sistem denetimsiz akışa düşüyordu, kullanıcı
      // bunu hiç görmüyordu → görünür kıl. Davranış (normal akış) korunur; yalnız bildirim eklenir.
      emitChatMessage("system", "⚖️ Mahkeme (faz hatası) erişilemedi — inceleme atlandı, normal otomatik akışa düşüldü (denetimsiz). Müfettişe ulaşılamıyorsa anahtar/bağlantıyı kontrol et.");
    }
  }
  if (!autoResolve && !mahkemeDiverted) {
    emitChatMessage(
      "system",
      !otoCevap
        ? "ℹ️ Oto-cevap kapalı — hatayı otomatik düzeltmiyorum; seçenekleri sana soruyorum (Oto-cevap'ı açarsan otomatik çözer)."
        : `ℹ️ Aynı hata ${AUTO_SOLVE_MAX} otomatik çözüm denemesine rağmen sürüyor — demek ki sorun değiştirdiğim yerde DEĞİL.`,
    );
  }
  // YZLLM 2026-06-10: "oto-cevap açıksa ve geri almaktan başka çare yoksa MyCL kendi geri alsın."
  // Tükenme = aynı hata MAX denemeye rağmen sürüyor → denemeler işe yaramadı, üstelik junk biriktirmiş olabilir.
  // Oto-cevap açıkken: dizinin EN TEMİZ snapshot'ına (ilk fix öncesi) otomatik GERİ DÖN, sonra seçenekleri sor.
  let mahkemeLoopSummary: string | null = null;
  if (exhausted) {
    const rb = takeRollback();
    if (rb) {
      // 2026-11-27: rapor hangi yedeğe dönüldüğünü ve sayıları söyler; toplu silme emniyeti reddederse görünür ileti
      // fix-snapshot'ta verildi (burada ikinci, yanıltıcı "tam başarılı olamadı" iletisi basılmaz).
      const rep = await restoreSnapshotWithReport(rb, runtime.state.project_root);
      if (!rep.refused) emitChatMessage(
        "system",
        rep.ok
          ? `↩️ Otomatik düzeltmeler bu hatayı çözmedi — başarısız değişiklikleri **geri aldım** (${rb.method === "git" ? "git checkpoint" : "yedek"}; ilk denemeden önceki temiz hale: ${describeSnapshot(rb)}; ${rep.deleted} dosya silindi, ${rep.rewritten} dosya geri yazıldı).`
          : `⚠️ Geri alma denedim ama tam başarılı olamadı (${rb.method}). Değişiklikleri elle kontrol etmen gerekebilir.`,
      );
    } else {
      emitChatMessage("system", "Geri alınacak snapshot yok.");
    }
    // ⚖️ MAHKEME — DÖNGÜ SINIFI (frozen-goal kanonik örneği). Tükenme = aynı hata AUTO_SOLVE_MAX kez
    // düzelmedi → bu, orkestratörün YAPISAL kör-noktası: "yanlış yeri mi düzeltiyorum / olmayan sorunu mu
    // kovalıyorum"u kendi soramaz (Faz N↔0 döngüsünü göremedi). BAĞIMSIZ müfettiş (Sonnet, çapraz-aile)
    // döngüyü inceler (loop sinyali → tam tartışma). suppress (iki bilim insanı KANITLA hemfikir + düşük-risk)
    // → fantom döngü KIRILIR, kabul-devam (çalışan koda dönüldü + dokümante). proceed/escalate → kullanıcıya
    // sorulur AMA müfettişin bağımsız okuması ekli (zengin escalation; kör-nokta görünür). Flag kapalı → davranış değişmez.
    if (runtime.config.features.inspector_enabled) {
      try {
        const insp = await inspectGateFinding(runtime.config, {
          projectRoot: runtime.state.project_root,
          gateLabel: `Faz ${n}`,
          errors: ctrl?.lastFailReason ?? message,
          loop: { attempts: priorCount },
          impactSection: requestedChangesContextForAgent(runtime.state),
        });
        const ruling = mahkemeRuling(insp);
        // TECRÜBE-RECORD (Parça 2): döngü-mahkemesi kararını derse çevir (best-effort).
        await recordMahkemeLesson({
          projectRoot: runtime.state.project_root,
          config: runtime.config,
          signature: `Faz ${n} ${(ctrl?.lastFailReason ?? message).slice(0, 100)}`,
          problem: ctrl?.lastFailReason ?? message,
          result: insp,
          ruling,
          ts: Date.now(),
        });
        if (ruling.convened) {
          await appendAuditModule(runtime.state.project_root, {
            ts: Date.now(),
            phase: n,
            event: `mahkeme-döngü-${ruling.action}`,
            caller: "mycl-orchestrator",
            detail: ruling.summary.slice(0, 400),
          }).catch(() => {});
          if (ruling.action === "suppress" && !timeoutDivertActive) {
            // TIMEOUT-DIVERT İSTİSNASI (mahkeme minor 2026-07-09 — correct-by-construction): birinci mahkemedeki
            // (1292) sahte-yeşil guard'ının İKİZİ. Timeout-divert'te suppress→advanceToNextPhase de gate'i yeniden
            // koşmadan geçirir (sahte-yeşil). Bugün TIMEOUT_DIVERT_MAX(2)<AUTO_SOLVE_MAX(6) yüzünden bu dala
            // ULAŞILMAZ; yine de örtük-tesadüf yerine AÇIK invariant: timeout-divert → gerçek-çözüm (analyzeAndAskError).
            emitChatMessage(
              "system",
              `⚖️ Mahkeme (döngü → suppress): Faz ${n} hatası ${priorCount} denemeye rağmen sürüyordu çünkü ` +
                `GERÇEK bir kod sorunu DEĞİL (false-positive — iki bağımsız değerlendirme kanıtla hemfikir, ` +
                `düşük-risk). Çalışan koda geri dönüldü, bulgu rapora yazıldı, devam ediliyor.\n${ruling.summary}`,
              { modelRole: "inspector" },
            );
            await advanceToNextPhase(n);
            return;
          }
          mahkemeLoopSummary = ruling.summary;
        }
      } catch (e) {
        log.warn("orchestrator", "mahkeme döngü-incelemesi hata (yutuldu → normal akış)", { error: String(e) });
        emitChatMessage("system", "⚖️ Mahkeme (döngü incelemesi) erişilemedi — inceleme atlandı, normal akışa düşüldü (denetimsiz).");
      }
    }
  }
  if (mahkemeLoopSummary) {
    emitChatMessage(
      "system",
      `🕵️ Müfettişin bağımsız döngü okuması (kararına yardımcı; orkestratörün göremediği açı):\n${mahkemeLoopSummary}`,
      { modelRole: "inspector" },
    );
  }
  const analysis = await analyzeAndAskError(runtime.state, runtime.config, errCtx, {
    autoResolve,
  }).catch(() => null);
  // Prompt 64: analiz Claude'a ağdan ulaşamadığı için düştüyse "kaydet + devam" (iş deneme sayılır, durum sıfırlanır)
  // DEĞİL — kredi/limit/müfettiş dallarıyla aynı erişim beklemesi; ilerleme korunur, kaldığı fazdan sürer.
  if (isAnalysisProviderUnreachable(analysis)) {
    runtime.pendingErrorAnalysis = null;
    // İnceleme bulgusu: bu tur "aynı hata" sayacına yazılmaz — bekleme her 5 dk fazı yeniden koşar; sayılsaydı birkaç
    // turda tükenme dalı (önceki düzeltmeleri geri alma) ağ yokken tetiklenirdi. Sayaç bu girişten önceki hâline döner.
    if (prev) autoSolveSig.set(n, prev);
    else autoSolveSig.delete(n);
    if (loopCountersAtEntry.streak === undefined) gateFailStreak.delete(n);
    else gateFailStreak.set(n, loopCountersAtEntry.streak);
    if (loopCountersAtEntry.timeout === undefined) timeoutRetried.delete(n);
    else timeoutRetried.set(n, loopCountersAtEntry.timeout);
    waitForProviderNetwork(n);
    return;
  }
  runtime.pendingErrorAnalysis = analysis;
  // FIX B: bu askq'nın hata-imzasını park kaydına taşı → kullanıcı cevap verince (handleAskqAnswer) seçimi bu sig'e kaydedilir.
  if (runtime.pendingErrorAnalysis) runtime.pendingErrorAnalysis.sig = sig;
  const pendingAuto = runtime.pendingErrorAnalysis;
  if (pendingAuto?.auto_selected_solution) {
    // FIX B kaydı BURADA YAPILMAZ (mahkeme HIGH 2026-07-18): aşağıdaki handleAskqAnswer aynı (phase,sig)
    // için EN çeviriyi kaydediyor; buradaki TR kayıt çift + dil-karışık priorSolutions üretiyordu.
    // Aynı routing'i (askq-cevap dalı) otomatik sür — soru kartı hiç açılmadı.
    const routed = await answerAskqAutomatically(pendingAuto.id, pendingAuto.auto_selected_solution)
      .then(() => true)
      .catch((e: unknown) => {
        log.error("orchestrator", "auto-solve routing failed", e);
        return false;
      });
    // FIX #3 (frozen-goal): oto-route throw etti + yeni park açılmadı → sessiz drop olmasın → fallback escalate.
    if (!routed && !runtime.pendingErrorAnalysis) await escalateUnanalyzableError(n, autoResolve, sig);
  } else if (!pendingAuto) {
    // FIX #1 (frozen-goal EVRENSEL kök): hata analizi HİÇ üretilemedi (null) → eski davranış sessiz drop'tu →
    // artık pass-or-escalate (fallback askq + oto-modda OPT_QUEUE oto-route).
    await escalateUnanalyzableError(n, autoResolve, sig);
  }
}

/**
 * Config'ten TÜREYEN modül-singleton'ları uygula (YZLLM 2026-06-10: "kapatıp açmadan da aktif olsun").
 * Backend (api/cli) zaten runtime.config'ten okunur — ama sandbox politikası + cache TTL gibi singleton'lar
 * yalnız boot'ta set ediliyordu → ayar değişince restart gerekiyordu. Artık her config-yüklemede yenilenir.
 * Tek nokta: emitConfigStatus + open_project bunu çağırır → yeni singleton eklenince TEK yerde güncellenir.
 */
function applyConfigDerivedSettings(config: MyclConfig): void {
  setSandboxPolicy(config.claude_code_flags.agent_sandbox_policy ?? "enforce");
  setCacheTtl(config.claude_code_flags.cache_ttl);
  // Sohbet rozeti (YZLLM 2026-07-28): hangi cevabı hangi model verdi. Config'ten TÜRER → kullanıcı modeli
  // değiştirince rozet de anında doğru (bayat model adı gösterilmez). MAHKEME (2026-07-28): orkestratör rozeti
  // `selected_models.orchestrator ?? main` DEĞİL — ajanın GERÇEKTE kullandığı çözümleyici `orchestratorModelId`
  // (= model_tiers.strong; eski orchestrator/main override'ı kullanılmıyor). Yanlış model yazmak = yalan atıf.
  // inspector çapraz-aile sabiti (kullanıcı ayarına bağlı DEĞİL — inspector.ts tek kaynak).
  setChatModelIds({
    orchestrator: orchestratorModelId(config.selected_models),
    main: config.selected_models.main,
    translator: config.selected_models.translator,
    inspector: INSPECTOR_MODEL_DEFAULT,
  });
}

/**
 * API anahtarı yokken ayarı açıkça "API" olan roller abonelikle çalışır; bunu SESSİZ yapma (KATI #4).
 * Aynı satır, ayar değişmedikçe bir kez yazılır (var olan model satırı tekilleştiricisiyle).
 */
function emitKeylessBackendNotice(config: MyclConfig): void {
  // Yarım anahtar: biri girilmiş, öteki yok → girilen anahtar kullanılmıyor; bunu sessiz bırakma.
  const hasT = (config.api_keys?.translator ?? "").trim().length > 0;
  const hasM = (config.api_keys?.main ?? "").trim().length > 0;
  if (hasT !== hasM) {
    const partial = modelChoiceLineIfChanged(
      "api-partial-key",
      `ℹ️ Yalnız bir API anahtarı var (${hasM ? "ana" : "çevirmen"}); API için çevirmen ve ana anahtarın ikisi de gerekir. ` +
        `Eksik olan girilene kadar bütün roller abonelikle (claude) çalışıyor.`,
    );
    if (partial) emitChatMessage("system", partial);
    return;
  }
  const forced = rolesForcedToSubscription(config);
  if (forced.length === 0) return;
  const line = modelChoiceLineIfChanged(
    "api-without-key",
    `ℹ️ API anahtarı yok — sağlayıcısı "Claude API" seçili roller (${forced.join(", ")}) abonelikle (claude) çalışıyor. ` +
      `API'yi kullanmak için Ayarlar → API Keys'ten anahtar gir; istemiyorsan sağlayıcıyı "Claude Abonelik" ya da "Otomatik" yap.`,
  );
  if (line) emitChatMessage("system", line);
}

/**
 * Katalog DIŞI model ayarlarını GÖRÜNÜR yapar (YZLLM 2026-08-04, KATI #4).
 *
 * Eskiden bu modeller sessizce katalog varsayılanıyla değiştiriliyordu — kullanıcının `claude-opus-5`
 * ayarı hiç uygulanmıyor, hiçbir yerde de söylenmiyordu. Artık ayar aynen uygulanıyor; kullanıcı
 * MyCL'in o modeli tanımadığını bir kez görür (katalog bayatladıysa çözüm katalogu güncellemek).
 * `modelChoiceLineIfChanged` süzgeci sayesinde satır proje başına bir kez basılır, faz başına değil.
 */
function emitUnknownModelWarning(sel: SelectedModels): void {
  const unknown = auditConfiguredModels(sel);
  if (unknown.length === 0) return;
  const list = unknown.map((u) => `**${u.id}** (${u.role})`).join(", ");
  const line = `ℹ️ ${list} MyCL kataloğunda yok — ayarın olduğu gibi kullanılıyor, değiştirilmiyor. Model geçersizse çağrı görünür hatayla düşer.`;
  const once = modelChoiceLineIfChanged("unknown-model-audit", line);
  if (once) emitChatMessage("system", once);
}

/** Prompt 219: ✅ iletisindeki ultracode satırı — iki sınıfın kaydedilen hali. */
function tierUltracodeSummary(config: MyclConfig): string {
  const byTier = config.claude_code_flags.ultracode_by_tier;
  const on = (t: "strong" | "balanced") => (byTier?.[t] === true ? "açık" : "kapalı");
  return `güçlü: ${on("strong")} · dengeli: ${on("balanced")}`;
}

/**
 * Prompt 219 (D, KATI #4): sınıf ultracode'u açıksa hangi çağrı türüne verildiğini ve hangilerine neden verilmediğini sohbete
 * yazar. Çağrı başına DEĞİL: aynı satır proje açılışı başına bir kez, ayar değişince yeniden (`modelChoiceLineIfChanged`).
 */
function emitTierUltracodeNotice(config: MyclConfig): void {
  const line = tierUltracodeNotice(config);
  if (!line) return;
  const once = modelChoiceLineIfChanged("tier-ultracode", line);
  if (once) emitChatMessage("system", once);
}

/** Config'i yüklemeyi dener, durumu UI'a yollar. */
async function emitConfigStatus(): Promise<boolean> {
  try {
    runtime.config = await loadConfig();
    applyConfigDerivedSettings(runtime.config); // restart'sız aktif: singleton'ları her yüklemede tazele
    log.info("config", "loaded", {
      selected_models: runtime.config.selected_models,
    });
    emitUnknownModelWarning(runtime.config.selected_models);
    emitKeylessBackendNotice(runtime.config);
    emitTierUltracodeNotice(runtime.config);
    setHasApiChannel(() => (runtime.config ? hasApiKeys(runtime.config) : true));
    emit("config_status", { ready: true });
    return true;
  } catch (err) {
    if (err instanceof ModelSelectionMissingError) {
      log.warn("config", "model selection missing");
      emit("config_status", { ready: false, reason: "model_selection_missing" });
    } else {
      log.error("config", "load failed", err);
      emit("config_status", {
        ready: false,
        reason: "load_failed",
        detail: String(err),
      });
    }
    return false;
  }
}

// Resume/redirect dalları KENDİ durum mesajını (state+action) bastığında true → jenerik özet BASTIRILIR
// (MAHKEME CRITICAL 2026-07-19: fire-and-forget resume state'i güncellemeden jenerik özet BAYAT okuyup
// ÇELİŞKİLİ mesaj basıyordu — "niyet bekliyorum" + "devam ediyorum"). Her açılış başında sıfırlanır.
let _openStatusHandledInline = false;

/**
 * SIFIRDAN ENTEGRASYON KAPISI (YZLLM 2026-08-04).
 *
 * Yol başına tek atışlık karar. `handleOpenProjectInner` `runtime.pending*` alanlarını temizlediği için
 * karar orada TUTULAMAZ → modül seviyesi (aynı desen: _pendingModelUpgrade).
 */
const _integrationRestartDecision = new Map<string, "resume" | "fresh">();
let _pendingIntegrationRestart: { askqId: string; path: string } | null = null;
/** Bu açılışta kopya SIFIRDAN alınacak yollar (handleOpenProjectInner en başta tüketir). */
const _freshIntegrationPaths = new Set<string>();

/** Onboarding kopyayı açtırmadan önce çağırır → kopyanın açılışı asla soru sormaz. */
function markIntegrationResume(path: string): void {
  _integrationRestartDecision.set(path.replace(/\/+$/, ""), "resume");
}

/** Bu açılış "sıfırdan" mı? Tek atışlık — okunduğunda tüketilir. */
function consumeRestartDecision(path: string): "resume" | "fresh" | undefined {
  const key = path.replace(/\/+$/, "");
  const d = _integrationRestartDecision.get(key);
  if (d) _integrationRestartDecision.delete(key);
  return d;
}

/**
 * Açılış AKIŞINDAN ÖNCE çalışır. `true` dönerse açılış ASKIYA alınmıştır (cevap bekleniyor).
 *
 * Neden burada: `loadOrInit`'ten önce (cevap beklerken orijinale `.mycl/state.json` yazılmaz),
 * `emitInitialTaskQueue`/`kickWorkQueue`'dan önce (eski kuyruk ne gösterilir ne sürülür — kullanıcının
 * asıl şikâyeti buydu) ve `runOnboarding`'den çok önce (pahalı iş boşuna başlamaz).
 */
async function maybeAskIntegrationRestart(path: string, integrate: boolean): Promise<boolean> {
  // BAYAT KARAR: soru açıkken kullanıcı BAŞKA bir proje açtıysa bekleyen soru artık geçersiz — cevabı
  // yanlış projeye uygulamak yerine düşür (aynı gerekçe handleOpenProjectInner'daki pending temizliğinde).
  if (_pendingIntegrationRestart && _pendingIntegrationRestart.path !== path) {
    _pendingIntegrationRestart = null;
  }
  const decided = consumeRestartDecision(path);
  if (decided === "fresh") {
    _freshIntegrationPaths.add(path.replace(/\/+$/, ""));
    return false;
  }
  if (decided === "resume" || !integrate) return false;

  let prior: PriorIntegration;
  let onboardedInPlace = false;
  try {
    [prior, onboardedInPlace] = await Promise.all([
      findPriorIntegrations(path),
      onboardingSucceeded(path),
    ]);
  } catch (e) {
    // Tespit başarısızsa AKIŞI DURDURMA — bugünkü davranışa düş (fail-soft; kapı bir kolaylık, kilit değil).
    log.warn("orchestrator", "önceki entegrasyon taranamadı (bugünkü akışla devam)", { error: String(e) });
    return false;
  }

  const decision = decideIntegrationRestart({
    integrate,
    prior,
    alreadyOnboardedInPlace: onboardedInPlace,
  });
  // "proceed" bu noktada yalnız "önceki entegrasyon yok" demektir (decided/resume ve integrate=false
  // yukarıda erken döndü) → bilgi mesajı gerekmez, bugünkü akış aynen sürer.
  if (decision === "proceed") return false;

  const askqId = `integration_restart_${Date.now().toString(36)}`;
  _pendingIntegrationRestart = { askqId, path };
  emitAskq({
    id: askqId,
    question: restartQuestion(prior, path),
    options: [RESTART_RESUME, RESTART_FRESH],
    protected: true, // kullanıcıya ait bir karar — composer metniyle cevaplanmaz
  });
  return true;
}

async function handleOpenProject(path: string, integrate = false): Promise<void> {
  // Prompt 70: kuyruk sürücüsü bir adım koşarken (iş başlatma, kapı listesi derleme, paralel küme) proje değiştirilmez —
  // o akış süreç genelindeki durumu (`runtime.state`, iş kimliği) okuyup yazmaya devam eder ve YENİ projenin niyetini
  // silerdi (CI'daki kararsız e2e'nin kökü). Faz çalışırken açmayı reddeden kuralın eşi; entegrasyon sorusundan ve
  // herhangi bir sıfırlamadan ÖNCE durur (karar tüketilmez, eski projenin beklemesi/sorusu temizlenmez). Sürücü iş parka
  // girince ya da bitince bırakır.
  if (_draining) {
    emitError("Bir iş başlatılıyor — birazdan yeniden dene", { phase: runtime.state?.current_phase });
    return;
  }
  if (await maybeAskIntegrationRestart(path, integrate)) return; // cevap bekleniyor — açılış askıda
  await handleOpenProjectInner(path, integrate);
  // "HER ZAMAN durum özeti" (YZLLM 2026-07-19): tüm açılış/resume/kuyruk dallarından SONRA, kullanıcı
  // ne durumda olduğunu + ne yapması gerektiğini TEK bakışta görsün. Deterministik, fail-soft. Resume dalı
  // kendi durum+action mesajını bastıysa (inline) jenerik özet ATLA (çelişki/çift-durum önleme).
  if (!_openStatusHandledInline) {
    await emitOpenStatusSummary().catch((e) => log.warn("orchestrator", "açılış durum özeti başarısız", { error: String(e) }));
  }
}

/**
 * DETERMİNİSTİK açılış durum özeti — state + kuyruk + EDD anlık görüntüsünden "📍 Durum / Yapman gereken"
 * mesajı basar. Eski LLM boot-narrator'ın (runBootStatusCheck) yerini alır: o kuyrukta iş varken susuyordu
 * (her-zaman garantisi yoktu) + token yakıyordu + prompt-kırılgandı. ASLA throw etmez (caller yutar).
 */
/**
 * SAF-değil: açılış durum SNAPSHOT'unu (state + kuyruk + EDD) topla → composeOpenStatus girdisi. Boot'ta İKİ
 * yerde kullanılır: (1) faz-durumu emit'i (index.ts:2076 idle/aktif statü) ve (2) durum-özeti mesajı — İKİSİ AYNI
 * girdiden composeOpenStatus çağırır → mesaj ile faz-göstergesi ARASINDA drift imkansız. state yoksa null.
 */
async function gatherOpenStatusInput(): Promise<OpenStatusInput | null> {
  const st = runtime.state;
  if (!st) return null;
  const root = st.project_root;
  const tasks = await readTasks(root).catch(() => []);
  const running =
    tasks.find((t) => t.id === runtime.currentTaskId) ?? tasks.find((t) => t.status === "running") ?? null;
  const pendingCount = tasks.filter((t) => (t.status ?? "pending") === "pending" && (t.attempts ?? 0) < MAX_TASK_AUTO_RETRIES).length;
  // Otomatik denenmez (deneme hakkı dolmuş) ama kuyrukta GÖRÜNÜR bekleyen işler — özet "işim yok" DEMESİN
  // (YZLLM 2026-07-24 ekranı: 7 böyle iş varken "bekleyen bir işim yok" çelişkisi).
  const stalledCount = tasks.filter((t) => (t.status ?? "pending") === "pending" && (t.attempts ?? 0) >= MAX_TASK_AUTO_RETRIES).length;
  const isForeign = st.origin === "foreign";
  let eddDone = 0, eddTotal = 0, eddPending = 0;
  if (isForeign) {
    try {
      const e = summarizeProgress(await readEddProgress(root));
      eddDone = e.done; eddTotal = e.total; eddPending = e.pending;
    } catch { /* edd yoksa 0 kalır */ }
  }
  return {
    currentPhase: st.current_phase,
    intentEmpty: !st.intent_summary || st.intent_summary.trim() === "",
    isForeign,
    pendingDiagnostic: st.pending_diagnostic != null,
    pendingUiReview: st.pending_ui_review === true,
    runningTaskText: running?.text ?? null,
    pendingTaskCount: pendingCount,
    stalledTaskCount: stalledCount,
    eddDone, eddTotal, eddPending,
  };
}

async function emitOpenStatusSummary(): Promise<void> {
  const input = await gatherOpenStatusInput();
  if (!input) return;
  emitChatMessage("assistant", formatOpenStatus(composeOpenStatus(input)));
}

async function handleOpenProjectInner(path: string, integrate = false): Promise<void> {
  log.info("orchestrator", "open_project", { path, integrate });
  // Kullanıcı bu açılışta "sıfırdan yeni kopya" dedi mi? EN BAŞTA tüketilir: aşağıdaki erken çıkışlardan
  // biri devreye girerse bayrak takılı kalıp SONRAKİ bir açılışta beklenmedik kopya açmasın.
  const wantFreshCopy = _freshIntegrationPaths.delete(path.replace(/\/+$/, ""));
  _openStatusHandledInline = false; // her açılışta taze; inline resume dalları set eder
  // Yeni proje → güvenlik yakınsama-kırıcı durumunu sıfırla (eski projenin sayacı taşınmasın).
  _securityFindingsPrev = null;
  _securityNoProgress = 0;
  // GÜVENLİK (mahkeme, YZLLM 2026-07-03): eski projenin bayat bulgu-kuyruğunu temizle — yoksa yeni projede
  // bir Faz 13 varışı intercept'e takılıp GERÇEK güvenlik gate'ini sessizce bypass edebilir (KATI #4).
  runtime.findingQueue = null;
  // Netleştirme-mahkemesi sayacı da sıfırlanmalı (Pillar A): yoksa eski projede CLARIFY_INSPECT_MAX'a
  // ulaşan sayaç yeni projeye TAŞINIR → yeni projenin ilk gerçek netleştirme sorusu sessizce bastırılır.
  _clarifyInspectChain = 0;
  _escalateAcceptChain = 0; // escalate-kaskat devre-kesici sayacı da sıfır (yeni proje → eski sayaç taşınmasın).
  _inspectorUnavailableChain = 0;
  // Timeout-divert sayacı da sıfırlanmalı (mahkeme minor 2026-07-09): faz-numarasıyla anahtarlı → eski projede TIMEOUT_
  // DIVERT_MAX'a ulaşan sayaç yeni projeye TAŞINIR → yeni projenin İLK timeout'u yanlışça "tükendi" sayılıp erken escalate olur.
  timeoutRetried.clear();
  gateFailStreak.clear(); // faz-seviyesi döngü sayacı da sıfır (yeni proje → eski sayaç taşınmasın).
  _batchFailedIds.clear(); // ⚡ paralel küme tek-atış seti de sıfır (proje değişti; eski id'ler anlamsız).
  setActiveOverlay(null); // eski projenin iterasyon gate'leri yeni projeye TAŞINMAZ (dosya kaynağı proje-içi).
  // MAHKEME HIGH (2026-07-16): bayat askq + kullanıcı-tetikli pending'ler proje-BAĞIMSIZ global durumda
  // yaşıyordu → proje A'nın plan/full-test/bakım onayı proje B'de yanlışlıkla cevaplanabilirdi
  // (answer_askq top-of-stack'i proje kontrolsüz yönlendirir; pendingPlan onayı AKTİF projenin kuyruğuna
  // yazar). Proje değişiminde HEPSİNİ temizle — eski projenin sorusu yeni projede yaşayamaz.
  clearActiveAskq();
  cancelLlmOutageWait(); // eski projenin bekle-ve-devam zamanlayıcısı yeni projede ateşlenemez
  _lastDevelopText = null; // MAHKEME CRITICAL (2026-07-18): eski projenin iş metni yeni projeye SIZAMAZ
  _pendingStopReason = null;
  _pendingNoAutoRetry = false;
  resetPhaseBudgets(); // prompt 146: eski projenin faz bütçesi sayımı taşınmaz
  runtime.pendingDast = null;
  runtime.pendingFullTest = null;
  runtime.pendingMaintenance = null;
  runtime.pendingPlan = null;
  runtime.pendingPlanEdit = null;
  runtime.currentBatch = null;
  // YZLLM 2026-07-01 (FIX C): model-satırı cache'i sıfırla → yeni projede ilk model-seçim satırı yine görünür.
  resetModelChoiceCache();
  // FIX D (mahkeme): tech-debt son-bulgu deposunu da temizle (proje-değişiminde eski bulgular accept'e sızmasın).
  resetLastTechDebtFindings(path);
  // Aktif controller varsa yeni proje açma — state ortasında değişim yasak.
  if (runtime.controller) {
    emitError("Bir faz çalışıyor — önce mevcut projeyi kapatın", {
      phase: runtime.state?.current_phase,
    });
    _openStatusHandledInline = true; // emitError durum+action'ı söyledi → jenerik özet basma
    return;
  }
  const prevRoot = runtime.state?.project_root;
  try {
    if (!runtime.config) {
      const ok = await emitConfigStatus();
      if (!ok) return;
    } else {
      // runtime.config zaten yüklenmiş (orchestrator process önceden boot
      // edilmiş, frontend Tauri reload / Vite HMR ile resetlenmiş olabilir).
      // Frontend configStatus "unknown" başlar — emit etmezsek "ready" state'e
      // geçmez ve `load_messages` boot effect'i tetiklenmez → history boş kalır.
      // Idempotent re-emit: backend loadConfig çağırmadan event yollanır.
      emit("config_status", { ready: true });
      // Katalog dışı model uyarısı BURADA da basılmalı: config zaten yüklüyse emitConfigStatus hiç
      // çağrılmıyor → uygulamayı kapatmadan proje değiştiren kullanıcı uyarıyı bir daha görmüyordu
      // (mahkeme bulgusu; yorumdaki "proje başına bir kez" iddiası bu dal olmadan doğru değildi).
      // resetModelChoiceCache her açılışta temizlendiği için satır proje başına en fazla bir kez çıkar.
      if (runtime.config) emitUnknownModelWarning(runtime.config.selected_models);
      if (runtime.config) emitTierUltracodeNotice(runtime.config); // prompt 219: aynı kural, proje başına bir kez
    }
    // Onboarding (yabancı projeyi entegre et — "Proje Aç"): klasörü loadOrInit'ten ÖNCE sınıflandır.
    // loadOrInit `.mycl/state.json` yazınca sınıf "mycl"e döner → foreign tespiti kaçardı (mahkeme Mercek-A/B/C).
    // classifyOpenedFolder fail-safe (erişim hatası → "empty", throw etmez) → her açılışı bozma riski yok.
    const folderClass = await classifyOpenedFolder(path);
    runtime.state = await loadOrInit(path);
    // Prompt 70: proje GERÇEKTEN değiştiyse kuyruk oturumu eski projede kalır — eski sürücü yeni projede iş başlatmasın
    // (yeni proje kendi açılışında kuyruğunu ayrıca ateşler). Parkta bekleyen eski işi kendi kuyruğuna geri koy: yeni
    // projenin açılışta sürdürdüğü iş kimlik yuvasını ezer, eski iş "çalışıyor" damgasıyla kalırdı. Aynı projeyi yeniden
    // açmak (arayüz yenilemesi) bugünkü gibi dokunmaz.
    if (prevRoot !== undefined && prevRoot !== runtime.state.project_root) {
      _drainActive = false;
      await releaseTaskOfOtherProject(runtime.state.project_root);
    }
    // Süreç yeniden başladı / proje yeniden açıldı → düzeltme dönüşü işareti bayattır, faz atlatmaz (prompt 46).
    await clearFixReturn();
    await log.rotateForProject(path);
    // Persistence root'u set et — sonraki emit'ler history.log'a yazılır.
    // Erken set: loadOrInit sonrası ilk emit'ler de kaydedilsin.
    setHistoryRoot(path);
    setAgentTraceRoot(path); // ajan-içi tam iz aynı projeye yazsın (kör nokta kalmasın)
    // v15.11 GÜVENLİK: config-türevi singleton'lar (sandbox politikası + cache TTL). Tek nokta:
    // applyConfigDerivedSettings (emitConfigStatus de çağırır → ayar değişince restart'sız tazelenir).
    if (runtime.config) applyConfigDerivedSettings(runtime.config);
    // YZLLM 2026-06-15: Açılışta mevcut proje teknik dökümanını "Proje Dökümanı"
    // butonuna push et (varsa). Yoksa sessiz — Faz 17 üretip sonra emit eder.
    // (Kullanım kılavuzu artık projenin İÇİNDE; MyCL'de Kılavuz butonu kaldırıldı.)
    void fsReadFile(pathJoin(path, ".mycl", "tech-doc.md"), "utf-8")
      .then((c) => {
        if (c.trim()) emitTechDoc(c);
      })
      .catch(() => {});
    // v15.6: NDJSON record metadata bağlamı (session/iter/phase) — her append
    // edilen satıra otomatik enjekte edilir, ilerde dataset için anchor alan.
    setRecordContext({
      session_id: runtime.state.session_id,
      iteration: runtime.state.iteration_count ?? 1,
      phase: runtime.state.current_phase,
    });
    // v15.6: SCHEMA.md asset'i projeye kopyala — kullanıcı / analizci
    // `.mycl/SCHEMA.md` ile dosya formatlarını görür. Her boot'ta overwrite
    // (MyCL güncellenirse şema doc'u taze kalır). Sessiz fail (asset eksikse
    // boot'u bloklamasın).
    void copySchemaDocToProject(path).catch((err: unknown) =>
      log.warn("orchestrator", "SCHEMA.md copy failed", err),
    );
    // OE denetimi (YZLLM onayı 2026-07-29): git olmayan projede YEREL git deposu başlat — checkpoint/
    // rollback, Faz 9 tech-debt taraması ve değişen-dosya sinyalleri git'siz projede de çalışsın (canlı
    // cave kanıtı: git yok → her iterasyon FULL güvenlik taraması → aynı 26 bulgu 42 kez). AWAIT bilinçli
    // (mahkeme bulgusu): arka planda bırakılırsa boot işi git init bitmeden git durumuna bakabilirdi.
    // Fail-soft (başaramazsa mevcut git'siz akış sürer, neden görünür); uzak sunucu YOK, global config'e
    // dokunulmaz. Zaten git'liyse sessiz no-op. Yabancı köken projeler BİLEREK dahil (mahkeme sorusu,
    // karar): OE-3'ün kanıtı ve amacı tam da yabancı köken git'siz bir projeydi (cave) — mesaj görünür,
    // .git tek klasör, kullanıcı isterse siler.
    try {
      const repoInit = await ensureLocalGitRepo(path);
      if (repoInit.status === "initialized") {
        emitChatMessage(
          "system",
          "📦 Bu proje git deposu değildi — değişiklik takibi, geri alma noktaları ve hedefli taramalar için MyCL yerel bir git deposu başlattı. Uzak sunucuya bağlanmaz; istersen `.git` klasörünü silebilirsin.",
        );
      } else if (repoInit.status === "failed") {
        emitChatMessage(
          "system",
          `ℹ️ Proje git deposu değil ve MyCL yerel depo başlatamadı (${repoInit.reason ?? "bilinmeyen"}). Sorun değil — yedekler ~/.mycl/backups üzerinden sürer; yalnız taramalar tüm projeyi tarar.`,
        );
      }
    } catch (err) {
      log.warn("orchestrator", "ensureLocalGitRepo failed", err);
    }

    // YZLLM 2026-06-16: iş-göstergesi (başlık) HER ZAMAN kullanıcının yazdığı KISA ORİJİNAL metin (kuyruk task.text) —
    // türetilmiş uzun intent_summary_raw / fix-dispatch prompt'u DEĞİL ("işi başlığa yazmıştık, şimdi görünmüyor").
    // Boot/resume'da aktif (currentTaskId) → running → bekleyen işin orijinal text'i; iş yoksa null (temiz).
    {
      const bootTasks = await readTasks(runtime.state.project_root).catch(() => []);
      const activeTask =
        bootTasks.find((t) => t.id === runtime.currentTaskId) ??
        bootTasks.find((t) => t.status === "running") ??
        nextPendingTask(bootTasks);
      emitIterationIntent(activeTask?.text ?? null);
    }
    // v15.7 (2026-05-24): İş kuyruğunu frontend'e yolla
    void emitInitialTaskQueue(path);
    // Runtime HTTP server hedef proje bilgisini güncelle — UI'dan gelen
    // POST /__mycl/runtime-error çağrıları bu projenin mycl_errors.db'sine yazar.
    setRuntimeHttpTarget({
      projectRoot: path,
      dbPath: `${path}/error_folder/mycl_errors.db`,
    });
    log.info("orchestrator", "project loaded", {
      session_id: runtime.state.session_id,
      current_phase: runtime.state.current_phase,
    });
    // AÇILIŞ DURUM TUTARSIZLIĞI FIX'i (YZLLM 2026-07-22): eskiden KOŞULSUZ "running" yayılıyordu → tamamlanmış Faz 17
    // idle projesi açılınca header/sidebar/şerit "çalışıyor" gösterip durum-mesajının "boşta"sıyla çelişiyordu (faz
    // durumu persist edilmez). Artık faz-durumu, mesajla AYNI kaynaktan (composeOpenStatus) üretilir → drift imkansız.
    // KONUM KRİTİK: bu emit, aşağıdaki D2_WAITING debug askq re-emit'inden ÖNCE kalmalı — phase_changed reducer'ı
    // pendingAskq'yı temizler (App.tsx), sonraya taşınırsa yeni askq silinir. Resume dalları SONRA kendi phase_changed'ini
    // yayıp override eder → yalnız idle yollar bu hesaplanmış statüyü nihai taşır. state okunamazsa "running" (defansif).
    {
      const _oi = await gatherOpenStatusInput();
      emitPhaseChanged(
        runtime.state.current_phase,
        runtime.state.current_phase,
        _oi ? composeOpenStatus(_oi).phaseStatus : "running",
      );
    }
    // Mahkeme H1 (boot yarışı): kapsam emit'ini buraya koy — runtime.state loadOrInit ile POPULATE edildikten SONRA
    // deterministik koşar. Eski tek emit (handleListPhases) ayrı IPC mesajı + open_project'in await penceresinde
    // yarışıp null/bayat okuyabiliyordu → yeniden açılan onaylı-kapsamlı projede PhaseSidebar dimming'i bayat kalırdı.
    syncNeededPhases();
    // Boot/welcome chat mesajları kaldırıldı (kullanıcı: "kuru kalabalık,
    // arrow'larla işaret ettim"; 2026-05-23). Sidebar faz badge'i + header
    // proje yolu + composer placeholder zaten yönlendirici. log.info("project
    // loaded", ...) developer-side persist; chat'e yazmaya gerek yok.

    // Phase 0 D2_WAITING restore: kullanıcı askq açıkken uygulamayı kapatıp
    // açtıysa frontend pendingAskq boş kalır → kullanıcı asılı. State'teki
    // pending_diagnostic'i askq olarak re-emit et.
    const pendingDiag = runtime.state.pending_diagnostic;
    if (pendingDiag?.phase === "D2_WAITING") {
      if (pendingDiag.auto_selected_label) {
        // 2026-06-09 (YZLLM): otomatik çözüm modunda boot'ta da sorma — kaldığı yerden uygula.
        emitChatMessage(
          "system",
          `🔍 **Önceki debug oturumu**\n\n${pendingDiag.rootCauseTR}\n\n🤖 Önerilen çözüm otomatik uygulanıyor: **${pendingDiag.auto_selected_label}**`,
          { persist: false },
        );
        void answerAskqAutomatically(pendingDiag.askq_id, pendingDiag.auto_selected_label).catch(
          (e: unknown) => log.error("orchestrator", "boot auto-fix routing failed", e),
        );
      } else {
        // Eski state.json (auto_selected_label yok) → geriye uyumlu askq.
        const askqOptions = [
          ...pendingDiag.options.map((o) => o.label),
          "Vazgeç",
        ];
        emitChatMessage(
          "system",
          `🔍 **Önceki debug oturumu**\n\n${pendingDiag.rootCauseTR}\n\n(Bir çözüm seç veya Vazgeç.)`,
          { persist: false },
        );
        const restoredAskq = { id: pendingDiag.askq_id, question: "Hangi çözümü uygulayalım?", options: askqOptions, allow_other: false };
        // Prompt 265: emin olmayan teşhisin sorusu açılışta da kullanıcıya ait kalır — korunan soru yığına girer, otomatik onay
        // cevaplamaz. Öteki eski kayıtlar bugünkü gibi düz olayla.
        if (pendingDiag.user_only) emitAskq({ ...restoredAskq, protected: true });
        else emit("askq", restoredAskq);
      }
    }

    // Zombi dev server kontrolü: state'te kayıtlı pid varsa yaşıyor mu bak.
    // v15.8 (2026-05-28): Cross-platform check (POSIX kill -0; Windows
    // tasklist). Yaşıyorsa kullanıcı uyarılır; ölmüşse state'i temizle.
    if (runtime.state.dev_server_pid !== undefined) {
      const pid = runtime.state.dev_server_pid;
      const alive = await isProcessAlive(pid);
      if (alive) {
        // Chat'e uyarı mesajı kaldırıldı (kullanıcı 2026-05-23 boot temizlik
        // talebi). Log korunur — developer terminal'inden takip eder.
        log.warn("orchestrator", "zombie dev server detected", { pid });
      } else {
        // Pid ölmüş — state'i temizle ki bir sonraki açılışta gereksiz uyarı olmasın.
        runtime.state = { ...runtime.state, dev_server_pid: undefined };
        await saveState(runtime.state);
        log.info("orchestrator", "stale dev_server_pid cleared", { pid });
      }
    }

    // v15.6 (2026-05-24): Mid-Phase 1 detection. Phase 1 controller askq'sı
    // RAM'de tutulur — uygulama kapanırsa kayboluyor. Kullanıcı talebi:
    // "kapatıp açtığımda kaldığı yerden başlamıyor". Audit'ten orijinal
    // intent'i çıkar, Phase 1'i yeniden başlat. Kullanıcı 1-2 askq tekrar
    // görür ama kaybolan akış yerine yeniden başlatılmış akış var.
    //
    // v15.7 (2026-05-27): Boot bug fast-path kaldırıldı. Kullanıcı kuralı:
    // "orkestra ajanı her zaman llm e sorsun. kendi yanlış karar veriyor".
    // Boot resume'da regex'le karar veremeyiz; user sonraki mesajında ne
    // isterse orchestrator agent o turn'de karar verir.
    // YZLLM 2026-06-15 ("iş listesindekileri sıra sıra pipeline'dan geçirsin sistem"):
    // İŞ-LİSTESİ TEK SÜRÜCÜDÜR. Bekleyen iş varsa bağımsız boot-resume DEVREYE GİRMEZ
    // — yoksa boot-resume eski niyeti işler + kuyruk aynı işi TEKRAR işler (duplicate).
    // Bekleyen iş varken kuyruk (emitInitialTaskQueue→kickWorkQueue) işi Faz 1'den
    // sürücüler. "running" da say (orphan = yarıda kalmış iş-listesi işi; boot'ta
    // "pending"e geri alınır → yine kuyruk işler); boot-reconcile ile bu kontrol
    // arasındaki sıralama yarışına dayanıklı (her iki sırada da doğru karar).
    const _queueItems = await readTasks(runtime.state.project_root);
    const hasPendingQueueWork = _queueItems.some((it) => {
      const st = it.status ?? "pending";
      return st === "pending" || st === "running";
    });

    const interrupted = await detectInterruptedPhase1(runtime.state);
    if (interrupted && !hasPendingQueueWork) {
      emitChatMessage(
        "system",
        `📍 **Durum:** Niyet toplama yarıda kalmıştı — kaldığım yerden devam ediyorum (niyet: "${interrupted.intentText.slice(0, 100)}").\n**Yapman gereken:** Gelen soruları yanıtla; farklı bir hedef istersen yazman yeterli.`,
      );
      _openStatusHandledInline = true;
      void restartPhase1WithIntent(interrupted.intentText).catch((e) => {
        log.error("orchestrator", "boot-resume restartPhase1WithIntent failed", e);
        emitError("Önceki oturum sürdürülemedi", String(e));
      });
      return; // boot check skip — Phase 1 zaten başladı
    }
    // YZLLM 2026-06-13 "headless çalışmasın": bekleyen UI-tweak headless'i hedefliyorsa (önceki
    // deep-debug'ın enjekte ettiği sapma) ATLA — headless:false SABİT kuraldır (playwright-setup.ts:
    // "kullanıcı testi gözlemek istiyor"). Kuralı ihlal eden tweak'i uygulama; discard et ki boot kaldığı
    // yerden devam etsin ("engel yoksa ilerle"). substring yeter (regex değil).
    if (runtime.state.pending_ui_tweak && /headless/i.test(runtime.state.pending_ui_tweak)) {
      log.info("orchestrator", "boot: headless ui-tweak discarded (headless:false hard rule)", {
        tweak: runtime.state.pending_ui_tweak.slice(0, 80),
      });
      // Tweak atılıyor → onunla eşleşen gerçek-app doğrulama marker'ı da atılmalı (orphan marker sonraki koşuda patlamasın).
      runtime.state = { ...runtime.state, pending_ui_tweak: undefined, pending_realapp_verify: undefined, updated_at: Date.now() };
      await saveState(runtime.state);
      emitChatMessage(
        "system",
        "🖥️ Bekleyen \"Playwright headless\" tweak'i uygulanmadı — headless:false sabit kuralın (browser görünür kalır, testi gözleyebilirsin). Kaldığım yerden devam ediyorum.",
      );
    }
    // YZLLM (cave5): ENTEGRE (foreign) projede geçiş-dönemi Faz 6 parkını temizle. Skip eklenmeden ÖNCE
    // Faz 6'ya girmiş foreign-origin proje restart'ta pending_ui_review=true ile askıda kalır
    // (hasPendingQueueWork boot-resume'u atlar + queue-drain isPipelineParked'ta durur → SESSİZ STALL,
    // DONMUŞ HEDEF #1 ihlali). Foreign'de Faz 6 UI-incelemesi YOK: bu bayat parkı geçip ilerle. Yeni
    // projeler skip yoluyla bu parka hiç girmez → guard tek-shot (advanceToNextPhase pending_ui_review'i temizler).
    if (
      runtime.state.origin === "foreign" &&
      runtime.state.pending_ui_review &&
      runtime.state.current_phase === 6
    ) {
      emitChatMessage(
        "system",
        "📍 **Durum:** Faz 6 (UI İncelemesi) entegre modunda atlanıyor — Faz 7'den otomatik devam ediyorum.\n**Yapman gereken:** Bir şey yapmana gerek yok; yeni bir hedef için yazman yeterli.",
      );
      _openStatusHandledInline = true;
      // Prompt 256: Faz 6 sırası gelince döngüdeki var olan entegre atlaması (`phase-6-skipped-integrate`) yazar; Faz 7 ardından.
      void startPhase(6 as PhaseId, "boot-foreign-phase6").catch((e) => {
        log.error("orchestrator", "boot integrate Faz6 unpark failed", e);
        emitError("Önceki oturum sürdürülemedi", String(e));
      });
      return; // boot check skip — pipeline Faz 7'den devam ediyor
    }
    // v15.7 (2026-05-26): Phase 2-9 boot-resume (production readiness madde 08).
    // Faz 1 dışı yarım kalmış faz varsa advanceToNextPhase(N-1) ile restart.
    // Phase 5 tweak mode hariç (pending_ui_tweak akışı zaten kendi handler'ı
    // ile devam eder; çift tetik olmasın).
    const interrupted29 = await detectInterruptedPhase2To9(runtime.state);
    // pending_ui_tweak → deferred UI akışı kendi handler'ında. pending_diagnostic → Faz 0 debug askq cevabı
    // bekleniyor (YZLLM 2026-06-12: Faz 8/9 resume genişledi → parked faz user-seçimi beklerken auto-resume
    // ETME, seçimi baypas etmesin). İkisi de yoksa kaldığı yerden otomatik devam.
    // YZLLM 2026-06-14 ("sessizlik var, dikkat et"): pending_ui_tweak YALNIZ Faz ≤9 (UI) akışını bekletir. GATE
    // fazlarında (10-16) pending_ui_tweak bir DÜZELTME PLANI tutuyorsa (deep-solution'dan, örn. Faz 13 vite fix)
    // boot'ta RESUME edilmeli — yoksa mid-pipeline gate'te açınca boot-check "sessiz geç" deyip PARKEDİYORDU
    // (kullanıcının gördüğü "öylece duruyor/sessizlik"). Faz ≤9'da eski davranış (deferred UI handler) korunur.
    const uiTweakHoldsResume = !!runtime.state.pending_ui_tweak && runtime.state.current_phase <= 9;
    // Prompt 114: işletim sistemi engeli parkı açılışta da sürer — ileti bir kez yeniden gösterilir, akış kendiliğinden
    // yeniden denenmez (kuyruk tarafı: decideBootQueueAction "env-parked").
    const envBlockAtOpen = runtime.state.pending_env_block;
    if (envBlockAtOpen) {
      const pendingCount = _queueItems.filter((t) => (t.status ?? "pending") === "pending").length;
      emitChatMessage("system", envBlockParkedNotice(envBlockAtOpen, pendingCount));
      _openStatusHandledInline = true;
    }
    // hasPendingQueueWork (yukarıda): bekleyen iş varsa boot-resume ATLA — iş-listesi sürer (duplicate önlenir).
    if (interrupted29 && !uiTweakHoldsResume && !runtime.state.pending_diagnostic && !envBlockAtOpen && !hasPendingQueueWork) {
      // YZLLM 2026-07-03: resume gövdesi resumeInterruptedPhase'e ÇIKARILDI (kuyruk-güdümlü orphan resume ile
      // PAYLAŞIMLI). Bu (unbound) çağrı byte-eşdeğer: spec-yok→Faz 4 fallback + ensurePendingIterationDir +
      // advanceToNextPhase(phaseId-1) + aynı "📍 Faz N yarıda kalmıştı" mesajı helper içinde.
      _openStatusHandledInline = true; // resumeInterruptedPhase kendi durum mesajını basar → jenerik özet atla
      void resumeInterruptedPhase(interrupted29.phaseId).catch((e) => {
        log.error("orchestrator", "boot-resume advanceToNextPhase failed", e);
        emitError("Önceki oturum sürdürülemedi", String(e));
      });
      return; // boot check skip — phase zaten başladı
    }

    // v15.11: Mevcut (MyCL-dışı) projeyi ilk açışta dökümante et — features.md
    // yoksa + kod varsa arka planda (await'siz, open'ı bloklamaz) üretir.
    // İdempotent: sonraki açılışlarda no-op. Orkestratör/Faz 1-2 sonradan bu
    // belgelere bakıp grounded soru sorar (gereksiz "X var mı?" sormaz).
    //
    // boot-park FIX (YZLLM 2026-06-18 canlı remax_BO): first-open doc-gen YALNIZ GERÇEK ilk-açışta
    // (proje MyCL pipeline'ından geçmemiş) koşmalı. mid-pipeline projede re-open (frontend-disconnect
    // sonrası) → resume kuyruk-bekleyen-iş yüzünden ATLANIYOR + buradaki doc-gen guard'sız çalışıp
    // pipeline'ı PARK ediyordu. current_phase>1 / kuyrukta-iş / yarıda-kalmış-faz / bekleyen-tweak/diag
    // → mid-pipeline → ilk-açış işlerini ATLA (queue-drain veya resume kendi yolunda sürer).
    // 2026-08-04 (cave): hesap saf fonksiyona taşındı — eski `current_phase > 1` TAMAMLANMIŞ pipeline'ı
    // da "ortada" sayıyordu → kılavuz bayatlık kontrolü ve EDD devamı bitmiş projede hiç koşmuyordu.
    const midPipeline = computeMidPipeline({
      currentPhase: runtime.state.current_phase,
      interruptedPhase: interrupted29,
      hasPendingQueueWork,
      pendingUiTweak: !!runtime.state.pending_ui_tweak,
      pendingDiagnostic: !!runtime.state.pending_diagnostic,
    });
    // Onboarding kararı (yabancı projeyi MyCL'e entegre et — "Proje Aç"). classify loadOrInit'ten ÖNCE yapıldı.
    // İlk-açışta yabancı projeyi origin="foreign" diye İŞARETLE (integrate olmasa bile) → vite-injector
    // non-destructive guard'ı bu projede devreye girer (kaynağı onaysız ezmez).
    if (folderClass === "foreign" && runtime.state.origin == null) {
      runtime.state.origin = "foreign";
      await saveState(runtime.state).catch((e: unknown) =>
        log.warn("orchestrator", "origin persist edilemedi", e),
      );
    }
    // ENTEGRE (foreign-origin) projede oto-cevap KATEGORİ-FARKINDA (YZLLM 2026-07-08, cave5 evrimi): bu bayrak artık
    // TAM-blok DEĞİL — decideAutoAnswer'da kategoriyle değerlendirilir → yalnız GÜVENLİ-AKIŞ kararları (onay/kavrama/
    // faz-kapsam) foreign'de oto; kod-değiştiren + kullanıcı-tercihi (mock vs gerçek DB) kararlar kullanıcıda kalır.
    // Non-foreign → parite (byte-aynı). UI'a bildir (checkbox entegre-modda ETKİLEŞİMLİ + "güvenli kararlarda oto").
    {
      const integrateSuppress = runtime.state.origin === "foreign";
      setIntegrateModeSuppression(integrateSuppress);
      emit("auto_answer_mode", { suppressed: integrateSuppress });
    }
    // integrate bayrağı (UI "Proje Aç") + foreign + henüz-BAŞARIYLA-onboard-edilmemiş → TAM onboarding.
    // İdempotency BAŞARI işaretine (.mycl/onboarded.json) bakar — eski onboarded_at DEĞİL. Apology/no-access
    // koşusu işaret BIRAKMAZ → re-open yeniden dener (cave5 fix: eski apology features.md → bu sefer (A)-sandbox-
    // fix ile gerçek okunur). origin="foreign" yukarıda senkron set+save edildi; runOnboarding state'e dokunmaz.
    const onboardedOk = await onboardingSucceeded(path);
    const wantOnboard =
      integrate && (folderClass === "foreign" || runtime.state.origin === "foreign") && !onboardedOk;

    // SIFIRDAN ENTEGRASYON, kopya gerekmeyen yol (YZLLM 2026-08-04): proje YERİNDE entegre edilmişse (ya da
    // kullanıcı doğrudan bir kopyayı seçtiyse) onboarding'in no-access kopyalama dalı hiç çalışmaz — yeni
    // kopyayı burada açmak gerekir. Kaynak, kopyanın `copied-from.json`'undaki ORİJİNAL yoldur (kopyanın
    // kopyası alınmaz). Hiçbir şey SİLİNMEZ: eski kopya/işaret yerinde durur, yalnız yeni kimlik açılır.
    if (wantFreshCopy && integrate && !wantOnboard) {
      try {
        const prior = await findPriorIntegrations(path);
        const dest = await copyProjectToAccessible(prior.source, { fresh: true });
        emitChatMessage(
          "system",
          `🆕 Sıfırdan yeni kopya hazır: \`${dest}\` — boş iş listesiyle burada devam ediyorum. Eski kopya silinmedi.`,
        );
        // Kapıya TAKILMASIN: yeni kopyanın açılışı zaten kullanıcının verdiği kararın sonucu. Bu satır
        // olmadan kopyanın kendi açılışında kapı yeniden çalışıp AYNI soruyu tekrar sorardı (kopya,
        // kaynağın önceki kuşaklarını "önceki entegrasyon" olarak görür). Kardeş yoldaki (requestReopen)
        // korumanın aynısı — mahkeme bu dalda eksik olduğunu yakaladı.
        markIntegrationResume(dest);
        emit("open_project_request", { path: dest, integrate: true });
        return;
      } catch (e) {
        log.warn("orchestrator", "sıfırdan kopya oluşturulamadı", { error: String(e) });
        emitChatMessage(
          "system",
          `⚠️ Sıfırdan yeni kopya oluşturulamadı (${String(e)}) — mevcut kopyayla devam ediyorum.`,
        );
      }
    }

    if (integrate && !wantOnboard) {
      // "Proje Aç" tıklandı ama onboarding koşulları sağlanmadı → SESSİZ kalma (KATI #4): nedeni söyle.
      const why =
        folderClass === "empty"
          ? "Bu klasör boş — entegre edilecek mevcut kod yok. Yeni proje için '📁 Yeni Klasör Seç' kullan."
          : onboardedOk
            ? "Bu proje zaten başarıyla MyCL'e entegre edilmiş — doğrudan geliştirmeye devam edebilirsin."
            : "Bu klasör zaten bir MyCL projesi gibi görünüyor — normal açıldı.";
      emitChatMessage("system", `ℹ️ ${why}`);
    }

    if (wantOnboard && runtime.config) {
      // runOnboarding YALNIZ .mycl/ dosyaları yazar (state.json'a DOKUNMAZ → stale-ref yarışı yok) ve BAŞARI
      // işaretini (.mycl/onboarded.json) yalnız projeyi GERÇEKTEN okuyabildiyse bırakır → no-access koşu işaretsiz
      // kalır, re-open yeniden dener. Aşağıdaki arka-plan bootstrap+map ATLANIR (eş-zamanlı yazım yarışı). Bloklamaz.
      // GAP'leri iş kuyruğuna ekleyip otomatik işle (YZLLM: onay bekleme). kickQueue inject (circular import
      // önler): onboarding başarılıysa gap-task'ları kuyruğa atar + bunu çağırır → emit + drain başlar.
      void runOnboarding(runtime.state, runtime.config, {
        kickQueue: async () => {
          await emitQueueChangedFor(path);
          await kickWorkQueue();
        },
        // Okunamayan proje erişilebilir konuma kopyalandı → frontend kopyayı açsın (open_project_request).
        requestReopen: async (copyPath, integrate) => {
          // Kopyanın açılışı kapıya TAKILMASIN: bu yol zaten kullanıcının kararının sonucu (tek atışlık).
          markIntegrationResume(copyPath);
          emit("open_project_request", { path: copyPath, integrate });
        },
        freshCopy: wantFreshCopy,
      }).catch((e: unknown) => log.warn("orchestrator", "onboarding başarısız (non-fatal)", e));
    } else if (wantOnboard && !runtime.config) {
      // KATI #4 (sessiz-skip yok — mahkeme Mercek-C): config yüklenemediyse onboarding başlamaz → GÖRÜNÜR.
      emitChatMessage("system", "ℹ️ Onboarding başlatılamadı — yapılandırma yüklenemedi.");
    } else if (runtime.config && runtime.state && !midPipeline) {
      void bootstrapLivingDocs(runtime.state, runtime.config)
        .then(async () => {
          // 2026-08-03 ("kılavuz HER ZAMAN güncel"): bootstrap yalnız dosya YOKSA üretir. Mevcut projede
          // kod bu arada değiştiyse kılavuz bayat kalıyordu → açılışta bayatlık kontrolü + otomatik tazeleme.
          if (runtime.state && runtime.config) {
            await refreshDocsIfStale(runtime.state, runtime.config, { origin: "open" });
          }
        })
        .catch((e: unknown) => log.warn("orchestrator", "living-docs bootstrap failed (non-fatal)", e));
    }

    // EDD RESUME (mahkeme blocker fix): foreign-origin projede EDD one-time onboarding'e HAPSOLMASIN. Fresh
    // onboarding HARİÇ (o kendi sonunda tetikler) — her açılışta pending EDD işi varsa maybeRunEdd DEVAM ettirir
    // (onboarding marker'dan BAĞIMSIZ, resumable, concurrency-guard'lı; tamamlandıysa no-op). Fire-and-forget, bloklamaz.
    // !midPipeline (mahkeme Major — kardeş bootstrapLivingDocs ile tutarlı): mid-pipeline re-open'da resume edilen ağır
    // codegen (kendi claude CLI'ı) ile EDD'nin kendi CLI'ı EŞZAMANLI koşmasın (feedback_resource_careful "eşzamanlı ağır yok").
    if (!wantOnboard && runtime.config && runtime.state?.origin === "foreign" && !midPipeline) {
      void maybeRunEdd(runtime.config, runtime.state);
    }

    // Proje haritasını ARKA PLANDA hesapla (open'ı bloklamaz) → orkestratör recall'ı merkezi modülleri görür.
    // Proje değişti → eski harita cache'i her durumda temizlenir. Onboarding zaten haritayı kalıcılaştırıyor →
    // onboarding yolunda tekrar hesaplama (yarış + gereksiz iş).
    clearProjectMapCache();
    if (!wantOnboard) {
      void getCachedProjectMap(runtime.state.project_root).catch((e: unknown) =>
        log.warn("orchestrator", "project-map onboarding failed (non-fatal)", e),
      );
    }

    // agent-skills AUTO-KURULUM (YZLLM 2026-06-09: "sadece önermesin, bağlasın"): yoksa pinli commit'ten
    // arka planda kur → cli-backend --plugin-dir ile codegen ajanlarına bağlar. Non-blocking, fail görünür.
    void ensureAgentSkills().catch((e: unknown) =>
      log.warn("orchestrator", "agent-skills kurulum hatası (non-fatal)", e),
    );

    // codebase-memory-mcp AUTO-KURULUM (YZLLM 2026-07-13): YALNIZ flag AÇIKKEN (opt-in dış bağımlılık) — yoksa pinli
    // versiyondan arka planda kur → cli-backend --mcp-config ile codegen ajanlarına bağlar (yapısal kod grafiği; grep
    // yerine ucuz sorgu). Non-blocking, fail görünür (KATI #4: kurulamazsa grep fallback).
    if (runtime.config?.features.codebase_memory_mcp) {
      void ensureCodebaseMemoryMcp().catch((e: unknown) =>
        log.warn("orchestrator", "codebase-memory-mcp kurulum hatası (non-fatal)", e),
      );
    }
    // cognee kalıcı hafıza AUTO-KURULUM (YZLLM 2026-07-13, Phase B): YALNIZ flag AÇIKKEN (opt-in AĞIR dış bağımlılık).
    // Kaynak-klon+uv sync (dakikalar) arka planda → cli-backend --mcp-config ile remember/recall/forget bağlar. LLM=MyCL
    // sağlayıcısı. Non-blocking, fail görünür (KATI #4: key/kurulum yoksa cognee devre dışı, MyCL mevcut hafızayla sürer).
    if (runtime.config?.features.cognee_memory && runtime.state?.project_root) {
      void ensureCognee(runtime.config, runtime.state.project_root).catch((e: unknown) =>
        log.warn("orchestrator", "cognee kurulum hatası (non-fatal)", e),
      );
    }

    // Model AUTO-KEŞİF (YZLLM 2026-06-11): LLM WEB'de Anthropic dökümanlarından güncel modelleri bulur → ASLA
    // OTOMATİK UYGULAMAZ (eski davranış kullanıcı ayarını eziyordu = "ondan sonra bozuldu"). Yalnız: yeni GÜÇLÜ
    // model config'tekinden farklıysa → "main + strong görevler için geçeyim mi?" diye SORAR. Kabul edilirse
    // config'e yazılır; reddedilirse bu oturumda tekrar sorulmaz. Kullanıcı ayarı tek doğruluk kaynağı.
    if (runtime.config) {
      const cfg = runtime.config;
      const root = runtime.state.project_root;
      void discoverModelsViaWeb(cfg, root)
        .then((models) => {
          if (models.length === 0) return; // keşif başarısız → kullanıcı ayarı/statik katalog geçerli
          const t = computeTiersFromModels(models);
          log.info("orchestrator", "model auto-keşif (web)", t);
          const currentStrong = cfg.selected_models.model_tiers?.strong ?? cfg.selected_models.main;
          // YZLLM 2026-06-13: oturum-içi (bellek) VE kalıcı (config) ret listesi → bir kez sor, "hayır"ı hatırla.
          const declinedPersisted = !!t.strong && (cfg.declined_model_upgrades?.includes(t.strong) ?? false);
          if (
            t.strong &&
            t.strong !== currentStrong &&
            !_declinedModelUpgrades.has(t.strong) &&
            !declinedPersisted
          ) {
            // Önek: proje işinden bağımsız soru olarak tanınır (isWorkIndependentAskqId) — yığında birden çok
            // model sorusu kalabilir (proje değişirken iki keşif sözü), yalnız son kimliğe bakmak yetmez.
            const askqId = `${MODEL_UPGRADE_ASKQ_PREFIX}${randomUUID()}`;
            _pendingModelUpgrade = { askqId, model: t.strong };
            emitChatMessage(
              "system",
              `🆕 Güncel güçlü model bulundu: **${t.strong}** (şu an: ${currentStrong}). Geçmek istersen soruyorum — ayarların korunur, ben otomatik değiştirmiyorum.`,
            );
            // Soru güvenli varsayılanı ve "yalnız kullanıcı cevaplar" işaretini kendisi taşır (buildModelUpgradeAskq).
            emitAskq(buildModelUpgradeAskq(askqId, t.strong));
          }
        })
        .catch((e: unknown) =>
          log.warn("orchestrator", "model auto-keşif (web) başarısız (kullanıcı ayarı geçerli)", e),
        );
    }

    // v15.6 (2026-05-24): Boot durum özeti — kullanıcı talebi: "ilk açılışta
    // orkestra ajanı yarıda kalan bi iş varsa onu algılasın ve kullanıcıya
    // söylesin yapılması gerekeni". D2_WAITING zaten yukarıda askq emit etti
    // → skip. Programmatik gate: gerçekten bekleyen iş yoksa agent call YOK
    // (token tasarrufu). Background'da çalışır, attach'i bloklamaz.
    const skipBoot = pendingDiag?.phase === "D2_WAITING";
    if (!skipBoot && runtime.config && runtime.state) {
      const st = runtime.state;
      // Boot-check narrator'ı yalnız GERÇEK devam-eden/biten iş varken çalışır (greenfield temiz açılışı ATLA:
      // YZLLM 2026-06-17 "yarım kalan iş yoksa ilk mesajı yazmasın"). YZLLM 2026-07-06 ("iş kuyruğundan işi aldı,
      // ne istediğimiz kabak gibi ortada — MyCL akıllı olmalı"): kuyrukta bekleyen/koşan iş VARSA boot-check SUSAR —
      // kuyruk sürücüsü (emitInitialTaskQueue) "İş başlıyor / 🔄 Yeni iterasyon / 📍 kaldığım yerden devam"ı zaten
      // anlatır; boot-check kuyruğu bilmediği için `cp=1 + intent boş → "Niyet bekleniyor"` deyip kullanıcıdan İKİNCİ
      // kez niyet istiyordu. Karar saf shouldRunBootStatusCheck'e taşındı (resume-detection.ts, birim-test'li).
      // ESKİ LLM boot-narrator KALDIRILDI (2026-07-19): deterministik emitOpenStatusSummary (wrapper sonda)
      // her açılışta "Durum + Yapman gereken"i basar → kuyruk-varken-susma + token + prompt-kırılganlığı bitti.
      void st; void hasPendingQueueWork;
    }
  } catch (err) {
    log.error("orchestrator", "open_project failed", err);
    emitError("Proje açılamadı", String(err));
  }
}


/**
 * v15.6 (2026-05-24): Mid-Phase 1 tespiti — uygulama kapanırsa Phase 1
 * controller RAM'de tutulan askq state'i kaybeder. Detection criteria:
 *   - state.current_phase === 1
 *   - state.intent_summary undefined (Phase 1 tamamlanmadı)
 *   - Audit'te en son `iteration-N-start` event'i var (intent text içeriyor)
 *   - O start'tan SONRA `phase-1-complete` YOK
 * Match olursa orijinal intent text'i döner.
 */

async function detectInterruptedPhase1(
  state: State,
): Promise<{ intentText: string } | null> {
  if (state.current_phase !== 1) return null;
  if (state.intent_summary) return null;
  let audit;
  try {
    // v15.7 (2026-05-25): tail 300 — son iter-N-start aramak için yeterli;
    // full read büyük projede 5K+ token boşa.
    audit = await readAuditLogTail(state.project_root, 300);
  } catch (e) {
    log.warn("orchestrator", "boot-resume(Faz 1) audit okunamadı — resume tespiti atlandı", { error: String(e) });
    return null;
  }
  // En son iteration-N-start event'ini bul
  const iterStarts = audit.filter((e) => /^iteration-\d+-start$/.test(e.event));
  if (iterStarts.length === 0) return null;
  const latest = iterStarts[iterStarts.length - 1];
  if (!latest) return null;
  // detail format: "previous pipeline complete; new intent: <text>"
  const detail = latest.detail ?? "";
  const match = detail.match(/new intent:\s*(.+)$/);
  if (!match || !match[1]) return null;
  // Bu iterStart'tan sonra phase-1-complete oldu mu?
  const completed = audit.some(
    (e) => e.ts > latest.ts && e.event === "phase-1-complete",
  );
  if (completed) return null;
  return { intentText: match[1].trim() };
}

/**
 * v15.7 (2026-05-26): Generic phase resume detection (Faz 2-9).
 *
 * Production readiness madde 08: "Phase 1 dışı boot-resume yok" eksikliği.
 * state.current_phase 2-9 arasında + son audit'te `phase-N-complete` yoksa
 * yarıda kalmış demektir. Yeni iterasyon başlamamışsa (yani current_phase
 * tutarlı) → resume için sinyal döner.
 *
 * Phase 1 dışı: state stateful (intent_summary set, brief.md var, vs.) →
 * resume = controller'ı fresh restart. Controller kendi state'inden okur.
 * advanceToNextPhase(N-1) çağrısı PHASE_TRANSITIONS[N-1]=N → runPhaseOnce(N)
 * tetikler.
 */
async function detectInterruptedPhase2To9(
  state: State,
): Promise<{ phaseId: PhaseId } | null> {
  // Ucuz erken-çıkış — audit okumadan (saf modülde de aynı guard var, IO'dan kaçın). 2-17 (mekanik dahil).
  if (state.current_phase < 2 || state.current_phase > 17) return null;
  let audit;
  try {
    audit = await readAuditLogTail(state.project_root, 300);
  } catch (e) {
    log.warn("orchestrator", "boot-resume(Faz 2-9) audit okunamadı — resume tespiti atlandı", { error: String(e) });
    return null;
  }
  // Karar mantığı saf modülde (resume-detection.ts) — orchestrator vitest'te test edilebilir.
  return detectInterruptedPhase2To9Pure(state, audit);
}

/**
 * v15.6: Yarıda kalan Phase 1 oturumunu sıfırdan başlatır. State zaten
 * temizdi (intent_summary undefined); sadece Phase 1 controller'ı orijinal
 * intent text ile çalıştırıyoruz. develop_new_or_iter handler'ının Phase 1
 * blok'unun kopyası (state reset YAPMAZ — state zaten doğru).
 */
async function restartPhase1WithIntent(intentText: string): Promise<void> {
  if (!runtime.state || !runtime.config) return;
  const spec = getSpec(1);
  if (!spec) {
    log.error("orchestrator", "phase 1 spec missing on restart");
    return;
  }
  log.info("orchestrator", "restarting phase 1 after interruption", {
    intent_len: intentText.length,
  });
  emitPhaseChanged(runtime.state.current_phase, 1, "running");
  const p1 = new Phase1Controller({
    state: runtime.state,
    config: runtime.config,
    spec,
  });
  // Token çizelgesi (YZLLM 2026-06-17): Faz 1 advanceToNextPhase loop'u DIŞINDA çalışır → cost-bucket'ı
  // burada set et ki Faz 1 token+süresi de çizelgeye yazılsın (flush'u sonraki faz geçişinde loop yapar).
  await logPhaseStart(runtime.state.project_root, 1); // prompt 194: faz satırı (CSV)
  await flushActivePhaseCost(runtime.state.project_root); // prompt 208: önceki kova ezilmeden kayda
  beginPhaseCost(1, runtime.state.iteration_count ?? 1);
  phaseBudgetBegin(phaseBudgetIterKey(), 1, Date.now(), askqWaitTotalMs()); // prompt 146
  try {
  const result = await runController(p1, () => p1.run(intentText), "Niyet toplanıyor");
  if (result === "complete") {
    await recordRungOutcome(1, true);
    emitChatMessage("system", "Faz 1 tamamlandı — niyet onaylandı.");
    const summary = p1.approvedSummary ?? runtime.state.intent_summary;
    runtime.state = {
      ...runtime.state,
      intent_summary: summary,
      intent_summary_raw: p1.approvedSummary ?? runtime.state.intent_summary_raw,
    };
    await saveState(runtime.state);
    // YZLLM 2026-06-16 ("iş metni hep kısa orijinal"): Faz 1 sonrası iterationIntent'i türetilmiş (uzun)
    // intent_summary ile EZMİYORUZ — kuyruk başında set edilen kullanıcı-orijinal kısa metin (next.text) kalır.
    await advanceToNextPhase(1);
  } else {
    await failPhase(1, p1);
  }
  } finally {
    // Prompt 146 (inceleme bulgusu): Faz 1 dilimi dış akış döngüsü DIŞINDA açılır; Faz 1 ilerlemeden biterse (düşüş, erişim
    // beklemesi, istisna) dilim burada kapanır — yoksa boşta bekleme Faz 1'e sayılırdı.
    if (_pipelineDepth === 0) phaseBudgetPause(Date.now(), askqWaitTotalMs());
  }
}

/**
 * v15.6 (2026-05-24): SCHEMA.md asset'ini projeye `.mycl/SCHEMA.md` olarak
 * kopyalar. Her boot'ta overwrite — kullanıcı manuel edit yapmamalı (kaybolur).
 * Kullanıcı talebi: "ilerde veriseti olarak kullanabileceğimiz bi yapıda
 * tutmak istiyorum" → şema dokümante edilsin.
 *
 * Asset path resolution: context-builder.ts ile aynı pattern — bundle ve dev
 * mode için __dirname-relative.
 */
async function copySchemaDocToProject(projectRoot: string): Promise<void> {
  const { promises: fs } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const { dirname, resolve, join } = await import("node:path");
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = dirname(__filename);
  // dist/index.js → ../../assets/mycl-schema.md (bundle + dev aynı)
  const assetPath = resolve(__dirname, "..", "..", "assets", "mycl-schema.md");
  const destPath = join(projectRoot, ".mycl", "SCHEMA.md");
  const content = await fs.readFile(assetPath, "utf-8");
  await fs.mkdir(dirname(destPath), { recursive: true });
  await fs.writeFile(destPath, content, "utf-8");
}

/**
 * v15.7 (2026-05-24): İş kuyruğu — composer'a yazılan metin "İş Ekle" ile
 * `<project>/.mycl/task-queue.jsonl`'a NDJSON satırı olarak eklenir. Sonra
 * `task_queue_changed` emit ile frontend güncellenir.
 */
async function handleTaskQueueAdd({ text }: { text: string }): Promise<void> {
  if (!runtime.state) {
    emitError("Aktif proje yok", null);
    return;
  }
  const trimmed = text.trim();
  if (!trimmed) {
    emitError("İş eklenemedi: metin boş", null);
    return;
  }
  const task: TaskQueueItem = {
    id: randomUUID(),
    ts: Date.now(),
    text: trimmed,
    // Manuel "İş Ekle" (source=manual, görsel ayrım için). YZLLM 2026-06-15: artık
    // manuel işler de sıra sıra otomatik işlenir (kickWorkQueue) — iş-listesi
    // kendiliğinden boşalan sıralı kuyruktur.
    status: "pending",
    source: "manual",
  };
  try {
    await appendTask(runtime.state.project_root, task);
    const items = await readTasks(runtime.state.project_root);
    emit("task_queue_changed", { items });
    const queueRoot = runtime.state.project_root;
    await pieceLogSafe(() => writeTaskLogs(queueRoot, items)); // prompt 194: iki CSV
    // Yeni iş eklendi → iş-listesi sürücüsünü ateşle (sistem boştaysa hemen işler).
    await kickWorkQueue();
  } catch (err) {
    log.warn("task-queue", "add failed", err);
    emitError("İş eklenemedi", String(err));
  }
}

/**
 * Prompt 253 (deneme 274): "devam" denince sürdürülecek canlı istek yoksa iş kuyruktan, sohbetten yazılan yeni istekle aynı
 * yoldan açılır (`startNextPendingTask`: iş parçası başı, istek başlangıcı ve tabanı, kapı derlemesi, Faz 1; akış sonunda iş
 * parçası sonu ve hüküm). Koşabilir bekleyen iş varsa o başlar. Yoksa yer tutucu niyetle yeni iş eklenir (Faz 1 ne yapılacağını
 * bugünkü sorusuyla sorar); otomatik deneme hakları dolmuş durmuş işler kapatılır, akıbetleri sohbete ve denetim kaydına yazılır.
 */
async function openRequestFromResume(placeholderIntent: string): Promise<void> {
  if (!runtime.state) return;
  const root = runtime.state.project_root;
  const items = await readTasks(root);
  if (!nextPendingTask(items)) {
    const task: TaskQueueItem = { id: randomUUID(), ts: Date.now(), text: placeholderIntent, status: "pending", source: "auto" };
    await appendTask(root, task);
    const closed = stoppedTasksToClose(items, MAX_TASK_AUTO_RETRIES);
    for (const t of closed) {
      await patchTask(root, t.id, { status: "dropped", completed_at: Date.now(), last_fail: `kapatıldı: yerine yeni iş açıldı (${task.id})` });
      await appendAuditModule(root, {
        ts: Date.now(),
        phase: 1,
        event: "task-closed-replaced",
        caller: "mycl-orchestrator",
        detail: `task=${t.id} yerine=${task.id} metin="${t.text.replace(/\s+/g, " ").slice(0, 120)}"`,
      }).catch((e) => log.warn("orchestrator", "task-closed-replaced yazılamadı", e));
    }
    emitChatMessage(
      "system",
      closed.length > 0
        ? `📕 Durmuş iş kapatıldı (otomatik deneme hakları dolmuştu): ${closed.map((t) => `«${t.text.slice(0, 90)}»`).join(", ")}. ` +
            "Yerine yeni bir iş açıldı; ne yapılacağını Faz 1 soracak (durmuş işi sürdürmek istersen cevabında onu yaz)."
        : "🆕 Sürdürülecek bir istek yok; yeni bir iş açıldı, ne yapılacağını Faz 1 soracak.",
    );
    const after = await readTasks(root);
    emit("task_queue_changed", { items: after });
    await pieceLogSafe(() => writeTaskLogs(root, after));
  }
  if (!(await startNextPendingTask())) {
    emitChatMessage("system", "⚠️ İş kuyruğa eklendi ama başlatılamadı (çalışan başka bir akış var) — o akış bitince kuyruktan sürecek.");
  }
}

async function handleTaskQueueRemove({ id }: { id: string }): Promise<void> {
  if (!runtime.state) {
    emitError("Aktif proje yok", null);
    return;
  }
  try {
    const before = await readTasks(runtime.state.project_root);
    await removeTask(runtime.state.project_root, id);
    // Prompt 194: üst iş silindiyse bekleyen parçaları da düşer; parça silindiyse üst işi kapanabilir.
    await dropPendingPiecesOf(runtime.state.project_root, id, before);
    await settleSplitParents(runtime.state.project_root, await readTasks(runtime.state.project_root));
    const items = await readTasks(runtime.state.project_root);
    emit("task_queue_changed", { items });
    const queueRoot = runtime.state.project_root;
    await pieceLogSafe(() => writeTaskLogs(queueRoot, items)); // prompt 194: iki CSV (silinen işin satırı "silindi" kalır)
  } catch (err) {
    log.warn("task-queue", "remove failed", err);
    emitError("İş kuyruğundan silme başarısız", String(err));
  }
}

/**
 * Proje açılışında mevcut iş kuyruğunu frontend'e gönderir.
 *
 * BOOT UZLAŞTIRMA (YZLLM 2026-06-14, düşman-inceleme #3/#13): currentTaskId
 * yalnız bellektedir → restart/çökme sonrası "running" damgalı bir iş ORPHAN
 * kalır (gerçekte koşmuyor). nextPendingTask yalnız "pending" seçtiğinden bu
 * iş asla yeniden seçilmez + kuyruk dürüst yansımaz. Açılışta "running" işleri
 * "dropped"a çevir (görünür "tamamlanmadan durdu"; gerekirse kullanıcı yeniden
 * ekler). Yeni pencere = yeni süreç → in-memory _drainActive zaten false.
 *
 * YZLLM 2026-06-15 ("şu an iş listesindekileri sıra sıra pipeline'dan geçirsin"):
 * orphan uzlaştırmasından sonra bekleyen iş varsa iş-listesi sürücüsünü ateşle —
 * proje açılışında mevcut işler kendiliğinden sırayla işlenmeye başlar.
 */
/**
 * YZLLM 2026-07-03: bir YARIM-kalmış fazdan resume — boot-resume bloğu (unbound) + kuyruk-güdümlü orphan resume
 * (bound: taskId) bu PAYLAŞIMLI mantığı kullanır. Gövde eski boot-resume satır-içinden BYTE-EŞDEĞER çıkarıldı
 * (spec-yok→Faz 4 fallback + ensurePendingIterationDir + "📍 Faz N yarıda kalmıştı" mesajı + advanceToNextPhase(phaseId-1)).
 * taskId verilirse orphan işi bu resume'a bağlar → Faz 17'de onTaskMaybeComplete 'done' (veya deliverable yoksa 'dropped') damgalar + kalan pending'ler drain.
 */
async function resumeInterruptedPhase(
  phaseId: PhaseId,
  opts?: { taskId?: string; message?: string },
): Promise<void> {
  if (!runtime.state) return;
  // MAHKEME KRİTİK (2026-08-11): boot devam yolu overlay'i geri yüklemeden faza giriyordu —
  // araç anı kilitleri ve pipeline sonu denetimleri yeniden başlatmada sessizce kayboluyordu.
  if (!(await ensureOverlayForBootResume())) return; // doğrulanamayan kayıt: görünür mesaj basıldı, devam yok
  if (opts?.taskId) {
    runtime.currentTaskId = opts.taskId;
    runtime.currentTaskRoot = runtime.state.project_root;
    _drainTaskId = opts.taskId; // yeşil-son 'done' kurtarması
    _drainActive = true; // kalan pending'ler resume sonrası drain edilsin
  }
  let resolvedPhase = phaseId;
  // spec-gerektiren faza (>4: UI/DB/TDD/risk) resume ama iter-spec DOSYASI yoksa → Faz 4'ten (spec'i yeniden üret).
  if (resolvedPhase > 4) {
    // Prompt 176 A: silinmiş ya da değişmiş onaylı spec önce onaylı kopyadan geri yazılır (Faz 4'ün yeniden üretmesi yerine).
    await verifyApprovedSpec(runtime.state, resolvedPhase).catch((e: unknown) => log.warn("orchestrator", "onaylı spec denetimi koşamadı", e));
    const specPath = currentSpecPath(runtime.state);
    const specExists = await import("node:fs/promises").then((m) =>
      m.access(specPath).then(() => true).catch(() => false),
    );
    if (!specExists) {
      emitChatMessage(
        "system",
        `ℹ️ Faz ${resolvedPhase}'in spec'i bulunamadı (devs/ temizlenmiş olabilir) — spec'i yeniden üretmek için Faz 4'ten devam ediyorum.`,
      );
      resolvedPhase = 4 as PhaseId;
    }
  }
  // Faz 2/3/4 resume: boot Faz 1 girişini atladığı için devs/_pending/<ts>/ dizinini garantile (fail-soft).
  if (resolvedPhase <= 4 && runtime.state.iteration_started_at) {
    await ensurePendingIterationDir(
      runtime.state.project_root,
      runtime.state.iteration_started_at,
    ).catch((e: unknown) =>
      log.warn("orchestrator", "boot-resume ensurePendingIterationDir failed", e),
    );
  }
  emitChatMessage(
    "system",
    opts?.message ?? `📍 Faz ${resolvedPhase} yarıda kalmıştı — kaldığı yerden devam ediyorum.`,
  );
  // Prompt 256: saklı gösterge sıra kapısından geçer; sayının ilerisindeyse kapı kapanmamış ilk faza düzeltir.
  await startPhase(resolvedPhase, "boot-resume");
}

/**
 * Uygulanmadan kalmış (bayat) arayüz rötuş isteğini durumdan sil ve GÖRÜNÜR yaz (sessiz düşürme yok).
 * İstek yoksa hiçbir şey yapmaz. Ne zaman bayat sayılacağına çağıran karar verir: açılışta decideBootQueueAction, akışta
 * uiTweakStaleOnEnter (Faz 6'ya ve Faz 1'e giriş), bir de arayüz onayı.
 */
async function dropStaleUiTweak(atPhase: PhaseId): Promise<void> {
  const stale = runtime.state?.pending_ui_tweak;
  if (!runtime.state || !stale) return;
  runtime.state = { ...runtime.state, pending_ui_tweak: undefined, updated_at: Date.now() };
  await saveState(runtime.state);
  await appendAuditModule(runtime.state.project_root, {
    ts: Date.now(),
    phase: atPhase,
    event: "ui-tweak-dropped-stale",
    caller: "mycl-orchestrator",
    detail: stale.slice(0, 200),
  }).catch(() => {});
  emitChatMessage(
    "system",
    `ℹ️ Uygulanmadan kalan arayüz rötuş isteği kapatıldı: _"${stale.slice(0, 100)}"_ — hâlâ istiyorsan ne değişeceğini açık yazarak yeniden iste.`,
  );
}

/**
 * Prompt 135 (deneme 111): yetim işin akışı bitmişti (Faz 17 bu iterasyonda ele alındı), yalnız akış sonunun tamamlanma
 * adımı ("done" damgası) yarıda kalmıştı — kullanıcı sonucu görüp o aralıkta uygulamayı kapatmış. Eskiden iş "pending"e
 * çevrilip Faz 1'den BAŞTAN koşuyordu. Artık iş bağlanır ve normal akış sonunun tamamlanma kuyruğu AYNEN koşar
 * (`runTaskCompletionSteps`). Yaşayan belge, devs tazeleme, prototip ve raporlar açılışta yeniden koşmaz (fail-soft ekler;
 * bir sonraki akış sonu tazeler).
 *
 * GERÇEK UYGULAMA KAPISI (inceleme bulgusu): bu kapı `phase-17-complete`'ten SONRA koşar ve "done"u ENGELLEYEBİLİR; kapanış
 * onun sırasında olduysa kapı hiç sonuçlanmamıştır. Ne yapılacağını saf `bootRealAppGateStep` söyler: sonuçlanmışsa koşmaz,
 * yeniden kurulabiliyorsa aynı fail-closed sarmalayıcıyla koşar, Faz 0 işareti tüketilip kapı sonuçlanmamışsa `false` döner
 * (bugünkü drain: iş baştan koşar).
 *
 * Seri garanti: tamamlanma sürerken `_handlingUserMessage` ve `_draining` tutulur — açılışta gelen kullanıcı mesajı
 * `_pendingRedirect`'e alınır ("⏳ Önceki mesaj işleniyor"), proje değişimi reddedilir, kuyruk sürücüsü no-op olur. Kilit
 * zaten doluysa (açılış okumaları sürerken bir mesaj işlenmeye başladıysa) `false` döner ve çağıran bugünkü `drain` yoluna
 * düşer — iki akış aynı anda koşmaz. Kilit bırakılınca önce bekletilen mesaj işlenir, sonra kuyruk tetiklenir —
 * reconcileAndDrainTasks'ın "kullanıcı yönlendirmesi öncelikli" kuralı.
 */
async function finishCompletedTaskAtBoot(taskId: string): Promise<boolean> {
  if (!runtime.state) return false;
  const root = runtime.state.project_root;
  // Gerçek uygulama kapısının açılıştaki adımı (saf karar: bootRealAppGateStep) — kilitten ÖNCE: `rerun-task` ya da kayıt
  // okunamazsa hiçbir kilit tutulmadan bugünkü drain yoluna düşülür (bekletilmiş mesaj oluşmaz).
  let gateStep: ReturnType<typeof bootRealAppGateStep>;
  let postReviewPending = false;
  try {
    const iterEvents = eventsSince(await readAuditLog(root), runtime.state.iteration_started_at ?? 0);
    gateStep = bootRealAppGateStep(iterEvents, runtime.state.pending_realapp_verify != null);
    postReviewPending = postReviewStatus(iterEvents).kind === "pending";
  } catch (err) {
    log.warn("orchestrator", "açılış: denetim kaydı okunamadı → bugünkü yol (iş yeniden koşar)", err);
    return false;
  }
  if (gateStep === "rerun-task") {
    log.info("orchestrator", "açılış: Faz 0 doğrulaması sonuçlanmamış, kararı yeniden kurulamaz → iş yeniden koşacak", { taskId });
    return false;
  }
  // Prompt 200: akış sonundaki odaklı risk incelemesi (Faz 9'dan sonraki düzeltmelerin farkı) sonuçlanmadan kapandıysa iş sessizce
  // "done" olmaz — bugünkü drain (iş yeniden koşar; yön güvenli, yalnız pahalı).
  if (postReviewPending) {
    log.info("orchestrator", "açılış: Faz 9 sonrası düzeltmelerin odaklı incelemesi sonuçlanmamış → iş yeniden koşacak", { taskId });
    return false;
  }
  if (_handlingUserMessage || _draining || _pipelineDepth > 0 || runtime.controller !== null) return false;
  _handlingUserMessage = true;
  _draining = true;
  let outcome: "done" | "overlay-invalid" | "failed" = "done";
  let bound = false;
  try {
    if (!(await ensureOverlayForBootResume())) {
      // Boot devam yoluyla aynı: overlay bellekte değil → diskten doğrulanmış kayıt yüklenir; yoksa overlay kapısı sessizce
      // atlanırdı (resumeInterruptedPhase'in emsali). Doğrulanamayan kayıtta görünür mesaj basıldı → tamamlanma yapılmaz.
      outcome = "overlay-invalid";
    } else {
      runtime.currentTaskId = taskId;
      runtime.currentTaskRoot = root;
      _drainTaskId = taskId;
      _drainActive = true; // tamamlanmadan sonra kalan bekleyen işler sırayla sürsün
      bound = true;
      emitChatMessage(
        "system",
        "📍 Önceki işin akışı bitmişti, yalnız tamamlanma adımı yarıda kalmıştı — işi yeniden koşmuyorum, tamamlanma adımını bitiriyorum.",
      );
      if (gateStep === "run") await runRealAppGateFailClosed(runtime.state);
      await runTaskCompletionSteps(runtime.state);
    }
  } catch (err) {
    if (!bound) {
      // İş bağlanmadan önce (overlay kaydı okunamadı): doğrulanamayan kayıt gibi — yetim "running" kalır, görünür hata.
      log.error("orchestrator", "açılış: tamamlanma adımı hazırlanamadı", err);
      emitError("Önceki işin tamamlanma adımı başlatılamadı — projeyi kapatıp yeniden açmayı dene.", String(err));
      outcome = "overlay-invalid";
    } else {
      // Sessiz düşüş yok (KATI #4): fail-closed sarmalayıcıların dışında bir istisna → iş "done" damgalanmaz; kuyruğa geri
      // döner + görünür hata. Damga zaten atıldıysa (onTaskMaybeComplete kimlikleri sıfırladı) dokunulmaz.
      log.error("orchestrator", "açılışta tamamlanma adımı başarısız", err);
      outcome = "failed"; // iz kaydı "tamamlandı" demesin; kuyruk yine sürülür (normal akışın terminal hata yolu gibi)
      const id = runtime.currentTaskId ?? _drainTaskId;
      runtime.currentTaskId = null;
      _drainTaskId = null;
      if (id) await returnTaskToPending(root, id, "açılışta tamamlanma adımı hata verdi").catch(() => {});
      await emitQueueChangedFor(root).catch(() => {});
      emitError("Önceki işin tamamlanma adımı bitirilemedi — iş kuyruğa geri kondu.", String(err));
    }
  } finally {
    _handlingUserMessage = false;
    _draining = false;
  }
  if (outcome === "done") {
    // İz kaydı tamamlanmadan SONRA (tamamlanma kararının okuduğu iterasyon olaylarına karışmasın).
    await appendAuditModule(root, {
      ts: Date.now(),
      phase: 17 as PhaseId,
      event: "boot-finish-completed-task",
      caller: "mycl-orchestrator",
      detail: `task=${taskId}`,
    }).catch(() => {});
    emitPhaseChanged(17 as PhaseId, 17 as PhaseId, "complete");
  }
  // Bekletilen kullanıcı mesajı ÖNCE (reconcileAndDrainTasks bekleyen yönlendirme varken hiçbir şey yapmadan döndüğü için
  // önce kuyruğu tetiklemek mesajı kaybettirirdi). Sonra kuyruk: meşgulse uzlaştırma no-op olur ve akışın kendi sonu
  // yeniden tetikler; boşsa sıradaki iş başlar. Overlay doğrulanamadıysa kuyruk sürülmez (yetim "running" kalır —
  // resumeInterruptedPhase'in emsali) ama bekletilen mesaj yine işlenir.
  if (_pendingRedirect !== null) {
    const r = _pendingRedirect;
    _pendingRedirect = null;
    clearUserInitiatedAbort();
    await handleUserMessage(r);
  }
  if (outcome !== "overlay-invalid") await kickWorkQueue();
  return true;
}

async function emitInitialTaskQueue(projectRoot: string): Promise<void> {
  try {
    // Prompt 194: kapanış ile kapanış satırı arasında yarıda kalmış üst iş kapanışı açılışta tamamlanır.
    await settleSplitParents(projectRoot, await readTasks(projectRoot));
    const items = await readTasks(projectRoot);
    // Prompt 194: iki CSV açılışta yazılır; önceki süreçten açık kalan faz satırı "kesildi" olur.
    await pieceLogSafe(() => writeTaskLogs(projectRoot, items));
    // YZLLM 2026-07-03: YARIM iterasyon diskte "running" orphan bırakır. Eskiden körlemesine "pending"e alınıp
    // runDevelopIteration ile Faz 1'den koşuluyordu → current_phase yoksayılıyor → önceki sorular/kararlar TEKRAR
    // soruluyordu. Artık: iterasyon MID-FLIGHT ise (running orphan + iterasyon-kapsamlı interrupted-faz + intent dolu)
    // orphan'ı FLIP ETMEDEN kaldığı fazdan devam et. (Orphan running kaldığından hasPendingQueueWork invariant true →
    // boot-resume bloğu deterministik stand-down → bu tek-resumer; yarış yok.) Yeni iş (pending) → drain (Faz 1'den).
    const audit = await readAuditLogTail(projectRoot, 300).catch(() => []);
    const action = decideBootQueueAction(runtime.state ?? ({} as State), items, audit);
    if (action.kind === "resume" && runtime.state && runtime.state.project_root === projectRoot) {
      emit("task_queue_loaded", { items }); // orphan "running" kalır — FLIP ETME
      // BAYAT RÖTUŞ İSTEĞİ (2026-11-27, deneme koşusu 7): akış Faz 5'i geçmişse o isteğin Faz 5 koşusu
      // bitmiştir. Durumda kalırsa sonraki ilgisiz Faz 5 koşusunu rötuş kipine sokar → sürdürmeden ÖNCE
      // sil ve görünür yaz (sessiz düşürme yok). Karar saf işlevde: decideBootQueueAction.
      if (action.dropUiTweak) await dropStaleUiTweak(action.phaseId);
      await resumeInterruptedPhase(action.phaseId, {
        taskId: action.taskId,
        message: `📍 Faz ${action.phaseId} yarıda kalmıştı — kaldığım yerden devam ediyorum (baştan sormuyorum).`,
      });
      return;
    }
    if (action.kind === "finish" && runtime.state && runtime.state.project_root === projectRoot) {
      // Yetim "running" kalır — FLIP ETME (tamamlanma adımı damgalar). Kilit doluysa (false) bugünkü drain yoluna düşülür
      // (o yol kuyruğu yeniden okuyup yeniden yollar).
      emit("task_queue_loaded", { items });
      if (await finishCompletedTaskAtBoot(action.taskId)) return;
    }
    if (action.kind === "env-parked") {
      // Prompt 114: işletim sistemi engeli parkı — kuyruk sürülmez, yarım iş "running" kalır ve yeniden bağlanır; böylece
      // `devam` AYNI işi sürdürür ve bitince onu tamamlandı damgalar (ikinci kez koşmaz). İleti açılış bloğunda bir kez.
      emit("task_queue_loaded", { items });
      if (action.taskId && runtime.state && runtime.state.project_root === projectRoot && !runtime.currentTaskId) {
        // Proje değişiminde "pending"e dönmüş parktaki iş yeniden "running" olur (deneme sayılmaz; startNextPendingTask
        // seçmesin ve `devam` bitince onu tamamlandı damgalasın).
        if (items.some((t) => t.id === action.taskId && (t.status ?? "pending") === "pending")) {
          await patchTask(projectRoot, action.taskId, { status: "running" });
          await emitQueueChangedFor(projectRoot);
        }
        runtime.currentTaskId = action.taskId;
        runtime.currentTaskRoot = projectRoot;
        _drainTaskId = action.taskId;
        _drainActive = true; // iş bitince kalan bekleyen işler sırayla sürer
      }
      return;
    }
    // "drain"/"none": mevcut davranış — orphan "running" işleri "pending"e geri al, kuyruğu Faz 1'den sür.
    const orphans = items.filter((it) => (it.status ?? "pending") === "running");
    for (const orphan of orphans) {
      await patchTask(projectRoot, orphan.id, { status: "pending" }).catch((e) =>
        log.warn("task-queue", "boot orphan reconcile failed", e),
      );
    }
    const fresh = orphans.length > 0 ? await readTasks(projectRoot) : items;
    if (orphans.length > 0) {
      log.info("orchestrator", "boot: orphan 'running' işler 'pending'e (yeniden-kuyruğa) alındı", {
        count: orphans.length,
      });
    }
    emit("task_queue_loaded", { items: fresh });
    // Bekleyen iş varsa iş-listesini sırayla işlemeye başla (kullanıcı mesaj
    // göndermeden — iş-listesi kendiliğinden boşalan sıralı kuyruktur).
    await kickWorkQueue();
  } catch (err) {
    // YZLLM 2026-07-06 (çapraz-aile mahkemesi bulgusu — sessiz-stall): kuyruk yükleme/sürme zinciri
    // (readTasks / decideBootQueueAction / kickWorkQueue) bozuk task-queue.jsonl ya da geçici I/O ile
    // patlarsa ESKİDEN yalnız log.warn'du → kullanıcı boş ekranla kalır, hiçbir watchdog kuyruğu yeniden
    // tetiklemez. Boot-check narrator'ı kuyruk-işi varken susturulduğundan (shouldRunBootStatusCheck) bu,
    // tek kalan görünür yolu da keserdi → KATI #4 (sessiz fallback yok) + DONMUŞ HEDEF #1 (asla sessiz-tıkanma)
    // ihlali. Artık GÖRÜNÜR hata ver — kullanıcı ne olduğunu görür + ne yapacağını bilir.
    log.warn("task-queue", "initial load failed", err);
    emitError("İş kuyruğu yüklenemedi — projeyi kapatıp yeniden açmayı dene.", String(err));
  }
}

async function handleSaveApiKeys(keys: Partial<ApiKeys>): Promise<void> {
  log.info("orchestrator", "save_api_keys", { keys }); // logger REDACT eder
  // MERGE-aware validasyon: kayıt PATCH'tir — boş alan mevcut key'i silmez.
  // Merge sonrası claude translator+main varsa geçerli; yoksa reddet.
  if (!keys || !(await hasUsableKeysAfterMerge(keys))) {
    emitError(
      "API anahtarı kaydı için çevirmen ve ana anahtarın ikisi de gerekli. Yalnız abonelikle çalışacaksan bu sekmeyi boş bırak; anahtar zorunlu değil.",
      null,
    );
    return;
  }
  try {
    await persistApiKeys(keys);
    runtime.config = null;
    await emitConfigStatus();
  } catch (err) {
    log.error("orchestrator", "save_api_keys failed", err);
    emitError("API anahtarları kaydedilemedi", String(err));
  }
}

async function handleSaveSelectedModels(
  payload: SelectedModels & {
    effort?: string;
    backends?: Partial<AgentBackends>;
    design_workflow?: ClaudeCodeFlags["design_workflow"];
    agent_teams_optin?: boolean;
    cache_ttl?: ClaudeCodeFlags["cache_ttl"];
    /** Prompt 213: sınıf başına efor (güçlü, dengeli); boş metin o sınıfı temizler, geçersiz değer yazılmaz. */
    tier_effort?: Partial<Record<"strong" | "balanced", string>>;
    /** Prompt 219: sınıf başına ultracode anahtarı (güçlü, dengeli); true açar, false kapatır, başka değer yazılmaz. */
    tier_ultracode?: Partial<Record<"strong" | "balanced", boolean>>;
  },
): Promise<void> {
  log.info("orchestrator", "save_selected_models", payload);
  // Çevirmen modeli arayüzde seçilemez ve kayıtlı değeri hiçbir çağrının modelini belirlemez (prompt 214: çalışma anında dengeli
  // sınıfın modeli) → kaydetme ona sabit yazmaz. Zorunlu olan ana modeldir.
  if (!payload || !payload.main) {
    emitError("Ayarlar kaydedilemedi: ana model gerekli", null);
    return;
  }
  try {
    // v15.13: tasarım flag'lerini (design_workflow/agent_teams_optin) modellerden ayır;
    // gerisi (translator/main/orchestrator/model_tiers) selected_models'e gider.
    // Eski arayüzden `multi_agent_selection` gelirse ayıklanır ve yok sayılır (Çoklu Ajan Seçimi kaldırıldı, 2026-11-28).
    const { effort, backends, design_workflow, agent_teams_optin, cache_ttl, tier_effort, ...rest } = payload;
    // Prompt 219: sınıf ultracode anahtarı da modellerden ayrılır (selected_models'e yazılmaz).
    const { multi_agent_selection: _droppedMultiAgent, tier_ultracode, ...sel } = rest as typeof rest & {
      multi_agent_selection?: unknown;
    };
    void _droppedMultiAgent;
    // "Plan Modeli" seçicisinde "— varsayılan —" seçilirse boş string gelir. Alan-bazlı merge boş değeri
    // "koru" saydığı için bu AÇIK temizleme olmadan alan bir kez set edildikten sonra geri alınamazdı —
    // "boş bırakılırsa bugünkü davranış" sözü uygulanamaz kalırdı (YZLLM 2026-08-04).
    const clear: Array<keyof SelectedModels> = payload.plan_model === "" ? ["plan_model"] : [];
    await persistSelectedModels(sel as SelectedModels, { clear });
    // v15.8: Efor + v15.13: tasarım fan-out flag'leri — Modeller sekmesinde modellerle
    // birlikte kaydedilir. CLI backend aktifse efor `--effort` olarak kullanılır.
    const flagsPatch: Partial<ClaudeCodeFlags> = {};
    const validEfforts = ["low", "medium", "high", "xhigh", "max", "ultracode"];
    if (effort && validEfforts.includes(effort)) {
      flagsPatch.effort = effort as ClaudeCodeFlags["effort"];
    }
    if (design_workflow === "off" || design_workflow === "create-only" || design_workflow === "always") {
      flagsPatch.design_workflow = design_workflow;
    }
    if (typeof agent_teams_optin === "boolean") {
      flagsPatch.agent_teams_optin = agent_teams_optin;
    }
    if (cache_ttl === "5m" || cache_ttl === "1h") {
      flagsPatch.cache_ttl = cache_ttl;
    }
    // Prompt 213: sınıf başına efor — yalnız geçerli değer yazılır, boş metin o sınıfı temizler (saf kural: mergeTierEffort).
    if (tier_effort && typeof tier_effort === "object") {
      flagsPatch.effort_by_tier = mergeTierEffort((await readClaudeCodeFlags()).effort_by_tier, tier_effort);
    }
    // Prompt 219: sınıf başına ultracode anahtarı — yalnız true/false yazılır (saf kural: mergeTierUltracode).
    if (tier_ultracode && typeof tier_ultracode === "object") {
      flagsPatch.ultracode_by_tier = mergeTierUltracode((await readClaudeCodeFlags()).ultracode_by_tier, tier_ultracode);
    }
    if (Object.keys(flagsPatch).length > 0) {
      const { persistClaudeCodeFlags } = await import("./config.js");
      await persistClaudeCodeFlags(flagsPatch);
      // F2: CLI spawn env'i hemen güncelle (yeniden başlatmaya gerek kalmadan).
      if (flagsPatch.cache_ttl) setCacheTtl(flagsPatch.cache_ttl);
    }
    // v15.8: rol başına backend (API/Abonelik) — Modeller sekmesinde modellerle
    // birlikte kaydedilir. Geçerli değerler "api"|"cli"|"auto"; gerisi yok sayılır.
    // v15.12: "auto" = Auto Mode (CLI→API limitte, reset'te CLI'ye dön).
    if (backends) {
      const clean: Partial<AgentBackends> = {};
      for (const role of ["orchestrator", "translator", "main"] as const) {
        const v = backends[role];
        // Geçerli değerler yalnız api/cli/auto (z.ai 2026-07-16'da kaldırıldı; eski UI "zai" yollarsa düşer).
        if (v === "api" || v === "cli" || v === "auto") clean[role] = v;
      }
      if (Object.keys(clean).length > 0) {
        await persistAgentBackends(clean);
      }
    }
    runtime.config = null;
    const ok = await emitConfigStatus(); // runtime.config'i + singleton'ları YENİDEN yükler (restart'sız aktif)
    // Görünür onay (YZLLM 2026-06-10: "kapatıp açmadan da aktif olsun") — kullanıcı değişimin
    // anında geçerli olduğunu görür; bir sonraki iş/faz yeni backend+model+efor ile koşar.
    const fresh = runtime.config as MyclConfig | null;
    if (ok && fresh) {
      const b = fresh.agent_backends;
      const keyless = !hasApiKeys(fresh);
      const label = (v: string | undefined) =>
        v === "cli" ? "Abonelik" : keyless ? "Abonelik (API anahtarı yok)" : v === "auto" ? "Auto" : "API";
      emitChatMessage(
        "system",
        `✅ Ayarlar uygulandı — yeniden başlatma GEREKMEZ. Bir sonraki iş şu ayarla koşar:\n` +
          `• Backend → main: ${label(b?.main)}, translator: ${label(b?.translator)}, orkestratör: ${label(b?.orchestrator)}\n` +
          `• Model → main: ${fresh.selected_models.main}` +
          `${flagsPatch.effort ? ` · efor: ${flagsPatch.effort}` : ""}` +
          // Prompt 219: sınıf ultracode anahtarının kaydedilen hali (yalnız istek bu alanı taşıdıysa).
          `${tier_ultracode && typeof tier_ultracode === "object" ? `\n• Ultracode (abonelik) → ${tierUltracodeSummary(fresh)}` : ""}`,
      );
      // Katalog DIŞI model seçildiyse GERÇEKTEN çağrılabilir mi dene (YZLLM 2026-08-04). Ayar ne olursa
      // olsun KAYDEDİLDİ (kullanıcı ayarı kral) — bu yalnız erken uyarı: model yanlış yazıldıysa kullanıcı
      // ilk faz düşene kadar beklemesin. Doğrulama kararı DEĞİŞTİRMEZ; model yükseltme askq'sindeki
      // "doğrulanmazsa geçme" davranışının tersi, çünkü orada öneren MyCL, burada seçen kullanıcı.
      const unknown = auditConfiguredModels(fresh.selected_models).slice(0, 2);
      for (const u of unknown) {
        const root = runtime.state?.project_root ?? process.cwd();
        const callable = await verifyModelCallable(fresh, u.id, root).catch(() => false);
        emitChatMessage(
          "system",
          callable
            ? `✅ **${u.id}** (${u.role}) MyCL kataloğunda yok ama çağrı denemesi başarılı — olduğu gibi kullanılacak.`
            : `⚠️ **${u.id}** (${u.role}) çağrılamadı (model adı yanlış olabilir). Ayarın DEĞİŞTİRİLMEDİ, olduğu gibi kaydedildi — bu modelle koşan fazlar görünür hatayla düşebilir.`,
        );
      }
    }
  } catch (err) {
    log.error("orchestrator", "save_selected_models failed", err);
    emitError("Ayarlar kaydedilemedi", String(err));
  }
}

// v15.7 (2026-05-25): Feature flags IPC handler.
async function handleSaveFeatures(
  features: Partial<import("./config.js").FeatureFlags>,
): Promise<void> {
  log.info("orchestrator", "save_features", features);
  try {
    await persistFeatures(features);
    // BUG FIX (2026-05-25): runtime.config'i null YAPMA — handleUserMessage
    // null check fail eder → "no active project" hatası. Yerinde reload.
    try {
      runtime.config = await loadConfig();
      applyConfigDerivedSettings(runtime.config); // restart'sız aktif (singleton'ları tazele)
    } catch (err) {
      log.warn("orchestrator", "config reload after save_features failed", err);
      // Eski config kalır; sonraki çağrı yine çalışır.
    }
    // Advisor (YZLLM 2026-07-11): toggle değiştiyse GÖRÜNÜR durum (KATI #4) — açtığı danışman gerçekten aktif mi,
    // değilse NEDEN atlanıyor (claude<2.1.98 / API modu). Sessiz değil.
    if ("advisor_enabled" in features && runtime.config) {
      const msg = advisorStatusMessage(runtime.config);
      if (msg) emitChatMessage("system", msg);
    }
    // Frontend'e güncel feature değerini de geri yolla (toggle confirm).
    try {
      const fresh = await readFeatures();
      emit("features_value", { features: fresh });
    } catch {
      emit("features_value", { features: { playwright_enabled: true } });
    }
  } catch (err) {
    log.error("orchestrator", "save_features failed", err);
    emitError("Özellikler kaydedilemedi", String(err));
  }
}

/**
 * Prompt 233: Faz 8 kod yazarı ayarı (Ayarlar → Özellikler). Kayıttan sonra çalışma anı yapılandırması yeniden yüklenir; yeni
 * değer arayüze geri gönderilir ve sohbette tek satır görünür (hangi yazar seçili).
 */
async function handleSavePhase8Writer(patch: Partial<Phase8WriterConfig>): Promise<void> {
  try {
    const saved = await persistPhase8Writer(patch);
    try {
      runtime.config = await loadConfig();
      applyConfigDerivedSettings(runtime.config);
    } catch (err) {
      log.warn("orchestrator", "config reload after save_phase8_writer failed", err);
    }
    emit("phase8_writer_value", await phase8WriterValue(saved));
    emitChatMessage(
      "system",
      saved.kind === "ollama"
        ? `🖥️ Faz 8 kod yazarı: yerel Ollama modeli${saved.ollama_model ? ` ${saved.ollama_model}` : " (model seçilmedi — Faz 8 uzak yazarla sürer)"} (${saved.ollama_url}).`
        : "🖥️ Faz 8 kod yazarı: uzak model (bugünkü yazar).",
    );
  } catch (err) {
    log.error("orchestrator", "save_phase8_writer failed", err);
    emitError("Faz 8 kod yazarı ayarı kaydedilemedi", String(err));
  }
}

/** Prompt 234: ayar değeri; ısı bekçisinin durumu YALNIZ yerel yazar seçiliyse okunur (değilse süreç denetimi yok). */
async function phase8WriterValue(writer: Phase8WriterConfig): Promise<{ writer: Phase8WriterConfig; heat_guard?: HeatGuardStatus }> {
  return writer.kind === "ollama" ? { writer, heat_guard: await heatGuardStatus() } : { writer };
}

async function handleReadPhase8Writer(): Promise<void> {
  try {
    emit("phase8_writer_value", await phase8WriterValue(await readPhase8Writer()));
  } catch (err) {
    log.warn("orchestrator", "read_phase8_writer failed", err);
    emitError("Faz 8 kod yazarı ayarı okunamadı", String(err));
  }
}

async function handleReadFeatures(): Promise<void> {
  try {
    const features = await readFeatures();
    emit("features_value", { features });
  } catch (err) {
    log.warn("orchestrator", "read_features failed", err);
    emit("features_value", { features: { playwright_enabled: true } });
  }
}

/**
 * Bağlam sadeleştirme doktoru (YZLLM 2026-07-11): enjekte edilen agent bağlamını ÖLÇER + "koddan türetilebilir/tekrar"
 * bölümler için kesim ÖNERİR (NON-DESTRUCTIVE — .mycl/context-trim-report.md + chat özeti; hiçbir dosya silinmez).
 */
async function handleRunContextTrimDoctor(): Promise<void> {
  if (!runtime.config || !runtime.state) {
    emitChatMessage("system", "🩺 Bağlam sadeleştirme: önce bir proje aç.");
    return;
  }
  emitChatMessage("system", "🩺 Bağlam analiz ediliyor (enjekte edilen prompt + yönergeler; kesim ÖNERİSİ, otomatik silme yok)…");
  try {
    const { summary } = await runContextTrimDoctor(runtime.config, runtime.state.project_root);
    emitChatMessage("system", summary);
  } catch (err) {
    log.error("orchestrator", "context-trim doctor failed", err);
    emitError("Bağlam sadeleştirme yapılamadı", String(err));
  }
}

async function handleListModels(
  which: "translator" | "main",
  force: boolean,
): Promise<void> {
  log.info("orchestrator", "list_models request", { which, force });
  try {
    // API key gerek — secrets'tan oku (config tam yüklenemese bile).
    let apiKey: string | undefined;
    if (runtime.config) {
      apiKey = runtime.config.api_keys[which];
    } else {
      const { loadConfig: lc } = await import("./config.js");
      try {
        const cfg = await lc();
        apiKey = cfg.api_keys[which];
      } catch {
        // Config load fail — secrets'i ayrı yoldan deneriz.
        // v15.8 (2026-05-30): Platform-aware path (paths.ts) — eski
        // `${HOME}/.mycl` hardcode'u Windows'ta yanlış olurdu.
        const { globalConfigFile } = await import("./paths.js");
        const secretsPath = globalConfigFile("secrets.json");
        const fs = await import("node:fs/promises");
        // Dosya yoksa (yeni, anahtarsız kurulum) bu bir hata değil "anahtar yok" demektir → aşağıdaki katalog dalı.
        // Burada hata fırlasaydı dış catch boş liste basar, yeni kullanıcı ana modeli seçemez ve hazır olamazdı.
        try {
          const raw = await fs.readFile(secretsPath, "utf-8");
          const parsed = JSON.parse(raw) as { api_keys?: { translator?: string; main?: string } };
          apiKey = parsed.api_keys?.[which];
        } catch {
          apiKey = undefined;
        }
      }
    }
    if (!apiKey) {
      // API anahtarı yok (yalnız abonelik): canlı liste çekilemez → MyCL'in kendi model kataloğu gösterilir.
      // Liste boş kalsaydı yeni kullanıcı ana modeli seçemez, "hazır" duruma hiç geçemezdi.
      log.info("orchestrator", "list_models: api key yok — yerleşik katalog", { which });
      emit("models_list", {
        which,
        models: MODEL_CATALOG.map((m) => ({ id: m.id, display_name: m.label, created_at: "" })),
        fetched_at: Date.now(),
        cached: true,
      });
      return;
    }
    const result = await listModels(apiKey, force);
    emit("models_list", {
      which,
      models: result.models,
      fetched_at: result.fetched_at,
      cached: result.cached,
    });
  } catch (err) {
    // v15.14: NON-kritik — dropdown boş kalabilir; yapılandırılmış modeller çalışır. Kırmızı banner YOK
    // (timeout+retry zaten models.ts'te). Settings'ten "Modelleri Yenile" ile yeniden denenebilir.
    log.warn("orchestrator", "list_models failed (non-fatal, dropdown boş kalabilir)", err);
    // Terminal sinyal: başarısızlıkta da frontend loading'i temizle (stuck "yükleniyor" önle).
    emit("models_list", { which, models: [], fetched_at: Date.now(), cached: false });
  }
}

async function handleReadSelectedModels(): Promise<void> {
  try {
    const sel = await readSelectedModels();
    // v15.8 (2026-05-30): Efor da gönderilir — Settings Modeller sekmesindeki
    // efor seçici mevcut değeri göstersin.
    const flags = await readClaudeCodeFlags();
    // v15.8: rol-backend'leri (API/Abonelik) — Modeller sekmesindeki seçiciler
    // mevcut değeri göstersin (migration uygulanmış halde).
    const backends = await readAgentBackends();
    emit("selected_models", {
      // Prompt 214: çevirmen alanı kayıtlı değer değil, çalışma anındaki model (dengeli sınıf); çevirmen panelinin model etiketi
      // dosyada kalan eski değeri (çoğu dosyada `claude-haiku-4-5`) göstermesin. Kaydetmedeki sabit yazımının yerine geçer.
      selected: sel ? { ...sel, translator: selectModelForTask("translation", sel.model_tiers).modelId } : null,
      effort: flags.effort ?? "max",
      // Prompt 213: sınıf başına efor (yalnız seçili sınıflar) — Ayarlar'daki sınıf efor kutuları için.
      tier_effort: flags.effort_by_tier ?? {},
      // Prompt 219: sınıf başına ultracode anahtarı (yalnız açık sınıflar) — Ayarlar'daki sınıf ultracode kutuları için.
      tier_ultracode: flags.ultracode_by_tier ?? {},
      backends,
      // v15.13: auto-model katmanları + tasarım fan-out flag'leri — Settings seçicileri için.
      model_tiers: sel?.model_tiers,
      plan_model: sel?.plan_model,
      design_workflow: flags.design_workflow ?? "off",
      agent_teams_optin: flags.agent_teams_optin ?? false,
      cache_ttl: flags.cache_ttl ?? "5m",
    });
  } catch (err) {
    log.error("orchestrator", "read_selected_models failed", err);
    emitError("Seçili modeller okunamadı", String(err));
  }
}

/**
 * ▶ Çalıştır butonu gibi deterministic UI eylemleri için intent classifier
 * bypass — `text` zaten "projeyi çalıştır" niyetiyle gönderilmiş, command
 * handler stack tespiti + chain runner ile doğru komutu türetir. LLM çağrısı
 * yok, ~1-2sn + token tasarrufu.
 */
async function handleCommandDirect(
  text: string,
  intentKind: "run" | "test" | "build" | "install" | "lint",
  opts: { silent?: boolean } = {},
): Promise<void> {
  log.info("orchestrator", "command_direct", {
    text_len: text.length,
    intent_kind: intentKind,
    silent: opts.silent ?? false,
  });
  if (!runtime.state || !runtime.config) {
    emitError("Aktif proje yok", null);
    return;
  }
  // History persistence: user mesajını yaz (frontend setMainState ile UI'ya optimistic eklenmiştir).
  // silent=iç yönlendirme → kullanıcı bunu YAZMADI (sahte "role:user" mesajı geçmişe yazma).
  if (runtime.state.project_root && !opts.silent) {
    appendHistory(runtime.state.project_root, {
      ts: Date.now(),
      kind: "chat_message",
      data: { role: "user", text },
    }).catch((err) =>
      log.warn("orchestrator", "command_direct history fail", err),
    );
  }
  // YZLLM 2026-06-12: busy iken DÜŞÜRME (eski "komut bekletildi" + return = kayıp). command_direct
  // paralel-değil (shared pipeline'a dokunur) → kuyruğa al; faz/orkestratör boşa çıkınca sırayla işlenir.
  // submit() boşsa hemen çalıştırır (gövdeyi await eder), meşgulse sıraya alıp görünür bilgilendirir.
  await commandDirectQueue.submit({ text, intentKind, silent: opts.silent });
}

/**
 * command_direct'in ASIL gövdesi — kuyruk kilidi altında çalışır (tek seferde bir tane). history
 * kaydı + meşguliyet kontrolü handleCommandDirect/kuyruktadır; burada yalnız precondition + komut.
 */
async function runCommandDirectBody(
  text: string,
  intentKind: "run" | "test" | "build" | "install" | "lint",
): Promise<void> {
  if (!runtime.state || !runtime.config) {
    emitError("Aktif proje yok", null);
    return;
  }
  // Phase 0 D2_WAITING'de yeni komut başlatma — askq cevabı bekleniyor;
  // pipeline branch'lerine ayrılmasın.
  if (runtime.state.pending_diagnostic?.phase === "D2_WAITING") {
    emitChatMessage(
      "system",
      "🛑 Debug akışı askq cevabı bekliyor. Önce bir çözüm seç (veya Vazgeç).",
    );
    return;
  }
  // Inline intent — classifier'ın üretirdiği ile aynı şekil; reasoning kullanıcı
  // bilgilendirmesi için. v15.7 (2026-05-27): intent_kind UI'dan geliyor;
  // orchestrator metni regex'le yorumlamıyor.
  await handleCommandIntent(runtime.state, runtime.config, text, {
    kind: "command",
    reasoning: "direct button click (classifier bypass)",
    intent_kind: intentKind,
  });
}

// v15.7 (2026-05-27): classifyFixPlan + FixPlanKind kaldırıldı. Eski regex
// classifier semantic karar veriyordu (kullanıcı kuralı: "regex güvenilir
// değil"). Yerini D1 ana ajanın `plan_kind` tool field'ı aldı — plan'ı yazan
// agent kendisi sınıflandırır. Bkz [phase-0.ts](./phase-0.ts) FixPlanKind.

// Re-entrancy guard (kod-analiz 2026-06-07): app.ts `rl.on("line")` dispatch'i AWAIT etmiyordu →
// kullanıcı faz koşarken ikinci mesaj yazınca İKİ handleUserMessage aynı runtime.state/runtime.controller'ı
// eşzamanlı okuyup yazabiliyordu (faz-regresyonu/kilitlenme hissinin yapısal kaynaklarından). handleUserMessage
// tüm fazı await ettiğinden bayrak işlem boyunca tutulur; abort_phase AYRI handler olduğu için bloklanmaz
// (durdurma çalışmaya devam eder). Sessiz reddetme değil — görünür "işleniyor" mesajı.
let _handlingUserMessage = false;
// 2026-06-10 (YZLLM: "beni dinlemedi" — logda: faz çalışırken "Faz 10'dan devam et" dedi, MyCL iki kez
// "önce mevcut faza cevap ver" deyip reddetti). DOĞRU davranış: kullanıcının AÇIK yönlendirmesi çalışan
// fazı EZER → çalışanı durdur (abort), yeni isteği lock boşalınca işle. Reddetme YOK.
let _pendingRedirect: string | null = null;
let _userInitiatedAbort = false;

// YZLLM 2026-06-12: pipeline-derinlik sayacı. advanceToNextPhase fazlar arasında kısa süre controller=null
// bırakır (await appendCost gibi) + failPhase içinden ÖZYİNELEMELİ çağrılır → basit boolean drain'i fazlar
// arasına sızdırır. Sayaç: girişte ++, çıkışta (her return/break/throw) --; >0 ise pipeline koşuyor sayılır.
let _pipelineDepth = 0;

// TEK AKIŞ KURALI (2026-11-28, prompt 26; koşu 31 ve 38). Açılıştaki kendiliğinden sürdürme (ve kesinti sonrası
// devam) `_handlingUserMessage` kilidinin DIŞINDA koşar; o sırada gelen kullanıcı iletisi kilide takılmaz ve
// `resume_pipeline` ile İKİNCİ bir boru hattı başlatıyordu. Meşguliyet sayacı tek başına yetmez: akışın KENDİ
// iç içe çağrıları (failPhase → advanceToNextPhase, risk düzeltmesi, Faz 0 yönlendirmesi) da sayaç > 0 iken
// gelir ve meşrudur. Ayrım: en dış `advanceToNextPhase` bir akış işareti üretir ve gövdeyi o işaretle koşar
// (AsyncLocalStorage — await zincirince taşınır). İşareti taşımayan bir çağrı, akış sürerken DIŞARIDAN gelmiştir.
const _flowChain = new AsyncLocalStorage<symbol>();
let _activeFlow: symbol | null = null;

/** Şu an BAŞKA bir akış mı sürüyor (çağıran o akışın kendi zincirinde değil)? Denetleyici de sayılır: açılıştaki
 *  Faz 1 sürdürmesi `advanceToNextPhase` dışında koşar (`restartPhase1WithIntent`). */
function flowRunningElsewhere(): boolean {
  return isForeignFlowEntry({
    depth: _pipelineDepth,
    controllerBusy: runtime.controller !== null,
    store: _flowChain.getStore(),
    active: _activeFlow,
  });
}

/**
 * "Bu projede henüz hiçbir iş başlamadı" ölçütünün girdilerini topla (2026-11-28, koşu 20 ve 43) ve TEK saf
 * işlevle (`noWorkStarted`) karar ver. Orkestratörün durum satırı (bağlam kurucusu, kayıtlı yoklayıcı) ve
 * `chat` emniyet ağı (executeAgentDecision) bu işlevi kullanır. Okuma hatası kuşkuda "iş var" sayılır.
 */
async function projectHasNoWorkStarted(state: State): Promise<boolean> {
  let auditHasPhaseCompletion = true;
  try {
    const audit = await readAuditLogTail(state.project_root, 500);
    auditHasPhaseCompletion = audit.some((e) => /^phase-\d+-complete$/.test(e.event));
  } catch {
    /* kuşkuda iş var */
  }
  let queueActive = true;
  try {
    const tasks = await readTasks(state.project_root);
    queueActive =
      runtime.currentTaskId !== null ||
      runtime.currentBatch !== null ||
      tasks.some((t) => taskStatus(t) === "pending" || taskStatus(t) === "running");
  } catch {
    /* kuşkuda iş var */
  }
  // Proje işinden bağımsız açık soru park sayılmaz: açılışta sorulan korumalı model yükseltme sorusu
  // (prompt 35). Öbür açılış sorusu — entegrasyon kopyası "devam / sıfırdan" — açılışın kendisini askıya alır,
  // proje henüz yüklenmemiştir → bilerek park sayılır (o sırada iş başlatılmaz).
  const openQuestion =
    openWorkAskqPresent() ||
    runtime.pendingPhaseRun !== null ||
    runtime.pendingAgentDecision !== null ||
    runtime.pendingMemoryProposal !== null ||
    runtime.pendingPhaseScope !== null ||
    runtime.pendingErrorAnalysis !== null ||
    runtime.findingQueue !== null ||
    runtime.pendingDast !== null ||
    runtime.pendingFullTest !== null ||
    runtime.pendingMaintenance !== null ||
    runtime.pendingPlan !== null ||
    runtime.pendingPlanEdit !== null ||
    runtime.pendingAnswerReuse !== null;
  return noWorkStarted({
    intentSummary: state.intent_summary,
    specApproved: state.spec_approved === true,
    currentPhase: state.current_phase ?? 0,
    iterationCount: state.iteration_count ?? 1,
    auditHasPhaseCompletion,
    queueActive,
    parked:
      openQuestion ||
      state.pending_ui_review === true ||
      Boolean(state.pending_ui_tweak) ||
      state.pending_diagnostic != null ||
      state.pending_realapp_verify != null,
    flowOpen:
      _pipelineDepth > 0 ||
      runtime.controller !== null ||
      _activeFlow !== null ||
      runtime.fullTestAbort !== null,
    // NOT: runtime.lastPhase1Intent BİLEREK yok — hiçbir yerde sıfırlanmaz (oturum boyu dolu kalır, başka proje
    // açılınca da); süren Faz 1 zaten denetleyici/derinlik/akış işaretiyle görünür.
  });
}
registerWorkStartProbe(projectHasNoWorkStarted);
// chat emniyet ağı çevirdiyse ve iş bölücü iletide iş bulamazsa driveWorkQueue'nun yazacağı not (tek atış;
// executeAgentDecision her girişte sıfırlar, driveWorkQueue tüketir).
let _noTaskNotice: string | null = null;

// Faz SINIRINDA yönlendirme (2026-11-28, inceleme bulgusu): akış sürüyor ama durdurulacak denetleyici yok
// (Faz 10-17 mekanik fazları denetleyici kaydetmez; iki faz arası) → istenen faz reddedilmez, akış döngüsü bir
// sonraki faz sınırında oraya geçer (prompt 22'nin "durdur ve oradan devam"ının denetleyicisiz hâli). Akış oraya
// varmadan biterse ya da park ederse advanceToNextPhase'in finally'si GÖRÜNÜR düşürür (sessiz düşüş yok).
let _boundaryRedirect: PhaseId | null = null;
// Kuyruk Faz 6 parkında beklerken bildirimin bir kez yazılması için (park anahtarı: proje + iterasyon başlangıcı).
let _uiReviewQueueNotice: string | null = null;

/**
 * Faz sınırında bekleyen yönlendirmeyi uygula (akışın KENDİ zincirinden çağrılır → tek akış kuralına takılmaz).
 * Hedef başlayamayacaksa (gereken spec yok) çalışan akış BİTİRİLMEZ: görünür söylenir, akış sürer (false).
 * Uygulandıysa true → çağıran döngü biter (hedef fazdan iç içe akış sürdü).
 */
/** Düzeltme dönüşü işaretini (prompt 46) temizle — yoksa no-op (kayıt yazılmaz). */
async function clearFixReturn(): Promise<void> {
  if (!runtime.state?.fix_return) return;
  runtime.state = { ...runtime.state, fix_return: undefined, updated_at: Date.now() };
  await saveState(runtime.state);
}

async function takeBoundaryRedirect(): Promise<boolean> {
  const target = _boundaryRedirect;
  if (target === null) return false;
  _boundaryRedirect = null;
  // Prompt 256: sırası gelmemiş faza sınırda da geçilmez; akış zaten kapanmamış ilk fazdan sürüyor (ileti ve kayıt kapıdan).
  // Prompt 257: akış sürerken gelen ileri istek izinli yolun iki işini korur; faz sırası gelince koşar.
  if (!phaseEntryDecision({ kind: "start", phase: target }, runtime.state?.closed_through).ok) {
    phaseOrderGate({ kind: "start", phase: target }, "boundary-redirect");
    await keepForwardPhaseRequest(target);
    return false;
  }
  if (await phaseMissingRequiredSpec(target)) {
    if (runtime.state) emitChatMessage("system", `ℹ️ Faz ${target}'e geçemedim, akış sürüyor. ${specRequiredMessage(target, runtime.state)}`);
    return false;
  }
  emitChatMessage("system", `⏭ İstediğin gibi Faz ${target}'e geçiyorum.`);
  await handleRunPhase(target, "advance");
  return true;
}

/** Sürmekte olan akışın fazı (iletide söylenir): önce çalışan denetleyicinin fazı, yoksa durumun fazı. */
function runningFlowPhase(): number | null {
  return controllerPhase(runtime.controller) ?? runtime.state?.current_phase ?? null;
}

/**
 * Akış sürerken açıkça istenen bir fazı ele al: boru hattı döngüsü varsa faz sınırında oraya geçilir; yalnız
 * akış dışı bir denetleyici sürüyorsa (açılıştaki Faz 1) istek adıyla reddedilir. Döngü yoksa sınır da yoktur.
 */
function deferPhaseRequestToBoundary(phaseId: PhaseId): void {
  if (_pipelineDepth === 0) {
    if (_userRedirectPending === phaseId) _userRedirectPending = null; // asılı kalıp kuyruğu kilitlemesin
    emitChatMessage("system", flowAlreadyRunningMessage(runningFlowPhase(), `Faz ${phaseId}'i çalıştır`));
    return;
  }
  if (_boundaryRedirect !== null && _boundaryRedirect !== phaseId) {
    emitChatMessage("system", `ℹ️ Faz ${_boundaryRedirect}'e geçiş isteğinin yerine bu sonuncusunu (Faz ${phaseId}) uygulayacağım.`);
  }
  _boundaryRedirect = phaseId;
  const where = runningFlowPhase();
  emitChatMessage(
    "system",
    `⏭ ${typeof where === "number" ? `Faz ${where}` : "Akış"} sürüyor ve durdurulabilecek bir ajan yok; bu adım bitince ` +
      `**Faz ${phaseId}'e geçeceğim** (ikinci bir akış başlatmıyorum).`,
  );
}

// Paralel-OLMAYAN işler (▶ Çalıştır/build/test/lint = command_direct) için FIFO kuyruk. Busy iken DÜŞÜRMEK
// yerine sıraya alır; faz/orkestratör/pipeline boşa çıkınca sırayla işler. Paralel-güvenli işler (quality
// audit, DAST, read-only sorgular) bu kuyruğa girmez — onlar zaten serbest koşar.
const commandDirectQueue = new SerialWorkQueue<{
  text: string;
  intentKind: "run" | "test" | "build" | "install" | "lint";
  /** İç yönlendirme (ör. foreign-run redirect) → kuyruğa alma/kuyruktan alma mesajlarını BASTIR (kullanıcı zaten
   *  net bir "çalıştırıyorum" mesajı gördü; "kuyruğa alındı — çalışan iş bitince" ONU YALANLAR). */
  silent?: boolean;
}>({
  isExternallyBusy: () =>
    runtime.controller !== null || _handlingUserMessage || _pipelineDepth > 0,
  exec: ({ text, intentKind }) => runCommandDirectBody(text, intentKind),
  onEnqueue: (item, position) => {
    if (item.silent) return;
    emitChatMessage(
      "system",
      `🧾 İş kuyruğa alındı (sıra ${position}) — çalışan iş bitince işlenecek.`,
    );
  },
  onResume: (item, remaining) => {
    if (item.silent) return;
    emitChatMessage(
      "system",
      `▶️ Kuyruktan alındı, işleniyor: "${item.text.slice(0, 40)}"${remaining > 0 ? ` (kalan ${remaining})` : ""}.`,
    );
  },
});

/** Çalışan fazı/işi kullanıcı yönlendirmesi nedeniyle durdurmak için (failPhase analizini atlatır). */
function isUserInitiatedAbort(): boolean {
  return _userInitiatedAbort;
}
function clearUserInitiatedAbort(): void {
  _userInitiatedAbort = false;
  _userAbortPhase = null;
  _userAbortController = null;
}
/**
 * Durdurmanın hedeflediği faz (2026-11-28, koşu 32): bayrak yalnız BU fazın düşüşünde "sen yönlendirdin" sayılır
 * (`decideUserAbortOnFail`); bu faz normal biterse bayraklar atılır (`recordPhaseComplete`). null = çalışan iş bir faz
 * denetleyicisi değil (ör. Faz 0) → eski davranış.
 */
let _userAbortPhase: PhaseId | null = null;
function controllerPhase(c: AnyPhaseController | null): PhaseId | null {
  if (c instanceof Phase1Controller) return 1 as PhaseId;
  if (c instanceof Phase2Controller) return 2 as PhaseId;
  if (c instanceof Phase3Controller) return 3 as PhaseId;
  if (c instanceof Phase4Controller) return 4 as PhaseId;
  if (c instanceof Phase5Controller) return 5 as PhaseId;
  if (c instanceof Phase6Controller) return 6 as PhaseId;
  if (c instanceof Phase7Controller) return 7 as PhaseId;
  if (c instanceof Phase8Controller) return 8 as PhaseId;
  if (c instanceof Phase9Controller) return 9 as PhaseId;
  return null;
}
/** Durdurmanın hedeflediği denetleyici örneği (yeni denetleyici başlarken tüketilmemiş durdurmayı atmak için). */
let _userAbortController: AnyPhaseController | null = null;
/** Kullanıcı durdurmasını kur: bayrak + çalışan fazın kimliği (çağıran ardından `abort()` çağırır). */
function markUserInitiatedAbort(): void {
  _userInitiatedAbort = true;
  _userAbortPhase = controllerPhase(runtime.controller);
  _userAbortController = runtime.controller;
}
/** Ayarlayıcıdan: başka bir denetleyici başlıyor ve durdurma hâlâ kurulu → durdurulan iş bitti, durdurma tutmadı. */
function dropUserAbortIfControllerEnded(next: AnyPhaseController): void {
  if (!_userInitiatedAbort || _userAbortController === null || _userAbortController === next) return;
  const what = _userAbortPhase !== null ? `Faz ${_userAbortPhase} işi` : "Durdurulan iş";
  log.info("orchestrator", "tüketilmemiş kullanıcı durdurması atıldı (yeni denetleyici başlıyor)", { phase: _userAbortPhase });
  dropStaleUserAbort(`${what} durdurma isteğinden sonra düşmeden bitti`);
}

// SORU MODU oturum geçmişi (YZLLM 2026-06-19): orkestratör soru modunda turlar arası bağlamı
// KAYBEDİYORDU (her tur yalnız o anki soru geçiyordu → follow-up'a alakasız cevap). Çözüm: oturum-içi
// geçmiş tut → her tura ekle. Mod AÇILIP/KAPANINCA (set_question_mode) TEMİZLENİR → "kapatınca tamamen
// silinir". In-memory (per-window orkestratör süreci); süreç restart'ında da sıfırlanır (zaten silinmeli).
interface QmTurn {
  role: "user" | "assistant";
  text: string;
}
let questionModeHistory: QmTurn[] = [];
const QM_HISTORY_MAX_MSGS = 16; // son 8 soru-cevap (16 mesaj) — bağlam için yeter, prompt şişmesin
const QM_MSG_MAX_CHARS = 1500;

/** SAF-ish: oturum geçmişini prompt bağlam bloğuna çevir (boşsa ""). */
function formatQuestionModeHistory(): string {
  if (questionModeHistory.length === 0) return "";
  const lines = questionModeHistory.map(
    (t) => `${t.role === "user" ? "Kullanıcı" : "Sen"}: ${t.text.slice(0, QM_MSG_MAX_CHARS)}`,
  );
  return (
    `[Bu soru-modu oturumundaki ÖNCEKİ konuşma — bağlam için; follow-up sorulara (ör. "nereye yazdın?", ` +
    `"onu listele") BUNA göre cevap ver]\n${lines.join("\n")}\n---\n`
  );
}

/**
 * SORU MODU (YZLLM 2026-06-16): salt-okunur danışma. Kullanıcı bir İŞ değil, geçmiş
 * çalışmadan DERS/bilgi sorar; orkestratör-ajan `devs/` (iter-spec/page-spec) + `.mycl` +
 * kodu OKUYUP Türkçe cevaplar. Faz/iş/pipeline KESİNLİKLE tetiklenmez — executeAgentDecision
 * ÇAĞRILMAZ (LLM ne karar verirse versin yalnız message_to_user basılır). Çevirmen/main yok
 * (orkestratör zaten Türkçe). API/CLI/Auto pariteli (respondAsOrchestrator seam). Fail-soft.
 * v15.x (2026-06-19): oturum geçmişi (questionModeHistory) bağlam olarak eklenir + cevap geçmişe yazılır.
 */
async function handleAskQuestion(text: string): Promise<void> {
  if (!runtime.state || !runtime.config) {
    emitError("Aktif proje yok", null);
    return;
  }
  const q = text.trim();
  if (!q) return;
  try {
    emitPhaseRunning("🔎 Soru cevaplanıyor (salt okunur danışma)…");
    // Oturum geçmişini bağlam olarak ekle (follow-up'lar bağlansın) — yoksa düz soru.
    const historyBlock = formatQuestionModeHistory();
    const promptText = historyBlock ? `${historyBlock}Şimdiki soru: ${q}` : q;
    const decision = await respondAsOrchestrator(runtime.config, runtime.state, promptText, {
      questionMode: true,
    });
    const answer =
      decision.message_to_user?.trim() ||
      decision.reason?.trim() ||
      "Bu soruya verecek bir cevabım yok (ilgili veriyi bulamadım).";
    emitChatMessage("assistant", answer, { modelRole: "orchestrator" });
    // Oturum geçmişine yaz (ham soru + cevap) + cap (en yeniler kalır).
    questionModeHistory.push({ role: "user", text: q }, { role: "assistant", text: answer });
    if (questionModeHistory.length > QM_HISTORY_MAX_MSGS) {
      questionModeHistory = questionModeHistory.slice(-QM_HISTORY_MAX_MSGS);
    }
    // executeAgentDecision ÇAĞRILMAZ → faz/iş/pipeline kesinlikle tetiklenmez (salt-okunur Q&A).
  } catch (err) {
    log.warn("orchestrator", "soru modu cevabı başarısız", err);
    emitChatMessage("system", "⚠️ Soru cevaplanamadı (orkestratör hatası) — tekrar dener misin?");
  } finally {
    emitPhaseIdle();
  }
}

/**
 * YZLLM 2026-06-26 (req 4): Orkestra panelinin altındaki composer "iş" değil, işin NASIL yapılacağına dair KALICI
 * YÖNERGE verir (örn. "projelerde her zaman versiyonlama yapalım"). Orkestratör değerlendirir: itirazı varsa söyler
 * (kaydetmez), yoksa benimser → ~/.mycl/directives.md'ye ekler → sonraki TÜM orkestratör prompt'larına enjekte edilir
 * (context-builder) → çapraz-proje uygulanır. Salt-okunur değerlendirme (questionMode) → pipeline/faz TETİKLENMEZ.
 */
async function handleOrchestratorDirective(text: string): Promise<void> {
  if (!runtime.state || !runtime.config) {
    emitError("Aktif proje yok", null);
    return;
  }
  const d = text.trim();
  if (!d) return;
  // Mahkeme M2/M3: faz banner'ı/askq AKTİFSE göstergeye DOKUNMA — çalışan fazı sahte-IDLE göstermesin / parked
  // askq'nin "yanıtını bekliyorum" sessizliğini bozmasın. Boşken spinner feedback'i ver, doluyken sessiz değerlendir.
  const useBanner = !isPhaseIndicatorActive();
  // YZLLM 2026-06-27: yönerge konuşması ANA CHAT'E DEĞİL orkestratör paneline gider (emitDirectiveReply).
  // Önce kullanıcının yönergesini panele yankıla → panelde gerçek bir konuşma görünsün ("o konuştuklarımız").
  emitDirectiveReply("user", d);
  try {
    if (useBanner) emitPhaseRunning("🧭 Kalıcı yönerge değerlendiriliyor (orkestratör)…");
    const decision = await respondAsOrchestrator(runtime.config, runtime.state, buildDirectiveEvalPrompt(d), {
      questionMode: true, // salt-okunur değerlendirme → executeAgentDecision çağrılmaz, faz/iş tetiklenmez
    });
    // Mahkeme #4: KARAR işaretçisi message_to_user'da değil reason'da olabilir → ikisini birleştir (fail-closed korunur).
    const raw = [decision.message_to_user, decision.reason].filter(Boolean).join("\n").trim();
    const { verdict, message } = parseDirectiveVerdict(raw);
    if (verdict === "adopt") {
      const added = await appendUserDirective(d);
      emitDirectiveReply(
        "assistant",
        added
          ? `✅ Yönergeyi benimsedim${message ? ` — ${message}` : ""}\n\nBundan sonra tüm işlerde buna uyacağım (kalıcı kaydettim).`
          : `✅ Bu yönerge zaten kayıtlı${message ? ` — ${message}` : ""}\n\nUygulamaya devam ediyorum (tekrar eklemedim).`,
      );
    } else if (verdict === "object") {
      emitDirectiveReply(
        "assistant",
        `⚠️ Bu yönergeye itirazım var: ${message || "uygulanması sakıncalı."}\n\nBu yüzden kalıcı olarak kaydetmedim — yine de uygulamamı istersen söyle.`,
      );
    } else {
      // İşaretçi parse edilemedi → fail-closed: kaydetme, dürüst söyle (sessiz yanlış-kayıt YOK).
      emitDirectiveReply(
        "assistant",
        `Yönergeyi net bir karara bağlayamadım${message ? `:\n\n${message}` : ""}\n\nDaha açık yazarsan kalıcı yönerge olarak değerlendiririm (henüz kaydetmedim).`,
      );
    }
  } catch (err) {
    log.warn("orchestrator", "kalıcı yönerge değerlendirilemedi", err);
    emitDirectiveReply("system", "⚠️ Yönerge değerlendirilemedi (orkestratör hatası) — tekrar dener misin?");
  } finally {
    if (useBanner) emitPhaseIdle();
  }
}

async function handleUserMessage(text: string, opts?: { keepRunning?: boolean }): Promise<void> {
  if (_handlingUserMessage) {
    // REDDETME (eski "beni dinlemedi" hatası): kullanıcı çalışan iş varken yeni bir şey yazdıysa,
    // bu açık bir yönlendirmedir → çalışanı DURDUR + bu mesajı sıraya al; lock boşalınca işlenir.
    //
    // SESSİZ EZME YOK (2026-09-17, canlı kanıt: cüzdan koşusu). Bu yuva TEK ve koşulsuz üzerine
    // yazılıyordu: kullanıcı ilk mesajında "biter bitmez bu isteğini işleyeceğim" sözünü aldı, üç
    // dakika sonra ikinci mesajı ilkini HABER VERİLMEDEN ezdi ve verilen söz tutulmadı. Yuva tek
    // kalıyor (sözleşme: en son söz geçerli) ama ezme artık GÖRÜNÜR — kullanıcı hangi isteğinin
    // düştüğünü bilir (KATI #4: sessiz düşüş yok).
    if (_pendingRedirect !== null && _pendingRedirect !== text) {
      emitChatMessage(
        "system",
        `ℹ️ Bekleyen önceki isteğin yerine bu sonuncusunu işleyeceğim. Düşen istek: "${_pendingRedirect.slice(0, 80)}${_pendingRedirect.length > 80 ? "…" : ""}" — hâlâ geçerliyse tekrar yaz.`,
      );
    }
    _pendingRedirect = text;
    if (opts?.keepRunning === true && runtime.controller !== null) {
      // Prompt 196, kural 14 (e): Kayıtlar görünümünden gönderilen fikir koşan işi kendiliğinden durdurmaz; aynı bekleme
      // yuvasında iş bitince sıradan kullanıcı iletisi olarak işlenir.
      emitChatMessage("system", "⏳ Çalışan işi durdurmadım; fikrini o iş bitince işleyeceğim.");
    } else if (
      runtime.controller &&
      "abort" in runtime.controller &&
      typeof runtime.controller.abort === "function"
    ) {
      markUserInitiatedAbort();
      runtime.controller.abort();
      emitChatMessage(
        "system",
        "⏹ Çalışan işi durduruyorum — sen yönlendirdin, isteğini işleyeceğim.",
      );
    } else {
      emitChatMessage("system", "⏳ Önceki mesaj işleniyor — biter bitmez bu isteğini işleyeceğim.");
    }
    return;
  }
  _handlingUserMessage = true;
  try {
    await handleUserMessageInner(text);
  } finally {
    _handlingUserMessage = false;
  }
  // Lock boşaldı — kullanıcı çalışan fazı durdurup yönlendirdiyse, o yönlendirmeyi ŞİMDİ işle.
  if (_pendingRedirect !== null) {
    const next = _pendingRedirect;
    _pendingRedirect = null;
    clearUserInitiatedAbort();
    await handleUserMessage(next);
  }
  // İş kuyruğu: bu turda bir kuyruk işi bittiyse/yarıda kaldıysa orphan uzlaştır +
  // bekleyen auto işleri seri işle (kilit boş → reconcile çalışır). Pipeline hâlâ
  // koşuyor/parklıysa reconcile guard'ı no-op → kendi finally'sinde tetiklenir.
  await reconcileAndDrainTasks();
  // Bu tur pipeline tetiklemediyse (sohbet/karar) sistem şimdi boşta — bekleyen command_direct varsa işle.
  // Pipeline tetiklediyse advanceToNextPhase senkron olarak _pipelineDepth'i artırmıştır → drain no-op,
  // pipeline bitince kendi finally'sinde boşaltılır.
  void commandDirectQueue.drain();
}
/**
 * 🗺️ Plan Modu mesaj işleyici (2026-07-16): metni (veya revizyon geri bildirimini) plana çevir,
 * sohbete yaz, korumalı onay askq'ı aç. Plan üretilemezse GÖRÜNÜR hata — hiçbir şey kuyruğa girmez
 * (sessiz tek-iş fallback'i YOK; plan modu açık bir moddur, KATI #4).
 */
async function handlePlanModeMessage(text: string, revisePrevious?: PlanProposal): Promise<void> {
  if (!runtime.state || !runtime.config) return;
  runtime.pendingPlanEdit = null; // revizyon geri bildirimi tüketildi (tek kullanımlık)
  emitPhaseRunning("🗺️ Plan hazırlanıyor", revisePrevious ? "revizyon" : "yeni plan");
  let plan: PlanProposal | null = null;
  try {
    plan = await generatePlan(
      runtime.config,
      runtime.state.project_root,
      text,
      revisePrevious ? { previous: revisePrevious, feedback: text } : undefined,
    );
  } finally {
    emitPhaseIdle();
  }
  if (!plan) {
    emitChatMessage(
      "error",
      "🗺️ Plan üretilemedi (planlayıcı hatası). Hedefi tekrar yaz; sorun sürerse plan modunu kapatıp normal akışı kullanabilirsin. Hiçbir iş kuyruğa eklenmedi.",
    );
    return;
  }
  const askqId = `plan_approve_${randomUUID()}`;
  runtime.pendingPlan = { askqId, plan };
  emitChatMessage("assistant", formatPlanTR(plan), { modelRole: "orchestrator" });
  await appendAuditModule(runtime.state.project_root, {
    ts: Date.now(),
    phase: runtime.state.current_phase,
    event: "plan-proposed",
    caller: "mycl-orchestrator",
    detail: `steps=${plan.steps.length}`,
  }).catch(() => {});
  emitAskq({
    id: askqId,
    question: "Plan bu — nasıl ilerleyelim?",
    options: ["✅ Planı onayla", "✏️ Düzenle", "Vazgeç"],
    allow_other: false,
    multi_select: false,
  });
}

async function handleUserMessageInner(text: string): Promise<void> {
  log.info("orchestrator", "user_message", { text_len: text.length });
  if (!runtime.state || !runtime.config) {
    emitError("Aktif proje yok", null);
    return;
  }
  // İzolasyon bayrağını temizle (YZLLM 2026-06-15): yeni kullanıcı turu kuyruk-işi DEĞİL
  // (orkestratör kararı konuşma geçmişini görmeli). runDevelopIteration kuyruk-işine girince
  // yeniden true yapar. Önceki kuyruk-işinden kalan bayat true'yu sızdırma.
  runtime.state = { ...runtime.state, iteration_isolated: false };
  // Yeni kullanıcı turu = yeni düzeltme-dizisi → eski rollback noktasını at (önceki turun bayat snapshot'ı
  // bu turun bir hatasında yanlışlıkla restore edilmesin). Tur içi snapshot'lar kendi rollback'ini arm eder.
  disarmRollback();
  // Bayat otomatik-faz-geçişi de iptal — kullanıcı yeni bir şey söylüyor, eski yönlendirme geçersiz.
  _resumePhaseAfterAbort = null;
  // GÜVENLİK (mahkeme, YZLLM 2026-07-03): yeni kullanıcı turu → yarım kalmış bulgu-kuyruğunu at. Yoksa terk
  // edilmiş bir kuyruk (awaitingRerun=true) sonraki iterasyonun Faz 13 varışında intercept'e takılıp GERÇEK
  // güvenlik gate'ini sessizce bypass edebilir (KATI #4). Fix-march'lar buradan GEÇMEZ (executeDispatchedIntent/
  // advanceToNextPhase iç yol) → aktif teker-teker akışı bozulmaz; yalnız kullanıcı-başlatan yeni tur temizler.
  runtime.findingQueue = null;
  // History persistence: user mesajını yaz. Frontend setMainState ile UI'a
  // ekledi ama backend echo etmiyordu → tarihte yer almıyordu. Açılışta
  // history_chunk'tan gelmediği için kaybolmuş gibi görünüyordu (kullanıcı
  // raporu 2026-05-20).
  if (runtime.state.project_root) {
    appendHistory(runtime.state.project_root, {
      ts: Date.now(),
      kind: "chat_message",
      data: { role: "user", text },
    }).catch((err) => log.warn("orchestrator", "user msg history fail", err));
  }
  // v15.7 (2026-05-26): Askq açıkken composer mesajına izin ver — bu mesaj
  // askq cevabı DEĞİL, genel bir cevap/eleştri/soru. Orkestratör ajan
  // anlamaya çalışır; aktif askq context'ine eklenir (context-builder).
  // Askq UI açık kalır; kullanıcı isterse askq'dan da cevap verebilir.
  // Kullanıcı kuralı: "Composer'dan bişeyler yazılırsa, o soru için değil,
  // daha genel kapsamda bi cevap ya da eleştri yapılıyor demektir."

  // 🗺️ PLAN MODU (2026-07-16): mod AÇIKKEN kullanıcı mesajı normal orkestratör kararına
  // GİTMEZ — planlayıcı çalışır, plan + korumalı onay askq'ı sunulur. Bekleyen plan
  // revizyonu varsa bu mesaj GERİ BİLDİRİMDİR (plan yeniden üretilir). Regex yok — bu bir
  // MOD kapısıdır (kullanıcının açtığı anahtar), niyet tahmini değil; KAPALIYKEN yol bayt-aynı.
  if (runtime.pendingPlanEdit) {
    await handlePlanModeMessage(text, runtime.pendingPlanEdit.plan);
    return;
  }
  if (isPlanMode()) {
    await handlePlanModeMessage(text);
    return;
  }

  // FAZ 6 ONAY KOMUTU (prompt 140; koşu 129, 128, 124, 120, 107): Faz 6 iletisi kullanıcıya onay için BİREBİR `tamam` /
  // `devam et` / `onayla` yazdırır. Model bu sözcüğü sohbetteki başka satırlara bağlayıp `cancel_pipeline` (129),
  // `run_maintenance` (128), `revise_ui`, `develop_new_or_iter`, `chat` üretti; 139A'nın bağlam satırı yetmedi. Bu, "orkestratör
  // her zaman LLM'e sorsun" kuralına BİLİNÇLİ ve DAR istisnadır: niyet tahmini değil, MyCL'in kendi yazdırdığı komutun birebir
  // karşılığı. Yalnız park varken, açık soru yokken (korumalı soru kuralına dokunulmaz) ve ileti BİREBİR komutken; onay ajanın
  // `approve_ui` kararıyla AYNI yoldan işlenir (boş ekran ve çalışma zamanı hatası onay kapıları aynen). Ek sözcüklü onay,
  // değişiklik isteği, soru, yeni iş ve `iptal`/`vazgeç` (yıkıcı → ajan yolu ve onay sorusu) eskisi gibi ajana gider.
  if (
    runtime.state.pending_ui_review === true &&
    runtime.state.current_phase === 6 &&
    getActiveAskq() === null &&
    !flowRunningElsewhere() && // ajan yolunun tek akış denetimiyle eşit: akış koşuyorsa ajan yolu görünür reddeder
    isPhase6ApproveCommand(text)
  ) {
    await appendAuditModule(runtime.state.project_root, {
      ts: Date.now(),
      phase: 6,
      event: "phase-6-approve-command",
      caller: "user",
      detail: text.slice(0, 60),
    }).catch(() => {});
    const approveOutcome: DispatchOutcome = {
      handled: false,
      action: "approve_ui",
      intent: { kind: "approve_ui", reasoning: "(phase-6 approve command) kullanıcı Faz 6 onay komutunu birebir yazdı" },
    };
    await executeDispatchedIntent(text, approveOutcome);
    return;
  }

  // v15.7 (2026-05-27): Bug/probe regex fast-path kaldırıldı.
  // Kullanıcı kuralı: "orkestra ajanı her zaman llm e sorsun. kendi yanlış
  // karar veriyor". Ör. "anket oluşturma sayfasını test et" pattern olarak
  // probe match ediyordu ama kullanıcı niyeti farklı olabilir. Orkestratör
  // LLM her zaman karar verir; `debug_triage` action'ı agent'ın elinde,
  // gerçekten bug ise agent kendisi seçer.

  // v15.7 (2026-05-25): ORKESTRATOR AGENT TEK YOL. Classifier fallback
  // kaldırıldı (kullanıcı kararı: "Classifier kullanmasak ne olur? orkestra
  // ajanı zaten Classifier'ın yaptığı her şeyi en iyi şekilde yapmaz mı?").
  // Agent fail → kullanıcıya graceful chat mesajı + retry yolu. Single source
  // of truth prensibi: agent dosyalardan okuyor (state.json, audit, brief,
  // spec, memory), runtime-only intent state (pendingIntent) artık yok.
  // BEKLE-VE-DEVAM için yeniden çağrılabilir kapanış (YZLLM 2026-07-17): iki LLM kanalı da kapalıyken
  // bu tur kaybolmasın — erişim dönünce AYNI metinle yeniden denenir (aşağıdaki catch arm eder).
  const respondAndExecute = async (): Promise<void> => {
    // Kapanış sonradan (bekle-ve-devam zamanlayıcısından) da çağrılır → durumu O ANKİ haliyle doğrula.
    if (!runtime.config || !runtime.state) {
      emitChatMessage("system", "ℹ️ Otomatik devam atlandı — proje/yapılandırma bu arada değişmiş.");
      return;
    }
    const decision = await respondAsOrchestrator(
      runtime.config,
      runtime.state,
      text,
    );
    log.info("orchestrator", "agent decision", {
      action: decision.action,
      reason: decision.reason.slice(0, 100),
    });
    if (decision.action === "fallback_to_classifier") {
      // Eski sigorta — şimdi friendly chat. Agent kafası karışmış, açık soru iste.
      emitChatMessage(
        "system",
        "Anlayamadım, tekrar yazar mısın? Farklı bir cümle yapısı yardımcı olabilir.",
      );
      return;
    }
    await executeAgentDecision(decision, text);
  };
  try {
    await respondAndExecute();
  } catch (err) {
    log.warn("orchestrator", "agent failed", err);
    const msg = ((err as Error).message ?? "bilinmeyen hata").slice(0, 120);
    // v15.7 (2026-05-25): MAX_TOOL_TURNS hatası özel — agent karar verememiş,
    // genelde delegation ("sen yap") veya belirsiz cümle. Spesifik öneri ver.
    const isMaxTurns = /MAX_TOOL_TURNS|decide_action eksik/.test(msg);
    if (isMaxTurns) {
      emitChatMessage(
        "system",
        `🤖 Ajan karar veremedi (tool döngüsünde takıldı). İki seçenek:\n` +
          `• Cümleni daha net yaz (örn. "Faz 16'yı çalıştır" / "anketi browser'dan kontrol et")\n` +
          `• Sidebar'dan ilgili Faz'a tıkla → "✅ Çalıştır" seç (manuel tetik)\n\n` +
          `Sorun devam ederse Settings'ten daha güçlü model (Sonnet) seçebilirsin.`,
      );
    } else if (isApiAccountError(msg) || detectCliRateLimit(msg) !== null) {
      // İki kanal da kapalı sınıfı (kredi bitti / abonelik limiti) → tur KAYBOLMAZ: bekle-ve-devam
      // aynı mesajı erişim dönünce yeniden dener (YZLLM 2026-07-17, canlı cave 2 saat donması).
      // MAHKEME CRITICAL: gecikmeli koşum handleUserMessage'ın re-entrancy kilidinden GEÇMEZ →
      // meşguliyet/askq korumasını burada kur (makePhaseOutageResume'un ikizi); atlama GÖRÜNÜR.
      // MAHKEME CRITICAL (2026-07-23): meşgul atlaması "skipped" döner → bekleme sonlanmaz (sessiz yeniden
      // kurulur; mesaj yalnız ilk atlamada — makePhaseOutageResume ile aynı sözleşme).
      let skipNoticeShown = false;
      armLlmOutageWait(msg, async (): Promise<OutageResumeResult> => {
        if (_handlingUserMessage || _pipelineDepth > 0 || runtime.controller !== null || getActiveAskq() !== null) {
          if (!skipNoticeShown) {
            skipNoticeShown = true;
            emitChatMessage("system", "ℹ️ Otomatik devam şimdilik atlandı — sistem meşgul. Beklemeye devam ediyorum; istersen mesajını yeniden yaz.");
          }
          return "skipped";
        }
        emitChatMessage("system", "🔄 LLM erişimini yeniden deniyorum — açıldıysa mesajını kaldığım yerden yanıtlayacağım.");
        await respondAndExecute();
        return "resumed";
      // KULLANICI TALİMATI: sistem işi (faz devamı) bunun üzerine YAZAMAZ. Canlı kanıtta tam bu
      // yuva, üç saniye sonra gelen Faz 7 kota devamıyla sessizce ezildi ve kullanıcının "DUR,
      // Faz 5'e dön" talimatı hiç işlenmedi.
      }, { source: "user" });
    } else {
      emitChatMessage(
        "system",
        `🤖 Ajan şu an cevap veremedi (${msg}). Lütfen tekrar yaz; sorun sürerse Ayarlar'dan güçlü sınıfın modelini kontrol et (orkestratör ajanı o modelle çalışır).`,
      );
    }
  }
}

// v15.7 (2026-05-25): emitIntentConfirmAskq + intentToNaturalSentence
// KALDIRILDI — classifier path silindi, confirm askq artık açılmıyor.
// Agent her zaman doğrudan executeAgentDecision çağırıyor.

// Netleştirme-mahkemesi döngü-emniyeti (YZLLM 2026-06-22): müfettiş bir netleştirmeyi "ilerle" diye
// çözünce orkestratör yeniden karar verir; arka arkaya ÇÖZÜLEN ama ilerleme getirmeyen netleştirme
// sayısı bu kapağa varınca insana sorulur (müfettiş yargısı zaten kör-pick değil, ama kademeli emniyet).
// ask_clarify DIŞINDA bir aksiyon (gerçek ilerleme) çalışınca sıfırlanır.
const CLARIFY_INSPECT_MAX = 2;
let _clarifyInspectChain = 0;
// DÖNGÜ EMNİYETİ (YZLLM 2026-07-13, canlı cave-7ac855d7 SAHTE-TAMAMLANMA): müfettiş SİSTEMATİK "değerlendirme üretemedi"
// (rate-limit/LLM-fail) durumunda failPhase'deki "escalate → accept-continue" HER fazı (1-9) saniyelerde geçip pipeline'ı
// "done" yapıyordu — HİÇ kod/test/UI yazmadan (code-edit:0) → görev sahte-tamamlandı. Clarify devre-kesicisinin
// (CLARIFY_INSPECT_MAX) faz-hatası kardeşi: art arda escalate-accept say → MAX'ta DÜRÜST DUR (görevi done sayma).
const ESCALATE_ACCEPT_MAX = 3;
let _escalateAcceptChain = 0;
// 2026-07-30 (YZLLM kararı, canlı cave: "değerlendirme üretilemedi" 129 kez → hepsi kabul-devam ile geçti):
// SAĞLAYICI kaynaklı escalate (müfettişe hiç ulaşılamadı = denetim YAPILMADI) ile GERÇEK kuşkulu bulgu
// escalate'i ayrı sayılır. Sağlayıcı dalında kabul-devam HİÇ yok — akış gerçek çözüm yoluna gider; art arda
// 3 kez ulaşılamazsa dürüstçe durur ve erişim dönünce KALDIĞI FAZDAN sürer.
const INSPECTOR_UNAVAILABLE_MAX = 3;
let _inspectorUnavailableChain = 0;

/** Prompt 189: kullanıcı iptali sayacı (`cancelCurrentWork` artırır); arka planda biten karar merceği iptali bununla görür. */
let _workCancelCount = 0;

/**
 * Prompt 189 (deneme 162: karar 44 saniye merceği bekledi, sonuç yalnız sohbet iletisiydi): girişteki kör nokta merceği kararın
 * yürütülmesini BEKLETMEZ ve `_handlingUserMessage` kilidini tutmaz. Mercek burada başlar, çağıran kararı hemen yürütür; mercek
 * bitince ileti bugünkü metniyle sohbete düşer (yalnız sırası değişir). 60 saniye sert sınırı ve hata notu aynen
 * (runBlindspotLens'in try/catch'i yalnız reject'i yakalar, hiç bitmeyen turu değil). Bu arada proje değiştiyse ya da iş iptal
 * edildiyse ileti sohbete değil, merceğin başladığı projenin denetim kaydına yazılır (`decisionLensOutput`).
 */
function startDecisionLens(decision: AgentDecision): void {
  if (!runtime.state || !runtime.config) return;
  const root = runtime.state.project_root;
  const phase = runtime.state.current_phase;
  const cancelsAtStart = _workCancelCount;
  const LENS_HARD_TIMEOUT_MS = 60_000;
  void Promise.race<LensResult>([
    runBlindspotLens(
      runtime.config,
      root,
      "decision",
      `Action: ${decision.action}${
        decision.target_phase !== undefined ? ` (phase ${decision.target_phase})` : ""
      }\nReason: ${decision.reason}`,
    ),
    new Promise<LensResult>((resolve) =>
      setTimeout(
        () =>
          resolve({
            ran: true,
            clean: false,
            blindspots: [],
            error: "mercek zaman aşımı (60s) — karar bloklanmadan sürdü",
          }),
        LENS_HARD_TIMEOUT_MS,
      ),
    ),
  ])
    .then(async (lens) => {
      const out = decisionLensOutput(lens, {
        sameProject: runtime.state?.project_root === root,
        cancelledSince: _workCancelCount !== cancelsAtStart,
      });
      if (!out) return;
      if ("chat" in out) {
        emitChatMessage("system", out.chat);
        return;
      }
      await appendAuditModule(root, {
        ts: Date.now(),
        phase,
        event: "blindspot-lens-decision",
        caller: "mycl-orchestrator",
        detail: out.audit.slice(0, 600),
      });
    })
    .catch((e: unknown) => log.warn("orchestrator", "karar merceğinin sonucu yazılamadı", e));
}

/**
 * v15.5 — Orkestrator agent AgentDecision'ı executeDispatchedIntent'in
 * beklediği DispatchOutcome formatına map eder + uygun handler'ı çağırır.
 * Agent askq atlayarak DİREKT aksiyon almayı seçer (chat/ask_clarify/run_phase)
 * veya mevcut Phase 6 deferred/develop/debug pipeline'ına bağlanır.
 */
async function executeAgentDecision(
  decision: AgentDecision,
  text: string,
): Promise<void> {
  if (!runtime.state || !runtime.config) {
    emitError("Aktif proje yok", null);
    return;
  }
  // EMNİYET AĞI (2026-11-28, koşu 20 ve 43): hiçbir işin başlamadığı projede `chat` kararı hiçbir şeyi başlatmaz —
  // kullanıcı hedefini yazar, MyCL "aldım, geçiyorum" der ve susardı. Bu durumda karar iş başlatmaya çevrilir
  // (Faz 1 niyeti kendisi netleştirir; selamlaşma/soru ise Faz 1 sorar) ve çevrildiği görünür yazılır. Ölçüt
  // durum satırıyla aynı saf işlev. İş başlamış, parkta ya da bitmiş projede `chat` aynen kalır.
  _noTaskNotice = null;
  if (decision.action === "chat" && (await projectHasNoWorkStarted(runtime.state))) {
    log.info("orchestrator", "chat decision converted to develop_new_or_iter (no work started)", {
      reason: decision.reason.slice(0, 200),
    });
    // Modelin cevabı kaybolmaz (selamlaşma/soru cevabı eskisi gibi görünür); iş bölücü iletide iş bulamazsa
    // driveWorkQueue bunu görünür söyler — "başlatıyorum" deyip susmak yok.
    emitChatMessage("assistant", decision.message_to_user ?? decision.reason, { modelRole: "orchestrator" });
    _noTaskNotice =
      "ℹ️ Bu iletide başlatılacak bir iş bulamadım; ne yapmak istediğini yazınca Faz 1'den başlarım.";
    await appendAuditModule(runtime.state.project_root, {
      ts: Date.now(),
      phase: 1,
      event: "chat-converted-to-new-work",
      caller: "mycl-orchestrator",
      detail: text.slice(0, 200),
    }).catch(() => {});
    decision = {
      ...decision,
      action: "develop_new_or_iter",
      // develop dalı bunu bir kez yazar (çevrildiğinin görünür kaydı).
      reason:
        "↪️ Bu projede henüz hiçbir iş başlamamıştı ve sohbet cevabı hiçbir şeyi başlatmaz; iletini yeni iş olarak ele alıyorum (Faz 1 niyeti netleştirir).",
      message_to_user: undefined,
    };
  }
  // TEK AKIŞ KURALI (2026-11-28, prompt 26): kullanıcı iletisinden gelen her karar BURADAN geçer. Akış başlatan
  // bir karar, başka bir akış sürerken (açılıştaki kendiliğinden sürdürme dahil) ikinci akış AÇMAZ; kullanıcıya
  // hangi fazın sürdüğü söylenir. Sınıflama eksiksiz (`decisionFlowKind`, `never`) → yeni karar türü atlayamaz.
  // Yönlendirme (`run_phase`) ve yeni iş (`develop_new_or_iter`) kendi dallarında aynı ölçütle karar verir.
  if (decisionFlowKind(decision.action) === "starts-flow" && flowRunningElsewhere()) {
    log.info("orchestrator", "agent decision refused: flow already running (tek akış kuralı)", {
      action: decision.action,
      depth: _pipelineDepth,
      controller_phase: controllerPhase(runtime.controller),
    });
    // "Devam et" zaten süren akışın kendisidir; öbür istekler (hata bildirimi, arayüz kararı…) bekletilmez → söyle.
    emitChatMessage(
      "system",
      flowAlreadyRunningMessage(runningFlowPhase(), decision.action === "resume_pipeline" ? undefined : text),
    );
    return;
  }
  // v15.15: Pre-hoc bağımsız kör-nokta merceği — consequential karar için, bu kararı VERMEYEN ayrı bir ajan
  // "neyi paranteze aldın?"ı yakalar; bulgular GÖRÜNÜR (sessiz değil). Gate trivial/reversible'ı eler → friction yok.
  // Prompt 189: mercek kararı BEKLETMEZ — arka planda başlar, karar hemen yürür (`startDecisionLens`).
  if (
    blindspotLensDecision({
      lensFlag: runtime.config.claude_code_flags.blindspot_lens ?? "consequential",
      isConsequential: decisionIsConsequential(decision),
      isReversible: false,
    }) === "run"
  ) {
    startDecisionLens(decision);
  }
  // v15.7 (2026-05-27): policy-detector regex shadow check kaldırıldı.
  // Prompt-level HARD RULE'lar (orchestrator-system.md / phase-01-intent.md)
  // source of truth; regex shadow check yanlış pozitif riski + audit gürültüsü.
  // Kullanıcı kuralı: "regex güvenilir değil".
  // Netleştirme-mahkemesi döngü-emniyeti: ask_clarify DIŞINDA bir aksiyon = gerçek ilerleme → sayacı sıfırla.
  if (decision.action !== "ask_clarify") {
    _clarifyInspectChain = 0;
    _escalateAcceptChain = 0; // gerçek orkestratör aksiyonu (yeni iş/faz) → escalate-kaskat sayacı sıfır (per-iş devre-kesici).
    _inspectorUnavailableChain = 0;
  }
  switch (decision.action) {
    case "chat": {
      const msg = decision.message_to_user ?? decision.reason;
      emitChatMessage("assistant", msg, { modelRole: "orchestrator" });
      return;
    }
    case "ask_clarify": {
      // Doğru-karar/proaktif-risk (2026-06-04): clarify_options doluysa SOMUT
      // seçenekler (risk + gerçek alternatifler); yoksa jenerik Evet/Hayır/Vazgeç.
      // Cevap akışı: agent_clarify_ → handleAskqAnswer → "Vazgeç" sessiz kapanış,
      // diğer seçim handleUserMessage'e → ajan o yönle yeniden karar verir.
      const askqId = `agent_clarify_${randomUUID()}`;
      const rich = decision.clarify_options && decision.clarify_options.length > 0;
      const clarifyOptions = rich ? [...decision.clarify_options!, "Vazgeç"] : ["Evet", "Hayır", "Vazgeç"];
      const clarifyQuestion = decision.message_to_user ?? decision.reason;
      // ⚖️ MAHKEME (YZLLM 2026-06-22 "müfettişle konuşsun, mahkeme kurulsun"): orkestratör "emin değilim,
      // sorayım" derken müfettiş BAĞIMSIZ tartar — gerçek belirsizlik mi (tercih/zevk/geri-alınamaz/eksik-
      // bilgi → insana), yoksa gereksiz mi soruyor (cevap çıkarılabilir → ilerle). Oto-cevap açıkken
      // (kullanıcı izlemiyor) devreye girer: insana yalnız GERÇEK belirsizlikte gidilir, gereksiz kart
      // boşuna bekletmez. Kör auto-pick DEĞİL (müfettiş yargısı) + kademeli döngü-emniyeti → sonsuz-clarify yok.
      const cfg = runtime.config;
      if (autoAnswerSuggested() && cfg.features.inspector_enabled) {
        if (_clarifyInspectChain >= CLARIFY_INSPECT_MAX) {
          emitChatMessage(
            "system",
            `⚖️ Mahkeme: arka arkaya ${_clarifyInspectChain} netleştirme çözüldü ama ilerleme yok → ` +
              `döngü emniyeti için sana soruyorum.`,
          );
        } else {
          try {
            const ruling = await inspectClarify(cfg, {
              projectRoot: runtime.state.project_root,
              intent: text,
              trajectory: decision.reason,
              question: clarifyQuestion,
              options: clarifyOptions.filter((o) => o !== "Vazgeç"),
            });
            await appendAuditModule(runtime.state.project_root, {
              ts: Date.now(),
              phase: runtime.state.current_phase,
              event: `mahkeme-clarify-${ruling.ask ? "ask" : "proceed"}`,
              caller: "mycl-orchestrator",
              detail: ruling.summary.slice(0, 400),
            }).catch(() => {});
            if (!ruling.ask && ruling.answer) {
              _clarifyInspectChain++;
              const answer = ruling.answer;
              emitChatMessage(
                "system",
                `⚖️ Mahkeme: bu netleştirme gereksiz — müfettiş **"${answer}"** ile ilerlemeyi uygun gördü ` +
                  `(sana sormadan).\n${ruling.summary}`,
              );
              // Kilit-DIŞINA ertele: inline handleUserMessage busy-guard'a takılıp çalışan işi ABORT eder
              // → setImmediate ile lock boşalınca gerçek-cevap yoluyla birebir işle.
              setImmediate(() => {
                void handleUserMessage(answer);
              });
              return;
            }
            emitChatMessage("system", `⚖️ Mahkeme: belirsizlik gerçek — sana soruyorum.\n${ruling.summary}`);
          } catch (e) {
            log.warn("orchestrator", "mahkeme clarify-incelemesi hata (yutuldu → insana sor)", {
              error: String(e),
            });
            emitChatMessage("system", "⚖️ Mahkeme (netleştirme) erişilemedi — güvenli tarafta kaldım, soruyu sana yönelttim (denetimsiz).");
          }
        }
      }
      emitAskq({
        id: askqId,
        question: clarifyQuestion,
        options: clarifyOptions,
        multi_select: false,
        allow_other: true,
      });
      return;
    }
    case "run_phase": {
      if (decision.target_phase === undefined) {
        log.warn("orchestrator", "agent run_phase missing target_phase");
        return;
      }
      await emitPhaseRunAskq(decision.target_phase, true);
      return;
    }
    case "run_project": {
      // VAR OLAN/kurulu uygulamayı ÇALIŞTIR — dev-server başlat (▶ butonun deterministik yolu: handleCommandDirect →
      // runDevServer → launchWithProvision, deps kurulum/kurtarma/servis dahil). UI codegen (run_phase 5) DEĞİL →
      // state.current_phase değişmez + non-consequential (kör-nokta merceği bu istekte KOŞMAZ; "çalıştır=Faz5" karmaşası
      // biter). silent: sahte user-history + çelişkili "kuyruğa alındı" mesajını bastırır (redirectForeignRunToDevServer deseni).
      emitChatMessage("system", "▶️ Projeyi çalıştırıyorum…");
      await handleCommandDirect(text, "run", { silent: true });
      return;
    }
    case "run_maintenance": {
      // 🔧 Bakım Turu (2026-07-16): sohbet niyeti de BUTONLA AYNI onay askq'suna düşer —
      // bağımlılık YAZAN işlem onaysız başlayamaz (korumalı id; oto-cevap bile oto-onaylayamaz).
      await handleRunMaintenanceRequest();
      return;
    }
    case "approve_ui":
    case "revise_ui":
    case "resume_pipeline":
    case "develop_new_or_iter": {
      // Faz 6 BİLEŞİK MESAJ (YZLLM 2026-06-15): kullanıcı UI incelemesi (Faz 6 park) sırasında HEM
      // (belki) mevcut işi onaylayıp HEM yeni/farklı bir iş bildirebilir. Tek-action modeli ikisini
      // birden yapamıyordu → onay kaybolup mevcut iş Faz 6'da takılıyor, ayrıca yeni iş kuyruğa
      // giriyordu. Burada İKİSİNİ DE yap: yeni iş(ler)i kuyruğa ekle + onaya göre devam et / tekrar sor.
      if (
        runtime.state.current_phase === 6 &&
        runtime.state.pending_ui_review &&
        decision.phase6_approval
      ) {
        emitChatMessage("assistant", decision.reason, { modelRole: "orchestrator" });
        // Yeni iş(ler)i KUYRUĞA ekle (BAŞLATMA — mevcut UI işi park'ta; kuyruk-drain onu bekler).
        // Mesaj salt onaysa intake boş döner (yeni iş yok) — sorun değil.
        try {
          await intakeAndEnqueue(runtime.config, runtime.state.project_root, text, { keepSourceText: false });
        } catch (err) {
          log.warn("orchestrator", "faz6 bileşik intake hatası (non-fatal)", err);
        }
        if (decision.phase6_approval === "approve") {
          // NET onay → mevcut UI işini onayla + Faz 7. Kuyruğa eklenen yeni iş, bu iş bitince sırayla işlenir.
          await appendAuditModule(runtime.state.project_root, {
            ts: Date.now(),
            phase: 6,
            event: "phase-6-complete",
            caller: "user",
            detail: text.slice(0, 200),
          });
          runtime.state = { ...runtime.state, pending_ui_review: undefined, updated_at: Date.now() };
          await saveState(runtime.state);
          emitChatMessage(
            "system",
            `✅ Faz 6 onaylandı (bildirdiğin yeni iş varsa kuyruğa eklendi) — ${uiReviewNextText()} geçiliyor.`,
          );
          await advanceAfterUiReview();
        } else {
          // reask: onay net değil → yeni iş kuyrukta, UI incelemesi kararını TEKRAR sor (iş park'ta kalır).
          // YZLLM 2026-06-17: "UI'yi onayla" derken UI tarayıcıda AÇIK olmalı. Bu reask yolu (controller DEĞİL)
          // dev-server'ı garantilemiyordu → boot-resume Faz 6'da / Faz 5 atlanmışsa dev-server yok → kullanıcı
          // neyi onaylayacağını göremiyordu. Sormadan ÖNCE dev-server ayakta mı bak, değilse başlat (controller ile aynı).
          // FROZEN-GOAL #11: ensureDevServerForReview dönüşü yok sayılıyordu → dev-server başlamasa bile
          // "UI'yi onayla" deniyordu (çalışmayan uygulamayı incele). ok'a göre mesajı ayır.
          const dev = await ensureDevServerForReview(runtime.state, runtime.config);
          if (dev.ok) {
            emitChatMessage(
              "system",
              `👀 Bildirdiklerin kuyruğa eklendi. Bu işin UI'sini onaylıyor musun → \`tamam\` (${uiReviewNextText()} geçeriz) · düzeltme istersen yaz · \`iptal\` ile durdur.`,
            );
          } else {
            // 2026-11-28 (koşu 34/35, inceleme): uygulama açılamıyorsa açılmamış arayüze onay İSTENMEZ — Faz 6'nın
            // kendisiyle aynı kural: park kalkar, bu Faz 5'in kırmızısıdır ve neden Faz 5'in düşüş yoluna gider.
            runtime.state = { ...runtime.state, pending_ui_review: undefined, current_phase: 5 as PhaseId, updated_at: Date.now() };
            await saveState(runtime.state);
            emitChatMessage(
              "system",
              "⚠️ Bildirdiklerin kuyruğa eklendi AMA uygulama açılamadı — açılmamış arayüze onay istemiyorum. Faz 5'in düşüşü " +
                "olarak ele alıyorum; uygulama açılınca Faz 6 incelemesini soracağım.",
            );
            await failPhase(5, {
              lastFailReason:
                dev.failReason ?? `dev server could not be started for the UI review${dev.firstError ? `: ${dev.firstError}` : ""}`,
            });
          }
        }
        return;
      }
      // v15.6 (2026-05-24): Açık niyetler için askq KALDIRILDI. Kullanıcı
      // talebi: "bunu sormasına gerek yoktu". Bu aksiyonlar non-destructive
      // ve niyet zaten kullanıcı mesajında açık → ekstra "Devam edeyim mi?"
      // adımı sadece friction yaratıyor. Chat'e tek satır açıklama yazılır
      // ve direkt execute edilir. Phase 1 (develop_new_or_iter) zaten kendi
      // clarification askq'larını sorar.
      emitChatMessage("assistant", decision.reason, { modelRole: "orchestrator" });
      // Decision log (audit-like) — dedup şu an kapalı ama record persist.
      try {
        await appendAgentDecisionLog(runtime.state.project_root, {
          ts: Date.now(),
          user_text: text,
          topic_slug: decision.topic_slug ?? "uncategorized",
          action: decision.action,
          reason: decision.reason,
          confirmed: true,
        });
      } catch (err) {
        log.warn("orchestrator", "agent decision log fail (fast-path)", err);
      }
      // ÇOKLU AJAN SEÇİMİ KALDIRILDI (2026-11-28, prompt 27; koşu 39): yeni iş HER ZAMAN boru hattına gider (Faz 1'den).
      // Eski yol modülleri paralel yazıp Faz 1-9'u atlıyordu (şartname onayı, Faz 6 incelemesi, testler yok; kural 8/9).
      await executeConfirmedAgentDecision(decision, text);
      return;
    }
    case "debug_triage": {
      // YZLLM 2026-06-14 ("evet/hayır çıkmasın, direk işe koyulsun her zaman"): debug_triage NON-DESTRUCTIVE
      // (yalnız hatayı araştırır) + niyet kullanıcı mesajında açık → "Devam edeyim mi?" ONAYI KALDIRILDI.
      // develop_new_or_iter ile aynı hızlı-yol: tek satır açıklama + DİREKT execute (Faz 0 başlar).
      emitChatMessage(
        "assistant",
        decision.message_to_user ? `${decision.reason}\n\n${decision.message_to_user}` : decision.reason,
      );
      try {
        await appendAgentDecisionLog(runtime.state.project_root, {
          ts: Date.now(),
          user_text: text,
          topic_slug: decision.topic_slug ?? "uncategorized",
          action: decision.action,
          reason: decision.reason,
          confirmed: true,
        });
      } catch (err) {
        log.warn("orchestrator", "agent decision log fail (debug_triage fast-path)", err);
      }
      await executeConfirmedAgentDecision(decision, text);
      return;
    }
    case "cancel_pipeline": {
      // YIKICI (iş kaybı riski) → onay KORUNUR (YZLLM: silme/yıkıcı onayı gerçek kullanıcı-seçimidir; "direk işe
      // koyul" KURAL'ı işe-başlamak içindir, işi YOK ETMEK için değil). Pipeline/iş
      // iptali geri-alınamaz; "yıkıcı/yüksek-risk koruma açık kalır".
      const chatMsg =
        decision.message_to_user
          ? `${decision.reason}\n\n${decision.message_to_user}`
          : decision.reason;
      emitChatMessage("assistant", chatMsg, { modelRole: "orchestrator" });
      const askqId = `agent_decision_${randomUUID()}`;
      runtime.pendingAgentDecision = { askqId, decision, text };
      emitAskq({
        id: askqId,
        question: "Devam edeyim mi?",
        options: ["✅ Evet", "❌ Hayır", "Vazgeç"],
        multi_select: false,
        allow_other: false,
      });
      return;
    }
    case "save_memory_proposal": {
      // v15.6: Agent 2. confirmation tetiklendi — hafıza kayıt önerisi.
      if (!decision.memory_proposal) {
        log.warn("orchestrator", "save_memory_proposal missing memory_proposal");
        return;
      }
      const proposal = decision.memory_proposal;
      const topicSlug = decision.topic_slug ?? "uncategorized";
      const summaryMsg =
        `${decision.reason}\n\n📝 **Özet**: ${proposal.summary}` +
        (proposal.affected_files?.length
          ? `\n📁 **Dosyalar**: ${proposal.affected_files.join(", ")}`
          : "") +
        (proposal.affected_db_tables?.length
          ? `\n🗄 **DB tabloları**: ${proposal.affected_db_tables.join(", ")}`
          : "") +
        (proposal.affected_algorithms?.length
          ? `\n⚙️ **Algoritmalar**: ${proposal.affected_algorithms.join(", ")}`
          : "") +
        (proposal.change_description
          ? `\n🔧 **Değişiklik**: ${proposal.change_description}`
          : "");
      emitChatMessage("assistant", summaryMsg, { modelRole: "orchestrator" });
      const askqId = `mem_propose_${randomUUID()}`;
      runtime.pendingMemoryProposal = {
        askqId,
        proposal,
        topic_slug: topicSlug,
        user_text: text,
        decision_action: decision.action,
      };
      emitAskq({
        id: askqId,
        question: "Hangi hafızaya kaydedeyim?",
        options: [
          "📁 Projeye özel",
          "🌐 Genel (başka projelerde de görünür)",
          "📁🌐 Her İkisi",
          "❌ Hayır",
        ],
        multi_select: false,
        allow_other: false,
      });
      return;
    }
    case "set_optional_phases": {
      // v15.7 (2026-05-26): Orkestra Faz 1 sonrası opsiyonel faz scope'unu
      // belirledi. state.needed_phases güncellenir (zorunlu fazlar + seçilen
      // opsiyoneller). Pipeline akışı bir sonraki advance'te bu scope'u kullanır.
      const optional = decision.optional_phases_to_run ?? [];
      const requiredPhases = [1, 2, 3, 4, 10, 11, 12, 13, 14, 15, 16, 17];
      const newScope = [...requiredPhases, ...optional].sort((a, b) => a - b);
      runtime.state = {
        ...runtime.state,
        needed_phases: newScope as PhaseId[],
        updated_at: Date.now(),
      };
      await saveState(runtime.state);
      syncNeededPhases(); // kapsam belirlendi → PhaseSidebar kapsam-dışı opsiyonelleri soluklaştırsın
      await appendAuditModule(runtime.state.project_root, {
        ts: Date.now(),
        phase: runtime.state.current_phase,
        event: "optional-phases-set",
        caller: "mycl-orchestrator",
        detail: `optional=[${optional.join(",")}] scope=[${newScope.join(",")}]`,
      });
      emitChatMessage("assistant", decision.reason, { modelRole: "orchestrator" });
      if (decision.message_to_user) {
        emitChatMessage("assistant", decision.message_to_user, { modelRole: "orchestrator" });
      }
      return;
    }
    case "answer_askq": {
      // v15.7 (2026-05-26): Kapı bekçisi — askq açıkken composer'dan mesaj
      // geldi, orkestratör mesajın askq'ya uygun cevap olduğuna karar verdi.
      // Programatik olarak handleAskqAnswer çağırılır; ana ajan askq cevabı
      // gelmiş gibi devam eder.
      let ans = decision.askq_answer ?? "";
      const active = getActiveAskq();
      if (!active) {
        log.warn("orchestrator", "answer_askq but no active askq", { ans });
        emitChatMessage(
          "assistant",
          `${decision.reason}\n\n(Aktif soru bulunamadığı için cevap iletilemedi.)`,
        );
        return;
      }
      // KESİN KURAL (2026-11-27, koşu 29): korumalı soru yalnız kullanıcının mesajı bir seçenekle AYNI ise cevaplanır.
      // Canlı kanıt: model geçişi sorusu açıkken Faz 6'da "tamam" yazıldı, orkestratör "Evet, geç" dedi ve ayarlar değişti.
      // Değilse cevap iletilmez, soru açık kalır, mesaj soru YOKMUŞ gibi yeniden değerlendirilir (kaybolmaz).
      const route = routeComposerAskqAnswer(active, text, ans);
      if (route.kind === "reevaluate") {
        emitChatMessage(
          "system",
          "🔒 Açık soru korumalı: yalnız seçeneğe tıklayarak ya da seçenek metnini aynen yazarak cevaplanır. Mesajın bu " +
            "sorunun cevabı sayılmadı, soru açık kalıyor; mesajın genel mesaj olarak değerlendiriliyor.",
        );
        if (runtime.state) {
          await appendAuditModule(runtime.state.project_root, {
            ts: Date.now(),
            phase: runtime.state.current_phase as PhaseId,
            event: "protected-askq-not-answered",
            caller: "mycl-orchestrator",
            detail: `askq=${active.id} önerilen=${ans.slice(0, 60)} mesaj=${text.slice(0, 80)}`,
          }).catch(() => {});
        }
        if (!runtime.config || !runtime.state) return;
        const again = await respondAsOrchestrator(runtime.config, runtime.state, text, { hideActiveAskq: true });
        if (again.action === "answer_askq" || again.action === "fallback_to_classifier") {
          // Soru gizliyken yine soru cevabı ya da karar yok → döngüye girme; sessiz kalma.
          emitChatMessage(
            again.reason ? "assistant" : "system",
            again.reason || "Anlayamadım, tekrar yazar mısın? Farklı bir cümle yapısı yardımcı olabilir.",
            again.reason ? { modelRole: "orchestrator" } : undefined,
          );
          return;
        }
        await executeAgentDecision(again, text);
        return;
      }
      ans = route.answer; // korumalıda kullanıcının kendi yazdığı seçenek; korumasızda orkestratörün cevabı (aynen)
      if (decision.reason) {
        emitChatMessage("assistant", decision.reason, { modelRole: "orchestrator" });
      }
      log.info("orchestrator", "answer_askq forwarding", {
        askqId: active.id,
        ans: ans.slice(0, 80),
      });
      await handleAskqAnswer(active.id, ans);
      return;
    }
    case "verify_feature": {
      // v15.8 (2026-05-30): Spesifik özelliği gerçekten test et — ana ajan
      // hedefli E2E testi yazar + çalıştırır + dürüst rapor. target_feature
      // yoksa kullanıcı mesajına düş.
      const st = runtime.state;
      const cfg = runtime.config;
      if (!st || !cfg) return;
      const feature = decision.target_feature ?? text;
      if (decision.reason) emitChatMessage("assistant", decision.reason, { modelRole: "orchestrator" });
      try {
        const res = await verifyFeatureHandler(feature, { state: st, config: cfg });
        if (res.statePatch) {
          runtime.state = { ...st, ...res.statePatch, updated_at: Date.now() };
          await saveState(runtime.state);
        }
        // v15.8 (2026-05-30): Gerçek test başarısızlığında dead-end YOK —
        // kök neden araştırması için Faz 0 D1'e devret (kullanıcı kuralı:
        // "çözümsüz bırakmamalı"). statePatch zaten yukarıda persist edildi.
        if (res.followUp?.kind === "debug_triage") {
          await executeConfirmedAgentDecision(
            {
              action: "debug_triage",
              reason:
                "Üretilen test gerçek bir hata yakaladı; kök nedeni araştırıyorum.",
              topic_slug: "verify-feature-fail",
            },
            res.followUp.bugReport,
          );
        }
      } catch (err) {
        log.error("orchestrator", "verify_feature failed", err);
        emitChatMessage(
          "system",
          `❌ Özellik testi sırasında beklenmedik bir hata oldu: ${String(err).slice(0, 150)}`,
        );
      }
      return;
    }
    case "fallback_to_classifier":
      // handleUserMessage'da yakalanır — buraya gelmemeli ama defensive
      log.warn("orchestrator", "executeAgentDecision: unexpected fallback action");
      return;
  }
}

/**
 * v15.6: pendingAgentDecision askq Evet cevabı sonrası executeDispatchedIntent
 * çağırarak agent'ın kararını uygular. run_phase için emitPhaseRunAskq, diğer 6
 * action için fake DispatchOutcome mapping.
 */
async function executeConfirmedAgentDecision(
  decision: AgentDecision,
  text: string,
): Promise<void> {
  if (!runtime.state || !runtime.config) {
    emitError("Aktif proje yok", null);
    return;
  }
  if (decision.action === "run_phase" && decision.target_phase !== undefined) {
    await emitPhaseRunAskq(decision.target_phase, true);
    return;
  }
  if (
    decision.action === "approve_ui" ||
    decision.action === "revise_ui" ||
    decision.action === "cancel_pipeline" ||
    decision.action === "resume_pipeline" ||
    decision.action === "debug_triage" ||
    decision.action === "develop_new_or_iter"
  ) {
    const fakeOutcome: DispatchOutcome = {
      handled: false,
      action: decision.action,
      intent: {
        kind: decision.action === "develop_new_or_iter" ? "develop" : (decision.action as IntentKind),
        reasoning: `(orchestrator-agent) ${decision.reason}`,
      },
    };
    await executeDispatchedIntent(text, fakeOutcome);
    return;
  }
  log.warn("orchestrator", "executeConfirmedAgentDecision: unexpected action", {
    action: decision.action,
  });
}

/**
 * Onaylanmış intent'i dispatch eder ve eski handleUserMessage'ın post-dispatch
 * akışını çalıştırır (resume / debug / develop). Confirm askq Evet branch'inden
 * çağrılır.
 */
async function executeDispatchedIntent(
  text: string,
  outcome: DispatchOutcome,
  // Orkestratör derin-çözüm akışı zaten somut çözüm bulduysa debug_triage'a taşı →
  // Faz 0 sıfırdan araştırmaz, doğrular (handoff'ta çözüm kaybını önler).
  // user_selected (YZLLM 2026-07-03 "aynı şeyi 2 kere sordu"): kullanıcının error-analysis'te SEÇTİĞİ çözüm →
  // Faz 0 D2 tekrar SORMAZ, D1 bu yönü onurladıysa doğrudan uygular (çift-soru kesilir).
  // ANA KURAL: priorAnalysis YALNIZ İNGİLİZCE taşır (main'e gider — Faz 0 D1 promptuna gömülür).
  priorAnalysis?: { solutions: string[]; user_selected?: string; failed_phase?: number; selected_by_mycl?: boolean },
): Promise<void> {
  if (!runtime.state || !runtime.config) {
    emitError("Aktif proje yok", null);
    return;
  }
  if (outcome.handled) {
    return; // router yan-eylemi yaptı (command/chat/placeholder)
  }

  // outcome.handled === false → caller (bu fonksiyon) Phase 1/resume/debug çalıştırır
  if (outcome.action === "resume_pipeline") {
    // Prompt 114: işletim sistemi engeli parkı → bayrak temizlenir ve AYNI iş engellenen fazdan sürer (Faz 1-4 yeniden
    // üretilmez; iş kimliği ve deneme sayısı aynen). Program hâlâ engelliyse aynı görünür durma olur ve park yeniden kurulur.
    const envBlock = runtime.state.pending_env_block;
    if (envBlock) {
      runtime.state = { ...runtime.state, pending_env_block: undefined, current_phase: envBlock.phase as PhaseId, updated_at: Date.now() };
      await saveState(runtime.state);
      await appendAuditModule(runtime.state.project_root, {
        ts: Date.now(),
        phase: envBlock.phase as PhaseId,
        event: "env-block-resume",
        caller: "user",
        detail: `program="${envBlock.program}" task=${runtime.currentTaskId ?? "-"}`,
      }).catch(() => {});
      // Açılıştan sonra sürdürülüyorsa iterasyonun kapıları geri yüklenir (etkinse no-op).
      if (!(await ensureOverlayForBootResume())) return;
    }
    log.info("orchestrator", "user_message → resume pipeline (explicit)", {
      from: runtime.state.current_phase,
    });
    emitChatMessage(
      "system",
      `Akış Faz ${runtime.state.current_phase}'ten devam ediyor.`,
    );
    // v15.7 (2026-05-25) Faz 0 bug'ının İKİZ YOLU — o gün yalnız `run_phase` yolu düzeltilmişti.
    // PHASE_TRANSITIONS[0] = null olduğu için current_phase=1 iken advanceToNextPhase(0) döngüyü
    // HİÇBİR faz koşturmadan doğrudan pipeline sonuna düşürür. CANLI KANIT (cüzdan koşusu,
    // 2026-09-15): kullanıcı "devam et" dedi, log aynı saniyede "Akış Faz 1'ten devam ediyor" ve
    // `pipeline_end` yazdı; Faz 2-17 hiç çalışmadı ama özet "tamamlandı" göründü.
    const giris = resumeEntryPoint(runtime.state.current_phase);
    // Prompt 256: saklı gösterge sıra kapısından geçer (gösterge sayının ilerisindeyse kapanmamış ilk faz çalışır). Prompt 257: Faz 1
    // tek yoldan (`runPhase1InOrder`): canlı istek yoksa iş kuyruktan açılır (prompt 253), varsa Faz 1 isteğin kendi metniyle koşar.
    await startPhase((giris.kind === "phase1" ? 1 : giris.from + 1) as PhaseId, "resume_pipeline");
    return;
  }

  // Phase 6 deferred mod dispatch'leri ---
  if (outcome.action === "approve_ui") {
    log.info("orchestrator", "phase 6 approve_ui", {
      current_phase: runtime.state.current_phase,
    });
    // BOŞ EKRAN KAPISI (2026-09-17, canlı kanıt: cüzdan koşusu). Görsel tarama ekranın neredeyse tek
    // renk olduğunu ZATEN tespit etmiş ve rapora yazmıştı, ama hiçbir karar onu okumuyordu: uygulama
    // giriş dosyası hiç yazılmadığı için hiç mount olmuyordu, ekran bomboştu ve inceleme yine de
    // onaylandı — akış "onaylandı" diye ilerledi (sahte yeşil). Boş bir ekran "gördüm ve beğendim"
    // anlamına GELEMEZ, bu yüzden çıplak onay bir kez geri çevrilir ve durum açıkça sorulur.
    // Bu bir gate değil, bilinçli onay kapısı: kullanıcı ısrar ederse ikinci onay GEÇER (irade ezilmez).
    // ÇALIŞMA ZAMANI HATASI KAPISI (2026-09-18): uygulama açılırken hata fırlattıysa çıplak onay bir
    // kez geri çevrilir. Boş ekran kapısının ikizi ve aynı sözleşme: gate DEĞİL, bilinçli onay —
    // bayrak temizlendiği için ikinci onay geçer (Faz 6 kullanıcınındır, KATI #9).
    const rtGate = runtimeErrorGate(runtime.state);
    if (rtGate.kind === "confirm-needed") {
      runtime.state = { ...runtime.state, ui_review_runtime_errors: 0, updated_at: Date.now() };
      await saveState(runtime.state);
      await appendAuditModule(runtime.state.project_root, {
        ts: Date.now(),
        phase: 6,
        event: "phase-6-runtime-error-confirm",
        caller: "mycl-orchestrator",
        detail: `count=${rtGate.count}`,
      }).catch(() => {});
      emitChatMessage(
        "system",
        `⚠️ Uygulama açılırken ${rtGate.count} çalışma zamanı hatası kaydedildi — ekranda gördüğün şey eksik ya da bozuk olabilir.\n` +
          "• Yine de onaylamak istiyorsan onayını **bir kez daha** yaz — geçerim.\n" +
          "• Beklediğin bu değilse ne görmen gerektiğini yaz; düzeltip tekrar açayım.",
      );
      return;
    }
    if (blankScreenGate(runtime.state).kind === "confirm-needed") {
      runtime.state = { ...runtime.state, ui_review_blank: undefined, updated_at: Date.now() };
      await saveState(runtime.state);
      await appendAuditModule(runtime.state.project_root, {
        ts: Date.now(),
        phase: 6,
        event: "phase-6-blank-confirm",
        caller: "mycl-orchestrator",
        detail: text.slice(0, 120),
      }).catch(() => {});
      emitChatMessage(
        "system",
        "⚠️ Ekran BOŞ görünüyor (sayfa neredeyse tek renk) — uygulama çalışmıyor olabilir. Boş bir ekranı onaylamak, işi doğrulamadan ilerletmek olur.\n" +
          "• Gerçekten böyle kalsın istiyorsan onayını **bir kez daha** yaz — geçerim.\n" +
          "• Beklediğin bu değilse ne görmen gerektiğini yaz; düzeltip tekrar açayım.",
      );
      return;
    }
    await appendAuditModule(runtime.state.project_root, {
      ts: Date.now(),
      phase: 6,
      event: "phase-6-complete",
      caller: "user",
      detail: text.slice(0, 200),
    });
    // UI incelemesi bitti → park bayrağını temizle (isPipelineParked artık false;
    // pipeline-end'de kuyruk işi normal "done" damgalanır).
    runtime.state = { ...runtime.state, pending_ui_review: undefined, updated_at: Date.now() };
    await saveState(runtime.state);
    // Arayüz onaylandı → durumda kalmış bir rötuş isteği varsa artık geçersizdir (yalnız eski kayıtlarda
    // görülür: Faz 6'ya girişte zaten düşürülüyor). İstek yoksa hiçbir şey yapmaz.
    await dropStaleUiTweak(6 as PhaseId);
    emitChatMessage("system", `✅ Faz 6 onaylandı — ${uiReviewNextText()} geçiliyor.`);
    await advanceAfterUiReview();
    return;
  }
  if (outcome.action === "revise_ui") {
    log.info("orchestrator", "phase 6 revise_ui", {
      current_phase: runtime.state.current_phase,
      text_len: text.length,
    });
    await appendAuditModule(runtime.state.project_root, {
      ts: Date.now(),
      phase: 6,
      event: "ui-tweak-request",
      caller: "user",
      detail: text.slice(0, 200),
    });
    // Faz 5 history'sini temizle — tweak mode fresh start. Eski tool_use
    // sonrası tool_result eksik kayıtları Anthropic API tarafından reddediliyor
    // ("messages.X: tool_use ids were found without tool_result blocks"). Phase
    // 0 D1'de uygulanan aynı düzeltme (2026-05-22 kullanıcı raporu).
    try {
      await clearHistory(runtime.state.project_root, 5);
    } catch (err) {
      log.warn("orchestrator", "phase-6 clearHistory failed (non-fatal)", err);
    }
    // Prompt 256: Faz 5 sırası gelmemişse (Faz 4 kapanmadı) rötuş isteği kurulmaz; kapı kapanmamış ilk fazdan yürütür.
    if (!phaseEntryDecision({ kind: "start", phase: 5 }, runtime.state.closed_through).ok) {
      emitChatMessage(
        "system",
        `ℹ️ Arayüz değişikliği isteği şimdi uygulanamaz: Faz 5 sırası gelmedi. İstek kurulmadı; arayüz Faz 5'te yapılırken yeniden yazabilirsin.`,
      );
      await startPhase(5 as PhaseId, "revise_ui");
      return;
    }
    // state.pending_ui_tweak set + current_phase=4 → dış döngü Faz 5'e geçer (rötuş kipi);
    // bitince Faz 6 yeniden bekler. Faz 4 burada yalnız başlangıç noktasıdır.
    runtime.state = {
      ...runtime.state,
      pending_ui_tweak: text,
      pending_ui_review: undefined, // Faz 6 inceleme parkı bitti (tweak'e dönülüyor; Faz 6 tekrar deferred dönünce yeniden set edilir)
      current_phase: 4,
      updated_at: Date.now(),
    };
    await saveState(runtime.state);
    emitChatMessage(
      "system",
      `🔄 UI revize talebi: _"${text.slice(0, 100)}"_ — Faz 5 tweak mode'a dönülüyor...`,
    );
    await startPhase(5 as PhaseId, "revise_ui");
    return;
  }
  if (outcome.action === "cancel_pipeline") {
    log.info("orchestrator", "pipeline cancelled");
    await cancelCurrentWork();
    emitChatMessage(
      "system",
      "⏹ Akış durduruldu. Yeni mesaj yazarsan devam edersin.",
    );
    return;
  }

  if (outcome.action === "debug_triage") {
    // Phase 0 Debug Triage — pipeline reset YOK, iteration_count artmaz,
    // current_phase değişmez. Standalone codegen-style faz; Claude araştırır,
    // fix uygular veya diagnostic rapor sunar.
    log.info("orchestrator", "user_message → debug triage", {
      current_phase: runtime.state.current_phase,
    });
    await clearFixReturn(); // kullanıcının yeni hata bildirimi: önceki düzeltme dönüşü terk edildi (prompt 46)
    const spec = PHASE_SPECS[0];
    if (!spec) {
      emitError("Faz 0 kaydı bulunamadı", null);
      return;
    }
    if (!runtime.state || !runtime.config) {
      emitError("Faz 0 başlayamıyor: çalışma ortamı hazır değil", null);
      return;
    }
    const phase0 = new Phase0Controller({
      state: runtime.state,
      config: runtime.config,
      spec,
      bugReport: text,
      priorAnalysis,
    });
    // Token çizelgesi (YZLLM 2026-06-17): Faz 0 (Debug) loop DIŞINDA → cost-bucket'ı burada set et.
    await flushActivePhaseCost(runtime.state.project_root); // prompt 208: önceki kova ezilmeden kayda
    beginPhaseCost(0, runtime.state.iteration_count ?? 1);
    runtime.controller = phase0 as unknown as AnyPhaseController;
    let result: "complete" | "fail" = "fail";
    try {
      result = await phase0.run(text);
    } finally {
      runtime.controller = null;
    }
    // statePatch (pending_diagnostic) varsa state'e merge + persist.
    if (runtime.state && Object.keys(phase0.statePatch).length > 0) {
      runtime.state = { ...runtime.state, ...phase0.statePatch, updated_at: Date.now() };
      await saveState(runtime.state);
    }
    log.info("orchestrator", "debug triage end", { result });
    // 2026-06-09 (YZLLM: "hata çözümünü sorma, kendin çöz"): D1'in önerdiği seçenek
    // sorulmadan otomatik uygulanır — askq cevabıyla aynı routing (handleAskqAnswer).
    const diag = runtime.state?.pending_diagnostic;
    if (result === "complete" && diag?.phase === "D2_WAITING" && diag.auto_selected_label) {
      await answerAskqAutomatically(diag.askq_id, diag.auto_selected_label);
    } else if (result === "fail") {
      // FROZEN-GOAL #5: Faz 0 (debug) iş-kuyruğu DIŞINDA → reconcileAndDrainTasks orphan-drop tetiklenmez +
      // bazı fail yolları (abort/SDK-fail) hiç mesaj emit etmiyordu → kullanıcı SESSİZCE terk ediliyordu.
      // Pass-or-escalate: her fail'de görünür + eyleme dönük kapanış mesajı.
      emitChatMessage(
        "system",
        "⏹ Hata ayıklama tamamlanamadı. Sorunu farklı/daha açık bir cümleyle tekrar yazarsan yeniden denerim; ya da `Çalıştır` ile pipeline'a devam edebilirsin.",
      );
    }
    return;
  }

  // outcome.action === "develop_new_or_iter" → İŞ KUYRUĞU sürücüsü (YZLLM 2026-06-14
  // "her iş Faz 1'den başlar + çok-problem önceliklendirilmiş kuyruk"): ham talebi
  // böl+önceliklendir+kuyruğa ekle, sonra öncelik sırasıyla TEK TEK Faz 1'den işle.
  await driveWorkQueue(text);
}

// ===== Gate Overlay — iterasyon başı kısıt derlemesi ==================
//
// Her iterasyon KENDİ kısıtlarıyla başlar: kapalı sözlükten (assets/gate-pool.json) seçilen,
// şema + bağlam doğrulamasından geçmiş gate'ler `.mycl/overlays/current.json` dosyasına yazılır.
// Derleme iterasyonun İLK adımıdır — kod yazıldıktan sonra öğrenilen bir kısıt engelleyemez,
// yalnız şikâyet edebilirdi (önden çöz).
//
// SESSİZ "gate'siz devam" YASAK (KATI #4): havuz bozuksa ya da model iki denemede de okunabilir
// bir öneri üretemediyse iterasyon BAŞLAMAZ. İş kaybolmaz — çağıran erken döner, reconcileAndDrainTasks
// işi kuyruğa geri koyar ve kullanıcı nedenini görür. Kesinti (limit/kredi) ise bekle-ve-devam
// makinesine bağlanır: erişim açılınca kuyruk yeniden sürülür ve overlay YENİDEN derlenir.

/**
 * Kesinti sonrası devam: overlay derlemesi iterasyonun İLK adımıdır → yarım kalmış bir faz yoktur,
 * sürdürülecek şey KUYRUKTUR. Bilerek `makePhaseOutageResume` kullanılmaz: o, kuyruk boşsa kesilen
 * fazı doğrudan yeniden koşar — burada bu, overlay hiç derlenmeden faza girmek (gate'siz devam) olurdu.
 */
function makeOverlayOutageResume(): () => Promise<OutageResumeResult> {
  let skipNoticeShown = false;
  return async () => {
    if (_handlingUserMessage || _pipelineDepth > 0 || runtime.controller !== null || getActiveAskq() !== null) {
      if (!skipNoticeShown) {
        skipNoticeShown = true;
        emitChatMessage(
          "system",
          "ℹ️ Otomatik devam şimdilik atlandı — sistem meşgul. Beklemeye devam ediyorum; meşguliyet çözülünce yeniden deneyeceğim.",
        );
      }
      return "skipped";
    }
    if (!runtime.state) {
      emitChatMessage("system", "ℹ️ Otomatik devam sonlandı — proje bu arada değişmiş.");
      return "resumed";
    }
    const hasPending = nextPendingTask(await readTasks(runtime.state.project_root).catch(() => []));
    if (!runtime.currentTaskId && hasPending) {
      emitChatMessage(
        "system",
        "🔄 LLM erişimini yeniden deniyorum — açıldıysa iterasyon gate'lerini derleyip devam edeceğim.",
      );
      _drainActive = true;
      await reconcileAndDrainTasks();
      return "resumed";
    }
    emitChatMessage(
      "system",
      "ℹ️ Otomatik devam sonlandı — sürdürülecek bekleyen iş yok; yeni bir mesaj ya da 'Çalıştır' ile yeniden başlatabilirsin.",
    );
    return "resumed";
  };
}

/**
 * Bu iterasyonun overlay'ini derler + kalıcılaştırır. Başarıda true; false dönerse ÇAĞIRAN
 * iterasyonu BAŞLATMADAN dönmelidir (kısıtsız koşmak sessiz bir kalite düşüşü olurdu).
 *
 * `taskTexts`: bu iterasyonda uygulanacak iş metni/metinleri (paralel kümede birden fazla).
 * `reason`: hangi giriş yolundan çağrıldığı (yalnız log).
 */
async function compileIterationOverlay(taskTexts: string[], reason: string): Promise<boolean> {
  if (!runtime.state || !runtime.config) {
    emitError("Gate overlay derlenemedi: çalışma ortamı hazır değil", null);
    return false;
  }
  const config = runtime.config;
  const root = runtime.state.project_root;
  const iterationKey = `iter${runtime.state.iteration_count ?? 1}-${runtime.state.iteration_started_at ?? Date.now()}`;
  const taskText = taskTexts
    .map((t) => t.trim())
    .filter((t) => t !== "")
    .join("\n\n---\n\n");
  if (taskText === "") {
    emitError("Gate overlay derlenemedi: iş metni boş", null);
    return false;
  }

  let pool: GatePool;
  let inventory: OverlayInventory;
  try {
    pool = await loadGatePool();
    inventory = await buildOverlayInventory(root);
  } catch (err) {
    log.error("orchestrator", "gate havuzu/envanteri hazırlanamadı", err);
    emitError("Gate sözlüğü okunamadı", String(err));
    emitChatMessage(
      "system",
      `⛔ Gate sözlüğü okunamadığı için iterasyon başlatılmadı. Neden: ${String(err).slice(0, 200)}`,
    );
    _drainActive = false; // sıradaki işler aynı bozuk sözlükle denemelerini yakmasın
    return false;
  }
  // Prompt 239: bu istekte yazılmış ya da değişmiş dosya dondurulamaz (isteğin kendi yarım işi onarılabilir kalır). Değişenler
  // hesaplanamazsa dondurma seçimleri reddedilir ve bu görünür yazılır.
  const reqChanges = await overlayRequestChanges(
    runtime.state,
    reason === "parallel-batch" ? "batch" : reason.startsWith("resume") ? "resume" : "fresh",
  ).catch((e: unknown) => ({ requestChangedUnknown: String(e).slice(0, 160) }));
  if ("requestChangedUnknown" in reqChanges)
    emitChatMessage(
      "system",
      `ℹ️ Bu istekte yazılan ya da değişen dosyalar hesaplanamadı (${reqChanges.requestChangedUnknown}) — bu iterasyonda dosya ` +
        "dondurma seçimleri reddedilecek (isteğin kendi işi onarılabilir kalsın).",
    );
  inventory = { ...inventory, ctx: { ...inventory.ctx, ...reqChanges } };

  // İKİ deneme: ilk turda eksik/bozuk JSON yaygın bir model hatası ve tekrarı ucuz. İkincisi de
  // okunamazsa TAHMİN ETMEYİZ — yarım anlaşılmış bir öneriden kısıt üretmek yanlış engelleme demektir.
  let compiled: CompileResult | null = null;
  let lastError = "";
  for (let attempt = 1; attempt <= 2 && compiled === null; attempt++) {
    const res = await runOverlaySelection(
      config,
      root,
      pool,
      taskText,
      inventory.summary,
      attempt > 1 ? lastError : undefined,
    );
    if (!res.ok) {
      lastError = res.error;
      log.warn("orchestrator", "gate seçimi başarısız", { attempt, error: res.error });
      continue;
    }
    const candidate = compileOverlayFromProposal(res.text, pool, inventory.ctx);
    if (candidate.parseError) {
      lastError = candidate.parseError;
      log.warn("orchestrator", "gate önerisi okunamadı", { attempt, error: candidate.parseError });
      continue;
    }
    compiled = candidate;
  }
  if (compiled === null) {
    _drainActive = false;
    const overlayStep = overlayCompileFailureStep(lastError, isCliUsageLimitError);
    if (overlayStep === "wait-account") {
      emitChatMessage(
        "system",
        "⛔ Claude erişimi kapalı olduğu için iterasyon gate'leri derlenemedi — iterasyon başlatılmadı. Erişim açılınca kaldığım yerden otomatik devam edeceğim.",
      );
      armLlmOutageWait("gate overlay derlemesi — Claude erişimi kapalı", makeOverlayOutageResume());
      return false;
    }
    // Prompt 64 (koşu 54): ağdan ulaşılamama da aynı bekleme — eskiden "iki denemede de derlenemedi" deyip işi deneme
    // sayıyordu; sonraki her denemede aynı hata, ~40 dk boşa.
    if (overlayStep === "wait-network") {
      emitChatMessage(
        "system",
        "⛔ Claude'a ağ üzerinden ulaşılamıyor (internet ya da DNS) — iterasyon gate'leri derlenemedi, iterasyon başlatılmadı. Bağlantı dönünce kaldığım yerden otomatik devam edeceğim.",
      );
      armLlmOutageWait("Claude'a ağ üzerinden ulaşılamıyor", makeOverlayOutageResume());
      return false;
    }
    emitError("Gate overlay derlenemedi", lastError);
    emitChatMessage(
      "system",
      `⛔ İterasyon gate'leri iki denemede de derlenemedi — iterasyonu gate'siz başlatmıyorum. Neden: ${lastError.slice(0, 200)}`,
    );
    return false;
  }

  let hash: string;
  let overlay: CompiledOverlay;
  try {
    overlay = {
      overlay_version: 1,
      pool_version: pool.pool_version,
      iteration_key: iterationKey,
      compiled_at: Date.now(),
      selections: compiled.accepted,
      baselines: await computeBaselines(compiled.accepted, root),
    };
    // forbid_new_files dedektif taban çizgisi (mahkeme 2026-08-11): kanca yalnız yazma araçlarını
    // görür; Bash ile eklenen dosya ancak iterasyon başı/sonu liste farkıyla yakalanır. Envanter
    // zaten elimizde — ek tarama maliyeti yok.
    const dirBaselines = computeDirBaselines(compiled.accepted, inventory.ctx.projectFiles);
    if (dirBaselines) overlay.dir_baselines = dirBaselines;
    hash = await persistOverlay(root, overlay);
  } catch (err) {
    // Yazılamayan overlay = uygulanamayan overlay. Bellekte tutup "kısıt var" gibi davranmak,
    // süreç yeniden başladığında sessizce kısıtsız devam etmek olurdu.
    log.error("orchestrator", "overlay yazılamadı", err);
    emitError("Gate overlay yazılamadı", String(err));
    emitChatMessage(
      "system",
      `⛔ İterasyon gate'leri kaydedilemedi — iterasyon başlatılmadı. Neden: ${String(err).slice(0, 200)}`,
    );
    _drainActive = false;
    return false;
  }
  setActiveOverlay(overlay);
  // Yeni iterasyonun kanıt penceresi burada açılıyor → defterin O ANKİ hâli çapalanır. Bundan
  // sonraki satırlar öneği değiştirmez; geçmişe dokunan her değişiklik pipeline sonunda yakalanır.
  await refreshAuditAnchor(root);
  log.info("orchestrator", "gate overlay derlendi", {
    reason,
    key: iterationKey,
    accepted: compiled.accepted.length,
    rejected: compiled.rejected.length,
    missing: compiled.missing.length,
    inventoryTruncated: inventory.truncated,
  });

  const auditFail = (e: unknown): void =>
    log.warn("orchestrator", "overlay denetim kaydı yazılamadı (non-fatal)", e);
  await appendAuditModule(root, {
    ts: Date.now(),
    phase: 1,
    event: "overlay_compiled",
    caller: "mycl-orchestrator",
    detail: `hash=${hash.slice(0, 12)} selections=${compiled.accepted.length} missing=${compiled.missing.length} key=${iterationKey}`,
  }).catch(auditFail);
  for (const rej of compiled.rejected) {
    await appendAuditModule(root, {
      ts: Date.now(),
      phase: 1,
      event: "overlay_selection_rejected",
      caller: "mycl-orchestrator",
      detail: `${rej.sel.gate_id} ${rej.code}: ${rej.reason.slice(0, 160)}`,
    }).catch(auditFail);
  }
  // Sözlükte karşılığı olmayan risk: model kendi kuralını YAZAMAZ (kapalı sözlük), yalnız bildirir.
  // Denetim izine düşer ki sözlüğü büyütecek insan hangi boşluğun tekrarladığını görsün.
  for (const gap of compiled.missing) {
    await appendAuditModule(root, {
      ts: Date.now(),
      phase: 1,
      event: "missing_gate",
      caller: "mycl-orchestrator",
      detail: `${gap.risk_description.slice(0, 160)}${gap.suggested_name ? ` (öneri: ${gap.suggested_name})` : ""}`,
    }).catch(auditFail);
  }

  const extras: string[] = [];
  if (compiled.rejected.length > 0) extras.push(`${compiled.rejected.length} reddedildi`);
  if (compiled.missing.length > 0) extras.push(`${compiled.missing.length} eksik bildirimi`);
  const tail = extras.length > 0 ? `, ${extras.join(", ")}` : "";
  emitChatMessage(
    "system",
    compiled.accepted.length > 0
      ? `🛡️ İterasyon gate'leri derlendi: ${compiled.accepted.length} seçim${tail}.`
      : `🛡️ Bu iş için ek gate gerekmedi (statik kapılar geçerli)${tail}.`,
  );
  // Reddedilen seçim SESSİZ düşmesin (KATI #4): hangi kapının neden uygulanmadığı sohbette de görünsün
  // (denetim kaydında zaten var). İterasyon devam eder; reddedilen kapı uygulanmaz.
  if (compiled.rejected.length > 0) {
    emitChatMessage(
      "system",
      `ℹ️ Uygulanmayan gate seçimleri:\n` +
        compiled.rejected.map((r) => `• ${r.sel.gate_id} — ${r.reason.slice(0, 200)}`).join("\n"),
    );
  }
  return true;
}

/**
 * Kesintiden dönen (aynı) iterasyonun overlay'ini geri yükler (AD-3: resume YENİDEN DERLEMEZ —
 * aynı iş için farklı bir kısıt kümesi, yarısı eski kuralla yazılmış bir iterasyon demek olurdu).
 * Dosya yoksa (çökme derlemeden önceyse) normal derleme koşar. Bozuksa iterasyon sürmez (AD-8).
 */
/** Bu iterasyonun beklenen overlay anahtarı (derleme ile aynı formül — tek doğruluk kaynağı state). */
function expectedOverlayKey(): string {
  return `iter${runtime.state?.iteration_count ?? 1}-${runtime.state?.iteration_started_at ?? 0}`;
}

/**
 * Prompt 142: diskte saklı eski bir yineleme kapısı kaydında sözlükten KALDIRILMIŞ bir kapı seçimi vardı
 * (`dropRetiredSelections` ayıkladı). Kayıt doğrulanamadı sayılmaz, akış durmaz; ama atlama sessiz de olmaz: seçim başına
 * tek satır sohbet notu ve `overlay-gate-retired` iz kaydı.
 */
async function reportRetiredOverlaySelections(retired: readonly { gate_id: string; params: Record<string, string> }[]): Promise<void> {
  if (!runtime.state) return;
  for (const sel of retired) {
    const target = Object.values(sel.params).join(", ");
    emitChatMessage(
      "system",
      `ℹ️ Bu yinelemenin kayıtlı kapılarından \`${sel.gate_id}\`${target ? ` (${target})` : ""} sözlükten kaldırıldı — denetlenmeden atlanıyor; öteki kapılar aynen geçerli.`,
    );
    await appendAuditModule(runtime.state.project_root, {
      ts: Date.now(),
      phase: runtime.state.current_phase as PhaseId,
      event: "overlay-gate-retired",
      caller: "mycl-orchestrator",
      detail: `${sel.gate_id} ${target}`.slice(0, 200),
    }).catch((e) => log.warn("orchestrator", "overlay-gate-retired iz kaydı yazılamadı", e));
  }
}

async function restoreOverlayForResume(taskText: string): Promise<boolean> {
  if (!runtime.state) return false;
  const root = runtime.state.project_root;
  // MAHKEME (2026-08-11): diskteki dosyaya KÖRÜ KÖRÜNE güvenilmez — içerik hash'i ~/.mycl bütünlük
  // kaydıyla, anahtarı BU iterasyonla doğrulanır. Proje .mycl'ine yazabilen bir ajanın kurcaladığı
  // (ya da sıfırdan yarattığı) dosya fail-closed reddedilir; eski iterasyonun kilidi yeni işe uygulanmaz.
  const disk = await loadVerifiedOverlayFromDisk(root, expectedOverlayKey());
  switch (disk.status) {
    case "ok":
      setActiveOverlay(disk.overlay);
      await reportRetiredOverlaySelections(disk.retired);
      log.info("orchestrator", "overlay resume ile geri yüklendi (doğrulandı)", {
        key: disk.overlay.iteration_key,
        selections: disk.overlay.selections.length,
      });
      return true;
    case "absent":
      emitChatMessage(
        "system",
        "ℹ️ Kesintiden dönerken bu iterasyonun gate kaydını bulamadım — gate'leri yeniden derliyorum.",
      );
      return compileIterationOverlay([taskText], "resume-recompile");
    case "stale":
      // Eski iterasyondan kalmış — bu işe uygulanmaz (yanlış engel de yanlıştır). Yeniden derle;
      // derleme zaten eskisini arşive süpürerek başlar.
      emitChatMessage(
        "system",
        "ℹ️ Diskteki gate kaydı başka bir iterasyona aitti — bu iş için gate'leri yeniden derliyorum.",
      );
      return compileIterationOverlay([taskText], "resume-stale-recompile");
    case "invalid":
      log.error("orchestrator", "aktif overlay doğrulanamadı", { reason: disk.reason });
      emitError("Aktif gate overlay doğrulanamadı", disk.reason);
      emitChatMessage(
        "system",
        `⛔ Bu iterasyonun gate kaydı doğrulanamadı — devam etmiyorum. Neden: ${disk.reason.slice(0, 200)}`,
      );
      _drainActive = false;
      return false;
  }
  return false; // erişilmez (switch tam) — TS dönüş garantisi
}

/**
 * MAHKEME KRİTİK (regresyon müfettişi, 2026-08-11): uygulama kapatılıp açıldığında yarıda kalan
 * iterasyonu süren yol (`resumeInterruptedPhase`) overlay'i HİÇ geri yüklemiyordu — araç anı
 * kilitleri enjekte edilmiyor, pipeline sonu denetimleri overlay'i null görüp atlanıyordu; tüm
 * güvence yeniden başlatmada sessizce buharlaşıyordu (KATI #4). Bu yardımcı boot devam yolunda
 * çağrılır: bellekte overlay varsa dokunmaz; diskte doğrulanmış kayıt varsa yükler; kayıt hiç
 * yoksa (özellik öncesi başlamış iterasyon) TEK satır görünür not düşer — statik kapılar sürer;
 * doğrulanamayan kayıtta devam ETMEZ (fail-closed).
 */
async function ensureOverlayForBootResume(): Promise<boolean> {
  if (!runtime.state) return false;
  if (getActiveOverlay() !== null) return true;
  const disk = await loadVerifiedOverlayFromDisk(runtime.state.project_root, expectedOverlayKey());
  switch (disk.status) {
    case "ok":
      setActiveOverlay(disk.overlay);
      await reportRetiredOverlaySelections(disk.retired);
      emitChatMessage(
        "system",
        `🛡️ Kesintiden dönüş: bu iterasyonun gate'leri geri yüklendi (${disk.overlay.selections.length} seçim).`,
      );
      return true;
    case "absent":
    case "stale":
      // Yarıda kalmış faza overlay'siz devam: iterasyon overlay derlenmeden (özellik öncesi /
      // eski anahtar) başlamış. Yeni kısıt uydurmak AD-3'e aykırı; statik kapılar zaten koşuyor.
      emitChatMessage(
        "system",
        "ℹ️ Bu iterasyon gate overlay'i olmadan başlamıştı — statik kapılarla devam ediyorum.",
      );
      return true;
    case "invalid":
      emitError("Gate overlay doğrulanamadı", disk.reason);
      emitChatMessage(
        "system",
        `⛔ Yarıda kalan iterasyonun gate kaydı doğrulanamadı — otomatik devam durdu. "Tekrar Dene" ile temiz bir iterasyon başlatabilirsin. Neden: ${disk.reason.slice(0, 160)}`,
      );
      return false;
  }
}

/**
 * Tek bir develop iterasyonunu (Faz 1 → pipeline sonu) çalıştırır. İş-kuyruğu
 * sürücüsü (`startNextPendingTask`) her bekleyen iş için bunu çağırır. Pipeline
 * GERÇEKTEN biterse (Faz 17 / next===null) pipeline-end `onTaskMaybeComplete`'i
 * tetikler (done+tarih damgası + sıradaki iş); askq'da PARKEDERSE `currentTaskId`
 * set kalır → sürücü sıradaki işe geçmez; kullanıcı cevabıyla resume → pipeline-end
 * → sonraki iş otomatik başlar. Böylece interaktif park'larda kuyruk bozulmaz.
 */
// Kuyruk-dışı geliştirme akışının son iş metni — bir terminal-dur noktasında işi kuyruğa alıp
// (ensureAutonomousContinuation) devam ettirebilmek için (YZLLM 2026-07-18 canlılık garantisi).
let _lastDevelopText: string | null = null;

async function runDevelopIteration(
  text: string,
  opts?: {
    seedIntent?: string;
    startPhase?: PhaseId;
    /** KESİNTİDEN DÖNÜŞ (2026-07-30): iterasyon zaten sürüyordu, yalnız sağlayıcı beklendi → yeni iterasyon
     *  SAYILMAZ, durum sıfırlanmaz, kaldığı fazdan devam edilir. Bu bayrak olmadan wasPipelineCompleted
     *  (proje ömründe ilk Faz 17'den sonra HEP true) niyeti/spec'i her seferinde siliyordu. */
    resumePaused?: boolean;
    /** Prompt 194: Faz 1/2'yi atlayan başlangıcın sohbet satırı (yoksa güvenlik sistem işi satırı — bugünkü metin). */
    seedMessage?: string;
    /** Prompt 194: iş parçasının istenen dili (üst işin Faz 2 sonucu) — yeni yineleme sıfırlamasından sonra geri yazılır. */
    requestedLanguage?: RequestedLanguage;
    /**
     * Prompt 232: denemenin kuyruk işi (iş parçası hariç) ve kuyruğa dönüp yeniden başlayan işte ilk denemenin istek damgası
     * (`request_ts`). Verilmezse kuyruk dışı akış: istek kimliği yok (bugünkü davranış).
     */
    task?: { id: string; requestTs?: number };
  },
): Promise<void> {
  _lastDevelopText = text;
  if (!runtime.state || !runtime.config) {
    emitError("Aktif proje yok", null);
    return;
  }
  // İzolasyon (YZLLM 2026-06-15, canlı test #2): bu, iş-listesindeki TEK işi işleyen
  // iterasyon → tüm fazlar (1..9) konuşma geçmişini KATMASIN, yoksa orijinal çok-bug'lı
  // mesaj sızıp işleri birleştirir. Bayrak state üzerinden advanceToNextPhase'e taşınır.
  runtime.state = { ...runtime.state, iteration_isolated: true };
  // Yeni iş (Faz 1'den) ya da kesintiden dönüş dışı her başlangıç: önceki düzeltme dönüşü terk edilmiştir (prompt 46
  // inceleme bulgusu — ilk iterasyonda iteration_count artmadığı için iterasyon denetimi bunu yakalamazdı).
  // Prompt 256: yeni iş hiçbir fazı kapanmamış başlar (önceki işin sayısı bu işin fazlarını atlatmasın); sürdürülen iş sayısını korur.
  if (!opts?.resumePaused) runtime.state = { ...runtime.state, fix_return: undefined, closed_through: 0 };
  if (opts?.resumePaused && opts.startPhase && opts.startPhase > 1) {
    // Duraklamış iterasyonu SÜRDÜR: state (niyet/spec/kapsam) olduğu gibi kalır, yalnız kesilen fazdan
    // devam edilir. Yeni iterasyon sayacı artmaz, audit'e iteration-start yazılmaz (bu AYNI iterasyon).
    setRecordContext({ iteration: runtime.state.iteration_count ?? 1, phase: opts.startPhase });
    await appendAuditModule(runtime.state.project_root, {
      ts: Date.now(),
      phase: opts.startPhase,
      event: "iteration-resumed",
      caller: "mycl-orchestrator",
      detail: `kesinti sonrası kaldığı fazdan devam (Faz ${opts.startPhase})`,
    }).catch(() => {});
    // AYNI iterasyon sürüyor → gate overlay'i yeniden derleme, diskteki kaydı belleğe geri yükle.
    if (!(await restoreOverlayForResume(text))) return;
    await startPhase(opts.startPhase as PhaseId, "queue-resume"); // prompt 256: saklı faz sıra kapısından
    return;
  }
  // wasPipelineCompleted ise yeni iterasyon (state reset), değilse fresh Phase 1.
  if (await wasPipelineCompleted(runtime.state.project_root)) {
    const prevIter = runtime.state.iteration_count ?? 1;
    const newIter = prevIter + 1;
    log.info("orchestrator", "new iteration starting", {
      prev: prevIter,
      new: newIter,
    });
    await appendAuditModule(runtime.state.project_root, {
      ts: Date.now(),
      phase: 1,
      event: `iteration-${newIter}-start`,
      caller: "user",
      detail: `previous pipeline complete; new intent: ${text.slice(0, 100)}`,
    });
    // Yeni iterasyon önceki dev server'ı bırakmamalı — pid'i undefined yapmak
    // process'i ÖLDÜRMEZ (orphan + port çakışması). Temiz kapat (kill+detach).
    stopActiveDevServer(runtime.state);
    // State reset — pipeline alanları sıfırlanır; kalıcı kimlik korunur.
    // v15.7 (2026-05-27): pending_backend_fix + pending_migrations +
    // pending_diagnostic da reset listesine alındı (R2-01 QC bulgusu) — yeni
    // alanlar eklenince listenin tutarlı genişlemesi gerekiyor.
    gateFailStreak.clear(); // MAHKEME fix: yeni iterasyon → önceki iterasyonun parklı faz-döngü sayaçları taşınmasın.
    runtime.state = {
      ...runtime.state,
      current_phase: 1,
      closed_through: 0, // prompt 256: yeni yinelemede hiçbir faz kapanmadı
      spec_approved: false,
      spec_hash: undefined,
      tdd_compliance_score: undefined,
      dev_server_pid: undefined,
      intent_summary: undefined,
      intent_summary_raw: undefined,
      // UI tweak state'i yeni iterasyon'a sızmamalı — Phase 6 onayı sonrası
      // zaten sıfırlanıyor ama force-complete veya yarım kalan pipeline'da
      // kalmış olabilir; defensive.
      pending_ui_tweak: undefined,
      pending_ui_review: undefined,
      pending_env_block: undefined, // prompt 114: önceki iterasyonun işletim sistemi engeli parkı yeni iterasyona sızmaz
      ui_tweak_count: undefined,
      pending_backend_fix: undefined,
      fix_return: undefined, // düzeltme dönüşü işareti (prompt 46) yeni iterasyona sızmaz
      // 2026-11-28: düzeltme checkpoint'i de iterasyona özgü. Yalnız boru hattı sonunda temizleniyordu; iptal edilmiş
      // bir düzeltmeden kalırsa yeni iterasyonun ANA Faz 8 geçişi düzeltme kipi sanılıyor (repro kapısı açılıyor,
      // bağımsız düşman testi atlanıyordu).
      fix_checkpoint_ref: undefined,
      pending_migrations: undefined,
      pending_diagnostic: undefined,
      // Gerçek-app doğrulama marker'ı iterasyon-spesifik — bayat marker yeni iterasyona sızmasın.
      pending_realapp_verify: undefined,
      // v15.6: needed_phases scope iterasyon-spesifiktir — yeni iterasyonda
      // Faz 3 LLM tekrar önerir, kullanıcı tekrar onaylar.
      needed_phases: undefined,
      needed_phases_proposed: undefined,
      // Prompt 98: istenen dil yinelemeye özgü — Faz 2 yeniden hesaplar; Faz 2'yi atlayan sistem işine bayat değer sızmasın.
      requested_language: undefined,
      iteration_count: newIter,
      // Escalation (YZLLM 2026-06-11): "yeni iterasyon baştan başlamasın; önceki tecrübeler önemli; yükseltme var
      // düşürme yok." → escalation_rung'ı SIFIRLAMA — önceki iterasyonun tırmandığı seviye TAŞINIR (monotonik:
      // yalnız yükselir). İlk-ever iterasyonda unset → escalatedModelEffort/failPhase `?? firstRung()` ile cheap·low.
      // (escalation_rung BİLEREK burada set EDİLMİYOR — mevcut değer korunur.)
      // Boot-resume scope sınırı — bu iterasyonun başlangıcı (audit tail'e bağlı
      // kalmadan detectInterruptedPhase2To9 doğru scope hesaplasın).
      iteration_started_at: Date.now(),
      updated_at: Date.now(),
    };
    await saveState(runtime.state);
    syncNeededPhases(); // yeni iterasyon → kapsam sıfırlandı (Faz 3 tekrar önerecek), vurgulama kalksın
    // v15.6: yeni iterasyon — NDJSON metadata bağlamı update.
    setRecordContext({ iteration: newIter, phase: 1 });
    emitChatMessage(
      "system",
      `🔄 Yeni iterasyon başlıyor (#${newIter}). Eski spec.md/kod referans olarak korunuyor; Claude Faz 1'de Read ile bakabilir.`,
    );
    emitPhaseChanged(runtime.state.current_phase, 1, "running");
  }

  // Güvenlik/pentest SİSTEM-İŞİ (YZLLM 2026-06-19): niyet bulgudan türetildiği için Faz 1 (niyet) + Faz 2
  // (hassasiyet) ATLA, seed'lenmiş intent_summary ile doğrudan startPhase'ten (genelde Faz 3) başla.
  if (opts?.seedIntent && opts.startPhase && opts.startPhase > 1) {
    // MAHKEME CRITICAL (2026-07-18, ANA KURAL): bu dal Faz 1'i (ve oradaki tr-to-en çeviri kapısını)
    // ATLAR; intent_summary buradan Faz 3+ MAIN promptlarına gömülür. Türkçe kaynaklı seedIntent
    // (güvenlik işi metni + kuyruk [YENİDEN ELE ALMA] bloğu) main'e gitmeden İngilizceye çevrilir
    // (toEnglishForMain fail-soft: çeviri patlarsa orijinal + görünür not). intent_summary_raw
    // kullanıcı-görünür ham metin olarak TR kalır.
    const seedEn = await toEnglishForMain(opts.seedIntent);
    const iterTs = runtime.state.iteration_started_at ?? Date.now();
    // Prompt 256: gösterge ileri taşınmaz (Faz 1 ve 2 aşağıda sırayla atlama kaydıyla kapanır, faz döngüde sırası gelince başlar).
    runtime.state = {
      ...runtime.state,
      intent_summary: seedEn,
      intent_summary_raw: opts.seedIntent,
      iteration_started_at: iterTs,
      // Prompt 194: parça Faz 2'yi atlar → üst işin istenen dili (yeni yineleme sıfırlaması onu silmişti) geri yazılır.
      ...(opts.requestedLanguage ? { requested_language: opts.requestedLanguage } : {}),
      updated_at: Date.now(),
    };
    await saveState(runtime.state);
    await beginRequestIdentity(opts.task); // prompt 232: istek kimliği; prompt 165: istek tabanı (bu istekte değişenler)
    bindAgeGateToNewRequest(); // prompt 257: yeni iş açan ileri istekteki yaşa bağlı faz istisnası bu yinelemeye
    await ensurePendingIterationDir(runtime.state.project_root, iterTs).catch((e) =>
      log.warn("devs", "_pending iterasyon dizini açılamadı (non-fatal)", e),
    );
    setRecordContext({ iteration: runtime.state.iteration_count ?? 1, phase: opts.startPhase });
    emitChatMessage(
      "system",
      opts.seedMessage ??
        `🛡️ Güvenlik sistem işi Faz ${opts.startPhase}'ten ele alınıyor (niyet bulgudan türetildi; Faz 1/2 atlandı).`,
    );
    // Faz 1/2 atlanıyor ama iterasyon YENİ → gate overlay'i burada derle (kod Faz 5'te yazılacak).
    if (!(await compileIterationOverlay([opts.seedIntent], "seed-iteration"))) return;
    await skipPhasesInOrder(opts.startPhase - 1, "seeded_intent", "niyet bulgudan ya da üst işten türetildi");
    await startPhase(opts.startPhase as PhaseId, "seeded-iteration");
    return;
  }

  // Phase 1 — yeni intent başlatma. current_phase 1 ya da intent_summary yok.
  const spec = getSpec(1);
  if (!spec) {
    log.error("orchestrator", "phase 1 spec missing");
    emitError("Faz 1 spec eksik", null);
    return;
  }
  log.info("orchestrator", "phase 1 start");
  // QC A-1 (borç): non-null assert yerine explicit guard. Pre-condition
  // handleUserMessage entry'sinde sağlanır ama defansif kontrol kod okunaklığı.
  if (!runtime.state || !runtime.config) {
    emitError("Faz 1 başlayamıyor: çalışma ortamı hazır değil", null);
    return;
  }

  // Faz 0 (devs/ yapısı, YZLLM 2026-06-16): iterasyon-başı temel — TEK-KAYNAK <ts> + _pending iskeleti.
  // iteration_started_at yeni-iter dalında (yukarıda) set edilir; ilk-ever iterasyonda set EDİLMEZ →
  // burada garantile (idempotent: zaten varsa KORUNUR, yeniden damgalanmaz). Sonra devs/_pending/<ts>/
  // iskeleti açılır (birim çözümü + split sonraki fazlarda). Fail-soft: klasör açılamazsa pipeline KIRILMAZ.
  let iterTs = runtime.state.iteration_started_at;
  if (!iterTs) {
    iterTs = Date.now();
    runtime.state.iteration_started_at = iterTs;
    await saveState(runtime.state);
  }
  // Prompt 165: istek tabanı — iterasyon damgası kesinleştiği anda (yeni iterasyon ve ilk-ever iterasyon buradan geçer).
  // Prompt 232: önce denemenin istek kimliği (kuyruğa dönüp yeniden başlayan işte ilk denemenin damgası ve tabanı).
  await beginRequestIdentity(opts?.task);
  bindAgeGateToNewRequest(); // prompt 257: yeni iş açan ileri istekteki yaşa bağlı faz istisnası bu yinelemeye
  await ensurePendingIterationDir(runtime.state.project_root, iterTs).catch((e) =>
    log.warn("devs", "_pending iterasyon dizini açılamadı (non-fatal)", e),
  );

  // Gate overlay: iterasyon damgaları KESİNLEŞTİKTEN sonra, Faz 1 başlamadan önce. Bu tek nokta
  // hem yeni iterasyon (yukarıdaki reset dalı) hem ilk-ever iterasyon yolunu kapsar — ikisi de
  // buraya düşer. Derlenemezse iterasyon başlamaz (iş kuyruğa geri konur, neden görünür).
  if (!(await compileIterationOverlay([text], "develop-iteration"))) return;

  const p1 = new Phase1Controller({
    state: runtime.state,
    config: runtime.config,
    spec,
    // İzolasyon (YZLLM 2026-06-15): bu Faz 1 iş-listesindeki TEK işi işliyor →
    // konuşma geçmişini katma, öteki işi çekip birleştirme.
    isolatedIntent: true,
  });
  // Yeni niyet turu başlıyor → önceki turdan kalmış rötuş isteği bu işle ilgisizdir; kalırsa dört faz
  // sonra gelen Faz 5 koşusunu rötuş kipine sokar (deneme koşusu 7). Faz 1 bu alanı okumaz.
  if (uiTweakStaleOnEnter(runtime.state, 1)) await dropStaleUiTweak(1 as PhaseId);
  // Token çizelgesi (YZLLM 2026-06-17): Faz 1 loop DIŞINDA → cost-bucket'ı burada set et (flush sonraki geçişte).
  await logPhaseStart(runtime.state.project_root, 1); // prompt 194: faz satırı (CSV)
  await flushActivePhaseCost(runtime.state.project_root); // prompt 208: önceki kova ezilmeden kayda
  beginPhaseCost(1, runtime.state.iteration_count ?? 1);
  phaseBudgetBegin(phaseBudgetIterKey(), 1, Date.now(), askqWaitTotalMs()); // prompt 146
  try {
  runtime.lastPhase1Intent = text; // iter=1 Faz 1'i pürüzsüz tekrar koşmak için (canlı niyet)
  const result = await runController(p1, () => p1.run(text), "Niyet toplanıyor");
  log.info("orchestrator", "phase 1 end", { result });
  if (result === "complete") {
    await recordRungOutcome(1, true);
    emitChatMessage("system", "Faz 1 tamamlandı — niyet onaylandı.");
    // Intent summary'yi state'e kaydet — Phase 4 input olarak okuyacak.
    // _raw alanı Phase 1 ham özetini saklar; Faz 2 enriched üretip
    // intent_summary'ı overwrite etse bile raw değişmez (recovery için).
    const summary = p1.approvedSummary ?? runtime.state.intent_summary;
    runtime.state = {
      ...runtime.state,
      intent_summary: summary,
      intent_summary_raw: p1.approvedSummary ?? runtime.state.intent_summary_raw,
    };
    // YZLLM 2026-06-16 ("iş metni hep kısa orijinal"): Faz 1 sonrası iterationIntent'i türetilmiş (uzun)
    // intent_summary ile EZMİYORUZ — kuyruk başında set edilen kullanıcı-orijinal kısa metin (next.text) kalır.
    // Sonraki faz: P1 → P2 (ardışık akış).
    await advanceToNextPhase(1);
  } else {
    await failPhase(1, p1);
  }
  } finally {
    // Prompt 146 (inceleme bulgusu): Faz 1 dilimi dış akış döngüsü DIŞINDA açılır; Faz 1 ilerlemeden biterse (düşüş, erişim
    // beklemesi, istisna) dilim burada kapanır — yoksa boşta bekleme Faz 1'e sayılırdı.
    if (_pipelineDepth === 0) phaseBudgetPause(Date.now(), askqWaitTotalMs());
  }
}

// ===== İş kuyruğu sürücüsü (YZLLM 2026-06-14) ==========================
// "her iş Faz 1'den başlar"; çok-problem mesajı bölünüp önceliklendirilir +
// kuyruğa eklenir; işler öncelik sırasıyla TEK TEK Faz 1'den koşar; biten iş
// tarih damgalanır + KİLİTLENİR (tekrar uygulanamaz). Faz 4 sonrasına geçen her
// iş (tek bile) kuyruğa girer.
//
// SAĞLAMLIK (düşman-inceleme 2026-06-14): görev yaşam-döngüsü TEK bir tamamlanma
// yoluna (pipeline-end) bağlı DEĞİL. Pipeline her türlü çıkışta (fail/abandon/
// vazgeç/abort) sonunda `advanceToNextPhase` finally'sinde derinlik 0'a iner →
// orada `reconcileAndDrainTasks` çalışır:
//   1) currentTaskId set ama pipeline PARKLI DEĞİL (aktif askq yok) → iş gerçekten
//      bitmeden durdu (terminal fail/abort) → "dropped" damgala, kilidi serbest
//      bırak (sonsuza "running" + kuyruk-kilidi YOK). Parklıysa (askq bekliyor)
//      DOKUNMA — kullanıcı cevabıyla resume olur.
//   2) Aktif drain oturumu varsa sıradaki bekleyen AUTO işi seri işle
//      (_handlingUserMessage yeniden alınır → kullanıcı mesajıyla yarış yok).
// Manuel "İş Ekle" işleri (source=manual) auto-drain'e GİRMEZ — eski "Uygula"
// davranışı korunur. Boot'ta orphan "running" işler "pending"e geri alınır.

/** Aktif drain oturumu (kullanıcı iş gönderdi → kuyruk boşalana dek). Boot/sohbet'te false. */
let _drainActive = false;
/** Bu drain oturumunun işlediği iş id'si. Senaryo (mahkeme-doğrulandı): işin runDevelopIteration'ı DÖNER,
 *  reconcile onu 'dropped' yapıp currentTaskId=null'lar (pipeline debug'a yönlendi, park değil); AMA pipeline
 *  sonra debug fazından ilerleyip YEŞİLE ulaşır (ayrı advanceToNextPhase koşusu — startNextPendingTask'tan
 *  GEÇMEZ, bu yüzden _drainTaskId İLK işin id'sini tutmaya devam eder). Green-end'de (onTaskMaybeComplete)
 *  currentTaskId null + _drainTaskId hâlâ 'dropped' → o iş 'done'a KURTARILIR (YZLLM 2026-07-02: "iş yeşil
 *  bitti ama 'Düştü' kaldı"). startNextPendingTask set eder (yeni iş → üzerine yaz), onTaskMaybeComplete temizler. */
let _drainTaskId: string | null = null;
/** reconcileAndDrainTasks re-entrancy kilidi (eşzamanlı drain imkânsız). */
let _draining = false;

/**
 * Pipeline kullanıcı cevabı bekliyor mu (interaktif park)? Parklıysa orphan-drop
 * YAPILMAZ (iş tamamlanmadı ama düşmedi de — kullanıcı bekleniyor).
 *
 * Yeniden-inceleme #1 (KRİTİK): Faz 6 (UI incelemesi) DEFERRED modda askq AÇMAZ —
 * sadece chat'e "UI'yi incele, tamam/iptal yaz" yazıp döner. Bu askq'sız parkı
 * `pending_ui_review` bayrağı işaretler (Faz 6 BAŞARIYLA deferred dönünce set edilir;
 * controller ÇÖKERSE set EDİLMEZ → orphan-drop devreye girer, Faz 7/8 ile simetrik).
 * Eski `current_phase===6` heuristiği Faz 6 throw'unu da "park" sanıp kuyruğu sonsuza
 * kilitliyordu (round-3 regresyonu) — bayrağa bağlamak bunu kökten çözer.
 */
function isPipelineParked(): boolean {
  return (
    // İşten bağımsız açılış sorusu (model yükseltme) kuyruğu park ETMEZ (prompt 35): ona cevap verilmeden de iş sürer.
    openWorkAskqPresent() ||
    runtime.pendingErrorAnalysis !== null ||
    runtime.findingQueue !== null || // teker-teker bulgu kuyruğu aktif (fix-march ortası) → orphan-drop yok
    runtime.pendingPhaseScope !== null ||
    runtime.pendingMemoryProposal !== null ||
    runtime.pendingDast !== null ||
    runtime.pendingFullTest !== null ||
    runtime.pendingMaintenance !== null ||
    runtime.pendingPlan !== null ||
    runtime.pendingPlanEdit !== null ||
    // Durumdaki parklar: rötuş, Faz 0 sorusu, Faz 6 deferred UI-incelemesi (askq'sız park) ve prompt 114'ün işletim
    // sistemi engeli (`pending_env_block`).
    stateHeldPark(runtime.state)
  );
}

/** Kuyruğu frontend'e gönder (running/done/öncelik değişince UI tazelenir). */
async function emitQueueChangedFor(projectRoot: string): Promise<void> {
  try {
    let items = await readTasks(projectRoot);
    // Prompt 194: kuyruk her değiştiğinde parçaları biten üst işler kapanır (parçanın bittiği bütün yollar buradan geçer).
    if (await settleSplitParents(projectRoot, items)) items = await readTasks(projectRoot);
    emit("task_queue_changed", { items });
    await pieceLogSafe(() => writeTaskLogs(projectRoot, items)); // prompt 194: iki CSV kuyruktan yeniden yazılır
  } catch (err) {
    log.warn("task-queue", "emit changed failed", err);
  }
}

/** Prompt 194: son görünür CSV yazım hatası — aynı hata ikinci kez sohbete yazılmaz; başarılı yazım sıfırlar. */
let _pieceLogErrorShown: string | null = null;

/** Prompt 194: iki CSV kaydının yazımı. Yazılamazsa görünür hata (kural 4); akış durmaz, sonraki geçişte yeniden denenir. */
async function pieceLogSafe(op: () => Promise<void>): Promise<void> {
  try {
    await op();
    _pieceLogErrorShown = null;
  } catch (e) {
    const msg = String(e).slice(0, 240);
    log.warn("orchestrator", "iş parçası kaydı (CSV) yazılamadı", { error: msg });
    if (_pieceLogErrorShown !== msg) {
      _pieceLogErrorShown = msg;
      emitChatMessage("system", `⚠️ İş parçası kaydı (CSV) yazılamadı: ${msg} — akış sürüyor; kayıt sonraki geçişte yeniden denenecek.`);
    }
  }
}

/** Prompt 194: bu projede koşan kuyruk işinin kimliği (akış bir kuyruk işine bağlı değilse null). */
function currentQueueTaskId(root: string): string | null {
  return runtime.currentTaskId && (runtime.currentTaskRoot === null || runtime.currentTaskRoot === root)
    ? runtime.currentTaskId
    : null;
}

/** Prompt 194: koşan kuyruk işinin kaydı (yoksa ya da kuyruk okunamazsa undefined). */
async function currentQueueTask(root: string): Promise<TaskQueueItem | undefined> {
  const id = currentQueueTaskId(root);
  if (!id) return undefined;
  try {
    return (await readTasks(root)).find((t) => t.id === id);
  } catch (e) {
    log.warn("orchestrator", "koşan kuyruk işi okunamadı", e);
    return undefined;
  }
}

/** Prompt 194: faz geçişi başladı → koşan kuyruk işi için faz satırı (CSV). Kuyruk işine bağlı olmayan akışta satır yok. */
async function logPhaseStart(root: string, phase: number): Promise<void> {
  const taskId = currentQueueTaskId(root);
  if (!taskId) return;
  await pieceLogSafe(async () =>
    startPhaseRow(root, { taskId, phase, now: Date.now(), askqNow: askqWaitTotalMs(), items: await readTasks(root) }),
  );
}

/** Prompt 194: işin akışı bitti (tamamlandı, kuyruğa döndü, durdu, iptal, parçalara devredildi) → açık faz satırı kapanır. */
async function logPhaseRowsClose(root: string, taskId: string): Promise<void> {
  await pieceLogSafe(async () =>
    closePhaseRows(root, { taskId, now: Date.now(), askqNow: askqWaitTotalMs(), items: await readTasks(root) }),
  );
}

/**
 * Prompt 194 (Ümit'in isteği: "mycl faz 3 te her bir iş parçası başına süre tahmini versin"): Faz 3'te verilen tahmin koşan
 * kuyruk işinin kaydına yazılır (toplam ve faz başına) ve iz kaydına geçer; kuyruk ve CSV'ler tazelenir. Yazılamazsa görünür.
 */
async function recordTaskEstimate(root: string, task: TaskQueueItem, items: readonly PhaseEstimate[]): Promise<void> {
  const total = items.reduce((a, e) => a + e.ms, 0);
  try {
    await patchTask(root, task.id, { estimate_ms: total, estimate_phases: [...items] });
  } catch (e) {
    log.warn("orchestrator", "süre tahmini iş kaydına yazılamadı", e);
    emitChatMessage("system", `⚠️ ${pieceLabel(task)} için süre tahmini iş kaydına yazılamadı: ${String(e).slice(0, 160)}`);
    return;
  }
  const count = (s: PhaseEstimate["source"]): number => items.filter((e) => e.source === s).length;
  await appendAuditModule(root, {
    ts: Date.now(),
    phase: 3,
    event: "work-piece-estimate",
    caller: "mycl-orchestrator",
    detail:
      `task=${task.id}${task.parent_id !== undefined ? ` parent=${task.parent_id} sira=${task.piece_index ?? "?"}/${task.piece_count ?? "?"}` : ""}` +
      ` toplam_ms=${total} proje=${count("project")} benzer=${count("shared")} baslangic=${count("baseline")} atlanacak=${count("skipped")}`,
  }).catch((e) => log.warn("orchestrator", "work-piece-estimate denetim kaydı yazılamadı", e));
  await emitQueueChangedFor(root);
}

/**
 * Prompt 194: bölünmüş üst işleri parçalarının durumuna göre kapatır (`splitParentOutcome`): bütün parçaları bitti → "done",
 * parça kalmadı ya da biri iptal edildi/silindi → "dropped". Kapanan her üst iş için iz kaydı (`work-split-end`) ve sohbet satırı.
 * ASLA throw etmez (yazılamazsa görünür not; bir sonraki kuyruk değişikliğinde yeniden denenir). Değişiklik olduysa true.
 */
async function settleSplitParents(projectRoot: string, items: TaskQueueItem[]): Promise<boolean> {
  let changed = false;
  for (const parent of items.filter((t) => taskStatus(t) === "split")) {
    const outcome = splitParentOutcome(parent, items);
    if (outcome === "keep") continue;
    const pieces = items.filter((t) => t.parent_id === parent.id);
    const doneCount = pieces.filter((t) => taskStatus(t) === "done").length;
    const total = parent.piece_count ?? pieces.length;
    try {
      const now = Date.now();
      await patchTask(projectRoot, parent.id, outcome === "done" ? { status: "done", completed_at: now } : { status: "dropped" });
      changed = true;
      await appendAuditModule(projectRoot, {
        ts: now,
        phase: (runtime.state?.current_phase ?? 1) as PhaseId,
        event: "work-split-end",
        caller: "mycl-orchestrator",
        detail: `parent=${parent.id} sonuc=${outcome} biten=${doneCount}/${total}`,
      }).catch((e) => log.warn("orchestrator", "work-split-end denetim kaydı yazılamadı", e));
      emitChatMessage(
        "system",
        outcome === "done"
          ? `🧩 Üst iş tamamlandı: «${parent.text.slice(0, 80)}» — ${total} parçanın hepsi bitti.`
          : `🧩 Üst iş tamamlanmadan kapandı: «${parent.text.slice(0, 80)}» — ${doneCount}/${total} parça bitti; öteki parçalar iptal edildi ya da silindi.`,
      );
    } catch (e) {
      log.warn("orchestrator", "üst işin durumu güncellenemedi", e);
      emitChatMessage("system", `⚠️ Üst işin durumu güncellenemedi («${parent.text.slice(0, 60)}»): ${String(e).slice(0, 120)}`);
    }
  }
  return changed;
}

/**
 * Prompt 194: işin bitiş anı. Açık faz satırı (CSV) kapanır; iz kaydına (`work-piece-end`) ve sohbete adı, süre ve tahminle tek
 * satır (ek karar: bölünmeyen iş tek iş parçası sayılır). Kuyruk okunamazsa yalnız log (iş zaten kaydedildi).
 */
async function notePieceEnd(
  projectRoot: string,
  taskId: string,
  outcome: "done" | "requeued" | "dropped" | "stopped",
  reason?: string,
): Promise<void> {
  // Her iş için (parça olsun olmasın): açık faz satırı kapanır — sonuç denetim kaydından (CSV, madde 4).
  await logPhaseRowsClose(projectRoot, taskId);
  let task: TaskQueueItem | undefined;
  try {
    task = (await readTasks(projectRoot)).find((t) => t.id === taskId);
  } catch (e) {
    log.warn("orchestrator", "iş parçası bitiş satırı: kuyruk okunamadı", e);
    return;
  }
  if (!task) return;
  const now = Date.now();
  const elapsedMs = task.started_at ? Math.max(0, (outcome === "done" ? (task.completed_at ?? now) : now) - task.started_at) : undefined;
  const elapsed = elapsedMs !== undefined ? `süre ${fmtMinutes(elapsedMs)} dk` : "süre bilinmiyor";
  const est = task.estimate_ms !== undefined ? `tahmin ~${fmtMinutes(task.estimate_ms)} dk` : "tahmin yok";
  const label = pieceLabel(task);
  const line =
    outcome === "done"
      ? `✅ ${label} bitti — ${elapsed} (${est}).`
      : outcome === "requeued"
        ? `↩️ ${label} tamamlanamadı — kuyruğa döndü (deneme ${task.attempts ?? 0}/${MAX_TASK_AUTO_RETRIES}; ${elapsed}, ${est}).`
        : outcome === "dropped"
          ? `⏹ ${label} iptal edildi (${elapsed}, ${est})` +
            (task.parent_id !== undefined
              ? " — üst işin bekleyen parçaları kuyrukta duruyor; hepsini durdurmak için kuyruktan üst işi sil."
              : ".")
          : `⏸️ ${label} durdu — kuyrukta bekliyor (${elapsed}, ${est}).`;
  emitChatMessage("system", line);
  await appendAuditModule(projectRoot, {
    ts: now,
    phase: (runtime.state?.current_phase ?? 1) as PhaseId,
    event: "work-piece-end",
    caller: "mycl-orchestrator",
    detail:
      `piece=${task.id} parent=${task.parent_id ?? task.id} sira=${task.piece_index ?? 1}/${task.piece_count ?? 1} sonuc=${outcome}` +
      ` sure_ms=${elapsedMs ?? "?"} tahmin_ms=${task.estimate_ms ?? "?"}` +
      (reason ? ` neden=${reason.replace(/\s+/g, " ").slice(0, 160)}` : ""),
  }).catch((e) => log.warn("orchestrator", "work-piece-end denetim kaydı yazılamadı", e));
}

/**
 * Prompt 194: kullanıcı bölünmüş üst işi kuyruktan sildi → bekleyen parçaları da düşer (otomatik koşmaz). Koşan parça
 * durdurulmaz (koşan işi silme yolu yok); nasıl durdurulacağı görünür söylenir.
 */
async function dropPendingPiecesOf(projectRoot: string, parentId: string, before: TaskQueueItem[]): Promise<void> {
  const parent = before.find((t) => t.id === parentId);
  if (!parent || taskStatus(parent) !== "split") return;
  const pieces = before.filter((t) => t.parent_id === parentId);
  const pending = pieces.filter((t) => taskStatus(t) === "pending");
  for (const p of pending) await patchTask(projectRoot, p.id, { status: "dropped" });
  const running = pieces.find((t) => taskStatus(t) === "running");
  await appendAuditModule(projectRoot, {
    ts: Date.now(),
    phase: (runtime.state?.current_phase ?? 1) as PhaseId,
    event: "work-split-cancel",
    caller: "user",
    detail: `parent=${parentId} dusen=${pending.length}${running ? ` kosan=${running.id}` : ""}`,
  }).catch((e) => log.warn("orchestrator", "work-split-cancel denetim kaydı yazılamadı", e));
  emitChatMessage(
    "system",
    `🧩 Üst iş silindi: «${parent.text.slice(0, 60)}» — bekleyen ${pending.length} parçası da düştü.` +
      (running ? ` Şu an koşan ${pieceLabel(running)} sürüyor; durdurmak için sohbete \`iptal\` yaz.` : ""),
  );
}

/**
 * develop_new_or_iter girişi: ham talebi böl+önceliklendir+kuyruğa ekle (auto/
 * pending), drain oturumunu aç, sonra en yüksek öncelikli AUTO işi başlat (bu
 * çağrı handleUserMessage kilidi altında → ilk iş seri koşar). Kalan işler
 * pipeline bitince reconcileAndDrainTasks ile zincirlenir. Tek iş de kuyruğa
 * girer (Rule 3: Faz 4 sonrasına geçen her iş, tek bile).
 */
async function driveWorkQueue(rawText: string): Promise<void> {
  if (!runtime.state || !runtime.config) {
    emitError("Aktif proje yok", null);
    return;
  }
  const root = runtime.state.project_root;
  // Increment 3: çok-problem anlama + öneme göre sıralama → kuyruğa (auto/pending).
  const { enqueued, matchedExisting } = await intakeTasks(runtime.config, root, rawText);
  await emitQueueChangedFor(root);
  const noTaskNotice = _noTaskNotice;
  _noTaskNotice = null;
  // Prompt 188: iletiden çıkan işlerin HEPSİ kuyrukta zaten olan işlerle eşleştiyse (koşabilir işin aynısı ya da
  // canlandırılan tavandaki iş) yeni iş eklenmiş gibi aynı korumalardan geçilir. Eskiden burada dönülüyordu: iş hemen
  // başlamıyor, ancak canlılık bekçisi (3 dakikada bir) sürüyordu. İletiden hiç iş çıkmadıysa (salt onay) bugünkü gibi.
  const matchedOnly = enqueued.length === 0 && matchedExisting > 0;
  if (enqueued.length === 0 && !matchedOnly) {
    // chat emniyet ağından gelindiyse "ele alıyorum" denmişti → sessiz kalma (selamlaşma/teşekkür bölücüde boş döner).
    if (noTaskNotice) emitChatMessage("system", noTaskNotice);
    return; // boş/yalnız-boşluk talep → iş yok
  }
  _drainActive = true; // drain oturumu açık (yeni işler eklendi ya da iletideki iş kuyrukta bekliyor)
  // Yeniden-inceleme #4/#8: zaten çalışan/parkta bir kuyruk işi varsa (currentTaskId
  // set — örn. Faz 6'da inceleme bekleyen iş) YENİ işi BAŞLATMA, yalnız kuyruğa ekle.
  // currentTaskId'yi ezmek parkta bekleyen işi sessizce orphan ederdi. O iş bitince
  // reconcileAndDrainTasks bu yeni işleri öncelik sırasıyla çeker.
  // TEK AKIŞ KURALI (2026-11-28): kuyruk işi kaydı olmadan süren bir akış (açılıştaki kendiliğinden sürdürme)
  // varken de yeni iş BAŞLATILMAZ — runDevelopIteration çalışan akışın durumunu sıfırlardı. Akış bitince
  // advanceToNextPhase'in finally'sindeki uzlaştırma kuyruğu çeker.
  // Prompt 114: işletim sistemi engeli parkı kuyruk işine bağlı olmasa da yeni işi başlatmaz (akış `devam` bekliyor).
  if (runtime.currentTaskId || flowRunningElsewhere() || runtime.state.pending_env_block) {
    // 2026-11-28 (koşu 35): çalışan iş kullanıcının cevabını bekliyorsa ileti bunu ve hangi cevabın akışı sürdüreceğini söyler.
    const waiting = parkWaitingKind(runtime.state, getActiveAskq() !== null);
    emitChatMessage("system", queuedBehindParkedMessage(enqueued.length, waiting, matchedOnly));
    return;
  }
  // Prompt 198: iletinin işleri bir üst işin parçaları olduysa satırı ileti girişi yazdı (parçalar ve paralel küme yolu).
  if (enqueued.length > 1 && enqueued.some((t) => t.parent_id === undefined)) {
    emitChatMessage(
      "system",
      `📥 ${enqueued.length} ayrı iş tespit edildi + öneme göre sıralandı — en yüksek öncelikten başlayıp sırayla, her biri Faz 1'den işlenecek.`,
    );
  }
  // İlk işi ŞİMDİ başlat (handleUserMessage kilidi altında → seri). Kalan zincir
  // pipeline-end → advanceToNextPhase finally → reconcileAndDrainTasks ile sürer.
  const started = await startNextPendingTask();
  // Prompt 188: yalnız eşleşen işler varken hiçbir iş başlamadıysa sessiz kalma (yeni iş eklenen yolda davranış aynı).
  if (!started && matchedOnly) emitChatMessage("system", MATCHED_TASK_NOT_STARTED);
}

/**
 * İş-listesindeki en yüksek öncelikli bekleyen işi "running" işaretleyip Faz
 * 1'den başlatır. Tamamlanma damgası (done) pipeline-end'de (`onTaskMaybeComplete`)
 * vurulur. Çağıran MUTLAKA _handlingUserMessage kilidini tutmalı (seri garanti).
 * Çalıştırdıysa true, bekleyen iş yoksa/canlı iş varsa false döner.
 *
 * YZLLM 2026-06-15 ("iş listesindekileri sıra sıra pipeline'dan geçirsin sistem;
 * böyle kullanılsın MyCL"): manuel/auto AYRIMI YOK — kaynağı ne olursa olsun
 * (İş Ekle ya da çok-problem intake) bekleyen HER iş sırayla işlenir.
 */
// ⚡ Paralel küme tek-atış emniyeti (2026-07-16): başarısız kümedeki işler bir daha KÜMEYE girmez
// (sıralı işlenir) → sonsuz yeniden-kümeleme döngüsü imkânsız. Proje değişince temizlenir.
const _batchFailedIds = new Set<string>();
// Görünür-atlama throttle'ı: aynı neden art arda spam olmasın (drain her iş sonunda yeniden dener).
let _lastBatchSkipNotice = "";
async function batchSkipNotice(reason: string): Promise<void> {
  log.info("orchestrator", "paralel küme atlandı → sıralı akış", { reason });
  if (reason === _lastBatchSkipNotice) return;
  _lastBatchSkipNotice = reason;
  emitChatMessage("system", `⚡ Paralel kümeleme bu tur uygulanmadı: ${reason}.`);
  // Prompt 198: neden sohbetle birlikte denetim kaydına da yazılır (aynı süzgeç: art arda aynı neden bir kez).
  const root = runtime.state?.project_root;
  if (!root) return;
  await appendAuditModule(root, {
    ts: Date.now(),
    phase: (runtime.state?.current_phase ?? 1) as PhaseId,
    event: "task-batch-skip",
    caller: "mycl-orchestrator",
    detail: reason.replace(/\s+/g, " ").slice(0, 200),
  }).catch((e) => log.warn("orchestrator", "task-batch-skip denetim kaydı yazılamadı", e));
}

/**
 * ⚡ Kuyruktan paralel iş kümesi başlatmayı DENE (2026-07-16, "orta yol" — KULLANICI KARARI).
 * FAIL-CLOSED her kenarda: bayrak kapalı / <2 uygun iş / git yok / kirli ağaç / hakem bölemedi /
 * worker-birleştirme hatası → false (caller SIRALI devam eder; hiçbir iş kaybolmaz).
 * Başarıda: işler running, kod paralel worktree'lerde yazılıp birleştirilir, kalite fazları
 * (9→17, Faz 6 dahil) birleşik sonuçta TEK SEFER eksiksiz koşar (kaldırılan Çoklu Ajan Seçimi emsali).
 * Çağıran _handlingUserMessage kilidini tutmalı (startNextPendingTask sözleşmesi).
 */
async function tryStartTaskBatch(): Promise<boolean> {
  if (!runtime.state || !runtime.config) return false;
  if (runtime.config.features.parallel_task_batching !== true) return false;
  if (runtime.currentTaskId || runtime.currentBatch) return false;
  const root = runtime.state.project_root;
  const queued = await readTasks(root).catch(() => [] as TaskQueueItem[]);
  // Prompt 194: iş parçaları sıralıdır (her parça öncekilere dayanır) ve öteki işlerin önündedir → bekleyen parça varken küme
  // kurulmaz, sıradaki parça sıralı yoldan koşar; parça hiçbir kümeye girmez.
  if (hasRunnablePiece(queued)) return false;
  const pending = queued
    // MAHKEME CRITICAL (2026-07-18): attempts tavanı SIRALI seçimle aynı — tavanlı iş kümeye de girmez
    // (aksi halde 'otomatik seçilmez' garantisi paralel yoldan deliniyordu, attempts sınırsız artıyordu).
    .filter((t) => taskStatus(t) === "pending" && t.parent_id === undefined && !_batchFailedIds.has(t.id) && (t.attempts ?? 0) < MAX_TASK_AUTO_RETRIES)
    .sort(
      (a, b) =>
        (a.priority ?? Number.POSITIVE_INFINITY) - (b.priority ?? Number.POSITIVE_INFINITY) || a.ts - b.ts,
    )
    .slice(0, MAX_BATCH);
  if (pending.length < 2) return false;
  // Ön koşul: git + TEMİZ ağaç — worktree yalnız COMMIT'li kodu görür (silinen risk-fix-parallel dersi).
  const gitOk =
    (await isGitRepo(root).catch(() => false)) && (await isWorkingTreeClean(root).catch(() => false));
  if (!gitOk) {
    // MAHKEME MEDIUM (görünürlük): bayrak AÇIKKEN kullanıcı neden paralel olmadığını görsün —
    // aynı neden tekrarlanırsa spam olmasın (throttle).
    await batchSkipNotice("git deposu değil ya da kaydedilmemiş değişiklik var — işler sıralı işleniyor");
    return false;
  }
  // LLM hakem önerir, DETERMİNİSTİK kapı (shouldParallelize) karar verir — fail-closed.
  const candidates = await judgeBatch(runtime.config, pending, root).catch((e: unknown) => {
    log.warn("orchestrator", "küme hakemi hatası → sıralı akış", e);
    return null;
  });
  if (!candidates) {
    await batchSkipNotice("bekleyen işler bağımsız/ayrık bulunamadı — işler sıralı işleniyor (güvenli taraf)");
    return false;
  }
  // Gate overlay: bu yol runDevelopIteration'dan GEÇMEZ (kod doğrudan worktree'lerde yazılır) →
  // derleme burada, işler "running" damgalanmadan ÖNCE. Kümedeki işlerin metinleri TEK overlay'de
  // birleşir: birleştirilmiş sonuç tek bir kalite akışından (Faz 9-17) geçtiği için kısıt da tektir.
  // Derlenemezse hiçbir işe dokunulmamış olur; compileIterationOverlay drain'i kapattığı için
  // çağıran sıralı yola da düşmez (aynı hata iki kez anlatılmaz).
  if (!(await compileIterationOverlay(candidates.map((c) => taskIntentText(c.task)), "parallel-batch"))) {
    return false;
  }
  const now = Date.now();
  for (const c of candidates) {
    await patchTask(root, c.task.id, { status: "running", started_at: now });
  }
  await emitQueueChangedFor(root);
  emitChatMessage(
    "system",
    `⚡ ${candidates.length} bağımsız iş PARALEL çalışıyor (izole worktree'lerde): ` +
      candidates.map((c) => `_"${c.task.text.slice(0, 60)}"_`).join(", "),
  );
  await appendAuditModule(root, {
    ts: now,
    phase: runtime.state.current_phase,
    event: "task-batch-start",
    caller: "mycl-orchestrator",
    detail: `n=${candidates.length} ids=${candidates.map((c) => c.task.id.slice(0, 8)).join(",")}`,
  }).catch(() => {});
  _escalateAcceptChain = 0; // per-iş escalate bütçesi (startNextPendingTask sözleşmesiyle aynı)
  _inspectorUnavailableChain = 0;
  const outcome = await runParallelModules(
    root,
    candidatesToModules(candidates),
    { enabled: true },
    makeScopedCodegenWorker(runtime.config, runtime.state),
  );
  if (!outcome.parallel || !outcome.ok) {
    // Geri al: işler pending'e döner + tek-atış fail-set → SIRALI devam (hiçbir iş kaybolmaz).
    for (const c of candidates) {
      _batchFailedIds.add(c.task.id);
      await patchTask(root, c.task.id, { status: "pending" });
    }
    await emitQueueChangedFor(root);
    emitChatMessage(
      "system",
      `⚠️ Paralel deneme başarısız (${outcome.reason}) — işler kuyruğa geri kondu, SIRALI işlenecek (kayıp yok).`,
    );
    await appendAuditModule(root, {
      ts: Date.now(),
      phase: runtime.state.current_phase,
      event: "task-batch-fallback",
      caller: "mycl-orchestrator",
      detail: outcome.reason.slice(0, 180),
    }).catch(() => {});
    return false;
  }
  runtime.currentBatch = {
    taskIds: candidates.map((c) => c.task.id),
    filesByTask: outcome.integratedByModule ?? {},
  };
  // MAHKEME dürüstlük düzeltmesi (2026-07-16): birleşik koşu Faz 9'DAN başlar (advanceToNextPhase(8)
  // → 9 dahil: düşman gözlü risk incelemesi birleşik sonucu görür) + 10-17. Faz 6 (kullanıcı UI
  // incelemesi) bu birleşik koşuda YOKTUR — bunu GÖRÜNÜR söyle (sessiz atlama yok, KATI #4).
  emitChatMessage(
    "assistant",
    `⚡ Paralel küme birleştirildi (${outcome.reason}). Kalite fazları (9-17: risk incelemesi + mekanik kapılar + E2E) birleşik sonuç üstünde koşuyor. ` +
      `Not: bu birleşik koşuda Faz 6 UI incelemesi otomatik açılmaz — görsel incelemek istersen sonunda "▶ Çalıştır" veya 🧪 Full Test kullan.`,
  );
  // Anlamsal bütünlük review'ı (kaldırılan Çoklu Ajan Seçimi emsali) — bloklamaz.
  try {
    const review = await reviewMergedModules(runtime.config, root, outcome.integratedFiles ?? []);
    emitChatMessage("assistant", formatReview(review));
  } catch (e) {
    log.warn("orchestrator", "küme anlamsal review hatası (non-blocking)", e);
  }
  // Faz 9'dan itibaren (PHASE_TRANSITIONS[8]=9): risk incelemesi DAHİL — emsalden (kaldırılan Çoklu Ajan Seçimi
  // advanceToNextPhase(9) = yalnız 10-17) bilinçli GÜÇLENDİRME (mahkeme bulgusu: 9 atlanıyordu).
  // Prompt 256: birleşik koşu yeni iştir (sayı 0); Faz 1–8 sırayla "kümede parça parça yapıldı" kaydıyla kapanır, Faz 9 sırası gelince başlar.
  runtime.state = { ...runtime.state, closed_through: 0 };
  await skipPhasesInOrder(8, "parallel_batch", "parçalar paralel kümede yazılıp birleştirildi");
  await startPhase(9 as PhaseId, "parallel-batch-merge");
  return true;
}

// ── Prompt 195: iş parçalarının paralel kümesi ──
// Ümit (2026-12-07): "worktree açıksa ve o iş parçası paralel geliştirmeye uygunsa, git worktree kullanarak paralel geliştirir ve
// o işin tüm parçaları bitince merge eder. merge ettikten sonra tekrar test etmesi gerekir. hata çıkarsa ilgili iş parçasını faz 0
// ile debug eder. bu paragraftakilerin hepsi worktree açıksa yapılır." Danışman kararı (B): her parça Faz 3–7'yi bugünkü gibi
// sırayla koşar (spec onayı ve Faz 6 her parçada), Faz 8 girdisi parçanın kaydında bekler; son üye Faz 8'e gelince bütün üyelerin
// kodu var olan motorla (module-parallel) çalışma ağacının anlık görüntüsünden kurulan worktree'lerde paralel yazılır, birleşik
// sonuç Faz 9–17'den bir kez geçer. Kapsamı ayrık olmayan parça kümeye girmez, ötekilerden sonra bugünkü tam yolla koşar.

/** Prompt 195: Faz 7 → 8 geçişinde parçanın yolu — bugünkü Faz 8, kodunu kümeye bırakıp bekleme, ya da kümenin kodunu yazma. */
type PieceBatchStep =
  | { kind: "normal" }
  | { kind: "stage"; task: TaskQueueItem }
  | { kind: "ready"; current: TaskQueueItem; staged: TaskQueueItem[] };

/**
 * Prompt 233: şu anki kuyruk işi bir iş parçası mı (kaydında üst iş var). Faz 8 iş parçalarında yerel yazarı kullanmaz.
 * Kuyruk okunamazsa parça sayılır (kuşkuda bugünkü uzak yazar; Faz 8 nedenini sohbete yazar).
 */
async function currentTaskIsPiece(root: string): Promise<boolean> {
  const id = currentQueueTaskId(root);
  if (!id) return false;
  try {
    return (await readTasks(root)).find((t) => t.id === id)?.parent_id !== undefined;
  } catch (e) {
    log.warn("orchestrator", "iş parçası mı: kuyruk okunamadı → parça sayıldı", e);
    return true;
  }
}

/** Parça sırası (üst işte 1'den). */
function byPieceIndex(a: TaskQueueItem, b: TaskQueueItem): number {
  return (a.piece_index ?? 0) - (b.piece_index ?? 0);
}

/** Prompt 195: parça kümeden çıkar (üyelik silinir, tek atış: bu oturumda yeniden kümelenmez); kodu bugünkü yoldan yazılır. */
async function leavePieceBatch(root: string, task: TaskQueueItem, reason: string): Promise<void> {
  _batchFailedIds.add(task.id);
  await patchTask(root, task.id, { batch_scope: null }).catch((e) => log.warn("orchestrator", "küme üyeliği silinemedi", e));
  emitChatMessage("system", `ℹ️ ${pieceLabel(task)} paralel kümeden çıktı (${reason}) — kodu bugünkü yoldan, sırayla yazılıyor.`);
  await appendAuditModule(root, {
    ts: Date.now(),
    phase: 8,
    event: "piece-batch-leave",
    caller: "mycl-orchestrator",
    detail: `piece=${task.id} neden=${reason.replace(/\s+/g, " ").slice(0, 160)}`,
  }).catch((e) => log.warn("orchestrator", "piece-batch-leave denetim kaydı yazılamadı", e));
  await emitQueueChangedFor(root);
}

/**
 * Prompt 198: iş parçasının paralel kümesi kurulmadı — nedeni denetim kaydına (`piece-batch-skip`) ve sohbete yazılır (deneme
 * 186'da küme kurulmayan koşuda hiçbir satır yoktu). Karar parça başına Faz 7 → 8 geçişinde bir kez verilir; tekrar süzgeci yok.
 */
async function pieceBatchSkip(root: string, task: TaskQueueItem | undefined, reason: string): Promise<void> {
  log.info("orchestrator", "parça kümesi kurulmadı → sıralı akış", { task: task?.id, reason });
  emitChatMessage(
    "system",
    `⚡ ${task ? pieceLabel(task) : "Bu iş"} için paralel küme kurulmadı: ${reason} — kodu bugünkü yoldan, sırayla yazılıyor.`,
  );
  await appendAuditModule(root, {
    ts: Date.now(),
    phase: 7,
    event: "piece-batch-skip",
    caller: "mycl-orchestrator",
    detail: `piece=${task?.id ?? "?"} neden=${reason.replace(/\s+/g, " ").slice(0, 200)}`,
  }).catch((e) => log.warn("orchestrator", "piece-batch-skip denetim kaydı yazılamadı", e));
}

/**
 * Prompt 195: Faz 7 → 8 geçişinde (kod yazılmadan) üyelik kararı. Parçanın ve ondan SONRA gelen bekleyen parçaların (aynı üst
 * iş, en çok MAX_BATCH) kapsamlarını var olan hakem önerir, kesin kapı (`shouldParallelize`) ve ardışıklık kuralı (`piecePrefix`)
 * karar verir. Küme kurulursa üyelerin kapsamı kayda yazılır ve güncel kuyruk döner; kurulmazsa null (bugünkü yol, görünür not).
 */
async function formPieceBatch(cfg: MyclConfig, root: string, task: TaskQueueItem, items: TaskQueueItem[]): Promise<TaskQueueItem[] | null> {
  const later = items
    .filter(
      (t) =>
        t.id !== task.id &&
        t.parent_id === task.parent_id &&
        (t.piece_index ?? 0) > (task.piece_index ?? 0) &&
        taskStatus(t) === "pending" &&
        !isStagedPiece(t) &&
        t.batch_scope === undefined &&
        !_batchFailedIds.has(t.id) &&
        (t.attempts ?? 0) < MAX_TASK_AUTO_RETRIES,
    )
    .sort(byPieceIndex);
  if (later.length === 0) {
    await pieceBatchSkip(root, task, "kümeye girecek sonraki bekleyen iş parçası yok");
    return null;
  }
  if (!(await isGitRepo(root).catch(() => false))) {
    await pieceBatchSkip(root, task, "proje bir git deposu değil");
    return null;
  }
  const ordered = [task, ...later].slice(0, MAX_BATCH);
  let judgeError = "";
  const candidates = await judgeBatch(cfg, ordered, root, PIECE_JUDGE_NOTE).catch((e: unknown) => {
    log.warn("orchestrator", "parça kümesi hakemi hatası → sıralı akış", e);
    judgeError = String(e).slice(0, 120);
    return null;
  });
  const members = piecePrefix(ordered, candidates);
  if (!members) {
    await pieceBatchSkip(
      root,
      task,
      judgeError
        ? `kapsam hakemi hata verdi (${judgeError})`
        : candidates
          ? "ayrık bulunan parçalar bu parçadan başlayan ardışık bir dizi değil"
          : "kapsam hakemi sıradaki parçalar için ayrık kapsam önermedi ya da yanıtı alınamadı (güvenli taraf)",
    );
    return null;
  }
  for (const m of members) await patchTask(root, m.task.id, { batch_scope: m.scope_paths });
  await appendAuditModule(root, {
    ts: Date.now(),
    phase: 7,
    event: "piece-batch-formed",
    caller: "mycl-orchestrator",
    detail: members.map((m) => `${m.task.id.slice(0, 8)}=[${m.scope_paths.join(",")}]`).join(" ").slice(0, 300),
  }).catch((e) => log.warn("orchestrator", "piece-batch-formed denetim kaydı yazılamadı", e));
  emitChatMessage(
    "system",
    `⚡ ${members.length} iş parçasının kapsamı ayrık bulundu: ${members.map((m) => pieceLabel(m.task)).join(", ")}. ` +
      "Her biri Faz 7'ye kadarki fazları (spec onayı ve arayüz incelemesi dahil) sırayla koşacak; kodları son parça Faz 8'e gelince izole " +
      "worktree'lerde paralel yazılıp birleştirilecek, birleşik sonuç Faz 9–17'den bir kez geçecek.",
  );
  await emitQueueChangedFor(root);
  return readTasks(root);
}

/**
 * Prompt 195: Faz 7 → 8 geçişinin parça kümesi kararı (soru sormaz; davranış onayı Faz 8 dalında bugünkü yerinde sorulur).
 * Ayar kapalı, parça değil, düzeltme kipi ya da küme koşuyorsa bugünkü yol. Üye değilse üyelik denenir. Kümede kodu henüz
 * yazılmayı bekleyecek (Faz 3–7'si bitmemiş) üye varsa bu parça bekler ("stage"); yoksa kümenin kodu şimdi yazılır ("ready").
 */
async function planPieceBatch(state: State, cfg: MyclConfig): Promise<PieceBatchStep> {
  if (cfg.features.parallel_task_batching !== true || runtime.currentBatch) return { kind: "normal" };
  // Faz 0'ın düzeltme yönlendirmesi (Faz 8 düzeltme kipi) yeni parça kodu değildir.
  if (state.pending_backend_fix || state.fix_checkpoint_ref) return { kind: "normal" };
  const root = state.project_root;
  const id = currentQueueTaskId(root);
  if (!id) return { kind: "normal" };
  let items: TaskQueueItem[];
  try {
    items = await readTasks(root);
  } catch (e) {
    log.warn("orchestrator", "parça kümesi: kuyruk okunamadı → bugünkü yol", e);
    await pieceBatchSkip(root, undefined, `iş kuyruğu okunamadı (${String(e).slice(0, 120)})`);
    return { kind: "normal" };
  }
  let task = items.find((t) => t.id === id);
  if (!task || task.parent_id === undefined) return { kind: "normal" };
  if (_batchFailedIds.has(task.id)) {
    await pieceBatchSkip(root, task, "parça bu oturumda paralel kümeden çıkmıştı");
    return { kind: "normal" };
  }
  if (task.batch_scope === undefined) {
    const formed = await formPieceBatch(cfg, root, task, items);
    if (!formed) return { kind: "normal" };
    items = formed;
    task = items.find((t) => t.id === id);
    if (!task || task.batch_scope === undefined) return { kind: "normal" };
  }
  // Faz 7'nin ürettiği veritabanı göçünü Faz 8 uygular; worktree'deki ajan uygulayamaz (komut çalıştırma yasağı).
  if (state.pending_migrations && state.pending_migrations.length > 0) {
    await leavePieceBatch(root, task, "Faz 7 veritabanı göçü üretti; göçü Faz 8 uygular");
    return { kind: "normal" };
  }
  const members = items.filter((t) => t.id !== id && t.parent_id === task!.parent_id && t.batch_scope !== undefined);
  const waiting = members.filter(
    (t) => taskStatus(t) === "pending" && !isStagedPiece(t) && (t.attempts ?? 0) < MAX_TASK_AUTO_RETRIES,
  );
  if (waiting.length > 0) return { kind: "stage", task };
  const staged = members.filter(isStagedPiece).sort(byPieceIndex);
  if (staged.length === 0) {
    await leavePieceBatch(root, task, "kümede kodunu bekleyen başka parça kalmadı");
    return { kind: "normal" };
  }
  return { kind: "ready", current: task, staged };
}

/** Prompt 195: parçanın Faz 8 girdisi — onaylı spec, davranış onayı ve dil notları, istek tabanı, "dokunma" denen ölçütler. */
async function pieceCodeInput(state: State): Promise<PieceCodeInput> {
  const spec = await readSpecForGate(state);
  let refused: string[] = [];
  try {
    refused = refusedAcIds(spec, await readBehaviorConsent(state.project_root), state.iteration_count ?? 1);
  } catch (e) {
    // Onay kaydı okunamazsa ölçüt dışlanmaz (Faz 8'in kendi kuralı: yanlış düşüş olabilir ama sessiz geçiş olmaz).
    log.warn("orchestrator", "parça Faz 8 girdisi: davranış onayı okunamadı", e);
  }
  const noPaths = state.behavior_consent_no_paths ?? [];
  const note = [
    state.pending_edd_context_note ?? "",
    state.pending_behavior_consent_note ?? "",
    noPaths.length > 0 ? `Do NOT modify these files (the user refused changing their existing behavior): ${noPaths.join(", ")}` : "",
    languageRequirementLine(state.requested_language, false),
  ]
    .map((x) => x.trim())
    .filter((x) => x.length > 0)
    .join("\n\n");
  const baseOk = Boolean(state.iteration_base_ref) && state.iteration_base_ts === state.iteration_started_at;
  return {
    spec,
    note,
    ...(baseOk ? { base_ref: state.iteration_base_ref } : {}),
    ...(refused.length > 0 ? { refused_acs: refused } : {}),
  };
}

/**
 * Prompt 195: parça Faz 3–7'yi bitirdi; Faz 8 girdisi kaydına yazılır, parça "pending" olarak bekler (sıradaki iş olarak
 * seçilmez) ve akış sıradaki parçaya devredilir. Yazılamazsa false (çağıran bugünkü Faz 8'i koşar; görünür not).
 */
async function stagePieceCode(state: State, task: TaskQueueItem): Promise<boolean> {
  const root = state.project_root;
  let input: PieceCodeInput;
  try {
    input = await pieceCodeInput(state);
    await patchTask(root, task.id, { status: "pending", code_input: input });
  } catch (e) {
    log.warn("orchestrator", "parçanın Faz 8 girdisi kaydedilemedi", e);
    await leavePieceBatch(root, task, `Faz 8 girdisi kaydedilemedi: ${String(e).slice(0, 120)}`);
    return false;
  }
  await logPhaseRowsClose(root, task.id); // Faz 7 satırı kapanır; Faz 8 satırı kodu yazılırken açılır
  await appendAuditModule(root, {
    ts: Date.now(),
    phase: 8,
    event: "work-piece-staged",
    caller: "mycl-orchestrator",
    detail: `piece=${task.id} parent=${task.parent_id ?? task.id} sira=${task.piece_index ?? 1}/${task.piece_count ?? 1} spec_chars=${input.spec.length}`,
  }).catch((e) => log.warn("orchestrator", "work-piece-staged denetim kaydı yazılamadı", e));
  emitChatMessage(
    "system",
    `⏸️ ${pieceLabel(task)}: Faz 7'ye kadarki fazlar bitti; kodu kümenin öteki parçalarıyla birlikte paralel yazılacak (Faz 8 girdisi kaydında ` +
      "bekliyor). Sıradaki parça başlıyor.",
  );
  handOffToPieces();
  await emitQueueChangedFor(root);
  return true;
}

/** Prompt 195: kümenin kodu yazılamadı → bekleyen üyeler Faz 3'ten sırayla yeniden koşar, son üye bugünkü Faz 8'e geçer. */
async function abandonPieceBatch(root: string, step: { current: TaskQueueItem; staged: TaskQueueItem[] }, reason: string): Promise<void> {
  for (const t of step.staged) {
    _batchFailedIds.add(t.id);
    await patchTask(root, t.id, { code_input: null, batch_scope: null }).catch((e) =>
      log.warn("orchestrator", "bekleyen parçanın Faz 8 girdisi silinemedi", e),
    );
  }
  _batchFailedIds.add(step.current.id);
  await patchTask(root, step.current.id, { batch_scope: null }).catch((e) => log.warn("orchestrator", "küme üyeliği silinemedi", e));
  emitChatMessage(
    "system",
    `⚠️ İş parçalarının kodu paralel yazılamadı (${reason.slice(0, 200)}) — ${pieceLabel(step.current)} kodu şimdi bugünkü ` +
      `Faz 8'le yazılıyor; bekleyen ${step.staged.length} parça kendi başlangıç fazından sırayla yeniden koşacak (kayıp yok).`,
  );
  await appendAuditModule(root, {
    ts: Date.now(),
    phase: 8,
    event: "piece-batch-fallback",
    caller: "mycl-orchestrator",
    detail: reason.replace(/\s+/g, " ").slice(0, 200),
  }).catch((e) => log.warn("orchestrator", "piece-batch-fallback denetim kaydı yazılamadı", e));
  await emitQueueChangedFor(root);
}

/**
 * Prompt 195: kümenin son üyesi Faz 8'de — bütün üyelerin kodu var olan motorla paralel yazılır. Worktree'ler çalışma ağacının
 * anlık görüntüsünden kurulur (MyCL var olan projede commit atmaz; önceki parçaların arayüz dosyaları da orada). Birleşince birleşik
 * spec yazılır (ölçüt numaraları kaydırılmış; Faz 9–17 bunu okur), bekleyen üyeler kümenin işleri olarak "running" olur.
 * Motor kodu yazamadıysa "fallback" (çağıran `abandonPieceBatch` + bugünkü Faz 8).
 */
async function runPieceBatchCode(
  state: State,
  cfg: MyclConfig,
  step: { current: TaskQueueItem; staged: TaskQueueItem[] },
): Promise<{ kind: "fallback"; reason: string } | { kind: "merged"; state: State; files: string[]; check: MergedPiecesCheck }> {
  const root = state.project_root;
  let own: PieceCodeInput;
  try {
    own = await pieceCodeInput(state);
  } catch (e) {
    return { kind: "fallback", reason: `son parçanın spec'i okunamadı: ${String(e).slice(0, 120)}` };
  }
  const ownInput = own;
  const members = [...step.staged, step.current].sort(byPieceIndex);
  const inputOf = (t: TaskQueueItem): PieceCodeInput => (t.id === step.current.id ? ownInput : t.code_input!);
  const specMembers = members.map((t) => ({ label: pieceLabel(t), spec: inputOf(t).spec, acIds: parseAcIds(inputOf(t).spec) }));
  const combined = combinePieceSpecs(specMembers);
  const parentText = (await readTasks(root).catch(() => [] as TaskQueueItem[])).find((t) => t.id === step.current.parent_id)?.text;
  const acsByTask: Record<string, string[]> = {};
  const modules = members.map((t, i) => {
    const refused = new Set(inputOf(t).refused_acs ?? []);
    const acIds = specMembers[i]!.acIds.filter((a) => !refused.has(a)).map((a) => renumberAcIds(a, combined.offsets[i] ?? 0));
    acsByTask[t.id] = acIds;
    const scope = t.batch_scope ?? [];
    return {
      id: t.id,
      scope_paths: scope,
      brief: pieceCodeBrief({ label: pieceLabel(t), ...(parentText ? { parentText } : {}), spec: combined.specs[i]!, note: inputOf(t).note, scope, acIds }),
    };
  });
  const base = await recordParallelBase(root, Date.now());
  if (!base.ok) return { kind: "fallback", reason: `çalışma ağacının anlık görüntüsü alınamadı: ${base.reason}` };
  // Madde 3: birleşik sonucun tam takım sınaması kümeden önceki temele göre yapılır (önceden kırık testler yeni kırılma sayılmaz;
  // Faz 8'in kuralı). Temel alınamazsa null → sınama mutlak (daha sıkı) yapılır.
  emitChatMessage(
    "system",
    "📋 Kümenin kodu yazılmadan önce test temeli alınıyor; birleşik sonuç bu temele göre sınanacak (temel ve regresyon " +
      "iletilerindeki “düzeltme”, kümenin kodu demektir).",
  );
  const baseline = await captureRegressionBaseline(state, 8).catch((e: unknown) => {
    log.warn("orchestrator", "parça kümesi: test temeli alınamadı → sınama mutlak", e);
    return null;
  });
  emitChatMessage(
    "system",
    `⚡ ${members.length} iş parçasının kodu izole worktree'lerde PARALEL yazılıyor: ${members.map((t) => pieceLabel(t)).join(", ")}.`,
  );
  await appendAuditModule(root, {
    ts: Date.now(),
    phase: 8,
    event: "piece-batch-code-start",
    caller: "mycl-orchestrator",
    detail: `n=${members.length} base=${base.ref.slice(0, 12)} ids=${members.map((t) => t.id.slice(0, 8)).join(",")}`,
  }).catch((e) => log.warn("orchestrator", "piece-batch-code-start denetim kaydı yazılamadı", e));
  _escalateAcceptChain = 0;
  _inspectorUnavailableChain = 0;
  let outcome: ParallelOutcome;
  try {
    outcome = await runParallelModules(root, modules, { enabled: true, base: base.ref }, makeScopedCodegenWorker(cfg, state));
  } catch (e) {
    outcome = { parallel: true, ok: false, reason: `motor hatası: ${String(e).slice(0, 160)}` };
  }
  if (!outcome.parallel || !outcome.ok) return { kind: "fallback", reason: outcome.reason };
  // Birleşti: bundan sonra geri dönüş yok (kod ana ağaçta) — birleşik spec ve durum yazılır, kalite fazları birleşik sonucu sınar.
  // Önce küme kaydı: aşağıdaki yazımlardan biri düşerse uzlaştırma bekleyen üyeleri de kuyruğa geri koyar (kayıp yok).
  runtime.currentBatch = {
    taskIds: step.staged.map((t) => t.id),
    filesByTask: outcome.integratedByModule ?? {},
    acsByTask,
  };
  const files = outcome.integratedFiles ?? [];
  const specPath = currentSpecPath(state);
  await fsMkdir(pathDirname(specPath), { recursive: true });
  await fsWriteFile(specPath, combined.text, "utf-8");
  const specHash = await saveApprovedSpec(state);
  const firstBase = inputOf(members[0]!).base_ref;
  const next: State = {
    ...state,
    spec_hash: specHash,
    intent_summary: members.map((t, i) => `${i + 1}. ${taskIntentText(t)}`).join("\n"),
    // "Bu istekte değişenler" kümenin ilk üyesinin tabanından: önceki üyelerin arayüz dosyaları da kalite fazlarının kapsamına
    // girer. İlk üyenin tabanı yoksa taban silinir → kapsam HEAD'e göre (daha geniş, güvenli taraf).
    iteration_base_ref: firstBase,
  };
  for (const t of step.staged) {
    await patchTask(root, t.id, { status: "running", code_input: null, batch_scope: null });
  }
  await patchTask(root, step.current.id, { batch_scope: null });
  // Ajanların kendi yazma olayları worktree'lerin kaydında kaldı; ana kayda birleştirilen her dosya için iş kanıtı.
  for (const f of files) {
    await appendAuditModule(root, {
      ts: Date.now(),
      phase: 8,
      event: "parallel-module-integrated",
      caller: "mycl-orchestrator",
      detail: f,
    }).catch((e) => log.warn("orchestrator", "parallel-module-integrated denetim kaydı yazılamadı", e));
  }
  await emitQueueChangedFor(root);
  emitChatMessage(
    "assistant",
    `⚡ ${members.length} iş parçasının kodu birleştirildi (${outcome.reason}). Birleşik spec \`${pathRelative(root, specPath)}\` ` +
      "(ölçüt numaraları parça sırasıyla kaydırıldı); kalite fazları (9–17) birleşik sonuç üstünde bir kez koşacak.",
  );
  try {
    emitChatMessage("assistant", formatReview(await reviewMergedModules(cfg, root, files)));
  } catch (e) {
    log.warn("orchestrator", "parça kümesi anlamsal review hatası (non-blocking)", e);
  }
  return {
    kind: "merged",
    state: next,
    files,
    check: {
      baseline,
      baseRef: base.ref,
      files,
      filesByTask: outcome.integratedByModule ?? {},
      acsByTask,
      labels: Object.fromEntries(members.map((t) => [t.id, pieceLabel(t)])),
    },
  };
}

/** Prompt 195: birleşik sonucun Faz 8 kapılarının girdisi (kümeden önceki test temeli, anlık görüntü tabanı, parçaların ölçütleri). */
interface MergedPiecesCheck {
  baseline: RegressionBaseline | null;
  baseRef: string;
  files: string[];
  filesByTask: Record<string, string[]>;
  acsByTask: Record<string, string[]>;
  labels: Record<string, string>;
}

/**
 * Prompt 195 (Danışman kararı, madde 3): Faz 8'in iki kesin kapısı birleşik sonuçta bir kez — tam test takımı (kümeden önceki
 * temele göre; var olan regresyon koruması) ve kabul ölçütlerinin test karşılığı (kümede eklenen test satırlarında ölçüt adı;
 * Faz 8'in kesin kanıtı `acTestEvidence`). TDD'nin kırmızıdan başlaması, teknik borç taraması, yeniden üretme testi ve bütünlük
 * kapısı kümede koşmaz (ajanların kayıtları worktree'de kalır). Geçerse tamamlanma ayrıntısının devamı döner.
 */
async function checkMergedPieces(
  state: State,
  cfg: MyclConfig,
  check: MergedPiecesCheck,
): Promise<{ ok: true; detail: string } | { ok: false; reason: string; suiteGreen: boolean }> {
  const root = state.project_root;
  emitChatMessage("system", "🧪 Birleşik sonuç sınanıyor: tam test takımı ve kabul ölçütlerinin testleri (Faz 8'in kesin kapıları, bir kez).");
  const guard = await runRegressionGuard(state, cfg, 8, check.baseline);
  if (!guard.ran) {
    return { ok: false, reason: `paralel küme: birleşik sonuçta tam test takımı koşturulamadı — ${guard.note}`, suiteGreen: false };
  }
  if (!guard.pass) {
    return { ok: false, reason: `paralel küme: birleşik sonuçta testler kırmızı.\n${guard.failureText ?? guard.note}`, suiteGreen: false };
  }
  const expected = Object.values(check.acsByTask).flat();
  const added = await addedLinesSinceRefWithCopies(root, check.baseRef);
  if (!added.ok) {
    // Değişen satırlar okunamadı: birleştirilen test dosyalarının tamamına bakılır (dosyaları kümenin ajanları yazdı); görünür.
    emitChatMessage(
      "system",
      `⚠️ Kümede eklenen test satırları okunamadı (${added.reason}) — ölçüt adları birleştirilen test dosyalarının tamamında aranıyor.`,
    );
    await appendAuditModule(root, {
      ts: Date.now(),
      phase: 8,
      event: AC_EVIDENCE_UNMEASURED_EVENT,
      caller: "mycl-orchestrator",
      detail: `paralel küme: ${added.reason}`.slice(0, 300),
    }).catch((e) => log.warn("orchestrator", "ac-evidence-unmeasured denetim kaydı yazılamadı", e));
  }
  const ev = acTestEvidence(expected, await acTestFilesOf(root, check.files, added.ok ? added.lines : null));
  if (ev.uncovered.length > 0) {
    const owners = Object.entries(check.acsByTask)
      .filter(([, acs]) => acs.some((a) => ev.uncovered.includes(a)))
      .map(([id]) => id);
    // Yalnız ölçütün sahibi parçaların dosyaları yazılır: öteki parçaların yolu nedende geçerse düşüş parçaya bağlanamaz (madde 4).
    const ownerFiles = new Set(owners.flatMap((id) => check.filesByTask[id] ?? []));
    const searched = ev.searched.filter((f) => ownerFiles.has(f));
    return {
      ok: false,
      reason:
        `paralel küme: kabul ölçütlerinin testi yok: ${ev.uncovered.join(", ")} (${owners.map((id) => check.labels[id] ?? id.slice(0, 8)).join(", ")}). ` +
        `Parçanın bakılan test dosyaları: ${searched.join(", ") || "yok"}`,
      suiteGreen: true,
    };
  }
  return {
    ok: true,
    detail: `suite=${guard.note === "geçti" ? "green" : "no-new"} ac=${ev.covered.length}/${expected.length}${added.ok ? "" : " ac_lines=whole_files"}`,
  };
}

/**
 * Prompt 195 (madde 4): paralel kümenin birleşik sonucunda düşen fazı parçaya bağlar (`attributeBatchFail`: nedende geçen
 * birleştirilmiş dosya ya da ölçüt adı). Tek parçaya bağlanırsa Faz 0 o parçanın adı, metni ve dosyalarıyla başlar ve true döner
 * (Faz 0'ın düzeltmesi düşen faza döner; oto-cevap kapalıyken Faz 0 çözümü kullanıcıya sorar). Bağlanamazsa ya da Faz 0
 * başlatılamazsa görünür not ve false (çağıran bugünkü düşüş yolunu koşar).
 */
async function debugBatchPieceOnFail(n: PhaseId, reason: string): Promise<boolean> {
  const batch = runtime.currentBatch;
  const st = runtime.state;
  if (!batch?.acsByTask || !st) return false;
  const root = st.project_root;
  const hit = attributeBatchFail(reason, batch.filesByTask, batch.acsByTask);
  const items = await readTasks(root).catch(() => [] as TaskQueueItem[]);
  const labelOf = (id: string): string => {
    const t = items.find((x) => x.id === id);
    return t ? pieceLabel(t) : id.slice(0, 8);
  };
  if (hit.kind !== "one") {
    emitChatMessage(
      "system",
      hit.kind === "none"
        ? `ℹ️ Faz ${n} düşüşü kümenin bir parçasına bağlanamadı (hatada parçaların dosyası ya da ölçüt adı geçmiyor) — bugünkü hata yolu çalışıyor.`
        : `ℹ️ Faz ${n} düşüşü birden çok parçaya bağlanıyor (${hit.taskIds.map(labelOf).join(", ")}) — bugünkü hata yolu çalışıyor.`,
    );
    await appendAuditModule(root, {
      ts: Date.now(),
      phase: n,
      event: "piece-batch-fail-unattributed",
      caller: "mycl-orchestrator",
      detail: hit.kind === "none" ? "kanıt yok" : `parçalar=${hit.taskIds.map((id) => id.slice(0, 8)).join(",")}`,
    }).catch((e) => log.warn("orchestrator", "piece-batch-fail-unattributed denetim kaydı yazılamadı", e));
    return false;
  }
  const task = items.find((t) => t.id === hit.taskId);
  const label = labelOf(hit.taskId);
  const files = batch.filesByTask[hit.taskId] ?? [];
  await appendAuditModule(root, {
    ts: Date.now(),
    phase: n,
    event: "piece-batch-fail-attributed",
    caller: "mycl-orchestrator",
    detail: `piece=${hit.taskId} kanıt=${hit.evidence.slice(0, 6).join(",")}`.slice(0, 300),
  }).catch((e) => log.warn("orchestrator", "piece-batch-fail-attributed denetim kaydı yazılamadı", e));
  emitChatMessage(
    "system",
    `🔎 Faz ${n} düşüşü ${label} parçasına ait (kanıt: ${hit.evidence.slice(0, 4).join(", ")}) — o parçayı Faz 0 ile ayıklıyorum.`,
  );
  const bugReport = [
    `Phase ${n} failed on the merged result of work pieces that were coded in parallel in isolated worktrees.`,
    `The failure belongs to this WORK PIECE: ${label}${task ? ` — «${task.text.slice(0, 400)}»` : ""}.`,
    files.length > 0 ? `Files this piece wrote: ${files.join(", ")}.` : "",
    "Debug and fix this piece first; change another piece's files only if the evidence shows the cause is there.",
    `Failure:\n${reason.slice(0, 2000)}`,
  ]
    .filter((x) => x.length > 0)
    .join("\n");
  try {
    await executeDispatchedIntent(
      bugReport,
      { handled: false, action: "debug_triage", intent: { kind: "debug", reasoning: "(prompt 195) paralel kümede düşen iş parçası" } },
      { solutions: [], failed_phase: n },
    );
  } catch (e) {
    log.error("orchestrator", "parçanın Faz 0 ayıklaması başlatılamadı", e);
    emitChatMessage(
      "system",
      `⚠️ ${label} parçasının Faz 0 ayıklaması başlatılamadı (${String(e).slice(0, 160)}) — bugünkü hata yolu çalışıyor.`,
    );
    return false;
  }
  return true;
}

/** Prompt 172: gerçek uygulama düşüşünün `last_fail` notu (özet + bekleyen adım + kanıt yolu) için üst sınır. */
const REALAPP_FAIL_NOTE_MAX = 1500;

/**
 * YZLLM 2026-07-18 ("kuyrukta 'düştü' işaretleme seçeneğini kaldır. sorunları çözmeye çalışsın.
 * çözemiyorsa bakış açısını değiştirsin. kuralları çiğnemeden çözsün."): MyCL kendi başarısızlığında
 * işi ASLA düşürmez — pending'e döndürür (attempts+1 + neden), yeniden denemede ajana FARKLI yaklaşım
 * talimatı verilir. Tavan (MAX_TASK_AUTO_RETRIES) dolunca otomatik seçim durur ama iş kuyrukta GÖRÜNÜR
 * bekler (kaybolmaz; sonsuz döngü/token yakımı da yok). 'dropped' YALNIZ kullanıcı iptalinde kalır.
 */
async function returnTaskToPending(
  projectRoot: string,
  taskId: string,
  failNote: string,
  opts: { noAutoRetry?: boolean | string; lastFailMax?: number } = {},
): Promise<number> {
  const current = (await readTasks(projectRoot).catch(() => [])).find((t) => t.id === taskId);
  // Prompt 172: `last_fail` varsayılan 200 karakter; gerçek uygulama düşüşü kanıt yolunu taşıdığı için daha uzun.
  const lastFail = failNote.slice(0, opts.lastFailMax ?? 200);
  // Prompt 232: kuyruğa dönen iş aynı istektir — durum bu işin denemesine aitse isteğin damgası kayda yazılır (sonraki deneme ilk
  // denemenin damgasını ve tabanını kullanır). Başka işin ya da kuyruk dışı akışın kimliği taşınmaz.
  const carryFrom = runtime.state;
  const carried = carryFrom && carryFrom.project_root === projectRoot ? requestTsToCarry(carryFrom, taskId) : undefined;
  const identity = carried !== undefined ? { request_ts: carried } : {};
  // Prompt 146: fazın süre bütçesi aşıldı → iş kendiliğinden baştan koşmaz (deneme tavanına çekilir, kuyrukta görünür bekler);
  // kullanıcı "Tekrar Dene" ile yeniden başlatır.
  if (opts.noAutoRetry) {
    await patchTask(projectRoot, taskId, { status: "pending", attempts: MAX_TASK_AUTO_RETRIES, last_fail: lastFail, ...identity });
    emitChatMessage(
      "system",
      typeof opts.noAutoRetry === "string"
        ? `⏸️ İş durdu: ${opts.noAutoRetry} — kuyrukta bekliyor, otomatik olarak yeniden KOŞMAYACAK. "Tekrar Dene" ile yeniden başlatabilirsin.`
        : `⏸️ İş süre bütçesi aşıldığı için durdu — kuyrukta bekliyor, otomatik olarak yeniden KOŞMAYACAK. "Tekrar Dene" ile yeniden başlatabilirsin. Neden: ${failNote.slice(0, 160)}`,
    );
    await notePieceEnd(projectRoot, taskId, "stopped", failNote); // prompt 194: bitiş satırı
    return MAX_TASK_AUTO_RETRIES;
  }
  // LLM KESİNTİSİ BEKLENİYORKEN deneme SAYILMAZ (YZLLM 2026-07-23 canlı log): iki kanal da kapalıyken
  // başarısız olan koşum İŞİN suçu değil — uzun pencerede (7 güne dek) saatlik yoklamalar 3 denemeyi eritip
  // reset açıldığında devam edecek iş bırakmazdı. Erişim dönünce gerçek başarısızlıklar yine normal sayılır.
  if (isLlmOutageWaiting()) {
    const kept = current?.attempts ?? 0;
    await patchTask(projectRoot, taskId, {
      status: "pending",
      last_fail: lastFail,
      ...identity,
    });
    emitChatMessage(
      "system",
      `↩️ İş kuyruğa GERİ kondu — LLM erişimi kapalı olduğundan bu koşum DENEME SAYILMADI (deneme ${kept}/${MAX_TASK_AUTO_RETRIES} korundu); erişim açılınca kaldığı yerden denenecek.`,
    );
    await notePieceEnd(projectRoot, taskId, "requeued", failNote); // prompt 194
    return kept;
  }
  const attempts = (current?.attempts ?? 0) + 1;
  await patchTask(projectRoot, taskId, {
    status: "pending",
    attempts,
    last_fail: lastFail,
    ...identity,
  });
  emitChatMessage(
    "system",
    attempts < MAX_TASK_AUTO_RETRIES
      ? `↩️ İş tamamlanamadı — kuyruğa GERİ kondu (deneme ${attempts}/${MAX_TASK_AUTO_RETRIES}); bir sonraki denemede FARKLI yaklaşım kullanılacak. Neden: ${failNote.slice(0, 120)}`
      : `⏸️ İş ${attempts} denemede tamamlanamadı — kuyrukta bekliyor (düşürülmedi, otomatik tekrar da edilmeyecek). Yeni bir talimat verirsen o bilgiyle yeniden ele alırım. Son neden: ${failNote.slice(0, 120)}`,
  );
  await notePieceEnd(projectRoot, taskId, attempts < MAX_TASK_AUTO_RETRIES ? "requeued" : "stopped", failNote); // prompt 194
  return attempts;
}

async function startNextPendingTask(): Promise<boolean> {
  if (!runtime.state) return false;
  if (runtime.currentTaskId) return false; // #4: canlı/parkta işi EZME
  if (runtime.currentBatch) return false; // ⚡ aktif paralel küme varken yeni iş başlatma (2026-07-16)
  const root = runtime.state.project_root;
  let queueItems = await readTasks(root);
  // Prompt 195: kodunu paralel kümede bekleyen parçanın kümesi düştüyse (ayar kapandı, son üye iptal edildi ya da deneme tavanına
  // ulaştı) parça sonsuza dek beklemez: Faz 8 girdisi silinir, Faz 3'ten sırayla yeniden koşar (görünür).
  const orphans = orphanedStagedPieces(queueItems, runtime.config?.features.parallel_task_batching === true);
  if (orphans.length > 0) {
    for (const o of orphans) {
      _batchFailedIds.add(o.id);
      await patchTask(root, o.id, { code_input: null, batch_scope: null });
    }
    emitChatMessage(
      "system",
      `ℹ️ Kodunu paralel kümede bekleyen ${orphans.length} iş parçasının kümesi tamamlanamadı (ayar kapalı ya da kümede kodu ` +
        `yazılacak canlı parça kalmadı) — bu parçalar kendi başlangıç fazından sırayla yeniden koşacak: ${orphans.map((o) => pieceLabel(o)).join(", ")}.`,
    );
    await appendAuditModule(root, {
      ts: Date.now(),
      phase: (runtime.state.current_phase ?? 1) as PhaseId,
      event: "piece-batch-orphaned",
      caller: "mycl-orchestrator",
      detail: orphans.map((o) => o.id.slice(0, 8)).join(","),
    }).catch((e) => log.warn("orchestrator", "piece-batch-orphaned denetim kaydı yazılamadı", e));
    queueItems = await readTasks(root);
  }
  const next = nextPendingTask(queueItems);
  if (!next) {
    _drainActive = false; // bekleyen iş kalmadı → oturum bitti
    return false;
  }
  // Mahkeme düzeltmesi (2026-07-30): resume bilgisi TÜKETİLİR — iş başladıktan sonra kalırsa, ileride
  // başka bir nedenle kuyruğa dönen aynı iş bayat fazdan sürmeye çalışırdı. 0 = "resume yok" (decide >1 ister).
  _pendingNoAutoRetry = false; // prompt 146: önceki bir duruştan kalmış bayrak bu işe sızmasın
  await patchTask(root, next.id, {
    status: "running",
    started_at: Date.now(), // süre görünürlüğü (YZLLM 2026-07-13)
    ...(next.resume_phase !== undefined ? { resume_phase: 0, resume_iter_ts: 0 } : {}),
  });
  // Prompt 198: ileti girişinin üst işi ilk parçasıyla başlar → kalan parçaları öne geçer (nextPendingTask), küme ardışık koşar.
  const nextParent = next.parent_id !== undefined ? queueItems.find((t) => t.id === next.parent_id) : undefined;
  if (nextParent && nextParent.started_at === undefined) {
    await patchTask(root, nextParent.id, { started_at: Date.now() }).catch((e) => {
      log.warn("orchestrator", "üst işin başlangıç zamanı yazılamadı", e);
      emitChatMessage(
        "system",
        `⚠️ Üst işin başlangıcı kuyruğa yazılamadı («${nextParent.text.slice(0, 60)}») — kalan parçaları öteki bekleyen ` +
          "işlerle öncelik sırasıyla koşabilir.",
      );
    });
  }
  _escalateAcceptChain = 0; // per-iş escalate bütçesi (mahkeme major: kuyruk-drain 3226/1688 reset'inden GEÇMİYOR →
  // sayaç görevler-arası birikip sağlıklı sağlayıcıda 4. işi yanlış-halt ederdi; "occasional tolere" sözleşmesi ihlali).
  _inspectorUnavailableChain = 0;
  runtime.currentTaskId = next.id;
  runtime.currentTaskRoot = root;
  _drainTaskId = next.id; // yeşil-son 'done' kurtarması için (mid-flow drop'a rağmen); yeni iş → üzerine yaz
  await emitQueueChangedFor(root);
  // YZLLM 2026-06-15: üst bar + "İş" kutusu o anki işi göstersin (iş başında set et;
  // eskiden yalnız Faz 1 sonunda doluyordu → işlenirken boş kalıyordu). Metin zaten TR.
  emitIterationIntent(next.text);
  const attempts = next.attempts ?? 0;
  // Prompt 194: işin başlangıç anı — sohbete ve iz kaydına adı ve tahminle tek satır. Ek karar: bölünmeyen iş tek iş parçası sayılır.
  const est = next.estimate_ms !== undefined ? `tahmin ~${fmtMinutes(next.estimate_ms)} dk` : "süre tahmini Faz 3'te verilecek";
  if (next.parent_id !== undefined) {
    const parent = queueItems.find((t) => t.id === next.parent_id);
    emitChatMessage(
      "system",
      `▶️ ${pieceLabel(next)} başlıyor (üst iş «${(parent?.text ?? "?").slice(0, 60)}»` +
        `${attempts > 0 ? `, deneme ${attempts + 1}/${MAX_TASK_AUTO_RETRIES}` : ""}; ${est}).`,
    );
  } else {
    emitChatMessage(
      "system",
      `▶️ İş başlıyor (öncelik ${next.priority ?? "—"}${attempts > 0 ? `, deneme ${attempts + 1}/${MAX_TASK_AUTO_RETRIES}` : ""}; ${est}): _"${next.text.slice(0, 90)}"_`,
    );
  }
  await appendAuditModule(root, {
    ts: Date.now(),
    phase: (next.from_phase ?? 1) as PhaseId,
    event: "work-piece-start",
    caller: "mycl-orchestrator",
    detail:
      `piece=${next.id} parent=${next.parent_id ?? next.id} sira=${next.piece_index ?? 1}/${next.piece_count ?? 1} deneme=${attempts + 1}` +
      (next.estimate_ms !== undefined ? ` tahmin_ms=${next.estimate_ms}` : ""),
  }).catch((e) => log.warn("orchestrator", "work-piece-start denetim kaydı yazılamadı", e));
  // BAKIŞ AÇISI DEĞİŞİMİ (YZLLM 2026-07-18): önceki deneme(ler) tamamlanamadıysa ajana nedeni + "aynı
  // yaklaşımı tekrarlama" talimatı ver — kurallar aynen geçerli (sahte yeşil yok, atlama yok).
  const retryContext =
    attempts > 0 || next.last_fail
      ? `\n\n[YENİDEN ELE ALMA${attempts > 0 ? ` — DENEME ${attempts + 1}/${MAX_TASK_AUTO_RETRIES}` : ""}] Bu iş daha önce tamamlanamadı/bekletildi. Son not: ${next.last_fail ?? "kaydedilmedi"}. AYNI yaklaşımı tekrarlama — sorunu FARKLI bir bakış açısıyla ele al (farklı kök neden hipotezi, farklı yöntem); kuralları çiğnemeden, sahte yeşile kaçmadan çöz.`
      : "";
  // Prompt 97 (koşu 75): tek işlik mesajda Faz 1 kullanıcının kendi metnini görür (açık kısıtlar kısaltmada düşmesin).
  const taskPrompt = `${taskIntentText(next)}${retryContext}`;
  // Prompt 232: denemenin kuyruk işi ve (kuyruğa dönüp yeniden başlayan işte) ilk denemenin istek damgası. İş parçası ve paralel
  // küme bugünkü gibi (kimlik yok; her denemede yeni damga ve taban).
  const requestTask =
    next.parent_id === undefined ? { id: next.id, ...(next.request_ts !== undefined ? { requestTs: next.request_ts } : {}) } : undefined;
  const start = decideIterationStart({
    task: next,
    stateIterationStartedAt: runtime.state?.iteration_started_at,
    stateHasIntent: Boolean(runtime.state?.intent_summary),
  });
  if (
    resumeWasStale({
      task: next,
      stateIterationStartedAt: runtime.state?.iteration_started_at,
      stateHasIntent: Boolean(runtime.state?.intent_summary),
    })
  ) {
    // SESSİZ FALLBACK YOK: "kaldığı yerden" sözü tutulamadıysa kullanıcı bunu bilsin.
    emitChatMessage(
      "system",
      start.kind === "seeded"
        ? `ℹ️ Bu iş parçasını kaldığı yerden sürdüremedim (iterasyon durumu bu arada değişmiş) — Faz ${start.startPhase}'ten yeniden ele alıyorum.`
        : "ℹ️ Bu işi kaldığı yerden sürdüremedim (iterasyon durumu bu arada değişmiş) — baştan ele alıyorum.",
    );
  }
  if (start.kind === "resume") {
    // KESİNTİDEN DÖNÜŞ (2026-07-30): niyet/spec korunmuş → Faz 1'den değil kaldığı fazdan devam.
    emitChatMessage("system", `🔄 Kaldığım yerden devam ediyorum (Faz ${start.startPhase}).`);
    await runDevelopIteration(taskPrompt, {
      startPhase: start.startPhase as PhaseId,
      resumePaused: true,
    });
  } else if (start.kind === "seeded") {
    // Güvenlik/pentest sistem-işi → niyet bulgudan türetildi → from_phase'ten (Faz 3) başla, Faz 1/2 atla.
    // Prompt 194: iş parçası da aynı yoldan — niyet ve hassasiyet üst işte yapıldı; parçanın istenen dili geri yazılır.
    await runDevelopIteration(taskPrompt, {
      seedIntent: taskPrompt,
      startPhase: start.startPhase as PhaseId,
      ...(requestTask ? { task: requestTask } : {}),
      ...(next.parent_id !== undefined
        ? {
            seedMessage: `🧩 ${pieceLabel(next)} Faz ${start.startPhase}'ten ele alınıyor (niyet ve hassasiyet üst işte yapıldı; Faz 1/2 atlandı).`,
            ...(next.requested_language ? { requestedLanguage: next.requested_language } : {}),
          }
        : {}),
    });
  } else {
    await runDevelopIteration(taskPrompt, requestTask ? { task: requestTask } : undefined);
  }
  return true;
}

/**
 * pipeline-end'de (Faz 17 / next===null) çağrılır: çalışan kuyruk işini "done" +
 * completed_at ile damgala (KİLİT — tekrar uygulanamaz). Sıradaki işe geçiş
 * BURADA değil, advanceToNextPhase finally → reconcileAndDrainTasks'te (seri).
 * currentTaskId yoksa no-op (kuyruk-dışı iterasyon, örn. resume).
 */
/**
 * ⚡ Pipeline-end'de paralel kümenin işlerini damgala (2026-07-16): iş-başına DOSYA KANITI
 * (entegre edilen dosyalar) + proje-seviyesi deliverable birlikte → done; yoksa dropped
 * (sahte-tamamlanma kilidi — onTaskMaybeComplete'in :4400 aynası). currentBatch temizlenir.
 */
async function onBatchMaybeComplete(projectRoot: string): Promise<void> {
  const batch = runtime.currentBatch;
  if (!batch) return;
  runtime.currentBatch = null;
  const projectOk = await hasDeliverable(projectRoot);
  let dropped = 0;
  for (const tid of batch.taskIds) {
    const files = batch.filesByTask[tid] ?? [];
    if (projectOk && files.length > 0) {
      await patchTask(projectRoot, tid, { status: "done", completed_at: Date.now() });
      await notePieceEnd(projectRoot, tid, "done"); // prompt 195: kümedeki işin de bitiş satırı
    } else {
      // YZLLM 2026-07-18: düşürme yok → pending + fail-set (yeniden KÜMElenmez; sıralı, farklı yaklaşımla denenir).
      _batchFailedIds.add(tid);
      await returnTaskToPending(projectRoot, tid, "paralel kümede dosya kanıtı üretilmedi");
      dropped++;
    }
  }
  await emitQueueChangedFor(projectRoot);
  if (dropped > 0) {
    emitChatMessage(
      "system",
      `⚠️ Paralel kümedeki ${dropped} iş dosya kanıtı üretmedi — kuyruğa geri kondu, SIRALI ve farklı yaklaşımla yeniden denenecek (sahte tamamlanma kilidi).`,
    );
  }
}

/**
 * Prompt 220 (deneme 228) + 221: bu isteğin tabanından beri eklenen ve değişen proje dosyaları, MyCL'in kendi yazdıkları elenmiş —
 * tamamlanma kararının dosya durumu kanıtı. Ölçüm VAR OLAN yol (`requestChangedFiles`: istek tabanı; `.mycl`, `error_folder`, ortam
 * ve derleme çıktısı zaten dışarıda). Süzgeç `fileStateEvidenceFiles`: belge tazeleme, kılavuz ve `devs/` (prompt 220) ile MyCL'in
 * projeye tek seferlik yazdıkları (prompt 221: Playwright ayarı, E2E bağımlılığı ve kilit dosyası, kapı ayarları, vite eki,
 * `.gitignore`, CSP etiketi — kaynak kapsamı dışı ya da kök ayarı) elenir; MyCL'in imzalı iskelesi (duman testi başka bir test
 * klasörüne yazılabilir) içerikten elenir. Taban yoksa ya da ölçüm düşerse undefined (bugünkü yol) ve görünür not (istek başına bir kez).
 */
async function iterationAgentAuthoredFiles(state: State): Promise<string[] | undefined> {
  const files = await requestChangedFiles(state);
  if (files === null) return undefined;
  const out: string[] = [];
  for (const f of fileStateEvidenceFiles(files)) {
    const text = await fsReadFile(pathJoin(state.project_root, f), "utf-8").catch(() => null);
    if (text !== null && isMyclScaffoldContent(text)) continue;
    out.push(f);
  }
  return out;
}

async function onTaskMaybeComplete(projectRoot: string): Promise<void> {
  let doneId = runtime.currentTaskId;
  // YZLLM 2026-07-02 ("iş yeşil bitti ama 'Düştü' kaldı"): işin ilk koşusu dönüp reconcile onu 'dropped'
  // yapmış (debug'a yönlendi, currentTaskId=null) olabilir; ama pipeline sonra debug fazından ilerleyip Faz 17
  // YEŞİLİNE ulaştıysa iş GERÇEKTEN tamamlanmıştır → o drain-işini 'dropped'→'done' KURTAR. Guard: yalnız status'ü
  // HÂLÂ 'dropped' olan drain-işi kurtarılır (çözülmüş/alakasız işe dokunulmaz; _drainTaskId yeni iş başlayınca üzerine yazılır).
  if (!doneId && _drainTaskId) {
    const rescue = (await readTasks(projectRoot).catch(() => [])).find((t) => t.id === _drainTaskId);
    // 2026-07-18: mid-flow kesilen iş artık 'pending'e döner (dropped değil) → yeşil-son kurtarması ikisini de kapsar.
    if (rescue && (rescue.status === "dropped" || rescue.status === "pending")) doneId = _drainTaskId;
  }
  runtime.currentTaskId = null;
  _drainTaskId = null;
  _lastDevelopText = null; // iş kapandı → metni bayatlamadan bırak (çapraz-iş devam enjeksiyonu olmasın)
  if (!doneId) return; // kuyruk-dışı iterasyon (resume/doğrudan develop) → no-op
  // SAHTE-TAMAMLANMA KİLİT KORUMASI (YZLLM 2026-07-14, güvenilirlik denetimi): deliverable YOKSA görevi 'done'
  // (KİLİTLİ, "tekrar uygulanamaz") DAMGALAMA. emitVerificationSummary aynı hasDeliverable sinyaliyle "boş build →
  // YEŞİL DEĞİL" uyarısını basıyor; task-queue makine-durumu o uyarıyla TUTARLI olmalı — yoksa kuyruk "Tamamlandı"
  // gösterir, retry edilmez, sıradaki iş başlar (sahte-tamamlanma; kullanıcının en büyük korkusu). Boş-build → 'dropped'
  // (UI'da "Yeniden Ekle" görünür → kullanıcı sorunu çözüp yeniden gönderebilir). Bkz MEMORY project_faz5_skip_false_green.
  // GERÇEK İŞ KANITI (YZLLM kararı 2026-07-30, canlı cave: altı standart iş ~70 saniyede "tamamlandı"
  // damgalandı, o dakikalarda TEK bir dosya yazma olayı yok). Eski tek ölçüt "proje klasörü boş mu"ydu →
  // mevcut projede hep doğru → süreç Faz 17'ye ulaşınca iş kilitleniyordu. Artık BU İTERASYONDA gerçekten
  // iş yapıldığına dair pozitif kanıt aranır; yoksa iş kuyrukta kalır (kaybolmaz, deneme merdiveni sürer).
  const deliverableExists = await hasDeliverable(projectRoot);
  let auditReadable = true;
  let iterEvents: { event?: string; detail?: string; ts?: number; phase?: number }[] = [];
  const since = runtime.state?.iteration_started_at ?? 0;
  // Mahkeme düzeltmesi (2026-07-30): pencere TAM olmalı. Uzun iterasyonlarda (cave'de 476 olaylı iterasyon
  // var) kuyruğun sonundan sabit sayıda okumak erken yazma kanıtını pencereden düşürüp işi haksız yere
  // kuyruğa döndürebilirdi. Geniş oku + en eski kayıt iterasyon başlangıcından ÖNCE mi diye bak; değilse
  // pencere eksik demektir → kanıt yok sayma, "kayıt okunamadı" dalına düş (görünür not + done).
  let windowComplete = since > 0;
  try {
    const tail = await readAuditLogTail(projectRoot, 4000);
    iterEvents = tail.filter((e) => (e.ts ?? 0) >= since);
    if (tail.length > 0 && (tail[0]?.ts ?? 0) > since) windowComplete = false;
  } catch (e) {
    auditReadable = false;
    log.warn("orchestrator", "tamamlanma kanıtı için audit okunamadı", { error: String(e) });
  }
  // Prompt 254 + 255: hüküm PASS değilse (bu yinelemede açık kalan kapı düşüşü; akış sonu eski test emniyeti de) iş "Tamamlandı"
  // damgalanmaz: kuyrukta görünür bekler (otomatik yeniden koşmaz), iş sonu kaydı "stopped", son ileti neyin eksik olduğunu ve
  // kullanıcının ne yapabileceğini söyler. Kullanıcının soruya cevap vererek kabul ettiği kapı durdurmaz. Pencere bilinmiyorsa
  // (kayıt okunamadı) karar aşağıdaki bugünkü yoldadır.
  const verdictStop = auditReadable && windowComplete ? verdictTaskStop(iterEvents) : null;
  if (verdictStop !== null) {
    const why = verdictStop.reason;
    await appendAuditModule(projectRoot, {
      ts: Date.now(),
      phase: (runtime.state?.current_phase ?? 17) as PhaseId,
      event: "task-completion-refused",
      caller: "mycl-orchestrator",
      detail: `verdict-not-pass phases=${verdictStop.phases.join(",")} | ${why}`.slice(0, 300),
    }).catch(() => {});
    await returnTaskToPending(projectRoot, doneId, `hüküm PASS değil: ${why}`, { noAutoRetry: why, lastFailMax: 400 });
    await emitQueueChangedFor(projectRoot);
    return;
  }
  // Prompt 124: mercek doğrulama işi kuralı için işin tekrar anahtarı (okunamazsa undefined → bugünkü kurallar).
  const dedupKey = (await readTasks(projectRoot).catch(() => [])).find((t) => t.id === doneId)?.dedup_key;
  const completionInput = {
    events: iterEvents,
    auditReadable,
    iterationWindowKnown: windowComplete,
    deliverableExists,
    writeEvents: WRITE_EVENTS,
    ...(dedupKey ? { dedupKey } : {}),
  };
  // Prompt 220 (deneme 228): yazma olayı yoksa dosya durumu kanıtı ölçülür (yazma olayı olan işte ölçüm de not da yok).
  const st = runtime.state;
  const agentAuthoredFiles =
    st && st.project_root === projectRoot && needsFileStateEvidence(completionInput) ? await iterationAgentAuthoredFiles(st) : undefined;
  const completion = decideTaskCompletion({ ...completionInput, ...(agentAuthoredFiles ? { agentAuthoredFiles } : {}) });
  if (completion.verdict === "requeue") {
    await returnTaskToPending(projectRoot, doneId, completion.reason);
    await appendAuditModule(projectRoot, {
      ts: Date.now(),
      phase: (runtime.state?.current_phase ?? 17) as PhaseId,
      event: "task-completion-refused",
      caller: "mycl-orchestrator",
      detail: completion.reason,
    }).catch(() => {});
    await emitQueueChangedFor(projectRoot);
    emitChatMessage("system", completion.userMessage);
    return;
  }
  if (completion.evidence.kind === "file-state") {
    // Prompt 220 B (kural 4): kanıt dosya durumundan geldi, yazma kaydı yok — kör nokta denetim kaydında da görünür.
    const files = completion.evidence.files;
    await appendAuditModule(projectRoot, {
      ts: Date.now(),
      phase: (runtime.state?.current_phase ?? 17) as PhaseId,
      event: "task-completion-file-evidence",
      caller: "mycl-orchestrator",
      detail: `files=${files.length} yazma_kaydi=0 | ${files.slice(0, 8).join(", ")}${files.length > 8 ? ` (+${files.length - 8})` : ""}`.slice(0, 400),
    }).catch((e) => log.warn("orchestrator", "task-completion-file-evidence yazılamadı", e));
  }
  if (completion.note) emitChatMessage("system", completion.note);
  await patchTask(projectRoot, doneId, { status: "done", completed_at: Date.now() });
  await notePieceEnd(projectRoot, doneId, "done"); // prompt 194: bitiş satırı (bölünen üst işi emitQueueChangedFor kapatır)
  await emitQueueChangedFor(projectRoot);
}

/**
 * Prompt 135: gerçek uygulama doğrulama kapısı + fail-closed sarmalayıcısı (normal akış sonundan çıkarıldı, davranış aynen).
 * Normal akış sonu ve açılıştaki "akışı bitmiş iş" yolu (`finishCompletedTaskAtBoot`) bu tek işlevi çağırır.
 */
async function runRealAppGateFailClosed(
  state: State,
  opts: { allowPhase16Return?: boolean } = {},
): Promise<"phase16-return" | void> {
  try {
    return await runRealAppGateAtPipelineEnd(state, opts);
  } catch (err) {
    // FAIL-CLOSED (mahkeme HIGH, 2 müfettiş): gate gövdesindeki çıplak await'ler (saveState/appendAudit/
    // task-queue — AuditError/TaskQueueError atabilir) pipeline'ı çökertip marker'ı KALICI kaybettirebilirdi.
    // Kardeş pipeline-end çağrılarının hepsi .catch'li; bu da öyle olmalı AMA done'ı da ENGELLE (sessiz done
    // YASAK): audit realapp-verify-skipped(gate-error) → PARTIAL + task pending + görünür uyarı.
    log.error("orchestrator", "runRealAppGateAtPipelineEnd beklenmedik istisna — fail-closed, done engelleniyor", err);
    const gateErrTaskId = runtime.currentTaskId ?? _drainTaskId;
    runtime.currentTaskId = null;
    _drainTaskId = null;
    emitChatMessage(
      "system",
      "⚠️ Gerçek uygulama doğrulaması beklenmedik bir hatayla kesildi — iş 'Tamamlandı' damgalanmadı (dürüst kalış); \"Tekrar Dene\" ile yeniden başlatabilirsin.",
    );
    await appendAuditModule(state.project_root, {
      ts: Date.now(),
      phase: 16 as PhaseId,
      event: "realapp-verify-skipped",
      caller: "mycl-orchestrator",
      detail: "gate-error",
    }).catch(() => {});
    if (gateErrTaskId) {
      await patchTask(state.project_root, gateErrTaskId, {
        status: "pending",
        attempts: MAX_TASK_AUTO_RETRIES,
        last_fail: "gerçek-app doğrulama beklenmedik hata",
      }).catch(() => {});
      await notePieceEnd(state.project_root, gateErrTaskId, "stopped", "gerçek-app doğrulama beklenmedik hata"); // prompt 194
      await emitQueueChangedFor(state.project_root).catch(() => {});
    }
  }
}

/**
 * Prompt 135: akış sonunun TAMAMLANMA KUYRUĞU — normal akış sonu (Faz 17 → next===null) ve açılıştaki "akışı bitmiş ama
 * 'done' damgası atılmadan kapanmış iş" yolu (`finishCompletedTaskAtBoot`) bu tek işlevi çağırır. Sıra ve davranış
 * değişmedi: iterasyon gate overlay kapısı (fail-closed) → doğrulama özeti → iş "done" damgası → paralel küme → overlay arşivi.
 */
async function runTaskCompletionSteps(state: State): Promise<void> {
  // İTERASYON GATE OVERLAY KAPISI (Faz C) — gerçek-app kapısının KARDEŞİ; aynı yerde, aynı
  // fail-closed sarmalayıcıyla. Kapı gövdesindeki çıplak await'ler (audit/task-queue) pipeline'ı
  // çökertmesin AMA sessizce "tamamlandı"ya da düşmesin: istisna → done ENGELLENİR + görünür uyarı.
  try {
    await runOverlayGateAtPipelineEnd(state);
  } catch (err) {
    log.error("orchestrator", "runOverlayGateAtPipelineEnd beklenmedik istisna — fail-closed", err);
    const ovErrTaskId = runtime.currentTaskId ?? _drainTaskId;
    runtime.currentTaskId = null;
    _drainTaskId = null;
    emitChatMessage(
      "system",
      "⚠️ İterasyon gate denetimi beklenmedik bir hatayla kesildi — iş 'Tamamlandı' damgalanmadı; \"Tekrar Dene\" ile yeniden başlatabilirsin.",
    );
    await appendAuditModule(state.project_root, {
      ts: Date.now(),
      phase: 16 as PhaseId,
      event: "overlay-checks-fail",
      caller: "mycl-orchestrator",
      detail: "gate-error",
    }).catch(() => {});
    if (ovErrTaskId) {
      await patchTask(state.project_root, ovErrTaskId, {
        status: "pending",
        attempts: MAX_TASK_AUTO_RETRIES,
        last_fail: "iterasyon gate denetimi beklenmedik hata",
      }).catch(() => {});
      await notePieceEnd(state.project_root, ovErrTaskId, "stopped", "iterasyon gate denetimi beklenmedik hata"); // prompt 194
      await emitQueueChangedFor(state.project_root).catch(() => {});
    }
  }
  // #1 deliği (YZLLM 2026-06-11): sessiz gate-atlama şeffaflığı. Pipeline bitince hangi kalite boyutunun
  // GERÇEKTEN doğrulandığını, hangisinin ATLANDIĞINI (araç yok / uygulanamaz) açıkça göster — atlanan gate
  // "geçti" gibi görünmesin. Kullanıcı neyin doğrulanmadığını bilerek kabul etsin.
  await emitVerificationSummary(state);
  // YZLLM 2026-06-14: İŞ KUYRUĞU — bu iterasyon bir kuyruk işiyse "done" +
  // tamamlanma-tarihi ile damgala (KİLİT: tekrar uygulanamaz) + kuyrukta
  // bekleyen iş varsa sıradakini başlat. currentTaskId yoksa no-op.
  await onTaskMaybeComplete(state.project_root);
  // ⚡ Paralel küme işlerini damgala (2026-07-16) — currentBatch yoksa no-op.
  await onBatchMaybeComplete(state.project_root);
  // AD-4 ARŞİV: iterasyon kapandı → aktif overlay arşive, bellek tutucusu temizlenir. Denetim
  // VE tamamlanma kararından SONRA (ikisi de current.json'a bakabilir). Terminal hata/abort
  // yollarında buraya hiç gelinmeyebilir — o boşluğu bir sonraki derlemenin süpürmesi kapatır
  // (persistOverlay eskisini arşive taşımadan yenisini yazmaz), bu yüzden hata non-fatal.
  await archiveActiveOverlay(state.project_root).catch((e: unknown) =>
    log.warn("orchestrator", "overlay arsivlenemedi (non-fatal)", e),
  );
}

/**
 * Bu iterasyonda Faz 6 (UI incelemesi) İNSAN tarafından incelendi mi? İnsan-incelemesi = varsayılan modda Faz 6
 * PARKEDİP kullanıcı onayı (phase-6-complete, skip YOK). Foreign integrate (phase-6-skipped-integrate) → insan İNCELEMEDİ → tam-develop gerçek-app sentezi devreye girer. Audit okunamazsa "incelendi" say
 * (kuşkuda sentez KURMA — eski davranışı koru). SAF-değil (audit okur); karar realapp-gate-signal SAF'ında.
 */
async function isPhase6HumanReviewedThisIter(state: State): Promise<boolean> {
  try {
    // MAHKEME CRITICAL (2 müfettiş): readAuditLogTail(500) per-iterasyon check için YETERSİZ (audit.ts docstring
    // bunu yasaklar; phase-8 aynı sebeple 1500 kullanır). Faz 6 iterasyonun ERKEN safhası; pipeline-sonuna (Faz 7-17)
    // kadar 500'ü aşan event olursa erken phase-6-complete pencereden düşer → yanlış "incelenmedi" → greenfield-
    // varsayılan-modda sentez YANLIŞ tetiklenir (KATI #14 ihlali). TAM audit + eventsSince (harness-verdict deseni).
    const events = eventsSince(await readAuditLog(state.project_root), state.iteration_started_at ?? 0);
    const p6 = events.filter((e) => e.phase === 6);
    const skipped = p6.some((e) => e.event.startsWith("phase-6-skipped"));
    const completed = p6.some((e) => e.event === "phase-6-complete");
    return completed && !skipped;
  } catch {
    return true; // audit okunamadı → kuşkuda "incelendi" (sentez kurma; eski davranış)
  }
}

/**
 * İMPURE (mahkeme MEDIUM — sentez FP fix): proje GERÇEKTEN UI dosyaları içeriyor mu (view/component/framework).
 * project_type="unknown" iken tam-develop sentezi YALNIZ spec-regex'e güvenirse yanlış-sınıflı backend/library
 * (spec'te "html/dom" geçen HTML-parser) sentezlenip bloklanabilir. Bu SAF-değil FS sinyali regex belirsizliğini
 * keser: gerçek UI dosyası varsa (cave: views/*.ejs) sentezle, yoksa (backend) sentezleme. Sınırlı tarama.
 */
async function projectHasUiFiles(root: string): Promise<boolean> {
  const uiDirs = ["views", "components", "pages", "templates", "src/components", "src/pages", "src/app", "app/views", "src/views"];
  for (const d of uiDirs) {
    try {
      if ((await fsStat(pathJoin(root, d))).isDirectory()) return true;
    } catch {
      /* yok */
    }
  }
  const uiExts = new Set([".ejs", ".tsx", ".jsx", ".vue", ".svelte", ".hbs", ".pug", ".astro"]);
  for (const base of ["", "src", "app", "public"]) {
    try {
      const entries = await fsReaddir(pathJoin(root, base), { withFileTypes: true });
      for (const e of entries) {
        if (!e.isFile()) continue;
        const dot = e.name.lastIndexOf(".");
        if (dot >= 0 && uiExts.has(e.name.slice(dot).toLowerCase())) return true;
      }
    } catch {
      /* yok */
    }
  }
  return false;
}

/**
 * İTERASYON GATE OVERLAY KAPISI (Faz C) — pipeline sonunda, gerçek-app doğrulama kapısının
 * KARDEŞİ olarak, emitVerificationSummary/onTaskMaybeComplete ÖNCESİNDE çağrılır.
 *
 * Burada iki iş yapılır: (1) phase_end gate'leri (test_must_pass /
 * schema_check) denetlenir; (2) tool_deny gate'lerinin DEDEKTİF kanadı (file_immutable /
 * forbid_dependency_change) taban çizgisiyle karşılaştırılır — kanca yalnız yazma araçlarını
 * görür, Bash ile yan yoldan yapılan değişikliği ancak bu yakalar.
 *
 * Başarısızlık davranışı kardeş kapıyla AYNI (Engelin ağırlığı): kanıt taşıyan bir kapı
 * kırmızıyken iş "Tamamlandı" DAMGALANMAZ — currentTaskId düşürülür (onTaskMaybeComplete
 * no-op olur) ve iş kuyruğa geri konur. Overlay boş / seçim yoksa: SIFIR davranış değişikliği.
 */
async function runOverlayGateAtPipelineEnd(state: State): Promise<void> {
  const overlay = getActiveOverlay();
  if (!overlay || overlay.selections.length === 0) return;

  let results: OverlayCheckOutcome[];
  try {
    results = await runOverlayChecks(overlay, state);
  } catch (err) {
    // Denetim KOŞULAMADI: "geçti" diyemeyiz (kanıt yok). Tek bir başarısızlık olarak raporla —
    // kapı seçilmişti, doğrulanamadı (fail-closed; `-skipped` YAZMA, o güvenlik atlaması demek).
    log.error("gate-overlay", "iterasyon gate denetimi hata verdi", err);
    results = [
      {
        gate_id: "overlay_checks",
        passed: false,
        event: "overlay-checks-fail",
        detail: `checks threw: ${String(err).slice(0, 160)}`,
        message: "❌ İterasyon gate denetimi beklenmedik bir hatayla kesildi — geçti sayılmadı.",
      },
    ];
  }
  if (results.length === 0) return; // yalnız forbid_new_files gibi araç-anı gate'leri seçilmiş

  const nowTs = Date.now();
  for (const r of results) {
    await appendAuditModule(state.project_root, {
      ts: nowTs,
      phase: 16 as PhaseId,
      event: r.event,
      caller: "mycl-orchestrator",
      detail: r.detail.slice(0, 200),
    }).catch((e) => log.warn("gate-overlay", "gate denetim kaydi yazilamadi (non-fatal)", e));
  }

  const failed = results.filter((r) => !r.passed);
  if (failed.length === 0) {
    emitChatMessage(
      "system",
      `🛡️ İterasyon gate'leri doğrulandı: ${results.length} kapının hepsi geçti.`,
    );
    return;
  }

  // Kardeş kapının başarısızlık yolu: done ENGELLENİR + iş kuyruğa geri döner (farklı yaklaşımla
  // otomatik yeniden denenir). Sessiz "tamamlandı" damgası YASAK.
  const taskId = runtime.currentTaskId ?? _drainTaskId;
  runtime.currentTaskId = null;
  _drainTaskId = null;
  // Mahkeme (düşük): aynı turda GERÇEK uygulama kapısı da kırmızıysa işi o düşürmüş olur (taskId
  // burada null gelir) — "kuyruğa geri kondu"yu İKİNCİ kez söyleme; yalnız gate bulgularını söyle.
  emitChatMessage(
    "system",
    failed.map((f) => f.message).join("\n") +
      (taskId ? "\n\nİş 'Tamamlandı' DAMGALANMADI; kuyruğa geri kondu." : ""),
  );
  if (taskId) {
    await returnTaskToPending(
      state.project_root,
      taskId,
      `iterasyon gate'i: ${failed.map((f) => f.gate_id).join(", ")} — ${failed[0].detail.slice(0, 120)}`,
    );
    await emitQueueChangedFor(state.project_root);
  }
}

/**
 * GERÇEK-APP DOĞRULAMA KAPISI (YZLLM 2026-07-21) — pipeline sonunda, emitVerificationSummary/
 * onTaskMaybeComplete ÖNCESİNDE çağrılır. Canlı kök: cave /profile "boş sonuç" fix'i Faz 8'i
 * "complete score=100" damgaladı ama bug SÜRDÜ — çünkü yalnız BİRİM-suite yeşili doğrulandı, gerçek
 * çalışan uygulama hiç görülmedi. İKİ KAYNAK: (1) Faz 0 debug fix-routing (ui-only/backend-only)
 * pending_realapp_verify marker'ı bırakır; (2) TAM-DEVELOP SENTEZİ — canlı cave /wellcome kanıtı: bug'lar Faz 0
 * debug'a DEĞİL tam-develop'a (Faz 1-17) yönleniyor → marker kurulmuyor; Faz 6 foreign'da atlanıyor,
 * Faz 16 placeholder → UI hiç uçtan-uca doğrulanmadan "done" oluyor. Marker yoksa: UI + Faz 6 insan-incelemesi-yok
 * + niyet-var ise intent_summary'yi hedef alıp marker SENTEZLE (decideFullDevelopGate). Her iki kaynak da AYNI
 * kapıdan (Playwright E2E) geçip bildirilen bug'ın/niyetin gerçek app'te GERÇEKTEN karşılandığını doğrular.
 *   pass       → sessiz devam (onTaskMaybeComplete 'done' damgalar).
 *   fail       → done ENGELLENİR + returnTaskToPending (attempts+1 → farklı yaklaşımla oto-retry). audit -fail → PARTIAL.
 *   cannot_run → done ENGELLENİR + patchTask(pending, attempts:MAX) (oto-retry YOK; görünür bekler + "Tekrar Dene"). audit -skipped → PARTIAL.
 * KATI #14: marker yok + sentez tetiklenmiyor (Faz 6 insan-incelendi / non-UI / niyet-yok / Playwright kapalı) → SIFIR davranış değişikliği.
 *
 * KAPSAM (mahkeme BULGU 3 canlı çıktı → genişletildi): Greenfield varsayılan mod → Faz 6 insan-incelemesi yapılır
 * → sentez KOŞMAZ (regresyon yok). Faz 6 revise_ui → Faz 6'da parkeder (insan doğrular). Faz 9 risk-fix → kendi
 * controller döngüsü, pipeline-sonu next===null'a girmez (hâlâ kapsam-dışı — risk-fix'in repro senaryosu yok).
 */
async function runRealAppGateAtPipelineEnd(
  stateIn: State,
  /** Prompt 207: yalnız ana döngünün akış sonu çağrısı (`allowPhase16Return`) düşüşte bir kez Faz 16'ya dönebilir. */
  opts: { allowPhase16Return?: boolean } = {},
): Promise<"phase16-return" | void> {
  const cfg = runtime.config;
  if (!cfg) {
    if (stateIn.pending_realapp_verify) log.warn("realapp-gate", "config yok → gerçek-app doğrulama atlandı (no-op)");
    return;
  }
  const playwrightEnabled = cfg.features.playwright_enabled !== false;

  let marker = stateIn.pending_realapp_verify;
  let synthesized = false;
  if (!marker) {
    // TAM-DEVELOP SENTEZİ (YZLLM 2026-07-21, canlı cave /wellcome): bug'lar Faz 0 debug'a DEĞİL tam-develop'a
    // (Faz 1-17) yönleniyor → Faz 0 marker'ı kurulmuyor; Faz 6 foreign'da atlanıyor, Faz 16 placeholder
    // → UI hiç uçtan-uca doğrulanmadan "done" oluyor. Marker yoksa: UI + Faz 6 insan-incelemesi-yok + niyet-var ise
    // intent_summary'yi hedef alıp gerçek-app doğrulamasını SENTEZLE (aynı kapıdan geçir).
    const phase6HumanReviewed = await isPhase6HumanReviewedThisIter(stateIn).catch(() => true);
    const intentEn = (stateIn.intent_summary ?? "").trim();
    const hasUiFiles = await projectHasUiFiles(stateIn.project_root).catch(() => false);
    const dec = decideFullDevelopGate({
      hasPhase0Marker: false,
      projectType: stateIn.project_type,
      hasUiFiles, // project_type=unknown iken GERÇEK UI-dosyası sinyali (regex FP'sini keser)
      phase6HumanReviewed,
      hasIntent: intentEn.length > 0,
      playwrightEnabled,
    });
    if (!dec.run) {
      log.info("realapp-gate", `tam-develop sentezi koşmuyor: ${dec.reason}`);
      return; // marker yok + sentez de yok → no-op (eski davranış)
    }
    const built = buildRealAppVerifyMarker({
      fromErrorAnalysis: false,
      bugReportTr: intentEn, // fallback metin; asıl repro hedefi bug_intent_en'den okunur (çeviri atlanır)
      bugIntentEn: intentEn,
      rootCauseTr: intentEn,
      fixLabel: `tam-develop iterasyon ${stateIn.iteration_count ?? 1}`,
      checkpointRef: undefined, // checkpoint yok → changedFiles null → realAppGateDecision fail-open koşar
      iteration: stateIn.iteration_count ?? 1,
    });
    marker = built.pending_realapp_verify;
    synthesized = true;
    if (!marker) return; // teorik; buildRealAppVerifyMarker fromErrorAnalysis=false → daima döner
  }

  // Marker'ı TÜKET (tek-uçuş) — sentezlenen marker state'te yoktu, yalnız Faz 0 marker'ını temizle+kaydet.
  let state: State = synthesized ? stateIn : { ...stateIn, pending_realapp_verify: undefined };
  runtime.state = state;
  if (!synthesized) await saveState(state);

  const curIter = state.iteration_count ?? 1;
  if (marker.created_iter !== curIter) {
    log.warn("realapp-gate", "bayat marker (farklı iterasyon) — atlandı", {
      created_iter: marker.created_iter,
      curIter,
    });
    return;
  }

  // Faz 0 marker'ında realAppGateDecision (değişen-dosya + tip kararı); sentezlenen markerda decideFullDevelopGate
  // ZATEN karar verdi (gerçek UI-dosyası + Faz 6 yok) → tekrar realAppGateDecision KOŞMA (unknown+regex-miss'te o
  // 'run:false' derdi ve sentezi çelişkiyle iptal ederdi). Fail-open uyumlu.
  if (!synthesized) {
    let changedFiles: string[] | null = null;
    if (marker.checkpoint_ref) {
      try {
        changedFiles = await getChangedFiles(state.project_root, marker.checkpoint_ref);
      } catch {
        changedFiles = null; // tespit edilemedi → realAppGateDecision fail-open (koş)
      }
    }
    // has_ui spec-sinyali YALNIZ burada (Faz 0 marker'ı) gerekli → no-op/sentez yollarında hesaplama (LOW: mahkeme).
    const hasUiSpecSignal = await shouldRunMechanical(state.project_root, "has_ui").catch(() => true);
    const decision = realAppGateDecision({
      isFixIteration: true, // Faz 0 fix dalı → bu iterasyonda doğrulanacak iş var
      projectType: state.project_type,
      hasUiSpecSignal,
      changedFiles,
      playwrightEnabled,
    });
    if (!decision.run) {
      log.info("realapp-gate", `gerçek-app doğrulama koşmuyor: ${decision.reason}`);
      return; // done normal (eski davranış)
    }
  }

  // Doğrulamayı koş — verify-feature.ts altyapısı (dev-server + Playwright + codegen + mock-guard).
  // MAHKEME HIGH (2 müfettiş): çağrı ÇIPLAK bırakılırsa (kardeş pipeline-end çağrılarının hepsi .catch'li) bir
  // istisna pipeline'ı çökertir + marker zaten tüketilmiş olduğundan doğrulama KALICI kaybolur + işin gerçek
  // nedeni jenerik "terminal hata"yla örtülür. İstisna → cannot_run("error"): done ENGELLENİR (sessiz done değil).
  let result: RealAppGateOutcome;
  let statePatch: Partial<State> | undefined;
  let verifyToolCounts: Record<string, number> | undefined; // prompt 249
  // 2026-11-29 (prompt 50): doğrulama penceresinde izleyicinin yakaladığı ham satırlar düşüş nedenine girer (koşu 50:
  // vekil hatası 11 kez kaydedildi ama düşüş nedeninde yoktu).
  const verifyWindowStart = Date.now();
  try {
    const r = await runRealAppBugGate(
      {
        bug_intent_tr: marker.bug_intent_tr,
        bug_intent_en: marker.bug_intent_en,
        root_cause_tr: marker.root_cause_tr,
        fix_label: marker.fix_label,
      },
      { state, config: cfg, synthesized },
    );
    result = r.result;
    statePatch = r.statePatch;
    verifyToolCounts = r.toolCounts;
  } catch (err) {
    log.error("realapp-gate", "gerçek-app doğrulama işi beklenmedik istisna verdi → cannot_run(error), done engellenir", err);
    result = { outcome: "cannot_run", reason: "error" };
    statePatch = undefined;
  }
  if (statePatch) {
    state = { ...state, ...statePatch };
    runtime.state = state;
    await saveState(state);
  }

  const nowTs = Date.now();
  // Prompt 249: doğrulama adımının süresi ve ajanın araç çağrısı sayıları (geçti ve düştü satırının sonunda).
  const verifyTiming = adversarialTimingDetail({ ms: nowTs - verifyWindowStart, toolCounts: verifyToolCounts ?? {} });
  if (result.outcome === "pass") {
    await appendAuditModule(state.project_root, {
      ts: nowTs,
      phase: 16 as PhaseId,
      event: "realapp-verify-pass",
      caller: "mycl-orchestrator",
      detail: `${marker.fix_label ?? marker.bug_intent_tr.slice(0, 80)}${verifyTiming}`,
    });
    emitChatMessage(
      "system",
      // MAHKEME MEDIUM (kapsam-aşımı): sentezde "bug" tüm niyettir → tek senaryo geçmesi niyetin TAMAMINI kanıtlamaz;
      // Faz 0 marker'ında bildirilen tek bug'dır → güçlü iddia doğru. Mesaj kaynağa göre.
      synthesized
        ? "✅ Gerçek uygulama doğrulaması geçti — niyetin temel senaryosu çalışan uygulamada doğrulandı (birim değil, gerçek arayüz)."
        : "✅ Gerçek uygulama doğrulaması geçti — bildirilen sorun çalışan uygulamada gerçekten çözüldü.",
    );
    return; // done normal (onTaskMaybeComplete 'done' damgalar)
  }

  // UYGULANAMAZ (YZLLM onayı 2026-07-24, "UI değişmeyen işlerde kapıyı uygulanamaz say"): SENTEZLENMİŞ
  // kapıda (Faz 6 atlanınca niyetten türetilen — kullanıcının bildirdiği somut bug DEĞİL) ajan senaryo
  // DOSYASINI hiç üretemediyse (not_found = "bu niyetten çalışan arayüz senaryosu çıkaramadım" deklarasyonu),
  // bu iş arayüz senaryosuna çevrilemiyor demektir (örn. güvenlik bulgusu giderme, test altyapısı tamiri).
  // Canlı kanıt (cave): işler suite yeşili + Faz 8 100 iken bu köşede attempts=MAX'a damgalanıp tavana
  // oturuyordu. Bu köşe NÖTR uygulanamaz → done NORMAL; özet ➖ basar. MAHKEME HIGH daraltması: YALNIZ
  // not_found — codegen_failed (LLM üretim hattı), guard_tripped (mock/vacuous hile sinyali!), aborted
  // (kesinti/iptal) ve ortamsal engeller SERT kalır; Faz 0 GERÇEK bug marker'ı (synthesized=false) aynen.
  // Prompt 207: Faz 16'ya dönülmüş yinelemede "uygulanamadı" nötr sayılmaz (öteki `cannot_run` nedenleriyle aynı yol).
  const returnedThisIter = realAppReturnedThisIteration(state);
  if (realAppNotFoundIsNeutral(synthesized, returnedThisIter) && result.outcome === "cannot_run" && result.reason === "not_found") {
    await appendAuditModule(state.project_root, {
      ts: nowTs,
      phase: 16 as PhaseId,
      event: "realapp-verify-skipped",
      caller: "mycl-orchestrator",
      detail: `not_applicable_${result.reason}`, // emitVerificationSummary bunu ➖ nötr sınıflar
    });
    emitChatMessage(
      "system",
      "➖ Gerçek uygulama doğrulaması bu işe uygulanamadı — iş, çalışan arayüzde tek bir kullanıcı senaryosuna çevrilemedi (örn. güvenlik/test altyapısı işi). İş test yeşiliyle tamamlandı; arayüzü değiştiren işlerde bu doğrulama aynen koşmaya devam ediyor.",
    );
    return; // done NORMAL işler (onTaskMaybeComplete 'done' damgalar) — tavana damgalama YOK.
  }

  // Prompt 207: düşüşte iş kuyruğa dönmeden bir kez Faz 16'ya dönülür mü (ana döngü çağrısı, Faz 16 bu yinelemede koştu, daha önce
  // dönülmedi, kullanıcı durdurmadı). Dönülürse iş geçerli iş olarak kalır (kimlik yuvaları boşaltılmaz).
  let phase16Return = false;
  if (result.outcome === "fail") {
    const iterEvents = opts.allowPhase16Return
      ? await readAuditLog(state.project_root)
          .then((ev) => eventsSince(ev, state.iteration_started_at ?? 0))
          .catch((e: unknown) => {
            log.warn("realapp-gate", "Faz 16 dönüşü için denetim kaydı okunamadı → bugünkü yol (kuyruğa geri koyma)", e);
            return null;
          })
      : null;
    const dec = realAppPhase16ReturnDecision({
      fromMainLoop: opts.allowPhase16Return === true,
      phase16InScope: iterEvents !== null && phase16RanThisIteration(iterEvents),
      alreadyReturned: returnedThisIter,
      userStopped: isUserInitiatedAbort(),
    });
    phase16Return = dec.ret;
    if (!dec.ret) log.info("realapp-gate", `Faz 16'ya dönülmüyor: ${dec.why}`);
  }

  // fail / cannot_run → done'ı ENGELLE: currentTaskId + _drainTaskId null → onTaskMaybeComplete no-op.
  const taskId = runtime.currentTaskId ?? _drainTaskId;
  if (!phase16Return) {
    runtime.currentTaskId = null;
    _drainTaskId = null;
  }

  if (result.outcome === "fail") {
    const runtimeNote = realAppRuntimeNote(runtimeLinesSince(verifyWindowStart));
    // Prompt 133 (deneme 106): ayrıntı yalnız ön yüzün "proxy error … ECONNREFUSED" satırlarını taşıyordu; arka ucun neden
    // ayakta olmadığı kayıtta yoktu → arka uç çıktısının son satırları da eklenir; uzun çıktının tamamı iz kaydına.
    const backendTail = backendOutputTail(stripAnsi(managedAppRecentOutput()));
    if (backendTail.length > 0) {
      log.warn("orchestrator", "realapp-verify-fail — arka uç çıktısı", { lines: backendTail, failSnippet: result.failSnippet });
    }
    await appendAuditModule(state.project_root, {
      ts: nowTs,
      phase: 16 as PhaseId,
      event: "realapp-verify-fail",
      caller: "mycl-orchestrator",
      detail:
        `${result.failSnippet.slice(0, 200)}${runtimeNote ? ` | ${runtimeNote.slice(0, 300)}` : ""}` +
        (backendTail.length > 0 ? ` || backend: ${backendTail.join(" ⏎ ").slice(-700)}` : "") +
        // Prompt 172: bekleyen adım ve kanıt dosyası (ya da yazılamadığı) — ayrıntının sonunda, önceki alanlar aynen.
        ` || bekleyen adım: ${(result.waitingStep ?? WAITING_STEP_UNKNOWN).slice(0, 200)}` +
        (result.evidencePath ? ` || kanıt: ${result.evidencePath}` : result.evidenceError ? ` || kanıt yazılamadı: ${result.evidenceError.slice(0, 120)}` : "") +
        // Prompt 206: doğrulama ajanının kök neden teşhisi ("test doğru, uygulama bozuk") — yalnız teşhis varken, sonda.
        (result.appBugDiagnosis ? ` || teşhis: ${result.appBugDiagnosis.replace(/\s+/g, " ").slice(0, 300)}` : "") +
        // Prompt 249: süre ve araç sayıları en sonda (önceki alanlar aynen).
        ` ||${verifyTiming}`,
    });
    // Ayrıntı satırları (çalışma zamanı, bekleyen adım, teşhis, kanıt) iki iletide aynı.
    const failDetailLines =
      (runtimeNote ? `\nDoğrulama sırasında uygulamanın çıktısında yakalanan hatalar: ${runtimeNote}` : "") +
        `\nBekleyen adım: ${result.waitingStep ?? WAITING_STEP_UNKNOWN}` +
        (result.appBugDiagnosis
          ? `\nDoğrulama ajanının teşhisi (uygulama hatası, test doğru): ${result.appBugDiagnosis.replace(/\s+/g, " ").slice(0, 600)}`
          : "") +
        (result.evidencePath
          ? `\nKanıt dosyası (koşuların çıktısı ve hata bağlamı): ${result.evidencePath}`
          : result.evidenceError
            ? `\n⚠️ Kanıt dosyası yazılamadı: ${result.evidenceError.slice(0, 160)}`
            : "");
    if (phase16Return) {
      // Prompt 207: kuyruğa geri koyma yok; işaret `continue`'dan ÖNCE kaydedilir (süreç dönüşün ortasında ölürse sürdürmede ikinci
      // dönüş olmaz). Faz 0 işareti yeniden kurulur: ikinci kapı koşusu aynı doğrulamayı yapsın (sentezde işaret durumda yoktu).
      // `current_phase: 16`: dönüş anında kapanırsa açılış Faz 16'dan sürer (kayıttaki `realapp-verify-fail` o tamamlanmayı bayat yapar).
      emitChatMessage(
        "system",
        (synthesized
          ? "❌ Gerçek uygulama doğrulaması düştü — isteğin temel senaryosu çalışan uygulamada geçmedi."
          : "❌ Gerçek uygulama doğrulaması düştü — bildirilen sorun çalışan uygulamada hâlâ görülüyor.") +
          " İş kuyruğa dönmeden önce bir kez Faz 16'da onarılacak: kapının yazdığı senaryo Faz 16'da koşacak, düşerse Faz 16 düzeltecek, " +
          "kesin kapılar yeniden koşacak ve doğrulama yeniden yapılacak." +
          failDetailLines,
      );
      await appendAuditModule(state.project_root, {
        ts: Date.now(),
        phase: 16 as PhaseId,
        event: REALAPP_PHASE16_RETURN_EVENT,
        caller: "mycl-orchestrator",
        detail: `iter=${state.iteration_count ?? 1}${result.evidencePath ? ` kanıt=${result.evidencePath}` : ""}`,
      });
      state = {
        ...(runtime.state ?? state),
        realapp_phase16_return: { ts: state.iteration_started_at ?? 0, iter: state.iteration_count ?? 1, at: Date.now() },
        pending_realapp_verify: synthesized ? undefined : marker,
        current_phase: 16 as PhaseId,
        updated_at: Date.now(),
      };
      runtime.state = state;
      await saveState(state);
      return "phase16-return";
    }
    emitChatMessage(
      "system",
      (synthesized
        ? "❌ Gerçek uygulama doğrulaması BAŞARISIZ — isteğin temel senaryosu çalışan uygulamada geçmedi. İş 'Tamamlandı' DAMGALANMADI; kuyruğa geri kondu, bir sonraki denemede farklı bir yaklaşım kullanılacak."
        : "❌ Gerçek uygulama doğrulaması BAŞARISIZ — bildirilen sorun çalışan uygulamada HÂLÂ görülüyor. İş 'Tamamlandı' DAMGALANMADI; kuyruğa geri kondu, bir sonraki denemede farklı bir yaklaşım kullanılacak.") +
        failDetailLines,
    );
    if (taskId) {
      // Prompt 172: sonraki deneme özet + bekleyen adım + kanıt dosyası yolunu görür (bu not için `last_fail` sınırı yükseltildi).
      await returnTaskToPending(
        state.project_root,
        taskId,
        `gerçek-app doğrulaması: sorun sürüyor — ${realAppFailNote(result)}` +
          (runtimeNote ? ` | çalışma zamanı: ${runtimeNote.slice(0, 300)}` : ""),
        { lastFailMax: REALAPP_FAIL_NOTE_MAX },
      );
      await emitQueueChangedFor(state.project_root);
    }
    return;
  }

  // cannot_run → dürüst "kanıtlayamadım" (ortamsal engel ya da kanıt sayılmayan sonuç) → done ENGELLE + oto-retry YOK (3× boşa
  // koşturma). Prompt 186: neden ifadesi `realAppSkipPhrase`'ten (test hiç koşmadıysa "koşamadı", koştu ama kanıt sayılmadıysa
  // "sayılmadı"); onarım beklentiyi değiştirdiyse ayrıntı kaybı taşır (`not_applicable` ile başlamaz → nötr sayılmaz).
  const skipDetail =
    result.reason === "repair_changed_expectation"
      ? `${result.reason}: ${result.repairLoss.join(", ")}`.slice(0, 300)
      : result.reason;
  const why = realAppSkipPhrase([skipDetail]);
  await appendAuditModule(state.project_root, {
    ts: nowTs,
    phase: 16 as PhaseId,
    event: "realapp-verify-skipped",
    caller: "mycl-orchestrator",
    detail: skipDetail,
  });
  emitChatMessage(
    "system",
    `⚠️ Gerçek uygulama doğrulaması ${why} — fix yalnız birim testleriyle doğrulandı, çalışan uygulamada KANITLANMADI. İş 'Tamamlandı' damgalanmadı; kuyrukta görünür bekliyor (otomatik denenmez; "Tekrar Dene" ile yeniden başlatabilirsin).`,
  );
  if (taskId) {
    await patchTask(state.project_root, taskId, {
      status: "pending",
      attempts: MAX_TASK_AUTO_RETRIES,
      last_fail: `gerçek-app doğrulaması ${why}`,
    });
    await emitQueueChangedFor(state.project_root);
  }
}

/**
 * Prompt 70: iş kimlik yuvasındaki yarım iş `activeRoot` dışındaki bir projeye aitse (proje değişti) onu KENDİ kuyruğuna
 * geri koy (deneme sayılmaz — proje değişimi işin suçu değil) ve yuvayı boşalt; açık projenin durumuna dokunmaz. Karar saf
 * `taskBelongsToOtherProject`'te. Bir şey yaptıysa true.
 */
async function releaseTaskOfOtherProject(activeRoot: string): Promise<boolean> {
  const id = runtime.currentTaskId;
  if (!id || !taskBelongsToOtherProject({ taskRoot: runtime.currentTaskRoot, activeRoot })) return false;
  const oldRoot = runtime.currentTaskRoot as string;
  runtime.currentTaskId = null;
  if (_drainTaskId === id) _drainTaskId = null;
  _pendingStopReason = null;
  _pendingNoAutoRetry = false;
  // Eski proje klasörü silinmişse yeniden yaratma (kuyruk yazımı klasörü kurar).
  if (existsSync(pathJoin(oldRoot, ".mycl"))) {
    await patchTask(oldRoot, id, {
      status: "pending",
      last_fail: "proje değişti — iş yarıda bırakıldı (deneme sayılmadı)",
    }).catch((e: unknown) => log.warn("orchestrator", "önceki projenin işi geri konamadı", e));
    await logPhaseRowsClose(oldRoot, id); // prompt 194: yarıda bırakılan geçişin satırı o anda kapanır ("kesildi")
  }
  log.info("orchestrator", "önceki projenin yarım işi kendi kuyruğuna geri kondu", { id, oldRoot, activeRoot });
  emitChatMessage(
    "system",
    "ℹ️ Önceki projenin yarım kalan işi o projenin kuyruğuna geri kondu (deneme sayılmadı); bu projenin durumuna dokunulmadı.",
  );
  return true;
}

/**
 * Pipeline TAM çözüldüğünde (advanceToNextPhase finally, derinlik 0) çağrılır.
 * (1) Orphan uzlaştırma: currentTaskId set ama park YOK → iş bitmeden durdu →
 *     "dropped" (sonsuza "running" + kuyruk-kilidi önlenir). (2) Drain oturumu
 *     açıksa sıradaki AUTO işi seri işle (_handlingUserMessage yeniden alınır).
 * Meşgulse (başka iş/kilit/redirect) no-op → bir sonraki boşalmada tekrar denenir.
 */
async function reconcileAndDrainTasks(): Promise<void> {
  // Ucuz guard'lar (await YOK) → hemen _draining al (#3: orphan-drop await'lerinden
  // ÖNCE kilitle ki iki reconcile interleave olmasın).
  if (_draining) return;
  if (_handlingUserMessage || runtime.controller !== null || _pipelineDepth > 0) return;
  if (_pendingRedirect !== null) return;
  if (!runtime.state) return;
  _draining = true;
  try {
    // Birleşik döngü: her turda (a) orphan uzlaştır (park değilse düşür, parktaysa dur),
    // (b) oturum açıksa sıradaki AUTO işi başlat. Bir iş Faz 1'de terminal hata verirse
    // (failPhase advance ETMEDEN döner) currentTaskId set kalır → bir SONRAKİ turda
    // orphan-drop yakalar (#2: drain-loop terminal-fail kuyruğu kilitlemez).
    while (_pendingRedirect === null && runtime.state) {
      const root = runtime.state.project_root;
      // Prompt 70: yarım iş BAŞKA projeye aitse (proje bu arada değişti) onu kendi kuyruğuna geri koy ve açık projenin
      // durumuna DOKUNMA — aşağıdaki terminal hata sıfırlaması yeni projenin niyetini silerdi.
      if (await releaseTaskOfOtherProject(root)) {
        // Açık projede akış sürüyorsa bu (eski) sürücü orada iş başlatmasın; kendi uzlaştırması akış bitince koşar.
        if (runtime.controller !== null || _pipelineDepth > 0 || isPipelineParked()) break;
        continue;
      }
      if (runtime.currentTaskId) {
        if (isPipelineParked()) break; // kullanıcı cevabı bekleniyor → dur
        // Kullanıcı başka bir faza yönlendirdi ve o faz henüz başlamadı → bu terminal hata DEĞİL.
        // İşi pending'e düşürmek ve durumu silmek, kullanıcının verdiği hedefi de silmek olurdu.
        if (_userRedirectPending !== null) break;
        // park DEĞİL → iş tamamlanmadan durdu (terminal fail/abort) → düşür, devam et.
        const id = runtime.currentTaskId;
        runtime.currentTaskId = null;
        // YZLLM 2026-07-18: düşürme YOK — pending + attempts (tavan dolunca otomatik seçilmez, görünür bekler).
        // Somut STOP nedeni varsa (ensureAutonomousContinuation bıraktı) onu taşı — jenerik not ezmesin.
        const stopReason = _pendingStopReason ?? "pipeline iş tamamlanmadan durdu (terminal hata/kesinti)";
        _pendingStopReason = null;
        const noAutoRetry = _pendingNoAutoRetry; // prompt 146: süre bütçesi aşımı → otomatik yeniden deneme yok
        _pendingNoAutoRetry = false;
        await returnTaskToPending(root, id, stopReason, { noAutoRetry });
        // KESİNTİ AYRIMI (YZLLM kararı 2026-07-30): sağlayıcı kapalı olduğu için duraklamışsak ortada
        // TERMİNAL HATA YOK — iterasyon durumunu (faz/niyet/spec) SİLMEK 23 kez spec'i baştan ürettirdi.
        // Kesintide durumu koru + işe "hangi fazda kaldı" yaz; erişim dönünce oradan sürer.
        const keep = shouldPreserveIterationState({
          outageWaiting: isLlmOutageWaiting(),
          userRedirect: _userRedirectPending !== null,
          currentPhase: runtime.state.current_phase,
          hasIntent: Boolean(runtime.state.intent_summary),
          iterationStartedAt: runtime.state.iteration_started_at,
        });
        if (keep.preserve) {
          await patchTask(root, id, {
            resume_phase: keep.resumePhase,
            resume_iter_ts: keep.resumeIterTs,
          }).catch((e) => log.warn("orchestrator", "resume bilgisi yazılamadı", e));
          log.info("orchestrator", "kesinti — iterasyon durumu korundu", { phase: keep.resumePhase });
          await emitQueueChangedFor(root);
          continue; // state reset + clarify temizliği ATLANIR (ilerleme korunur)
        }
        // YZLLM 2026-07-03 (mahkeme — kritik): düşen iş BAYAT iterasyon-state'i (current_phase/intent_summary/spec/
        // iteration_started_at) bırakıyordu → SONRAKİ kuyruk işi bunları devralıp (wasPipelineCompleted reset'i proje-
        // ömründe ilk tamamlamadan ÖNCE hiç koşmaz) yanlış resume + yanlış clarify-enjeksiyonu yapıyordu (kapat-aç'ta
        // task2, task1'in terk edilmiş işini task2 etiketiyle sessizce sürdürüyordu). Düşen işin state'ini TEMİZLE →
        // sonraki iş sıfırdan Faz 1. (Resume yolu bu drop'tan GEÇMEZ; yalnız terminal-fail düşen işlerde tetiklenir.)
        runtime.state = { ...runtime.state, ...droppedIterationReset() };
        await saveState(runtime.state);
        // SESSİZ DÜŞÜŞ YOK (KATI #4). Bu blok iterasyonun niyetini, spec onayını ve artefakta giden
        // TEK İŞARETÇİYİ (iteration_started_at) siliyor; canlı kanıtta bu sessizce olduğu için
        // kullanıcı neden "Faz 4'ü tamamla" dendiğini anlayamadı ve var olan spec'i yanlış yerde aradı.
        emitChatMessage(
          "system",
          "🔄 Yarıda kalan iterasyonun durumu temizlendi (niyet + spec onayı sıfırlandı) — sonraki iş " +
            "bayat durumu devralmasın diye. Üretilmiş dosyalar SİLİNMEDİ, yerinde duruyor.",
        );
        await appendAuditModule(root, {
          ts: Date.now(),
          phase: 1,
          event: "iteration-state-reset",
          caller: "mycl-orchestrator",
          detail: `terminal_fail task=${id}`,
        }).catch(() => {});
        clearClarifyLog(root); // yarım işin clarify Q&A'sı sonraki denemeye SIZMASIN
        await emitQueueChangedFor(root);
      }
      // ⚡ Aktif paralel küme (2026-07-16): birleşik pipeline parktaysa dur; park DEĞİLSE
      // tamamlanmadan durmuş (terminal fail) → işleri BİR KEZ pending'e döndür (tek-atış
      // fail-set → yeniden kümelenmez, sıralı işlenir; hiçbir iş kaybolmaz).
      if (runtime.currentBatch) {
        if (isPipelineParked()) break;
        const batch = runtime.currentBatch;
        runtime.currentBatch = null;
        // Prompt 146 (inceleme bulgusu): küme süre bütçesi aşıldığı için durduysa işler kendiliğinden yeniden koşmaz.
        const batchNoAutoRetry = _pendingNoAutoRetry;
        _pendingNoAutoRetry = false;
        if (batchNoAutoRetry) _pendingStopReason = null; // prompt 235: metinli bayrakta da (kullanıcı durdurdu) aynı
        for (const tid of batch.taskIds) {
          _batchFailedIds.add(tid);
          await patchTask(root, tid, batchNoAutoRetry ? { status: "pending", attempts: MAX_TASK_AUTO_RETRIES } : { status: "pending" });
          await notePieceEnd(root, tid, batchNoAutoRetry ? "stopped" : "requeued", "paralel küme tamamlanmadan durdu"); // prompt 195
        }
        await emitQueueChangedFor(root);
        emitChatMessage(
          "system",
          typeof batchNoAutoRetry === "string"
            ? `⏸️ Paralel küme durdu: ${batchNoAutoRetry} — işler kuyrukta bekliyor, otomatik olarak yeniden KOŞMAYACAK; "Tekrar Dene" ile yeniden başlatabilirsin.`
            : batchNoAutoRetry
            ? '⏸️ Paralel küme süre bütçesi aşıldığı için durdu — işler kuyrukta bekliyor, otomatik olarak yeniden KOŞMAYACAK; "Tekrar Dene" ile yeniden başlatabilirsin.'
            : "⚠️ Paralel küme tamamlanmadan durdu — işler kuyruğa geri kondu, SIRALI işlenecek (kayıp yok).",
        );
      }
      if (!_drainActive) break; // aktif drain oturumu yok → yalnız orphan uzlaştırıldı
      // TEK AKIŞ KURALI (2026-11-28, inceleme bulgusu): kuyruk işine bağlı OLMAYAN bir akış (açılıştaki kendiliğinden
      // sürdürme) Faz 6 incelemesinde parktaysa yeni işi onun üstüne başlatma — runDevelopIteration incelenecek
      // uygulamayı kapatıp durumu sıfırlardı (kural 9). Onay gelince advanceToNextPhase'in finally'si uzlaştırmayı
      // yeniden koşar. (Akış dışı Faz 1 sorusu beklerken denetleyici dolu → yukarıdaki guard zaten girişi keser.)
      // Prompt 114: işletim sistemi engeli parkı da aynı kural — akış `devam` bekliyor, yeni iş onun üstüne başlamaz.
      const envBlock = runtime.state.pending_env_block;
      if (!runtime.currentTaskId && !runtime.currentBatch && envBlock) {
        const parkKey = `${root}::env::${envBlock.phase}::${envBlock.program}`;
        if (_uiReviewQueueNotice !== parkKey) {
          _uiReviewQueueNotice = parkKey;
          const pendingCount = (await readTasks(root).catch(() => [])).filter((t) => (t.status ?? "pending") === "pending").length;
          if (pendingCount > 0) emitChatMessage("system", envBlockParkedNotice(envBlock, pendingCount));
        }
        break;
      }
      if (!runtime.currentTaskId && runtime.state.pending_ui_review) {
        // Sessiz bekleme yok (KATI #4): her park için bir kez söyle (İş Ekle / açılış / plan onayı yolları da buraya düşer).
        const parkKey = `${root}::${runtime.state.iteration_started_at ?? 0}`;
        if (_uiReviewQueueNotice !== parkKey) {
          _uiReviewQueueNotice = parkKey;
          const pendingCount = (await readTasks(root).catch(() => [])).filter((t) => (t.status ?? "pending") === "pending").length;
          if (pendingCount > 0)
            emitChatMessage(
              "system",
              `📥 Kuyrukta ${pendingCount} bekleyen iş var; başlatmadım çünkü Faz 6 arayüz incelemesi **senin onayını bekliyor**: ` +
                "uygulamayı inceleyip `tamam` yazarsan akış sürer ve sıra bekleyen işe gelir; işi durdurmak için `iptal` yaz.",
            );
        }
        break;
      }
      _handlingUserMessage = true; // seri garanti (kullanıcı mesajıyla yarış yok)
      let ran = false;
      try {
        // ⚡ Önce paralel küme dene (bayrak + ≥2 bağımsız iş + git temiz); olmuyorsa sıralı tek iş.
        // `_drainActive` ara kontrolü: küme denemesi SİSTEMİK bir engelle (gate overlay derlenemedi)
        // drain'i kapattıysa sıralı yol aynı engele girip kullanıcıya aynı hatayı ikinci kez anlatmasın.
        // Mevcut yollar _drainActive'e dokunmaz → eski davranış birebir korunur.
        ran = (await tryStartTaskBatch()) || (_drainActive && (await startNextPendingTask()));
      } finally {
        _handlingUserMessage = false;
      }
      if (!ran) break; // bekleyen AUTO iş yok (startNextPendingTask _drainActive=false yaptı)
      // ran=true → iş koştu; döngü başına dön: done(currentTaskId=null→sıradaki) /
      // park(currentTaskId set→break) / fail(currentTaskId set,park değil→drop+devam).
    }
  } finally {
    _draining = false;
  }
  // Bu sırada kullanıcı yönlendirmesi biriktiyse işle (öncelikli).
  if (_pendingRedirect !== null) {
    const r = _pendingRedirect;
    _pendingRedirect = null;
    clearUserInitiatedAbort();
    await handleUserMessage(r);
  }
}

/**
 * İş-listesi sürücüsünü "ateşle" (YZLLM 2026-06-15: "iş listesindekileri sıra sıra
 * pipeline'dan geçirsin sistem; böyle kullanılsın MyCL"). Bekleyen iş varsa drain
 * oturumunu aç + uzlaştırmayı tetikle (sistem boşalınca işler; meşgulse reconcile
 * no-op → sonra). İŞ EKLE ile yeni iş geldiğinde + proje açılışında bekleyen iş
 * varsa çağrılır → kullanıcı mesaj göndermeden iş-listesi kendiliğinden işlenir.
 */
async function kickWorkQueue(): Promise<void> {
  if (!runtime.state) return;
  const items = await readTasks(runtime.state.project_root);
  if (!nextPendingTask(items)) return; // bekleyen iş yok → tetikleme
  // MAHKEME (2026-07-23): yeni iş tetiği = "şimdi dene" iradesi (handleRunPhase emsali) → bekle-ve-devam
  // iptal. Yoksa bayat bekleme bayrağı (kesinti düzeldi ama zamanlayıcı ateşlenmedi penceresi)
  // returnTaskToPending'in deneme-muafiyetini yanlış açık tutar (gerçek hata da sayılmazdı). Kesinti
  // hâlâ sürüyorsa ilk faz hatası (failPhase usage-limit/kredi dalları) beklemeyi YENİDEN kurar.
  cancelLlmOutageWait();
  _drainActive = true;
  setImmediate(() => {
    void reconcileAndDrainTasks().catch((e: unknown) =>
      log.error("orchestrator", "iş-listesi sürücü tetikleme hatası", e),
    );
  });
}

/**
 * Sonraki faza geç. Eksik faz controller'ları için (Phase 4'e gidene kadar
 * 2-3 skip edilir) skip event'i yazılır. Phase 4'e ulaşınca controller başlatılır.
 */
/**
 * Spec.md içeriğine bakıp koşullu mechanical fazları (P17/P18) atla. Heuristic:
 *   - has_ui: spec'te "ui"|"frontend"|"görsel" geçiyorsa true.
 *   - has_nfr: spec'te "load"|"performance"|"throughput"|"latency" geçiyorsa true.
 *   - has_database: "database"|"db"|"prisma"|"sql" geçiyorsa true.
 *   - always: her zaman true.
 */
async function shouldRunMechanical(
  projectRoot: string,
  skip_unless: "has_ui" | "has_web_target" | "has_nfr" | "has_database" | "always" | undefined,
): Promise<boolean> {
  if (!skip_unless || skip_unless === "always") return true;
  let spec = "";
  try {
    // Faz 3 (devs/): codegen-okur per-iter spec (runtime.state modül-seviye). state yoksa kök fallback.
    spec = await fsReadFile(
      runtime.state ? currentSpecPath(runtime.state) : pathJoin(projectRoot, ".mycl", "spec.md"),
      "utf-8",
    );
  } catch (e) {
    // KUŞKUDA FULL (sessiz-fallback denetimi): spec okunamazsa skip-koşulunu DEĞERLENDİREMEYİZ → atlamak
    // (return false) gate'i sessizce no-op yapar (false-green). Güvenli taraf = gate'i KOŞ (return true) +
    // GÖRÜNÜR uyarı. (ENOENT bile olsa: spec yoksa atlamak değil, emniyetli koşmak.)
    const code = (e as { code?: string }).code;
    log.error("orchestrator", "shouldRunMechanical: spec okunamadı → gate emniyetli KOŞULUYOR (atlanmıyor)", { code, error: String(e) });
    emitChatMessage(
      "system",
      `⚠️ Faz atlama koşulu için spec okunamadı (${code ?? "hata"}) → gate atlanmıyor, emniyetli şekilde KOŞULUYOR (kuşkuda full).`,
    );
    return true;
  }
  // Regex sinyal mantığı TEK KAYNAK'ta (mechanical-skip-signal.ts) — SAF + birim-testli (gölge-test yok). Bkz o modül.
  return specSignalMatches(spec.toLowerCase(), skip_unless);
}

/**
 * v15.6 (2026-05-24): needed_phases scope check. Yalnızca opsiyonel fazlar
 * etkilenir — zorunlu fazlar her zaman çalışır. needed_phases undefined ise
 * eski davranış (tüm fazlar çalışır).
 */
function isPhaseSkippedByScope(state: State, phaseId: number): boolean {
  // YZLLM 2026-06-11 (#2 deliği): Faz 8 (TDD/testler) ARTIK ZORUNLU — atlanırsa hiç test yazılmaz → test-temelli
  // doğrulama (Faz 14) boşalır → kontrol delinir.
  // YZLLM 2026-06-15: Faz 6 (UI incelemesi) DE ARTIK ZORUNLU — "UI değişikliği gerekmese bile UI'yi görmem,
  // direksiyonu nereye kıracağımı seçmem gerekebilir; hiç atlanmamalı". Backend/mantık işinde bile Faz 6
  // koşar → kullanıcıya mevcut UI'yi gösterip incelemeyi devreder. Yalnız 5 (UI üretimi) ve 7 (DB) gerçekten
  // opsiyonel (UI değişikliği/DB yoksa boş üretim/şema yapma). Faz 6/8/9 + zorunlu mekanik gate'ler her zaman çalışır.
  // Prompt 94: kural saf `phaseOutOfScope`'ta (resume-decision.ts; davranış birebir).
  return phaseOutOfScope(phaseId, state.needed_phases);
}

/**
 * Prompt 256: faz sırası kapısının akış tarafı. İstek (`start`: "şu fazı çalıştır", `closed`: "şu faz kapandı") saf kurala
 * (`phaseEntryDecision`) sorulur. Takılırsa görünür ileti ve `phase-order-redirect` kaydı düşer; akış kapanmamış ilk fazdan
 * yürür. Dönüş: döngünün başlayacağı `from` ya da Faz 1 (döngü Faz 1'i çalıştıramaz: `PHASE_TRANSITIONS[0] = null`; prompt 257:
 * Faz 1 başlatma isteği de buraya düşer).
 */
// SENKRON (bilerek): `advanceToNextPhase` sayaç artışına kadar senkron kalmalı (round-5 #1); kayıt yazımı beklenmez.
function phaseOrderGate(req: PhaseEntryRequest, via: string): { from: PhaseId } | { phase1: true } {
  const ct = clampClosedThrough(runtime.state?.closed_through);
  const d = phaseEntryDecision(req, ct);
  if (d.ok) return "phase1" in d ? { phase1: true } : { from: d.from as PhaseId };
  const what = req.kind === "closed" ? `"Faz ${req.phase} kapandı" bildirimi` : `Faz ${req.phase} isteği`;
  emitChatMessage(
    "system",
    `↪️ ${what} sıraya uymuyor: en son Faz ${ct} kapandı. Fazlar sırayla yürür; Faz ${d.start}'den devam ediyorum.`,
  );
  if (runtime.state) {
    void appendAuditModule(runtime.state.project_root, {
      ts: Date.now(),
      phase: d.start as PhaseId,
      event: PHASE_ORDER_REDIRECT_EVENT,
      caller: "mycl-orchestrator",
      detail: `requested=${req.phase} kind=${req.kind} closed_through=${ct} start=${d.start} via=${via}`.slice(0, 300),
    }).catch((e: unknown) => log.warn("orchestrator", "phase-order-redirect yazılamadı", e));
  }
  return d.start <= 1 ? { phase1: true } : { from: (d.start - 1) as PhaseId };
}

/** Prompt 257: yeniden başlayan Faz 1'in istek metni bulunamazsa Faz 1 bununla başlar (isteği kullanıcıdan yeniden ister). */
const PHASE1_TEXT_PLACEHOLDER = "(devam: niyet tekrar açıklanacak)";

/**
 * Prompt 256/257: Faz 1'in tek giriş yolu — `startPhase(1)` (kapının Faz 1'e düşürdüğü istek, "devam", kenar çubuğu, düzeltme
 * yönlendiricisinin Faz 1'i yeniden çalıştırması). Canlı istek yoksa iş kuyruktan yeni istek olarak açılır (prompt 253); varsa
 * Faz 1 isteğin kendi metniyle yeniden koşar ve sayı 0'a iner (Faz 1 yeniden başladı: hiçbir faz kapanmamış sayılır).
 */
async function runPhase1InOrder(): Promise<void> {
  if (!runtime.state) return;
  if (
    resumeOpensNewRequest({
      iterationStartedAt: runtime.state.iteration_started_at,
      hasIntent: Boolean(runtime.state.intent_summary),
      hasCurrentTask: Boolean(runtime.currentTaskId),
    })
  ) {
    await openRequestFromResume(PHASE1_TEXT_PLACEHOLDER);
    return;
  }
  const text = await phase1RestartText(runtime.state);
  runtime.state = { ...runtime.state, current_phase: 1, closed_through: 0, updated_at: Date.now() };
  await saveState(runtime.state);
  await restartPhase1WithIntent(text);
}

/**
 * Prompt 257: yeniden başlayan Faz 1'in istek metni — sırayla niyet özeti, yürüyen kuyruk işinin metni (iş başlarken Faz 1'e
 * verilen `taskIntentText`), yarıda kalan Faz 1'in kayıttaki metni (`detectInterruptedPhase1`, ilk 100 karakter); hiçbiri yoksa
 * yer tutucu ve görünür ileti.
 */
async function phase1RestartText(st: State): Promise<string> {
  if (st.intent_summary) return st.intent_summary;
  const taskText = await currentTaskIntentText(st.project_root);
  if (taskText) return taskText;
  const interrupted = await detectInterruptedPhase1({ ...st, current_phase: 1 });
  if (interrupted) return interrupted.intentText;
  emitChatMessage(
    "system",
    "⚠️ Yarım kalan isteğin metni bulunamadı (niyet özeti, yürüyen iş ve kayıt boş). Faz 1 isteği senden yeniden isteyecek.",
  );
  return PHASE1_TEXT_PLACEHOLDER;
}

/**
 * Prompt 256: bilerek ortadan başlayan yol (tohumlanan iş ve iş parçası, paralel küme birleştirmesi) göstergeyi ileri taşımaz:
 * kapanmamış fazlar `upTo`'ya kadar sırayla "bu iş için gerekmiyor" kaydıyla atlanır (atlama damgasının var olan tek kapısı
 * `stampPhaseCompletion` skipped; `reason` denetim kaydına, `why` sohbete). Sayı her atlamada bir artar.
 */
async function skipPhasesInOrder(upTo: number, reason: string, why: string): Promise<void> {
  if (!runtime.state) return;
  const ct = clampClosedThrough(runtime.state.closed_through);
  for (let p = ct + 1; p <= upTo; p++) {
    await stampPhaseCompletion(runtime.state, p as PhaseId, { kind: "skipped", reason });
    runtime.state = { ...runtime.state, current_phase: p as PhaseId, closed_through: p, updated_at: Date.now() };
    await saveState(runtime.state);
  }
  if (upTo > ct) {
    emitChatMessage(
      "system",
      `⏭ Faz ${ct + 1 === upTo ? `${upTo}` : `${ct + 1}–${upTo}`} bu iş için gerekmiyor (${why}); sırasıyla atlandı.`,
    );
  }
}

/**
 * Prompt 256: "şu fazı çalıştır" girişi — sırası gelmiş (`N ≤ closed_through + 1`) ya da geri dönüş olan faz başlar; ileri bir
 * faz kapıya takılır, akış kapanmamış ilk fazdan yürür. Göstergeyi ileri taşımaz (döngü fazı sırası gelince yazar). `via`
 * çağıranın adıdır (yönlendirme kaydına girer). Prompt 257: Faz 1 isteği her zaman `runPhase1InOrder`'a gider.
 */
async function startPhase(phase: PhaseId, via: string): Promise<void> {
  const g = phaseOrderGate({ kind: "start", phase }, via);
  if ("phase1" in g) {
    await runPhase1InOrder();
    return;
  }
  await advanceToNextPhase(g.from, via, true);
}

/**
 * Prompt 257: "Faz 0 ya da altı kapandı, sıradakine geç" isteğinin reddi (SENKRON: `advanceToNextPhase` sayaç artışına kadar
 * senkron kalır). Görünür ileti ve `phase-advance-refused` kaydı (çağıranın adıyla); akış sonu koşmaz, iş kapanmaz.
 */
function refuseAdvanceFromPhase0(from: number, via: string): void {
  emitChatMessage(
    "system",
    `⛔ "Faz ${from} kapandı, sıradakine geç" isteği reddedildi (${via}): Faz ${from} sıranın dışında, ardından gelen faz yok. ` +
      "Akış sonu çalışmadı, iş kapanmadı.",
  );
  if (!runtime.state) return;
  void appendAuditModule(runtime.state.project_root, {
    ts: Date.now(),
    phase: 0,
    event: PHASE_ADVANCE_REFUSED_EVENT,
    caller: "mycl-orchestrator",
    detail: `from=${from} via=${via}`.slice(0, 300),
  }).catch((e: unknown) => log.warn("orchestrator", "phase-advance-refused yazılamadı", e));
}

/**
 * "Faz `from` kapandı, sıradakine geç" girişi (prompt 256'dan beri yalnız bu anlamda: kapanış ya da kabul edip geçme). Sıradan
 * ileri bir kapanış (`from > closed_through + 1`) kapıya takılır. "Şu fazı çalıştır" için `startPhase`.
 * `gated`: çağıran kapıdan zaten geçti (`startPhase`).
 */
export async function advanceToNextPhase(fromIn: PhaseId, via = "phase-closed", gated = false): Promise<void> {
  let from = fromIn;
  // YZLLM 2026-06-12: pipeline-derinliğini say (özyinelemeli failPhase→advance çağrıları + fazlar arası
  // controller=null boşlukları için). En dış çıkışta (derinlik 0) sistem GERÇEKTEN boşa çıkar → bekleyen
  // command_direct kuyruğunu boşalt. try/finally → her return/break/throw'da sayaç düzgün iner (kalıcı
  // "pipeline koşuyor" yanlış-pozitifi yok).
  // round-5 #1: _pipelineDepth++ EN BAŞTA (senkron — handleUserMessage 1704-1705'in dayandığı "advance
  // çağrısı _pipelineDepth++'a kadar senkron" invariant'ı korunur; aşağıdaki saveState await'i guard'ı
  // boşa düşürmesin).
  // TEK AKIŞ KURALI — son savunma (karar katmanı `executeAgentDecision` zaten süzer): akış sürerken akışın
  // kendi zincirinden GELMEYEN bir ilerletme ikinci bir boru hattıdır → başlatma, görünür söyle (sessiz düşüş yok).
  // Yalnız sayaca bakılır (denetleyiciye değil): buradaki sayaç boru hattının kendisidir.
  if (isForeignFlowEntry({ depth: _pipelineDepth, controllerBusy: false, store: _flowChain.getStore(), active: _activeFlow })) {
    log.warn("orchestrator", "advanceToNextPhase: ikinci akış reddedildi (tek akış kuralı)", {
      from,
      depth: _pipelineDepth,
    });
    emitChatMessage("system", flowAlreadyRunningMessage(runningFlowPhase()));
    return;
  }
  // Prompt 257: Faz 0 ve altından sonra sıradaki faz yok (`PHASE_TRANSITIONS[0] = null`) — döngüye girilseydi akış sonu (hüküm,
  // özet, iş kapanışı) koşardı. Görünür ret ve kayıt; Faz 1'in yolu `startPhase(1)`.
  if (from <= 0) {
    refuseAdvanceFromPhase0(from, via);
    return;
  }
  // Prompt 256: faz sırası kapısı (senkron; tek akış kuralından SONRA — ikinci akış yönlendirilmez, reddedilir).
  if (!gated && from > 0) {
    const g = phaseOrderGate({ kind: "closed", phase: from }, via);
    if ("phase1" in g) {
      await runPhase1InOrder();
      return;
    }
    from = g.from;
  }
  const isTopLevel = _pipelineDepth === 0;
  _pipelineDepth++;
  if (isTopLevel) _activeFlow = Symbol("mycl-flow");
  const flowToken = _activeFlow as symbol;
  // MAHKEME fix (reset-kapsam boşluğu): faz `from` ilerliyor (tamamlandı/kabul/mahkeme-suppress/autofix — TÜM advance
  // yolları buradan geçer) → faz-seviyesi döngü sayacını sıfırla. Kanonik tek-nokta: dağınık explicit reset'lerin
  // kaçırdığı yolları (ör. mahkeme-suppress advanceToNextPhase(n)) da kapsar → stale streak → erken-tetik YOK.
  gateFailStreak.delete(from);
  try {
    // Görsel taban terfisi (2026-07-16): Faz 6 GEÇİLDİ (onay — tüm advance
    // yolları burası) → bu iterasyonun görüntüleri yeni taban olur; pending yoksa no-op. revise_ui
    // advance ETMEDİĞİ için eski taban korunur (doğru: onaylanmamış görünüm taban olmaz).
    if (from === 6 && runtime.state?.project_root) {
      await promoteVisualBaseline(runtime.state.project_root);
    }
    // Yeniden-inceleme round-4 #1/#3/#5 (YAPISAL): Faz 6 inceleme parkından İLERİ
    // herhangi bir faza geçişte park bayrağını TEMİZLE. approve_ui / run_phase /
    // resume_pipeline / restartPhase1WithIntent hepsi pipeline'ı buradan ilerletir →
    // tek nokta. Aksi halde bayat pending_ui_review → isPipelineParked yanlış-true →
    // sonraki faz fail'inde orphan-drop bloklanır → kuyruk kalıcı kilitlenir. (Faz 6'ya
    // YENİ giriş bayrağı dispatch'in SONUNDA set eder → bu giriş-temizliğiyle çakışmaz.)
    if (runtime.state?.pending_ui_review) {
      runtime.state = { ...runtime.state, pending_ui_review: undefined, updated_at: Date.now() };
      await saveState(runtime.state);
    }
    // Prompt 114: akış ilerliyorsa (devam, faz yönlendirmesi) işletim sistemi engeli parkı bitmiştir — aynı tek nokta.
    if (runtime.state?.pending_env_block) {
      runtime.state = { ...runtime.state, pending_env_block: undefined, updated_at: Date.now() };
      await saveState(runtime.state);
    }
    // Gövde akış işaretiyle koşar → iç içe çağrılar (failPhase → advance, risk düzeltmesi…) kendi akışı sayılır.
    await _flowChain.run(flowToken, () => advanceToNextPhaseInner(from));
  } finally {
    _pipelineDepth--;
    if (_pipelineDepth === 0) {
      _activeFlow = null;
      phaseBudgetPause(Date.now(), askqWaitTotalMs()); // prompt 146: akış durdu → koşan dilim kapanır (boşta bekleme sayılmaz)
      if (_boundaryRedirect !== null) {
        const t = _boundaryRedirect;
        _boundaryRedirect = null;
        if (_userRedirectPending === t) _userRedirectPending = null;
        emitChatMessage(
          "system",
          `ℹ️ Faz ${t}'e geçiş uygulanmadı: akış o noktaya varmadan durdu ya da cevabını bekliyor. Hâlâ istiyorsan Faz ${t}'i yeniden iste.`,
        );
      }
      void commandDirectQueue.drain();
      // İş kuyruğu (YZLLM 2026-06-14): pipeline TAM çözüldü → orphan iş uzlaştır +
      // bekleyen auto işleri seri işle. setImmediate ile dış kilit (handleUserMessage/
      // handleAskqAnswer) boşaldıktan SONRA koşar → reconcile guard'ı meşgulse no-op.
      setImmediate(() => {
        void reconcileAndDrainTasks().catch((e: unknown) =>
          log.error("orchestrator", "kuyruk uzlaştırma/drain hatası", e),
        );
      });
    }
  }
}

/**
 * Faz 9 risk-fix dispatch (YZLLM 2026-06-13). Risk incelemesi bir riski "fix" diye işaretleyince,
 * eskiden yalnız audit'e yazılıp ATILIYORDU (bulunan risk düzeltilmiyordu). Artık her "fix" kararını
 * ALANINA göre hedefli-düzeltme fazına yönlendirir: ui→Faz 5, db→Faz 7, code→Faz 8 (belirsiz→8).
 *
 * Akış: senkron mini-döngü — fazları DOĞRUDAN `new + runController` ile çalıştırır, lineer faz-haritasını
 * (PHASE_TRANSITIONS) HİÇ ilerletmez → current_phase 9'da KALIR → araya Faz 6 (UI inceleme) vb. GİRMEZ.
 * Tam olarak istenen "düzelt → Faz 9'a dön → sonraki risk" döngüsü. Singleton-controller kısıtı korunur
 * (her seferinde tek faz, seri). Her zaman çalışır (Oto-cevaptan bağımsız — YZLLM 2026-06-13 kararı).
 *
 * Doğrulama: EKSTRA tur YOK — her düzeltme fazı kendi içinde doğrular (Faz 8 = TDD, kendi testini yazıp
 * geçirir) + Faz 9 sonrası Faz 10-17 kapıları değişen dosyaları zaten tarar (kullanıcı kararı 2026-06-13).
 * Fail-soft: bir fix patlarsa GÖRÜNÜR not + risk açık bırakılır + sonraki riske geçilir (pipeline kırılmaz).
 */
async function dispatchRiskFixes(
  stateIn: State,
  cfg: MyclConfig,
  decisions: { risk: string; decision: string; detail?: string; fix_phase?: string; axis?: string }[],
): Promise<{ state: State; stop?: string }> {
  let state = stateIn;
  const fixesAll = (decisions ?? []).filter(
    (d) => String(d.decision).trim().toLowerCase() === "fix",
  );
  // Prompt 170: önceki bir koşudan kalmış geçiş kipi (süreç geçişin ortasında düştüyse) bu dağıtıma sızmasın.
  if (state.probe_strengthen_mode !== undefined) state = { ...state, probe_strengthen_mode: undefined };

  // YABANCI-YAZMA ONAY KAPISI (YZLLM 2026-07-08): entegre (foreign) projede risk-fix'ler VAR OLAN kodu OTONOM
  // değiştiriyor (oto-cevaptan bağımsız + behavior-consent foreign'de erken-return → bugün onaysız). Bu kapı,
  // her fix'in EDD'den dokunacağı mevcut davranışı gösterip kullanıcı onayı ister → yalnız onaylananlar uygulanır.
  // MyCL projede no-op (kapı origin!=="foreign"da items'ı aynen döndürür) → byte-aynı.
  let fixes = fixesAll;
  if (state.origin === "foreign" && fixesAll.length > 0) {
    const items = fixesAll.map((f, i) => {
      const text = f.detail?.trim() || f.risk; // boş/whitespace detail → risk metnine düş (label/seed AYNI kaynak — mahkeme Major)
      return {
        key: String(i),
        label: text.slice(0, 160),
        seedFiles: seedFilesFromText(state.project_root, text, extractFilePaths),
      };
    });
    const approved = await runForeignWriteConsentGate(state, cfg, items, { source: "risk-fix" });
    const okKeys = new Set(approved.map((a) => a.key));
    fixes = fixesAll.filter((_, i) => okKeys.has(String(i)));
    await appendAuditModule(state.project_root, {
      ts: Date.now(),
      phase: 9,
      event: "foreign-write-consent",
      caller: "mycl-orchestrator",
      detail: `risk-fix onayı: ${fixes.length}/${fixesAll.length} uygulanacak`,
    }).catch(() => {});
    // hiçbiri onaylanmadı → yabancı kod korunuyor (kapı mesajı yazdı); kaçan bozukluk için test güçlendirmesi yine aşağıda.
  }

  if (fixes.length > 0) {
    emitChatMessage(
      "system",
      `🔧 Faz 9 — ${fixes.length} risk "düzelt" işaretlendi; ilgili fazda otomatik düzeltiyorum (UI→Faz 5, DB→Faz 7, kod→Faz 8; arayüz ve veritabanı bulguları tek geçişte birleşir, kod bulguları tek tek, aynı yeri gösterenler tek geçişte).`,
    );
  }

  // 2026-11-28 (prompt 32): paralel risk düzeltme yolu (risk-fix-parallel.ts) SİLİNDİ — kopya hedefi projenin kendi
  // içindeydi (`.mycl/parallel-fixes`), Node bir klasörü kendi alt klasörüne kopyalamadığı için HER çağrıda hata verip
  // bu seri yola düşüyordu (koşu 31/32/37/38: dokuz denemenin dokuzu).
  // 2026-11-29 (prompt 53): düzeltme şartnamenin kapsam dışı bıraktığı hiçbir şeyi eklemesin (koşu 48: "Giriş olmasın"
  // isteğine karşın risk düzeltmesi oturum çerezi ekledi). Sınır her düzeltme metnine eklenir; bölüm yoksa boş.
  const outOfScope =
    fixes.length === 0
      ? ""
      : await getSpecSectionMarkdown(state.project_root, "Out of Scope", currentSpecPath(state), {
          full: true,
        }).catch((e: unknown) => {
          // Sessiz geçiş yok (kural 4): sınır okunamadıysa görünür yazılır; düzeltmeler sınırsız gider.
          log.warn("orchestrator", "risk-fix: şartnamenin kapsam dışı bölümü okunamadı", { error: String(e) });
          emitChatMessage(
            "system",
            "⚠️ Risk düzeltmesi: şartnamenin kapsam dışı bölümü okunamadı — düzeltmeler bu sınır olmadan gidiyor.",
          );
          return "";
        });
  const scopeBoundary = riskFixScopeBoundary(outOfScope);
  const total = fixes.length;
  // Yönlendirme + kapsam koruması (saf helper); kapsam dışı olanlar bugünkü gibi görünür atlanır.
  const routed: RoutedRiskFix[] = [];
  fixes.forEach((f, i) => {
    const detail = (f.detail?.trim() || f.risk).slice(0, 2000);
    const route = resolveRiskFixTarget(f.fix_phase, {
      skipUi: !!state.skip_ui_phases,
      noDb: state.has_database === false,
    });
    if (route.assumedCode) {
      log.warn("orchestrator", "risk-fix: fix_phase yok/bilinmiyor → Faz 8 (code) varsayıldı", {
        fix_phase: f.fix_phase,
        risk: f.risk.slice(0, 80),
      });
    }
    if (route.target === null) {
      emitChatMessage(
        "system",
        route.skipReason === "no-ui"
          ? `⏭ Risk ${i + 1}/${total} atlandı — UI riski ama proje UI içermiyor: ${detail.slice(0, 120)}`
          : `⏭ Risk ${i + 1}/${total} atlandı — DB riski ama proje veritabanı kullanmıyor: ${detail.slice(0, 120)}`,
      );
      return;
    }
    // Prompt 186: aynı yeri gösteren kod bulguları tek geçişte (`planRiskFixPasses`); konum bulgu metnindeki ilk konumdur.
    const spot = extractSourceLocations(detail)[0];
    routed.push({ index: i, detail, target: route.target, ...(spot ? { spot } : {}) });
  });
  // Prompt 170 (koşu 149-150): arayüz düzeltmeleri tek geçişte (en çok 4 bulgu), sonra veritabanı, sonra kod tek tek (prompt 186:
  // aynı yeri gösteren kod bulguları tek geçişte); test
  // güçlendirme bu istekte bir kez, son kod geçişinde (kod yoksa ve kaçan bozukluk varsa sona eklenen tek geçişte).
  const ps = probeStrengthenFor(state);
  const passes = planRiskFixPasses(routed, { pendingSurvivors: ps.pending, alreadyStrengthened: ps.done });
  // İnceleme bulgusu: son kod geçişi yoklamaya hiç varmazsa (düştü, takım kırmızı, hata) kaçanlar bekliyor olabilir → kod
  // geçişlerinden sonra durum yeniden okunur; güçlendirme hâlâ açılmadıysa ve kaçan varsa tek güçlendirme geçişi eklenir.
  let strengthenRan = false;
  // Prompt 189 A2: kaynağı düşman testi olan bulgular (Faz 9 kararında `axis`) kanıtla kapanış adayıdır. Önceki kod geçişlerinde
  // temelde kırık olup yeşile dönen test sayısı, kapanan bulgu sayısı ve kapanan son geçişin bıraktığı güçlendirme borcu izlenir.
  const adversarialIdx = new Set(fixes.flatMap((f, i) => (f.axis === ADVERSARIAL_TEST_AXIS ? [i] : [])));
  let earlierPassFixedCount = 0;
  let closedCount = 0;
  let finalStrengthenOwed = false;
  // Prompt 251: ilk düzeltme geçişinde alınan takım temeli (sonraki geçişlerde bir önceki kabul edilen koşu).
  let fixSuite: FixSuiteBase | undefined;
  for (let k = 0; k <= passes.length; k++) {
    let pass: RiskFixPass | undefined = passes[k];
    if (pass === undefined) {
      const now = probeStrengthenFor(state);
      // Prompt 189 A2: son planlanan kod geçişi kanıtla kapandıysa ertelenen son güçlendirme turu (yoklama "final" kipinde) var
      // olan tek başına geçişle bir kez koşar; borç yoksa koşul bugünküyle aynı.
      if (strengthenRan || now.done || (!now.pending && !finalStrengthenOwed)) break;
      pass = { kind: "strengthen", target: 8 };
    }
    const target = pass.target;
    const fixSpec = getSpec(target);
    if (!fixSpec) {
      log.warn("orchestrator", "risk-fix: spec bulunamadı", { target });
      if (pass.kind === "fix") {
        emitChatMessage(
          "system",
          `⚠️ Risk ${riskFixCounter(pass.items, total)} düzeltilemedi — Faz ${target} tanımı bulunamadı; açık bırakıldı.`,
        );
      }
      continue;
    }
    const phaseName = target === 5 ? "Faz 5 (UI)" : target === 7 ? "Faz 7 (DB)" : "Faz 8 (kod)";
    if (pass.kind === "strengthen") {
      strengthenRan = true;
      // İnceleme bulgusu: kullanıcı durdurduysa yeni güçlendirme turu açılmaz (yeni denetleyici durdurmayı bayat sayıp silerdi);
      // işaret "açılmadı" kalır, sürdürmede plan yeniden kurulur.
      if (isUserInitiatedAbort()) {
        emitChatMessage("system", "⏸ Test güçlendirme geçişi durdurulduğun için açılmadı — sürdürünce yeniden planlanır.");
        continue;
      }
      emitChatMessage("system", "🔧 Test güçlendirme → Faz 8: kod kesinleşti, kaçan bozukluklar için testler bir kez güçlendiriliyor.");
      await appendAuditModule(state.project_root, {
        ts: Date.now(),
        phase: 9,
        event: "risk-fix-dispatch",
        caller: "mycl-orchestrator",
        detail: `${phaseName} <= test güçlendirme`,
      }).catch(() => {});
      try {
        // Yoklama bütün isteğe bakar (düzeltme checkpoint'i değil) — runDeferredTestStrengthening "final" kipinde koşar.
        const ctrl = new Phase8Controller({ state, config: cfg, spec: fixSpec });
        const sr = await runController(ctrl, () => ctrl.runDeferredTestStrengthening(), "Testler güçlendiriliyor — Faz 8");
        state = { ...state, ...ctrl.statePatch };
        if (sr !== "complete") {
          emitChatMessage(
            "system",
            "🔴 Test güçlendirme geçişi test takımını doğrulanmamış bıraktı (değişiklik geri alınamadı) — Faz 14 tam takımı yeniden koşacak.",
          );
        }
      } catch (err) {
        log.error("orchestrator", "test güçlendirme geçişi hata", err);
        emitChatMessage("system", `⚠️ Test güçlendirme geçişi hata verdi — kaçan bozukluklar açık kaldı: ${String(err).slice(0, 120)}`);
      } finally {
        runtime.state = state;
        await saveState(state).catch((e) => log.warn("orchestrator", "risk-fix saveState fail", e));
      }
      continue;
    }

    const items = pass.items;
    const counter = riskFixCounter(items, total);
    const fixText = riskFixPassText(
      items.map((it) => it.detail),
      scopeBoundary,
      RISK_FIX_HARDENING_BOUNDARY, // Prompt 145 B: hız sınırı / sessiz liste kesmesi sınırı (şartnamede bölüm olmasa da)
      e2eContractSection(e2eContractFor(cfg.features)), // Prompt 183: uçtan uca sözleşmesi (özellik kapalıyken "")
      target === 8, // Prompt 186: çok bulgulu kod geçişi → aynı yer notu (arayüz ve veritabanı metni değişmez)
    );
    const many = items.length > 1;
    emitChatMessage(
      "system",
      many
        ? `🔧 Risk ${counter} → ${phaseName} ile tek geçişte düzeltiliyor (${items.length} bulgu):\n` +
            items.map((it) => `${it.index + 1}. ${it.detail.slice(0, 120)}`).join("\n")
        : `🔧 Risk ${counter} → ${phaseName} ile düzeltiliyor: ${items[0].detail.slice(0, 160)}`,
    );
    await appendAuditModule(state.project_root, {
      ts: Date.now(),
      phase: 9,
      event: "risk-fix-dispatch",
      caller: "mycl-orchestrator",
      detail: many
        ? `${phaseName} <= ${items.length} bulgu: ${items.map((it) => it.detail.slice(0, 60)).join(" | ")}`.slice(0, 300)
        : `${phaseName} <= ${items[0].detail.slice(0, 120)}`,
    }).catch(() => {});

    // Prompt 251 (deneme 273): geçiş kapanışa sarılır. Geçişten sonra MyCL tam takımı koşar; düzeltmeden önceki temele göre yeni
    // kırılma varsa aynı geçişe kesilmiş hata çıktısıyla döner (en çok 3), sonra sorar. Kırmızı takımla sessizce Faz 10'a geçilmez.
    const fixPass = pass;
    const runOnce = async (returnNote: string): Promise<"changed" | "unchanged"> => {
      // Hedefli-fix alanını set et — faz controller'ı bunu okuyup tüm-yeniden-yazma yerine hedefli düzeltme yapar.
      const passText = fixText + returnNote;
      if (target === 5) state = { ...state, pending_ui_tweak: passText };
      else if (target === 7) state = { ...state, pending_db_fix: passText };
      else state = { ...state, pending_backend_fix: passText, probe_strengthen_mode: "strengthen" in fixPass ? fixPass.strengthen : "defer" };
      runtime.state = state;

      let p8: Phase8Controller | null = null;
      let closed = false;
      try {
        const ctrl =
          target === 5
            ? new Phase5Controller({ state, config: cfg, spec: fixSpec })
            : target === 7
              ? new Phase7Controller({ state, config: cfg, spec: fixSpec })
              : (p8 = new Phase8Controller({ state, config: cfg, spec: fixSpec }));
        // Prompt 189 A2: bütün bulguları düşman testi kaynaklı kod geçişine kanıtla kapanış adayı verilir (karar Faz 8'de, geçiş öncesi
        // test temeli alındıktan sonra ve ajandan önce). Kayıt okunamazsa küme bilinmiyor sayılır, geçiş bugünkü gibi koşar.
        const p8c = p8 as Phase8Controller | null;
        if (p8c && items.every((it) => adversarialIdx.has(it.index))) {
          const events = await readAuditLog(state.project_root).catch((e: unknown) => {
            log.warn("orchestrator", "risk-fix: kanıtla kapanış için denetim kaydı okunamadı", e);
            return [];
          });
          p8c.setEvidenceClosureCandidate({
            red: adversarialRedTestsSince(events, state.iteration_started_at ?? 0),
            earlierPassFixedCount,
          });
        }
        const r = await runController(ctrl, () => ctrl.run(), `Risk düzeltiliyor — ${phaseName}`);
        if (r === "complete") {
          state = { ...state, ...ctrl.statePatch };
          if (p8c?.closedByEvidence) {
            closed = true;
            // Prompt 189 A2: ajan koşmadı, düzeltilmiş sayılır. Kapanan geçiş son kod geçişiyse güçlendirme turu sona borçlu kalır.
            closedCount += items.length;
            if ("strengthen" in fixPass && fixPass.strengthen === "final") finalStrengthenOwed = true;
            emitChatMessage("system", `✅ Risk ${counter} önceki düzeltme geçişinde giderildi (bağımsız düşman testi artık geçiyor).`);
            await appendAuditModule(state.project_root, {
              ts: Date.now(),
              phase: 9,
              event: "risk-fix-closed-by-evidence",
              caller: "mycl-orchestrator",
              detail: `risk ${counter}: ${items.map((it) => it.detail.slice(0, 60)).join(" | ")}`.slice(0, 300),
            }).catch(() => {});
          } else {
            // Prompt 189 A2: kapılarını geçen kod geçişinin "temelde kırık olup yeşile dönen" test sayısı (kanıtla kapanışın 3. koşulu).
            if (p8c) earlierPassFixedCount += p8c.baselineFixedCount;
            emitChatMessage(
              "system",
              many ? `✅ Risk ${counter} düzeltildi (${phaseName}, ${items.length} bulgu tek geçişte).` : `✅ Risk ${counter} düzeltildi (${phaseName}).`,
            );
          }
        } else {
          emitChatMessage(
            "system",
            many
              ? `⚠️ Risk ${counter} düzeltilemedi (${phaseName}) — geçişteki ${items.length} bulgunun hepsi açık bırakıldı, sonraki geçişe geçiyorum.`
              : `⚠️ Risk ${counter} düzeltilemedi (${phaseName}) — açık bırakıldı, sonraki riske geçiyorum.`,
          );
        }
      } catch (err) {
        log.error("orchestrator", "risk-fix dispatch hata", err);
        emitChatMessage(
          "system",
          many
            ? `⚠️ Risk ${counter} düzeltme hata verdi — geçişteki ${items.length} bulgunun hepsi açık bırakıldı: ${String(err).slice(0, 120)}`
            : `⚠️ Risk ${counter} düzeltme hata verdi — açık bırakıldı: ${String(err).slice(0, 120)}`,
        );
      } finally {
        // Prompt 170: güçlendirme işareti geçiş düşse de taşınır (açılan tur sürdürmede ikinci kez açılmasın).
        if (p8 && (p8 as Phase8Controller).statePatch.probe_strengthen) {
          state = { ...state, probe_strengthen: (p8 as Phase8Controller).statePatch.probe_strengthen };
        }
        // Tek-seferlik tüketim: set ettiğim alanı her halükarda temizle (controller atlasa/patlasa bile sızmasın).
        if (target === 5) state = { ...state, pending_ui_tweak: undefined };
        else if (target === 7) state = { ...state, pending_db_fix: undefined };
        else state = { ...state, pending_backend_fix: undefined, probe_strengthen_mode: undefined };
        runtime.state = state;
        await saveState(state).catch((e) => log.warn("orchestrator", "risk-fix saveState fail", e));
      }
      return closed ? "unchanged" : "changed";
    };
    fixSuite ??= await captureFixSuiteBase(state);
    const fs9 = fixSuite;
    if ("unavailable" in fs9) {
      // Takım koşulamıyor (temelde görünür satır yazıldı): geçiş bugünkü gibi tek kez koşar, doğrulama Faz 14'te.
      await runOnce("");
      continue;
    }
    const suiteLabel = `Risk ${counter} (${phaseName})`;
    const outcome = await fixWithSuiteReturns({
      label: suiteLabel,
      baseline: fs9.baseline,
      runFix: runOnce,
      runSuite: () => runFixSuite(state),
      ask: askConsentChoice,
    });
    const stop = await recordFixSuiteOutcome(state, suiteLabel, outcome);
    if (stop) return { state, stop };
    // Kabul edilen koşu sonraki geçişin temelidir; takım koşulamadıysa öteki geçişler de koşmaz (görünür satır bir kez).
    if (outcome.status === "unverified") fixSuite = { unavailable: outcome.unavailable ?? "takım koşulamadı" };
    else if (outcome.run) fixSuite = { baseline: baselineFromRun(outcome.run.code, outcome.run.out) };
  }
  if (fixes.length > 0) {
    emitChatMessage(
      "system",
      `🔧 Faz 9 risk düzeltmeleri tamamlandı (${fixes.length} risk işlendi` +
        // Prompt 189 A2: kanıtla kapanan yoksa ileti bugünküyle aynı.
        (closedCount > 0 ? `; ${closedCount} risk önceki geçişte giderildiği kanıtlandığı için yeniden düzeltilmedi` : "") +
        `). Kalite kapıları (Faz 10+) değişiklikleri doğrulayacak.`,
    );
  }
  return { state };
}

/** Prompt 200: akış sonunda Faz 9'dan sonraki düzeltmelerin farkını inceleyen tur sınırı (bir istekte). */
const POST_REVIEW_MAX_ROUNDS = 2;

/**
 * Prompt 200: risk incelemesinin (Faz 9 ve dağıtımı, ya da akış sonundaki odaklı incelemesi) gördüğü proje ağacını kaydeder; akış
 * sonunda bu ağaçtan bu yana değişen ürün satırları odaklı incelemeye girer. Kaydedilemezse neden durumda kalır ve görünür yazılır
 * (akış sonu hükmü KISMİ olur). `rounds` verilmezse bu isteğin önceki tur sayısı korunur.
 */
async function recordRiskReviewBaseFor(state: State, rounds?: number): Promise<State> {
  const ts = state.iteration_started_at ?? 0;
  const keep = rounds ?? (state.risk_review_base?.ts === ts ? state.risk_review_base.rounds : 0);
  const at = Date.now();
  const r = await recordRiskReviewBase(state.project_root, ts);
  const base: NonNullable<State["risk_review_base"]> = r.ok
    ? { ts, at, ref: r.ref, rounds: keep }
    : { ts, at, error: r.reason, rounds: keep };
  await appendAuditModule(state.project_root, {
    ts: Date.now(),
    phase: 9,
    event: RISK_REVIEW_BASE_EVENT,
    caller: "mycl-orchestrator",
    detail: r.ok ? `ref=${r.ref.slice(0, 12)} files=${r.files} rounds=${keep}` : `error=${r.reason.slice(0, 160)}`,
  }).catch((e) => log.warn("orchestrator", "risk-review-base yazılamadı", e));
  if (!r.ok) {
    emitChatMessage(
      "system",
      `ℹ️ Risk incelemesi anındaki proje durumu kaydedilemedi (${r.reason}) — sonraki düzeltmeler ölçülemeyeceği için akış sonu hükmü KISMİ olacak.`,
    );
  }
  const cur = runtime.state ?? state;
  runtime.state = { ...cur, risk_review_base: base, updated_at: Date.now() };
  await saveState(runtime.state);
  return runtime.state;
}

/**
 * Prompt 217: deneme anahtarı (`TRIAL_SKIP_PHASE_9_ENV`) açıkken Faz 9'un yerine geçen görünür atlama. Damga tek kapıdan:
 * `phase-9-skipped` (ayrıntı `TRIAL_SKIP_PHASE_9_REASON`) ve `phase-9-complete` (`via=skipped …` → tamamlanma "atlandı"
 * sınıfında, "temiz" değil). Kayıt yazılamazsa hata yukarı çıkar (sessiz atlama yok). İnceleme, karar, düzeltme dağıtımı ve
 * inceleme tabanı YOK: akış sonu odaklı incelemesi koşmaz, hüküm `riskReviewSkipped` ile KISMİ.
 */
async function skipPhase9ForTrial(state: State): Promise<void> {
  await stampPhaseCompletion(state, 9 as PhaseId, { kind: "skipped", reason: TRIAL_SKIP_PHASE_9_REASON });
  emitChatMessage(
    "system",
    `⏭ Faz 9 (risk incelemesi) atlandı — ${TRIAL_SKIP_PHASE_9_ENV}=1 deneme anahtarı açık, yalnız deneme içindir. ` +
      "İnceleme yapılmadı, düzeltme dağıtılmadı; Faz 8'in Faz 9'a bıraktığı bulgu ya da test güçlendirmesi varsa o da yapılmadı. " +
      "Akış sonu hükmü KISMİ olacak. Faz 10'dan devam ediyorum.",
  );
  log.info("orchestrator", "phase 9 skipped (trial switch)", { env: TRIAL_SKIP_PHASE_9_ENV });
}

/**
 * Prompt 200: akış sonu hükmünden önce Faz 9'dan sonraki düzeltmelerin farkı. Risk incelemesinin gördüğü ağaç ile şimdiki ağaç
 * karşılaştırılır (yazma olaylarına güvenilmez); fark yalnız ürün dosyalarıdır (Faz 9'un taradığı sınıf). Fark boşsa inceleme
 * koşmaz (`none`, süre eklenmez). Varsa VAR OLAN Faz 9 incelemesi farkla daraltılmış kapsamla koşar; "düzelt" kararları bugünkü
 * dağıtım yoluna girer ve kesin kapılar Faz 10'dan yeniden koşar ("fixed" → çağıran `cur = 9`). Bir istekte en çok iki tur;
 * üçüncüsü gerekince ya da inceleme koşamazsa görünür not ve `unreviewed` kaydı (hüküm KISMİ). Kullanıcı durdurursa bugünkü
 * durdurma yolu ("stopped"). Bu istekte risk incelemesi koşmadıysa hiçbir şey yapılmaz (bugünkü davranış).
 */
async function runPostReviewCheck(stateIn: State, cfg: MyclConfig): Promise<"continue" | "fixed" | "stopped"> {
  let state = stateIn;
  const base = state.risk_review_base;
  if (!base || base.ts !== (state.iteration_started_at ?? 0)) return "continue";
  const root = state.project_root;
  const note = (detail: string): Promise<void> =>
    appendAuditModule(root, {
      ts: Date.now(),
      phase: 9,
      event: POST_REVIEW_CHECK_EVENT,
      caller: "mycl-orchestrator",
      detail,
    }).catch((e) => log.warn("orchestrator", "post-review-check yazılamadı", e));
  // Koşamayan inceleme: görünür satır + kayıt (hüküm KISMİ; neden `postReviewStatus` ile özete taşınır).
  const unreviewed = async (reason: string, chat: string, diff?: string): Promise<"continue"> => {
    emitChatMessage("system", chat);
    await note(`unreviewed reason=${reason.slice(0, 200)}${diff ? ` | diff=${diff}` : ""}`);
    return "continue";
  };
  if (!base.ref) {
    const why = `risk incelemesi anındaki proje durumu kaydedilemedi: ${base.error ?? "neden bilinmiyor"}`;
    return unreviewed(why, `⚠️ Faz 9'dan sonra yapılan düzeltmeler ölçülemedi (${why}) — odaklı risk incelemesi koşmadı, hüküm KISMİ olacak.`);
  }
  const measured = await changedSinceIterationBase(root, base.ref);
  if (!measured.ok) {
    const why = `fark ölçülemedi: ${measured.reason}`;
    return unreviewed(why, `⚠️ Faz 9'dan sonra yapılan düzeltmelerin farkı ölçülemedi (${measured.reason}) — odaklı risk incelemesi koşmadı, hüküm KISMİ olacak.`);
  }
  const files = postReviewFiles(measured.files, measured.lines);
  if (files.length === 0) {
    await note("none");
    return "continue";
  }
  const diff = compactPostReviewDiff(files);
  const shown = files.slice(0, 6).map((f) => f.path).join(", ") + (files.length > 6 ? ` (+${files.length - 6})` : "");
  if (base.rounds >= POST_REVIEW_MAX_ROUNDS) {
    return unreviewed(
      `${POST_REVIEW_MAX_ROUNDS} odaklı inceleme turu doldu, son düzeltmelerin farkı incelenmedi`,
      `⚠️ Faz 9'dan sonra yapılan düzeltmeler ${POST_REVIEW_MAX_ROUNDS} odaklı inceleme turundan sonra yine ürün dosyalarını değiştirdi ` +
        `(${shown}). Bu son fark incelenmedi; ne yapılacağı senin kararın — hüküm KISMİ.`,
      diff,
    );
  }
  // Prompt 217: deneme anahtarı açıkken odaklı inceleme de koşmaz (Faz 9 denetleyicisi kurulmaz) → fark incelenmeden kalır,
  // görünür neden, hüküm KISMİ. Taban ancak Faz 9 bu istekte anahtar kapalıyken koştuysa vardır (anahtarla yeniden açılış).
  if (trialSkipsPhase9(process.env)) {
    return unreviewed(
      `${TRIAL_SKIP_PHASE_9_ENV}=1 deneme anahtarı açık, odaklı risk incelemesi koşmadı`,
      `⚠️ Faz 9'dan sonra yapılan düzeltmeler ${files.length} ürün dosyasını değiştirdi (${shown}) ama ${TRIAL_SKIP_PHASE_9_ENV}=1 ` +
        "deneme anahtarı açık — odaklı risk incelemesi koşmadı, fark incelenmeden kaldı, hüküm KISMİ olacak.",
      diff,
    );
  }
  const spec9 = getSpec(9);
  if (!spec9) {
    return unreviewed("Faz 9 tanımı bulunamadı", "⚠️ Faz 9 tanımı bulunamadı — Faz 9'dan sonraki düzeltmelerin odaklı risk incelemesi koşmadı, hüküm KISMİ olacak.", diff);
  }
  const round = base.rounds + 1;
  emitChatMessage(
    "system",
    `🔬 Faz 9'dan sonra yapılan düzeltmeler ${files.length} ürün dosyasını değiştirdi (${shown}) — hükümden önce yalnız bu fark ` +
      `risk incelemesinden geçiyor (tur ${round}/${POST_REVIEW_MAX_ROUNDS}).`,
  );
  const p9 = new Phase9Controller({ state, config: cfg, spec: spec9 });
  p9.setPostReviewFocus({ baseRef: base.ref, sinceTs: base.at, files });
  const r = await runController(p9, () => p9.run(), "Faz 9 sonrası düzeltmeler inceleniyor");
  if (r !== "complete") {
    if (isUserInitiatedAbort()) {
      await failPhase(9, p9);
      return "stopped";
    }
    const why = `odaklı inceleme koşamadı: ${(p9.lastFailReason ?? "bilinmeyen neden").slice(0, 160)}`;
    return unreviewed(why, `⚠️ Faz 9'dan sonra yapılan düzeltmelerin ${why} — fark incelenmeden kaldı, hüküm KISMİ olacak.`, diff);
  }
  const fixes = p9.riskDecisions.filter((d) => String(d.decision).trim().toLowerCase() === "fix");
  if (fixes.length === 0) {
    state = await recordRiskReviewBaseFor(state, round);
    await note(`reviewed round=${round} fixes=0 | diff=${diff}`);
    emitChatMessage("system", "✅ Faz 9'dan sonra yapılan düzeltmelerin farkı incelendi — yeni düzeltme gerekmedi.");
    return "continue";
  }
  const dispatched = await dispatchRiskFixes(state, cfg, p9.riskDecisions);
  state = dispatched.state;
  runtime.state = state;
  if (dispatched.stop) {
    // Prompt 251: düzeltme üç geri dönüşten sonra da testleri kırıyor ve kullanıcı durdurdu.
    await failPhase(9, { lastFailReason: dispatched.stop, lastFailEscalatable: false });
    return "stopped";
  }
  state = await recordRiskReviewBaseFor(state, round);
  await note(`fixing round=${round} fixes=${fixes.length} | diff=${diff}`);
  emitChatMessage("system", "🔁 Odaklı incelemenin düzeltmeleri yapıldı — kesin kapılar Faz 10'dan yeniden koşuyor, sonra fark yeniden ölçülecek.");
  return "fixed";
}

/**
 * Düşen ya da bırakılan işin yineleme durumu sıfırlaması (uzlaştırmanın terminal dalı ve prompt 178'in Faz 3 etki sorusundaki
 * "İsteği değiştireceğim" / "Vazgeç"): sonraki iş bayat niyet, spec onayı ya da faz devralmasın; açılışta yarıda kalmış faz
 * sanılıp yeniden koşulmasın.
 */
function droppedIterationReset(): Partial<State> {
  return {
    current_phase: 1,
    closed_through: 0, // prompt 256: düşen işin kapanmış fazları sonraki işe sızmasın
    intent_summary: undefined,
    intent_summary_raw: undefined,
    iteration_started_at: undefined,
    spec_approved: false,
    spec_hash: undefined,
    needed_phases: undefined,
    needed_phases_proposed: undefined,
    requested_language: undefined, // prompt 98: düşen işin istenen dili sonraki işe sızmasın
    fix_checkpoint_ref: undefined, // 2026-11-28: düşen işin düzeltme checkpoint'i sonraki işe sızmasın
    phase3_impact: undefined, // prompt 178: düşen işin etki analizi sonraki işe sızmasın
    updated_at: Date.now(),
  };
}

/** Prompt 194: bölme kararının iz kaydı (`work-split`) — tek parça, bölündü, devredildi ya da atlandı. */
async function auditWorkSplit(projectRoot: string, detail: string): Promise<void> {
  await appendAuditModule(projectRoot, {
    ts: Date.now(),
    phase: 2,
    event: "work-split",
    caller: "mycl-orchestrator",
    detail: detail.slice(0, 300),
  }).catch((e) => log.warn("orchestrator", "work-split denetim kaydı yazılamadı", e));
}

/**
 * Prompt 194: üst işin akışı burada biter, iş parçalarına devredilir — çalışan iş kimliği boşalır, kuyruk sürücüsü açık kalır;
 * advanceToNextPhase'in uzlaştırması (`reconcileAndDrainTasks`) ilk parçayı Faz 3'ten başlatır (iş bitince sıradakine geçen
 * yolun aynısı).
 */
function handOffToPieces(): void {
  runtime.currentTaskId = null;
  _drainTaskId = null;
  _lastDevelopText = null; // üst işin metni bir sonraki duruşta kuyruğa geri sızmasın
  _drainActive = true;
}

/**
 * Prompt 194 (Ümit'in isteği): Faz 2 → Faz 3 geçişinde (Faz 3 başlamadan) iş, Faz 2 sonucundaki ayrı işlere bölünür. Model
 * önerir, kesin kapı karar verir (`decidePieceSplit`). Tek parça → karar kaydedilir (`piece_count` 1), akış bugünkü gibi sürer
 * (true). İki ya da daha çok parça → parçalar ve üst işin "split" yaması TEK yazımda kuyruğa eklenir ve iş parçalara devredilir
 * (false: bu akış biter). İnsan onayı isteyen hiçbir soru atlanmaz: brif, kapsam, etki sorusu, spec onayı ve Faz 6 her parçanın
 * kendi akışında (Faz 3'ten) sorulur. Prompt 194 ek kararı: bölme yalnız paralel çalışma ayarı (`parallel_task_batching`)
 * açıkken yapılır.
 */
async function runWorkSplitCheckpoint(cfg: MyclConfig): Promise<boolean> {
  // Ümit: "worktree ayarı açıksa işi parçalarına bölsün". Kapalıyken akış bugünkü gibi: kuyruk okuma, model çağrısı, kayıt ve ileti yok.
  if (cfg.features.parallel_task_batching !== true) return true;
  const st = runtime.state;
  if (!st) return true;
  const root = st.project_root;
  const taskId =
    runtime.currentTaskId && (runtime.currentTaskRoot === null || runtime.currentTaskRoot === root) ? runtime.currentTaskId : null;
  let items: TaskQueueItem[];
  try {
    items = await readTasks(root);
  } catch (e) {
    log.warn("orchestrator", "iş parçası bölmesi: kuyruk okunamadı", e);
    await auditWorkSplit(root, `atlandı: kuyruk okunamadı (${String(e).slice(0, 120)})`);
    emitChatMessage("system", "⚠️ İş parçalarına bölme yapılamadı (iş kuyruğu okunamadı) — iş tek parça olarak sürüyor.");
    return true;
  }
  const task = taskId ? items.find((t) => t.id === taskId) : undefined;
  const elig = splitEligibility(task, items);
  if (elig.kind === "skip" || !task) {
    if (elig.kind === "skip" && elig.visible) {
      await auditWorkSplit(root, `atlandı: ${elig.reason}`);
      emitChatMessage("system", `ℹ️ İş parçalarına bölme atlandı: ${elig.reason} — iş tek parça olarak sürüyor.`);
    }
    return true;
  }
  if (elig.kind === "adopt") {
    // Parçaları zaten kuyrukta: yeniden bölme yok, aynı parça ikinci kez eklenmez — üst iş parçalara devredilir.
    await patchTask(root, task.id, { status: "split", piece_count: elig.pieceCount });
    await auditWorkSplit(root, `devredildi: parent=${task.id} parca=${elig.pieceCount} (parçalar zaten kuyrukta)`);
    emitChatMessage(
      "system",
      `🧩 «${task.text.slice(0, 60)}» işinin ${elig.pieceCount} parçası zaten kuyrukta — yeniden bölmüyorum, parçalara geçiyorum.`,
    );
    await logPhaseRowsClose(root, task.id); // üst işin açık faz satırı (Faz 2) kapanır
    handOffToPieces();
    await emitQueueChangedFor(root);
    return false;
  }
  const summary = (st.intent_summary ?? "").trim();
  const proposed = summary
    ? await proposeWorkPieces(cfg, root, taskIntentText(task), summary).catch((e: unknown) => {
        log.warn("orchestrator", "iş parçası bölmesi başarısız (tek parça sürer)", e);
        return null;
      })
    : null;
  const decision = decidePieceSplit(proposed);
  if (decision.kind === "single") {
    await patchTask(root, task.id, { piece_count: 1 }).catch((e) =>
      log.warn("orchestrator", "bölme kararı (tek parça) kuyruğa yazılamadı", e),
    );
    await auditWorkSplit(root, `tek parça: task=${task.id} neden=${decision.reason}`);
    if (decision.note) emitChatMessage("system", decision.note);
    await emitQueueChangedFor(root);
    return true;
  }
  const pieces = piecesToTasks(task, decision.pieces, {
    now: Date.now(),
    newId: randomUUID,
    ...(st.requested_language ? { requestedLanguage: st.requested_language } : {}),
  });
  try {
    await appendWorkPieces(root, task.id, pieces);
  } catch (e) {
    // Yazım hata verdi: parçalar dosyaya girdiyse (üst iş "split") devredilir; girmediyse iş tek parça sürer — ikisi birden olmaz.
    const after = await readTasks(root).catch(() => [] as TaskQueueItem[]);
    const written = after.some((t) => t.parent_id === task.id);
    log.warn("orchestrator", "iş parçaları kuyruğa yazılırken hata", { error: String(e), written });
    if (!written) {
      await auditWorkSplit(root, `tek parça: task=${task.id} neden=parçalar kuyruğa yazılamadı (${String(e).slice(0, 120)})`);
      emitChatMessage(
        "system",
        `⚠️ İş parçaları kuyruğa yazılamadı (${String(e).slice(0, 120)}) — iş tek parça olarak sürüyor.`,
      );
      return true;
    }
  }
  await auditWorkSplit(
    root,
    `bölündü: parent=${task.id} parca=${pieces.length} ids=${pieces.map((p) => p.id.slice(0, 8)).join(",")}`,
  );
  emitChatMessage(
    "system",
    `🧩 Faz 2 sonucu ${pieces.length} ayrı iş çıkardı — her biri bir iş parçası olarak kuyruğa eklendi ve sırayla Faz 3'ten ` +
      `işlenecek (öteki bekleyen işlerin önünde). Kapsamı ayrık parçaların kodu, parçalar Faz 3–7'yi bitirince izole worktree'lerde ` +
      `paralel yazılır. Üst iş «${task.text.slice(0, 60)}» bütün parçaları bitince tamamlanır:\n` +
      pieces.map((p) => `${p.piece_index}. ${p.text}`).join("\n"),
  );
  await logPhaseRowsClose(root, task.id); // üst işin açık faz satırı (Faz 2) kapanır
  handOffToPieces();
  await emitQueueChangedFor(root);
  return false;
}

/**
 * Prompt 178 (Ümit'in isteği): Faz 3 ile Faz 4 arasındaki etki denetim noktası. Faz 3'ün etki analizinde bozulan ya da istenmeden
 * değişen var olan davranış varsa (`impactEscalation`) akış durur ve kullanıcıya sorulur (davranış onayı soru yolu, otomatik cevap
 * yok). "Devam et" → kayıt (`impact-analysis`) ve akış sürer; "İsteği değiştireceğim" / "Vazgeç" → iş bırakılır (kuyrukta
 * tamamlanmış sayılmaz), yineleme durumu sıfırlanır, false döner. Aynı yinelemede ya da aynı kuyruk işinin önceki denemesinde
 * verilmiş "Devam et" yeniden kullanılır. Karar verildiyse
 * (Faz 4 yeniden koşuyor) sessizce true.
 */
/**
 * Prompt 162: istek sonunda iş paketinin kapsaması (`work-packet-coverage`) — bu istekte paket dışında değişen var olan dosyalar.
 * Ölçümdür: yazma engellenmez, hükme etkisi yok. Bu yinelemenin paketi yoksa olay yazılmaz; fark ölçülemediyse nedeni yazılır.
 */
async function recordWorkPacketCoverage(
  state: State,
  integrity: { changes?: { path: string; status: "A" | "M" | "D" }[]; reason?: string } | null,
): Promise<void> {
  // Prompt 180: mühürlü yapı planı varsa plana uyum ölçülür ve iş paketi ölçümü yazılmaz (plan paketin yerine geçti).
  const planDetail = await structurePlanCoverageEventDetail(state, integrity).catch((e) => {
    log.warn("orchestrator", "yapı planı uyumu ölçülemedi", e);
    return null;
  });
  if (planDetail !== null) {
    await appendAuditModule(state.project_root, {
      ts: Date.now(),
      phase: 17,
      event: STRUCTURE_PLAN_COVERAGE_EVENT,
      caller: "mycl-orchestrator",
      detail: planDetail,
    }).catch((e) => log.warn("orchestrator", "yapı planı uyum kaydı yazılamadı", e));
    return;
  }
  const detail = workPacketCoverageEventDetail(state, integrity);
  if (detail === null) return;
  await appendAuditModule(state.project_root, {
    ts: Date.now(),
    phase: 17,
    event: "work-packet-coverage",
    caller: "mycl-orchestrator",
    detail,
  }).catch((e) => log.warn("orchestrator", "iş paketi kapsama kaydı yazılamadı", e));
}

/**
 * Prompt 180: yapı planı adımı koşarken durdurma düğmesi (faz denetleyicisi yok). Adım süren çağrıyı öldürmez (faz
 * denetleyicileri gibi "süren tur bitince"); yeni çağrı başlatmaz, plan çıkmaz ve akış iş paketiyle sürer.
 */
let _structurePlanStep: { stop: boolean } | null = null;

/**
 * Prompt 180: Faz 4 onayından sonra, Faz 5'e geçmeden yapı planı (salt okunur tek çağrı + en çok iki onarım). Soru sorulmaz;
 * plan çıkmazsa `structure-plan-none` + tek sohbet satırı ve akış bugünkü gibi sürer. Adımın koştuğu ve varsa mühür kaydedilir.
 */
async function runStructureCheckpoint(cfg: MyclConfig): Promise<void> {
  const st = runtime.state;
  if (!st) return;
  const step = { stop: false };
  _structurePlanStep = step;
  const patch = await runStructurePlanStep(st, cfg, { aborted: () => step.stop })
    .catch((e) => {
      log.warn("orchestrator", "yapı planı adımı koşamadı", e);
      emitChatMessage("system", `⚠️ Yapı planı adımı koşamadı (${String(e).slice(0, 160)}) — ajan bugünkü gibi iş paketiyle sürüyor.`);
      return null;
    })
    .finally(() => {
      _structurePlanStep = null;
    });
  if (!patch) return;
  runtime.state = { ...(runtime.state ?? st), ...patch };
  await saveState(runtime.state);
}

async function runImpactCheckpoint(cfg: MyclConfig): Promise<boolean> {
  const st = runtime.state;
  const imp = st?.phase3_impact;
  if (!st || !imp || imp.iteration_started_at !== st.iteration_started_at || imp.decision) return true;
  const root = st.project_root;
  const esc = impactEscalation(imp.affected);
  const items = escalatedItems(imp.affected);
  const taskId = runtime.currentTaskId ?? undefined;
  let decision: "continue" | "revise" | "cancel" = "continue";
  let how = "sorulmadı";
  let askedUser = false;
  if (esc.escalate) {
    const records = await readBehaviorConsent(root).catch(() => []);
    if (impactAlreadyApproved(records, items, st.iteration_count ?? 1, taskId)) {
      how = "devam (önceki karar)";
      emitChatMessage("system", `ℹ️ Etki sorusu: bu istek için daha önce "Devam et" demiştin (${items.length} davranış) — yeniden sormuyorum.`);
    } else {
      // Cevap beklenirken uygulama kapanırsa açılışta Faz 3 yeniden koşmadan aynı soru sorulur (Faz 3 dağıtımı bu işarete bakar).
      runtime.state = { ...st, phase3_impact: { ...imp, awaiting_decision: true } };
      await saveState(runtime.state);
      decision = await askImpactDecision(cfg, { items, indirectUnits: imp.indirect_units });
      askedUser = true;
      how = decision === "continue" ? "devam" : decision === "revise" ? "isteği değiştirecek" : "vazgeç";
    }
    if (decision === "continue") await recordImpactApprovals(st, items, taskId);
  }
  const cur = runtime.state ?? st;
  // Prompt 162: "Devam" ile iş paketi kurulur (diskte olan dosyalar) ve kaydedilir — Faz 5 ve Faz 8 ajanına gider, istek
  // sonunda kapsaması ölçülür. Ölçümdür: kapı değil, hükme etkisi yok.
  const packet: WorkPacketResult | null =
    decision === "continue"
      ? await workPacketOnDisk(cur).catch((e): WorkPacketResult => ({ kind: "none", reason: `hesaplanamadı: ${String(e).slice(0, 120)}` }))
      : null;
  runtime.state = {
    ...cur,
    phase3_impact: { ...imp, awaiting_decision: undefined, decision, ...(packet?.kind === "ok" ? { work_packet: packet.packet } : {}) },
  };
  await saveState(runtime.state);
  await appendAuditModule(root, {
    ts: Date.now(),
    phase: 3,
    event: "phase-3-impact",
    caller: askedUser ? "user" : "mycl-orchestrator",
    detail:
      `affected=${imp.affected.length} breaks=${esc.breaks} unrequested=${esc.unrequested} ` +
      `escalated=${esc.escalate ? "evet" : "hayır"} decision=${how}${imp.map === "none" ? " harita=yok" : ""}`,
  }).catch((e) => log.warn("orchestrator", "phase-3-impact denetim kaydı yazılamadı", e));
  if (packet) {
    await appendAuditModule(root, {
      ts: Date.now(),
      phase: 3,
      event: packet.kind === "ok" ? "work-packet" : "work-packet-none",
      caller: "mycl-orchestrator",
      detail: packet.kind === "ok" ? workPacketDetail(packet.packet) : packet.reason,
    }).catch((e) => log.warn("orchestrator", "iş paketi denetim kaydı yazılamadı", e));
  }
  if (decision === "continue") return true;
  await cancelCurrentWork();
  if (runtime.state) {
    runtime.state = { ...runtime.state, ...droppedIterationReset() };
    await saveState(runtime.state);
    clearClarifyLog(root);
  }
  await appendAuditModule(root, {
    ts: Date.now(),
    phase: 3,
    event: "iteration-state-reset",
    caller: "user",
    detail: `phase-3-impact decision=${how}${taskId ? ` task=${taskId}` : ""}`,
  }).catch(() => {});
  emitChatMessage(
    "system",
    decision === "revise"
      ? "⏸️ Durdum — kod yazılmadı; bu iş kuyrukta tamamlanmış sayılmadı. İsteğini değiştirip yeniden yaz, yeni istek olarak ele alacağım."
      : "⏹ İstek iptal edildi — kod yazılmadı; bu iş kuyrukta bırakıldı olarak işaretlendi. Kuyruktaki öteki işler yerinde duruyor.",
  );
  return false;
}

/**
 * Kullanıcının iptali (sohbetten "iptal" ve prompt 178'in Faz 3 etki sorusunda "İsteği değiştireceğim" / "Vazgeç"): bekleyen
 * parklar ve açık soru düşer, kuyruk sürücüsü durur, çalışan iş ve paralel küme "dropped" olur (tamamlanmış sayılmaz, otomatik
 * yeniden seçilmez; kuyruğun kalanı yerinde kalır). İleti çağıranındır.
 */
async function cancelCurrentWork(): Promise<void> {
  _workCancelCount++; // prompt 189: arka planda biten karar merceği iptali görsün (iletisi sohbete değil kayda)
  cancelLlmOutageWait(); // kullanıcı işi iptal etti → bekle-ve-devam zamanlayıcısı da iptal
  _lastDevelopText = null; // iptal edilen işin metni sonraki bir STOP'ta kuyruğa geri sızamaz
  _pendingStopReason = null;
  _pendingNoAutoRetry = false;
  // v15.7 (2026-05-27): R4-01 — pending_* alanları temizle ki D2_WAITING /
  // pending_ui_tweak / pending_backend_fix orphan kalmasın. Aksi halde
  // sonraki user_message handleCommandDirect "askq cevabı bekliyor"
  // engeline takılır + kullanıcı askıda kalır.
  if (runtime.state) {
    const active = getActiveAskq();
    if (active) {
      clearActiveAskq(active.id);
      emitAskqResolved(active.id);
    }
    runtime.state = {
      ...runtime.state,
      pending_diagnostic: undefined,
      pending_ui_tweak: undefined,
      pending_ui_review: undefined,
      pending_env_block: undefined, // prompt 114: işletim sistemi engeli parkı iptalde düşer
      pending_backend_fix: undefined,
      probe_strengthen_mode: undefined, // prompt 170: Faz 9 geçiş kipi iptalde düşer
      fix_return: undefined, // düzeltme dönüşü işareti (prompt 46) iptalde düşer
      pending_realapp_verify: undefined,
      // 2026-11-28: iptal edilen düzeltmenin checkpoint'i sonraki ana Faz 8 geçişini düzeltme kipi sanmasın.
      fix_checkpoint_ref: undefined,
      updated_at: Date.now(),
    };
    _boundaryRedirect = null; // iptal: faz sınırında bekleyen yönlendirme de düşer
    await saveState(runtime.state);
    // İş kuyruğu: kullanıcı açıkça iptal etti → drain oturumunu KAPAT (sıradakine
    // geçme) + çalışan işi "dropped" işaretle (currentTaskId serbest; auto-retry yok).
    _drainActive = false;
    if (runtime.currentTaskId) {
      const cancelledId = runtime.currentTaskId;
      await patchTask(runtime.state.project_root, runtime.currentTaskId, {
        status: "dropped",
      });
      runtime.currentTaskId = null;
      await notePieceEnd(runtime.state.project_root, cancelledId, "dropped", "kullanıcı iptali"); // prompt 194: bitiş satırı
      await emitQueueChangedFor(runtime.state.project_root);
    }
    // ⚡ MAHKEME CRITICAL (2026-07-16): aktif paralel KÜME de iptali görmeli — yoksa küme işleri
    // orphan-yolunda sessizce "pending"e dönüp kullanıcı onaysız OTOMATİK yeniden başlıyordu
    // (iptal niyeti boşa düşer), park başka pending'e bağlıysa kuyruk KALICI kilitleniyordu.
    // Tek-iş simetrisi: işler "dropped" (otomatik seçilmez; UI'dan yeniden eklenebilir) + slot boş.
    if (runtime.currentBatch) {
      for (const tid of runtime.currentBatch.taskIds) {
        await patchTask(runtime.state.project_root, tid, { status: "dropped" });
        await notePieceEnd(runtime.state.project_root, tid, "dropped", "kullanıcı iptali"); // prompt 195: kümedeki işin bitiş satırı
      }
      runtime.currentBatch = null;
      await emitQueueChangedFor(runtime.state.project_root);
    }
  }
}

/**
 * Prompt 256: akış döngüsünün başında `cur` kapanmış fazdır (giriş kapıdan geçti; döngü içindeki `cur = N; continue` yalnız fazın
 * denetçisi tamam döndüğünde, faz sırası gelince kayıtla atlandığında ya da kabul edilip geçildiğinde yazılır). Sıradaki faz
 * kapandıysa sayı bir artar (`closedThroughAfter`); geri dönüşte değişmez. Döngünün yerel durumunu güncellenmiş döndürür.
 */
async function recordClosedThrough(state: State, cur: PhaseId): Promise<State> {
  const ctNow = clampClosedThrough((runtime.state ?? state).closed_through);
  const ctNext = closedThroughAfter(ctNow, cur);
  if (ctNext === ctNow) return state;
  const local: State = { ...state, closed_through: ctNext };
  if (runtime.state) runtime.state = { ...runtime.state, closed_through: ctNext };
  await saveState(runtime.state ?? local);
  return local;
}

/**
 * Prompt 257: akış döngüsü Faz 17 dışında bir fazdan sonra sıradaki fazı bulamadı (Faz 0 girişi `advanceToNextPhase`'te zaten
 * reddedilir; bu son savunmadır). Akış sonu (hüküm, özet, iş kapanışı) koşmaz; görünür hata ve `flow-end-refused` kaydı.
 */
async function refuseFlowEnd(state: State, cur: PhaseId): Promise<void> {
  emitChatMessage(
    "error",
    `⛔ Akış sonu çalışmadı: Faz ${cur} kapandıktan sonra sıradaki faz bulunamadı. Akış sonu yalnız Faz 17 kapanınca koşar; ` +
      "hüküm ve özet yazılmadı, iş kapanmadı.",
  );
  await appendAuditModule(state.project_root, {
    ts: Date.now(),
    phase: cur,
    event: FLOW_END_REFUSED_EVENT,
    caller: "mycl-orchestrator",
    detail: `cur=${cur}`,
  }).catch((e: unknown) => log.warn("orchestrator", "flow-end-refused yazılamadı", e));
}

async function advanceToNextPhaseInner(from: PhaseId): Promise<void> {
  if (!runtime.state || !runtime.config) return;
  // Narrowing — döngü içinde runtime.state assignments TS'in null-check'ini bozar.
  let state: State = runtime.state;
  // Müfettiş B1: cfg `let` — Faz 13 güvenlik döngüsünde config yeniden yüklenirse (runtime.config
  // YENİDEN yükler) bu referans TAZELENMELİ; aksi halde runGateAutofix(state, cfg) STALE Claude config'le çalışıp
  // tekrar account-error verir.
  let cfg: MyclConfig = runtime.config;
  let cur: PhaseId = from;
  // v15.9: değişen-kapsam bir kez hesaplanır (ilk mekanik fazda); scoped-touch
  // modunda scope'lanamayan sistem-gate'leri atlanır.
  let scopeComputed = false;
  // YZLLM 2026-06-10: auto-düzeltilebilir gate (lint) bu koşuda BİR kez kendi-içinde-düzeltme denedi mi?
  // (1 satırlık lint'i sonsuz düzeltmeye çalışıp döngüye girmesin — bir deneme, olmazsa eskale.)
  const gateAutofixTried = new Set<number>();
  // Prompt 184: Faz 16 hazırlığı bildirimi değiştirdiği için kesin kapılar bu döngü koşusunda yeniden koşturuldu mu (en çok bir kez).
  let e2eSetupRechecked = false;
  // Prompt 195: Faz 7 → 8 geçişinde verilen parça kümesi kararı (Faz 8 dalı tüketir; her geçişte yeniden "normal").
  let pieceStep: PieceBatchStep = { kind: "normal" };

  // ARDIŞIK akış: N → N+1, atlamasız. Controller'ı olmayan fazlar skip stub
  // ile geçer (audit phase-N-skipped + phase-N-complete) ama state.current_phase
  // tüm fazları sırayla ziyaret eder. Bu kural deterministik.
  // eslint-disable-next-line no-constant-condition
  while (true) {
    // Prompt 256: döngünün başında `cur` kapanmış fazdır; sayı burada güncellenir (`recordClosedThrough`). Yönlendirmeden (aşağıda)
    // ÖNCE: istenen faz yeni sayıyla ölçülsün.
    state = await recordClosedThrough(state, cur);
    // Faz sınırında bekleyen yönlendirme (deferPhaseRequestToBoundary): akışın KENDİ zincirinde hedef fazdan sür
    // (iç içe çağrı → tek akış kuralına takılmaz), bu döngü biter. Önceki fazın maliyet kaydını içteki döngü yazar.
    if (await takeBoundaryRedirect()) return;
    // v15.8 (2026-05-31): Önceki fazın token kovasını yaz (LLM turn'ü olduysa). Prompt 208: kayda yazma tek işlevde
    // (`flushActivePhaseCost`); döngü dışında kova açan her yer de yenisini açmadan önce onu çağırır.
    await flushActivePhaseCost(state.project_root);

    const next = PHASE_TRANSITIONS[cur];
    if (next === null || next === undefined) {
      // Prompt 257: akış sonu (hüküm, özet, iş kapanışı) yalnız Faz 17 kapanınca koşar.
      if (cur !== 17) {
        await refuseFlowEnd(state, cur);
        return;
      }
      // Prompt 200: hükümden önce Faz 9'dan sonraki düzeltmelerin farkı odaklı risk incelemesinden geçer (fark boşsa koşmaz). Yeni
      // düzeltme çıkarsa kesin kapılar Faz 10'dan yeniden koşar ve akış buraya yeniden gelir (bir istekte en çok iki tur).
      const postReview = await runPostReviewCheck(state, cfg);
      state = runtime.state ?? state;
      if (postReview === "stopped") return;
      if (postReview === "fixed") {
        cur = 9 as PhaseId; // PHASE_TRANSITIONS[9] = 10 → kesin kapılar Faz 10'dan
        continue;
      }
      // v15.8 (2026-05-30): Akış sonu DÜRÜST özet — istenen vs gerçekte
      // doğrulanan. Yanlış "her şey tamam" hissini önler.
      // 2026-11-28 (prompt 48; koşu 48): GERÇEK UYGULAMA DOĞRULAMASI hükümden ÖNCE — eskiden özet ve `pipeline_end`
      // hükmü ÖNCE yazılıyor, doğrulama SONRA koşuyordu: sonucu o koşunun hükmüne ve özetine giremiyordu (harness
      // `pipeline_end` ile çıktığı için doğrulama hiç bitmeyebiliyordu). Prototip kaydı da aynı hükmü kullanır.
      // v15.9: scoped kapsam + fix checkpoint ref tüketildi — temizle (sonraki
      // iterasyonda stale scope yanlış daraltma yapmasın).
      if (state.changed_scope || state.fix_checkpoint_ref) {
        state = { ...state, changed_scope: undefined, fix_checkpoint_ref: undefined };
        runtime.state = state;
        await saveState(state);
      }
      // GERÇEK-APP DOĞRULAMA KAPISI (YZLLM 2026-07-21): bir fix iterasyonu bug'ı çözdüğünü iddia ediyorsa
      // birim-yeşil ≠ app-yeşil — gerçek çalışan uygulamada bildirilen bug'ın çözüldüğünü Playwright E2E ile
      // doğrula. emitVerificationSummary ÖNCESİNDE: audit event'i (pass/fail/skipped) özet + hükme yansısın.
      // Marker yoksa/karar "koşma" → no-op (KATI #14). Fail/cannot_run done'ı engeller (task kuyruğa döner).
      // Prompt 135: fail-closed sarmalayıcı tek işlevde; açılıştaki "akışı bitmiş iş" yolu da aynı işlevi çağırır.
      const gate = await runRealAppGateFailClosed(state, { allowPhase16Return: true });
      state = runtime.state ?? state; // gate marker'ı tüketti + statePatch uygulamış olabilir → yerel state tazele
      if (gate === "phase16-return") {
        // Prompt 207: kapı düştü → iş kuyruğa dönmeden bir kez Faz 16'dan sürülür ("fixed" dalının kalıbı; işaret kaydedildi).
        cur = 15 as PhaseId; // PHASE_TRANSITIONS[15] = 16
        continue;
      }
      const endVerdict = await emitPipelineEndSummary(state);
      // Prompt 149: tahmin ile gerçeğin karşılaştırması; PASS ise süreler ortak kayda (tahmin zamanla öğrenir).
      await reportPhaseEstimateAtPipelineEnd(state, endVerdict?.verdict);
      // Prompt 90: kapı düşüşü yoksa bu projenin senaryoları bütün kapıları geçen sürümle tazelenir (fail-soft, ASLA throw).
      await refreshCodeMapAtPipelineEnd(state, endVerdict);
      // v15.11: Yaşayan dökümantasyon + UI kılavuzu güncelle (projeye dokunuldu).
      // Non-blocking — fail görünür uyarı, pipeline'ı bloklamaz.
      // 2026-08-03: bayatlık kontrolünden geçer — kaynak değişmediyse LLM çağrısı YOK (ucuz).
      await refreshDocsIfStale(state, cfg, { origin: "pipeline-end" }).catch((e: unknown) =>
        log.warn("orchestrator", "living-docs update failed (non-fatal)", e),
      );
      // Faz 4 (devs/ yapısı, YZLLM 2026-06-16): iterasyon-sonu — _pending/<ts>/ artefaktlarını
      // resolver ile iş-birimi klasörlerine (pages/endpoints/tables/<key>/<ts>/) taşı/böl. Fail-soft.
      const devsOutcome = await finalizeDevsArtifacts(state).catch((e: unknown) => {
        log.warn("orchestrator", "devs finalize failed (non-fatal)", e);
        return null;
      });
      // Faz 4b: dokunulan birimler + iter-spec'ten kök GENEL spec (.mycl/spec.md) + per-birim
      // page-spec.md'yi tazele (orkestratör rolü, salt-okunur, CLI modu). Fail-soft.
      if (devsOutcome) {
        await refreshDevsSpecs(state, cfg, devsOutcome).catch((e: unknown) =>
          log.warn("orchestrator", "devs spec refresh failed (non-fatal)", e),
        );
      }
      // Prototip-cache (item 4): koşu YEŞİL (gate-fail yok) + stack biliniyorsa baseline
      // dosyalarını golden prototip olarak kaydet (bu stack'te sonraki proje hızlı başlasın).
      // Non-blocking — snapshotPrototype kendi içinde yeşil/stack kontrolü yapar + throw etmez.
      await snapshotPrototype(state, endVerdict ? { verdict: endVerdict.verdict } : undefined);
      // Faz-Katkı Mahkemesi (YZLLM 2026-06-22): her fazın bu koşuya katkı yüzdesini mahkeme değerlendirip
      // Türkçe rapor chat'e basar → kullanıcı gereksiz fazı görüp KENDİ budar. Flag-gated + fail-soft.
      await runPhaseContributionReport(state, cfg).catch((e: unknown) =>
        log.warn("orchestrator", "phase-contribution report failed (non-fatal)", e),
      );
      // Katman-Maliyet Raporu (YZLLM 2026-07-12): faz-katkı raporunun katman-düzeyi kardeşi — her doğrulama
      // katmanının {süre, token, ne-yakaladı} DETERMİNİSTİK (LLM yok) chat'e → kullanıcı pahalı/az-değerli katmanı
      // görüp KENDİ budar (oto-budama YOK). Flag-gated + fail-soft.
      await runLayerCostReport(state, cfg).catch((e: unknown) =>
        log.warn("orchestrator", "layer-cost report failed (non-fatal)", e),
      );
      // YZLLM 2026-06-14: app-içi kılavuzun ekran görüntüleri — .mycl/help-pages.json route'larının ss'leri
      // hedef-app public/docs/guide-shots/'a (dev server ayaktaysa; bayat-temizlikli). updateLivingDocs SONRASI,
      // PDF ÖNCESİ. Non-blocking, fail-soft (dev server kapalıysa görünür skip).
      await generateGuideShots(state).catch((e: unknown) =>
        log.warn("orchestrator", "guide-shots generation failed (non-fatal)", e),
      );
      // NOT (YZLLM 2026-06-19): PDF kullanım kılavuzu ÜRETİMİ KALDIRILDI — yalnız app-içi
      // kılavuz (yukarıdaki guide-shots + her sayfada "?" popup) yeterli.
      // Prompt 135: tamamlanma kuyruğu (overlay kapısı → doğrulama özeti → "done" damgası → küme → overlay arşivi) TEK
      // işlevde; açılıştaki "akışı bitmiş iş" yolu da AYNI işlevi çağırır (ikinci kopya yok).
      await runTaskCompletionSteps(state);
      // v15.7 (2026-05-25) BUG FIX: Akış son fazda (örn. Faz 17) bittiğinde
      // son emitPhaseChanged hâlâ "running" idi → sidebar mavi (running)
      // kalıyordu. Loop break öncesi son fazı "complete" işaretle.
      emitPhaseChanged(cur, cur, "complete");
      // Akış sonu işleri sırasında istenen faz (sınır yönlendirmesi) burada uygulanır — yoksa söz verilip düşerdi.
      if (await takeBoundaryRedirect()) return;
      break;
    }

    // Prompt 167: Faz 6 onayından çıkarken onay anının ağacı kaydedilir; Faz 9 bitip Faz 10 başlamadan arayüz onaydan sonra
    // değişti mi bakılır (Faz 5 kapsam dışıysa Faz 6 bir kez yeniden açılır; koştuysa yalnız ölçülür).
    if (cur === 6 && next === 7) {
      state = await recordUiReviewBaseIfNeeded(state);
    }
    // Prompt 194: Faz 2 sonucu ayrı işler içeriyorsa iş, Faz 3 başlamadan iş parçalarına bölünür (bölündüyse bu akış biter,
    // parçalar sırayla Faz 3'ten koşar). Açılışta Faz 3'ten sürdürülen iş de buradan geçer (karar yarıda kaldıysa verilir).
    if (cur === 2 && next === 3) {
      const go = await runWorkSplitCheckpoint(cfg);
      state = runtime.state ?? state;
      if (!go) return;
    }
    // Prompt 178: Faz 3'ün etki analizi bozulan ya da istenmeden değişen davranış bulduysa Faz 4'ten önce kullanıcıya sorulur.
    if (cur === 3 && next === 4) {
      const go = await runImpactCheckpoint(cfg);
      state = runtime.state ?? state;
      if (!go) return;
    }
    // Prompt 180: spec onaylandı, kod yazılmadan önce değişecek ve yeni açılacak dosyalar planlanır (soru yok).
    if (cur === 4 && next === 5) {
      // Prompt 253: kod yazılmadan önce istek tabanı. Kurulamıyorsa (taban olabilecekken) akış Faz 5'e girmeden görünür durur.
      // Rötuş ve Faz 0 düzeltmesi (`pending_ui_tweak`, Faz 4'ten Faz 5'e döner) istek başlatmaz; onlarda bugünkü yol.
      const baseGate = state.pending_ui_tweak
        ? ({ kind: "go" } as const)
        : requestBaseGate({ iterationStartedAt: state.iteration_started_at, base: await ensureIterationBase() });
      if (baseGate.kind === "stop") {
        await appendAuditModule(state.project_root, {
          ts: Date.now(),
          phase: 5,
          event: "request-base-stop",
          caller: "mycl-orchestrator",
          detail: baseGate.reason.slice(0, 200),
        }).catch((e) => log.warn("orchestrator", "request-base-stop yazılamadı", e));
        await failPhase(5 as PhaseId, {
          lastFailReason:
            `Faz 5'e girilmedi: ${baseGate.reason}. Bu istekte değişenler, eski test ve susturma korumaları, kapsam ölçümü ve ` +
            "gerileme girdileri bu tabana bakar; tabansız kod yazılmaz.",
          lastFailEscalatable: false,
        });
        return;
      }
      state = runtime.state ?? state;
      await runStructureCheckpoint(cfg);
      state = runtime.state ?? state;
    }
    // Prompt 193: otomatik onayda beklenmeyen Faz 4 merceğinin sonucu kod yazımından (Faz 8) ve Faz 9'un okumasından önce yazılır.
    if (next === 8 || next === 9) {
      state = await settleSpecLensBeforeCode(state);
    }
    // Prompt 195: iş parçası paralel kümede mi — kodu bekletilecek mi, kümenin kodu şimdi mi yazılacak (soru yok; davranış onayı
    // Faz 8 dalında bugünkü yerinde sorulur). Ayar kapalıyken ya da parça değilse kuyruk bile okunmaz.
    pieceStep = { kind: "normal" };
    if (cur === 7 && next === 8) {
      pieceStep = await planPieceBatch(state, cfg);
    }
    if (cur === 9 && next === 10) {
      const reopen = await maybeReopenUiReview(state);
      state = runtime.state ?? state;
      if (reopen) {
        cur = 5 as PhaseId; // PHASE_TRANSITIONS[5] = 6 → Faz 6'nın var olan yolu (uygulama açılır, rapor, park)
        continue;
      }
    }

    state = { ...state, current_phase: next };
    // v15.10 stack stale-detection fix: greenfield'de state OLUŞUMUNDA dizin boş
    // olduğu için detectStack "unknown" döner; codegen (Faz 5/8) manifest'i
    // yarattıktan sonra YENİDEN tespit edilmezse Faz 10-15 mekanik kalite-
    // gate'leri "profile_resolve_null" ile SESSİZCE atlanır (lint/test/güvenlik
    // hiç koşmaz). Stack "unknown"/eksikse her ilerlemede deterministik yeniden
    // tespit (ucuz + idempotent); çözülünce kalıcı. Mevcut projelerde (FIX/DEV)
    // zaten doğru tespit edilir → no-op.
    // Prompt 85: tek yer `redetectStackIfUnknown` (Faz 8 çapadan önce de çağırır).
    {
      const freshStack = redetectStackIfUnknown(state, `phase ${next}`);
      if (freshStack) state = { ...state, stack: freshStack };
    }
    runtime.state = state;
    await saveState(state);
    // v15.6: faz değişti — NDJSON metadata bağlamını da güncelle
    setRecordContext({ phase: next });
    emitPhaseChanged(cur, next, "running");
    log.info("orchestrator", "phase advance", { from: cur, to: next });
    // Prompt 195: kodu kümede yazılacak parçanın Faz 8 satırı açılmaz (Faz 7 satırı bekleme anında kapanır).
    if (pieceStep.kind !== "stage") await logPhaseStart(state.project_root, next); // prompt 194: faz satırı (CSV)

    // RÖTUŞ İSTEĞİNİN ÖMRÜ (2026-11-27, deneme koşusu 6): akış Faz 6'ya geçiyorsa durumda kalan rötuş
    // isteği artık uygulanmayacaktır — başarısız rötuşa mahkeme "devam" dediyse buraya istek SİLİNMEDEN
    // gelinir; Faz 5 kapsam dışı diye atlandıysa istek hiç denenmemiştir. İkisinde de kalırsa sonraki
    // ilgisiz Faz 5 koşusunu rötuş kipine sokar ve işi "park etmiş" gösterir → görünür biçimde düşür.
    // Başarılı rötuş isteği statePatch ile zaten silmiştir (bu dal çalışmaz). Faz 6'nın bütün atlama
    // dallarından (entegre proje, kapsam, proje tipi) ÖNCE durur ki hiçbiri bu kuralı atlamasın.
    if (next === 6 && uiTweakStaleOnEnter(state, 6)) {
      await dropStaleUiTweak(6 as PhaseId); // runtime.state === state (hemen yukarıda atandı ve kaydedildi)
      state = runtime.state;
    }

    // YZLLM (cave5): ENTEGRE (foreign-origin) projede Faz 6 (UI İncelemesi) ATLANIR. Gap-task'lar UI-yapımı
    // değil (test/güvenlik/parmak-izi vb.); mevcut projede manuel UI-inceleme park'ı uygun değil + dev-server
    // çoğu zaman yok (mevcut projenin kendi toolchain'i). Bu, "Faz 6 ASLA atlanmaz" katı kuralının BİLİNÇLİ
    // entegre-mod istisnasıdır (kullanıcı açıkça istedi). phase-6-complete audit'i KORUNUR (sonraki gate'ler bekler).
    if (next === 6 && state.origin === "foreign") {
      await appendAuditModule(state.project_root, {
        ts: Date.now(),
        phase: 6,
        event: "phase-6-skipped-integrate",
        caller: "mycl-orchestrator",
        detail: "origin=foreign → entegre modunda UI incelemesi atlanır",
      });
      await appendAuditModule(state.project_root, {
        ts: Date.now(),
        phase: 6,
        event: "phase-6-complete",
        caller: "mycl-orchestrator",
      });
      emitChatMessage(
        "system",
        "Faz 6 (UI İncelemesi) atlandı — entegre modunda yapılmaz (mevcut projede boşluk işleri UI yapımı değil; sürdürülüyor).",
      );
      log.info("orchestrator", "phase 6 skipped (integrate mode)", { origin: state.origin });
      cur = 6 as PhaseId;
      continue;
    }
    // DÜZELTME DÖNÜŞÜ (2026-11-28, prompt 46; koşu 47): geç bir fazın (10+) hata analizinden gelen düzeltmesinden sonra ana
    // geçişte bu iterasyonda tamamlanmış fazlar (backend-only: 9; ui-only: 7, 8, 9 — Faz 6 incelemesi AYNEN) atlanır ve
    // akış kesin kapılara (10-16) döner. Karar saf işlevde (fixReturnStep); bayat ya da tüketilmiş işaret faz atlatmaz.
    // Olay adı bilerek `phase-N-…` değil: hüküm bu fazın son sonucunu ana geçişteki tamamlanmadan okur.
    {
      const step = fixReturnStep(state.fix_return, next, state.iteration_count ?? 1);
      if (step === "consume") {
        // Prompt 181: hedef kesin kapı fazına girene kadar işaret (faz atlatmadan) taşınır — o girişte bütçe istisnası okur.
        const carried = carriedFixReturn(state.fix_return, next, state.iteration_count ?? 1);
        if (!carried || state.fix_return?.skip_phases.length !== 0) {
          state = { ...state, fix_return: carried };
          runtime.state = state;
          await saveState(state);
        }
      } else if (step === "skip") {
        const label = next === 9 ? "risk incelemesi" : next === 8 ? "TDD" : next === 7 ? "veritabanı şeması" : "";
        emitChatMessage(
          "system",
          `⏩ Düzeltme dönüşü: Faz ${next}${label ? ` ${label}` : ""} ana geçişte yapıldı; kesin kapılara dönüyorum.`,
        );
        await appendAuditModule(state.project_root, {
          ts: Date.now(),
          phase: next,
          event: "fix-return-skip",
          caller: "mycl-orchestrator",
          detail: `failed_phase=${state.fix_return?.failed_phase ?? "?"} skip=${state.fix_return?.skip_phases.join(",") ?? ""}`,
        }).catch(() => {});
        emitPhaseChanged(next, next, "complete");
        cur = next;
        continue;
      }
    }
    // v15.6 (2026-05-24): Faz kapsamı (needed_phases) — Faz 3 LLM önerisini
    // kullanıcı onayladıysa state.needed_phases set; opsiyonel fazlar
    // (5/6/7/8) kapsam dışında ise sessizce atlanır + audit event.
    // Prompt 94: Faz 2 "veritabanı var" dediyse ve şema henüz yoksa Faz 7 kapsam listesinden bağımsız koşar
    // (saf `phaseScopeDecision`; şema kaynağı `db-schema-check` ile aynı yerlerden — `collectSchemaFiles`).
    // Prompt 167: kullanıcının Faz 6'da istediği arayüz değişikliği (rötuş isteği) varken Faz 5 kapsam kuralıyla ATLANMAZ —
    // eskiden kapsam dışı Faz 5 atlanıyor, istek Faz 6'ya girerken düşüyordu (yeniden açılan incelemede "değiştir" boşa giderdi).
    const tweakOverridesScope = next === 5 && isUiTweakRun(state);
    const scopeDecision = isPhaseSkippedByScope(state, next) && !tweakOverridesScope
      ? phaseScopeDecision({
          phaseId: next,
          neededPhases: state.needed_phases,
          hasDatabase: state.has_database,
          schemaPresent:
            next === 7 && state.has_database === true
              ? (await collectSchemaFiles(state.project_root).catch(() => [{ path: "?", content: "" }])).length > 0
              : null,
        })
      : "run";
    if (scopeDecision === "forced") {
      emitChatMessage("system", "🗄️ Faz 7 kapsamda yoktu ama veritabanı var ve şema henüz yazılmadı — Faz 7 çalışıyor.");
      await appendAuditModule(state.project_root, {
        ts: Date.now(),
        phase: next,
        event: "phase-7-scope-forced",
        caller: "mycl-orchestrator",
        detail: `has_database=true schema=absent needed_phases=${state.needed_phases?.join(",") ?? ""}`,
      }).catch(() => {});
    }
    if (scopeDecision === "skip") {
      await appendAuditModule(state.project_root, {
        ts: Date.now(),
        phase: next,
        event: `phase-${next}-skipped-by-scope`,
        caller: "mycl-orchestrator",
        detail: `needed_phases=${state.needed_phases?.join(",") ?? ""}`,
      });
      await appendAuditModule(state.project_root, {
        ts: Date.now(),
        phase: next,
        event: `phase-${next}-complete`,
        caller: "mycl-orchestrator",
      });
      emitChatMessage("system", `Faz ${next} atlandı — bu iterasyonda gerekli değil.`);
      log.info("orchestrator", "phase skipped by scope", { phase: next });
      cur = next;
      continue;
    }
    // Prompt 217 (deneme süresi): süreç deneme anahtarıyla başlatıldıysa Faz 9 bu süreçte koşmaz — denetleyici kurulmaz, bütçe
    // dilimi açılmaz. Görünür kayıt ve ileti; akış Faz 10'dan sürer, hüküm KISMİ. Açılıştaki sürdürme (`resumeInterruptedPhase`
    // → `advanceToNextPhase(8)`) ve düzeltme dönüşü de bu döngüden geçer. Damga `via=skipped` → düzeltme dönüşü bu fazı
    // "ana geçişte yapıldı" diye atlamaz; buraya yeniden gelir ve yine görünür atlar.
    if (next === 9 && trialSkipsPhase9(process.env)) {
      await skipPhase9ForTrial(state);
      cur = next; // kapsam atlamasıyla aynı kalıp (Faz 10'a dönüş noktası değil; PHASE_TRANSITIONS[9] = 10)
      continue;
    }

    const spec = getSpec(next);
    if (!spec) {
      // Controller yok — deterministik skip stub. Damga TEK kapıdan: skipped ve complete artık
      // ayrı çağrılar değil, ayrışmaları imkânsız.
      await stampPhaseCompletion(state, next, { kind: "skipped", reason: "no_controller" });
      log.info("orchestrator", "phase skipped (no controller)", { phase: next });
      cur = next;
      continue;
    }

    // Spec var — controller başlat. Token kovasını bu faz için aç (turn'ler
    // recordTokenUsage üzerinden buraya akar; bir sonraki loop başında flush).
    beginPhaseCost(next, state.iteration_count ?? 1);
    phaseBudgetBegin(phaseBudgetIterKey(), next, Date.now(), askqWaitTotalMs()); // prompt 146: fazın yeni dilimi
    // Prompt 146: karar noktası — model çalıştıran fazın (1–9) yeniden denenmesi (aynı yinelemede yeniden giriş) bütçe zaten
    // aşılmışsa BAŞLAMAZ. Prompt 185: kesin kapıya (10–17) yeniden giriş her zaman ölçümdür, bütçe aşılmış olsa da kapı koşar
    // (budgetVerifyRunAtReentry); kırmızıysa fazın içindeki karar noktaları yeni iş başlatmadan durdurur.
    const reentry = await budgetVerifyRunAtReentry(state, next);
    state = reentry.state;
    const verifyRun = reentry.verifyRun;
    if (
      !verifyRun &&
      await failIfPhaseBudgetExceeded(
        next,
        `yeniden denenmeden önce bütçe zaten aşılmıştı; son düşüş: ${_lastFailReasonByPhase.get(next) ?? "(kayıt yok)"}`,
      )
    )
      return;
    if (next === 2) {
      // Prompt 98: sınıflandırıcı kullanıcının kendi metnini de görsün (istenen dil özette düşse bile kaynakta).
      const p2 = new Phase2Controller({ state, config: cfg, spec, userRequestText: await currentTaskIntentText(state.project_root) });
      const r = await runController(p2, () => p2.run(), "Hassasiyet denetleniyor");
      log.info("orchestrator", "phase 2 end", { result: r });
      if (r === "complete") {
        state = { ...state, ...p2.statePatch };
        runtime.state = state;
        await saveState(state);
        emitChatMessage(
          "system",
          "Faz 2 tamamlandı — niyet 8 boyutta zenginleştirildi.",
        );
        await recordPhaseComplete(2);
        cur = 2;
        continue;
      } else if (r === "abandoned") {
        // Kullanıcı compliance check sonrası vazgeçti — kalıcı kayıt + state
        // reset (handleUserMessage'daki wasPipelineCompleted pattern'ine
        // paralel). iteration_count artırılmaz; sadece tamamlanan iterasyonlar
        // sayılır.
        const prevIter = state.iteration_count ?? 1;
        const reason = p2.abandonInput?.reason ?? "";
        const concerns = p2.abandonInput?.concerns ?? [];
        await appendAbandonedIntent(state.project_root, {
          ts: Date.now(),
          iteration: prevIter,
          phase: 2,
          intent: state.intent_summary ?? "",
          concerns,
          reason,
        });
        await appendAuditModule(state.project_root, {
          ts: Date.now(),
          phase: 2,
          event: `iteration-${prevIter}-abandoned`,
          caller: "user",
          detail: reason.slice(0, 200),
        });
        // Niyet vazgeçildi — varsa ayakta dev server'ı temiz kapat (orphan önle).
        stopActiveDevServer(state);
        // v15.7 (2026-05-27): R2-01 — pending_* alanları reset listesine
        // alındı. Phase 2 abandon → Phase 1'e döner ama eski iterasyon'dan
        // pending_ui_tweak/backend_fix/migrations/diagnostic sızabilir.
        state = {
          ...state,
          current_phase: 1,
          closed_through: 0, // prompt 256: vazgeçilen niyetin kapanmış fazları sızmasın
          spec_approved: false,
          spec_hash: undefined,
          tdd_compliance_score: undefined,
          dev_server_pid: undefined,
          intent_summary: undefined,
          intent_summary_raw: undefined,
          pending_ui_tweak: undefined,
          ui_tweak_count: undefined,
          pending_backend_fix: undefined,
          probe_strengthen_mode: undefined, // prompt 170: Faz 9 geçiş kipi
          fix_return: undefined, // düzeltme dönüşü işareti (prompt 46)
          pending_migrations: undefined,
          pending_diagnostic: undefined,
          pending_realapp_verify: undefined,
          fix_checkpoint_ref: undefined, // 2026-11-28: vazgeçilen niyetin düzeltme checkpoint'i sızmasın
          needed_phases: undefined,
          needed_phases_proposed: undefined,
          updated_at: Date.now(),
        };
        runtime.state = state;
        await saveState(state);
        syncNeededPhases(); // kapsam sıfırlandı (niyet vazgeçildi) → vurgulama kalksın
        emitChatMessage(
          "system",
          "🛑 Niyet vazgeçildi. Faz 1'e dönüldü; yeni mesajla başlayabilirsin.",
        );
        emitPhaseChanged(2, 1, "complete");
        return;
      } else {
        await failPhase(2, p2);
        return;
      }
    }
    if (next === 3) {
      // Prompt 178: etki sorusu cevap beklerken uygulama kapandıysa brif ve kapsam zaten onaylıdır → Faz 3 yeniden koşmaz, aynı
      // soru denetim noktasında yeniden sorulur.
      if (state.phase3_impact?.awaiting_decision && !state.phase3_impact.decision && state.phase3_impact.iteration_started_at === state.iteration_started_at) {
        emitChatMessage("system", "📍 Faz 3'ün etki sorusu cevabını bekliyordu — brif onaylı, soruyu yeniden soruyorum.");
        cur = 3;
        continue;
      }
      const p3 = new Phase3Controller({ state, config: cfg, spec });
      const r = await runController(p3, () => p3.run(), "Mühendislik brifingi hazırlanıyor");
      log.info("orchestrator", "phase 3 end", { result: r });
      if (r === "complete") {
        state = { ...state, ...p3.statePatch };
        runtime.state = state;
        await saveState(state);
        emitChatMessage("system", "Faz 3 tamamlandı — mühendislik brifi onaylandı.");
        state = await emitPhaseEstimateAfterBrief(state); // prompt 149: faz başına süre tahmini (kayıtlardan)
        runtime.state = state;
        // v15.6: LLM önerisi kullanıcıya doğrulatılır. needed_phases_proposed
        // brief.md'de zaten gösterildi (LLM pitch'inde de bahsedildi). Burada
        // explicit scope askq emit et — kullanıcı override edebilir veya
        // tüm fazları çalıştırabilir. Loop'tan çık; askq cevabı geldiğinde
        // handleAskqAnswer pendingPhaseScope branch'ı advanceToNextPhase(3)
        // tekrar çağırır.
        const proposed = state.needed_phases_proposed;
        if (proposed && proposed.length > 0) {
          const phaseList = proposed
            .map((p) => `Faz ${p}`)
            .join(", ");
          if (autoAnswerSuggested("safe-flow", { isApproval: true })) {
            // Oto-cevap (YZLLM 2026-06-15): faz-kapsam askq'si qa-askq dışı DOĞRUDAN emit →
            // autoAnswer'ı kaçırıyordu (47 dk takılma sebeplerinden biri). Açıksa "Önerilen
            // seti onayla"yı otomatik seç; askq'yi UI'a göstermeden fall-through ile devam et.
            // Kategori (YZLLM 2026-07-08): faz-kapsam = plan seçimi (kod yazmaz) → safe-flow (foreign'de de oto).
            // (manuel "Önerilen seti onayla" handler'ıyla birebir: needed_phases=proposed).
            emitChatMessage(
              "system",
              `🤖 Oto-cevap (otomatik onay): "✅ Önerilen seti onayla" — ${phaseList}`,
            );
            state = {
              ...state,
              needed_phases: proposed,
              needed_phases_proposed: undefined,
              updated_at: Date.now(),
            };
            runtime.state = state;
            await saveState(state);
            syncNeededPhases(); // kapsam onaylandı (oto-cevap) → kapsam-dışı opsiyoneller soluk
            // fall-through → recordPhaseComplete(3) + cur=3 + continue
          } else {
            // ── CEVAP-HATIRLAMA MERDİVENİ (Faz 3 kapsam, YZLLM 2026-07-03): aynı önerilen-faz-seti tekrar
            // gelirse önceki kararı hatırla → Kademe 3 (onaylı) oto-uygula, yoksa Kademe 2 "aynısını kullanayım
            // mı?" onayı, kayıt yoksa Kademe 1 normal soru. (Oto-cevap dalı yukarıda ayrı ele alındı.)
            const key = phaseScopeKey(proposed);
            const recalled = await recallAnswer(state.project_root, key).catch(() => null);
            if (recalled) {
              const apply = () => applyRecalledPhaseScope(proposed, recalled);
              const fresh = async () => emitPhaseScopeAskq(proposed);
              if (recalled.reuseApproved && !recalled.sensitive) {
                emitChatMessage(
                  "system",
                  `♻️ Faz 3 kapsam sorusu yine geldi — önceki kararını uyguluyorum: **${recalled.answer}**`,
                );
                await appendAuditModule(state.project_root, {
                  ts: Date.now(),
                  phase: 3,
                  event: "answer-recall-auto",
                  caller: "mycl-orchestrator",
                  detail: recalled.answer.slice(0, 160),
                }).catch(() => {});
                await apply();
                return;
              }
              await appendAuditModule(state.project_root, {
                ts: Date.now(),
                phase: 3,
                event: "answer-recall-offer",
                caller: "mycl-orchestrator",
                detail: recalled.answer.slice(0, 160),
              }).catch(() => {});
              await emitReuseConfirmAskq({
                key,
                rec: recalled,
                intro: "Faz 3 kapsam sorusu yine geldi.",
                apply,
                fresh,
              });
              return;
            }
            emitPhaseScopeAskq(proposed);
            return;
          }
        }
        await recordPhaseComplete(3);
        cur = 3;
        continue;
      } else {
        await failPhase(3, p3);
        return;
      }
    }
    if (next === 4) {
      // Prompt 268: kullanıcının kendi metni (kuyruk işi) — şartnamede geçmeyen sayısal değerler onay sorusunda görünür.
      const p4 = new Phase4Controller({ state, config: cfg, spec, userRequestText: await currentTaskIntentText(state.project_root) });
      p4.deferLensOnAutoApproval(); // prompt 193: onay otomatikse mercek beklenmez; sonucu Faz 8'den önce yazılır
      const r = await runController(p4, () => p4.run(), "Spec yazılıyor");
      log.info("orchestrator", "phase 4 end", { result: r });
      if (r === "complete") {
        await recordPhaseComplete(4);
        state = { ...state, ...p4.statePatch };
        runtime.state = state;
        await saveState(state);
        emitChatMessage("system", "Faz 4 tamamlandı — spec onaylandı.");
        state = await adjustPhase8EstimateAfterSpec(state); // prompt 149
        runtime.state = state;
        // Prompt 130: merceğin `high` görüşleri artık iş AÇMAZ (Faz 4 onları `blindspot-lens-high` olarak yazar; aynı
        // yinelemenin Faz 9'u kodla çürütücüye götürür). Eski mercek işi açma döngüsü ve 118'in zincir durdurma dalı silindi.
        cur = 4;
        continue;
      } else {
        await failPhase(4, p4);
        return;
      }
    }
    if (next === 5) {
      // v15.0 Batch E: structured signal `state.skip_ui_phases` (Phase 2
      // classifier ile set edildi) öncelikli; fallback olarak spec heuristic
      // `has_ui`. Library/cli/api/ml/game → skip_ui_phases=true → kesin skip.
      //
      // v15.7 (2026-05-27): R3-02 — Phase 0 D2 ui-only routing pending_ui_tweak
      // set ediyor; bu kullanıcı UI tweak istiyor demek. has_ui check'i bypass
      // et, yoksa tweak skip edilir ve kullanıcı boş çıkar.
      // ÖNDEN-ÇÖZ + KUŞKUDA FULL (2026-06-24 sistemik fix): Faz 5'i (UI build) yanlış atlamak YIKICI —
      // uygulama HİÇ kurulmaz (canlı kanıt: 50+ UI-terimli vanilla-HTML spec'i naif has_ui regex'i kaçırdı →
      // app yok, sonra boş build sahte-geçti). Eski koşul (skip_ui_phases || !hasUi) kırılgan kelime-regex'ine
      // YIKICI yetki veriyordu (eşleşme yok → atla). DÜZELTME: atlama YALNIZ güvenilir YAPISAL sinyalle olur
      // (classifier'ın skip_ui_phases: library/cli/api/ml/game). Belirsizlikte (project_type=unknown veya
      // web/desktop/mobile → skip_ui_phases=false) KOŞ (fail-open; Faz 5 no-UI spec'te zaten az/no-op üretir,
      // atlamaktan güvenli). Regex artık SKIP kararı VERMEZ — yalnız POZİTİF override (specShowsUi): classifier
      // non-UI dese bile spec açıkça UI gösteriyorsa yine koş → iki yönlü classifier-hata koruması. OR→AND.
      const specShowsUi = await shouldRunMechanical(state.project_root, "has_ui"); // pozitif sinyal (regex eşleşmesi)
      const tweakRequested = !!state.pending_ui_tweak;
      if (!tweakRequested && state.skip_ui_phases && !specShowsUi) {
        await stampPhaseCompletion(state, 5, {
          kind: "skipped",
          reason: `classifier_skip project_type=${state.project_type ?? "unknown"} (spec'te de UI işareti yok)`,
        });
        emitChatMessage(
          "system",
          `Faz 5 atlandı — proje tipi UI gerektirmiyor (${state.project_type ?? "?"}) ve spec'te de UI işareti yok.`,
        );
        cur = 5;
        continue;
      }
      const p5 = new Phase5Controller({ state, config: cfg, spec });
      const r = await runController(p5, () => p5.run(), "UI yazılıyor");
      log.info("orchestrator", "phase 5 end", { result: r });
      if (r === "complete") {
        // Dev server pid statePatch'inden state'e taşı (zombi koruma için).
        state = { ...state, ...p5.statePatch };
        runtime.state = state;
        await saveState(state);
        emitChatMessage("system", "Faz 5 tamamlandı — UI hazır.");
        await recordPhaseComplete(5);
        cur = 5;
        continue;
      } else if (r === "no_change") {
        // SONUÇSUZ KULLANICI İSTEĞİ (2026-11-27, deneme koşusu 9): kullanıcının Faz 6'da yazdığı rötuş
        // isteğinden değişiklik çıkmadı; koşu hiçbir kaynak dosyayı değiştirmedi (dosya durumuyla kanıtlı).
        // Bu bir faz hatası DEĞİL → failPhase çağrılmaz (mahkeme ve hata analizi koşmaz). İstek tüketilir
        // (statePatch) ve akış Faz 6'ya geçer: Faz 6 uygulamayı açık tutup yeniden park eder
        // (`pending_ui_review`). Faz tamamlanmış sayılmaz (recordPhaseComplete yok); hüküm phase-5.ts
        // classifyEmptyTweak'te.
        const askedFor = state.pending_ui_tweak ?? "";
        state = { ...state, ...p5.statePatch, updated_at: Date.now() };
        runtime.state = state;
        await saveState(state);
        await appendAuditModule(state.project_root, {
          ts: Date.now(),
          phase: 5,
          event: "ui-tweak-no-change",
          caller: "mycl-orchestrator",
          detail: `istekten değişiklik çıkmadı, kaynak dosyalar aynı — "${askedFor.slice(0, 120)}"`,
        }).catch(() => {});
        emitChatMessage(
          "system",
          `ℹ️ Bu istekten yapılacak bir değişiklik çıkmadı: _"${askedFor.slice(0, 100)}"_ — arayüze dokunulmadı. ` +
            "Ne değişsin, somut yaz (hangi ekranda ne farklı olsun). UI incelemesine dönüyorum.",
        );
        cur = 5;
        continue;
      } else {
        await failPhase(5, p5);
        return;
      }
    }
    if (next === 6) {
      // YZLLM 2026-06-20 (samsung_BO canlı, KATI KURAL): Faz 6 YALNIZ structured classifier
      // (skip_ui_phases) ile atlanır. Eski `|| !hasUi` (spec-keyword heuristik) GÜVENİLMEZDİ —
      // Faz 5 UI kurmuşken (skip_ui_phases=false) Faz 6 atlanıyor, app açılmıyor + inceleme
      // sorulmuyordu. Artık UI'lı projede Faz 6 ASLA atlanmaz/oto-geçilmez → MUTLAKA kullanıcıdan
      // inceleme ister + uygulamayı açar (phase-6 ensureDevServerForReview).
      if (state.skip_ui_phases) {
        await stampPhaseCompletion(state, 6, {
          kind: "skipped",
          reason: `classifier_skip project_type=${state.project_type ?? "unknown"}`,
        });
        emitChatMessage(
          "system",
          `Faz 6 atlandı — proje tipi UI gerektirmiyor (${state.project_type ?? "?"}).`,
        );
        cur = 6;
        continue;
      }
      // Phase 6 DEFERRED mode : controller askq
      // açmaz, hemen "deferred" döner; current_phase Faz 6'ya GEÇİLİRKEN (yukarıda)
      // set+persist edilmiştir + outer loop STOP. User'ın bir sonraki composer
      // mesajı router'da Phase 6 context'inde işlenir (approve_ui/revise_ui/cancel).
      const p6 = new Phase6Controller({ state, config: cfg, spec });
      let r: "deferred" | "app-not-open";
      try {
        r = await runController(p6, () => p6.run(), "UI inceleniyor");
      } catch (e) {
        // Yeniden-inceleme #1/#9: Faz 6 controller ÇÖKTÜ (deferred-park DEĞİL —
        // restart/spawn/disk I/O throw'u). pending_ui_review'i SET ETME (kuyruk işi
        // bunu görmesin → orphan-drop devreye girer, Faz 7/8 ile simetrik). Görünür
        // hata + failPhase (sessiz kilit YOK; error-analysis askq'a düşer).
        emitError("Faz 6 UI incelemesi başlatılamadı", e);
        await failPhase(6, p6);
        return;
      }
      log.info("orchestrator", "phase 6 end", { result: r });
      if (r === "app-not-open") {
        // 2026-11-28 (koşu 34/35): uygulama açılmadı → Faz 5'in kırmızısı. Park YOK (`pending_ui_review` kurulmaz).
        // Faz 5'in düşüş yolu (kanıt taşıyan faz): gerçek neden düzeltme
        // yoluna gider, düzeltme Faz 5'i (rötuş kipi) yeniden koşar ve uygulama açılınca Faz 6 sorulur; çözülemezse
        // iş kuyruğa yazılır ve akış durur. Ortam kaynaklıysa failPhase'in ortam denetimi durdurur (kod düzeltmesi yok).
        state = { ...state, ...p6.statePatch, current_phase: 5 as PhaseId, updated_at: Date.now() };
        runtime.state = state;
        await saveState(state);
        emitChatMessage("system", "↩️ Faz 5'in düşüşü olarak ele alıyorum; uygulama açılınca Faz 6 incelemesini soracağım.");
        await failPhase(5, { lastFailReason: p6.lastFailReason });
        return;
      }
      // Phase 6 dev server'ı (boot-resume'da Faz 5 spawn atlandığı için ölü
      // olabilir) yeniden başlatmış olabilir → güncel dev_server_pid'i persist
      // et. Deferred yol normalde state kaydetmez; statePatch boşsa no-op.
      // pending_ui_review=true: BAŞARILI deferred park işareti (isPipelineParked okur;
      // kuyruk işi bu işaret sayesinde orphan-drop'tan korunur). approve/revise/cancel'da
      // temizlenir. void r — deferred dışı sonuç bu yola gelmez.
      void r;
      state = { ...state, ...p6.statePatch, pending_ui_review: true };
      runtime.state = state;
      await saveState(state);
      // r === "deferred" — Header'a "YANIT BEKLENİYOR" durumunu yansıt + frontend
      // running banner'ı kapansın (waiting → banner null reducer'da).
      emitPhaseChanged(6, 6, "waiting");
      return;
    }
    if (next === 7) {
      // KÖK FİX (kod-analiz 2026-06-07): structured `state.has_database` ÖNCELİKLİ —
      // true→KOŞ, false→SKIP, undefined→spec.md heuristic. Eskiden `structuredSkip ||
      // !hasDbHeuristic` (OR) yüzünden LLM "DB VAR" (has_database===true) dese bile spec.md
      // regex'e takılmazsa (Mongo/Redis/NoSQL/"kayıt saklama") Faz 7 atlanıp DB şeması hiç
      // üretilmiyordu (sessiz kapsam kaybı — structured sinyalin geçersiz kılınması).
      let skipDb: boolean;
      let skipReason: string;
      if (state.has_database === true) {
        skipDb = false;
        skipReason = "";
      } else if (state.has_database === false) {
        skipDb = true;
        skipReason = "classifier_skip has_database=false";
      } else {
        const hasDbHeuristic = await shouldRunMechanical(
          state.project_root,
          "has_database",
        );
        skipDb = !hasDbHeuristic;
        skipReason = "no_database_in_spec";
      }
      if (skipDb) {
        await stampPhaseCompletion(state, 7, { kind: "skipped", reason: skipReason });
        emitChatMessage(
          "system",
          state.has_database === false
            ? "Faz 7 atlandı — proje veritabanı kullanmıyor."
            : "Faz 7 atlandı — spec'te veritabanı yok.",
        );
        cur = 7;
        continue;
      }
      const p7 = new Phase7Controller({ state, config: cfg, spec });
      const r = await runController(p7, () => p7.run(), "Veritabanı tasarlanıyor");
      log.info("orchestrator", "phase 7 end", { result: r });
      if (r === "complete") {
        emitChatMessage("system", "Faz 7 tamamlandı — DB tasarımı onaylandı.");
        await recordPhaseComplete(7);
        cur = 7;
        continue;
      } else {
        await failPhase(7, p7);
        return;
      }
    }
    if (next === 8) {
      // Davranış-onay kapısı: var olan davranışı değiştirmeden önce kullanıcıya tek tek sor
      // (Faz 8 codegen BAŞLAMADAN). "Dur" derse pipeline durur (kullanıcı spec'i gözden geçirecek).
      if (!(await runBehaviorConsentGate(state, cfg))) return;
      // EDD (foreign): mevcut-davranış haritasını Faz 8 codegen notuna kur (consent kapısından hemen sonra; MyCL
      // kökeninde no-op). Codegen var olan kodu bilerek değiştirir (kanıtlı boşluk kapatma). Best-effort — bloke etmez.
      await attachEddCodegenNote(state);
      // Prompt 195: paralel kümedeki parça. Davranış onayı ve EDD notu yukarıda her parçada bugünkü gibi alındı; notlar parçanın
      // Faz 8 girdisine yazılır, sonra durumdan silinir (aşağıdaki finally gibi — sonraki parçaya sızmasın).
      const clearCodegenNotes = (): void => {
        state.pending_behavior_consent_note = undefined;
        state.behavior_consent_no_paths = undefined;
        state.pending_edd_context_note = undefined;
      };
      if (pieceStep.kind === "stage") {
        if (await stagePieceCode(state, pieceStep.task)) {
          clearCodegenNotes();
          return; // akış sıradaki parçaya devredildi (reconcile başlatır)
        }
        await logPhaseStart(state.project_root, 8); // bekletilemedi → bugünkü Faz 8 (satırı şimdi açılır)
      } else if (pieceStep.kind === "ready") {
        let merged: Awaited<ReturnType<typeof runPieceBatchCode>>;
        try {
          merged = await runPieceBatchCode(state, cfg, pieceStep);
        } catch (e) {
          // Kod ana ağaca birleştikten sonra birleşik spec ya da durum yazılamadı → görünür düşüş (sessiz devam yok).
          clearCodegenNotes();
          log.error("orchestrator", "parça kümesi: birleşik sonuç kaydedilemedi", e);
          await failPhase(8, { lastFailReason: `paralel küme: birleşik sonuç kaydedilemedi — ${String(e).slice(0, 240)}` });
          return;
        }
        if (merged.kind === "merged") {
          state = merged.state;
          clearCodegenNotes(); // yeni durum nesnesi notları taşıyor (yayılarak kuruldu) — o da temizlenir
          runtime.state = state;
          await saveState(state);
          // Madde 3: Faz 8'in kesin kapıları birleşik sonuçta bir kez. Düşerse failPhase düşüşü parçaya bağlamayı dener (madde 4).
          let gate: Awaited<ReturnType<typeof checkMergedPieces>>;
          try {
            gate = await checkMergedPieces(state, cfg, merged.check);
          } catch (e) {
            log.error("orchestrator", "parça kümesi: birleşik sonuç sınanamadı", e);
            gate = { ok: false, reason: `paralel küme: birleşik sonuç sınanamadı — ${String(e).slice(0, 240)}`, suiteGreen: false };
          }
          if (!gate.ok) {
            await failPhase(8, { lastFailReason: gate.reason, lastFailSuiteGreen: gate.suiteGreen });
            return;
          }
          await appendAuditModule(state.project_root, {
            ts: Date.now(),
            phase: 8,
            event: "phase-8-complete",
            caller: "mycl-orchestrator",
            detail: `parallel_pieces=${pieceStep.staged.length + 1} files=${merged.files.length} ${gate.detail}`,
          });
          await recordPhaseComplete(8);
          emitChatMessage(
            "system",
            `Faz 8 tamamlandı — ${pieceStep.staged.length + 1} iş parçasının kodu paralel yazılıp birleştirildi (${merged.files.length} dosya).`,
          );
          cur = 8;
          continue;
        }
        await abandonPieceBatch(state.project_root, pieceStep, merged.reason);
      }
      emitChatMessage(
        "system",
        "Faz 8 başlıyor — TDD codegen. Bu biraz sürebilir.",
      );
      const p8 = new Phase8Controller({ state, config: cfg, spec, isPiece: await currentTaskIsPiece(state.project_root) });
      let r: Awaited<ReturnType<typeof p8.run>>;
      try {
        r = await runController(p8, () => p8.run(), "TDD uygulanıyor");
      } finally {
        // Davranış-onay + EDD notu Faz 8'e özgü — tüketildi; sonraki fazlara/diske SIZMASIN (mahkeme #2). Throw'da da
        // temizlensin diye finally (tekil-koşum yoluyla simetri). Sonraki spread `{...state,...statePatch}` bunu korur.
        state.pending_behavior_consent_note = undefined;
        state.behavior_consent_no_paths = undefined;
        state.pending_edd_context_note = undefined;
      }
      log.info("orchestrator", "phase 8 end", { result: r });
      if (r === "complete") {
        await recordPhaseComplete(8);
        state = { ...state, ...p8.statePatch };
        runtime.state = state;
        await saveState(state);
        emitChatMessage(
          "system",
          `Faz 8 tamamlandı — TDD compliance ${state.tdd_compliance_score ?? "?"}/100.`,
        );
        cur = 8;
        continue;
      } else {
        await failPhase(8, p8);
        return;
      }
    }
    if (next === 9) {
      const p9 = new Phase9Controller({ state, config: cfg, spec });
      const r = await runController(p9, () => p9.run(), "Risk inceleniyor");
      log.info("orchestrator", "phase 9 end", { result: r });
      if (r === "complete") {
        // YZLLM 2026-06-13: Faz 9 "fix" kararlarını ilgili faza (5/7/8) yönlendirip otomatik düzelt,
        // sonra Faz 9'a dön (mini-döngü; current_phase 9'da kalır, Faz 6 araya girmez). Düzeltmeler
        // state'i değiştirebilir (codegen sonuçları, dev-server pid) → dönen state'i kullan.
        const dispatched = await dispatchRiskFixes(state, cfg, p9.riskDecisions);
        state = dispatched.state;
        runtime.state = state;
        if (dispatched.stop) {
          // Prompt 251: düzeltme üç geri dönüşten sonra da testleri kırıyor ve kullanıcı durdurdu → kırmızı takımla Faz 10'a geçilmez.
          await failPhase(9, { lastFailReason: dispatched.stop, lastFailEscalatable: false });
          return;
        }
        // Prompt 200: incelemenin gördüğü ağaç (dağıtımın düzeltmeleri dahil) kaydedilir; akış sonunda bundan sonraki düzeltmelerin
        // farkı odaklı incelemeye girer.
        state = await recordRiskReviewBaseFor(state);
        await recordPhaseComplete(9);
        emitChatMessage("system", "Faz 9 tamamlandı — risk incelemesi onaylandı.");
        cur = 9;
        continue;
      } else {
        await failPhase(9, p9);
        return;
      }
    }
    // Mechanical fazlar — generic runner ile dispatch.
    if (spec.type === "mechanical" && spec.mechanical_config) {
      // 2026-11-28 (prompt 30 + 45): "arayüz var mı" ve "HTTP sunuyor mu" kararları DURUMDAN gelir — boru hattı bu
      // projede arayüz kurduysa (uiBuiltByPipeline) ya da (has_web_target'ta) proje türü web/api ise faz koşar.
      // Şartname sözcükleri yalnız ek olumlu işaret: tek başına atlatmaz. Karar saf işlevde (mechanicalGateShouldRun).
      const skipUnless = spec.mechanical_config.skip_unless;
      // Prompt 152 (Ümit'in kararı): Faz 17 proje 6 aylık olunca devreye girer (Faz 11 prompt 265'ten beri ilk istekten koşar). Genç projede bugünkü atlama yolu
      // (atlama + tamamlanma olayı, tek satır) kullanılır; Faz 17'de atlanan yalnız sızma taramasıdır — akış sonu işleri
      // (gerçek uygulama doğrulaması, özet, `pipeline_end`) döngüden çıkınca bugünkü gibi koşar.
      const userAsked =
        _userRequestedAgeGatedPhase !== null &&
        _userRequestedAgeGatedPhase.phase === next &&
        _userRequestedAgeGatedPhase.iterKey === ageGateIterKey(state);
      if (userAsked) _userRequestedAgeGatedPhase = null; // bir kez tüketilir
      const ageSkip = AGE_GATED_PHASES.has(next) && !userAsked ? await projectAgeSkipFor(state.project_root, next) : null;
      const specSignal = ageSkip ? false : await shouldRunMechanical(state.project_root, skipUnless);
      const needsUiEvidence = !ageSkip && !specSignal && (skipUnless === "has_ui" || skipUnless === "has_web_target");
      const ok =
        !ageSkip &&
        mechanicalGateShouldRun({
          skipUnless,
          specSignal,
          uiBuiltByPipeline: needsUiEvidence ? await uiBuiltByPipeline(state) : false,
          projectType: state.project_type,
        });
      if (!ok) {
        log.info("orchestrator", "mechanical phase skipped (gate)", {
          phase: next,
          reason: ageSkip ? ageSkip.detail : spec.mechanical_config.skip_unless,
        });
        const skipEvent =
          spec.required_audits.find((e) => e.endsWith("-skipped")) ??
          `phase-${next}-skipped`;
        const skipText = ageSkip ?? mechanicalSkipText(next, skipUnless, state.project_type);
        // İnceleme bulgusu: eskiden Faz 11 ve 17 koşunca (sonuç ne olursa olsun) geri alma noktası temizlenirdi; yaş atlaması
        // da temizler — aksi halde önceki bir fazın noktası akış sonundan sonra kalıp sonraki işte yanlış geri almaya yol açabilir.
        if (ageSkip) disarmRollback();
        await appendAuditModule(state.project_root, {
          ts: Date.now(),
          phase: next,
          event: skipEvent,
          caller: "mycl-orchestrator",
          detail: skipText.detail,
        });
        await appendAuditModule(state.project_root, {
          ts: Date.now(),
          phase: next,
          event: `phase-${next}-complete`,
          caller: "mycl-orchestrator",
        });
        emitChatMessage("system", skipText.message);
        cur = next;
        continue;
      }
      // v15.9 SCOPED MEKANİK GATE — ilk mekanik fazda değişen kapsamı bir kez
      // hesapla (fix/development; greenfield ilk build değilse). Scope'lanabilir
      // gate'ler (lint/güvenlik) değişen dosyalara daralır; scope'lanamayan
      // sistem-gate'leri (11/12/15/17) bu hızlı koşuda atlanıp tam taramaya bırakılır.
      // YZLLM 2026-06-14 "HİÇBİR FAZ YA DA ALT SÜRECİ ATLANAMAZ": scoped-gate (değişen-dosya daraltma + sistem-faz
      // atlama) DEVRE DIŞI — her gate TÜM PROJEYİ tarar, hiçbir faz atlanmaz. Eksik-kapsam = false-green riski
      // ("sessizlik = false pozitif"). changed_scope hiç set edilmez → SCOPED_SKIP_PHASES (Faz 11/12/15/17) tetiklenmez.
      const SCOPED_GATES_DISABLED = true;
      if (SCOPED_GATES_DISABLED) {
        // Tam kapsam — persisted changed_scope'u TEMİZLE (eski scoped koşudan kalmışsa SCOPED_SKIP_PHASES tetiklenip
        // Faz 11/12'yi atlamaya devam ediyordu). Boş → hiçbir faz atlanmaz + gate'ler tüm projeyi tarar.
        if (state.changed_scope) {
          state = { ...state, changed_scope: undefined };
          runtime.state = state;
          await saveState(state);
        }
      } else if (!scopeComputed && shouldComputeScope(state)) {
        scopeComputed = true;
        try {
          // YZLLM 2026-06-12: iteration_started_at → git yoksa audit-tabanlı non-git scope (yalnız değişen dosyalar).
          const sc = await computeChangedScope(state.project_root, state.fix_checkpoint_ref, state.iteration_started_at, state); // prompt 165
          if (sc.available && sc.files.length > 0) {
            state = {
              ...state,
              changed_scope: { files: sc.files, since: sc.since, computed_at: Date.now() },
              fix_checkpoint_ref: undefined,
            };
            runtime.state = state;
            await saveState(state);
            emitChatMessage(
              "system",
              `🎯 Scoped kalite: değişen ${sc.files.length} dosya + bağımlıları taranıyor; sistem gate'leri (sadeleştirme/perf/entegrasyon/load) tam taramaya bırakıldı.`,
            );
          } else if (state.fix_checkpoint_ref) {
            state = { ...state, fix_checkpoint_ref: undefined };
            runtime.state = state;
          }
        } catch (err) {
          log.warn("orchestrator", "değişen kapsam hesaplanamadı (full mod)", err);
        }
      }
      // Scope'lanamayan sistem-gate'leri scoped-touch modunda atla (tam taramada koşar).
      if (
        state.changed_scope &&
        state.changed_scope.files.length > 0 &&
        SCOPED_SKIP_PHASES.has(next)
      ) {
        await appendAuditModule(state.project_root, {
          ts: Date.now(),
          phase: next,
          event: `phase-${next}-skipped`,
          caller: "mycl-orchestrator",
          detail: "scoped_run: tüm-sistem gate, tam taramada koşar",
        });
        await appendAuditModule(state.project_root, {
          ts: Date.now(),
          phase: next,
          event: `phase-${next}-complete`,
          caller: "mycl-orchestrator",
        });
        emitChatMessage(
          "system",
          `⏭ Faz ${next} (${phaseLabelTR(next, spec)}) bu scoped koşuda atlandı — tüm sistem taraması büyük taramada koşar.`,
        );
        cur = next;
        continue;
      }

      // v15.7 (2026-05-25): Faz 16 (E2E) için Playwright feature toggle.
      // Settings → Özellikler → "Playwright" kapalıysa fazı atla.
      if (next === 16 && runtime.config?.features.playwright_enabled === false) {
        await stampPhaseCompletion(state, 16, {
          kind: "skipped",
          reason: "playwright_disabled (Settings → Özellikler)",
        });
        emitChatMessage(
          "system",
          "⏭ Faz 16 atlandı — Playwright özelliği Settings'ten kapatılmış.",
        );
        cur = 16;
        continue;
      }

      // v15.7 (2026-05-27): Faz 16 öncesi Playwright pre-step.
      // Install + scaffold (config + smoke test) garantilenir. Pre-step
      // proceed=false dönerse mechanical runner'ı koşturmadan skip + ilerle.
      if (next === 16) {
        const pre = await ensurePlaywrightForPhase16(state);
        if (!pre.proceed) {
          await stampPhaseCompletion(state, 16, {
            kind: "skipped",
            reason: `precheck_fail reason=${pre.reason}`,
          });
          cur = 16;
          continue;
        }
        // Prompt 183/184: kurulum bildirimi değiştirdiyse önceki kesin kapılar Faz 10'dan bir kez yeniden koşar. Sınır bu döngü
        // koşusunun yerel bayrağı (geç düzeltme damgasından bağımsız): ikinci gelişte kurulum yine değiştirdiyse yalnız not, Faz 16
        // sürer — kurulum komutu kaydı yazmadan başarılı dönse de döngü olamaz.
        if ((await e2eSetupRecheck(state, pre, true, e2eSetupRechecked)) === "recheck") {
          e2eSetupRechecked = true;
          cur = 9 as PhaseId; // PHASE_TRANSITIONS[9] = 10 → Faz 10'dan Faz 16'ya kesin kapılar yeniden
          continue;
        }
      }

      const passEvent = spec.required_audits[0] ?? `phase-${next}-pass`;
      const failEvent = spec.required_audits[1];

      // Faz 17 = SIZMA TESTİ (2026-08-03 güncel): pentest artık OTOMATİK koşar (hızlı profil — yalnız
      // üç şablon ailesi × yüksek/kritik, en çok 4 adres, en çok 3 dk). Tam kapsamlı tarama 🛡️ butonunda kalır. Koşamazsa (araç yok,
      // uygulama kapalı) "phase-17-skipped" yazılır → özet "DOĞRULANMADI" der, asla "geçti" demez.
      if (next === 17) {
        const { status: pentestStatus, partial } = await runPhase17Pentest(state, cfg);
        disarmRollback();
        // `partial` (bulgu>0 veya timeout) → "soft_complete_after_fail" → verdict PARTIAL (sahte yeşil yok).
        // Bulgu varsa partial=true döner → "soft_complete_after_fail" → hüküm KISMİ (sahte yeşil yok).
        await appendAuditModule(state.project_root, {
          ts: Date.now(),
          phase: 17,
          event: "phase-17-complete",
          caller: "mycl-orchestrator",
          ...(partial ? { detail: "soft_complete_after_fail" } : {}),
        });
        // Son faz → "sonraki faz" yeşil-sinyali gelmez (sidebar mavi kalıyordu). Temiz→yeşil, değilse→error.
        emitPhaseChanged(17, 17, pentestStatus);
        cur = 17;
        continue;
      }

      // YZLLM 2026-07-03 (teker teker sor) — İNTERCEPT: bir Faz 13 finding'i fix'lendi + pipeline gate'e geri yürüdü.
      // Bulgu-kuyruğu aktif + rerun-bekliyor ise TAM güvenlik gate'ini yeniden koşma; sıradaki finding'i sor.
      // Kuyruk bitince (exhausted) düş → gate BİR kez koşar (final doğrulama). SIKI guard: yalnız next===13 +
      // awaitingRerun → kuyruksuz/normal Faz 13 yeniden-koşması DOKUNULMAZ (regresyon koruması).
      if (
        next === 13 &&
        runtime.findingQueue?.phase === 13 &&
        runtime.findingQueue.awaitingRerun &&
        runtime.findingQueue.project_root === state.project_root // GÜVENLİK: bayat/çapraz-proje kuyruk gate'i bypass etmesin
      ) {
        // Prompt 185: bütçesi aşılmış kapıya yeniden giriş yalnız ölçümdür — sıradaki bulgunun düzeltmesi (yeni model işi)
        // başlamaz. Kuyruk burada biter, gate bir kez koşar: yeşilse akış sürer, kırmızıysa aşağıdaki Faz 13 karar noktası durdurur.
        if (verifyRun && advanceDecision(runtime.findingQueue) === "asked") {
          const left = runtime.findingQueue.findings.length - runtime.findingQueue.index - 1;
          runtime.findingQueue = null;
          emitChatMessage(
            "system",
            `⏱️ Faz 13 bütçesi aşıldığı için kalan ${left} güvenlik bulgusunun düzeltmesine geçmiyorum; güvenlik kapısını bir kez ölçüyorum.`,
          );
        } else {
          const r = await advanceFindingQueue();
          if (r === "asked") return; // sonraki bulguya park — güvenlik gate'i yeniden koşulmaz
          // "exhausted" → kuyruk temizlendi → aşağı düş, gate bir kez koşsun (tüm fix'lerden sonra final doğrulama)
        }
      }

      // 2026-11-28 (prompt 30): Faz 12'nin sayfa ölçümü (perf-web) çalışan uygulamaya vurur. Sürdürmede uygulama
      // ayakta değilse "uygulama yok" demeden önce E2E hazırlığının yardımcısıyla açmayı dene (tarayıcı açmadan).
      if (next === 12) await ensureAppForRealAppStep(state, 12);
      const runner = new MechanicalRunnerBase({
        tag: `phase-${next}`,
        displayLabel: phaseLabelTR(next, spec),
        phaseId: next,
        state,
        mechanical: spec.mechanical_config,
        pass_event: passEvent,
        fail_event: failEvent,
        // v15.9: scoped-touch modunda değişen dosyalara daralt (boş → tüm-proje).
        // YZLLM 2026-06-12: "yalnız değişen dosyaları denetle" → gate'ler her zaman scoped (non-git scope dahil).
        changedScope: state.changed_scope?.files,
      });
      // YZLLM: "çalışırken ne yaptığını söylesin." Mekanik faz (lint/test/build — yavaş olabilir)
      // çalıştığı sürece sticky banner. try/finally → takılı spinner yok.
      emitPhaseRunning(phaseLabelTR(next, spec));
      let outcome;
      try {
        outcome = await runner.run();
      } finally {
        emitPhaseIdle();
      }
      log.info("orchestrator", `phase ${next} mechanical end`, {
        outcome: outcome.kind,
      });
      if (outcome.kind === "pass" || outcome.kind === "skipped") {
        // Faz GEÇTİ → iyi ilerlemeyi KİLİTLE: rollback noktasını temizle ki sonraki bir hatanın geri-alması
        // bu başarılı fazı UNDO etmesin (YZLLM: "veri kaybına yol açmayanı tercih ederim").
        disarmRollback();
        // Timeout-divert sayacını temizle: faz GERÇEKTEN geçti → gelecek bir timeout taze sayımla başlasın (her advance'te
        // değil, yalnız gerçek tamamlanışta — sonsuz-döngü emniyeti bozulmaz).
        timeoutRetried.delete(next);
        // Skipped (örn. missing command) akışı kırmaz — phase-N-complete
        // yazılır ki ardışık akış devam etsin. Runner zaten skip event'i
        // (phase-N-skipped) + sade Türkçe mesaj yazmış olur.
        await appendAuditModule(state.project_root, {
          ts: Date.now(),
          phase: next,
          event: `phase-${next}-complete`,
          caller: "mycl-orchestrator",
        });
        // pass/skip mesajını runner zaten yazdı (Türkçe). v15.8 (2026-05-30):
        // Faz 16 (E2E) geçtiyse "geçti" yeterli değil — gerçekten ne
        // doğrulandığını dürüstçe ekle (yer tutucu test / giriş yapılmadı).
        if (outcome.kind === "pass" && next === 16) {
          await emitPhase16HonestyNote(state);
        }
        cur = next;
        continue;
      }
      // Güvenlik-baseline Unit 2: Faz 13 (Güvenlik) BLOCKING — soft-complete YAZMA.
      // YZLLM kararı: güvenlik-gate-fail "TAMAMLANDI" demesin (MEDIUM dahil bloklar).
      // F1 analiz askq'ına yönlendir (Çöz / Kabul et devam / Tekrar analiz). security-fail
      // / csp-evaluator-fail / semgrep-*-fail event'lerini runner zaten yazdı → harness
      // bunları *-fail görür. Akış DURUR; "Kabul et, devam et" cevabı handleAskqAnswer'da
      // phase-13-complete (security_accepted_by_user; MyCL otomatik seçtiyse security_accepted_auto) yazıp advanceToNextPhase(13) ile
      // sürdürür (takılma yok — kullanıcı override edebilir).
      if (next === 13) {
        emitPhaseChanged(13, 13, "error");
        markPhaseRowFailed(state.project_root, 13, Date.now()); // prompt 194: faz satırı "düştü"
        // Prompt 255: onarım gerileme yarattı ve 3 dönüşte düzelmedi (onarım geri alındı) → analiz ve otomatik kabul yok, kullanıcıya sorulur.
        let sec13RegressionStopped = false;
        // YZLLM 2026-06-11 ("Faz 11/13'teydim niye Faz 8'e döndü"): Faz 13 güvenlik bulgusunu ÖNCE FAZIN İÇİNDE
        // odaklı-minimal düzelt + Faz 13'ü YENİDEN doğrula (diğer mekanik gate'ler gibi). Çözülürse Faz 8'e/codegen'e
        // HİÇ dönmez (8→9→…→13 yeniden-koşma yok). Yalnız Oto-cevap açıkken + bir kez (gateAutofixTried).
        if (
          outcome.kind === "fail" &&
          autoAnswerSuggested() &&
          !gateAutofixTried.has(13) &&
          runtime.state &&
          runtime.config
        ) {
          gateAutofixTried.add(13);
          // 2026-11-28 (prompt 38): mahkeme Faz 13'te düzeltmenin ÖNÜNDEN KALKTI. Dört sunuculu projede 8 oturumun 8'i
          // "escalate" verdi ve bu dal düzeltme DENEMEDEN kabul edip çıkıyordu — otomatik kipte doğrulanmış güvenlik
          // bulgusu yapısal olarak düzeltilemiyordu. Yanlış alarmı "düzeltip" çalışan kodu bozmaya karşı korumalar
          // (hepsi var): düzeltmeden önce yedek (snapshotBeforeAutofix, runGateAutofix içinde), kapının yeniden
          // koşması, yalnız yeni kırılmada düşen gerileme koruması, prompt 37'nin kesin ölçütleri. Düzeltme tutmazsa
          // aşağıdaki analiz yolu (bulgu kuyruğu, yakınsama kırıcı, görünür kabul) aynen.
          emitChatMessage(
            "system",
            "🔧 Faz 13 (Güvenlik) — bulguları fazın içinde düzeltiyorum + güvenliği yeniden doğruluyorum (Faz 8'e dönmeden).",
          );
          // 2026-11-28 (prompt 47; koşu 47/48): fazın kendi düzeltmesi ilerleme sağlıyorsa (kapıyı düşüren bulgu KESİN
          // azaldıysa) fazın içinde bir deneme daha; azalmadıysa ya da 3 denemeye varıldıysa bugünkü analiz yolu.
          // Koşu 48'de ilk deneme bulguyu 2'ye indirdi, ağır yol 18 dk sürdü; sonra aynı düzeltme 21 sn'de bitirdi.
          // Karar saf işlevde (securityAutofixNext); her denemede korumalar aynen (yedek, test temeli, kurulum, kapı, gerileme).
          let sec13Attempts = 0;
          let sec13Prev = countBlockingSecurityFindings(outcome.stderr);
          let sec13Resolved = false;
          // 2026-11-28 (koşu 32): düzeltmeden ÖNCE test temeli → regresyon guard yalnız YENİ kırılmada düşer. Temel İLK
          // denemeden önce BİR kez alınır: her denemede yeniden alınsaydı önceki denemenin kırdığı test temele girip gizlenirdi.
          const rgBase13 = await captureRegressionBaseline(state, 13);
          // Prompt 69: tüm denemelerin değiştirdiği dosyalar (kapı geçince uygulama güncel hâliyle yeniden başlatılır).
          const sec13Edited = new Set<string>();
          // Prompt 255: ilk onarımdan önceki yedek ve kapının o andaki hatası — onarım gerileme yaratırsa buraya geri alınır ve
          // aynı onarım bu hatayla yeniden koşar.
          let sec13FirstSnap: FixSnapshot | undefined;
          const sec13OrigErr = outcome.stderr;
          // İlk düşüşte her zaman bir deneme (bugünkü davranış); sonrakiler securityAutofixNext'e bağlı.
          for (;;) {
            const fix13 = await runGateAutofix(state, cfg, 13, phaseLabelTR(13, spec), outcome.stderr);
            sec13FirstSnap ??= fix13.snapshot;
            sec13Attempts++;
            for (const f of fixChangedFiles(fix13)) sec13Edited.add(f); // prompt 221: Edit kaydı ∪ dosya durumu
            // Düzeltme manifesti değiştirdiyse kapıdan ÖNCE kurulum (kilit dosyası + kurulu paketler eşleşsin).
            const inst13 = fix13.ran ? await installAfterFixIfNeeded(state, fixChangedFiles(fix13)) : null;
            if (inst13?.kind === "failed") {
              outcome = { ...outcome, stderr: `${outcome.stderr}\n[post-fix install failed: ${inst13.cmd} — ${inst13.reason}]` };
            }
            if (!fixHeld(fix13, inst13)) break;
            const reRunner = new MechanicalRunnerBase({
              tag: "phase-13",
              displayLabel: phaseLabelTR(13, spec),
              phaseId: 13,
              state,
              mechanical: spec.mechanical_config,
              pass_event: passEvent,
              fail_event: failEvent,
              // YZLLM 2026-06-12 "yalnız değişen dosyaları denetle" → re-verify de scoped (değişen dosyalar).
              changedScope: state.changed_scope?.files,
            });
            emitPhaseRunning(phaseLabelTR(13, spec));
            let reOutcome;
            try {
              reOutcome = await reRunner.run();
            } finally {
              emitPhaseIdle();
            }
            if (reOutcome.kind === "pass" || reOutcome.kind === "skipped") {
              sec13Resolved = true;
              break;
            }
            outcome = reOutcome; // hâlâ fail → güncel çıktı (sonraki deneme ya da analiz yolu bunu kullanır)
            const cur13 = countBlockingSecurityFindings(outcome.stderr);
            if (securityAutofixNext({ attempts: sec13Attempts, prevCount: sec13Prev, curCount: cur13 }) === "try") {
              emitChatMessage(
                "system",
                `🔁 Faz 13 düzeltmesi: kapıyı düşüren bulgu ${sec13Prev} → ${cur13} azaldı, bir deneme daha (${sec13Attempts + 1}/${SECURITY_AUTOFIX_MAX}).`,
              );
              sec13Prev = cur13;
              continue;
            }
            break;
          }
          if (sec13Resolved) {
            disarmRollback();
            await appendAuditModule(state.project_root, {
              ts: Date.now(),
              phase: 13,
              event: "phase-13-complete",
              caller: "mycl-orchestrator",
              detail: "gate_autofix_resolved",
            });
            gateFailStreak.delete(13); // gate kendi içinde çözüldü (ilerleme) → döngü sayacı sıfır.
            emitChatMessage("system", "✅ Faz 13 kendi içinde düzeltildi — güvenlik geçti (Faz 8'e dönülmedi).");
            _securityFindingsPrev = null; // yakınsama-kırıcı sıfırla (güvenlik çözüldü)
            _securityNoProgress = 0;
            // Güvenlik düzeltmesi kodu değiştirdi → testleri bozmuş olabilir; regresyon guard (YZLLM 2026-06-12).
            const rg13 = await runRegressionGuard(state, cfg, 13, rgBase13);
            // Prompt 255: gerileme → onarım geri alınır, aynı onarıma kırık testlerle en çok 3 dönüş; kırık testle Faz 14'e geçilmez.
            const mech13 = spec.mechanical_config; // kapanış içinde daraltma kaybolmasın
            const ret13 =
              rg13.ran && rg13.pass === false
                ? await gateFixRegressionReturns({
                    phase: 13,
                    label: "Faz 13 (Güvenlik) onarımı",
                    failureText: rg13.failureText ?? "",
                    restore: async () => (sec13FirstSnap ? (await restoreSnapshotWithReport(sec13FirstSnap, state.project_root).catch(() => null))?.ok === true : false),
                    retryFix: async (note) => {
                      const again = await runGateAutofix(state, cfg, 13, phaseLabelTR(13, spec), `${sec13OrigErr}${note}`);
                      for (const f of fixChangedFiles(again)) sec13Edited.add(f);
                      const instAgain = again.ran ? await installAfterFixIfNeeded(state, fixChangedFiles(again)) : null;
                      if (!fixHeld(again, instAgain)) return "not-held";
                      const re = await new MechanicalRunnerBase({
                        tag: "phase-13",
                        displayLabel: phaseLabelTR(13, spec),
                        phaseId: 13,
                        state,
                        mechanical: mech13,
                        pass_event: passEvent,
                        fail_event: failEvent,
                        changedScope: state.changed_scope?.files,
                      }).run();
                      if (re.kind === "pass" || re.kind === "skipped") return "gate-pass";
                      outcome = re;
                      return "gate-fail";
                    },
                    guard: () => runRegressionGuard(state, cfg, 13, rgBase13),
                    record: (event, detail) =>
                      appendAuditModule(state.project_root, { ts: Date.now(), phase: 13, event, caller: "mycl-orchestrator", detail }).catch(() => {}),
                  })
                : null;
            if (ret13 && ret13.kind !== "resolved") {
              if (ret13.kind === "stopped") {
                // Onarım geri alındı (kapı yine düşük): kullanıcıya sorulur — otomatik kabul ya da yeni analiz yok.
                sec13RegressionStopped = true;
                outcome = {
                  kind: "fail",
                  rescans: 0,
                  stderr: `${sec13OrigErr}\n\nregression-guard: security fix broke tests ${FIX_SUITE_MAX_RETURNS} times and was rolled back\n\n${ret13.failureText}`,
                };
              }
              // "gate-fail": yeniden onarım kapıyı geçirmedi → güncel çıktıyla aşağıdaki analiz yolu (bugünkü).
            } else {
              await restartAppAfterInPhaseFix(state, 13, [...sec13Edited], false);
              // Prompt 133: Faz 13'ün düzeltmesi ürün dosyasına dokunduysa önceki kesin kapılar yeniden koşar (bir kez).
              const late13 = await lateFixRecheck(state, 13, [...sec13Edited]);
              if (late13.kind === "recheck") {
                state = late13.state;
                cur = 9 as PhaseId;
                continue;
              }
              if (late13.kind === "none") {
                cur = 13;
                continue;
              }
              outcome = { kind: "fail", rescans: 0, stderr: late13.reason };
            }
          }
        }
        let pending: PendingErrorAnalysis | null = null;
        // YZLLM 2026-06-14: "ASLA elle düzeltme önerme; güvenliği OTOMATİK düzelt." → Oto-cevap açıkken Faz 13 İNSANA
        // ASLA devretmez; çözülemezse OTOMATİK "kabul et + devam" (LOUD rapor — sessiz değil, bulgular yutulmaz).
        // Döngü-kırıcı TEK OTORİTE: security-convergence.ts bulgu-azalması (SAF + test'li; eski _securityAutoResolveCount
        // zombi sayacı mahkeme denetimi 2026-07-11'de kaldırıldı). Oto-cevap KAPALIYSA blocking-askq (insan kabul/yeniden-analiz).
        const auto = autoAnswerSuggested();
        // ENTEGRE (foreign) opt-in "ajan eminse otomatik düzelt" (YZLLM 2026-07-09): güvenlik-fix'i foreign'de de otomatik
        // uygula — AMA yalnız YAKINSARKEN (converging = bulgular azalıyor → döngü koruması) + EMİN'ken (analyzeAndAskError
        // best-çözüm seçebiliyorsa). Değilse KULLANICIYA sor (riski otomatik KABUL ETME — accept-continue foreign'de yok).
        const autoFixSec = isAutoAnswerEnabled();
        // Prompt 64 inceleme bulgusu: sağlayıcıya ulaşılamayan tur yakınsama adımı SAYILMAZ (aşağıda geri alınır) — yoksa
        // iki bekleme turunda "bulgu azalmıyor" deyip bulguları otomatik kabul ederdi.
        const secBefore = { prevFindings: _securityFindingsPrev, noProgress: _securityNoProgress };
        const secStep = stepSecurityConvergence(
          { prevFindings: _securityFindingsPrev, noProgress: _securityNoProgress },
          sumSecurityFindings(outcome.stderr),
        );
        _securityFindingsPrev = secStep.prevFindings;
        _securityNoProgress = secStep.noProgress;
        let secMaxedOut = false;
        if (auto && !secStep.converging) {
          // Merdiven KALDIRILDI (YZLLM 2026-06-16 "merdiven kullanmıcaz"): bulgular azalmıyorsa model yükseltme YOK →
          // doğrudan otomatik terminal (kabul + devam, LOUD — bulgular yutulmaz). Yakınsama-kırıcı (security-convergence)
          // korunur → sonsuz fix döngüsü yine önlenir; yalnız "daha güçlü modelle tekrar dene" basamağı kaldırıldı.
          secMaxedOut = true;
        }
        // Prompt 146: karar noktası — Faz 13'ün kendi analiz yolu failPhase'den geçmez; bütçe aşıldıysa analiz başlamaz.
        if (await failIfPhaseBudgetExceeded(13 as PhaseId, outcome.stderr)) return;
        if (runtime.state && runtime.config && !secMaxedOut && !sec13RegressionStopped) {
          const analysis13 = await analyzeAndAskError(
            runtime.state,
            runtime.config,
            {
              phase: 13,
              message: "Faz 13 (Güvenlik) gate'i başarısız — otomatik düzeltiliyor.",
              detail: outcome.stderr,
              allowAcceptContinue: true,
              acceptContinuePhase: 13,
            },
            // autoResolve: non-foreign=auto (parite); entegre opt-in foreign=yalnız yakınsarken
            // (foreign'de emin-fix seçilirse aşağıdaki if(auto) dalı emitSecurityFixImpact ile dokunulan davranışı gösterir).
            { autoResolve: autoFixSec && (auto || secStep.converging) },
          ).catch(() => null);
          // Prompt 64: ağdan ulaşılamıyor → erişim beklemesi (kabul + devam ya da iş listesine yazma YOK).
          if (isAnalysisProviderUnreachable(analysis13)) {
            _securityFindingsPrev = secBefore.prevFindings;
            _securityNoProgress = secBefore.noProgress;
            waitForProviderNetwork(13 as PhaseId);
            return;
          }
          pending = analysis13;
        }
        // (z.ai sağlayıcı-geçiş dalı 2026-07-16'da kaldırıldı — Claude tükendiyse dürüst failPermanent.)
        // YZLLM 2026-07-03 (teker teker sor): triage >1 DISTINCT güvenlik sorunu bulduysa bulgu-kuyruğu kur.
        // analyzeAndAskError ZATEN finding[0]'ı emit etti (auto: auto_selected_solution + oto-mesaj; manuel:
        // finding[0] askq'si). Kuyruk index=0'dan başlar; finding[0]'a per-finding sig ata. Aşağıdaki dispatch
        // (auto veya kullanıcı seçimi) concrete-solution dalında awaitingRerun set eder → intercept sonraki
        // finding'e ilerletir; kuyruk bitince gate BİR kez yeniden koşar (final doğrulama). 1 finding → kuyruk yok.
        if (pending?.findings && pending.findings.length > 1) {
          const sigBase = `phase-13`;
          runtime.findingQueue = {
            phase: 13,
            project_root: state.project_root,
            findings: pending.findings,
            index: 0,
            sig_base: sigBase,
            acceptContinuePhase: 13,
            awaitingRerun: false,
            anyFixed: false,
            // Mahkeme blocker fix: bu turun yakınsama kararını kuyruğa taşı → TÜM bulgular (finding[0] değil) aynı
            // döngü/riski-kabul korumasıyla otomatik uygulanır (emitQueuedFinding → findingQueueAutoApply).
            converging: secStep.converging,
          };
          pending.sig = perFindingSig(sigBase, findingKey(pending.findings[0], 0));
          emitChatMessage(
            "system",
            `🔎 Güvenlik taraması ${pending.findings.length} ayrı sorun buldu — her birini ayrı ayrı soracağım (bu 1.'si; çözünce sonrakine geçeceğim).`,
          );
        }
        // Prompt 255 (deneme 277): hata çözümlemesi koştu ama sonucu okunamadı (`analyzeAndAskError` null: model çıktısında geçerli
        // blok yok, CLI ya da API hatası) → kapı model çıktısı okunamadığı için kendiliğinden KABUL edilmez. Görünür hata, kapı düşmüş
        // kalır, aşağıdaki kullanıcı sorusu açılır (yalnız kullanıcı cevaplar). Yakınsama kırıcının bilinçli otomatik kabulü
        // (`secMaxedOut`, bulgular azalmıyor) ayrı bir yoldur, değişmedi.
        const analysisUnreadable = securityAnalysisUnreadable({
          analysisRan: !secMaxedOut && !sec13RegressionStopped && Boolean(runtime.state && runtime.config),
          pending,
        });
        if (analysisUnreadable) {
          await appendAuditModule(state.project_root, {
            ts: Date.now(),
            phase: 13,
            event: SECURITY_AUTO_ACCEPT_REFUSED_EVENT,
            caller: "mycl-orchestrator",
            detail: "analysis-unreadable",
          }).catch(() => {});
          emitChatMessage(
            "error",
            "🔴 Faz 13: güvenlik kapısı düştü ve hata çözümlemesi okunamadı — kapı kendiliğinden kabul EDİLMİYOR, düşmüş kalıyor; nasıl ilerleneceğine sen karar ver.",
          );
        }
        // Emin-fix dalında FOREIGN'de emitSecurityFixImpact ile dokunulan davranış GÖSTERİLİR (kör değil). Non-foreign davranış
        // BİREBİR (emin-fix VEYA otomatik accept-continue).
        if (sec13RegressionStopped) {
          emitChatMessage(
            "error",
            "🔴 Faz 13: güvenlik onarımı üç dönüşte de önceden geçen testleri kırdı ve geri alındı — kapı düşmüş kalıyor, kendiliğinden kabul EDİLMİYOR; nasıl ilerleneceğine sen karar ver.",
          );
        }
        if (auto && !analysisUnreadable && !sec13RegressionStopped) {
          // ELLE DÜZELTME YOK (YZLLM 2026-06-14): otomatik fix varsa uygula; yoksa OTOMATİK "kabul et + devam" (LOUD).
          if (pending?.auto_selected_solution) {
            runtime.pendingErrorAnalysis = pending;
            // Foreign: uygulamadan ÖNCE dokunulan mevcut davranışı GÖSTER.
            if (state.origin === "foreign") await emitSecurityFixImpact(pending);
            await answerAskqAutomatically(pending.id, pending.auto_selected_solution).catch((e: unknown) =>
              log.error("orchestrator", "faz-13 auto-solve routing failed", e),
            );
          } else {
            emitChatMessage(
              "error",
              `🔴 Faz 13: güvenlik ${secMaxedOut ? "en güçlü basamakta da " : ""}otomatik çözülemedi — bulgular YUTULMADI, rapora yazıldı; pipeline OTOMATİK "kabul et + devam" ile ilerliyor (elle düzeltme İSTENMEZ).` +
                (outcome.stderr ? `\n\n${outcome.stderr.slice(0, 700)}` : ""),
            );
            const accId = pending?.id ?? `error_analysis_${randomUUID()}`;
            runtime.pendingErrorAnalysis = pending ?? {
              id: accId,
              phase: 13,
              blocking: true,
              options: [OPT_ACCEPT_CONTINUE],
              solutions_tr: [],
              acceptContinuePhase: 13,
            };
            await answerAskqAutomatically(accId, OPT_ACCEPT_CONTINUE).catch((e: unknown) =>
              log.error("orchestrator", "faz-13 auto-accept-continue failed", e),
            );
          }
          return;
        }
        // ENTEGRE opt-in (foreign, auto=false): oto-cevap açık + EMİN (analyzeAndAskError best-çözüm seçti) + YAKINSIYOR
        // → güvenlik fix'ini OTOMATİK uygula + neye dokunduğunu GÖSTER (emitSecurityFixImpact). accept-continue YOK
        // (riski otomatik kabul etmez); emin değil/yakınsamıyorsa auto_selected boş → bu dal atlanır → aşağıdaki
        // blocking-askq'ya düşer (kullanıcı KABUL/yeniden-analiz seçer). Non-foreign yukarıdaki `if (auto)` dalıyla işlendi.
        if (autoFixSec && pending?.auto_selected_solution && secStep.converging) {
          runtime.pendingErrorAnalysis = pending;
          await emitSecurityFixImpact(pending);
          await answerAskqAutomatically(pending.id, pending.auto_selected_solution).catch((e: unknown) =>
            log.error("orchestrator", "faz-13 entegre auto-solve routing failed", e),
          );
          return;
        }
        // Oto-cevap KAPALI → blocking askq (insan KABUL/yeniden-analiz seçer; "elle DÜZELT" değil).
        if (!pending) {
          const fallbackId = `error_analysis_${randomUUID()}`;
          const gateOptions = [OPT_ACCEPT_CONTINUE, OPT_REANALYZE]; // tek tanım — pending + emitAskq + protected aynı liste
          pending = {
            id: fallbackId,
            phase: 13,
            blocking: true,
            options: gateOptions,
            solutions_tr: [],
            acceptContinuePhase: 13,
          };
          emitChatMessage(
            "error",
            "🔒 Faz 13 (Güvenlik) gate'i başarısız — çözülmeden TAMAMLANDI sayılmaz. Detay yukarıda.",
          );
          emitAskq({
            id: fallbackId,
            question: "Faz 13 güvenlik gate'i başarısız. Nasıl ilerleyelim?",
            options: gateOptions,
            // Güvenlik override (Kabul et, devam et) → KULLANICI-ONLY (composer metniyle cevaplanmaz).
            protected: askqOffersAcceptOverride(gateOptions),
          });
        }
        runtime.pendingErrorAnalysis = pending;
        return;
      }
      // 2026-06-10 (YZLLM: "bitirdiğin bir faz olan Faz 8'e geri dönmen saçma; debug'dan sonra döneceği yeri yanlış
      // hesaplamış"): KÖK SORUN — gate (örn. Faz 10 lint) fail olunca düzeltme plan_kind'a göre SABİT erken faza
      // (backend→Faz 7/8) route edilip TAMAMLANMIŞ Faz 8 yeniden koşuyordu. Doğrusu: hata HANGİ fazda çıktıysa düzeltme
      // ORADA yapılıp ORASI yeniden doğrulanır — geri dönüş yok. Bu yüzden HER mekanik gate fail'inde (yalnız fix_cmd'li
      // lint değil) önce FAZIN İÇİNDE odaklı-minimal düzeltme + gate'i YENİDEN koş. Bir deneme (gateAutofixTried);
      // olmazsa investigate+solve. (Faz 13 güvenlik yukarıda kendi dalında döner — buraya düşmez.)
      // 4c: gate-loop mahkemesinin escalate hükmünü yakala → failPhase'e taşı (aynı bulguyu iki kez inceleme).
      let gateLoopEscalateRuling: FailReasonHolder["priorGateRuling"];
      if (
        outcome.kind === "fail" &&
        spec.type === "mechanical" &&
        autoAnswerSuggested() && // Oto-cevap açıkken otomatik düzelt; kapalıyken aşağıdaki failPhase askq açar
        !gateAutofixTried.has(next) &&
        phaseBudgetExceededNow() === null // prompt 146: bütçe aşıldıysa mahkeme ve düzeltme başlamaz → failPhase düşürür
      ) {
        gateAutofixTried.add(next);
        // ⚖️ MAHKEME (YZLLM 2026-06-21, "fix kararlarını da bilim adamları versin"): müfettiş gate-bulgusunu
        // BAĞLAYICI inceler — gerçek mi false-positive mi. Eski gözlem-modu DEĞİL; hüküm akışı değiştirir:
        //   suppress = tartışma sonrası orkestratör-teslim → false-positive KANITLANDI → fix UYGULANMAZ, faz geçer.
        //   escalate = kuşku/yüksek-risk → otomatik fix YOK → aşağıdaki failPhase insana götürür.
        //   proceed  = bulgu gerçek → normal autofix. Flag KAPALIYSA hep proceed = davranış değişmez (sıfır risk).
        let mahkemeAction: MahkemeAction = "proceed";
        let mahkemeGuidance: string | undefined; // B5: proceed'de müfettiş gerekçesi fix'i besler
        let mahkemeProviderUnavailable = false; // escalate müfettişe ulaşılamadığından mı (gerekçe yok)
        if (cfg.features.inspector_enabled) {
          try {
            const insp = await inspectGateFinding(cfg, {
              projectRoot: state.project_root,
              gateLabel: phaseLabelTR(next, spec),
              errors: outcome.stderr,
              impactSection: requestedChangesContextForAgent(state),
            });
            const ruling = mahkemeRuling(insp);
            // TECRÜBE-RECORD (Parça 2): bu gate-mahkemesi kararını da derse çevir.
            await recordMahkemeLesson({
              projectRoot: state.project_root,
              config: cfg,
              signature: `${phaseLabelTR(next, spec)} ${outcome.stderr.slice(0, 100)}`,
              problem: outcome.stderr,
              result: insp,
              ruling,
              ts: Date.now(),
            });
            if (ruling.convened) {
              mahkemeAction = ruling.action;
              if (ruling.action === "proceed") mahkemeGuidance = ruling.summary; // B5: gerekçe fix'e taşınır
              // 4c: escalate → mahkeme yönlendirmeli deneme tutmazsa geri alınır ve outcome özgün hâline döner → aynı bulgu failPhase'de yeniden
              // incelenmesin; hükmü mechHolder'a taşı (aşağıda). proceed'de outcome autofix'le değişir → taşınmaz.
              // Prompt 192: denetim yapılamadıysa (sağlayıcı ya da süre sınırı) bayrak ve neden de taşınır; düşerse failPhase hükümsüz
              // turu Faz 10, 11 ve 12'de kabul edip geçiyordu.
              if (ruling.action === "escalate") {
                gateLoopEscalateRuling = {
                  action: "escalate",
                  summary: ruling.summary,
                  ...(ruling.providerUnavailable ? { providerUnavailable: true } : {}),
                  ...(ruling.timedOutMs !== undefined ? { timedOutMs: ruling.timedOutMs } : {}),
                };
              }
              mahkemeProviderUnavailable = ruling.providerUnavailable === true;
              emitChatMessage("system", `⚖️ Mahkeme (${ruling.action}): ${ruling.summary}`);
            }
          } catch (e) {
            // Mahkeme hatası → güvenli varsayılan proceed (mevcut davranış korunur; mahkeme akışı BOZMAZ).
            log.warn("orchestrator", "mahkeme gate-incelemesi hata (yutuldu → proceed)", { error: String(e) });
            emitChatMessage(
              "system",
              "⚖️ Mahkeme (gate incelemesi) erişilemedi — bulgu denetlenemedi. Gate ATLANMIYOR: bulgu normal " +
                "oto-düzeltme yoluna gidiyor ve kapı yeniden koşacak.",
            );
          }
        }
        if (mahkemeAction === "suppress") {
          // False-positive KANITLANDI (iki bilim insanı kanıtla hemfikir) → çalışan kodu "düzeltme"; faz geçti say.
          disarmRollback();
          await appendAuditModule(state.project_root, {
            ts: Date.now(),
            phase: next,
            event: `phase-${next}-complete`,
            caller: "mycl-orchestrator",
            detail: "mahkeme_false_positive_suppressed",
          });
          emitChatMessage(
            "system",
            `✅ Faz ${next} — mahkeme bulguyu false-positive ilan etti (çalışan kod korundu); geçti sayıldı.`,
          );
          cur = next;
          continue;
        }
        // 2026-11-29 (prompt 49; koşu 49, alisveris-33): "escalate" otomatik kipte düzeltme DENEMEDEN kabul ediliyordu
        // (mahkeme kök nedeni ve doğru düzeltmeyi yazdığı hâlde). Artık önce mahkemenin gerekçesiyle TEK deneme
        // (fazın içi düzeltmenin tek deneme hakkının YERİNE geçer, ek hak değil); tutmazsa bugünkü yol (aşağıdaki
        // failPhase aynı hükmü yeniden kullanır → kanıt taşımayan fazda görünür kabul, kanıt taşıyanda ağır yol).
        // Karar saf işlevde (courtGateStep). proceed → normal autofix (aynen).
        // autoMode: bu blok yalnız otomatik kipte girilir; attempted: gateAutofixTried bu fazda ilk girişi garanti eder.
        const gateStep = courtGateStep({
          action: mahkemeAction,
          autoMode: true,
          attempted: false,
          providerUnavailable: mahkemeProviderUnavailable,
        });
        let fixRan = false;
        let courtFix: GateAutofixResult | null = null;
        let gateFixInstallFailed = false; // prompt 69: yeniden başlatma kararına girer
        let courtFixInstalled = false; // deneme sonrası kurulum koştu mu (geri almada bağımlılıklar yeniden eşlensin)
        const outcomeBeforeCourtFix = outcome; // geri alınınca failPhase diskteki koda uyan ÖZGÜN hatayı görsün
        let rgBase: RegressionBaseline | null = null;
        const courtGuided = gateStep === "fix-with-court-reasoning";
        if (gateStep === "fix" || courtGuided) {
          if (courtGuided) {
            emitChatMessage(
              "system",
              `⚖️ Mahkeme kuşkulu buldu; kabul etmeden önce mahkemenin gerekçesiyle Faz ${next} içinde bir düzeltme deniyorum.`,
            );
            await appendAuditModule(state.project_root, {
              ts: Date.now(),
              phase: next,
              event: "mahkeme-escalate-fix-attempt",
              caller: "mycl-orchestrator",
              detail: (gateLoopEscalateRuling?.summary ?? "").slice(0, 300),
            }).catch(() => {});
          } else {
            emitChatMessage(
              "system",
              `🔧 Faz ${next} (${phaseLabelTR(next, spec)}) — bildirilen hataları fazın içinde düzeltiyorum (bu fazın işi; debug'a kaçmadan).`,
            );
          }
          // 2026-11-28 (koşu 32): guard yalnız Faz ≥9'da koşar → temel de yalnız orada alınır (düzeltmeden ÖNCE).
          rgBase = next >= 9 ? await captureRegressionBaseline(state, next) : null;
          const fix = await runGateAutofix(
            state,
            cfg,
            next,
            phaseLabelTR(next, spec),
            outcome.stderr,
            courtGuided ? gateLoopEscalateRuling?.summary : mahkemeGuidance,
            courtGuided ? { courtEscalated: true } : {},
          );
          // Düzeltme manifesti değiştirdiyse kapıdan ÖNCE kurulum (prompt 38); düşerse düzeltme tutmamış sayılır.
          const inst = fix.ran ? await installAfterFixIfNeeded(state, fixChangedFiles(fix)) : null;
          if (inst?.kind === "failed") {
            outcome = { ...outcome, stderr: `${outcome.stderr}\n[post-fix install failed: ${inst.cmd} — ${inst.reason}]` };
          }
          fixRan = fixHeld(fix, inst);
          courtFix = fix;
          gateFixInstallFailed = inst?.kind === "failed";
          courtFixInstalled = inst?.kind === "installed" || inst?.kind === "failed";
        }
        // Mahkeme yönlendirmeli denemenin sonucu (prompt 49): görünür satır + audit. Tutmazsa değişiklikler geri alınır
        // → bugünkü kabul yolu eskisi gibi DOKUNULMAMIŞ kodla ilerler ("çalışan kod riske atılmadı" doğru kalır).
        const reportCourtFix = async (passed: boolean, reason: string): Promise<void> => {
          if (!courtGuided) return;
          let reverted = false;
          if (!passed && courtFix?.snapshot && courtFix.editedFiles.length > 0) {
            const rep = await restoreSnapshotWithReport(courtFix.snapshot, state.project_root).catch(() => null);
            reverted = rep?.ok === true;
            if (reverted) {
              // Kod denemeden önceki hâline döndü → failPhase'e giden hata da özgün kapı hatası olsun (4c yeniden
              // kullanımı "outcome değişmedi" varsayar; deneme sonrası çıktı artık diskteki koda ait değil).
              outcome = outcomeBeforeCourtFix;
              // Deneme manifesti değiştirip kurulum koştuysa yedek bağımlılık klasörünü geri getirmez → geri dönen
              // manifestle yeniden kur (düşerse görünür not; bugünkü yol yine de sürer).
              if (courtFixInstalled) {
                const reinst = await installAfterFixIfNeeded(state, fixChangedFiles(courtFix));
                if (reinst?.kind === "failed") {
                  emitChatMessage(
                    "system",
                    `⚠️ Geri alınan manifestle yeniden kurulum düştü (${reinst.cmd}) — bağımlılıklar eski hâline dönmemiş olabilir.`,
                  );
                }
              }
            }
          }
          await appendAuditModule(state.project_root, {
            ts: Date.now(),
            phase: next,
            event: "mahkeme-escalate-fix-result",
            caller: "mycl-orchestrator",
            detail: `${passed ? "pass" : "fail"} reason=${reason}${passed ? "" : ` reverted=${reverted}`}`,
          }).catch(() => {});
          emitChatMessage(
            "system",
            passed
              ? `✅ Mahkemenin gerekçesiyle yapılan düzeltme tuttu — Faz ${next} kapısı geçti.`
              : `⚖️ Mahkemenin gerekçesiyle yapılan düzeltme tutmadı (${reason})` +
                  (reverted
                    ? "; değişiklikler geri alındı, bugünkü yola dönülüyor."
                    : courtFix?.oldTestRefused?.length
                      ? courtFix.oldTestRestored
                        ? "; düzeltme bu istekten önce var olan testin beklentisini değiştirdiği için reddedildi ve geri alındı, bugünkü yola dönülüyor."
                        : "; düzeltme eski testin beklentisini değiştirdiği için reddedildi ama değişiklik GERİ ALINAMADI, bugünkü yola dönülüyor."
                    : courtFix?.suppressionRefused?.length
                      ? courtFix.suppressionRestored
                        ? "; düzeltme kuralı susturduğu için reddedildi ve geri alındı, bugünkü yola dönülüyor."
                        : "; düzeltme kuralı susturduğu için reddedildi ama değişiklik GERİ ALINAMADI, bugünkü yola dönülüyor."
                    : courtFix?.configRefused?.length
                      ? courtFix.configRestored
                        ? "; düzeltme ölçü ayarını gevşettiği için reddedildi ve geri alındı, bugünkü yola dönülüyor."
                        : "; düzeltme ölçü ayarını gevşettiği için reddedildi ama değişiklik GERİ ALINAMADI, bugünkü yola dönülüyor."
                    : courtFix?.loosened?.length
                      ? courtFix.loosenedRestored
                        ? "; düzeltme test düzeneğini gevşettiği için reddedildi ve geri alındı, bugünkü yola dönülüyor."
                        : "; düzeltme test düzeneğini gevşettiği için reddedildi ama değişiklik GERİ ALINAMADI, bugünkü yola dönülüyor."
                      : courtFix?.editedFiles.length
                      ? "; değişiklikler geri ALINAMADI (yedek yok ya da geri yükleme düştü), bugünkü yola dönülüyor."
                      : "; düzeltme dosya değiştirmedi, bugünkü yola dönülüyor."),
          );
        };
        if (fixRan) {
          // Gate'i YENİDEN koş — gerçekten geçti mi DOĞRULA (autofix "geçti" demez).
          const reRunner = new MechanicalRunnerBase({
            tag: `phase-${next}`,
            displayLabel: phaseLabelTR(next, spec),
            phaseId: next,
            state,
            mechanical: spec.mechanical_config,
            pass_event: passEvent,
            fail_event: failEvent,
            changedScope: state.changed_scope?.files,
          });
          emitPhaseRunning(phaseLabelTR(next, spec));
          let reOutcome;
          try {
            reOutcome = await reRunner.run();
          } finally {
            emitPhaseIdle();
          }
          if (reOutcome.kind === "pass" || reOutcome.kind === "skipped") {
            disarmRollback(); // geçti → iyi düzeltmeyi kilitle (sonra geri-alınmasın)
            await appendAuditModule(state.project_root, {
              ts: Date.now(),
              phase: next,
              event: `phase-${next}-complete`,
              caller: "mycl-orchestrator",
              detail: "gate_autofix_resolved",
            });
            gateFailStreak.delete(next); // gate kendi içinde çözüldü (ilerleme) → döngü sayacı sıfır.
            emitChatMessage("system", `✅ Faz ${next} kendi içinde düzeltildi — geçti.`);
            // YZLLM 2026-06-12: Faz 8 SONRASI (≥9) bir gate düzeltmesi kodu değiştirdi → testleri bozmuş olabilir.
            // Regresyon guard: tüm testleri yeniden koş; kırmızıysa bu faz fail'e döner (sessiz bozulma engellenir).
            if (next >= 9) {
              const rg = await runRegressionGuard(state, cfg, next, rgBase);
              // Prompt 255 (deneme 277): onarım önceden geçen testleri kırdı → onarım geri alınır, aynı onarıma kırık testlerin
              // çıktısıyla en çok 3 dönüş, sonra sorulur; kırık testle sonraki faza geçilmez.
              const firstSnap = courtFix?.snapshot;
              const origErr = outcomeBeforeCourtFix.stderr;
              const mechGate = spec.mechanical_config; // kapanış içinde daraltma kaybolmasın
              const ret =
                rg.ran && rg.pass === false
                  ? await gateFixRegressionReturns({
                      phase: next,
                      label: `Faz ${next} (${phaseLabelTR(next, spec)}) onarımı`,
                      failureText: rg.failureText ?? "",
                      restore: async () => (firstSnap ? (await restoreSnapshotWithReport(firstSnap, state.project_root).catch(() => null))?.ok === true : false),
                      retryFix: async (note) => {
                        const again = await runGateAutofix(state, cfg, next, phaseLabelTR(next, spec), `${origErr}${note}`);
                        const instAgain = again.ran ? await installAfterFixIfNeeded(state, fixChangedFiles(again)) : null;
                        if (!fixHeld(again, instAgain)) return "not-held";
                        courtFix = again;
                        gateFixInstallFailed = instAgain?.kind === "failed";
                        const re = await new MechanicalRunnerBase({
                          tag: `phase-${next}`,
                          displayLabel: phaseLabelTR(next, spec),
                          phaseId: next,
                          state,
                          mechanical: mechGate,
                          pass_event: passEvent,
                          fail_event: failEvent,
                          changedScope: state.changed_scope?.files,
                        }).run();
                        if (re.kind === "pass" || re.kind === "skipped") return "gate-pass";
                        outcome = re;
                        return "gate-fail";
                      },
                      guard: () => runRegressionGuard(state, cfg, next, rgBase),
                      record: (event, detail) =>
                        appendAuditModule(state.project_root, { ts: Date.now(), phase: next, event, caller: "mycl-orchestrator", detail }).catch(() => {}),
                      ask: askConsentChoice,
                    })
                  : null;
              if (ret?.kind === "stopped") {
                await failPhase(next, {
                  lastFailReason:
                    `Faz ${next} onarımı önceden geçen testleri kırdı; ${FIX_SUITE_MAX_RETURNS} geri dönüşte düzelmedi, onarım ` +
                    `${ret.restored ? "geri alındı" : "GERİ ALINAMADI"} ve kapı düşük kaldı.\n\n${ret.failureText.slice(0, 800)}`,
                  lastFailEscalatable: false,
                });
                return;
              }
              if (ret?.kind === "gate-fail") {
                // Yeniden onarım kapıyı geçirmedi → güncel çıktıyla aşağıdaki investigate+solve (bugünkü hata yolu).
                await reportCourtFix(false, "gerileme sonrası yeniden onarım kapıyı geçirmedi");
              } else {
                await reportCourtFix(true, "gate-pass");
                await restartAppAfterInPhaseFix(state, next, courtFix ? fixChangedFiles(courtFix) : [], gateFixInstallFailed);
                // Prompt 133: geç düzeltme ürün dosyasına dokunduysa önceki kesin kapılar yeniden koşar (bir kez).
                const late = await lateFixRecheck(state, next, courtFix ? fixChangedFiles(courtFix) : []);
                if (late.kind === "recheck") {
                  state = late.state;
                  cur = 9 as PhaseId; // PHASE_TRANSITIONS[9] = 10 → Faz 10'dan bu faza kesin kapılar yeniden
                  continue;
                }
                if (late.kind === "none") {
                  cur = next;
                  continue;
                }
                // refuse → kapı içi kabul yok; aşağıdaki normal hata yolu (failPhase → analiz → düzeltme dönüşü).
                outcome = { kind: "fail", rescans: 0, stderr: late.reason };
                // İnceleme bulgusu: mahkeme yönlendirmeli düzeltmede eski "escalate" hükmü ÖZGÜN bulguya aitti (düzeltme onu
                // çözdü); failPhase onu yeniden kullanırsa (4c) Faz 11/12'de kabul edip ilerler ve önceki kapılar yeniden
                // koşmaz. Hüküm düşer → failPhase reddetme nedenini taze inceler.
                gateLoopEscalateRuling = undefined;
              }
            } else {
              await reportCourtFix(true, "gate-pass");
              await restartAppAfterInPhaseFix(state, next, courtFix ? fixChangedFiles(courtFix) : [], gateFixInstallFailed);
              cur = next;
              continue;
            }
          } else {
            // Hâlâ fail → güncel çıktıyla aşağıdaki investigate+solve'a düş.
            outcome = reOutcome;
            await reportCourtFix(false, "kapı yeniden koşuldu, hâlâ kalıyor");
          }
        } else if (courtGuided) {
          await reportCourtFix(false, courtFix?.ran ? "kurulum düştü" : "düzeltme ajanı tamamlanmadı");
        }
      }
      // Gerçek mekanik fail → güvenlik (Faz 13) gibi investigate+solve akışına gider: failPhase → gerçek stderr ile
      // analiz → en iyi çözümü otomatik uygula. Döngü-kıran (aynı hata 2× → kullanıcıya sor; non-blocking'de
      // "kuyruğa al, devam et" seçeneği var → takılma yok). MyCL'in KENDİ bozuk aracı zaten yukarıda skip edildi.
      const mechHolder: FailReasonHolder = {
        lastFailReason:
          `Faz ${next} (${phaseLabelTR(next, spec)}) başarısız.` +
          (outcome.stderr ? `\n\nThe actual error output (diagnose THIS):\n${outcome.stderr.slice(0, 1500)}` : ""),
        // 4c: gate-loop escalate hükmü varsa (outcome özgün; mahkeme denemesi tutmadıysa geri alınıp özgüne döndü) → failPhase reuse etsin, aynı bulguyu yeniden
        // Sonnet müfettişe göndermesin. Yoksa (proceed→reOutcome / inceleme koşmadı) failPhase normal inceler.
        ...(gateLoopEscalateRuling ? { priorGateRuling: gateLoopEscalateRuling } : {}),
      };
      await failPhase(next, mechHolder);
      return;
    }

    // Bilinmeyen tip — henüz controller yok.
    emitChatMessage(
      "system",
      `Faz ${next} henüz uygulanmadı — akış burada duruyor.`,
    );
    return;
  }
}

/**
 * Tüm 17 fazın özet bilgisini UI'a yollar — Aşamalar sayfası için.
 * Her giriş: id, type, name_tr, name_en, has_controller, required_audits,
 * config (askq/production/mechanical).
 */
/** Tam-pipeline (1..17) token+süre öngörüsünü cost.jsonl geçmişinden hesapla + frontend'e yolla.
 * Faz 0 (debug) pipeline-dışı. Cost değişiminde (faz-sonu + load_costs) çağrılır. Best-effort (fail → sessiz geç,
 * öngörü kritik değil). Naif avg×17 yerine per-faz medyan + eksik-faz genel-medyan (cost-forecast.ts). */
/**
 * Etkin faz maliyet kovasını kayda yazar ve temizler (kova yoksa ya da süzgeç yazmıyorsa yalnız temizler). Prompt 208: yeni kova
 * açan her yer (`beginPhaseCost`) ondan ÖNCE bunu çağırır — eskiden yalnız ana döngü başı yazıyordu; Faz 0 kendi kovasını açınca
 * düşen fazın kovası ezilir, süresi ve jetonu (mahkeme ve hata analizi dahil) hiçbir kayda girmezdi.
 */
async function flushActivePhaseCost(projectRoot: string): Promise<void> {
  // v15.8 (2026-05-31): Önceki fazın token kovasını yaz (LLM turn'ü olduysa).
  // Faz başlangıcında beginPhaseCost set edildi; burada flush + cost.jsonl.
  // YZLLM 2026-06-20 (canlı bulgu: "Token çizelgesinde Faz 9 sonrası yok"): MEKANİK fazlar (10-17)
  // claude-token ÜRETMEZ ama GERÇEK SÜRE alır (gate'ler/Sızma Testi) → kullanıcı tüm pipeline'ı görmeli.
  // LLM fazları (≤9): token varsa yaz. Mekanik fazlar (≥10): süreleriyle HER ZAMAN yaz (0-token olsa bile).
  const prevCost = takePhaseCost();
  if (prevCost && (prevCost.turns > 0 || prevCost.input_tokens > 0 || prevCost.phase >= 10)) {
    // F1: birincil model = en çok token üreten (model_usage'tan); yalnız TANIMLI
    // alanları kopyala (USD yoksa undefined → panel token-only; uydurma $ yok).
    const mu = prevCost.model_usage;
    const primaryModel = mu
      ? Object.entries(mu).sort(
          (a, b) =>
            b[1].input_tokens + b[1].output_tokens - (a[1].input_tokens + a[1].output_tokens),
        )[0]?.[0]
      : undefined;
    const costRec: CostRecord = {
      ts: Date.now(),
      phase: prevCost.phase as PhaseId,
      iteration: prevCost.iteration,
      // Faz süresi (ms): kova başlangıcından şimdiye, ANCAK faz-içi askq-bekleme
      // (kullanıcının soruya cevap verme süresi — MyCL çalışması değil) düşülür
      // (YZLLM 2026-06-17 token çizelgesi). Math.max(0, …): negatif olmasın (defansif).
      ...(prevCost.started_at
        ? { duration_ms: Math.max(0, Date.now() - prevCost.started_at - prevCost.askqWaitMs) }
        : {}),
      turns: prevCost.turns,
      input_tokens: prevCost.input_tokens,
      output_tokens: prevCost.output_tokens,
      cache_read_input_tokens: prevCost.cache_read_input_tokens,
      cache_creation_input_tokens: prevCost.cache_creation_input_tokens,
      ...(prevCost.total_cost_usd !== undefined
        ? { total_cost_usd: prevCost.total_cost_usd }
        : {}),
      ...(primaryModel ? { model: primaryModel } : {}),
      ...(mu ? { model_usage: mu } : {}),
    };
    await appendCost(projectRoot, costRec).catch((err) =>
      log.warn("orchestrator", "cost write failed (non-blocking)", err),
    );
    // Token-timeline: faz cost'unu frontend'e CANLI yolla (realtime timeline paneli).
    emit("cost_phase", costRec);
    // Öngörüyü güncelle (yeni faz verisi geldi → tam-pipeline tahmini tazelensin).
    void emitCostForecast(projectRoot);
  }
}

async function emitCostForecast(projectRoot: string): Promise<void> {
  try {
    const costs = await readCosts(projectRoot);
    const pipelineIds = Array.from({ length: 17 }, (_, i) => i + 1); // 1..17 (Faz 0 hariç)
    emit("cost_forecast", { forecast: predictPipelineCost(costs, pipelineIds) });
  } catch (e) {
    log.warn("orchestrator", "cost forecast emit failed (non-blocking)", e);
  }
}

function handleListPhases(): void {
  const phases: Array<Record<string, unknown>> = [];
  // v15.3 pipeline 17 faza indirildi (Faz 5/19/20 silindi, 6-18 → 5-17 renumber).
  // Loop 1..17; Faz 0 (Debug Triage) standalone — sidebar'da gösterilmez.
  for (let n = 1 as 1 | 2; n <= 17; n++) {
    const id = n as PhaseId;
    const spec = PHASE_SPECS[id];
    phases.push({
      id,
      type: spec?.type ?? "unknown",
      name_tr: t(`phase.${id}.name`, "tr"),
      name_en: t(`phase.${id}.name`, "en"),
      has_controller: spec !== undefined,
      model_role: spec?.model_role ?? null,
      allowed_tools: spec?.allowed_tools ?? null,
      denied_paths: spec?.denied_paths ?? null,
      required_audits: spec?.required_audits ?? [],
      askq_config: spec?.askq_config ?? null,
      production_config: spec?.production_config ?? null,
      mechanical_config: spec?.mechanical_config ?? null,
      next_phase: PHASE_TRANSITIONS[id],
    });
  }
  emit("phases_list", { phases });
  syncNeededPhases(); // boot/resume: mevcut kapsam varsa PhaseSidebar baştan doğru vurgulasın
  log.info("orchestrator", "phases listed", { count: phases.length });
}

/**
 * Güvenlik/pentest bulgularını İŞ KUYRUĞUNA "sistem işi" olarak yazar (YZLLM 2026-06-19): her bulgu
 * (templateId'ye göre TEKİLLEŞTİRİLMİŞ → per-URL sel yok) `source="security"` + `from_phase=3` ile
 * eklenir → auto-drain her birini Faz 3'ten yeni iterasyon başlatıp sona kadar götürür (öncelik:
 * kritik→düşük). Bulgu yoksa no-op. Döndürür: eklenen iş sayısı.
 */
async function enqueueSecurityFindings(
  projectRoot: string,
  summary: DastSummary | undefined,
  origin: string,
): Promise<number> {
  if (!summary || summary.findings.length === 0) return 0;
  const unique = dedupeFindingsByTemplate(summary.findings);
  // 2026-07-30: dedupeFindingsByTemplate yalnız BU taramanın içinde tekilleştiriyordu → aynı zafiyet her
  // taramada yeni iş açıyordu. Artık kuyruğa karşı da tekilleştirilir (açık iş varsa tazelenir).
  let created = 0;
  for (const f of unique) {
    const dec = await enqueueSystemFixTask(projectRoot, findingToTaskText(f), "security", {
      kind: "security-finding",
      subject: f.templateId,
      // Öncelik şiddetten (kritik → önce) — eski davranış AYNEN korunuyor.
      priority: severityToPriority(f.severity),
    });
    if (!dec || dec.action === "create") created++;
  }
  await emitQueueChangedFor(projectRoot);
  const more = summary.total > summary.findings.length ? ` (nuclei toplam ${summary.total} bulgu raporladı; örneklem tekilleştirildi)` : "";
  if (created === 0) {
    emitChatMessage(
      "system",
      `🛡️ ${origin}: ${unique.length} bulgu — hepsi zaten iş kuyruğunda (yeni iş açılmadı, mevcut işler tazelendi).`,
    );
    return 0;
  }
  emitChatMessage(
    "system",
    `🛡️ ${origin}: ${created} benzersiz güvenlik bulgusu iş kuyruğuna **sistem işi** olarak eklendi${more} — ` +
      `her biri Faz 3'ten yeni bir iterasyon başlatıp sona kadar gidecek (öncelik kritik→düşük). ` +
      `Otomatik işlenir; durdurmak istersen **Duraklat**.`,
  );
  await kickWorkQueue();
  return unique.length;
}

/**
 * Coarse güvenlik fix-işi kuyruğa (bağımlılık-audit / SAST gibi exit-kodlu, per-bulgu detayı
 * olmayan taramalar için). DAST'ın per-bulgu enqueue'sinden farklı: tek "şu sınıfı gider" işi.
 */
async function enqueueSecurityFixTask(
  projectRoot: string,
  text: string,
  subject: string,
): Promise<void> {
  await enqueueSystemFixTask(projectRoot, text, "security", { kind: "security-class", subject });
}

/**
 * Sistem kaynaklı coarse fix-işi kuyruğa (güvenlik / Full Test / bakım turu ortak makinesi,
 * 2026-07-16). Kaynak rozeti panelde görünür; iş Faz 3'ten normal pipeline iterasyonu olur.
 */
async function enqueueSystemFixTask(
  projectRoot: string,
  text: string,
  source: "security" | "full-test" | "maintenance" | "verify-gap",
  /** TEKRAR ANAHTARI (2026-07-30): aynı bulgu ikinci kez iş açmasın. Verilmezse eski davranış (hep açar) —
   *  ama tüm çağıranlar verir; parametre opsiyonel kalması yalnız geriye uyum içindir. */
  dedup?: { kind: SystemTaskKind; subject: string; includeDone?: boolean; priority?: number },
): Promise<DedupAction | null> {
  let decision: DedupAction | null = null;
  if (dedup) {
    const key = systemTaskKey({ source, kind: dedup.kind, subject: dedup.subject });
    const existing = await readTasks(projectRoot).catch(() => []);
    decision = decideSystemTask({
      key,
      text,
      existing,
      includeDone: dedup.includeDone,
      maxRetries: MAX_TASK_AUTO_RETRIES,
    });
    if (decision.action === "refresh") {
      // YENİ İŞ AÇMA: aynı bulgu için ikinci kayıt kuyruğu şişirir (canlı cave: aynı iş 4 kez).
      // Bunun yerine mevcut işi TAZE kanıtla güncelle; deneme hakkı dolmuşsa canlandır (bulgu hâlâ gerçek).
      const refreshId = decision.taskId;
      const cur = existing.find((t) => t.id === refreshId);
      const seen = (cur?.seen_count ?? 1) + 1;
      await patchTask(projectRoot, decision.taskId, {
        seen_count: seen,
        last_fail: `yeniden tespit edildi (${seen}. kez): ${text.slice(0, 160)}`,
        ...(decision.revive ? { attempts: 0 } : {}),
        // Mahkeme düzeltmesi: bulgu şiddeti arttıysa (ör. orta → kritik) öncelik de yükselsin —
        // eskiden yalnız ilk tespitteki öncelik kalıyordu.
        ...(dedup.priority !== undefined && dedup.priority < (cur?.priority ?? Number.POSITIVE_INFINITY)
          ? { priority: dedup.priority }
          : {}),
      });
      await emitQueueChangedFor(projectRoot);
      if (decision.revive) {
        emitChatMessage(
          "system",
          `🔁 Bu bulgu hâlâ duruyor (${seen}. tespit) — kuyruktaki iş yeniden denenebilir yapıldı: ${text.slice(0, 120)}`,
        );
        await kickWorkQueue();
      }
      return decision;
    }
    if (decision.action === "skip") {
      // done (yalnız includeDone) → zaten kapatılmış; dropped → kullanıcı iptal etmiş, sessizce diriltme yok.
      if (decision.why === "cancelled") {
        emitChatMessage(
          "system",
          `ℹ️ Aynı bulgu yeniden çıktı ama bu işi daha önce iptal etmiştin — yeniden açmıyorum: ${text.slice(0, 120)}`,
        );
      }
      return decision;
    }
  }
  const task: TaskQueueItem = {
    id: randomUUID(),
    ts: Date.now(),
    text,
    priority: dedup?.priority ?? 2, // sistem bulgusu → yüksek öncelik (DAST: bulgu şiddetinden)
    status: "pending",
    source,
    from_phase: 3,
    ...(decision ? { dedup_key: decision.key, seen_count: 1 } : {}),
  };
  await appendTask(projectRoot, task);
  await emitQueueChangedFor(projectRoot);
  await kickWorkQueue();
  return decision;
}


/**
 * Prompt 69 (koşu 59): Faz 9 sonrasındaki faz içi düzeltme dosya değiştirip kapı geçtiyse, sonraki faza geçmeden MyCL'in
 * başlattığı uygulamayı güncel hâliyle yeniden başlat (karar saf `restartAfterFixStep`'te). Yeni bir kapı DEĞİL: başlatma
 * düşerse görünür yazılır, akış sürer (sonraki gerçek uygulama doğrulaması hükmü verir). Sonuç denetim kaydına bir satır
 * (`app-restart-after-fix`; `-fail` soneki bilerek yok — faz kapısının sonucu değil).
 */
/**
 * Prompt 133: geç (Faz 11+) kapı içi düzeltme geçti ve gerileme koruması yeşil → ürün dosyasına dokunduysa önceki kesin
 * kapılar yeniden koşsun (yinelemede bir kez; ikincisinde kapı içi kabul yok, normal hata yolu). Karar saf
 * `lateFixRecheckStep`'te; burada görünür satır, denetim olayı ve yineleme damgası. Döner: "none" (bugünkü gibi ilerle),
 * "recheck" (çağıran Faz 10'dan sürer), ya da "refuse" + çağıranın düşüş nedenine koyacağı metin.
 */
async function lateFixRecheck(
  state: State,
  phase: PhaseId,
  editedFiles: readonly string[],
): Promise<{ kind: "none" } | { kind: "recheck"; state: State } | { kind: "refuse"; reason: string }> {
  const iter = state.iteration_started_at;
  const step = lateFixRecheckStep({
    phase,
    projectRoot: state.project_root,
    editedFiles,
    alreadyRechecked: iter !== undefined && state.late_fix_recheck_iter === iter,
  });
  if (step.kind === "none") return step;
  const files = step.productFiles.slice(0, 5).join(", ") + (step.productFiles.length > 5 ? ` (+${step.productFiles.length - 5})` : "");
  if (step.kind === "recheck") {
    const next: State = { ...state, late_fix_recheck_iter: iter, updated_at: Date.now() };
    runtime.state = next;
    await saveState(next);
    await appendAuditModule(state.project_root, {
      ts: Date.now(),
      phase,
      event: "late-fix-recheck",
      caller: "mycl-orchestrator",
      detail: `phase=${phase} files=${step.productFiles.join(",").slice(0, 300)}`,
    }).catch(() => {});
    emitChatMessage("system", `🔁 Faz ${phase}'in düzeltmesi ürün dosyasına dokundu (${files}) — önceki kesin kapılar Faz 10'dan yeniden koşuyor.`);
    return { kind: "recheck", state: next };
  }
  await appendAuditModule(state.project_root, {
    ts: Date.now(),
    phase,
    event: "late-fix-recheck-refused",
    caller: "mycl-orchestrator",
    detail: `phase=${phase} files=${step.productFiles.join(",").slice(0, 300)}`,
  }).catch(() => {});
  emitChatMessage(
    "system",
    `⚠️ Faz ${phase}'in düzeltmesi yine ürün dosyasına dokundu (${files}); bu yinelemede kapılar zaten bir kez yeniden koşturuldu — düzeltme kapı içinde kabul edilmiyor, normal hata yoluna geçiyorum.`,
  );
  return {
    kind: "refuse",
    reason:
      `late in-phase fix touched product files again after the one allowed re-check of earlier gates (${files}); ` +
      "not accepted in-phase — earlier gates must re-verify through the normal fix path",
  };
}

async function restartAppAfterInPhaseFix(
  state: State,
  phase: PhaseId,
  editedFiles: readonly string[],
  installFailed: boolean,
): Promise<void> {
  const step = restartAfterFixStep({
    phase,
    editedFiles,
    installFailed,
    managedAppAlive: state.dev_server_pid !== undefined && isProcessAliveSync(state.dev_server_pid),
  });
  if (step !== "restart" || !runtime.config) return;
  emitChatMessage("system", "🔄 Düzeltme dosyaları değiştirdi — uygulamayı güncel hâliyle yeniden başlatıyorum.");
  const r = await restartManagedAppAfterFix(state, runtime.config, `Faz ${phase}`);
  // Süreç kimliği kalıcı duruma yazılsın: yeni iterasyon / kapanış onu durdurabilsin (yetim süreç yok).
  if (runtime.state) {
    if (runtime.state !== state) runtime.state = { ...runtime.state, dev_server_pid: state.dev_server_pid };
    await saveState(runtime.state).catch((e: unknown) => log.warn("orchestrator", "dev server pid yazılamadı", e));
  }
  const reason = r.ok ? "" : (r.firstError ?? r.failReason ?? r.reason ?? "uygulama başlatılamadı").replace(/\s+/g, " ").slice(0, 200);
  await appendAuditModule(state.project_root, {
    ts: Date.now(),
    phase,
    event: "app-restart-after-fix",
    caller: "mycl-orchestrator",
    detail:
      (r.ok ? `restarted port=${r.port ?? "?"} files=${editedFiles.length}` : `not restarted: ${reason}`) +
      ` old_remaining=${r.remainingOld ?? "unknown"}`,
  }).catch(() => {});
  if (!r.ok) {
    emitChatMessage(
      "system",
      `⚠️ Faz ${phase}: düzeltmeden sonra uygulama yeniden başlatılamadı (${reason}) — akış sürüyor; sonraki gerçek uygulama doğrulaması hükmü verecek.`,
    );
  }
}

/**
 * Çalışan uygulama gereken adım (Faz 12 sayfa ölçümü, Faz 17 sızma testi) için uygulamayı aç (prompt 30).
 * Arayüzü boru hattının kurduğu projede ya da (prompt 92) boru hattının HTTP sunan (web/api) projesinde; değilse null
 * (yabancı proje, CLI, kitaplık…). E2E hazırlığıyla AYNI yardımcı
 * (`ensureDevServerForReview`, tarayıcı açmadan): ayaktaysa dokunmaz, değilse başlatır. Sonuç denetim kaydına yazılır
 * (`app-open-ready` / `app-open-unavailable`; `-fail` soneki bilerek yok — faz kapısının sonucu değil). Açılamazsa
 * neden görünür yazılır ve hüküm bunu sayar (`harness-verdict` realAppSkipped).
 */
async function ensureAppForRealAppStep(
  state: State,
  phase: PhaseId,
): Promise<{ ok: true } | { ok: false; reason: string } | null> {
  // Prompt 92: arayüzü boru hattı kurduysa ya da proje boru hattının ve HTTP sunan türdeyse (API) — karar saf
  // `realAppStepEligible`'da (yabancı projede açılmaz). Açılamazsa bugünkü yol: `app-open-unavailable` + neden.
  if (
    !runtime.config ||
    !realAppStepEligible({
      uiBuiltByPipeline: await uiBuiltByPipeline(state),
      origin: state.origin,
      projectType: state.project_type,
    })
  ) {
    return null;
  }
  const dev = await ensureDevServerForReview(state, runtime.config, { openBrowser: false, phaseLabel: `Faz ${phase}` });
  // Sayfa ölçümü (perf-web) sabit bir port listesi dener; açılan portu MyCL'in kendi kaydına yaz ki önce o denensin
  // (Django 8000, Flask 5000… listede yok — inceleme bulgusu). Stack'e bağlı değil.
  if (dev.ok && typeof dev.port === "number") {
    await import("node:fs/promises").then((m) => m.writeFile(pathJoin(state.project_root, ".mycl", "app-port"), `${dev.port}\n`, "utf-8")).catch((e: unknown) =>
      log.warn("orchestrator", "app-port yazılamadı", e),
    );
  }
  // Başlatılan sürecin kimliği kalıcı duruma da yazılsın: yeni iterasyon / kapanış onu durdurabilsin (yetim süreç yok).
  if (dev.ok && !dev.alreadyAlive && state.dev_server_pid !== undefined && runtime.state) {
    if (runtime.state !== state) runtime.state = { ...runtime.state, dev_server_pid: state.dev_server_pid };
    await saveState(runtime.state).catch((e: unknown) => log.warn("orchestrator", "dev server pid yazılamadı", e));
  }
  // Asıl hata satırı önce (firstError: salientInstallError / ilk hata satırı); failReason düzeltme ajanına yazılmış uzun
  // kalıp metinle başlıyor, 200 karakterde asıl nedeni göstermiyordu (inceleme bulgusu).
  const reason = dev.ok ? "" : (dev.firstError ?? dev.failReason ?? "uygulama başlatılamadı").replace(/\s+/g, " ").slice(0, 200);
  await appendAuditModule(state.project_root, {
    ts: Date.now(),
    phase,
    event: dev.ok ? "app-open-ready" : "app-open-unavailable",
    caller: "mycl-orchestrator",
    detail: dev.ok ? (dev.alreadyAlive ? "already_alive" : `started port=${dev.port ?? "?"}`) : reason,
  }).catch(() => {});
  if (!dev.ok) {
    // Faz 17'de neden sızma testi atlama iletisinde zaten yazılır (decidePhase17) — aynı şeyi iki kez söyleme.
    if (phase !== 17) {
      emitChatMessage(
        "system",
        `⚠️ Faz ${phase} için uygulama açılamadı (${reason}) — çalışan uygulama gereken ölçüm bu boyutta DOĞRULANMADI.`,
      );
    }
    return { ok: false, reason };
  }
  return { ok: true };
}

/**
 * Faz 17 (YZLLM 2026-06-19 → 2026-06-22): otomatik sızma testi KALDIRILDI — bu fonksiyon pentest
 * KOŞMAZ, yalnız no-op bilgi mesajı basıp "complete" döner. Gerçek DAST (katana+nuclei, canlı dev
 * server + AKTİF tarama) artık YALNIZ 🛡️ Güvenlik Taraması butonuyla MANUEL çalışır
 * (handleRunDastRequest) — makine yükünü kullanıcı kontrol eder.
 */
async function runPhase17Pentest(
  state: State,
  _config: MyclConfig,
): Promise<{ status: PhaseStatus; partial: boolean }> {
  // YZLLM kararı 2026-08-03 (urun amaci: "hicbir katmanda guvenlik acigi olmasin"): sizma testi OTOMATIK
  // kosar — ama HIZLI profille. 2026-06-22'de makine yuku nedeniyle kaldirilmisti; geriye kosulsuz
  // "phase-17-complete" yazan bir kabuk kalmisti ve dogrulama ozeti bunu "gecti" gosteriyordu (HICBIR tarama
  // yapilmadan sahte yesil). Artik: kosar; kosamazsa GORUNUR atlama yazar (asla "gecti" demez).
  // Tam kapsamli tarama 🛡️ Guvenlik Taramasi butonunda kalir (kullanici kontrollu, tum siddetler).
  const plat = process.platform;
  // ONDEN COZ: bu faz OTOMATIK kosuyor → icinde AGIR is baslatmaz.
  //  - (2026-11-28, prompt 42 ile DEĞİŞTİ) Araç yoksa önce ortak kurucuyla kurulmaya çalışılır (aşağıda); kurulamazsa
  //    görünür atlama yazar ve mevcut "aracı kur + kapıyı gerçekten koştur" işi açılır (missing_command).
  //  - Dev sunucu AYAGA KALDIRMAZ: Faz 5 sonrasi uygulama zaten ayakta olmali (KATI #8). Ayakta degilse bu
  //    fazin isi degil — gorunur atlama yazar (uygulamanin calismamasi kendi yolunda ele alinir).
  // Bu sayede kosamadigi durumda faz saniyeler icinde ve DURUSTCE gecer.
  // 2026-11-28 (prompt 30, danışman kararı — 2026-08-03 "sunucu başlatmaz" seçimini değiştirir): arayüzü boru hattı
  // kurduysa ve tarama koşabilecekse (platform + araç), "uygulama yok" demeden önce uygulamayı AÇMAYI dene (E2E
  // hazırlığının yardımcısı, tarayıcı açmadan). Açılamazsa neden yazılır, atlama nötr sayılmaz. Prompt 92: arayüzü olmayan
  // ama HTTP sunan (API) boru hattı projelerinde de açılır (`realAppStepEligible`).
  // 2026-11-28 (prompt 42, KATI #4 "güvenlik aracı eksikse atlamak YOK — ya kur ya görünür hata"): yukarıdaki "araç
  // KURULUMU denenmez" kararı DEĞİŞTİ — nuclei ve katana ölçümden ÖNCE ortak kurucuyla (süreç içi tek uçuş, başarısızlık
  // belleği; boru hattının ek taramalarıyla aynı) kurulmaya çalışılır. Kurulamazsa bugünkü görünür atlama aynen.
  if (plat === "darwin" || plat === "linux") {
    for (const bin of ["nuclei", "katana"]) {
      if (toolInstalled(bin)) continue;
      await ensureSecurityToolOnce(bin, {
        onAttempt: (b, ok) =>
          appendAuditModule(state.project_root, {
            ts: Date.now(),
            phase: 17,
            event: "security-tool-install",
            caller: "mycl-orchestrator",
            detail: `${b} ${ok ? "installed" : "failed"} (for phase-17)`,
          }),
      });
    }
  }
  const nucleiInstalled = toolInstalled("nuclei");
  const canScan = (plat === "darwin" || plat === "linux") && nucleiInstalled;
  const opened = canScan ? await ensureAppForRealAppStep(state, 17) : null;
  const devAlive = opened
    ? opened.ok
    : state.dev_server_pid
      ? await isProcessAlive(state.dev_server_pid)
      : false;
  const decision = decidePhase17({
    platform: plat,
    devServerAlive: devAlive,
    nucleiInstalled,
    katanaInstalled: toolInstalled("katana"),
    ...(opened && !opened.ok ? { devServerStartFailed: opened.reason } : {}),
  });
  if (!decision.run) {
    // DURUSTLUK: artik skip olayi YAZILIR → dogrulama ozeti bu boyutu "DOGRULANMADI" gosterir,
    // "installable_gap" ise mevcut mekanizma "araci kur + kapiyi kostur" isini otomatik acar.
    await appendAuditModule(state.project_root, {
      ts: Date.now(),
      phase: 17,
      event: "phase-17-skipped",
      caller: "mycl-orchestrator",
      detail: decision.auditDetail,
    }).catch(() => {});
    emitChatMessage("system", decision.userMsg);
    return { status: "complete", partial: false };
  }
  emitChatMessage(
    "system",
    "🔪 Faz 17 — sızma testi koşuyor (hızlı profil: yanlış yapılandırma ve açığa çıkmış dosya ya da uç denetimleri, " +
      "genel web açıkları; yalnız yüksek ve kritik; en çok 4 adres, en çok 3 dakika). Başka ürünlerin bilinen açıkları " +
      "(CVE), varsayılan parolalar, bulut ve ağ denetimleri 🛡️ Güvenlik Taraması butonundaki tam taramada.",
  );
  setPentestActive(true);
  let res;
  try {
    res = await runDast(state, { profile: "fast" });
  } finally {
    setPentestActive(false);
  }
  if (!res.ok) {
    // Tarama KOSAMADI (timeout / hedef yok / arac hatasi) → "gecti" DEME: gorunur atlama.
    await appendAuditModule(state.project_root, {
      ts: Date.now(),
      phase: 17,
      event: "phase-17-skipped",
      caller: "mycl-orchestrator",
      // İlerleme (prompt 36): "yüzde kaçı tamamlandı (a/b istek)" kayda da düşer; okunamazsa bugünkü hâli.
      // Prompt 109: işletim sisteminin durdurduğu nuclei `killed_at_start` ayrıntısıyla (hüküm `blockedTools` ile sayar).
      detail: pentestFailureDetail(res),
    }).catch(() => {});
    emitChatMessage("system", `⚠️ Sızma testi tamamlanamadı — bu boyut DOĞRULANMADI.\n${res.summary_tr}`);
    return { status: "complete", partial: false };
  }
  const found = res.summary?.findings.length ?? res.findings_count ?? 0;
  if (found > 0) {
    emitChatMessage("system", res.summary_tr);
    await enqueueSecurityFindings(state.project_root, res.summary, "Faz 17 (hızlı sızma testi)");
    // partial=true → "soft_complete_after_fail" → hukum KISMI (sahte yesil yok).
    return { status: "complete", partial: true };
  }
  emitChatMessage("system", "✅ Sızma testi (hızlı profil) temiz — yüksek ya da kritik açık bulunamadı.");
  return { status: "complete", partial: false };
}

/**
 * WP4 DAST: 🛡️ buton handler'ı. SADECE açıklama + onay askq'ı açar — taramayı
 * BAŞLATMAZ (runDast'a referans yok). Tarama yalnız handleAskqAnswer'ın pendingDast
 * branch'inde "Başlat" seçilince çalışır → onay-baypası imkânsız. emitAskq doğrudan
 * çağrılır (qa-askq/auto-answer yolundan GEÇMEZ → Oto-cevap bu onayı otomatikleyemez).
 */
async function handleRunDastRequest(): Promise<void> {
  if (!runtime.state) {
    emitChatMessage(
      "error",
      "Önce bir proje aç — güvenlik taraması için çalışan bir uygulama gerekli.",
    );
    return;
  }
  if (runtime.pendingDast) {
    emitChatMessage("system", "Zaten bir güvenlik taraması onayı bekleniyor.");
    return;
  }
  const askqId = `dast_confirm_${randomUUID()}`;
  runtime.pendingDast = { askqId };
  emitChatMessage(
    "assistant",
    "🛡️ **Güvenlik Taraması (DAST)**: çalışan uygulamana AKTİF güvenlik testleri " +
      "(nuclei) gönderir — gerçek istekler atıp davranışı zorlayarak açık arar. " +
      "**Tüm projeyi tarar**: önce uygulamayı gezip (katana ile) tüm sayfa/route'ları " +
      "bulur, her birini test eder — yalnız ana sayfayı değil. **Yalnız localhost/127.0.0.1** " +
      "hedeflenir; üretim veya uzak sunucuya ASLA çalışmaz. Gezme gerçek GET istekleri attığı " +
      "için durumu değiştiren bağlantılar tetiklenebilir — `logout`/`delete`/`purge` gibi açıkça " +
      "yıkıcı görünen yollar güvenlik için atlanır, ama özel, durumu değiştiren GET endpoint'lerin " +
      "olabilir. Aktif test + tüm uygulamayı gezme nedeniyle geçici yük / yan etki olabilir ve tarama " +
      "birkaç dakika sürebilir (geliştirme ortamında çalıştır). Onaylıyor musun?",
  );
  emitAskq({
    id: askqId,
    question: "Aktif güvenlik taraması (yalnız localhost) — emin misin?",
    options: [DAST_START_LABEL, "İptal"],
    allow_other: false,
    multi_select: false,
  });
}

/**
 * 🧪 Full Test buton handler'ı (2026-07-16) — DAST deseni: SADECE açıklama + onay askq'ı açar.
 * Koşum yalnız handleAskqAnswer'ın pendingFullTest dalında "Başlat" seçilince → onay baypası imkânsız.
 * emitAskq doğrudan (auto-answer yolundan geçmez; id auto-answer.ts'te korumalı).
 */
async function handleRunFullTestRequest(): Promise<void> {
  if (!runtime.state) {
    emitChatMessage("error", "Önce bir proje aç — Full Test için bir proje gerekli.");
    return;
  }
  // MAHKEME CRITICAL (2026-07-16): Faz 6 incelemesi PARKTAYKEN Full Test görsel çekimleri
  // `.mycl/visual-pending`'i EZİYORDU → onayda kullanıcının gördüğü değil Full Test'in çektiği
  // görüntüler taban oluyordu. Parktayken görünür engelle (önce incelemeyi bitir).
  if (runtime.state.pending_ui_review) {
    emitChatMessage(
      "system",
      "👀 Şu an Faz 6 UI incelemesi bekleniyor — önce incelemeyi bitir (onayla/değişiklik iste), sonra Full Test'i çalıştır.",
    );
    return;
  }
  if (runtime.pendingFullTest) {
    emitChatMessage("system", "Zaten bir Full Test onayı bekleniyor.");
    return;
  }
  // MAHKEME (2026-07-22, iptal eşzamanlılığı merceği): Full Test ve Bakım Turu AYNI `runtime.fullTestAbort` +
  // tek global banner slotunu paylaşır → ikisi aynı anda koşarsa iptal düğmesi sessizce işlevsiz kalır ve banner
  // "boşta" derken arka planda iş sürer. Karşılıklı dışlama kaynağında kurulur (korumadan önce engelle).
  if (runtime.fullTestAbort) {
    emitChatMessage("system", "Şu an bir Full Test / Bakım Turu çalışıyor — bitmesini bekle ya da 'İptal'e bas, sonra yenisini başlat.");
    return;
  }
  if (runtime.pendingMaintenance) {
    emitChatMessage("system", "Bir bakım turu onayı bekleniyor — önce onu yanıtla, sonra Full Test'i başlat.");
    return;
  }
  const askqId = `full_test_confirm_${randomUUID()}`;
  runtime.pendingFullTest = { askqId };
  emitChatMessage(
    "assistant",
    "🧪 **Full Test**: tüm proje baştan sona test edilir — birim testleri, entegrasyon, " +
      "Playwright ile uçtan uca (E2E), tüm sayfaların taranması (konsol hataları, kırık istekler, " +
      "boş sayfa) ve **işlevsel doğrulama** (her belgelenmiş özelliğin gerçekten çalıştığı, mock'suz E2E ile). " +
      "Uygulama gerekirse başlatılır. Uzun sürebilir; koşarken buton **'İptal'e** döner. Bulunan sorunlar iş " +
      "kuyruğuna düzeltme işi olarak eklenir. Başlatayım mı?",
  );
  emitAskq({
    id: askqId,
    question: "Tüm proje test edilsin mi?",
    options: [FULL_TEST_START_LABEL, "İptal"],
    allow_other: false,
    multi_select: false,
  });
}

/**
 * 🔧 Bakım Turu buton/sohbet handler'ı (2026-07-16) — DAST deseni: SADECE açıklama + onay askq'ı
 * açar (bağımlılık YAZAN bir işlem — onay şart; sohbetten gelen run_maintenance aksiyonu da buraya
 * düşer, onayı ASLA baypas edemez). Koşum yalnız handleAskqAnswer pendingMaintenance dalında.
 */
async function handleRunMaintenanceRequest(): Promise<void> {
  if (!runtime.state) {
    emitChatMessage("error", "Önce bir proje aç — bakım turu için bir proje gerekli.");
    return;
  }
  // MAHKEME CRITICAL (2026-07-16): Faz 6 parkındayken bakım turunun Full Test kuyruğu görsel
  // pending'i ezer (Full Test ile aynı gerekçe) — parktayken görünür engelle.
  if (runtime.state.pending_ui_review) {
    emitChatMessage(
      "system",
      "👀 Şu an Faz 6 UI incelemesi bekleniyor — önce incelemeyi bitir, sonra bakım turunu çalıştır.",
    );
    return;
  }
  if (runtime.pendingMaintenance) {
    emitChatMessage("system", "Zaten bir bakım turu onayı bekleniyor.");
    return;
  }
  // MAHKEME (2026-07-22, iptal eşzamanlılığı): Bakım Turu da Full Test ile aynı `fullTestAbort`/banner slotunu
  // paylaşır (bakım içinde Full Test koşar) → karşılıklı dışlama (Full Test handler ile simetrik).
  if (runtime.fullTestAbort) {
    emitChatMessage("system", "Şu an bir Full Test / Bakım Turu çalışıyor — bitmesini bekle ya da 'İptal'e bas, sonra yenisini başlat.");
    return;
  }
  if (runtime.pendingFullTest) {
    emitChatMessage("system", "Bir Full Test onayı bekleniyor — önce onu yanıtla, sonra bakım turunu başlat.");
    return;
  }
  const askqId = `maintenance_confirm_${randomUUID()}`;
  runtime.pendingMaintenance = { askqId };
  emitChatMessage(
    "assistant",
    "🔧 **Bakım Turu**: önce güncel olmayan bağımlılıklar raporlanır; güvenliyse (kaydedilmemiş " +
      "değişiklik yoksa) bağımlılıklar mevcut sürüm aralığı içinde **muhafazakârca** güncellenir " +
      "(büyük sürüm atlaması yapılmaz), ardından güvenlik taramaları koşar ve **her zaman Full Test** " +
      "ile biter (birim + entegrasyon + Playwright + rota taraması). Sorunlar iş kuyruğuna düzeltme " +
      "işi olarak eklenir; güncelleme öncesi duruma dönüş noktası raporda verilir. Başlatayım mı?",
  );
  emitAskq({
    id: askqId,
    question: "Bakım turu (bağımlılık güncelleme + tarama + Full Test) başlasın mı?",
    options: [MAINTENANCE_START_LABEL, "İptal"],
    allow_other: false,
    multi_select: false,
  });
}

/**
 * Faz 0 düzeltme planını yeni istek olarak açar: kapsamlı plan (full-stack, new-iteration) ve prompt 257'den beri hiçbir faz
 * kapanmamış, canlı istek yokken yönlendiricinin reddettiği plan. `headline` sohbete, `reason` karar kaydına gider.
 * GUARDRAIL 2 (YZLLM 2026-06-10): bu MyCL'in KENDİ otomatik düzeltmesi — KULLANICI feature isteği DEĞİL. Eskiden fixPayload
 * "Fix request: ..." Faz 1'e gidip "Kullanıcı X istiyor" diye FABRİKLENİYORDU. Artık intent açıkça işaretli: ajan bunu
 * "uygulanan düzeltme" diye betimler, asla "kullanıcı istiyor" demez.
 */
async function openFixAsNewRequest(headline: string, reason: string, fixPayload: string): Promise<void> {
  if (!runtime.state) return;
  emitChatMessage("system", headline);
  runtime.state = {
    ...runtime.state,
    pending_diagnostic: undefined,
    fix_return: undefined,
    updated_at: Date.now(),
  };
  await saveState(runtime.state);
  const autoFixIntent =
    `[MyCL AUTOMATED FIX — NOT a user feature request. Describe this as a fix being applied to resolve a ` +
    `failed pipeline phase; NEVER phrase it as "the user wants ...".]\n\n${fixPayload}`;
  await executeAgentDecision({ action: "develop_new_or_iter", reason, topic_slug: "debug-full-stack-fix" }, autoFixIntent);
}

export async function handleAskqAnswer(
  id: string,
  selected: string | string[],
): Promise<void> {
  // v15.7 (2026-05-26): Askq snapshot'ını temizle — composer akışı artık
  // "active askq" görmemeli (cevap geldi).
  clearActiveAskq(id);
  // v15.7 (2026-05-26): Frontend askq UI'sını clear et — orkestratör answer_askq
  // ile programatik cevap verdiyse askq kartı kullanıcı için artık aktif değil.
  emitAskqResolved(id);
  const selectedText = Array.isArray(selected) ? selected.join(", ") : selected;

  // ── DAVRANIŞ-ONAYI (YZLLM 2026-07-03): var olan davranışı değiştirmeden önce "değiştir/dokunma" cevabı.
  // Kendi id öneki (behavior_consent_*) → en başta işlenir; kapının bellekteki çözücüsünü tetikleyip sıralı
  // tek-tek döngüyü ilerletir. isConsentAskqId ise diğer dallara DÜŞMEZ (bilinmeyen/eski id de sessizce tüketilir).
  if (isConsentAskqId(id)) {
    resolveConsentAnswer(id, selectedText);
    return;
  }

  // ── YABANCI-YAZMA ONAYI (YZLLM 2026-07-08): entegre projede MyCL var olan kodu değiştirmeden önce onay. Kendi id
  // öneki (foreign_write_consent_*) → kapının bellekteki çözücüsünü tetikler; diğer dallara DÜŞMEZ.
  if (isForeignWriteConsentAskqId(id)) {
    resolveForeignWriteConsent(id, selectedText);
    return;
  }

  // ── SIFIRDAN ENTEGRASYON (YZLLM 2026-08-04): "kaldığın yerden devam" mı "yeni kopya" mı. Kararı yaz +
  // açılışı YENİDEN başlat; kapı bu kez tek atışlık kararı tüketip geçer. Kendi id öneki → diğer dallara düşmez.
  if (_pendingIntegrationRestart && _pendingIntegrationRestart.askqId === id) {
    const { path } = _pendingIntegrationRestart;
    _pendingIntegrationRestart = null;
    const fresh = selectedText.includes(RESTART_FRESH) || /sıfırdan|yeni kopya/i.test(selectedText);
    // Tanınmayan cevap → GÜVENLİ taraf: devam (bugünkü davranış). Yeni kopya yalnız AÇIK istekle açılır.
    _integrationRestartDecision.set(path.replace(/\/+$/, ""), fresh ? "fresh" : "resume");
    emitChatMessage(
      "system",
      fresh
        ? "🆕 Sıfırdan başlıyorum — yeni kimlikli bir kopya açılacak, iş listesi boş başlayacak. Eski kopya silinmiyor."
        : "▶️ Kaldığın yerden devam ediyorum.",
    );
    await handleOpenProject(path, true);
    return;
  }

  // ── CEVAP-HATIRLAMA — Kademe 2 onay cevabı (YZLLM 2026-07-03): "aynı cevabı kullanayım mı?" → Evet/Hayır.
  // Kendi id öneki (answer_reuse_*) → diğer dallarla çakışmaz; en başta işlenir (kayıtlı cevabı uygular / taze döner).
  if (runtime.pendingAnswerReuse && runtime.pendingAnswerReuse.id === id) {
    await handleReuseConfirmAnswer(id, selectedText);
    return;
  }

  // Model yükseltme önerisi cevabı (YZLLM 2026-06-11): "Evet" → main + strong tier config'e yazılır + reload;
  // "Hayır" → bu oturumda tekrar sorma. Ayarlar tek doğruluk kaynağı; kabul edince config'e işlenir.
  if (_pendingModelUpgrade && id === _pendingModelUpgrade.askqId) {
    const model = _pendingModelUpgrade.model;
    _pendingModelUpgrade = null;
    const yes = isModelUpgradeAccepted(selectedText);
    if (yes && runtime.config) {
      // Fix 2 (YZLLM 2026-06-13): persist'ten ÖNCE modelin GERÇEKTEN çağrılabilir olduğunu doğrula —
      // keşif uydurma/var-olmayan id (örn. "claude-mythos-5") önerebilir; doğrulamadan ana model
      // yapmak tüm codegen'i kırardı. Doğrulanamazsa GEÇME (kullanıcı Ayarlar'dan elle seçebilir).
      const cfg = runtime.config;
      const root = runtime.state?.project_root ?? process.cwd();
      emitChatMessage("system", `⏳ **${model}** doğrulanıyor (gerçekten çağrılabilir mi)…`);
      const callable = await verifyModelCallable(cfg, model, root);
      if (!callable) {
        emitChatMessage(
          "system",
          `⚠️ **${model}** doğrulanamadı (çağrı başarısız / model bulunamadı) — güvenlik için GEÇMEDİM, mevcut modelin korunuyor. Gerçekten geçmek istersen Ayarlar → Modeller'den elle seçebilirsin.`,
        );
        return;
      }
      const sel = cfg.selected_models;
      await persistSelectedModels({
        ...sel,
        main: model,
        model_tiers: { ...(sel.model_tiers ?? {}), strong: model },
      } as SelectedModels);
      runtime.config = null;
      await emitConfigStatus(); // reload + applyConfigDerivedSettings (restart'sız aktif)
      emitChatMessage("system", `✅ Main ajan + strong görevler artık **${model}** kullanıyor — ayarların güncellendi.`);
    } else {
      // Fix 1 (YZLLM 2026-06-13): bellek-içi (oturum) + KALICI (config) → bir daha asla sorma.
      _declinedModelUpgrades.add(model);
      await persistDeclinedModelUpgrade(model).catch((e) =>
        log.warn("orchestrator", "declined model upgrade persist fail (non-fatal)", e),
      );
      emitChatMessage("system", `👍 Tamam, ${model}'e geçmedim; mevcut modelin korunuyor. (Bir daha sormam.)`);
    }
    return;
  }
  // History persistence: askq seçimi user mesajı olarak yazılır.
  if (runtime.state?.project_root) {
    appendHistory(runtime.state.project_root, {
      ts: Date.now(),
      kind: "chat_message",
      data: { role: "user", text: selectedText },
    }).catch((err) => log.warn("orchestrator", "askq ans history fail", err));
  }

  // v15.6 (2026-05-24): Faz 3 sonrası iterasyon scope onayı.
  // pendingPhaseScope set ise üç seçenek:
  //  - "✅ Önerilen seti onayla" → state.needed_phases = proposed, devam
  //  - "⚙️ Tüm fazları çalıştır" → state.needed_phases = undefined (skip yok)
  //  - "Vazgeç" → scope set EDİLMEZ, pipeline durur (kullanıcı reset edebilir)
  if (
    runtime.pendingPhaseScope &&
    runtime.pendingPhaseScope.askqId === id &&
    runtime.state
  ) {
    const sel = (Array.isArray(selected) ? selected[0] : selected) ?? "";
    const cached = runtime.pendingPhaseScope;
    runtime.pendingPhaseScope = null;
    if (sel === "Vazgeç") {
      emitChatMessage(
        "system",
        "🛑 Faz kapsamı reddedildi — akış duruyor. Özeti değiştirmek için yeni mesaj yaz.",
      );
      return;
    }
    // ── CEVAP-HATIRLAMA (Faz 3 kapsam kaydı, YZLLM 2026-07-03): onay/tüm-fazlar kararını önerilen-faz-seti
    // anahtarına KALICI yaz → aynı set tekrar gelince "aynı cevabı kullanayım mı?" merdiveni. Vazgeç yukarıda
    // return etti (kaydedilmez). fromRecall (yeniden-uygulama) reuseApproved'ı sıfırlamasın diye KAYDETMEZ.
    if (!cached.fromRecall) {
      await recordAnswer(runtime.state.project_root, {
        key: phaseScopeKey(cached.proposed),
        phase: 3,
        answer: sel,
        answerKind: "fixed",
        scope: "phase-scope",
        sensitive: false,
      }).catch((e) => log.warn("orchestrator", "answer-memory (phase-scope) record fail (non-fatal)", e));
    }
    let newNeededPhases: number[] | undefined;
    let label: string;
    if (sel === "⚙️ Tüm fazları çalıştır") {
      newNeededPhases = undefined;
      label = "tüm fazlar";
    } else {
      // Default: "✅ Önerilen seti onayla" + her şey diğer
      newNeededPhases = cached.proposed;
      label = cached.proposed.map((p) => `Faz ${p}`).join(", ");
    }
    runtime.state = {
      ...runtime.state,
      needed_phases: newNeededPhases,
      needed_phases_proposed: undefined,
      updated_at: Date.now(),
    };
    await saveState(runtime.state);
    syncNeededPhases(); // kapsam onaylandı → PhaseSidebar çalışacak fazları belirgin, diğerlerini soluk gösterir
    emitChatMessage("system", `Kapsam onaylandı: ${label}. Akış devam ediyor.`);
    runtime.state = await refreshPhaseEstimateForScope(runtime.state); // prompt 149: kapsam değiştiyse tahmin güncellenir
    await advanceToNextPhase(3);
    return;
  }

  // WP4 DAST (2026-06-04): aktif güvenlik-tarama onay cevabı. GÜVENLİK-KRİTİK —
  // KATI üçlü eşleşme (pendingDast set + askqId === id + selected === Başlat); branch'e
  // girer girmez pendingDast=null (çift-tık/re-entrancy kapanır). runDast TEK buradan
  // çağrılır → onay-baypası imkânsız. "İptal"/başka → sessiz no-op (chat'e not).
  if (runtime.pendingDast && runtime.pendingDast.askqId === id) {
    runtime.pendingDast = null; // tek-kullanımlık: çift-cevap re-tetikleyemez
    const sel = (Array.isArray(selected) ? selected[0] : selected) ?? "";
    if (sel !== DAST_START_LABEL) {
      emitChatMessage("system", "Güvenlik taraması iptal edildi.");
      return;
    }
    if (!runtime.state) {
      emitChatMessage("error", "Proje kapandı — güvenlik taraması yapılamadı.");
      return;
    }
    const st = runtime.state;
    // Sticky "çalışıyor" banner'ı (buton spinner bundan türetilir) — try/finally
    // ile ZORUNLU kapanış (takılı spinner yok).
    emitPhaseRunning(DAST_RUNNING_LABEL, "nuclei — yalnız localhost");
    try {
      await appendAuditModule(st.project_root, {
        ts: Date.now(),
        phase: st.current_phase,
        event: "dast-run-start",
        caller: "user",
      }).catch(() => {});
      // İş 3 (YZLLM "güvenlik aracı atlanamaz"): taramadan ÖNCE araçları garanti et — yoksa KUR.
      // Kurulamazsa ensureSecurityTools görünür hata verir; tarama eksik koşar ama sahte-yeşil yok.
      await ensureSecurityTools(["nuclei", "katana", "semgrep"]);
      // 🛡️ Full Security (YZLLM "huzur butonu"): STACK-BAĞIMSIZ bağımlılık-audit (profil 'security')
      // + SAST (semgrep güvenlik/OWASP/secret) + aktif DAST pentest (tüm yüzey + GÜNCEL CVE)
      // ÜÇÜ PARALEL → tek birleşik hüküm. Hepsi temizse yeşil; biri bile değilse kırmızı.
      setPentestActive(true); // pentest trafiği watcher'a hata sayılmasın (flood+ısınma önle)
      const [dep, sast, res] = await Promise.all([
        runDependencyAudit(st),
        runSemgrepScans(st),
        runDast(st, { updateTemplates: true }), // ANA: autologin AÇIK → korumalı route'lar taranır
      ]).finally(() => setPentestActive(false));
      // LOGIN modülünü autologin BYPASS'lamadan test et (YZLLM): ikinci pass anonim (mycl_no_autologin)
      // → gerçek login/auth akışı bir saldırgan gözüyle taranır. Ana taramadan SONRA (dev server'ı
      // aynı anda iki crawl ile boğma).
      setPentestActive(true);
      const loginRes = await runDast(st, { noAutologin: true }).finally(() => setPentestActive(false));
      const loginFindings = loginRes.findings_count ?? 0;
      const loginLine = !loginRes.ok
        ? `• Login (autologin'siz): ${loginRes.summary_tr.split("\n")[0]}`
        : loginFindings === 0
          ? "• Login modülü (autologin'siz / anonim): ✅ bulgu yok"
          : `• Login modülü (autologin'siz / anonim): ⚠️ ${loginFindings} bulgu — fix gerek`;
      const fullClean =
        res.ok &&
        (res.findings_count ?? 0) === 0 &&
        loginRes.ok &&
        loginFindings === 0 &&
        (dep.clean || !dep.ran) &&
        sast.clean;
      emitChatMessage(
        fullClean ? "system" : "error",
        `🛡️ **Full Security**\n${dependencyAuditLine(dep)}\n${sastLine(sast)}\n${res.summary_tr}\n${loginLine}`,
      );
      await appendAuditModule(st.project_root, {
        ts: Date.now(),
        phase: st.current_phase,
        event: res.ok ? "dast-run-complete" : "dast-run-failed",
        caller: "mycl-orchestrator",
        detail:
          res.findings_count !== undefined
            ? `findings=${res.findings_count}`
            : (res.error ?? ""),
      }).catch(() => {});
      // YZLLM 2026-06-19: bulgular → iş kuyruğuna sistem işi → her biri Faz 3'ten iterasyon.
      // emitPhaseIdle finally'de; enqueue kickWorkQueue'yu çağırır (drain guard'lı, çakışmaz).
      if (res.ok) await enqueueSecurityFindings(st.project_root, res.summary, "Güvenlik Taraması");
      // Login (autologin'siz) bulgularını da kuyruğa — dedupeFindingsByTemplate çift saymaz.
      if (loginRes.ok) await enqueueSecurityFindings(st.project_root, loginRes.summary, "Güvenlik (login, autologin'siz)");
      // Bağımlılık + SAST (exit-kodlu, per-bulgu yok) → coarse fix-işi kuyruğa (medium/high kalmasın).
      if (dep.ran && !dep.clean) {
        await enqueueSecurityFixTask(
          st.project_root,
          `Bağımlılık zafiyetlerini gider — \`${dep.tool}\` eşik üstü (yüksek+) zafiyet bildirdi. İlgili paketleri güvenli sürüme güncelle; tarama temiz geçsin.`,
          "dependency-audit",
        );
      }
      for (const label of sast.findings) {
        await enqueueSecurityFixTask(
          st.project_root,
          `SAST güvenlik bulgularını gider (semgrep ${label}). Bulguları Faz 13/audit'ten oku, kök nedeni düzelt; yeniden tara temiz olsun.`,
          `sast:${label}`,
        );
      }
      // 2026-08-03: tarama tek başına dosya değiştirmez (genelde "taze" döner, maliyeti ~0);
      // ama tarama sonrası düzeltmeler koştuysa kılavuz da tazelenir.
      if (runtime.state && runtime.config) {
        await refreshDocsIfStale(runtime.state, runtime.config, { origin: "dast" }).catch(() => {});
      }
    } catch (err) {
      emitChatMessage(
        "error",
        `Güvenlik taraması başarısız: ${String(err).slice(0, 200)}`,
      );
    } finally {
      emitPhaseIdle();
    }
    return;
  }

  // 🧪 Full Test onayı (2026-07-16) — DAST dalının ikizi: KATI üçlü eşleşme + girer girmez
  // pendingFullTest=null (çift-tık/re-entrancy kapanır). Koşum TEK buradan tetiklenir.
  if (runtime.pendingFullTest && runtime.pendingFullTest.askqId === id) {
    runtime.pendingFullTest = null;
    const sel = (Array.isArray(selected) ? selected[0] : selected) ?? "";
    if (sel !== FULL_TEST_START_LABEL) {
      emitChatMessage("system", "Full Test iptal edildi.");
      return;
    }
    if (!runtime.state) {
      emitChatMessage("error", "Proje kapandı — Full Test yapılamadı.");
      return;
    }
    const st = runtime.state;
    emitPhaseRunning(FULL_TEST_RUNNING_LABEL, "birim + entegrasyon + E2E + rota + işlevsel doğrulama");
    // İptal denetleyicisi — Full Test lock TUTMAZ (handleAskqAnswer yolu); cancel_full_test IPC concurrent
    // çalışıp bunu abort eder. Faz controller'ından AYRI (o Full Test'e erişmez).
    const ac = new AbortController();
    runtime.fullTestAbort = ac;
    try {
      await appendAuditModule(st.project_root, {
        ts: Date.now(),
        phase: st.current_phase,
        event: "full-test-run-start",
        caller: "user",
      }).catch(() => {});
      const report = await runFullTest(st, {
        ensureDevServer: async () => {
          if (!runtime.config) return { ok: false };
          const dev = await ensureDevServerForReview(st, runtime.config);
          return { ok: dev.ok, port: dev.port };
        },
        ensureE2E: async () => {
          const pre = await ensurePlaywrightForPhase16(st);
          await e2eSetupRecheck(st, pre, false); // prompt 183: bu yolda kapı döngüsü yok → yalnız not
          return pre;
        },
        ...makeFunctionalVerifyDeps(st, ac, FULL_TEST_RUNNING_LABEL),
      });
      emitChatMessage(report.ok ? "system" : "error", formatFullTestReport(report));
      await appendAuditModule(st.project_root, {
        ts: Date.now(),
        phase: st.current_phase,
        event: report.ok ? "full-test-run-complete" : "full-test-run-failed",
        caller: "mycl-orchestrator",
        detail: report.sections.map((s) => `${s.id}=${s.status}`).join(" "),
      }).catch(() => {});
      // Düşen çekirdek bölümler → iş kuyruğuna görünür fix işi (DAST bulgu deseni).
      for (const t of fixTasksFromReport(report)) {
        await enqueueSystemFixTask(st.project_root, t.text, "full-test", {
          kind: "full-test-section",
          subject: t.id,
        });
      }
      // 2026-08-03: Full Test kod değiştirmiş olabilir (fix işleri) → kılavuz bayatsa tazele.
      // Bayat değilse LLM çağrısı YOK (ucuz kontrol).
      if (runtime.state && runtime.config) {
        await refreshDocsIfStale(runtime.state, runtime.config, { origin: "full-test" }).catch(() => {});
      }
    } catch (err) {
      emitChatMessage("error", `Full Test başarısız: ${String(err).slice(0, 200)}`);
    } finally {
      runtime.fullTestAbort = null;
      emitPhaseIdle();
    }
    return;
  }

  // 🗺️ Plan onayı (2026-07-16) — korumalı askq (açık onay; kullanıcının şartı).
  // Onay → her adım kuyruğa (source:"plan", priority=sıra) + kalıcı iz + drain; Düzenle → sonraki
  // mesaj revizyon geri bildirimi; Vazgeç → hiçbir şey eklenmez.
  if (runtime.pendingPlan && runtime.pendingPlan.askqId === id) {
    const { plan } = runtime.pendingPlan;
    runtime.pendingPlan = null; // tek kullanımlık (çift-cevap re-tetikleyemez)
    const sel = (Array.isArray(selected) ? selected[0] : selected) ?? "";
    if (!runtime.state) {
      emitChatMessage("error", "Proje kapandı — plan uygulanamadı.");
      return;
    }
    const root = runtime.state.project_root;
    if (sel === "✏️ Düzenle") {
      runtime.pendingPlanEdit = { plan };
      emitChatMessage("system", "✏️ Düzeltme talebini yaz — planı geri bildirimine göre güncelleyeceğim.");
      return;
    }
    if (sel !== "✅ Planı onayla") {
      emitChatMessage("system", "🗺️ Plan iptal edildi — hiçbir iş kuyruğa eklenmedi.");
      await appendAuditModule(root, {
        ts: Date.now(),
        phase: runtime.state.current_phase,
        event: "plan-rejected",
        caller: "user",
      }).catch(() => {});
      return;
    }
    const now = Date.now();
    const sorted = [...plan.steps].sort((a, b) => a.priority - b.priority);
    for (let i = 0; i < sorted.length; i++) {
      const step = sorted[i]!;
      await appendTask(root, {
        id: randomUUID(),
        ts: now + i, // stabil FIFO (intake deseni)
        text: step.text,
        priority: step.priority,
        status: "pending",
        source: "plan",
      });
    }
    const planPath = await persistPlan(root, plan);
    await appendAuditModule(root, {
      ts: Date.now(),
      phase: runtime.state.current_phase,
      event: "plan-approved",
      caller: "user",
      detail: `steps=${sorted.length}${planPath ? ` path=${planPath}` : ""}`,
    }).catch(() => {});
    await emitQueueChangedFor(root);
    emitChatMessage(
      "system",
      `✅ Plan onaylandı — ${sorted.length} adım iş kuyruğuna eklendi, sırayla uygulanıyor.` +
        (planPath ? ` (kalıcı iz: \`${planPath.replace(root + "/", "")}\`)` : ""),
    );
    await kickWorkQueue();
    return;
  }

  // 🔧 Bakım Turu onayı (2026-07-16) — Full Test dalının ikizi. Bakım motoru bulguları
  // burada kuyruğa döker (audit/SAST/Full Test), rapor + Full Test raporu tek mesajda.
  if (runtime.pendingMaintenance && runtime.pendingMaintenance.askqId === id) {
    runtime.pendingMaintenance = null;
    const sel = (Array.isArray(selected) ? selected[0] : selected) ?? "";
    if (sel !== MAINTENANCE_START_LABEL) {
      emitChatMessage("system", "Bakım turu iptal edildi.");
      return;
    }
    if (!runtime.state) {
      emitChatMessage("error", "Proje kapandı — bakım turu yapılamadı.");
      return;
    }
    // TEK AKIŞ KURALI (2026-11-28): bakım bağımlılık YAZAR; akış sürerken başlatmak kod yazan akışla çakışır.
    if (flowRunningElsewhere()) {
      emitChatMessage("system", `${flowAlreadyRunningMessage(runningFlowPhase())} Bakım turunu akış bitince yeniden başlat.`);
      return;
    }
    const st = runtime.state;
    emitPhaseRunning(MAINTENANCE_RUNNING_LABEL, "güncelle + tara + Full Test");
    // İptal denetleyicisi — bakımın Full Test alt-adımı (işlevsel doğrulama) da iptal edilebilir (Full Test ile aynı seam).
    const ac = new AbortController();
    runtime.fullTestAbort = ac;
    try {
      await appendAuditModule(st.project_root, {
        ts: Date.now(),
        phase: st.current_phase,
        event: "maintenance-run-start",
        caller: "user",
      }).catch(() => {});
      const report = await runMaintenance(st, {
        ensureDevServer: async () => {
          if (!runtime.config) return { ok: false };
          const dev = await ensureDevServerForReview(st, runtime.config);
          return { ok: dev.ok, port: dev.port };
        },
        ensureE2E: async () => {
          const pre = await ensurePlaywrightForPhase16(st);
          await e2eSetupRecheck(st, pre, false); // prompt 183: bu yolda kapı döngüsü yok → yalnız not
          return pre;
        },
        ...makeFunctionalVerifyDeps(st, ac, MAINTENANCE_RUNNING_LABEL),
      });
      const ok = report.fullTest.ok && !report.auditRed && report.sastFindings.length === 0;
      emitChatMessage(
        ok ? "system" : "error",
        `${formatMaintenanceReport(report)}\n\n${formatFullTestReport(report.fullTest)}`,
      );
      await appendAuditModule(st.project_root, {
        ts: Date.now(),
        phase: st.current_phase,
        event: ok ? "maintenance-run-complete" : "maintenance-run-failed",
        caller: "mycl-orchestrator",
        detail: report.sections.map((s) => `${s.id}=${s.status}`).join(" ") + ` fulltest=${report.fullTest.ok}`,
      }).catch(() => {});
      // Bulgular → kuyruk (source:"maintenance"): audit kırmızı + SAST etiketleri + Full Test düşenleri.
      if (report.auditRed) {
        await enqueueSystemFixTask(
          st.project_root,
          "Bağımlılık zafiyetlerini gider — bakım turu güncellemesi sonrası audit hâlâ eşik üstü zafiyet bildiriyor. Paketleri güvenli sürüme taşı; tarama temiz geçsin.",
          "maintenance",
          { kind: "maintenance-audit", subject: "dependency-audit" },
        );
      }
      for (const label of report.sastFindings) {
        await enqueueSystemFixTask(
          st.project_root,
          `SAST güvenlik bulgularını gider (semgrep ${label}). Bulguları audit'ten oku, kök nedeni düzelt; yeniden tara temiz olsun.`,
          "maintenance",
          { kind: "maintenance-sast", subject: label },
        );
      }
      for (const t of fixTasksFromReport(report.fullTest)) {
        await enqueueSystemFixTask(st.project_root, `Bakım turu sonrası ${t.text}`, "maintenance", {
          kind: "full-test-section",
          subject: `maintenance:${t.id}`,
        });
      }
      // 2026-08-03: bakım turu bağımlılıkları günceller (kod GERÇEKTEN değişir) ama kılavuzu hiç
      // tazelemiyordu → "her zaman güncel" sözü buradan sızıyordu.
      if (runtime.state && runtime.config) {
        await refreshDocsIfStale(runtime.state, runtime.config, { origin: "maintenance" }).catch(() => {});
      }
    } catch (err) {
      emitChatMessage("error", `Bakım turu başarısız: ${String(err).slice(0, 200)}`);
    } finally {
      runtime.fullTestAbort = null;
      emitPhaseIdle();
    }
    return;
  }

  // F1 (2026-06-04): Faz-fail sonrası LLM hata analizi askq cevabı.
  // runtime.pendingErrorAnalysis ile eşleşir (id="error_analysis_..."). Bu branch
  // controller-fallback'tan ("no active controller", aşağıda) ÖNCE gelmeli: loop
  // seam'inde runtime.controller fail'den ÖNCE null'a set edilir → cevap geldiğinde
  // controller null; pending eşlemesi olmasaydı "no active controller" hatası düşerdi.
  // Seçenek etiketleri error-analysis.ts'ten import edilen sabitler (string drift yok).
  if (
    runtime.pendingErrorAnalysis &&
    runtime.pendingErrorAnalysis.id === id &&
    runtime.state &&
    runtime.config
  ) {
    const cached = runtime.pendingErrorAnalysis;
    runtime.pendingErrorAnalysis = null;
    const sel = (Array.isArray(selected) ? selected[0] : selected) ?? "";
    // YZLLM 2026-07-03 (teker teker sor): bir bulgu-kuyruğu aktifse cevabı KUYRUK-DUYARLI yönlendir — sabit-etiketler
    // YALNIZ BU finding'e uygulanır (fazı TAMAMLAMAZ); somut çözüm → fix dispatch + intercept sonraki finding'e geçirir.
    if (runtime.findingQueue && runtime.findingQueue.phase === cached.phase && runtime.state) {
      const queue = runtime.findingQueue;
      const curFinding = queue.findings[queue.index];
      if (sel === OPT_STOP_MANUAL) {
        // TÜM kuyruğu durdur (kullanıcı elle inceleyecek): kalan finding'leri iş listesine yaz, kuyruğu temizle, park.
        for (let i = queue.index; i < queue.findings.length; i++) {
          await appendTask(
            runtime.state.project_root,
            manualReviewNote(randomUUID(), Date.now(), `Faz ${cached.phase} güvenlik bulgusu (elle inceleme): ${queue.findings[i].summary_tr}`),
          ).catch((e) => log.warn("orchestrator", "finding-queue stop task append fail", e));
        }
        runtime.findingQueue = null;
        // Prompt 235: kullanıcı "dur" dedi → o anki kuyruk işi uzlaştırmada kendiliğinden yeniden başlamaz (var olan noAutoRetry).
        const stoppedTask = holdCurrentTaskForManualReview(`Faz ${cached.phase} güvenlik bulguları elle incelemede`);
        emitChatMessage(
          "system",
          "⏸️ Kalan güvenlik bulguları elle inceleme için parkta — iş listesine yazdım (kendiliğinden başlamaz)" +
            (stoppedTask ? "; bu iş de kendiliğinden yeniden başlamayacak" : "") +
            ". Hazır olunca iş listesinden devam et.",
        );
        return;
      }
      if (sel === OPT_REANALYZE) {
        emitChatMessage("system", "🔁 Bu bulguyu yeniden gösteriyorum.");
        emitQueuedFinding(queue); // aynı finding'i tekrar sor (index değişmez — kuyruğu bozma)
        return;
      }
      if (sel === OPT_ACCEPT_CONTINUE || sel === OPT_ACCEPT_PERMANENT || sel === OPT_QUEUE) {
        if (sel === OPT_QUEUE) {
          await appendTask(runtime.state.project_root, {
            id: randomUUID(),
            ts: Date.now(),
            text: `Faz ${cached.phase} güvenlik bulgusu (ertelendi): ${curFinding.summary_tr}`,
            status: "pending",
            source: "manual",
          }).catch((e) => log.warn("orchestrator", "finding-queue defer task fail", e));
        } else if (sel === OPT_ACCEPT_PERMANENT && curFinding.code_ref) {
          await appendAcceptedFinding(runtime.state.project_root, {
            ts: Date.now(),
            scope: "tech-debt",
            file: curFinding.code_ref.file,
            category: "security",
            snippet: curFinding.summary_tr,
            reason: `kullanıcı Faz ${cached.phase} teker-teker akışında kalıcı kabul etti`,
          }).catch((e) => log.warn("orchestrator", "finding-queue accept-permanent write fail", e));
        }
        emitChatMessage(
          "system",
          `⚠️ Bu güvenlik bulgusu ${sel === OPT_QUEUE ? "ertelendi" : "kabul edildi"} — sonraki soruna geçiyorum.`,
        );
        const r = await advanceFindingQueue();
        if (r === "asked") return; // sonraki finding soruldu (manuel: askq açık, bekliyor)
        // exhausted → kuyruk bitti
        if (queue.anyFixed) {
          emitChatMessage("system", "🔁 Tüm sorunlar ele alındı — güvenlik taramasını bir kez yeniden koşuyorum.");
          await startPhase(13 as PhaseId, "finding-queue-rerun"); // → Faz 13 gate final doğrulama (kuyruk null → normal koşar)
        } else {
          const p = (cached.acceptContinuePhase ?? cached.phase) as PhaseId;
          // Prompt 89: seçimi kim yaptı — MyCL otomatik seçtiyse kayıt ve ileti MyCL'i gösterir.
          const acc = securityAcceptanceRecord(p, _autoAnsweredAskqIds.has(id));
          await appendAuditModule(runtime.state.project_root, {
            ts: Date.now(),
            phase: p,
            event: `phase-${p}-complete`,
            caller: acc.caller,
            detail: acc.detail,
          }).catch((e) => log.warn("orchestrator", "finding-queue accept audit fail", e));
          emitChatMessage(
            "system",
            acc.caller === "user"
              ? `⚠️ Tüm güvenlik bulguları kabul edildi — akış devam ediyor (Faz ${p}).`
              : acc.message,
          );
          await advanceToNextPhase(p);
        }
        return;
      }
      // Somut çözüm → BU finding'in fix'ini dispatch et; awaitingRerun+anyFixed set → intercept fix sonrası sonraki
      // finding'e ilerletir. Aşağıdaki concrete-solution dispatch yoluna DÜŞER (return YOK).
      queue.awaitingRerun = true;
      queue.anyFixed = true;
    }
    if (sel === OPT_REANALYZE) {
      const errCtx: ErrorContext = {
        phase: cached.phase,
        message: `Faz ${cached.phase} hatası için yeniden analiz istendi.`,
        detail: cached.solutions_tr.join("\n"),
      };
      const reanalysis = await analyzeAndAskError(runtime.state, runtime.config, errCtx).catch(() => null);
      if (isAnalysisProviderUnreachable(reanalysis)) {
        runtime.pendingErrorAnalysis = null;
        waitForProviderNetwork(cached.phase as PhaseId);
        return;
      }
      runtime.pendingErrorAnalysis = reanalysis;
      // FIX B (mahkeme): yeniden-analiz pending'ine de aynı sig'i taşı → seçilecek çözüm bu hata-imzasına kaydedilir.
      if (runtime.pendingErrorAnalysis) runtime.pendingErrorAnalysis.sig = cached.sig;
      // FIX #2 (frozen-goal): yeniden-analiz de HİÇ üretemedi (null) → eski davranış sessiz drop'tu → fallback
      // escalate. OPT_REANALYZE kullanıcının BİLİNÇLİ tıkı (yanıt-bağlamı) → autoResolve=false: PARK et (kullanıcı
      // OPT_QUEUE ile çıkar), oto-route YOK (reanalyze→null→reanalyze döngüsü + istemsiz task yazımı önlenir).
      if (!runtime.pendingErrorAnalysis) await escalateUnanalyzableError(cached.phase, false, cached.sig);
      return;
    }
    // ── CEVAP-HATIRLAMA (Kademe 1, YZLLM 2026-07-03; mahkeme-daraltıldı): kullanıcının seçtiği ÇÖZÜM YÖNÜNÜ
    // (answerKind="solution") hata-imzasına KALICI kaydet → aynı hata yine gelince "aynı cevabı kullanayım mı?"
    // merdiveni. YALNIZ "solution" — sabit-etiketler (OPT_QUEUE/STOP_MANUAL/ACCEPT_CONTINUE/ACCEPT_PERMANENT) KASITLA
    // hariç: bunlar kontrol/güvenlik eylemleri; sentetik pending ile yeniden-gönderilince bağlamı (acceptContinuePhase/
    // gerçek solutions_tr) kaybeder → yanlış dal/faz (mahkeme bulgusu). Güvenlik kabulü her seferinde yeniden onaylanır
    // (security oto-değil). OPT_REANALYZE terminal değil (yukarıda return etti). Oto-seçilen (LLM best_index) cevap ve
    // recall'dan gelen yeniden-uygulama (fromRecall) da KAYDEDİLMEZ. sensitive=blocking gate: solution cevabı blocking
    // (güvenlik) kapıda seçilse bile Kademe 3 sessiz-oto YOK, hep Kademe 2 onayı (blocking↔sensitive bağı: bugün tek
    // hassas sınıf blocking gate'ler — allowAcceptContinue hep blocking'e zorlanır).
    if (
      cached.sig &&
      !cached.fromRecall &&
      !cached.auto_selected_solution &&
      classifyAnswer(sel) === "solution" &&
      runtime.state
    ) {
      recallAutoCount.delete(cached.sig); // taze karar → Kademe 3 oto-uygulama backstop sayacını sıfırla
      await recordAnswer(runtime.state.project_root, {
        key: cached.sig,
        phase: cached.phase,
        answer: sel,
        answerKind: "solution",
        scope: "gate-error",
        sensitive: cached.blocking === true,
      }).catch((e) => log.warn("orchestrator", "answer-memory record fail (non-fatal)", e));
    }
    if (sel === OPT_QUEUE) {
      // sentinel-routing finding-f: appendTask throws → eski .catch sadece log yapıyordu
      // → task kuyrukta yok ama pendingErrorAnalysis=null → pipeline sessiz devam ediyordu
      // (frozen-goal ihlali). Artık I/O hatası görünür emitChatMessage ile yüzeye çıkar.
      // 2026-07-30 (canlı cave: aynı "—" işi 4 kez açıldı, hiçbiri çözülemedi): metin artık KANIT taşıyor
      // (faz + gerçek hata + audit işaretçisi + ne yapılacağı) ve aynı hata için ikinci iş AÇILMAZ.
      const deferredText = buildDeferredErrorTaskText({
        phase: cached.phase,
        failReason: cached.fail_detail,
        solutionTr: cached.solutions_tr[0],
        auditEvent: "error-analysis-no-provider",
        auditTs: Date.now(),
      });
      const deferKey = systemTaskKey({
        source: "manual",
        kind: "deferred-phase-error",
        subject: `${cached.phase}:${cached.sig ?? cached.fail_detail ?? ""}`,
      });
      const existingTasks = await readTasks(runtime.state.project_root).catch(() => []);
      const deferDecision = decideSystemTask({
        key: deferKey,
        text: deferredText,
        existing: existingTasks,
        maxRetries: MAX_TASK_AUTO_RETRIES,
      });
      if (deferDecision.action !== "create") {
        // Aynı faz hatası zaten kuyrukta — ikinci kayıt açmak yerine görünür kal.
        if (deferDecision.action === "refresh") {
          await patchTask(runtime.state.project_root, deferDecision.taskId, {
            seen_count: (existingTasks.find((t) => t.id === deferDecision.taskId)?.seen_count ?? 1) + 1,
            last_fail: `aynı faz hatası yeniden ertelendi: ${(cached.fail_detail ?? "").slice(0, 140)}`,
            ...(deferDecision.revive ? { attempts: 0 } : {}),
          }).catch(() => {});
          await emitQueueChangedFor(runtime.state.project_root).catch(() => {});
        }
        emitChatMessage(
          "system",
          "📋 Bu hata iş listesinde zaten var — yeni kayıt açmadım, mevcut işi güncelledim.",
        );
        return;
      }
      let appendOk = true;
      await appendTask(runtime.state.project_root, {
        id: randomUUID(),
        ts: Date.now(),
        text: deferredText,
        // Ertelenmiş hatırlatma → source=manual: auto-drain'e GİRMEZ (istemsiz
        // oto-çalıştırma yok; kullanıcı "Uygula" ile bilerek tetikler).
        status: "pending",
        source: "manual",
        dedup_key: deferKey,
        seen_count: 1,
      }).catch((e) => {
        appendOk = false;
        log.warn("orchestrator", "error-analysis task append fail", e);
        emitChatMessage(
          "error",
          `⚠️ Faz ${cached.phase}: hata iş listesine yazılamadı (disk/izin hatası). Lütfen el ile not al: ${cached.solutions_tr[0] ?? "—"}`,
        );
      });
      if (appendOk) {
        emitChatMessage(
          "system",
          "📋 Hata iş listesine kaydedildi — çözmeden devam edebilirsin.",
        );
      }
      return;
    }
    // Güvenlik-baseline Unit 2: "Kabul et, devam et" (blocking gate override). Kullanıcı
    // güvenlik bulgusunu bilerek kabul edip akışı sürdürür. phase-N-complete yazılır
    // ama detail "security_accepted_by_user" → soft_complete_after_fail DEĞİL (harness
    // bunu fail saymaz; ancak runner'ın yazdığı *-fail event'leri durduğu için verdict
    // yine PARTIAL = "tamamlandı ama güvenlik kabul edildi", asla çıplak PASS değil).
    if (sel === OPT_ACCEPT_CONTINUE && cached.acceptContinuePhase !== undefined) {
      const p = cached.acceptContinuePhase as PhaseId;
      // Prompt 89: seçimi kim yaptı — MyCL otomatik seçtiyse kayıt ve ileti MyCL'i gösterir (kuşkuda "kullanıcı" denmez:
      // işaret yalnız MyCL'in kendi cevap yolunda konur; arayüz ve sohbet cevabı kullanıcınındır).
      const acc = securityAcceptanceRecord(p, _autoAnsweredAskqIds.has(id));
      await appendAuditModule(runtime.state.project_root, {
        ts: Date.now(),
        phase: p,
        event: `phase-${p}-complete`,
        caller: acc.caller,
        detail: acc.detail,
      }).catch((e) => log.warn("orchestrator", "accept-continue audit fail", e));
      emitChatMessage("system", acc.message);
      gateFailStreak.delete(p); // kabul = faz kapandı → döngü sayacı sıfır (sonraki iterasyon taze).
      await advanceToNextPhase(p);
      return;
    }
    // FIX D (YZLLM 2026-07-01: "kabul edilen bulgu bir daha sorulmasın"): KALICI kabul. Bu gate-fail'e neden olan
    // tech-debt bulgularını (dosya+kategori+snippet) `.mycl/accepted-findings.jsonl`'e yaz → sonraki iterasyonda
    // kapı ARTIK işaretlemez → aynı-soru döngüsü KALICI kırılır. GÖRÜNÜR + geri-alınabilir (satır sil = yeniden aktif).
    if (sel === OPT_ACCEPT_PERMANENT) {
      const p = (cached.acceptContinuePhase ?? cached.phase) as PhaseId;
      const findings = getLastTechDebtFindings(runtime.state.project_root);
      // Aynı anahtarı iki kez yazma (idempotent kabul).
      const writtenKeys = new Set<string>();
      const acceptedList: { file: string; category: string }[] = [];
      for (const f of findings) {
        const key = acceptedFindingKey(f.file, f.category, f.excerpt);
        if (writtenKeys.has(key)) continue;
        writtenKeys.add(key);
        await appendAcceptedFinding(runtime.state.project_root, {
          ts: Date.now(),
          scope: "tech-debt",
          file: f.file,
          category: f.category,
          snippet: f.excerpt,
          reason: `kullanıcı Faz ${cached.phase} döngüsünde kalıcı kabul etti`,
        }).catch((e) => log.warn("orchestrator", "accepted-finding write fail", e));
        acceptedList.push({ file: f.file, category: f.category });
      }
      const wrote = acceptedList.length;
      await appendAuditModule(runtime.state.project_root, {
        ts: Date.now(),
        phase: p,
        event: `phase-${p}-complete`,
        caller: "user",
        detail: `finding_accepted_permanently count=${wrote}`,
      }).catch((e) => log.warn("orchestrator", "accept-permanent audit fail", e));
      // KATI #4 (görünürlük) + mahkeme (bilinçli-onay): TAM OLARAK hangi bulguların kabul edildiğini DÖK — kullanıcı
      // "1 bulgu kabul ediyorum" sanırken sessizce fazlası gizlenmesin; istemediğini .jsonl'den silebilsin (geri-alınabilir).
      emitChatMessage(
        "system",
        wrote > 0
          ? `✅ ${wrote} bulgu KALICI kabul edildi — kapı (Faz 8 + Faz 9) bir daha işaretlemeyecek:\n` +
              acceptedList.map((a) => `  • ${a.file} — ${a.category}`).join("\n") +
              `\nGeri almak için: .mycl/accepted-findings.jsonl ilgili satırı sil.`
          : `✅ Bulgu kabul edildi — akış devam ediyor. (Kalıcı işaretlenebilir tech-debt bulgusu bulunamadı; ` +
              `sonraki iterasyonda aynı gate tekrar çıkarsa gerçek bir sorun olabilir.)`,
      );
      gateFailStreak.delete(p); // kalıcı kabul = faz kapandı → döngü sayacı sıfır.
      await advanceToNextPhase(p);
      return;
    }
    // FIX A: "Dur — elle inceleyeceğim". Döngü tükendi, kullanıcı bilerek park ediyor. Hata iş listesine yazılır
    // (kaybolmaz) + görünür dur; oto-route YOK (kullanıcı el ile inceleyecek). Sessiz-stall değil (frozen-goal).
    if (sel === OPT_STOP_MANUAL) {
      await appendTask(
        runtime.state.project_root,
        manualReviewNote(randomUUID(), Date.now(), `Faz ${cached.phase} hatası (kullanıcı elle inceleyecek): ${cached.solutions_tr[0] ?? "—"}`),
      ).catch((e) => {
        log.warn("orchestrator", "stop-manual task append fail", e);
        emitChatMessage(
          "error",
          `⚠️ Faz ${cached.phase}: hata iş listesine yazılamadı — lütfen el ile not al: ${cached.solutions_tr[0] ?? "—"}`,
        );
      });
      // Prompt 235: kullanıcı "dur" dedi → o anki kuyruk işi uzlaştırmada kendiliğinden yeniden başlamaz (var olan noAutoRetry).
      const stoppedTask = holdCurrentTaskForManualReview(`Faz ${cached.phase} elle incelemede`);
      emitChatMessage(
        "system",
        `⏸️ Faz ${cached.phase} elle inceleme için parkta — aynı soru bir daha sorulmayacak; not iş listesinde (kendiliğinden başlamaz)` +
          (stoppedTask ? "; bu iş de kendiliğinden yeniden başlamayacak" : "") +
          ". Hazır olunca iş listesinden devam et.",
      );
      return;
    }
    // FIX B (YZLLM 2026-07-01): kullanıcının seçtiği çözümü bu hata-imzasına KAYDET → aynı hata tekrar fail
    // ederse error-analysis "bu denendi, tekrarlama" olarak görür (aynı-soru döngüsü kırılır, farklı yön önerilir).
    // ANA KURAL (YZLLM 2026-07-18): main'e giden HER metin İngilizce. Seçim TR etikettir (gösterim);
    // EN eşleniği indeks hizasından bulunur, yoksa (serbest TR cevap / eski format) sınırda çevrilir.
    const selIdx = cached.solutions_tr.indexOf(sel);
    const selEn =
      (selIdx >= 0 ? cached.solutions_en?.[selIdx] : undefined) ?? (await toEnglishForMain(sel));
    const solutionsEn =
      cached.solutions_en ?? (await Promise.all(cached.solutions_tr.map((s2) => toEnglishForMain(s2))));
    if (cached.sig) recordSolutionChoice(cached.phase, cached.sig, selEn);
    // Diğer her seçim ("Çöz" jeneriği veya somut bir çözüm metni) → mevcut debug
    // akışı (Faz 0 / debug_triage). Kullanıcıya TR gösterilir; main'e EN gider.
    emitChatMessage(
      "system",
      `🔧 Çözüm uygulanıyor: **${sel}** — debug akışı (Faz 0) başlatılıyor.`,
    );
    const bugReport =
      `Phase ${cached.phase} failed.\nChosen fix direction: ${selEn}` +
      (solutionsEn.length > 0 ? `\nProposed solutions:\n${solutionsEn.join("\n")}` : "");
    const fakeOutcome: DispatchOutcome = {
      handled: false,
      action: "debug_triage",
      intent: { kind: "debug", reasoning: "(error-analysis) kullanıcı çözüm seçti" },
    };
    // Orkestratörün ZATEN bulduğu çözümleri + kullanıcının SEÇTİĞİNİ yapılandırılmış taşı → Faz 0 D1
    // yeniden türetmez DOĞRULAR + D2 tekrar SORMAZ (çift-soru fix'i, YZLLM 2026-07-03).
    await executeDispatchedIntent(bugReport, fakeOutcome, {
      solutions: solutionsEn,
      user_selected: selEn,
      failed_phase: cached.phase,
      // Prompt 265: seçimi MyCL kendisi yaptıysa (otomatik cevap) bu kullanıcının seçimi sayılmaz — emin olmayan teşhis sorulur.
      ...(_autoAnsweredAskqIds.has(id) ? { selected_by_mycl: true } : {}),
    });
    return;
  }

  // v15.6 (2026-05-24): Agent ask_clarify askq cevabı. ask_clarify "fire-and-
  // forget" — orchestrator-side pending state tutmaz (sadece askq emit edilir).
  // Frontend kullanıcı yeni mesaj yazınca askq'yu "Vazgeç" ile auto-cancel
  // ediyor → buraya `agent_clarify_*` id geliyor → eskiden "no active
  // controller" hatası düşüyordu. Fix: "Vazgeç" → sessizce kapat; gerçek cevap
  // → yeni user_message gibi handle et (agent re-evaluate).
  if (id.startsWith("agent_clarify_")) {
    if (selectedText === "Vazgeç") return;
    await handleUserMessage(selectedText);
    return;
  }

  // v15.6: Memory save proposal askq — pendingMemoryProposal varsa user
  // "Projeye özel / Genel / Her İkisi / Hayır" cevabı işlenir.
  if (
    runtime.pendingMemoryProposal &&
    runtime.pendingMemoryProposal.askqId === id &&
    runtime.state &&
    runtime.config
  ) {
    const sel = (Array.isArray(selected) ? selected[0] : selected) ?? "";
    const cached = runtime.pendingMemoryProposal;
    runtime.pendingMemoryProposal = null;
    const baseEntry = {
      ts: Date.now(),
      topic_slug: cached.topic_slug,
      summary: cached.proposal.summary,
      user_text: cached.user_text,
      decision_action: cached.decision_action,
      affected_files: cached.proposal.affected_files,
      affected_db_tables: cached.proposal.affected_db_tables,
      affected_algorithms: cached.proposal.affected_algorithms,
      change_description: cached.proposal.change_description,
      confirmed_at: Date.now(),
    };
    // v15.7 (2026-05-26): General memory cross-project leak koruması.
    // scope yoksa default "stack-specific" (defansif — orkestratör belirtmediyse
    // ihtiyatlı davran). tech_stack state'ten alınır.
    const generalScope = cached.proposal.scope ?? "stack-specific";
    const generalExtras = generalScope === "universal"
      ? { scope: "universal" as const }
      : {
          scope: "stack-specific" as const,
          tech_stack: runtime.state.stack ?? "unknown",
        };
    try {
      if (sel === "📁 Projeye özel") {
        await appendProjectMemory(runtime.state.project_root, {
          ...baseEntry,
          type: "project",
        });
        emitChatMessage("system", `✅ Projeye özel hafızaya kaydedildi: \`${cached.topic_slug}\``);
      } else if (sel === "🌐 Genel (başka projelerde de görünür)") {
        // User talebi: "genel hafıza ile ilgili olan konu büyük ihtimalle
        // projeye de özeldir. aynı zamanda projeye özel de yazılsın."
        await appendGeneralMemory({ ...baseEntry, ...generalExtras, type: "general" });
        await appendProjectMemory(runtime.state.project_root, {
          ...baseEntry,
          type: "project",
        });
        emitChatMessage(
          "system",
          `✅ Genel (${generalScope}) + projeye özel hafızaya kaydedildi: \`${cached.topic_slug}\``,
        );
      } else if (sel === "📁🌐 Her İkisi") {
        await appendGeneralMemory({ ...baseEntry, ...generalExtras, type: "general" });
        await appendProjectMemory(runtime.state.project_root, {
          ...baseEntry,
          type: "project",
        });
        emitChatMessage(
          "system",
          `✅ Her iki hafızaya da kaydedildi (genel: ${generalScope}): \`${cached.topic_slug}\``,
        );
      } else {
        emitChatMessage("system", "Hafıza kaydı atlandı.");
      }
    } catch (err) {
      log.warn("orchestrator", "memory save failed", err);
      emitChatMessage("error", `Hafıza kaydı başarısız: ${String(err)}`);
    }
    return;
  }

  // v15.6: Agent decision confirmation askq — pendingAgentDecision varsa
  // kullanıcı "Evet" → executeConfirmedAgentDecision; "Hayır" → re-decide
  // (agent.respond() tekrar); "Vazgeç" → cancel.
  if (
    runtime.pendingAgentDecision &&
    runtime.pendingAgentDecision.askqId === id &&
    runtime.state &&
    runtime.config
  ) {
    const sel = (Array.isArray(selected) ? selected[0] : selected) ?? "";
    const cached = runtime.pendingAgentDecision;
    runtime.pendingAgentDecision = null;
    if (sel === "Vazgeç") {
      // Decision iptal — agent-decisions.jsonl'e confirmed=false kayıt
      try {
        await appendAgentDecisionLog(runtime.state.project_root, {
          ts: Date.now(),
          user_text: cached.text,
          topic_slug: cached.decision.topic_slug ?? "uncategorized",
          action: cached.decision.action,
          reason: cached.decision.reason,
          confirmed: false,
        });
      } catch (err) {
        log.warn("orchestrator", "agent decision log fail (cancel)", err);
      }
      emitChatMessage("system", "İptal edildi. Yeni bir mesaj yazabilirsin.");
      return;
    }
    if (sel === "✅ Evet") {
      // Confirmed agent decision → agent-decisions.jsonl'e kayıt (2. confirmation
      // detection input'u olarak)
      try {
        await appendAgentDecisionLog(runtime.state.project_root, {
          ts: Date.now(),
          user_text: cached.text,
          topic_slug: cached.decision.topic_slug ?? "uncategorized",
          action: cached.decision.action,
          reason: cached.decision.reason,
          confirmed: true,
        });
      } catch (err) {
        log.warn("orchestrator", "agent decision log fail (evet)", err);
      }
      await executeConfirmedAgentDecision(cached.decision, cached.text);
      return;
    }
    if (sel === "❌ Hayır") {
      // Agent'a "tekrar düşün" demek — fresh respond() çağrısı.
      emitChatMessage("system", "🔄 Tekrar düşünüyorum...");
      try {
        const newDecision = await respondAsOrchestrator(
          runtime.config,
          runtime.state,
          cached.text,
        );
        if (newDecision.action === "fallback_to_classifier") {
          emitChatMessage(
            "system",
            "Anlayamadım, daha net yazar mısın? Farklı bir cümle yapısı yardımcı olabilir.",
          );
          return;
        }
        await executeAgentDecision(newDecision, cached.text);
      } catch (err) {
        log.warn("orchestrator", "agent re-decide failed", err);
        const msg = ((err as Error).message ?? "bilinmeyen hata").slice(0, 120);
        emitChatMessage(
          "system",
          `🤖 Ajan yine cevap veremedi (${msg}). Lütfen mesajını farklı şekilde yazıp tekrar dene.`,
        );
      }
      return;
    }
    emitChatMessage("system", "Beklenmedik askq cevabı — iptal edildi.");
    return;
  }

  // v15.7 (2026-05-25): pendingIntent confirm askq akışı KALDIRILDI.
  // Classifier fallback yok artık → askq açılmıyor → bu branch dead.

  // Sidebar faz tıklama askq cevabı: runtime.pendingPhaseRun ile eşleşirse
  // tek deterministik mod (advance) — pipeline her zaman ilerlesin.
  // v15.7 (2026-05-28): "Sadece Çalıştır" askq'dan kaldırıldı. Kullanıcı
  // kuralı: "faz geçişlerini deterministik yapalım. mycl studio geçsin
  // sıradaki faza." (Prompt 256: eski "yalnız çalıştır" kod yolu silindi.)
  if (runtime.pendingPhaseRun && runtime.pendingPhaseRun.askqId === id) {
    const sel = (Array.isArray(selected) ? selected[0] : selected) ?? "";
    const phaseId = runtime.pendingPhaseRun.phaseId;
    runtime.pendingPhaseRun = null;
    if (sel === "✅ Çalıştır" || sel === "Çalıştır") {
      await handleRunPhase(phaseId, "advance");
    } else if (sel === "Vazgeç") {
      emitChatMessage("system", "İptal edildi.");
    } else {
      // Backward-compat: eski metinli askq cevapları "Çalıştır ve İlerle"
      // de advance'a düşer; "Sadece Çalıştır" da defansif olarak advance
      // (kullanıcı kuralı: deterministik).
      log.info("orchestrator", "askq sel non-canonical, defaulting to advance", { sel });
      await handleRunPhase(phaseId, "advance");
    }
    return;
  }

  // v15.7 (2026-05-26): Phase 0 D2_WAITING askq cevap akışı — YENİ MİMARİ.
  // Eski: continueWithSelection → Phase 0 D3 codegen fix uygular.
  // Yeni: Phase 0 sadece teşhis. Kullanıcı plan seçince:
  //   - "Vazgeç" → debug iptal, pending_diagnostic clear
  //   - Plan seçimi → plan_summary'i state.pending_ui_tweak'e yaz +
  //     current_phase=4 + advanceToNextPhase(4) → Faz 5 (UI tweak mode)
  //     başlar, kalan opsiyonel pipeline (5-9) ve mechanical (10-17) akar.
  //
  // Bu, Phase 5 tweak mode pattern'ini reuse eder: zaten "küçük değişiklik
  // uygula, full rewrite yapma" davranışındadır — fix application için ideal.
  const pending = runtime.state?.pending_diagnostic;
  if (
    pending &&
    pending.phase === "D2_WAITING" &&
    pending.askq_id === id &&
    runtime.state &&
    runtime.config
  ) {
    if (selectedText === "Vazgeç") {
      await appendAuditModule(runtime.state.project_root, {
        ts: Date.now(),
        phase: 0,
        event: "debug-cancelled",
        caller: "user",
      });
      // Debug bir KESİNTİYDİ; iptal = "sorun yokmuş → kaldığım yerden DEVAM" (YZLLM: orkestratör takılıp
      // unutmamalı). debug_triage current_phase'i değiştirmedi → kaldığı faz hâlâ orada. Pipeline mid-flight
      // (Faz 1-9) ise resume; değilse (idle/tamamlanmış) sadece dur.
      const resumePhase = runtime.state.current_phase;
      runtime.state = {
        ...runtime.state,
        pending_diagnostic: undefined,
        updated_at: Date.now(),
      };
      await saveState(runtime.state);
      if (typeof resumePhase === "number" && resumePhase >= 1 && resumePhase <= 9) {
        emitChatMessage(
          "system",
          `🔄 Debug iptal edildi — Faz ${resumePhase}'ten kaldığım yerden devam ediyorum.`,
        );
        await startPhase(resumePhase as PhaseId, "debug-cancel"); // prompt 256: saklı faz sıra kapısından
      } else {
        emitChatMessage("system", "🛑 Debug iptal edildi.");
      }
      return;
    }
    const selected = pending.options.find((o) => o.label === selectedText);
    if (!selected) {
      emitChatMessage("error", `Seçenek bulunamadı: ${selectedText}`);
      return;
    }
    // D5 dokunuş haritası (YZLLM: "hangi çözümü seçersem nerelere dokunur").
    // Seçilen çözümün dokunacağı dosyalar + DETERMİNİSTİK blast-radius. Routing'den
    // önce, kullanıcı uygulamadan ÖNCE görsün. Fail-safe (non-fatal).
    try {
      const touchMap = await buildTouchpointSummary(
        runtime.state.project_root,
        selected.planSummary,
      );
      if (touchMap) emitChatMessage("system", touchMap);
    } catch (err) {
      log.warn("orchestrator", "dokunuş haritası üretilemedi (non-fatal)", err);
    }
    // v15.7 (2026-05-27): Plan-aware routing. Eski regex classifier yerine
    // D1 ana ajanın `plan_kind` tool field'ı kullanılır. Defansif default:
    // eski state.json'da planKind yoksa "full-stack" → yeni iterasyon
    // (veri kaybı yok, sadece kapsamlı işlem).
    //   ui-only       → Phase 5 tweak
    //   backend-only  → Phase 8 fix mode (pending_backend_fix)
    //   full-stack    → develop_new_or_iter (Phase 1'den fresh)
    //   new-iteration → develop_new_or_iter (D1 sentinel)
    const planKindMissing = selected.planKind === undefined;
    const plannedKind = selected.planKind ?? "full-stack";
    // 2026-11-28 (koşu 33): Faz 5 düşüşünün düzeltmesi Faz 5'i yeniden koşmalı (kapı + Faz 6 incelemesi).
    const kind = fixRouteKind(plannedKind, pending.from_failed_phase);
    // Prompt 256 (deneme 281: Faz 2 düştü, "backend-only" seçimi Faz 8'i başlattı, Faz 3–7 hiç koşmadı): düzeltmenin hedef fazı
    // (ui-only 5, backend-only 8) kapanmamış bir fazın ötesindeyse hiçbir düzeltme yükü kurulmaz (checkpoint, iz kaydı, rötuş ya da
    // arka uç isteği, dönüş işareti, gerçek uygulama doğrulaması); düşen faz (kapanmamış ilk faz) yeniden çalışır. Hatırlanan cevap
    // ve otomatik seçim de bu dala gelir (aynı yönlendirici). Faz 5 düşüşünün rötuşa çevrilmesi (hedef 5) sırası geldiği için geçer.
    const routeGate = fixRouteGate(kind, runtime.state.closed_through);
    // #3: Faz 0'ın deterministik bağımlılık etki-alanını fix payload'ına ekle → Faz 8 codegen AI
    // blast-radius'u grep'siz görür (token + kaçırma). pending.affected Faz 0 D1'de hesaplandı.
    const fixPayload = `Fix request: ${selected.label}\n\nPlan:\n${selected.planSummary}${formatBlastRadius(pending.affected ?? [])}`;
    if (!routeGate.ok) {
      await appendAuditModule(runtime.state.project_root, {
        ts: Date.now(),
        phase: routeGate.rerun as PhaseId,
        event: FIX_ROUTE_REFUSED_EVENT,
        caller: "mycl-orchestrator",
        detail: `kind=${kind} target=${routeGate.target} closed_through=${clampClosedThrough(runtime.state.closed_through)} rerun=${routeGate.rerun} failed=${pending.from_failed_phase ?? "?"} label="${selected.label.slice(0, 80)}"`,
      }).catch((e: unknown) => log.warn("orchestrator", "fix-route-refused yazılamadı", e));
      // Prompt 257: hiçbir faz kapanmamış ve canlı istek yokken düşen faz Faz 1'dir; Faz 1'i yeniden çalıştırmak yer tutucu bir
      // iş açıp düzeltme metnini kaybederdi → düzeltme, kapsamlı düzeltmenin yolundan metnini taşıyan yeni istek olarak açılır.
      const noLiveRequest = resumeOpensNewRequest({
        iterationStartedAt: runtime.state.iteration_started_at,
        hasIntent: Boolean(runtime.state.intent_summary),
        hasCurrentTask: Boolean(runtime.currentTaskId),
      });
      if (routeGate.rerun === 1 && noLiveRequest) {
        await openFixAsNewRequest(
          `🔧 Faz 1 henüz kapanmadı ve açık bir istek yok; düzeltme (**${selected.label}**) yeni bir istek olarak açılıyor.`,
          `MyCL kendi düzeltmesini (${kind}) yeni istek olarak açıyor: Faz 1 kapanmadı ve açık istek yok (kullanıcı isteği değil).`,
          fixPayload,
        );
        return;
      }
      emitChatMessage(
        "system",
        `Faz ${routeGate.rerun} henüz kapanmadı; düzeltme sonraki bir fazda uygulanamaz. Faz ${routeGate.rerun} yeniden çalıştırılıyor.`,
      );
      runtime.state = { ...runtime.state, pending_diagnostic: undefined, updated_at: Date.now() };
      await saveState(runtime.state);
      await startPhase(routeGate.rerun as PhaseId, "fix-route-refused");
      return;
    }
    // Düzeltme dönüşü (prompt 46): geç bir fazın hata analizinden gelen düzeltmesinde ana geçişte tamamlanmış fazlar atlanır.
    // Yalnız bu iterasyonda TEMİZ tamamlanmış fazlar atlanabilir (inceleme bulgusu: kenar çubuğundan Faz 12'ye atlanan
    // iterasyonda Faz 9 hiç koşmamıştı; atlamak "ana geçişte yapıldı" diye yalan söylerdi).
    // Pencere bu İŞİN başlangıcından (ikinci inceleme bulgusu: iptalden sonra yeni iş aynı iteration_started_at'i
    // taşıyabilir → eski işin Faz 9'u sayılırdı). Alt sınır: iterasyon başlangıcı ile son `phase-1-complete`'in
    // büyüğü (her iş Faz 1'den geçer; pencere ancak daralır → kuşkuda atlama yok).
    const allEvents = await readAuditLog(runtime.state.project_root).catch(() => []);
    const lastPhase1 = allEvents.reduce((m, e) => (e.event === "phase-1-complete" && (e.ts ?? 0) > m ? e.ts ?? 0 : m), 0);
    const iterEvents = eventsSince(allEvents, Math.max(runtime.state.iteration_started_at ?? 0, lastPhase1));
    const completedInIteration = new Set<number>(
      iterEvents
        .filter((e) => e.event === `phase-${e.phase}-complete` && classifyCompletionDetail(e.phase, e.detail) === "clean")
        .map((e) => e.phase),
    );
    const fixSkips = fixReturnSkips({
      kind,
      failedPhase: pending.from_failed_phase,
      fromErrorAnalysis: !!pending.from_error_analysis,
      completedInIteration,
    });
    // Prompt 181: kesin kapı düşüşünden (hata analizi) gelen düzeltmede atlanacak faz olmasa da işaret kurulur (boş atlama
    // listesi hiçbir faz atlatmaz) — kapıya dönüşte bütçe istisnası uygulanan düzeltmeyi bir kez ölçebilsin.
    const fixReturn =
      typeof pending.from_failed_phase === "number" &&
      (fixSkips.length > 0 || (!!pending.from_error_analysis && isGatePhase(pending.from_failed_phase)))
        ? { skip_phases: fixSkips, iteration: runtime.state.iteration_count ?? 1, failed_phase: pending.from_failed_phase }
        : undefined;
    if (kind !== plannedKind) {
      emitChatMessage(
        "system",
        `ℹ️ Düzeltme Faz 5'in düşüşü için: "${plannedKind}" planını Faz 5 rötuş kipinde uyguluyorum (bu düzeltmede arka uç ` +
          `yollarına yazılabilir); ardından Faz 5'in CSP taraması ve uygulamanın yanıt verip vermediği yeniden denetlenecek.`,
      );
    }
    if (planKindMissing) {
      // Eski state.json'dan resume: D1 ajanı plan_kind set etmediği bir
      // dönemde kaydedilmiş. Kullanıcıya görünür uyarı + audit trail bırak ki
      // sürpriz scope eskalasyonu fark edilsin.
      log.warn("orchestrator", "planKind missing in option, defaulting to full-stack", {
        label: selected.label,
      });
      emitChatMessage(
        "system",
        "ℹ Eski oturum verisi: plan kapsamı belirsiz, güvenli yola düşüp yeni iterasyon olarak ele alıyorum.",
      );
    }
    // Otomatik seçim (auto_selected_label) audit'te dürüstçe orchestrator olarak görünür.
    const autoSelected = pending.auto_selected_label === selectedText;
    await appendAuditModule(runtime.state.project_root, {
      ts: Date.now(),
      phase: 0,
      event: "debug-fix-selected",
      caller: autoSelected ? "mycl-orchestrator" : "user",
      detail: `label="${selected.label}" kind=${kind}${planKindMissing ? " (defaulted)" : ""}${autoSelected ? " (auto)" : ""} plan_len=${selected.planSummary.length}`,
    });
    // v15.10: fix-güvenlik katmanı TÜM kod fix'lerine (backend + UI). Kod
    // değişiminden ÖNCE checkpoint al → regresyonda rollback hedefi + scoped-gate
    // (fix_checkpoint_ref shouldComputeScope'u tetikler; mekanik gate'ler yalnız
    // değişen dosyalara koşar). Kirli ağaçta atlanır (görünür uyarı), fix ilerler.
    // ui-only'de ilk kod değişimi Faz 5'te → checkpoint advance'ten ÖNCE alınmalı.
    let fixCheckpointRef: string | undefined;
    if (kind === "ui-only" || kind === "backend-only") {
      const cp = await createCheckpoint(runtime.state.project_root);
      if (cp.ok && cp.ref) {
        fixCheckpointRef = cp.ref;
        // 2026-11-27: bu checkpoint düzeltme dizisinin geri dönüş noktası (ilk kurulan kazanır). Eskiden yalnız state'e
        // yazılıyordu; tükenmedeki geri alma, faz başında (kod yokken) kurulan noktaya dönüyordu. Faz başı noktası
        // kalkınca git'li projede hedefsiz kalmasın diye burada kurulur (alınma saati iletiye geçer).
        armFixSeriesRollback({ method: "git", ref: cp.ref, takenAt: Date.now() });
        emitChatMessage(
          "system",
          "📌 Fix öncesi checkpoint alındı — regresyonda otomatik geri alınabilir; mekanik kalite gate'leri değişen dosyalara odaklanacak (scoped).",
        );
      } else {
        // Git yok/kirli → scoped-gate yok AMA yine de geri-alınabilir yedek al (.mycl/backups).
        await snapshotBeforeAutofix(runtime.state.project_root, Date.now());
      }
    }
    if (kind === "ui-only") {
      emitChatMessage(
        "system",
        `🔧 UI fix uygulanıyor: **${selected.label}**\n\nFaz 5 tweak modu başlatılıyor.`,
      );
      runtime.state = {
        ...runtime.state,
        pending_ui_tweak: fixPayload,
        // 2026-11-28: arka uç planı rötuşa çevrildiyse bu istek için Faz 5'in arka uç yasağı kalkar (yalnız bu metinle).
        ui_tweak_allow_backend_for: kind !== plannedKind ? fixPayload : undefined,
        fix_checkpoint_ref: fixCheckpointRef,
        // GERÇEK-APP DOĞRULAMA MARKER'ı (YZLLM 2026-07-21): pipeline sonunda bu fix'in gerçek çalışan uygulamada
        // bug'ı çözdüğünü doğrula (birim-yeşil ≠ app-yeşil). checkpoint marker'da taşınır (fix_checkpoint_ref
        // gate'ten ÖNCE tüketilir). Marker mantığı SAF buildRealAppVerifyMarker'da (test edilir): error-analysis
        // gate-fix → BOŞ (kurulmaz; sentetik repro hedefi + nested'de orijinal marker korunur), aksi → kullanıcı-şikayeti hedefli.
        ...buildRealAppVerifyMarker({
          fromErrorAnalysis: !!pending.from_error_analysis,
          bugReportTr: pending.bug_report_tr,
          rootCauseTr: pending.rootCauseTR,
          fixLabel: selected.label,
          checkpointRef: fixCheckpointRef,
          iteration: runtime.state.iteration_count ?? 1,
        }),
        pending_diagnostic: undefined,
        fix_return: fixReturn,
        current_phase: 4 as PhaseId,
        updated_at: Date.now(),
      };
      await saveState(runtime.state);
      await startPhase(5 as PhaseId, "fix-ui-only"); // prompt 256: sırası geldi (yukarıdaki kapı)
    } else if (kind === "backend-only") {
      emitChatMessage(
        "system",
        `🔧 Backend fix uygulanıyor: **${selected.label}**\n\nFaz 8 (TDD) fix modunda başlatılıyor.`,
      );
      runtime.state = {
        ...runtime.state,
        pending_backend_fix: fixPayload,
        // Prompt 75: kesin kapı (Faz 10+) düşüşünden gelen düzeltmenin kökeni — Faz 8 "önce kırmızı" yerine kapının yeniden
        // koşmasını kanıt sayar. Bu düzeltme metnine bağlı (başka düzeltmeye devredilmez).
        fix_origin:
          pending.from_error_analysis && typeof pending.from_failed_phase === "number" && pending.from_failed_phase >= 10
            ? { failed_phase: pending.from_failed_phase, iteration: runtime.state.iteration_count ?? 1, for_fix: fixPayload }
            : undefined,
        fix_checkpoint_ref: fixCheckpointRef,
        // GERÇEK-APP DOĞRULAMA MARKER'ı (YZLLM 2026-07-21): canlı vaka backend .ts fix'iydi ama UI'dan gözlendi
        // (buildCustomerSearchQuery → /profile boş) → backend-only fix de doğrulanmalı. SAF buildRealAppVerifyMarker
        // (test edilir): error-analysis gate-fix → BOŞ (bkz ui-only dalı — sentetik repro hedefi, gereksiz blok).
        ...buildRealAppVerifyMarker({
          fromErrorAnalysis: !!pending.from_error_analysis,
          bugReportTr: pending.bug_report_tr,
          rootCauseTr: pending.rootCauseTR,
          fixLabel: selected.label,
          checkpointRef: fixCheckpointRef,
          iteration: runtime.state.iteration_count ?? 1,
        }),
        pending_diagnostic: undefined,
        fix_return: fixReturn,
        current_phase: 7 as PhaseId,
        updated_at: Date.now(),
      };
      await saveState(runtime.state);
      await startPhase(8 as PhaseId, "fix-backend-only"); // prompt 256: sırası geldi (yukarıdaki kapı)
    } else {
      // full-stack veya new-iteration — kapsamlı değişiklik, yeni iterasyon (GUARDRAIL 2: `openFixAsNewRequest`).
      await openFixAsNewRequest(
        `🔧 Kapsamlı düzeltme (MyCL — pipeline hatasını gidermek için): **${selected.label}**\n\nYeni iterasyon olarak uygulanıyor.`,
        `MyCL kendi düzeltmesini kapsamlı (${kind}) olduğu için yeni iterasyon olarak uyguluyor (kullanıcı isteği değil).`,
        fixPayload,
      );
    }
    return;
  }

  if (!runtime.controller) {
    emitError("Aktif denetleyici yok", { id });
    return;
  }
  // submitAskqAnswer'ı olan her controller cevabı kabul eder: qa (P1/P2/P9),
  // production (P3/P4/P7) ve v15.8'den beri codegen (P5/P8 doubt-driven eskalasyon).
  if ("submitAskqAnswer" in runtime.controller) {
    runtime.controller.submitAskqAnswer(id, selectedText);
  } else {
    emitError("Aktif faz soru yanıtı kabul etmiyor", { id });
  }
}

/**
 * Sidebar'dan bir faz tıklandığında çağrılır. 2-buton askq emit eder
 * (Çalıştır / Vazgeç). v15.7 (2026-05-28): Deterministik mod — eski
 * "Sadece Çalıştır" seçeneği kaldırıldı. Phase 0 reddedilir. Spec
 * bağımlılığı kontrolü `handleRunPhase` içinde.
 */
// v15.7 (2026-05-25): handleIntentDirect KALDIRILDI — sidebar intent
// button'ları zaten v15.7'de UI'dan silinmişti, frontend bu IPC'yi
// göndermiyor. Backend handler dead code'tu, temizlendi.

/**
 * v15.8 (2026-05-30): Sohbete yazılacak Türkçe faz etiketi ("Faz 16: E2E
 * Testler"). İç "phase-N" adı kullanıcıya sızmasın. i18n yoksa "Faz N" fallback.
 */
function phaseLabelTR(phaseId: number, spec: PhaseSpec): string {
  try {
    const nameTR = t(spec.name_i18n_key, "tr");
    if (nameTR) return `Faz ${phaseId}: ${nameTR}`;
  } catch {
    // i18n yüklenmediyse sade fallback
  }
  return `Faz ${phaseId}`;
}

/**
 * Foreign proje + Faz 5 (orkestratörün "çalıştır" niyeti eşlemesi) + `.mycl/spec.md` YOK = "var olan uygulamayı
 * ÇALIŞTIR" (UI codegen DEĞİL). Foreign proje EDD ile entegre olur, Faz 4 spec.md YAZMAZ → Faz 5 codegen'in ön
 * koşulu (spec) hiç yoktur → eskiden "önce Faz 4'ü tamamla" DEAD-END'i (hiçbir şey çalışmazdı — log teşhisi). Bunun
 * yerine dev-server başlatma yoluna (handleCommandDirect run — deps kurulum/kurtarma/servis dahil) SESSİZCE (silent:
 * çelişkili kuyruk mesajı yok) YÖNLENDİR. @returns true → yönlendirildi (çağıran RETURN etmeli). (YZLLM 2026-07-15)
 */
async function redirectForeignRunToDevServer(phaseId: number): Promise<boolean> {
  if (phaseId !== 5 || !runtime.state || runtime.state.origin !== "foreign") return false;
  const specMdPath = currentSpecPath(runtime.state);
  const hasSpec = await import("node:fs/promises").then((m) =>
    m.access(specMdPath).then(() => true).catch(() => false),
  );
  if (hasSpec) return false; // spec VAR → gerçek UI-build iterasyonu (redirect etme, normal Faz 5 codegen)
  emitChatMessage(
    "system",
    "▶️ Bu yabancı proje zaten kurulu (UI-kurma fazı gerekmez) — çalıştırıyorum…",
  );
  await handleCommandDirect("projeyi çalıştır", "run", { silent: true });
  return true;
}

async function emitPhaseRunAskq(phaseId: number, directRun = false): Promise<void> {
  if (!runtime.state || !runtime.config) {
    emitError("Aktif proje yok", null);
    return;
  }
  if (phaseId === 0) {
    emitChatMessage(
      "system",
      "🐛 Faz 0 (Hata Ayıklama) standalone'dur — tek başına 'çalıştır' ile başlamaz. " +
        "Yaşadığın hatayı/sorunu chat'e yaz; orkestratör otomatik olarak Debug Triage'ı başlatır.",
    );
    return;
  }
  // Prompt 256: ileri bir faz isteği (kenar çubuğu ya da modelin `run_phase` kararı) kapanmamış ilk faza düşer. Çalışan akış
  // ya da bekleyen cevap varken hiçbir şey durdurulmaz/başlatılmaz: yalnız neden söylenir (akış zaten o fazdan sürüyor).
  // Prompt 257: bekleyen cevap dışında istek izinli yolun iki işini korur (`keepForwardPhaseRequest`); faz sırası gelince koşar.
  if (!phaseEntryDecision({ kind: "start", phase: phaseId }, runtime.state.closed_through).ok) {
    const busy = Boolean(runtime.controller) || flowRunningElsewhere();
    if (busy || runtime.state.pending_diagnostic || runtime.pendingPhaseRun) {
      phaseOrderGate({ kind: "start", phase: phaseId }, "run_phase-busy");
      if (busy) await keepForwardPhaseRequest(phaseId as PhaseId);
      else emitChatMessage("system", "Bekleyen bir cevap var. Önce mevcut askq'yu sonuçlandır.");
      return;
    }
    await keepForwardPhaseRequest(phaseId as PhaseId);
    await startPhase(phaseId as PhaseId, "run_phase");
    return;
  }
  if (runtime.controller) {
    // YZLLM 2026-06-11: "kullanıcı zaten Faz 11 yazdı, tekrar yazdırmanın anlamı yok." Kullanıcı hangi fazı
    // istediğini SÖYLEDİ → durunca OTOMATİK o fazdan devam et (yeniden yazdırma/yeniden bastırma YOK).
    // 2026-11-28 (koşu 32): istenen faz ZATEN çalışan fazsa durdurma kurma — durdurulacak bir şey yok; kurulan
    // bayrak faz normal bitince asılı kalıp sonraki bir düşüşü "sen yönlendirdin" sayıyordu.
    // Denetleyicinin sınıfı ve akışın fazı İKİSİ de eşleşmeli: Faz 9 içindeki risk düzeltmesi bir Faz 8 denetleyicisi
    // koşturur; o sırada Faz 8 istemek "zaten çalışıyor" sayılmamalı (inceleme bulgusu).
    if (controllerPhase(runtime.controller) === phaseId && runtime.state.current_phase === phaseId) {
      emitChatMessage("system", `▶️ Faz ${phaseId} zaten çalışıyor — durdurmadım; bitince akış normal sürecek.`);
      return;
    }
    if ("abort" in runtime.controller && typeof runtime.controller.abort === "function") {
      markUserInitiatedAbort();
      _resumePhaseAfterAbort = phaseId as PhaseId;
      _userRedirectPending = phaseId as PhaseId; // hedef faz başlayana kadar yaşar (uzlaştırma korur)
      runtime.controller.abort();
    }
    emitChatMessage(
      "system",
      `⏹ Çalışan fazı durdurdum — durunca **Faz ${phaseId}'den otomatik devam edeceğim** (bir şey yazmana gerek yok).`,
    );
    return;
  }
  // TEK AKIŞ KURALI (2026-11-28): akış sürüyor ama durdurulacak denetleyici yok (mekanik faz / iki faz arası) →
  // buradan faz başlatmak ikinci bir akış olurdu; istek faz sınırına ertelenir.
  if (flowRunningElsewhere()) {
    deferPhaseRequestToBoundary(phaseId as PhaseId);
    return;
  }
  if (
    runtime.state.pending_diagnostic ||
    runtime.pendingPhaseRun
  ) {
    emitChatMessage(
      "system",
      "Bekleyen bir cevap var. Önce mevcut askq'yu sonuçlandır.",
    );
    return;
  }
  const spec = PHASE_SPECS[phaseId as PhaseId];
  if (!spec) {
    emitError(`Faz ${phaseId} spec yok`, null);
    return;
  }
  // Faz TR etiketi i18n'den (ortak yardımcı)
  const label = phaseLabelTR(phaseId, spec);
  if (directRun) {
    // Foreign proje "çalıştır" niyeti Faz 5 (UI codegen) diye eşlendiyse ama app zaten kurulu → dev-server'a yönlendir
    // (yanıltıcı "🚀 Faz 5 çalıştırılıyor" mesajını da ATLA — hiç UI kurmuyoruz). Log teşhisli fix.
    if (await redirectForeignRunToDevServer(phaseId)) return;
    // Agent ZATEN run_phase kararı verdi (kullanıcı "çalıştır" dedi) = AÇIK NİYET →
    // gereksiz onay askq'sı YOK (kardeş aksiyonlar approve_ui/resume_pipeline ile
    // tutarlı; v15.6 "açık niyete askq sorma" prensibi — YZLLM 2026-06-13: "zaten
    // çalıştır dedin ama gereksiz bi soru sordu"). Controller/pending/Faz-0 kontrolleri
    // yukarıda zaten yapıldı → güvenle doğrudan çalıştır.
    emitChatMessage("system", `🚀 **${label}** çalıştırılıyor.`);
    await handleRunPhase(phaseId as PhaseId, "advance");
    return;
  }
  const askqId = `phase-run-${randomUUID()}`;
  runtime.pendingPhaseRun = { askqId, phaseId: phaseId as PhaseId };
  emitChatMessage("system", `🚀 **${label}** — Ne yapayım?`);
  emitAskq({
    id: askqId,
    question: `**${label}** çalıştırılsın mı?`,
    // v15.7 (2026-05-28): Tek deterministik mod. Eski "Sadece Çalıştır" /
    // "Çalıştır ve İlerle" ayrımı askq'dan kaldırıldı (kullanıcı kuralı:
    // "faz geçişlerini deterministik yapalım"). Faz tamamlanınca pipeline
    // otomatik ilerler.
    options: ["✅ Çalıştır", "Vazgeç"],
    multi_select: false,
    allow_other: false,
  });
}

/**
 * Faz çalıştırma — askq cevabı sonrası çağrılır.
 *
 * v15.7 (2026-05-28): "yalnız bu fazı çalıştır" kipi askq'dan kaldırıldı (deterministik geçiş kuralı); prompt 256'da çağrısı
 * olmayan kod yolu da silindi. Tek kip "advance": istenen faz sıra kapısından geçer (ileri istek kapanmamış ilk faza düşer),
 * akış oradan ilerler.
 */
/** Elle faz çalıştırmada spec isteyen fazlar (4/5/6/7/9/10) için spec yok mu? handleRunPhase ile faz sınırı yönlendirmesi
 *  aynı ölçütü kullanır (yönlendirme, başlayamayacak bir faza geçmek için çalışan akışı bitirmesin). */
async function phaseMissingRequiredSpec(phaseId: PhaseId): Promise<boolean> {
  if (!runtime.state || ![4, 5, 6, 7, 9, 10].includes(phaseId)) return false;
  // Prompt 176 A: silinmiş onaylı spec, faz "spec yok" diye engellenmeden önce onaylı kopyadan geri yazılır.
  if (phaseId > 4) {
    await verifyApprovedSpec(runtime.state, phaseId).catch((e: unknown) => log.warn("orchestrator", "onaylı spec denetimi koşamadı", e));
  }
  const specMdPath = currentSpecPath(runtime.state);
  return import("node:fs/promises").then((m) =>
    m.access(specMdPath).then(
      () => false,
      () => true,
    ),
  );
}

async function handleRunPhase(
  phaseId: PhaseId,
  _mode: "advance",
  opts?: {
    /** Prompt 22'nin "durunca oradan devam" zamanlayıcısı: durdurulan AKIŞIN yönlendirmesi, başka akışa taşınmaz. */
    fromAbortResume?: boolean;
  },
): Promise<void> {
  // TEK AKIŞ KURALI (2026-11-28): faz çalıştırma onayı (ya da kenar çubuğu) BAŞKA bir akış sürerken gelirse faz
  // başlatma — aşağıdaki adımlar (zamanlayıcı iptali, current_phase yazımı) çalışan akışın durumunu değiştirirdi.
  // Akışın kendi zincirinden gelen çağrı (yönlendirme sonrası devam, prompt 22) etkilenmez.
  if (flowRunningElsewhere()) {
    if (opts?.fromAbortResume) {
      // Durdurulan akış kapanırken BAŞKA bir akış (kuyruktan çekilen iş) başlamış: yönlendirme o eski akışındı →
      // yeni işe aşılanmaz; görünür düşer ve bayrak asılı kalmaz (kuyruk kilitlenmesin).
      if (_userRedirectPending === phaseId) _userRedirectPending = null;
      emitChatMessage(
        "system",
        `ℹ️ Faz ${phaseId}'e yönlendirme uygulanmadı: durdurduğum akış kapanırken sıradaki iş başladı. Hâlâ istiyorsan Faz ${phaseId}'i yeniden iste.`,
      );
      return;
    }
    deferPhaseRequestToBoundary(phaseId);
    return;
  }
  // MAHKEME HIGH (2026-07-17): kullanıcı elle devam ediyor → bekle-ve-devam zamanlayıcısı iptal
  // (aksi halde reset saatinde insan + zamanlayıcı AYNI fazı iki kez koşturabilirdi).
  cancelLlmOutageWait();
  // Kullanıcı (ya da faz sınırı yönlendirmesi) belirli bir faza yönlendirdi → düzeltme dönüşü terk edildi (prompt 46).
  await clearFixReturn();
  // YÖNLENDİRME BAYRAĞININ OLAĞAN TEMİZLEME NOKTASI. Hedef faz artık gerçekten başlıyor → koruma
  // görevini tamamladı. Başka yerde temizlemek hatayı geri getirir (uzlaştırma yine terminal hata
  // sayar); hiç temizlememek kuyruğu kilitler (iş bir daha pending'e düşmez). Tek istisna (2026-11-28):
  // durdurma TUTMAYINCA `dropStaleUserAbort` yalnız o durdurmanın kendi hedefini temizler (hedef hiç başlamayacak).
  if (_userRedirectPending === phaseId) _userRedirectPending = null;
  if (!runtime.state || !runtime.config) {
    emitError("Aktif proje yok", null);
    return;
  }
  const spec = PHASE_SPECS[phaseId];
  if (!spec) {
    emitError(`Faz ${phaseId} spec yok`, null);
    return;
  }

  // Foreign proje "çalıştır" → Faz 5 codegen değil, var olan app'i çalıştır (askq/sidebar yolu; directRun yolu
  // emitPhaseRunAskq'ta zaten yakalandı). Yönlendirdiyse burada bitir.
  if (await redirectForeignRunToDevServer(phaseId)) return;

  // Prompt 256 (Ümit onayı; Mayıs 2026 "tıkladığım faz current faz olsun" isteğinin yerine geçer): ileri bir faz isteği
  // (kenar çubuğu ya da modelin `run_phase` kararı) kapanmamış ilk faza düşer, nedeni sohbette ve kayıtta söylenir. Geri dönüş bugünkü gibi.
  // Prompt 257: izinli yolun iki işi (yaşa bağlı faz istisnası, kapsama ekleme) korunur; istenen faz sırası gelince koşar.
  if (!phaseEntryDecision({ kind: "start", phase: phaseId }, runtime.state.closed_through).ok) {
    await keepForwardPhaseRequest(phaseId);
    await startPhase(phaseId, "run_phase");
    return;
  }

  // Spec dependency kontrolü — defansif.
  // NOT: bu liste fazın KENDİ bildirdiği önkoşuldan (PhaseSpec.requires) ayrıdır ve bilerek daha
  // geniştir: elle faz çalıştırmada 4/6/9/10 da spec'e dayanır ama o fazlar spec'i ÜRETMEZ ya da
  // kendi controller'ında kontrol eder. Mesaj artık GERÇEKTEN aranan yolu söyler (yanlış yol
  // söyleyen eski metin, var olan bir dosyayı yanlış yerde arattırıp yanlış teşhis ürettirdi).
  if (await phaseMissingRequiredSpec(phaseId)) {
    emitChatMessage("system", specRequiredMessage(phaseId, runtime.state));
    return;
  }

  // Prompt 256: tek kip "ilerle" (çağrısı olmayan "yalnız bu fazı çalıştır" kipi ve onun koşucusu silindi).
  {
    emitChatMessage(
      "system",
      `🚀 **Faz ${phaseId}** başlatılıyor — akış ilerleyecek.`,
    );
    await markUserRequestedPhase(phaseId, false);
    // v15.7 (2026-05-25) BUG FIX: Phase 0 standalone — PHASE_TRANSITIONS[0]=null; phaseId=1 için prevPhase=0 → advanceToNextPhase(0)
    // loop break ederdi. Prompt 257: Faz 1 tek yoldan (`runPhase1InOrder`): canlı istek yoksa iş kuyruktan açılır, varsa isteğin
    // kendi metniyle yeniden koşar.
    if (phaseId === 1) {
      await runPhase1InOrder();
      return;
    }
    // state.current_phase = phaseId - 1 → advanceToNextPhase ardışık olarak
    // phaseId'ye yükseltir ve çalıştırır. Pipeline N → N+1 → ... ilerler.
    const prevPhase = (phaseId - 1) as PhaseId;
    runtime.state = {
      ...runtime.state,
      current_phase: prevPhase,
      updated_at: Date.now(),
    };
    await saveState(runtime.state);
    await advanceToNextPhase(prevPhase, "run_phase", true); // kapıdan yukarıda geçti
    return;
  }
}

/**
 * Kullanıcının bilerek istediği faz (kenar çubuğu ya da modelin `run_phase` kararı; prompt 257'den beri kapının kapanmamış ilk
 * faza düşürdüğü ileri istek de):
 * - Prompt 152: yaşa bağlı faz (prompt 265'ten beri yalnız 17) genç projede de koşar — bir kez, bu yinelemede. İstek yeni bir iş açacaksa (`opensNew`)
 *   istisna o işin yinelemesine bağlanır (`bindAgeGateToNewRequest`; yinelemenin damgası ancak iş başlarken kesinleşir).
 * - v15.7 (2026-05-26): kapsam dışı faz kapsama eklenir; yoksa sırası gelince kapsam dışı diye atlanırdı (kullanıcı niyetine aykırı).
 */
async function markUserRequestedPhase(phaseId: PhaseId, opensNew: boolean): Promise<void> {
  if (!runtime.state) return;
  _userRequestedAgeGatedPhase = AGE_GATED_PHASES.has(phaseId)
    ? { phase: phaseId, iterKey: opensNew ? AGE_GATE_NEXT_REQUEST : ageGateIterKey(runtime.state) }
    : null;
  if (runtime.state.needed_phases && !runtime.state.needed_phases.includes(phaseId)) {
    const updatedScope = [...runtime.state.needed_phases, phaseId].sort((a, b) => a - b);
    runtime.state = { ...runtime.state, needed_phases: updatedScope, updated_at: Date.now() };
    await saveState(runtime.state);
    syncNeededPhases(); // kullanıcı faz ekledi → kapsam vurgusu güncellensin
    log.info("orchestrator", "user-clicked phase added to scope", { phaseId, scope: updatedScope });
  }
}

/**
 * Prompt 257: sıra kapısının kapanmamış ilk faza düşürdüğü ileri istek izinli yolun iki işini korur (`markUserRequestedPhase`) ve
 * sohbette istenen fazın sırası gelince koşacağı söylenir. Kapı isteği Faz 1'e düşürür ve canlı istek yoksa iş kuyruktan yeni
 * istek olarak açılır (`runPhase1InOrder`) → istisna o işe bağlanır.
 */
async function keepForwardPhaseRequest(phaseId: PhaseId): Promise<void> {
  if (!runtime.state) return;
  const opensNew =
    clampClosedThrough(runtime.state.closed_through) === 0 &&
    resumeOpensNewRequest({
      iterationStartedAt: runtime.state.iteration_started_at,
      hasIntent: Boolean(runtime.state.intent_summary),
      hasCurrentTask: Boolean(runtime.currentTaskId),
    });
  await markUserRequestedPhase(phaseId, opensNew);
  emitChatMessage("system", `ℹ️ Faz ${phaseId} isteğin saklandı: fazlar sırayla yürür, Faz ${phaseId} sırası gelince koşacak.`);
}

/**
 * v15.7 (2026-05-27): Faz 16 öncesi Playwright pre-step.
 * Hem advanceToNextPhase loop'unda hem only-run akışında çağrılır.
 *
 * Sıra:
 *   1. Package install (`ensurePlaywrightInstalled`)
 *   2. Scaffold check + otomatik init (`ensurePlaywrightScaffold`)
 *
 * `{ proceed: false, reason }` döndüğünde caller mechanical runner'ı
 * çalıştırmadan skip event yazıp ilerlemeli.
 */
type Phase16Precheck =
  | {
      proceed: true;
      /**
       * Prompt 183: kurulum bildirimi değiştirdi mi (kurulum sonucu `installed` → bildirim ve kilit dosyası). Yalnız iskelet
       * yazılması (`scaffolded`, MyCL'in kendi yeni dosyaları) sayılmaz. `installMessage` kurulumun kendi iletisidir (olay ayrıntısı).
       */
      manifestChanged: boolean;
      installMessage?: string;
    }
  | {
      proceed: false;
      reason: "install_failed" | "scaffold_failed" | "unsupported";
    };

async function ensurePlaywrightForPhase16(
  state: State,
): Promise<Phase16Precheck> {
  if (!state.stack?.startsWith("node-")) {
    log.info("orchestrator", "phase-16 playwright pre-step skipped (non-node stack)", {
      stack: state.stack,
    });
    return { proceed: true, manifestChanged: false };
  }
  emitChatMessage(
    "system",
    "🧪 Playwright kontrol ediliyor (gerekirse kurulum yapılacak)...",
  );
  const ensureRes = await ensurePlaywrightInstalled(
    state.project_root,
    state.stack,
  );
  await appendAuditModule(state.project_root, {
    ts: Date.now(),
    phase: 16,
    event: ensureRes.ok
      ? `playwright-${ensureRes.action}`
      : `playwright-install-failed`,
    caller: "mycl-orchestrator",
    detail:
      ensureRes.message +
      (ensureRes.error ? ` :: ${ensureRes.error.slice(0, 200)}` : ""),
  });
  if (ensureRes.action === "installed") {
    emitChatMessage("system", `✅ ${ensureRes.message}`);
  } else if (ensureRes.action === "already") {
    // Sessizlik düzelt — kullanıcı kontrol sonucunu görsün
    emitChatMessage("system", "✅ Playwright zaten kurulu, kontrol tamam.");
  } else if (ensureRes.action === "failed") {
    emitChatMessage(
      "system",
      `❌ ${ensureRes.message} — Faz 16 muhtemelen başarısız olacak.`,
    );
    return { proceed: false, reason: "install_failed" };
  } else if (ensureRes.action === "unsupported") {
    // FROZEN-GOAL #14: 'unsupported' sessizce skip ediyordu — kullanıcı E2E'nin neden atlandığını görmüyordu.
    // Tek kaynak (her iki caller'ı kapsar): görünür bilgi mesajı (akışı engellemez).
    emitChatMessage("system", "⏭ Faz 16 (E2E) atlandı — bu stack için Playwright/E2E desteklenmiyor (bilgi; akış sürer).");
    return { proceed: false, reason: "unsupported" };
  }

  // Scaffold check + auto-init
  let defaultPort = 5173;
  let devCommand: string | null = null;
  try {
    const profile = await loadProfile(state.stack);
    if (profile?.default_port) defaultPort = profile.default_port;
    // Önden-doğru: dev komutu playwright webServer bloğuna girer → Faz 16 E2E
    // server'ı otomatik başlatır (sarı kalmasın).
    devCommand = profile?.commands?.dev ?? null;
  } catch (err) {
    log.warn("orchestrator", "profile load for default_port failed", err);
  }
  const scaffoldRes = await ensurePlaywrightScaffold(
    state.project_root,
    defaultPort,
    devCommand,
  );
  await appendAuditModule(state.project_root, {
    ts: Date.now(),
    phase: 16,
    event: scaffoldRes.ok
      ? `playwright-scaffold-${scaffoldRes.action}`
      : `playwright-scaffold-failed`,
    caller: "mycl-orchestrator",
    detail:
      scaffoldRes.message +
      (scaffoldRes.error ? ` :: ${scaffoldRes.error.slice(0, 200)}` : ""),
  });
  if (scaffoldRes.action === "scaffolded") {
    emitChatMessage("system", `✅ ${scaffoldRes.message}`);
  } else if (scaffoldRes.action === "failed") {
    emitChatMessage(
      "system",
      `❌ ${scaffoldRes.message}${scaffoldRes.error ? ` (${scaffoldRes.error.slice(0, 120)})` : ""}`,
    );
    return { proceed: false, reason: "scaffold_failed" };
  }
  // "already" → silent (chat'i kirletme)

  // SUNUCU ÖNKOŞULU (2026-09-19, canlı kanıt: cüzdan projesi). E2E çalışan bir uygulamaya bağlanır;
  // bu hazırlık bugüne kadar sunucuyu hiç kendisi başlatmıyordu — tek güvencesi ayar dosyasına
  // `webServer` koymaktı. Ama dosya MyCL imzası taşımıyorsa (kod yazan ajan kendi dosyasını yazdıysa)
  // ona dokunulmuyor. Sonuç: sunucu yok, E2E her seferinde ERR_CONNECTION_REFUSED ile düşüyor ve
  // kanıt taşıyan faz olduğu için akış orada takılıyordu — uygulamada hiçbir sorun yokken.
  // Kaldığı yerden devam eden bir iterasyonda Faz 6 koşmadığı için sunucu hiç ayağa kalkmıyordu.
  // Dosya sunucuyu kendisi yönetiyorsa MyCL KARIŞMAZ (aynı porta iki süreç çakışır). Dosyaya dokunulmaz.
  const pwConfig = await readPlaywrightConfig(state.project_root);
  if (pwConfig !== null && !configManagesServer(pwConfig) && runtime.config) {
    const dev = await ensureDevServerForReview(state, runtime.config, { openBrowser: false, phaseLabel: "Faz 16" });
    await appendAuditModule(state.project_root, {
      ts: Date.now(),
      phase: 16,
      event: dev.ok ? "e2e-dev-server-ready" : "e2e-dev-server-failed",
      caller: "mycl-orchestrator",
      detail: dev.alreadyAlive ? "already_alive" : `started port=${dev.port ?? "?"}`,
    }).catch(() => {});
    // Başlatılamazsa E2E YİNE koşar ve gerçek sonucu verir — tanı zaten görünür basıldı. Burada
    // sessizce atlamak, kanıt taşıyan bir fazın ölçülmeden geçmesi olurdu.
  }

  // v15.8 (2026-05-28): Auth template — .mycl/auth.json placeholder yaz.
  // Smoke test login flow için credentials okuma yeri. Yoksa template + chat
  // hint kullanıcıyı yönlendirir; varsa dokunulmaz.
  const authRes = await ensureAuthTemplate(state.project_root);
  await appendAuditModule(state.project_root, {
    ts: Date.now(),
    phase: 16,
    event: authRes.ok ? `auth-template-${authRes.action}` : "auth-template-failed",
    caller: "mycl-orchestrator",
    detail: authRes.message + (authRes.error ? ` :: ${authRes.error.slice(0, 200)}` : ""),
  });
  if (authRes.action === "written") {
    emitChatMessage("system", authRes.message);
  }
  // "exists" → silent; "failed" → non-blocking (smoke yine çalışsın)

  return ensureRes.action === "installed"
    ? { proceed: true, manifestChanged: true, installMessage: ensureRes.message }
    : { proceed: true, manifestChanged: false };
}

/**
 * Prompt 183/184: Faz 16 hazırlığı bildirimi değiştirdiyse (karar saf `e2eSetupRecheckStep`'te) görünür ileti ve
 * `e2e-setup-recheck` olayı. Kapı döngüsünde (`gateLoop`) ilk seferde "recheck" (çağıran yerel bayrağını işaretler ve Faz 10'dan
 * sürer); aynı döngü koşusunda ikinci kez yalnız not, Faz 16 sürer. Prompt 184: geç düzeltme damgası (`late_fix_recheck_iter`)
 * bu yolda ne okunur ne yazılır; kalıcı durum yazılmaz. Döngü dışında yalnız not (yeniden koşu yok).
 */
async function e2eSetupRecheck(
  state: State,
  pre: Phase16Precheck,
  gateLoop: boolean,
  alreadyRechecked = false,
): Promise<"none" | "recheck"> {
  const step = e2eSetupRecheckStep({ manifestChanged: pre.proceed && pre.manifestChanged, gateLoop, alreadyRechecked });
  if (step === "none") return "none";
  const what = pre.proceed && pre.installMessage ? pre.installMessage : "uçtan uca test bağımlılığı kuruldu";
  await appendAuditModule(state.project_root, {
    ts: Date.now(),
    phase: 16,
    event: "e2e-setup-recheck",
    caller: "mycl-orchestrator",
    detail: `decision=${step} changed=dependency-manifest,lockfile install="${what.replace(/\s+/g, " ").slice(0, 160)}"`,
  }).catch(() => {});
  if (step === "recheck") {
    emitChatMessage(
      "system",
      "🔁 Faz 16 hazırlığı uçtan uca test bağımlılığını kurdu; bağımlılık bildirimi ve kilit dosyası değişti. Önceki kesin kapılar Faz 10'dan bir kez yeniden koşuyor.",
    );
    return "recheck";
  }
  emitChatMessage(
    "system",
    gateLoop
      ? "ℹ️ Faz 16 hazırlığı bağımlılık bildirimini yine değiştirdi; kapılar bu akışta kurulum nedeniyle zaten bir kez yeniden koştu — yeniden koşmuyor, Faz 16 sürüyor."
      : "ℹ️ Faz 16 hazırlığı uçtan uca test bağımlılığını kurdu; bağımlılık bildirimi ve kilit dosyası değişti. Bu yolda önceki kapılar yeniden koşmuyor.",
  );
  return "none";
}

/**
 * v15.8 (2026-05-30): Faz 16 (E2E) geçtikten sonra DÜRÜST not. "geçti" tek
 * başına yanıltıcı — MyCL yalnızca çıkış kodu sıfır mı bakıyor. Gerçekte ne
 * doğrulandığını söyle: yer tutucu duman testi mi, giriş yapıldı mı.
 * Fail-safe: hata olursa sessiz (not eklemez, akışı bozmaz).
 */
async function emitPhase16HonestyNote(state: State): Promise<void> {
  try {
    const v = await assessPhase16Verification(state.project_root);
    const notes: string[] = [];
    if (v.smokeKind === "placeholder") {
      notes.push(
        "Çalışan test MyCL'in oluşturduğu **genel bir sayfa açılış kontrolü** — senin özel isteğini (örneğin belirli bir özelliğin gerçekten çalışması) test etmez.",
      );
    }
    if (v.authStatus === "placeholder") {
      notes.push(
        "Giriş yapılmadı (giriş bilgisi hâlâ yer tutucu); yalnızca giriş öncesi sayfa görüldü. Gerçek giriş için `.mycl/auth.json`'daki kullanıcı adı ve şifreyi doldur.",
      );
    }
    if (notes.length > 0) {
      emitChatMessage("system", "ℹ️ Dürüst not: " + notes.join(" "));
    }
  } catch (err) {
    log.warn("orchestrator", "phase-16 honesty note failed", err);
  }
}

/**
 * v15.8 (2026-05-30): Akış sonu dürüst özet. İstenen niyet ile gerçekte ne
 * doğrulandığını karşılaştırır; her şey gerçek doğrulanmadıysa açıkça söyler
 * (yanlış "tamamlandı" hissi verme). Fail-safe.
 */
async function emitPipelineEndSummary(state: State): Promise<HarnessVerdict | null> {
  let verdictOut: HarnessVerdict | null = null;
  try {
    const intent = (state.intent_summary ?? "").trim();
    const v16 = await assessPhase16Verification(state.project_root);
    // DÜRÜST hüküm (YZLLM'in #1 endişesi: "sessizce TAMAMLANDI deme"). Mekanik
    // gate'ler (Faz 10-17) SOFT — patlasa bile orkestratör `phase-N-complete`
    // (soft_complete_after_fail) yazıp devam eder. computeVerdict audit'ten
    // gerçeği çıkarır: gate-fail veya güvenlik-skip varsa hüküm PASS değildir.
    let verdict: HarnessVerdict | null = null;
    let runEvidence: ReturnType<typeof collectRunEvidence> | null = null;
    let verificationGaps: string[] | undefined;
    let featureVerified = false;
    let scopeQuestions: ScopeQuestionCounts | undefined; // prompt 224
    let oldTestsChanged: OldTestChange[] = []; // prompt 247
    let adversarialRemoved: string[] = []; // prompt 252
    try {
      // SARI-GATE KÖK FIX (YZLLM 2026-06-20, canlı remax_BO iter#2 bulgusu): verdict YALNIZ BU İTERASYONUN
      // olaylarına baksın. audit.jsonl append-only + tüm iterasyonları tutar → eski computeVerdict TÜM log'u
      // okuyup ÖNCEKİ iterasyonun gate-fail'lerini (örn. iter#1'de sarı kalan Faz 11/12/16) BU iterasyona
      // taşıyordu → gate gerçekte temiz geçse bile "yine sarı"/PARTIAL. iteration_started_at'tan itibaren süz
      // (genuine bu-iterasyon fail'i pencere içinde kalır → doğru sarı). İlk-ever (set yok) → tümü (geriye-uyumlu).
      // Prompt 174 B: akış sonu eski test emniyeti — onaysız değişen ya da silinen eski test varsa düşüş olayı yazılır (hüküm
      // aşağıda bu kayıttan hesaplanır → PASS olamaz). Hesaplanamazsa görünür not, düşüş yok.
      // Prompt 176 A: hükümden önce onaylı spec ile dosya karşılaştırılır (değişmişse onaylı içerik geri yazılır, görünür).
      // Hükümden sonraki akış sonu belge adımları (devs-finalize, devs-spec-refresh) bu denetimden geçmez.
      await verifyApprovedSpec(state, 17).catch((err) => {
        log.error("orchestrator", "onaylı spec denetimi koşamadı", err);
        emitChatMessage("system", `⚠️ Onaylı spec denetimi koşamadı: ${String(err).slice(0, 160)}`);
      });
      await runOldTestGuard(state).catch((err) => {
        log.error("orchestrator", "eski test emniyeti koşamadı", err);
        emitChatMessage("system", `⚠️ Eski test emniyeti koşamadı: ${String(err).slice(0, 160)}`);
      });
      // Prompt 175 + 176 B: akış sonu kural susturma ve ölçü ayarı emniyeti — onaysız eklenen susturma işareti ya da gevşetilen
      // ölçü ayarı varsa türü başına düşüş olayı (hüküm PASS olamaz).
      const integrity = await runRequestIntegrityGuard(state).catch((err) => {
        log.error("orchestrator", "kural susturma ve ölçü ayarı emniyeti koşamadı", err);
        emitChatMessage("system", `⚠️ Kural susturma ve ölçü ayarı emniyeti koşamadı: ${String(err).slice(0, 160)}`);
        return null;
      });
      // Prompt 162 / 180: mühürlü yapı planı varsa plana uyum, yoksa iş paketi kapsaması — aynı farktan; yalnız ölçüm (hükme
      // etkisi yok). İkisi de yoksa olay yazılmaz.
      await recordWorkPacketCoverage(state, integrity);
      const ledgerBefore = await verifyLedger(auditLogPath(state.project_root));
      const allEvents = await readAuditLog(state.project_root);
      // BOŞ-BUILD KORUMASI (2026-06-24): deliverable üretilmediyse (Faz 5 yanlış atlandı vb.) hüküm FAIL —
      // gate'ler yoklukta sahte-geçip "yeşil" demesin.
      const deliverableExists = await hasDeliverable(state.project_root);
      // KAYIT BÜTÜNLÜĞÜ (2026-09-10): hüküm bu kayıttan üretiliyor → önce kaydın kendisi doğrulanır.
      // "çapa yok" KURCALAMA DEĞİLDİR (bu özellikten önce başlamış projeler) → eski davranış sürer.
      const anchor = await verifyAuditAnchor(state.project_root);
      if (anchor.status === "tampered") {
        emitChatMessage(
          "system",
          `⛔ Çalışma kaydının bütünlüğü doğrulanamadı (${anchor.file}): ${anchor.reason}. Bu koşu yeşil sayılamaz.`,
        );
      }
      // SÜREÇ İÇİ TANIK (2026-11-26): çapa iterasyon BAŞINDA alınır → bu iterasyonun satırlarını (hükmün
      // asıl girdisi) kapsamaz ve ev dizinindeki dosyası hapis dışı koşan proje komutlarınca yazılabilir.
      // Bellekteki tanık ikisini de kapatır. "no-ledger" KURCALAMA DEĞİLDİR (bu süreç henüz yazmadı).
      // Defter yukarıda (allEvents) okunmadan ÖNCE de doğrulandı (ledgerBefore) → "okuma anında sahte,
      // doğrulamadan önce eski hâline getir" penceresi iki doğrulamanın arasına sıkışır.
      const ledger = await verifyLedger(auditLogPath(state.project_root));
      const acceptedLedger = await verifyLedger(acceptedFindingsPath(state.project_root));
      const ledgerProblem =
        ledgerBefore.status === "tampered"
          ? { file: ".mycl/audit.log", reason: ledgerBefore.reason }
          : ledger.status === "tampered"
            ? { file: ".mycl/audit.log", reason: ledger.reason }
            : acceptedLedger.status === "tampered"
              ? { file: ".mycl/accepted-findings.jsonl", reason: acceptedLedger.reason }
              : null;
      // Doğrulama YAPILAMADIYSA sessiz geçme (KATI #4): hüküm değişmez (kurcalama kanıtı yok) ama
      // "bu koşuda süreç içi tanık konuşmadı" kayda düşer.
      if (ledger.status === "busy" || ledger.status === "no-ledger") {
        log.warn("orchestrator", "süreç içi kayıt tanığı bu koşuda doğrulama yapamadı", { status: ledger.status });
      }
      // Çapa zaten aynı uyarıyı verdiyse ikinci kez basma (tek sorun → tek satır).
      if (ledgerProblem && anchor.status !== "tampered") {
        emitChatMessage(
          "system",
          `⛔ Çalışma kaydının bütünlüğü doğrulanamadı (${ledgerProblem.file}): ${ledgerProblem.reason}. Bu koşu yeşil sayılamaz.`,
        );
      }
      const iterEvents = eventsSince(allEvents, state.iteration_started_at ?? 0);
      // Özet ve hüküm AYNI girdiden (prompt 48): "isteğin kendisi sınandı mı" boşlukları tek saf işlevden.
      verificationGaps = featureVerificationGaps(iterEvents, v16);
      featureVerified = iterEvents.some((e) => e.event === "realapp-verify-pass");
      verdict = computeVerdict(iterEvents, {
        deliverableExists,
        ...(anchor.status === "tampered" || ledgerProblem ? { auditTampered: true } : {}),
        verificationGaps,
        projectType: state.project_type,
      });
      // Çalışma kanıtı: hepsi ZATEN üretilen sinyaller; tek yaptığımız bir satırda toplamak.
      runEvidence = collectRunEvidence(iterEvents);
      // Prompt 224: kapsam dışı koruma bulgularının sayıları (Faz 9'un `risk-scope-question` kayıtlarından; bu istek).
      scopeQuestions = scopeQuestionCounts(scopeQuestionRecords(iterEvents, 0));
      // Prompt 247: bu istekte değişen eski testler (kapı düzeltmesi ve Faz 9 onayı).
      oldTestsChanged = oldTestChanges(iterEvents);
      // Prompt 252: bu istekte geçersiz sayılıp kaldırılan düşman testleri.
      adversarialRemoved = removedAdversarialTests(iterEvents);
    } catch (err) {
      // Pipeline-sonu hüküm (sessiz-fallback denetimi): audit okunamazsa verdict null kalır → özet hükümsüz.
      // log.warn→log.error + GÖRÜNÜR (kullanıcı gate sonuçlarını elle kontrol etsin).
      log.error("orchestrator", "pipeline-sonu hüküm (verdict) hesaplanamadı (audit okunamadı)", err);
      emitChatMessage("system", "⚠️ Pipeline sonu hükmü hesaplanamadı (audit okunamadı) — gate sonuçlarını elle kontrol et.");
    }
    // Token okuma kendi içinde fail-safe — okunamazsa boş döküm (özet yine çıkar).
    let costs: Awaited<ReturnType<typeof readCosts>> = [];
    try {
      costs = await readCosts(state.project_root);
    } catch (err) {
      log.warn("orchestrator", "cost summary failed (non-blocking)", err);
    }
    emitChatMessage(
      "system",
      buildPipelineEndLines({
        intent,
        v16,
        verdict,
        costs,
        ...(runEvidence ? { evidence: runEvidence } : {}),
        ...(verificationGaps ? { verificationGaps, featureVerified } : {}),
        ...(scopeQuestions && scopeQuestions.total > 0 ? { scopeQuestions } : {}),
        ...(oldTestsChanged.length > 0 ? { oldTestsChanged } : {}),
        ...(adversarialRemoved.length > 0 ? { removedAdversarialTests: adversarialRemoved } : {}),
      }).join("\n"),
    );
    // Frontend'e yapılandırılmış hüküm — sidebar başarısız gate'lere ⚠️ bassın,
    // header kısmî/başarısız çipi göstersin (ordinal ✅ "sessiz yeşil" yalanını düzeltir).
    if (verdict) {
      emit("pipeline_end", {
        verdict: verdict.verdict,
        gateFailures: verdict.gateFailures.map((g) => g.phase),
        securitySkipped: verdict.securitySkipped,
        realAppSkipped: verdict.realAppSkipped,
        blockedTools: verdict.blockedTools,
      });
    } else {
      // FROZEN-GOAL #16: verdict hesaplanamadı (audit okunamadı; üstte görünür uyarı verildi) → pipeline_end
      // emit EDİLMEZSE frontend pipelineVerdict null kalır → sidebar chip yok → SESSİZ FALSE-GREEN izlenimi.
      // Bilinen non-green değerle (PARTIAL) emit et: chip "tam doğrulanmadı" göstersin.
      emit("pipeline_end", { verdict: "PARTIAL", gateFailures: [], securitySkipped: [] });
    }
    verdictOut = verdict;
  } catch (err) {
    // FROZEN-GOAL #15: özet üretimi patlarsa eski kod yalnız log.warn yapıyordu → kullanıcı pipeline'ın
    // hükümsüz bittiğini hiç görmüyordu (sessiz). Görünür kıl.
    log.error("orchestrator", "pipeline end summary failed", err);
    emitChatMessage("system", "⚠️ Pipeline sonu özeti üretilemedi — gate sonuçlarını elle kontrol et.");
  }
  // Prototip kaydı AYNI hükmü kullanır (prompt 48): özetin PASS demediği koşu "yeşil" prototip olmaz.
  return verdictOut;
}

// v15.1.4: dispatch switch IpcRouter sınıfına taşındı. Handler'lar register
// edilir; ipc-router.ts kind→handler map + dispatch logic'i sağlar. Index.ts
// burada sadece register call'ları + handler tanımları (runtime closure).
const ipcRouter = new IpcRouter();
ipcRouter.register("ping", (data: unknown) =>
  emit("pong", { ts: Date.now(), echo: data ?? null }),
);
ipcRouter.register("open_project", async (data: unknown) => {
  const d = data as { path?: string; integrate?: boolean } | undefined;
  // Proje değişiyor → önceki projeye ait bekleyen command_direct'ler bayat → at.
  commandDirectQueue.clear();
  await handleOpenProject(String(d?.path ?? ""), d?.integrate === true);
});
ipcRouter.register("user_message", async (data: unknown) => {
  const d = data as { text?: string; keep_running?: boolean } | undefined;
  // Prompt 196: Kayıtlar görünümünden gelen fikir `keep_running` taşır; sohbet kutusundan gelen ileti taşımaz (yolu aynen).
  await handleUserMessage(String(d?.text ?? ""), { keepRunning: d?.keep_running === true });
});
// YZLLM 2026-06-16: SORU modu — composer toggle açıkken mesaj BU yoldan gelir (user_message DEĞİL) →
// salt-okunur danışma, pipeline'a hiç girmez (ayrı handler; user_message akışı değişmez, regresyon yok).
ipcRouter.register("ask_question", async (data: unknown) => {
  const d = data as { text?: string } | undefined;
  await handleAskQuestion(String(d?.text ?? ""));
});
// YZLLM 2026-06-26 (req 4): Orkestra paneli composer'ı → KALICI YÖNERGE (görev değil). Orkestratör benimser/itiraz eder.
ipcRouter.register("orchestrator_directive", async (data: unknown) => {
  const d = data as { text?: string } | undefined;
  await handleOrchestratorDirective(String(d?.text ?? ""));
});
// SORU modu aç/kapa (YZLLM 2026-06-19): her geçişte oturum geçmişini SİL ("kapatınca tamamen silinir").
// Açılışta chat'e hatırlatma bas. (Frontend toggle bu eventi gönderir.)
ipcRouter.register("set_question_mode", async (data: unknown) => {
  const d = data as { enabled?: boolean } | undefined;
  questionModeHistory = []; // aç VEYA kapa → geçmiş tamamen silinir (gizlilik + temiz bağlam)
  if (d?.enabled === true) {
    emitChatMessage(
      "system",
      "💬 Soru modu açık — soru modunda konuştuklarımız, soru modunu kapattığınızda tamamen silinir.",
    );
  }
});
ipcRouter.register("command_direct", async (data: unknown) => {
  const d = data as { text?: string; intent_kind?: string } | undefined;
  // intent_kind UI butonundan zorunlu; eski kayıtlarda yoksa "run" fallback.
  const intentKindRaw = String(d?.intent_kind ?? "run");
  const validKinds = ["run", "test", "build", "install", "lint"] as const;
  type Kind = (typeof validKinds)[number];
  const intentKind: Kind = (validKinds as readonly string[]).includes(intentKindRaw)
    ? (intentKindRaw as Kind)
    : "run";
  await handleCommandDirect(String(d?.text ?? ""), intentKind);
});
ipcRouter.register("phase_run_request", async (data: unknown) => {
  const d = data as { id?: number } | undefined;
  await emitPhaseRunAskq(Number(d?.id ?? 0));
});
// WP4 DAST: 🛡️ buton — yalnız açıklama+onay askq'ı açar (handleRunDastRequest);
// tarama onay sonrası handleAskqAnswer pendingDast branch'inde çalışır.
ipcRouter.register("run_dast", async () => {
  await handleRunDastRequest();
});
// v15.7 (2026-05-25): intent_direct IPC kaldırıldı — frontend sidebar
// intent button'ları artık yok, bu handler dead code'tu.
ipcRouter.register("askq_answer", async (data: unknown) => {
  const d = data as { id?: string; selected?: unknown; revise_notes?: unknown } | undefined;
  const raw = d?.selected;
  const selected: string | string[] = Array.isArray(raw)
    ? raw.map(String)
    : String(raw ?? "");
  // Prompt 260: onay sorusunun revize notları sorunun kimliğiyle bırakılır; onay yeri kendi sorusunun kimliğiyle alır
  // (revise-notes.ts). Not yoksa yuva boşalır ve "Revize" seçilmişse onay yeri "Ne değişsin?" diye sorar.
  stashReviseNotes(String(d?.id ?? ""), parseReviseNotes(d?.revise_notes));
  await handleAskqAnswer(String(d?.id ?? ""), selected);
  // Yeniden-inceleme round-4 #2: bazı askq dalları (phase-scope "Vazgeç", hata
  // "İş listesine kaydet") parkı pipeline'ı İLERLETMEDEN çözer → advanceToNextPhase
  // finally tetiklenmez + handleAskqAnswer handleUserMessage'dan geçmez → çalışan
  // kuyruk işi orphan kalır + kuyruk durur. Burada reconcile (guard'lı: pipeline
  // koşuyor/parklıysa no-op) orphan'ı uzlaştırır + bekleyeni sürdürür.
  await reconcileAndDrainTasks().catch((e: unknown) =>
    log.error("orchestrator", "askq sonrası kuyruk uzlaştırma hatası", e),
  );
});
// 🧪 Full Test (2026-07-16): buton yalnız onay askq'ı açar; koşum handleAskqAnswer
// pendingFullTest dalında (DAST deseni — onay baypası imkânsız).
ipcRouter.register("run_full_test", async () => {
  await handleRunFullTestRequest();
});
// ⏹ Full Test iptal (2026-07-22): işlevsel doğrulama uzun sürebilir → kullanıcı "İptal"e basınca
// çalışan özellik bitince kalan özellikler atlanır. Full Test lock TUTMAZ + IPC dispatch await'siz
// (app.ts) → bu handler Full Test askıdayken concurrent çalışıp AbortController'ı tetikler.
ipcRouter.register("cancel_full_test", async () => {
  if (runtime.fullTestAbort && !runtime.fullTestAbort.signal.aborted) {
    runtime.fullTestAbort.abort();
    emitChatMessage("system", "⏹ Full Test iptal ediliyor — çalışan özellik bitince kalanlar atlanacak.");
  }
});
// 🔧 Bakım Turu (2026-07-16): aynı desen — buton onay askq'ı açar.
ipcRouter.register("run_maintenance", async () => {
  await handleRunMaintenanceRequest();
});
// 🧾 Özet (2026-07-19): sohbet geçmişini önemli yerleri atlamadan Türkçe özetler (salt okuma;
// orkestratör rolü — dil hattına uygun, main'e hiçbir şey gitmez). Fire-and-forget: pipeline'ı bloklamaz.
ipcRouter.register("summarize_chat", async () => {
  if (!runtime.state || !runtime.config) {
    // MAHKEME MEDIUM (2026-07-19): chat_message YERİNE özet kanalı — özet asla sohbete/history'ye yazmaz.
    emit("chat_summary", { state: "error", message: "Özet için önce bir proje aç." });
    return;
  }
  const summaryRoot = runtime.state.project_root;
  void runChatSummary(runtime.config, summaryRoot, () => runtime.state?.project_root === summaryRoot);
});
// 🗺️ Plan Modu (2026-07-16): composer pili — AÇIKKEN kullanıcı mesajları plana çevrilir.
ipcRouter.register("set_plan_mode", async (data: unknown) => {
  const d = data as { enabled?: boolean } | undefined;
  const on = d?.enabled === true;
  setPlanMode(on);
  // MAHKEME MEDIUM (2026-07-16): mod KAPATILINCA bekleyen revizyon durumu da temizlenmeli —
  // yoksa kullanıcı modu kapattığı hâlde sonraki mesajı sessizce plan revizyonuna gidiyordu.
  if (!on) runtime.pendingPlanEdit = null;
  log.info("orchestrator", "plan mode", { enabled: on });
});
ipcRouter.register("save_api_keys", async (data: unknown) => {
  await handleSaveApiKeys(data as Partial<ApiKeys>);
});
ipcRouter.register("check_config", async () => {
  await emitConfigStatus();
});
ipcRouter.register("list_models", async (data: unknown) => {
  const d = data as { which?: string; force?: boolean } | undefined;
  await handleListModels(
    (d?.which as "translator" | "main") ?? "translator",
    Boolean(d?.force),
  );
});
ipcRouter.register("save_settings", async (data: unknown) => {
  await handleSaveSelectedModels(
    data as SelectedModels & { effort?: string; backends?: Partial<AgentBackends> },
  );
});
ipcRouter.register("read_selected_models", async () => {
  await handleReadSelectedModels();
});
// Denetim Ajanı (YZLLM 2026-06-11): sorularla orkestratörü denetle → rapor → MyCL-içi çözülebilirler
// vs kaynak-kodu-değişikliği gerekenler ayrımı → chat. NOT (2026-07-03): 🕵️ Kalite Kontrol butonu
// UI'dan kaldırıldı; bu handler bilinçli korunuyor (event tetiklenirse akış aynen koşar).
ipcRouter.register("start_quality_audit", async (data: unknown) => {
  if (!runtime.state || !runtime.config) {
    emitError("Aktif proje yok", null);
    return;
  }
  // YZLLM 2026-06-12 ("paralel-güvenli işi kaynak varsa başlat"): denetim ajanı faz çalışırken serbest koşar
  // (paralel-güvenli) ama AYNI ağır ajanı ikinci kez başlatma — çift-tık re-entrancy guard (DAST'taki gibi).
  if (_qualityAuditRunning) {
    emitChatMessage("system", "🕵️ Bir kalite denetimi zaten sürüyor — bitmesini bekle.");
    return;
  }
  _qualityAuditRunning = true;
  try {
    await runQualityAuditFlow(data);
  } finally {
    _qualityAuditRunning = false;
  }
});
let _qualityAuditRunning = false;
async function runQualityAuditFlow(data: unknown): Promise<void> {
  if (!runtime.state || !runtime.config) return;
  const questions = String((data as { questions?: unknown })?.questions ?? "").trim() || DEFAULT_QUALITY_QUESTIONS;
  const res = await runQualityAudit(runtime.config, runtime.state, questions);
  if (!res) return;
  // Raporu göster (TR).
  emitChatMessage("system", `🕵️ **Denetim Raporu**\n\n${res.reportTr}`);
  const rep = res.report;
  if (rep) {
    // Orkestratör triage: MyCL-içi ele alınabilirler (runtime) vs kaynak-kodu (geliştiriciye iletilecek).
    if (rep.fixable_in_mycl.length) {
      emitChatMessage(
        "system",
        `✅ **MyCL içinde ele alabileceklerim:**\n` + rep.fixable_in_mycl.map((x) => `• ${x}`).join("\n"),
      );
    }
    if (rep.needs_source_change.length) {
      emitChatMessage(
        "system",
        `🔧 **Bunları yapabilmem için kaynak kodumun geliştirilmesi gerekiyor** (kopyalayıp geliştiriciye/Claude'a yapıştırabilirsin):\n\n` +
          rep.needs_source_change.map((x, i) => `${i + 1}. ${x}`).join("\n"),
      );
    }
    if (!rep.fixable_in_mycl.length && !rep.needs_source_change.length) {
      emitChatMessage("system", "✅ Denetim temiz — bu koşuda kayda değer bir kalite sorunu bulunmadı.");
    }
  }
}
// v15.7 (2026-05-25): Feature flags IPC
ipcRouter.register("save_features", async (data: unknown) => {
  await handleSaveFeatures(data as Partial<import("./config.js").FeatureFlags>);
});
ipcRouter.register("read_features", async () => {
  await handleReadFeatures();
});
// Prompt 233: Faz 8 kod yazarı ayarı ve Ollama'nın model listesi (model adı hiçbir yere sabit yazılmaz).
ipcRouter.register("read_phase8_writer", async () => {
  await handleReadPhase8Writer();
});
ipcRouter.register("save_phase8_writer", async (data: unknown) => {
  await handleSavePhase8Writer((data ?? {}) as Partial<Phase8WriterConfig>);
});
ipcRouter.register("list_ollama_models", async (data: unknown) => {
  const url = String((data as { url?: unknown } | undefined)?.url ?? "").trim().replace(/\/+$/, "");
  const res = /^https?:\/\/\S+$/.test(url) ? await listOllamaModels(url) : { ok: false as const, error: "adres http:// ya da https:// ile başlamalı" };
  emit("ollama_models", res.ok ? { url, ok: true, models: res.models } : { url, ok: false, models: [], error: res.error });
});
ipcRouter.register("run_context_trim_doctor", async () => {
  await handleRunContextTrimDoctor();
});
ipcRouter.register("list_phases", () => {
  handleListPhases();
});
ipcRouter.register("abort_phase", () => {
  if (!runtime.controller && _structurePlanStep) {
    // Prompt 180: yapı planı adımı (fazlar arası) — süren çağrı bitince yeni çağrı başlamaz; plan çıkmaz, akış iş paketiyle sürer.
    _structurePlanStep.stop = true;
    emitChatMessage("system", "⏹ Yapı planı durduruluyor: süren çağrı bitince yeni çağrı başlamaz; plan çıkmadan iş paketiyle sürüyorum.");
    return;
  }
  if (!runtime.controller) {
    emitChatMessage("system", "Abort: aktif faz yok.");
    return;
  }
  if ("abort" in runtime.controller && typeof runtime.controller.abort === "function") {
    log.info("orchestrator", "abort_phase", {
      phase: runtime.state?.current_phase,
    });
    // YZLLM 2026-06-11: durdur-butonu = KULLANICI kesmesi — başarısızlık DEĞİL. Bu bayrak olmadan failPhase
    // kesmeyi gerçek hata sanıp escalation'a kaydediyordu (rapor %0'larla doldu) + analiz başlatıyordu.
    markUserInitiatedAbort();
    runtime.controller.abort();
    emitChatMessage(
      "system",
      `Abort sinyali gönderildi (Faz ${runtime.state?.current_phase}). Mevcut tur tamamlanınca durur.`,
    );
  } else {
    emitError("Aktif denetleyici durdurmayı desteklemiyor", null);
  }
});
ipcRouter.register("load_messages", async (data: unknown) => {
  await handleLoadMessages(
    data as { since_ts: number; until_ts?: number; limit: number },
  );
});
// Token-timeline: proje açılışında/yenilemede tüm faz-cost geçmişini frontend'e ver
// (cost_phase canlı emit'i yalnız BU session'ın fazlarını taşır; load_costs geçmişi de getirir).
ipcRouter.register("load_costs", async () => {
  if (!runtime.state?.project_root) {
    emit("cost_history", { costs: [] });
    return;
  }
  try {
    const costs = await readCosts(runtime.state.project_root);
    emit("cost_history", { costs });
    // Panel açılışında öngörüyü de ver (naif avg×17 yerine per-faz medyan tahmini).
    emit("cost_forecast", { forecast: predictPipelineCost(costs, Array.from({ length: 17 }, (_, i) => i + 1)) });
  } catch (err) {
    log.warn("orchestrator", "load_costs failed", err);
    emit("cost_history", { costs: [] });
  }
});
// Prompt 196 (ikinci kısım): 📜 Kayıtlar görünümü — `.mycl/` kayıtlarını zaman sırasıyla verir; arama dosyaların tamamında
// yapılır, yanıt en yeni satırlarla sınırlıdır ve sınır yanıtta yazılır. Okuma hatası görünür (yanıtın hata listesi).
ipcRouter.register("load_logs", async (data: unknown) => {
  const query = String((data as { query?: unknown } | undefined)?.query ?? "");
  if (!runtime.state?.project_root) {
    emit("logs_loaded", { query, rows: [], matched: 0, errors: ["Kayıtları görmek için önce bir proje aç."] });
    return;
  }
  try {
    emit("logs_loaded", await readLogView(runtime.state.project_root, query));
  } catch (err) {
    emit("logs_loaded", { query, rows: [], matched: 0, errors: [`Kayıtlar okunamadı: ${(err as Error).message}`] });
  }
});
ipcRouter.register("shutdown", () => {
  gracefulShutdown("ipc-shutdown");
});
// v15.7 (2026-05-24): iş kuyruğu IPC handler'ları
ipcRouter.register("task_queue_add", async (data: unknown) => {
  await handleTaskQueueAdd(data as { text: string });
});
ipcRouter.register("task_queue_remove", async (data: unknown) => {
  await handleTaskQueueRemove(data as { id: string });
});
// v15.13 (saha 3/5): Oto-cevap toggle (Orkestrator yanındaki checkbox).
ipcRouter.register("set_auto_answer", (data: unknown) => {
  setAutoAnswerSuggested((data as { enabled?: boolean } | undefined)?.enabled === true);
});
// Duraklat/Devam (YZLLM 2026-06-13): paused=true → yeni LLM çağrıları bir sonraki
// sınırda bekler (in-flight tur tamamlanır); paused=false → kaldığı yerden devam.
ipcRouter.register("set_paused", (data: unknown) => {
  setPaused((data as { paused?: boolean } | undefined)?.paused === true);
});

async function dispatch(msg: IncomingCommand): Promise<void> {
  await ipcRouter.dispatch(msg);
}

/**
 * `<project>/.mycl/history.log`'tan geçmiş event chunk'ı yükler ve UI'a
 * `history_chunk` event'i olarak yollar. Boot'ta App.tsx 48h initial load,
 * sonra ChatPanel üst-scroll 24h chunk lazy-load çağırır.
 */
async function handleLoadMessages(input: {
  since_ts: number;
  until_ts?: number;
  limit: number;
}): Promise<void> {
  if (!runtime.state?.project_root) {
    emit("history_chunk", {
      events: [],
      older_available: false,
      oldest_returned_ts: 0,
    });
    return;
  }
  try {
    const result = await loadHistoryMessages(runtime.state.project_root, input);
    emit("history_chunk", result);
  } catch (err) {
    log.warn("orchestrator", "load_messages failed", err);
    emit("history_chunk", {
      events: [],
      older_available: false,
      oldest_returned_ts: 0,
    });
  }
}

// v15.1 Core: main() boot logic'i App'e taşındı. Module-global state
// (runtime.state/runtime.config/runtime.controller) hâlâ index.ts'de — v15.1.1'de
// App instance field'larına alınacak. Şu an composition root + DI hazırlığı.
async function main(): Promise<void> {
  // İş 6 (YZLLM 2026-06-20): GLOBAL logları (~/.mycl) 6 aydan eski satırlardan buda — PROJE
  // logları (<proje>/.mycl) ASLA silinmez. Fail-soft, non-blocking (boot'u geciktirmez).
  void pruneOldLogs(globalConfigDir()).catch(() => {});
  // HIZLI OTURUMLAR (2026-07-18): budama yalnız boot'ta koşuyordu — günlerce açık kalan oturumda
  // loglar sınırsız büyüyordu. 6 saatte bir tekrarla (unref: kapanışı engellemez; fail-soft).
  const logPruneTimer = setInterval(() => {
    void pruneOldLogs(globalConfigDir()).catch(() => {});
  }, 6 * 60 * 60_000);
  logPruneTimer.unref?.();
  const app = new App({
    loadI18n,
    startRuntimeHttpServer,
    emitConfigStatus,
    dispatch,
    gracefulShutdown,
  });
  await app.start();
  // CANLILIK BEKÇİSİ (YZLLM 2026-07-18 "hiç bir zaman durmayacağını garanti etmeliyiz"): bilinen dur
  // noktaları devam mekanizmalarına bağlı; bu, KAÇIRILMIŞ dur noktaları için yapısal emniyet ağı —
  // sistem tamamen boşta + meşru bekleme yok (askq/park/kesinti zamanlayıcısı) + seçilebilir iş varsa
  // kuyruğu GÖRÜNÜR sürdürür. Döngü üretemez: attempts tavanını doldurmuş işler seçilemez.
  startLivenessWatchdog(async () => {
    if (!runtime.state) return;
    const pendingOk =
      nextPendingTask(await readTasks(runtime.state.project_root).catch(() => [])) !== null;
    const snap = {
      busy: _handlingUserMessage || _pipelineDepth > 0 || runtime.controller !== null || _draining,
      askqOpen: isPipelineParked(),
      outageWaiting: isLlmOutageWaiting(),
      hasPending: pendingOk,
    };
    if (!shouldKickQueue(snap)) return;
    emitChatMessage(
      "system",
      "🫀 Canlılık bekçisi: sistem boşta ama bekleyen iş var — kuyruğu sürdürüyorum (donma yok).",
    );
    await appendAuditModule(runtime.state.project_root, {
      ts: Date.now(),
      phase: runtime.state.current_phase as PhaseId,
      event: "liveness-watchdog-kick",
      caller: "mycl-orchestrator",
      detail: "boşta + bekleyen iş + devam mekanizması yok → kuyruk sürüldü",
    }).catch(() => {});
    await kickWorkQueue();
  });
}

void main();
