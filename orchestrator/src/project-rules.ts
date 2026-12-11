// Prompt 233 (Ümit, 2026-12-11): projenin kuralları proje klasöründe tek dosyada tutulur — `.mycl/project-rules.md`. Faz 8'de
// kodu yazan yerel model her dosyada bu dosyayı ve o dosyanın iş tanımını alır.
//
// Dosya yoksa uzak model onu BİR KEZ yazar: salt okunur tek çağrı JSON bloğu verir, MyCL dosyayı sabit başlıklarla kurar,
// kullanıcıya gösterir ve onayla kaydeder ("hiçbir şey sorma" kipinde sormadan kaydeder, görünür yazar). Dosya varsa hiçbir
// çağrı yapılmaz: tek yazıcı bu modüldür ve dosya varken yazma adımı koşmaz (`ensureProjectRules` önce dosyayı okur; kayıt
// `wx` ile yapılır, var olan dosyanın üstüne yazılmaz). `.mycl/` ajanlara zaten kapalıdır (araç denetimi ve CLI kum havuzu).
// Güncelleme yalnız kullanıcının onayıyla: MyCL'in kendiliğinden sorduğu tek güncelleme, planın getirdiği ve kurallarda
// geçmeyen yeni kütüphaneyi "Kullanılan kütüphaneler" başlığına eklemektir; gerisini kullanıcı dosyayı düzenleyerek yapar.

import { promises as fs } from "node:fs";
import { join } from "node:path";
import { appendAudit } from "./audit.js";
import { isNeverAsk } from "./auto-answer.js";
import { askConsentChoice } from "./behavior-consent-gate.js";
import { extractKindBlock } from "./cli-json.js";
import { runClaudeCli } from "./cli-run.js";
import type { MyclConfig } from "./config.js";
import { escalatedModelEffort } from "./escalation.js";
import { emitChatMessage, emitClaudeStream, emitPhaseIdle, emitPhaseRunning } from "./ipc.js";
import { log } from "./logger.js";
import { templatePath } from "./phase-registry.js";
import { loadProfile } from "./profile-loader.js";
import { substitute } from "./template-engine.js";
import { READ_ONLY_DISALLOWED_TOOLS } from "./tool-policy.js";
import type { StackId, State } from "./types.js";
import type { StructurePlanCall, StructurePlanDependency } from "./structure-plan.js";

export const PROJECT_RULES_REL = ".mycl/project-rules.md";
export const PROJECT_RULES_EVENT = "project-rules";
export const PROJECT_RULES_FIRST_MESSAGE = "Read the project and emit the project_rules JSON block now.";

/** Sabit başlıklar, sırasıyla; JSON bloğundaki anahtarla eşli. Hangi uzak model yazarsa yazsın aynı kalıp. */
export const PROJECT_RULES_SECTIONS = [
  { key: "naming", title: "Adlandırma" },
  { key: "layout", title: "Klasör düzeni" },
  { key: "style", title: "Kod üslubu" },
  { key: "errors", title: "Hata yönetimi" },
  { key: "libraries", title: "Kullanılan kütüphaneler" },
  { key: "tests", title: "Test biçimi" },
] as const;

type SectionKey = (typeof PROJECT_RULES_SECTIONS)[number]["key"];
export type ProjectRulesBlock = Record<SectionKey, string[]>;

const LIBRARIES_TITLE = "Kullanılan kütüphaneler";
const SAVE = "Kaydet";
const DONT_SAVE = "Kaydetme";
const ADD = "Ekle";
const DONT_ADD = "Ekleme";

// ───────────── Saf ─────────────

/** SAF: uzak modelin `project_rules` bloğu — altı başlığın her biri boş olmayan kural dizisi. Hata Türkçe (sohbete gider). */
export function validateProjectRulesBlock(raw: unknown): { ok: true; rules: ProjectRulesBlock } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "project_rules JSON bloğu yok" };
  const o = raw as Record<string, unknown>;
  const rules = {} as ProjectRulesBlock;
  for (const s of PROJECT_RULES_SECTIONS) {
    const v = o[s.key];
    const items = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim()) : [];
    if (items.length === 0) return { ok: false, error: `"${s.title}" başlığı boş` };
    rules[s.key] = items;
  }
  return { ok: true, rules };
}

/** SAF: kurallar dosyasının metni — sabit başlıklar, sabit sıra. */
export function renderProjectRules(r: ProjectRulesBlock): string {
  return (
    "# Proje kuralları\n\n" +
    "MyCL bu dosyayı Faz 8'de kodu yazan yerel modele her dosyada verir. Dosyayı yalnız sen değiştirirsin; hiçbir model onu " +
    "yeniden yazmaz.\n" +
    PROJECT_RULES_SECTIONS.map((s) => `\n## ${s.title}\n${r[s.key].map((x) => `- ${x}`).join("\n")}\n`).join("")
  );
}

const lower = (s: string) => s.toLocaleLowerCase("en-US");

/** SAF: "Kullanılan kütüphaneler" başlığının gövdesi (başlık yoksa null). */
function librariesSection(text: string): { start: number; end: number } | null {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => /^##\s+/.test(l) && lower(l.replace(/^##\s+/, "").trim()) === lower(LIBRARIES_TITLE));
  if (at < 0) return null;
  let end = lines.length;
  for (let i = at + 1; i < lines.length; i++) if (/^#{1,2}\s+/.test(lines[i]!)) { end = i; break; }
  return { start: at, end };
}

/**
 * SAF: planın getirdiği ve kurallar dosyasının "Kullanılan kütüphaneler" başlığında adı geçmeyen bağımlılıklar (büyük küçük harf
 * duyarsız metin araması). Başlık yoksa hepsi yeni sayılır.
 */
export function newLibrariesFor(rulesText: string, deps: readonly StructurePlanDependency[]): StructurePlanDependency[] {
  const sec = librariesSection(rulesText);
  const body = sec ? lower(rulesText.split("\n").slice(sec.start + 1, sec.end).join("\n")) : "";
  return deps.filter((d) => !body.includes(lower(d.name)));
}

/** SAF: kütüphane satırları "Kullanılan kütüphaneler" başlığının sonuna eklenmiş metin; başlık yoksa başlıkla dosyanın sonuna. */
export function withLibrariesAdded(rulesText: string, deps: readonly StructurePlanDependency[]): string {
  const added = deps.map((d) => `- ${d.name} — ${d.purpose}`);
  const lines = rulesText.split("\n");
  const sec = librariesSection(rulesText);
  if (!sec) return `${rulesText.replace(/\n*$/, "")}\n\n## ${LIBRARIES_TITLE}\n${added.join("\n")}\n`;
  let at = sec.end;
  while (at > sec.start + 1 && lines[at - 1]!.trim() === "") at--;
  return [...lines.slice(0, at), ...added, ...lines.slice(at)].join("\n");
}

// ───────────── Dosya ─────────────

/** I/O: kurallar dosyasının metni ya da null (yok / okunamıyor). Var olan dosya boş da olsa "var" sayılır. */
export async function readProjectRules(root: string): Promise<string | null> {
  return fs.readFile(join(root, PROJECT_RULES_REL), "utf-8").catch(() => null);
}

/** I/O: dosyayı yalnız YOKSA yazar (`wx`); varsa dokunmaz ve false döner. */
export async function saveProjectRulesOnce(root: string, text: string): Promise<boolean> {
  await fs.mkdir(join(root, ".mycl"), { recursive: true });
  return fs.writeFile(join(root, PROJECT_RULES_REL), text, { encoding: "utf-8", flag: "wx" }).then(
    () => true,
    (e: NodeJS.ErrnoException) => {
      if (e.code === "EEXIST") return false;
      throw e;
    },
  );
}

async function record(root: string, detail: string): Promise<void> {
  await appendAudit(root, { ts: Date.now(), phase: 4, event: PROJECT_RULES_EVENT, caller: "mycl-orchestrator", detail: detail.slice(0, 600) }).catch(
    (e) => log.warn("project-rules", "kurallar kaydı yazılamadı", e),
  );
}

async function stackSection(stack: StackId): Promise<string> {
  const prof = await loadProfile(stack).catch(() => null);
  const cmds = Object.entries(prof?.commands ?? {})
    .filter((e): e is [string, string] => typeof e[1] === "string" && e[1].trim() !== "")
    .map(([k, v]) => `- ${k}: \`${v}\``);
  return cmds.length > 0 ? `${stack}\nCommands from MyCL's stack profile:\n${cmds.join("\n")}` : stack;
}

/**
 * I/O: proje kuralları dosyasının metni ya da null. Dosya varsa çağrı YOK, metni döner. Yoksa uzak model salt okunur tek
 * çağrıyla yazar; MyCL gösterir, sorar (hiçbir şey sorma kipinde sormaz) ve onayla `wx` ile kaydeder. Çağrı düşerse, blok
 * geçersizse, kullanıcı kaydetmezse ya da adım durdurulursa null: görünür satır + kayıt; çağıran bu istekte yerel yazarı
 * kullanmaz (Faz 8 görünür iletiyle bugünkü uzak yazara düşer).
 */
export async function ensureProjectRules(
  state: State,
  config: MyclConfig,
  p: { spec: string; stack: StackId; aborted?: () => boolean; call?: (systemPrompt: string) => StructurePlanCall },
): Promise<string | null> {
  const root = state.project_root;
  const existing = await readProjectRules(root);
  if (existing !== null) return existing;
  const none = async (reason: string): Promise<null> => {
    emitChatMessage("system", `⚠️ Proje kuralları yazılamadı (${reason}) — bu istekte Faz 8 kodu bugünkü uzak yazarla yazılır.`);
    await record(root, `none reason=${reason}`);
    return null;
  };
  if (p.aborted?.()) return none("durduruldu");
  const tmpl = await fs.readFile(templatePath("project-rules.md"), "utf-8");
  const systemPrompt = substitute(tmpl, { SPEC: p.spec.trim(), STACK: await stackSection(p.stack) });
  const me = escalatedModelEffort(state, config, "spec");
  const call: StructurePlanCall =
    p.call?.(systemPrompt) ??
    (async (userMessage: string) => {
      emitClaudeStream({ sub: "init", text: "cli-project-rules", model: me.modelId, cwd: root });
      const res = await runClaudeCli({
        systemPrompt,
        userMessage,
        modelId: me.modelId,
        cwd: root,
        allowedTools: ["Read", "Grep", "Glob"], // salt okunur: proje incelenir, MyCL yazar
        disallowedTools: READ_ONLY_DISALLOWED_TOOLS,
        effort: me.effort,
        onText: (t) => emitClaudeStream({ sub: "text", text: t }),
        observer: (tu) => emitClaudeStream({ sub: "tool_use", tool_name: tu.name, tool_input: tu.input }),
        timeoutMs: 300_000,
      });
      if (res.usage) emitClaudeStream({ sub: "token_usage", usage: res.usage });
      return res;
    });
  emitChatMessage("system", `📏 Proje kuralları dosyası yok — uzak model projeyi okuyup kuralları bir kez yazıyor (${PROJECT_RULES_REL})…`);
  emitPhaseRunning("📏 Proje kuralları yazılıyor…");
  let res: Awaited<ReturnType<StructurePlanCall>>;
  try {
    res = await call(PROJECT_RULES_FIRST_MESSAGE);
  } catch (e) {
    res = { ok: false, text: "", error: String(e) };
  } finally {
    emitPhaseIdle();
  }
  if (p.aborted?.()) return none("durduruldu");
  if (!res.ok) return none(`çağrı düştü: ${(res.error ?? "bilinmeyen hata").slice(0, 200)}`);
  const v = validateProjectRulesBlock(extractKindBlock(res.text, ["project_rules"]));
  if (!v.ok) return none(v.error);
  const text = renderProjectRules(v.rules);
  const neverAsk = isNeverAsk();
  emitChatMessage("system", `📏 Proje kuralları taslağı (${PROJECT_RULES_REL}):\n\n${text}`);
  if (!neverAsk) {
    const pick = await askConsentChoice(
      `Bu proje kuralları ${PROJECT_RULES_REL} dosyasına kaydedilsin mi? Faz 8'de kodu yazan yerel model her dosyada bu kuralları alır; dosyayı sonra yalnız sen değiştirirsin.`,
      [SAVE, DONT_SAVE],
    );
    if (pick !== SAVE) {
      emitChatMessage("system", "ℹ️ Proje kuralları kaydedilmedi — bu istekte Faz 8 kodu bugünkü uzak yazarla yazılır.");
      await record(root, "declined");
      return null;
    }
  }
  if (!(await saveProjectRulesOnce(root, text))) {
    emitChatMessage("system", `ℹ️ ${PROJECT_RULES_REL} bu arada oluşmuş — var olan dosya kullanılıyor, üstüne yazılmadı.`);
    await record(root, "exists");
    return readProjectRules(root);
  }
  emitChatMessage(
    "system",
    neverAsk
      ? `📏 Proje kuralları sorulmadan kaydedildi (hiçbir şey sorma kipi): ${PROJECT_RULES_REL}`
      : `📏 Proje kuralları kaydedildi: ${PROJECT_RULES_REL}`,
  );
  await record(root, `saved asked=${neverAsk ? "hayır" : "evet"} rules=${Object.values(v.rules).flat().length}`);
  return text;
}

/**
 * I/O: planın getirdiği ve kurallarda geçmeyen kütüphaneler için tek soru: "kurallara eklensin mi". Evet → satırlar
 * "Kullanılan kütüphaneler" başlığına eklenir. Hiçbir şey sorma kipinde güncelleme yapılmaz, görünür yazılır. Dosya yoksa no-op.
 */
export async function offerNewLibraries(root: string, deps: readonly StructurePlanDependency[]): Promise<void> {
  const text = await readProjectRules(root);
  if (text === null) return;
  const fresh = newLibrariesFor(text, deps);
  if (fresh.length === 0) return;
  const names = fresh.map((d) => d.name).join(", ");
  if (isNeverAsk()) {
    emitChatMessage("system", `ℹ️ Plan kurallarda olmayan kütüphane getiriyor (${names}); hiçbir şey sorma kipinde kurallar dosyası güncellenmedi.`);
    await record(root, `libraries not-asked=${names}`);
    return;
  }
  const pick = await askConsentChoice(
    `Plan kurallar dosyasında olmayan kütüphane getiriyor: ${fresh.map((d) => `${d.name} (${d.purpose})`).join(", ")}. Kurallara eklensin mi?`,
    [ADD, DONT_ADD],
  );
  if (pick !== ADD) {
    await record(root, `libraries declined=${names}`);
    return;
  }
  await fs.writeFile(join(root, PROJECT_RULES_REL), withLibrariesAdded(text, fresh), "utf-8");
  emitChatMessage("system", `📏 Kurallar dosyasına eklendi: ${names}`);
  await record(root, `libraries added=${names}`);
}
