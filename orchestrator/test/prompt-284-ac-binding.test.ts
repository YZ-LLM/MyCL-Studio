// Prompt 284 (deneme 303, kitaplik-303 ilk kurulum): ölçüte bağ denetimi (282) AC adlı testten çağrılan yardımcı işlevin içindeki
// veri tohumlama beklentisini (`expect(res.status()).toBe(201)`) bağsız saydı; test iki kez yeniden yazıldı, adım ~9 dk sürdü ve
// denetim kaydına hiçbir olay düşmedi. Artık: bağ çağrı erişimiyle ölçülür, ret ve yeniden yazım, bağımsız yazımın ve adımın başlangıcı
// kayıtta, sabit süre sözü yok, adımın toplam model çağrısı sınırı var (dolunca düşüş: sıralı onarımın sonraki yaklaşımı).

import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  acBindingErrors,
  acceptanceCriteriaSection,
  ensureAcBound,
  REALAPP_GATE_START_EVENT,
  VERIFY_AC_BINDING_EVENT,
  VERIFY_CALL_CAP_EVENT,
  VERIFY_STEP_MAX_CALLS,
} from "../src/verify-feature.js";
import { bracketEnd, testBlocks } from "../src/planned-deletion.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const vf = oneLine(codeText(readFileSync(new URL("../src/verify-feature.ts", import.meta.url), "utf-8")));
const ACS = [{ id: "AC2", statement: "Kitaplar sayfası yeni kitap ekler." }];
const IDS = new Set(ACS.map((a) => a.id));

describe("bağ çağrı erişimiyle ölçülür (deneme 303)", () => {
  it("AC testinden (dolaylı da) çağrılan yardımcının beklentisi bağlıdır; çağrılmayan, AC adsız test ve kanca kuralı", () => {
    const spec = [
      "import { test, expect, type APIRequestContext } from '@playwright/test';",
      "async function createBook(request: APIRequestContext, n: number) {",
      "  const res = await request.post('/api/books', { data: { n } });",
      "  expect(res.status()).toBe(201);",
      "  return res.json();",
      "}",
      "const createMember = async (request: APIRequestContext) => {",
      "  const res = await request.post('/api/members', { data: {} });",
      "  expect(res.status()).toBe(201);",
      "  return seed(request);",
      "};",
      "async function seed(request: APIRequestContext) {",
      "  expect(1).toBe(1);",
      "}",
      "async function unused() {",
      "  expect(2).toBe(2);",
      "}",
      "test.beforeEach(async ({ page }) => {",
      "  await expect(page).toHaveURL(/./);",
      "});",
      "test('AC2 kitap eklenir', async ({ request }) => {",
      "  await createBook(request, 1);",
      "  await createMember(request);",
      "});",
      "test('liste açılır', async ({ page }) => {",
      "  await page.goto('/');",
      "});",
      "test.use({ viewport: { width: 1280, height: 720 } });",
      "",
    ].join("\n");
    expect(acBindingErrors(spec, IDS)).toEqual([
      "line 16: expect(2).toBe(2);",
      "line 25: test without an approved criterion id: test('liste açılır', async ({ page }) => {",
    ]);
  });
  it("kanca, kendi kapsamında AC adlı blok varsa bağlıdır; AC'siz kapsamdaki kanca bağsızdır", () => {
    const spec = [
      "test.describe('Kitaplık', () => {",
      "  test.beforeEach(async ({ page }) => {",
      "    await expect(page.getByRole('heading')).toBeVisible();",
      "  });",
      "  test('AC2 ekler', async ({ page }) => {",
      "    await expect(page.getByText('x')).toBeVisible();",
      "  });",
      "});",
      "test.describe('Başka', () => {",
      "  beforeEach(async ({ page }) => {",
      "    await expect(page).toHaveTitle('x');",
      "  });",
      "});",
    ].join("\n");
    expect(acBindingErrors(spec, IDS)).toEqual(["line 11: await expect(page).toHaveTitle('x');"]);
  });
  it("gövde aralığı: parametre ve tür parantezleri sayılmaz; gövdesiz ok işlevi kendi satırında biter; test blokları aynı", () => {
    const lines = ["function a(x) {", "  return 1;", "}", "const b = (y) => y + 1;", "const c = (z: { k: number }) => {", "  z;", "};"];
    expect(bracketEnd(lines, 0, true)).toBe(2);
    expect(bracketEnd(lines, 3, true)).toBe(3);
    expect(bracketEnd(lines, 4, true)).toBe(6);
    expect(bracketEnd(lines, 0)).toBe(0);
    // İnceleme bulgusu: dönüş ve kısıt türündeki `{` gövde değildir.
    const typed = [
      "async function createBook(request: APIRequestContext): Promise<{ id: number }> {",
      "  return 1;",
      "}",
      "const f = async (r: X): Promise<{ ok: boolean }> => {",
      "  return r;",
      "};",
      "function g<T extends { id: number }>(x: T) {",
      "}",
    ];
    expect(bracketEnd(typed, 0, true)).toBe(2);
    expect(bracketEnd(typed, 3, true)).toBe(5);
    expect(bracketEnd(typed, 6, true)).toBe(7);
    const spec = [
      "async function createBook(request: APIRequestContext): Promise<{ id: number }> {",
      "  const res = await request.post('/api/books', { data: {} });",
      "  expect(res.status()).toBe(201);",
      "  return res.json();",
      "}",
      "test('AC2 kitap eklenir', async ({ request }) => {",
      "  await createBook(request);",
      "});",
    ].join("\n");
    expect(acBindingErrors(spec, IDS)).toEqual([]);
    expect(testBlocks(["test('a', () => {", "  x();", "});", "it('b', () => {})"], false)).toEqual([
      { start: 0, end: 2 },
      { start: 3, end: 3 },
    ]);
  });
});

describe("kaynağında önle: ilk yazım girdisi kuralı taşır", () => {
  it("ölçüt bölümü (ilk yazımın sistem girdisi) her testin ölçüt adı taşıdığını ve kurulum denetiminin yardımcıda kalabileceğini söyler", () => {
    const s = acceptanceCriteriaSection(ACS);
    expect(s).toContain("name each test after the criteria it covers");
    expect(s).toContain("setup checks (e.g. the status of a seeding request) may live in helper functions those tests call");
    expect(vf).toContain("acceptanceCriteriaSection(context.acceptanceCriteria ?? []),");
  });
});

describe("kayıt: ret, yeniden yazım ve başlangıçlar", () => {
  it("ensureAcBound reddi ve yeniden yazımın sonucu denetim kaydına düşer", async () => {
    const root = await mkdtemp(join(tmpdir(), "mycl-284-bind-"));
    try {
      await mkdir(join(root, ".mycl"), { recursive: true });
      const specAbs = join(root, "x.spec.ts");
      await writeFile(specAbs, "test('liste', async () => {\n  expect(1).toBe(1);\n});\n", "utf-8");
      const left = await ensureAcBound(root, specAbs, ACS, async () => {
        await writeFile(specAbs, "test('AC2 liste', async () => {\n  expect(1).toBe(1);\n});\n", "utf-8");
      });
      expect(left).toEqual([]);
      const log = await readFile(join(root, ".mycl", "audit.log"), "utf-8");
      expect(log).toContain(VERIFY_AC_BINDING_EVENT);
      expect(log).toContain("reject n=1 rewrite | line 2: expect(1).toBe(1);");
      expect(log).toContain("rewrite bound");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it("bağımsız yazımın her denemesi ve adımın kendisi başlarken kayıt düşer; başlangıç olayı kapı sonucu önekini taşımaz", () => {
    expect(vf).toContain("const tag = `attempt=${attempt}/${VERIFY_INDEPENDENT_MAX_ATTEMPTS}`; await audit(`start ${tag}`);");
    expect(vf).toContain("event: REALAPP_GATE_START_EVENT, caller: \"mycl-orchestrator\", detail: `synthesized=${deps.synthesized === true} max_calls=${VERIFY_STEP_MAX_CALLS}` });");
    expect(REALAPP_GATE_START_EVENT.startsWith("realapp-verify-")).toBe(false);
  });
  it("sohbet iletisinde sabit süre sözü yok", () => {
    expect(vf).not.toContain("1-3 dk");
  });
});

describe("adımın toplam model çağrısı sınırı", () => {
  it("her çağrı aynı sayaçtan düşer; sınır dolunca çağrı yapılmaz, kayda geçer ve çağrı yeri onu 'yazım tutmadı' gibi işler", () => {
    expect(VERIFY_STEP_MAX_CALLS).toBe(5);
    expect(VERIFY_CALL_CAP_EVENT).toBe("verify-call-cap");
    expect(vf).toContain(
      'if (deps.budget) { if (deps.budget.left <= 0) { await appendAudit(deps.state.project_root, { ts: Date.now(), phase: VERIFY_PHASE_ID, event: VERIFY_CALL_CAP_EVENT, caller: "mycl-orchestrator", detail: `calls=${VERIFY_STEP_MAX_CALLS} refused` }); return { kind: "failed", reason: "verify step model call cap" }; } deps.budget.left--; }',
    );
    expect(vf).toContain("const budget: VerifyCallBudget = { left: VERIFY_STEP_MAX_CALLS, prior: new Map(), clean: new Map(), track: { hits: new Set(), seen: [] } }; const out = await verifyIntentCore(intentEn, deps, budget);"); // prompt 285: süpürme listesi
    // Kanıtsız düşüş yok: sınır yeni bir sonuç türü üretmez (bağımsız yazımda üretilemeyen deneme bugünkü `not_written` yolu).
    expect(vf).not.toContain("VerifyCallCapError");
    expect(vf).toContain('const content = out.kind === "done" && (await fileExists(specAbs)) ? await safeRead(specAbs) : null;');
    expect(vf).toContain("const gen = { state, config, modelId, apiKey, toolCtx, toolCounts: deps.toolCounts, budget };");
    expect(vf).toContain("codegen: (s, u) => runCodegen(s, u, { state, config, modelId, apiKey, toolCtx, toolCounts: deps.toolCounts, budget }) });");
  });
});
