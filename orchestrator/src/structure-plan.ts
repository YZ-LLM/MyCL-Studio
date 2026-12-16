// Prompt 180: yapı planı — spec onaylandıktan sonra, kod yazılmadan önce değişecek ve yeni açılacak dosyalar çıkarılır.
// Tek bir salt okunur CLI çağrısı planı yazar; MyCL planı kesin kurallarla doğrular (en çok iki onarım çağrısı), mühürler
// (.mycl/structure-plan.json + durumdaki özet) ve Faz 5 / Faz 8 ajanına iş paketi yerine dosya listesi olarak verir.
// İstek sonunda plana uyum yalnız ÖLÇÜLÜR (`structure-plan-coverage`); yazma engellenmez, hükme etkisi yoktur.
// Mühürlü plan yoksa her şey bugünkü gibidir: ajan iş paketini alır, sonda `work-packet-coverage` yazılır.

import { promises as fs } from "node:fs";
import { createHash } from "node:crypto";
import { basename, join } from "node:path";
import { appendAudit, readAuditLog } from "./audit.js";
import { extractKindBlock } from "./cli-json.js";
import { runClaudeCli } from "./cli-run.js";
import { READ_ONLY_DISALLOWED_TOOLS } from "./tool-policy.js";
import { backendForRole, isLocalWriterSelected, type MyclConfig } from "./config.js";
import { emitChatMessage, emitClaudeStream, emitPhaseRunning, emitPhaseIdle } from "./ipc.js";
import { log } from "./logger.js";
import { templatePath } from "./phase-registry.js";
import { substitute } from "./template-engine.js";
import { escalatedModelEffort } from "./escalation.js";
import { isExcludedScopePath } from "./git.js";
import { DEPENDENCY_MANIFEST_FILES } from "./gate-overlay/select.js";
import { getActiveOverlay } from "./gate-overlay/compile.js";
import { readApprovedSpec } from "./phase-artifacts.js";
import { detectStack } from "./intent-router/handlers/command.js";
import { impactContextForAgent, workPacketForAgent } from "./phase-3.js";
import { looksLikeTestFile, parseAcIds } from "./phase-8.js";
import { buildReverseImportGraph, getAffected, type DependencyGraph } from "./fix/dep-graph/index.js";
import { ensureProjectRules, offerNewLibraries } from "./project-rules.js";
import { defaultStackForLanguage, type RequestedLanguage, type StackId, type State } from "./types.js";

export const STRUCTURE_PLAN_REL = ".mycl/structure-plan.json";
export const STRUCTURE_PLAN_MAX_FILES = 40;
export const STRUCTURE_PLAN_MAX_REPAIRS = 2;
export const STRUCTURE_PLAN_EVENT = "structure-plan";
export const STRUCTURE_PLAN_NONE_EVENT = "structure-plan-none";
export const STRUCTURE_PLAN_COVERAGE_EVENT = "structure-plan-coverage";
/** Plan mesajında ve olayda gösterilen en çok dosya adı; fazlası sayıyla söylenir. */
const SHOWN_PATHS_MAX = 12;
const DETAIL_MAX = 2000;

export interface StructurePlanFile {
  path: string;
  /** Prompt 279: "delete" = MyCL dosyayı Faz 8 yazımından önce denetimli silme yolundan siler (`planned-deletion.ts`). */
  action: "modify" | "create" | "delete";
  acs: string[];
  purpose: string;
  adds: string[];
  // Prompt 233: iş tanımı alanları — yalnız Faz 8 yerel yazarı seçiliyken ve yalnız test olmayan dosyada (yoksa alan hiç yok,
  // mühür ve şema bugünkü gibi).
  /** Dosyanın içereceği ya da değiştireceği fonksiyonların tam imzaları. */
  signatures?: string[];
  /** Dosyanın kullandığı öteki proje dosyaları ve onlardan kullandığı imzalar (boş dizi: kullanmıyor). */
  uses?: StructurePlanUse[];
  /** Dosyanın uyacağı proje kuralları. */
  rules?: string[];
}
export interface StructurePlanUse {
  path: string;
  signatures: string[];
}
export interface StructurePlanDependency {
  name: string;
  purpose: string;
}
export interface StructurePlan {
  files: StructurePlanFile[];
  dependencies: StructurePlanDependency[];
}
/** `.mycl/structure-plan.json` biçimi. */
export interface SealedStructurePlan extends StructurePlan {
  version: 1;
  iteration_started_at: number;
  spec_hash: string;
  hash: string;
}

export type StructurePlanValidation = { ok: true; plan: StructurePlan } | { ok: false; errors: string[] };

// ───────────── Doğrulama (saf) ─────────────

const FORBIDDEN_ROOTS = new Set([".mycl", "devs", ".git"]);

/** SAF: yol kuralı ihlali (İngilizce) ya da null. */
export function planPathError(p: string): string | null {
  if (p.trim() !== p || p === "") return "path must be a non-empty string without surrounding spaces";
  if (p.includes("\\")) return "path must use '/' as separator";
  if (p.startsWith("/") || /^[A-Za-z]:/.test(p)) return "path must be relative to the project root";
  const segs = p.split("/");
  if (segs.some((s) => s === "" || s === "." || s === "..")) return "path must not contain empty, '.' or '..' segments";
  if (FORBIDDEN_ROOTS.has(segs[0]!)) return `path must not be under ${segs[0]}/`;
  if (isExcludedScopePath(p)) return "path is outside the request scope (MyCL, environment or non-source directory)";
  return null;
}

const isStr = (x: unknown): x is string => typeof x === "string";
const nonEmptyStr = (x: unknown): x is string => isStr(x) && x.trim() !== "";

/** SAF: dosyanın eylemi ile diskteki durumunun çelişkileri (İngilizce; geçerli yolda çağrılır). */
function actionErrors(
  action: StructurePlanFile["action"],
  path: string,
  adds: unknown,
  at: string,
  ctx: { onDisk: (rel: string) => boolean; frozen?: ReadonlySet<string> },
): string[] {
  const errors: string[] = [];
  const exists = ctx.onDisk(path);
  // Prompt 279: silinecek dosya diskte olmalı; ad eklemez (MyCL siler, ajan silemez).
  if (action === "delete" && !exists) errors.push(`${at}: action is "delete" but the file does not exist — leave it out of the plan`);
  if (action === "delete" && Array.isArray(adds) && adds.length > 0) errors.push(`${at}: a file with action "delete" can not add names — adds must be empty`);
  if (action === "modify" && !exists) errors.push(`${at}: action is "modify" but the file does not exist — use "create"`);
  if (action === "create" && exists) errors.push(`${at}: action is "create" but the file already exists — use "modify"`);
  // Prompt 239: kaplamanın dondurduğu dosyayı plan değiştiremez (ajanın düzenlemesi reddedilir); çelişki onarım çağrısına gider.
  if (ctx.frozen?.has(path))
    errors.push(`${at}: this file is frozen for this iteration (gate file_immutable) and can not be changed — leave it out of the plan and do the work without changing it`);
  return errors;
}

/**
 * SAF (prompt 281, deneme 300): silinecek dosyayı içe aktaran her dosya planda olmalı (değişir ya da o da silinir). Plan
 * `src/lib/help.js`i sildi ama onu içe aktaran eski test `src/lib/format.test.js` planda yoktu; Faz 5 ajanı onu plan dışında
 * değiştirdi, eski test onayı hiç sorulmadı ve iş akış sonunda KISMİ bitti.
 */
export function deletedImporterErrors(files: readonly StructurePlanFile[], importersOf: (rel: string) => readonly string[]): string[] {
  const inPlan = new Set(files.map((f) => f.path));
  const errors: string[] = [];
  for (const f of files) {
    if (f.action !== "delete") continue;
    for (const imp of importersOf(f.path))
      if (!inPlan.has(imp))
        errors.push(`${f.path} is deleted but ${imp} imports it — add ${imp} to the plan ("modify", or "delete" if it only serves the deleted file)`);
  }
  return errors;
}

/**
 * SAF: planın kesin kuralları. Hatalar İngilizce (onarım çağrısına aynen gider). `adds` ve `dependencies` verilmemişse boş
 * sayılır; verilmiş ama biçimi bozuksa hata.
 */
export function validateStructurePlan(
  raw: unknown,
  ctx: {
    acIds: readonly string[];
    onDisk: (rel: string) => boolean;
    /** Prompt 233: verilirse (yerel yazar seçili) test olmayan dosyanın iş tanımı alanları zorunlu; `diskText` kullanılan dosyanın içeriği. */
    job?: { diskText: (rel: string) => string | null };
    /** Prompt 239: bu yinelemenin kapılarının dondurduğu dosyalar (`file_immutable`); plan onları değiştiremez. */
    frozen?: ReadonlySet<string>;
    /** Prompt 281: silinecek dosyayı doğrudan içe aktaran proje dosyaları (grafik kurulamadıysa boş: denetim koşmaz). */
    importersOf?: (rel: string) => readonly string[];
  },
): StructurePlanValidation {
  const errors: string[] = [];
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!obj) return { ok: false, errors: ["the structure_plan block must be a JSON object"] };
  const rawFiles = obj.files;
  if (!Array.isArray(rawFiles)) return { ok: false, errors: ["files must be an array"] };
  // (a) dosya sayısı
  if (rawFiles.length === 0) errors.push("files must list at least one file");
  if (rawFiles.length > STRUCTURE_PLAN_MAX_FILES) errors.push(`files lists ${rawFiles.length} files; at most ${STRUCTURE_PLAN_MAX_FILES} are allowed`);
  const known = new Set(ctx.acIds);
  const seen = new Set<string>();
  const files: StructurePlanFile[] = [];
  rawFiles.forEach((rf, i) => {
    const where = `files[${i}]`;
    if (!rf || typeof rf !== "object") {
      errors.push(`${where} must be an object`);
      return;
    }
    const f = rf as Record<string, unknown>;
    const path = f.path;
    if (!isStr(path)) {
      errors.push(`${where}.path must be a string`);
      return;
    }
    const at = `${where} (${path})`;
    // (b) yol kuralları
    const pe = planPathError(path);
    if (pe) errors.push(`${at}: ${pe}`);
    // (c) yineleme
    if (seen.has(path)) errors.push(`${at}: duplicate path`);
    seen.add(path);
    // (d) eylem ve disk
    const action = f.action;
    if (action !== "modify" && action !== "create" && action !== "delete") errors.push(`${at}: action must be "modify", "create" or "delete"`);
    else if (!pe) errors.push(...actionErrors(action, path, f.adds, at, ctx));
    // (e) ölçüt adları
    const acs = f.acs;
    if (!Array.isArray(acs) || acs.length === 0 || !acs.every(isStr)) errors.push(`${at}: acs must be a non-empty array of acceptance criterion ids`);
    else for (const a of acs) if (!known.has(a)) errors.push(`${at}: unknown acceptance criterion id ${a}`);
    // (g) amaç ve eklenen adlar
    const purpose = f.purpose;
    if (!nonEmptyStr(purpose)) errors.push(`${at}: purpose must be a non-empty string`);
    const adds = f.adds === undefined ? [] : f.adds;
    if (!Array.isArray(adds) || !adds.every(nonEmptyStr)) errors.push(`${at}: adds must be an array of non-empty names`);
    files.push({
      path,
      action: action === "create" || action === "delete" ? action : "modify",
      acs: Array.isArray(acs) ? acs.filter(isStr) : [],
      purpose: isStr(purpose) ? purpose.trim() : "",
      adds: Array.isArray(adds) ? adds.filter(nonEmptyStr).map((s) => s.trim()) : [],
      ...(ctx.job && action !== "delete" && needsJobFields(path) ? jobFields(f, at, errors) : {}),
    });
  });
  if (ctx.job) errors.push(...usesErrors(files, ctx.job.diskText));
  if (ctx.importersOf) errors.push(...deletedImporterErrors(files, ctx.importersOf));
  // (e) her ölçüt en az bir dosyada; (f) her ölçüt en az bir test dosyasında
  for (const id of ctx.acIds) {
    const items = files.filter((f) => f.acs.includes(id));
    if (items.length === 0) errors.push(`acceptance criterion ${id} is not tied to any file`);
    else if (!items.some((f) => looksLikeTestFile(f.path) && f.action !== "delete")) errors.push(`acceptance criterion ${id} is not tied to any test file`);
  }
  // (g) bağımlılıklar
  const rawDeps = obj.dependencies === undefined ? [] : obj.dependencies;
  const dependencies: StructurePlanDependency[] = [];
  if (!Array.isArray(rawDeps)) errors.push("dependencies must be an array");
  else
    rawDeps.forEach((d, i) => {
      const dd = d && typeof d === "object" ? (d as Record<string, unknown>) : {};
      const name = dd.name;
      const why = dd.purpose;
      if (!nonEmptyStr(name) || !nonEmptyStr(why)) errors.push(`dependencies[${i}] must have a non-empty name and purpose`);
      else dependencies.push({ name: name.trim(), purpose: why.trim() });
    });
  return errors.length > 0 ? { ok: false, errors } : { ok: true, plan: { files, dependencies } };
}

const nonEmptyStrs = (x: unknown): x is string[] => Array.isArray(x) && x.length > 0 && x.every(nonEmptyStr);
const trimmed = (xs: unknown): string[] => (Array.isArray(xs) ? xs.filter(nonEmptyStr).map((s) => s.trim()) : []);

/** SAF (prompt 233): test olmayan dosyanın iş tanımı alanları; biçim hatası `errors`'a (İngilizce, onarım çağrısına gider). */
function jobFields(f: Record<string, unknown>, at: string, errors: string[]): Pick<StructurePlanFile, "signatures" | "uses" | "rules"> {
  if (!nonEmptyStrs(f.signatures)) errors.push(`${at}: signatures must be a non-empty array of the full signatures this file will contain`);
  const uses = f.uses;
  const usesOk =
    Array.isArray(uses) &&
    uses.every((u) => u && typeof u === "object" && isStr((u as Record<string, unknown>).path) && nonEmptyStrs((u as Record<string, unknown>).signatures));
  if (!usesOk)
    errors.push(`${at}: uses must be an array of {"path":"...","signatures":["..."]} entries (an empty array when the file uses no other project file)`);
  if (!nonEmptyStrs(f.rules)) errors.push(`${at}: rules must be a non-empty array of the project rules this file follows`);
  return {
    signatures: trimmed(f.signatures),
    uses: usesOk ? (uses as Array<Record<string, unknown>>).map((u) => ({ path: (u.path as string).trim(), signatures: trimmed(u.signatures) })) : [],
    rules: trimmed(f.rules),
  };
}

/** SAF: imzaları metin olarak, boşlukları yok sayarak karşılaştırmak için (dil bağımsız; ayrıştırma yok). */
const squash = (s: string) => s.replace(/\s+/g, "");

/**
 * SAF (prompt 233): `uses` kayıtlarının kesin denetimi. Yol başka bir dosya olmalı, diskte ya da planda olmalı. İmza: dosya
 * diskteyse içeriğinde geçmeli, plandaysa o dosyanın kendi `signatures` listesinde olmalı (değişecek dosyada ikisinden biri
 * yeter). Karşılaştırma boşluk yok sayılarak düz metindir.
 */
function usesErrors(files: readonly StructurePlanFile[], diskText: (rel: string) => string | null): string[] {
  const errors: string[] = [];
  const byPath = new Map(files.map((f) => [f.path, f] as const));
  const disk = new Map<string, string | null>();
  const squashedDisk = (p: string): string | null => {
    const hit = disk.get(p);
    if (hit !== undefined) return hit;
    const t = diskText(p);
    const v = t === null ? null : squash(t);
    disk.set(p, v);
    return v;
  };
  for (const f of files) {
    for (const u of f.uses ?? []) {
      const at = `${f.path} uses ${u.path}`;
      if (u.path === f.path) {
        errors.push(`${at}: uses must list other files, not the file itself`);
        continue;
      }
      const pe = planPathError(u.path);
      if (pe) {
        errors.push(`${at}: ${pe}`);
        continue;
      }
      const planned = byPath.get(u.path);
      const text = squashedDisk(u.path);
      if (!planned && text === null) {
        errors.push(`${at}: that file is neither in the project nor in this plan`);
        continue;
      }
      const plannedSigs = new Set((planned?.signatures ?? []).map(squash));
      for (const sig of u.signatures) {
        const sq = squash(sig);
        if (plannedSigs.has(sq) || (text !== null && text.includes(sq))) continue;
        errors.push(
          !planned
            ? `${at}: signature "${sig}" does not appear in that file — copy it exactly as it is written there`
            : text === null
              ? `${at}: signature "${sig}" is not one of that file's signatures in this plan — use the same string`
              : `${at}: signature "${sig}" is neither in that file on disk nor among its signatures in this plan`,
        );
      }
    }
  }
  return errors;
}

// ───────────── Onarım döngüsü (çağrı dışarıdan verilir) ─────────────

export type StructurePlanCall = (userMessage: string) => Promise<{ ok: boolean; text: string; error?: string }>;
export type StructurePlanOutcome =
  | { kind: "ok"; plan: StructurePlan; repairs: number }
  | { kind: "none"; reason: string; repairs: number };

export const STRUCTURE_PLAN_FIRST_MESSAGE = "Read the project and emit the structure_plan JSON block now.";

/** SAF: onarım çağrısının iletisi (önceki blok + hata listesi). */
export function structurePlanRepairMessage(previous: Record<string, unknown>, errors: readonly string[]): string {
  return (
    "Your previous structure_plan block was rejected by MyCL's validation.\n\nPrevious block:\n```json\n" +
    `${JSON.stringify(previous)}\n\`\`\`\n\nErrors:\n${errors.map((e) => `- ${e}`).join("\n")}\n\n` +
    "Check the project with your tools where needed, then write only the corrected structure_plan JSON block."
  );
}

/**
 * Plan çağrısı + en çok `max` onarım çağrısı. Çağrı düşerse ya da blok yoksa onarım denenmez (plan yok). İptal geldiyse yeni
 * çağrı başlatılmaz (ilk çağrı dahil) ve süren çağrının sonucu kullanılmaz.
 */
export async function obtainStructurePlan(p: {
  call: StructurePlanCall;
  validate: (raw: unknown) => StructurePlanValidation;
  aborted?: () => boolean;
  max?: number;
}): Promise<StructurePlanOutcome> {
  const max = p.max ?? STRUCTURE_PLAN_MAX_REPAIRS;
  let message = STRUCTURE_PLAN_FIRST_MESSAGE;
  for (let repairs = 0; ; repairs++) {
    if (p.aborted?.()) return { kind: "none", reason: "durduruldu", repairs };
    const res = await p.call(message);
    // Süren çağrı sırasında durdurulduysa sonucu kullanılmaz (geçerli blok da olsa): plan çıkmaz.
    if (p.aborted?.()) return { kind: "none", reason: "durduruldu", repairs };
    if (!res.ok) return { kind: "none", reason: `plan çağrısı düştü: ${(res.error ?? "bilinmeyen hata").slice(0, 200)}`, repairs };
    const block = extractKindBlock(res.text, ["structure_plan"]);
    if (!block) return { kind: "none", reason: "plan bloğu yok (structure_plan JSON bloğu bulunamadı)", repairs };
    const v = p.validate(block);
    if (v.ok) return { kind: "ok", plan: v.plan, repairs };
    if (repairs >= max) return { kind: "none", reason: `plan geçersiz: ${v.errors[0]}`, repairs };
    message = structurePlanRepairMessage(block, v.errors);
  }
}

// ───────────── Mühür ─────────────

/** SAF: anahtarları sıralı JSON (diziler sırasıyla). */
function stableJson(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(stableJson).join(",")}]`;
  if (x && typeof x === "object") {
    const o = x as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(x);
}

/** SAF: planın mührü — `files` ve `dependencies`'in sıralı JSON'unun sha256'sı. */
export function structurePlanHash(plan: StructurePlan): string {
  return createHash("sha256").update(stableJson({ files: plan.files, dependencies: plan.dependencies }), "utf-8").digest("hex");
}

/** I/O: planı mühürleyip yazar; durumun `structure_plan` alanı için özeti döner. */
export async function sealStructurePlan(
  root: string,
  iterationStartedAt: number,
  specHash: string,
  plan: StructurePlan,
): Promise<NonNullable<State["structure_plan"]>> {
  const hash = structurePlanHash(plan);
  const sealed: SealedStructurePlan = { version: 1, iteration_started_at: iterationStartedAt, spec_hash: specHash, ...plan, hash };
  await fs.mkdir(join(root, ".mycl"), { recursive: true });
  await fs.writeFile(join(root, STRUCTURE_PLAN_REL), `${JSON.stringify(sealed, null, 2)}\n`, "utf-8");
  return { iteration_started_at: iterationStartedAt, spec_hash: specHash, hash };
}

const sealNotes = new Set<string>();
const SEAL_MISMATCH_DETAIL = 'reason="mühür tutmuyor"';

/**
 * Tek okuyucu: bu yinelemenin ve onaylı spec'in mühürlü planı ya da null. Özet yoksa, yineleme ya da `spec_hash` tutmuyorsa
 * null (sessiz: plan bu isteğin değil). Özet tutuyor ama mühür tutmuyorsa (dosya elle değişmiş, yok ya da okunamıyor)
 * null + yineleme başına bir kez görünür not.
 */
export async function sealedStructurePlan(
  state: Pick<State, "project_root" | "iteration_started_at" | "spec_hash" | "structure_plan">,
): Promise<SealedStructurePlan | null> {
  const s = state.structure_plan;
  if (!s || state.iteration_started_at === undefined || s.iteration_started_at !== state.iteration_started_at) return null;
  if (!state.spec_hash || s.spec_hash !== state.spec_hash) return null;
  // Prompt 182: özet varken dosyanın olmaması ya da okunamaması da "mühür tutmuyor" sayılır (görünür not; eskiden sessizdi).
  const text = await fs.readFile(join(state.project_root, STRUCTURE_PLAN_REL), "utf-8").catch(() => null);
  let parsed: SealedStructurePlan | null = null;
  try {
    parsed = text === null ? null : (JSON.parse(text) as SealedStructurePlan);
  } catch {
    parsed = null;
  }
  const intact =
    parsed !== null &&
    parsed.version === 1 &&
    parsed.iteration_started_at === s.iteration_started_at &&
    parsed.spec_hash === s.spec_hash &&
    Array.isArray(parsed.files) &&
    Array.isArray(parsed.dependencies) &&
    parsed.hash === s.hash &&
    structurePlanHash(parsed) === s.hash;
  if (intact) return parsed;
  const key = `${state.project_root}|${s.iteration_started_at}`;
  if (sealNotes.has(key)) return null;
  sealNotes.add(key);
  // Yineleme başına bir kez — süreç yeniden başlasa da (denetim kaydında bu yinelemenin notu varsa yeniden yazılmaz).
  const noted = await readAuditLog(state.project_root)
    .then((evs) => evs.some((e) => e.event === STRUCTURE_PLAN_NONE_EVENT && e.detail === SEAL_MISMATCH_DETAIL && (e.ts ?? 0) >= s.iteration_started_at))
    .catch(() => false);
  if (!noted) {
    emitChatMessage("system", "⚠️ Yapı planı dosyası mühürden sonra değişmiş — plan kullanılmıyor, ajan iş paketiyle sürüyor.");
    await appendAudit(state.project_root, {
      ts: Date.now(),
      phase: 4,
      event: STRUCTURE_PLAN_NONE_EVENT,
      caller: "mycl-orchestrator",
      detail: SEAL_MISMATCH_DETAIL,
    }).catch((e) => log.warn("structure-plan", "mühür notu yazılamadı", e));
  }
  return null;
}

// ───────────── Ajan bölümü ─────────────

const agentList = (xs: string[] | null) => (xs === null ? "could not be computed (dependency graph unavailable)" : xs.join(", ") || "none");

/** Faz 5'in plandaki payı: kendi yazacağı dosyalar ve Faz 8'e bırakılanlar (planın sırasıyla). */
export interface Phase5Share {
  own: StructurePlanFile[];
  later: StructurePlanFile[];
}

/**
 * SAF (prompt 182): Faz 5'in payı — test dosyası olmayan ve Faz 5'in kendi yazma denetiminin (`writable`) izin verdiği plan
 * dosyaları `own`; geri kalanı (test dosyaları, Faz 5'in yazamayacağı yollar) `later`. Test yazımı Faz 8'in işidir.
 */
export function phase5Share(plan: StructurePlan, writable: (rel: string) => boolean): Phase5Share {
  const own: StructurePlanFile[] = [];
  const later: StructurePlanFile[] = [];
  // Prompt 279: silinecek dosya Faz 5'in payı değildir (MyCL onu Faz 8 yazımından önce siler).
  for (const f of plan.files) (f.action !== "delete" && !looksLikeTestFile(f.path) && writable(f.path) ? own : later).push(f);
  return { own, later };
}

/** Prompt 239: bu yinelemenin kapılarının dondurduğu dosyalar (`file_immutable`); prompt 279: silme yolu da aynı kümeyi okur. */
export function frozenFilesOfIteration(): Set<string> {
  return new Set((getActiveOverlay()?.selections ?? []).filter((x) => x.gate_id === "file_immutable").map((x) => x.params.path ?? ""));
}

/**
 * Prompt 281 (deneme 300): Faz 5 ajanı planın sildiği modülü içe aktaran eski testi "düzeltti"; test değişikliği Faz 8'in işidir
 * (eski test ölçüsü ve onay yolu orada). MyCL Faz 5 sonunda böyle bir değişikliği geri alır; bu satır önceden söyler.
 */
export const PHASE5_OLD_TEST_RULE =
  "Test files that existed before this request belong to Phase 8 as well, listed or not: do not change them now, even when one " +
  "imports a file MyCL deletes. MyCL puts back any change Phase 5 makes to them.\n";

/** Prompt 279: Faz 5'in "Faz 8'e bırakılan" listesinde silinecek dosyanın etiketi. */
export const DELETE_TAG = " (MyCL deletes this file before Phase 8 — remove its imports and uses in the files you modify)";

/**
 * SAF (prompt 279): Faz 8 ilk iletisinde silinecek dosyalar bölümü; silme yoksa boş (metin bugünkü hâliyle bayt bayt aynı).
 * Ajan dosya silemez (kabukta `rm` kapalı); MyCL bu dosyaları ajan başlamadan önce yedekli siler.
 */
export function plannedDeletionLines(files: readonly StructurePlanFile[]): string {
  const del = files.filter((f) => f.action === "delete");
  if (del.length === 0) return "";
  return (
    "Files MyCL deletes before you start (they are already gone when you begin; you can not delete files yourself — remove " +
    "every import and use of them):\n" +
    del.map((f) => `- ${f.path} [${f.acs.join(", ")}] — ${f.purpose}`).join("\n") +
    "\n"
  );
}

/**
 * SAF: Faz 5 / Faz 8 ilk iletisine giden plan bölümü (İngilizce). Etki analizinin eski test ve dolaylı birim satırları bu
 * yinelemenin etki analizi varsa korunur. `share` (Faz 5) verilirse listeler yalnız Faz 5'in payını taşır ve Faz 8'e bırakılan
 * dosyalar ayrı blokta yazılır; bırakılan yoksa metin payın verilmediği hâlle bayt bayt aynıdır.
 */
export function structurePlanForAgent(
  plan: StructurePlan,
  state: Pick<State, "phase3_impact" | "iteration_started_at">,
  share?: Phase5Share,
): string {
  const files = share ? share.own : plan.files;
  const modify = files.filter((f) => f.action === "modify");
  const create = files.filter((f) => f.action === "create");
  const acs = (f: StructurePlanFile) => f.acs.join(", ");
  const imp = state.phase3_impact;
  const impactLines =
    imp && imp.iteration_started_at === state.iteration_started_at && imp.map === "ok"
      ? `Old tests covering them (importers and E2E tests): ${agentList(imp.old_tests)}\nIndirectly affected units (names only): ${agentList(imp.indirect_units)}\n`
      : "";
  return (
    "\n\n## Structure plan (sealed by MyCL after spec approval)\n" +
    "Files to modify:\n" +
    (modify.map((f) => `- ${f.path} [${acs(f)}] — ${f.purpose}`).join("\n") || "- none") +
    "\nFiles to create:\n" +
    (create.map((f) => `- ${f.path} [${acs(f)}] — ${f.purpose}${f.adds.length ? ` (adds: ${f.adds.join(", ")})` : ""}`).join("\n") || "- none") +
    "\nNew dependencies: " +
    (plan.dependencies.map((d) => `${d.name} (${d.purpose})`).join(", ") || "none") +
    "\n" +
    plannedDeletionLines(share ? [] : files) +
    (share && share.later.length > 0
      ? "Planned for Phase 8 (tests and backend — do NOT write or change these files now):\n" +
        share.later.map((f) => `- ${f.path}${f.action === "delete" ? DELETE_TAG : ""} [${acs(f)}] — ${f.purpose}`).join("\n") +
        "\n" +
        PHASE5_OLD_TEST_RULE
      : "") +
    impactLines +
    "Read the files to modify first. Open other project files only to understand what these files import. Follow the plan. " +
    "If the plan is wrong, do what the spec requires and report each deviation in your final report as " +
    "`STRUCTURE DEVIATION: <path> — <why>`.\n"
  );
}

/**
 * Faz 5 ve Faz 8'in tek dosya listesi bölümü: mühürlü plan varsa plan bölümü, yoksa bugünkü iş paketi bölümü (birebir).
 * `opts.phase5Writable` (Faz 5'in yazma denetimi) verilirse plan bölümü Faz 5'in payını taşır (prompt 182); Faz 8 vermez ve
 * planın tamamını alır. Çağıran düzeltme / rötuş kipinde çağırmaz.
 */
export async function agentFileListSection(
  state: Pick<State, "project_root" | "iteration_started_at" | "spec_hash" | "structure_plan" | "phase3_impact">,
  opts: { phase5Writable?: (rel: string) => boolean } = {},
): Promise<string> {
  const plan = await sealedStructurePlan(state).catch(() => null);
  if (!plan) return workPacketForAgent(state);
  return structurePlanForAgent(plan, state, opts.phase5Writable ? phase5Share(plan, opts.phase5Writable) : undefined);
}

// ───────────── Faz 8 dilimleri (saf, prompt 246) ─────────────

/** Prompt 246: Faz 8'in bir dilimi — sıra (1'den), ölçütleri ve planın o dilime düşen dosyaları (planın sırasıyla). */
export interface Phase8Slice {
  index: number;
  acs: string[];
  files: StructurePlanFile[];
}

/**
 * SAF (prompt 246, Ümit 2026-12-14 "evet hocanın dediği gibi yap."): mühürlü planı kabul ölçütü başına dilimlere böler. Ölçüt
 * sırası spec'in sırasıdır (`acOrder`); planda geçip spec listesinde olmayan ölçüt ilk geçtiği yerde sona eklenir. Her dosya
 * bağlı olduğu ölçütlerden sırada İLK gelenin dilimine girer (bir dosya bir dilimde). Kendi dosyası kalmayan ölçüt (bütün
 * dosyaları önceki dilimlere girmiş) dosyalarından birini taşıyan en erken dilime eklenir; hiçbir plan dosyasına bağlı olmayan
 * spec ölçütü son dilime eklenir (sessiz düşmez). Dosyasız dilim yoktur; sıra numaraları 1'den ardışık.
 */
export function phase8Slices(plan: StructurePlan, acOrder: readonly string[]): Phase8Slice[] {
  const order: string[] = [];
  for (const a of acOrder) if (!order.includes(a)) order.push(a);
  for (const f of plan.files) for (const a of f.acs) if (!order.includes(a)) order.push(a);
  const buckets = order.map((a) => ({ acs: [a], files: [] as StructurePlanFile[] }));
  for (const f of plan.files) {
    const first = order.findIndex((a) => f.acs.includes(a));
    if (first >= 0) buckets[first]!.files.push(f);
  }
  const orphans: string[] = [];
  buckets.forEach((b, i) => {
    if (b.files.length > 0) return;
    const ac = order[i]!;
    const host = buckets.find((x) => x.files.some((f) => f.acs.includes(ac)));
    if (host) host.acs.push(ac);
    else orphans.push(ac);
  });
  const slices = buckets.filter((b) => b.files.length > 0).map((b, i) => ({ index: i + 1, acs: b.acs, files: b.files }));
  if (slices.length > 0 && orphans.length > 0) slices[slices.length - 1]!.acs.push(...orphans);
  return slices;
}

// ───────────── İş tanımı (saf, prompt 233) ─────────────

/** İş tanımının sabit başlıkları, sırasıyla (Ümit'in sözleri). Hangi uzak model planı yazarsa yazsın aynı kalıp. */
export const JOB_DEFINITION_HEADINGS = [
  "Dosyanın amacı",
  "Yazılacak fonksiyonların imzaları",
  "Kullandığı öteki dosyaların fonksiyon imzaları",
  "Uyulacak proje kuralları",
  "Geçmesi gereken testler",
] as const;

/**
 * SAF: dosyanın "geçmesi gereken testleri" — planın, dosyayla en az bir kabul ölçütünü paylaşan test dosyaları (planın
 * sırasıyla). Uzak model bu başlığı yazmaz; MyCL türetir. Her ölçüt en az bir test dosyasında olduğundan (kural f) ve her dosya
 * en az bir ölçüte bağlı olduğundan (kural e) geçerli planda liste hiç boş kalmaz.
 */
export function testsForFile(plan: StructurePlan, file: StructurePlanFile): StructurePlanFile[] {
  return plan.files.filter((t) => t.action !== "delete" && t.path !== file.path && looksLikeTestFile(t.path) && t.acs.some((a) => file.acs.includes(a)));
}

/** SAF: içeriği kapatan çit (içerikteki en uzun ters tırnak dizisinden uzun). */
function fenceFor(body: string): string {
  const longest = Math.max(2, ...(body.match(/`+/g) ?? []).map((m) => m.length));
  return "`".repeat(longest + 1);
}

/**
 * SAF: bir dosyanın iş tanımı — her zaman aynı beş başlık, aynı sıra. `testText` verilirse test dosyalarının içeriği
 * "Geçmesi gereken testler" başlığının altına eklenir (null dönerse yalnız yolu).
 */
export function jobDefinitionText(plan: StructurePlan, file: StructurePlanFile, testText?: (path: string) => string | null): string {
  const [purpose, sigs, uses, rules, tests] = JOB_DEFINITION_HEADINGS;
  const list = (xs: readonly string[] | undefined) => (xs ?? []).map((x) => `- ${x}`).join("\n");
  const used = file.uses ?? [];
  const testLines = testsForFile(plan, file).map((t) => {
    const body = testText?.(t.path) ?? null;
    if (body === null) return `- ${t.path} [${t.acs.join(", ")}]`;
    const fence = fenceFor(body);
    return `- ${t.path} [${t.acs.join(", ")}]\n${fence}\n${body.replace(/\n$/, "")}\n${fence}`;
  });
  return (
    `# İş tanımı: ${file.path} (${file.action === "create" ? "yeni dosya" : "var olan dosya değişecek"})\n\n` +
    `## ${purpose}\n${file.purpose}\nKabul ölçütleri: ${file.acs.join(", ")}\n\n` +
    `## ${sigs}\n${list(file.signatures)}\n\n` +
    `## ${uses}\n${used.length > 0 ? used.map((u) => `${u.path}:\n${list(u.signatures)}`).join("\n") : "Yok (dosya projenin başka dosyasını kullanmıyor)."}\n\n` +
    `## ${rules}\n${list(file.rules)}\n\n` +
    `## ${tests}\n${testLines.join("\n")}\n`
  );
}

/** SAF: planın yerel yazarın yazacağı her dosyası iş tanımı alanlarını taşıyor mu (yerel yazar seçiliyken mühürlenmiş plan). */
export function planHasJobFields(plan: StructurePlan): boolean {
  return plan.files.every((f) => f.action === "delete" || !needsJobFields(f.path) || (Array.isArray(f.signatures) && Array.isArray(f.uses) && Array.isArray(f.rules)));
}

/** SAF (prompt 236): bağımlılık bildirim dosyası mı (var olan liste `DEPENDENCY_MANIFEST_FILES`; iskele, uzak ajan yazar). */
export function isDependencyManifest(path: string): boolean {
  return DEPENDENCY_MANIFEST_FILES.includes(basename(path));
}

/** SAF (prompt 236): yerel yazarın yazacağı dosya mı, yani iş tanımı alanı gerekir mi: test dosyası ve bağımlılık bildirimi değil. */
export function needsJobFields(path: string): boolean {
  return !looksLikeTestFile(path) && !isDependencyManifest(path);
}

// ───────────── Olaylar ve iletiler (saf) ─────────────

function pathsWithMore(paths: readonly string[], max: number): string {
  const shown = paths.slice(0, max);
  const more = paths.length - shown.length;
  return shown.join(", ") + (more > 0 ? ` (+${more} dosya daha)` : "");
}

/** SAF: `structure-plan` olayının ayrıntısı. */
export function structurePlanEventDetail(plan: StructurePlan, repairs: number, ms: number): string {
  const n = (a: StructurePlanFile["action"]) => plan.files.filter((f) => f.action === a).length;
  const tests = plan.files.filter((f) => looksLikeTestFile(f.path)).length;
  const acs = new Set(plan.files.flatMap((f) => f.acs)).size;
  return (
    `modify=${n("modify")} create=${n("create")} ${n("delete") > 0 ? `delete=${n("delete")} ` : ""}tests=${tests} deps=${plan.dependencies.length} acs=${acs} repairs=${repairs} ms=${ms} | ` +
    plan.files.map((f) => f.path).join(", ")
  ).slice(0, DETAIL_MAX);
}

/** SAF: plan bitince sohbete giden tek ileti. */
export function structurePlanChatLine(plan: StructurePlan): string {
  const modify = plan.files.filter((f) => f.action === "modify").length;
  const create = plan.files.filter((f) => f.action === "create").length;
  const del = plan.files.length - modify - create;
  return (
    `🧱 Yapı planı: ${modify} dosya değişecek, ${create} yeni dosya${del > 0 ? `, ${del} dosya silinecek` : ""}, ${plan.dependencies.length} yeni paket.` +
    `\n${pathsWithMore(plan.files.map((f) => f.path), SHOWN_PATHS_MAX)}`
  );
}

// ───────────── Ölçüm (saf) ─────────────

export interface StructurePlanCoverage {
  modify_changed: number;
  modify_planned: number;
  create_created: number;
  create_planned: number;
  /** Prompt 279: silinmiş (`D`) planlı silme sayısı ve planlı silme sayısı. */
  delete_done: number;
  delete_planned: number;
  outside: string[];
  unplanned: string[];
  untouched: string[];
  missing: string[];
  deps_planned: number;
  manifest_changed: boolean;
}

/**
 * SAF: istek sonunda plana uyum. `changes` istek tabanına göre değişen dosyalar; `finalContent` planda `adds` taşıyan
 * dosyaların son içeriği (yoksa null → adların hepsi eksik sayılır). MyCL/ortam ve kaynak olmayan dizinler dışarıda
 * ve plansız sayımına girmez.
 */
export function structurePlanCoverage(
  plan: StructurePlan,
  changes: ReadonlyArray<{ path: string; status: "A" | "M" | "D" }>,
  finalContent: (path: string) => string | null,
): StructurePlanCoverage {
  const byPath = new Map(changes.map((c) => [c.path, c.status] as const));
  const modify = plan.files.filter((f) => f.action === "modify");
  const create = plan.files.filter((f) => f.action === "create");
  const del = plan.files.filter((f) => f.action === "delete");
  const deleteDone = (f: StructurePlanFile) => byPath.get(f.path) === "D";
  // Planlı silme "plan dışı var olan dosya değişikliği" sayılmaz.
  const plannedModify = new Set([...modify, ...del].map((f) => f.path));
  const planned = new Set(plan.files.map((f) => f.path));
  const counted = changes.filter((c) => !isExcludedScopePath(c.path));
  const modifyDone = (f: StructurePlanFile) => byPath.has(f.path);
  const createDone = (f: StructurePlanFile) => byPath.get(f.path) === "A";
  const missing: string[] = [];
  for (const f of plan.files) {
    if (f.adds.length === 0) continue;
    const text = finalContent(f.path);
    for (const name of f.adds) if (text === null || !text.includes(name)) missing.push(`${f.path}:${name}`);
  }
  return {
    modify_changed: modify.filter(modifyDone).length,
    modify_planned: modify.length,
    create_created: create.filter(createDone).length,
    create_planned: create.length,
    delete_done: del.filter(deleteDone).length,
    delete_planned: del.length,
    outside: counted.filter((c) => c.status !== "A" && !plannedModify.has(c.path)).map((c) => c.path).sort(),
    unplanned: counted.filter((c) => c.status === "A" && !planned.has(c.path)).map((c) => c.path).sort(),
    untouched: [...modify.filter((f) => !modifyDone(f)), ...create.filter((f) => !createDone(f)), ...del.filter((f) => !deleteDone(f))]
      .map((f) => f.path)
      .sort(),
    missing,
    deps_planned: plan.dependencies.length,
    manifest_changed: counted.some((c) => DEPENDENCY_MANIFEST_FILES.includes(basename(c.path))),
  };
}

/** SAF: `structure-plan-coverage` olayının ayrıntısı. */
export function structurePlanCoverageDetail(c: StructurePlanCoverage): string {
  return (
    `modify=${c.modify_changed}/${c.modify_planned} create=${c.create_created}/${c.create_planned} ` +
    (c.delete_planned > 0 ? `delete=${c.delete_done}/${c.delete_planned} ` : "") +
    `outside_existing=${c.outside.length} ` +
    `unplanned_new=${c.unplanned.length} untouched=${c.untouched.length} missing_names=${c.missing.length} deps_planned=${c.deps_planned} ` +
    `manifest_changed=${c.manifest_changed ? "evet" : "hayır"} | outside: ${c.outside.join(", ")} | unplanned: ${c.unplanned.join(", ")} | ` +
    `untouched: ${c.untouched.join(", ")} | missing: ${c.missing.join(" ")}`
  ).slice(0, DETAIL_MAX);
}

/**
 * I/O: istek sonundaki uyum olayının ayrıntısı ya da null (mühürlü plan yok → çağıran bugünkü iş paketi ölçümüne düşer).
 * Fark ölçülemediyse (`changes` yok) ayrıntı nedeni söyler.
 */
export async function structurePlanCoverageEventDetail(
  state: Pick<State, "project_root" | "iteration_started_at" | "spec_hash" | "structure_plan">,
  measured: { changes?: ReadonlyArray<{ path: string; status: "A" | "M" | "D" }>; reason?: string } | null,
): Promise<string | null> {
  const plan = await sealedStructurePlan(state).catch(() => null);
  if (!plan) return null;
  if (!measured?.changes) return `unmeasured | ${measured?.reason ?? "fark ölçülemedi"}`.slice(0, 300);
  const contents = new Map<string, string | null>();
  await Promise.all(
    plan.files
      .filter((f) => f.adds.length > 0)
      .map(async (f) => contents.set(f.path, await fs.readFile(join(state.project_root, f.path), "utf-8").catch(() => null))),
  );
  return structurePlanCoverageDetail(structurePlanCoverage(plan, measured.changes, (p) => contents.get(p) ?? null));
}

// ───────────── Denetim noktası (Faz 4 → Faz 5) ─────────────

/**
 * SAF: planın çıkarılamama nedeni ya da null (koşulları sağlıyor). `stack` `detectStack` sonucu.
 */
export function structurePlanPrecondition(
  state: Pick<State, "spec_approved" | "spec_hash">,
  config: MyclConfig,
  stack: string,
): string | null {
  if (backendForRole(config, "main") !== "cli") return "API kipi";
  if (stack === "unknown") return "stack bilinmiyor (ilk kurulum ya da tanınmayan proje)";
  if (!state.spec_approved || !state.spec_hash) return "kabul ölçütü adı okunamadı";
  return null;
}

/**
 * SAF (prompt 236): planın kullandığı stack. Boş projede (stack bilinmiyor) yerel yazar seçiliyse istenen dilin varsayılan
 * stack'inin sözleşmesi kullanılır (prompt 100'ün eşlemesi, Faz 8 ilk adımla aynı); dil belirtilmediyse "unknown" kalır ve
 * neden bunu söyler. Yerel yazar seçili değilken ya da stack biliniyorsa bugünkü gibi algılanan stack.
 */
export function structurePlanStack(
  detected: StackId,
  localWriter: boolean,
  requested: RequestedLanguage | undefined,
): { stack: StackId; reason: string | null } {
  if (detected !== "unknown" || !localWriter) return { stack: detected, reason: null };
  const def = defaultStackForLanguage(requested);
  return def === null
    ? { stack: "unknown", reason: "stack bilinmiyor ve istekte dil belirtilmedi (boş projede plan istenen dilin varsayılan stack'iyle çıkar)" }
    : { stack: def, reason: null };
}

async function noteNone(root: string, reason: string): Promise<void> {
  emitChatMessage("system", `ℹ️ Yapı planı çıkarılmadı (${reason}) — ajan bugünkü gibi iş paketiyle sürüyor.`);
  await appendAudit(root, {
    ts: Date.now(),
    phase: 4,
    event: STRUCTURE_PLAN_NONE_EVENT,
    caller: "mycl-orchestrator",
    detail: `reason=${reason}`.slice(0, 300),
  }).catch((e) => log.warn("structure-plan", "plan yok kaydı yazılamadı", e));
}

/** SAF: planı çıkaran çağrıya giden iş paketi bölümü; bu yinelemenin paketi yoksa boş (satır yok). */
export function workPacketForPlanner(state: Pick<State, "phase3_impact" | "iteration_started_at">): string {
  const imp = state.phase3_impact;
  const files = imp && imp.iteration_started_at === state.iteration_started_at ? (imp.work_packet?.files ?? []) : [];
  return files.length === 0
    ? ""
    : `## Existing files the Phase 3 impact analysis says this request touches\n${files.map((f) => `- ${f}`).join("\n")}\n`;
}

type StructurePlanPatch = Pick<State, "structure_plan" | "structure_plan_checked">;

/**
 * I/O: Faz 4 → Faz 5 geçişinde yapı planı. Sessizce geçer (null): rötuş kipi (`pending_ui_tweak`), adım bu yineleme ve onaylı
 * spec için zaten koştu (rötuş, yeniden deneme ve sürdürme girişleri Faz 4'ten Faz 5'e yeniden geçer), ya da mühürlü plan var.
 * Koşullar tutmazsa ya da plan geçerli çıkmazsa `structure-plan-none` + tek sohbet satırı; akış bugünkü gibi sürer. Dönen
 * durum yaması adımın koştuğunu ve varsa mührü taşır (çağıran kaydeder). Soru sorulmaz.
 */
export async function runStructurePlanStep(
  state: State,
  config: MyclConfig,
  deps: {
    aborted?: () => boolean;
    call?: (systemPrompt: string) => StructurePlanCall;
    /** Prompt 233: kurallar dosyasını yazan çağrı (testler için). */
    rulesCall?: (systemPrompt: string) => StructurePlanCall;
  } = {},
): Promise<StructurePlanPatch | null> {
  const root = state.project_root;
  if (state.pending_ui_tweak) return null;
  const checked = { iteration_started_at: state.iteration_started_at ?? 0, spec_hash: state.spec_hash ?? "" };
  const c = state.structure_plan_checked;
  if (c && c.iteration_started_at === checked.iteration_started_at && c.spec_hash === checked.spec_hash) return null;
  if (await sealedStructurePlan(state).catch(() => null)) return null;
  const none = async (reason: string): Promise<StructurePlanPatch> => {
    await noteNone(root, reason);
    return { structure_plan_checked: checked };
  };
  // Prompt 236: boş projede yerel yazar seçiliyse istenen dilin varsayılan stack'i (değilse bugünkü algılanan stack).
  const planStack = structurePlanStack(detectStack(root), isLocalWriterSelected(config), state.requested_language);
  const stack = planStack.stack;
  const pre = planStack.reason ?? structurePlanPrecondition(state, config, stack);
  if (pre) return none(pre);
  const spec = await readApprovedSpec(state).catch(() => null);
  const acIds = spec === null ? [] : [...new Set(parseAcIds(spec))];
  // Prompt 253: istek başlangıcı yokken neden ayrı yazılır (deneme 274'te "kabul ölçütü adı okunamadı" diye yanlış görünüyordu).
  if (state.iteration_started_at === undefined) return none("istek başlangıcı yok");
  if (spec === null || acIds.length === 0) return none("kabul ölçütü adı okunamadı");
  // Prompt 233: Faz 8 yerel yazarı seçiliyse proje kuralları (dosya yoksa bir kez yazılır) ve planda iş tanımı alanları.
  // Kurallar yoksa (yazılamadı, kaydedilmedi) plan bugünkü gibi çıkar; Faz 8 görünür iletiyle uzak yazara düşer.
  const rules = isLocalWriterSelected(config)
    ? await ensureProjectRules(state, config, { spec, stack, aborted: deps.aborted, call: deps.rulesCall })
    : null;
  const tmpl = await fs.readFile(templatePath("structure-plan.md"), "utf-8");
  const systemPrompt = substitute(tmpl, {
    SPEC: spec.trim(),
    AC_IDS: acIds.join(", "),
    WORK_PACKET: workPacketForPlanner(state),
    IMPACT_CONTEXT: impactContextForAgent(state).trimStart(),
    JOB_DEFINITION:
      rules === null ? "" : substitute(await fs.readFile(templatePath("structure-plan-job.md"), "utf-8"), { PROJECT_RULES: rules.trim() }),
  });
  const me = escalatedModelEffort(state, config, "spec");
  const call: StructurePlanCall =
    deps.call?.(systemPrompt) ??
    (async (userMessage: string) => {
      emitClaudeStream({ sub: "init", text: "cli-structure-plan", model: me.modelId, cwd: root });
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
  const onDisk = new Set<string>();
  // Prompt 239: bu yinelemenin kaplamasının dondurduğu dosyalar (etkin kaplama yoksa boş).
  const frozen = frozenFilesOfIteration();
  const usedText = new Map<string, string>();
  // Prompt 281: silinecek dosyaları içe aktaranlar; grafik yalnız plan silme bildirirse ve bir kez kurulur.
  const importers = new Map<string, string[]>();
  let graph: Promise<DependencyGraph | null> | null = null;
  const started = Date.now();
  emitChatMessage("system", "🧱 Yapı planı çıkarılıyor (kod yazılmadan önce değişecek dosyalar)…");
  emitPhaseRunning("🧱 Yapı planı çıkarılıyor…");
  let outcome: StructurePlanOutcome;
  try {
    outcome = await obtainStructurePlan({
      call: async (msg) => {
        const res = await call(msg);
        // Disk durumu her blok için yeniden okunur (doğrulama saf kalsın diye önceden toplanır).
        onDisk.clear();
        const block = res.ok ? extractKindBlock(res.text, ["structure_plan"]) : null;
        const rawFiles = block?.files;
        const paths = Array.isArray(rawFiles)
          ? (rawFiles as unknown[]).map((f) => (f && typeof f === "object" ? (f as { path?: unknown }).path : undefined)).filter(isStr)
          : [];
        await Promise.all(
          paths.map(async (p) => {
            if (planPathError(p)) return;
            if (await fs.stat(join(root, p)).then(() => true, () => false)) onDisk.add(p);
          }),
        );
        importers.clear();
        const dels = Array.isArray(rawFiles)
          ? (rawFiles as unknown[]).filter((f) => (f as { action?: unknown } | null)?.action === "delete").map((f) => (f as { path?: unknown }).path).filter(isStr)
          : [];
        const g = dels.length > 0 ? await (graph ??= buildReverseImportGraph(root).catch(() => null)) : null;
        if (g?.available)
          for (const d of dels.filter((x) => !planPathError(x)))
            importers.set(d, getAffected(g, [join(root, d)], 1, root).map((a) => a.module.split("\\").join("/")).filter((m) => m !== d));
        // Prompt 233: iş tanımındaki kullanılan dosyaların içeriği (imza denetimi için; doğrulama saf kalsın diye önceden).
        usedText.clear();
        if (rules !== null && Array.isArray(rawFiles)) {
          const used = new Set<string>();
          for (const f of rawFiles as unknown[]) {
            const uses = f && typeof f === "object" ? (f as { uses?: unknown }).uses : undefined;
            if (!Array.isArray(uses)) continue;
            for (const u of uses) {
              const up = u && typeof u === "object" ? (u as { path?: unknown }).path : undefined;
              if (isStr(up) && !planPathError(up)) used.add(up);
            }
          }
          await Promise.all(
            [...used].map(async (p) => {
              const t = await fs.readFile(join(root, p), "utf-8").catch(() => null);
              if (t !== null) usedText.set(p, t);
            }),
          );
        }
        return res;
      },
      validate: (raw) =>
        validateStructurePlan(raw, {
          acIds,
          onDisk: (p) => onDisk.has(p),
          ...(rules !== null ? { job: { diskText: (p: string) => usedText.get(p) ?? null } } : {}),
          importersOf: (p) => importers.get(p) ?? [],
          frozen,
        }),
      aborted: deps.aborted,
    });
  } catch (e) {
    outcome = { kind: "none", reason: `plan çağrısı düştü: ${String(e).slice(0, 200)}`, repairs: 0 };
  } finally {
    emitPhaseIdle();
  }
  if (outcome.kind === "none") return none(outcome.reason);
  const seal = await sealStructurePlan(root, state.iteration_started_at, state.spec_hash!, outcome.plan);
  emitChatMessage("system", structurePlanChatLine(outcome.plan));
  await appendAudit(root, {
    ts: Date.now(),
    phase: 4,
    event: STRUCTURE_PLAN_EVENT,
    caller: "mycl-orchestrator",
    detail: structurePlanEventDetail(outcome.plan, outcome.repairs, Date.now() - started),
  }).catch((e) => log.warn("structure-plan", "plan kaydı yazılamadı", e));
  // Prompt 233: planın getirdiği, kurallarda olmayan kütüphane → "kurallara eklensin mi" (tek kendiliğinden güncelleme önerisi).
  if (rules !== null) await offerNewLibraries(root, outcome.plan.dependencies);
  return { structure_plan: seal, structure_plan_checked: checked };
}
