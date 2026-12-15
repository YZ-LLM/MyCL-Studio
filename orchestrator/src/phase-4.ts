// phase-4 — Engineering Spec Writing (production-schema).
//
// Faz-spesifik mantık: state.intent_summary kontrolü, template'e enjekte,
// production-schema base controller'ı çalıştır. Spec.md base tarafında yazılır;
// approve geldiğinde state.spec_approved + spec_hash patch'i yapılır.

import { readFile } from "node:fs/promises";
import { appendAudit, appendDecision } from "./audit.js";
import { approvalIsAutomatic, type ProductionBackend } from "./base/production-schema-controller.js";
import { createProductionSchemaBackend } from "./base/production-schema-cli-backend.js";
import type { ToolDef } from "./claude-api.js";
import type { MyclConfig } from "./config.js";
import { emitChatMessage, emitError } from "./ipc.js";
import { log } from "./logger.js";
import { translate } from "./translator.js";
import { escalatedModelEffort } from "./escalation.js";
import { modelChoiceLineIfChanged } from "./model-catalog.js";
import { blindspotLensDecision, specIsConsequential } from "./pre-commit-lens-gate.js";
import { withDevsPath } from "./devs-paths.js";
import { APPROVED_SPEC_REL, saveApprovedSpec } from "./phase-artifacts.js";
import { runBlindspotLens, lensActions, lensHighAuditDetail, type LensResult } from "./pre-commit-lens.js";
import { buildRelevantEngineeringBrief } from "./relevance/injectors.js";
import { substitute } from "./template-engine.js";
import {
  buildConversationContext,
  renderConversationSection,
} from "./conversation-context.js";
import type { PhaseDeps } from "./phase-deps.js";
import type { PhaseSpec, State } from "./types.js";
import { impactContextForAgent } from "./phase-3.js";
import { startContractNeed, type StartContractNeed } from "./dev-server-command.js";

/** Prompt 178: Faz 3'ün öngördüğü etki varsa Faz 4'e riskler bölümü talimatıyla. */
function impactForSpec(text: string): string {
  return text ? `${text}Cover these in the spec's Risks section; do not change existing behavior that is not listed as changing.\n` : "";
}

const TOOL_WRITE_SPEC: ToolDef = {
  name: "write_spec",
  description:
    "Persist the structured engineering spec. Call once with a complete spec; orchestrator saves to disk and confirms.",
  input_schema: {
    type: "object",
    required: ["title", "scope", "acceptance_criteria", "out_of_scope", "risks"],
    properties: {
      title: { type: "string", description: "Short specific spec title (5-10 words)." },
      scope: {
        type: "string",
        description: "1-2 paragraphs — what's included AND what's excluded.",
      },
      acceptance_criteria: {
        type: "array",
        description:
          "3-7 testable conditions, AC1..ACn ids. PREFER behavioral (Given/When/Then) " +
          "shape for each: fill given/when/then with the precondition, the action/event, and the " +
          "OBSERVABLE outcome to assert. This makes WHAT to test explicit (BDD-as-spec; the test " +
          "asserts the 'then'). For a trivial binary check, statement alone is fine (given/when/then optional).",
        items: {
          type: "object",
          required: ["id", "statement"],
          properties: {
            id: { type: "string", description: "AC1, AC2, ..." },
            statement: { type: "string", description: "One-line human-readable summary of the criterion." },
            given: { type: "string", description: "Optional (BDD): the precondition / starting state." },
            when: { type: "string", description: "Optional (BDD): the action or event that occurs." },
            then: { type: "string", description: "Optional (BDD): the OBSERVABLE outcome the test must assert." },
          },
        },
      },
      out_of_scope: {
        type: "array",
        description: "1-5 deferred items.",
        items: { type: "string" },
      },
      risks: {
        type: "array",
        description: "1-4 technical risks.",
        items: {
          type: "object",
          required: ["title", "detail"],
          properties: {
            title: { type: "string" },
            detail: { type: "string" },
          },
        },
      },
      start_commands: {
        type: "array",
        description:
          "How the app is started: one entry per command the user runs (e.g. the dev command, plus backend/frontend commands " +
          "when they are separate). Each: {command, starts (what it starts), opens_ui (true for the command that opens the UI)}. " +
          "A single-server start command reads its port from the PORT environment variable; the requested port is only the default when PORT is absent. " +
          "REQUIRED when the project has no start command yet (first build); omit when the project already has its start commands.",
        items: {
          type: "object",
          required: ["command", "starts"],
          properties: {
            command: { type: "string" },
            starts: { type: "string" },
            opens_ui: { type: "boolean" },
          },
        },
      },
      assumptions: {
        type: "array",
        description:
          "Assumptions you made that the user did NOT explicitly state but the spec depends on (e.g. you inferred an acceptance criterion, picked a default, interpreted a vague word). Each: {assumption, why}. Omit/empty if everything came directly from the user. NOT a gate — the user SEES these so they can object if one is wrong.",
        items: {
          type: "object",
          required: ["assumption", "why"],
          properties: {
            assumption: { type: "string" },
            why: { type: "string" },
          },
        },
      },
    },
  },
};

const TOOL_REQUEST_APPROVAL: ToolDef = {
  name: "request_spec_approval",
  description:
    "After spec is saved, summarize in 2-3 sentences (elevator pitch) and ask for user approval.",
  input_schema: {
    type: "object",
    required: ["pitch"],
    properties: {
      pitch: { type: "string", description: "2-3 sentence summary of the saved spec." },
    },
  },
};

interface SpecData {
  title: string;
  scope: string;
  acceptance_criteria: Array<{
    id: string;
    statement: string;
    /** Birim 3 (BDD-as-spec): opsiyonel davranış şekli. Boşsa düz statement (geri-uyumlu). */
    given?: string;
    when?: string;
    then?: string;
  }>;
  out_of_scope: string[];
  risks: Array<{ title: string; detail: string }>;
  /** #1 (varsayım görünürlüğü): kullanıcının açıkça demediği ama spec'in dayandığı varsayımlar. Opsiyonel. */
  assumptions?: Array<{ assumption: string; why: string }>;
  /** Prompt 202: başlatma sözleşmesi; "Dev Workflow & Scripts" bölümü bundan basılır. İlk kurulumda zorunlu (`startContractProblem`). */
  start_commands?: StartCommand[];
}

export interface StartCommand {
  command: string;
  starts: string;
  opens_ui?: boolean;
}

/** SAF: boş ya da yer tutucu ("...", CLI iskeletinden kopya) komutlu ya da açıklamasız girdileri ele (ajan yarım nesne gönderebilir). */
function validStartCommands(raw: unknown): StartCommand[] {
  if (!Array.isArray(raw)) return [];
  const real = (v: unknown): boolean => typeof v === "string" && v.trim() !== "" && v.trim() !== "...";
  return raw.filter(
    (e): e is StartCommand => !!e && typeof e === "object" && real((e as StartCommand).command) && real((e as StartCommand).starts),
  );
}

/**
 * SAF (prompt 202): başlatma sözleşmesi eksikse ajana dönecek neden, tamamsa null. Zorunlu değilse hep null (var olan projede
 * bugünkü davranış). Neden kısa tutulur: CLI yolu hatayı 120 karakterde keser.
 */
export function startContractProblem(raw: unknown, need: StartContractNeed): string | null {
  if (!need.required) return null;
  const entries = validStartCommands(raw);
  if (entries.length === 0) return "start_commands required: no start command yet; list {command, starts, opens_ui}";
  if (need.needsUi && !entries.some((e) => e.opens_ui === true)) return "start_commands: set opens_ui=true on the command that opens the UI";
  return null;
}

/** Harfe bitişik sayılar (şartnamenin `AC3` kimliği, `v2`) değer sayılmaz; yoksa AC numaraları eksik küçük sayıları gizler. */
const NUMBER_TOKEN = /(?<![\p{L}\d])\d+(?:[.,]\d+)*/gu;

/** Bir sayının karşılaştırma biçimleri: yazıldığı gibi, ayraçlar yer değiştirmiş (2,5 ↔ 2.5; 10.000 ↔ 10,000). */
function numberForms(tok: string): string[] {
  return [tok, tok.replace(/,/g, "."), tok.replace(/\./g, ",")];
}

/**
 * SAF (prompt 268): metindeki sayısal değerler, ilk görülüş sırasıyla ve tekrarsız. Satır başındaki madde numarası ("1." ya da
 * "2)") sayılmaz.
 */
export function requestNumbers(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(NUMBER_TOKEN)) {
    const at = m.index ?? 0;
    const before = text.slice(text.lastIndexOf("\n", at - 1) + 1, at);
    if (before.trim() === "" && /^[.)]\s/.test(text.slice(at + m[0].length, at + m[0].length + 2))) continue;
    if (!out.includes(m[0])) out.push(m[0]);
  }
  return out;
}

/**
 * SAF (prompt 268, deneme 286): kullanıcının istek metnindeki sayısal değerlerden şartname metninde geçmeyenler. İstek "3210
 * portunda çalışsın" dedi, şartname "the requested port" yazdı; değer hiçbir yerde yakalanmadan düştü. Yalnız sayılar (ad ve
 * yasak için dil çözümlemesi yok); şartnamedeki daha uzun bir sayının parçası eşleşme sayılmaz (3210 ≠ 13210).
 */
export function missingRequestValues(requestText: string, specText: string): string[] {
  const inSpec = new Set(requestNumbers(specText).flatMap(numberForms));
  return requestNumbers(requestText).filter((n) => !numberForms(n).some((f) => inSpec.has(f)));
}

/** Prompt 268: şartname onay sorusunun başına konan satır; eksik yoksa null. */
export function requestValuesNotice(missing: readonly string[]): string | null {
  return missing.length === 0 ? null : `⚠️ İsteğinizdeki şu değer(ler) şartnamede yok: ${missing.join(", ")}`;
}

export function specToMarkdown(spec: SpecData): string {
  // Birim 3 (BDD-as-spec): given/when/then VARSA girintili alt-bullet olarak render edilir
  // (davranışı + assert edilecek "then"i görünür kılar). Alt-bullet'lar `**ACn**:` desenine
  // UYMAZ → parseAcIds/parseAcTexts/countAcceptanceCriteria onları AC saymaz (geri-uyumlu).
  // GWT değerini tek-satıra indir + placeholder/boş ele. KRİTİK (düşman-gözü K3-c): newline
  // bırakırsak 2.+ satırlar sütun-0'a düşer → kozmetik bozulma + metin `- **ACn**:` içerirse
  // parseAcIds FANTOM AC üretir (countAC şişer → yanlış-fail). K1: cli-skeleton "..."
  // placeholder'ını da ele (zayıf CLI ajanı literal kopyalarsa gürültü sızmasın).
  const cleanGwt = (s?: string): string | null => {
    if (!s) return null;
    const t = s.trim().replace(/\s*\n\s*/g, " ");
    return t === "" || t === "..." ? null : t;
  };
  const ac = spec.acceptance_criteria
    .map((a) => {
      let line = `- **${a.id}**: ${a.statement}`;
      const gwt: string[] = [];
      const g = cleanGwt(a.given);
      const w = cleanGwt(a.when);
      const th = cleanGwt(a.then);
      if (g) gwt.push(`  - _Given:_ ${g}`);
      if (w) gwt.push(`  - _When:_ ${w}`);
      if (th) gwt.push(`  - _Then:_ ${th}`);
      if (gwt.length > 0) line += "\n" + gwt.join("\n");
      return line;
    })
    .join("\n");
  const oos = spec.out_of_scope.map((s) => `- ${s}`).join("\n");
  const risks = spec.risks
    .map((r) => `### ${r.title}\n${r.detail}`)
    .join("\n\n");
  // #1 (varsayım görünürlüğü): yalnız varsayım VARSA bölüm yazılır (AC3 — varsayım yoksa gürültü yok).
  const assumptions =
    spec.assumptions && spec.assumptions.length > 0
      ? `
## Assumptions (kullanıcı açıkça belirtmedi — yanlışsa itiraz et)

${spec.assumptions.map((a) => `- **${a.assumption}** — ${a.why}`).join("\n")}
`
      : "";
  // Prompt 202: Faz 5 şablonu bu bölümü olduğu gibi uygular; metin başlığı aranmaz, yapılandırılmış alandan basılır.
  const starts = validStartCommands(spec.start_commands);
  const devWorkflow =
    starts.length > 0
      ? `
## Dev Workflow & Scripts

${starts.map((e) => `- \`${e.command.trim()}\` — ${e.starts.trim().replace(/\s*\n\s*/g, " ")}${e.opens_ui ? " (opens the UI)" : ""}`).join("\n")}

A single-server start command reads its port from the \`PORT\` environment variable; the requested port is the default only when \`PORT\` is absent.
`
      : "";
  return `# ${spec.title}

## Scope

${spec.scope}

## Acceptance Criteria

${ac}

## Out of Scope

${oos}

## Risks

${risks}
${devWorkflow}${assumptions}`;
}

/**
 * Kör nokta merceğinin sonucunu kayda geçir: temiz değilse sohbet iletisi, `blindspot-lens` sayımı, her `high` görüş.
 * Mercek İZ BIRAKIR (2026-09-18): eskiden çıktı yalnız sohbete basılıyordu, yani merceğin koşup koşmadığı ve ne bulduğu sonradan
 * ölçülemiyordu. Prompt 130: `high` görüşler iş AÇMAZ; her biri bir denetim olayı olur ve aynı yinelemenin Faz 9'u onu kod
 * kurulduktan sonra çürütücüyle doğrular. Prompt 193: onay insandaysa onaydan önce, otomatikse Faz 8'den önce çağrılır.
 */
async function writeSpecLensResult(projectRoot: string, lens: LensResult): Promise<void> {
  const acts = lensActions(lens);
  if (!lens.clean && acts.chat) emitChatMessage("system", acts.chat);
  if (acts.auditDetail) {
    await appendAudit(projectRoot, {
      ts: Date.now(),
      phase: 4,
      event: "blindspot-lens",
      caller: "mycl-orchestrator",
      detail: acts.auditDetail,
    }).catch(() => {});
  }
  for (const b of acts.high) {
    await appendAudit(projectRoot, {
      ts: Date.now(),
      phase: 4,
      event: "blindspot-lens-high",
      caller: "mycl-orchestrator",
      detail: lensHighAuditDetail(b),
    }).catch(() => {});
  }
}

/** Prompt 193: arka planda koşan merceğin sonucu ve bitip bitmediği. Sonuç hiç reddetmez (beklenmeyen hata bugünkü hata notuna döner). */
interface BackgroundLens {
  result: Promise<LensResult>;
  settled: () => boolean;
}

function inBackground(lens: Promise<LensResult>): BackgroundLens {
  let done = false;
  const result = lens
    .catch((e: unknown): LensResult => ({ ran: true, clean: false, blindspots: [], error: String(e).slice(0, 160) }))
    .finally(() => {
      done = true;
    });
  return { result, settled: () => done };
}

/** Prompt 193: onaylanan spec'in beklenmeyen merceği; proje başına bir kayıt (proje değişse de sonuç kaybolmaz). */
interface HeldSpecLens extends BackgroundLens {
  iterationStartedAt: number | undefined;
  specHash: string;
}
const heldSpecLens = new Map<string, HeldSpecLens>();

/** Prompt 193: bellekteki sonuç MyCL yeniden başladığı için kaybolduysa denetim kaydındaki mercek hatası ayrıntısı. */
export const SPEC_LENS_LOST_DETAIL = "error=sonuç yeniden başlatmada kayboldu";

/**
 * Prompt 193 (deneme 173: onay otomatikken Faz 4 merceği 1 dk 59 sn bekletti, sonucu onayı etkilemedi). Onay otomatik verildiyse
 * mercek onaydan önce beklenmez; sonucu en geç Faz 8 ya da Faz 9 başlamadan burada beklenir ve bugünkü yazımla kayda geçer
 * (sohbet iletisi, `blindspot-lens`, `blindspot-lens-high`; Faz 9 `high` görüşleri bugünkü gibi bulur). Tutulan sonuç yalnız bu
 * projenin şu anki onaylı spec'ine ve yinelemesine aitse yazılır: spec düzeltildi, iptal edildi ya da yeniden yazıldıysa ya da iş
 * düştüyse eski spec'in sonucu yazılmaz (giriş merceğindeki "başlarken yakala, yazarken karşılaştır" deseni). Durumda bu spec için
 * işaret var ama bellekte sonuç yoksa MyCL arada yeniden başlamıştır: kayıp görünür söylenir ve mercek hatası gibi kaydedilir.
 * Dönen yama işareti temizler; çağıran durumu kaydeder. Merceğe süre sınırı yok: ölçü aynı, yalnız bekleme yeri değişti.
 */
export async function settleDeferredSpecLens(state: State): Promise<Partial<State>> {
  const root = state.project_root;
  const held = heldSpecLens.get(root);
  heldSpecLens.delete(root);
  const marker = state.spec_lens_deferred;
  const patch: Partial<State> = marker ? { spec_lens_deferred: undefined } : {};
  if (held && held.specHash === state.spec_hash && held.iterationStartedAt === state.iteration_started_at) {
    if (!held.settled()) {
      emitChatMessage("system", "⏳ Faz 4'ün bağımsız kör nokta merceği hâlâ sürüyor; sonucunu Faz 8'den önce bekliyorum.");
    }
    await writeSpecLensResult(root, await held.result);
    return patch;
  }
  if (held) {
    log.info("phase-4", "beklenmeyen spec merceğinin sonucu yazılmadı: onaylı spec ya da yineleme değişti", {
      held: held.specHash.slice(0, 12),
      current: (state.spec_hash ?? "").slice(0, 12),
    });
  }
  if (marker && marker.spec_hash === state.spec_hash && marker.iteration_started_at === state.iteration_started_at) {
    emitChatMessage(
      "system",
      "⚠️ Faz 4'ün bağımsız kör nokta merceğinin sonucu MyCL yeniden başladığı için kayboldu; Faz 9 bu spec için mercek görüşü almayacak.",
    );
    await appendAudit(root, {
      ts: Date.now(),
      phase: 4,
      event: "blindspot-lens",
      caller: "mycl-orchestrator",
      detail: SPEC_LENS_LOST_DETAIL,
    }).catch(() => {});
  }
  return patch;
}

export class Phase4Controller {
  private base: ProductionBackend | null = null;
  /** Prompt 193: boru hattı açar; açık değilse (tek faz koşusu) mercek bugünkü gibi onaydan önce beklenir. */
  private lensDeferral = false;
  /** Prompt 193: bu taslağın beklenmeyen merceği (yalnız onay otomatikse); her yeni taslak öncekini düşürür. */
  private deferredLens: BackgroundLens | null = null;
  /** Fail durumunda kullanıcıya gösterilecek mesaj için error context. */
  public lastFailReason?: string;
  public statePatch: Partial<State> = {};

  private readonly state: State;
  private readonly config: MyclConfig;
  private readonly spec: PhaseSpec;
  /** Prompt 268: yinelemenin kullanıcı metni (kuyruk işi); yoksa istek değeri denetimi koşmaz. */
  private readonly userRequestText: string | undefined;
  /** Prompt 268: son taslakta şartnamede geçmeyen istek değerleri satırı (onay sorusunun başına); her taslakta yeniden hesaplanır. */
  private valuesNotice: string | null = null;
  constructor(deps: PhaseDeps) {
    this.state = deps.state;
    this.config = deps.config;
    this.spec = deps.spec;
    this.userRequestText = deps.userRequestText;
  }

  /**
   * Prompt 193: onay otomatik verilecekse kör nokta merceği onaydan önce beklenmez; onaylanan spec'e bağlanıp tutulur ve sonucunu
   * `settleDeferredSpecLens` Faz 8 ya da Faz 9 başlamadan yazar. Yalnız o çağrıyı yapan boru hattı açar.
   */
  deferLensOnAutoApproval(): void {
    this.lensDeferral = true;
  }

  submitAskqAnswer(askqId: string, selected_tr: string): void {
    this.base?.submitAskqAnswer(askqId, selected_tr);
  }

  /**
   * Prompt 268: onaydan önce, isteğin sayısal değerlerinden şartnamede geçmeyenler. Varsa satır onay sorusunun başına konur
   * (otomatik onayda sohbete düşer) ve kayda `spec-request-values-missing` yazılır. Engellemez: kullanıcı bilerek vazgeçmiş olabilir.
   */
  private async checkRequestValues(specInput: SpecData): Promise<void> {
    const missing = this.userRequestText ? missingRequestValues(this.userRequestText, specToMarkdown(specInput)) : [];
    this.valuesNotice = requestValuesNotice(missing);
    if (missing.length === 0) return;
    await appendAudit(this.state.project_root, {
      ts: Date.now(), phase: 4, event: "spec-request-values-missing", caller: "mycl-orchestrator", detail: missing.join(", "),
    }).catch((e: unknown) => log.warn("phase-4", "istek değeri kaydı yazılamadı", e));
  }

  abort(): void {
    this.base?.abort();
  }

  async run(): Promise<"complete" | "fail"> {
    log.info("phase-4", "run start");

    if (!this.state.intent_summary) {
      log.error("phase-4", "intent_summary missing in state");
      emitError("Niyet özeti eksik — önce Faz 1 tamamlanmalı", null);
      this.lastFailReason = "intent_summary missing (Phase 1 incomplete)";
      return "fail";
    }
    if (!this.spec.production_config) {
      log.error("phase-4", "production_config missing");
      emitError("Faz 4 üretim yapılandırması eksik", null);
      this.lastFailReason = "production_config missing in spec";
      return "fail";
    }

    // Brief.md artık doğrudan okunmuyor — relevance engine ile section bazlı
    // filter ediliyor. Boş veya alakasız brief durumunda sentinel string;
    // Phase 3 skip edildiyse "(no relevant brief sections found)" döner.
    let systemPrompt: string;
    try {
      // YZLLM 2026-06-12 (sıfır-risk perf): brief + template + conversation-context BAĞIMSIZ salt-okunur (ikisi LLM)
      // → paralel. Hiçbiri diğerinin sonucunu kullanmaz, yazma yok. readFile throw ederse Promise.all reddeder → try yakalar.
      const [tmpl, engineeringBrief, convSection] = await Promise.all([
        readFile(this.spec.prompt_template_path!, "utf-8"),
        buildRelevantEngineeringBrief(this.config, this.state, this.state.intent_summary),
        buildConversationContext(this.config, this.state, { recentLanguage: "en" })
          .then((c) => renderConversationSection(c, { forMainAgent: true }))
          .catch((e) => {
            log.warn("phase-4", "konuşma-bağlamı kurulamadı — prompt bölümü boş (degraded)", { error: String(e) });
            return "";
          }),
      ]);
      systemPrompt = substitute(tmpl, {
        INTENT_SUMMARY: this.state.intent_summary,
        // Prompt 178: Faz 3'ün etki analizi riskler bölümünü beslesin (var olan bağlam alanına metin).
        ENGINEERING_BRIEF: engineeringBrief + impactForSpec(impactContextForAgent(this.state)),
        CONVERSATION_CONTEXT: convSection,
      });
    } catch (err) {
      log.error("phase-4", "template load failed", err);
      emitError("Şablon yüklenemedi", String(err));
      this.lastFailReason = `template load failed: ${String(err)}`;
      return "fail";
    }

    // YZLLM 2026-06-16: HER SPEC KENDİNE ÖZEL. Eski "INCREMENTAL/merge" modu (v15.9
    // "spec biriktirilsin") KALDIRILDI — alakasız önceki işin spec'ini (scope/AC/risk)
    // diriltip yeni işe taşıyordu (canlı kanıt: survey işi eski user-list "UNIT A"yı
    // merge etti → 7 AC/2 alakasız birim → Faz 8 boğuldu → yanlış-pozitif gate fail).
    // Spec yalnız BU iterasyonun niyetini kapsar; eski spec.md ARTIK merge edilmez.
    // (Çakışma kontrolü Faz 2'de EXISTING_SPEC_DIGEST ile ZATEN ayrıca yapılıyor.)
    const initialUserMessage =
      "Begin Phase 4: write the engineering spec for THIS iteration's intent ONLY. " +
      "Cover only the current task; do NOT carry forward or merge scope, acceptance criteria, " +
      "or risks from any prior/existing spec — each spec is self-contained for its own task.";

    // Escalation (YZLLM 2026-06-11): spec model+eforu PER-DOMAIN merdivenden — bu domain'in öğrenilmiş basamağından
    // YZLLM 2026-06-16: merdiven kaldırıldı — model+efor iş-türüne göre (escalatedModelEffort, config kral).
    // Prompt 202: başlatma sözleşmesi zorunlu mu. Karar verilemezse (beklenmeyen hata) kontrol görünür atlanır (kural 4).
    const startNeed: StartContractNeed = await startContractNeed(this.state.project_root, this.state.stack, this.state.project_type)
      .catch((err: unknown) => ({ required: false as const, skipNote: `başlatma komutu kontrolü yapılamadı (${String(err).slice(0, 120)})` }));
    if (!startNeed.required && startNeed.skipNote) {
      emitChatMessage("system", `ℹ️ Faz 4: ${startNeed.skipNote}.`);
      await appendAudit(this.state.project_root, {
        ts: Date.now(), phase: 4, event: "start-contract-skipped", caller: "mycl-orchestrator", detail: startNeed.skipNote,
      }).catch(() => {});
    }
    const me = escalatedModelEffort(this.state, this.config, "spec");
    const specModelLine = modelChoiceLineIfChanged("phase-4", `🧠 Spec: **${me.modelLabel}** · efor ${me.effort}`);
    if (specModelLine) emitChatMessage("system", specModelLine);
    this.base = createProductionSchemaBackend({
      tag: "phase-4",
      phaseId: 4,
      state: this.state,
      config: this.config,
      systemPrompt,
      modelId: me.modelId,
      effortOverride: me.effort,
      apiKey: this.config.api_keys.main,
      initialUserMessage,
      tools: [TOOL_WRITE_SPEC, TOOL_REQUEST_APPROVAL],
      // Faz 2 (devs/ yapısı, YZLLM 2026-06-16): spec'i kök .mycl/spec.md yerine
      // devs/_pending/<ts>/iter-spec.md'ye yaz (her iterasyon kendi spec'i). withDevsPath
      // TEK choke-point → ikiz yazıcılar (SDK+CLI) paritesi yapısal garanti.
      production: withDevsPath(this.spec.production_config, this.state),
      betas: this.config.claude_code_flags.betas,
      artifactRenderer: (input) => {
        // Prompt 202: ilk kurulumda başlatma sözleşmesi yoksa yazma reddedilir; var olan yeniden deneme yolu ajana nedeni döner.
        const problem = startContractProblem((input as { start_commands?: unknown }).start_commands, startNeed);
        if (problem) {
          emitChatMessage("system", "⚠️ Faz 4: spec başlatma komutlarını içermiyor; yapay zekâdan eklemesi istendi.");
          void appendAudit(this.state.project_root, {
            ts: Date.now(), phase: 4, event: "start-contract-missing", caller: "mycl-orchestrator", detail: problem,
          }).catch(() => {});
          throw new Error(problem);
        }
        return specToMarkdown(input as unknown as SpecData);
      },
      artifactAuditDetail: (input, hash) => `sha256=${hash} title="${String((input as { title?: string }).title ?? "").slice(0, 80)}"`,
      approvalNotice: () => this.valuesNotice,
      // v15.15: spec KOMİT olmadan (onay askq'sı çıkmadan) ÖNCE bağımsız kör-nokta merceği —
      // bu spec'i YAZMAYAN ayrı bir ajan paranteze alınan varsayım/eksik-AC/en-güçlü-itirazı yakalar;
      // bulgular GÖRÜNÜR (onay öncesi chat; prompt 193: onay otomatikse Faz 8 öncesi). Fail-safe: mercek hatası onayı bloklamaz.
      preApprovalHook: async (writeInput) => {
        // Prompt 193: yeni taslak öncekinin beklenmeyen merceğini düşürür (düzeltilen ya da iptal edilen spec'in sonucu yazılmaz).
        this.deferredLens = null;
        await this.checkRequestValues(writeInput as unknown as SpecData);
        // #1 (varsayım görünürlüğü): yapay zekânın kullanıcı-demediği varsayımlarını onaydan ÖNCE görünür kıl.
        // Kapı DEĞİL (tek tek onaylatmaz; alan korunur) — kullanıcı yanlış görürse itiraz eder.
        const specInput = writeInput as unknown as SpecData;
        if (specInput.assumptions && specInput.assumptions.length > 0) {
          const enLines = specInput.assumptions
            .map((a) => `• ${a.assumption} — ${a.why}`)
            .join("\n");
          // DİL HATTI: varsayımlar spec'ten gelir → İngilizce. Kullanıcı İngilizce bilmez → translator ile
          // Türkçeye çevir (anlam kaybı olmadan). Çeviri başarısızsa İngilizce göster (bloklamaz).
          let lines = enLines;
          try {
            lines = (await translate(this.config, enLines, "en-to-tr")).text;
          } catch (e) {
            log.warn("phase-4", "varsayım çevirisi başarısız — İngilizce gösterilecek", e);
          }
          emitChatMessage(
            "system",
            `🔍 Spec yazarken şu varsayımları yaptım (sen açıkça belirtmedin). Yanlış olan varsa söyle, düzeltirim:\n${lines}`,
          );
        }
        const dec = blindspotLensDecision({
          lensFlag: this.config.claude_code_flags.blindspot_lens ?? "consequential",
          // YZLLM 2026-06-16 (perf): spec'i "daima consequential" yerine içeriğe göre değerlendir —
          // önemsiz spec'lerde (≤3 AC + risk imzası yok) merceği atla, riskli/karmaşık spec'lerde koş.
          isConsequential: specIsConsequential(specInput),
          isReversible: false,
        });
        if (dec !== "run") return;
        const lens = runBlindspotLens(
          this.config,
          this.state.project_root,
          "spec",
          specToMarkdown(writeInput as unknown as SpecData),
          this.state.intent_summary,
        );
        // Prompt 193: onay otomatikse (otomatik onay) mercek beklenmez; onay gelince spec'e bağlanır.
        if (this.lensDeferral && approvalIsAutomatic(4)) {
          this.deferredLens = inBackground(lens);
          return;
        }
        // Onayı insan veriyor: bugünkü gibi mercek biter, bulgular görünür, sonra onay sorulur.
        await writeSpecLensResult(this.state.project_root, await lens);
      },
    });

    const outcome = await this.base.run();

    if (outcome.kind === "approved") {
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 4,
        event: "phase-4-spec-approve",
        caller: "user",
        detail: `sha256=${outcome.artifact_hash}`,
      });
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 4,
        event: "phase-4-complete",
        caller: "mycl-orchestrator",
      });
      // ADR: spec kapsamı + named riskler (otomatik, non-blocking).
      try {
        const wi = outcome.writeInput as {
          title?: string; scope?: string;
          out_of_scope?: string[]; risks?: Array<{ title?: string }>;
        };
        await appendDecision(this.state.project_root, {
          ts: Date.now(),
          phase: 4,
          iteration: this.state.iteration_count ?? 1,
          title: String(wi.title ?? "Engineering spec"),
          context: String(wi.scope ?? "").slice(0, 280),
          alternatives_considered: Array.isArray(wi.out_of_scope) ? wi.out_of_scope : [],
          chosen: String(wi.title ?? "Engineering spec"),
          reason: Array.isArray(wi.risks)
            ? wi.risks.map((r) => r.title ?? "").filter(Boolean).join("; ")
            : "",
        });
      } catch (err) {
        // ADR karar-kaydı (sessiz-fallback denetimi): spec başlık/kapsam/risk → müfettiş/orkestratör
        // trajectory'sini besler. Sessiz log.warn → bağlam-kaybı (tekrarlayan = disk/izin). log.error + görünür.
        log.error("phase-4", "spec karar-kaydı (ADR) yazılamadı — orkestratör belleği eksik kalabilir", err);
        emitChatMessage("system", "⚠️ Faz 4: spec karar kaydı yazılamadı (disk/izin?) — orkestratör belleği eksik kalabilir.");
      }
      // Prompt 176 A: onaylı içeriğin kopyası `.mycl/` altına (ajan yazamaz); `spec_hash` o içeriğin özeti. Sonraki fazlar
      // dosyayı bu özetle karşılaştırır, değişmişse kopyadan geri yazar. Yeniden onay kopyayı ve özeti birlikte yeniler.
      let specHash = outcome.artifact_hash;
      try {
        specHash = await saveApprovedSpec(this.state);
        if (specHash !== outcome.artifact_hash) {
          log.warn("phase-4", "onaylı spec içeriği yazıldığı andan farklı — özet diskteki onaylı içerikten alındı", {
            written: outcome.artifact_hash,
            approved: specHash,
          });
        }
      } catch (err) {
        log.error("phase-4", "onaylı spec kopyası yazılamadı", err);
        emitChatMessage(
          "system",
          `⚠️ Faz 4: onaylı spec kopyası \`${APPROVED_SPEC_REL}\` yazılamadı (${String(err).slice(0, 120)}) — spec değişirse geri yazılamaz, yalnız görünür bildirilir.`,
        );
      }
      // Prompt 193: bu onayın beklenmeyen merceği onaylanan spec'e bağlanıp tutulur (sonucu Faz 8'den önce yazılır); tutulan yoksa bu
      // projenin önceki onayından kalan kayıt düşer (yeni onaylı spec onun yerine geçti). Tek faz koşusu bu kayda dokunmaz.
      const deferred = this.deferredLens;
      this.deferredLens = null;
      if (this.lensDeferral) {
        if (deferred) {
          heldSpecLens.set(this.state.project_root, {
            ...deferred,
            iterationStartedAt: this.state.iteration_started_at,
            specHash,
          });
        } else {
          heldSpecLens.delete(this.state.project_root);
        }
      }
      this.statePatch = {
        spec_approved: true,
        spec_hash: specHash,
        spec_lens_deferred: deferred ? { iteration_started_at: this.state.iteration_started_at, spec_hash: specHash } : undefined,
      };
      log.info("phase-4", "complete", { spec_hash: specHash });
      return "complete";
    }
    if (outcome.kind === "cancelled") {
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 4,
        event: "phase-4-spec-cancel",
        caller: "user",
      });
      this.lastFailReason = "user cancelled";
      return "fail";
    }
    if (outcome.kind === "aborted") {
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 4,
        event: "phase-4-aborted",
        caller: "user",
      });
      log.info("phase-4", "aborted");
      this.lastFailReason = "aborted";
      return "fail";
    }
    const fallbackOutcome = outcome as { kind: string; reason?: string };
    log.warn("phase-4", "failed", { reason: fallbackOutcome.reason });
    this.lastFailReason =
      fallbackOutcome.kind === "failed"
        ? fallbackOutcome.reason ?? "unknown reason"
        : `unexpected outcome kind=${fallbackOutcome.kind}`;
    return "fail";
  }
}
