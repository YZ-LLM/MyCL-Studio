// Prompt 283 (denemeler 297, 301, 302; otopark-289 "Kılavuz kaldırma"): Faz 8 son koşusu 6 kez düştü. Düşen testler isteğin AC5
// testleriydi (mycl-e2e altında adında "kilavuz" geçen dosya kalmamalı); MyCL'in kendi doğrulama dosyası adını niyetten aldığı için
// "kilavuz" taşıyordu. Hata analizi düşen test adlarını görmedi, eski Menü testini onardı; onarımlar geri alındı. Artık: doğrulama
// dosyasının adı istek sözcüğü taşımaz; düşen test adları hata analizine gider; analiz yapıda "uygulama / test yanlış" der; MyCL'in
// bu istekte yazdığı yanlış doğrulama testi kaldırılır (gerçek uygulama doğrulaması onu bağımsız yeniden yazar); kırık test varken
// "kabul et" önerilmez; çalışan işin metninin birebir yeniden gönderimi ikinci iş eklemez, geri alma noktasını silmez.

import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildErrorAnalysisPrompt, FAULT_RULE, faultAuditTag, findingOfSelection, parseErrorAnalysisBlock } from "../src/error-analysis.js";
import { containsWord, isRequestVerifySpec, retireWrongVerifySpec, WRONG_VERIFY_SPEC_RETIRED_EVENT } from "../src/verify-feature.js";
import { namesFirst } from "../src/regression-guard.js";
import { parseFailures, testNamesLine } from "../src/regression-diff.js";
import { isResendOfTask } from "../src/task-queue/intake.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const src = (p: string) => oneLine(codeText(readFileSync(new URL(`../src/${p}`, import.meta.url), "utf-8")));
const block = (finding: Record<string, unknown>) =>
  `analiz\n{"kind":"error_analysis","blocking":true,"findings":[${JSON.stringify({ summary_en: "s", solutions_en: ["a", "b"], best_index: 0, ...finding })}]}`;

describe("hata analizi: yapısal hüküm (fault, test_file)", () => {
  it("fault=test ve test_file ayrıştırılır; kayıt satırı hükmü taşır", () => {
    const a = parseErrorAnalysisBlock(block({ fault: "test", test_file: "mycl-e2e/bug-1-2.e2e.ts" }));
    expect(a?.findings[0]?.fault).toBe("test");
    expect(a?.findings[0]?.test_file).toBe("mycl-e2e/bug-1-2.e2e.ts");
    expect(faultAuditTag(a!.findings)).toBe(" fault=test test_file=mycl-e2e/bug-1-2.e2e.ts");
  });
  it("fault=app test_file taşımaz; tanımsız ya da yanlış değer hükümsüz sayılır (kayıt bugünkü gibi)", () => {
    const app = parseErrorAnalysisBlock(block({ fault: "app", test_file: "x.test.ts" }));
    expect(app?.findings[0]?.fault).toBe("app");
    expect(app?.findings[0]?.test_file).toBeUndefined();
    expect(faultAuditTag(app!.findings)).toBe(" fault=app");
    const none = parseErrorAnalysisBlock(block({ fault: "both" }));
    expect(none?.findings[0]?.fault).toBeUndefined();
    expect(faultAuditTag(none!.findings)).toBe("");
  });
  it("hüküm seçilen çözümün kendi bulgusundan okunur; serbest metin cevap hiçbir bulguya ait değildir", () => {
    const app = { summary_tr: "a", solutions_tr: ["Uygulamayı düzelt"], solutions_en: ["Fix the app"], best_index: 0, fault: "app" as const };
    const test = { summary_tr: "t", solutions_tr: ["Testi yeniden yaz"], solutions_en: ["Rewrite the test"], best_index: 0, fault: "test" as const, test_file: "x" };
    expect(findingOfSelection([app, test], "Uygulamayı düzelt", "Fix the app")).toBe(app);
    expect(findingOfSelection([app, test], "—", "Rewrite the test")).toBe(test);
    expect(findingOfSelection([app, test], "kendi cevabım", "my own answer")).toBeUndefined();
    expect(findingOfSelection(undefined, "a", "a")).toBeUndefined();
  });
  it("istem hükmü şemada ve kuralda ister; analiz denetim satırları hükmü taşır", () => {
    const p = buildErrorAnalysisPrompt({ phase: 8, message: "gate fail" } as never, true);
    expect(p).toContain('"fault":"<app|test>","test_file":"<repo-relative path of the wrong test file when fault is test, else "">"');
    for (const line of FAULT_RULE) expect(p).toContain(line);
    const ea = src("error-analysis.ts");
    expect(ea.split("findings=${analysis.findings.length}${faultAuditTag(analysis.findings)}`").length - 1).toBe(2);
  });
  it("kırık test varken kabul önerilmez (güvenlik dışı önceki denemeler bloğu); güvenlik kapısında blok yine yok", () => {
    const prior = ["Testi düzelt — did not hold"];
    const p = buildErrorAnalysisPrompt({ phase: 8, message: "gate", priorAttempts: prior } as never, true);
    expect(p).toContain("Accepting is NEVER an option while a TEST still fails: it would leave a broken test.");
    const sec = buildErrorAnalysisPrompt({ phase: 13, message: "sec", securityGate: true, priorAttempts: prior } as never, true);
    expect(sec).not.toContain("Accepting is NEVER an option while a TEST still fails");
  });
});

describe("yanlış doğrulama testi: MyCL'in bu istekte yazdığı test kaldırılır, faz yeniden koşar", () => {
  const REQ = 1797423325184;
  const TS = 1797427939231;
  const MARK = "// MyCL generated E2E\nimport { test } from '@playwright/test';\n";
  const state = (root: string) =>
    ({ project_root: root, iteration_started_at: TS, request_identity: { ts: REQ, attempt_ts: TS, task_id: "t1" } }) as never;

  it("istek damgalı ad ve MyCL imzası gerekir", () => {
    expect(isRequestVerifySpec(`mycl-e2e/bug-${REQ}.e2e.ts`, MARK, REQ)).toBe(true); // 283 adı
    expect(isRequestVerifySpec(`mycl-e2e/bug-${REQ}-independent.e2e.ts`, MARK, REQ)).toBe(true);
    expect(isRequestVerifySpec(`mycl-e2e/bug-${REQ}-123.e2e.ts`, MARK, REQ)).toBe(true); // 283 öncesi ad
    expect(isRequestVerifySpec(`mycl-e2e/bug-${REQ}-123-independent.e2e.ts`, `﻿${MARK}`, REQ)).toBe(true);
    expect(isRequestVerifySpec(`mycl-e2e/bug-${REQ + 1}-123.e2e.ts`, MARK, REQ)).toBe(false); // başka istek: eski test
    expect(isRequestVerifySpec("mycl-e2e/verify-123.e2e.ts", MARK, REQ)).toBe(false); // Full Test
    expect(isRequestVerifySpec(`mycl-e2e/bug-${REQ}-123.e2e.ts`, "import x;\n", REQ)).toBe(false); // MyCL yazmadı
  });

  it("fault=test ve bu isteğin doğrulama testi → dosya silinir, kayıt düşer; öteki her durumda dokunulmaz", async () => {
    const root = await mkdtemp(join(tmpdir(), "mycl-283-retire-"));
    try {
      await mkdir(join(root, "mycl-e2e"), { recursive: true });
      await mkdir(join(root, ".mycl"), { recursive: true });
      const own = `mycl-e2e/bug-${REQ}-55.e2e.ts`;
      const old = `mycl-e2e/bug-${REQ - 9}-55.e2e.ts`;
      await writeFile(join(root, own), MARK, "utf-8");
      await writeFile(join(root, old), MARK, "utf-8");
      expect(await retireWrongVerifySpec(state(root), { fault: "app", test_file: own }, 16)).toBeNull();
      expect(await retireWrongVerifySpec(state(root), { fault: "test", test_file: old }, 16)).toBeNull();
      expect(await retireWrongVerifySpec(state(root), { fault: "test", test_file: "../x.e2e.ts" }, 16)).toBeNull();
      expect(await retireWrongVerifySpec(state(root), undefined, 16)).toBeNull();
      expect(existsSync(join(root, own))).toBe(true);
      expect(await retireWrongVerifySpec(state(root), { fault: "test", test_file: `${join(root, own)}:12:3` }, 16)).toBe(own);
      expect(existsSync(join(root, own))).toBe(false);
      expect(existsSync(join(root, old))).toBe(true);
      const audit = await readFile(join(root, ".mycl", "audit.log"), "utf-8").catch(() => "");
      expect(audit).toContain(WRONG_VERIFY_SPEC_RETIRED_EVENT);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("kablolama: hata analizi cevabında seçimden sonra, Faz 0 onarımından önce; kaldırınca aynı faz yeniden koşar", () => {
    const idx = src("index.ts");
    const line =
      'if (await retireWrongVerifySpec(runtime.state, findingOfSelection(cached.findings, sel, selEn), cached.phase)) return startPhase(cached.phase, WRONG_VERIFY_SPEC_RETIRED_EVENT);';
    expect(idx).toContain(`if (cached.sig) recordSolutionChoice(cached.phase, cached.sig, selEn); ${line}`);
    expect(idx.indexOf(line)).toBeLessThan(idx.indexOf("await executeDispatchedIntent(bugReport, fakeOutcome, {"));
  });
});

describe("düşen testlerin adları hata analizine gider (B)", () => {
  it("Faz 8 dilimi kullanıcı durdurunca düşüş nedeni ad satırını taşır", () => {
    const p8 = src("phase-8.ts");
    expect(p8).toContain('redNames = v.kind === "new" ? v.regressed : [...parseFailures(out)];');
    expect(p8).toContain(
      "this.lastFailReason = `phase 8 slice ${slice.index}/${total} still red after ${SLICE_MAX_RETURNS} returns; user stopped${redNames.length > 0 ? `\\n${testNamesLine(redNames)}` : \"\"}`;",
    );
  });
  it("Faz 17 eski test geri yükleme düşüşü ad satırıyla başlar; adlar okunamazsa metin bugünkü gibi", () => {
    const out = "FAILED tests/test_a.py::test_x - boom\n=== 1 failed ===";
    expect(namesFirst(out)).toBe(`${testNamesLine([...parseFailures(out)])}\n`);
    expect(namesFirst("Traceback: ImportError")).toBe("");
    expect(src("regression-guard.ts")).toContain("namesFirst(run.out) + run.out.slice(-1500),");
  });
});

describe("tam sözcük eşlemesi (282 sınıflandırıcısı)", () => {
  it("Türkçe harflerle sözcük sınırı", () => {
    expect(containsWord("üst çubuktaki menü düğmesi", "menü")).toBe(true);
    expect(containsWord("menüdeki kılavuz girişi", "menü")).toBe(false);
    expect(containsWord("ana-menü", "menü")).toBe(true);
    expect(containsWord("a+b (x)", "(x)")).toBe(true);
  });
});

describe("çalışan işin metninin birebir yeniden gönderimi (F)", () => {
  const task = { text: "Menüdeki  \"Kılavuz\" sayfasını kaldır.", source_text: "Menüdeki \"Kılavuz\" sayfasını kaldır.\nBaşka hiçbir şey değişmesin." };
  it("yalnız birebir aynı metin (boşluklar sadeleşir) yeniden gönderimdir; değiştirilmiş talimat yeni iştir", () => {
    expect(isResendOfTask(task, "Menüdeki \"Kılavuz\" sayfasını kaldır.")).toBe(true);
    expect(isResendOfTask(task, "Menüdeki \"Kılavuz\" sayfasını kaldır. Başka hiçbir şey değişmesin.")).toBe(true);
    expect(isResendOfTask(task, "Menüdeki \"Kılavuz\" sayfasını kaldır, Yardım'ı da kaldır.")).toBe(false);
    expect(isResendOfTask(task, "   ")).toBe(false);
    expect(isResendOfTask(undefined, "x")).toBe(false);
  });
  it("kablolama: iki giriş de tur durumunu sıfırlamadan önce denetler; yönlendirme durdurması koşmaz", () => {
    const idx = src("index.ts");
    expect(idx).toContain(
      "async function handleUserMessage(text: string, opts?: { keepRunning?: boolean }): Promise<void> { if (_handlingUserMessage && runtime.state && (await handleRunningTaskResend(runtime.state.project_root, text))) return; if (_handlingUserMessage) {",
    );
    expect(idx).toContain(
      'emitError("Aktif proje yok", null); return; } if (await handleRunningTaskResend(runtime.state.project_root, text)) return; runtime.state = { ...runtime.state, iteration_isolated: false }; disarmRollback();',
    );
    expect(idx).toContain('if (!task || taskStatus(task) !== "running" || !isResendOfTask(task, text)) return false;');
  });
});
