// Prompt 133 (deneme 106 ve 103): Faz 11-17'deki kapı içi düzeltme önceki bir kapının sağladığını sessizce geri alabiliyordu.
// 106'da Faz 13 `package.json`'a güvenlik override'ı ekledi, Faz 16'nın düzeltmesi onu SİLDİ ve Faz 13 yeniden koşmadı; 103'te
// Faz 16'nın düzeltmesi CSP'ye `'unsafe-inline'` ekledi ve Faz 13'ün CSP denetimi yeniden koşmadı.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { backendOutputTail } from "../src/phase-8.js";
import { PHASE_TRANSITIONS } from "../src/phase-registry.js";
import { managedAppRecentOutput, noteManagedApp, clearManagedApp } from "../src/process-utils.js";
import { e2eSetupRecheckStep, lateFixRecheckStep } from "../src/task-completion.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const ROOT = "/p";
const src = readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8");

describe("lateFixRecheckStep — geç düzeltme ürün dosyasına dokununca önceki kapılar", () => {
  it("(a) deneme 106: Faz 16 düzeltmesi package.json'a dokunur → dönüş", () => {
    expect(lateFixRecheckStep({ phase: 16, projectRoot: ROOT, editedFiles: ["/p/package.json"], alreadyRechecked: false })).toEqual({
      kind: "recheck",
      productFiles: ["package.json"],
    });
    // 103: CSP satırı index.html'de.
    expect(lateFixRecheckStep({ phase: 16, projectRoot: ROOT, editedFiles: ["/p/index.html"], alreadyRechecked: false }).kind).toBe("recheck");
  });

  it("(b) yalnız test dosyası (mycl-e2e/x.e2e.ts) ya da MyCL'in kendi çıktısı değişti → dönüş yok (bugünkü gibi)", () => {
    for (const files of [["/p/mycl-e2e/x.e2e.ts"], ["/p/tests/test_api.py", "/p/src/a.test.ts"], ["/p/.mycl/state.json", "/p/devs/x/iter-spec.md"]]) {
      expect(lateFixRecheckStep({ phase: 16, projectRoot: ROOT, editedFiles: files, alreadyRechecked: false })).toEqual({ kind: "none" });
    }
  });

  it("(c) ikinci ürün dokunuşu → kapı içi kabul edilmez (refuse)", () => {
    expect(lateFixRecheckStep({ phase: 14, projectRoot: ROOT, editedFiles: ["/p/server/app.ts"], alreadyRechecked: true })).toEqual({
      kind: "refuse",
      productFiles: ["server/app.ts"],
    });
  });

  it("(d) Faz 9 ve 10'un kendi düzeltmesi → dönüş yok (bugünkü gibi)", () => {
    for (const phase of [9, 10]) {
      expect(lateFixRecheckStep({ phase, projectRoot: ROOT, editedFiles: ["/p/package.json"], alreadyRechecked: false })).toEqual({ kind: "none" });
    }
  });
});

describe("kablolama", () => {
  it("iki kabul noktası (genel kapı içi düzeltme ve Faz 13 güvenlik düzeltmesi) dönüşü Faz 10'dan başlatır", () => {
    expect(src).toContain("const late = await lateFixRecheck(state, next, courtFix ? fixChangedFiles(courtFix) : []);");
    expect(src).toContain("const late13 = await lateFixRecheck(state, 13, [...sec13Edited]);");
    // Prompt 183/184: üçüncü dönüş noktası Faz 16 hazırlığının bildirim değişikliği (geç düzeltme damgasından bağımsız; döngü koşusunun yerel bayrağı).
    // Prompt 200: dördüncü dönüş noktası akış sonundaki odaklı risk incelemesinin düzeltmeleri (`runPostReviewCheck` → "fixed").
    expect(oneLine(codeText(src)).split("cur = 9 as PhaseId").length - 1).toBe(4);
    // Faz 6 incelemesi yeniden istenmez: Faz 9'dan sonraki faz 10.
    expect(PHASE_TRANSITIONS[9]).toBe(10);
  });
  it("olay, görünür satır ve yinelemede bir kez sınırı", () => {
    expect(src).toContain('event: "late-fix-recheck",');
    expect(src).toContain('event: "late-fix-recheck-refused",');
    expect(src).toContain("önceki kesin kapılar Faz 10'dan yeniden koşuyor.");
    expect(src).toContain("alreadyRechecked: iter !== undefined && state.late_fix_recheck_iter === iter,");
  });
  it("inceleme bulgusu: reddetmede eski mahkeme 'escalate' hükmü düşer (failPhase taze inceler, kabul edip ilerlemez)", () => {
    const i = src.indexOf("outcome = { kind: \"fail\", rescans: 0, stderr: late.reason };");
    const j = src.indexOf("gateLoopEscalateRuling = undefined;", i);
    expect(i).toBeGreaterThan(0);
    expect(j).toBeGreaterThan(i);
    expect(j - i).toBeLessThan(500);
  });
  it("davranış regresyonu: dönüş kararı gerileme koruması YEŞİLKEN verilir (kırmızıyken bugünkü yol önce gelir)", () => {
    const i = src.indexOf("const rg = await runRegressionGuard(state, cfg, next, rgBase);");
    const late = src.indexOf("const late = await lateFixRecheck(state, next, courtFix ? fixChangedFiles(courtFix) : []);");
    // Prompt 255: kırmızıda önce geri alıp aynı onarıma dönüş; dönüş tutmazsa bugünkü yol.
    const rgFail = src.indexOf('if (ret?.kind === "gate-fail") {', i);
    expect(i).toBeGreaterThan(0);
    expect(rgFail).toBeGreaterThan(i);
    expect(late).toBeGreaterThan(rgFail);
  });
});

describe("gerçek uygulama doğrulaması düşünce arka uç çıktısı (karar 4)", () => {
  const OUT = [
    "[dev:frontend] VITE ready in 300 ms",
    "[dev:frontend] http proxy error: /api/appointments ECONNREFUSED",
    "[dev:backend] Error: Cannot find module 'better-sqlite3'",
    "[dev:backend]     at Module._resolveFilename",
    "[dev:build] done",
  ].join("\n");
  it("ön yüz önekli satırlar atılır; arka uç ve öteki önekler kalır ('build' içindeki 'ui' ön yüz sayılmaz)", () => {
    expect(backendOutputTail(OUT)).toEqual([
      "[dev:backend] Error: Cannot find module 'better-sqlite3'",
      "[dev:backend]     at Module._resolveFilename",
      "[dev:build] done",
    ]);
  });
  it("önek yoksa (tek süreç) bütün çıktının kuyruğu; en çok maxLines", () => {
    const plain = Array.from({ length: 20 }, (_, k) => `line ${k}`).join("\n");
    expect(backendOutputTail(plain, 3)).toEqual(["line 17", "line 18", "line 19"]);
  });
  it("yönetilen uygulama kaydı başlatıcının çıktısını okur; kayıt yoksa boş", () => {
    clearManagedApp();
    expect(managedAppRecentOutput()).toBe("");
    noteManagedApp(process.pid, 8123, () => "[dev:backend] boom");
    expect(managedAppRecentOutput()).toBe("[dev:backend] boom");
    clearManagedApp();
  });
  it("ayrıntıya arka uç kuyruğu eklenir; tamamı iz kaydına", () => {
    expect(src).toContain("const backendTail = backendOutputTail(stripAnsi(managedAppRecentOutput()));");
    // Prompt 172: ardından bekleyen adım ve kanıt dosyası eklendiği için satır sonu değişti; parça aynen.
    expect(src).toContain('(backendTail.length > 0 ? ` || backend: ${backendTail.join(" ⏎ ").slice(-700)}` : "")');
    expect(src).toContain('log.warn("orchestrator", "realapp-verify-fail — arka uç çıktısı"');
  });
});

// Prompt 183 (deneme 155): Faz 16 hazırlığı uçtan uca test bağımlılığını kurunca bildirim ve kilit dosyası değişir; önceki kesin
// kapılar bunu görmeden geçmişti (bir proje testi kırmızıya döndü, hüküm PASS oldu). Prompt 184: sınır geç düzeltme damgasından
// ayrıldı (o damga kullanılmışsa her ilk kurulum Faz 16'da düşüyordu) ve döngü koşusunun yerel bayrağı oldu (sonsuz döngü yok).
describe("e2eSetupRecheckStep — Faz 16 hazırlığı bildirimi değiştirince", () => {
  it("bildirim değişmedi (already; yalnız iskelet yazılsa da) → none (bugünkü gibi)", () => {
    for (const gateLoop of [true, false])
      for (const alreadyRechecked of [true, false])
        expect(e2eSetupRecheckStep({ manifestChanged: false, gateLoop, alreadyRechecked })).toBe("none");
  });
  it("kapı döngüsü dışında yalnız not; döngüde ilk sefer yeniden koşu, ikinci sefer yalnız not (ret yok)", () => {
    expect(e2eSetupRecheckStep({ manifestChanged: true, gateLoop: false, alreadyRechecked: false })).toBe("note");
    expect(e2eSetupRecheckStep({ manifestChanged: true, gateLoop: false, alreadyRechecked: true })).toBe("note");
    expect(e2eSetupRecheckStep({ manifestChanged: true, gateLoop: true, alreadyRechecked: false })).toBe("recheck");
    expect(e2eSetupRecheckStep({ manifestChanged: true, gateLoop: true, alreadyRechecked: true })).toBe("note");
  });
  it("kablolama: hazırlık yalnız `installed`te bildirim değişikliği döndürür; döngü Faz 10'dan sürer, öteki iki yol yalnız not", () => {
    const code = oneLine(codeText(src));
    expect(code).toContain(
      'return ensureRes.action === "installed" ? { proceed: true, manifestChanged: true, installMessage: ensureRes.message } : { proceed: true, manifestChanged: false };',
    );
    expect(code).toContain(
      'if ((await e2eSetupRecheck(state, pre, true, e2eSetupRechecked)) === "recheck") { e2eSetupRechecked = true; cur = 9 as PhaseId; continue; }',
    );
    expect(code).toContain("let e2eSetupRechecked = false;");
    expect(code.split("e2eSetupRechecked = true;").length - 1).toBe(1);
    // ret dalı yok: Faz 16 bu yolda düşürülmez
    expect(code).not.toContain("failPhase(16,");
    // Prompt 256: tek faz koşusunun (`runPhaseOnce`) not yolu onunla birlikte silindi; kalan iki not yolu bulgu kuyruğunda.
    expect(code.split("await e2eSetupRecheck(state, pre, false);").length - 1).toBe(0);
    expect(code.split("await e2eSetupRecheck(st, pre, false);").length - 1).toBe(2);
    // prompt 133'ün damgası yalnız kendi yolunda okunur ve yazılır
    expect(code.split("state.late_fix_recheck_iter === iter").length - 1).toBe(1);
    expect(code.split("late_fix_recheck_iter: iter").length - 1).toBe(1);
    expect(code).toContain('event: "e2e-setup-recheck",');
  });
});
