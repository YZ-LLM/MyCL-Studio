// verify-feature.test — saf yardımcı testleri: slug + mock guard + test varlığı +
// rapor/prompt kurulumu. LLM + tarayıcı kısmı entegrasyon/manuel.

import { describe, expect, it } from "vitest";
import {
  verifyAgentSystemPrompt,
  extractFailSnippet,
  buildRepairContext,
  buildSystemPrompt,
  SELECTOR_RULES,
  buildBugGateSystemPrompt,
  buildFailureBugReport,
  containsMocking,
  extractTestTitles,
  hasSubstantiveTest,
  slugifyFeature,
} from "../src/verify-feature.js";

describe("verify-feature · slugifyFeature", () => {
  it("Türkçe karakterleri ASCII'ye çevirir + kebab-case", () => {
    expect(slugifyFeature("Anket Oluşturma Sayfası")).toBe(
      "anket-olusturma-sayfasi",
    );
  });

  it("özel karakter + fazla boşluk temizlenir", () => {
    expect(slugifyFeature("Kullanıcı  Girişi!!! (login)")).toBe(
      "kullanici-girisi-login",
    );
  });

  it("İngilizce ifade dokunulmadan kebab", () => {
    expect(slugifyFeature("survey creation")).toBe("survey-creation");
  });

  it("baş/son tire kırpılır", () => {
    expect(slugifyFeature("  -- test --  ")).toBe("test");
  });

  it("tamamen geçersiz girdi → 'ozellik' fallback", () => {
    expect(slugifyFeature("!!!")).toBe("ozellik");
    expect(slugifyFeature("")).toBe("ozellik");
  });

  it("50 karakterle sınırlı", () => {
    const long = "a".repeat(100);
    expect(slugifyFeature(long).length).toBeLessThanOrEqual(50);
  });
});

describe("verify-feature · containsMocking (yanlış-yeşil guard)", () => {
  it("page.route + route.fulfill → true (sahte cevap)", () => {
    const mocked = `
      await page.route('**/api/surveys', route => route.fulfill({ status: 201, body: '{}' }));
      await page.goto('/surveys/create');
    `;
    expect(containsMocking(mocked)).toBe(true);
  });

  it("route.abort / routeFromHAR / mockResponse / vi.mock → true", () => {
    expect(containsMocking("await route.abort()")).toBe(true);
    expect(containsMocking("page.routeFromHAR('x.har')")).toBe(true);
    expect(containsMocking("mockResponse(200)")).toBe(true);
    expect(containsMocking("vi.mock('./api')")).toBe(true);
    expect(containsMocking("jest.mock('./api')")).toBe(true);
  });

  it("temiz E2E (goto/fill/click/expect, mock yok) → false", () => {
    const clean = `
      await page.goto('/surveys/create');
      await page.locator('#question').fill('Soru ' + Date.now());
      await page.locator('button[type=submit]').click();
      await page.goto('/surveys');
      await expect(page.locator('h3', { hasText: 'Soru' })).toBeVisible();
    `;
    expect(containsMocking(clean)).toBe(false);
  });
});

describe("verify-feature · hasSubstantiveTest (MAHKEME BULGU 2 — vacuous-test guard)", () => {
  it("gerçek expect içeren test → true", () => {
    const real = `
      test('profil arama sonuç döner', async ({ page }) => {
        await page.goto('/profile');
        await page.locator('#search').fill('Ali');
        await page.locator('button[type=submit]').click();
        await expect(page.locator('table tbody tr')).not.toHaveCount(0);
      });`;
    expect(hasSubstantiveTest(real)).toBe(true);
  });

  it("hiç expect yok (vacuous) → false", () => {
    const noAssert = `
      test('sayfa açılıyor', async ({ page }) => {
        await page.goto('/profile');
        await page.locator('#search').fill('Ali');
      });`;
    expect(hasSubstantiveTest(noAssert)).toBe(false);
  });

  it("test.skip / test.fixme / describe.skip → false (atlanmış = doğrulama değil)", () => {
    expect(hasSubstantiveTest("test.skip('x', async () => { await expect(1).toBe(1); })")).toBe(false);
    expect(hasSubstantiveTest("test.fixme('x', async () => { await expect(1).toBe(1); })")).toBe(false);
    expect(hasSubstantiveTest("describe.skip('grp', () => { test('y', () => expect(2).toBe(2)) })")).toBe(false);
  });

  it("test.only (atlamaz, çalışır) + expect → true", () => {
    expect(hasSubstantiveTest("test.only('x', async () => { await expect(page).toHaveURL('/x'); })")).toBe(true);
  });

  it("expect.soft( / expect.poll( (Playwright) → true (gerçek assertion, MAHKEME v2)", () => {
    expect(hasSubstantiveTest("expect.soft(await page.locator('tr').count()).toBeGreaterThan(0)")).toBe(true);
    expect(hasSubstantiveTest("await expect.poll(() => page.locator('tr').count()).toBeGreaterThan(0)")).toBe(true);
  });
});

describe("verify-feature · extractTestTitles", () => {
  it("tek + çift tırnak test başlıklarını çıkarır", () => {
    const src = `
      test('sayfa render olur', async ({ page }) => {});
      test("anket oluşturma + listede görünme", async ({ page }) => {});
    `;
    expect(extractTestTitles(src)).toEqual([
      "sayfa render olur",
      "anket oluşturma + listede görünme",
    ]);
  });

  it("test.skip/test.only başlıklarını da çıkarır; test yoksa boş", () => {
    expect(extractTestTitles("test.skip('x', () => {})")).toEqual(["x"]);
    expect(extractTestTitles("// hiç test yok")).toEqual([]);
  });
});

describe("verify-feature · buildBugGateSystemPrompt (gerçek-app doğrulama)", () => {
  const prompt = buildBugGateSystemPrompt(
    "The /profile customer search returns empty for a valid same-day range + name",
    "bug-profile-search",
    "app structure snapshot here",
    false,
    { rootCause: "buildCustomerSearchQuery over-constrains the range", fixLabel: "widen date range boundary" },
  );

  it("bildirilen bug'ı İngilizce enjekte eder + kök neden + fix etiketi bağlamı", () => {
    expect(prompt).toContain("/profile customer search returns empty");
    expect(prompt).toContain("buildCustomerSearchQuery over-constrains");
    expect(prompt).toContain("widen date range boundary");
  });

  it("MOCK YASAK + hedef test yolu + '// MyCL generated E2E' ilk satır kuralı içerir", () => {
    expect(prompt).toMatch(/NO MOCKING/i);
    expect(prompt).toContain("page.route");
    // 2026-11-28: varsayılan yerleşim MyCL klasörü (birim testleriyle çakışmasın).
    expect(prompt).toContain("mycl-e2e/bug-profile-search.e2e.ts");
    expect(prompt).not.toContain("tests/bug-profile-search.spec.ts");
    expect(prompt).toContain("// MyCL generated E2E");
  });

  it("imzasız ayar dosyası yerleşimi verilirse test o testDir'e .spec.ts adıyla yazılır", () => {
    const p = buildBugGateSystemPrompt("bug x", "slug-x", "snap", true, {}, { dir: "tests/e2e", suffix: ".spec.ts" });
    expect(p).toContain("tests/e2e/slug-x.spec.ts");
    expect(p).toContain("tests/e2e/smoke.spec.ts");
  });

  it("bug hâlâ varsa KIRMIZI bırak (sahte-yeşil yasağı) + 'empty may BE the bug' mantığı", () => {
    expect(prompt).toMatch(/leave the test RED|do NOT weaken/i);
    expect(prompt).toMatch(/Empty may BE the bug/i);
  });

  it("auth yoksa kimlik-bilgisi yok uyarısı; auth varsa .mycl/auth.json yönergesi", () => {
    expect(prompt).toMatch(/No login credentials configured/i);
    const authed = buildBugGateSystemPrompt("bug x", "slug-x", "snap", true, {});
    expect(authed).toContain(".mycl/auth.json");
  });

  it("kanıtlayamıyorsa dosya YAZMAMA yönergesi (sahte-test üretme)", () => {
    expect(prompt).toMatch(/DO NOT fabricate a test and DO NOT write the file/i);
  });
});

describe("verify-feature · buildFailureBugReport", () => {
  it("özellik + spec yolu + hata + kök-neden yönergesi içerir", () => {
    const r = buildFailureBugReport(
      "anket oluşturma sayfası",
      "tests/anket.spec.ts",
      "Expected: 201 Received: 500",
    );
    expect(r).toContain("anket oluşturma sayfası");
    expect(r).toContain("tests/anket.spec.ts");
    expect(r).toContain("500");
    expect(r).toContain("MOCK KULLANMIYOR");
    expect(r).toMatch(/özellik gerçekten bozuk mu|kök neden/i);
  });

  it("hata özeti boşsa placeholder kullanır", () => {
    const r = buildFailureBugReport("x", "tests/x.spec.ts", "");
    expect(r).toContain("(çıktı yok)");
  });
});

// Prompt 72 (koşu 59): gerçek uygulama doğrulamasının ajanı arka uç ölüyken kendi geliştirme sunucusunu açtı.
describe("verify-feature yönergesi yönetilen uygulamayı söyler", () => {
  it("taban yönerge korunur, yönetilen uygulama metni ve 'yanıt yoksa bulgu' cümlesi eklenir", () => {
    const t = verifyAgentSystemPrompt("BASE PROMPT", "http://localhost:5173");
    expect(t.startsWith("BASE PROMPT\n\n")).toBe(true);
    expect(t).toContain("## THE APP IS MANAGED BY MYCL");
    expect(t).toContain("running at http://localhost:5173");
    expect(t).toContain("Do NOT start, stop or restart any server, and do NOT kill processes");
    expect(t).toContain("You MAY send HTTP requests to the running app.");
    expect(t).toContain("If the app does not respond, report that as a finding in your result text; do NOT start a server yourself.");
  });
  it("adres bilinmiyorsa da kural yazılır", () => {
    const t = verifyAgentSystemPrompt("B", null);
    expect(t).toContain("MyCL manages the app");
    expect(t).not.toContain("running at");
  });
});

// Prompt 81 (koşu 67): kapsamsız seçici sıkı kipte iki öğeye eşleşti; onarma son 1500 karakteri gördü, adı veren satırı değil.
describe("verify-feature — sıkı kip seçici kuralı ve onarma girdisi", () => {
  it("iki doğrulama yönergesinde sıkı kip ve kaynak klasörü kuralı", () => {
    expect(SELECTOR_RULES).toContain("Playwright locators are STRICT");
    expect(SELECTOR_RULES).toContain("you MUST scope it");
    expect(SELECTOR_RULES).toContain("Do NOT read build output (`dist/`, `build/`)");
    expect(buildSystemPrompt("add a loan", "add-loan", "(snapshot)", false)).toContain(SELECTOR_RULES);
    expect(buildBugGateSystemPrompt("bug", "bug", "(snapshot)", false, {})).toContain(SELECTOR_RULES);
  });
  it("onarma girdisi ilk hata satırıyla başlar (düşen seçici adıyla), ardından kuyruk", () => {
    const head = "locator.selectOption: Error: strict mode violation: getByLabel('Student', { exact: true }) resolved to 2 elements";
    const output = `Running 1 test\n${head}\n${"  at noise line\n".repeat(300)}1 failed`;
    const ctx = buildRepairContext(output);
    expect(ctx.startsWith("FIRST FAILURE")).toBe(true);
    expect(ctx).toContain(head);
    expect(ctx.indexOf(head)).toBeLessThan(ctx.indexOf("OUTPUT TAIL:"));
    expect(ctx).toContain(output.slice(-1500));
    expect(output.slice(-1500)).not.toContain("strict mode violation"); // eski girdi adı göstermezdi
  });
});

// Prompt 87 (koşu 70): zaman aşımında düşen seçici özete girmiyordu; ajan etiket metnini çeviri anahtarından tahmin etti.
describe("verify-feature — hata özeti düşen seçiciyi ve kaynak satırını gösterir", () => {
  const timeoutOutput = [
    "Running 1 test using 1 worker",
    "  ✘  1 [chromium] › mycl-e2e/reserve.e2e.ts:12:5 › adds a reservation (30.0s)",
    "  1) [chromium] › mycl-e2e/reserve.e2e.ts:12:5 › adds a reservation",
    "    Test timeout of 30000ms exceeded.",
    "    Error: locator.fill: Test timeout of 30000ms exceeded.",
    "    Call log:",
    "      - waiting for locator('form').filter({ hasText: 'New reservation' }).getByLabel('Start time')",
    "      17 |     const form = page.locator(\"form\").filter({ hasText: \"New reservation\" });",
    "      18 |     await form.getByLabel(\"Title\").fill(title);",
    "    > 19 |     await form.getByLabel(\"Start time\").fill(\"10:00\");",
    "         |                                          ^",
    "    Error Context: test-results/reserve-adds-a-reservation/error-context.md",
    "  1 failed",
  ].join("\n");
  it("çağrı günlüğünün waiting for satırı ve > 19 | kaynak satırı özette; sıra korunur", () => {
    const s = extractFailSnippet(timeoutOutput);
    expect(s).toContain("- waiting for locator('form').filter({ hasText: 'New reservation' }).getByLabel('Start time')");
    expect(s).toContain('> 19 |     await form.getByLabel("Start time").fill("10:00");');
    expect(s.indexOf("waiting for")).toBeLessThan(s.indexOf("> 19 |"));
    expect(s.split("\n").length).toBeLessThanOrEqual(8);
    expect(s.length).toBeLessThanOrEqual(800);
  });
  it("çok sayıda hata satırı olsa da seçici satırları sınır yüzünden düşmez", () => {
    const noisy = `${Array.from({ length: 30 }, (_, k) => `Error: noise line ${k} ${"x".repeat(60)}`).join("\n")}\n${timeoutOutput}`;
    const s = extractFailSnippet(noisy);
    expect(s).toContain("getByLabel('Start time')");
    expect(s).toContain("> 19 |");
    expect(s.length).toBeLessThanOrEqual(800);
  });
  it("onarma girdisinin FIRST FAILURE bloğu düşen seçiciyi taşır", () => {
    const ctx = buildRepairContext(timeoutOutput);
    expect(ctx.slice(0, ctx.indexOf("OUTPUT TAIL:"))).toContain("getByLabel('Start time')");
  });
  it("SELECTOR_RULES çeviri anahtarı kuralını içerir (iki doğrulama istemi de kullanır)", () => {
    expect(SELECTOR_RULES).toContain("is NOT the key name: open the app's translation catalog");
    expect(SELECTOR_RULES).toContain("Never guess visible text from a key name.");
  });
});
