// phase-3 — Engineering Brief (production-schema).
//
// Faz 2'nin enriched intent_summary'sini alır, tag/stakeholder/constraint
// yapısına dökerek `.mycl/brief.md` üretir ve onaylatır.

import {
  appliedPlanEffort,
  escalatedModelEffort,
  PLAN_APPLIED_PHASES,
  PLAN_EFFORTS,
  PLAN_TIERS,
  planDomainOfPhase,
  resolvePhaseModelPlan,
  reviewerPlanNoteFor,
} from "./escalation.js";
import { lastDiscoveredModels } from "./model-discovery.js";
import { iterationKindOf, readSharedPhaseDurations, summarizeModelHistory } from "./cost-forecast.js";
import { phaseOutOfScope } from "./resume-decision.js";
import { findModel, modelForTier } from "./model-catalog.js";
import { readFile } from "node:fs/promises";
import { appendAudit, appendDecision } from "./audit.js";
import type { ProductionBackend } from "./base/production-schema-controller.js";
import { createProductionSchemaBackend } from "./base/production-schema-cli-backend.js";
import type { ToolDef } from "./claude-api.js";
import type { MyclConfig } from "./config.js";
import { emitError, emitChatMessage } from "./ipc.js";
import { log } from "./logger.js";
import { substitute } from "./template-engine.js";
import {
  buildConversationContext,
  renderConversationSection,
} from "./conversation-context.js";
import type { PhaseDeps } from "./phase-deps.js";
import type { PhaseSpec, State } from "./types.js";

const TOOL_WRITE_BRIEF: ToolDef = {
  name: "write_brief",
  description:
    "Persist the structured engineering brief — tags, stakeholders, constraints, and the optional pipeline phases this iteration requires.",
  input_schema: {
    type: "object",
    required: [
      "title",
      "summary",
      "tags",
      "stakeholders",
      "constraints",
      "needed_optional_phases",
      "needed_optional_phases_reason",
    ],
    properties: {
      title: { type: "string" },
      summary: { type: "string", description: "1-2 paragraph engineering summary." },
      tags: {
        type: "array",
        items: { type: "string" },
        description: "Canonical lowercase kebab-case tags.",
      },
      stakeholders: { type: "array", items: { type: "string" } },
      constraints: { type: "array", items: { type: "string" } },
      needed_optional_phases: {
        type: "array",
        items: { type: "integer", enum: [5, 6, 7, 8] },
        description:
          "Which OPTIONAL phases this iteration requires. Phases 4 (spec), 6 (UI review, in a project with a UI), 8 (TDD codegen) and 9-17 (risk + quality gates) ALWAYS run; only 5 (UI codegen) and 7 (DB design) can be left out. Pick the minimum set that fulfills the user intent. If the request brings anything new or different that the user will SEE or TYPE in the UI (a new field, column, button, label/text, total, validation message), Phase 5 IS required even when the main work is database or logic; 'DB schema change only' means nothing visible changes. Examples: a tiny UI tweak needs [5]; a DB change the user never sees needs [7]; a DB change shown in a form or list needs [5,7]; a backend logic change with nothing visible needs []; a full feature needs [5,7].",
      },
      needed_optional_phases_reason: {
        type: "string",
        description:
          "1-2 English sentences explaining WHY the chosen optional phases are sufficient (and why others are not needed). Orchestrator translates this to Turkish for UI display.",
      },
      // Prompt 153 (Ümit'in isteği): faz başına model SINIFI + efor planı. Zorunlu değil: eksik ya da geçersiz plan → o faz
      // bugünkü seçimle koşar (görünür not); akış durmaz.
      phase_model_plan: {
        type: "array",
        description:
          "Model CLASS + effort for EVERY phase that will run in this iteration (mandatory phases + the optional ones you chose). " +
          "Pick by the work each phase does for THIS request, the user's preference and the history in the first message. " +
          // Prompt 158: kayıtsız ucuzlatma yok (koşu 146: Faz 9 ucuz + düşükle beş kat yavaşladı).
          "If the history has NO result for a phase with a given class/effort, KEEP today's default for that phase (strong " +
          "for Phases 8 and 9); move a phase to a cheaper class ONLY when the history shows that phase passing first time " +
          "with that class. " +
          "Fixed floors MyCL enforces: Phase 8 can not be cheap + low; Phases 9 and 13 can not be cheap.",
        items: {
          type: "object",
          required: ["phase", "tier", "effort", "reason"],
          properties: {
            phase: { type: "integer" },
            tier: { type: "string", enum: [...PLAN_TIERS] },
            effort: { type: "string", enum: [...PLAN_EFFORTS] },
            reason: { type: "string", description: "One English sentence: why this class and effort fit this phase's work." },
          },
        },
      },
    },
  },
};

const TOOL_APPROVAL: ToolDef = {
  name: "request_brief_approval",
  description: "After brief is saved, summarize in 2-3 sentences and ask for approval.",
  input_schema: {
    type: "object",
    required: ["pitch"],
    properties: { pitch: { type: "string" } },
  },
};

interface BriefData {
  title: string;
  summary: string;
  tags: string[];
  stakeholders: string[];
  constraints: string[];
  needed_optional_phases: number[];
  needed_optional_phases_reason: string;
  phase_model_plan?: unknown;
}

const TIER_TR: Record<string, string> = { strong: "güçlü", balanced: "dengeli", cheap: "ucuz" };
const EFFORT_TR: Record<string, string> = { low: "düşük", medium: "orta", high: "yüksek" };

/** Prompt 153: brifteki faz planı bölümü (alt sınırlar uygulanmış hâli; geçersiz satırlar notta). */
function phasePlanMarkdown(b: BriefData, fixed: boolean, config?: MyclConfig, state?: State): string {
  const plan = resolvePhaseModelPlan(b.phase_model_plan, computeNeededPhases(b.needed_optional_phases));
  const rows = plan.items.map((i) => {
    const applied = PLAN_APPLIED_PHASES.has(i.phase) && !fixed;
    // Prompt 158: gösterilen efor = uygulanan efor (Ayarlar'daki efor sınırı sohbet satırıyla aynı işlevden).
    const domain = planDomainOfPhase(i.phase);
    const eff = applied && domain && config ? appliedPlanEffort(i, config, domain) : { effort: i.effort, capped: false };
    const effortText = eff.capped ? `${EFFORT_TR[i.effort]} → ${EFFORT_TR[eff.effort] ?? eff.effort} (Ayarlar'daki efor sınırı)` : EFFORT_TR[i.effort];
    return (
      `- Faz ${i.phase}: ${TIER_TR[i.tier]} · ${effortText} — ${i.reason}` +
      (i.adjusted ? ` *(${i.adjusted})*` : "") +
      (applied ? " *(uygulanır)*" : " *(yalnız kayıt)*") +
      // Prompt 160: Faz 9 denetçisi kodu yazandan farklı (plan iletisiyle aynı işlev).
      (i.phase === 9 && config && state ? reviewerPlanNoteFor(state, config, plan.items, lastDiscoveredModels()) : "")
    );
  });
  const notes = plan.notes.map((n) => `- ⚠️ ${n}`);
  return `## Faz model planı\n\n${[...rows, ...notes].join("\n") || "- (plan yok — bugünkü seçim)"}\n`;
}

// Prompt 167: gösterilen = uygulanan. Akış yalnız Faz 5 ve 7'yi kapsam dışı bırakabilir (`phaseOutOfScope`); Faz 6 (arayüzlü
// projede) ve Faz 8 her zaman koşar → zorunlu listede (eskiden brif onları "atlanacak" gösterebiliyordu).
const MANDATORY_PHASES = [4, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
const OPTIONAL_PHASE_LABELS: Record<number, string> = {
  5: "Faz 5 — UI Yapımı",
  7: "Faz 7 — Veritabanı Tasarımı",
};
const MANDATORY_PHASE_LABELS: Record<number, string> = {
  4: "Faz 4 — Spec Yazımı",
  6: "Faz 6 — UI İnceleme",
  8: "Faz 8 — TDD Uygulama",
  9: "Faz 9 — Risk İncelemesi",
  10: "Faz 10 — Lint",
  11: "Faz 11 — Sadeleştirme",
  12: "Faz 12 — Performans",
  13: "Faz 13 — Güvenlik",
  14: "Faz 14 — Birim Testler",
  15: "Faz 15 — Entegrasyon Testleri",
  16: "Faz 16 — E2E Testler",
  17: "Faz 17 — Sızma Testi",
};

/**
 * LLM needed_optional_phases'i invalid (duplicate, out-of-range) dönerse
 * dedupe + filter; tüm zorunlu fazları ekle; sıralı dön.
 */
/**
 * SAF (prompt 167): brifte "çalışacak" ve "atlanacak" fazlar — akışın kapsam kuralıyla (`phaseOutOfScope`) aynı kaynak: yalnız
 * Faz 5 ve 7 kapsam dışı kalabilir; arayüzsüz projede Faz 6 sınıflandırıcıyla atlanır (nedeniyle gösterilir).
 */
export function briefPhaseLists(
  optional: number[],
  skipUi: boolean,
): { running: number[]; skipped: Array<{ phase: number; why: string }> } {
  const needed = computeNeededPhases(optional);
  const running = needed.filter((p) => !(skipUi && p === 6));
  const skipped: Array<{ phase: number; why: string }> = [];
  for (const p of [5, 6, 7]) {
    if (p === 6) {
      if (skipUi) skipped.push({ phase: 6, why: "atlanacak — arayüzsüz proje" });
      continue;
    }
    if (phaseOutOfScope(p, needed)) skipped.push({ phase: p, why: "atlanacak" });
  }
  return { running, skipped };
}

export function computeNeededPhases(optional: number[]): number[] {
  // Prompt 167: yalnız 5 ve 7 seçimliktir; 6 ve 8 zorunlu listede (model yine de yazarsa zararsız, tekrar edilmez).
  const validOptional = Array.from(new Set(optional.filter((p) => p === 5 || p === 7)));
  const all = [...MANDATORY_PHASES, ...validOptional];
  return Array.from(new Set(all)).sort((a, b) => a - b);
}

export function briefToMarkdown(b: BriefData, planFixed = false, config?: MyclConfig, state?: State): string {
  const { running, skipped } = briefPhaseLists(b.needed_optional_phases, state?.skip_ui_phases === true);
  const neededLines = running.map((p) => {
    const label = MANDATORY_PHASE_LABELS[p] ?? OPTIONAL_PHASE_LABELS[p] ?? `Faz ${p}`;
    const mandatory = MANDATORY_PHASES.includes(p) ? " *(zorunlu)*" : "";
    return `- ${label}${mandatory}`;
  });
  const skippedLines = skipped.map((s) => `- ~~${MANDATORY_PHASE_LABELS[s.phase] ?? OPTIONAL_PHASE_LABELS[s.phase]}~~ (${s.why})`);

  return `# ${b.title}

## Summary

${b.summary}

## Tags

${b.tags.map((t) => `- \`${t}\``).join("\n")}

## Stakeholders

${b.stakeholders.map((s) => `- ${s}`).join("\n")}

## Constraints

${b.constraints.map((c) => `- ${c}`).join("\n")}

## Bu iterasyonda çalışacak fazlar

${neededLines.join("\n")}

${skippedLines.length > 0 ? `### Atlanacak opsiyonel fazlar\n\n${skippedLines.join("\n")}\n` : ""}
### Gerekçe

${b.needed_optional_phases_reason}

${phasePlanMarkdown(b, planFixed, config, state)}`;
}

export class Phase3Controller {
  private base: ProductionBackend | null = null;
  /** Fail durumunda kullanıcıya gösterilecek mesaj için error context. */
  public lastFailReason?: string;
  public statePatch: Partial<State> = {};

  private readonly state: State;
  private readonly config: MyclConfig;
  private readonly spec: PhaseSpec;
  constructor(deps: PhaseDeps) {
    this.state = deps.state;
    this.config = deps.config;
    this.spec = deps.spec;
  }

  submitAskqAnswer(askqId: string, selected_tr: string): void {
    this.base?.submitAskqAnswer(askqId, selected_tr);
  }

  abort(): void {
    this.base?.abort();
  }

  /**
   * Prompt 153: faz planı girdileri — sınıfların bugünkü modelleri (var olan ayar/katalog), kullanıcının tercihi ve ortak süre
   * kaydının aynı yığın + iş türü özeti. Kayıt okunamazsa bunu söyler (sessiz değil).
   */
  private async phasePlanInputs(): Promise<string> {
    const tiers = PLAN_TIERS.map((t) => {
      const m = modelForTier(t, this.config.selected_models.model_tiers);
      const blurb = findModel(m.id)?.blurb;
      return `- ${t}: ${m.label}${blurb ? ` — ${blurb}` : ""}`;
    });
    const pref = this.config.selected_models.phase_plan_preference ?? "balance";
    let history: string[];
    try {
      history = summarizeModelHistory(
        await readSharedPhaseDurations(),
        this.state.stack ?? "unknown",
        iterationKindOf(this.state.iteration_count ?? 1),
      );
      if (history.length === 0) history = ["(no runs with a recorded class/effort yet for this stack and iteration kind)"];
    } catch (err) {
      log.warn("phase-3", "faz planı: ortak kayıt okunamadı", err);
      history = ["(history could not be read)"];
    }
    return [
      "## Inputs for phase_model_plan",
      "Model classes available now:",
      ...tiers,
      `User preference: ${pref} (speed = cheaper/faster where quality is not at risk; quality = stronger where in doubt).`,
      // Prompt 158: uygulanan efor kullanıcının efor ayarını aşamaz — Faz 3 bunu bilerek seçsin.
      `User effort setting: ${this.config.claude_code_flags.effort ?? "max"} — the applied effort of a phase can not exceed it.`,
      "History (same stack, same iteration kind; first-pass = gate passed without a failure):",
      ...history.map((h) => `- ${h}`),
    ].join("\n");
  }

  async run(): Promise<"complete" | "fail"> {
    log.info("phase-3", "run start");

    if (!this.state.intent_summary) {
      emitError("Faz 3: niyet özeti eksik", null);
      this.lastFailReason = "intent_summary missing (Phase 1 incomplete)";
      return "fail";
    }
    if (!this.spec.production_config) {
      emitError("Faz 3 üretim yapılandırması eksik", null);
      this.lastFailReason = "production_config missing in spec";
      return "fail";
    }

    let systemPrompt: string;
    try {
      // YZLLM 2026-06-12 (sıfır-risk perf): template-oku + conversation-context bağımsız salt-okunur → paralel.
      const [tmpl, convSection] = await Promise.all([
        readFile(this.spec.prompt_template_path!, "utf-8"),
        buildConversationContext(this.config, this.state, { recentLanguage: "en" })
          .then((c) => renderConversationSection(c, { forMainAgent: true }))
          .catch(() => ""),
      ]);
      systemPrompt = substitute(tmpl, {
        INTENT_SUMMARY: this.state.intent_summary,
        CONVERSATION_CONTEXT: convSection,
      });
    } catch (err) {
      log.error("phase-3", "template load failed", err);
      emitError("Şablon yüklenemedi", String(err));
      this.lastFailReason = `template load failed: ${String(err)}`;
      return "fail";
    }
    const escMe = escalatedModelEffort(this.state, this.config, "briefing");
    const planInputs = await this.phasePlanInputs();
    this.base = createProductionSchemaBackend({
      tag: "phase-3",
      phaseId: 3,
      state: this.state,
      config: this.config,
      systemPrompt,
      modelId: escMe.modelId,
      effortOverride: escMe.effort,
      apiKey: this.config.api_keys.main,
      initialUserMessage: `Begin Phase 3: write the engineering brief.\n\n${planInputs}`,
      tools: [TOOL_WRITE_BRIEF, TOOL_APPROVAL],
      production: this.spec.production_config,
      betas: this.config.claude_code_flags.betas,
      artifactRenderer: (input) =>
        briefToMarkdown(input as unknown as BriefData, this.config.selected_models.phase_plan_mode === "fixed", this.config, this.state),
    });

    const outcome = await this.base.run();
    if (outcome.kind === "approved") {
      // v15.6: LLM needed_optional_phases proposes the iteration's scope.
      // Faz 3 sonrası `index.ts` ek bir scope-confirm askq emit eder; kullanıcı
      // onaylayana kadar state.needed_phases set EDİLMEZ — sadece
      // `needed_phases_proposed` (statePatch'te). Aşağıda compute + sakla.
      const optionalRaw = (outcome.writeInput.needed_optional_phases ?? []) as number[];
      const proposed = computeNeededPhases(optionalRaw);
      this.statePatch.needed_phases_proposed = proposed;
      // Prompt 153: faz planı (alt sınırlar uygulanmış; yineleme kapsamlı). Geçersiz satırlar notta, o fazlar bugünkü seçimle.
      const plan = resolvePhaseModelPlan(outcome.writeInput.phase_model_plan, proposed);
      this.statePatch.phase_model_plan = {
        iteration: this.state.iteration_count ?? 1,
        ...(this.state.iteration_started_at !== undefined ? { iteration_started_at: this.state.iteration_started_at } : {}),
        items: plan.items.map((i) => ({ ...i })),
        ...(plan.notes.length > 0 ? { notes: plan.notes } : {}),
      };
      log.info("phase-3", "needed phases proposed", { phases: proposed });

      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 3,
        event: "phase-3-brief-approve",
        caller: "user",
        detail: `sha256=${outcome.artifact_hash} scope=${proposed.join(",")}`,
      });
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 3,
        event: "phase-3-complete",
        caller: "mycl-orchestrator",
      });
      // ADR: bu iterasyonun kapsam kararı + gerekçesi (otomatik, non-blocking).
      try {
        const skipped = [5, 7].filter((p) => !proposed.includes(p)); // prompt 167: yalnız 5 ve 7 seçimlik
        await appendDecision(this.state.project_root, {
          ts: Date.now(),
          phase: 3,
          iteration: this.state.iteration_count ?? 1,
          title: String(outcome.writeInput.title ?? "Engineering brief"),
          context: String(outcome.writeInput.summary ?? "").slice(0, 280),
          alternatives_considered: skipped.map((p) => OPTIONAL_PHASE_LABELS[p]),
          chosen: `phases [${proposed.join(",")}]`,
          reason: String(outcome.writeInput.needed_optional_phases_reason ?? ""),
        });
      } catch (err) {
        // ADR karar-kaydı (sessiz-fallback denetimi): müfettiş/orkestratör trajectory'sini besler → sessiz
        // kayıp bağlam-eksiği doğurur (tekrarlayan = disk/izin). log.warn→log.error + görünür.
        log.error("phase-3", "faz-kapsamı karar kaydı (ADR) yazılamadı — orkestratör belleği/trajectory eksik kalabilir", err);
        emitChatMessage("system", "⚠️ Faz 3: faz kapsamı karar kaydı yazılamadı (disk/izin?) — orkestratör belleği eksik kalabilir.");
      }
      log.info("phase-3", "complete");
      return "complete";
    }
    this.lastFailReason =
      outcome.kind === "failed"
        ? outcome.reason
        : `unexpected outcome kind=${outcome.kind}`;
    return "fail";
  }
}
