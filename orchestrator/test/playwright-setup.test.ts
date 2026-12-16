// playwright-setup.test — checkPlaywrightScaffold + ensurePlaywrightScaffold
// + isPlaywrightSpec content-check davranışı. Filesystem mock'suz; geçici
// tmpdir altında gerçek dosya yapısı kurulur.
//
// v15.7 (2026-05-27): QC Round 5 — yeni modül test coverage gap closure.

import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import {
  assessPhase16Verification,
  checkPlaywrightScaffold,
  ensureAuthTemplate,
  ensurePlaywrightScaffold,
  configManagesServer,
  devScriptRunsMultipleProcesses,
  shouldPassPortEnv,
  isScaffoldOutdated,
  layoutFromConfig,
  readPlaywrightConfig,
} from "../src/playwright-setup.js";

describe("playwright-setup · checkPlaywrightScaffold", () => {
  let projectRoot: string;

  beforeEach(async () => {
    projectRoot = await mkdtemp(join(tmpdir(), "mycl-pw-"));
  });

  afterEach(async () => {
    await rm(projectRoot, { recursive: true, force: true });
  });

  it("boş proje → hasConfig=false hasTests=false", async () => {
    const r = await checkPlaywrightScaffold(projectRoot);
    expect(r.hasConfig).toBe(false);
    expect(r.hasTests).toBe(false);
    expect(r.configPath).toBeUndefined();
  });

  it("playwright.config.ts varsa → hasConfig=true + configPath", async () => {
    await writeFile(join(projectRoot, "playwright.config.ts"), "export default {};", "utf-8");
    const r = await checkPlaywrightScaffold(projectRoot);
    expect(r.hasConfig).toBe(true);
    expect(r.configPath).toBe("playwright.config.ts");
  });

  it("playwright.config.{js,mjs,cjs} varyantları → algılanır", async () => {
    await writeFile(join(projectRoot, "playwright.config.mjs"), "export default {};", "utf-8");
    const r = await checkPlaywrightScaffold(projectRoot);
    expect(r.hasConfig).toBe(true);
    expect(r.configPath).toBe("playwright.config.mjs");
  });

  it("Vitest test (@playwright/test import yok) → hasTests=false", async () => {
    // Bu, R3 bulgusu: dev-server.test.js gibi Vitest dosyaları regex match
    // ederdi; içerik kontrolü ile Playwright sanılmamalı.
    await writeFile(
      join(projectRoot, "dev-server.test.js"),
      `import { describe, it, expect } from 'vitest';\nit('boots', () => expect(true).toBe(true));\n`,
      "utf-8",
    );
    const r = await checkPlaywrightScaffold(projectRoot);
    expect(r.hasTests).toBe(false);
  });

  it("@playwright/test import içeren spec → hasTests=true", async () => {
    await mkdir(join(projectRoot, "tests"), { recursive: true });
    await writeFile(
      join(projectRoot, "tests", "smoke.spec.ts"),
      `import { test, expect } from '@playwright/test';\ntest('ok', async ({ page }) => { await page.goto('/'); });\n`,
      "utf-8",
    );
    const r = await checkPlaywrightScaffold(projectRoot);
    expect(r.hasTests).toBe(true);
  });

  it("tests/integration alt-dizininde Playwright test → bulunur (depth ≤ 2)", async () => {
    await mkdir(join(projectRoot, "tests", "integration"), { recursive: true });
    await writeFile(
      join(projectRoot, "tests", "integration", "checkout.spec.ts"),
      `import { test } from '@playwright/test';\ntest('checkout', () => {});\n`,
      "utf-8",
    );
    const r = await checkPlaywrightScaffold(projectRoot);
    expect(r.hasTests).toBe(true);
  });

  it("Sadece .gitkeep olan tests/ dir → hasTests=false (regex match etmez)", async () => {
    await mkdir(join(projectRoot, "tests"), { recursive: true });
    await writeFile(join(projectRoot, "tests", ".gitkeep"), "", "utf-8");
    const r = await checkPlaywrightScaffold(projectRoot);
    expect(r.hasTests).toBe(false);
  });
});

describe("playwright-setup · ensurePlaywrightScaffold", () => {
  let projectRoot: string;

  beforeEach(async () => {
    projectRoot = await mkdtemp(join(tmpdir(), "mycl-pw-scaffold-"));
  });

  afterEach(async () => {
    await rm(projectRoot, { recursive: true, force: true });
  });

  it("scaffold yoksa config + smoke yazar (action=scaffolded)", async () => {
    const r = await ensurePlaywrightScaffold(projectRoot, 5173);
    expect(r.ok).toBe(true);
    expect(r.action).toBe("scaffolded");

    // Diskte gerçekten var mı kontrol
    const reCheck = await checkPlaywrightScaffold(projectRoot);
    expect(reCheck.hasConfig).toBe(true);
    expect(reCheck.hasTests).toBe(true);
  });

  it("devCommand verilince → webServer bloğu (önden-doğru: Faz 16 dev server'ı otomatik başlatsın, sarı kalmasın)", async () => {
    await ensurePlaywrightScaffold(projectRoot, 5173, "npm run dev");
    const fs = await import("node:fs/promises");
    const cfg = await fs.readFile(join(projectRoot, "playwright.config.ts"), "utf-8");
    expect(cfg).toContain("webServer");
    expect(cfg).toContain('"npm run dev"'); // JSON.stringify ile gömülü
    expect(cfg).toContain("reuseExistingServer: true");
    expect(cfg).toContain("PORT: '5173'"); // MyCL dev-launcher ile aynı port env
  });

  it("devCommand YOKSA → webServer bloğu eklenmez (eski davranış; server hazır beklenir)", async () => {
    await ensurePlaywrightScaffold(projectRoot, 5173);
    const fs = await import("node:fs/promises");
    const cfg = await fs.readFile(join(projectRoot, "playwright.config.ts"), "utf-8");
    expect(cfg).not.toContain("webServer");
  });

  it("scaffold zaten varsa + MyCL imzasız → already (dokunma)", async () => {
    // Kullanıcı kendi config + test yazmış. MyCL imzası yok.
    await writeFile(
      join(projectRoot, "playwright.config.ts"),
      "// user-written config\nexport default { testDir: './e2e' };\n",
      "utf-8",
    );
    // v15.10: user testi config'in testDir'inde (./e2e) — tutarlı çalışan kurulum.
    await mkdir(join(projectRoot, "e2e"), { recursive: true });
    await writeFile(
      join(projectRoot, "e2e", "user.spec.ts"),
      `import { test } from '@playwright/test';\ntest('user', () => {});\n`,
      "utf-8",
    );

    const before = await import("node:fs/promises").then((m) =>
      m.readFile(join(projectRoot, "playwright.config.ts"), "utf-8"),
    );
    const r = await ensurePlaywrightScaffold(projectRoot, 5173);
    expect(r.ok).toBe(true);
    expect(r.action).toBe("already");

    const after = await import("node:fs/promises").then((m) =>
      m.readFile(join(projectRoot, "playwright.config.ts"), "utf-8"),
    );
    expect(after).toBe(before); // dokunulmamış
  });

  it("v15.10: ajan config testDir='tests/e2e' + boş e2e → smoke ORAYA yazılır (Faz 16 'No tests found' fix)", async () => {
    // Ajan-üretimi (MyCL imzasız) config testDir 'tests/e2e'; e2e dizini boş ama
    // tests/integration'da Vitest testleri var. Eski davranış: genel hasTests
    // (entegrasyon) → 'already' veya smoke yanlış dizine → `playwright test`
    // testDir'de bulamaz. Fix: smoke EFEKTİF testDir'e (tests/e2e) yazılır, config korunur.
    await writeFile(
      join(projectRoot, "playwright.config.ts"),
      `import { defineConfig } from '@playwright/test';\nexport default defineConfig({ testDir: 'tests/e2e' });\n`,
      "utf-8",
    );
    await mkdir(join(projectRoot, "tests", "integration"), { recursive: true });
    await writeFile(
      join(projectRoot, "tests", "integration", "x.test.ts"),
      `import { it, expect } from 'vitest';\nit('x', () => expect(1).toBe(1));\n`,
      "utf-8",
    );
    const r = await ensurePlaywrightScaffold(projectRoot, 5173);
    expect(r.action).toBe("scaffolded");
    const fs = await import("node:fs/promises");
    // smoke testDir'e (tests/e2e) yazıldı mı
    const wrote = await fs
      .readFile(join(projectRoot, "tests", "e2e", "smoke.spec.ts"), "utf-8")
      .then(() => true)
      .catch(() => false);
    expect(wrote).toBe(true);
    // ajan config'i korundu mu (üzerine yazılmadı)
    const cfg = await fs.readFile(join(projectRoot, "playwright.config.ts"), "utf-8");
    expect(cfg).toContain("tests/e2e");
  });

  it("KOŞU 42: imzası güncel sürüm ama içeriği farklı dosya KORUNUR (düzeltme ajanının düzenlemesi ezilmez)", async () => {
    // Eskiden ölçüt içerik eşitliğiydi: ajan imzayı bırakıp dosyayı düzeltince her girişte eziliyordu.
    await ensurePlaywrightScaffold(projectRoot, 5173);
    const fs = await import("node:fs/promises");
    const configPath = join(projectRoot, "playwright.config.ts");
    const specPath = join(projectRoot, "mycl-e2e", "smoke.e2e.ts");
    const editedConfig = (await fs.readFile(configPath, "utf-8")).replace("timeout: 30_000", "timeout: 45_000");
    const editedSpec = (await fs.readFile(specPath, "utf-8")) + "\n// ajan düzeltmesi\n";
    await fs.writeFile(configPath, editedConfig, "utf-8");
    await fs.writeFile(specPath, editedSpec, "utf-8");

    const r2 = await ensurePlaywrightScaffold(projectRoot, 5173);
    expect(r2.action).toBe("already");
    expect(await fs.readFile(configPath, "utf-8")).toBe(editedConfig);
    expect(await fs.readFile(specPath, "utf-8")).toBe(editedSpec);
  });

  it("güncel sürüm ama girdiler (port/dev komutu) değişti → ayar dosyası yenilenir (profil sonradan bilindi)", async () => {
    await ensurePlaywrightScaffold(projectRoot, 5173); // dev komutu yok, port yedek
    const fs = await import("node:fs/promises");
    const r2 = await ensurePlaywrightScaffold(projectRoot, 3000, "npm run dev");
    expect(r2.action).toBe("scaffolded");
    const cfg = await fs.readFile(join(projectRoot, "playwright.config.ts"), "utf-8");
    expect(cfg).toContain("http://localhost:3000");
    expect(cfg).toContain("webServer");
    // Aynı girdilerle üçüncü çağrı → dokunulmaz.
    expect((await ensurePlaywrightScaffold(projectRoot, 3000, "npm run dev")).action).toBe("already");
  });

  it("KOŞU 42: E2E kendi klasöründe + birim test koşucularının desenine uymayan adla; ayar dosyası yalnız oraya bakar", async () => {
    await ensurePlaywrightScaffold(projectRoot, 5173);
    const fs = await import("node:fs/promises");
    const cfg = await fs.readFile(join(projectRoot, "playwright.config.ts"), "utf-8");
    expect(cfg).toContain("testDir: './mycl-e2e'");
    expect(cfg).toContain("testMatch: '**/*.e2e.?(c|m)[jt]s?(x)'");
    expect(cfg).not.toContain("testDir: './tests'");
    // .spec./.test. içermeyen ad → Vitest/Jest/Bun varsayılan desenleri toplamaz.
    const spec = await fs.readFile(join(projectRoot, "mycl-e2e", "smoke.e2e.ts"), "utf-8");
    expect(spec).toContain("// MyCL scaffold v16.2");
    const inTests = await fs.access(join(projectRoot, "tests", "smoke.spec.ts")).then(() => true, () => false);
    expect(inTests).toBe(false);
  });

  it("KOŞU 42: smoke ağın susmasını beklemez; yüklenmeyi ve görünür içeriği bekler", async () => {
    await ensurePlaywrightScaffold(projectRoot, 5173);
    const fs = await import("node:fs/promises");
    const spec = await fs.readFile(join(projectRoot, "mycl-e2e", "smoke.e2e.ts"), "utf-8");
    expect(spec).not.toMatch(/waitUntil:\s*'networkidle'|waitForLoadState\('networkidle'/);
    expect(spec).toContain("waitUntil: 'load'");
    expect(spec).toContain("sayfada görünür içerik yok");
  });

  it("KOŞU 42: eski düzen taşınır — imzalı smoke silinir, üretilmiş test taşınır, kullanıcı dosyasına dokunulmaz", async () => {
    const fs = await import("node:fs/promises");
    // v15.9 imzalı eski ayar dosyası (testDir ./tests) + tests/ altında karışık dosyalar.
    await fs.writeFile(
      join(projectRoot, "playwright.config.ts"),
      "// MyCL scaffold v15.9 — bu dosya MyCL Studio tarafından oluşturuldu.\nexport default { testDir: './tests' };\n",
      "utf-8",
    );
    await fs.mkdir(join(projectRoot, "tests"), { recursive: true });
    await fs.writeFile(join(projectRoot, "tests", "smoke.spec.ts"), "// MyCL scaffold v15.9 — x\n// ajan düzenledi\n", "utf-8");
    const generated = "// MyCL generated E2E\nimport { test } from '@playwright/test';\ntest('anket', async () => {});\n";
    await fs.writeFile(join(projectRoot, "tests", "anket.spec.ts"), generated, "utf-8");
    const unit = "import { it } from 'vitest';\nit('x', () => {});\n";
    await fs.writeFile(join(projectRoot, "tests", "unit.test.ts"), unit, "utf-8");
    const userPw = "import { test } from '@playwright/test';\ntest('user', async () => {});\n";
    await fs.writeFile(join(projectRoot, "tests", "user.spec.ts"), userPw, "utf-8");

    const r = await ensurePlaywrightScaffold(projectRoot, 5173);
    expect(r.action).toBe("scaffolded");
    expect(r.message).toContain("Eski düzenden taşındı");
    // Görünür not: imzasız Playwright testi artık Faz 16'da koşmuyor.
    expect(r.message).toContain("Faz 16'da koşmaz");

    const exists = (p: string) => fs.access(join(projectRoot, p)).then(() => true, () => false);
    expect(await exists("tests/smoke.spec.ts")).toBe(false);
    expect(await exists("tests/anket.spec.ts")).toBe(false);
    expect(await fs.readFile(join(projectRoot, "mycl-e2e", "anket.e2e.ts"), "utf-8")).toBe(generated);
    expect(await fs.readFile(join(projectRoot, "tests", "unit.test.ts"), "utf-8")).toBe(unit);
    expect(await fs.readFile(join(projectRoot, "tests", "user.spec.ts"), "utf-8")).toBe(userPw);
    expect(await fs.readFile(join(projectRoot, "playwright.config.ts"), "utf-8")).toContain("testDir: './mycl-e2e'");
    expect(await exists("mycl-e2e/smoke.e2e.ts")).toBe(true);
  });

  it("imzasız ayar dosyasında eski düzen TAŞINMAZ (testDir'i tests olan kullanıcı dosyası)", async () => {
    const fs = await import("node:fs/promises");
    const userCfg = "export default { testDir: './tests' };\n";
    await fs.writeFile(join(projectRoot, "playwright.config.ts"), userCfg, "utf-8");
    await fs.mkdir(join(projectRoot, "tests"), { recursive: true });
    await fs.writeFile(join(projectRoot, "tests", "smoke.spec.ts"), "// MyCL scaffold v16.2 — x\nimport { test } from '@playwright/test';\n", "utf-8");
    const r = await ensurePlaywrightScaffold(projectRoot, 5173);
    expect(r.action).toBe("already");
    expect(await fs.readFile(join(projectRoot, "playwright.config.ts"), "utf-8")).toBe(userCfg);
    expect(await fs.access(join(projectRoot, "tests", "smoke.spec.ts")).then(() => true, () => false)).toBe(true);
  });

  it("dev betiği birden çok süreç başlatıyorsa webServer'a PORT verilmez (arka uç aynı portu istemesin)", async () => {
    const fs = await import("node:fs/promises");
    await fs.writeFile(
      join(projectRoot, "package.json"),
      JSON.stringify({ scripts: { dev: 'concurrently "vite" "node server.js"' } }),
      "utf-8",
    );
    await ensurePlaywrightScaffold(projectRoot, 5173, "npm run dev");
    const cfg = await fs.readFile(join(projectRoot, "playwright.config.ts"), "utf-8");
    expect(cfg).toContain("webServer");
    expect(cfg).not.toContain("PORT:");
  });

  it("eski sürüm imzalı (v15.7) smoke → sürüm-agnostik tespit + refresh (adminpanel bug'ı)", async () => {
    // adminpanel'deki gerçek bug: smoke.spec.ts "// MyCL scaffold v15.7" marker'lı;
    // exact-v15.8 araması onu user-written sanıp refresh ATLIYORDU. Sürüm-agnostik
    // isMyclScaffolded ile eski imzalı dosya da güncel (auth-aware) şablona yenilenmeli.
    await ensurePlaywrightScaffold(projectRoot, 5173);
    const fs = await import("node:fs/promises");
    const specPath = join(projectRoot, "mycl-e2e", "smoke.e2e.ts");
    const cur = await fs.readFile(specPath, "utf-8");
    expect(cur).toContain("// MyCL scaffold v16.2"); // önkoşul: güncel imza yazıldı
    // Marker'ı eski sürüme düşür → imza hâlâ MyCL, sürüm eski → yenilenmeli.
    await fs.writeFile(specPath, cur.replace("// MyCL scaffold v16.2", "// MyCL scaffold v15.7"), "utf-8");

    const r2 = await ensurePlaywrightScaffold(projectRoot, 5173);
    // Fix öncesi: isMyclScaffolded false → "already" (refresh atlanırdı). Fix sonrası: refresh.
    expect(r2.action).toBe("scaffolded");
    const refreshed = await fs.readFile(specPath, "utf-8");
    expect(refreshed).toContain("// MyCL scaffold v16.2");
    expect(refreshed).not.toContain("v15.7");
  });

  it("smoke spec a11y (axe) bloğu içerir — guard'lı + critical/serious filtresi (WP3)", async () => {
    await ensurePlaywrightScaffold(projectRoot, 5173);
    const fs = await import("node:fs/promises");
    const spec = await fs.readFile(
      join(projectRoot, "mycl-e2e", "smoke.e2e.ts"),
      "utf-8",
    );
    // axe paketi referansı (dynamic import specifier).
    expect(spec).toContain("@axe-core/playwright");
    // POZİTİF-check: çalışan sayfayı tarar.
    expect(spec).toContain("AxeBuilder");
    expect(spec).toContain(".analyze()");
    // FP-fırtınası önleme: yalnız critical + serious fail eder.
    expect(spec).toContain("'critical'");
    expect(spec).toContain("'serious'");
    // axe yoksa kırılmamalı: dynamic import try/catch ile sarılı + görünür-skip.
    expect(spec).toContain("try {");
    expect(spec).toContain("a11y taraması atlandı");
    // Statik import OLMAMALI (paket yoksa compile/runtime kırılır) — değişken specifier.
    expect(spec).not.toContain("import { AxeBuilder }");
    expect(spec).not.toContain("from '@axe-core/playwright'");
  });

  it("Line ending farkı (CRLF↔LF) refresh tetiklemez (normalize)", async () => {
    await ensurePlaywrightScaffold(projectRoot, 5173);
    const fs = await import("node:fs/promises");
    const configPath = join(projectRoot, "playwright.config.ts");
    const original = await fs.readFile(configPath, "utf-8");
    // CRLF çevir
    await fs.writeFile(configPath, original.replace(/\n/g, "\r\n"), "utf-8");

    const r2 = await ensurePlaywrightScaffold(projectRoot, 5173);
    // CRLF/LF normalize edildiği için içerik "stale değil" → already
    expect(r2.action).toBe("already");
  });

  it("legacy MyCL scaffold (imzasız ama default şablon eşit) → refresh tetiklenir", async () => {
    // adminpanel gibi v15.7 imza markeri ÖNCESİ yazılmış MyCL scaffold simüle.
    // 5 invariant + size cap → isLegacyMyclConfig true.
    const legacyConfig = `import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  timeout: 30_000,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'off',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
`;
    const legacySmoke = `import { test, expect } from '@playwright/test';

test('smoke: app loads and has a non-empty title', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle(/.+/);
});
`;
    const fs = await import("node:fs/promises");
    await fs.writeFile(join(projectRoot, "playwright.config.ts"), legacyConfig, "utf-8");
    await fs.mkdir(join(projectRoot, "tests"), { recursive: true });
    await fs.writeFile(join(projectRoot, "tests", "smoke.spec.ts"), legacySmoke, "utf-8");

    const r = await ensurePlaywrightScaffold(projectRoot, 5173);
    expect(r.action).toBe("scaffolded");
    expect(r.message).toMatch(/güncellendi|imzalı/i);

    // Yeni içerik MyCL marker (güncel sürüm) + headless:false içermeli
    const refreshedConfig = await fs.readFile(join(projectRoot, "playwright.config.ts"), "utf-8");
    expect(refreshedConfig).toContain("MyCL scaffold v16.2");
    expect(refreshedConfig).toContain("headless: false");

    // Yeni düzende smoke MyCL klasöründe; imza öncesi MyCL smoke'u (eski kod da üzerine yazıyordu) silinir.
    const refreshedSmoke = await fs.readFile(join(projectRoot, "mycl-e2e", "smoke.e2e.ts"), "utf-8");
    expect(refreshedSmoke).toContain("MyCL scaffold v16.2");
    expect(refreshedSmoke).toContain("consoleErrors");
    expect(await fs.access(join(projectRoot, "tests", "smoke.spec.ts")).then(() => true, () => false)).toBe(false);
  });

  it("user-written config (legacy şablonla farklı) → already (dokunulmaz)", async () => {
    // User'ın elle yazdığı config: testDir farklı + firefox project + retries: 2
    // → 3 invariant fail → isLegacyMyclConfig false → MyCL-managed sayılmaz
    const userConfig = `import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  retries: 2,
  reporter: 'html',
  use: {
    baseURL: 'http://localhost:3000',
  },
  projects: [
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
  ],
});
`;
    const userSmoke = `import { test, expect } from '@playwright/test';
test('user own test', async ({ page }) => {
  await page.goto('https://example.com');
  await expect(page.locator('h1')).toBeVisible();
});
`;
    const fs = await import("node:fs/promises");
    await fs.writeFile(join(projectRoot, "playwright.config.ts"), userConfig, "utf-8");
    // v15.10: user testi config'in testDir'inde (./e2e) — tutarlı kurulum.
    await fs.mkdir(join(projectRoot, "e2e"), { recursive: true });
    await fs.writeFile(join(projectRoot, "e2e", "smoke.spec.ts"), userSmoke, "utf-8");

    const r = await ensurePlaywrightScaffold(projectRoot, 5173);
    expect(r.action).toBe("already");

    // Dosyalar dokunulmamış olmalı
    const checkConfig = await fs.readFile(join(projectRoot, "playwright.config.ts"), "utf-8");
    expect(checkConfig).toBe(userConfig);
    const checkSmoke = await fs.readFile(join(projectRoot, "e2e", "smoke.spec.ts"), "utf-8");
    expect(checkSmoke).toBe(userSmoke);
  });
});

describe("playwright-setup · ensureAuthTemplate", () => {
  let projectRoot: string;

  beforeEach(async () => {
    projectRoot = await mkdtemp(join(tmpdir(), "mycl-auth-"));
  });

  afterEach(async () => {
    await rm(projectRoot, { recursive: true, force: true });
  });

  it("auth.json yoksa template yazar (action=written) + .gitignore koruması", async () => {
    const r = await ensureAuthTemplate(projectRoot);
    expect(r.ok).toBe(true);
    expect(r.action).toBe("written");

    const fs = await import("node:fs/promises");
    const content = await fs.readFile(join(projectRoot, ".mycl", "auth.json"), "utf-8");
    expect(content).toContain("MyCL auth template");
    expect(content).toContain("PASSWORD");
    expect(content).toContain("loginPath");

    // .gitignore auth.json korumalı olmalı
    const gitignore = await fs.readFile(join(projectRoot, ".mycl", ".gitignore"), "utf-8");
    expect(gitignore).toContain("auth.json");
  });

  it("auth.json varsa dokunmaz (action=exists)", async () => {
    const fs = await import("node:fs/promises");
    await fs.mkdir(join(projectRoot, ".mycl"), { recursive: true });
    const userAuth = `{
  "username": "myuser@example.com",
  "password": "mysecret",
  "loginPath": "/login"
}
`;
    await fs.writeFile(join(projectRoot, ".mycl", "auth.json"), userAuth, "utf-8");

    const r = await ensureAuthTemplate(projectRoot);
    expect(r.action).toBe("exists");

    const check = await fs.readFile(join(projectRoot, ".mycl", "auth.json"), "utf-8");
    expect(check).toBe(userAuth);
  });

  it.skipIf(process.platform === "win32")(
    "auth.json chmod 0600 (Unix permission, Windows'ta skip)",
    async () => {
      await ensureAuthTemplate(projectRoot);
      const fs = await import("node:fs/promises");
      const stat = await fs.stat(join(projectRoot, ".mycl", "auth.json"));
      // mode'un en düşük 9 biti permission. 0o600 = owner rw, group/other yok.
      const mode = stat.mode & 0o777;
      expect(mode).toBe(0o600);
    },
  );
});

describe("playwright-setup · assessPhase16Verification (dürüst rapor sinyalleri)", () => {
  let projectRoot: string;

  beforeEach(async () => {
    projectRoot = await mkdtemp(join(tmpdir(), "mycl-verify-"));
    await mkdir(join(projectRoot, "tests"), { recursive: true });
    await mkdir(join(projectRoot, ".mycl"), { recursive: true });
  });

  afterEach(async () => {
    await rm(projectRoot, { recursive: true, force: true });
  });

  it("MyCL imzalı tek smoke → placeholder", async () => {
    await writeFile(
      join(projectRoot, "tests", "smoke.spec.ts"),
      `// MyCL scaffold v15.8\nimport { test, expect } from '@playwright/test';\ntest('smoke', async ({ page }) => { await page.goto('/'); });\n`,
    );
    const v = await assessPhase16Verification(projectRoot);
    expect(v.smokeKind).toBe("placeholder");
  });

  it("kullanıcının gerçek Playwright testi → real", async () => {
    await writeFile(
      join(projectRoot, "tests", "smoke.spec.ts"),
      `// MyCL scaffold v15.8\nimport { test } from '@playwright/test';\ntest('smoke', async ({ page }) => { await page.goto('/'); });\n`,
    );
    await writeFile(
      join(projectRoot, "tests", "survey.spec.ts"),
      `import { test, expect } from '@playwright/test';\ntest('anket oluştur', async ({ page }) => { await page.goto('/surveys/new'); });\n`,
    );
    const v = await assessPhase16Verification(projectRoot);
    expect(v.smokeKind).toBe("real");
  });

  it("Vitest .test.js dosyası Playwright sayılmaz (imza içerikten) → none", async () => {
    // İçerikte @playwright/test yok → Playwright testi değil; Vitest karışmaz.
    await writeFile(
      join(projectRoot, "tests", "dev-server.test.js"),
      `import { describe, it } from 'vitest';\ndescribe('x', () => { it('y', () => {}); });\n`,
    );
    const v = await assessPhase16Verification(projectRoot);
    expect(v.smokeKind).toBe("none");
  });

  it("auth.json yer tutucu → placeholder; gerçek → configured; yok → none", async () => {
    // none
    let v = await assessPhase16Verification(projectRoot);
    expect(v.authStatus).toBe("none");

    // placeholder
    await writeFile(
      join(projectRoot, ".mycl", "auth.json"),
      JSON.stringify({ username: "<EMAIL_OR_USERNAME>", password: "<PASSWORD>" }),
    );
    v = await assessPhase16Verification(projectRoot);
    expect(v.authStatus).toBe("placeholder");

    // configured
    await writeFile(
      join(projectRoot, ".mycl", "auth.json"),
      JSON.stringify({ username: "admin@example.com", password: "admin123" }),
    );
    v = await assessPhase16Verification(projectRoot);
    expect(v.authStatus).toBe("configured");
  });
});

// CANLI KANIT (cüzdan projesi, 2026-09-19): Faz 16 hazırlığı sunucuyu hiç kendisi başlatmıyordu; tek
// güvencesi ayar dosyasına `webServer` koymaktı. Kod yazan ajan kendi ayar dosyasını yazınca dosya
// MyCL imzası taşımadı, "kullanıcının dosyası" sayılıp dokunulmadı ve sunucu hiç ayağa kalkmadı.
// E2E her seferinde ERR_CONNECTION_REFUSED ile düştü — uygulamada hiçbir sorun yokken.
describe("configManagesServer — sunucu önkoşulunun sahibi kim", () => {
  it("webServer bloğu varsa dosya yönetir → MyCL KARIŞMAZ (port çakışması olmasın)", () => {
    expect(configManagesServer("export default defineConfig({ webServer: { command: 'npm run dev' } })")).toBe(true);
  });

  it("CANLI VAKA: webServer yoksa sunucuyu MyCL garanti etmeli", () => {
    const cuzdan = `import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  reporter: [["list"]],
  use: { baseURL: "http://localhost:5173" },
});`;
    expect(configManagesServer(cuzdan)).toBe(false);
  });

  it("MyCL'in kendi şablonu dev komutuyla üretildiğinde sunucuyu yönetir", () => {
    // Şablon webServer'ı yalnız dev komutu biliniyorsa ekler — bu dalın kilidi.
    expect(configManagesServer("  webServer: {\n    command: \"npm run dev\",")).toBe(true);
  });
});

describe("readPlaywrightConfig", () => {
  it("ayar dosyası yoksa null — 'sunucu yönetilmiyor' İDDİA EDİLMEZ", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mycl-pwcfg-"));
    expect(await readPlaywrightConfig(dir)).toBeNull();
    await rm(dir, { recursive: true, force: true });
  });

  it("aday adlardan hangisi varsa onu okur", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mycl-pwcfg-"));
    await writeFile(join(dir, "playwright.config.js"), "webServer: {}");
    expect(await readPlaywrightConfig(dir)).toContain("webServer");
    await rm(dir, { recursive: true, force: true });
  });
});

describe("isScaffoldOutdated — yenileme ölçütü sürüm", () => {
  it("eski sürüm → true; güncel/yeni → false; imzasız ya da okunamayan sürüm → false", () => {
    expect(isScaffoldOutdated("// MyCL scaffold v15.9 — x")).toBe(true);
    // Prompt 148: şablon değişti, sürüm 16.1 → 16.0 artık eski; güncel sürüm içeriği farklı olsa da yenilenmez.
    expect(isScaffoldOutdated("// MyCL scaffold v16.0 — x")).toBe(true);
    expect(isScaffoldOutdated("// MyCL scaffold v16.1 — x")).toBe(true); // prompt 282: görünüm boyutu şablonu
    expect(isScaffoldOutdated("// MyCL scaffold v16.2 — x\nfarklı içerik")).toBe(false);
    expect(isScaffoldOutdated("// MyCL scaffold v17.2 — x")).toBe(false);
    expect(isScaffoldOutdated("// kullanıcı dosyası")).toBe(false);
    expect(isScaffoldOutdated("// MyCL scaffold vX — x")).toBe(false);
  });
});

describe("layoutFromConfig — E2E dosyaları nereye yazılır", () => {
  it("dosya yok / eski MyCL → mycl-e2e + .e2e.ts; imzasız → onun testDir'i + .spec.ts", () => {
    expect(layoutFromConfig(null)).toEqual({ dir: "mycl-e2e", suffix: ".e2e.ts" });
    expect(layoutFromConfig("// MyCL scaffold v15.9\ntestDir: './tests'")).toEqual({ dir: "mycl-e2e", suffix: ".e2e.ts" });
    expect(layoutFromConfig("// MyCL scaffold v16.0\ntestDir: './mycl-e2e'")).toEqual({ dir: "mycl-e2e", suffix: ".e2e.ts" });
    expect(layoutFromConfig("export default { testDir: 'tests/e2e' }")).toEqual({ dir: "tests/e2e", suffix: ".spec.ts" });
    expect(layoutFromConfig("export default {}")).toEqual({ dir: "tests", suffix: ".spec.ts" });
    // İmzası silinmiş MyCL şablonu: testMatch .e2e → ek .e2e.ts kalır (yoksa "No tests found").
    expect(layoutFromConfig("testDir: './mycl-e2e',\n  testMatch: '**/*.e2e.?(c|m)[jt]s?(x)',")).toEqual({ dir: "mycl-e2e", suffix: ".e2e.ts" });
  });
});

describe("devScriptRunsMultipleProcesses", () => {
  it("concurrently / npm-run-all / tek & → true; tek süreç, && ve 2>&1 → false", () => {
    expect(devScriptRunsMultipleProcesses('concurrently "vite" "node server.js"')).toBe(true);
    expect(devScriptRunsMultipleProcesses("npm-run-all -p dev:*")).toBe(true);
    expect(devScriptRunsMultipleProcesses("node server.js & vite")).toBe(true);
    expect(devScriptRunsMultipleProcesses("vite")).toBe(false);
    expect(devScriptRunsMultipleProcesses("tsc && vite")).toBe(false);
    expect(devScriptRunsMultipleProcesses("vite 2>&1")).toBe(false);
  });
});

describe("shouldPassPortEnv — webServer PORT", () => {
  it("tek süreç ya da betik bilinmiyor → PORT verilir (eski davranış)", () => {
    expect(shouldPassPortEnv(null)).toBe(true);
    expect(shouldPassPortEnv("vite")).toBe(true);
    expect(shouldPassPortEnv("next dev")).toBe(true);
  });
  it("Vite + arka uç birlikte → PORT verilmez; PORT'a göre port seçen ön yüz + arka uç → PORT korunur", () => {
    expect(shouldPassPortEnv('concurrently "vite" "node server.js"')).toBe(false);
    expect(shouldPassPortEnv('concurrently "next dev" "node api.js"')).toBe(true);
  });
  // Prompt 54 (koşu 53): `vite` dev betiğinin kendi metninde değil, devredilen alt betikte.
  it("devredilen alt betikler de görülür: koşu 53 biçimi → verme; tek süreç → ver", () => {
    const scripts = {
      dev: 'concurrently "npm:dev:backend" "npm:dev:frontend"',
      "dev:backend": "tsx watch server/index.ts",
      "dev:frontend": "vite",
    };
    expect(shouldPassPortEnv(scripts.dev, scripts)).toBe(false);
    expect(shouldPassPortEnv("node server.js", scripts)).toBe(true);
    expect(shouldPassPortEnv("npm run dev:frontend", scripts)).toBe(true);
    const next = { dev: 'concurrently "npm:web" "npm:api"', web: "next dev", api: "node api.js" };
    expect(shouldPassPortEnv(next.dev, next)).toBe(true);
  });
});
