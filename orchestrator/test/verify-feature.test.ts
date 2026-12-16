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

// Prompt 186 (deneme 158): ilk taslak üç yanlış varsayımla yazıldı (tarayıcı dili, sıkı kip, iptal edilen satır); üçüncü onarım
// beklentinin türünü değiştirdi. İki doğrulama istemi iki yeni maddeyi taşır; onarım girdisi önce durumun gösterildiği yeri arattırır.
describe("verify-feature — iddia istekten, gösterim koddan; tarayıcı dili; onarım beklentinin türünü korur (prompt 186)", () => {
  const claim = "- The CLAIM you verify comes from the request; HOW the app presents that outcome comes from the code.";
  const locale = "- The test browser's language is not the request's language: unless the project's Playwright config sets \"locale\"";
  it("SELECTOR_RULES iki yeni maddeyi taşır; iki doğrulama istemi de taşır", () => {
    expect(SELECTOR_RULES).toContain(claim);
    expect(SELECTOR_RULES).toContain(
      "Never invent a label or a place. If the code contradicts what the request asks for, keep the request's claim: the test must fail and report it.",
    );
    expect(SELECTOR_RULES).toContain(locale);
    expect(SELECTOR_RULES).toContain("force a language the way the app itself supports, or use the labels of the language the browser will get.");
    for (const p of [
      buildSystemPrompt("cancel a booking", "cancel-booking", "(snapshot)", false),
      buildBugGateSystemPrompt("bug", "bug", "(snapshot)", false, {}),
    ]) {
      expect(p).toContain(claim);
      expect(p).toContain(locale);
    }
  });
  it("onarım girdisi yeni cümleyi kuyruktan sonra, veri kurallarından önce taşır; FIRST FAILURE ile başlamaya devam eder", () => {
    const ctx = buildRepairContext("Running 1 test\nError: boom\n1 failed");
    const sentence =
      "If the page does not show what an assertion expects, do not swap the assertion for a different kind of check right away: first find in the source WHERE the app presents that state (another filter, tab, list or detail view) and move the assertion there, keeping the same kind of check. Change the kind of check only when the app presents that outcome in no other way.";
    expect(ctx.startsWith("FIRST FAILURE")).toBe(true);
    expect(ctx).toContain(sentence);
    expect(ctx.indexOf("OUTPUT TAIL:")).toBeLessThan(ctx.indexOf(sentence));
    expect(ctx.indexOf(sentence)).toBeLessThan(ctx.indexOf("When you fix the test, keep these data rules:"));
  });
});

// Prompt 128 (deneme 102): iki e2e testi aynı SABİT tarih ve saat yuvasını kullandı; uygulama aynı yuvaya ikinci randevuyu
// reddettiği için yeniden ve paralel koşularda kayıt düştü (Faz 16 üç kez). Eski yönerge yalnız metni tekil yaptırıyordu.
import { readFileSync as readSrc128 } from "node:fs";
import { E2E_UNIQUE_DATA_RULES } from "../src/playwright-setup.js";

describe("verify-feature — uçtan uca testler koşu başına tekil veri kullanır (prompt 128)", () => {
  it("kural her tekil alanı (tarih, saat yuvası, e-posta, kullanıcı adı, kod) kapsar ve yeniden/paralel koşuyu ister", () => {
    expect(E2E_UNIQUE_DATA_RULES).toContain("date and time slot, email, username, code, name, title");
    expect(E2E_UNIQUE_DATA_RULES).toContain("NEVER hard-code a date, time or slot.");
    expect(E2E_UNIQUE_DATA_RULES).toContain("runs again on the SAME database and in parallel with other tests");
  });
  it("(a) iki doğrulama istemi kuralı içerir; eski 'in the text' örneği yeni kurala bağlandı", () => {
    const feat = buildSystemPrompt("add a booking", "add-booking", "(snapshot)", false);
    expect(feat).toContain(E2E_UNIQUE_DATA_RULES);
    expect(feat).not.toContain("include Date.now() in the text");
    expect(feat).toContain("with UNIQUE values per the UNIQUE DATA PER RUN rule above (the text AND every date/time/slot or other unique field)");
    expect(buildBugGateSystemPrompt("bug", "bug", "(snapshot)", false, {})).toContain(E2E_UNIQUE_DATA_RULES);
  });
  it("(b) onarım girdisi kuralı içerir (FIRST FAILURE ile başlamaya devam eder)", () => {
    const ctx = buildRepairContext("Running 1 test\nError: boom\n1 failed");
    expect(ctx.startsWith("FIRST FAILURE")).toBe(true);
    expect(ctx).toContain(`When you fix the test, keep these data rules:\n${E2E_UNIQUE_DATA_RULES}`);
  });
  it("(c) Faz 16 kapı düzeltmesi istemi de kuralı taşır (yalnız düşen faz 16 iken)", () => {
    const p8 = readSrc128(new URL("../src/phase-8.ts", import.meta.url), "utf-8");
    expect(p8).toContain("(gf === 16 ? `\\n- If you write or edit an end-to-end test (mycl-e2e/), follow these data rules:\\n${E2E_UNIQUE_DATA_RULES}` : \"\")");
    // İnceleme bulgusu: Faz 16 kapısının oto düzeltmesi ve Faz 5 rötuşu (Faz 0 arayüz rotası) da e2e testine dokunabilir.
    const ga = readSrc128(new URL("../src/gate-autofix.ts", import.meta.url), "utf-8");
    expect(ga).toContain("...(phaseId === 16 ? [\"END-TO-END TEST DATA (if you write or edit a test under mycl-e2e/):\", E2E_UNIQUE_DATA_RULES, \"\"] : []),");
    const p5 = readSrc128(new URL("../src/phase-5.ts", import.meta.url), "utf-8");
    expect(p5).toContain("const E2E_TWEAK_NOTE = `\\n\\nIf you write or edit an end-to-end test (mycl-e2e/), follow these data rules:\\n${E2E_UNIQUE_DATA_RULES}`;");
    expect(p5).toContain("Stop when \\`${buildCmd}\\` succeeds.${E2E_TWEAK_NOTE}`");
  });
  it("davranış regresyonu: gizleme yasağı, kalıcı son durum ve seçici kuralları aynen", () => {
    const feat = buildSystemPrompt("add a booking", "add-booking", "(snapshot)", false);
    expect(feat).toContain("**NO MOCKING — ABSOLUTELY FORBIDDEN.**");
    expect(feat).toContain("**SUCCESS = PERSISTED END STATE, observed independently.**");
    expect(feat).toContain(SELECTOR_RULES);
    expect(buildBugGateSystemPrompt("bug", "bug", "(snapshot)", false, {})).toContain("**NO MOCKING — ABSOLUTELY FORBIDDEN.**");
  });
});

// Prompt 131 (deneme 104): test tarihi Date.now()'dan türetti ama `10 + (unique % 50)` gün ve sabit saat kullandı; önceki
// koşunun kaydına çarptı ve bu ancak bir sonraki yinelemenin Faz 16'sında ortaya çıktı. Yeni test yazıldığı anda iki kez koşar.
import { generatedTestCommand } from "../src/verify-feature.js";

describe("verify-feature — yeni test iki kez koşar; veri kuralı geniş aralık ister (prompt 131)", () => {
  it("(a) koşu komutu --repeat-each=2 içerir ve iki doğrulama yolu da onu kullanır", () => {
    expect(generatedTestCommand("mycl-e2e/x.e2e.ts")).toBe("npx --no-install playwright test mycl-e2e/x.e2e.ts --repeat-each=2 --reporter=line");
    const vf = readSrc128(new URL("../src/verify-feature.ts", import.meta.url), "utf-8");
    expect(vf).toContain("      generatedTestCommand(specRelPath),");
    expect(vf).toContain("const TEST_RUN_TIMEOUT_MS = 150_000;");
  });
  it("(b) kural üç yeni maddeyi taşır ve beş yol da aynı sabiti kullanır", () => {
    expect(E2E_UNIQUE_DATA_RULES).toContain("A small modulo (`% 50`) or a fixed time of day is NOT unique.");
    expect(E2E_UNIQUE_DATA_RULES).toContain("Never assert the exact count or order of a shared list");
    expect(E2E_UNIQUE_DATA_RULES).toContain("remove what the test created AFTER the persistence assertion.");
    for (const p of [
      buildSystemPrompt("add a booking", "add-booking", "(snapshot)", false),
      buildBugGateSystemPrompt("bug", "bug", "(snapshot)", false, {}),
      buildRepairContext("Error: boom"),
    ]) {
      expect(p).toContain("A small modulo (`% 50`) or a fixed time of day is NOT unique.");
    }
    // Faz 8 kapı düzeltmesi (faz 16), Faz 16 kapı oto düzeltmesi ve Faz 5 rötuşu aynı sabiti import eder (128'in kablolaması).
    for (const f of ["../src/phase-8.ts", "../src/gate-autofix.ts", "../src/phase-5.ts"]) {
      // Prompt 174 B: gate-autofix aynı satırda iskele imzası denetimini de içe aktarır.
      expect(readSrc128(new URL(f, import.meta.url), "utf-8")).toMatch(/import \{ E2E_UNIQUE_DATA_RULES(?:, \w+)* \} from "\.\/playwright-setup\.js";/);
    }
  });
  it("prompt 138 (koşu 125): ortak veride toplam/en uç değer iddiası kendi kapsamında ya da uygulamanın verisinden; uç değerle kaçmak yasak", () => {
    expect(E2E_UNIQUE_DATA_RULES).toContain("must NOT assume the database holds only the test's own records.");
    expect(E2E_UNIQUE_DATA_RULES).toContain("(a) put the test's records in a scope no other data uses and select that scope in the UI");
    expect(E2E_UNIQUE_DATA_RULES).toContain("(b) only if the app offers no such scope: read the app's current data at test time, compute the expected result from it, and assert that.");
    // inceleme bulgusu: (b) "ortak listenin kesin sayısı/sırası" kuralıyla çelişmesin — tek istisna ve paralel koşuya dayanıklı
    expect(E2E_UNIQUE_DATA_RULES).toContain("(b) is the ONE exception to the shared-list rule above");
    expect(E2E_UNIQUE_DATA_RULES).toContain("must stay true if another run adds records in parallel");
    expect(E2E_UNIQUE_DATA_RULES).toContain("Never assert the exact count or order of a shared list");
    expect(E2E_UNIQUE_DATA_RULES).toContain("escaping collisions with absurd extreme values is FORBIDDEN.");
    for (const p of [
      buildSystemPrompt("add a booking", "add-booking", "(snapshot)", false),
      buildBugGateSystemPrompt("bug", "bug", "(snapshot)", false, {}),
      buildRepairContext("Error: boom"),
    ]) {
      expect(p).toContain("AGGREGATE / EXTREME claims over shared data");
    }
  });
  it("prompt 150 (koşu 142): bulucular tam eşleşme kullanır ve testin kendi bölümüne daraltılır; doğrulama, hata doğrulaması ve onarım istemleri taşır", () => {
    expect(E2E_UNIQUE_DATA_RULES).toContain("- **EXACT LOCATORS:** Find controls and fields by their FULL fixed label, name or text, not a substring");
    expect(E2E_UNIQUE_DATA_RULES).toContain("when checking the test's OWN generated unique value inside longer text, a substring match is fine.");
    expect(E2E_UNIQUE_DATA_RULES).toContain("`getByLabel(name, { exact: true })`");
    expect(E2E_UNIQUE_DATA_RULES).toContain("narrow the locator to the test's own section of the page");
    // yeni madde 138 maddesinden sonra eklendi (öteki çağrı yerleri aynı sabiti import eder — yukarıdaki 128 testi)
    expect(E2E_UNIQUE_DATA_RULES.indexOf("AGGREGATE / EXTREME claims")).toBeLessThan(E2E_UNIQUE_DATA_RULES.indexOf("EXACT LOCATORS"));
    for (const p of [
      buildSystemPrompt("add a booking", "add-booking", "(snapshot)", false),
      buildBugGateSystemPrompt("bug", "bug", "(snapshot)", false, {}),
      buildRepairContext("Error: boom"),
    ]) {
      expect(p).toContain("EXACT LOCATORS");
    }
  });
  it("hata doğrulamasının onarımı test verisini de düzeltebilir (doğruluk beklentisi zayıflatılmaz)", () => {
    const vf = readSrc128(new URL("../src/verify-feature.ts", import.meta.url), "utf-8");
    expect(vf).toContain("or test data that breaks the data rules (a re-run or parallel run collides) — do NOT weaken the correctness assertion.");
    expect(vf).toContain("(selectors or test data only, keep the correctness assertion intact)");
  });
  it("davranış regresyonu: ilk koşu her yolda bir kez, onarım turlarının koşusu ortak döngüde (prompt 179); gizleme yasağı ve kalıcı son durum aynen", () => {
    const vf = readSrc128(new URL("../src/verify-feature.ts", import.meta.url), "utf-8");
    expect(vf.split("await runGeneratedTest(state.project_root, specRel);").length - 1).toBe(2);
    expect(vf.split("rerun: () => runGeneratedTest(state.project_root, specRel),").length - 1).toBe(2);
    const feat = buildSystemPrompt("add a booking", "add-booking", "(snapshot)", false);
    expect(feat).toContain("**NO MOCKING — ABSOLUTELY FORBIDDEN.**");
    expect(feat).toContain("**SUCCESS = PERSISTED END STATE, observed independently.**");
    // Duman testi ve Faz 16 kapısı bu komuttan geçmez (playwright-setup / profil komutu ayrı).
    expect(readSrc128(new URL("../src/playwright-setup.ts", import.meta.url), "utf-8")).not.toContain("--repeat-each");
  });
});

// Prompt 230 (deneme 249): iki isteğin özeti aynı 125 karakterle başladı; gerçek uygulama doğrulamasının ikinci testi birincinin
// dosyasına yazıldı ve eski test koruması geçen işi KISMÎ bitirdi. Ad artık istek damgasını (`iteration_started_at`) taşır.
import { codeText, oneLine } from "./helpers/source-text.js";
import { e2eSpecPath, MYCL_E2E_LAYOUT } from "../src/playwright-setup.js";
import { legacyVerifySpecSlug, resolveVerifySpecSlug, verifySpecSlug } from "../src/verify-feature.js";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("verify-feature · verifySpecSlug (prompt 230: doğrulama testinin adı istek başına benzersiz)", () => {
  const WITHDRAW =
    "Mevcut yerel e-cüzdan uygulamasına (3210 portu, SQLite, kimlik doğrulama yok, kullanıcı listeden seçilir, tutarlar tamsayı kuruş) para çekme özelliği ekleniyor.";
  const TOPUP_CAP =
    "Mevcut yerel e-cüzdan uygulamasına (3210 portu, SQLite, kimlik doğrulama yok, kullanıcı listeden seçilir, tutarlar tamsayı kuruş) para yüklemeye günlük sınır ekleniyor.";
  const TS_A = 1765454765000;
  const TS_B = 1765466939000;

  it("damgasız eski ad deneme 249'daki çakışmayı üretir; yeni ad tüm niyetin özetidir ve damgalı ad iki istekte farklı yola gider", () => {
    expect(legacyVerifySpecSlug("bug", WITHDRAW)).toBe("bug-mevcut-yerel-e-cuzdan-uygulamasina-3210-portu-");
    expect(legacyVerifySpecSlug("bug", TOPUP_CAP)).toBe(legacyVerifySpecSlug("bug", WITHDRAW));
    expect(verifySpecSlug("bug", TOPUP_CAP)).not.toBe(verifySpecSlug("bug", WITHDRAW));
    const a = e2eSpecPath(MYCL_E2E_LAYOUT, verifySpecSlug("bug", WITHDRAW, TS_A));
    const b = e2eSpecPath(MYCL_E2E_LAYOUT, verifySpecSlug("bug", TOPUP_CAP, TS_B));
    expect(a).toBe("mycl-e2e/bug-1765454765000.e2e.ts"); // prompt 283: damgalı ad yalnız önek ve damga
    expect(b).toBe("mycl-e2e/bug-1765466939000.e2e.ts");
    expect(a).not.toBe(b);
  });

  it("aynı istek damgası ve niyet her seferinde aynı yolu verir (yeniden deneme, düzeltme turu, sürdürme)", () => {
    // Prompt 283 (inceleme): niyet her kapı koşusunda yeniden çevrilir; aynı istekte farklı söz aynı dosyaya gider.
    expect(verifySpecSlug("bug", WITHDRAW, TS_A)).toBe(verifySpecSlug("bug", `${WITHDRAW} (reworded)`, TS_A));
    expect(e2eSpecPath(MYCL_E2E_LAYOUT, verifySpecSlug("bug", WITHDRAW, TS_A))).toBe(
      e2eSpecPath(MYCL_E2E_LAYOUT, verifySpecSlug("bug", WITHDRAW, TS_A)),
    );
  });

  it("ad güvenli karakterlerden oluşur, 50 karakteri aşmaz, damga kesmede kaybolmaz", () => {
    const cases: Array<[string, number]> = [
      [WITHDRAW, TS_A],
      [TOPUP_CAP, TS_B],
      ["!!!", TS_A],
      ["Çok uzun özet ".repeat(30), Number.MAX_SAFE_INTEGER],
    ];
    for (const [intent, ts] of cases) {
      const s = verifySpecSlug("bug", intent, ts);
      expect(s).toMatch(/^[a-z0-9-]+$/);
      expect(s.length).toBeLessThanOrEqual(50);
      expect(s.startsWith(`bug-${ts}`)).toBe(true);
    }
  });

  it("damga verilmezse yeni ad önek ve niyet özeti (Full Test'in verify öneki); eski ad bugünkü gibi", () => {
    expect(verifySpecSlug("verify", WITHDRAW)).toMatch(/^verify-\d+$/);
    expect(legacyVerifySpecSlug("verify", WITHDRAW)).toBe(slugifyFeature(`verify ${WITHDRAW}`));
  });

  // Prompt 283 (deneme 302): "kilavuz" sözcüğü doğrulama dosyasının adına geçti, isteğin dosya adına bakan AC5 testi kırıldı.
  it("yeni ad kullanıcının isteğindeki hiçbir sözcüğü taşımaz", () => {
    const intent = "Remove the Kilavuz (guide) page from the menu; keep yardim links intact.";
    for (const s of [verifySpecSlug("bug", intent, TS_A), verifySpecSlug("verify", intent)]) {
      expect(s).not.toMatch(/kilavuz|guide|yardim|menu|remove|page/);
      expect(s).toMatch(/^(bug|verify)-[\d-]+$/);
    }
  });

  it("283 öncesi adla yazılmış dosya diskteyse o ad sürer; yoksa yeni ad (eski dosya silinmez, yanına kopya açılmaz)", async () => {
    const root = await mkdtemp(join(tmpdir(), "mycl-283-slug-"));
    try {
      const intent = "Remove the guide page";
      expect(await resolveVerifySpecSlug(root, MYCL_E2E_LAYOUT, "bug", intent, TS_A)).toBe(verifySpecSlug("bug", intent, TS_A));
      const legacy = legacyVerifySpecSlug("bug", intent, TS_A);
      await mkdir(join(root, "mycl-e2e"), { recursive: true });
      await writeFile(join(root, e2eSpecPath(MYCL_E2E_LAYOUT, legacy)), "// MyCL generated E2E\n", "utf-8");
      expect(await resolveVerifySpecSlug(root, MYCL_E2E_LAYOUT, "bug", intent, TS_A)).toBe(legacy);
      expect(await resolveVerifySpecSlug(root, MYCL_E2E_LAYOUT, "bug", intent, TS_B)).toBe(verifySpecSlug("bug", intent, TS_B));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("adı kullanan öteki yerler aynı yolu üretir: ajanın sistem istemi aynı ad, kaynakta ad tek yerde", () => {
    const slug = verifySpecSlug("bug", TOPUP_CAP, TS_B);
    expect(buildBugGateSystemPrompt(TOPUP_CAP, slug, "snap", false, {})).toContain(
      `Write the test to EXACTLY this path: ${e2eSpecPath(MYCL_E2E_LAYOUT, slug)}`,
    );
    const vf = oneLine(codeText(readSrc128(new URL("../src/verify-feature.ts", import.meta.url), "utf-8")));
    // Çekirdekte tek ad: iş metni, sistem istemi, onarım turları ve kanıt dosyası bu `slug`tan.
    expect(vf).toContain(
      'const layout = await resolveE2eLayout(state.project_root); const slug = await resolveVerifySpecSlug(state.project_root, layout, deps.slugPrefix ?? "verify", intentEn, deps.requestTs); const specRel = e2eSpecPath(layout, slug);',
    );
    expect(vf.split("verifySpecSlug(").length - 1).toBe(2); // tanım + tek çağrı (resolveVerifySpecSlug içinde)
    expect(vf.split("resolveVerifySpecSlug(").length - 1).toBe(2); // tanım + tek çağrı
    // Prompt 232: gerçek uygulama doğrulaması isteğin damgasını verir (kuyruğa dönüp yeniden başlayan işte ilk denemeninki).
    expect(vf).toContain('slugPrefix: "bug", requestTs: requestIdentityOf(state).ts, toolCounts, });');
    // Full Test çağrısı damga vermez (adı değişmez).
    const idx = oneLine(codeText(readSrc128(new URL("../src/index.ts", import.meta.url), "utf-8")));
    expect(idx).toContain('slugPrefix: "verify", signal: opts?.signal ?? ac.signal, });');
  });
});
