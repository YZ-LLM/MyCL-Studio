// tool-ensure — güvenlik araçlarını RUNTIME'da garanti et (YZLLM "güvenlik aracı atlanamaz").
//
// setup.sh yeni makinede kurar; bu modül çalışma-anında bir araç EKSİKSE KURMAYI dener
// (mac: brew, linux: go/pipx) → sessiz skip YOK. Kurulamazsa GÖRÜNÜR hata + false döner;
// çağıran taramayı eksik koşar ama kullanıcı bunu bilir (sahte-yeşil yok).
//
// NOT (linux): `go install` ~/go/bin'e koyar; o dizin PATH'te değilse aynı süreçte bulunmaz —
// bu yüzden install sonrası ~/go/bin'i de kontrol ederiz. Birincil kurulum yolu setup.sh'tir.

import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir, platform } from "node:os";
import { join } from "node:path";
import { emitChatMessage } from "./ipc.js";
import { log } from "./logger.js";

const INSTALL_TIMEOUT_MS = 240_000;

// Tarifler setup.sh'teki `install_tool` satırlarıyla AYNI (tek kaynak orada; 2026-11-28 prompt 42: boru hattının
// kullandığı gitleaks ve osv-scanner eklendi — paket ve modül yolları setup.sh'ten birebir alındı, uydurulmadı).
const RECIPE: Record<string, { brew: string; go?: string }> = {
  nuclei: { brew: "nuclei", go: "github.com/projectdiscovery/nuclei/v3/cmd/nuclei@latest" },
  katana: { brew: "katana", go: "github.com/projectdiscovery/katana/cmd/katana@latest" },
  semgrep: { brew: "semgrep" }, // go paketi yok → brew (mac) / pipx (linux)
  gitleaks: { brew: "gitleaks", go: "github.com/gitleaks/gitleaks/v8@latest" },
  "osv-scanner": { brew: "osv-scanner", go: "github.com/google/osv-scanner/v2/cmd/osv-scanner@latest" },
};

/** Bu araç için kurulum tarifi var mı. */
export function hasInstallRecipe(bin: string): boolean {
  return Object.prototype.hasOwnProperty.call(RECIPE, bin);
}

/**
 * SAF (prompt 42): bir tarama komutunun kurulabilir güvenlik aracı. İlk sözcük tarifteyse o; MyCL'in osv-scanner
 * sarmalayıcısı (`node …/osv-scan.mjs`) `osv-scanner`. Öteki komutlarda null (kurucu çağrılmaz, davranış aynen).
 */
export function securityToolForCommand(cmd: string): string | null {
  const first = cmd.trim().split(/\s+/)[0] ?? "";
  if (first === "node" && /osv-scan\.mjs/.test(cmd)) return "osv-scanner";
  return hasInstallRecipe(first) ? first : null;
}

// Süreç içi tek uçuş (prompt 42): ek taramalar paralel koşar (altı semgrep taraması aynı anda) → araç başına TEK
// kurulum; ötekiler aynı sözü bekler. Başarısız kurulum bu süreçte yeniden denenmez (her faz girişinde dört dakika
// beklenmesin); sonuç her atlamada görünür kalır (çağıran `securityToolInstallFailed` ile iletiye ekler).
const _inflight = new Map<string, Promise<boolean>>();
const _failedInstalls = new Set<string>();

/** Bu süreçte kurulumu denenip başarısız olan araç mı. */
export function securityToolInstallFailed(bin: string): boolean {
  return _failedInstalls.has(bin);
}

/** Yalnız test: süreç içi kurulum belleğini sıfırla. */
export function _resetSecurityToolInstallState(): void {
  _inflight.clear();
  _failedInstalls.clear();
}

/**
 * Boru hattı yolu: `ensureSecurityTool`'u araç başına tek uçuşla ve başarısızlık belleğiyle çağırır. `onAttempt`
 * yalnız GERÇEK deneme yapan çağrıda bir kez çağrılır (denetim kaydı). 🛡️ butonu `ensureSecurityTool`'u doğrudan
 * kullanmaya devam eder (davranışı aynen). `ensure` enjekte edilebilir (testte gerçek brew koşmaz).
 */
/** Araç PATH'te mi (taramalar aracı PATH'ten bulur; `installed()` ise ~/go/bin'i de sayar). */
function onPath(bin: string): boolean {
  try {
    execFileSync("sh", ["-c", `command -v ${bin}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export async function ensureSecurityToolOnce(
  bin: string,
  deps: {
    ensure?: (bin: string) => Promise<boolean>;
    onAttempt?: (bin: string, ok: boolean) => void | Promise<void>;
    /** Taramanın aracı bulup bulamayacağı (PATH). Enjekte edilebilir. */
    onPath?: (bin: string) => boolean;
  } = {},
): Promise<boolean> {
  if (_failedInstalls.has(bin)) return false;
  const running = _inflight.get(bin);
  if (running) return running;
  const p = (async () => {
    let ok = false;
    try {
      ok = await (deps.ensure ?? ensureSecurityTool)(bin);
    } catch (e) {
      log.warn("tool-ensure", "kurulum hata verdi", { bin, error: String(e) });
      ok = false;
    }
    // Kurucu ~/go/bin'deki ikiliyi de "kurulu" sayar; ama taramalar aracı PATH'ten bulur (inceleme bulgusu). PATH'te
    // değilse "kuruldu" deyip tarama yine bulamazdı → başarısız say ve nedeni GÖRÜNÜR söyle.
    if (ok && !(deps.onPath ?? onPath)(bin)) {
      emitChatMessage(
        "error",
        `❌ \`${bin}\` kurulu ama PATH'te değil (büyük olasılıkla \`~/go/bin\`) — taramalar onu bulamıyor. ` +
          "`~/go/bin` klasörünü PATH'e ekleyip MyCL'i yeniden başlat.",
      );
      ok = false;
    }
    if (!ok) _failedInstalls.add(bin);
    try {
      await deps.onAttempt?.(bin, ok);
    } catch {
      /* kayıt yazılamadı — kurulum sonucunu değiştirmez */
    }
    return ok;
  })();
  _inflight.set(bin, p);
  try {
    return await p;
  } finally {
    _inflight.delete(bin);
  }
}

function installed(bin: string): boolean {
  try {
    execFileSync("sh", ["-c", `command -v ${bin}`], { stdio: "ignore" });
    return true;
  } catch {
    return existsSync(join(homedir(), "go", "bin", bin)); // go install hedefi (PATH dışı olabilir)
  }
}

/** Kurulum komutunu (brew/go/pipx) çalıştır — gerçek env (brew/go PATH gerekir). Bounded. */
function runInstall(cmd: string): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ok);
    };
    let child: ReturnType<typeof spawn>;
    try {
      // Güvenilir kurulum komutu → gerçek env (brew/go'yu PATH'te bulsun).
      child = spawn(cmd, { shell: true, stdio: "ignore", env: { ...process.env } });
    } catch {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        /* zaten ölmüş */
      }
      done(false);
    }, INSTALL_TIMEOUT_MS);
    child.on("error", () => done(false));
    child.on("close", (code) => done(code === 0));
  });
}

/**
 * Güvenlik aracını garanti et: kuruluysa true; değilse KURMAYI dener (mac brew / linux go|pipx).
 * Kurulamazsa GÖRÜNÜR hata + false (sessiz atlama YOK). Bilinmeyen araç → false.
 */
export async function ensureSecurityTool(bin: string): Promise<boolean> {
  if (installed(bin)) return true;
  const r = RECIPE[bin];
  if (!r) return false;
  emitChatMessage("system", `🔧 Güvenlik aracı \`${bin}\` kurulu değil — kuruluyor (atlanmaz, biraz sürebilir)…`);
  log.info("tool-ensure", "installing", { bin });
  const os = platform();
  if (os === "darwin" && installed("brew")) {
    if ((await runInstall(`brew install ${r.brew}`)) && installed(bin)) return ok(bin);
  }
  if (r.go && installed("go")) {
    if ((await runInstall(`GOBIN="$HOME/go/bin" go install ${r.go}`)) && installed(bin)) return ok(bin);
  }
  if (bin === "semgrep") {
    if (installed("pipx") && (await runInstall("pipx install semgrep")) && installed(bin)) return ok(bin);
    if (installed("pip3") && (await runInstall("pip3 install --user semgrep")) && installed(bin)) return ok(bin);
  }
  emitChatMessage(
    "error",
    `❌ \`${bin}\` kurulamadı — güvenlik taraması bu araç olmadan EKSİK kalır (atlanmadı, bilgi veriliyor). ` +
      `Elle kur: \`brew install ${r.brew}\`${r.go ? ` veya \`go install ${r.go}\`` : ""}, sonra tekrar dene.`,
  );
  return false;
}

function ok(bin: string): boolean {
  emitChatMessage("system", `✓ \`${bin}\` kuruldu.`);
  return true;
}

/** Birden çok aracı sırayla garanti et (brew/go kilidi çakışmasın). Hepsi kurulu mu döner. */
export async function ensureSecurityTools(bins: string[]): Promise<boolean> {
  let all = true;
  for (const b of bins) {
    if (!(await ensureSecurityTool(b))) all = false;
  }
  return all;
}
