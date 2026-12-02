// orchestrator-agent/context-builder — state + audit + spec → agent system
// prompt context section.
//
// Comprehensive system prompt (assets/agent-prompts/orchestrator-system.md)
// dosya başına ~3000 token. Bu module mevcut state snapshot'ını + son audit
// event'lerini + son chat mesajlarını dinamik bir "CURRENT CONTEXT" section
// olarak ekler. Agent karar verirken hem statik bilgi (pipeline mimari) hem
// dinamik durum (current_phase, intent_summary, vb.) görsün.

import { promises as fs } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { readAuditLogTail, readDecisions, readHandoffs, readWtf } from "../audit.js";
import type { HandoffRecord, WtfRecord } from "../audit.js";
import { log } from "../logger.js";
import { isNeverAsk, isAutonomouslyAnswerableAskq } from "../auto-answer.js";
import { peekProjectMap, formatProjectMap } from "../onboarding/project-map.js";
import { extractFeatureChunks } from "../relevance/chunk-store.js";
import { buildRelevantOrchestratorContext } from "../relevance/injectors.js";
import { buildProjectFacts } from "../project-facts.js";
import { readUserDirectives } from "../user-directives.js";
import { formatGlobalLessonsTR, readGlobalLessons } from "../lesson-distill.js";
import { loadCommunicationGuide } from "../communication-guide.js";
import { listCodeMapSummaries, type CodeMapSummary } from "../code-map.js";
import {
  readProjectMemory,
  readGeneralMemory,
} from "../agent-memory/store.js";
import type { AgentMemoryEntry } from "../agent-memory/types.js";
import type { MyclConfig } from "../config.js";
import {
  buildConversationContext,
  renderConversationSection,
} from "../conversation-context.js";
import { getActiveAskq, type ActiveAskqSnapshot } from "../ipc.js";
import type { DecisionRecord, State } from "../types.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/**
 * Asset path resolve — phase-registry.ts ile aynı pattern (ASSETS_ROOT).
 * Bundle'da `dist/orchestrator-agent/context-builder.js` → `..` → dist →
 * `..` → orchestrator → `..` → mycl-v14 root → `assets/agent-prompts/`.
 * Dev mode'da da aynı yapı.
 */
const ASSETS_ROOT = resolve(__dirname, "..", "..", "..", "assets");
const PROMPT_ASSET_PATH = resolve(
  ASSETS_ROOT,
  "agent-prompts",
  "orchestrator-system.md",
);

function resolveAssetPath(): string {
  return PROMPT_ASSET_PATH;
}

let cachedSystemPrompt: string | null = null;

/**
 * Statik sistem promptu yükler ve cache'ler. Process lifetime boyunca disk'ten
 * bir kez okunur — prompt asset değişirse orchestrator restart gerek.
 */
export async function loadStaticSystemPrompt(): Promise<string> {
  if (cachedSystemPrompt !== null) return cachedSystemPrompt;
  const path = resolveAssetPath();
  try {
    cachedSystemPrompt = await fs.readFile(path, "utf-8");
    return cachedSystemPrompt;
  } catch (err) {
    throw new Error(
      `agent system prompt asset load failed: ${path} — ${String(err)}`,
    );
  }
}

export interface AgentContextSnapshot {
  /** Mevcut faz numarası (0-17). */
  current_phase: number;
  /** Pipeline tamamlanma sayısı. */
  iteration_count: number;
  /** Phase 1 onaylı intent — Phase 4 spec input. */
  intent_summary: string | null;
  /** Spec.md onaylı mı (Phase 4). */
  spec_approved: boolean;
  /** Pending UI tweak request var mı (Phase 6 → Phase 5 loop). */
  pending_ui_tweak: string | null;
  /** Phase 0 D2_WAITING durumu — askq cevabı bekleniyor. */
  pending_diagnostic_phase: string | null;
  /** Prompt 114: işletim sistemi engeli parkı (program + faz); kullanıcı izin verip "devam" derse akış o fazdan sürer. */
  pending_env_block?: { program: string; phase: number } | null;
  /** Prompt 139: Faz 6 arayüz incelemesi kullanıcının cevabını bekliyor (park; `state.pending_ui_review`). */
  pending_ui_review?: boolean;
  /** Veritabanı kullanılıyor mu (Phase 2 classifier set). */
  has_database: boolean | null;
  /** UI fazları skip mi (library/cli/api/ml/game için true). */
  skip_ui_phases: boolean;
  /** Dev server PID (Phase 5 sonrası). */
  dev_server_pid: number | null;
  /** TDD compliance skoru (Phase 8 sonrası). */
  tdd_compliance_score: number | null;
  /** Son N audit event (chronological). */
  recent_audit: Array<{ ts: number; phase: number; event: string; caller: string }>;
  /** v15.8: Son N ADR kararı — "neden böyle karar verildi" (decisions.jsonl). */
  recent_decisions: DecisionRecord[];
  /** ③ (Missions handoff): son N faz devri — durum + keşfedilen sorun (handoffs.jsonl).
   *  Orkestratör son faz sonuçlarını görüp HEDEFLİ takip önerebilir (rewrite değil). */
  recent_handoffs: HandoffRecord[];
  /** WTF/gotcha (Cichra karar-yakalama): bilinen tuzaklar/taşıyıcı-kod notları (wtf.jsonl) —
   *  dokunmadan önce görülsün ki bilerek-böyle olan şey yanlışlıkla bozulmasın. */
  recent_wtf: WtfRecord[];
  /** Onboarding (yabancı koda hakimiyet): projenin en merkezi modülleri (hazır digest, boş olabilir). */
  project_map: string;
  /** Pipeline en az bir kez Faz 17'yi tamamladı mı (yeni iterasyon tetikleyici). */
  was_pipeline_completed: boolean;
  /** Bu projede henüz HİÇBİR iş başlamadı mı (noWorkStarted; 2026-11-28, koşu 20/43). Bilinmiyorsa false. */
  no_work_started: boolean;
  /** v15.6: Projeye özel son N hafıza girişi. */
  project_memory: AgentMemoryEntry[];
  /** v15.6: Genel hafıza son N girişi. */
  general_memory: AgentMemoryEntry[];
  /** v15.11: .mycl/features.md başlık-indeksi — orkestratör mevcut özellikleri
   * görüp grounded soru sorar. Detay için features.md'yi kendi Read'ler. */
  feature_headings: string[];
  /** Modül-stoğu (discover): bu stack için stoklu reuse-edilebilir modüller. Orkestratör
   *  yeni feature isteğinde reuse önerir (auto-wire YOK; ajan karar verir). */
  available_modules: CodeMapSummary[];
}

/**
 * "Bu projede henüz hiçbir iş başlamadı" ölçütünün girdileri (2026-11-28, koşu 20 ve 43). Durum satırı
 * (renderContextSection) ve `chat` emniyet ağı (index.ts executeAgentDecision) AYNI ölçütü kullanır.
 */
export interface WorkStartSignals {
  intentSummary: string | null | undefined;
  specApproved: boolean;
  currentPhase: number;
  iterationCount: number;
  /** Denetim kaydında herhangi bir `phase-N-complete` var mı (iş bir kez yürüdü). */
  auditHasPhaseCompletion: boolean;
  /** Kuyrukta bekleyen ya da çalışan iş, ya da şu an işlenen iş/küme var mı. */
  queueActive: boolean;
  /** Park: Faz 6 incelemesi, arayüz düzeltmesi, tanı, gerçek uygulama doğrulaması, açık soru kartı. */
  parked: boolean;
  /** Açık akış: denetleyici, boru hattı derinliği, akış işareti ya da süren Faz 1 niyeti. */
  flowOpen: boolean;
}

/**
 * SAF: bu projede henüz hiçbir iş başlamadı mı? Hepsi gerekir: niyet özeti yok, şartname onaylanmamış, ilk
 * iterasyon ve Faz ≤ 1, hiçbir faz tamamlanmamış, kuyrukta iş yok, park yok, açık akış yok. Kuşkuda false
 * (emniyet ağı devreye girmez, eski davranış).
 */
export function noWorkStarted(s: WorkStartSignals): boolean {
  return (
    !(s.intentSummary ?? "").trim() &&
    !s.specApproved &&
    s.currentPhase <= 1 &&
    s.iterationCount <= 1 &&
    !s.auditHasPhaseCompletion &&
    !s.queueActive &&
    !s.parked &&
    !s.flowOpen
  );
}

/**
 * SAF: açık soru yığınında bir İŞE ait soru var mı? `workIndependentIds` proje işinden bağımsız sorulardır
 * (2026-11-28, prompt 35: açılışta sorulan korumalı model yükseltme sorusu). Onlar park sayılmaz; yoksa her yeni
 * projenin ilk saniyesinde açılan o soru ölçütü false yapıyor, koşu 20/43 senaryosunda düzeltme devreye girmiyordu.
 */
export function hasOpenWorkQuestion(openAskqIds: readonly string[], workIndependentIds: readonly string[]): boolean {
  const independent = new Set(workIndependentIds);
  return openAskqIds.some((id) => !independent.has(id));
}

// Çalışma zamanı sinyalleri (açık akış, açık soru, şu anki kuyruk işi) yalnız index.ts'te bilinir; bağlam
// kurucusu onları bu yoklayıcıdan alır. Kayıtlı değilse (testler, araçlar) no_work_started=false (kuşkuda false).
let _workStartProbe: ((state: State) => Promise<boolean>) | null = null;
export function registerWorkStartProbe(probe: (state: State) => Promise<boolean>): void {
  _workStartProbe = probe;
}

/**
 * State → context snapshot. Audit log son 30 event ile zenginleştirilir.
 * Agent bunu okuyup `current_phase`'e göre doğru karar verir.
 */
export async function buildAgentContext(
  state: State,
): Promise<AgentContextSnapshot> {
  // v15.7 (2026-05-25): Tail-only — büyük projede 2-5 MB full read yerine
  // son ~125 KB. Hem recent (10 event inject) hem wasCompleted (per-iteration
  // check) için 500 event yeterli — pratik vakaların %99'unda son
  // iter-N-start tail içinde. Edge case (uzun mid-iter session, 500+ event
  // birikti): wasCompleted false döner → agent "yeni iş bekleniyor" der;
  // hatalı true'dan daha az zararlı.
  const auditAll = await readAuditLogTail(state.project_root, 500);
  // Doğru-karar/recall (2026-06-04): son-10 → son-30. Orkestratör daha derin geçmiş
  // görür (önceki iterasyonun faz geçişleri/onayları); render kısa (phase/event/caller).
  const recent = auditAll.slice(-30).map((e) => ({
    ts: e.ts,
    phase: typeof e.phase === "number" ? e.phase : 0,
    event: e.event,
    caller: e.caller,
  }));
  // v15.6 (2026-05-24): `was_pipeline_completed` GÜNCEL iterasyona göre
  // hesaplanır. Eskiden tüm audit'i tarayıp eski iterasyonda phase-17 olduysa
  // hep `true` dönüyordu → boot check ajan yeni başlayan iterasyon için
  // "tamamlandı" diyordu (false positive). Şimdi: en son `iteration-N-start`
  // event'inden SONRA phase-17/20-complete var mı diye bakar. İlk iterasyonun
  // explicit start event'i yok (audit "iteration-2-start"'tan başlar), o yüzden
  // iteration_count=1 için tüm audit taranır (eski davranış).
  const iterCount = state.iteration_count ?? 1;
  let wasCompleted: boolean;
  if (iterCount === 1) {
    wasCompleted = auditAll.some(
      (e) => e.event === "phase-17-complete" || e.event === "phase-20-complete",
    );
  } else {
    const startEvent = auditAll.find(
      (e) => e.event === `iteration-${iterCount}-start`,
    );
    const startTs = startEvent?.ts ?? 0;
    wasCompleted = auditAll.some(
      (e) =>
        e.ts > startTs &&
        (e.event === "phase-17-complete" || e.event === "phase-20-complete"),
    );
  }
  // v15.6: Hafıza inject — son 10 project + son 5 general. Limit defansif
  // (büyük hafıza dosyaları token bütçesini şişirmesin).
  // v15.7 (2026-05-26): General memory `currentStack` ile filtrelenir —
  // cross-project leak koruması. state.stack bilinmiyorsa filter atlanır
  // (geriye-uyumlu).
  // Doğru-karar/recall (2026-06-04): proje 10→15, genel 5→8, ADR 3→8. Daha derin
  // "ne yapmıştık / neden böyle karar vermiştik" bağlamı (limitler defansif kalır).
  const [projectMemory, generalMemory] = await Promise.all([
    readProjectMemory(state.project_root, 15).catch((e) => {
      log.error("context-builder", "proje-belleği okunamadı (gerçek hata, ENOENT değil)", { error: String(e) });
      return [];
    }),
    readGeneralMemory(8, state.stack).catch((e) => {
      log.error("context-builder", "genel-bellek okunamadı (gerçek hata)", { error: String(e) });
      return [];
    }),
  ]);
  // errno NOT (sessiz-fallback denetimi): readDecisions/Handoffs/Wtf ENOENT'i (dosya yok) upstream'de
  // [] yapar → buradaki catch yalnız GERÇEK hatayı (bozulma/parse) yakalar. Sessiz [] orkestratörün
  // ADR/devir/tuzak bağlamını kaybettirir (WTF kaybı = bilerek-böyle olanı bozma riski) → log.error ile
  // izlenebilir kıl (best-effort bağlam olduğundan chat-spam yapma, ama sessiz de bırakma).
  const recentDecisions = (
    await readDecisions(state.project_root).catch((e) => {
      log.error("context-builder", "decisions okunamadı (ADR bağlamı kayıp — gerçek hata, ENOENT değil)", { error: String(e) });
      return [];
    })
  ).slice(-8);
  // ③ (Missions handoff): son faz devirleri — orkestratör son sonuçları (özellikle fail +
  // keşfedilen sorun) görüp HEDEFLİ takip önerebilsin (rewrite değil). Defansif limit.
  const recentHandoffs = (
    await readHandoffs(state.project_root).catch((e) => {
      log.error("context-builder", "handoffs okunamadı (faz-devir bağlamı kayıp — gerçek hata)", { error: String(e) });
      return [];
    })
  ).slice(-6);
  // WTF/gotcha: bilinen tuzaklar — orkestratör dokunmadan önce görsün (bilerek-böyle olanı bozmasın).
  const recentWtf = (
    await readWtf(state.project_root).catch((e) => {
      log.error("context-builder", "WTF/gotcha okunamadı — bilinen-tuzak bağlamı kayıp (bilerek-böyle olanı bozma riski)", { error: String(e) });
      return [];
    })
  ).slice(-6);
  // v15.11: features.md başlık-indeksi (ucuz; full body değil — token bütçesi).
  const featureHeadings = (
    await extractFeatureChunks(state.project_root).catch((e) => {
      log.error("context-builder", "features.md başlık-indeksi okunamadı (gerçek hata)", { error: String(e) });
      return [];
    })
  )
    .map((c) => c.metadata.heading)
    .filter((h): h is string => typeof h === "string");
  // Kod haritası (2026-11-27; module-stock'un yerine): bu stack'in güncel senaryo kayıtları + eski biçim modüller (özet).
  const availableModules = await listCodeMapSummaries(state.stack, state.project_root).catch(() => []);
  return {
    current_phase: state.current_phase ?? 0,
    iteration_count: state.iteration_count ?? 1,
    intent_summary: state.intent_summary ?? null,
    spec_approved: state.spec_approved ?? false,
    pending_ui_tweak: state.pending_ui_tweak ?? null,
    pending_diagnostic_phase: state.pending_diagnostic?.phase ?? null,
    pending_env_block: state.pending_env_block ? { program: state.pending_env_block.program, phase: state.pending_env_block.phase } : null,
    pending_ui_review: state.pending_ui_review === true,
    has_database: state.has_database ?? null,
    skip_ui_phases: state.skip_ui_phases ?? false,
    dev_server_pid: state.dev_server_pid ?? null,
    tdd_compliance_score: state.tdd_compliance_score ?? null,
    recent_audit: recent,
    recent_decisions: recentDecisions,
    recent_handoffs: recentHandoffs,
    recent_wtf: recentWtf,
    project_map: ((): string => {
      const m = peekProjectMap(state.project_root);
      return m ? formatProjectMap(m) : "";
    })(),
    was_pipeline_completed: wasCompleted,
    no_work_started: _workStartProbe ? await _workStartProbe(state).catch(() => false) : false,
    project_memory: projectMemory,
    general_memory: generalMemory,
    feature_headings: featureHeadings,
    available_modules: availableModules,
  };
}

/**
 * Snapshot → Markdown section. Agent system prompt'una "## CURRENT CONTEXT"
 * olarak append edilir.
 */
export function renderContextSection(ctx: AgentContextSnapshot): string {
  const lines: string[] = ["", "---", "", "## CURRENT CONTEXT (live snapshot)", ""];
  // YZLLM 2026-06-26 ("söylediği halde 8'e geçmedi"): pipeline TAMAMLANDIYSA current_phase BAYATTIR
  // (biten koşudan kalan sayı). Ajan ayrı `was_pipeline_completed` satırıyla bağlamayıp yeni işi
  // "Faz N'de kaldığı yerden sürüyor" diye anlatıyordu → bayat uyarısını current_phase satırına GÖM.
  // 2026-11-28 (koşu 20 ve 43): yeni projede `current_phase: 1` + `intent_summary: null` görülüp "Faz 1 zaten
  // dinliyor" sanılıyor, ilk istek `chat` ile "aldım, geçiyorum" diye cevaplanıp hiçbir iş başlamıyordu. Boşta
  // durum da STALE kalıbıyla current_phase satırına gömülür.
  lines.push(
    ctx.was_pipeline_completed
      ? `- **current_phase**: ${ctx.current_phase} ⚠️ STALE — önceki pipeline TAMAMLANDI; bu sayı bitmiş koşudan kalmadır. YENİ bir istek SIFIRDAN Faz 1'den başlar — yeni işi "Faz ${ctx.current_phase}'de kaldığı yerden / TDD aşamasında sürüyor" diye ANLATMA.`
      : ctx.no_work_started
        ? `- **current_phase**: ${ctx.current_phase} ⚠️ HENÜZ HİÇBİR İŞ BAŞLAMADI — bu projede henüz hiçbir iş başlamadı; \`current_phase: ${ctx.current_phase}\` Faz 1'in çalıştığı ya da isteği dinlediği anlamına GELMEZ (hiçbir faz çalışmıyor). Hedef/istek bildiren ileti \`develop_new_or_iter\` ister; \`chat\` hiçbir şeyi başlatmaz — "aldım, başlıyorum/geçiyorum" demek için \`chat\` KULLANMA.`
        : `- **current_phase**: ${ctx.current_phase}`,
  );
  lines.push(`- **iteration_count**: ${ctx.iteration_count}`);
  lines.push(`- **was_pipeline_completed**: ${ctx.was_pipeline_completed}`);
  lines.push(`- **spec_approved**: ${ctx.spec_approved}`);
  lines.push(`- **intent_summary**: ${ctx.intent_summary ? `"${ctx.intent_summary.slice(0, 200)}"` : "null"}`);
  lines.push(`- **pending_ui_tweak**: ${ctx.pending_ui_tweak ? `"${ctx.pending_ui_tweak.slice(0, 100)}"` : "null"}`);
  lines.push(`- **pending_diagnostic_phase**: ${ctx.pending_diagnostic_phase ?? "null"}`);
  // Prompt 114: akış işletim sistemi engelinde park etti; "devam" (ve eşanlamlıları) = resume_pipeline → aynı iş o fazdan sürer.
  if (ctx.pending_env_block) {
    lines.push(
      `- **pending_env_block**: Faz ${ctx.pending_env_block.phase}, program \`${ctx.pending_env_block.program}\` — akış kullanıcının iznini bekliyor (park). "devam/sürdür/izin verdim" = \`resume_pipeline\`; iptal = \`cancel_pipeline\`.`,
    );
  }
  // Prompt 139 (koşu 128, 124, 120, 107): Faz 6 parkında "tamam" sohbette en son görünen (UYGULANMIŞ, kapanmış) düzeltme ya da
  // rötuş isteğine bağlanıp `chat` / `run_maintenance` / `revise_ui` / `develop_new_or_iter` sayılıyordu; incelemeyi onaylaması
  // dört denemeye kaldı. Bağlam satırı pending_env_block deseniyle: model yine karar verir, yalnız bağlam doğrulaşır.
  if (ctx.pending_ui_review) {
    lines.push(
      `- **pending_ui_review**: Faz 6 arayüz incelemesi kullanıcının cevabını bekliyor (park). "tamam/devam et/onayla" (ve eş anlamlıları) = \`approve_ui\`; arayüz değişikliği isteği = \`revise_ui\` (işlevsel ya da arka uç kusuru ve alakasız iş için sistem promptundaki kurallar geçerli); "iptal/vazgeç" = \`cancel_pipeline\`. Sohbette daha önce görünen düzeltme ve rötuş istekleri UYGULANDI ve KAPANDI — bu onay sözcükleri onları onaylamaz; \`chat\`, \`run_maintenance\` ya da yeni iş BAŞLATMAZ.`,
    );
  }
  lines.push(`- **has_database**: ${ctx.has_database === null ? "null" : ctx.has_database}`);
  lines.push(`- **skip_ui_phases**: ${ctx.skip_ui_phases}`);
  lines.push(`- **dev_server_pid**: ${ctx.dev_server_pid ?? "null"}`);
  lines.push(`- **tdd_compliance_score**: ${ctx.tdd_compliance_score ?? "null"}`);
  // v15.11: Mevcut özellikler — orkestratör "X var mı?" diye sormak yerine bilir.
  lines.push("", "### Mevcut özellikler (.mycl/features.md başlıkları)", "");
  if (ctx.feature_headings.length === 0) {
    lines.push("(henüz dökümante edilmiş özellik yok)");
  } else {
    for (const h of ctx.feature_headings) lines.push(`- ${h}`);
    lines.push("", "(detay için .mycl/features.md'yi Read et)");
  }
  // Kod haritası (2026-11-27): bu stack'in yeniden kullanılabilir senaryoları. Yerleştirmeyi Faz 5/8 başında MyCL
  // KENDİSİ yapar (spec'e karşı ilgililik araması); orkestratör yalnız bilir.
  lines.push("", "### Kod haritası (~/.mycl/modules — bu stack)", "");
  if (ctx.available_modules.length === 0) {
    lines.push("(kayıt yok)");
  } else {
    for (const m of ctx.available_modules) {
      const kind = m.kind === "scenario" ? "senaryo" : "eski biçim modül";
      lines.push(`- **${m.name}** (${kind}, ${m.parts} parça, kaynak: ${m.source_project || "?"})`);
    }
    lines.push("", "(Faz 5/8 başında MyCL ilgili senaryoyu kendisi bulur ve dosyalarını yerleştirir; elle kopyalama yok)");
  }
  lines.push("", "### Recent audit events (last 30)", "");
  if (ctx.recent_audit.length === 0) {
    lines.push("(no events)");
  } else {
    for (const e of ctx.recent_audit) {
      lines.push(`- phase=${e.phase} event=${e.event} caller=${e.caller}`);
    }
  }
  // v15.8: Son kararlar (ADR) — agent yeni isteğin önceki kararla çelişip
  // çelişmediğini görür ("zaten X'e karar vermiştik").
  lines.push("", "### Recent decisions (ADR, last 8)", "");
  if (ctx.recent_decisions.length === 0) {
    lines.push("(no decisions)");
  } else {
    for (const d of ctx.recent_decisions) {
      const reason = d.reason ? ` — ${d.reason.slice(0, 80)}` : "";
      lines.push(`- Phase ${d.phase} (iter ${d.iteration}): ${d.chosen}${reason}`);
    }
  }
  // ③ (Missions handoff): son faz devirleri — agent son sonuçları (özellikle fail + keşfedilen
  // sorun) görüp HEDEFLİ takip önerebilir ("Faz 8 testsiz AC3 ile fail → o AC için test/fix").
  lines.push("", "### Recent phase handoffs (last 6 — Missions devir)", "");
  if (ctx.recent_handoffs.length === 0) {
    lines.push("(no handoffs)");
  } else {
    for (const h of ctx.recent_handoffs) {
      const disc =
        h.discovered && h.discovered.length > 0
          ? ` | keşfedilen: ${h.discovered.join("; ").slice(0, 120)}`
          : "";
      lines.push(
        `- Faz ${h.phase} (iter ${h.iteration}): ${h.status} — ${h.summary.slice(0, 100)}${disc}`,
      );
    }
  }
  // WTF/gotcha: bilinen tuzaklar — agent BİR ŞEYE DOKUNMADAN ÖNCE okusun ki bilerek-böyle olanı bozmasın.
  lines.push("", "### Bilinen tuzaklar / WTF (dokunmadan önce oku)", "");
  if (ctx.recent_wtf.length === 0) {
    lines.push("(kayıtlı tuzak yok)");
  } else {
    for (const w of ctx.recent_wtf) {
      const loc = w.location ? `[${w.location}] ` : "";
      lines.push(`- ${loc}${w.note.slice(0, 180)}`);
    }
  }
  // Onboarding: yabancı/mevcut projenin merkezi modül haritası (hazırsa) — AI ilk turdan iskeleti bilsin.
  if (ctx.project_map) {
    lines.push("", ctx.project_map);
  }
  // v15.6: Hafıza bölümü — agent karar verirken geçmiş kararları referans alır
  lines.push(
    "",
    "## RELEVANT MEMORY (last 15 project + 8 general)",
    "",
    "### Projeye özel",
  );
  if (ctx.project_memory.length === 0) {
    lines.push("(yok)");
  } else {
    for (const m of ctx.project_memory) {
      const date = new Date(m.ts).toLocaleString("tr-TR", {
        hour: "2-digit",
        minute: "2-digit",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      });
      lines.push(
        `- [${date}] topic=\`${m.topic_slug}\` — ${m.summary.slice(0, 200)}`,
      );
      if (m.affected_files && m.affected_files.length > 0) {
        lines.push(`  files: ${m.affected_files.slice(0, 5).join(", ")}`);
      }
    }
  }
  lines.push("", "### Genel", "");
  if (ctx.general_memory.length === 0) {
    lines.push("(yok)");
  } else {
    for (const m of ctx.general_memory) {
      const date = new Date(m.ts).toLocaleString("tr-TR", {
        hour: "2-digit",
        minute: "2-digit",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      });
      lines.push(
        `- [${date}] topic=\`${m.topic_slug}\` — ${m.summary.slice(0, 200)}`,
      );
    }
  }
  return lines.join("\n");
}

/**
 * v15.7 (2026-05-26): Aktif askq snapshot'ı agent context'ine ekler. Composer
 * mesajı askq açıkken gelirse, agent "bu mesaj askq sorusuna bir cevap mı,
 * yoksa askq dışı bir genel mesaj mı" diye yorumlar.
 *
 * Kullanıcı kuralı: "Composer'dan bişeyler yazılırsa, o soru için değil,
 * daha genel kapsamda bi cevap ya da eleştri yapılıyor demektir. Orkestra
 * ajanı anlamaya çalışır onu. gerekirse soru sorar."
 *
 * Default davranış: askq açık + composer mesajı → `chat` action ile cevapla,
 * askq UI açık kalır, kullanıcı isterse askq'dan da seçim yapabilir.
 */
export function renderActiveAskqSection(askq: ActiveAskqSnapshot | null): string {
  if (!askq) return "";
  // HİÇBİR ŞEY SORMA (YZLLM 2026-07-10): otonom-cevap modunda bu askq'yi "cevapla" (composer-mesajı semantiğini override).
  // KRİTİK (mahkeme 2026-07-10): KORUNAN askq (agent_decision_ cancel / dast_confirm_ DAST / forceUserPrompt=protected) bu
  // talimatı ALMAZ — aksi halde korumalı askq açıkken composer'dan gelen ALAKASIZ bir mesaj bile LLM'i "otonom cevapla → Evet"
  // dedirtip pipeline'ı SESSİZCE iptal ettirebilir (korunan-askq garantisinin ikinci-yol bypass'ı). Korunanda eski nötr talimat.
  const autonomous = isNeverAsk() && isAutonomouslyAnswerableAskq(askq);
  const header = autonomous
    ? "## AKTİF ASKQ — HİÇBİR ŞEY SORMA MODU (bu soruyu SEN otonom cevapla)"
    : "## AKTİF ASKQ (kullanıcı askq UI'da, ama composer'dan yazdı)";
  const lines: string[] = ["", "---", "", header, ""];
  lines.push(`- **askq_id**: ${askq.id}`);
  lines.push(`- **question** (TR): "${askq.question.slice(0, 300)}"`);
  lines.push("- **options** (TR):");
  for (let i = 0; i < askq.options.length; i++) {
    const opt = askq.options[i];
    const label = typeof opt === "string" ? opt : opt.label;
    lines.push(`  ${i + 1}. "${label}"`);
  }
  lines.push("");
  if (autonomous) {
    lines.push(
      "**HİÇBİR ŞEY SORMA**: Kullanıcı yok; bu askq cevapsız kaldı ve SENİN otonom cevaplaman gerekiyor. Proje " +
        "durumu + iş kuyruğu + geçmişi değerlendir, seçeneklerden EN DOĞRU olanı seç ve `answer_askq` aksiyonuyla ver " +
        "(`askq_answer` = seçenek metni BİREBİR). Yıkıcı/geri-alınamaz/iptal seçme; işi koruyan + hedefi ilerleten " +
        "seçeneği tercih et. Askq'yı CANCEL etme.",
    );
  } else if (!isAutonomouslyAnswerableAskq(askq)) {
    // 2026-11-27 (koşu 29): KORUMALI soru (ör. model geçişi onayı) açıkken kullanıcı Faz 6'da "tamam" yazdı; orkestratör
    // bunu korumalı sorunun "Evet, geç" cevabı saydı ve ayarlar değişti. Korumalı soru composer metniyle CEVAPLANMAZ.
    lines.push(
      "**KORUMALI SORU**: Bu soruyu yalnız kullanıcının kendisi, seçeneğe tıklayarak ya da seçenek metnini AYNEN " +
        "yazarak cevaplar. `answer_askq` KULLANMA. Kullanıcının mesajını bu soru yokmuş gibi, projenin ve fazın bağlamına " +
        "göre değerlendir (ör. Faz 6 incelemesi beklerken \"tamam\" arayüz onayıdır). Soruyu CANCEL etme.",
    );
  } else {
    lines.push(
      "**ÖNEMLİ**: Kullanıcı askq UI yerine composer'dan yazdı — bu mesaj " +
        "askq cevabı DEĞİL, daha genel bir mesaj/eleştri/soru. Sen:",
    );
    lines.push("1. Kullanıcı mesajını yorumla — askq sorusuyla ilgili mi, başka bir şey mi?");
    lines.push("2. İlgiliyse: açıklama ver, gerekirse 1 kısa soru (`ask_clarify`).");
    lines.push("3. İlgisizse / yeni konu: `chat` veya uygun action.");
    lines.push("4. Askq UI'sını CANCEL etme — kullanıcı askq'dan da cevap verebilir.");
  }
  return lines.join("\n");
}

/**
 * Komple agent system prompt — static asset + dinamik context section.
 *
 * v15.7 (2026-05-26): Konuşma bağlamı eklendi (son 3 user mesajı + opsiyonel
 * 5+ mesaj sonrası özet). Orkestratör "her şeyi bilen" rolü gereği önceki
 * konuşmayı görür → bağlam kayması azalır. config zorunlu çünkü özet için
 * translator modeli çağrılır.
 */
export async function buildAgentSystemPrompt(
  state: State,
  config: MyclConfig,
  userMessage?: string,
  // HİÇBİR ŞEY SORMA (YZLLM 2026-07-10): otonom-cevap yolu cevaplanmakta OLAN askq'yi geçirir → renderActiveAskqSection
  // getActiveAskq() (askqStack TEPESİ; eşzamanlı 2. askq açıksa YANLIŞ askq olabilir) yerine bunu gösterir. Omitilirse
  // (tüm mevcut çağrılar) eskisi gibi getActiveAskq() → BYTE-AYNI parite.
  opts?: { activeAskq?: ActiveAskqSnapshot | null; hideActiveAskq?: boolean },
): Promise<string> {
  const staticPart = await loadStaticSystemPrompt();
  // Doğru-karar/recall: userMessage varsa relevance-tabanlı geri-çağırmayı da paralel
  // çek (ekstra gecikme gizlenir). Boş/triviyal → "" (bölüm eklenmez). Fail-safe.
  const [ctx, conv, relevantRecall, facts, directives, commGuide, globalLessons] = await Promise.all([
    buildAgentContext(state),
    buildConversationContext(config, state),
    userMessage
      ? buildRelevantOrchestratorContext(config, state, userMessage).catch(() => "")
      : Promise.resolve(""),
    // YZLLM 2026-06-10: beyin (orkestratör) projenin temel gerçeklerini (dil JS/TS, framework) BİLSİN —
    // körüne karar vermesin. "Proje bilgisini cömertçe ver → daha iyi yanıt."
    buildProjectFacts(state.project_root).catch((e) => {
      log.error("context-builder", "proje-gerçekleri (dil/framework/paket) kurulamadı — bağlam EKSİK", { error: String(e) });
      return null;
    }),
    // YZLLM 2026-06-26 (req 4): kullanıcının orkestra panelinden benimsettiği KALICI YÖNERGELER (~/.mycl/directives.md).
    readUserDirectives().catch(() => ""),
    // YZLLM 2026-06-27: kullanıcının iletişim rehberi (müfettiş.md) — orkestratör kullanıcıyla KONUŞAN ajan,
    // bu ilkelere TAM uyar (sade Türkçe, varsayım tuzağı, görünür filtre, anti-sycophancy, tek soru/tur...).
    loadCommunicationGuide(),
    // SIZDIRMASIZ ÖĞRENME DÖNGÜSÜ (YZLLM 2026-07-16): başka projelerden damıtılmış GENEL dersler —
    // proje verisi içermez (leakGate garantisi); ders=iddia, orkestratör uygularken yine doğrular.
    readGlobalLessons().catch(() => []),
  ]);
  // Override verildiyse (otonom-cevap) cevaplanmakta olan askq'yi göster; yoksa askqStack tepesi (eski davranış).
  const askqSection = opts?.hideActiveAskq ? "" : renderActiveAskqSection(opts?.activeAskq ?? getActiveAskq());
  const convSection = renderConversationSection(conv);
  const factsSection = facts?.summary ? `\n\n### Proje gerçekleri\n${facts.summary}` : "";
  // Kalıcı yönergeler BELİRGİN olmalı (kullanıcının çapası) → staticPart'ın hemen ardında, her işte uyulur.
  const directivesSection = directives.trim()
    ? `\n\n---\n\n## KULLANICI KALICI YÖNERGELERİ (kullanıcının benimsettiği çapalar — her işte UY)\n${directives.trim()}`
    : "";
  // İletişim rehberi BELİRGİN olmalı → staticPart'ın hemen ardından (en-statik içerik; kullanıcıyla her konuşmada uy).
  const commGuideSection = commGuide.trim()
    ? `\n\n---\n\n## KULLANICI İLETİŞİM REHBERİ (müfettiş.md — kullanıcıyla konuşurken bu ilkelere UY)\n${commGuide.trim()}`
    : "";
  // Genel dersler İDDİA niteliğindedir (uygula ama kanıtla doğrula) — proje verisi içermez (leakGate).
  const globalLessonsSection = globalLessons.length > 0
    ? `\n\n---\n\n## GENEL DERSLER (başka projelerden sızdırmasız damıtılmış ilkeler — öneri, hakikat değil; uygularken kanıtla doğrula)\n${formatGlobalLessonsTR(globalLessons)}`
    : "";
  return `${staticPart}${commGuideSection}${directivesSection}${globalLessonsSection}\n${renderContextSection(ctx)}${factsSection}${convSection}${relevantRecall}${askqSection}`;
}
