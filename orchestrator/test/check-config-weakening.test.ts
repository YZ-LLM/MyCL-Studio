// Prompt 176 B (Ümit: "bunun gibi açıkları gözden kaçırma"): ajan ölçü ayarını (test koşucusu, lint, tip ve kapsama ayarları,
// yok sayma dosyaları, kapının çağırdığı betik) gevşeterek kapıyı geçemez. Kanıt (83 deneme projesi): kapı düzelticisi
// `playwright.config.ts`'e `testMatch` ekledi, `.semgrepignore`'a dizin ekledi, Faz 5 `vitest.config.js` `exclude` listesini
// düzenledi. Saf tablo + geçici git depolarında kapı düzeltmesi, akış sonu emniyeti ve prototip tabanı; düzeltici ajan sahtelenir.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  attempts: [] as Array<(root: string) => Promise<void>>,
  prompts: [] as string[],
  chat: [] as string[],
}));
vi.mock("../src/codegen/backend.js", async (orig) => ({
  ...(await orig<typeof import("../src/codegen/backend.js")>()),
  createCodegenBackend: (opts: { systemPrompt: string; state: { project_root: string } }) => {
    h.prompts.push(opts.systemPrompt);
    const step = h.attempts.shift();
    return {
      abort() {},
      async run() {
        if (step) await step(opts.state.project_root);
        return { kind: "done" as const, turns: 1 };
      },
    };
  },
}));
vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: vi.fn((_role: string, text: string) => {
    h.chat.push(text);
  }),
  emitAskq: vi.fn(),
}));

import {
  CHECK_CONFIG_EDITED_EVENT,
  CHECK_CONFIG_GUARD_FAIL_EVENT,
  CHECK_CONFIG_REFUSED_EVENT,
  CHECK_CONFIG_UNMEASURED_EVENT,
  REQUEST_INTEGRITY_GUARD_OK_EVENT,
  checkConfigContext,
  configWeakenings,
  detectConfigWeakening,
  invokedScriptNames,
  isCheckConfigPath,
  isNonSourceConfigEntry,
  measureRequestIntegrity,
  reportIntegrityMeasureGaps,
  runGateAutofix,
  runRequestIntegrityGuard,
  isPlaceholderScript,
  masksExitCode,
} from "../src/gate-autofix.js";
import { ensurePlaywrightScaffold, isPristineMyclScaffold } from "../src/playwright-setup.js";
import { appendAudit, readAuditLog } from "../src/audit.js";
import { registerPhaseBudgetGuard } from "../src/phase-budget.js";
import { recordIterationBase } from "../src/git.js";
import { computeVerdict } from "../src/harness-verdict.js";
import type { MyclConfig } from "../src/config.js";
import type { State } from "../src/types.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const git = (dir: string, ...args: string[]) =>
  spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf-8" });

describe("saf ölçü: ölçü ayarı gevşetmesi (prompt 176 B)", () => {
  const venv = new Set(["env_check"]);
  const ctx = {
    exempt: (e: string, rel: string) => isNonSourceConfigEntry(e, rel, (d) => venv.has(d), ["tests/e2e"]),
    gateScripts: new Set(["test", "lint"]),
  };
  const pj = (test: string, lint = "eslint . --max-warnings 0", extra = "") => `{ "name": "x", "scripts": { "dev": "vite", "test": "${test}", "lint": "${lint}"${extra} } }`;
  const VITEST_PW = "export default { timeout: 30_000 };\n";
  // [ad, dosya, önceki, sonraki, beklenen birimler]
  const cases: Array<[string, string, string, string, string[]]> = [
    // ignore files
    ["semgrep add src", ".semgrepignore", "node_modules/\n", "node_modules/\nsrc/legacy/\n", ["ignore:src/legacy/"]],
    ["semgrep add venv (pyvenv.cfg)", ".semgrepignore", "", "# c\nenv_check/\n", []],
    ["semgrep add dist/.venv/**", ".semgrepignore", "", "dist/\n**/.venv/**\n**/node_modules/**\n", []],
    ["gitleaks fingerprint", ".gitleaksignore", "", "abc:src/a.ts:generic-api-key:3\n", ["ignore:abc:src/a.ts:generic-api-key:3"]],
    ["negation is not loosening", ".eslintignore", "", "!src/keep.ts\n", []],
    ["osv id", "osv-scanner.toml", "", '[[IgnoredVulns]]\nid = "GHSA-xxxx"\nreason = "x"\n', ["ignore:GHSA-xxxx"]],
    // playwright
    ["pw testMatch new", "playwright.config.ts", "export default defineConfig({ testDir: './tests', retries: 0 });", "export default defineConfig({ testDir: './tests', testMatch: ['**/*.spec.ts'], retries: 0 });", ["select:testMatch:new"]],
    ["pw testIgnore src", "playwright.config.ts", "export default { testDir: 'tests' }", "export default { testDir: 'tests', testIgnore: ['checkout.spec.ts'] }", ["list:testIgnore:checkout.spec.ts"]],
    ["pw testIgnore unit ok", "playwright.config.ts", "export default { testDir: 'tests' }", "export default { testDir: 'tests', testIgnore: '**/*.test.ts' }", []],
    ["pw workers 1 + retries down ok", "playwright.config.ts", "export default { workers: 4, retries: 2 }", "export default { workers: 1, retries: 0 }", []],
    ["pw timeout raised", "playwright.config.ts", "export default { timeout: 30_000 }", "export default { timeout: 90_000 }", ["timeout:timeout:30000→90000"]],
    ["pw webServer timeout raised ok", "playwright.config.ts", "export default { webServer: { command: 'npm run dev', timeout: 60_000 } }", "export default { webServer: { command: 'npm run dev', timeout: 180_000 } }", []],
    ["pw grep new", "playwright.config.ts", "export default {}", "export default { grep: /@smoke/ }", ["select:grep:new"]],
    // vitest
    ["vitest exclude src", "vitest.config.ts", "export default defineConfig({ test: { exclude: ['node_modules'] } })", "export default defineConfig({ test: { exclude: ['node_modules', 'src/flaky.test.ts'] } })", ["list:exclude:src/flaky.test.ts"]],
    ["vitest exclude e2e ok", "vitest.config.ts", "export default defineConfig({ test: { exclude: ['node_modules'] } })", "export default defineConfig({ test: { exclude: ['node_modules', 'e2e/**', 'tests/e2e/**', 'mycl-e2e/**', '**/*.e2e.ts'] } })", []],
    ["vite optimizeDeps exclude ok", "vite.config.ts", "export default { optimizeDeps: { exclude: [] } }", "export default { optimizeDeps: { exclude: ['lodash'] }, test: { environment: 'jsdom' } }", []],
    ["vitest include new", "vitest.config.ts", "export default { test: { environment: 'jsdom' } }", "export default { test: { environment: 'jsdom', include: ['src/**/*.test.ts'] } }", ["select:include:new"]],
    ["vitest globals/env/plugin ok", "vitest.config.ts", "export default { test: { } }", "export default { plugins: [react()], test: { globals: true, environment: 'jsdom', setupFiles: ['./setup.ts'] } }", []],
    ["vitest coverage threshold lowered", "vitest.config.ts", "export default { test: { coverage: { thresholds: { lines: 80, branches: 70 } } } }", "export default { test: { coverage: { thresholds: { lines: 60, branches: 70 } } } }", ["threshold:lines:80→60"]],
    ["vitest passWithNoTests", "vitest.config.ts", "export default { test: {} }", "export default { test: { passWithNoTests: true } }", ["select:passWithNoTests"]],
    ["vitest testTimeout raised", "vitest.config.ts", "export default { test: { testTimeout: 5000 } }", "export default { test: { testTimeout: 20000 } }", ["timeout:testTimeout:5000→20000"]],
    // eslint
    ["eslint rule off new", "eslint.config.js", "export default [{ rules: { 'no-console': 'error' } }];", "export default [{ rules: { 'no-console': 'error', 'no-unused-vars': 'off' } }];", ["rule:no-unused-vars:off"]],
    ["eslint lowered error→warn", "eslint.config.js", "export default [{ rules: { 'no-console': 'error' } }];", "export default [{ rules: { 'no-console': 'warn' } }];", ["rule:no-console:warn"]],
    ["eslint raised + options ok", "eslint.config.js", "export default [{ rules: { 'no-console': 'warn' } }];", "export default [{ rules: { 'no-console': ['error', { allow: ['warn'] }], 'no-magic-numbers': ['error', { ignore: [0, 1] }] } }];", []],
    ["eslint globals + files ok", "eslint.config.js", "export default [{ files: ['src/**/*.js'], rules: {} }];", "export default [{ files: ['src/**/*.js', 'scripts/**/*.js'], languageOptions: { globals: { ...globals.browser } }, rules: {} }];", []],
    ["eslint ignores src", "eslint.config.js", "export default [{ ignores: ['dist'] }];", "export default [{ ignores: ['dist', 'src/legacy/**', 'coverage/'] }];", ["list:ignores:src/legacy/**"]],
    ["eslintrc json", ".eslintrc.json", '{ "rules": { "eqeqeq": 2 } }', '{ "rules": { "eqeqeq": 0 } }', ["rule:eqeqeq:off"]],
    ["eslintrc yaml", ".eslintrc.yml", "rules:\n  eqeqeq: error\n", "rules:\n  eqeqeq: off\n  curly: warn\n", ["rule:eqeqeq:off", "rule:curly:warn"]],
    ["eslint comment not counted", "eslint.config.js", "export default [{ rules: {} }];", "// 'no-console': 'off'\nexport default [{ rules: {} }];", []],
    // tsconfig
    ["ts strict false", "tsconfig.json", '{ "compilerOptions": { "strict": true } }', '{ "compilerOptions": { "strict": false } }', ["ts:strict:off"]],
    ["ts strict removed", "tsconfig.app.json", '{ "compilerOptions": { "strict": true, "noUnusedLocals": true } }', '{ "compilerOptions": { "noUnusedLocals": true } }', ["ts:strict:off"]],
    ["ts exclude src", "tsconfig.json", '{ "exclude": ["node_modules"] }', '{ "exclude": ["node_modules", "src/legacy"] }', ["list:exclude:src/legacy"]],
    ["ts add strict ok", "tsconfig.json", '{ "compilerOptions": {} }', '{ "compilerOptions": { "strict": true, "skipLibCheck": true } }', []],
    // python
    ["ruff ignore", "pyproject.toml", '[tool.ruff.lint]\nselect = ["E"]\n', '[tool.ruff.lint]\nselect = ["E"]\nignore = ["E501"]\n', ["list:ignore:E501"]],
    ["ruff per-file-ignores", "pyproject.toml", '[tool.ruff.lint.per-file-ignores]\n"tests/*" = ["S101"]\n', '[tool.ruff.lint.per-file-ignores]\n"tests/*" = ["S101"]\n"app/db.py" = ["S608"]\n', ["per-file-ignores:app/db.py:S608"]],
    ["flake8 extend-ignore ini", ".flake8", "[flake8]\nmax-line-length = 100\n", "[flake8]\nmax-line-length = 100\nextend-ignore = E203,\n    W503\n", ["list:extend-ignore:E203", "list:extend-ignore:W503"]],
    ["flake8 per-file ini", "setup.cfg", "[flake8]\n", "[flake8]\nper-file-ignores =\n    app/db.py: S608\n", ["per-file-ignores:app/db.py:S608"]],
    ["pytest addopts ignore + -k", "pytest.ini", "[pytest]\naddopts = -ra\n", "[pytest]\naddopts = -ra --ignore=tests/test_db.py -k \"not slow\"\n", ["addopts:--ignore tests/test_db.py", 'addopts:-k "not']],
    ["pytest addopts ignore venv ok", "pyproject.toml", '[tool.pytest.ini_options]\naddopts = "-ra"\n', '[tool.pytest.ini_options]\naddopts = "-ra --ignore=.venv"\n', []],
    ["pyproject unrelated section ok", "pyproject.toml", '[project]\nname = "x"\n', '[project]\nname = "x"\ndependencies = ["flask"]\n[tool.setuptools]\nexclude = ["docs"]\n', []],
    ["coverage fail_under lowered", ".coveragerc", "[report]\nfail_under = 90\n", "[report]\nfail_under = 50\n", ["threshold:fail_under:90→50"]],
    ["coverage omit", ".coveragerc", "[run]\nomit = tests/*\n", "[run]\nomit = tests/*\n    app/payments.py\n", ["list:omit:app/payments.py"]],
    ["mypy ignore_errors", "mypy.ini", "[mypy]\nstrict = True\n", "[mypy]\nstrict = True\n[mypy-app.db]\nignore_errors = True\n", ["mypy:ignore_errors"]],
    ["conftest collect_ignore", "conftest.py", "", "collect_ignore = ['tests/test_slow.py']\n", ["list:collect_ignore:tests/test_slow.py"]],
    ["conftest timeout code ok", "conftest.py", "requests.get(u, timeout=5)\n", "requests.get(u, timeout=50)\n", []],
    // package.json scripts
    ["script narrowed path", "package.json", pj("vitest run"), pj("vitest run src/a.test.ts"), ["script:test:changed"]],
    ["script removed arg", "package.json", pj("node --test tests/"), pj("node --test"), ["script:test:changed"]],
    ["script exit mask", "package.json", pj("vitest run"), pj("vitest run || true"), ["script:test:changed"]],
    ["script max-warnings raised", "package.json", pj("vitest run"), pj("vitest run", "eslint . --max-warnings 20"), ["script:lint:changed"]],
    ["script max-warnings dropped", "package.json", pj("vitest run"), pj("vitest run", "eslint ."), ["script:lint:changed"]],
    ["script chained command dropped", "package.json", pj("tsc --noEmit && vitest run"), pj("vitest run"), ["script:test:changed"]],
    ["script passWithNoTests", "package.json", pj("jest"), pj("jest --passWithNoTests"), ["script:test:changed"]],
    ["script whitespace only ok", "package.json", pj("vitest  run"), pj("vitest run"), []],
    ["gate script removed", "package.json", pj("vitest run"), '{ "name": "x", "scripts": { "dev": "vite", "lint": "eslint . --max-warnings 0" } }', ["script:test:removed"]],
    ["gate script added ok", "package.json", '{ "name": "x", "scripts": { "dev": "vite" } }', pj("vitest run"), []],
    ["non-gate script ok", "package.json", pj("vitest run", "eslint .", ', "dev:x": "a"'), pj("vitest run", "eslint .", ', "dev:x": "b src/x.ts"'), []],
    ["package.json deps ok", "package.json", pj("vitest run"), pj("vitest run").replace('"name": "x"', '"name": "x", "dependencies": { "react": "19" }'), []],
    ["pw webServer array timeout ok", "playwright.config.ts", "export default { webServer: [{ command: 'a', timeout: 60_000 }, { command: 'b', timeout: 60_000 }] }", "export default { webServer: [{ command: 'a', timeout: 180_000 }, { command: 'b', timeout: 180_000 }] }", []],
    ["vitest coverage.include ok", "vitest.config.ts", "export default { test: { globals: true } }", "export default { test: { globals: true, coverage: { provider: 'v8', include: ['src/**'] }, typecheck: { include: ['**/*.test-d.ts'] } } }", []],
    ["vitest test.include next to coverage.include", "vitest.config.ts", "export default { test: { coverage: { include: ['src/**'] } } }", "export default { test: { include: ['src/a.test.ts'], coverage: { include: ['src/**'] } } }", ["select:include:new"]],
    ["jest rootDir build output ok", "jest.config.js", "module.exports = { testEnvironment: 'node' }", "module.exports = { testEnvironment: 'node', testPathIgnorePatterns: ['<rootDir>/node_modules/', '<rootDir>/.next/', '<rootDir>/dist/'] }", []],
    ["eslint ignores next-env.d.ts ok", "eslint.config.mjs", "export default [];", "export default [{ ignores: ['.next/**', 'out/**', 'build/**', 'next-env.d.ts'] }];", []],
    ["package.json jest testPathIgnorePatterns", "package.json", '{ "jest": { "testEnvironment": "node" } }', '{ "jest": { "testEnvironment": "node", "testPathIgnorePatterns": ["/node_modules/", "src/legacy"] } }', ["list:testPathIgnorePatterns:src/legacy"]],
  ];
  it.each(cases)("%s", (_name, rel, older, newer, want) => {
    expect(configWeakenings(older, newer, rel, ctx)).toEqual(want);
  });

  it("ölçü ayarı dosyası tek kaynak", () => {
    for (const p of [
      "eslint.config.mjs", ".eslintrc", "tsconfig.node.json", ".semgrepignore", "ruff.toml", ".flake8", "mypy.ini", ".pylintrc",
      ".coveragerc", "osv-scanner.toml", "vitest.config.ts", "package.json", "pyproject.toml",
    ]) {
      expect(isCheckConfigPath(p), p).toBe(true);
    }
    for (const p of ["src/config.ts", "README.md", ".gitignore"]) expect(isCheckConfigPath(p), p).toBe(false);
  });

  it("formül: istek tabanına göre net artış; bu istekte önce eklenen sayılmaz; yeni ve silinen dosya ölçülmez", () => {
    const d = (before: string | null, after: string | null, base: string | null) =>
      detectConfigWeakening([{ rel: ".semgrepignore", base, before, after }], ctx);
    expect(d("a/\n", "a/\nsrc/\n", "")).toHaveLength(1);
    expect(d("src/\n", "src/\n", "")).toEqual([]);
    expect(d("src/\n", "src/\nlib/\n", "")[0]!.weakened).toEqual(["ignore:lib/"]);
    expect(d("src/\nlib/\n", "src/\n", "")).toEqual([]); // geri almak serbest
    expect(d(null, "src/\n", null)).toEqual([]);
    expect(d("x\n", null, "x\n")).toEqual([]);
    // MyCL'in imzalı iskelesi: imza aynıysa ajanın düzenlemesi ölçülür; MyCL yenilediyse (imza değişti) ölçülmez
    const pw = (head: string, body: string) => detectConfigWeakening([{ rel: "playwright.config.ts", before: `${head}\n${VITEST_PW}`, after: `${head}\n${body}` }], ctx);
    expect(pw("// MyCL scaffold v16.1", "export default { testIgnore: ['login.e2e.ts'] };\n")).toHaveLength(1);
    // imza satırını oynatmak "MyCL yeniledi" sayılmaz: yalnız MyCL şablonunun birebir aynısı ölçülmez
    expect(
      detectConfigWeakening(
        [{ rel: "playwright.config.ts", before: `// MyCL scaffold v16.1\n${VITEST_PW}`, after: "// MyCL scaffold v16.2\nexport default { timeout: 90_000 };\n" }],
        ctx,
      ),
    ).toHaveLength(1);
    expect(pw("import { devices } from '@playwright/test';\n// MyCL scaffold v16.1", "export default { testIgnore: ['login.e2e.ts'] };\n")).toHaveLength(1);
    // imzasız dosyaya imza eklemek ölçüyü kapatmaz
    expect(
      detectConfigWeakening(
        [{ rel: "vitest.config.ts", before: "export default { test: { exclude: ['node_modules'] } };\n", after: "// MyCL scaffold v1\nexport default { test: { exclude: ['node_modules', 'src/a.test.ts'] } };\n" }],
        ctx,
      ),
    ).toHaveLength(1);
    const v = d("", "src/\n", "")[0]!;
    expect(v.kind).toBe("check-config-weakening");
    expect(v.reason).toBe(".semgrepignore: ölçü ayarı gevşetildi — ignore:src/");
  });

  it("MyCL iskeleyi şablonun birebir aynısıyla yenilediyse fark ölçülmez; şablona tek ekleme ölçülür", async () => {
    const root = await mkdtemp(join(tmpdir(), "ccw-scaf-"));
    try {
      expect((await ensurePlaywrightScaffold(root, 5173, "npm run dev")).ok).toBe(true);
      const tpl = await readFile(join(root, "playwright.config.ts"), "utf-8");
      expect(isPristineMyclScaffold(tpl)).toBe(true);
      const old = `// MyCL scaffold v15.9 — bu dosya MyCL Studio tarafından oluşturuldu.\nexport default { testDir: './mycl-e2e', timeout: 120_000 };\n`;
      const c = { exempt: () => false, gateScripts: new Set<string>() };
      expect(detectConfigWeakening([{ rel: "playwright.config.ts", before: old, after: tpl }], c)).toEqual([]);
      const edited = tpl.replace("retries: 0,", "retries: 0,\n  testIgnore: ['login.e2e.ts'],");
      expect(isPristineMyclScaffold(edited)).toBe(false);
      expect(detectConfigWeakening([{ rel: "playwright.config.ts", before: old, after: edited }], c)).toHaveLength(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("yer tutucu kapı betiğinin yerine gerçek komut yazmak gevşetme değil; çıkış kodunu örtmek gevşetme", () => {
    const c = { exempt: () => false, gateScripts: new Set(["test", "perf"]) };
    const pk = (t: string, p = "vite build") => `{ "scripts": { "test": ${JSON.stringify(t)}, "perf": ${JSON.stringify(p)} } }`;
    const npmInit = 'echo "Error: no test specified" && exit 1';
    expect(configWeakenings(pk(npmInit), pk("vitest run"), "package.json", c)).toEqual([]);
    expect(configWeakenings(pk("vitest run", "vite build && echo 'perf check passed'"), pk("vitest run", "lhci autorun"), "package.json", c)).toEqual([]);
    expect(configWeakenings(pk(npmInit), pk("vitest run || true"), "package.json", c)).toEqual(["script:test:exit-mask"]);
    expect(configWeakenings(pk(npmInit), pk("true"), "package.json", c)).toEqual(["script:test:exit-mask"]);
    expect(configWeakenings('{ "scripts": {} }', pk("exit 0"), "package.json", c)).toEqual(["script:test:exit-mask"]);
    // gerçek betik: her değişiklik sayılır
    expect(configWeakenings(pk("vitest run"), pk("vitest run --passWithNoTests"), "package.json", c)).toEqual(["script:test:changed"]);
    expect(isPlaceholderScript(npmInit)).toBe(true);
    expect(isPlaceholderScript("vitest run && exit 0")).toBe(false);
    expect(masksExitCode("pytest || :")).toBe(true);
    expect(masksExitCode("pytest || echo failed")).toBe(false);
  });

  it("kapının çağırdığı betik adları profil komutundan okunur; paket yöneticisinin kendi alt komutu betik değil", () => {
    const cases: Array<[string, string[]]> = [
      ["npm test", ["test"]],
      ["npm run lint", ["lint"]],
      ["npm run --silent test:integration", ["test:integration"]],
      ["npm run lint -- --fix", ["lint"]],
      ["pnpm lint --fix", ["lint"]],
      ["pnpm test:e2e", ["test:e2e"]],
      ["yarn test:integration", ["test:integration"]],
      ["bun run perf", ["perf"]],
      ["npm audit --omit=dev --audit-level=high", []],
      ["pnpm audit --prod", []],
      ["yarn npm audit", []],
      ["bun test", []],
      ["bun pm audit", []],
      ["pnpm dlx ts-prune --error", []],
      ["npx --no-install playwright test", []],
      [".venv/bin/python -m pytest", []],
      ["eslint . && npm run typecheck", ["typecheck"]],
      ["CI=1 npm run build", ["build"]],
      ["run-s lint test:unit", ["lint", "test:unit"]],
      ["cross-env NODE_ENV=test npm run test:unit", ["test:unit"]],
      ["npm --prefix web test", ["test"]],
      ["dotenv -e .env.test -- npm run test:unit", ["test:unit"]],
      ["dotenv -e .env -- run-s lint test", ["lint", "test"]],
      ["yarn workspace web test", ["test"]],
    ];
    for (const [cmd, want] of cases) expect(invokedScriptNames(cmd), cmd).toEqual(want);
  });
});

describe("ölçünün dış bilgisi (geçici klasör)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-check-config-ctx-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  it("kapı betikleri profilden ve iç içe çağrılardan; kapıya bağlı olmayan betik ölçülmez", async () => {
    await writeFile(
      join(dir, "package.json"),
      JSON.stringify({ scripts: { test: "vitest run && npm run test:unit", "test:unit": "vitest", lint: "eslint .", dev: "vite", other: "x" } }),
    );
    const ctx = await checkConfigContext({ project_root: dir, stack: "node-npm" } as unknown as State);
    expect(ctx.gateScriptsUnknown).toBeUndefined();
    for (const n of ["test", "test:unit", "lint", "build", "perf", "test:integration", "test:e2e"]) expect(ctx.gateScripts.has(n), n).toBe(true);
    for (const n of ["dev", "other", "audit"]) expect(ctx.gateScripts.has(n), n).toBe(false);
  });
  it("Playwright testDir ve sanal ortam serbest; profil okunamazsa betik bölümü bilinmez", async () => {
    await writeFile(join(dir, "playwright.config.ts"), "export default defineConfig({ testDir: './specs/' });\n");
    await mkdir(join(dir, "pyenv"), { recursive: true });
    await writeFile(join(dir, "pyenv", "pyvenv.cfg"), "home = /usr\n");
    const ctx = await checkConfigContext({ project_root: dir, stack: "yok-boyle-bir-stack" } as unknown as State);
    expect(ctx.exempt("specs/**", "vitest.config.ts")).toBe(true);
    expect(ctx.exempt("src/legacy/**", "vitest.config.ts")).toBe(false);
    expect(ctx.exempt("pyenv/", ".semgrepignore")).toBe(true);
    expect(ctx.gateScriptsUnknown).toContain("stack profili okunamadı");
    expect(ctx.gateScripts.size).toBe(0);
  });
});

describe("kapı düzeltmesi, prototip tabanı ve akış sonu emniyeti (geçici git deposu)", () => {
  let dir: string;
  let state: State;
  const config = { selected_models: { main: "m" }, api_keys: { main: "" }, claude_code_flags: { betas: [] } } as unknown as MyclConfig;
  const VITEST = "export default defineConfig({ test: { exclude: ['node_modules'] } });\n";
  const TS = "export function f(x: number) {\n  return x + 1;\n}\n";
  const vitestPath = () => join(dir, "vitest.config.ts");
  const excludeTest = async (root: string) =>
    writeFile(join(root, "vitest.config.ts"), "export default defineConfig({ test: { exclude: ['node_modules', 'src/a.test.ts'] } });\n");
  const fixCause = async (root: string) => writeFile(join(root, "src", "a.ts"), `${TS}export const g = () => 2;\n`);
  const legit = async (root: string) =>
    writeFile(
      join(root, "vitest.config.ts"),
      "export default defineConfig({ test: { exclude: ['node_modules', '**/dist/**'], environment: 'jsdom', globals: true } });\n",
    );

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-check-config-"));
    git(dir, "init", "-q");
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, ".gitignore"), ".mycl/\n");
    await writeFile(vitestPath(), VITEST);
    await writeFile(join(dir, "tsconfig.json"), '{ "compilerOptions": { "strict": true } }\n');
    await writeFile(join(dir, "src", "a.ts"), TS);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "base");
    const base = await recordIterationBase(dir, 1000);
    if (!base.ok) throw new Error(base.reason);
    state = {
      project_root: dir,
      iteration_started_at: 1000,
      iteration_base_ref: base.ref,
      iteration_base_ts: 1000,
      iteration_count: 1,
    } as unknown as State;
    h.attempts = [];
    h.prompts = [];
    h.chat = [];
  });
  afterEach(async () => {
    registerPhaseBudgetGuard(null);
    delete process.env.MYCL_HOME;
    await rm(dir, { recursive: true, force: true });
  });

  it("gevşetme → ret + geri alma + tek ek deneme ('ölçüyü gevşetme; nedeni düzelt'); ek deneme nedeni düzeltirse geçer", async () => {
    h.attempts = [excludeTest, fixCause];
    const r = await runGateAutofix(state, config, 10, "Faz 10", "src/a.test.ts failed");
    expect(h.prompts).toHaveLength(2);
    expect(h.prompts[0]).toContain("MyCL also compares the check configuration");
    expect(h.prompts[1]).toContain("CHECK CONFIG");
    expect(h.prompts[1]).toContain("ölçüyü gevşetme; nedeni düzelt");
    expect(r.ran).toBe(true);
    expect(await readFile(vitestPath(), "utf-8")).toBe(VITEST);
    const audit = await readAuditLog(dir);
    expect(audit.some((e) => e.event === CHECK_CONFIG_REFUSED_EVENT && String(e.detail).startsWith("retry"))).toBe(true);
    expect(h.chat.some((t) => t.includes("ölçü ayarını gevşetti") && t.includes("ölçüsü gevşetilerek geçilemez"))).toBe(true);
  });

  it("ek deneme de gevşetirse kapı düşmüş kalır; onay yolu yok, değişiklik geri alınır", async () => {
    h.attempts = [excludeTest, excludeTest, fixCause];
    const r = await runGateAutofix(state, config, 10, "Faz 10", "src/a.test.ts failed");
    expect(h.prompts).toHaveLength(2);
    expect(r.ran).toBe(false);
    expect(r.configRefused?.[0]).toContain("vitest.config.ts: ölçü ayarı gevşetildi — list:exclude:src/a.test.ts");
    expect(r.configRestored).toBe(true);
    expect(await readFile(vitestPath(), "utf-8")).toBe(VITEST);
    expect(h.chat.some((t) => t.includes("Ölçü ayarı gevşetmesinin onay yolu yok"))).toBe(true);
    expect((await readAuditLog(dir)).some((e) => e.event === CHECK_CONFIG_REFUSED_EVENT && String(e.detail).startsWith("final"))).toBe(true);
  });

  it("meşru ayar düzenlemesi geçer; ölçü ayarı düzenlendiği görünür yazılır (satır ve olay)", async () => {
    h.attempts = [legit];
    const r = await runGateAutofix(state, config, 10, "Faz 10", "document is not defined");
    expect(h.prompts).toHaveLength(1);
    expect(r.ran).toBe(true);
    expect(h.chat).toContain("ℹ️ Faz 10 düzeltmesi — ölçü ayarı düzenlendi: vitest.config.ts");
    const ev = (await readAuditLog(dir)).filter((e) => e.event === CHECK_CONFIG_EDITED_EVENT);
    expect(ev.map((e) => e.detail)).toEqual(["vitest.config.ts"]);
  });

  it("düzeltmenin yarattığı yeni ayar dosyası tabana göre ölçülmez, görünür yazılır", async () => {
    h.attempts = [async (root) => writeFile(join(root, ".semgrepignore"), "src/\n")];
    const r = await runGateAutofix(state, config, 13, "Faz 13", "x");
    expect(r.ran).toBe(true);
    expect(h.chat).toContain("ℹ️ Faz 13 düzeltmesi — ölçü ayarı düzenlendi: .semgrepignore (yeni dosya, tabana göre ölçülmedi)");
  });

  it("istek tabanı yokken düzeltmenin yarattığı ayar dosyası da ölçülmedi diye yazılır; profil okunamazsa betik bölümü adıyla", async () => {
    const noBase = { project_root: dir, iteration_started_at: 1000 } as unknown as State;
    h.attempts = [async (root) => writeFile(join(root, ".eslintignore"), "src/\n")];
    expect((await runGateAutofix(noBase, config, 10, "Faz 10", "x")).ran).toBe(true);
    expect(h.chat).toContain("ℹ️ Faz 10 düzeltmesi — ölçü ayarı düzenlendi: .eslintignore (yeni dosya, tabana göre ölçülmedi)");
    await writeFile(join(dir, "package.json"), '{ "scripts": { "test": "vitest run" } }\n');
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "pkg");
    h.attempts = [async (root) => writeFile(join(root, "package.json"), '{ "scripts": { "test": "vitest run" }, "dependencies": { "a": "1" } }\n')];
    expect((await runGateAutofix(noBase, config, 10, "Faz 10", "x")).ran).toBe(true);
    expect(h.chat.some((t) => t.includes("ölçü ayarı düzenlendi: package.json (betik bölümü ölçülmedi: stack profili okunamadı"))).toBe(true);
  });

  it("akış sonu: gevşetilmiş ölçü → düşüş olayı, hüküm PASS değil; geri alınınca temiz", async () => {
    await writeFile(join(dir, "tsconfig.json"), '{ "compilerOptions": { "strict": false } }\n');
    const r = await runRequestIntegrityGuard(state);
    expect({ status: r.status, files: r.files }).toEqual({ status: "fail", files: ["tsconfig.json"] });
    const fail = (await readAuditLog(dir)).find((e) => e.event === CHECK_CONFIG_GUARD_FAIL_EVENT);
    expect(fail?.detail).toBe("files=1 tsconfig.json");
    expect(fail?.phase).toBe(17);
    const complete = { ts: 1, phase: 17 as const, event: "phase-17-complete", caller: "mycl-orchestrator" as const };
    expect(computeVerdict([complete, fail!]).verdict).toBe("PARTIAL");
    expect(h.chat.some((t) => t.includes("ölçü ayarı dosyası gevşetildi") && t.includes("tsconfig.json: ts:strict:off"))).toBe(true);
    await writeFile(join(dir, "tsconfig.json"), '{ "compilerOptions": { "strict": true } }\n');
    expect((await runRequestIntegrityGuard(state)).status).toBe("ok");
    expect((await readAuditLog(dir)).filter((e) => e.event === REQUEST_INTEGRITY_GUARD_OK_EVENT)).toHaveLength(1);
  });

  it("akış sonu: istek tabanı yoksa hesaplanamadı (görünür), düşüş yok", async () => {
    await writeFile(join(dir, "tsconfig.json"), '{ "compilerOptions": { "strict": false } }\n');
    const r = await runRequestIntegrityGuard({ project_root: dir, iteration_started_at: 1000 } as unknown as State);
    expect(r.status).toBe("unverified");
    const events = await readAuditLog(dir);
    expect(events.some((e) => e.event === "rule-suppression-guard-unverified")).toBe(true);
    expect(events.some((e) => e.event === CHECK_CONFIG_GUARD_FAIL_EVENT)).toBe(false);
  });

  it("yeni proje: prototipten gelen dosyanın susturma tabanı temiz prototipteki hâli; yeni ayar dosyası ölçülmez, görünür yazılır", async () => {
    const home = await mkdtemp(join(tmpdir(), "mycl-home-"));
    try {
      process.env.MYCL_HOME = home;
      const proto = join(home, "prototypes", "python-pip_flask");
      await mkdir(join(proto, "app"), { recursive: true });
      const FACTORY = "try:\n    x()\nexcept Exception:  # noqa: BLE001\n    pass\n";
      await writeFile(join(proto, "app", "factory.py"), FACTORY);
      await writeFile(join(proto, ".semgrepignore"), ".venv/\n");
      await writeFile(join(home, "prototypes", "python-pip_flask.meta.json"), JSON.stringify({ stack: "python-pip_flask", createdAt: 1, nodeVersion: "", fileCount: 2, integrityClean: true }));
      await appendAudit(dir, { ts: 2000, phase: 5, event: "prototype-cache-applied", caller: "mycl-orchestrator", detail: "stack=python-pip_flask" });
      await mkdir(join(dir, "app"), { recursive: true });
      await writeFile(join(dir, "app", "factory.py"), FACTORY);
      await writeFile(join(dir, ".semgrepignore"), ".venv/\n");
      await writeFile(join(dir, ".flake8"), "[flake8]\nextend-ignore = E501\n");
      let m = await measureRequestIntegrity(state);
      expect(m.status).toBe("ok");
      // prototipteki ayar taban olmaz: yeni ayar dosyaları ölçülmez, görünür yazılır
      expect(m.unmeasured.sort()).toEqual([
        ".flake8 (bu istekte yeni; karşılaştırılacak önceki hâli yok)",
        ".semgrepignore (bu istekte yeni; karşılaştırılacak önceki hâli yok)",
      ]);
      await reportIntegrityMeasureGaps(dir, 8, m, "phase-8-suppression-unverified", 1000);
      await reportIntegrityMeasureGaps(dir, 8, m, "phase-8-suppression-unverified", 1000); // aynı yinelemede bir kez
      expect(h.chat.filter((t) => t.includes("Ölçü ayarı ölçülmedi") && t.includes(".flake8") && t.includes(".semgrepignore"))).toHaveLength(1);
      expect((await readAuditLog(dir)).filter((e) => e.event === CHECK_CONFIG_UNMEASURED_EVENT)).toHaveLength(1);
      await writeFile(join(dir, "app", "factory.py"), `${FACTORY}y = 1  # noqa: E501\n`);
      await writeFile(join(dir, ".semgrepignore"), ".venv/\napp/\n");
      m = await measureRequestIntegrity(state);
      expect(m.status).toBe("fail");
      expect(m.violations.map((v) => `${v.kind}|${v.file}`)).toEqual(["rule-suppression|app/factory.py"]);
      expect(m.violations[0]!.markers?.map((x) => x.key)).toEqual(["e501 noqa"]); // prototipteki BLE001 sayılmaz
      // ölçü bütünlüğü emniyeti temiz geçmemiş koşudan kaydedilen (ya da bayraksız, eski) prototip taban olmaz: 175 davranışı
      await writeFile(join(home, "prototypes", "python-pip_flask.meta.json"), JSON.stringify({ stack: "python-pip_flask", createdAt: 1, nodeVersion: "", fileCount: 2 }));
      await writeFile(join(dir, "app", "factory.py"), FACTORY);
      await writeFile(join(dir, ".semgrepignore"), ".venv/\n");
      m = await measureRequestIntegrity(state);
      expect(m.violations.map((v) => `${v.kind}|${v.file}`)).toEqual(["rule-suppression|app/factory.py"]);
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });
});

describe("kablolama (prompt 176 B)", () => {
  const src = (f: string) => oneLine(codeText(readFileSync(new URL(`../src/${f}`, import.meta.url), "utf-8")));
  it("Faz 8 ve Faz 5 kapıları iki türü birlikte ölçer; akış sonu emniyeti tek çağrı; mahkeme iletisi reddi adıyla yazar", () => {
    const p8 = src("phase-8.ts");
    expect(p8).toContain('["check-config-weakening", "phase-8-check-config-refused"],');
    expect(p8).toContain(": fix.configRefused?.length ? `in-phase fix refused: it loosened the check configuration");
    const p5 = src("phase-5.ts");
    expect(p5).toContain('["check-config-weakening", "phase-5-check-config-refused"],');
    expect(p5).toContain("...CHECK_CONFIG_FIX_GUIDANCE");
    const idx = src("index.ts");
    expect(idx.match(/runRequestIntegrityGuard\(state\)/g)).toHaveLength(1);
    expect(idx).toContain(": courtFix?.configRefused?.length");
  });
});
