// Prompt 282 (deneme 301, otopark-289, "Kılavuz kaldırma" yeniden koşusu): bağımsız yeniden yazılan doğrulama testi geniş ekranda CSS
// ile gizli "Menü" düğmesini iddia etti (deneme 297'deki aynı düğme), düşüş uygulama onarımına gitti, iş 59 dk'da bitmedi. Artık:
// her beklenti yapıyla bir ölçüte bağlı (test başlığında ACn); gizli ve ölçütün anmadığı öğe yüzünden düşen koşu TEST hatasıdır ve
// olgusuyla yeni bağımsız yazıma gider (birden çok hak); görünüm boyutu sabit ve ajana söylenir.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  acBindingErrors,
  acceptanceCriteriaSection,
  buildBugGateSystemPrompt,
  classifyVerifyFailure,
  independentFactsNote,
  unboundFact,
  VERIFY_INDEPENDENT_MAX_ATTEMPTS,
} from "../src/verify-feature.js";
import { E2E_VIEWPORT, e2eViewportRule } from "../src/playwright-setup.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const vf = oneLine(codeText(readFileSync(new URL("../src/verify-feature.ts", import.meta.url), "utf-8")));
const ps = readFileSync(new URL("../src/playwright-setup.ts", import.meta.url), "utf-8");

const ACS = [
  { id: "AC1", statement: "Kılavuz bağlantısı üst çubukta görünmez." },
  { id: "AC6", statement: "Diğer sayfalar ve üst çubuk aynen korunur." },
];
const IDS = new Set(ACS.map((a) => a.id));

describe("her beklenti bir ölçüte bağlı (yapıyla)", () => {
  it("ölçüt adlı test ya da describe içindeki expect bağlıdır; dışarıdaki, adsız ya da onaysız ölçüt adlı test bağsızdır", () => {
    const spec = [
      "import { test, expect } from '@playwright/test';",
      "test.describe('AC1 kılavuz yok', () => {",
      "  test('bağlantı yok', async ({ page }) => {",
      "    await expect(page.getByRole('link', { name: 'Kılavuz' })).toHaveCount(0);",
      "  });",
      "});",
      "test('AC6 — üst çubuk korunur', async ({ page }) => {",
      "  await test.step('gezinme', async () => {",
      "    await expect(page.getByRole('link', { name: 'Geçmiş' })).toBeVisible();",
      "  });",
      "});",
      "test('menü çalışır', async ({ page }) => {",
      "  await expect(page.getByRole('button', { name: 'Menü' })).toBeVisible();",
      "});",
      "test('AC9 uydurma ölçüt', async ({ page }) => {",
      "  expect(1).toBe(1);",
      "});",
      "// expect(yorum) sayılmaz",
      "",
    ].join("\n");
    expect(acBindingErrors(spec, IDS)).toEqual([
      "line 13: await expect(page.getByRole('button', { name: 'Menü' })).toBeVisible();",
      "line 16: expect(1).toBe(1);",
    ]);
    expect(acBindingErrors(spec, new Set())).toEqual([]); // onaylı ölçüt yoksa denetim yok (bugünkü davranış)
  });
  it("bağsız satırların olgusu eski beklentiyi değil yalnız yerini söyler", () => {
    expect(unboundFact(["line 13: x", "line 16: y"])).toContain("line 13: x; line 16: y");
  });
});

// Deneme 301'deki çıktının kısaltılmış hâli (Playwright satır raporu).
const OUT_301 = [
  "Running 10 tests using 1 worker",
  "  1) [chromium] › mycl-e2e/bug-x-independent.e2e.ts:65:1 › AC6 — Diğer sayfalar ve üst çubuk aynen korunur ───────",
  "    Error: expect(locator).toBeAttached() failed",
  "",
  "    Locator: getByRole('button', { name: 'Menü', exact: true })",
  "    Expected: attached",
  "    Timeout: 5000ms",
  "    Error: element(s) not found",
  "",
  "      71 |   await expect(page.getByRole('button', { name: 'Menü', exact: true })).toBeAttached();",
  "  2) [chromium] › mycl-e2e/bug-x-independent.e2e.ts:65:1 › AC6 — Diğer sayfalar ve üst çubuk aynen korunur (repeat:1) ───",
  "    Error: expect(locator).toBeAttached() failed",
  "    Locator: getByRole('button', { name: 'Menü', exact: true })",
  "    Error: element(s) not found",
  "  2 failed",
  "  8 passed (20.1s)",
].join("\n");

describe("düşüş sınıflandırması: uygulama mı test mi", () => {
  it("deneme 301: gizli ve ölçütün anmadığı öğe → test hatası, olgu görünüm boyutunu ve bulucuyu söyler (tek olgu)", () => {
    const v = classifyVerifyFailure(OUT_301, ACS);
    expect(v.kind).toBe("test");
    if (v.kind !== "test") return;
    expect(v.facts).toHaveLength(1);
    expect(v.facts[0]).toContain(`At ${E2E_VIEWPORT.width}x${E2E_VIEWPORT.height} the element getByRole('button', { name: 'Menü', exact: true })`);
  });
  it("düşen testin başlığındaki ölçüt öğeyi tam sözcükle anarsa uygulama hatası (bugünkü yol)", () => {
    const acs = [ACS[0]!, { id: "AC6", statement: "Diğer sayfalar ve üst çubuktaki Menü düğmesi aynen korunur." }];
    expect(classifyVerifyFailure(OUT_301, acs)).toEqual({ kind: "app" });
  });
  // Prompt 283 (deneme 302): eşleme yalnız düşen testin başlığındaki ölçüte ve tam sözcüğe bakar. Eski alt dize eşlemesi
  // "Menü"yü AC1'deki "Menüdeki" sözcüğünde buluyordu ve 301 düşüşünü uygulama hatası sayardı.
  it("öğeyi başka bir ölçüt ansa da ya da ad yalnız bir sözcüğün parçası olsa da test hatası", () => {
    const other = [...ACS, { id: "AC2", statement: "Üst çubukta Menü düğmesi her zaman görünür." }];
    expect(classifyVerifyFailure(OUT_301, other).kind).toBe("test");
    const part = [{ id: "AC1", statement: "Menüdeki \"Kılavuz\" girişi kaldırılır." }, { id: "AC6", statement: "Menüdeki öteki girişler ve üst çubuk aynen korunur." }];
    expect(classifyVerifyFailure(OUT_301, part).kind).toBe("test");
  });
  it("öğe bulunamadı türünde olmayan düşüş (yanlış metin) uygulama hatası", () => {
    const out = OUT_301.replace(/Error: element\(s\) not found/g, "Expected: \"Otopark\"\nReceived: \"Otoprk\"");
    expect(classifyVerifyFailure(out, ACS)).toEqual({ kind: "app" });
  });
  it("tıklamada gizli öğe (deneme 297 biçimi) test hatası", () => {
    const out = [
      "  1) [chromium] › mycl-e2e/x.e2e.ts:10:1 › AC1 tema düğmesi yok ───",
      "    Error: locator.click: Test timeout of 30000ms exceeded.",
      "    Call log:",
      "      - waiting for getByRole('button', { name: 'Menü' })",
      "      - element is not visible",
    ].join("\n");
    expect(classifyVerifyFailure(out, ACS).kind).toBe("test");
  });
  it("başlığı onaylı ölçüt adı taşımayan düşen test test hatasıdır; düşüş bloğu okunamazsa ya da ölçüt yoksa uygulama", () => {
    const out = "  1) [chromium] › mycl-e2e/x.e2e.ts:3:1 › menü çalışır ───\n    Error: expect(received).toBe(expected)\n";
    const v = classifyVerifyFailure(out, ACS);
    expect(v.kind === "test" && v.facts[0]).toContain('The test "menü çalışır" named no approved criterion');
    expect(classifyVerifyFailure("Error: something broke", ACS)).toEqual({ kind: "app" });
    expect(classifyVerifyFailure(OUT_301, [])).toEqual({ kind: "app" });
  });
});

describe("bağımsız yazım: birden çok hak, olgular sonrakine girer, eski beklentiler verilmez", () => {
  it("olgu notu yalnız olguları taşır; olgu yoksa boş", () => {
    expect(independentFactsNote([])).toBe("");
    expect(independentFactsNote(["At 1280x720 the element X is hidden"])).toContain("- At 1280x720 the element X is hidden");
    expect(VERIFY_INDEPENDENT_MAX_ATTEMPTS).toBeGreaterThan(1);
  });
  it("kablolama: döngü, bağ denetimi koşudan önce, sınıflandırma, hak dolunca son düşüş (uygulama onarımı yolu)", () => {
    const body = vf.slice(vf.indexOf("export async function independentRealAppRewrite("), vf.indexOf("export function buildBugGateSystemPrompt("));
    expect(body).toContain("for (let attempt = 1; attempt <= VERIFY_INDEPENDENT_MAX_ATTEMPTS; attempt++) {");
    expect(body).toContain("independentRewriteNote(specRel) + independentFactsNote(facts) + scanNote;");
    expect(body.indexOf("const unbound = acBindingErrors(content, new Set(acs.map((a) => a.id)));")).toBeLessThan(
      body.indexOf("const run = await runGeneratedTest(root, specRel);"),
    );
    expect(body).toContain("const verdict = classifyVerifyFailure(run.output, acs);");
    expect(body).toContain('if (verdict.kind === "app") return last;');
    expect(body).toContain("await audit(`exhausted attempts=${VERIFY_INDEPENDENT_MAX_ATTEMPTS}`); return last;");
  });
  it("kablolama: ilk test koşmadan bağ denetiminden geçer; düşüş test hatasıysa olgusuyla bağımsız yazıma gider", () => {
    const fn = vf.slice(vf.indexOf("export async function verifyIntentAgainstApp("));
    expect(fn.indexOf("const bound = await ensureAcBound(state.project_root, specAbs, acs,")).toBeLessThan(
      fn.indexOf("const firstRun = await runGeneratedTest(state.project_root, specRel);"),
    );
    expect(fn).toContain("if (bound.length > 0) return { result: (aborted() ? null : await rewrite([unboundFact(bound)])) ?? { outcome: \"cannot_run\", reason: \"guard_tripped\" } };");
    expect(fn).toContain(
      'await rounds("fail"); const verdict = classifyVerifyFailure(run.output, acs); if (verdict.kind === "test" && !aborted()) { const independent = await rewrite(verdict.facts); if (independent) return { result: independent }; }',
    );
  });
});

describe("görünüm boyutu sabit ve ajana söylenir", () => {
  it("doğrulama istemi görünüm kuralını taşır; ölçüt bölümü aynı sabitten okur", () => {
    expect(e2eViewportRule()).toContain(`${E2E_VIEWPORT.width}x${E2E_VIEWPORT.height}`);
    expect(e2eViewportRule()).toContain("not even by toBeAttached");
    expect(buildBugGateSystemPrompt("remove the guide", "s", "snap", false, {})).toContain(e2eViewportRule());
    expect(acceptanceCriteriaSection(ACS)).toContain(`${E2E_VIEWPORT.width}x${E2E_VIEWPORT.height} viewport`);
  });
  it("iskele yapılandırması görünüm boyutunu cihaz ayarından sonra açıkça verir; eski 1280x800 yok; sürüm arttı", () => {
    expect(ps).toContain("use: { ...devices['Desktop Chrome'], viewport: { width: ${E2E_VIEWPORT.width}, height: ${E2E_VIEWPORT.height} } },");
    expect(ps).not.toContain("height: 800");
    expect(ps).toContain("const MYCL_SCAFFOLD_VERSION: readonly [number, number] = [16, 2];");
  });
});
