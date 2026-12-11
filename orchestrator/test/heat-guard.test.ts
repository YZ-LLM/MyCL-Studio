// Prompt 234: ısı bekçisi. Gerçek pmset, notifyutil ya da ps yok: komutlar sahte işlevle döner.

import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { codeText, oneLine } from "./helpers/source-text.js";
import {
  HEAT_GUARD_INSTALLED,
  guardInProcessList,
  heatGuardAction,
  heatGuardCommand,
  heatGuardNotice,
  heatGuardStatus,
  parseThermalLevel,
  readThermalLevel,
  resetHeatGuardNoticeForTest,
  type Run,
} from "../src/heat-guard.js";

const calls: Array<{ file: string; args: string[] }> = [];
const fakeRun =
  (ps: string, thermal = "com.apple.system.thermalpressurelevel 2\n", ok = true): Run =>
  async (file, args) => {
    calls.push({ file, args });
    if (!ok) return { ok: false, out: "", error: "izin yok" };
    return { ok: true, out: file === "/bin/ps" ? ps : thermal };
  };
const all = async () => true;
const mac = (ps: string, extra: Partial<Parameters<typeof heatGuardStatus>[0]> = {}) => ({ platform: "darwin" as const, run: fakeRun(ps), exists: all, ...extra });

beforeEach(() => {
  calls.length = 0;
  resetHeatGuardNoticeForTest();
});

describe("saf parçalar", () => {
  it("karar kuralı Ümit'in kuralıyla aynı: düzey ≥ 2 ve mod kapalı → aç; düzey 0 ve mod açık → kapat; orta düzey dokunmaz", () => {
    expect(heatGuardAction(2, 0)).toBe("aç");
    expect(heatGuardAction(3, 0)).toBe("aç");
    expect(heatGuardAction(2, 1)).toBe("yok");
    expect(heatGuardAction(0, 1)).toBe("kapat");
    expect(heatGuardAction(0, 0)).toBe("yok");
    expect(heatGuardAction(1, 1)).toBe("yok");
    expect(heatGuardAction(1, 0)).toBe("yok");
    expect(heatGuardAction(null, 0)).toBe("yok");
  });

  it("ısı düzeyi okuma ve süreç listesinde bekçi", () => {
    expect(parseThermalLevel("com.apple.system.thermalpressurelevel 2\n")).toBe(2);
    expect(parseThermalLevel("hata")).toBeNull();
    expect(guardInProcessList(`/usr/bin/sudo ${HEAT_GUARD_INSTALLED}\n/bin/zsh -f ${HEAT_GUARD_INSTALLED}\n`)).toBe(true);
    expect(guardInProcessList("/bin/zsh -f /Users/x/mycl-isi-bekcisi.sh\n")).toBe(false);
  });

  it("komut kök sahipli yola kopyalar ve oradan başlatır; boşluklu yol tırnaklı", () => {
    const c = heatGuardCommand("/Applications/MyCL Studio.app/x/mycl-isi-bekcisi.sh");
    expect(c).toBe(
      "sudo /usr/bin/install -d -o root -g wheel -m 755 /Library/PrivilegedHelperTools && " +
        "sudo /usr/bin/install -o root -g wheel -m 755 '/Applications/MyCL Studio.app/x/mycl-isi-bekcisi.sh' /Library/PrivilegedHelperTools/mycl-isi-bekcisi.sh && " +
        "sudo /Library/PrivilegedHelperTools/mycl-isi-bekcisi.sh",
    );
  });
});

describe("durum ve bildirim (sahte komutlar)", () => {
  it("çalışıyor: tek satır bilgi; şifresiz ps ile okunur, sudo ya da pmset çağrısı yok", async () => {
    const said: string[] = [];
    const s = await heatGuardNotice((l) => said.push(l), mac(`/bin/zsh -f ${HEAT_GUARD_INSTALLED}\n`));
    expect(s).toMatchObject({ supported: true, running: true, error: null });
    expect(said).toEqual(["🌡️ Isı bekçisi çalışıyor: ısı ağır düzeye çıkınca Düşük Güç Modu açılacak."]);
    expect(calls).toEqual([{ file: "/bin/ps", args: ["-axo", "command="] }]);
  });

  it("çalışmıyor: görünür uyarı, neden ve tam komut; iş durmaz", async () => {
    const said: string[] = [];
    const s = await heatGuardNotice((l) => said.push(l), mac("/usr/sbin/cfprefsd\n"));
    expect(s.running).toBe(false);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain("⚠️ Isı bekçisi çalışmıyor.");
    expect(said[0]).toContain("İş durmuyor.");
    expect(said[0]).toContain("```\n" + heatGuardCommand() + "\n```");
  });

  it("macOS'ta araç yoksa ya da ps okunamazsa görünür hata, sessiz geçme yok", async () => {
    const said: string[] = [];
    await heatGuardNotice((l) => said.push(l), mac("", { exists: async (p: string) => p !== "/usr/bin/pmset" }));
    await heatGuardNotice((l) => said.push(l), { platform: "darwin", run: fakeRun("", "", false), exists: all });
    expect(said[0]).toBe("❌ Isı bekçisinin durumu okunamadı: gerekli sistem aracı yok: /usr/bin/pmset. Yerel yazım sürüyor; ısı düzeyi kayda girmeyebilir.");
    expect(said[1]).toContain("süreç listesi okunamadı: izin yok");
  });

  it("Linux: özellik yok, bir kez söylenir; komut çalıştırılmaz", async () => {
    const said: string[] = [];
    const linux = { platform: "linux" as const, run: fakeRun(""), exists: all };
    await heatGuardNotice((l) => said.push(l), linux);
    await heatGuardNotice((l) => said.push(l), linux);
    expect(said).toEqual(["ℹ️ Isı bekçisi yalnız macOS'ta var; bu sistemde yerel model ısı bekçisi olmadan çalışıyor."]);
    expect(await readThermalLevel(linux)).toBeNull();
    expect(calls).toEqual([]);
  });

  it("ısı düzeyi notifyutil ile okunur", async () => {
    expect(await readThermalLevel(mac(""))).toBe(2);
    expect(calls).toEqual([{ file: "/usr/bin/notifyutil", args: ["-g", "com.apple.system.thermalpressurelevel"] }]);
  });
});

describe("betik ve bağlantı (kaynak)", () => {
  it("betik dar: başlangıç dosyası okumaz, PATH sabit, araçlar tam yolla, kuralı ve çıkışta mod kapatma", () => {
    const sh = readFileSync(new URL("../../assets/scripts/mycl-isi-bekcisi.sh", import.meta.url), "utf-8");
    expect(sh.split("\n")[0]).toBe("#!/bin/zsh -f");
    expect(sh).toContain("export PATH=/usr/bin:/bin:/usr/sbin:/sbin");
    expect(sh).toContain("trap '/usr/bin/pmset -a lowpowermode 0;");
    expect(sh).toContain("$l -ge 2 && $m == 0 ]]; then /usr/bin/pmset -a lowpowermode 1;");
    expect(sh).toContain("$l -eq 0 && $m == 1 ]]; then /usr/bin/pmset -a lowpowermode 0;");
    expect(sh).toContain("/bin/sleep 3");
    expect(sh).not.toMatch(/\bsource\b|\bcurl\b|\beval\b|\$HOME|\$\{?[A-Z_]+\}?\s*\/|>\s*\//);
  });

  it("yerel yazar seçili değilken çağrı yok: bildirim yerel yazım dalında, ayar durumu yalnız ollama seçiliyken", () => {
    const p8 = oneLine(codeText(readFileSync(new URL("../src/phase-8.ts", import.meta.url), "utf-8")));
    const inLocal = p8.indexOf("if (local) { const freshForLocal");
    expect(inLocal).toBeGreaterThan(0);
    expect(p8.indexOf("await heatGuardNotice(")).toBeGreaterThan(inLocal);
    expect(p8.indexOf("await heatGuardNotice(")).toBeLessThan(p8.indexOf("const res = await this.runLocalWriting(local);"));
    expect(p8).toContain('...(process.platform === "darwin" ? { heatLevel: () => readThermalLevel() } : {}),');
    const idx = oneLine(codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8")));
    expect(idx).toContain('return writer.kind === "ollama" ? { writer, heat_guard: await heatGuardStatus() } : { writer };');
  });
});
