// tool-handlers — Custom tool implementations (Read/Write/Edit/Bash/Glob/Grep).
//
// MIMARI KURAL: Claude Code subprocess YASAK. Bu dosya Claude'un tool_use
// çağrılarını MyCL Studio tarafında (Node fs + child_process) gerçekleştirir.
// Claude yalnız "ne yapmalı" karar verir (Anthropic SDK tool_use yayar); BIZ
// exec ederiz; sonucu tool_result olarak SDK'ya geri yazarız.
//
// Güvenlik:
//   - Path normalize edilir; project_root dışına çıkmak yasak (`..` filtre).
//   - denied_paths: .mycl/, node_modules/, dist/, build/, .git/ default deny.
//   - Bash command: 60s timeout, LC_ALL=C, cwd=project_root.

import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import { isAbsolute, relative, resolve as resolvePath } from "node:path";
import { appendAudit } from "./audit.js";
import { inspectBashCommand } from "./bash-guard.js";
import { AGENT_INSTRUCTION_DIRS, AGENT_INSTRUCTION_FILES } from "./agent-sandbox.js";
import { getActiveOverlay } from "./gate-overlay/compile.js";
import { buildGuardRules, decideWrite, isWriteTool, writeToolTargetPath } from "./gate-overlay/decide.js";
import { isPendingDevsRel } from "./devs-paths.js";
import { log } from "./logger.js";
import { getRecordPhase } from "./record-context.js";
import { safeEnv } from "./safe-env.js";
import type { PhaseId } from "./types.js";

export interface ToolContext {
  project_root: string;
  /** Phase spec'inde tanımlı extra deny path'leri. */
  extra_denied_paths?: string[];
  /**
   * Default-denied prefix'leri (örn. `.mycl/`) içinde KALAN ama bu faz için
   * yazımına izin verilen spesifik dosyalar. Match varsa denied check
   * atlanır. Proje köküne göreli ya da mutlak yol.
   * NOT: şu an yalnız test/ileriye dönük — üretimde hiçbir faz bu alanı set etmiyor.
   */
  extra_allowed_paths?: string[];
  /**
   * Glob pattern'leri olarak phase-specific deny — "test dosyalarına dokunma"
   * gibi kuralları uygular. Örn:
   *   ["**\/*.test.*", "**\/__tests__/**"]
   * Match path proje köküne göreli olarak değerlendirilir.
   * NOT: şu an yalnız test/ileriye dönük — üretimde hiçbir faz bu alanı set etmiyor.
   */
  extra_denied_patterns?: string[];
  /**
   * Faz-özel İSTİSNA glob pattern'leri: bu fazda phase-deny'a (extra_denied_paths/patterns)
   * karşı AÇIKÇA izinli yollar — deny'ı EZER. Ama default-deny (.mycl/, .git/, node_modules/…)
   * yine de geçerli; istisna ONLARI ezmez. Faz 5 login-istisnası (YZLLM 2026-06-18): backend
   * genelde denied, ama auth/login yolları (review için MİNİMAL dev-login) bununla yazılabilir.
   * Örn: ["**\/auth/**", "**\/login/**", "**\/session*"]
   */
  extra_allowed_patterns?: string[];
  /**
   * Prompt 192: çağıranın toplam süre sınırı (epoch ms). Verilirse Bash komutunun zaman aşımı kalan süreye kısılır;
   * süre sınırlı döngüde (mahkeme turu) tek bir komut sınırı aşıp turu uzatamaz. Verilmezse davranış aynı.
   */
  deadline_at?: number;
}

/** SAF (prompt 192): Bash zaman aşımı. İstenen ya da tahmin edilen süre 1 sn ile 10 dk arasına çekilir; `deadlineAt`
 *  verilirse kalan süreyi aşmaz (en az 1 sn). `deadlineAt` yoksa sonuç bugünkü hesapla birebir aynı. */
export function bashTimeoutMs(raw: number, deadlineAt?: number, now: number = Date.now()): number {
  const base = Math.min(Math.max(raw, 1000), 600_000);
  if (deadlineAt === undefined) return base;
  return Math.min(base, Math.max(1000, deadlineAt - now));
}

/**
 * Uzun-sürebilen komutlar için default timeout ön-tahmini. Kullanıcı
 * `input.timeout` belirtmediği zaman uygulanır. Pattern listesi paket
 * yöneticileri ve derleyici tooling'i kapsar — bunlar cold cache'te 60sn'i
 * aşar, fail eder pipeline'ı keserdi.
 *
 * Match yoksa standart 60_000 ms.
 */
export function inferDefaultTimeout(cmd: string): number {
  const LONG_PATTERNS = [
    /\bnpm\s+(install|ci|i)\b/i,
    /\bpnpm\s+(install|i)\b/i,
    /\byarn(\s+install)?\b/i,
    /\bpip\s+install\b/i,
    /\bpip3\s+install\b/i,
    /\bbundle\s+install\b/i,
    /\bcargo\s+(build|test|fetch|update)\b/i,
    /\bgo\s+(build|test|mod\s+(download|tidy))\b/i,
    /\b(npx|pnpx)\s+playwright\s+install\b/i,
    /\bdocker\s+(build|pull)\b/i,
    /\bgradle\s+(build|assemble)\b/i,
    /\bmvn\s+(install|compile|package)\b/i,
  ];
  return LONG_PATTERNS.some((re) => re.test(cmd)) ? 300_000 : 60_000;
}

/**
 * Basit glob → regex dönüştürücü. ** → .*, * → [^/]*, ? → [^/].
 * Diğer regex meta-karakterleri escape edilir.
 */
export function globToRegex(pattern: string): RegExp {
  return new RegExp(
    "^" +
      pattern
        .replace(/[.+^${}()|[\]\\]/g, "\\$&")
        .replace(/\*\*/g, "§§§")
        .replace(/\*/g, "[^/]*")
        .replace(/§§§/g, ".*")
        .replace(/\?/g, "[^/]") +
      "$",
  );
}

export interface ToolResult {
  content: string;
  is_error: boolean;
}

const DEFAULT_DENIED_PREFIXES = [
  ".mycl/",
  "node_modules/",
  "dist/",
  "build/",
  ".git/",
];

/**
 * AJAN TALİMAT YÜZEYİ — yalnız YAZMAYA kapalı (okuma/arama etkilenmez; bu yüzden yukarıdaki
 * DEFAULT_DENIED_PREFIXES'e eklenmedi — o liste Glob/Grep gezintisinden de dışlıyor).
 * Gerekçe ve liste: agent-sandbox.ts `agentInstructionPaths` (CLI yolu ile simetri). Faz
 * whitelist'i (extra_allowed_paths) bunu EZMEZ: hiçbir faz ajanın kendi talimatını yazmasını gerektirmez.
 */
function isAgentInstructionPath(rel: string): boolean {
  // Büyük/küçük harf KATLANIR: macOS dosya sistemi duyarsız → `claude.md` aynı fiziksel dosyadır.
  // (Linux'ta `claude.md` ayrı ve zararsız bir dosya olurdu; onu da reddetmek ihmal edilebilir bir
  // yanlış engel, tersi ise macOS'ta kilidi boşa çıkarırdı.)
  const norm = rel.split("\\").join("/").toLowerCase();
  if (AGENT_INSTRUCTION_FILES.some((f) => f.toLowerCase() === norm)) return true;
  return AGENT_INSTRUCTION_DIRS.some((d) => norm === d.toLowerCase() || norm.startsWith(`${d.toLowerCase()}/`));
}

function normalizeAndCheck(
  inputPath: string,
  ctx: ToolContext,
  forWrite: boolean,
): { absPath: string; relPath: string } | { error: string } {
  if (!inputPath) return { error: "path required" };
  const abs = isAbsolute(inputPath)
    ? resolvePath(inputPath)
    : resolvePath(ctx.project_root, inputPath);
  const rel = relative(ctx.project_root, abs);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    return { error: `path outside project_root: ${inputPath}` };
  }
  if (forWrite && isAgentInstructionPath(rel)) {
    return { error: `path is agent instruction surface (CLAUDE.md / .claude / .mcp.json) — write denied: ${rel}` };
  }
  // Prompt 176 A: sürmekte olan yinelemenin klasörü (onaylı spec dahil) yalnız MyCL'indir; hiçbir ajan aracı yazamaz (faz istisnası
  // da ezmez). Spec yalnız Faz 4'ün yeniden onayıyla değişir.
  if (forWrite && isPendingDevsRel(rel)) {
    return { error: `path is MyCL's iteration folder (approved spec; changes only through Phase 4 re-approval) — write denied: ${rel}` };
  }
  if (forWrite) {
    // Faz-özel İSTİSNA (YZLLM 2026-06-18 login-istisnası): match → PHASE-deny'ı (extra_denied_paths/
    // patterns) EZER. Default-deny (.mycl/.git…) yine de aşağıda uygulanır — istisna ONLARI ezmez.
    const exceptionMatch = (ctx.extra_allowed_patterns ?? []).some((p) => globToRegex(p).test(rel));
    // Faza özgü whitelist — match varsa default denied prefix atlanır.
    // (extra_denied_paths yine de uygulanır; whitelist deny'a karşı değil,
    //  yalnızca default deny prefix'lerine karşı dispens verir.)
    const allowMatch = (ctx.extra_allowed_paths ?? []).some((allowed) => {
      const allowedAbs = isAbsolute(allowed)
        ? allowed
        : resolvePath(ctx.project_root, allowed);
      return abs === allowedAbs || abs.startsWith(allowedAbs + "/");
    });
    if (!allowMatch) {
      for (const prefix of DEFAULT_DENIED_PREFIXES) {
        if (rel.startsWith(prefix) || rel === prefix.replace(/\/$/, "")) {
          return { error: `path in default denied area: ${rel}` };
        }
      }
    }
    // İstisna eşleşmiyorsa phase-deny uygula; eşleşiyorsa auth/login yolu → izin (deny atlanır).
    if (!exceptionMatch) {
      for (const extra of ctx.extra_denied_paths ?? []) {
        const extraAbs = isAbsolute(extra) ? extra : resolvePath(ctx.project_root, extra);
        if (abs === extraAbs || abs.startsWith(extraAbs + "/")) {
          return { error: `path in phase-denied area: ${rel}` };
        }
      }
      for (const pattern of ctx.extra_denied_patterns ?? []) {
        if (globToRegex(pattern).test(rel)) {
          return { error: `path matches denied pattern "${pattern}": ${rel}` };
        }
      }
    }
  }
  return { absPath: abs, relPath: rel };
}

/**
 * Prompt 182: yol yazılabilir mi — `normalizeAndCheck(rel, ctx, true)` hata dönmüyor mu (kural kopyalanmaz; yalnız yol işlemi,
 * dosya sistemine bakmaz). Faz 5 yapı planından kendi payını bu denetimle ayırır.
 */
export function isWriteAllowedRel(rel: string, ctx: ToolContext): boolean {
  return !("error" in normalizeAndCheck(rel, ctx, true));
}

/* ============================================================
 * Tool: Read
 * Input: { file_path: string; offset?: number; limit?: number }
 * ============================================================ */
export async function handleRead(
  input: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolResult> {
  const filePath = String(input.file_path ?? input.path ?? "");
  const offset = Number(input.offset ?? 0);
  const limit = Number(input.limit ?? 2000);
  const check = normalizeAndCheck(filePath, ctx, false);
  if ("error" in check) return { content: check.error, is_error: true };

  try {
    const raw = await fs.readFile(check.absPath, "utf-8");
    const lines = raw.split("\n");
    const sliced = lines.slice(offset, offset + limit);
    const formatted = sliced
      .map((l, i) => `${String(offset + i + 1).padStart(6)}\t${l}`)
      .join("\n");
    return { content: formatted, is_error: false };
  } catch (err) {
    return { content: `read failed: ${String(err)}`, is_error: true };
  }
}

/* ============================================================
 * Tool: Write
 * Input: { file_path: string; content: string }
 * ============================================================ */
export async function handleWrite(
  input: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolResult> {
  const filePath = String(input.file_path ?? input.path ?? "");
  const content = String(input.content ?? "");
  const check = normalizeAndCheck(filePath, ctx, true);
  if ("error" in check) return { content: check.error, is_error: true };

  try {
    // mkdir -p the parent dir
    const parent = check.absPath.substring(0, check.absPath.lastIndexOf("/"));
    await fs.mkdir(parent, { recursive: true });
    await fs.writeFile(check.absPath, content, { encoding: "utf-8" });
    return {
      content: `wrote ${content.length} chars to ${check.relPath}`,
      is_error: false,
    };
  } catch (err) {
    return { content: `write failed: ${String(err)}`, is_error: true };
  }
}

/* ============================================================
 * Tool: Edit
 * Input: { file_path: string; old_string: string; new_string: string;
 *         replace_all?: boolean }
 * Semantik: old_string dosyada ÖZGÜN olmalı (tek occurrence) — değilse
 * replace_all=true gerekir veya error.
 * ============================================================ */
export async function handleEdit(
  input: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolResult> {
  const filePath = String(input.file_path ?? input.path ?? "");
  const oldString = String(input.old_string ?? "");
  const newString = String(input.new_string ?? "");
  const replaceAll = Boolean(input.replace_all ?? false);
  if (!oldString) {
    return { content: "old_string required", is_error: true };
  }
  if (oldString === newString) {
    return { content: "old_string and new_string are identical", is_error: true };
  }
  const check = normalizeAndCheck(filePath, ctx, true);
  if ("error" in check) return { content: check.error, is_error: true };

  try {
    const raw = await fs.readFile(check.absPath, "utf-8");
    const occurrences = raw.split(oldString).length - 1;
    if (occurrences === 0) {
      return {
        content: `old_string not found in ${check.relPath}`,
        is_error: true,
      };
    }
    if (occurrences > 1 && !replaceAll) {
      return {
        content: `old_string matches ${occurrences} occurrences; need replace_all=true or more context`,
        is_error: true,
      };
    }
    const updated = replaceAll
      ? raw.split(oldString).join(newString)
      : raw.replace(oldString, newString);
    await fs.writeFile(check.absPath, updated, { encoding: "utf-8" });
    return {
      content: `edited ${check.relPath} (${occurrences} replacement${occurrences > 1 ? "s" : ""})`,
      is_error: false,
    };
  } catch (err) {
    return { content: `edit failed: ${String(err)}`, is_error: true };
  }
}

/* ============================================================
 * Tool: Bash
 * Input: { command: string; timeout?: number (ms, max 600000) }
 * ============================================================ */
export async function handleBash(
  input: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolResult> {
  const command = String(input.command ?? "");
  if (!command.trim()) return { content: "command required", is_error: true };

  // Güvenlik: spawn'dan önce yıkıcı pattern check. Match varsa erken reddet.
  const guard = inspectBashCommand(command);
  if (guard.blocked) {
    log.warn("tool-handlers", "bash blocked by guard", {
      reason: guard.reason,
      command: command.slice(0, 200),
    });
    return {
      content: `bash command refused by guard: ${guard.reason}`,
      is_error: true,
    };
  }

  // Kullanıcı timeout vermediyse komut pattern'ine göre tahmin et (npm install
  // gibi uzun komutlar için 5 dk default). Verdiyse onun değerini kullan.
  const rawTimeout =
    input.timeout !== undefined && input.timeout !== null
      ? Number(input.timeout)
      : inferDefaultTimeout(command);
  const timeoutMs = bashTimeoutMs(rawTimeout, ctx.deadline_at);
  log.info("tool-handlers", "bash exec", {
    command: command.slice(0, 200),
    cwd: ctx.project_root,
    timeoutMs,
  });
  return new Promise<ToolResult>((resolve) => {
    // Shell spawn. Desteklenen platformlar macOS + Linux: bash -lc (login shell,
    // .bashrc PATH ayarlarını çeker). Windows KAPSAM DIŞI (katı kural #7) —
    // aşağıdaki cmd.exe dalı v15.8'den kalma savunma amaçlı kalıntıdır, henüz
    // görünür fail-closed'a taşınmadı.
    const isWin = process.platform === "win32";
    const shellCmd = isWin ? "cmd.exe" : "bash";
    const shellArgs = isWin ? ["/c", command] : ["-lc", command];
    const child = spawn(shellCmd, shellArgs, {
      cwd: ctx.project_root,
      // Güvenlik: process.env spread YOK — hassas anahtarlar (ANTHROPIC_API_KEY,
      // AWS_*, vs.) child'a sızmasın. Yalnız safe-env allowlist + LC_ALL.
      env: { ...safeEnv(), LC_ALL: "C" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 2000);
    }, timeoutMs);
    child.stdout.on("data", (d) => {
      stdout += d.toString("utf-8");
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString("utf-8");
    });
    // v15.8: spawn hatası (ENOENT/EMFILE/PATH'te shell yok vb.) — error listener
    // YOKSA Node bunu uncaught exception olarak fırlatır → process ölür + Promise
    // sonsuza dek asılı kalır. Hatayı tool sonucuna çevir (is_error), akış kırılmasın.
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        content: `exit_code=-1 (spawn failed)\n--- error ---\n${String(err)}`,
        is_error: true,
      });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      // Test runner çıktısı tipik olarak SON satırlarda özet/fail detayı tutar.
      // Baştan kesmek yerine sondan kes (tail): ilk N byte gizli, son N tam.
      const truncate = (s: string, n: number) =>
        s.length > n
          ? `...(elided ${s.length - n} earlier bytes)\n${s.slice(-n)}`
          : s;
      const out =
        `exit_code=${code}${killed ? " (killed: timeout)" : ""}\n` +
        `--- stdout ---\n${truncate(stdout, 4000)}\n` +
        `--- stderr ---\n${truncate(stderr, 2000)}`;
      resolve({ content: out, is_error: code !== 0 || killed });
    });
  });
}

/* ============================================================
 * Tool: Glob
 * Input: { pattern: string; path?: string }
 * Basit glob — `find ... -name`/`grep` ile değil, JS regex ile.
 * Yıldız ve klasör matching destekler; tam fast-glob değil.
 * ============================================================ */
export async function handleGlob(
  input: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolResult> {
  const pattern = String(input.pattern ?? "");
  const basePath = String(input.path ?? ctx.project_root);
  const check = normalizeAndCheck(basePath, ctx, false);
  if ("error" in check) return { content: check.error, is_error: true };

  // Pattern → regex
  // ** → .*
  // *  → [^/]*
  // ?  → [^/]
  const re = new RegExp(
    "^" +
      pattern
        .replace(/[.+^${}()|[\]\\]/g, "\\$&")
        .replace(/\*\*/g, "§§§")
        .replace(/\*/g, "[^/]*")
        .replace(/§§§/g, ".*")
        .replace(/\?/g, "[^/]") +
      "$",
  );

  const results: string[] = [];
  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = `${dir}/${e.name}`;
      const rel = relative(ctx.project_root, full);
      if (DEFAULT_DENIED_PREFIXES.some((p) => rel.startsWith(p) || rel === p.replace(/\/$/, ""))) {
        continue;
      }
      if (e.isDirectory()) {
        await walk(full);
      } else if (re.test(rel)) {
        results.push(rel);
      }
    }
  }
  try {
    await walk(check.absPath);
    return {
      content: results.length > 0 ? results.join("\n") : "(no matches)",
      is_error: false,
    };
  } catch (err) {
    return { content: `glob failed: ${String(err)}`, is_error: true };
  }
}

/* ============================================================
 * Tool: Grep
 * Input: { pattern: string; path?: string; output_mode?: "files_with_matches"|"content" }
 * ============================================================ */
export async function handleGrep(
  input: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolResult> {
  const pattern = String(input.pattern ?? "");
  const basePath = String(input.path ?? ctx.project_root);
  const mode = String(input.output_mode ?? "files_with_matches");
  if (!pattern) return { content: "pattern required", is_error: true };
  const check = normalizeAndCheck(basePath, ctx, false);
  if ("error" in check) return { content: check.error, is_error: true };

  let re: RegExp;
  try {
    re = new RegExp(pattern);
  } catch (err) {
    return { content: `invalid regex: ${String(err)}`, is_error: true };
  }

  const matches: Array<{ file: string; line?: number; text?: string }> = [];
  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = `${dir}/${e.name}`;
      const rel = relative(ctx.project_root, full);
      if (DEFAULT_DENIED_PREFIXES.some((p) => rel.startsWith(p) || rel === p.replace(/\/$/, ""))) {
        continue;
      }
      if (e.isDirectory()) {
        await walk(full);
        continue;
      }
      try {
        const raw = await fs.readFile(full, "utf-8");
        if (mode === "files_with_matches") {
          if (re.test(raw)) matches.push({ file: rel });
        } else {
          const lines = raw.split("\n");
          for (let i = 0; i < lines.length; i++) {
            if (re.test(lines[i])) matches.push({ file: rel, line: i + 1, text: lines[i] });
          }
        }
      } catch {
        // binary/unreadable → skip
      }
    }
  }
  try {
    await walk(check.absPath);
    let out: string;
    if (mode === "files_with_matches") {
      out = matches.length > 0 ? matches.map((m) => m.file).join("\n") : "(no matches)";
    } else {
      out =
        matches.length > 0
          ? matches.map((m) => `${m.file}:${m.line}:${m.text}`).join("\n").slice(0, 4000)
          : "(no matches)";
    }
    return { content: out, is_error: false };
  } catch (err) {
    return { content: `grep failed: ${String(err)}`, is_error: true };
  }
}

/* ============================================================
 * Tool definitions (Anthropic SDK formatı)
 * ============================================================ */
export const TOOLS_CODEGEN = [
  {
    name: "Read",
    description: "Read a file from the project. Returns content with line numbers.",
    input_schema: {
      type: "object",
      required: ["file_path"],
      properties: {
        file_path: { type: "string", description: "Relative or absolute path." },
        offset: { type: "number", description: "Starting line (0-based)." },
        limit: { type: "number", description: "Max lines (default 2000)." },
      },
    },
  },
  {
    name: "Write",
    description: "Create or overwrite a file. Parent directories created automatically.",
    input_schema: {
      type: "object",
      required: ["file_path", "content"],
      properties: {
        file_path: { type: "string" },
        content: { type: "string" },
      },
    },
  },
  {
    name: "Edit",
    description:
      "Replace old_string with new_string in a file. old_string must be unique (or set replace_all=true).",
    input_schema: {
      type: "object",
      required: ["file_path", "old_string", "new_string"],
      properties: {
        file_path: { type: "string" },
        old_string: { type: "string" },
        new_string: { type: "string" },
        replace_all: { type: "boolean" },
      },
    },
  },
  {
    name: "Bash",
    description: "Run a shell command. Timeout default 60s, max 600s. cwd=project_root, LC_ALL=C.",
    input_schema: {
      type: "object",
      required: ["command"],
      properties: {
        command: { type: "string" },
        timeout: { type: "number", description: "Milliseconds, max 600000." },
      },
    },
  },
  {
    name: "Glob",
    description: "Find files matching a glob pattern. ** matches directories, * matches files.",
    input_schema: {
      type: "object",
      required: ["pattern"],
      properties: {
        pattern: { type: "string", description: "e.g. **/*.test.ts" },
        path: { type: "string", description: "Base path; default project_root." },
      },
    },
  },
  {
    name: "Grep",
    description: "Search file contents with regex. Returns matching files or matching lines.",
    input_schema: {
      type: "object",
      required: ["pattern"],
      properties: {
        pattern: { type: "string" },
        path: { type: "string" },
        output_mode: { type: "string", enum: ["files_with_matches", "content"] },
      },
    },
  },
  {
    // doubt-driven eskalasyon — executeTool'da YOK; CodegenBaseController turn-loop'ta
    // intercept eder (askq'ya çevirir). Yalnızca allowed_tools'ta olan fazlarda görünür.
    name: "AskUserQuestion",
    description:
      "Escalate ONE genuinely uncertain, hard-to-reverse decision to the user instead of guessing. Use RARELY — only when the spec, existing code, and a reasonable default all fail to resolve it. Routine choices (naming, file layout, obvious defaults) must NOT use this; pick the sensible default and note it.",
    input_schema: {
      type: "object",
      required: ["question", "options"],
      properties: {
        question: { type: "string", description: "The decision, in English, 1-2 sentences." },
        options: {
          type: "array",
          items: { type: "string" },
          description: "2-4 concrete English choices the user can pick.",
        },
        context: { type: "string", description: "Optional 1-2 sentence English background." },
      },
    },
  },
] as const;

/* ============================================================
 * İterasyon gate overlay'i — API/SDK yolu paritesi (Faz C)
 * ============================================================
 * CLI yolunda kancalar (overlay-guard.mjs) yazma araçlarını araç ANINDA engelliyor; API/SDK
 * yolunda kanca YOK — engel burada uygulanmazsa aynı iterasyon arka uca göre farklı kurallara
 * tabi olurdu (sessiz asimetri). Karar tek kaynaktan (`decideWrite`) gelir ve mesaj birebir
 * aynıdır: model iki yolda da AYNI geri bildirimi alır.
 *
 * NEDEN extra_denied_patterns YETMEDİ: forbid_new_files "var olanı düzenlemek serbest, YENİSİNİ
 * yaratmak yasak" ayrımı yapar; desen eşleşmesi dosyanın VARLIĞINI bilmez. Bu yüzden desen
 * mekanizmasına yeni bir dal eklemek yerine karar fonksiyonu doğrudan çağrılır.
 */
async function overlayWriteGate(
  name: string,
  input: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolResult | null> {
  if (!isWriteTool(name)) return null;
  const rules = buildGuardRules(getActiveOverlay(), ctx.project_root);
  if (!rules) return null; // bu iterasyonda tool_deny gate'i yok → davranış birebir eski

  const target = writeToolTargetPath(input);
  // Var olma kontrolü decideWrite'ın İÇİNDE ve KANONİK yol üzerinden yapılır (mahkeme 2026-08-11:
  // ham yola bakmak sembolik bağlantıda yanılıyordu — dizin bağlantısından içeri "yeni" dosya
  // yazımı var sanılıp serbest kalıyordu).
  const decision = decideWrite(rules, target);
  if (decision.allow) return null;

  log.warn("tool-handlers", "overlay gate engelledi", { tool: name, gate: decision.gate_id });
  await appendAudit(ctx.project_root, {
    ts: Date.now(),
    phase: (getRecordPhase() ?? 0) as PhaseId,
    event: "overlay_gate_triggered",
    caller: "mycl-orchestrator",
    detail: `${name} ${target.slice(-80)} (${decision.gate_id})`,
  }).catch((e) => log.warn("tool-handlers", "overlay engel kaydi yazilamadi", e));
  return { content: decision.message, is_error: true };
}

/* ============================================================
 * Dispatcher
 * ============================================================ */
export async function executeTool(
  name: string,
  input: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolResult> {
  log.info("tool-handlers", "execute", { tool: name });
  const gated = await overlayWriteGate(name, input, ctx);
  if (gated) return gated;
  switch (name) {
    case "Read":
      return handleRead(input, ctx);
    case "Write":
      return handleWrite(input, ctx);
    case "Edit":
      return handleEdit(input, ctx);
    case "Bash":
      return handleBash(input, ctx);
    case "Glob":
      return handleGlob(input, ctx);
    case "Grep":
      return handleGrep(input, ctx);
    default:
      return { content: `unknown tool: ${name}`, is_error: true };
  }
}
