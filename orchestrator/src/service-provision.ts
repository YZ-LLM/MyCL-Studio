// service-provision — çalıştırırken app'in RUNTIME servis bağımlılığını (DB/cache) tespit et + tamamlamaya çalış.
//
// Neden (YZLLM 2026-07-14, "MyCL stack'i biliyor; çalıştırırken ona göre davranmalı, eksik olanı tamamlamaya
// çalışmalı ve bana söylemeli"): Faz 5 dev-server, app bir servise (MySQL/Postgres/Mongo/Redis) bağlanamayınca
// (ECONNREFUSED) çöküyordu → MyCL dürüst duruyordu ama servisi BAŞLATMAYI denemiyordu. Bu modül: crash'ten +
// package.json'dan eksik servisi tespit eder; proje bir `docker-compose` bildirmişse `docker compose up -d` ile
// TAMAMLAMAYA çalışır (güvenli — projenin kendi bildirdiği servisler); sonra dev-server retry edilir. Compose yoksa
// veya docker yoksa: SPESİFİK + eyleme dönük rehber (jenerik "bağlantı sorunu" değil). Her adım kullanıcıya söylenir.

import { exec, spawn } from "node:child_process";
import { promisify } from "node:util";
import {
  execErrorResult,
  KILLED_AT_START_PROBE_MS,
  probeableTool,
  shellKilledCommand,
  signalKillOf,
} from "./base/mechanical-runner.js";
import { promises as fs } from "node:fs";
import { Socket } from "node:net";
import { join, resolve, relative, isAbsolute } from "node:path";
import { tryDevServerChain, type DevServerChainResult } from "./dev-server-launcher.js";
import { emitChatMessage } from "./ipc.js";
import { safeEnv } from "./safe-env.js";
import {
  allMissingDepsSignatures,
  compileMissingDepsSignatures,
  loadProfile,
  resolveCommand,
} from "./profile-loader.js";
import { loadKnownServices, type KnownService } from "./provision-services.js";
import type { StackId } from "./types.js";

/**
 * Dev-server'ı başlat; app bir servise bağlanamayıp çökerse eksik servisi TAMAMLAMAYA çalış (docker-compose) + BİR KEZ
 * retry. TEK KAYNAK — phase-5 (pipeline) VE intent-router "projeyi çalıştır" komutu bunu kullanır (drift yok). Provision
 * mesajını KENDİ emit eder (kullanıcıya "X başlatılıyor/başlatılamadı"); audit'i çağıran yapar (faz-özel event adı).
 * @returns dev-server sonucu (retry sonrası; attempts birleştirilmiş) + provision denendiyse audit-detayı.
 */
export async function launchWithProvision(
  projectRoot: string,
  candidates: Array<{ cmd: string; ports: number[] }>,
  timeoutMs: number,
  opts: { stackId?: StackId | null; depsOnly?: boolean } = {},
): Promise<{ result: DevServerChainResult; provisionAudit?: string; installFailed?: InstallFailure }> {
  const crashOf = (r: DevServerChainResult): string =>
    r.attempts.map((a) => a.output).filter((o): o is string => !!o).join("\n---\n");
  const pkgDeps = await fs.readFile(join(projectRoot, "package.json"), "utf-8").catch(() => "");
  const auditParts: string[] = [];

  // Kurulum komutu + deps dizini PROFİLDEN — TEK KAYNAK (KATI #1, hardcode YOK; stack-bağımsız). stackId çağırandan
  // TAZE detectStack ile gelir. Global cache kullanan stack'ler (go/rust, poetry/uv) deps_dir bildirmez → proaktif atlanır;
  // python-pip projenin `.venv`'ini bildirir (prompt 86).
  const profile = opts.stackId ? await loadProfile(opts.stackId) : null;
  const installCmd = resolveCommand(profile, "install");
  const depsDir = profile?.deps_dir ?? null;
  let installFailed: InstallFailure | undefined;
  const runInstall = async (startMsg: string): Promise<boolean> => {
    if (!installCmd) return false;
    emitChatMessage("system", startMsg); // kullanıcı beklerken NE olduğunu ANINDA görsün (başlarken + bitince).
    // depsDir geçir → kurulum "bozuk dizin" (ENOTEMPTY, yarım kurulum kalıntısı) ile düşerse temizle+yeniden kur.
    const inst = await tryInstallDeps(projectRoot, installCmd, { depsDir });
    if (inst.message) emitChatMessage("system", inst.message);
    auditParts.push(`deps-install attempted=${inst.attempted} ok=${inst.ok}`);
    if (inst.attempted && !inst.ok) {
      installFailed = { cmd: installCmd, outputTail: inst.outputTail ?? "", ...(inst.osKilled ? { osKilled: inst.osKilled } : {}) };
    }
    return inst.ok;
  };
  // 2026-11-28 (koşu 33): kurulum DÜŞTÜYSE uygulama başlatılmaz — başlatma hataları ("vite: command not found") asıl
  // nedenin sonucudur ve kullanıcıya/düzeltmeye yanlış ipucu verir. Çağıran `installFailed`'ı düşüş nedeni yapar.
  const failedInstall = (attempts: DevServerChainResult["attempts"]) => ({
    result: { ok: false, attempts } as DevServerChainResult,
    provisionAudit: auditParts.join("; "),
    installFailed,
  });

  // PROAKTİF (KATI #6 correct-by-construction, YZLLM: "bunu MyCL tespit etmeliydi" + "stack-bağımsız olmalı"):
  // app'i çalıştırmadan ÖNCE deps kurulu mu diye BAK — profilin deps_dir'i (node_modules/vendor/.dart_tool…) yok
  // ya da boşsa KUR. Crash'i BEKLEME. Dizin ADI profilden gelir (stack-bağımsız); dizin yoksa deps hiç kurulmamıştır.
  let depsHandled = false;
  if (installCmd && depsDir && (await depsDirNeedsInstall(projectRoot, depsDir))) {
    const ok = await runInstall(`📦 Bağımlılıklar kurulu değil (\`${depsDir}\` yok/boş) — \`${installCmd}\` ile kuruyorum…`);
    depsHandled = true; // kurulum denendi (başarılı ya da değil) → aşağıdaki reaktif tur TEKRAR kurmasın.
    if (!ok && installFailed) return failedInstall([]);
  }

  let result = await tryDevServerChain(projectRoot, candidates, timeoutMs);
  if (result.ok && result.handle && result.cmd) {
    return { result, provisionAudit: auditParts.length ? auditParts.join("; ") : undefined };
  }
  let crashOut = crashOf(result);

  // REAKTİF FALLBACK — proaktif YAKALAMADIYSA (non-node stack; ya da node_modules "dolu görünüp" runtime'da bir
  // paket eksikse) crash "Cannot find module"/eşdeğer imzasından tespit + kur + BİR KEZ retry. Servisten ÖNCE.
  // İmzalar PROFİLDEN (stack biliniyorsa dar tespit); profil yoksa tüm profillerin birleşimi (eski davranış).
  const depSigs = profile
    ? compileMissingDepsSignatures(profile.missing_deps_signatures ?? [])
    : await allMissingDepsSignatures();
  if (!depsHandled && detectMissingDeps(crashOut, pkgDeps, depSigs)) {
    const ok = await runInstall(`📦 Uygulama başlamadı: bağımlılıklar kurulu değil. \`${installCmd}\` ile kuruluyor…`);
    if (!ok && installFailed) return failedInstall(result.attempts);
    if (ok) {
      const retry = await tryDevServerChain(projectRoot, candidates, timeoutMs);
      result = { ...retry, attempts: [...result.attempts, ...retry.attempts] };
      if (result.ok && result.handle && result.cmd) {
        return { result, provisionAudit: auditParts.join("; ") };
      }
      // Kurulum ok ama app hâlâ çök/timeout — ROUND 2 GÜNCEL crash'i görsün (bayat "module yok" değil).
      crashOut = crashOf(retry);
    }
  }

  // ROUND 2 — EKSİK SERVİS (DB/cache). Crash'teki ECONNREFUSED :port → servis; docker-compose ile tamamla veya rehber.
  // Tablo VERİ dosyasından (services.json — yok/bozuksa THROW, görünür; KATI #4); imza eşleşmesi stack'in KENDİ
  // manifestleri üzerinde (profil manifest_files; profil yoksa package.json = eski davranış).
  // `depsOnly`: yalnız bağımlılık kurulumu istendi — SERVİS tamamlama (docker-compose ile konteyner
  // ayağa kaldırma) yapılmaz. UI incelemesi gibi yollar bu helper'ı bağımlılık garantisi için çağırır;
  // orada sessizce konteyner açmak sözleşmenin dışına taşan bir davranış genişlemesi olurdu.
  if (opts.depsOnly) {
    return { result, provisionAudit: auditParts.length ? auditParts.join("; ") : undefined };
  }

  const services = await loadKnownServices();
  const manifestText = profile ? await readManifestText(projectRoot, profile.manifest_files) : pkgDeps;
  const missing = detectMissingService(crashOut, manifestText, services);
  if (missing) {
    const prov = await tryProvisionService(projectRoot, missing);
    emitChatMessage("system", prov.message);
    auditParts.push(`${missing.name}:${missing.port} attempted=${prov.attempted} ok=${prov.ok}`);
    if (prov.ok) {
      const retry = await tryDevServerChain(projectRoot, candidates, timeoutMs);
      // attempts BİRLEŞTİR (mahkeme feedback_surface_real_error): retry fail ederse GÜNCEL çıktı görünsün.
      result = { ...retry, attempts: [...result.attempts, ...retry.attempts] };
    }
  }
  return { result, provisionAudit: auditParts.length ? auditParts.join("; ") : undefined };
}

export interface ServiceDep {
  /** Görünen ad (MySQL/PostgreSQL/...). */
  name: string;
  /** Varsayılan port. */
  port: number;
  /** Elle başlatma ipucu (compose yoksa). */
  hint: string;
}

// Servis tablosu (port/imza/ipucu) 2026-07-16'da assets/provision/services.json'a
// taşındı (generic: yeni servis = veri düzenlemesi, kod değişikliği değil; imzalar
// artık çok ekosistemli — pymysql/psycopg2/go-sql-driver dahil). provision-services.ts yükler.

/**
 * Crash çıktısı + manifest metninden (profil manifest_files birleşimi) EKSİK servisi tespit et. SAF (testli).
 * Öncelik: crash'teki `ECONNREFUSED ...:<port>` (kesin kanıt) → o porta ait servis. Yoksa null.
 * (Manifest imzası tek başına YETMEZ — servis çalışıyor olabilir; yalnız crash+port kesin eksikliği gösterir.)
 * `services` tablosu ÇAĞIRANDAN enjekte edilir (loadKnownServices) → fonksiyon saf/testli kalır.
 */
/** Kod-hatası imzaları (uncaught exception) — bunlar servis-hatası DEĞİL, Faz 0 debug'a gitmeli. */
const CODE_ERR_RE = /\b(TypeError|ReferenceError|SyntaxError|RangeError|is not a function|is not defined)\b|Cannot read propert/gi;
const CONN_ERR_RE = /\b(ECONNREFUSED|ETIMEDOUT)\b/gi;
/** Bir regex'in metindeki SON eşleşme konumu (yoksa -1). */
function lastMatchIndex(re: RegExp, s: string): number {
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  let last = -1;
  while ((m = re.exec(s)) !== null) last = m.index;
  return last;
}

export function detectMissingService(
  crashOutput: string,
  manifestText: string,
  services: readonly KnownService[],
): ServiceDep | null {
  if (!crashOutput) return null;
  // YANLIŞ-POZİTİF önleme (mahkeme): eski/kurtarılmış "ECONNREFUSED ... now connected" log'u ölümcül-hata SANMA.
  // ÖLÜMCÜL hata (process'i öldüren, çıktının SONUNDAKI uncaught exception) bağlantı-hatası MI yoksa kod-hatası MI?
  // Son kod-hatası, son bağlantı-hatasından SONRAYSA → kod çöküşü (servis değil) → null (Faz 0 debug).
  const lastConn = lastMatchIndex(CONN_ERR_RE, crashOutput);
  if (lastConn === -1) return null; // hiç bağlantı-hatası yok → servis değil
  const lastCode = lastMatchIndex(CODE_ERR_RE, crashOutput);
  if (lastCode > lastConn) return null; // ölümcül hata bir KOD hatası (bağlantı-hatası eski/benign log)
  // Ölümcül hata bağlantı-hatası → eksik servis. Port: son bağlantı-hatası satırındaki port.
  const conn = /(ECONNREFUSED|ETIMEDOUT)[^\n]*?:(\d{2,5})\b/i.exec(crashOutput.slice(lastConn));
  const portFromCrash = conn ? parseInt(conn[2], 10) : null;
  if (portFromCrash) {
    const svc = services.find((s) => s.port === portFromCrash);
    if (svc) return { name: svc.name, port: svc.port, hint: svc.hint };
    return { name: `servis (port ${portFromCrash})`, port: portFromCrash, hint: `Port ${portFromCrash}'daki servis çalışmıyor — başlatın` };
  }
  // Port okunamadı → manifest imzasından en olası servisi tahmin et.
  const svc = services.find((s) => s.deps.some((re) => re.test(manifestText)));
  if (svc) return { name: svc.name, port: svc.port, hint: svc.hint };
  return null;
}

/** Manifest dosyası başına okuma sınırı — dev lock/manifest dosyası belleği şişirmesin. */
const MANIFEST_READ_MAX = 128 * 1024;

/**
 * Servis imza eşleşmesi için manifest METNİ — profilin `manifest_files` girdilerinin
 * birleşimi (requirements.txt / composer.json / go.mod / *.csproj…). Eski davranış yalnız
 * package.json okuyordu → imzalar non-Node stack'lerde HİÇ eşleşmiyordu; artık stack'in
 * kendi manifestleri taranır (generic). Basit `*.ext` glob'u desteklenir (dotnet *.csproj).
 * Profil yoksa package.json'a düşer (eski davranış aynen). Okunamayan dosya atlanır
 * (manifest OPSİYONEL zenginleştirme; asıl kanıt crash çıktısı).
 */
export async function readManifestText(
  projectRoot: string,
  manifestFiles: readonly string[] | undefined,
): Promise<string> {
  const names = manifestFiles && manifestFiles.length > 0 ? manifestFiles : ["package.json"];
  const parts: string[] = [];
  for (const name of names) {
    if (name.startsWith("*")) {
      const suffix = name.slice(1); // "*.csproj" → ".csproj"
      let entries: string[] = [];
      try {
        entries = await fs.readdir(projectRoot);
      } catch {
        continue;
      }
      for (const e of entries.filter((f) => f.endsWith(suffix))) {
        const txt = await fs.readFile(join(projectRoot, e), "utf-8").catch(() => "");
        if (txt) parts.push(txt.slice(0, MANIFEST_READ_MAX));
      }
    } else {
      const txt = await fs.readFile(join(projectRoot, name), "utf-8").catch(() => "");
      if (txt) parts.push(txt.slice(0, MANIFEST_READ_MAX));
    }
  }
  return parts.join("\n");
}

// "Kurulmamış bağımlılık" crash imzaları 2026-07-16'da PROFİLLERE taşındı
// (missing_deps_signatures — stack başına; boş dizi = kasıtlı hariç tutma).
// MAHKEME (2. tur) kararı VERİ olarak yaşıyor: Ruby `cannot load such file --`,
// PHP `Failed opening required`, Rust `use of undeclared crate` imzaları yerel-yol
// typo'sundan ayırt edilemediği için o profiller BOŞ bildirir (yanlış-pozitif önlenir).
// Stack bilinmiyorsa allMissingDepsSignatures (tüm profillerin birleşimi) kullanılır.

/** Bir bare specifier'ın KÖK paket adı (@scope/name → @scope/name; express/lib/x → express; routes/db → routes). */
function rootPackageName(spec: string): string {
  const segs = spec.split("/");
  return spec.startsWith("@") ? segs.slice(0, 2).join("/") : segs[0];
}

/** package.json ham metninde bir paket dependencies/devDependencies/peer/optional altında BİLDİRİLMİŞ mi? */
function isDeclaredDep(pkg: string, pkgDepsText: string): boolean {
  if (!pkgDepsText) return false;
  try {
    const j = JSON.parse(pkgDepsText) as Record<string, Record<string, string> | undefined>;
    for (const key of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
      if (j[key] && Object.prototype.hasOwnProperty.call(j[key], pkg)) return true;
    }
  } catch {
    /* parse edilemedi → bildirilmemiş say */
  }
  return false;
}

/**
 * Crash çıktısı KURULMAMIŞ bağımlılık (paket) hatası mı? SAF (testli).
 * `signatures`: aktif stack'in PROFİLİNDEN gelen imzalar (stack biliniyorsa dar =
 * kök hassasiyet: Node projesinde Python imzası yanlış install tetiklemez); stack
 * bilinmiyorsa allMissingDepsSignatures birleşimi (eski davranış, sıfır hardcode).
 * Node CJS ("Cannot find module 'X'") MEKANİZMASI kodda kalır (imza değil, package.json
 * manifest'ine kilitli FP filtresi): X BARE paket olmalı (./ veya / YEREL yol typo'su
 * install ile çözülmez) VE package.json'da BİLDİRİLMİŞ olmalı. pkgDepsText YOKSA
 * bare→true (cave gibi node_modules hiç yok senaryosu için güvenli taraf).
 */
export function detectMissingDeps(
  crashOutput: string,
  pkgDepsText = "",
  signatures: readonly RegExp[],
): boolean {
  if (!crashOutput) return false;
  const m = /Cannot find module\s+['"]([^'"]+)['"]/i.exec(crashOutput);
  if (m) {
    const spec = m[1];
    if (!spec.startsWith(".") && !spec.startsWith("/")) {
      const root = rootPackageName(spec);
      if (isDeclaredDep(root, pkgDepsText)) return true; // bildirilmiş paket + kurulu değil → kur
      if (!pkgDepsText) return true; // package.json okunamadı → bare paketi kurulmamış say (güvenli taraf)
      // pkgDepsText var ama root bildirilmemiş → yerel-yol typo'su / undeclared → install çözmez (FP önle)
    }
  }
  return signatures.some((re) => re.test(crashOutput));
}

/**
 * PROAKTİF deps kontrolü (KATI #6 + #1 stack-bağımsız): profilin deps_dir'i (node_modules/vendor/.dart_tool…) proje
 * kökünde YOK ya da BOŞ (hiç gerçek paket girdisi yok — yalnız `.bin`/`.cache` gibi nokta-girdiler) mu? → true (kur).
 * Dizin adı ÇAĞIRANDAN (profilden) gelir; MyCL kodu "node_modules" HARDCODE etmez. Bu "hiç kurulmamış" (taze klon /
 * npm-install-koşulmamış) durumunu crash'ten ÖNCE yakalar. Kısmi/bozuk kurulumu (dizin var, gerçek girdi var ama
 * eksik) reaktif yol (detectMissingDeps, crash imzası) yakalar — o stack-format'ından bağımsız. fs yan etkili.
 */
/**
 * Bu projede bağımlılıklar kurulu DEĞİL mi? Dizin adı stack profilinden gelir (KATI #1: hardcode
 * yok). Profil deps dizini bildirmiyorsa (global cache kullanan python/go/rust) soru yanıtlanamaz →
 * false döner, yani "kurulu değil" diye YANLIŞ bir iddiada bulunulmaz.
 */
export async function projectDepsMissing(
  projectRoot: string,
  stackId: StackId | null,
): Promise<boolean> {
  if (!stackId) return false;
  const profile = await loadProfile(stackId).catch(() => null);
  const depsDir = profile?.deps_dir;
  if (!depsDir) return false;
  return depsDirNeedsInstall(projectRoot, depsDir);
}

export async function depsDirNeedsInstall(projectRoot: string, depsDir: string): Promise<boolean> {
  let entries: string[];
  try {
    entries = await fs.readdir(join(projectRoot, depsDir));
  } catch {
    return true; // dizin yok → deps hiç kurulmamış
  }
  return entries.filter((e) => !e.startsWith(".")).length === 0; // yalnız nokta-girdiler → gerçek paket yok
}

export interface InstallResult {
  /** Kurulum DENENDİ mi (installCmd boş değildi). */
  attempted: boolean;
  /** Başarılı mı (kurulum komutu exit 0). */
  ok: boolean;
  /** Kullanıcıya görünür mesaj (boşsa emit edilmez). */
  message: string;
  /** Başarısızlıkta kurulum çıktısının son satırları (çakışan paket adları orada) — düşüş nedeni ve düzeltme girdisi. */
  outputTail?: string;
  /** Prompt 113: TAM çıktıda (kırpılmamış) işletim sisteminin öldürdüğü program, varsa (`osKilledProgram`). */
  osKilled?: OsKilledProgram;
}

/** Kurulum düştü: komut + çıktının son satırları (2026-11-28, koşu 33). */
export interface InstallFailure {
  cmd: string;
  outputTail: string;
  /** Prompt 113: tam çıktıda öldürülen program (son satırlara sığmayabilir). */
  osKilled?: OsKilledProgram;
}

/** SAF: kurulum çıktısının son anlamlı satırları (boşlar atılır; en çok `maxLines` satır, `maxChars` karakter). */
export function installOutputTail(out: string, maxLines = 25, maxChars = 1500): string {
  const lines = out.split(/\r?\n/).map((l) => l.replace(/\s+$/, "")).filter((l) => l.trim() !== "");
  return lines.slice(-maxLines).join("\n").slice(-maxChars);
}

/**
 * SAF: kurulum düşüşünün düzeltme yoluna giden metni (Faz 5 `lastFailReason`). Başlatma denenmediği için asıl neden
 * budur; "command not found" gibi sonuç satırları DEĞİL.
 */
export function installFailureReason(f: InstallFailure): string {
  return (
    `dependency install failed: \`${f.cmd}\` exited non-zero — the app was NOT started (its errors would only be ` +
    `consequences). Fix the dependency declarations (versions/peer conflicts) so the install succeeds.\n\n` +
    `Install output (last lines — diagnose THIS):\n${f.outputTail}`
  );
}

/**
 * SAF (prompt 113; koşu 86): kurulum çıktısında işletim sisteminin öldürdüğü program. İki biçim:
 * - Node `child_process` hatası (paket kurulum betiği): `Command failed: <komut>` + `signal: 'SIGKILL'` (ya da SIGTERM)
 *   + `status: null`. Koşu 86: esbuild'in kurulum betiği `…/node_modules/esbuild/bin/esbuild --version` çalıştırdı,
 *   Santa ikiliyi başlar başlamaz öldürdü; MyCL bunu bildirim dosyası hatası sanıp ~20 dk döngüye girdi.
 * - Kabuğun `Killed: 9 <komut>` satırı (`shellKilledCommand`).
 * Program komutun ilk sözcüğü (`probeableTool`); bulunamazsa null.
 */
export interface OsKilledProgram {
  program: string;
  signal: string;
  /** Node dökümünde `stdout: Buffer(0)` ve `stderr: Buffer(0)`: program hiç çıktı vermeden öldü. */
  emptyOutput: boolean;
}

export function osKilledProgram(out: string): OsKilledProgram | null {
  const failed = /Command failed:\s*(\S[^\n]*?)\s*$/m.exec(out);
  const sig = /signal:\s*'(SIGKILL|SIGTERM)'/.exec(out);
  if (failed && sig && /status:\s*null\b/.test(out)) {
    const program = probeableTool(failed[1]);
    const emptyOutput = /\bstdout:\s*Buffer\(0\)/.test(out) && /\bstderr:\s*Buffer\(0\)/.test(out);
    if (program) return { program, signal: sig[1], emptyOutput };
  }
  const shell = shellKilledCommand(out);
  const program = shell ? probeableTool(shell) : null;
  return program ? { program, signal: "SIGKILL", emptyOutput: false } : null;
}

/** Yoklama çalıştırıcısı (`<program> --version`); testte enjekte edilir. */
export type ProbeExec = (cmd: string, cwd: string, timeoutMs: number) => Promise<{ code: number; stdout: string; stderr: string }>;

const execp = promisify(exec);
const defaultProbe: ProbeExec = (cmd, cwd, timeoutMs) =>
  execp(cmd, { cwd, timeout: timeoutMs, env: { ...safeEnv(), LC_ALL: "C" } }).then(
    (r) => ({ code: 0, stdout: String(r.stdout), stderr: String(r.stderr) }),
    (e) => execErrorResult(e as Parameters<typeof execErrorResult>[0], timeoutMs, cmd),
  );

export interface OsBlocked {
  program: string;
  signal: string;
  /** `probe`: yoklama da sinyalle öldü. `dump`: program kurulum geri alınınca silinmiş (yoklama 127), dökümde çıktısız ölüm. */
  evidence: "probe" | "dump";
}

/**
 * Prompt 113: öldürülen bir program varsa proje kökünde bir kez `<program> --version` ile yoklar.
 * - Yoklama da sinyalle ölürse → işletim sistemi engelliyor (`probe`).
 * - Program artık yoksa (yoklama 127): npm, kurulum betiği düşünce kurduğu paket dizinini geri alıp siler
 *   (`@npmcli/arborist` reify geri alması) → koşu 86'daki esbuild ikilisi yoklama anında yoktur. Bu durumda yalnız Node
 *   dökümü `status: null` + sinyal + boş stdout ve stderr (`Buffer(0)`) taşıyorsa engel sayılır (`dump`; inceleme bulgusu).
 * - Öteki her durumda null (bugünkü kurulum düşüşü yolu): yoklama çalıştı, başka biçimde düştü ya da döküm çıktılı.
 */
export async function confirmOsBlocked(
  killed: OsKilledProgram | null | undefined,
  cwd: string,
  probe: ProbeExec = defaultProbe,
): Promise<OsBlocked | null> {
  if (!killed) return null;
  const r = await probe(`${killed.program} --version`, cwd, KILLED_AT_START_PROBE_MS);
  const probeKill = signalKillOf(r);
  if (probeKill) return { program: killed.program, signal: probeKill.signal, evidence: "probe" };
  if (r.code === 127 && killed.emptyOutput) return { program: killed.program, signal: killed.signal, evidence: "dump" };
  return null;
}

/** Prompt 113: kurulum çıktısından (tam ya da son satırlar) `osKilledProgram` + `confirmOsBlocked`. */
export async function osBlockedInstallProgram(out: string, cwd: string, probe: ProbeExec = defaultProbe): Promise<OsBlocked | null> {
  return confirmOsBlocked(osKilledProgram(out), cwd, probe);
}

/** SAF (prompt 113): engellenen kurulumun görünür iletisi ve sert ortam işaretli düşüş nedeni. */
export function osBlockedInstallText(b: Pick<OsBlocked, "program" | "signal">): { message: string; failReason: string } {
  return {
    message:
      `📦 Bağımlılık kurulumu, işletim sistemi bir programı başlar başlamaz durdurduğu için başarısız: \`${b.program}\` ` +
      `(${b.signal}, çıktı yok). Proje hatası değil; bir güvenlik yazılımı (ör. Santa) bu programı engelliyor olabilir. ` +
      `Programa izin verip 'Çalıştır' ile devam et.`,
    failReason: `[ENV] blocked by OS: ${b.program} killed by ${b.signal} at start`,
  };
}

/** Kurulum çok uzun sürebilir (büyük dep ağacı, native derleme, puppeteer→Chromium indirmesi) — üst sınır
 *  (asılma önleme). phase-5'in kendi install adımıyla TUTARLI (600s); 300s ağır projede yetmeyip erken kesiyordu. */
const INSTALL_TIMEOUT_MS = 600_000;

/**
 * Kurulum çıktısından ANLAMLI hata özeti: kod + hangi PAKET + GERÇEK sebep satırı. SAF (testli).
 * Neden (YZLLM cave log'u): ham `.slice(-200)` hata kodunu gizliyordu; eski özet de yalnız "1" gösterip asıl
 * sebebi (cave: puppeteer@5.5.0 postinstall → "The chromium binary is not available for arm64") kaçırıyordu.
 * Yaklaşım: `npm/yarn error <...>` satırlarını topla, boilerplate'i (code/syscall/errno/path/dest/command/…) ayır,
 * ilk İNSAN-OKUR sebep satırını + failed paket adını (path .../node_modules/<pkg>) + kodu birleştir.
 */
export function salientInstallError(out: string): string {
  const errLines = out
    .split("\n")
    .map((l) => /^(?:\d+\s+)?(?:npm |yarn |pnpm )?(?:err!?\s+)?error\s+(.*)$/i.exec(l.trim())?.[1]?.trim())
    .filter((x): x is string => !!x && x.length > 0 && !/^A complete log of this run/i.test(x));
  if (errLines.length === 0) {
    // npm-error bloğu yok (farklı yönetici/format) → son 2 anlamlı satır.
    const tail = out.split("\n").map((l) => l.trim()).filter(Boolean).slice(-2).join(" · ");
    return (tail || out.slice(-200)).trim().slice(0, 300);
  }
  const code = /^code\s+(\S+)/i.exec(errLines.find((l) => /^code\s/i.test(l)) ?? "")?.[1];
  const pkg = /node_modules[/\\](@[^/\\\s]+[/\\][^/\\\s]+|[^/\\\s]+)/i.exec(
    errLines.find((l) => /^path\s/i.test(l)) ?? "",
  )?.[1];
  // GERÇEK sebep: code/syscall/errno/path/dest/command/signal/stack/gyp boilerplate OLMAYAN ilk anlamlı satır.
  const reason = errLines.find(
    (l) => !/^(code|syscall|errno|path|dest|command|signal|verbose|stack|gyp)\b/i.test(l) && l.length > 3,
  );
  const summary = [code && `kod ${code}`, pkg && `paket ${pkg}`, reason].filter(Boolean).join(" — ");
  return (summary || errLines[errLines.length - 1] || out.slice(-300)).trim().slice(0, 300);
}

/** Kurulum "BOZUK deps dizini" hatası mı (yarım/kesilmiş kurulumun bıraktığı kalıntı — ör. node_modules/.fsevents-XXXX
 *  rename ENOTEMPTY)? Bu durumda deps dizinini TEMİZLEYİP yeniden kurmak çözer. SAF (testli). DAR tutuldu (mahkeme):
 *  yalnız paket-yöneticisinin reify aşamasındaki kesin bozuk-dizin kodları (ENOTEMPTY/EEXIST) — genel "already exists"
 *  / ENOTDIR alakasız kurulum hatalarında (postinstall dosya çakışması vb.) gereksiz temizleme tetiklemesin. */
export function isCorruptDepsError(out: string): boolean {
  return /\bENOTEMPTY\b|\bEEXIST\b|directory not empty/i.test(out);
}

/**
 * deps_dir'i proje köküne göre çöz + SİLMEK için güvenli mi doğrula. Kök'ün KENDİSİ veya kök DIŞI → null (ASLA silme).
 * `resolve` trailing-slash/"."/".."/mutlak yolları normalize eder → `""`, `"."`, `"./"`, `"././"`, `".."`, `"/etc"`,
 * `"a/../.."` gibi FELAKET kaçamaklarının HEPSİ kapanır (mahkeme: eski `join`+string kontrolü "./" biçimini kaçırıp
 * proje kökünü siliyordu). deps_dir profilden gelir (güvenilir) ama felaket geri-dönülemez → correct-by-construction.
 * SAF (testli). @returns silinecek güvenli mutlak yol, ya da güvensizse null.
 */
export function safeDepsDirTarget(projectRoot: string, depsDir: string | null | undefined): string | null {
  if (!depsDir || !depsDir.trim()) return null;
  const target = resolve(projectRoot, depsDir);
  const rel = relative(projectRoot, target);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return null; // kök veya kök-dışı → güvensiz
  return target;
}

/**
 * Eksik bağımlılıkları stack'in kurulum komutuyla (installCmd — çağıran profile'dan stack-bağımsız çözer) KUR.
 * Fail-soft: komut yok/hata/timeout → {ok:false} + görünür ANLAMLI hata (sessiz fallback YOK). installCmd profilden
 * gelir (kullanıcı girdisi değil) → Faz 5 ve mekanik koşucu gibi KABUKLA koşar (prompt 86: python-pip'in kurulum komutu
 * zincirli — `.venv` kurulumu + araçlar + requirements; eskiden boşluktan bölünüp kabuksuz başlatılıyordu). Tek parça
 * kurulum komutları (`npm install`) kabukta da aynı davranır; bulunamayan araç 127 ile düşer (eskiden spawn hatası).
 * KURTARMA (YZLLM cave log'u — ENOTEMPTY rename): kurulum "bozuk deps dizini" (yarım kalmış kurulum kalıntısı) ile
 * düşerse ve depsDir biliniyorsa (profilden) dizini TEMİZLE + BİR KEZ yeniden kur. deps_dir yeniden üretilebilir
 * (kaynak değil) → güvenli; stack-bağımsız (dizin adı çağırandan). Temizleme görünür (KATI #4).
 */
export async function tryInstallDeps(
  projectRoot: string,
  installCmd: string,
  opts: { depsDir?: string | null } = {},
): Promise<InstallResult> {
  if (!installCmd.trim()) return { attempted: false, ok: false, message: "" };

  const runOnce = (): Promise<{ code: number; out: string }> =>
    new Promise((resolve) => {
      let out = "";
      let settled = false;
      const done = (v: { code: number; out: string }): void => {
        if (!settled) {
          settled = true;
          resolve(v);
        }
      };
      // safeEnv (mahkeme CRITICAL): foreign projede `npm install` üçüncü-taraf postinstall = keyfi kod → orkestratörün
      // TAM env'ini (API anahtarları) child'a SIZDIRMA. Kardeş kod da böyle: phase-5 install + dev-server-launcher.
      // detached: kabuk kendi süreç grubunun başı olur → zaman aşımında bütün grup (kabuk + pip/npm alt süreçleri) kapatılır.
      const child = spawn("/bin/sh", ["-c", installCmd], {
        cwd: projectRoot,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...safeEnv(), LC_ALL: "C" },
        detached: true,
      });
      const CAP = 16 * 1024; // out üst-sınır (mahkeme feedback_resource_careful): gevşek-loglayan kurulum belleği şişirmesin.
      const append = (d: Buffer): void => {
        out = (out + d.toString()).slice(-CAP);
      };
      const timer = setTimeout(() => {
        try {
          if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
          else child.kill("SIGKILL");
        } catch {
          try {
            child.kill("SIGKILL");
          } catch {
            /* zaten öldü */
          }
        }
        done({ code: -2, out: `${out}\n[MyCL: ${installCmd} ${INSTALL_TIMEOUT_MS / 1000}s'i aştı — kesildi]` });
      }, INSTALL_TIMEOUT_MS);
      child.on("error", (e) => {
        clearTimeout(timer);
        done({ code: -1, out: `${out}\n${String(e)}` }); // binary yok (PATH) → fail-soft
      });
      child.stdout.on("data", append);
      child.stderr.on("data", append);
      child.on("close", (code) => {
        clearTimeout(timer);
        done({ code: code ?? -1, out });
      });
    });

  let r = await runOnce();
  // KURTARMA: bozuk deps dizini (yarım kurulum kalıntısı) → temizle + BİR KEZ yeniden kur. safeDepsDirTarget felaket
  // yolları (kök/"."/"./"/".."/mutlak) null döner → asla proje kökünü silmeyiz (correct-by-construction güvenlik rayı).
  if (r.code !== 0 && isCorruptDepsError(r.out)) {
    const target = safeDepsDirTarget(projectRoot, opts.depsDir);
    if (target) {
      emitChatMessage(
        "system",
        `🧹 \`${opts.depsDir}\` bozuk görünüyor (yarım kalmış kurulum kalıntısı) — temizleyip yeniden kuruyorum…`,
      );
      try {
        await fs.rm(target, { recursive: true, force: true });
        r = await runOnce();
      } catch {
        /* silinemezse yeni kurulum denenmez; ilk hata görünür kalır (sessiz atlamıyoruz) */
      }
    }
  }
  return {
    attempted: true,
    ok: r.code === 0,
    message:
      r.code === 0
        ? `📦 Eksik bağımlılıkları \`${installCmd}\` ile kurdum. Dev server'ı yeniden deniyorum.`
        : // 2026-11-28 (koşu 33): "elle çalıştır" denmez — MyCL önce kendi düzeltmesini dener (düşüş nedeni bu çıktı).
          `⚠️ \`${installCmd}\` başarısız oldu (${salientInstallError(r.out)}). Bağımlılıklar kurulamadı — uygulamayı başlatmayı denemiyorum; ` +
          `kurulum çıktısının son satırları:\n\`\`\`\n${installOutputTail(r.out, 12, 900)}\n\`\`\``,
    ...(r.code === 0 ? {} : { outputTail: installOutputTail(r.out) }),
    ...(r.code === 0 ? {} : (() => {
      const k = osKilledProgram(r.out);
      return k ? { osKilled: k } : {};
    })()),
  };
}

/** Port'a TCP connect ederek servisin kalktığını doğrula (timeoutMs içinde, ~1sn aralıkla dener). */
async function waitForPort(port: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  const tryOnce = (): Promise<boolean> =>
    new Promise((resolve) => {
      const sock = new Socket();
      const fin = (up: boolean): void => {
        sock.destroy();
        resolve(up);
      };
      sock.setTimeout(1000);
      sock.once("connect", () => fin(true));
      sock.once("timeout", () => fin(false));
      sock.once("error", () => fin(false));
      sock.connect(port, "127.0.0.1");
    });
  while (Date.now() < deadline) {
    if (await tryOnce()) return true;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

/** Projede bir docker-compose dosyası var mı → yolunu döner (yoksa null). */
export async function findComposeFile(projectRoot: string): Promise<string | null> {
  for (const f of ["docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml"]) {
    try {
      await fs.access(join(projectRoot, f));
      return f;
    } catch {
      /* yok */
    }
  }
  return null;
}

/** `docker compose up -d` (veya `docker-compose up -d`) çalıştır. Fail-soft: docker yok/hata → {ok:false}.
 *  Timeout'lu (image pull uzayabilir ama üst-sınır — asılma önleme, mahkeme). v2 "compose not a command" → v1'e düş. */
const COMPOSE_TIMEOUT_MS = 180_000;
async function runComposeUp(projectRoot: string): Promise<{ ok: boolean; detail: string }> {
  for (const [cmd, args] of [
    ["docker", ["compose", "up", "-d"]],
    ["docker-compose", ["up", "-d"]],
  ] as const) {
    const r = await new Promise<{ code: number; out: string } | null>((resolve) => {
      let out = "";
      let settled = false;
      const done = (v: { code: number; out: string } | null): void => {
        if (!settled) {
          settled = true;
          resolve(v);
        }
      };
      const child = spawn(cmd, args, { cwd: projectRoot, stdio: ["ignore", "pipe", "pipe"] });
      const timer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          /* zaten öldü */
        }
        done({ code: -2, out: `${out}\n[MyCL: docker compose ${COMPOSE_TIMEOUT_MS / 1000}s'i aştı — kesildi]` });
      }, COMPOSE_TIMEOUT_MS);
      child.on("error", () => {
        clearTimeout(timer);
        done(null); // binary yok → sonraki varyant
      });
      child.stdout.on("data", (d: Buffer) => (out += d.toString()));
      child.stderr.on("data", (d: Buffer) => (out += d.toString()));
      child.on("close", (code) => {
        clearTimeout(timer);
        done({ code: code ?? -1, out });
      });
    });
    if (r === null) continue; // bu docker varyantı yok → diğerini dene
    // v2 `docker compose` alt-komutu desteklenmiyorsa (eski docker CLI) → v1 `docker-compose`'a düş.
    if (r.code !== 0 && /not a docker command|unknown command|is not a docker/i.test(r.out)) continue;
    return { ok: r.code === 0, detail: r.out.slice(-500) };
  }
  return { ok: false, detail: "docker / docker-compose kurulu değil veya compose desteklenmiyor" };
}

export interface ProvisionResult {
  /** Servis başlatma DENENDİ mi (compose vardı + docker vardı). */
  attempted: boolean;
  /** Başarılı mı (compose up 0 döndü). */
  ok: boolean;
  /** Kullanıcıya görünür mesaj (her durumda dolu). */
  message: string;
}

/**
 * Eksik servisi TAMAMLAMAYA çalış: proje docker-compose bildirmişse `docker compose up -d`. Değilse spesifik rehber.
 * Güvenli: yalnız projenin KENDİ compose'unu başlatır (yeni infra uydurmaz). Fail-soft (docker yok → rehber).
 */
export async function tryProvisionService(projectRoot: string, svc: ServiceDep): Promise<ProvisionResult> {
  const compose = await findComposeFile(projectRoot);
  if (!compose) {
    return {
      attempted: false,
      ok: false,
      message: `⚠️ Uygulama **${svc.name}**'e bağlanamadı (çalışmıyor). Projede docker-compose yok → otomatik başlatamadım. ${svc.hint}. Servisi başlatınca devam edeceğim.`,
    };
  }
  const r = await runComposeUp(projectRoot);
  if (!r.ok) {
    return {
      attempted: true,
      ok: false,
      message: `⚠️ **${svc.name}** için \`${compose}\` başlatılamadı (${r.detail.slice(-150)}). ${svc.hint}. Servisi başlatınca devam edeceğim.`,
    };
  }
  // compose 0 döndü — ama servis GERÇEKTEN kalktı mı DOĞRULA (mahkeme: exit=0 ≠ tespit edilen servis up;
  // compose başka servis içeriyor olabilir + DB init birkaç sn sürer). Port'a ~30s connect dene.
  const up = await waitForPort(svc.port, 30_000);
  return {
    attempted: true,
    ok: up,
    message: up
      ? `🔧 Uygulama **${svc.name}**'e bağlanamamıştı → projenin \`${compose}\`'unu \`docker compose up -d\` ile başlattım; ${svc.name} (port ${svc.port}) artık ayakta. Dev server'ı yeniden deniyorum.`
      : `⚠️ \`${compose}\` başlatıldı ama **${svc.name}** (port ${svc.port}) 30s içinde yanıt vermedi — compose bu servisi içermiyor olabilir veya init uzun sürüyor. ${svc.hint}.`,
  };
}
