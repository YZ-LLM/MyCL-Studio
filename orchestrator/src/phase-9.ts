// phase-9 — Risk Review (qa-askq).
//
// v15.7 (2026-05-27): Dosya header rot düzeltildi (eski "phase-10" yazıyordu).
// Phase9Controller → Phase 9 = Risk review.

import { escalatedModelEffort, lastPhase8Writer, resolveRiskReviewer, reviewerChoiceLine } from "./escalation.js";
import { lastDiscoveredModels } from "./model-discovery.js";
import { readFile } from "node:fs/promises";
import { appendAudit, readAuditLog } from "./audit.js";
import { checkConsentStaleArtifacts, trText } from "./behavior-consent-gate.js";
import { currentSpecPath } from "./devs-paths.js";
import { verifyApprovedSpec } from "./phase-artifacts.js";
import {
  buildRelevantPhase9Audit,
  getSpecSectionMarkdown,
} from "./relevance/injectors.js";
import type { QaAskqBackend } from "./base/qa-askq-controller.js";
import { createQaAskqBackend } from "./base/qa-askq-cli-backend.js";
import {
  collectIterationTechDebt,
  collectRegressionInputs,
  renderRegressionInputs,
  renderChangedFilesList,
  renderTechDebtFindings,
  renderPostReviewFocus,
  type PostReviewFocus,
} from "./phase-9-tech-debt.js";
import { type ToolDef } from "./claude-api.js";
import { backendForRole, type MyclConfig } from "./config.js";
import {
  runDebateReview,
  DEBATE_AXES,
  isScopeBlockedRisk,
  OUT_OF_SCOPE_PREFIX,
  withRegressionBoundary,
  approvedScopeFix,
  parseScopeAsk,
  reviewCheckCounts,
  duplicateInventorySummaryLine,
  RISK_SCOPE_LABEL_EVENT,
  RISK_SCOPE_QUESTION_EVENT,
  RISK_VERDICT_UNREADABLE_EVENT,
  SCOPE_ADD,
  SCOPE_SKIP,
  scopeAnswerOf,
  scopeAnswersSection,
  scopeAskOutcome,
  scopeAskProblem,
  scopeQuestionRecords,
  type DebateFinding,
  type DebateReviewResult,
  type ScopeAsk,
  type ScopeQuestionRecord,
} from "./phase-9-debate-review.js";
import { recordRegressionOldTestApprovals, supersededVerifyContext } from "./gate-autofix.js";
import { removeRefutedAdversarialTests } from "./regression-guard.js";
import { eddGroundingForState } from "./edd/grounding.js";
import { clearActiveAskq, emitAskq, emitAskqResolved, emitChatMessage, emitError } from "./ipc.js";
import { randomUUID } from "node:crypto";
import { log } from "./logger.js";
import { substitute } from "./template-engine.js";
import {
  buildConversationContext,
  renderConversationSection,
} from "./conversation-context.js";
import type { PhaseDeps } from "./phase-deps.js";
import type { PhaseSpec, State } from "./types.js";
import { impactContextForAgent } from "./phase-3.js";
import { e2eContractFor, e2eContractSection } from "./playwright-setup.js";

const TOOL_ASK_RISK: ToolDef = {
  name: "ask_risk_decision",
  description: "Ask the user how to handle a specific risk: skip / fix / rule.",
  input_schema: {
    type: "object",
    // YZLLM 2026-06-13 ("orkestratör cevap vermedi"): suggested_answer ZORUNLU — sen incelemecisin,
    // her zaman bir öneri ver. Bu olmadan auto-answer (Oto-cevap) ASLA ateşlenmiyordu (composeQuestion
    // suggested_en=null) → her risk-kararı kullanıcıya düşüyordu. Bununla, Oto-cevap açıkken MyCL kendi yanıtlar.
    required: ["question", "options", "suggested_answer"],
    properties: {
      question: { type: "string" },
      options: {
        type: "array",
        items: { type: "string" },
        minItems: 2,
        maxItems: 4,
      },
      suggested_answer: {
        type: "string",
        description:
          "Your RECOMMENDED option — copy ONE of the `options` strings VERBATIM (must exactly match). " +
          "You are the reviewer; ALWAYS recommend. Prefer the conservative/secure choice (fix/rule); " +
          "NEVER recommend skipping an unverified risk. Auto-answer uses this so the user isn't asked.",
      },
    },
  },
};

const TOOL_COMPLETE: ToolDef = {
  name: "complete_risk_review",
  description: "Submit the risk classification summary.",
  input_schema: {
    type: "object",
    required: ["summary", "decisions"],
    properties: {
      summary: { type: "string" },
      decisions: {
        type: "array",
        items: {
          type: "object",
          required: ["risk", "decision"],
          properties: {
            risk: { type: "string" },
            decision: {
              type: "string",
              description: "skip | fix | rule",
            },
            detail: { type: "string" },
            // YZLLM 2026-06-13: "fix" kararları otomatik düzeltme fazına yönlendirilir. Domain'i SEN belirle:
            // 'ui' (Faz 5 — bileşen/sayfa/stil), 'db' (Faz 7 — şema/migration/index), 'code' (Faz 8 — backend/
            // mantık/validasyon/her şey). skip/rule için 'none'. Belirsizse 'code' (en genel codegen).
            fix_phase: {
              type: "string",
              description:
                "For 'fix' decisions, which phase applies it: 'ui' (Faz 5 UI), 'db' (Faz 7 schema/migration), " +
                "'code' (Faz 8 backend/logic — the general case). Use 'none' for skip/rule. When unsure, use 'code'.",
            },
            // Prompt 224: çok ajanlı yoldaki çürütücü hükmüyle AYNI alanlar (kural metni şablonda: "ASK THE USER NOW?").
            // Prompt 225: kapsam dışı notta karar ve iki gerekçe zorunlu; boş gerekçe bozuk sayılır (`parseScopeAsk`).
            ask_user: {
              type: "boolean",
              description:
                "REQUIRED for an out-of-scope note (decision 'rule', detail starting with the out-of-scope prefix): true = MyCL " +
                "asks the user now whether to add the protection anyway (the run waits); false = only shown in the summary.",
            },
            ask_user_reason: {
              type: "string",
              description:
                "REQUIRED with ask_user, whichever way you decide: ONE plain sentence for the user — what is lost if the " +
                "protection is not added. Empty on every other decision.",
            },
            ask_user_why: {
              type: "string",
              description:
                "REQUIRED with ask_user, whichever way you decide: ONE sentence naming which of the four conditions decided " +
                "ask or not, and how. An empty sentence makes the decision malformed (not asked, not added). Empty on every other decision.",
            },
            fix_phase_if_added: {
              type: "string",
              description: "If ask_user is true: where the protection would go — 'ui', 'db' or 'code'.",
            },
          },
        },
      },
    },
  },
};

interface RiskDecision {
  risk: string;
  decision: string;
  detail?: string;
  /** "fix" kararının hangi fazda uygulanacağı (YZLLM 2026-06-13 risk-fix dispatch): ui|db|code|none. */
  fix_phase?: "ui" | "db" | "code" | "none";
  /** Prompt 224: kapsam dışı bulgunun "kullanıcıya şimdi sor" alanı (çürütücüden ya da API yolunun karar ögesinden). */
  scope_ask?: ScopeAsk;
  /** Prompt 189 A2: bulgunun kaynağı (inceleme merceği ya da `ADVERSARIAL_TEST_AXIS`); dağıtım kanıtla kapanışı buna göre arar. */
  axis?: string;
}

/**
 * SAF (prompt 53): kapsam nedeniyle kod değişikliğine dönmeyen bulguların kullanıcıya gösterilen satırı (yoksa boş).
 * Kararı kullanıcı verir: istemek isterse ayrı iş olarak ister.
 */
export function scopeBlockedSummaryLine(decisions: readonly { risk: string; decision: string; detail?: string }[]): string {
  const blocked = decisions.filter(isScopeBlockedRisk);
  if (blocked.length === 0) return "";
  const items = blocked.map((d) => d.risk.slice(0, 120)).join("; ");
  return `📌 Şartnamede kapsam dışı bıraktığın için eklenmedi: ${items}. İstersen ayrı iş olarak iste.`;
}

/** Prompt 224: kapsam dışı koruma sorusunun kimlik öneki (yanıt koşan Faz 9 denetleyicisine düşer: `submitAskqAnswer`). */
export const SCOPE_ASKQ_ID_PREFIX = "phase9_scope_";

/**
 * SAF (prompt 224): kapsam dışı koruma sorusunun metni — sade, kullanıcının dilinde: ne eksik, eklenmezse ne olur (çürütücünün
 * gerekçesi), şartname onu kapsam dışı bırakmış. Serbest metin «Ekle» ve talimat sayılır; metin bunu söyler.
 */
export function scopeQuestionText(riskTr: string, reasonTr: string): string {
  return (
    `Şartname bu korumayı kapsam dışı bırakmış: ${riskTr}\n` +
    `Eklenmezse: ${reasonTr}\n` +
    "Yine de ekleyeyim mi? İstersen nasıl eklenmesini istediğini yaz; yazdığın metin düzeltmeye senin talimatın olarak gider."
  );
}

/**
 * SAF (prompt 53): risk düzeltmesi için ilgili faza giden metne eklenen sınır — şartnamenin kapsam dışı bölümü. Bölüm
 * yoksa (`getSpecSectionMarkdown` notu "(no '…' section in spec)") ya da boşsa sınır eklenmez (söylenecek dışlama yok).
 */
export function riskFixScopeBoundary(outOfScope: string): string {
  const t = outOfScope.trim();
  if (!t || /^\(no '.*' section in spec\)$/.test(t)) return "";
  return (
    "\n\nSCOPE BOUNDARY — the spec's Out of Scope section:\n" +
    t.slice(0, 4000) +
    "\nThis fix adds NOTHING that is out of scope. If the fix would need something out of scope, stop and write that instead."
  );
}

/**
 * SAF (prompt 68): bu yinelemede Faz 8'in düşman testinin bulguları (`adversarial-test-fail`; ajanın bildirdiği ya da MyCL'in
 * gözlediği kırmızı testler) Faz 9 bağlamına giden bölüm. Yoksa boş.
 */
type AuditLike = { phase?: number; event?: string; ts?: number; detail?: unknown };

/** Prompt 189 A2: düşman testi bulgusunun ekseni (çürütücüden kararla dağıtıma taşınır; kanıtla kapanış yalnız bunlara bakar). */
export const ADVERSARIAL_TEST_AXIS = "adversarial-test";

/** SAF (prompt 119): bu yinelemenin Faz 8 düşman testi olayları — bağlam bölümü ve çürütücü listesi aynı süzgeç ve sınırı kullanır. */
function adversarialFailEvents(events: ReadonlyArray<AuditLike>, sinceTs: number): AuditLike[] {
  return events
    .filter((e) => e.phase === 8 && e.event === "adversarial-test-fail" && (e.ts ?? 0) >= sinceTs)
    .slice(-5);
}

/**
 * SAF (prompt 119, deneme 94): düşman testi bulgularını çürütücüye giden bulgu listesine çevir. Bağlam bölümü tek başına
 * yetmiyordu: her bulucu "Hunt ONLY this class of issue" ile kendi merceğine kilitli, "testle kanıtlanmış spec ihlali"
 * hiçbir merceğin sınıfı değil → bulgu hiç bildirilmedi, çürütücüye ulaşmadı, Faz 14'te düştü. Bulucular atlanır;
 * bulgu doğrudan aynı tekilleştirme ve çürütücüden geçer.
 */
export function adversarialDebateFindings(events: ReadonlyArray<AuditLike>, sinceTs: number): DebateFinding[] {
  return adversarialFailEvents(events, sinceTs).map((e) => {
    const detail = String(e.detail ?? "").trim();
    const first = (detail.split(/(?<=[.!?])\s/)[0] ?? "").trim();
    return {
      risk: (first || "Phase 8 adversarial test failed").slice(0, 120),
      decision: "fix" as const,
      detail: detail || undefined,
      fix_phase: "code" as const,
      severity: "high" as const,
      axis: ADVERSARIAL_TEST_AXIS,
    };
  });
}

export function adversarialFindingsSection(events: ReadonlyArray<AuditLike>, sinceTs: number): string {
  const found = adversarialFailEvents(events, sinceTs);
  if (found.length === 0) return "";
  const lines = found.map((e) => `- ${String(e.detail ?? "").slice(0, 300)}`);
  return (
    "\n\n## Phase 8 independent adversarial tester findings (THIS iteration)\n" +
    "These are AC-violation findings (or red adversarial tests MyCL observed) — NOT pre-existing breakage; judge them as real risks:\n" +
    lines.join("\n")
  );
}

/**
 * SAF (prompt 130): bu yinelemenin Faz 4 kör nokta merceği `high` görüşleri (en çok 5); ayrıntı JSON {note, recommendation}.
 * Yalnız SON mercek koşusununkiler (inceleme bulgusu): mercek her spec taslağının onayında koşar; kullanıcının reddettiği
 * taslağın görüşleri Faz 9'a gitmemeli (eski davranış: `lensQueue` her koşuda üzerine yazılırdı). Her koşu önce
 * `blindspot-lens` sayım olayını, sonra görüşlerini yazar → kesim noktası son sayım olayıdır (kayıt sırası; aynı ms olabilir).
 */
function lensHighEvents(events: ReadonlyArray<AuditLike>, sinceTs: number): Array<{ note: string; recommendation: string }> {
  const iter = events.filter((e) => e.phase === 4 && (e.ts ?? 0) >= sinceTs);
  let lastRun = -1;
  iter.forEach((e, i) => {
    if (e.event === "blindspot-lens") lastRun = i;
  });
  return iter
    .slice(lastRun + 1)
    .filter((e) => e.event === "blindspot-lens-high")
    .slice(-5)
    .map((e) => {
      try {
        const o = JSON.parse(String(e.detail ?? "")) as { note?: unknown; recommendation?: unknown };
        return { note: typeof o.note === "string" ? o.note : "", recommendation: typeof o.recommendation === "string" ? o.recommendation : "" };
      } catch {
        return { note: String(e.detail ?? ""), recommendation: "" };
      }
    })
    .filter((x) => x.note.trim() !== "");
}

/**
 * SAF (prompt 130): kör nokta merceğinin bu yinelemedeki `high` görüşlerini çürütücüye giden bulgu listesine çevir
 * (`adversarialDebateFindings` kalıbı). Eskiden her görüş ayrı bir iş açıyordu (her biri Faz 1'den tam bir akış, ana akış PASS
 * dedikten sonra); görüş spec üzerine yazılır, doğrulaması kod kurulduktan sonra anlam kazanır → aynı yinelemenin Faz 9'unda.
 * Görüş bir LLM görüşüdür, ölçüm değil: çürütücü kodla doğrulamazsa düşer.
 */
export function lensDebateFindings(events: ReadonlyArray<AuditLike>, sinceTs: number): DebateFinding[] {
  return lensHighEvents(events, sinceTs).map((x) => {
    const note = x.note.trim();
    const first = (note.split(/(?<=[.!?])\s/)[0] ?? "").trim();
    return {
      risk: (first || note).slice(0, 120),
      decision: "fix" as const,
      detail: `Blindspot lens (an LLM opinion on the spec, NOT a measurement): ${note}${x.recommendation ? ` — suggested: ${x.recommendation}` : ""}`,
      fix_phase: "code" as const,
      severity: "high" as const,
      axis: "blindspot-lens",
    };
  });
}

/** SAF (prompt 130): API yedeğinin (çürütücüsüz tek ajan) bağlam bölümü — mercek görüşleri orada bu yolla değerlendirilir. */
export function lensFindingsSection(events: ReadonlyArray<AuditLike>, sinceTs: number): string {
  const found = lensHighEvents(events, sinceTs);
  if (found.length === 0) return "";
  const lines = found.map((x) => `- ${x.note.slice(0, 300)}${x.recommendation ? ` (suggested: ${x.recommendation.slice(0, 200)})` : ""}`);
  return (
    "\n\n## Phase 4 blindspot lens HIGH concerns (THIS iteration)\n" +
    "These are LLM opinions written on the spec, NOT measurements — check each against the built code; decide fix only if the code really has the problem:\n" +
    lines.join("\n")
  );
}

export class Phase9Controller {
  private base: QaAskqBackend | null = null;
  /** Fail durumunda kullanıcıya gösterilecek mesaj için error context. */
  public lastFailReason?: string;
  public statePatch: Partial<State> = {};
  /**
   * YZLLM 2026-06-13: complete_risk_review'daki tüm risk kararları (yüzeye çıkarıldı). Orkestratör
   * (index.ts dispatchRiskFixes) "fix" kararlarını okuyup ilgili faza yönlendirir. Eskiden bu liste
   * yalnız audit'e yazılıp ATILIYORDU → risk bulunuyor ama düzeltilmiyordu (YZLLM'in gözlemi).
   */
  public riskDecisions: RiskDecision[] = [];
  /**
   * Prompt 200: akış sonundaki odaklı inceleme — verilince kapsam son risk incelemesinden sonra değişen ürün satırlarına daralır
   * (taranan ve incelenebilen dosyalar, bağımlılar, dış bulguların zaman penceresi). Verilmezse bugünkü tam Faz 9.
   */
  private focus: PostReviewFocus | null = null;

  private readonly state: State;
  private readonly config: MyclConfig;
  private readonly spec: PhaseSpec;
  constructor(deps: PhaseDeps) {
    this.state = deps.state;
    this.config = deps.config;
    this.spec = deps.spec;
  }

  /** Prompt 224: kapsam dışı soruların bekleyen yanıtları (kimlik → çözücü; durdurmada null). Bellekte; kalıcı kayıt denetim olayı. */
  private readonly scopePending = new Map<string, (sel: string | null) => void>();
  private scopeAborted = false;

  submitAskqAnswer(askqId: string, selected_tr: string): void {
    // Prompt 224: kapsam dışı koruma sorusunun yanıtı (öteki yanıtlar bugünkü gibi API yolunun soru makinesine).
    const pending = this.scopePending.get(askqId);
    if (pending) {
      this.scopePending.delete(askqId);
      pending(selected_tr);
      return;
    }
    this.base?.submitAskqAnswer(askqId, selected_tr);
  }

  /** Prompt 200: odaklı incelemenin girdisi (koşudan önce verilir; inceleme uygulaması aynıdır). */
  setPostReviewFocus(f: PostReviewFocus): void {
    this.focus = f;
  }

  abort(): void {
    // Prompt 224: bekleyen kapsam dışı soru yanıtsız kapanır (koruma eklenmez, sonraki soru sorulmaz); kart ekrandan kalkar.
    this.scopeAborted = true;
    for (const [id, resolve] of this.scopePending) {
      this.scopePending.delete(id);
      clearActiveAskq(id);
      emitAskqResolved(id);
      resolve(null);
    }
    this.base?.abort();
  }

  async run(): Promise<"complete" | "fail"> {
    log.info("phase-9", "run start");
    // Prompt 176 A: risk incelemesi onaylı spec'in Risks/Scope bölümlerini okur — önce dosya onaylı içerikle karşılaştırılır.
    await verifyApprovedSpec(this.state, 9);

    if (!this.spec.askq_config) {
      emitError("Faz 10 soru yapılandırması eksik", null);
      this.lastFailReason = "askq_config missing in spec";
      return "fail";
    }
    // Phase 2 sonrası gelir; defensive guard relevance injection için.
    if (!this.state.intent_summary) {
      emitError("Faz 10: niyet özeti eksik — önce Faz 2 tamamlanmalı", null);
      this.lastFailReason = "intent_summary missing (Phase 2 incomplete)";
      return "fail";
    }

    // Context enjeksiyonu:
    //   - SPEC_RISKS: deterministic — spec'in Risks section'u olduğu gibi.
    //   - PHASE_9_AUDIT: relevance-filtered — TDD codegen event'lerinden
    //     mevcut intent'e en alakalı olanlar (eskiden last-30 capping idi).
    // 2026-11-29 (prompt 53): kapsam ve kapsam dışı bölümleri de — bulucu kullanıcının açıkça istemediği şeyi (giriş)
    // "risk" diye koda ekletmesin (koşu 48). Bölüm yoksa tek satırlık not ("(no 'Out of Scope' section in spec)").
    // Prompt 200: odaklı incelemede taranan dosyalar yalnız farkın dosyaları.
    const focusFiles = this.focus?.files.map((f) => f.path);
    const [specRisks, specScope, specOutOfScope, phase9AuditRelevant, techDebt] = await Promise.all([
      getSpecSectionMarkdown(this.state.project_root, "Risks", currentSpecPath(this.state)),
      getSpecSectionMarkdown(this.state.project_root, "Scope", currentSpecPath(this.state), { full: true }),
      getSpecSectionMarkdown(this.state.project_root, "Out of Scope", currentSpecPath(this.state), { full: true }),
      buildRelevantPhase9Audit(
        this.config,
        this.state,
        this.state.intent_summary,
      ),
      // v15.12: bu iterasyonda değişen üretim dosyalarında deterministik teknik
      // borç taraması (Faz 8 per-dosya gate'ini tamamlar; SADECE bu iterasyonun işi).
      collectIterationTechDebt(this.state, focusFiles),
    ]);
    // Prompt 200: bulucuların incelemesine açık dosya listesi — odaklı incelemede satır aralıklarıyla fark ve kapsam kuralı.
    const changedFilesText = this.focus ? renderPostReviewFocus(this.focus) : renderChangedFilesList(techDebt);
    // Prompt 68 inceleme bulgusu: Faz 8'in düşman testi bulguları (ajanın bildirdiği ya da MyCL'in ondan sonraki takım
    // koşusunda gördüğü kırmızı) Faz 9'a hiç ulaşmıyordu — ilgililik süzgeci yalnız Faz 9 olaylarını alıyor. İleti "Faz 9 ele
    // alacak" diyordu; bu yinelemenin bulguları bağlama açıkça eklenir.
    const iterAudit = await readAuditLog(this.state.project_root).catch(() => []);
    // Prompt 200: odaklı incelemede yalnız son risk incelemesinden sonra yazılan dış bulgular (öncekileri ilk inceleme ele aldı).
    const iterSince = this.focus?.sinceTs ?? this.state.iteration_started_at ?? 0;
    // Prompt 224: bu istekte yanıtlanan kapsam dışı sorular şartnamenin kapsam dışı bölümüyle birlikte gider (bulucu, çürütücü,
    // gerileme merceği, API ajanı): «Ekle» denenler artık istenmiş, «Ekleme» denenler yeniden sorulmaz. Pencere bütün istektir
    // (odaklı incelemede de; yanıt ilk incelemede verildi). Yanıt yoksa ek metin boş → bölüm bugünkü gibi.
    const specOutOfScopeForReview =
      specOutOfScope + scopeAnswersSection(scopeQuestionRecords(iterAudit, this.state.iteration_started_at ?? 0));
    // Prompt 130 (deneme 103): dış bulgular (düşman testi, kör nokta merceği) çok ajanlı modda YALNIZ doğrudan yoldan
    // çürütücüye gider; bulucuların bağlamına eklenmez — eklenince aynı bulgu bir de bulucudan farklı sözcüklerle geliyor,
    // metin birebir tekilleştirmesini geçip iki karar ve iki düzeltme üretiyordu. API yedeğinde (çürütücüsüz tek ajan) bağlam
    // bölümleri kalır.
    const phase9AuditForApi =
      phase9AuditRelevant + adversarialFindingsSection(iterAudit, iterSince) + lensFindingsSection(iterAudit, iterSince);
    const externalFindings = [...adversarialDebateFindings(iterAudit, iterSince), ...lensDebateFindings(iterAudit, iterSince)];

    await appendAudit(this.state.project_root, {
      ts: Date.now(),
      phase: 9,
      event: "phase-9-tech-debt-scan",
      caller: "mycl-orchestrator",
      detail: `scanned=${techDebt.scannedCount} findings=${techDebt.totalFindings}${techDebt.truncated ? " (truncated)" : ""} base=${techDebt.base ?? "head"}`,
    });

    // Layer C (davranış-onayı): bu iterasyonda ONAYLANAN davranış değişikliği var ama HİÇ `.feature`
    // güncellenmemişse → yaşayan dokümantasyon koddan geri kalmış olabilir. Bloke DEĞİL — görünür risk
    // bayrağı (eksik `.feature` takılma döngüsü tehlikesi; gate'e eklenmez). MyCL projeleri için (foreign
    // consent.jsonl'e yazmaz → doğal no-op).
    // Prompt 200: odaklı incelemede bu uyarı yinelenmez (ilk inceleme aynı isteğin onaylarını zaten değerlendirdi).
    const staleConsented = this.focus ? [] : await checkConsentStaleArtifacts(this.state).catch(() => [] as string[]);
    if (staleConsented.length > 0) {
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 9,
        event: "behavior-consent-stale-artifact",
        caller: "mycl-orchestrator",
        detail: `${staleConsented.length} onaylı davranış değişikliği ama bu iterasyonda .feature güncellenmedi`,
      });
      emitChatMessage(
        "system",
        `⚠️ **Bayat artefakt riski** — bu iterasyonda ${staleConsented.length} var olan davranış değişikliğini ` +
          "ONAYLADIN ama hiç `.feature` senaryosu yazılmamış/güncellenmemiş görünüyor. Onayladığın değişiklikler için " +
          "yaşayan dokümantasyon (`.feature`) koddan geri kalmış olabilir — göz at. (Bloke etmedim; Faz 9 riski olarak işaretlendi.)",
      );
    }

    let escMe = escalatedModelEffort(this.state, this.config, "risk-review");
    // Prompt 160 (Ümit'in isteği): denetçi kodu yazan Faz 8 modelinden farklı olsun. Yalnız bu yinelemede Faz 8 kod yazdıysa
    // (atlanmadıysa) uygulanır; bulucu ve çürütücü dalgaları bu modelle koşar, efor aynen. Seçim görünür + denetim kaydında.
    const p8 = await phase8WroteCodeThisIteration(this.state);
    if (p8.wrote) {
      const r = resolveRiskReviewer(this.state, this.config, lastDiscoveredModels(), p8.writerId);
      escMe = r.reviewer;
      const line = reviewerChoiceLine(r);
      if (line) emitChatMessage("system", line);
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 9,
        event: "phase-9-reviewer-model",
        caller: "mycl-orchestrator",
        detail: `writer=${r.writerId} reviewer=${r.reviewer.modelId} reason=${r.reason}`,
      });
    }

    // EDD (foreign, Faz 3): mevcut davranış zemini → risk incelemesi bir değişikliğin var olan bir davranışı bozup
    // bozmadığını mevcut haritaya karşı değerlendirir. HER İKİ yola da verilir (parite: CLI debate + API tek-ajan). "".
    const eddGrounding = (await eddGroundingForState(this.state)) ?? "";

    // YZLLM 2026-06-13: CLI/abonelik → çok-ajanlı "bulan + çürüten" debate review (Anthropic /ultrareview
    // deseni). N uzman bulucu paralel tarar → bağımsız çürütücüler yanlış-pozitifi eler → ETKİLEŞİMSİZ
    // (onay yok) → doğrulanan bulgular decisions[] olarak risk-fix dispatch'ine akar. API modunda eski
    // tek-ajan qa-askq'ya düşer (review fan-out CLI-only açık-maddesi; görünür not).
    if (backendForRole(this.config, "main") === "cli") {
      emitChatMessage(
        "system",
        `🔬 Risk incelemesi çok-ajanlı modda — ${DEBATE_AXES.length} uzman bulucu (STRIDE tehdit-modeli dahil) paralel tarıyor, sonra her bulgu bağımsız çürütücüyle doğrulanıyor (yanlış-pozitif elenir).`,
      );
      // Prompt 173: "bu istek eskiyi bozdu mu" merceğinin kesin girdileri — bağımlı dosyalar ve değişen ya da silinen eski
      // testler. Sayılar denetim kaydında; eski test değiştiyse sohbette görünür (hesaplanamayan girdi "n/a").
      const regression = await collectRegressionInputs(this.state, focusFiles);
      const oldChanged = regression.oldTests?.filter((t) => t.status === "M") ?? [];
      const oldDeleted = regression.oldTests?.filter((t) => t.status === "D") ?? [];
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 9,
        event: "phase-9-regression-inputs",
        caller: "mycl-orchestrator",
        detail:
          `dependents=${regression.dependents?.length ?? "n/a"} ` +
          `old_tests_changed=${regression.oldTests ? oldChanged.length : "n/a"} old_tests_deleted=${regression.oldTests ? oldDeleted.length : "n/a"}`,
      });
      if (oldChanged.length + oldDeleted.length > 0) {
        const names = [...oldChanged.map((t) => t.path), ...oldDeleted.map((t) => `${t.path} (silindi)`)];
        emitChatMessage(
          "system",
          `🧪 Bu istekte daha önce var olan ${names.length} test değişti ya da silindi: ${names.slice(0, 10).join(", ")}` +
            (names.length > 10 ? ` … (+${names.length - 10})` : "") +
            ". Eski davranışın bozulup bozulmadığı Faz 9'da ayrıca inceleniyor.",
        );
      }
      const review = await runDebateReview(
        this.state.project_root,
        escMe.modelId,
        escMe.effort,
        {
          specRisks,
          specScope,
          specOutOfScope: specOutOfScopeForReview,
          intentSummary: this.state.intent_summary,
          phase9Audit: phase9AuditRelevant,
          techDebtFindings: renderTechDebtFindings(techDebt),
          changedFiles: changedFilesText,
          eddGrounding, // EDD (foreign): mevcut davranış zemini — bulucular değişikliği mevcut davranışa karşı tartar
          externalFindings,
          // Prompt 178: "Faz 3'ün öngördüğü etkiler" gerileme merceğinin bağlamına (var olan alana metin).
          // Prompt 291: kaldırılan ya da değişen ölçütün önceki doğrulama testleri (yoksa "").
          regressionInputs: renderRegressionInputs(regression) + impactContextForAgent(this.state) + (await supersededVerifyContext(this.state)),
          oldTestChanges: regression.oldTests,
          e2eContract: e2eContractFor(this.config.features), // prompt 183: uçtan uca sözleşmesi (özellik kapalıyken "")
        },
      );
      if (!review.ok) {
        this.lastFailReason = review.reason ?? "debate review başarısız";
        emitError("Faz 9 inceleme tartışması başarısız", review.reason ?? null);
        return "fail";
      }
      // Prompt 174 B: gerileme merceğinin "şartname bu değişikliği istiyor" dediği eski testlerin O ANKİ beklenti kayıpları onaylanır
      // (onaylı davranış değişikliğinin eski testi bu hükümle dosyaya ve beklentiye bağlanır; akış sonu emniyeti çıkarır).
      await recordRegressionOldTestApprovals(this.state, review.oldTestApproved ?? []).catch((e) =>
        log.warn("phase-9", "gerileme onayı kaydedilemedi", e),
      );
      // Prompt 130: çürütülen mercek görüşü sessiz düşmez — her biri için denetim olayı (gerekçeyle) ve tek sayım satırı.
      const refutedLens = (review.refutedExternal ?? []).filter((r) => r.axis === "blindspot-lens");
      for (const r of refutedLens) {
        await appendAudit(this.state.project_root, {
          ts: Date.now(),
          phase: 9,
          event: "blindspot-lens-refuted",
          caller: "mycl-orchestrator",
          detail: `risk=${r.risk.slice(0, 120)} reason=${r.reason.slice(0, 300)}`,
        }).catch(() => {});
      }
      if (refutedLens.length > 0) {
        emitChatMessage("system", `🔎 Kör nokta merceğinin ${refutedLens.length} görüşü kodda doğrulanmadı ve elendi (gerekçeler denetim kaydında).`);
      }
      // Prompt 252 (deneme 273): çürütücünün yanlış alarm saydığı düşman testi bulgusunun kırmızı testi diskte kalmaz (yalnız gerçek
      // çürütme; hükmü okunamayan ya da doğrulanan düşman testi bulgusu varsa kaldırılmaz). Doğrulanan bulguda bugünkü yol aynen.
      const advRefuted = (review.refutedExternal ?? []).filter((r) => r.axis === ADVERSARIAL_TEST_AXIS);
      const advRefutedReasons = advRefuted.filter((r) => r.verdict === "refuted").map((r) => r.reason);
      if (advRefutedReasons.length > 0) {
        await removeRefutedAdversarialTests(this.state, iterAudit, iterSince, {
          refutedReasons: advRefutedReasons,
          other: advRefuted.length - advRefutedReasons.length + review.findings.filter((f) => f.axis === ADVERSARIAL_TEST_AXIS).length,
        }).catch((e: unknown) => {
          log.warn("phase-9", "çürütülen düşman testi kaldırılamadı", e);
          emitChatMessage("system", `⚠️ Çürütülen düşman testi bulgusunun kırmızı testi kaldırılamadı (${String(e).slice(0, 120)}) — takım kırmızı kalabilir.`);
        });
      }
      // Prompt 244: MyCL'in yinelenen istek dökümünden ürettiği bulgu çürütülünce de sessiz düşmez — giriş noktası ve gerekçe
      // denetim kaydına (sayım phase-9-complete ayrıntısında, adlar Faz 9 özet satırında).
      const inventory = review.duplicateInventory;
      for (const r of inventory?.status === "ok" ? (inventory.refuted ?? []) : []) {
        await appendAudit(this.state.project_root, {
          ts: Date.now(),
          phase: 9,
          event: "duplicate-inventory-refuted",
          caller: "mycl-orchestrator",
          detail: `entry=${r.entry.slice(0, 200)} reason=${r.reason.slice(0, 300)}`,
        }).catch(() => {});
      }
      // Prompt 226: düzeltilen kapsam dışı etiketleri ve okunamayan hükümler görünür kayda (sayılar aşağıda phase-9-complete'te).
      await this.recordReviewChecks(review);
      // Prompt 173: regression düzeltmesine "eski testi değiştirme, üretim kodunu düzelt" sınırı eklenir (öteki bulgular aynen).
      const decisions: RiskDecision[] = review.findings.map(withRegressionBoundary).map((f) => ({
        risk: f.risk,
        decision: f.decision,
        detail: f.detail,
        ...(f.scope_ask ? { scope_ask: f.scope_ask } : {}), // prompt 224: kapsam dışı bulgunun "şimdi sor" hükmü
        fix_phase: f.fix_phase,
        axis: f.axis, // prompt 189 A2: dağıtım düşman testi bulgusunu bununla tanır
      }));
      // Prompt 224: kapsam dışı bulgu için sor ya da yalnız göster; «Ekle» aynı akışta düzeltmeye döner (öteki bulgular aynen).
      const resolved = await this.resolveScopeQuestions(decisions);
      if (resolved === "aborted") {
        this.lastFailReason = "kapsam dışı koruma sorusu beklenirken durduruldu";
        return "fail";
      }
      const finalDecisions = resolved;
      const fixN = finalDecisions.filter((d) => d.decision === "fix").length;
      const ruleN = finalDecisions.filter((d) => d.decision === "rule").length;
      // Prompt 224: sayım son kararlardan (soru sorulmadıysa `review.scopeBlockedCount` ile aynı; «Ekle» denen sayılmaz).
      const scopeN = finalDecisions.filter(isScopeBlockedRisk).length;
      for (const d of finalDecisions) {
        await appendAudit(this.state.project_root, {
          ts: Date.now(),
          phase: 9,
          event: "risk-decision",
          caller: "mycl-orchestrator",
          detail: `${d.decision}[${d.fix_phase ?? "?"}]=${d.risk.slice(0, 80)}`,
        });
      }
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 9,
        event: "phase-9-complete",
        caller: "mycl-orchestrator",
        // Prompt 226: sona kapsam etiketi düzeltmesi ve okunamayan hüküm sayıları eklenir (önceki kısım aynı).
        detail: `debate: ${review.confirmedCount}/${review.rawCount} doğrulandı (${fixN} fix, ${ruleN} rule, ${scopeN} scope); ${review.axisOk}/${review.axisCount} eksen; ${reviewCheckCounts(review)}`,
      });
      this.riskDecisions = finalDecisions;
      emitChatMessage(
        "system",
        `🔬 Risk incelemesi tamamlandı — ${review.axisOk}/${review.axisCount} eksen, ${review.rawCount} aday → **${review.confirmedCount} doğrulandı** (yanlış-pozitifler elendi). ${fixN} düzeltilecek, ${ruleN} kural` +
          (scopeN > 0 ? ` (${scopeN} bulgu şartnamenin kapsamı nedeniyle kod değişikliği olmadı).` : "."),
      );
      const scopeLine = scopeBlockedSummaryLine(finalDecisions);
      if (scopeLine) emitChatMessage("system", scopeLine);
      // Prompt 240: yinelenen istek dökümünün tek satırı (kaç giriş noktası incelendi, kaçında koruma yok; okunamadıysa uyarı).
      const inventoryLine = duplicateInventorySummaryLine(review.duplicateInventory);
      if (inventoryLine) emitChatMessage("system", inventoryLine);
      log.info("phase-9", "debate complete", {
        confirmed: review.confirmedCount,
        raw: review.rawCount,
        axisOk: review.axisOk,
      });
      return "complete";
    }
    emitChatMessage(
      "system",
      "ℹ️ Çok-ajanlı risk incelemesi yalnız abonelik/CLI modunda; API modunda tek-ajan inceleme yapılıyor.",
    );

    let systemPrompt: string;
    try {
      const tmpl = await readFile(this.spec.prompt_template_path!, "utf-8");
      const convSection = await buildConversationContext(this.config, this.state, { recentLanguage: "en" })
        .then((c) => renderConversationSection(c, { forMainAgent: true }))
        .catch((e) => {
          log.warn("phase-9", "konuşma-bağlamı kurulamadı — prompt bölümü boş (degraded)", { error: String(e) });
          return "";
        });
      systemPrompt = substitute(tmpl, {
        SPEC_RISKS: specRisks,
        SPEC_SCOPE: specScope,
        SPEC_OUT_OF_SCOPE: specOutOfScopeForReview,
        INTENT_SUMMARY: this.state.intent_summary ?? "(not provided)",
        OUT_OF_SCOPE_PREFIX,
        PHASE_9_AUDIT: phase9AuditForApi,
        TECH_DEBT_FINDINGS: renderTechDebtFindings(techDebt),
        TECH_DEBT_FILES: changedFilesText,
        CONVERSATION_CONTEXT: convSection,
      });
      // EDD (foreign): mevcut davranış zemini prompt'un sonuna (inline özet + Read'li CLI backend için edd-analysis.md
      // pointer — grounding koşullu üretir). Debate yoluyla parite. MyCL'de "" (no-op).
      systemPrompt += eddGrounding + impactContextForAgent(this.state) + e2eContractSection(e2eContractFor(this.config.features));
    } catch (err) {
      log.error("phase-9", "template load failed", err);
      emitError("Şablon yüklenemedi", String(err));
      this.lastFailReason = `template load failed: ${String(err)}`;
      return "fail";
    }
    // escMe yukarıda (debate branch öncesi) hesaplandı — API yolu da onu kullanır.
    this.base = createQaAskqBackend({
      tag: "phase-9",
      state: this.state,
      config: this.config,
      systemPrompt,
      modelId: escMe.modelId,
      effortOverride: escMe.effort,
      apiKey: this.config.api_keys.main,
      initialUserMessage: "Begin Phase 9: Risk Review. Walk residual risks.",
      tools: [TOOL_ASK_RISK, TOOL_COMPLETE],
      askq: this.spec.askq_config,
    });

    const outcome = await this.base.run();
    if (outcome.kind !== "approved") {
      const o = outcome as { kind: string; reason?: string };
      this.lastFailReason =
        o.kind === "failed" ? o.reason ?? "unknown reason" : `outcome kind=${o.kind}`;
      return "fail";
    }

    // v15.10: Array.isArray guard — ajan `decisions`'ı non-array emit ederse
    // `?? []` yakalamaz, for...of çökerdi (bkz phase-2 dimensions fix).
    const rawDecs = outcome.approvalInput.decisions;
    const decisionsRaw = (Array.isArray(rawDecs) ? rawDecs : []) as RiskDecision[];
    if (rawDecs !== undefined && !Array.isArray(rawDecs)) {
      // Şema ihlali (sessiz-fallback denetimi): bozuk decisions'ı sessizce [] saymak, bulunan riskleri
      // dispatch ETMEDEN yutar → riskler GÖRÜNMEDEN geçer (false-green). GÖRÜNÜR kıl.
      log.error("phase-9", "risk decisions array DEĞİL — şema ihlali, riskler dispatch edilemiyor", { type: typeof rawDecs });
      emitError(
        "Faz 9 risk kararları bozuk (şema ihlali)",
        `decisions alanı ${typeof rawDecs} geldi (array bekleniyordu) — bulunan riskler otomatik düzeltmeye gönderilemedi; elle gözden geçir.`,
      );
    }
    // Prompt 224: tek ajanın kapsam dışı notu çok ajanlı yoldaki çürütücüyle AYNI alanları taşır (şema ve şablon); aynı sor ya da
    // yalnız göster kararı ve aynı soru yolu.
    const resolvedApi = await this.resolveScopeQuestions(
      decisionsRaw.map((d) =>
        isScopeBlockedRisk(d) ? { ...d, scope_ask: parseScopeAsk(d as unknown as Record<string, unknown>) } : d,
      ),
    );
    if (resolvedApi === "aborted") {
      this.lastFailReason = "kapsam dışı koruma sorusu beklenirken durduruldu";
      return "fail";
    }
    const decisions = resolvedApi;
    for (const d of decisions) {
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 9,
        event: "risk-decision",
        caller: "mycl-orchestrator",
        detail: `${d.decision}=${d.risk.slice(0, 80)}`,
      });
    }
    await appendAudit(this.state.project_root, {
      ts: Date.now(),
      phase: 9,
      // padding'siz "phase-9-complete" — resume-detection `phase-${n}-complete` (padding'siz) kuruyor;
      // eskiden "phase-09-complete" yazılınca eşleşmiyordu → Faz 9 boot-resume'da gereksiz tekrar koşuyordu.
      event: "phase-9-complete",
      caller: "user",
      detail: String(outcome.approvalInput.summary ?? "").slice(0, 200),
    });
    // Orkestratör risk-fix dispatch'i bu listeyi okur (fix kararlarını ilgili faza yönlendirir).
    this.riskDecisions = decisions;
    // API yolu da kapsam nedeniyle koda dönmeyen bulguları ayrı satırla gösterir (prompt 53; CLI yoluyla eşlik).
    const scopeLine = scopeBlockedSummaryLine(decisions);
    if (scopeLine) emitChatMessage("system", scopeLine);
    log.info("phase-9", "complete", { decisions: decisions.length });
    return "complete";
  }

  /**
   * Prompt 224 (Ümit, 2026-12-11): kapsam nedeniyle kod değişikliğine dönmeyen her bulguya çürütücünün (API yolunda tek ajanın)
   * "şimdi sor" kararı uygulanır. Sorulanlar tek tek sorulur ve yanıt beklenir (açık soru faz süresinden düşer; canlılık bekçisi
   * koşan denetleyiciyi görür): «Ekle» bulguyu aynı akışta düzeltmeye çevirir (`approvedScopeFix`), «Ekleme» bugünkü gibi bırakır.
   * Alan eksik ya da bozukken soru yok, görünür not. Her kapsam dışı bulgunun kararı
   * `risk-scope-question` olayına. Öteki bulgular aynı nesne, aynı sırada. Soru beklenirken durdurulursa "aborted".
   */
  private async resolveScopeQuestions(decisions: RiskDecision[]): Promise<RiskDecision[] | "aborted"> {
    if (!decisions.some(isScopeBlockedRisk)) return decisions;
    const out: RiskDecision[] = [];
    const invalid: string[] = [];
    for (const d of decisions) {
      const outcome = scopeAskOutcome(d);
      if (outcome === null) {
        out.push(d);
        continue;
      }
      const s = d.scope_ask;
      // Prompt 225: geçerli karar iki gerekçeyi kayda taşır (eklenmezse ne kaybedilir; neden soruldu ya da sorulmadı).
      const valid = outcome === "ask" || outcome === "show";
      const reason = valid && s && (s.kind === "ask" || s.kind === "show") ? s.reason : "";
      const decisionWhy = valid && s && (s.kind === "ask" || s.kind === "show") ? s.decisionWhy : "";
      const base: ScopeQuestionRecord = {
        outcome,
        risk: d.risk.slice(0, 300),
        ...(reason ? { reason } : {}),
        ...(decisionWhy ? { decision_why: decisionWhy } : {}),
      };
      if (outcome !== "ask") {
        const problem = outcome === "malformed" ? scopeAskProblem(s) : null;
        if (problem) base.why = problem;
        if (outcome === "missing" || outcome === "malformed") invalid.push(`${d.risk.slice(0, 120)} (${problem ?? "alan yok"})`);
        await this.recordScopeQuestion(base);
        out.push(d);
        continue;
      }
      const fixPhase = s?.kind === "ask" && s.fixPhase ? s.fixPhase : "code";
      const { sel, riskTr } = await this.askScopeQuestion(d, reason, decisionWhy, fixPhase);
      const ans = scopeAnswerOf(sel);
      await this.recordScopeQuestion({
        ...base,
        answer: ans.kind,
        ...(ans.kind === "add" ? { fix_phase: fixPhase } : {}),
        ...(ans.kind === "add" && ans.instruction ? { instruction: ans.instruction } : {}),
      });
      // Yanıtsız kapanış yalnız durdurmada olur (kart ve sürücü boş yanıt göndermez); boş yanıt eklemez.
      if (ans.kind === "none" && this.scopeAborted) return "aborted";
      if (ans.kind === "add") {
        emitChatMessage("system", `✅ Eklenecek: ${riskTr} — risk düzeltmeleriyle aynı akışta.`);
        out.push(approvedScopeFix(d, ans.instruction));
      } else {
        emitChatMessage("system", `⏭️ Eklenmeyecek: ${riskTr} — şartnamenin kapsam dışı kararı geçerli.`);
        out.push(d);
      }
    }
    if (invalid.length > 0) {
      emitChatMessage(
        "system",
        `⚠️ Risk incelemesi kapsam dışı ${invalid.length} bulguda "sana sorulsun mu" kararını vermedi, bozuk verdi ya da gerekçesini yazmadı; bu bulgular sorulmadı, korumalar eklenmedi.`,
        { detail: invalid.join("\n") },
      );
    }
    return out;
  }

  /** Prompt 224: tek soru — sade metin soruda, ham teknik ayrıntı "Detay göster" alanında; önerilen seçenek YOK. */
  private async askScopeQuestion(
    d: RiskDecision,
    reason: string,
    decisionWhy: string,
    fixPhase: string,
  ): Promise<{ sel: string | null; riskTr: string }> {
    if (this.scopeAborted) return { sel: null, riskTr: d.risk };
    const [riskTr, reasonTr] = await Promise.all([trText(this.config, d.risk), trText(this.config, reason)]);
    emitChatMessage("system", `📌 Kapsam dışı bir koruma için kararını bekliyorum: ${riskTr}`, {
      detail:
        `Risk: ${d.risk}\nAyrıntı: ${d.detail ?? "(yok)"}\nÇürütücünün gerekçesi: ${reason}\n` +
        `Neden soruldu: ${decisionWhy}\nEklenirse: ${fixPhase}`,
    });
    const id = `${SCOPE_ASKQ_ID_PREFIX}${randomUUID()}`;
    const sel = await new Promise<string | null>((resolve) => {
      this.scopePending.set(id, resolve);
      emitAskq({
        id,
        question: scopeQuestionText(riskTr, reasonTr),
        options: [SCOPE_ADD, SCOPE_SKIP],
        allow_other: true,
        multi_select: false,
        // «Ekle» yalnız kullanıcıdan: composer metniyle cevaplanmaz.
        protected: true,
      });
    });
    return { sel, riskTr };
  }

  /** Prompt 224: kapsam dışı bulgunun kararı denetim kaydına (ayrıntı JSON; akış sonu özeti ve sonraki inceleme okur). */
  /**
   * Prompt 226: çürütücünün yanlış bulduğu kapsam dışı etiketleri (düzeltmeye dönen ya da eksik alan yüzünden not kalan) ve okunabilir
   * hükmü olmayan bulgular denetim kaydına yazılır (her biri bir olay, ayrıntı JSON). Okunamayanlar için sohbette tek uyarı satırı,
   * liste "Detay göster" alanında. Bulgular bugünkü gibi düşmüştür (kuşkuda düşür); yeniden deneme yok.
   */
  private async recordReviewChecks(review: Pick<DebateReviewResult, "scopeLabel" | "unreadableVerdicts">): Promise<void> {
    const write = (event: string, detail: string) =>
      appendAudit(this.state.project_root, { ts: Date.now(), phase: 9, event, caller: "mycl-orchestrator", detail }).catch((e) =>
        log.warn("phase-9", `${event} kaydı yazılamadı`, e),
      );
    for (const r of review.scopeLabel ?? []) await write(RISK_SCOPE_LABEL_EVENT, JSON.stringify(r));
    const unreadable = review.unreadableVerdicts ?? [];
    for (const u of unreadable) {
      await write(RISK_VERDICT_UNREADABLE_EVENT, JSON.stringify({ risk: u.risk.slice(0, 300), axis: u.axis, why: u.why }));
    }
    if (unreadable.length > 0) {
      emitChatMessage("system", `⚠️ ${unreadable.length} bulgunun doğrulama hükmü okunamadı, bulgular düşürüldü.`, {
        detail: unreadable.map((u) => `${u.risk.slice(0, 120)} (mercek: ${u.axis}; ${u.why})`).join("\n"),
      });
    }
  }

  private async recordScopeQuestion(r: ScopeQuestionRecord): Promise<void> {
    await appendAudit(this.state.project_root, {
      ts: Date.now(),
      phase: 9,
      event: RISK_SCOPE_QUESTION_EVENT,
      caller: "mycl-orchestrator",
      detail: JSON.stringify(r),
    });
  }
}

/**
 * Prompt 160: bu yinelemede Faz 8 kod yazdı mı (tamamlanma olayı var, atlama olayı yok — kapsam dışı ya da atlanan işte denetçi
 * kuralı uygulanmaz) ve hangi modelle (`phase-8-writer-model`; yoksa undefined → çağıran `tdd-codegen` çözümüne düşer).
 * Kayıt yoksa (ENOENT → boş liste) Faz 8 koşmamış sayılır. Okuma HATASINDA kural uygulanır (güvenli taraf: denetçi farklı).
 */
async function phase8WroteCodeThisIteration(state: State): Promise<{ wrote: boolean; writerId?: string }> {
  try {
    const since = state.iteration_started_at ?? 0;
    const ev = (await readAuditLog(state.project_root)).filter((e) => (e.ts ?? 0) >= since && e.phase === 8);
    const wrote = ev.some((e) => e.event === "phase-8-complete") && !ev.some((e) => e.event.startsWith("phase-8-skipped"));
    const writerId = lastPhase8Writer(ev);
    return writerId ? { wrote, writerId } : { wrote };
  } catch (err) {
    log.warn("phase-9", "Faz 8 kaydı okunamadı — denetçi kuralı güvenli tarafta uygulanıyor", err);
    return { wrote: true };
  }
}
