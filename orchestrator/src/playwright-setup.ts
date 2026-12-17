// playwright-setup — Playwright auto-install yardımcısı.
//
// v15.7 (2026-05-27): Kullanıcı kuralı: "playwright yoksa yüklesin".
//
// Önceki davranış:
//   - Pre-D1 UI probe: `@playwright/test` yoksa sessizce skip (kullanıcı
//     araştırma çıktısı göremiyordu)
//   - Phase 16: `npx --no-install playwright test` fail oluyordu (paket
//     yüklü değilse `--no-install` flag'i auto-install'ı engelliyor)
//
// Yeni davranış: bu yardımcı `@playwright/test`'i package.json + node_modules
// içinde dener; eksikse stack'e göre doğru package manager ile kurar (npm /
// pnpm / yarn / bun). Sonra `playwright install chromium` ile browser
// bundle'ı kurulur (test runner için zorunlu).
//
// İdempotent: zaten kurulu ise no-op + `already` döner. Hata: `failed` +
// stderr text.
//
// Audit: caller event yazar (`playwright-installed` veya `playwright-install-failed`).

import { exec } from "node:child_process";
import { access, mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { log } from "./logger.js";
import { formatIterationTs } from "./devs-paths.js";
import { safeEnv } from "./safe-env.js";
import { resolvePackageScript, runsMultipleProcesses, shouldPassPortEnv } from "./dev-server-launcher.js";

const execp = promisify(exec);
const INSTALL_TIMEOUT_MS = 180_000;
const BROWSER_INSTALL_TIMEOUT_MS = 240_000;

export type EnsureAction = "already" | "installed" | "failed" | "unsupported";

export interface EnsureResult {
  ok: boolean;
  action: EnsureAction;
  /** Kullanıcıya gösterilecek kısa açıklama (TR). */
  message: string;
  /** Fail durumunda stderr/error snippet. */
  error?: string;
}

interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

const PLAYWRIGHT_PKG = "@playwright/test";
// WP3 a11y (2026-06-04): @axe-core/playwright (Deque RESMİ paketi) — Faz 16 smoke
// spec'i çalışan app'i WCAG kurallarıyla tarar (POZİTİF check, FP-düşük). Playwright
// ile BİRLİKTE kurulur; eksikse smoke spec'i değişken-specifier dynamic import +
// try/catch ile a11y bloğunu ATLAR (fail-closed değil, görünür-skip — smoke çalışmaya devam).
const AXE_PKG = "@axe-core/playwright";

/**
 * Stack id → install komut + browser komut. node dışındaki stack'lerde
 * "unsupported" döner (kullanıcının zaten Playwright kullanmaması beklenir).
 * Install komutu Playwright + axe'ı birlikte kurar (tek install turu).
 */
function commandsForStack(
  stack: string | undefined,
): { install: string; browser: string } | null {
  switch (stack) {
    case "node-npm":
      return {
        install: `npm install -D ${PLAYWRIGHT_PKG} ${AXE_PKG}`,
        browser: "npx playwright install chromium",
      };
    case "node-pnpm":
      return {
        install: `pnpm add -D ${PLAYWRIGHT_PKG} ${AXE_PKG}`,
        browser: "pnpm exec playwright install chromium",
      };
    case "node-yarn":
      return {
        install: `yarn add -D ${PLAYWRIGHT_PKG} ${AXE_PKG}`,
        browser: "yarn playwright install chromium",
      };
    case "node-bun":
      return {
        install: `bun add -d ${PLAYWRIGHT_PKG} ${AXE_PKG}`,
        browser: "bunx playwright install chromium",
      };
    default:
      return null;
  }
}

// İdempotency: HER İKİ paket de (Playwright + axe) kurulu olmalı. Yalnız
// Playwright'a bakmak, Playwright'ı önceden kurmuş projelerde axe'ın hiç
// kurulmamasına yol açardı (eski idempotency bug'ı). Biri eksikse install turu
// (komut ikisini de kurar; zaten-var olan paket no-op).
async function hasPackageJsonEntry(projectRoot: string): Promise<boolean> {
  try {
    const raw = await readFile(join(projectRoot, "package.json"), "utf-8");
    const pkg = JSON.parse(raw) as PackageJson;
    const has = (p: string) =>
      Boolean(pkg.dependencies?.[p] ?? pkg.devDependencies?.[p]);
    return has(PLAYWRIGHT_PKG) && has(AXE_PKG);
  } catch {
    return false;
  }
}

async function hasNodeModulesEntry(projectRoot: string): Promise<boolean> {
  try {
    await access(join(projectRoot, "node_modules", "@playwright", "test", "package.json"));
    await access(join(projectRoot, "node_modules", "@axe-core", "playwright", "package.json"));
    return true;
  } catch {
    return false;
  }
}

async function runShell(
  cmd: string,
  cwd: string,
  timeout_ms: number,
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execp(cmd, {
      cwd,
      timeout: timeout_ms,
      env: { ...safeEnv(), LC_ALL: "C" },
      maxBuffer: 10 * 1024 * 1024,
    });
    return { ok: true, stdout: String(stdout), stderr: String(stderr) };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      stdout: String(e.stdout ?? ""),
      stderr: String(e.stderr ?? e.message ?? "unknown error"),
    };
  }
}

/**
 * Playwright'ın projede kurulu olduğundan emin ol. İdempotent.
 *
 * Akış:
 *   1. package.json + node_modules zaten varsa → `already`
 *   2. Stack komut bilinmiyorsa → `unsupported`
 *   3. Install komutunu çalıştır; başarısızsa `failed`
 *   4. Browser bundle indir (`playwright install chromium`); browser fail
 *      olursa yine `installed` döner (test koşumunda browser launch fail
 *      olursa kullanıcı görür) ama log uyarısı yazılır.
 */
export async function ensurePlaywrightInstalled(
  projectRoot: string,
  stack: string | undefined,
): Promise<EnsureResult> {
  const inPkg = await hasPackageJsonEntry(projectRoot);
  const inNm = inPkg ? await hasNodeModulesEntry(projectRoot) : false;
  if (inPkg && inNm) {
    return {
      ok: true,
      action: "already",
      message: "Playwright + axe (a11y) zaten kurulu.",
    };
  }

  const cmds = commandsForStack(stack);
  if (!cmds) {
    return {
      ok: false,
      action: "unsupported",
      message: `Playwright otomatik kurulumu bu stack için desteklenmiyor (${stack ?? "unknown"}).`,
    };
  }

  log.info("playwright-setup", "installing playwright", { stack, projectRoot });
  const installRes = await runShell(cmds.install, projectRoot, INSTALL_TIMEOUT_MS);
  if (!installRes.ok) {
    log.warn("playwright-setup", "install failed", {
      stderr: installRes.stderr.slice(0, 300),
    });
    return {
      ok: false,
      action: "failed",
      message: `Playwright kurulumu başarısız: ${cmds.install}`,
      error: installRes.stderr.slice(0, 400),
    };
  }

  log.info("playwright-setup", "installing chromium browser");
  const browserRes = await runShell(
    cmds.browser,
    projectRoot,
    BROWSER_INSTALL_TIMEOUT_MS,
  );
  if (!browserRes.ok) {
    log.warn("playwright-setup", "browser install failed (non-fatal)", {
      stderr: browserRes.stderr.slice(0, 300),
    });
    return {
      ok: true,
      action: "installed",
      message:
        "Playwright kuruldu ama Chromium browser indirilemedi (test koşumunda manuel `playwright install chromium` gerekebilir).",
      error: browserRes.stderr.slice(0, 400),
    };
  }
  return {
    ok: true,
    action: "installed",
    message: "Playwright + axe (a11y) kuruldu (Chromium dahil).",
  };
}

// ---------------------------------------------------------------------------
// Scaffold detect + auto-init (v15.7, 2026-05-27)
//
// Kullanıcı kuralı: Playwright kurulu ama config + test dosyası yoksa
// "yazdı ama yapmadı" sorunu yaşanıyor. AskUserQuestion ile karar: otomatik
// init. `npx create-playwright`'in non-interactive flag desteği sürüm-bağımlı
// + TTY hang riski → minimal custom scaffold (config + smoke test) yazılır.
// ---------------------------------------------------------------------------

export interface ScaffoldCheck {
  hasConfig: boolean;
  hasTests: boolean;
  configPath?: string;
}

export type ScaffoldAction = "already" | "scaffolded" | "failed";

export interface ScaffoldResult {
  ok: boolean;
  action: ScaffoldAction;
  message: string;
  error?: string;
}

const CONFIG_CANDIDATES = [
  "playwright.config.ts",
  "playwright.config.js",
  "playwright.config.mjs",
  "playwright.config.cjs",
];

// MyCL'in kendi E2E klasörü + dosya eki (2026-11-28, koşu 42). Eskiden iskele `tests/smoke.spec.ts`
// yazıyor, ayar dosyası `testDir: './tests'` diyordu: projenin birim/entegrasyon testleri de oradaydı →
// Playwright Vitest dosyalarını, Vitest de Playwright dosyasını topladı (iki koşucu birbirini kırdı).
// Klasör adı ve `.e2e.` eki yaygın birim test koşucularının (Vitest/Jest/Bun/node --test/Mocha/Deno)
// varsayılan desenlerine uymaz; MyCL ayar dosyası YALNIZ bu klasöre ve bu desene bakar.
// Prompt 151: tanım saf sınıflandırma modülüne taşındı (Faz 11 kopya ölçümü de kullanır; tek tanım).
export { MYCL_E2E_DIR } from "./file-classify.js";
import { MYCL_E2E_DIR } from "./file-classify.js";

/**
 * Prompt 183 (deneme 155 ve 156): MyCL'in uçtan uca katmanı bir sözleşmedir. Faz 5 bildirime uçtan uca test betiğini ve
 * bağımlılığını bilerek koyar; ayar dosyası, `mycl-e2e/` klasörü ve kurulum Faz 16'da MyCL'den gelir. 155'te Faz 9 denetçisi
 * Faz 16'dan önceki eksikliği "ölü yapılandırma" saydı, düzeltme betiği ve bağımlılığı sildi ve bunların varlığına bağlı bir
 * proje testi yazdı; Faz 16'nın kurulumu bağımlılığı geri yazınca test kırmızı kaldı. Tek metin (stack ve paket yöneticisi
 * adı yok); Playwright özelliği açıkken Faz 9 denetçisine (tek ajanlı ve çok ajanlı yol), Faz 9 bulgusundan açılan
 * düzeltme geçişine ve kapı içi düzelticiye (`runGateAutofix`) verilir.
 */
export const E2E_CONTRACT_TEXT = [
  "MYCL END-TO-END LAYER (a contract, not a defect):",
  "- The end-to-end test script and the end-to-end test dependency in the project's dependency manifest are placed there on",
  "  purpose while the UI is built.",
  `- The end-to-end test configuration file, the \`${MYCL_E2E_DIR}/\` test folder and the installation of that dependency are`,
  "  added by MyCL itself in a later end-to-end phase (Phase 16).",
  "- These are MyCL-managed parts. Before Phase 16 a missing end-to-end configuration file or test folder is EXPECTED: do NOT",
  "  report it as dead, unused or broken configuration.",
  "- Do NOT remove the end-to-end test script or the end-to-end test dependency from the dependency manifest.",
  "- Do NOT write project tests that depend on whether these parts exist or not.",
].join("\n");

/** SAF (prompt 183): Playwright özelliği açıkken (Faz 5'in `PLAYWRIGHT_ENABLED` koşulu) sözleşme metni, kapalıyken "". */
export function e2eContractFor(features: { playwright_enabled?: boolean } | null | undefined): string {
  // Prompt 184: alan yoksa (eksik yapılandırma) çökme yok; özellik açık sayılır (Faz 5'in `!== false` koşuluyla aynı).
  return features?.playwright_enabled === false ? "" : E2E_CONTRACT_TEXT;
}

/** SAF (prompt 183): istemin sonuna eklenecek bölüm; metin boşsa "" (istem birebir aynı kalır). */
export function e2eContractSection(text: string): string {
  return text ? `\n\n${text}\n` : "";
}

/**
 * Prompt 285 (deneme 305): doğrulama ajanı kendi tekil değerini uzun metin içinde bulmak için `new RegExp(esc(değer))` yazdı; Faz 13
 * semgrep bunu (detect-non-literal-regexp) sonraki istekte buldu ve iş takıldı. Test yazan ve düzelten her istem bunu taşır.
 */
export const PLAIN_TEXT_MATCH_RULE =
  "Write that substring match with plain text — e.g. `getByRole(role, { name: value })` without `exact`, `locator(sel, { hasText: value })` or `toContainText(value)`. NEVER build a RegExp from a variable (`new RegExp(value)`, an escape helper and the like): MyCL's security scan rejects it.";

/**
 * Prompt 128 (deneme 102): MyCL'in yazdırdığı uçtan uca testlerin veri kuralı (stack bağımsız). Uygulamanın kuralı "aynı tarih
 * ve saatte ikinci randevu alınmasın" iken iki test aynı SABİT yuvayı (2027-03-15 10:30) kullandı; veritabanı sıfırlanmadan
 * ikinci ve sonraki koşularda (ve paralel çalışanlarda) kayıt reddedildi, Faz 16 üç kez düştü. Eski yönerge yalnız METNİ
 * tekil yaptırıyordu. `mycl-e2e/` altına test yazdıran ya da düzelten her istem bunu taşır.
 */
export const E2E_UNIQUE_DATA_RULES = [
  "- **UNIQUE DATA PER RUN:** EVERY value the app may keep unique — date and time slot, email, username, code, name, title — is generated uniquely for each run (e.g. a random future day and minute drawn from a WIDE range — see below). NEVER hard-code a date, time or slot.",
  "- The test must pass when it runs again on the SAME database and in parallel with other tests: do not rely on data a previous run left behind, and do not collide with it.",
  // Prompt 131 (deneme 104): test tarihi Date.now()'dan türetti ama `10 + (unique % 50)` gün ve SABİT saat kullandı → yalnız
  // 50 olası yuva; önceki koşunun kaydına çarptı (Faz 16 düştü, 12,5 dk).
  "- Every unique field comes from a WIDE random range — e.g. a random day spread over years AND a random minute of the day. A small modulo (`% 50`) or a fixed time of day is NOT unique.",
  "- Assert only on the test's OWN unique records (present or absent). Never assert the exact count or order of a shared list — other runs' data may be there.",
  "- If the app offers delete or cancel, remove what the test created AFTER the persistence assertion.",
  // Prompt 138 (koşu 125): test bugüne iki koşu ekleyip hızlısının `entry-fastest` olduğunu iddia etti; ortak veritabanında o
  // haftanın daha hızlı koşusu vardı → `realapp-verify-fail`, doğru ürün için bütün iş Faz 1'den yeniden koştu (68 dk). Ajanın
  // kendi "çözümü" gerçek dışı uç değerlere (0.5 dk/km) kaçmaktı.
  "- AGGREGATE / EXTREME claims over shared data (fastest/slowest, largest/smallest, total, count, \"only\", first/last, rank) must NOT assume the database holds only the test's own records. Use ONE of: (a) put the test's records in a scope no other data uses and select that scope in the UI (e.g. a random, distant date or period derived like the unique slot above) — PREFERRED: inside that scope the list holds only the test's records, so count and order may be asserted there; or (b) only if the app offers no such scope: read the app's current data at test time, compute the expected result from it, and assert that. (b) is the ONE exception to the shared-list rule above, and its assertion must stay true if another run adds records in parallel (e.g. compare the test's own record with data read just before; never an exact shared total). Keep values realistic so the app's validation accepts them — escaping collisions with absurd extreme values is FORBIDDEN.",
  // Prompt 150 (koşu 142; 130, 138, 141'de de): ilk yinelemenin testi `getByLabel('Owner name')` kullandı; sonraki yinelemede
  // eklenen arama kutusunun etiketi de "owner name" içerdi → bulucu iki öğeyle eşleşti, eski test Faz 16'da düştü (~3,5 dk).
  "- **EXACT LOCATORS:** Find controls and fields by their FULL fixed label, name or text, not a substring — e.g. Playwright `getByLabel(name, { exact: true })`, `getByRole(role, { name, exact: true })`, `getByText(text, { exact: true })` or the equivalent. Where possible, narrow the locator to the test's own section of the page (the form, dialog or region it works in) before finding the element. A substring match on a fixed label will later collide with a similarly named element a later feature adds, and break this test. (This is about the app's fixed labels; when checking the test's OWN generated unique value inside longer text, a substring match is fine.) " + PLAIN_TEXT_MATCH_RULE,
].join("\n");
export const MYCL_E2E_SUFFIX = ".e2e.ts";
const MYCL_E2E_TEST_MATCH = "**/*.e2e.?(c|m)[jt]s?(x)";

const TEST_DIRS = [MYCL_E2E_DIR, "tests", "e2e", "playwright"];
const TEST_FILE_RE = /\.(?:spec|test|e2e)\.(?:ts|tsx|js|mjs|cjs)$/i;
// v15.7 (2026-05-27): @playwright/test import imzası — Vitest/Jest/Mocha
// dosyalarını Playwright testi sanmamak için. ESM `from '@playwright/test'`
// ve CJS `require('@playwright/test')` formlarını yakalar.
const PLAYWRIGHT_IMPORT_RE = /['"`]@playwright\/test['"`]/;
// Dosya okuma bütçesi — büyük monorepo'larda scan'i sınırla.
const MAX_FILE_READS = 30;
const CONTENT_PREFIX_BYTES = 4096;

async function pathExists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

/** Dosya içeriği gerçekten Playwright testi mi? İlk 4KB'a bakar. */
async function isPlaywrightSpec(filePath: string): Promise<boolean> {
  try {
    const content = await readFile(filePath, "utf-8");
    return PLAYWRIGHT_IMPORT_RE.test(content.slice(0, CONTENT_PREFIX_BYTES));
  } catch {
    return false;
  }
}

/**
 * Bir dizini depth ≤ maxDepth ile tara; içeriği Playwright testi olan bir
 * dosya bulunca true döner. budget reads'i takip eder; aşıldığında file
 * okumayı bırakır (false döner).
 */
async function scanForTests(
  dir: string,
  maxDepth: number,
  budget: { reads: number },
): Promise<boolean> {
  if (maxDepth < 0 || budget.reads <= 0) return false;
  let entries: Array<{ name: string; isDir: boolean }>;
  try {
    const raw = await readdir(dir, { withFileTypes: true });
    entries = raw.map((e) => ({ name: e.name, isDir: e.isDirectory() }));
  } catch {
    return false;
  }
  for (const e of entries) {
    if (e.name.startsWith(".") || e.name === "node_modules") continue;
    if (!e.isDir && TEST_FILE_RE.test(e.name)) {
      if (budget.reads <= 0) continue;
      budget.reads--;
      if (await isPlaywrightSpec(join(dir, e.name))) return true;
    }
  }
  for (const e of entries) {
    if (e.name.startsWith(".") || e.name === "node_modules") continue;
    if (e.isDir) {
      const found = await scanForTests(
        join(dir, e.name),
        maxDepth - 1,
        budget,
      );
      if (found) return true;
    }
  }
  return false;
}

/**
 * Playwright scaffold durumunu döner. Sıfır mutation; sadece okur.
 */
export async function checkPlaywrightScaffold(
  projectRoot: string,
): Promise<ScaffoldCheck> {
  let configPath: string | undefined;
  for (const candidate of CONFIG_CANDIDATES) {
    if (await pathExists(join(projectRoot, candidate))) {
      configPath = candidate;
      break;
    }
  }
  const hasConfig = Boolean(configPath);
  // Test dosyası ara — önce TEST_DIRS, sonra project root shallow.
  // İçerik kontrolü ile Playwright olmayan testler (Vitest/Jest) sayılmaz.
  const budget = { reads: MAX_FILE_READS };
  let hasTests = false;
  for (const dir of TEST_DIRS) {
    if (await scanForTests(join(projectRoot, dir), 2, budget)) {
      hasTests = true;
      break;
    }
  }
  if (!hasTests && budget.reads > 0) {
    // Project root shallow (sadece direct children .spec.ts vb) — yine
    // içerik kontrolü ile Playwright tespit.
    try {
      const raw = await readdir(projectRoot, { withFileTypes: true });
      for (const e of raw) {
        if (budget.reads <= 0) break;
        if (e.isFile() && TEST_FILE_RE.test(e.name)) {
          budget.reads--;
          if (await isPlaywrightSpec(join(projectRoot, e.name))) {
            hasTests = true;
            break;
          }
        }
      }
    } catch {
      // ignore
    }
  }
  return { hasConfig, hasTests, configPath };
}

// v15.7 (2026-05-27): Scaffold dosyalarına imza markeri. Mevcut imzalı bir
// dosyayı MyCL "kendi yazdığı" olarak görür → refresh tarafından üzerine
// yazılabilir. Kullanıcı manuel düzenlerse imzayı kaldırır → MyCL bir daha
// dokunmaz.
//
// MYCL_SCAFFOLD_MARKER = ŞU ANKİ sürümün markeri (YAZARKEN kullanılır).
// MYCL_MARKER_PREFIX = sürümsüz önek (SAHİPLİK tespiti — düz substring, regex DEĞİL).
//   Herhangi `// MyCL scaffold vX.Y` bu öneki içerir → eski (örn. v15.7) imzalı
//   scaffold da MyCL-sahipli sayılır; yenilenip yenilenmeyeceğine sürüm karar verir.
// v15.9 (2026-06-04): smoke spec'e axe a11y bloğu eklendi → marker bump ki eski
// v15.8 imzalı smoke dosyaları güncel (a11y'li) şablona refresh edilsin.
// 2026-11-28 (koşu 42): yenileme ölçütü İÇERİK EŞİTLİĞİ değil SÜRÜM. Eskiden imzalı dosyanın içeriği
// bugünkü şablondan farklıysa "bayat" sayılıp eziliyordu → Faz 16 düzeltme ajanı imzayı bırakıp dosyayı
// düzeltince düzeltme her girişte siliniyordu (aynı hata döngüsü). Artık YALNIZ imzadaki sürüm
// bugünkünden ESKİYSE yenilenir; sürümü güncel ama içeriği farklı dosya (ajan/kullanıcı düzenlemiş) korunur.
// ŞABLON (config ya da smoke) DEĞİŞİNCE BU SÜRÜMÜ ARTIR — yoksa eski dosyalar yenilenmez.
// v16.0: E2E dosyaları `mycl-e2e/*.e2e.ts`, smoke ağın susmasını beklemiyor.
// v16.1 (prompt 148): smoke'un giriş beklemesindeki boş catch işleyicisi gerekçe yorumlu oldu — MyCL'in kendi kalite kuralı
// (`mycl-swallowed-error-js`) onu her projede Faz 10'da düşürüyordu; eski imzalı smoke dosyaları da yenilensin.
// v16.2 (prompt 282): görünüm boyutu proje düzeyinde açık (1280x720); üst düzeydeki 1280x800 cihaz ayarıyla eziliyordu ve
// yapılandırmayı okuyan doğrulama ajanını yanıltıyordu.
const MYCL_SCAFFOLD_VERSION: readonly [number, number] = [16, 2];

/**
 * Prompt 282 (deneme 301): MyCL'in Playwright iskelesinin tarayıcı penceresi; yapılandırma şablonu ve doğrulama ajanının istemi aynı
 * sabitten okur (ikisi ayrışmasın). 1280 masaüstü genişliği Playwright'ın `Desktop Chrome` varsayılanıyla aynıdır.
 */
export const E2E_VIEWPORT = { width: 1280, height: 720 } as const;

/** SAF: doğrulama ajanının görünüm kuralı (İngilizce). Gizli öğe iddiası deneme 297 ve 301'de doğru uygulamayı düşürdü. */
export function e2eViewportRule(): string {
  return (
    `The test runs in a desktop browser window of ${E2E_VIEWPORT.width}x${E2E_VIEWPORT.height} (MyCL's Playwright config; a project's ` +
    "own playwright.config may set another viewport — read it). Elements that CSS hides at that width (display:none, " +
    "visibility:hidden, e.g. a mobile menu button) are not found by getByRole/getByText/getByLabel, not even by toBeAttached: " +
    "do not assert, click or wait for them unless an approved criterion names that element."
  );
}
const MYCL_SCAFFOLD_MARKER = `// MyCL scaffold v${MYCL_SCAFFOLD_VERSION[0]}.${MYCL_SCAFFOLD_VERSION[1]}`;
const MYCL_MARKER_PREFIX = "// MyCL scaffold v";
const MYCL_MARKER_VERSION_RE = /\/\/ MyCL scaffold v(\d+)\.(\d+)/;

/** İmzanın ilk 400 karakterde olup olmadığı (sürümden bağımsız, düz substring). */
function hasMyclMarker(content: string): boolean {
  return content.slice(0, 400).includes(MYCL_MARKER_PREFIX);
}

/**
 * SAF: imzalı dosyanın sürümü bugünkü şablondan ESKİ mi? İmza yoksa false (dokunulmaz).
 * İmza var ama sürüm okunamıyorsa false — "yalnız eskiyse yenile" kuralı; okunamayan sürümü ezmek
 * kullanıcı/ajan düzenlemesini silebilir.
 */
export function isScaffoldOutdated(content: string): boolean {
  if (!hasMyclMarker(content)) return false;
  const m = MYCL_MARKER_VERSION_RE.exec(content.slice(0, 400));
  if (!m) return false;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const [curMajor, curMinor] = MYCL_SCAFFOLD_VERSION;
  return major < curMajor || (major === curMajor && minor < curMinor);
}

/**
 * SAF: dev komutu birden çok süreç başlatıyor mu (ör. ön yüz + arka uç birlikte)?
 *
 * NEDEN (2026-11-28, koşu 42 mahkeme notu): şablonun `webServer.env.PORT` değeri dev komutunun başlattığı
 * HER sürece geçer. Komut tek süreçse (Vite/Next…) zararsız; ama `concurrently`/`npm-run-all`/`&` ile
 * ön yüz ve arka uç birlikte kalkıyorsa ve arka uç `PORT` okuyorsa ikisi aynı portu ister → biri düşer ya
 * da sayfa adresinde arka uç cevap verir. PORT'un verilip verilmeyeceğine shouldPassPortEnv karar verir.
 * (2026-11-29, prompt 54: kural `dev-server-launcher.ts`'e taşındı; başlatıcı da aynısını kullanır.)
 */
export function devScriptRunsMultipleProcesses(script: string): boolean {
  return runsMultipleProcesses(script);
}

/** Tek kural iki çağıran (prompt 54): Faz 16 ayarı ve uygulama başlatıcısı. Var olan içe aktarmalar için yeniden dışa açılır. */
export { shouldPassPortEnv };

/**
 * Ayar dosyasının ÜRETİLDİĞİ girdiler (port, dev komutu, PORT verilip verilmediği). Dosyanın 2. satırına damga
 * olarak yazılır. Sürüm aynı kalsa bile girdiler değişirse (profil portu/dev komutu sonradan bilindi ya da
 * değişti) dosya yenilenir — eski "içerik farklıysa yenile" ölçütünün taşıdığı tek meşru iş buydu; ajan/kullanıcı
 * düzenlemesi girdileri değiştirmediği için korunur.
 */
interface ConfigInputs {
  port: number;
  dev: string | null;
  passPort: boolean;
}
const CONFIG_INPUTS_RE = /^\/\/ MyCL inputs: (\{.*\})\s*$/m;

function configInputsLine(inputs: ConfigInputs): string {
  return `// MyCL inputs: ${JSON.stringify(inputs)}`;
}

/**
 * SAF: damgadaki girdiler bugünkülerden farklı mı? Damga yoksa ya da okunamıyorsa false (dokunulmaz —
 * "yalnız gerektiğinde yenile"; damgayı silen düzenleme korunur).
 */
export function configInputsChanged(content: string, current: ConfigInputs): boolean {
  const m = CONFIG_INPUTS_RE.exec(content.slice(0, 800));
  if (!m?.[1]) return false;
  try {
    const old = JSON.parse(m[1]) as Partial<ConfigInputs>;
    return old.port !== current.port || (old.dev ?? null) !== current.dev || old.passPort !== current.passPort;
  } catch {
    return false;
  }
}

function renderPlaywrightConfig(
  defaultPort: number,
  devCommand?: string | null,
  opts: { passPort?: boolean } = {},
): string {
  const passPort = opts.passPort !== false;
  // Önden-doğru (YZLLM 2026-06-19, "sarı kalmasın"): dev komutu biliniyorsa webServer
  // bloğu ekle → Faz 16 E2E koşarken Playwright dev server'ı OTOMATİK başlatır (veya
  // ayaktaysa reuse eder) → "server yok" yüzünden fail-then-fix (sarı) OLMAZ. PORT env
  // MyCL dev-launcher ile AYNI (Next.js/Rails/çoğu framework onurlandırır; Vite default
  // zaten ${defaultPort}). Dev komutu yoksa blok eklenmez (eski davranış: server hazır beklenir).
  const webServerBlock = devCommand
    ? `
  // Önden-doğru: E2E öncesi dev server'ı otomatik ayağa kaldır (ayaktaysa reuse).
  webServer: {
    command: ${JSON.stringify(devCommand)},
    url: 'http://localhost:${defaultPort}',
    reuseExistingServer: true,
    timeout: 120_000,${passPort ? `\n    env: { PORT: '${defaultPort}' },` : ""}
  },`
    : "";
  return `${MYCL_SCAFFOLD_MARKER} — bu dosya MyCL Studio tarafından oluşturuldu.
${configInputsLine({ port: defaultPort, dev: devCommand ?? null, passPort })}
// İlk satır durdukça MyCL dosyayı yalnız şablon sürümü yükselince ya da yukarıdaki girdiler (port, dev
// komutu) değişince yeniler; düzenlemeleriniz o zamana dek korunur. Hiç dokunulmasın istiyorsanız ilk satırı silin.
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  // MyCL'in E2E testleri kendi klasöründe ve birim test koşucularının varsayılan desenine uymayan
  // adla (*.e2e.ts) durur — projenin birim testleriyle çakışmaz.
  testDir: './${MYCL_E2E_DIR}',
  testMatch: '${MYCL_E2E_TEST_MATCH}',
  timeout: 30_000,
  retries: 0,
  reporter: 'list',${webServerBlock}
  // v15.7 (2026-05-27): Kullanıcı kuralı — MyCL desktop ortamında çalışıyor,
  // browser görünür olsun ("uygulamayı çalıştırıp playwright ile test
  // yapmıyor" şikâyeti). Headless'i kapat — kullanıcı testi gözleyebilsin.
  use: {
    baseURL: 'http://localhost:${defaultPort}',
    headless: false,
    trace: 'off',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: ${E2E_VIEWPORT.width}, height: ${E2E_VIEWPORT.height} } },
    },
  ],
});
`;
}

function renderSmokeSpec(): string {
  return `${MYCL_SCAFFOLD_MARKER} — bu dosya MyCL Studio tarafından oluşturuldu.
// Bu satır durdukça MyCL dosyayı yalnız şablon sürümü yükselince yeniler; düzenlemeleriniz o zamana dek
// korunur. Hiç dokunulmasın istiyorsanız bu satırı silin.
import { test, expect } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

// v15.8 (2026-05-28): Auth-aware smoke. .mycl/auth.json varsa login flow
// uygulanır (kullanıcı kuralı: "login sayfasını geçsin"). Yoksa direkt /
// ziyaret edilir.
//
// auth.json şeması:
//   {
//     "username": "admin@example.com",
//     "password": "secret",
//     "loginPath": "/login",            // opsiyonel, default "/login"
//     "usernameSelector": "...",        // opsiyonel, default email/user input
//     "passwordSelector": "...",        // opsiyonel, default input[type=password]
//     "submitSelector": "...",          // opsiyonel, default button[type=submit]
//     "successUrlPattern": "/dashboard" // opsiyonel; URL change beklemek için
//   }
interface AuthConfig {
  username?: string;
  password?: string;
  loginPath?: string;
  usernameSelector?: string;
  passwordSelector?: string;
  submitSelector?: string;
  successUrlPattern?: string;
}

function loadAuth(): AuthConfig | null {
  const cwd = process.cwd();
  const authPath = join(cwd, '.mycl', 'auth.json');
  if (!existsSync(authPath)) return null;
  let raw: string;
  try {
    raw = readFileSync(authPath, 'utf-8');
  } catch (e) {
    console.warn('[MyCL] auth.json okunamadı:', (e as Error).message);
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    // v15.8 (2026-05-28): Sessiz fail yerine açık sinyal — kullanıcı bozuk
    // JSON'u fark etsin. Smoke yine login'siz devam eder ama log görünür.
    console.warn(
      '[MyCL] auth.json bozuk JSON, login flow atlanıyor:',
      (e as Error).message,
    );
    return null;
  }
  // v15.8 (2026-05-28): Şema validation — credentials'lar string olmalı.
  // Yanlış tip → sessiz null değil, açık uyarı + skip.
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    console.warn('[MyCL] auth.json kök objesi nesne değil; login atlanıyor.');
    return null;
  }
  const obj = parsed as Record<string, unknown>;
  const stringFields = ['username', 'password', 'loginPath', 'usernameSelector', 'passwordSelector', 'submitSelector', 'successUrlPattern'];
  for (const k of stringFields) {
    if (obj[k] !== undefined && typeof obj[k] !== 'string') {
      console.warn(\`[MyCL] auth.json "\${k}" field'ı string olmalı (tip: \${typeof obj[k]}); login atlanıyor.\`);
      return null;
    }
  }
  const cfg = obj as unknown as AuthConfig;
  // Placeholder values'ı YOKSAY — gerçek credentials yoksa login skip
  if (!cfg.username || cfg.username.startsWith('<') || cfg.username === 'PLACEHOLDER') return null;
  if (!cfg.password || cfg.password.startsWith('<') || cfg.password === 'PLACEHOLDER') return null;
  return cfg;
}

test('smoke: app loads (auth-aware) with content and no console errors', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(err.message));

  const auth = loadAuth();

  if (auth) {
    // Login flow — .mycl/auth.json'dan credentials
    const loginPath = auth.loginPath ?? '/login';
    const userSel =
      auth.usernameSelector ??
      'input[type=email], input[name=email], input[id=email], input[name=username], input[id=username]';
    const passSel = auth.passwordSelector ?? 'input[type=password]';
    const submitSel =
      auth.submitSelector ??
      'button[type=submit], button:has-text("Giriş"), button:has-text("Login")';

    // v16.0 (2026-11-28, koşu 42): ağın susmasını ('networkidle') BEKLEME — geliştirme sunucusu canlı
    // yenileme için kalıcı bağlantı tutar, o koşul hiç sağlanmaz. Sayfanın yüklenmesini bekle.
    await page.goto(loginPath, { waitUntil: 'load', timeout: 20000 });
    await page.locator(userSel).first().fill(auth.username!);
    await page.locator(passSel).first().fill(auth.password!);
    await page.locator(submitSel).first().click();

    // Login sonrası: verilen URL desenini, yoksa giriş sayfasından ayrılmayı bekle. Zaman aşımı
    // burada yutulur; aşağıdaki "giriş sayfasında değil" denetimi asıl hükmü verir.
    let urlPattern: RegExp | null = null;
    if (auth.successUrlPattern) {
      // v15.8 (2026-05-28): User-input regex — invalid pattern throw'unu yakala.
      try {
        urlPattern = new RegExp(auth.successUrlPattern);
      } catch (e) {
        console.warn('successUrlPattern invalid regex, fallback to leaving the login page:', e);
      }
    }
    if (urlPattern) {
      await page.waitForURL(urlPattern, { timeout: 15000 });
    } else {
      await page
        .waitForURL((url) => !url.toString().includes(loginPath), { timeout: 15000 })
        .catch(() => { /* best-effort: the app may stay on the login path; the load-state wait below still guards */ });
    }
    await page.waitForLoadState('load', { timeout: 15000 });
  } else {
    // No auth — direkt / (anonim erişim varsayımı)
    await page.goto('/', { waitUntil: 'load', timeout: 20000 });
  }

  // Title gerçek bir değer içermeli
  await expect(page).toHaveTitle(/.+/);

  // Görünür içerik olmalı — beyaz ekran fail sinyali. Yazı ya da görünür görsel/tuval öğesi gelene
  // kadar bekler (istemci tarafında çizilen sayfalar yüklemeden sonra dolar).
  await expect(page.locator('body')).toBeVisible();
  await expect
    .poll(
      async () => {
        const text = (await page.locator('body').innerText()).trim();
        if (text.length > 0) return true;
        return (await page.locator('img:visible, canvas:visible, svg:visible, video:visible').count()) > 0;
      },
      { message: 'sayfada görünür içerik yok (boş ekran)', timeout: 15000 },
    )
    .toBe(true);

  // Auth flow sonrası login sayfasında DEĞİL olmalı (başarılı giriş garantisi)
  if (auth) {
    const currentUrl = page.url();
    const loginPathStr = auth.loginPath ?? '/login';
    expect(currentUrl).not.toContain(loginPathStr);
  }

  // Console error toleransı: 0 ideal; rapor için yazılır
  if (consoleErrors.length > 0) {
    console.log('Console errors detected:', consoleErrors.slice(0, 5));
  }

  // a11y (WP3, 2026-06-04): yüklenmiş (gerekiyorsa login sonrası) sayfayı axe ile
  // tara — ÇALIŞAN DOM'u WCAG kurallarıyla denetler (pozitif-check, FP-düşük).
  // @axe-core/playwright opsiyonel: 'string'-tipli specifier ile dynamic import →
  // TS modülü statik resolve etmez (paket yoksa compile kırılmaz) + runtime'da
  // görünür-skip. Yalnız critical + serious ihlaller fail eder (minor/moderate
  // gürültüsü rapor-only — FP-fırtınası önlenir). Faz 16 SOFT → projeyi kırmaz.
  interface AxeViolation { id: string; impact?: string }
  type AxeCtor = new (opts: { page: unknown }) => { analyze(): Promise<{ violations: AxeViolation[] }> };
  const axePkg: string = '@axe-core/playwright';
  let AxeBuilder: AxeCtor | null = null;
  try {
    const mod = await import(axePkg);
    AxeBuilder = (mod.AxeBuilder ?? mod.default?.AxeBuilder ?? null) as AxeCtor | null;
  } catch {
    console.log('[MyCL] @axe-core/playwright kurulu değil — a11y taraması atlandı (npm i -D @axe-core/playwright ile etkinleşir).');
  }
  if (AxeBuilder) {
    const results = await new AxeBuilder({ page }).analyze();
    const blocking = results.violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious',
    );
    if (blocking.length > 0) {
      console.log('a11y ihlalleri (critical/serious):', blocking.map((v) => v.id).join(', '));
    }
    expect(blocking, 'critical/serious a11y ihlali (WCAG)').toHaveLength(0);
  }
});
`;
}

/**
 * v15.7 (2026-05-28): Eski MyCL-generated scaffold tespiti (imza markeri
 * eklenmeden önce yazılmış dosyalar). 5 invariant + size cap; user-written
 * config'i yanlışlıkla refresh etmemek için çoklu match gerekli.
 *
 * Match kriterleri (config):
 *   - testDir: './tests'
 *   - chromium project (single)
 *   - baseURL: http://localhost:NNNN
 *   - retries: 0
 *   - reporter: 'list'
 *   - size < 800 char (kullanıcı-genişletilmiş config büyük olur)
 */
function isLegacyMyclConfig(content: string): boolean {
  if (content.length > 800) return false;
  const hasTestDir = /testDir:\s*['"]\.\/tests['"]/.test(content);
  const hasChromium = /name:\s*['"]chromium['"]/.test(content);
  const hasBaseUrl = /baseURL:\s*['"]http:\/\/localhost:\d+['"]/.test(content);
  const hasRetries0 = /retries:\s*0/.test(content);
  const hasListReporter = /reporter:\s*['"]list['"]/.test(content);
  return hasTestDir && hasChromium && hasBaseUrl && hasRetries0 && hasListReporter;
}

/**
 * v15.7 (2026-05-28): Eski MyCL smoke test tespiti.
 *
 * Match kriterleri:
 *   - @playwright/test import
 *   - page.goto('/')
 *   - toHaveTitle(/.+/)
 *   - size < 400 char
 */
/** Prompt 174 B: MyCL'in kendi imzalı iskele dosyası (MyCL yeniler ya da taşır; kullanıcının eski testi sayılmaz). */
export function isMyclScaffoldContent(content: string): boolean {
  return hasMyclMarker(content) || isLegacyMyclSmoke(content);
}

/**
 * SAF (prompt 176 B): içerik MyCL'in bugün yazdığı şablonun BİREBİR aynısı mı (smoke ya da içindeki girdilerle yeniden üretilen
 * Playwright ayarı). MyCL'in iskele yenilemesini ajan düzenlemesinden ayırır: imza satırını oynatmak yetmez, tek fark bile
 * dosyayı "MyCL yazdı" saymaz.
 */
export function isPristineMyclScaffold(content: string): boolean {
  if (content === renderSmokeSpec()) return true;
  const m = CONFIG_INPUTS_RE.exec(content.slice(0, 800));
  if (!m?.[1]) return false;
  try {
    const i = JSON.parse(m[1]) as Partial<ConfigInputs>;
    if (typeof i.port !== "number") return false;
    return content === renderPlaywrightConfig(i.port, i.dev ?? null, { passPort: i.passPort !== false });
  } catch {
    return false;
  }
}

function isLegacyMyclSmoke(content: string): boolean {
  if (content.length > 400) return false;
  return (
    /@playwright\/test/.test(content) &&
    /page\.goto\(['"]\/['"]\)/.test(content) &&
    /toHaveTitle\(\/\.\+\/\)/.test(content)
  );
}

/** E2E dosyalarının duracağı yer: klasör (proje köküne göre) + dosya eki. */
export interface E2eLayout {
  dir: string;
  suffix: string;
}

/** MyCL'in kendi ayar dosyası geçerliyken E2E yerleşimi. */
export const MYCL_E2E_LAYOUT: E2eLayout = { dir: MYCL_E2E_DIR, suffix: MYCL_E2E_SUFFIX };

/** Proje köküne göre E2E dosya yolu (ör. `mycl-e2e/bug-x.e2e.ts`). */
export function e2eSpecPath(layout: E2eLayout, base: string): string {
  return `${layout.dir}/${base}${layout.suffix}`;
}

function normalizeDir(dir: string): string {
  const d = dir.trim().replace(/^\.\//, "").replace(/\/+$/, "");
  return d === "" ? "." : d;
}

/**
 * SAF: ayar dosyası içeriğinden E2E yerleşimi.
 *  - dosya yok ya da eski sürüm MyCL imzalı (yenilenecek) → MyCL yerleşimi;
 *  - güncel MyCL imzalı → MyCL eki, klasör dosyadaki testDir (ajan değiştirdiyse ona uyulur);
 *  - imzasız (kullanıcı/ajan dosyası, DOKUNULMAZ) → onun testDir'i (yoksa "tests") + `.spec.ts`
 *    (Playwright'ın varsayılan deseni; eski davranış).
 */
export function layoutFromConfig(content: string | null): E2eLayout {
  if (content === null) return MYCL_E2E_LAYOUT;
  const m = content.match(/testDir\s*:\s*['"]([^'"]+)['"]/);
  const dir = m?.[1] ? normalizeDir(m[1]) : null;
  if (hasMyclMarker(content)) {
    if (isScaffoldOutdated(content)) return MYCL_E2E_LAYOUT;
    return { dir: dir ?? MYCL_E2E_DIR, suffix: MYCL_E2E_SUFFIX };
  }
  // İmzası silinmiş eski MyCL şablonu ya da `.e2e` deseni kuran kullanıcı dosyası: ek desene uymalı, yoksa
  // Playwright testMatch ile dosyayı eler ("No tests found").
  const testMatch = content.match(/testMatch\s*:\s*['"`]([^'"`]+)['"`]/)?.[1] ?? "";
  const suffix = /\.e2e\b/.test(testMatch) ? MYCL_E2E_SUFFIX : ".spec.ts";
  return { dir: dir ?? "tests", suffix };
}

/** Projedeki ayar dosyasına göre E2E yerleşimi (Faz 16 iskelesinden SONRA çağrılmalı). */
export async function resolveE2eLayout(projectRoot: string): Promise<E2eLayout> {
  return layoutFromConfig(await readPlaywrightConfig(projectRoot));
}

/**
 * Prompt 275: projede şu an duran E2E testleri (proje köküne göreli, sıralı). Faz 3'te, istek kod yazılmadan çağrılır: hepsi bu
 * istekten önce var olan testtir. E2E testleri ürün kodunu içe aktarmadığı için bağımlılık grafiği onları bulmaz (deneme 295:
 * eski E2E testleri eski test listesinde yoktu, Faz 8 güncellemedi). MyCL'in imzalı iskele içeriği eski test değildir. Klasör
 * yoksa boş; başka okuma hatası fırlatılır (çağıran görünür yazar).
 */
export async function listOldE2eTests(projectRoot: string): Promise<string[]> {
  const layout = await resolveE2eLayout(projectRoot);
  const names = await readdir(join(projectRoot, layout.dir), { recursive: true }).catch((e: NodeJS.ErrnoException) => {
    if (e?.code === "ENOENT") return [] as string[];
    throw e;
  });
  const out: string[] = [];
  for (const n of names) {
    const rel = `${layout.dir}/${String(n).split("\\").join("/")}`;
    if (!rel.endsWith(layout.suffix) || rel.includes("node_modules/")) continue;
    const text = await readFile(join(projectRoot, rel), "utf-8");
    if (!isMyclScaffoldContent(text)) out.push(rel);
  }
  return out.sort();
}

/** Doğrulama ajanının ürettiği E2E dosyalarının ilk satırı (verify-feature.ts sistem prompt'u). */
export const MYCL_GENERATED_E2E_MARK = "// MyCL generated E2E";

/**
 * SAF (prompt 287): MyCL'in imzalı gerçek uygulama doğrulama testinin yazıldığı isteğin iter-spec etiketi. Ad `bug-<istek damgası>`
 * ile başlar (`verifySpecSlug`), ilk satır MyCL imzasıdır; değilse null.
 */
export function verifySpecLabel(rel: string, content: string): string | null {
  const m = /^bug-(\d{12,})(?:[-.])/.exec(rel.split(/[\\/]/).pop() ?? "");
  if (!m || !content.replace(/^﻿/, "").trimStart().startsWith(MYCL_GENERATED_E2E_MARK)) return null;
  return formatIterationTs(Number(m[1]));
}

/**
 * Eski düzenden taşıma (2026-11-28, koşu 42). Eskiden MyCL E2E dosyalarını `tests/` altına `.spec.ts`
 * adıyla yazardı; orası projenin birim testleriyle ortak. YALNIZ MyCL imzalı dosyalara dokunulur:
 *  - scaffold imzalı (ya da imza öncesi sürümün kalıbına uyan) `tests/smoke.spec.ts` → silinir (yerine yeni
 *    klasöre güncel şablon yazılır);
 *  - doğrulama ajanının ürettiği testler (ilk satır `// MyCL generated E2E`) → yeni klasöre yeni ekle
 *    taşınır (göreli importlar aynı derinlikte kalır); hedef zaten varsa yeni düzendeki kazanır, eski silinir.
 * İmzasız dosyalara dokunulmaz. Yalnız `tests/` klasörünün kendisi taranır (MyCL yalnız oraya yazardı).
 * Dönüş: yapılan işlerin kısa listesi (log + kullanıcı mesajı).
 */
async function migrateLegacyMyclE2e(projectRoot: string, layout: E2eLayout): Promise<string[]> {
  if (layout.dir === "tests") return [];
  const legacyDir = join(projectRoot, "tests");
  let entries: Array<{ name: string; isFile: boolean }>;
  try {
    entries = (await readdir(legacyDir, { withFileTypes: true })).map((e) => ({ name: e.name, isFile: e.isFile() }));
  } catch {
    return [];
  }
  const done: string[] = [];
  for (const e of entries) {
    if (!e.isFile || !e.name.endsWith(".spec.ts")) continue;
    const src = join(legacyDir, e.name);
    let content: string;
    try {
      content = await readFile(src, "utf-8");
    } catch {
      continue;
    }
    // İmzasız eski MyCL smoke'u (imza öncesi sürüm, isLegacyMyclSmoke) eski kod zaten MyCL'in sayıp üzerine
    // yazıyordu; aynı güvenle silinir — yoksa birim test koşucusu onu toplamaya devam ederdi.
    if (e.name === "smoke.spec.ts" && (hasMyclMarker(content) || isLegacyMyclSmoke(content))) {
      await unlink(src);
      done.push(`tests/${e.name} silindi`);
      continue;
    }
    if (content.replace(/^﻿/, "").trimStart().startsWith(MYCL_GENERATED_E2E_MARK)) {
      const targetRel = e2eSpecPath(layout, e.name.slice(0, -".spec.ts".length));
      const target = join(projectRoot, targetRel);
      if (await pathExists(target)) {
        await unlink(src);
        done.push(`tests/${e.name} silindi (${targetRel} zaten var)`);
      } else {
        await mkdir(join(projectRoot, layout.dir), { recursive: true });
        await rename(src, target);
        done.push(`tests/${e.name} → ${targetRel}`);
      }
    }
  }
  return done;
}

/** MyCL yerleşimi dışında kalan (artık Faz 16'da koşmayan) imzasız Playwright testlerinin klasörleri. */
async function foreignPlaywrightDirs(projectRoot: string, layout: E2eLayout): Promise<string[]> {
  const out: string[] = [];
  for (const d of ["tests", "e2e", "playwright"]) {
    if (d === layout.dir) continue;
    if (await scanForTests(join(projectRoot, d), 2, { reads: MAX_FILE_READS })) out.push(`${d}/`);
  }
  return out;
}

/**
 * Faz 16 iskelesi: ayar dosyası + smoke testi. Idempotent: yapılacak iş yoksa `already` döner, dokunmaz.
 *
 * Kurallar:
 *  - İmzasız ayar dosyası (kullanıcı/ajan) KORUNUR; smoke onun testDir'ine `.spec.ts` adıyla yazılır
 *    (orada Playwright testi yoksa).
 *  - MyCL ayar dosyası `mycl-e2e/*.e2e.ts`'e bakar; smoke orada HER ZAMAN bulunur.
 *  - İmzalı dosya YALNIZ imzadaki sürüm eskiyse yenilenir (bkz. isScaffoldOutdated).
 *  - MyCL ayar dosyası geçerliyse eski düzendeki (`tests/`) imzalı dosyalar taşınır/silinir.
 *
 * Dev server `defaultPort`'ta çalışıyorsa smoke pass; çalışmıyorsa anlamlı fail.
 */
export async function ensurePlaywrightScaffold(
  projectRoot: string,
  defaultPort: number,
  devCommand?: string | null,
): Promise<ScaffoldResult> {
  const check = await checkPlaywrightScaffold(projectRoot);
  const configPath = join(projectRoot, "playwright.config.ts");
  const existingConfigPath = check.configPath ? join(projectRoot, check.configPath) : configPath;

  let existingConfig: string | null = null;
  let configUnreadable = false;
  if (check.hasConfig) {
    try {
      existingConfig = await readFile(existingConfigPath, "utf-8");
    } catch {
      configUnreadable = true; // okunamayan dosyaya dokunma (eski davranış)
    }
  }

  let configIsStale = false;
  let specIsStale = false;
  let legacyRefresh = false;
  const resolved = devCommand ? await resolvePackageScript(projectRoot, devCommand) : null;
  const script = devCommand ? (resolved?.script ?? devCommand) : null;
  const inputs: ConfigInputs = {
    port: defaultPort,
    dev: devCommand ?? null,
    passPort: shouldPassPortEnv(script, resolved?.scripts ?? {}),
  };
  if (existingConfig !== null) {
    if (hasMyclMarker(existingConfig)) {
      configIsStale = isScaffoldOutdated(existingConfig) || configInputsChanged(existingConfig, inputs);
    } else if (isLegacyMyclConfig(existingConfig)) {
      configIsStale = true;
      legacyRefresh = true;
      log.info("playwright-setup", "legacy config detected — will refresh", { path: existingConfigPath });
    }
  }

  const writeConfig = !check.hasConfig || configIsStale;
  let finalConfig = existingConfig;
  if (writeConfig) {
    finalConfig = renderPlaywrightConfig(defaultPort, devCommand, { passPort: inputs.passPort });
  }
  const layout: E2eLayout = configUnreadable
    ? { dir: "tests", suffix: ".spec.ts" }
    : layoutFromConfig(finalConfig);
  const myclOwned = finalConfig !== null && hasMyclMarker(finalConfig);
  const specRel = e2eSpecPath(layout, "smoke");
  const specPath = join(projectRoot, specRel);

  const specExists = await pathExists(specPath);
  if (specExists) {
    try {
      const existing = await readFile(specPath, "utf-8");
      if (hasMyclMarker(existing)) {
        specIsStale = isScaffoldOutdated(existing);
      } else if (isLegacyMyclSmoke(existing)) {
        specIsStale = true;
        legacyRefresh = true;
        log.info("playwright-setup", "legacy smoke detected — will refresh", { path: specPath });
      }
    } catch {
      specIsStale = false;
    }
  }
  // MyCL klasörü MyCL'indir → smoke her zaman orada olur. İmzasız ayar dosyasında eski kural: o testDir'de
  // çalışabilir bir Playwright testi yoksa smoke yazılır (genel hasTests Vitest dosyalarını da görebilir).
  const hasTestInDir = myclOwned
    ? false
    : await scanForTests(join(projectRoot, layout.dir), 2, { reads: MAX_FILE_READS });
  const writeSpec = specIsStale || (!specExists && (myclOwned || !hasTestInDir));

  let migrated: string[] = [];
  try {
    if (writeConfig && finalConfig !== null) {
      await writeFile(configPath, finalConfig, "utf-8");
      log.info("playwright-setup", "wrote playwright.config.ts", { configPath, refresh: configIsStale });
    }
    if (writeSpec) {
      await mkdir(join(projectRoot, layout.dir), { recursive: true });
      await writeFile(specPath, renderSmokeSpec(), "utf-8");
      log.info("playwright-setup", `wrote ${specRel}`, { specPath, refresh: specIsStale });
    }
    if (myclOwned) {
      migrated = await migrateLegacyMyclE2e(projectRoot, layout);
      if (migrated.length > 0) log.info("playwright-setup", "migrated legacy MyCL e2e files", { migrated });
    }
  } catch (err) {
    const e = err as { message?: string };
    log.warn("playwright-setup", "scaffold write failed", err);
    return {
      ok: false,
      action: "failed",
      message: "Playwright test dosyaları oluşturulamadı.",
      error: String(e.message ?? err).slice(0, 400),
    };
  }

  if (!writeConfig && !writeSpec && migrated.length === 0) {
    return { ok: true, action: "already", message: "Playwright scaffold zaten mevcut." };
  }
  const upgraded = legacyRefresh || configIsStale || specIsStale || migrated.length > 0;
  let message = upgraded
    ? "Playwright test dosyaları güncellendi (yeni sürüme yükseltildi)."
    : "Playwright test kurulumu otomatik yapıldı (ayar dosyası + örnek test).";
  if (migrated.length > 0) message += ` Eski düzenden taşındı: ${migrated.join("; ")}.`;
  // Görünür not (sessiz davranış değişikliği yok): MyCL ayar dosyası yalnız kendi klasörüne baktığından
  // başka klasörlerdeki imzasız Playwright testleri Faz 16'da koşmaz. Yalnız bir şey yazıldığında söylenir.
  if (myclOwned && (writeConfig || migrated.length > 0)) {
    const foreign = await foreignPlaywrightDirs(projectRoot, layout);
    if (foreign.length > 0) {
      message += ` Not: ${foreign.join(", ")} altındaki Playwright testleri Faz 16'da koşmaz — MyCL ayar dosyası yalnız \`${layout.dir}/*${layout.suffix}\` dosyalarını koşar; koşmaları için o klasöre o adla taşıyın.`;
    }
  }
  return { ok: true, action: "scaffolded", message };
}

// ---------------------------------------------------------------------------
// Auth template (v15.8, 2026-05-28)
//
// Smoke test login flow için credentials okur. Bu helper `<project>/.mycl/
// auth.json` template'i yazar (placeholder values). Kullanıcı dosyayı düzenler
// → smoke test loginPath'e gider, formu doldurur, devam eder.
//
// Güvenlik: dosya chmod 0600 yazılır. `.mycl/.gitignore`'a otomatik ekleme
// `ensureMyclGitignore` ile yapılır (auth.json secret'leri leak etmesin).
// ---------------------------------------------------------------------------

export type AuthTemplateAction = "written" | "exists" | "failed";

export interface AuthTemplateResult {
  ok: boolean;
  action: AuthTemplateAction;
  message: string;
  error?: string;
}

function renderAuthTemplate(): string {
  return `{
  "_comment": "MyCL Studio auth.json — Phase 16 smoke test login flow için credentials. Bu dosya .gitignore'da olmalı. chmod 0600.",
  "_marker": "MyCL auth template v15.8 — placeholders are detected; replace them with real values to enable login.",
  "username": "<EMAIL_OR_USERNAME>",
  "password": "<PASSWORD>",
  "loginPath": "/login",
  "usernameSelector": "input[type=email], input[name=email], input[id=email], input[name=username], input[id=username]",
  "passwordSelector": "input[type=password]",
  "submitSelector": "button[type=submit], button:has-text(\\"Giriş\\"), button:has-text(\\"Login\\")",
  "successUrlPattern": ""
}
`;
}

/**
 * `.mycl/auth.json` template yaz (yoksa). chmod 0600. .gitignore guard.
 */
export async function ensureAuthTemplate(
  projectRoot: string,
): Promise<AuthTemplateResult> {
  const myclDir = join(projectRoot, ".mycl");
  const authPath = join(myclDir, "auth.json");
  try {
    await mkdir(myclDir, { recursive: true });
    // v15.8 (2026-05-28): .gitignore koruması HER ÇAĞRIDA çalıştırılır
    // (QC bulgusu: manuel auth.json yazılırsa gitignore'a eklenmiyordu →
    // secret leak riski). Idempotent — dup entry eklemez.
    await ensureMyclGitignore(projectRoot).catch((err: unknown) =>
      log.warn("playwright-setup", "gitignore write failed (non-fatal)", err),
    );
    if (await pathExists(authPath)) {
      return {
        ok: true,
        action: "exists",
        message: ".mycl/auth.json mevcut.",
      };
    }
    // v15.8 (2026-05-28): Cross-platform chmod — Windows'ta `mode` field
    // no-op olduğu için writeFile sonrası `chmod` ile explicit set ederiz.
    // Windows'ta yine no-op olur (NTFS POSIX permission tanımıyor) ama bu
    // platforma özgü; auth.json kullanıcı dizinde + .gitignore ile korunur.
    const writeOpts: Parameters<typeof writeFile>[2] =
      process.platform === "win32"
        ? { encoding: "utf-8" }
        : { encoding: "utf-8", mode: 0o600 };
    await writeFile(authPath, renderAuthTemplate(), writeOpts);
    if (process.platform !== "win32") {
      // Mac/Linux'ta umask write'ı bozabilir; explicit chmod ile garanti et.
      try {
        const fs = await import("node:fs/promises");
        await fs.chmod(authPath, 0o600);
      } catch (err) {
        log.warn("playwright-setup", "chmod 0600 failed (non-fatal)", err);
      }
    }
    log.info("playwright-setup", "wrote .mycl/auth.json template", {
      authPath,
      platform: process.platform,
    });
    return {
      ok: true,
      action: "written",
      message:
        process.platform === "win32"
          ? "🔐 `.mycl/auth.json` oluşturuldu — login varsa username/password alanlarını gerçek değerlerle güncelleyin, sonra Phase 16'yı tekrar çalıştırın. (Windows: dosya izinleri korunamıyor; secret'i public repo'ya commit etmeyin.)"
          : "🔐 `.mycl/auth.json` oluşturuldu — login varsa username/password alanlarını gerçek değerlerle güncelleyin, sonra Phase 16'yı tekrar çalıştırın.",
    };
  } catch (err) {
    const e = err as { message?: string };
    log.warn("playwright-setup", "auth template write failed", err);
    return {
      ok: false,
      action: "failed",
      message: ".mycl/auth.json yazılamadı.",
      error: String(e.message ?? err).slice(0, 400),
    };
  }
}

/**
 * `.mycl/.gitignore` dosyası — auth.json + state backup'lar secret leak'ini
 * engelle. Idempotent — mevcut dosyaya append eder, dup kontrol yapar.
 */
async function ensureMyclGitignore(projectRoot: string): Promise<void> {
  const myclDir = join(projectRoot, ".mycl");
  const gitignorePath = join(myclDir, ".gitignore");
  const required = ["auth.json", "state.json.backup.*", "*.tmp"];
  let existing = "";
  try {
    existing = await readFile(gitignorePath, "utf-8");
  } catch {
    /* dosya yok — sıfırdan yazılır */
  }
  const lines = new Set(
    existing.split("\n").map((l) => l.trim()).filter(Boolean),
  );
  let changed = false;
  for (const entry of required) {
    if (!lines.has(entry)) {
      lines.add(entry);
      changed = true;
    }
  }
  if (!changed) return;
  const header =
    "# MyCL Studio — auto-managed gitignore. Don't commit secrets (auth.json).\n";
  const content = header + Array.from(lines).join("\n") + "\n";
  await writeFile(gitignorePath, content, "utf-8");
  log.info("playwright-setup", "wrote .mycl/.gitignore", { gitignorePath });
}

// ---------------------------------------------------------------------------
// Faz 16 doğrulama değerlendirmesi (v15.8, 2026-05-30)
//
// "Dürüst raporlama" için: Faz 16 (E2E) geçince MyCL'in ne doğruladığını
// dürüstçe söyleyebilmek lazım. İki sinyal:
//   - smokeKind: çalışan Playwright testi MyCL'in yer tutucu duman testi mi
//     yoksa kullanıcının gerçek testi mi.
//   - authStatus: .mycl/auth.json gerçek mi, yer tutucu mu, yok mu (giriş
//     gerçekten yapıldı mı sinyali).
//
// ÖNEMLİ: test framework'ü dosya adından DEĞİL içerikten ayırt edilir
// (`@playwright/test` imzası). Vitest `.test.js` dosyaları yanlışlıkla
// "gerçek e2e testi" sayılmaz (eski memory kuralı).
// ---------------------------------------------------------------------------
// (MYCL_MARKER_PREFIX yukarıda MYCL_SCAFFOLD_MARKER ile birlikte tanımlı.)

export type SmokeKind = "placeholder" | "real" | "none";
export type AuthStatus = "configured" | "placeholder" | "none";

export interface Phase16Verification {
  smokeKind: SmokeKind;
  authStatus: AuthStatus;
}

/** Test dizinlerini (+ istenirse root shallow) tara, test dosyası yollarını topla. */
async function collectTestFiles(
  projectRoot: string,
  dirs: readonly string[] = TEST_DIRS,
  includeRoot = true,
): Promise<string[]> {
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = async (dir: string, depth: number): Promise<void> => {
    if (depth > 2 || out.length > 50) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith(".") || e.name === "node_modules") continue;
      const full = join(dir, e.name);
      if (e.isDirectory()) await visit(full, depth + 1);
      else if (TEST_FILE_RE.test(e.name) && !seen.has(full)) {
        seen.add(full);
        out.push(full);
      }
    }
  };
  for (const d of dirs) await visit(join(projectRoot, d), 0);
  if (!includeRoot) return out;
  try {
    const entries = await readdir(projectRoot, { withFileTypes: true });
    for (const e of entries) {
      if (e.isFile() && TEST_FILE_RE.test(e.name)) {
        const full = join(projectRoot, e.name);
        if (!seen.has(full)) {
          seen.add(full);
          out.push(full);
        }
      }
    }
  } catch {
    /* ignore */
  }
  return out;
}

async function assessSmokeKind(projectRoot: string): Promise<SmokeKind> {
  // MyCL ayar dosyası geçerliyse Faz 16 YALNIZ MyCL klasörünü koşar (2026-11-28) → yalnız orayı say;
  // başka klasördeki koşmayan bir Playwright testi "gerçek test koştu" diye raporlanmasın (dürüst not).
  const cfg = await readPlaywrightConfig(projectRoot);
  const files =
    cfg !== null && hasMyclMarker(cfg)
      ? await collectTestFiles(projectRoot, [layoutFromConfig(cfg).dir], false)
      : await collectTestFiles(projectRoot);
  let anyPlaywright = false;
  let anyReal = false;
  for (const f of files) {
    let content: string;
    try {
      content = await readFile(f, "utf-8");
    } catch {
      continue;
    }
    // Sadece gerçek Playwright testleri sayılır (içerik imzası — Vitest hariç).
    if (!/@playwright\/test/.test(content)) continue;
    anyPlaywright = true;
    if (!hasMyclMarker(content)) anyReal = true;
  }
  if (!anyPlaywright) return "none";
  // Kullanıcının gerçek (MyCL imzası olmayan) Playwright testi varsa "real".
  // Yalnızca MyCL yer tutucu(lar) varsa "placeholder".
  return anyReal ? "real" : "placeholder";
}

async function assessAuthStatus(projectRoot: string): Promise<AuthStatus> {
  const authPath = join(projectRoot, ".mycl", "auth.json");
  try {
    const raw = await readFile(authPath, "utf-8");
    const cfg = JSON.parse(raw) as { username?: string; password?: string };
    const u = cfg.username ?? "";
    const p = cfg.password ?? "";
    const isPlaceholder = (v: string) =>
      v.trim() === "" || v.startsWith("<") || v === "PLACEHOLDER";
    return isPlaceholder(u) || isPlaceholder(p) ? "placeholder" : "configured";
  } catch {
    return "none";
  }
}

/**
 * Faz 16 (E2E) geçtikten sonra "gerçekte ne doğrulandı" değerlendirmesi.
 * Sıfır mutation; sadece okur. Fail-safe (hata → temkinli "real"/"none").
 */
export async function assessPhase16Verification(
  projectRoot: string,
): Promise<Phase16Verification> {
  const [smokeKind, authStatus] = await Promise.all([
    assessSmokeKind(projectRoot),
    assessAuthStatus(projectRoot),
  ]);
  return { smokeKind, authStatus };
}

/**
 * SAF: Playwright ayar dosyası dev sunucusunu KENDİSİ yönetiyor mu (`webServer` bloğu)?
 *
 * NEDEN (2026-09-19, canlı kanıt: cüzdan projesi): Faz 16 hazırlığı sunucuyu hiç kendisi başlatmıyor;
 * tek güvencesi ayar dosyasına `webServer` koymak. Ama dosya MyCL imzası taşımıyorsa — ki kod yazan
 * ajan kendi ayar dosyasını yazdığında böyle olur — "kullanıcının dosyası" sayılıp ona dokunulmuyor.
 * Sonuç: sunucu yok, E2E her seferinde `ERR_CONNECTION_REFUSED` ile düşüyor ve kanıt taşıyan faz
 * olduğu için akış orada takılıyor. Uygulamada hiçbir sorun yokken.
 *
 * Bu fonksiyon yalnız "dosya sunucuyu yönetiyor mu" sorusunu cevaplar. Yönetiyorsa MyCL KARIŞMAZ
 * (aynı porta iki süreç çakışır); yönetmiyorsa sunucuyu MyCL garanti eder. Dosyaya dokunulmaz.
 */
export function configManagesServer(configContent: string): boolean {
  return configContent.includes("webServer:") || configContent.includes("webServer :");
}

/** Projedeki Playwright ayar dosyasının içeriği; yoksa ya da okunamazsa null. */
export async function readPlaywrightConfig(projectRoot: string): Promise<string | null> {
  for (const candidate of CONFIG_CANDIDATES) {
    try {
      return await readFile(join(projectRoot, candidate), "utf-8");
    } catch {
      /* sıradaki aday */
    }
  }
  return null;
}
