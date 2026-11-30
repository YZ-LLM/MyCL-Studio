// dev-server-launcher — Faz 5 sonrası veya intent-router command handler için
// dev server'ı arka planda başlat ve tarayıcıyı aç. handleBash kullanılmaz:
//   - Bash handler 60s timeout ile bekler; dev server uzun ömürlü.
//   - Bash stdio pipe'lı, child orchestrator'a bağlı kalır.
// Burada detached + unref kullanılır → child orchestrator'dan bağımsız yaşar,
// orchestrator çıkışında otomatik öldürülmez (kullanıcının elinde).
//
// Stack-agnostic: cmd parametresi ile herhangi bir dev server komutu spawn
// edilebilir (`npm run dev`, `uvicorn main:app`, `bundle exec rails server`,
// `mix phx.server`, `php artisan serve`, ...). Spawn `shell: true` ile yapılır
// → cross-platform (Unix sh, Windows cmd.exe) shell parsing.
//
// Mimari yasak: subprocess spawn kullanıcının kendi projesindeki bir komuta
// yapılır; Claude CLI'a değil. Bu mimari yasak ihlali değildir (spec.md §v14).

import { execFile, spawn } from "node:child_process";
import { connect as netConnect } from "node:net";
import type { Readable } from "node:stream";
import { promises as fs } from "node:fs";
import { get as httpGet } from "node:http";
import { platform } from "node:os";
import { join } from "node:path";
import { log } from "./logger.js";
import { clearManagedApp, isProcessAliveSync } from "./process-utils.js";
import { safeEnv } from "./safe-env.js";
import { detachActiveWatcher } from "./runtime-error-watcher.js";

export interface DevServerHandle {
  pid: number;
  port: number;
  /** Child stdout — runtime-error-watcher tüketir. null = stdio ignore eski mod. */
  stdout: Readable | null;
  /** Child stderr — backend Express 4xx/5xx logları, Vite proxy hataları burada. */
  stderr: Readable | null;
  /** Event-driven exit bayrağı (child.on("exit")). shell:true olduğu için pid-poll
   *  güvenilmez (handle.pid = SHELL wrapper'ı; alttaki vite strictPort-exit etse de
   *  wrapper canlı kalabilir). waitForDevServer bunu kontrol edip erken çıkar. */
  exited: boolean;
  /**
   * 2026-06-10 (YZLLM: "bu kadar kolay bişeyi çözemedi" — kör teşhis kökü): spawn'ın
   * GERÇEK çıktısı (stderr+stdout ilk 1500 + son 4000 karakter + spawn 'error' olayı = E2BIG/ENOENT).
   * Eskiden hiç okunmuyordu → çöküş "timeout" diye raporlanıp ajan yanlış yeri tamir
   * ediyordu. Drain ayrıca OS-buffer-dolu hang'ini de önler.
   */
  recentOutput: () => string;
}

/**
 * Arka planda dev server komutu başlatır. Process detached; orchestrator çıksa
 * bile yaşar. stdout/stderr `pipe` — runtime-error-watcher backend log'larını
 * okur, mycl_errors.db'ye yazar. Stream'leri kimse tüketmezse OS buffer'ı dolup
 * child hang olabilir; spawn site'lerinde watcher attach edilmesi ŞART.
 *
 * Default `cmd = "npm run dev"` ve `port = 5173` — Phase 5 (Node/Vite) için
 * backward compat. Diğer stack'ler için command handler `cmd` ve `port`'u
 * stack'e göre geçer.
 *
 * NOT: bu fonksiyon dev server'ın gerçekten dinlemeye başladığını DOĞRULAMAZ.
 * Caller `waitForDevServer` + `openBrowser`'ı çağırmalı.
 */
export function spawnDevServer(
  projectRoot: string,
  cmd: string = "npm run dev",
  port: number = 5173,
  /** `passPortEnv: false` → ortama `PORT` konmaz (prompt 54; karar `shouldPassPortEnv`). Varsayılan eskisi gibi verilir. */
  opts: { passPortEnv?: boolean } = {},
): DevServerHandle {
  const passPortEnv = opts.passPortEnv !== false;
  const child = spawn(cmd, {
    cwd: projectRoot,
    detached: true,
    // ["ignore", "pipe", "pipe"] — stdin yok, stdout/stderr pipe.
    // Watcher consume etmezse OS buffer dolar, child hang olur.
    stdio: ["ignore", "pipe", "pipe"],
    shell: true,
    // Güvenlik: hassas env'leri filtrele — kullanıcı projesinin script'i sadece
    // güvenli env + PORT görür. PORT env çoğu framework'ün (Next.js, Rails,
    // Flask) override sinyali; Vite görmezden gelir (kendi config'i kullanır).
    // 2026-11-29 (prompt 54): çok süreçli + Vite ön yüzlü betikte PORT verilmez — yalnız yanındaki arka uca gidip onu
    // arayüzün portuna oturtuyordu (koşu 53: `[dev:backend] … listening on port 5173`, vekil hedefi 3001 boş kaldı).
    env: passPortEnv ? { ...safeEnv(), PORT: String(port) } : { ...safeEnv() },
  });
  child.unref();
  log.info("dev-server-launcher", "spawned", {
    pid: child.pid,
    cwd: projectRoot,
    cmd,
    port,
    portEnv: passPortEnv,
  });
  // GERÇEK çıktı yakalama (kör-teşhis fix): stderr+stdout BAŞ + SON (bkz. appendCapturedOutput) +
  // spawn 'error' (E2BIG "argument list too long" / ENOENT "command not found").
  // Drain ayrıca pipe-buffer-dolu hang'ini önler (stdio:pipe tüketilmezse child asılır).
  let captured: CapturedOutput = { head: "", tail: "", dropped: false };
  const capture = (chunk: Buffer | string) => {
    captured = appendCapturedOutput(captured, typeof chunk === "string" ? chunk : chunk.toString("utf8"));
  };
  child.stdout?.on("data", capture);
  child.stderr?.on("data", capture);
  const handle: DevServerHandle = {
    pid: child.pid ?? -1,
    port,
    stdout: child.stdout ?? null,
    stderr: child.stderr ?? null,
    exited: false,
    recentOutput: () => renderCapturedOutput(captured),
  };
  // Event-driven exit — strictPort-exit / crash'i KESİN yakala (pid-poll değil;
  // shell:true wrapper pid'i yanıltıcı). waitForDevServer her turda kontrol eder.
  child.on("exit", () => {
    handle.exited = true;
  });
  // KRİTİK: spawn HATASI ('error' olayı) — E2BIG/ENOENT burada gelir, stderr'de DEĞİL.
  // Handler yoksa hata yutulur (süreç sadece "öldü" görünür → kör teşhis). Yakala + işaretle.
  child.on("error", (err) => {
    capture(`\n[spawn error] ${String((err as { message?: string }).message ?? err)}`);
    handle.exited = true;
  });
  return handle;
}

/** Yakalanan çıktının başında saklanan karakter sayısı (ilk hata satırları burada olur). */
export const CAPTURE_HEAD_MAX = 1500;
/** Yakalanan çıktının sonunda saklanan karakter sayısı (eski halka; yığının sonu burada olur). */
export const CAPTURE_TAIL_MAX = 4000;

/** Sunucu çıktısının saklanan kısmı: baş + son; arada atılan bir şey varsa `dropped`. */
export interface CapturedOutput {
  head: string;
  tail: string;
  dropped: boolean;
}

/**
 * SAF: yeni çıktı parçasını ekle. CANLI KANIT (ekransız deneme koşusu 11, 2026-11-27): çıktı yalnız son
 * 4000 karakterlik halkada tutuluyordu; esbuild'in uzun yığın izi halkayı doldurunca İLK hata satırı
 * atılıyordu ve kayıtta yalnız yığının kuyruğu kalıyordu. Artık ilk CAPTURE_HEAD_MAX karakter ayrıca
 * saklanır; son CAPTURE_TAIL_MAX karakter eskisi gibi halkada tutulur.
 */
export function appendCapturedOutput(c: CapturedOutput, chunk: string): CapturedOutput {
  if (chunk === "") return c;
  if (c.head.length < CAPTURE_HEAD_MAX) {
    const room = CAPTURE_HEAD_MAX - c.head.length;
    return appendCapturedOutput({ ...c, head: c.head + chunk.slice(0, room) }, chunk.slice(room));
  }
  const tail = c.tail + chunk;
  return tail.length > CAPTURE_TAIL_MAX
    ? { ...c, tail: tail.slice(-CAPTURE_TAIL_MAX), dropped: true }
    : { ...c, tail };
}

/** SAF: saklanan çıktıyı tek metne çevir; arada atılan kısım varsa bunu açıkça işaretler. */
export function renderCapturedOutput(c: CapturedOutput): string {
  const gap = c.dropped ? "\n…(çıktının ortası atıldı)…\n" : "";
  return `${c.head}${gap}${c.tail}`.trim();
}

/** SAF: uzun metni baştan ve sondan kırp (iz satırları için); kısa metin aynen döner. */
export function clipHeadTail(text: string, headChars: number, tailChars: number): string {
  if (text.length <= headChars + tailChars) return text;
  return `${text.slice(0, headChars)} … ${text.slice(-tailChars)}`;
}

/**
 * Hata satırı sayılan kalıplar (stack-bağımsız: araç ve dil adı yok, yalnız yaygın hata sözcükleri).
 * Büyük küçük harf duyarlı: `/i` ile `E[A-Z0-9]{3,}` (hata kodu: EPIPE, ENOENT, EADDRINUSE) "esbuild",
 * "expose", "Environments" gibi sıradan sözcüklerle eşleşiyordu (inceleme bulgusu).
 */
const ERROR_LINE_RE =
  /\b(error|Error|ERROR|ERR!|failed|Failed|FAILED|fatal|Fatal|FATAL|cannot|Cannot|could not|Could not|not found|No such|no such|denied|Denied|refused|Refused|exception|Exception|panic|Traceback|E[A-Z0-9]{3,})\b|✘|✗/;
/** Yığın izi satırları (`at …`, `File "…", line N`): hata satırı sayılmaz. */
const STACK_LINE_RE = /^\s*(at\s|File\s+"|\.\.\.\s*\d+\s+more|\^+\s*$)/;

/**
 * SAF: yakalanan çıktıdan kullanıcıya gösterilecek ilk hata satırları: hata sözcüğü taşıyan, yığın izi
 * olmayan satırlar. Hiç yoksa BOŞ liste (npm başlığı ya da "ready" satırı hata diye gösterilmez); o durumda
 * çağıran `lastOutputLines` ile çıktının sonunu gösterebilir. Her satır kırpılır, tekrarlar atılır.
 */
export function extractErrorLines(output: string, max = 5, lineMax = 220): string[] {
  return pickOutputLines(output, max, lineMax, "errors");
}

/** SAF: yığın izi olmayan SON satırlar (hata sözcüğü bulunamadığında gösterilir). */
export function lastOutputLines(output: string, max = 5, lineMax = 220): string[] {
  return pickOutputLines(output, max, lineMax, "last");
}

function pickOutputLines(output: string, max: number, lineMax: number, mode: "errors" | "last"): string[] {
  const lines = output
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+$/, ""))
    .filter((l) => l.trim() !== "" && !STACK_LINE_RE.test(l) && !l.includes("(çıktının ortası atıldı)"));
  const pick = (arr: string[]) => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const l of arr) {
      const t = l.trim();
      const clipped = t.length > lineMax ? `${t.slice(0, lineMax - 1)}…` : t;
      if (seen.has(clipped)) continue;
      seen.add(clipped);
      out.push(clipped);
      if (out.length >= max) break;
    }
    return out;
  };
  if (mode === "errors") return pick(lines.filter((l) => ERROR_LINE_RE.test(l)));
  return pick([...lines].reverse()).reverse();
}

/**
 * Belirtilen porta HTTP GET ile probe atar; 200/3xx/4xx (her tür HTTP yanıt)
 * dönerse server "hazır" sayılır. Connect refused → henüz başlamamış, bekle.
 *
 * 500 ms polling, max bekleme süresi `maxMs` (default 15 sn). Hazır olunca
 * true, timeout'ta false döner. Hata fırlatmaz — caller true/false ile karar
 * verir (kullanıcıya uygun uyarı göstermek için).
 */
export async function waitForDevServer(
  port: number,
  maxMs = 15_000,
  opts: { okOnly2xx?: boolean; serving?: boolean; handle?: { exited: boolean } } = {},
): Promise<boolean> {
  const okOnly2xx = opts.okOnly2xx ?? false;
  // serving (YZLLM 2026-06-18): "app gerçekten servis ediyor mu" = 5xx HARİÇ her yanıt (2xx/3xx/4xx).
  // okOnly2xx'ten farkı: 4xx'i KABUL eder (404-on-`/` veya 401 app'lerinde yanlış-pozitif YOK) — yalnız
  // 5xx'i (build-kıran: server-only sızıntısı / syntax / crash) reddeder. Build-breaker yakalama için.
  const serving = opts.serving ?? false;
  const startTs = Date.now();
  const interval = 500;
  while (Date.now() - startTs < maxMs) {
    // Spawn edilen süreç öldüyse (strictPort-exit / crash) beklemeyi bırak —
    // başka bir app porta yanıt verse bile O BİZİM DEĞİL (false-match önle).
    if (opts.handle?.exited) {
      log.warn("dev-server-launcher", "spawned process exited before ready", { port });
      return false;
    }
    // ÇİFT-STACK probe (YZLLM 2026-06-13, trace kökü): Vite default `localhost`'a bind eder;
    // macOS'ta localhost → ::1 (IPv6) çözülür → yalnız 127.0.0.1 probe'u ECONNREFUSED alır =
    // FALSE-NEGATIVE ("port_timeout" → Faz 5 fail → tüm cascade; ampirik doğrulandı). Eski kod
    // ters yönü (server 127.0.0.1'de, probe ::1'i önler) için IPv4'e sabitlemişti; bu yönü açtı.
    // Çözüm: HER İKİ stack'i dene, BİRİ yanıt verirse hazır → bind tercihinden bağımsız (risk-free).
    const probeHost = (host: string): Promise<boolean> =>
      new Promise<boolean>((resolve) => {
        const req = httpGet({ host, port, path: "/", timeout: 1000 }, (res) => {
          // Default: her HTTP yanıtı "server dinliyor" sayılır. Phase 6 smoke okOnly2xx=true →
          // SADECE 2xx/3xx başarı; 4xx/5xx → çöküntü/middleware crash → fail, Claude'a feedback.
          res.resume();
          const status = res.statusCode ?? 0;
          resolve(
            okOnly2xx
              ? status >= 200 && status < 400
              : serving
                ? status >= 200 && status < 500
                : true,
          );
        });
        req.on("error", () => resolve(false));
        req.on("timeout", () => {
          req.destroy();
          resolve(false);
        });
      });
    const results = await Promise.all([probeHost("127.0.0.1"), probeHost("::1")]);
    const ready = results.some(Boolean);
    if (ready) {
      log.info("dev-server-launcher", "ready detected", {
        port,
        elapsed_ms: Date.now() - startTs,
      });
      return true;
    }
    await new Promise((r) => setTimeout(r, interval));
  }
  log.warn("dev-server-launcher", "ready timeout", { port, maxMs });
  return false;
}

/**
 * Cross-platform tarayıcı açıcı. macOS=`open`, Linux=`xdg-open`, Windows=`start`.
 * Stdio ignore + unref — orchestrator'a bağlı kalmaz.
 */
export function openBrowser(url: string): void {
  const plat = platform();
  let cmd: string;
  let args: string[];
  if (plat === "darwin") {
    cmd = "open";
    args = [url];
  } else if (plat === "win32") {
    cmd = "cmd";
    args = ["/c", "start", "", url];
  } else {
    cmd = "xdg-open";
    args = [url];
  }
  try {
    const child = spawn(cmd, args, {
      detached: true,
      stdio: "ignore",
    });
    child.unref();
    log.info("dev-server-launcher", "browser opened", { url, cmd });
  } catch (err) {
    log.error("dev-server-launcher", "browser open failed", err);
  }
}

/**
 * Process'in canlı olup olmadığını OS-bağımsız kontrol et. `kill(pid, 0)`
 * UNIX semantiği: sinyal göndermez, sadece "process var ve sahibim" check.
 * Crashed → ESRCH (process bulunamadı); kill exception throw eder → false.
 *
 * NOT: POSIX'te `kill(0, sig)` mevcut process group'a sinyal gönderir (özel
 * semantik) — bizim için anlamsız. pid <= 0 defensive false dönerek "geçersiz
 * pid" durumunu netçe işaretler.
 *
 * v15.8 (2026-05-28): Sync API tutar (call site'lar boot path'inde sync
 * bekliyor); Windows'ta `isProcessAliveSync` ile delegate. Windows için
 * async tercih edilir → yeni call site'lar `process-utils.isProcessAlive`
 * (async) çağırmalı.
 */
export function isProcessAlive(pid: number): boolean {
  // v15.8 (2026-05-30): process-utils tek otorite — duplicate raw process.kill
  // kaldırıldı. Bu wrapper backward-compat (dahili tek çağıran:
  // buildDevServerFailMessage, satır ~492).
  // Yeni call site'lar async `process-utils.isProcessAlive` kullanmalı
  // (Windows'ta tasklist ile doğru sonuç verir; bu sync versiyon Windows'ta
  // pessimistic false döner).
  return isProcessAliveSync(pid);
}

/**
 * Detached process'i ve alt sürecini öldür. POSIX: process group kill
 * (`process.kill(-pid, SIGTERM)`) detached spawn'in alt sürecini de yakalar.
 * Windows: `taskkill /F /T /PID` tree kill. Hata yutulur (best-effort).
 */
export function killProcessTree(pid: number): void {
  if (pid <= 0) return;
  if (platform() === "win32") {
    try {
      spawn("taskkill", ["/F", "/T", "/PID", String(pid)], {
        stdio: "ignore",
        detached: true,
      }).unref();
    } catch {
      /* ignore */
    }
    return;
  }
  try {
    // Negative pid → process group; detached spawn process group leader yapar.
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      /* ignore */
    }
  }
}

/** Süreç grubundaki canlı süreç sayısı (`pgrep -g`; macOS + Linux). Sayılamazsa null (pgrep yok / hata). */
export function countProcessGroup(pgid: number): Promise<number | null> {
  if (pgid <= 0 || platform() === "win32") return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile("pgrep", ["-g", String(pgid)], { timeout: 3_000 }, (err, stdout) => {
      // pgrep eşleşme yoksa 1 ile çıkar → 0 süreç; başka hata (komut yok) → sayılamadı.
      const code = (err as { code?: unknown } | null)?.code;
      if (err && code !== 1) return resolve(null);
      resolve(String(stdout ?? "").split("\n").filter((l) => l.trim()).length);
    });
  });
}

/**
 * Süreç grubunu kapat ve SAY (2026-11-29, prompt 51): `killProcessTree` (SIGTERM gruba), kısa bekleme, hâlâ yaşayan
 * varsa SIGKILL. Döner: kapatmadan önceki ve sonra kalan süreç sayısı (sayılamazsa null). Çağıran iz kaydına yazar ve
 * kalan > 0 ise görünür uyarır. Grup lideri `detached: true` ile başlatılmış olmalı.
 */
export async function killProcessGroupCounted(pgid: number): Promise<{ before: number | null; remaining: number | null }> {
  const before = await countProcessGroup(pgid);
  killProcessTree(pgid);
  if (before === null) {
    // Sayılamıyor (pgrep yok/hata): doğrulanamayan SIGTERM'e güvenme → kısa bekleme + gruba SIGKILL (grup boşsa zararsız).
    // Çağıran `remaining: null`ı görünür yazar (sessiz geçiş yok).
    await new Promise((r) => setTimeout(r, 500));
    try {
      process.kill(-pgid, "SIGKILL");
    } catch {
      /* grup boşaldı */
    }
    return { before: null, remaining: null };
  }
  let remaining: number | null = null;
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 100));
    remaining = await countProcessGroup(pgid);
    if (remaining === 0 || remaining === null) break;
  }
  // Boşaldığı doğrulanmadıysa (kalan > 0 ya da sonraki sayım düştü) SIGKILL — "SIGTERM + SIGKILL" uyarısı doğru kalsın.
  if (remaining !== 0) {
    try {
      process.kill(-pgid, "SIGKILL");
    } catch {
      /* grup bu arada boşaldı */
    }
    await new Promise((r) => setTimeout(r, 200));
    remaining = await countProcessGroup(pgid);
  }
  return { before, remaining };
}

/**
 * Aktif dev server'ı TEMİZ kapat: runtime-error watcher'ı detach et + process
 * ağacını öldür + `state.dev_server_pid`'i sıfırla. Tek doğruluk kaynağı —
 * yeniden-spawn / iterasyon-reset / niyet-vazgeçme / Faz 2 abandon öncesi
 * çağrılır. Aksi halde eski process orphan kalır (port çakışması + zombi pid).
 *
 * Idempotent: pid yoksa yalnız watcher detach (no-op kill). `state` referans ile
 * mutasyona uğrar (pid=undefined) — controller/engine aynı state nesnesini
 * paylaştığından fail/complete yollarının ikisinde de tutarlı kalır.
 */
export function stopActiveDevServer(state: { dev_server_pid?: number }): void {
  detachActiveWatcher();
  clearManagedApp(); // ajan yönergesindeki "uygulama şu adreste" bayatlamasın (prompt 52)
  if (state.dev_server_pid !== undefined) {
    killProcessTree(state.dev_server_pid);
    state.dev_server_pid = undefined;
  }
}

export interface DevServerAttempt {
  cmd: string;
  port: number;
  reason:
    | "process_died"
    | "port_timeout"
    | "port_occupied_unforceable" // hedef port başka app'te + bu komutta port zorlanamıyor → false-match yerine dürüst fail
    | "no_free_port"; // hiç boş port bulunamadı
  /** Spawn'ın GERÇEK çıktısı (stderr/stdout ilk 1500 + son 4000 karakter + spawn-error). Kör-teşhis fix — analiz buna bakar. */
  output?: string;
}

// ───────────────── SAF: port sahiplik / boş-port / komut-augment ─────────────────
// Port false-match fix (2026-06-04): MyCL spawn ettiği sunucunun SAHİBİ olduğunu
// kanıtlamalı. Kanıt = port spawn ÖNCESİ BOŞTU (connect-refused) + spawn SONRASI
// DOLDU + child exit ETMEDİ. Başka app expected-portu tutuyorsa todo app BOŞ porta
// zorlanır (--port flag); zorlanamazsa dürüst fail (false-match ASLA).

/** Port BOŞ mu? 127.0.0.1'e connect dener — ECONNREFUSED → boş(true); bağlanırsa
 *  başka süreç dinliyor → dolu(false). Bind-test DEĞİL (listen-release TOCTOU yok). */
export function isPortFree(port: number, timeoutMs = 400): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = netConnect({ host: "127.0.0.1", port });
    let done = false;
    const finish = (free: boolean) => {
      if (done) return;
      done = true;
      sock.destroy();
      resolve(free);
    };
    sock.setTimeout(timeoutMs);
    sock.once("connect", () => finish(false)); // bağlandı → dolu
    sock.once("timeout", () => finish(true)); // yanıt yok → muhtemelen boş
    sock.once("error", () => finish(true)); // ECONNREFUSED → boş
  });
}

/** preferred'dan başlayıp yukarı ilk BOŞ portu bul (connect-probe). skip set'i
 *  bilinen-dolu portları atlar. Bulamazsa null (→ caller dürüst fail). */
export async function findFreePort(
  preferred: number,
  maxTries = 64,
  skip: ReadonlySet<number> = new Set(),
): Promise<number | null> {
  for (let i = 0; i < maxTries; i++) {
    const port = preferred + i;
    if (port < 1 || port > 65535) break;
    if (skip.has(port)) continue;
    if (await isPortFree(port)) return port;
  }
  return null;
}

/**
 * SAF (prompt 93): komutun önüne bağımlılık klasörünün `bin`'ini PATH'e ekleyen önek
 * (`export PATH='<kök>/<deps_dir>/bin':"$PATH"; <komut>`). `export`: Procfile komutu zincirli olabilir (`cd server && …`),
 * satır içi atama yalnız ilk komuta geçerdi. `deps_dir` yoksa komut aynen.
 */
export function withDepsBinOnPath(cmd: string, projectRoot: string, depsDir: string | null | undefined): string {
  if (!depsDir) return cmd;
  const dir = `${projectRoot.replace(/\/+$/, "")}/${depsDir.replace(/^\.\/|\/+$/g, "")}/bin`.replace(/'/g, "'\\''");
  return `export PATH='${dir}':"$PATH"; ${cmd}`;
}

/** SAF (prompt 93): `withDepsBinOnPath` önekini at — port tahmini proje yolundaki sözcüklerden etkilenmesin. */
export function stripDepsBinPrefix(cmd: string): string {
  return cmd.replace(/^export PATH='(?:[^']|'\\'')*':"\$PATH"; /, "");
}

/**
 * SAF: dev komutunu belirli bir porta ZORLA (CLI bayrağı; PORT env DEĞİL — vite
 * onu yok sayar). null = bu komutta port zorlanamaz (fail-closed sinyali). Komutta
 * zaten explicit port varsa idempotent: olduğu gibi döner. viteHint: proje vite mı
 * (vite.config var) — npm/pnpm/yarn wrapper'ına `-- --port` ile zorlamayı açar.
 */
export function augmentPortFlag(
  cmd: string,
  port: number,
  viteHint = false,
): string | null {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  // Prompt 93: PATH öneki (proje yolu) komut tanımaya karışmasın; sonuç önekle döner.
  const stripped = stripDepsBinPrefix(cmd.trim());
  const prefix = cmd.trim().slice(0, cmd.trim().length - stripped.length);
  const r = augmentLeafPortFlag(stripped, port, viteHint);
  return r === null ? null : `${prefix}${r}`;
}

function augmentLeafPortFlag(cmd: string, port: number, viteHint: boolean): string | null {
  const c = cmd.trim();
  // Idempotent: explicit port (kullanıcı/komut belirlemiş) → dokunma.
  if (/--port[=\s]+\d{2,5}|(^|\s)-p[=\s]+\d{2,5}|-S\s+\S*?:\d{2,5}/.test(c)) return c;
  // Leaf frontend dev sunucuları
  if (/(^|\s)(npx |bunx |pnpm exec )?vite(\s|$)/.test(c))
    return `${c} --port ${port} --strictPort`;
  if (/(^|\s)next\s+dev(\s|$)/.test(c)) return `${c} --port ${port}`;
  if (/webpack(-dev-server| serve)|vue-cli-service\s+serve/.test(c))
    return `${c} --port ${port}`;
  // Python / Ruby leaf
  if (/(^|\s)(uvicorn|hypercorn)(\s|$)/.test(c)) return `${c} --port ${port}`;
  if (/(^|\s)flask\s+run(\s|$)/.test(c)) return `${c} --port ${port}`;
  if (/(^|\s)(rails\s+(server|s)|puma|rackup)(\s|$)/.test(c)) return `${c} -p ${port}`;
  // Package-manager wrapper (npm run dev / pnpm dev / yarn dev / bun run dev) —
  // alttaki leaf bilinmez; YALNIZ vite-projesinde `-- --port` ile zorla.
  if (/(^|\s)(npm run|pnpm|yarn|bun run)\s+\S+/.test(c))
    return viteHint ? `${c} -- --port ${port} --strictPort` : null;
  return null; // tanınmayan → zorlanamaz
}

export interface DevServerChainResult {
  ok: boolean;
  handle?: DevServerHandle;
  cmd?: string;
  /** Başarısız tüm denemeler (success'te ekteki sondan önceki olanlar). */
  attempts: DevServerAttempt[];
}

/**
 * Aday komutları sırayla dener: her aday için spawn → waitForDevServer
 * (multi-port probe). Başarılı olanı döner; tüm adaylar fail ise attempt
 * log'lu fail sonucu. Fail eden her spawn'in process tree'sini öldürür
 * (orphan bırakmaz). Cross-platform (POSIX/Windows).
 *
 * Motivasyon: todomaster gibi full-stack projelerde `npm run dev` backend
 * başlatıyor → port 5173 boş. Chain ikinci adayı (`npm run dev:frontend` veya
 * `npx vite`) dener → Vite 5173 dinler → success.
 *
 * Backward compat: `spawnDevServer` + `waitForDevServer` ayrı API'lar
 * korunuyor; chain runner sadece yeni call site'larda kullanılır.
 */
export async function tryDevServerChain(
  projectRoot: string,
  candidates: Array<{ cmd: string; ports: number[] }>,
  timeoutMsPerAttempt = 20_000,
): Promise<DevServerChainResult> {
  const attempts: DevServerAttempt[] = [];
  // viteHint: aday komutlardan biri vite içeriyorsa proje vite-tabanlı → wrapper
  // komutlarına `-- --port` ile zorlamayı aç (vite PORT env'i yok sayar).
  const viteHint = candidates.some((c) =>
    /(^|\s)(npx |bunx |pnpm exec )?vite(\s|$)/.test(c.cmd),
  );
  for (const cand of candidates) {
    const primary = cand.ports[0] ?? 5173;
    // FALSE-MATCH FIX: yalnız spawn-ÖNCESİ BOŞ olan bir portu hedefle + probe et.
    // primary boşsa onu; doluysa (başka app tutuyor) yukarı ilk boş portu bul.
    // Böylece probe'a gelen yanıt YA bizim sunucumuzdur YA hiç — foreign app'in
    // tuttuğu expected-port ASLA "bizimki" sayılmaz (önceki bug buydu).
    const target = (await isPortFree(primary))
      ? primary
      : await findFreePort(primary + 1, 64, new Set([primary]));
    if (target === null) {
      attempts.push({ cmd: cand.cmd, port: primary, reason: "no_free_port" });
      log.warn("dev-server-launcher", "no free port for candidate", {
        cmd: cand.cmd,
        primary,
      });
      continue;
    }
    // Sunucuyu hedef porta ZORLA (vite --port / next -p; PORT env spawnDevServer'da).
    // augment null → flag eklenmez ama PORT env Express/Next/Flask'i yine yönlendirir;
    // vite landingi başarısızsa target BOŞ kalır → dürüst timeout (false-match değil).
    const cmd = augmentPortFlag(cand.cmd, target, viteHint) ?? cand.cmd;
    const forced = cmd !== cand.cmd;
    // PORT kuralı port bayrağı eklenmeden ÖNCEKİ özgün komutla sorulur (`npm run dev` → betik gövdesi; prompt 54).
    const passPortEnv = await portEnvForCommand(projectRoot, cand.cmd);
    const handle = spawnDevServer(projectRoot, cmd, target, { passPortEnv });
    const ready = await waitForDevServer(target, timeoutMsPerAttempt, { handle });

    if (ready && !handle.exited) {
      log.info("dev-server-launcher", "chain attempt success", {
        cmd,
        port: target,
        forced,
        prior_attempts: attempts.length,
      });
      return { ok: true, handle, cmd, attempts };
    }

    // Bu aday fail — process tree'sini öldür, sonraki adaya geç. GERÇEK çıktıyı sakla.
    const output = handle.recentOutput();
    attempts.push({
      cmd: cand.cmd,
      port: target,
      reason: handle.exited ? "process_died" : "port_timeout",
      ...(output ? { output } : {}),
    });
    killProcessTree(handle.pid);
    log.warn("dev-server-launcher", "chain attempt failed", {
      cmd,
      port: target,
      exited: handle.exited,
      // Baş + son: ilk hata satırı da, yığının sonu da izde kalsın (eskiden yalnız son 500 karakter).
      output: clipHeadTail(output, 600, 400),
      next: attempts.length < candidates.length ? "trying next" : "exhausted",
    });
  }

  return { ok: false, attempts };
}

/**
 * Pure helper: dev server fail durumunda kullanıcıya gösterilecek **net,
 * eyleme dönüştürülebilir** hata mesajı üretir. Tanı bileşenleri:
 *   1. Olayın somut özeti (pid, port, timeout)
 *   2. Process canlı mı (crashed vs port yanıt vermedi ayırımı)
 *   3. `package.json:scripts.dev` parse — Vite çağırıyor mu?
 *   4. Yakalanan çıktının ilk hata satırları (varsa); yoksa olası nedenler + manuel çözüm yolu
 *   5. Resume talimatı
 *
 * Test edilebilir (saf fonksiyon, sadece fs.readFile + isProcessAlive yan
 * etkileri); SDK call yok.
 */
/**
 * SAF: bir npm script'inin DELEGE ettiği diğer script gövdeleri.
 *
 * `concurrently "npm:dev:backend" "npm:dev:frontend"`, `npm run dev:frontend`, `yarn dev:frontend`
 * gibi yollarla asıl iş başka script'e devredilir. Yalnız çağıran script'in metnine bakmak, gerçek
 * dev sunucusunu (alt script'teki `vite`) görmemeye ve kullanıcıya zaten var olan bir şeyi
 * "ekleyin" diye önermeye yol açar (canlı kanıt: cüzdan projesi, 2026-09-16).
 */
export function delegatedScripts(
  script: string,
  scripts: Record<string, string>,
): string[] {
  const adlar = new Set<string>();
  for (const m of script.matchAll(/npm:([A-Za-z0-9:_-]+)/g)) adlar.add(m[1]!);
  for (const m of script.matchAll(/(?:npm run|yarn|pnpm run)\s+([A-Za-z0-9:_-]+)/g)) adlar.add(m[1]!);
  return [...adlar].map((ad) => scripts[ad]).filter((v): v is string => typeof v === "string");
}

/**
 * SAF: komut birden çok süreç başlatıyor mu (ön yüz + arka uç birlikte)? `concurrently`/`npm-run-all`/`run-p` ya da tek `&`
 * (arka plana atma). `&&` sıralı çalıştırmadır, `2>&1` / `&>` yönlendirmedir — sayılmaz. (2026-11-29, prompt 54:
 * `playwright-setup.ts`'ten taşındı; başlatıcı ve Faz 16 ayarı aynı kuralı kullanır.)
 */
export function runsMultipleProcesses(script: string): boolean {
  if (/\b(?:concurrently|npm-run-all|run-p|npm-run-all2)\b/.test(script)) return true;
  return script.replace(/&&/g, " ").replace(/[<>]&|&>/g, " ").includes("&");
}

/** SAF: betik + devrettiği alt betik gövdeleri (en çok üç kat, tekrarsız). */
function expandDelegatedScripts(script: string, scripts: Record<string, string>): string[] {
  const out = [script];
  let frontier = [script];
  for (let depth = 0; depth < 3 && frontier.length > 0; depth++) {
    const next: string[] = [];
    for (const s of frontier) {
      for (const body of delegatedScripts(s, scripts)) {
        if (!out.includes(body)) {
          out.push(body);
          next.push(body);
        }
      }
    }
    frontier = next;
  }
  return out;
}

/**
 * SAF (2026-11-28 prompt 33; 2026-11-29 prompt 54): dev süreçlerine `PORT` verilmeli mi? Yalnız DEV BETİĞİ BİRDEN ÇOK SÜREÇ
 * BAŞLATIYOR ve ön yüz Vite ise verilmez: Vite PORT'u okumaz, PORT yalnız yanındaki arka uca gidip çakışma yaratır. PORT'a
 * göre port seçen ön yüzlerde (Next/Nuxt/CRA/Remix…) PORT korunur. Karar betiğin kendi metnine ve `delegatedScripts`'in
 * çözdüğü alt betiklere birlikte bakar (koşu 53: `concurrently "npm:dev:backend" "npm:dev:frontend"`, `vite` alt betikte).
 * Betik bilinmiyorsa (null) verilir (eski davranış).
 */
export function shouldPassPortEnv(script: string | null, scripts: Record<string, string> = {}): boolean {
  if (!script) return true;
  const bodies = expandDelegatedScripts(script, scripts);
  if (!bodies.some(runsMultipleProcesses)) return true;
  const all = bodies.join("\n");
  const viteFrontend = /\bvite\b/.test(all);
  const portFrontend = /\b(?:next|nuxt|nuxi|react-scripts|remix|astro|ng|gatsby)\b/.test(all);
  return !(viteFrontend && !portFrontend);
}

/**
 * `npm run dev` / `pnpm dev` / `yarn dev` / `bun run dev` → package.json'daki betik gövdesi + bütün betikler; komut bir
 * betik çağrısı değilse ya da çözülemezse `script: null` (çağıran komutun kendisine bakar).
 */
export async function resolvePackageScript(
  projectRoot: string,
  command: string,
): Promise<{ script: string | null; scripts: Record<string, string> }> {
  const m = /^\s*(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?([\w:.-]+)\s*$/.exec(command);
  if (!m?.[1]) return { script: null, scripts: {} };
  try {
    const pkg = JSON.parse(await fs.readFile(join(projectRoot, "package.json"), "utf-8")) as {
      scripts?: Record<string, unknown>;
    };
    const scripts: Record<string, string> = {};
    for (const [k, v] of Object.entries(pkg.scripts ?? {})) if (typeof v === "string") scripts[k] = v;
    return { script: scripts[m[1]] ?? null, scripts };
  } catch {
    return { script: null, scripts: {} };
  }
}

/** Başlatıcının PORT kararı (prompt 54): komutun betiği çözülürse onunla, çözülemezse komutun kendisiyle. */
export async function portEnvForCommand(projectRoot: string, command: string): Promise<boolean> {
  const { script, scripts } = await resolvePackageScript(projectRoot, command);
  return shouldPassPortEnv(script ?? command, scripts);
}

/** SAF (prompt 99): ölen başlatmanın notu — denenen komutlar adıyla (tek komut ya da sırayla hepsi). */
export function startCommandsNote(commands: readonly string[] | undefined): string {
  const cmds = [...new Set((commands ?? []).filter(Boolean))];
  if (cmds.length === 0) return "başlatma komutu başlangıçta çöktü";
  if (cmds.length === 1) return `başlatma komutu başlangıçta çöktü: \`${cmds[0]}\``;
  return `denenen başlatma komutlarının hiçbiri hazır olmadı: ${cmds.map((c) => `\`${c}\``).join(", ")}`;
}

export async function buildDevServerFailMessage(
  projectRoot: string,
  pid: number,
  port: number,
  timeoutMs: number,
  /** Otonom ("hiçbir şey sorma") mod açık mı — açıksa manuel "sen çöz + 'devam et' yaz" park talimatı BASILMAZ
   *  (DONMUŞ HEDEF #1: otonom modda kullanıcıya iş bırakma). MyCL failPhase ile oto-çözer veya dürüstçe durur. */
  neverAsk = false,
  /** Tanıyı üreten faz + bağımlılık durumu. `phaseLabel` verilmezse "Faz 5" (eski davranış) yazılır;
   *  Faz 6 incelemesinden gelen hata "Faz 5" demesin. `depsMissing` çağıranın stack profiliyle
   *  hesapladığı gerçek: bağımlılık dizini yok/boş. */
  opts: {
    phaseLabel?: string;
    depsMissing?: boolean;
    /** Denemelerin yakalanan GERÇEK çıktısı (başarısız adayların `output` alanları). Verilirse ilk hata
     *  satırları iletiye yazılır ve süreç öldüyse tahmin listesinin yerini alır. */
    output?: string;
    /** Prompt 99: MyCL'in denediği başlatma komutları, sırayla (süreç öldüyse iletide adıyla geçer; kural 1). */
    commands?: readonly string[];
  } = {},
): Promise<string> {
  // package.json scripts.dev + scripts.start oku — parse fail veya dosya yoksa boş
  let devScript = "";
  let startScript = "";
  let allScripts: Record<string, string> = {};
  // Prompt 99 (koşu 76): `package.json` satırı yalnız dosya varken yazılır — Python projesinde "npm run dev" yönlendirici değil.
  let hasPackageJson = false;
  try {
    const pkgRaw = await fs.readFile(join(projectRoot, "package.json"), "utf-8");
    hasPackageJson = true;
    const pkg = JSON.parse(pkgRaw) as { scripts?: Record<string, string> };
    allScripts = pkg.scripts ?? {};
    devScript = String(allScripts.dev ?? "");
    startScript = String(allScripts.start ?? "");
  } catch {
    // package.json yok veya bozuk — boş
  }
  // CANLI KANIT (cüzdan projesi, 2026-09-16): dev script'i
  // `concurrently "npm:dev:backend" "npm:dev:frontend"` idi ve `dev:frontend` ZATEN `vite`'tı; ama bu
  // regex yalnız dev script'in KENDİ metnine baktığı için false döndü ve kullanıcıya "dev:frontend
  // ekleyin" diye ZATEN VAR OLAN bir öneri yapıldı. Delegasyonu izle: dev script başka script'leri
  // çağırıyorsa (npm:x / npm run x / yarn x) onların gövdeleri de taranır.
  const DEV_SERVER_RE = /(^|\s|"|')(vite|next|webpack-dev-server|wmr|astro\s+dev)(\s|$)/;
  const hasVite = DEV_SERVER_RE.test(devScript) || delegatedScripts(devScript, allScripts).some((b) => DEV_SERVER_RE.test(b));
  const alive = pid > 0 ? isProcessAlive(pid) : false;

  const lines: string[] = [];
  lines.push(`❌ ${opts.phaseLabel ?? "Faz 5"}: Dev server başlatılamadı.`);
  lines.push(`   pid=${pid}, beklenen port=${port}, timeout=${Math.floor(timeoutMs / 1000)}s.`);
  lines.push(``);
  lines.push(
    `Process durumu: ${alive ? "✓ canlı (port'ta yanıt yok — port mismatch veya cold-start yavaş)" : `✗ ÖLDÜ (${startCommandsNote(opts.commands)})`}`,
  );
  if (hasPackageJson) lines.push(`package.json "dev" script: \`${devScript || "(yok)"}\``);
  lines.push(``);

  // GERÇEK HATA ÖNCE (2026-11-27, deneme koşusu 11): süreç öldüyse ileti eskiden sabit bir tahmin listesi
  // ve "elle başlatın" yazıyordu; MyCL'in yakaladığı çıktı iletiye hiç girmiyordu. Çıktı varsa ilk hata
  // satırları burada gösterilir; "elle başlatın" yalnız hiç çıktı yakalanamadıysa yazılır (aşağıda).
  const errorLines = opts.output ? extractErrorLines(opts.output) : [];
  // Çıktı var ama hata sözcüğü yok → son satırlar "hata" diye etiketlenmeden gösterilir; tahmin listesi kalır.
  const tailLines = opts.output && errorLines.length === 0 ? lastOutputLines(opts.output) : [];
  if (errorLines.length > 0) {
    lines.push(`Sürecin bildirdiği ilk hata satırları:`);
    for (const l of errorLines) lines.push(`  ${l}`);
    lines.push(``);
  } else if (tailLines.length > 0) {
    lines.push(`Sürecin son çıktı satırları (hata sözcüğü bulunamadı):`);
    for (const l of tailLines) lines.push(`  ${l}`);
    lines.push(``);
  }

  // EN TEMEL SEBEP ÖNCE (2026-09-16): bağımlılıklar hiç kurulmamışsa hiçbir script çalışamaz ve
  // script yapısı üzerine kurulan her tahmin yanıltıcı olur. Canlı kanıtta kullanıcı tam bu yüzden
  // "dev script'iniz vite başlatmıyor" okudu; oysa script doğruydu, eksik olan kurulumdu.
  if (opts.depsMissing) {
    lines.push(`⚠ Bağımlılıklar kurulu değil — hiçbir script çalışamaz. Gerçek sebep bu.`);
    lines.push(`MyCL kurulumu kendi denedi; başarısız olduysa nedeni yukarıdaki çıktıda.`);
    if (hasPackageJson) lines.push(`Elle: \`cd ${projectRoot} && npm install\``);
  } else if (!hasPackageJson) {
    // Prompt 99 (koşu 76): package.json olmayan projede (Python, Go …) npm/Vite önerileri yanıltıcı — stack'ten bağımsız
    // yalnız gerçek komut ve başlatma sözleşmesi.
    // Süreç hazır olmadan bittiyse (çöktü ya da beklenen portu dinlemedi) sözleşme: sunucu `PORT`'taki portu dinler.
    if (errorLines.length > 0) lines.push(`Asıl neden yukarıdaki hata satırlarında.`);
    lines.push(`Sunucu \`PORT\` ortam değişkenindeki portu dinlemeli (beklenen port ${port}).`);
    const first = opts.commands?.[0];
    if (first && errorLines.length === 0) lines.push(`Elle görmek için: \`cd ${projectRoot} && ${first}\``);
  } else if (!devScript && startScript) {
    // Backend / start-tabanlı proje (dev script YOK ama start VAR — ör. Express `node ./bin/www`). Vite/frontend
    // önerme ALAKASIZ. Gerçek çöküş nedeni (eksik bağımlılık / çalışmayan servis) yukarıdaki çıktıda + MyCL onu
    // otomatik tamamlamaya çalıştı (deps kurulumu / servis provision); son söz gerçek hataya yönlendirir.
    lines.push(`⚠ Bu bir backend/start-tabanlı proje (\`npm start\` → \`${startScript}\`); frontend dev sunucusu yok.`);
    lines.push(`Çöküş nedeni yukarıdaki çıktıda. Eksik bağımlılık/servis ise MyCL tamamlamayı denedi; kalan engel (ör. app'e özel veritabanı) yukarıda bildirildi.`);
    lines.push(`Elle görmek için: \`cd ${projectRoot} && npm start\``);
  } else if (!devScript) {
    lines.push(`⚠ package.json'da "dev" script tanımlı değil veya okunamadı.`);
    lines.push(`Frontend dev için: \`cd ${projectRoot} && npx vite\` veya proje toolchain'ine uygun komut.`);
  } else if (!hasVite) {
    lines.push(`⚠ "npm run dev" Vite/Next/Webpack-dev-server başlatmıyor.`);
    lines.push(`Bu script muhtemelen backend veya farklı bir process; MyCL frontend HMR'ı bekliyor.`);
    lines.push(``);
    lines.push(`Çözüm A: package.json'a frontend dev script ekleyin:`);
    lines.push(`  "dev:frontend": "vite"`);
    lines.push(`Çözüm B: Yeni terminalde manuel başlatın:`);
    lines.push(`  cd ${projectRoot} && npx vite`);
  } else if (!alive && errorLines.length > 0) {
    // Gerçek hata yukarıda: tahmin listesi ve "elle başlatıp hatayı görün" yazılmaz (hata zaten görünüyor).
    lines.push(`Asıl neden yukarıdaki hata satırlarında.`);
  } else if (!alive) {
    lines.push(`Olası nedenler:`);
    lines.push(`  • Bağımlılık eksik (örn. node_modules yok) → \`npm install\` çalıştırın`);
    lines.push(`  • Backend bağımlılığı down (DB, env vars vb.) — script çıktısına bakın`);
    // "Elle başlatın" yalnız hiç çıktı yakalanamadıysa (çıktı varsa yukarıda gösterildi).
    if (tailLines.length === 0) {
      lines.push(`  • Yeni terminalde manuel başlatın ve gerçek hatayı görün:`);
      lines.push(`    cd ${projectRoot} && npm run dev`);
    }
  } else {
    lines.push(`Olası nedenler:`);
    // v15.8 (2026-05-30): Platform-aware port-check hint (Windows'ta lsof yok).
    const portCheckHint =
      platform() === "win32"
        ? `netstat -ano | findstr :${port}`
        : `lsof -i :${port}`;
    lines.push(`  • Port ${port} dolu — başka bir process kullanıyor olabilir (\`${portCheckHint}\`)`);
    lines.push(`  • vite.config'inde farklı port (örn. \`server.port: 5174\`) — port mismatch`);
    lines.push(`  • Cold-start ${Math.floor(timeoutMs / 1000)} saniyeyi aştı`);
    lines.push(``);
    lines.push(`Çözüm: vite.config'i kontrol edin; veya manuel başlatıp gerçek URL'i alın:`);
    lines.push(`  cd ${projectRoot} && npm run dev`);
  }

  lines.push(``);
  if (neverAsk) {
    // Otonom mod: kullanıcıya "sen çöz" DEME. MyCL failPhase ile ilerler — kod hatasıysa Faz 0 debug oto-çözer;
    // gerçek ortam bağımlılığıysa (DB/servis çalışmıyor, port dolu) net+dürüst durur. "devam et" beklenmez.
    lines.push(
      `🔄 Otonom mod: bu hatayı otomatik ele alıyorum — kod hatasıysa teşhis edip düzeltiyorum; gerçek bir ortam ` +
        `bağımlılığıysa (DB/servis çalışmıyor, port dolu) net sebebini söyleyip dürüstçe duruyorum. Elle müdahale gerekmez.`,
    );
  } else {
    lines.push(`Sorunu çözdükten sonra MyCL'e **"devam et"** yazın — Faz 5 yeniden başlar.`);
  }

  return lines.join("\n");
}
