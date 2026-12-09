// inspector — "iki bilim insanı" denetim/tartışma çekirdeği (kendi-yeterlilik mekanizması, AŞAMA 1).
//
// Tasarım (project_self_sufficiency_roadmap): orkestratörün ÜSTÜNDE bağımsız bir MÜFETTİŞ.
//   - ÇEŞİTLİLİK: müfettiş FARKLI AİLE modeli (Sonnet) — orkestratör Opus. Aynı-aile ardışık
//     sürüm kör-noktayı paylaşır; çapraz-aile gerçekten farklı ağırlık → farklı kör-nokta.
//   - VANTAJ: müfettiş niyet + yörünge + sonucu görür; orkestratörün GEREKÇESİNİ değil
//     (gerekçeyi görürse onun çerçevesine kayar → "anlaşır" → denetim çöker).
//   - ÇÖZÜM ÖLÇÜTÜ: (1) doğrulanabilir KANIT (müfettiş Read/Grep/Bash ile bizzat doğrular)
//     (2) kanıt kesin değilse İLKELER (3) çözülmez/yüksek-risk/kanıtsız-anlaşma → İNSANA.
//   - "Kazanan" = kanıtı/ilkeyi tutan, ikna eden DEĞİL. İtiraf yalnız düşünce-tükenişinden sonra.
//   - Tartışma TÜRKÇE (translator'sız, insana-yükseltme kayıpsız); protokol talimatı İngilizce.
//
// Bugünkü kapsam: çekirdek modül (müfettiş geçişi + sınırlı tartışma + çözüm) + orkestratör
// döngüsüne bağlama (checkpoint hook) + müdahale seçimi (mekanik taban/asimetrik eşik) +
// tecrübe katmanı (experience-layer recall/record) + tam API paritesi (CLI ve API arka ucu).

import type Anthropic from "@anthropic-ai/sdk";
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { runClaudeCli } from "./cli-run.js";
import { runReasoning } from "./llm-reasoning.js";
import { runReadOnlySdkLoop, type SdkReadLoopResult } from "./sdk-read-loop.js";
import { READ_ONLY_DISALLOWED_TOOLS, withReadOnlyProject } from "./tool-policy.js";
import { warnReadOnlyUnenforcedOnce } from "./agent-sandbox.js";
import { modelForTier } from "./model-catalog.js";
import { decideIntervention, type InterventionSignals, type InterventionDecision } from "./inspector-trigger.js";
import { isLlmOutageWaiting } from "./llm-outage.js";
import { recordLesson, recallLessons, retractLesson, type Lesson } from "./experience-layer.js";
import { distillAndStoreGlobalLesson } from "./lesson-distill.js";
import { emitChatMessage, emitClaudeStream, emitPhaseRunning, emitPhaseIdle } from "./ipc.js";
import { backendForRole, claudeKeyForRole, strongTierEffortOrMax, type MyclConfig } from "./config.js";
import { DECISION_PRINCIPLES } from "./agent-language.js";
import { log } from "./logger.js";

/**
 * API-PARİTESİ (Parça 2 kuyruk, YZLLM "API'yi de destekle"): müfettiş runClaudeCli ile `claude` binary'sini
 * sürer (araç-kullanan kanıt-toplama). Abonelik modunda binary login'le çalışır; AMA API-modunda binary
 * login DEĞİL → claudeSpawnEnv Claude anahtarını ENJEKTE ETMEZ → müfettiş auth'suz kalır (fail-closed
 * escalate, değeri kaybolur). Fix: API-modunda Claude anahtarını CLI'ya extraEnv ile geç. Müfettiş BİLEREK
 * Claude (çapraz-aile) → claudeKeyForRole HER ZAMAN Claude anahtarını verir. Guard backendForRole
 * "api" → abonelik modunda GEÇMEZ (sürpriz API faturası yok). Claude anahtarı yoksa
 * → undefined → claudeSpawnEnv (abonelik) ya da fail-closed (çapraz-aile tasarım sınırı: Claude erişimi şart).
 */
export function inspectorClaudeEnv(config: MyclConfig): Record<string, string> | undefined {
  if (backendForRole(config, "main") !== "api") return undefined;
  const key = claudeKeyForRole(config.api_keys, "main")?.trim();
  return key ? { ANTHROPIC_API_KEY: key } : undefined;
}

/** Müfettiş SALT-OKUNUR araç seti (kanıt toplama): Write/Edit YOK — müfettiş yargılar, değiştirmez. */
const INSPECTOR_TOOL_NAMES = ["Read", "Grep", "Glob", "Bash"] as const;
const MAX_INSPECTOR_SDK_TURNS = 25; // araç-döngüsü tavanı (runaway-backstop; verdict birkaç turda gelir)
const TOOL_RESULT_CAP = 12_000; // tool_result token-patlamasını önle (codegen deseni)

/**
 * Prompt 192 (deneme 166: Faz 8 düşüşünden sonra mahkeme 11 dk sürdü): bir mahkeme turunun (tek müfettiş çağrısı) toplam
 * süre sınırı. CLI yolunda `wallClockMs`, SDK yolunda döngü sınırı olarak verilir; tek kaynak burası. 300 sn: deneme 164 ve
 * 165'te ölçülen gerçek turlar 57 sn, 3:03 ve 4:13 (en uzunu kesilmesin). Sınırda kesilen tur hüküm UYDURMAZ: bugünkü
 * "değerlendirme üretilemedi" yoluna düşer.
 */
export const INSPECTOR_WALL_CLOCK_MS = 300_000;

/** SAF (prompt 192): kesilen turun nedeni; sohbet, hüküm ve faz iletilerinde tek biçim. */
export function courtTimeoutText(ms: number): string {
  return `mahkeme süre sınırında kesildi, ${Math.round(ms / 1000)} sn`;
}

/** SAF: "üretilemedi" metnine eklenen neden. Tur kesilmediyse boş; metin bugünküyle birebir aynı kalır. */
function courtCutNote(timedOutMs: number | undefined): string {
  return timedOutMs === undefined ? "" : ` (${courtTimeoutText(timedOutMs)})`;
}

/** Müfettiş turu sonucu. `timedOutMs` yalnız tur süre sınırında kesildiyse konur (geçen süre, ms). */
interface InspectorTurnResult {
  ok: boolean;
  text: string;
  error?: string;
  timedOutMs?: number;
}

/** assistant content'ten düz metni çıkar (verdict JSON metni text-block'larda gelir). SAF (test-edilebilir). */
export function extractText(content: Anthropic.MessageParam["content"]): string {
  if (typeof content === "string") return content;
  return content
    .filter((b) => (b as { type?: string }).type === "text")
    .map((b) => (b as { text?: string }).text ?? "")
    .join("")
    .trim();
}

/**
 * MÜFETTİŞ TURU — BACKEND-AWARE (tam API-paritesi). CLI/abonelik → `claude` binary (runClaudeCli, salt-okunur
 * tool'lar). API-modu + Claude anahtarı → SDK ARAÇ-DÖNGÜSÜ (binary'siz; runTurn ↔ executeTool ile bizzat
 * Read/Grep/Glob/Bash çalıştırıp kanıt toplar). Her ikisi de Claude/Sonnet (çapraz-aile). Müfettiş YALNIZ
 * yargılar → Write/Edit yok; AskUserQuestion yok (müfettiş insana mahkeme-kanalından gider, tool'la değil).
 */
async function runInspectorTurn(
  config: MyclConfig,
  opts: { systemPrompt: string; userMessage: string; projectRoot: string; modelId: string; effort?: string },
): Promise<InspectorTurnResult> {
  const env = inspectorClaudeEnv(config);
  const apiKey = env?.ANTHROPIC_API_KEY;
  const startedAt = Date.now();
  const res = apiKey
    ? // API-modu + Claude anahtarı → SDK araç-döngüsü (claude binary gerekmez).
      await runInspectorSdkLoop(config, apiKey, opts)
    : await runInspectorCli(env, opts);
  if (!res.wallClockExceeded) return { ok: res.ok, text: res.text, error: res.error };
  // Prompt 192: tur süre sınırında kesildi → hüküm yok; çağıran bugünkü "üretilemedi" yoluna düşer, neden `timedOutMs` ile taşınır.
  const timedOutMs = Date.now() - startedAt;
  log.warn("inspector", "mahkeme turu süre sınırında kesildi → değerlendirme üretilemedi yolu", {
    limitMs: INSPECTOR_WALL_CLOCK_MS,
    elapsedMs: timedOutMs,
  });
  emitChatMessage("system", `⏱️ Bağımsız denetim: ${courtTimeoutText(timedOutMs)}. Hüküm yok; değerlendirme üretilemedi sayılıyor.`);
  return { ok: false, text: res.text, error: res.error, timedOutMs };
}

/** CLI/abonelik → claude binary. env undefined (abonelik) → ambient Claude auth; varsa extraEnv ile Claude key. */
function runInspectorCli(
  env: Record<string, string> | undefined,
  opts: { systemPrompt: string; userMessage: string; projectRoot: string; modelId: string; effort?: string },
): ReturnType<typeof runClaudeCli> {
  return runClaudeCli({
    systemPrompt: withReadOnlyProject(opts.systemPrompt, { ownServerAllowed: true }), // localBinding ile aynı rol
    userMessage: opts.userMessage,
    modelId: opts.modelId,
    cwd: opts.projectRoot,
    effort: opts.effort,
    allowedTools: ["Read", "Grep", "Glob", "Bash"],
    disallowedTools: READ_ONLY_DISALLOWED_TOOLS,
    extraEnv: env,
    // YZLLM onayı 2026-07-30: müfettişin görevi bulguyu KENDİ yeniden üretmek (prompt: "first ATTEMPT to
    // reproduce it"). Yerel port kapalıyken sunucu gerektiren bulguyu üretemiyor → "değerlendirme üretilemedi"
    // → escalate. 127.0.0.1 bağlama açık. Proje KABUK yazmasına da kapalı (prompt 40; koşu 46'da müfettiş eklentiyi
    // kendisi yükseltip kurulumu koşturdu): cli-run salt okunur araç politikasından `readOnlyProject` türetir.
    sandboxCaps: { localBinding: true },
    // Görünürlük (prompt 40): araç çağrıları öteki ajanlar gibi akışa + iz kaydına düşer; durum satırı gerçek etkinliği gösterir.
    observer: (tu) => emitClaudeStream({ sub: "tool_use", tool_name: tu.name, tool_input: tu.input }),
    // Prompt 192: tur toplam süre sınırı (sessizlik süresi `timeoutMs` ayrı; bu sıfırlanmaz).
    wallClockMs: INSPECTOR_WALL_CLOCK_MS,
  });
}

/** Müfettiş SDK araç-döngüsü: runTurn ↔ executeTool (salt-okunur) loop → final metin (verdict). Fail-closed:
 *  üretemezse/tavan aşılırsa ok:false → caller (parseVerdict yoksa) insana yükseltir. */
async function runInspectorSdkLoop(
  config: MyclConfig,
  apiKey: string,
  opts: { systemPrompt: string; userMessage: string; projectRoot: string; modelId: string; effort?: string },
): Promise<SdkReadLoopResult> {
  // 2026-08-03: gövde ortak `sdk-read-loop` modülüne taşındı (yaşayan dökümantasyon da aynı döngüye
  // ihtiyaç duyuyor — kopya yerine tek çekirdek). Davranış BİREBİR aynı: aynı salt-okunur araç seti,
  // aynı tur tavanı, aynı tool_result kırpması, aynı dönüş şekli. Regresyon kilidi: sdk-read-loop testi.
  // API yolu: kabuk aracı kum havuzunda değil → yönerge dürüst metni + bir kez görünür uyarı (prompt 40 inceleme bulgusu).
  warnReadOnlyUnenforcedOnce();
  return runReadOnlySdkLoop(config, apiKey, {
    ...opts,
    systemPrompt: withReadOnlyProject(opts.systemPrompt, { enforced: false, ownServerAllowed: true }),
    toolNames: INSPECTOR_TOOL_NAMES,
    maxTurns: MAX_INSPECTOR_SDK_TURNS,
    toolResultCap: TOOL_RESULT_CAP,
    maxTokens: 8192,
    tag: "inspector",
    observer: (tu) => emitClaudeStream({ sub: "tool_use", tool_name: tu.name, tool_input: tu.input }),
    // Prompt 192: CLI yoluyla aynı tur süre sınırı.
    wallClockMs: INSPECTOR_WALL_CLOCK_MS,
  });
}

/** Müfettiş modeli: en iyi SONNET (çapraz-aile çeşitlilik). Orkestratör en iyi Opus'tur. */
export const INSPECTOR_MODEL_DEFAULT = "claude-sonnet-4-6";
/** Tartışma için hard güvenlik-tavanı (mekanik devre-kesici). YZLLM: "başta sınırsız, doğal
 * uzunluğu öğren" → tur sayısını LOGLA (öğren), ama sonsuz-döngü ASLA → yüksek tavan = backstop. */
const MAX_DEBATE_ROUNDS = 10;

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Müfettişe verilen bağlam — orkestratörün GEREKÇESİ KASITLI olarak yok (bağımsızlık). */
export interface InspectorContext {
  /** Orijinal kullanıcı niyeti (sapma ölçütü). */
  intent: string;
  /** Yörünge özeti — ne karar verildi / ne yapıldı (audit'ten türetilir). */
  trajectory: string;
  /** Sonuçlar — ne oluştu (dosyalar, gate çıktıları, test sonuçları). */
  outcomes: string;
  /** İncelenen karar/bulgu: orkestratör NE yapıyor/iddia ediyor (gerekçesi DEĞİL). */
  decision: string;
  /** Yüksek-risk mi (güvenlik/veri-kaybı/geri-alınamaz)? → anlaşma bile kanıt/insan ister. */
  highStakes?: boolean;
  projectRoot: string;
  /** RECALL (Parça 2): geçmiş benzer vakalardan dersler — İPUCU (iddia, hakikat değil). Müfettiş bunları
   *  KENDİ kanıtıyla yeniden doğrular (yanlış ders zehirlemesin); bağımsızlığını korur (kör-kabul YOK). */
  priorExperience?: string;
}

/** RECALL dersleri prompt'a uygun tek string'e çevir (güçlü/zayıf etiketli). */
function formatLessonsForPrompt(lessons: Lesson[]): string {
  return lessons
    .map(
      (l, i) =>
        `${i + 1}. [${l.verified ? "güçlü/doğrulanmış" : "zayıf-öneri"}] ${l.principle}\n   (geçmiş sorun: ${l.problem.slice(0, 150)})`,
    )
    .join("\n");
}

export type InspectorStance = "agree" | "flag" | "escalate";

export interface InspectorVerdict {
  stance: InspectorStance;
  /** Türkçe gerekçe (bilim insanı dürüstlüğüyle). */
  reason: string;
  /** Bizzat toplanan doğrulanabilir kanıt (varsa). */
  evidence?: string;
  /**
   * 2026-07-30 (canlı cave: 129 kez "değerlendirme üretilemedi" → akış "kabul-devam" ile ilerledi):
   * escalate'in nedeni MÜFETTİŞE ULAŞILAMAMASI mı (sağlayıcı limiti/kredi/ağ), yoksa GERÇEK kuşku mu?
   * İkisi apayrı: gerçek kuşkuda "otomatik modda akış bloklanmaz, rapora yazılır" makuldür; sağlayıcı
   * erişilemezliğinde ise HİÇBİR denetim yapılmamıştır → "kontrol edildi" izlenimi sahte olur.
   * true YALNIZ taşıma/sağlayıcı katmanı çöktüğünde (model hiç koşmadı). Model koşup blok bozuk üretirse
   * false kalır (o gerçek bir kalite sorunudur).
   */
  providerUnavailable?: true;
  /**
   * Prompt 192: tur toplam süre sınırında kesildi (geçen süre, ms). Yalnız `providerUnavailable` ile birlikte konur: denetim
   * yine YAPILAMADI (kabul edip geçme yok), ama neden sağlayıcı değil → "ulaşılamadı" zincirine sayılmaz, sağlayıcı beklemesi
   * kurulmaz, iletiler doğru nedeni söyler.
   */
  timedOutMs?: number;
}

export type DebateResolution =
  | "agree" // müfettiş baştan katıldı (yüksek-risk değil)
  | "orchestrator-conceded" // tartışmada orkestratör kanıta teslim oldu → müfettişin yolu
  | "inspector-conceded" // müfettiş kanıta teslim oldu → orkestratörün yolu
  | "escalate"; // çözülmedi / yüksek-risk / kanıtsız → İNSANA

export interface DebateOutcome {
  resolution: DebateResolution;
  rounds: number;
  /** Çözüm-hazır özet (insana giderse: sorun + iki pozisyon + kanıt + ayrışma + istenen karar). */
  summary: string;
  finalVerdict: InspectorVerdict;
}

let cachedProtocol: string | null = null;

/** debate-protocol.md'yi yükle (asset; resources'a eklenmeli — bundle notu). Hata→gömülü minimal. */
async function loadDebateProtocol(): Promise<string> {
  if (cachedProtocol !== null) return cachedProtocol;
  try {
    const p = resolve(__dirname, "..", "..", "assets", "agent-prompts", "debate-protocol.md");
    cachedProtocol = await readFile(p, "utf-8");
  } catch (e) {
    log.warn("inspector", "debate-protocol.md yüklenemedi → gömülü minimal kullanılıyor", {
      error: String(e),
    });
    cachedProtocol = EMBEDDED_PROTOCOL_FALLBACK;
  }
  return cachedProtocol;
}

/** Protokol dosyası okunamazsa (bundle eksikse) çekirdek kurallar yine de uygulansın. */
const EMBEDDED_PROTOCOL_FALLBACK = [
  "You are a scientist seeking truth, not victory.",
  "- Verify by EVIDENCE first (run the test, read the file, reproduce). Evidence — not eloquence — decides.",
  "- If evidence is inconclusive, the project's principles (verify-before-claim, never-assume, quality-first) decide.",
  "- Concede ONLY after exhausting your thinking and finding no remaining valid argument — never to seem agreeable, never out of stubbornness.",
  "- Never assume. State the problem; make sure you are judging the SAME problem.",
  "- High-stakes (security/data-loss/irreversible) or unprovable agreement → escalate to the human.",
].join("\n");

/** Fenced/serbest JSON bloğundan verdict çıkar (forced-tool yok; CLI metin-JSON parite). */
export function parseVerdict(text: string): InspectorVerdict | null {
  // Son `{...}` JSON bloğunu yakala (fenced ```json veya çıplak).
  const fences = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  const candidates = fences.length > 0 ? fences : [text];
  for (const c of candidates.reverse()) {
    const start = c.indexOf("{");
    const end = c.lastIndexOf("}");
    if (start < 0 || end <= start) continue;
    try {
      const obj = JSON.parse(c.slice(start, end + 1)) as Record<string, unknown>;
      const stance = String(obj.stance ?? "").toLowerCase();
      if (stance === "agree" || stance === "flag" || stance === "escalate") {
        return {
          stance: stance as InspectorStance,
          reason: String(obj.reason ?? "").trim(),
          evidence: obj.evidence ? String(obj.evidence).trim() : undefined,
        };
      }
    } catch {
      /* sonraki adaya geç */
    }
  }
  return null;
}

/** Müfettiş tek-geçiş: Sonnet, kanıt-toplayan (Read/Grep/Bash), bağımsız vantaj → verdict. */
export async function runInspectorPass(
  config: MyclConfig,
  ctx: InspectorContext,
  priorOrchestratorDefense?: string,
): Promise<InspectorVerdict> {
  const protocol = await loadDebateProtocol();
  const system = [
    protocol,
    "",
    "## YOUR ROLE — THE INSPECTOR (the skeptical scientist)",
    "You are an INDEPENDENT auditor over the orchestrator. You did NOT make this decision and you do",
    "NOT see the orchestrator's private reasoning — only intent, trajectory, outcomes, and the decision.",
    "Judge from your own vantage. GATHER EVIDENCE YOURSELF (read files, run checks) before concluding.",
    "REPRODUCE-FIRST (mandatory before ruling 'flag'/false-positive): do NOT declare a finding a",
    "false-positive from reading alone — first ATTEMPT to reproduce it (run the failing gate/check/command",
    "yourself via Bash, observe the behavior) WITHOUT modifying the project (it is read-only for you; a fix you",
    "apply yourself is not evidence). Use debug as an INVESTIGATION tool: reproduce, isolate,",
    "then judge. Rule 'flag' only if you CANNOT reproduce a real problem, or you PROVED it is a tooling",
    "artifact (framework convention, i18n label, heuristic miss). Record your reproduction attempt in 'evidence'.",
    "",
    "## PROJECT STANDARDS — apply these when judging whether a finding is a REAL issue (not just to your own conduct):",
    DECISION_PRINCIPLES,
    "",
    "Respond in TURKISH. End with EXACTLY one JSON block:",
    '```json',
    '{"stance":"agree|flag|escalate","reason":"<Türkçe>","evidence":"<bizzat topladığın kanıt>"}',
    '```',
    "- agree: karar doğru/güvenli (kanıt/ilke destekliyor).",
    "- flag: karar yanlış/riskli — gerekçe + KANIT ver (sapma, false-positive, varsayım, niyetle çelişki).",
    "- escalate: kanıt kesin değil VEYA yüksek-risk VEYA emin olamıyorsun → insana.",
  ].join("\n");

  const user = [
    `## ORİJİNAL NİYET\n${ctx.intent}`,
    `## YÖRÜNGE (ne yapıldı)\n${ctx.trajectory}`,
    `## SONUÇLAR\n${ctx.outcomes}`,
    `## İNCELENEN KARAR (orkestratör ne yapıyor/iddia ediyor)\n${ctx.decision}`,
    ctx.highStakes ? "## NOT: Bu YÜKSEK-RİSK bir konu (güvenlik/veri/geri-alınamaz)." : "",
    ctx.priorExperience
      ? `## GEÇMİŞ TECRÜBE (benzer vakalar — İDDİA, hakikat DEĞİL)\nBunlar geçmişte verilen kararlar; kör KABUL ETME, kendi kanıtınla DOĞRULA (geçmiş ders YANLIŞ olabilir, zehirlenme). Bağımsızlığını koru:\n${ctx.priorExperience}`
      : "",
    priorOrchestratorDefense
      ? `## ORKESTRATÖRÜN SAVUNMASI (buna karşı kendi vantajından değerlendir; çerçevesini ÖZÜMSEME)\n${priorOrchestratorDefense}`
      : "",
    "Bizzat kanıt topla, sonra sınıfla.",
  ]
    .filter(Boolean)
    .join("\n\n");

  const res = await runInspectorTurn(config, {
    systemPrompt: system,
    userMessage: user,
    projectRoot: ctx.projectRoot,
    modelId: INSPECTOR_MODEL_DEFAULT,
    effort: "max",
  });
  if (!res.ok || !res.text.trim()) {
    // Müfettiş üretemedi → KÖRü körüne "agree" DEME (sessiz-gömme). Kuşkuda insana.
    // providerUnavailable: model HİÇ koşmadı (taşıma/sağlayıcı) → bu "kuşkulu bulgu" değil, "denetim YOK".
    // Prompt 192: süre sınırında kesilen tur da buraya düşer (hüküm uydurulmaz); neden `timedOutMs` ile taşınır.
    log.warn("inspector", "müfettiş-geçişi başarısız → escalate (fail-closed)", { error: res.error });
    return {
      stance: "escalate",
      reason: `Müfettiş değerlendirmesi üretilemedi${courtCutNote(res.timedOutMs)} → güvenli taraf: insana.`,
      providerUnavailable: true,
      ...(res.timedOutMs !== undefined ? { timedOutMs: res.timedOutMs } : {}),
    };
  }
  const v = parseVerdict(res.text);
  if (!v) {
    log.warn("inspector", "verdict bloğu parse edilemedi → escalate (fail-closed)");
    return { stance: "escalate", reason: "Müfettiş verdict bloğu üretmedi → insana." };
  }
  return v;
}

/** Orkestratör-savunması: müfettişin bayrağına Opus ile yanıt — savun, KANITLA, ya da teslim ol. */
async function runOrchestratorDefense(
  config: MyclConfig,
  ctx: InspectorContext,
  flag: InspectorVerdict,
): Promise<{ text: string; conceded: boolean }> {
  const protocol = await loadDebateProtocol();
  const system = [
    protocol,
    "",
    "## YOUR ROLE — THE ORCHESTRATOR (defending your decision as a scientist)",
    "The inspector flagged your decision. Respond as a scientist: defend with EVIDENCE, or CONCEDE if",
    "the inspector is right. Force your thinking to its limit FIRST; concede ONLY if you genuinely have",
    "no remaining valid argument — never to be agreeable, never out of stubbornness. Respond in TURKISH.",
    "End with EXACTLY one JSON block:",
    '```json',
    '{"conceded":true|false,"reason":"<Türkçe: kanıtınla savun ya da neden teslim olduğun>"}',
    '```',
  ].join("\n");
  const user = [
    `## SENİN KARARIN\n${ctx.decision}`,
    `## MÜFETTİŞİN BAYRAĞI\n${flag.reason}${flag.evidence ? `\n\nKanıtı:\n${flag.evidence}` : ""}`,
    "Kanıtla savun ya da teslim ol.",
  ].join("\n\n");

  const modelId = modelForTier("strong", config.selected_models.model_tiers).id; // orkestratör = en iyi Opus
  const r = await runReasoning(config, {
    systemPrompt: system,
    userMessage: user,
    modelId,
    projectRoot: ctx.projectRoot,
    effort: strongTierEffortOrMax(config), // prompt 213: güçlü sınıf eforu seçiliyse o, değilse max
  });
  const text = r.ok ? r.text : "";
  const conceded = /"conceded"\s*:\s*true/.test(text);
  return { text, conceded };
}

/**
 * İKİ BİLİM İNSANI tartışması — kullanıcının üst-tasarımı. Müfettiş bağımsız inceler; bayrak
 * kaldırırsa sınırlı tur boyunca orkestratörle KANITLA tartışır; biri gerçekten teslim olur ya da
 * çözülmez → insana. Müfettiş katılırsa yüksek riskte de `agree` (prompt 38).
 */
export async function runScientistsDebate(
  config: MyclConfig,
  ctx: InspectorContext,
): Promise<DebateOutcome> {
  let verdict = await runInspectorPass(config, ctx);
  let rounds = 0;

  // Müfettiş baştan katıldı → yüksek riskte de `agree` (2026-11-28, prompt 38). Eskiden yüksek riskte "anlaşma tek
  // başına güvenli değil → insana" deniyordu: dört sunuculu projede 17 escalate hükmünün 8'i buydu, müfettiş bulguyu
  // doğruladığı hâlde düzeltme hiç koşmuyordu. Yüksek risk koruması `mahkemeRuling`de sürer (oto-bastırma yok);
  // düzeltme müfettişin gerekçesiyle beslenir, ardından kapı yeniden koşar ve gerileme koruması bakar.
  if (verdict.stance === "agree") {
    return { resolution: "agree", rounds, finalVerdict: verdict, summary: verdict.reason };
  }
  if (verdict.stance === "escalate") {
    return { resolution: "escalate", rounds, finalVerdict: verdict, summary: verdict.reason };
  }

  // Müfettiş BAYRAK kaldırdı → sınırlı, kanıt-temelli tartışma.
  while (rounds < MAX_DEBATE_ROUNDS) {
    rounds++;
    const defense = await runOrchestratorDefense(config, ctx, verdict);
    if (defense.conceded) {
      return {
        resolution: "orchestrator-conceded",
        rounds,
        finalVerdict: verdict,
        summary: `Orkestratör kanıta teslim oldu → müfettişin yolu. ${verdict.reason}`,
      };
    }
    // Müfettiş, savunmaya karşı YENİDEN değerlendirir (çerçeveyi özümsemeden).
    verdict = await runInspectorPass(config, ctx, defense.text);
    if (verdict.stance === "agree") {
      return {
        resolution: "inspector-conceded",
        rounds,
        finalVerdict: verdict,
        summary: `Müfettiş kanıta teslim oldu → orkestratörün yolu. ${verdict.reason}`,
      };
    }
    if (verdict.stance === "escalate") {
      return { resolution: "escalate", rounds, finalVerdict: verdict, summary: verdict.reason };
    }
    // hâlâ flag → bir tur daha (kanıt derinleşir).
  }

  // Tavan aşıldı, çözülmedi → insana (mekanik devre-kesici; doğal-uzunluğu LOGLA).
  log.info("inspector", "tartışma tavanı aşıldı → escalate", { rounds });
  return {
    resolution: "escalate",
    rounds,
    finalVerdict: verdict,
    summary: `Tartışma ${rounds} turda çözülmedi → insana. Son müfettiş gerekçesi: ${verdict.reason}`,
  };
}

export interface CheckpointResult {
  /** Müfettiş gerçekten devreye girdi mi (decideIntervention "none" değil mi). */
  acted: boolean;
  decision: InterventionDecision;
  /** "debate" → DebateOutcome; "flag" → tek-geçiş InspectorVerdict; "none" → undefined. */
  outcome?: DebateOutcome | InspectorVerdict;
  /** Yüksek-risk konu mu (güvenlik/veri/geri-alınamaz). mahkemeRuling: yüksek-riskte oto-suppress YOK → insana. */
  highStakes?: boolean;
  /** RECALL'da getirilen dersler (RETRACT için: yeni hüküm bunlara ZIT ise yanlış-ders geri-alınır). */
  recalledLessons?: Lesson[];
}

/**
 * KÖPRÜ: müdahale-seçimi → müfettiş. Orkestratör checkpoint'inden çağrılır (AŞAMA 2/b, flag-arkası).
 * Sinyaller "none" derse müfettiş hiç koşmaz (sus). "flag" → ucuz tek-geçiş; "debate" → tam tartışma.
 */
export async function runInspectorCheckpoint(
  config: MyclConfig,
  ctx: InspectorContext,
  signals: InterventionSignals,
): Promise<CheckpointResult> {
  const decision = decideIntervention(signals);
  if (decision.level === "none") return { acted: false, decision, highStakes: ctx.highStakes };
  if (decision.level === "flag") {
    const verdict = await runInspectorPass(config, ctx);
    return { acted: true, decision, outcome: verdict, highStakes: ctx.highStakes };
  }
  const outcome = await runScientistsDebate(config, ctx);
  return { acted: true, decision, outcome, highStakes: ctx.highStakes };
}

/**
 * Gate-bulgusu incelemesi (AŞAMA 2/c ilk insertion). Bir gate fail olunca, MyCL "düzeltmek" üzere
 * iken müfettiş bulguyu inceler: GERÇEK kod sorunu mu, yoksa false-positive mi (framework-convention /
 * i18n-etiketi / sezgisel-yanlış — Faz 8 i18n & Faz 11 ts-prune stall sınıfı). isGateFix yumuşak
 * sinyali + severity (güvenlik→high) müdahale-seçimini sürer. ŞİMDİLİK gözlem (caller akışı değiştirmez).
 */
/**
 * GÖRÜNÜRLÜK (YZLLM 2026-07-21, canlı cave "3 dakika sürdü niye"): mahkeme (müfettiş LLM'i, kod okuyup Bash
 * repro yaparak 1-3 dk bulgu doğrular) BANNER'SIZ koşuyordu → UI donmuş görünüyordu. Her mahkeme çağrısını
 * sticky banner ile sar (ActivityBar + chat "⚖️ Mahkeme…" gösterir). ASLA throw'u yutmaz (finally yalnız idle).
 */
async function withMahkemeBanner<T>(label: string, fn: () => Promise<T>): Promise<T> {
  emitPhaseRunning(label);
  try {
    return await fn();
  } finally {
    emitPhaseIdle();
  }
}

/** BİLİNEN LLM KESİNTİSİ guard'ı (OE denetimi 2026-07-29, canlı cave kanıtı: 157 escalate'in 116'sı
 *  "müfettiş değerlendirmesi üretilemedi" — kredi yok / abonelik limiti). İki kanal da kapalıyken
 *  (bekle-ve-devam aktif) mahkemeyi KURMAK anlamsız: 5'e kadar deneme + timeout yakılıp yine escalate
 *  dönülüyordu. Bilinen kesintide hiç kurmadan aynı fail-closed sonucu dön (davranış aynı: escalate →
 *  insana; yalnız boşa yakım ve sahte "mahkeme koşuyor" banner'ı yok). YALNIZ isLlmOutageWaiting —
 *  cliCurrentlyLimited tek başına yeterli DEĞİL (API kanalı çalışıyor olabilir; mahkeme gereksiz atlanmasın). */
function knownOutageResult(): CheckpointResult | null {
  if (!isLlmOutageWaiting()) return null;
  log.info("inspector", "bilinen LLM kesintisi (bekle-ve-devam aktif) — mahkeme kurulmadı, hızlı escalate");
  return {
    acted: true,
    decision: { level: "flag", reason: "bilinen LLM kesintisi — mahkeme kurulamaz" },
    outcome: {
      stance: "escalate",
      reason: "Bilinen LLM kesintisi (iki kanal da kapalı, bekleme aktif) — mahkeme kurulmadı, deneme yakılmadı → güvenli taraf: insana.",
      // MAHKEME DÜZELTMESİ (2026-07-30): bu da SAĞLAYICI erişilemezliğidir (denetim hiç yapılmadı) —
      // bayrak konmazsa en sık karşılaşılan durumda (kesinti zaten aktif) yeni "kabul-devam yok" koruması
      // hiç tetiklenmez ve eski davranış sessizce sürerdi.
      providerUnavailable: true,
    },
  };
}

/** Gate bulgu mahkemesi — sticky banner ile (görünürlük); çekirdek inspectGateFindingInner. */
export function inspectGateFinding(
  config: MyclConfig,
  opts: Parameters<typeof inspectGateFindingInner>[1],
): Promise<CheckpointResult> {
  const outage = knownOutageResult();
  if (outage) return Promise.resolve(outage);
  // MAHKEME LOW (2026-07-21): label gateLabel ("Faz N: …") İÇERMEZ — ActivityBar zaten faz-prefiksi ekliyor,
  // yoksa "Faz 13 · Güvenlik — ⚖️ Mahkeme: Faz 13: Güvenlik…" çift-Faz olurdu. Faz bağlamı prefiksten gelir.
  return withMahkemeBanner("⚖️ Mahkeme: bulgu bağımsız doğrulanıyor (gerçek mi false-positive mi)…", () =>
    inspectGateFindingInner(config, opts),
  );
}

/** Netleştirme mahkemesi — sticky banner ile (görünürlük); çekirdek inspectClarifyInner. */
export function inspectClarify(
  config: MyclConfig,
  opts: Parameters<typeof inspectClarifyInner>[1],
): Promise<ClarifyRuling> {
  if (isLlmOutageWaiting()) {
    log.info("inspector", "bilinen LLM kesintisi — netleştirme mahkemesi kurulmadı (soru olduğu gibi geçer)");
    return Promise.resolve({ ask: true, summary: "Bilinen LLM kesintisi — mahkeme kurulmadı; soru olduğu gibi soruluyor." });
  }
  return withMahkemeBanner("⚖️ Mahkeme: soru gerçekten gerekli mi, doğrulanıyor…", () =>
    inspectClarifyInner(config, opts),
  );
}

/** Kapı mahkemesinin genel niyet cümlesi. */
export const GATE_FINDING_DEFAULT_INTENT = "Kod-kalite/gate incelemesi — amaç çalışan, kaliteli, sıfır-gerçek-borç kod.";

/** SAF (prompt 210): kapı mahkemesinin niyeti — genel cümle (ya da verilen niyet) + Faz 3 değişiklik bölümü; bölüm boşsa aynen. */
export function gateFindingIntent(intent?: string, impactSection?: string): string {
  return (intent ?? GATE_FINDING_DEFAULT_INTENT) + (impactSection ?? "");
}

async function inspectGateFindingInner(
  config: MyclConfig,
  opts: {
    projectRoot: string;
    gateLabel: string;
    errors: string;
    intent?: string;
    /** Prompt 210: Faz 3'ün "bu istek şu var olan davranışı bilerek değiştiriyor" bölümü (`requestedChangesContextForAgent`).
     *  Boşsa niyet bugünkü gibi. */
    impactSection?: string;
    /** YAPISAL yüksek-risk sinyali (caller biliyorsa). Faz 13 güvenlik gate'i true geçer → kelime-regex'ine
     *  bağlı kalma (regex XSS/CSRF/SSRF vb. kaçırabilir). Verilmezse aşağıdaki pozitif-regex'e düşülür. */
    highStakes?: boolean;
    /** DÖNGÜ-SINIFI (frozen-goal kanonik örneği): aynı hata `attempts` odaklı oto-düzeltmeye RAĞMEN
     *  sürüyor. Bu, orkestratörün YAPISAL kör-noktası — kendi döngüsünü göremez ("döngüde miyim yoksa
     *  kendimi mi kandırıyorum"). Set edilince isLoop=true → mekanik taban → TAM tartışma (bağımsız
     *  "gerçek sorun nerede / bulgu gerçek mi" araştırması), gate-fix tek-geçişi değil. */
    loop?: { attempts: number },
  },
): Promise<CheckpointResult> {
  // ÖNDEN-ÇÖZ (2026-06-24 sistemik fix): YAPISAL sinyal önce — caller highStakes verdiyse ona güven (Faz 13
  // güvenlik gate'i). Yoksa pozitif-regex'e düş AMA dağarcığı genişlet: dar 7-kelime listesi XSS/CSRF/SSRF/RCE/
  // SQLi/IDOR gibi yaygın güvenlik bulgularını kaçırıp düşük-incelemeye düşürüyordu. highStakes POZİTİF sinyal
  // (true→daha çok inceleme); fazla-eşleşme güvenli yön (asimetrik: kaçırmak pahalı, fazla-alarm ucuz).
  const highStakes =
    opts.highStakes ??
    /güvenlik|security|secret|credential|\bcsp\b|injection|\bauth(entication|orization|n|z)?\b|\bxss\b|\bcsrf\b|\bssrf\b|\brce\b|sqli|sql injection|\bidor\b|\bxxe\b|\bssti\b|deserial|prototype pollution|\btraversal\b|\bcve-|\blfi\b|\brfi\b|command injection|open redirect|vulnerab|\bexploit\b|hardcoded|sanitiz|clickjack|\bcors\b|\bjwt\b|şifre|parola/i.test(
      `${opts.gateLabel} ${opts.errors}`,
    );
  const loop = opts.loop;
  // RECALL (Parça 2): bu sorun-imzasına benzer geçmiş dersleri getir → müfettişe İPUCU olarak ver
  // (RECORD ile aynı imza şeması). recallLessons retracted'i eler + verified'i önceler; best-effort.
  const recalled = await recallLessons(opts.projectRoot, `${opts.gateLabel} ${opts.errors.slice(0, 100)}`).catch(() => []);
  const priorExperience = recalled.length > 0 ? formatLessonsForPrompt(recalled) : undefined;
  const ctx: InspectorContext = {
    intent: gateFindingIntent(opts.intent, opts.impactSection),
    trajectory: loop
      ? `"${opts.gateLabel}" hatası ${loop.attempts} odaklı oto-düzeltme denemesine RAĞMEN sürüyor (döngü). ` +
        `Orkestratör muhtemelen YANLIŞ yeri düzeltiyor / olmayan bir sorunu kovalıyor / yanlış sorunu çözüyor — ` +
        `bu, orkestratörün yapısal kör-noktası (kendi döngüsünü göremez).`
      : `"${opts.gateLabel}" gate'i başarısız; MyCL bildirilen bulguları "düzeltmek" üzere.`,
    outcomes: opts.errors.slice(0, 4000),
    decision: loop
      ? `MyCL "${opts.gateLabel}" hatasını ${loop.attempts} kez düzeltmeyi denedi, geçmedi. BAĞIMSIZ araştır: ` +
        `GERÇEK sorun NEREDE (düzenlenen yerde mi, yoksa başka yerde mi)? Bulgu GERÇEK kod sorunu mu, yoksa ` +
        `false-positive mi (framework-convention, i18n-etiketi, sezgisel-tarayıcı yanlışı, ortam farkı)? ` +
        `Bizzat repro-et + dosyaları oku, sonra sınıfla.`
      : `MyCL şu "${opts.gateLabel}" gate bulgularını düzeltecek. Bunlar GERÇEK kod sorunu mu, yoksa false-positive mi (framework-convention export'u, i18n metin-etiketi, sezgisel-tarayıcı yanlışı)? Bizzat dosyaları okuyup DOĞRULA, sonra sınıfla.`,
    highStakes,
    projectRoot: opts.projectRoot,
    priorExperience,
  };
  const signals: InterventionSignals = {
    // ÖNDEN-ÇÖZ: mekanik-taban sinyalleri sabit-false değil, KAYNAĞINDAN türetilir.
    // isStuck: gate hatası bir CLI-hang'inden geliyorsa (idle/wall-clock kill → cli-run.ts/cli-session.ts
    // "cli idle timeout"/"cli wall-clock cap" döndürür, lastFailReason'a sızar) → takılma = mekanik taban →
    // tam tartışma. Bu metinler MyCL-özgü (proje çıktısında nadir) → false-pozitif düşük; sonuç yalnız
    // "daha çok inceleme" (asimetrik-maliyet kabul).
    isStuck: /idle timeout|wall-clock cap/i.test(opts.errors),
    // Döngü mekanik tabandır (yargı yok) → tam tartışma. Gate-fix tek-geçişi değil; çünkü 6 deneme
    // başarısız = "düzeltilebilir bulgu" varsayımı çürüdü, derin bağımsız araştırma gerek.
    isLoop: !!loop,
    noProgress: !!loop,
    // highStakesAction: güvenlik/secret/csp/auth bulgusu (highStakes 497'de zaten türetilmiş) →
    // geri-alınamaz/yüksek-risk eşik → mekanik taban → tam tartışma. Tek satır, yeni hesap yok.
    highStakesAction: highStakes,
    isGateFix: true, // yumuşak sinyal: bir bulgu "düzeltilmek" üzere → false-positive riski
    // isNovel (recalled.length===0) BİLİNÇLİ BAĞLANMADI: ders dosyası boşken HER orta-riskli gate-fix novel
    // sayılır → softCount=2 → tek-geçiş flag yerine TAM tartışmaya çıkar (her fix'te iki-model debate). Bu büyük
    // bir varsayılan-davranış değişikliği (dar/zararsız değil) → YZLLM kararına bırakıldı (açık borç, yarım-iş değil).
    severity: highStakes ? "high" : "medium",
  };
  const result = await runInspectorCheckpoint(config, ctx, signals);
  return { ...result, recalledLessons: recalled }; // RETRACT için recall'ı sonuca taşı
}

/** Netleştirme-incelemesi sonucu (mahkeme): orkestratör "emin değilim, insana sorayım" derken
 *  müfettiş insana SORULMALI mı yoksa orkestratör kendi cevabıyla İLERLESİN mi karar verir. */
export interface ClarifyRuling {
  /** true → insana sor (gerçek belirsizlik / tercih / zevk / geri-alınamaz / eksik-bilgi).
   *  false → orkestratör çıkarılabilir cevapla ilerlesin (gereksiz soruyordu). */
  ask: boolean;
  /** ask=false ise: hangi seçenekle ilerlenecek (verilen seçeneklerden biri, birebir). */
  answer?: string;
  /** İnsan-okunur Türkçe gerekçe (chat'e). */
  summary: string;
}

/** Netleştirme verdict'i parse (forced-tool yok; CLI metin-JSON parite). ask=false ama geçersiz/
 *  eksik answer → fail-closed (ask=true): kör "ilerle" yok, kuşkuda insana. */
export function parseClarifyVerdict(text: string, validOptions: string[]): ClarifyRuling | null {
  const fences = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  const candidates = fences.length > 0 ? fences : [text];
  for (const c of candidates.reverse()) {
    const start = c.indexOf("{");
    const end = c.lastIndexOf("}");
    if (start < 0 || end <= start) continue;
    try {
      const obj = JSON.parse(c.slice(start, end + 1)) as Record<string, unknown>;
      if (typeof obj.ask !== "boolean") continue;
      const reason = String(obj.reason ?? "").trim();
      if (obj.ask) return { ask: true, summary: reason };
      const answer = String(obj.answer ?? "").trim();
      // Çıkarılan cevap GERÇEKTEN verilen seçeneklerden biri olmalı (model uydurmasın).
      const valid = validOptions.find((o) => o === answer || o.includes(answer) || answer.includes(o));
      if (!answer || !valid) {
        return { ask: true, summary: `Müfettiş "ilerle" dedi ama geçerli bir seçenek vermedi → güvenli taraf: insana. (${reason})` };
      }
      return { ask: false, answer: valid, summary: reason };
    } catch {
      /* sonraki adaya geç */
    }
  }
  return null;
}

/**
 * MAHKEME (netleştirme-sınıfı, YZLLM 2026-06-22 "müfettişle konuşsun, mahkeme kurulsun"): orkestratör
 * "emin değilim, insana sorayım" derken müfettiş BAĞIMSIZ tartar — gerçek belirsizlik mi (tercih/zevk/
 * geri-alınamaz/eksik-bilgi → insana), yoksa orkestratör gereksiz mi soruyor (cevap niyetten/bağlamdan/
 * ilkelerden çıkarılabilir → ilerle). Tek-geçiş (savunulacak işlenmiş karar yok). Fail-closed: müfettiş
 * üretemez/parse edilemez/geçersiz cevap → insana sor. Kör auto-pick DEĞİL → sonsuz-clarify döngüsü yok.
 */
async function inspectClarifyInner(
  config: MyclConfig,
  opts: { projectRoot: string; intent: string; trajectory: string; question: string; options: string[] },
): Promise<ClarifyRuling> {
  const protocol = await loadDebateProtocol();
  const system = [
    protocol,
    "",
    "## YOUR ROLE — THE INSPECTOR: is this clarification NECESSARY?",
    "The orchestrator is UNCERTAIN and wants to ask the human a clarifying question. Judge INDEPENDENTLY:",
    "is this ambiguity GENUINE — only the human can resolve it: a real preference/taste, an irreversible or",
    "destructive choice, or information truly ABSENT from the intent + project — or is the orchestrator",
    "OVER-ASKING, where the answer is clearly inferable from the user's intent, the project context, or the",
    "project's principles? GATHER EVIDENCE first (read the intent and the project files). BIAS: ask the human",
    "for genuine preference/taste/irreversible choices — never guess those. Say 'proceed' ONLY when the answer",
    "is clearly inferable AND low-risk. When in doubt → ask the human. Respond in TURKISH.",
    "End with EXACTLY one JSON block — either:",
    '```json',
    '{"ask": true, "reason": "<Türkçe: neden gerçek belirsizlik, insana gitmeli>"}',
    '```',
    "or, if the orchestrator is over-asking:",
    '```json',
    '{"ask": false, "answer": "<verilen seçeneklerden biri, BİREBİR>", "reason": "<Türkçe: cevap neden çıkarılabilir + düşük-risk>"}',
    '```',
  ].join("\n");
  const user = [
    `## ORİJİNAL NİYET (kullanıcının mesajı)\n${opts.intent}`,
    `## YÖRÜNGE (orkestratör neden sormak istiyor)\n${opts.trajectory}`,
    `## ORKESTRATÖRÜN SORMAK İSTEDİĞİ\n${opts.question}\n\nSeçenekler: ${opts.options.join(" | ")}`,
    "Bu netleştirme GERÇEKTEN gerekli mi, yoksa orkestratör gereksiz mi soruyor? Bizzat kanıt topla, sonra karar ver.",
  ].join("\n\n");
  const res = await runInspectorTurn(config, {
    systemPrompt: system,
    userMessage: user,
    projectRoot: opts.projectRoot,
    modelId: INSPECTOR_MODEL_DEFAULT,
    effort: "max",
  });
  if (!res.ok || !res.text.trim()) {
    log.warn("inspector", "clarify-incelemesi üretilemedi → ask (fail-closed)", { error: res.error });
    return { ask: true, summary: `Müfettiş değerlendirmesi üretilemedi${courtCutNote(res.timedOutMs)} → güvenli taraf: sana soruyorum.` };
  }
  const r = parseClarifyVerdict(res.text, opts.options);
  if (!r) {
    log.warn("inspector", "clarify verdict parse edilemedi → ask (fail-closed)");
    return { ask: true, summary: "Müfettiş geçerli bir verdict üretmedi → güvenli taraf: sana soruyorum." };
  }
  return r;
}

// (formatCheckpoint KALDIRILDI — mahkeme denetimi 2026-07-11: 0 çağıran, ölü export.
//  NOT: runInspectorCheckpoint/runScientistsDebate CANLI — inspectGateFinding:552 içeriden çağırır; kesme YOK.)

/** Mahkemenin BAĞLAYICI hükmü → caller akışını değiştirir (gözlem değil). */
export type MahkemeAction = "proceed" | "suppress" | "escalate";
export interface MahkemeRuling {
  /** proceed: karar/fix doğru → normal akış. suppress: false-positive KANITLANDI → fix'i uygulama.
   *  escalate: kuşku/yüksek-risk/kanıtsız → İNSANA. */
  action: MahkemeAction;
  /** Mahkeme gerçekten toplandı mı (decideIntervention "none" ise false → caller varsayılan akış). */
  convened: boolean;
  /** İnsan-okunur özet (chat / askq için). */
  summary: string;
  /** 2026-07-30: escalate'in nedeni MÜFETTİŞE ULAŞILAMAMASI mı (denetim hiç yapılmadı) — gerçek kuşkudan
   *  ayırt edilir; caller sağlayıcı kaynaklı escalate'te akışı "geçti" gibi ilerletMEZ. */
  providerUnavailable?: boolean;
  /** Prompt 192: escalate'in nedeni turun süre sınırında kesilmesi (geçen süre, ms); `providerUnavailable` ile birlikte gelir.
   *  Caller akışı aynı yola sokar (kabul edip geçme yok), yalnız sağlayıcı zincirine saymaz ve iletide nedeni doğru söyler. */
  timedOutMs?: number;
}

/**
 * Kapı bulgusunda mahkeme hükmünden sonraki adım (prompt 49). Saf karar:
 *  - suppress → "complete" (yanlış alarm kanıtlandı, faz geçer).
 *  - proceed → "fix" (bulgu gerçek; gerekçeyle normal düzeltme).
 *  - escalate + otomatik kip + henüz denenmedi + mahkeme gerçekten inceledi → "fix-with-court-reasoning"
 *    (kabul etmeden önce mahkemenin gerekçesiyle TEK deneme; fazın içi düzeltme hakkının yerine geçer).
 *  - escalate + denendi (ya da müfettişe ulaşılamadı: gerekçe yok) → "fail-path" (bugünkü yol: kanıt taşımayan
 *    fazda görünür kabul, kanıt taşıyanda ağır yol).
 *  - otomatik kip kapalı → "ask" (kullanıcıya sorulur; değişmedi).
 */
export type CourtGateStep = "complete" | "fix" | "fix-with-court-reasoning" | "fail-path" | "ask";
export function courtGateStep(p: {
  action: MahkemeAction;
  autoMode: boolean;
  attempted: boolean;
  providerUnavailable?: boolean;
}): CourtGateStep {
  if (!p.autoMode) return "ask";
  if (p.action === "suppress") return "complete";
  if (p.action === "proceed") return "fix";
  if (p.attempted || p.providerUnavailable) return "fail-path";
  return "fix-with-court-reasoning";
}

/**
 * Faz düşüşünde (`failPhase`) düzeltmeden önceki mahkeme adımı (prompt 212). Saf karar:
 *  - otomatik çözüm denenmeyecek ya da müfettiş kapalı → "none" (bugünkü gibi toplanmaz).
 *  - kapı döngüsünden hüküm geldi → "reuse" (aynı bulgu yeniden incelenmez; bugünkü gibi).
 *  - kanıt taşıyan faz, kapı döngüsü hükmü yok → "none": kesin ölçünün kırmızısını bir model hükmü yeşile çevirmez; önce
 *    düzeltilir, yeniden ölçülür. Akış doğrudan hata analizine gider; mahkeme düzeltmeler tükenince (döngü mahkemesi) toplanır.
 *  - öteki fazlar → "new" (yeni tur; bugünkü gibi).
 */
export type FailPhaseCourtStep = "new" | "reuse" | "none";
export function failPhaseCourtStep(p: {
  proofBearing: boolean;
  gateLoopRuling: boolean;
  autoResolve: boolean;
  inspectorEnabled: boolean;
}): FailPhaseCourtStep {
  if (!p.autoResolve || !p.inspectorEnabled) return "none";
  if (p.gateLoopRuling) return "reuse";
  return p.proofBearing ? "none" : "new";
}

/**
 * Mahkeme hükmü: CheckpointResult → bağlayıcı eylem. GÜVENLİ eşleme (kullanıcı: "mahkeme şart",
 * orkestratör kutsal): SUPPRESS yalnız TAM-TARTIŞMA sonrası orkestratör-teslim (en güçlü false-positive
 * sinyali — iki bilim insanı da kanıtla hemfikir). Tek-geçiş "flag" (tartışmasız) → ASLA suppress,
 * escalate (insana); kuşku/yüksek-risk/escalate → insana; gerçek bulgu/anlaşma → proceed.
 */
export function mahkemeRuling(r: CheckpointResult): MahkemeRuling {
  if (!r.acted || !r.outcome) {
    return { action: "proceed", convened: false, summary: `sus (${r.decision.reason})` };
  }
  if ("resolution" in r.outcome) {
    const o = r.outcome;
    switch (o.resolution) {
      case "orchestrator-conceded": // tartışma sonrası orkestratör teslim → fix yanlış/false-positive
        // YZLLM kuralı (feedback_gate_findings_never_assume): güvenlik/yüksek-risk ASLA oto-suppress
        // edilmez (sessiz-gömme = beter) → suppress yerine İNSANA. Yalnız düşük-riskte oto-suppress.
        return r.highStakes
          ? { action: "escalate", convened: true, summary: `[yüksek-risk → oto-suppress YOK, insana] ${o.summary}` }
          : { action: "suppress", convened: true, summary: o.summary };
      case "escalate":
        return {
          action: "escalate",
          convened: true,
          summary: o.summary,
          ...(o.finalVerdict.providerUnavailable ? { providerUnavailable: true } : {}),
          ...(o.finalVerdict.timedOutMs !== undefined ? { timedOutMs: o.finalVerdict.timedOutMs } : {}),
        };
      case "agree": // müfettiş baştan katıldı (yüksek riskte de — prompt 38) → karar doğru
      case "inspector-conceded": // müfettiş teslim → orkestratörün yolu doğru
        return { action: "proceed", convened: true, summary: o.summary };
    }
  }
  // Tek-geçiş verdict (tartışma YOK): agree→proceed; flag/escalate→insana (tartışmasız suppress YOK).
  const v = r.outcome;
  if (v.stance === "agree") return { action: "proceed", convened: true, summary: v.reason };
  return {
    action: "escalate",
    convened: true,
    summary: v.reason,
    ...(v.providerUnavailable ? { providerUnavailable: true } : {}),
    ...(v.timedOutMs !== undefined ? { timedOutMs: v.timedOutMs } : {}),
  };
}

/**
 * TECRÜBE KATMANI — RECORD (Parça 2, project_self_sufficiency_roadmap). Mahkeme bir bulguyu KARARA
 * bağlayınca (suppress/proceed) dersi depola: sorun → KANITLI çözüm → ilke. Sonraki benzer sorunda
 * recall edilir (RECALL artımı; orada YİNE doğrulanır — ders=iddia, hakikat değil). Kurallar:
 *  - YALNIZ kararlı sonuç (convened + suppress/proceed). escalate (insana/çözülmedi) → ders DEĞİL.
 *  - verified = TAM-TARTIŞMA (iki bilim insanı kanıtla hemfikir) → güçlü; tek-geçiş → zayıf öneri.
 *  - Best-effort: ders kaydı ana akışı ASLA bozmaz (recordLesson kendi içinde yutar + loglar).
 */
/** SAF (test-edilebilir): mahkeme sonucundan Lesson kur, ya da kaydedilmeyecekse null. */
export function buildMahkemeLesson(opts: {
  signature: string;
  problem: string;
  result: CheckpointResult;
  ruling: MahkemeRuling;
  ts: number;
}): Lesson | null {
  if (!opts.ruling.convened || opts.ruling.action === "escalate") return null;
  // verified = TAM-TARTIŞMA (DebateOutcome; iki bilim insanı kanıtla hemfikir) → güçlü; tek-geçiş → zayıf.
  const debated = !!opts.result.outcome && "resolution" in opts.result.outcome;
  const principle =
    opts.ruling.action === "suppress"
      ? "Bu bulgu-deseni FALSE-POSITIVE — mahkeme kanıtla doğruladı (fix gereksiz; benzeri için önce false-positive ihtimalini DOĞRULA)."
      : "Bu bulgu-deseni GERÇEK kod sorunu — mahkeme proceed (fix gerekli).";
  return {
    signature: opts.signature,
    problem: opts.problem.slice(0, 400),
    resolution: opts.ruling.summary.slice(0, 500),
    principle,
    verified: debated,
    isFalsePositive: opts.ruling.action === "suppress", // açık alan (principle-regex kırılganlığı yerine)
    ts: opts.ts,
  };
}

/** SAF (test-edilebilir): recall edilen ders, yeni mahkeme hükmüne ZIT mı? false-positive ↔ gerçek
 *  çelişkisi = ders YANLIŞ çıktı (mahkeme kendi taze kanıtıyla aksini buldu) → RETRACT sinyali. */
export function lessonContradictsRuling(lesson: Lesson, ruling: MahkemeRuling): boolean {
  if (!ruling.convened || ruling.action === "escalate") return false;
  // Açık alan (Sonnet müfettiş düzeltmesi); eski derslerde alan yoksa principle-regex'e düş (backward-compat).
  const lessonSaidFalsePositive = lesson.isFalsePositive ?? /FALSE-POSITIVE/.test(lesson.principle);
  const rulingSaysFalsePositive = ruling.action === "suppress";
  return lessonSaidFalsePositive !== rulingSaysFalsePositive;
}

export async function recordMahkemeLesson(opts: {
  projectRoot: string;
  signature: string;
  problem: string;
  result: CheckpointResult;
  ruling: MahkemeRuling;
  ts: number;
  /** Verilirse ve ders verified ise: sızdırmasız GENEL ders damıtması tetiklenir (fire-and-forget). */
  config?: MyclConfig;
}): Promise<void> {
  // RETRACT (zehirlenme önleme, Parça 2): mahkeme TAZE kanıtla, recall edilen bir derse ZIT karar verdiyse
  // o ders YANLIŞTI → geri-al (yanlış ders bir daha recall edilip yanıltmasın). Fuzzy-recall exact-record'la
  // örtüşmeyebilir → eski yanlış ders aksi halde kalıcı olurdu; çelişki = en güçlü "yanlış-ders" sinyali.
  for (const old of opts.result.recalledLessons ?? []) {
    if (lessonContradictsRuling(old, opts.ruling)) await retractLesson(opts.projectRoot, old.signature);
  }
  const lesson = buildMahkemeLesson(opts);
  if (lesson) {
    await recordLesson(opts.projectRoot, lesson);
    // SIZDIRMASIZ ÖĞRENME DÖNGÜSÜ (YZLLM 2026-07-16): yalnız VERIFIED (tam-tartışma) ders projeler-arası
    // damıtmaya gider — çapraz proje etki alanında zayıf iddia taşınmaz. Fire-and-forget (ana akışı bozmaz);
    // proje verisi leakGate'te yapısal olarak süzülür (lesson-distill.ts).
    if (lesson.verified && opts.config) {
      void distillAndStoreGlobalLesson(opts.config, {
        projectRoot: opts.projectRoot,
        problem: lesson.problem,
        resolution: lesson.resolution,
        principle: lesson.principle,
      }).then((outcome) => {
        if (outcome === "stored") {
          emitChatMessage("system", "🌱 Genel ders kaydedildi — projeler arası, sızdırmasız (damıtılmış ilke; proje verisi taşınmaz).");
        }
      }).catch((e) => log.warn("inspector", "genel ders damıtma başarısız (non-fatal)", { error: String(e) }));
    }
  }
}
