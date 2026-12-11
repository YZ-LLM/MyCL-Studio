// Prompt 234: ısı bekçisi (yalnız macOS). Fansız makinede yerel model aralıksız çalışınca ısı "ağır" düzeye çıkar; MyCL ile gelen
// bekçi betiği (assets/scripts/mycl-isi-bekcisi.sh) o anda Düşük Güç Modu'nu açar, ısı normale dönünce kapatır. Betiği yönetici
// hakkıyla YALNIZ kullanıcı başlatır: MyCL sudo çalıştırmaz, şifre istemez, saklamaz, yönetici penceresi açmaz, güç ayarını
// değiştirmez. MyCL yalnız şifresiz iki şeyi okur: ısı düzeyi (notifyutil) ve bekçinin süreç listesinde olup olmadığı (ps).
// Bu modülün hiçbir işlevi yerel yazar seçili değilken çağrılmaz (çağıranlar yerel yazar kararından sonra çağırır).

import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import { repoRootFile } from "./phase-registry.js";

/** MyCL ile gelen betik (kurulu uygulamada kaynak klasöründe; geliştirmede depoda). */
export const HEAT_GUARD_BUNDLED = repoRootFile("assets/scripts/mycl-isi-bekcisi.sh");
/**
 * Betiğin çalıştırıldığı kök sahipli yol. Yönetici hakkıyla çalışan dosya kullanıcının yazabildiği yerde durmamalı (dosyayı
 * değiştiren yönetici hakkı kazanır); `/Library/PrivilegedHelperTools` sistemin yardımcı araçlar için kök sahipli klasörüdür.
 */
export const HEAT_GUARD_INSTALLED = "/Library/PrivilegedHelperTools/mycl-isi-bekcisi.sh";
const NOTIFYUTIL = "/usr/bin/notifyutil";
const PMSET = "/usr/bin/pmset";
const PS = "/bin/ps";
const THERMAL_KEY = "com.apple.system.thermalpressurelevel";

/** Kullanıcının terminalde çalıştıracağı tam komut: kök sahipli yola kopyalar ve oradan başlatır (Ctrl-C ile durur). */
export function heatGuardCommand(bundled: string = HEAT_GUARD_BUNDLED): string {
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  return (
    `sudo /usr/bin/install -d -o root -g wheel -m 755 /Library/PrivilegedHelperTools && ` +
    `sudo /usr/bin/install -o root -g wheel -m 755 ${q(bundled)} ${HEAT_GUARD_INSTALLED} && ` +
    `sudo ${HEAT_GUARD_INSTALLED}`
  );
}

/** Saf: bekçinin karar kuralı (betiğin kuralıyla aynı; betik sınaması burada). Düzey ≥ 2 ve mod kapalı → aç; düzey 0 ve mod açık → kapat. */
export function heatGuardAction(level: number | null, lowPower: 0 | 1 | null): "aç" | "kapat" | "yok" {
  if (level === null || lowPower === null) return "yok";
  if (level >= 2 && lowPower === 0) return "aç";
  if (level === 0 && lowPower === 1) return "kapat";
  return "yok";
}

/** Saf: `notifyutil -g` çıktısından ısı düzeyi ("<anahtar> <sayı>"); okunamazsa null. */
export function parseThermalLevel(out: string): number | null {
  const m = /^\S+\s+(\d+)\s*$/m.exec(out.trim());
  return m ? Number(m[1]) : null;
}

/** Saf: süreç listesinde (`ps -axo command=`) kök sahipli yoldaki bekçi var mı. */
export function guardInProcessList(psOut: string, installed: string = HEAT_GUARD_INSTALLED): boolean {
  return psOut.split("\n").some((l) => l.includes(installed));
}

export type Run = (file: string, args: string[]) => Promise<{ ok: boolean; out: string; error?: string }>;
const run: Run = (file, args) =>
  new Promise((resolve) => {
    execFile(file, args, { timeout: 5000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) =>
      resolve(err ? { ok: false, out: String(stdout ?? ""), error: err.message } : { ok: true, out: String(stdout) }),
    );
  });
const exists = async (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );

export interface HeatGuardStatus {
  /** macOS değilse false (özellik yok). */
  supported: boolean;
  /** Bekçi süreç listesinde mi (destek yoksa ya da okunamadıysa false). */
  running: boolean;
  /** Başlatma komutu (yalnız macOS). */
  command: string | null;
  /** macOS'ta gerekli araç yoksa ya da süreç listesi okunamazsa görünür hata metni. */
  error: string | null;
}

export interface HeatGuardEnv {
  platform?: NodeJS.Platform;
  run?: Run;
  exists?: (p: string) => Promise<boolean>;
}

/** I/O: bekçinin durumu (şifresiz). Linux'ta destek yok; macOS'ta araç eksikse görünür hata (sessiz geçme yok). */
export async function heatGuardStatus(env: HeatGuardEnv = {}): Promise<HeatGuardStatus> {
  const platform = env.platform ?? process.platform;
  if (platform !== "darwin") return { supported: false, running: false, command: null, error: null };
  const has = env.exists ?? exists;
  const command = heatGuardCommand();
  const missing: string[] = [];
  for (const p of [NOTIFYUTIL, PMSET, PS]) if (!(await has(p))) missing.push(p);
  if (missing.length > 0) return { supported: true, running: false, command, error: `gerekli sistem aracı yok: ${missing.join(", ")}` };
  const r = await (env.run ?? run)(PS, ["-axo", "command="]);
  if (!r.ok) return { supported: true, running: false, command, error: `süreç listesi okunamadı: ${r.error ?? "bilinmeyen hata"}` };
  return { supported: true, running: guardInProcessList(r.out), command, error: null };
}

/** I/O: ısı düzeyi (0 normal, 1 orta, 2 ağır…); macOS değilse ya da okunamazsa null. */
export async function readThermalLevel(env: HeatGuardEnv = {}): Promise<number | null> {
  if ((env.platform ?? process.platform) !== "darwin") return null;
  const r = await (env.run ?? run)(NOTIFYUTIL, ["-g", THERMAL_KEY]);
  return r.ok ? parseThermalLevel(r.out) : null;
}

let linuxNoticeShown = false;
/** Testler için: tek seferlik Linux bilgisinin durumunu sıfırlar. */
export function resetHeatGuardNoticeForTest(): void {
  linuxNoticeShown = false;
}

/**
 * I/O: Faz 8 yerel yazarla başlarken bekçi bildirimi. Çalışmıyorsa görünür uyarı (neden ve tam komut), çalışıyorsa tek satır;
 * iş durmaz. Linux'ta özellik yok: bu süreçte bir kez söylenir. macOS'ta araç eksikse görünür hata satırı.
 */
export async function heatGuardNotice(say: (line: string) => void, env: HeatGuardEnv = {}): Promise<HeatGuardStatus> {
  const s = await heatGuardStatus(env);
  if (!s.supported) {
    if (!linuxNoticeShown) {
      linuxNoticeShown = true;
      say("ℹ️ Isı bekçisi yalnız macOS'ta var; bu sistemde yerel model ısı bekçisi olmadan çalışıyor.");
    }
    return s;
  }
  if (s.error) {
    say(`❌ Isı bekçisinin durumu okunamadı: ${s.error}. Yerel yazım sürüyor; ısı düzeyi kayda girmeyebilir.`);
    return s;
  }
  if (s.running) {
    say("🌡️ Isı bekçisi çalışıyor: ısı ağır düzeye çıkınca Düşük Güç Modu açılacak.");
    return s;
  }
  say(
    "⚠️ Isı bekçisi çalışmıyor. Fansız makinede yerel model aralıksız çalışınca ısı birkaç dakikada ağır düzeye çıkar; bekçi o anda " +
      "Düşük Güç Modu'nu açar, ısı normale dönünce kapatır. İş durmuyor. Başlatmak için terminalde çalıştır (şifreyi sen girersin; " +
      "betik kök sahipli klasöre kopyalanır, Ctrl-C ile durur ve modu kapalı bırakır):\n\n```\n" +
      s.command +
      "\n```",
  );
  return s;
}
