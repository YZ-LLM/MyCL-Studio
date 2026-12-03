// Prompt 145 A (koşu 138): Faz 16 düştü; mahkeme "paralel çalıştırmaya özgü … gerçek düzeltme test yapılandırmasında (sıralı
// çalıştırma ya da test izolasyonu)" dedi, düzeltici yalnız `playwright.config.ts`'te `retries: 0` → `1` yaptı ve kapı geçti.
// Kapı içi düzeltme test düzeneğini gevşetirse (yeniden deneme ekleme/artırma, skip/only/fixme/xfail) REDDEDİLİR ve geri alınır.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  detectTestHarnessLoosening,
  isTestRunnerConfigPath,
  maxRetryCount,
  testExclusionMarkerCount,
} from "../src/gate-autofix.js";

const PW_BEFORE = `import { defineConfig } from "@playwright/test";\nexport default defineConfig({\n  testDir: "mycl-e2e",\n  retries: 0,\n  use: { baseURL: "http://localhost:5173" },\n});\n`;

describe("detectTestHarnessLoosening — reddedilen düzeltmeler", () => {
  it("koşu 138: playwright.config.ts retries 0 → 1 reddedilir", () => {
    const r = detectTestHarnessLoosening([{ rel: "playwright.config.ts", before: PW_BEFORE, after: PW_BEFORE.replace("retries: 0", "retries: 1") }]);
    expect(r).toEqual(["playwright.config.ts: yeniden deneme 0 → 1"]);
  });
  it("retries hiç yokken eklemek ve koşullu biçim (CI ? 2 : 0) reddedilir", () => {
    const noRetry = PW_BEFORE.replace("  retries: 0,\n", "");
    expect(detectTestHarnessLoosening([{ rel: "playwright.config.ts", before: noRetry, after: PW_BEFORE.replace("retries: 0", "retries: 2") }])).toHaveLength(1);
    expect(
      detectTestHarnessLoosening([{ rel: "playwright.config.ts", before: PW_BEFORE, after: PW_BEFORE.replace("retries: 0", "retries: process.env.CI ? 2 : 0") }]),
    ).toHaveLength(1);
    // vitest, jest retryTimes, pytest --reruns
    expect(detectTestHarnessLoosening([{ rel: "vitest.config.ts", before: "test: {}", after: "test: { retry: 0, retries: 3 }" }])).toHaveLength(1);
    expect(detectTestHarnessLoosening([{ rel: "pytest.ini", before: "[pytest]\naddopts = -q\n", after: "[pytest]\naddopts = -q --reruns 2\n" }])).toHaveLength(1);
    // İnceleme bulgusu: test dosyası içindeki çerçeve biçimleri ve Vitest `retry`, JSON `"retries"` da yakalanır
    expect(detectTestHarnessLoosening([{ rel: "tests/setup.test.ts", before: "", after: "jest.retryTimes(3);" }])).toHaveLength(1);
    expect(
      detectTestHarnessLoosening([{ rel: "mycl-e2e/pets.e2e.ts", before: "", after: "test.describe.configure({ mode: 'serial', retries: 2 });" }]),
    ).toHaveLength(1);
    expect(detectTestHarnessLoosening([{ rel: "test/a.spec.js", before: "", after: "this.retries(4);" }])).toHaveLength(1);
    expect(
      detectTestHarnessLoosening([{ rel: "tests/test_x.py", before: "", after: "@pytest.mark.flaky(reruns=3)\ndef test_x(): pass" }]),
    ).toHaveLength(1);
    expect(detectTestHarnessLoosening([{ rel: "vitest.config.ts", before: "test: {}", after: "test: { retry: 2 }" }])).toHaveLength(1);
    expect(detectTestHarnessLoosening([{ rel: "package.json", before: '{"jest":{}}', after: '{"jest":{"retries": 2}}' }])).toHaveLength(1);
    // test VERİSİNDEKİ sıradan retry alanı sayılmaz
    expect(detectTestHarnessLoosening([{ rel: "src/client.test.ts", before: "", after: "const cfg = { retry: 3 }; expect(cfg.retry).toBe(3);" }])).toEqual([]);
  });
  it("teste skip / only / fixme / xfail eklemek reddedilir", () => {
    const t = `test("adds a pet", async () => { expect(1).toBe(1); });\n`;
    for (const after of [
      t.replace("test(", "test.skip("),
      t.replace("test(", "test.only("),
      t.replace("test(", "test.fixme("),
      t.replace("test(", "xit("),
    ]) {
      expect(detectTestHarnessLoosening([{ rel: "mycl-e2e/pets.e2e.ts", before: t, after }]), after).toHaveLength(1);
    }
    expect(
      detectTestHarnessLoosening([{ rel: "tests/test_api.py", before: "def test_a():\n    assert 1\n", after: "@pytest.mark.xfail\ndef test_a():\n    assert 1\n" }]),
    ).toHaveLength(1);
  });
});

describe("detectTestHarnessLoosening — bugünkü gibi geçen düzeltmeler", () => {
  it("izolasyon değişikliği (workers: 1, fullyParallel: false) gevşetme değildir", () => {
    const after = PW_BEFORE.replace("  retries: 0,\n", "  retries: 0,\n  workers: 1,\n  fullyParallel: false,\n");
    expect(detectTestHarnessLoosening([{ rel: "playwright.config.ts", before: PW_BEFORE, after }])).toEqual([]);
  });
  it("ürün kodu düzeltmesi, yeniden deneme azaltma ve var olan işaretin aynen kalması gevşetme değildir", () => {
    expect(detectTestHarnessLoosening([{ rel: "server/app.ts", before: "a", after: "test.skip(" }])).toEqual([]);
    expect(
      detectTestHarnessLoosening([{ rel: "playwright.config.ts", before: PW_BEFORE.replace("retries: 0", "retries: 2"), after: PW_BEFORE }]),
    ).toEqual([]);
    const withSkip = `test.skip("eski", () => {});\ntest("yeni", () => { expect(2).toBe(2); });\n`;
    expect(detectTestHarnessLoosening([{ rel: "src/a.test.ts", before: withSkip, after: withSkip.replace("toBe(2)", "toBe(2) ") }])).toEqual([]);
    // düzeltmenin yarattığı yeni test dosyası (before null), işaretsiz → geçer
    expect(detectTestHarnessLoosening([{ rel: "mycl-e2e/new.e2e.ts", before: null, after: `test("x", () => {});` }])).toEqual([]);
  });
  it("yardımcılar", () => {
    expect(isTestRunnerConfigPath("playwright.config.ts")).toBe(true);
    expect(isTestRunnerConfigPath("web/vitest.config.mts")).toBe(true);
    expect(isTestRunnerConfigPath("pyproject.toml")).toBe(true);
    expect(isTestRunnerConfigPath("src/config.ts")).toBe(false);
    expect(maxRetryCount("retries: 1, x: { retries: 3 }")).toBe(3);
    expect(maxRetryCount("no retry here")).toBe(0);
    expect(testExclusionMarkerCount("describe.only(1); it.skip(2); fit(3); @pytest.mark.skip")).toBe(4);
    // İnceleme bulgusu: yöntem çağrısı `fit(` işaret sayılmaz
    expect(testExclusionMarkerCount("model.fit(X, y); fitAddon.fit(); obj.xit(1)")).toBe(0);
  });
});

describe("kablolama (runGateAutofix ortak yol) ve talimat", () => {
  const src = readFileSync(new URL("../src/gate-autofix.ts", import.meta.url), "utf-8");
  it("ajan bittikten sonra karşılaştırma; gevşetmede geri alma, iz kaydı, görünür neden ve ran:false", () => {
    const run = src.indexOf("const outcome = await backend.run();");
    // Prompt 174 B: karşılaştırma ölçü bütünlüğü yapısına taşındı (gevşetme türü aynen).
    const check = src.indexOf("let check = await integrityOf(state, [...editedFiles], snapshot);", run);
    expect(run).toBeGreaterThan(0);
    expect(check).toBeGreaterThan(run);
    expect(src).toContain("await restoreSnapshotWithReport(snapshot, state.project_root)");
    expect(src).toContain('event: "gate-autofix-loosening-refused",');
    expect(src).toContain("return { ran: false, editedFiles: [], loosened, loosenedRestored: restored?.ok === true, ...(snapshot ? { snapshot } : {}) };");
    expect(src).toContain('event: "gate-autofix-loosening-unverified",');
    // İnceleme bulgusu: Write/Bash ile yapılan değişiklik de görülür (yedeğe göre değişen dosyalar)
    expect(src).toContain("const changedGit = await getChangedFiles(projectRoot, snapshot.ref, { onFailure: () => (gitFailed = true) })");
    // Prompt 183: yedeğe göre değişen dosyalar ortak `changedFilesSinceFixSnapshot`'ta (güçlendirme turu denetimi de kullanır).
    expect(src).toContain("return gitFailed ? null : changedGit;");
    expect(src).toContain('if (snapshot?.method === "copy") return await changedFilesVsSnapshot(snapshot, projectRoot).catch(() => null);');
    expect(src).toContain("const changed = await changedFilesSinceFixSnapshot(projectRoot, snapshot);");
    // Prompt 174 B: okunamazsa sessiz boş liste değil, görünür "hesaplanamadı"
    expect(src).toContain('if (changed === null) unverified.push("(yedeğe göre değişen dosyalar hesaplanamadı)");');
    expect(src).toContain("loosenedRestored: restored?.ok === true,");
  });
  it("A2: aralıklı düşüşte nedeni gider, yeniden deneme ekleme", () => {
    expect(src).toContain("An intermittent failure (one that depends on parallel runs or shared data) is fixed by removing its CAUSE");
    expect(src).toContain("NEVER by adding or raising");
  });
  it("davranış regresyonu: GATE INTEGRITY maddeleri aynen", () => {
    expect(src).toContain("- Do NOT weaken, skip, delete, or comment out tests; no `.skip`/`.only`/`xit`/`it.skip`; do NOT loosen");
    expect(src).toContain("- The goal is a GENUINELY correct codebase, not a green checkmark. A suppressed/weakened gate is a failure.");
  });
});
