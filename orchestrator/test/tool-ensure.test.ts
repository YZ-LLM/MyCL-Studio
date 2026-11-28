// tool-ensure — boru hattında eksik güvenlik aracını kurma (prompt 42): tek uçuş, başarısızlık belleği, komut → araç.
// Kurucu enjekte edilir; gerçek brew/go KOŞMAZ.

import { beforeEach, describe, expect, it } from "vitest";
import {
  _resetSecurityToolInstallState,
  ensureSecurityToolOnce,
  hasInstallRecipe,
  securityToolForCommand,
  securityToolInstallFailed,
} from "../src/tool-ensure.js";

beforeEach(() => _resetSecurityToolInstallState());

describe("securityToolForCommand — komutun kurulabilir aracı", () => {
  it("tarifteki araçlar ve MyCL'in osv sarmalayıcısı", () => {
    expect(securityToolForCommand("semgrep --config auto . --error")).toBe("semgrep");
    expect(securityToolForCommand("gitleaks detect --source src/")).toBe("gitleaks");
    expect(securityToolForCommand('node "/opt/mycl/osv-scan.mjs" .')).toBe("osv-scanner");
    expect(securityToolForCommand("nuclei -u http://localhost")).toBe("nuclei");
  });
  it("tarifte olmayan araç → null (kurucu çağrılmaz)", () => {
    expect(securityToolForCommand('node "/opt/mycl/csp-check.mjs"')).toBeNull();
    expect(securityToolForCommand("npm run lint")).toBeNull();
    expect(securityToolForCommand("snyk test")).toBeNull();
  });
  it("tarif listesi boru hattının araçlarını kapsar", () => {
    for (const t of ["nuclei", "katana", "semgrep", "gitleaks", "osv-scanner"]) expect(hasInstallRecipe(t)).toBe(true);
    expect(hasInstallRecipe("constructor")).toBe(false);
  });
});

describe("ensureSecurityToolOnce — tek uçuş + başarısızlık belleği", () => {
  it("altı paralel çağrı → tek kurulum; kayıt bir kez", async () => {
    let calls = 0;
    const attempts: string[] = [];
    const ensure = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 20));
      return true;
    };
    const results = await Promise.all(
      Array.from({ length: 6 }, () => ensureSecurityToolOnce("semgrep", { ensure, onPath: () => true, onAttempt: (b, ok) => void attempts.push(`${b}:${ok}`) })),
    );
    expect(results).toEqual([true, true, true, true, true, true]);
    expect(calls).toBe(1);
    expect(attempts).toEqual(["semgrep:true"]);
  });

  it("kurulum düştü → aynı süreçte ikinci deneme yok; durum görünür", async () => {
    let calls = 0;
    const ensure = async () => {
      calls++;
      return false;
    };
    expect(await ensureSecurityToolOnce("gitleaks", { ensure })).toBe(false);
    expect(await ensureSecurityToolOnce("gitleaks", { ensure })).toBe(false);
    expect(calls).toBe(1);
    expect(securityToolInstallFailed("gitleaks")).toBe(true);
    expect(securityToolInstallFailed("semgrep")).toBe(false);
  });

  it("kurucu 'kuruldu' dese de araç PATH'te değilse başarısız (~/go/bin) — kayıt 'failed', yineleme yok", async () => {
    let calls = 0;
    const attempts: string[] = [];
    const ensure = async () => {
      calls++;
      return true;
    };
    const opts = { ensure, onPath: () => false, onAttempt: (b: string, ok: boolean) => void attempts.push(`${b}:${ok}`) };
    expect(await ensureSecurityToolOnce("nuclei", opts)).toBe(false);
    expect(await ensureSecurityToolOnce("nuclei", opts)).toBe(false);
    expect(calls).toBe(1);
    expect(attempts).toEqual(["nuclei:false"]);
  });

  it("kurucu hata atarsa başarısız sayılır (akış kırılmaz)", async () => {
    const ensure = async (): Promise<boolean> => {
      throw new Error("brew patladı");
    };
    expect(await ensureSecurityToolOnce("osv-scanner", { ensure })).toBe(false);
    expect(securityToolInstallFailed("osv-scanner")).toBe(true);
  });
});
