// git — proje git erişimi: çoğunlukla read-only + kısıtlı yazma (checkout/clean
// allowlist'li, worktree doğrudan). Relevance engine'in `extractGitChunks` çağrısı
// için commit log + diff stats.
//
// Pattern: child_process.spawn + safeEnv() allowlist + LC_ALL=C deterministic
// output. tool-handlers.ts'in Bash handler örneğine paralel ama doğrudan
// `git` binary çağrılır (bash shell yok, daha az saldırı yüzeyi).
//
// Fail policy:
//   - `isGitRepo` false → boş array semantiği (git altında olmayan proje;
//     relevance opsiyonel context). Caller (chunk-store) bunu yakalar.
//   - Git komut error (exit ≠ 0, exit ≠ 128) → GitError throw. Caller
//     engine relevance fail-safe ile yakalar (emitError + boş array).
//   - ENOENT (git binary yok) → GitError throw. Sistemde git yoksa kullanıcı
//     bunu görmeli — hata GİZLENMEZ.

import { spawn } from "node:child_process";
import { copyFile, readFile, rm, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { isAbsolute, join } from "node:path";
import { safeEnv } from "./safe-env.js";
import { ensureGitignoreEntry } from "./gitignore-util.js";
import { inNonSourceDir } from "./file-classify.js";
import { log } from "./logger.js";

export class GitError extends Error {
  override readonly name = "GitError";
}

export interface GitCommit {
  /** Full SHA (40 char). */
  sha: string;
  /** Commit timestamp (unix ms). */
  ts: number;
  /** Commit message ilk satırı. */
  subject: string;
}

export interface GitCommitStats {
  files_changed: number;
  insertions: number;
  deletions: number;
  /** İlk 20 değişen dosya yolu. */
  files: string[];
}

interface SpawnResult {
  stdout: string;
  stderr: string;
  code: number;
}

/**
 * git komutunu güvenli ortamla (safeEnv + LC_ALL=C) çalıştırır. Stdout/stderr
 * buffer'lanır; uzun çıktı sorun değil (commit log + stat çıktıları kısa).
 */
function runGit(projectRoot: string, args: string[], extraEnv?: Record<string, string>): Promise<SpawnResult> {
  return new Promise((resolve, reject) => {
    // YZLLM 2026-06-12 (ANSI-sınıfı sağlamlaştırma — regression-diff kökünün aynısı): `color.ui=always`
    // yapılandırması git çıktısına ANSI enjekte edip --stat/--name-only PARSE'ını (^-çapalı regex) sessizce
    // bozabilir. Non-TTY'de git zaten kapatır ama config'i ezerek GARANTİYE al ("ize/varsayıma güvenme").
    const child = spawn("git", ["-c", "color.ui=false", ...args], {
      cwd: projectRoot,
      env: { ...safeEnv(), LC_ALL: "C", ...(extraEnv ?? {}) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    child.stdout.on("data", (d) => outChunks.push(d as Buffer));
    child.stderr.on("data", (d) => errChunks.push(d as Buffer));
    child.on("error", (err) => {
      // ENOENT: git binary yok. Diğer spawn error'ları da burada.
      reject(new GitError(`git spawn failed: ${String(err)}`));
    });
    child.on("close", (code) => {
      resolve({
        stdout: Buffer.concat(outChunks).toString("utf-8"),
        stderr: Buffer.concat(errChunks).toString("utf-8"),
        code: code ?? -1,
      });
    });
  });
}

/**
 * Proje bir git working tree'si mi? `git rev-parse --is-inside-work-tree`
 * exit 0 → true; exit 128 → false (not a git repo veya outside work tree).
 * Diğer exit kodları → GitError throw.
 */
export async function isGitRepo(projectRoot: string): Promise<boolean> {
  const r = await runGit(projectRoot, ["rev-parse", "--is-inside-work-tree"]);
  if (r.code === 0) return true;
  if (r.code === 128) return false;
  throw new GitError(`unexpected git exit ${r.code}: ${r.stderr.slice(0, 200)}`);
}

/** Baseline commit'lerin lokal kimliği — kullanıcının global git config'ine ASLA dokunulmaz.
 *  gpgsign=false: global commit.gpgsign=true olan makinede imza sorup asılmasın (mahkeme bulgusu). */
const MYCL_GIT_IDENTITY = [
  "-c", "user.name=MyCL",
  "-c", "user.email=mycl@local",
  "-c", "commit.gpgsign=false",
];

export interface EnsureRepoResult {
  /** "already" = zaten git'liydi; "initialized" = MyCL yerel depo başlattı; "failed" = başlatamadı (görünür neden). */
  status: "already" | "initialized" | "failed";
  reason?: string;
}

/**
 * OE denetimi (YZLLM onayı 2026-07-29): git olmayan projede MyCL YEREL bir git deposu başlatır —
 * uzak sunucuya bağlanmaz, kullanıcının global git config'ine dokunmaz. Amaç: checkpoint/rollback,
 * Faz 9 tech-debt taraması ve değişen-dosya sinyallerinin git'siz projede de çalışması (canlı cave
 * kanıtı: git yok → her iterasyon FULL güvenlik taraması → aynı 26 bulgu 42 kez yeniden bulundu).
 * Zaten git'liyse (üst dizin deposu dahil) no-op. Fail-soft AMA yarım durum bırakmaz: init'ten sonra
 * herhangi bir adım başarısızsa KENDİ oluşturduğu .git dizini geri silinir (HEAD'siz yarım repo,
 * isGitRepo'ya bağlı yolları yanıltırdı — mahkeme bulgusu). Başaramazsa mevcut git'siz akış (backups)
 * aynen sürer, neden GÖRÜNÜR döner.
 */
export async function ensureLocalGitRepo(projectRoot: string): Promise<EnsureRepoResult> {
  try {
    if (await isGitRepo(projectRoot)) return { status: "already" };
  } catch (e) {
    return { status: "failed", reason: `git durumu okunamadı: ${String(e).slice(0, 120)}` };
  }
  // init'ten sonraki her başarısızlıkta kendi açtığımız .git'i geri sil (yarım repo bırakma).
  const failCleanup = async (reason: string): Promise<EnsureRepoResult> => {
    await rm(join(projectRoot, ".git"), { recursive: true, force: true }).catch((e: unknown) =>
      log.warn("git", "ensureLocalGitRepo cleanup failed", e),
    );
    return { status: "failed", reason };
  };
  try {
    const init = await runGit(projectRoot, ["init"]);
    if (init.code !== 0) {
      return { status: "failed", reason: `git init exit ${init.code}: ${init.stderr.slice(0, 120)}` };
    }
    // Kritik ignore'lar — baseline commit'e sızmasınlar (idempotent; mevcut .gitignore korunur).
    // Yazılamazsa (izin/disk) SESSİZ devam YOK: .env/node_modules commit'e sızardı → fail-closed (mahkeme bulgusu).
    for (const entry of ["node_modules/", ".mycl/", "error_folder/", ".env", ".env.*", ".DS_Store", ".venv/"]) {
      try {
        await ensureGitignoreEntry(projectRoot, entry);
      } catch (e) {
        return failCleanup(`.gitignore yazılamadı (${entry}): ${String(e).slice(0, 100)}`);
      }
    }
    const add = await runGit(projectRoot, ["add", "-A"]);
    if (add.code !== 0) {
      return failCleanup(`git add exit ${add.code}: ${add.stderr.slice(0, 120)}`);
    }
    const commit = await runGit(projectRoot, [
      ...MYCL_GIT_IDENTITY,
      "commit",
      "--no-verify",
      "-m",
      "MyCL baseline (yerel depo - degisiklik takibi/checkpoint icin)",
    ]);
    // "nothing to commit" (boş dizin) de kabul — depo yine kuruldu.
    if (commit.code !== 0 && !/nothing to commit/i.test(commit.stdout + commit.stderr)) {
      return failCleanup(`baseline commit exit ${commit.code}: ${commit.stderr.slice(0, 120)}`);
    }
    return { status: "initialized" };
  } catch (e) {
    return failCleanup(String(e).slice(0, 160));
  }
}

/**
 * GERÇEKTEN dışlanan (untracked + ignored) dosya yollarını döner: `git ls-files -o -i --exclude-standard -z`.
 * Yollar projectRoot'a relative (cwd tabanı), POSIX ayraç, git'in verdiği biçimde. `-z`: NUL-ayraç (boşluk/unicode güvenli).
 *
 * `check-ignore` DEĞİL: check-ignore bir yolun ignore-PATTERN'e uyup uymadığını söyler → tracked-committed ama pattern-
 * eşleşen dosyayı da "ignored" der (yanlış-atlama); `ls-files -o -i` yalnız GERÇEKTEN dışlananı (untracked+ignored) verir →
 * tracked-ama-pattern-eşleşen (force-add'li) DÖNMEZ → semgrep de onu tarar, EDD de analiz etmeli (kapsam = tarama kapsamı).
 * KALAN-RİSK (dürüst): alt-modül içeriği git'in standart `ls-files`'ında kapsanmaz → alt-modül içi gitignore'lu dosya
 * bu kümede yok (nadir; SECRET_FILE_RE + LLM-redaksiyon o sınıf için kalan savunma).
 *
 * @returns dışlanan yollar kümesi; git yok / non-git / hata → `null` (BİLİNMİYOR — çağıran fail-soft karar verir:
 *          enumerate filtrelemeyi atlar, reconcile canlanmayı atlar; "boş küme" ile karıştırılmamalı).
 */
export async function listIgnoredUntrackedFiles(projectRoot: string): Promise<Set<string> | null> {
  try {
    const r = await runGit(projectRoot, ["ls-files", "-o", "-i", "--exclude-standard", "-z"]);
    if (r.code !== 0) return null; // non-git (128) / hata → bilinmiyor
    return new Set(r.stdout.split("\0").filter((s) => s.length > 0));
  } catch {
    return null; // git binary yok (spawn ENOENT) → bilinmiyor
  }
}

/**
 * Son N commit'i kronolojik tersine (newest first) döndür. Format:
 * `git log -<limit> --format=%H%x09%ct%x09%s` → her satır SHA<TAB>unix_ts<TAB>subject.
 */
export async function getRecentCommits(
  projectRoot: string,
  limit: number = 50,
): Promise<GitCommit[]> {
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new GitError(`invalid limit: ${limit}`);
  }
  const r = await runGit(projectRoot, [
    "log",
    `-${limit}`,
    "--format=%H%x09%ct%x09%s",
  ]);
  if (r.code !== 0) {
    throw new GitError(`git log failed (exit ${r.code}): ${r.stderr.slice(0, 200)}`);
  }
  const lines = r.stdout.split("\n").filter((l) => l.length > 0);
  const commits: GitCommit[] = [];
  for (const line of lines) {
    const parts = line.split("\t");
    if (parts.length < 3) continue;
    const ts = Number(parts[1]) * 1000; // git --format=%ct seconds → ms
    if (!Number.isFinite(ts)) continue;
    commits.push({
      sha: parts[0],
      ts,
      subject: parts.slice(2).join("\t"),
    });
  }
  return commits;
}

/**
 * Commit'in --stat çıktısını parse et: değişen dosya sayısı + insert/delete +
 * ilk 20 dosya yolu. `git show <sha> --stat --format=` ile mesaj çıktısı
 * bastırılır, sadece stat block'u alınır.
 *
 * Stat çıktısı tipik:
 *   src/foo.ts | 12 ++++++------
 *   src/bar.ts |  3 ++-
 *    2 files changed, 11 insertions(+), 4 deletions(-)
 */
export async function getCommitStats(
  projectRoot: string,
  sha: string,
): Promise<GitCommitStats> {
  if (!/^[0-9a-f]{4,40}$/i.test(sha)) {
    throw new GitError(`invalid sha: ${sha}`);
  }
  const r = await runGit(projectRoot, ["show", sha, "--stat", "--format="]);
  if (r.code !== 0) {
    throw new GitError(`git show failed (exit ${r.code}): ${r.stderr.slice(0, 200)}`);
  }
  return parseStatOutput(r.stdout);
}

/**
 * Pure helper: `git show --stat --format=` çıktısını parse eder. Export edildi
 * çünkü unit test edilmesi gereken tek pure logic.
 */
export function parseStatOutput(stdout: string): GitCommitStats {
  const lines = stdout.split("\n").filter((l) => l.length > 0);
  let filesChanged = 0;
  let insertions = 0;
  let deletions = 0;
  const files: string[] = [];

  for (const line of lines) {
    // Summary satırı: "N files? changed, X insertions?(+), Y deletions?(-)"
    const summaryMatch = line.match(
      /(\d+)\s+files?\s+changed(?:,\s+(\d+)\s+insertions?\(\+\))?(?:,\s+(\d+)\s+deletions?\(-\))?/,
    );
    if (summaryMatch) {
      filesChanged = Number(summaryMatch[1]) || 0;
      insertions = Number(summaryMatch[2]) || 0;
      deletions = Number(summaryMatch[3]) || 0;
      continue;
    }
    // File satırı: " path/to/file.ts | NN ++++----"
    const fileMatch = line.match(/^\s*([^|]+?)\s+\|\s+/);
    if (fileMatch && files.length < 20) {
      files.push(fileMatch[1].trim());
    }
  }

  return { files_changed: filesChanged, insertions, deletions, files };
}

/** Bir kaynak satırını en son değiştiren commit (git blame çıktısı). */
export interface GitBlameLine {
  /** Kısa SHA (10 char). */
  sha: string;
  /** Commit yazarı. */
  author: string;
  /** Commit zamanı (unix ms). */
  ts: number;
  /** Commit mesajı ilk satırı. */
  summary: string;
  /** Blame edilen dosya satır numarası. */
  line: number;
}

/** 40 karakterlik hex (git SHA) mı? Saf char kontrolü — regex yok. */
function isHex40(s: string): boolean {
  if (s.length !== 40) return false;
  for (const c of s) {
    const hex = (c >= "0" && c <= "9") || (c >= "a" && c <= "f");
    if (!hex) return false;
  }
  return true;
}

/**
 * `git blame -L <s>,<e> --line-porcelain -- <file>` çıktısını parse eder.
 * --line-porcelain her satır için tam başlığı tekrarlar; her blok
 * `<sha> <orig> <final>` başlığıyla başlar, `author`/`committer-time`/`summary`
 * alanlarını taşır ve `\t`-prefix'li içerik satırıyla biter. Export — pure,
 * unit-testlenebilir (parseStatOutput gibi).
 */
export function parseBlamePorcelain(stdout: string): GitBlameLine[] {
  const out: GitBlameLine[] = [];
  let cur: { sha?: string; author?: string; ts?: number; summary?: string; line?: number } = {};
  for (const raw of stdout.split("\n")) {
    if (raw.startsWith("\t")) {
      // İçerik satırı → mevcut bloğu kapat.
      if (cur.sha && typeof cur.line === "number") {
        out.push({
          sha: cur.sha.slice(0, 10),
          author: cur.author ?? "?",
          ts: cur.ts ?? 0,
          summary: cur.summary ?? "",
          line: cur.line,
        });
      }
      cur = {};
      continue;
    }
    const sp = raw.indexOf(" ");
    const head = sp === -1 ? raw : raw.slice(0, sp);
    const rest = sp === -1 ? "" : raw.slice(sp + 1);
    if (isHex40(head)) {
      const toks = raw.split(" ");
      cur.sha = head;
      const finalLine = Number(toks[2]);
      if (Number.isFinite(finalLine)) cur.line = finalLine;
    } else if (head === "author") {
      cur.author = rest;
    } else if (head === "committer-time") {
      const t = Number(rest) * 1000;
      if (Number.isFinite(t)) cur.ts = t;
    } else if (head === "summary") {
      cur.summary = rest;
    }
  }
  return out;
}

/**
 * `file` dosyasının `[startLine, endLine]` aralığını en son değiştiren
 * commit'leri döndürür (git blame). Untracked/commit'siz dosya veya geçersiz
 * aralık → boş array (graceful; blame kanıtı opsiyonel). Dosya `--` sonrası
 * geçirilir (option injection engeli).
 */
export async function getBlameForLines(
  projectRoot: string,
  file: string,
  startLine: number,
  endLine: number,
): Promise<GitBlameLine[]> {
  if (typeof file !== "string" || file.length === 0 || file.startsWith("-")) {
    throw new GitError(`invalid blame file: ${file}`);
  }
  if (
    !Number.isInteger(startLine) ||
    !Number.isInteger(endLine) ||
    startLine < 1 ||
    endLine < startLine
  ) {
    throw new GitError(`invalid blame range: ${startLine},${endLine}`);
  }
  const r = await runGit(projectRoot, [
    "blame",
    "-L",
    `${startLine},${endLine}`,
    "--line-porcelain",
    "--",
    file,
  ]);
  // exit ≠ 0 → dosya untracked/yok veya satır aralığı dosya dışında. Kanıt
  // opsiyonel; sessizce boş dön (throw etme — D1 akışı bozulmasın).
  if (r.code !== 0) return [];
  return parseBlamePorcelain(r.stdout);
}

// ── Write işlemleri (checkpoint / rollback) ──────────────────────────────────
// checkpoint/rollback write komutları ayrı allowlist'li runGitWrite'tan geçer
// (saldırı yüzeyi ayrımı). İSTİSNA: paralel codegen worktree'leri (worktree
// add/remove/prune) doğrudan runGit'ten geçer — allowlist dışıdır. MyCL state'i
// (.mycl) ve hata kataloğu (error_folder) rollback'ten DAİMA hariç tutulur.

const GIT_WRITE_ALLOWED = new Set(["checkout", "clean", "reset", "stash", "add"]);
// Prompt 86: python-pip profili projenin `.venv`'ini MyCL kurar → geri almada silinmez, "değişen dosya" sayılmaz.
const ROLLBACK_EXCLUDES = [".mycl", "error_folder", ".venv"];
/** Değişen dosyalardan her derinlikte atılan üretilen klasörler (prompt 86; Python ortamı ve önbelleği) — güvenlik denetimlerinin yolu. */
const SCOPE_EXCLUDED_SEGMENTS = new Set([".venv", "venv", "site-packages", "__pycache__"]);

function runGitWrite(projectRoot: string, args: string[]): Promise<SpawnResult> {
  if (args.length === 0 || !GIT_WRITE_ALLOWED.has(args[0])) {
    return Promise.reject(new GitError(`git write komutuna izin yok: ${args[0] ?? "(boş)"}`));
  }
  return runGit(projectRoot, args);
}

export interface CheckpointResult {
  /** Checkpoint kuruldu mu (rollback mümkün mü). */
  ok: boolean;
  /** ok ise rollback hedefi (HEAD sha). */
  ref?: string;
  /** ok=false ise neden — kullanıcıya GÖRÜNÜR (sessiz değil). */
  reason?: string;
}

/** Working tree temiz mi? `git status --porcelain` boş → temiz. */
export async function isWorkingTreeClean(projectRoot: string): Promise<boolean> {
  // Prompt 86: MyCL'in kurduğu `.venv` (Python < 3.13 kendi .gitignore'unu yazmaz) ağacı "kirli" göstermesin.
  const r = await runGit(projectRoot, ["status", "--porcelain", "--", ".", ":(exclude).venv"]);
  if (r.code !== 0) {
    throw new GitError(`git status failed (exit ${r.code}): ${r.stderr.slice(0, 200)}`);
  }
  return r.stdout.trim().length === 0;
}

/**
 * Fix öncesi checkpoint. SADECE git deposu + TEMİZ working-tree'de etkin: kirli
 * tree'de kullanıcının kaydedilmemiş WIP'i otomatik geri alma sırasında
 * kaybolabilir → ok:false + görünür `reason` (sessiz fallback yok). Temizse
 * ref = HEAD sha (rollback hedefi).
 */
export async function createCheckpoint(projectRoot: string): Promise<CheckpointResult> {
  let inRepo: boolean;
  try {
    inRepo = await isGitRepo(projectRoot);
  } catch {
    return { ok: false, reason: "git durumu okunamadı" };
  }
  if (!inRepo) return { ok: false, reason: "git deposu değil — otomatik geri alma yok" };

  let clean: boolean;
  try {
    clean = await isWorkingTreeClean(projectRoot);
  } catch {
    return { ok: false, reason: "git status okunamadı" };
  }
  if (!clean) {
    return {
      ok: false,
      reason: "kaydedilmemiş değişiklik var — otomatik geri alma kapalı (önce commit/stash et)",
    };
  }

  const r = await runGit(projectRoot, ["rev-parse", "HEAD"]);
  if (r.code !== 0) return { ok: false, reason: "commit yok (HEAD çözülemedi)" };
  return { ok: true, ref: r.stdout.trim() };
}

/**
 * Dosya verilen commit'te var mıydı (2026-11-29, prompt 60)? true / false; belirsizse (geçersiz ref, güvensiz yol, git
 * hatası) null — çağıran belirsizi "var olan dosya değişti" sayar (güvenli taraf). Önce ref'in commit olduğu doğrulanır ki
 * kötü ref "dosya yoktu" diye okunmasın.
 */
export async function fileExistsAtRef(projectRoot: string, ref: string, rel: string): Promise<boolean | null> {
  if (!/^[0-9a-f]{4,40}$/i.test(ref) || !rel || isAbsolute(rel) || rel.split(/[\\/]/).includes("..")) return null;
  try {
    const commit = await runGit(projectRoot, ["cat-file", "-e", `${ref}^{commit}`]);
    if (commit.code !== 0) return null;
    // `./` → yol çalışma klasörüne (projectRoot) göre çözülür; `getChangedFiles` de `--relative` ile ona göre verir.
    // Yalın `ref:yol` depo kökünden çözülürdü: alt klasördeki projede var olan dosya "yoktu" okunurdu (inceleme bulgusu).
    const file = await runGit(projectRoot, ["cat-file", "-e", `${ref}:./${rel}`]);
    if (file.code === 0) return true;
    // Yalnız "bu commit'te yok" kesinse false; başka her hata belirsiz (null → çağıran değişmiş sayar).
    return /does not exist in|exists on disk, but not in/i.test(file.stderr ?? "") ? false : null;
  } catch {
    return null;
  }
}

/**
 * Prompt 145: dosyanın verilen commit'teki içeriği (UTF-8). Dosya o commit'te yoksa null; belirsizse (geçersiz ref, güvensiz
 * yol, git hatası) undefined — çağıran "önceki içerik bilinmiyor" diye ele alır. Yol `fileExistsAtRef` ile aynı biçimde çözülür.
 */
export async function readFileAtRef(projectRoot: string, ref: string, rel: string): Promise<string | null | undefined> {
  const exists = await fileExistsAtRef(projectRoot, ref, rel);
  if (exists === null) return undefined;
  if (exists === false) return null;
  try {
    const r = await runGit(projectRoot, ["show", `${ref}:./${rel}`]);
    return r.code === 0 ? r.stdout : undefined;
  } catch {
    return undefined;
  }
}

/** Şimdiki HEAD commit'i (yoksa null). Kılavuz bayatlık damgası bunu ucuz karşılaştırma için kullanır. */
export async function getHeadSha(projectRoot: string): Promise<string | null> {
  try {
    const r = await runGit(projectRoot, ["rev-parse", "HEAD"]);
    return r.code === 0 ? r.stdout.trim() || null : null;
  } catch {
    return null;
  }
}

/**
 * Checkpoint'e geri al — fix'in değişikliklerini at, pre-fix temiz duruma dön.
 * Tracked değişiklikler `ref`'e döndürülür + fix'in oluşturduğu untracked
 * dosyalar temizlenir. `.mycl` (MyCL state) ve `error_folder` (hata kataloğu)
 * DAİMA hariç. Yalnız `createCheckpoint` ok:true döndüyse çağrılmalı (temiz
 * başlangıç garantisi → yalnız fix'in değişiklikleri geri alınır).
 */
export async function restoreCheckpoint(projectRoot: string, ref: string): Promise<boolean> {
  if (!/^[0-9a-f]{4,40}$/i.test(ref)) {
    throw new GitError(`invalid checkpoint ref: ${ref}`);
  }
  const excludePathspecs = ROLLBACK_EXCLUDES.map((p) => `:(exclude)${p}`);
  const co = await runGitWrite(projectRoot, ["checkout", ref, "--", ".", ...excludePathspecs]);
  const cleanArgs = ["clean", "-fd"];
  for (const p of ROLLBACK_EXCLUDES) {
    cleanArgs.push("-e", p);
  }
  const cl = await runGitWrite(projectRoot, cleanArgs);
  const ok = co.code === 0 && cl.code === 0;
  if (!ok) {
    // restoreCheckpoint başarısız (sessiz-fallback denetimi): co/cl stderr'i yutuluyordu → caller false
    // alır ama NEDEN bilmez (rollback eksik = repo bozuk kalabilir). Görünür kıl.
    log.error("git", "restoreCheckpoint başarısız — rollback eksik olabilir (repo bozuk kalabilir)", {
      coCode: co.code,
      clCode: cl.code,
      stderr: `${co.stderr ?? ""} ${cl.stderr ?? ""}`.trim().slice(0, 200),
    });
  }
  return ok;
}

/**
 * SALT OKUR (2026-11-27): `restoreCheckpoint(ref)` koşsaydı ne olurdu? `git clean -fdn` (aynı hariçlerle, KURU koşu)
 * silinecek izlenmeyen yolları verir (dizinler `/` ile biter); `git diff --name-only ref` geri yazılacak izlenen
 * dosyaları, `git ls-tree -r ref` ref'teki dosyaları verir. Toplu silme emniyeti ve geri alma raporu için. Okunamazsa null (çağıran kuşkuda geri almaz).
 */
export async function previewRestoreCheckpoint(
  projectRoot: string,
  ref: string,
): Promise<{ removed: string[]; rewritten: string[]; atRef: string[] } | null> {
  if (!/^[0-9a-f]{4,40}$/i.test(ref)) return null;
  try {
    // core.quotepath=off: ASCII dışı adlar tırnaklı/kaçışlı yazılmasın (proje dosya listesiyle karşılaştırılıyor).
    const cleanArgs = ["-c", "core.quotepath=off", "clean", "-fdn"];
    for (const p of ROLLBACK_EXCLUDES) cleanArgs.push("-e", p);
    const cl = await runGit(projectRoot, cleanArgs);
    if (cl.code !== 0) return null;
    const removed = cl.stdout
      .split("\n")
      .map((l) => /^Would remove (.+)$/.exec(l.trim())?.[1])
      .filter((p): p is string => Boolean(p));
    const excludePathspecs = ROLLBACK_EXCLUDES.map((p) => `:(exclude)${p}`);
    const df = await runGit(projectRoot, ["-c", "core.quotepath=off", "diff", "--name-only", "--relative", ref, "--", ".", ...excludePathspecs]);
    if (df.code !== 0) return null;
    const rewritten = df.stdout.split("\n").map((l) => l.trim()).filter(Boolean);
    // ref'te izlenen dosyalar: geri yükleme bunları geri getirir (toplu silme emniyeti "yedekte kod var mı" diye bakar).
    const ls = await runGit(projectRoot, ["-c", "core.quotepath=off", "ls-tree", "-r", "--name-only", ref]);
    if (ls.code !== 0) return null;
    const atRef = ls.stdout.split("\n").map((l) => l.trim()).filter(Boolean);
    return { removed, rewritten, atRef };
  } catch {
    return null;
  }
}

/** Bir yolun `.mycl`/`error_folder` (MyCL state + hata kataloğu) ya da Python ortamı altında mı (bugünkü kural, prompt 86). */
function isMyclOrEnvPath(file: string): boolean {
  return (
    ROLLBACK_EXCLUDES.some((ex) => file === ex || file.startsWith(`${ex}/`)) ||
    file.split("/").some((s) => SCOPE_EXCLUDED_SEGMENTS.has(s))
  );
}

/**
 * SAF (prompt 166): "bu istekte değişenler" KAPSAMI dışında mı — bugünkü kural + kaynak olmayan dizin (derleme çıktısı,
 * bağımlılık …; `file-classify.ts` `inNonSourceDir`). Yalnız kapsam tüketicileri (Faz 9 taraması, yoklama, devs-finalize,
 * kapsamlı kapılar) kullanır; güvenlik denetimleri (silinen test, test düzeneği gevşetme, önce kırmızı, paralel birleştirme,
 * gerçek uygulama kapısı) bugünkü kuralla kalır — orada bir dosyayı görmemek sessiz kayıp olurdu.
 */
export function isExcludedScopePath(file: string): boolean {
  return isMyclOrEnvPath(file) || inNonSourceDir(file);
}

/**
 * Değişen dosyaları döndürür (scoped mekanik gate'ler için "değişen kapsam").
 * `since` (bir commit sha) verilirse working tree'nin o commit'ten bu yana
 * değişenleri (fix checkpoint'i = temiz HEAD → tam fix değişiklikleri); yoksa
 * HEAD'den bu yana working-tree değişiklikleri. Untracked (yeni) dosyalar da
 * dahil. `.mycl` + `error_folder` hariç. Yollar projectRoot-relative.
 *
 * Fail-safe: git repo değil / hata → boş array (kanıt opsiyonel; scope boşsa
 * caller tüm-proje fallback yapar — asla "temiz" varsayma).
 */
export async function getChangedFiles(
  projectRoot: string,
  since?: string,
  /** Prompt 166: true → kapsam dışlaması (derleme çıktısı vb. de atılır); yoksa bugünkü kural (güvenlik denetimleri). */
  opts?: {
    sourceScope?: boolean;
    /** Prompt 174 B: git komutu düştüğünde çağrılır (boş liste "değişiklik yok" ile karışmasın; çağıran görünür yazar). */
    onFailure?: () => void;
  },
): Promise<string[]> {
  // since yalnız geçerli sha ise kullanılır (option injection engeli); değilse HEAD.
  const base = since && /^[0-9a-f]{4,40}$/i.test(since) ? since : "HEAD";
  const files = new Set<string>();

  let anyFailed = false;
  // Tracked değişiklikler: working tree (staged + unstaged) vs base.
  // `core.quotepath=off`: ASCII dışı yollar tırnaksız ve kaçışsız gelsin (prompt 60 inceleme bulgusu; previewRestoreCheckpoint ile aynı).
  const diff = await runGit(projectRoot, ["-c", "core.quotepath=off", "diff", "--name-only", "--relative", base, "--"]);
  if (diff.code === 0) {
    for (const line of diff.stdout.split("\n")) {
      const f = line.trim();
      if (f.length > 0) files.add(f);
    }
  } else anyFailed = true;
  // Untracked (fix'in yeni oluşturduğu dosyalar).
  const untracked = await runGit(projectRoot, ["-c", "core.quotepath=off", "ls-files", "--others", "--exclude-standard"]);
  if (untracked.code === 0) {
    for (const line of untracked.stdout.split("\n")) {
      const f = line.trim();
      if (f.length > 0) files.add(f);
    }
  } else anyFailed = true;

  // KISMİ başarısızlık tehlikesi (sessiz-fallback denetimi): diff geçip ls-files başarısız olursa elde
  // untracked'siz PARTIAL bir küme kalır; boş olmadığı için caller full-fallback yapmaz → yeni runtime
  // dosyaları taranmadan gate geçer (false-green). Herhangi biri başarısızsa küme GÜVENİLMEZ → boş dön
  // (caller tüm-proje fallback yapar = "kuşkuda full") + GÖRÜNÜR log (asla partial-scope ile daraltma).
  if (anyFailed) {
    log.error("git", "getChangedFiles: git komutu başarısız → değişen-dosya kümesi güvenilmez, tüm-proje fallback", {
      diffCode: diff.code,
      untrackedCode: untracked.code,
      stderr: `${diff.stderr ?? ""} ${untracked.stderr ?? ""}`.trim().slice(0, 200),
    });
    opts?.onFailure?.();
    return [];
  }
  return [...files].filter((f) => !(opts?.sourceScope ? isExcludedScopePath(f) : isMyclOrEnvPath(f)));
}

/**
 * since-ref'ten BU ANA kadar tracked dosyaların birleşik (unified, context'siz) diff'i.
 * Faz 8 repro-gate'in "static-only change" (tip-only/ölü-kod) sınıflandırması satır-seviyesi
 * içerik ister (getChangedFiles yalnız yol verir). since geçerli sha değilse HEAD. Hata → "" (fail-soft).
 * NOT: `git diff` UNTRACKED (yeni) dosyaları İÇERMEZ — yeni dosya = olası runtime kod → caller
 * static-only saymamalı (getChangedFiles untracked'ı listeler; fark = yeni dosya).
 *
 * `paths` (opsiyonel): diff'i bu GÖRELİ yollara daraltır (`--` sonrası → seçenek
 * enjeksiyonu imkansız). Mutlak veya `..` içeren yol = güvenilmez girdi → ""
 * (fail-safe: caller static-only sayamaz, repro zorunlu kalır).
 * MAHKEME FIX (D, 2026-07-16): `--literal-pathspecs` — Next.js tarzı `[slug]`
 * dizin adları git pathspec glob'u olarak yorumlanıp İLGİSİZ dosyaları
 * (`app/s/page.tsx`) diff'e katıyordu; literal mod glob yorumunu kapatır.
 */
export async function getDiffSinceRef(
  projectRoot: string,
  since?: string,
  paths?: string[],
): Promise<string> {
  const base = since && /^[0-9a-f]{4,40}$/i.test(since) ? since : "HEAD";
  const args = ["diff", "--unified=0", "--relative", base, "--"];
  if (paths && paths.length > 0) {
    const invalid = paths.filter((p) => isAbsolute(p) || p.split(/[\\/]/).includes(".."));
    if (invalid.length > 0) {
      log.error("git", "getDiffSinceRef: güvenilmez path girdisi → boş diff (fail-safe)", {
        invalid: invalid.slice(0, 5),
      });
      return "";
    }
    args.unshift("--literal-pathspecs"); // global bayrak — alt komuttan ÖNCE gelmeli
    args.push(...paths);
  }
  const r = await runGit(projectRoot, args).catch(() => null);
  return r && r.code === 0 ? r.stdout : "";
}

/**
 * Paralel codegen için İZOLE çalışma kopyası (git worktree): `<projectRoot>/.mycl/worktrees/<id>`'de
 * mevcut HEAD'den detached bir worktree kurar → worker burada kendi modülünü yazar (diğerlerinden izole).
 * Başarısızsa null döner → caller SERİ yola düşer (fail-closed). git repo değil / worktree desteklenmiyorsa null.
 * Prompt 195: `base` (commit kimliği) verilirse worktree HEAD'den değil ondan kurulur — çalışma ağacının anlık görüntüsü
 * (`recordParallelBase`); MyCL'in var olan projede kaydedilmemiş işi de worktree'de görünsün. Geçersiz kimlik → null.
 */
export async function createWorktree(
  projectRoot: string,
  id: string,
  base?: string,
): Promise<{ path: string } | null> {
  if (base !== undefined && !/^[0-9a-f]{40}$/i.test(base)) {
    log.warn("git", "worktree tabanı geçersiz → seri yola düşülecek", { id });
    return null;
  }
  const safe = id.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 60) || "mod";
  const wtPath = join(projectRoot, ".mycl", "worktrees", safe);
  // Tekrar-çalıştırma güvenliği: varsa önce kaldır.
  await runGit(projectRoot, ["worktree", "remove", "--force", wtPath]).catch(() => undefined);
  const r = await runGit(projectRoot, ["worktree", "add", "--detach", wtPath, base ?? "HEAD"]);
  if (r.code !== 0) {
    log.warn("git", "worktree add başarısız → seri yola düşülecek", {
      id,
      stderr: r.stderr.slice(0, 200),
    });
    return null;
  }
  return { path: wtPath };
}

/** Worktree'yi kaldır (force) + prune. İdempotent; hata yutulur (temizlik adımı). */
export async function removeWorktree(projectRoot: string, wtPath: string): Promise<void> {
  await runGit(projectRoot, ["worktree", "remove", "--force", wtPath]).catch(() => undefined);
  await runGit(projectRoot, ["worktree", "prune"]).catch(() => undefined);
}

/**
 * SAF (prompt 161): `git diff -U0` çıktısından eklenen/değişen satır numaraları (yeni dosyadaki, 1 tabanlı) — dosya başına.
 * Hunk başlığı `@@ -a,b +c,d @@`: c..c+d-1 (d yoksa 1; d=0 yalnız silme → satır yok).
 */
export function parseAddedLines(diff: string): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  let file: string | null = null;
  for (const line of diff.split("\n")) {
    const q = /^\+\+\+ "((?:[^"\\]|\\.)*)"\t?$/.exec(line);
    if (q) {
      // İnceleme bulgusu: satır sonu, sekme, tırnak ya da ters bölü içeren adları git C kaçışıyla tırnağa alır (quotepath=off olsa da).
      const name = unquoteGitPath(q[1]!);
      file = name.startsWith("b/") ? name.slice(2) : name;
      continue;
    }
    const f = /^\+\+\+ (?:b\/)?(.+?)\t?$/.exec(line);
    if (f) {
      file = f[1] === "/dev/null" ? null : f[1]!;
      continue;
    }
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (h && file) {
      const start = Number(h[1]);
      const count = h[2] === undefined ? 1 : Number(h[2]);
      const set = out.get(file) ?? new Set<number>();
      for (let i = 0; i < count; i++) set.add(start + i);
      out.set(file, set);
    }
  }
  return out;
}

/**
 * Prompt 161: bu işte eklenen/değişen satırlar (yalnız verilen dosyalar). `since` geçerli sha ise o, değilse HEAD'e karşı;
 * izlenmeyen (yeni) dosyanın bütün satırları. Git yoksa ya da komut düşerse null → çağıran bütün satırları aday sayar.
 */
export async function getChangedLineNumbers(
  projectRoot: string,
  since: string | undefined,
  files: readonly string[],
): Promise<Map<string, Set<number>> | null> {
  if (files.length === 0) return new Map();
  const base = since && /^[0-9a-f]{4,40}$/i.test(since) ? since : "HEAD";
  // Önekler sabit (kullanıcının `diff.mnemonicPrefix`/`noprefix` ayarı anahtarı bozmasın); dış fark aracı yok (inceleme bulgusu).
  const diff = await runGit(projectRoot, [
    "-c", "core.quotepath=off", "diff", "-U0", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/",
    "--relative", base, "--", ...files,
  ]);
  if (diff.code !== 0) return null;
  const out = parseAddedLines(diff.stdout);
  const untracked = await runGit(projectRoot, ["-c", "core.quotepath=off", "ls-files", "--others", "--exclude-standard", "--", ...files]);
  if (untracked.code !== 0) return null;
  for (const raw of untracked.stdout.split("\n")) {
    const f = raw.trim();
    if (!f) continue;
    const text = await readFile(join(projectRoot, f), "utf-8").catch(() => null);
    if (text === null) continue;
    out.set(f, new Set(text.split("\n").map((_, i) => i + 1)));
  }
  return out;
}

// ───────── Prompt 165: İSTEK TABANI (bu istekte değişenler) ─────────
// Kanıt: MyCL projeye yalnız bir kez commit atıyor ("MyCL baseline"); HEAD ilk açılışta kalıyor, sonradan yazılan her şey kalıcı
// olarak "değişmiş ya da izlenmeyen" görünüyordu → Faz 9 her istekte bütün projeyi taradı (veteriner-uzun-140: istek 7'de
// 26 dosya tarandı, yazılan 1). Artık istek başında projenin O ANKİ hâli bir git ağacı olarak kaydedilir ve "bu istekte
// değişenler" bu ağaçla şimdiki ağacın farkıdır. HEAD'e, dallara, kullanıcının indeksine, çalışma dosyalarına ve stash'e
// dokunulmaz: ağaç GEÇİCİ bir indeksle (`GIT_INDEX_FILE`) kurulur; commit nesnesi yalnız özel bir ref altında tutulur.

/** İstek tabanının ref'i (dal değil; `git log`/`status`'ta görünmez; çöp toplama nesneyi silmez). */
export const ITERATION_BASE_REF = "refs/mycl/iteration-base";

/**
 * Ağaca GİRMEYENLER (kullanıcının `.gitignore`u eksik olsa bile): sırlar, MyCL'in kendi dosyaları, hata klasörü, bağımlılıklar.
 * `.gitignore`un dışladıkları `git add` tarafından zaten eklenmez.
 */
export const SNAPSHOT_EXCLUDES = [
  ":(exclude,glob)**/.env",
  ":(exclude,glob)**/.env.*",
  ":(exclude,glob)**/.mycl/**",
  ":(exclude,glob)**/error_folder/**",
  ":(exclude,glob)**/node_modules/**",
  // İnceleme bulguları: Python ortamları (eski yolun `isExcludedScopePath` dışlamasıyla aynı küme; prompt 86) ve yaygın sır
  // dosyaları da kullanıcının nesne deposuna ve özel ref'e girmesin.
  ":(exclude,glob)**/.venv/**",
  ":(exclude,glob)**/venv/**",
  ":(exclude,glob)**/site-packages/**",
  ":(exclude,glob)**/__pycache__/**",
  ":(exclude,glob)**/*.pem",
  ":(exclude,glob)**/*.key",
  ":(exclude,glob)**/*.p12",
  ":(exclude,glob)**/*.pfx",
  ":(exclude,glob)**/id_rsa*",
  ":(exclude,glob)**/credentials.json",
  ":(exclude,glob)**/secrets.json",
];

/** Anlık görüntü adımlarında deponun kancaları çalışmasın (`post-index-change` geçici indekste de tetikleniyordu). */
const NO_HOOKS = ["-c", "core.hooksPath=/dev/null"];

/**
 * Gerçek indeksi geçici indekse kopyalar ve kopyanın zamanını gerçek indeksinkine eşitler (prompt 200, CI kanıtı). Git, indeks
 * dosyasının zamanıyla aynı saniyede değişmiş görünen dosyayı içerikten yeniden okur ("racy git"). Kopyanın zamanı tazelenirse
 * (yalnız `copyFile`), indeksin yazıldığı saniyede aynı boyutta değişen dosya değişmemiş sayılır ve anlık görüntüye eski hâli
 * girer. CI'da `phase-9-regression-lens` testinin "girdi B" senaryosunda aynı ölçümün ilk çağrısı değişen eski testi gördü,
 * ikincisi kaçırdı (olası neden bu; düzenek `post-review-check.test.ts` içinde kesin olarak sınanır).
 * Gerçek indeks yoksa (boş depo) geçici indeks boş başlar. Zaman eşitlenemezse kopya silinir ve geçici indeks boş başlar: her
 * dosya içerikten okunur (yavaş ama doğru).
 */
async function copyIndexKeepingTime(realAbs: string, tmpIndex: string): Promise<void> {
  let st: { atime: Date; mtime: Date };
  try {
    st = await stat(realAbs);
  } catch {
    return; // gerçek indeks yok (boş depo)
  }
  try {
    await copyFile(realAbs, tmpIndex);
    // Date milisaniyeye yuvarlar (aşağı): kopyanın zamanı gerçek indeksinkinden ileri geçmez, kuşkulu girdi içerikten okunur.
    await utimes(tmpIndex, st.atime, st.mtime);
  } catch {
    await rm(tmpIndex, { force: true }).catch(() => undefined);
  }
}

/**
 * Projenin şimdiki hâlinin ağacı (sha) — geçici indeksle. Gerçek indeks geçici dosyaya KOPYALANIR (değişmeyen dosyalar
 * yeniden okunmasın; kopyanın zamanı gerçek indeksinkine eşitlenir, `copyIndexKeepingTime`), `git add -A -- . <dışlamalar>`
 * ile güncellenir, dışlanan yollar geçici indeksten çıkarılır (`git rm --cached`), `git write-tree`. Geçici dosyalar `finally`
 * içinde silinir. Başarısızsa null + neden.
 */
export async function snapshotWorkTree(projectRoot: string): Promise<{ tree: string } | { error: string }> {
  const tmpIndex = join(tmpdir(), `mycl-index-${randomUUID()}`);
  const env = { GIT_INDEX_FILE: tmpIndex };
  try {
    const idx = await runGit(projectRoot, ["rev-parse", "--git-path", "index"]);
    if (idx.code !== 0) return { error: `git rev-parse exit ${idx.code}: ${idx.stderr.slice(0, 120)}` };
    const realIndex = idx.stdout.trim();
    const realAbs = isAbsolute(realIndex) ? realIndex : join(projectRoot, realIndex);
    await copyIndexKeepingTime(realAbs, tmpIndex);
    const add = await runGit(projectRoot, [...NO_HOOKS, "add", "-A", "--", ".", ...SNAPSHOT_EXCLUDES], env);
    if (add.code !== 0) return { error: `git add exit ${add.code}: ${add.stderr.slice(0, 120)}` };
    // Kopyalanan gerçek indeksten gelen (izlenen) dışlanmış yollar da çıkar (ör. kullanıcının izlediği `.env`).
    const rmc = await runGit(
      projectRoot,
      [...NO_HOOKS, "rm", "-r", "--cached", "-f", "-q", "--ignore-unmatch", "--", ...SNAPSHOT_EXCLUDES.map((x) => x.replace("(exclude,glob)", "(glob)"))],
      env,
    );
    if (rmc.code !== 0) return { error: `git rm --cached exit ${rmc.code}: ${rmc.stderr.slice(0, 120)}` };
    const wt = await runGit(projectRoot, [...NO_HOOKS, "write-tree"], env);
    if (wt.code !== 0) return { error: `git write-tree exit ${wt.code}: ${wt.stderr.slice(0, 120)}` };
    return { tree: wt.stdout.trim() };
  } catch (e) {
    return { error: String(e).slice(0, 160) };
  } finally {
    await rm(tmpIndex, { force: true }).catch(() => undefined);
    await rm(`${tmpIndex}.lock`, { force: true }).catch(() => undefined);
  }
}

/**
 * İstek tabanını kaydeder: şimdiki ağaç → MyCL kimliğiyle commit nesnesi (`commit-tree`, ebeveynsiz) → `refs/mycl/iteration-base`.
 * Git deposu değilse ya da bir adım düşerse neden döner (çağıran görünür yazar, eski yol çalışır).
 */
export async function recordIterationBase(
  projectRoot: string,
  iterationTs: number,
): Promise<{ ok: true; ref: string; files: number } | { ok: false; reason: string }> {
  return recordWorkTreeRef(projectRoot, ITERATION_BASE_REF, iterationBaseMessage(iterationTs));
}

/** İstek tabanı commit'inin iletisi — kaydın ve `iterationBaseOfRequest` aramasının tek kaynağı. */
function iterationBaseMessage(iterationTs: number): string {
  return `MyCL iteration base ${iterationTs}`;
}

/**
 * Prompt 232: kuyruğa dönüp yeniden başlayan işin ilk denemesindeki istek tabanı — `refs/mycl/iteration-base` hâlâ o isteğin
 * (`requestTs`) kaydını gösteriyorsa onun sha'sı. Arada başka bir istek taban kaydettiyse (ref başka isteğin), ref yoksa ya da
 * okunamazsa neden döner (çağıran bugünkü gibi bu denemenin başındaki ağacı kaydeder).
 */
export async function iterationBaseOfRequest(
  projectRoot: string,
  requestTs: number,
): Promise<{ ok: true; ref: string } | { ok: false; reason: string }> {
  try {
    const r = await runGit(projectRoot, ["for-each-ref", "--format=%(objectname) %(contents:subject)", ITERATION_BASE_REF]);
    if (r.code !== 0) return { ok: false, reason: `git for-each-ref exit ${r.code}: ${r.stderr.slice(0, 120)}` };
    const line = r.stdout.split("\n").find((l) => l.trim().length > 0);
    if (!line) return { ok: false, reason: "istek tabanı kaydı yok" };
    const sp = line.indexOf(" ");
    const ref = sp > 0 ? line.slice(0, sp) : line.trim();
    const subject = sp > 0 ? line.slice(sp + 1).trim() : "";
    if (!/^[0-9a-f]{40}$/i.test(ref)) return { ok: false, reason: "istek tabanı kaydı okunamadı" };
    if (subject !== iterationBaseMessage(requestTs)) return { ok: false, reason: "ilk denemeden sonra başka bir istek taban kaydetti" };
    return { ok: true, ref };
  } catch (e) {
    return { ok: false, reason: String(e).slice(0, 160) };
  }
}

/** Prompt 167: Faz 6 arayüz onayı anındaki proje ağacı (onaydan sonra arayüz değişti mi). */
export const UI_REVIEW_BASE_REF = "refs/mycl/ui-review-base";

/** Prompt 167: onay anının ağacını kaydeder (istek tabanıyla aynı yol; kullanıcının deposuna dokunulmaz). */
export async function recordUiReviewBase(
  projectRoot: string,
  iterationTs: number,
): Promise<{ ok: true; ref: string; files: number } | { ok: false; reason: string }> {
  return recordWorkTreeRef(projectRoot, UI_REVIEW_BASE_REF, `MyCL UI review base ${iterationTs}`);
}

/** Prompt 195: paralel kümenin kod yazımı başlamadan önceki proje ağacı (worktree'lerin tabanı ve kümede eklenen satırlar). */
export const PARALLEL_BASE_REF = "refs/mycl/parallel-base";

/**
 * Prompt 195: çalışma ağacının anlık görüntüsü (istek tabanıyla aynı yol; HEAD, dallar ve kullanıcının indeksi değişmez) →
 * `refs/mycl/parallel-base`. Parçaların worktree'leri bundan kurulur: MyCL var olan projede commit atmadığı için HEAD'den kurulan
 * worktree önceki parçaların arayüz dosyalarını ve projenin kaydedilmemiş işini görmezdi.
 */
export async function recordParallelBase(
  projectRoot: string,
  ts: number,
): Promise<{ ok: true; ref: string; files: number } | { ok: false; reason: string }> {
  return recordWorkTreeRef(projectRoot, PARALLEL_BASE_REF, `MyCL parallel base ${ts}`);
}

/** Prompt 200: risk incelemesinin (Faz 9 ya da akış sonundaki odaklı incelemesi) en son gördüğü proje ağacı. */
export const RISK_REVIEW_BASE_REF = "refs/mycl/risk-review-base";

/**
 * Prompt 200: risk incelemesinin gördüğü ağacı kaydeder (istek tabanıyla aynı yol; kullanıcının deposuna dokunulmaz). Akış sonunda
 * bu ağaçtan bu yana değişen ürün satırları, yani Faz 9'dan sonra yapılan düzeltmelerin farkı, odaklı incelemeye girer.
 */
export async function recordRiskReviewBase(
  projectRoot: string,
  ts: number,
): Promise<{ ok: true; ref: string; files: number } | { ok: false; reason: string }> {
  return recordWorkTreeRef(projectRoot, RISK_REVIEW_BASE_REF, `MyCL risk review base ${ts}`);
}

/** Şimdiki ağacı (geçici indeksle) MyCL kimliğiyle ebeveynsiz bir commit nesnesine sarar ve verilen özel ref altına yazar. */
async function recordWorkTreeRef(
  projectRoot: string,
  refName: string,
  message: string,
): Promise<{ ok: true; ref: string; files: number } | { ok: false; reason: string }> {
  try {
    if (!(await isGitRepo(projectRoot))) return { ok: false, reason: "git deposu değil" };
  } catch (e) {
    return { ok: false, reason: `git durumu okunamadı: ${String(e).slice(0, 100)}` };
  }
  const snap = await snapshotWorkTree(projectRoot);
  if ("error" in snap) return { ok: false, reason: snap.error };
  try {
    const ct = await runGit(projectRoot, [...MYCL_GIT_IDENTITY, "commit-tree", snap.tree, "-m", message]);
    if (ct.code !== 0) return { ok: false, reason: `git commit-tree exit ${ct.code}: ${ct.stderr.slice(0, 120)}` };
    const ref = ct.stdout.trim();
    const up = await runGit(projectRoot, ["update-ref", refName, ref]);
    if (up.code !== 0) return { ok: false, reason: `git update-ref exit ${up.code}: ${up.stderr.slice(0, 120)}` };
    const ls = await runGit(projectRoot, ["ls-tree", "-r", "--name-only", snap.tree]);
    const files = ls.code === 0 ? ls.stdout.split("\n").filter((l) => l.trim()).length : 0;
    return { ok: true, ref, files };
  } catch (e) {
    return { ok: false, reason: String(e).slice(0, 160) };
  }
}

/**
 * Tabandan bu yana EKLENEN ve DEĞİŞEN dosyalar (silinenler hariç) ve eklenen/değişen satır numaraları — taban commit'inin ağacı
 * ile şimdiki ağaç (aynı yolla kurulur) karşılaştırılır; "izlenmeyen dosya" kavramı yok. Yollar `projectRoot`'a göreli.
 * Taban nesnesi yoksa ya da bir adım düşerse neden döner.
 */
export async function changedSinceIterationBase(
  projectRoot: string,
  baseRef: string,
): Promise<{ ok: true; files: string[]; lines: Map<string, Set<number>> } | { ok: false; reason: string }> {
  if (!/^[0-9a-f]{40}$/i.test(baseRef)) return { ok: false, reason: "taban kimliği geçersiz" };
  try {
    const has = await runGit(projectRoot, ["cat-file", "-e", `${baseRef}^{commit}`]);
    if (has.code !== 0) return { ok: false, reason: "taban nesnesi bulunamadı" };
    const snap = await snapshotWorkTree(projectRoot);
    if ("error" in snap) return { ok: false, reason: snap.error };
    const common = ["-c", "core.quotepath=off", "diff", "--no-color", "--no-ext-diff", "--no-renames", "--diff-filter=AM", "--relative"];
    const names = await runGit(projectRoot, [...common, "--name-only", "-z", `${baseRef}^{tree}`, snap.tree]);
    if (names.code !== 0) return { ok: false, reason: `git diff exit ${names.code}: ${names.stderr.slice(0, 120)}` };
    // Eski yolla aynı kapsam dışlaması (MyCL dosyaları, Python ortamları …; `isExcludedScopePath`).
    const files = names.stdout.split("\0").filter((f) => f.length > 0 && !isExcludedScopePath(f));
    const diff = await runGit(projectRoot, [...common, "-U0", "--src-prefix=a/", "--dst-prefix=b/", `${baseRef}^{tree}`, snap.tree]);
    if (diff.code !== 0) return { ok: false, reason: `git diff exit ${diff.code}: ${diff.stderr.slice(0, 120)}` };
    const lines = parseAddedLines(diff.stdout);
    for (const k of [...lines.keys()]) if (isExcludedScopePath(k)) lines.delete(k);
    return { ok: true, files, lines };
  } catch (e) {
    return { ok: false, reason: String(e).slice(0, 160) };
  }
}

/**
 * Prompt 177: istek tabanından bu yana eklenen ya da değişen satırlar, taşıma ve kopya tespitiyle (`-M -C --find-copies-harder`):
 * bu istekte taşınan ya da eski bir dosyadan kopyalanan dosyada yalnız kaynağına göre değişen satırlar döner (tamamı "yeni"
 * sayılmaz). Anahtar dosyanın şimdiki yoludur; değişmeden taşınan dosyanın kaydı yoktur. Kapsam dışlaması `changedSinceIterationBase`
 * ile aynı.
 */
export async function addedLinesSinceRefWithCopies(
  projectRoot: string,
  baseRef: string,
): Promise<{ ok: true; lines: Map<string, Set<number>> } | { ok: false; reason: string }> {
  if (!/^[0-9a-f]{40}$/i.test(baseRef)) return { ok: false, reason: "taban kimliği geçersiz" };
  try {
    const snap = await snapshotWorkTree(projectRoot);
    if ("error" in snap) return { ok: false, reason: snap.error };
    const diff = await runGit(projectRoot, [
      "-c", "core.quotepath=off", "diff", "--no-color", "--no-ext-diff", "-M", "-C", "--find-copies-harder", "--diff-filter=ACMR",
      "--relative", "-U0", "--src-prefix=a/", "--dst-prefix=b/", `${baseRef}^{tree}`, snap.tree,
    ]);
    if (diff.code !== 0) return { ok: false, reason: `git diff exit ${diff.code}: ${diff.stderr.slice(0, 120)}` };
    // Dosya sayısı `diff.renameLimit`i aşınca git kopya aramasını daraltır (yalnız uyarı, çıkış 0): kopyalanan eski dosya
    // bütünüyle "yeni" görünürdü. Uyarı ölçülemedi sayılır (sessiz geri düşüş yok).
    if (/too many files|renameLimit/i.test(diff.stderr)) {
      return { ok: false, reason: `taşıma ve kopya tespiti daraldı: ${diff.stderr.trim().slice(0, 120)}` };
    }
    const lines = parseAddedLines(diff.stdout);
    for (const k of [...lines.keys()]) if (isExcludedScopePath(k)) lines.delete(k);
    return { ok: true, lines };
  } catch (e) {
    return { ok: false, reason: String(e).slice(0, 160) };
  }
}

/** Prompt 173: tabandan bu yana değişen bir dosya — durum ve satır sayıları (ikili dosyada sayılar null). */
export interface StatusChange {
  path: string;
  status: "A" | "M" | "D";
  added: number | null;
  deleted: number | null;
}

/**
 * SAF (prompt 173): `git diff --name-status -z` ve `git diff --numstat -z` (ikisi de `--no-renames`) çıktılarını birleştirir.
 * Yalnız A/M/D durumları alınır (tür değişimi gibi öteki durumlar M sayılır); `isExcludedScopePath` aynı kapsam dışlaması.
 */
export function parseStatusChanges(nameStatusZ: string, numstatZ: string): StatusChange[] {
  const counts = new Map<string, { added: number | null; deleted: number | null }>();
  // numstat -z: "<eklenen>\t<silinen>\t<yol>\0" — ikili dosyada sayılar "-".
  for (const rec of numstatZ.split("\0")) {
    const m = /^(-|\d+)\t(-|\d+)\t(.+)$/s.exec(rec);
    if (!m) continue;
    counts.set(m[3]!, { added: m[1] === "-" ? null : Number(m[1]), deleted: m[2] === "-" ? null : Number(m[2]) });
  }
  // name-status -z: "<durum>\0<yol>\0" çiftleri.
  const parts = nameStatusZ.split("\0");
  const out: StatusChange[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const code = parts[i]!.trim().charAt(0);
    const path = parts[i + 1]!;
    if (!code || !path || isExcludedScopePath(path)) continue;
    const status: StatusChange["status"] = code === "A" ? "A" : code === "D" ? "D" : "M";
    const c = counts.get(path) ?? { added: null, deleted: null };
    out.push({ path, status, ...c });
  }
  return out;
}

/** SAF (prompt 246): `git diff --numstat -z` çıktısının toplamı (ikili dosyanın "-" sayıları atlanır, dosya sayılır). */
export function sumNumstat(numstatZ: string): { added: number; deleted: number; files: number; paths: string[] } {
  let added = 0;
  let deleted = 0;
  const paths: string[] = [];
  for (const rec of numstatZ.split("\0")) {
    const m = /^(-|\d+)\t(-|\d+)\t(.+)$/s.exec(rec);
    if (!m) continue;
    paths.push(m[3]!);
    if (m[1] !== "-") added += Number(m[1]);
    if (m[2] !== "-") deleted += Number(m[2]);
  }
  return { added, deleted, files: paths.length, paths };
}

/**
 * Prompt 246: iki çalışma ağacı görüntüsü (`snapshotWorkTree`) arasındaki eklenen ve silinen satırlar. Faz 8 dilim kaydı okur;
 * düşerse neden döner (kayıt "ölçülemedi" yazar, sessiz sıfır yok).
 */
export async function lineDeltaBetweenTrees(
  projectRoot: string,
  before: string,
  after: string,
): Promise<{ ok: true; added: number; deleted: number; files: number; paths: string[] } | { ok: false; reason: string }> {
  try {
    const r = await runGit(projectRoot, ["-c", "core.quotepath=off", "diff", "--no-color", "--no-ext-diff", "--no-renames", "--numstat", "-z", before, after]);
    if (r.code !== 0) return { ok: false, reason: `git diff exit ${r.code}: ${r.stderr.slice(0, 120)}` };
    return { ok: true, ...sumNumstat(r.stdout) };
  } catch (e) {
    return { ok: false, reason: String(e).slice(0, 160) };
  }
}

/**
 * Prompt 173: tabandan (istek tabanı commit'i) bu yana EKLENEN, DEĞİŞEN ve SİLİNEN dosyalar, durum ve satır sayılarıyla —
 * `changedSinceIterationBase` ile aynı karşılaştırma (taban ağacı ↔ şimdiki ağaç). Faz 9'un "eski testler değişti mi"
 * girdisi bunu okur. Taban yoksa ya da bir adım düşerse neden döner.
 */
export async function statusChangesSinceIterationBase(
  projectRoot: string,
  baseRef: string,
): Promise<{ ok: true; changes: StatusChange[] } | { ok: false; reason: string }> {
  if (!/^[0-9a-f]{40}$/i.test(baseRef)) return { ok: false, reason: "taban kimliği geçersiz" };
  try {
    const has = await runGit(projectRoot, ["cat-file", "-e", `${baseRef}^{commit}`]);
    if (has.code !== 0) return { ok: false, reason: "taban nesnesi bulunamadı" };
    const snap = await snapshotWorkTree(projectRoot);
    if ("error" in snap) return { ok: false, reason: snap.error };
    const common = ["-c", "core.quotepath=off", "diff", "--no-color", "--no-ext-diff", "--no-renames", "--relative"];
    const ns = await runGit(projectRoot, [...common, "--name-status", "-z", `${baseRef}^{tree}`, snap.tree]);
    if (ns.code !== 0) return { ok: false, reason: `git diff exit ${ns.code}: ${ns.stderr.slice(0, 120)}` };
    const num = await runGit(projectRoot, [...common, "--numstat", "-z", `${baseRef}^{tree}`, snap.tree]);
    if (num.code !== 0) return { ok: false, reason: `git diff exit ${num.code}: ${num.stderr.slice(0, 120)}` };
    return { ok: true, changes: parseStatusChanges(ns.stdout, num.stdout) };
  } catch (e) {
    return { ok: false, reason: String(e).slice(0, 160) };
  }
}

/** SAF: git'in C kaçışlı yolunu çözer (`\\n`, `\\t`, `\\"`, `\\\\`, sekizlik bayt `\\NNN` → UTF-8). */
export function unquoteGitPath(s: string): string {
  const bytes: number[] = [];
  const map: Record<string, number> = { n: 10, t: 9, r: 13, '"': 34, "\\": 92, a: 7, b: 8, f: 12, v: 11 };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (ch === "\\" && i + 1 < s.length) {
      const nx = s[i + 1]!;
      if (/[0-7]/.test(nx) && /^[0-7]{3}$/.test(s.slice(i + 1, i + 4))) {
        bytes.push(parseInt(s.slice(i + 1, i + 4), 8));
        i += 3;
        continue;
      }
      if (map[nx] !== undefined) {
        bytes.push(map[nx]!);
        i += 1;
        continue;
      }
    }
    for (const b of Buffer.from(ch, "utf-8")) bytes.push(b);
  }
  return Buffer.from(bytes).toString("utf-8");
}
