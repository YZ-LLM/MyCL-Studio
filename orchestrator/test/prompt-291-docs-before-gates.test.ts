// Prompt 291 (deneme 314, kitaplik-303): (A) belge adımı kesin kapılardan önce, temeli proje kopyası, onaylı değişiklik listesi;
// (B) kaldırılan özelliğin yardımcısı ve çağrıları sorusuz kapsamda; (C) kaldırılan ya da değişen ölçütün önceki doğrulama
// testleri Faz 8 yazarına ve Faz 9 merceğine açıkça verilir.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codeText, oneLine } from "./helpers/source-text.js";
import { valueChangedKeys, valueChanges } from "../src/behavior-consent.js";
import { approvedChangesSection, buildLivingDocsPrompt, liveDocSources } from "../src/living-docs.js";
import { specRemovalCoveredLines, supersededVerifyBlocks, supersededVerifySection } from "../src/planned-deletion.js";
import { layoutFromConfig, MYCL_GENERATED_E2E_MARK } from "../src/playwright-setup.js";
import { unmatchedBaseLines } from "../src/gate-autofix.js";
import { formatIterationTs } from "../src/devs-paths.js";
import type { State } from "../src/types.js";

const src = (f: string) => oneLine(codeText(readFileSync(new URL(`../src/${f}`, import.meta.url), "utf-8")));

describe("A: belge adımı kesin kapılardan önce", () => {
  const idx = src("index.ts");
  it("Faz 9 → 10 geçişinde belge ve kılavuz görüntüleri; akış sonunda yok", () => {
    expect(idx).toContain("if (cur === 9 && next === 10)");
    expect(idx.indexOf("await refreshDocsBeforeGates(state, cfg);")).toBeGreaterThan(idx.indexOf("if (cur === 9 && next === 10)"));
    expect(idx.split('origin: "pipeline-end"').length - 1).toBe(1);
    expect(idx.split("await generateGuideShots(state)").length - 1).toBe(1);
    const fn = idx.slice(idx.indexOf("async function refreshDocsBeforeGates("), idx.indexOf("async function refreshDevsRecords("));
    expect(fn).toContain("approvedSpecChanges(state)");
  });
  it("MyCL kayıtları prototipten önce (eski sıra); açılış yolu da yazar; kılavuz görüntüleri belge taze kaldıysa çekilmez", () => {
    const end = idx.slice(idx.indexOf("const endVerdict = await emitPipelineEndSummary(state)"));
    expect(end.indexOf("await recordsThenPrototype(state, cfg, endVerdict);")).toBeLessThan(end.indexOf("await runTaskCompletionSteps(state);"));
    const rtp = idx.slice(idx.indexOf("async function recordsThenPrototype("), idx.indexOf("async function recordsThenPrototype(") + 700);
    expect(rtp.indexOf("await refreshDevsRecords(state, cfg);")).toBeLessThan(rtp.indexOf("await snapshotPrototype(state,"));
    expect(idx).toContain("if (opts.devsRecords && runtime.config) await refreshDevsRecords(state, runtime.config);");
    expect(idx).toContain("await runTaskCompletionSteps(runtime.state, { devsRecords: true });");
    const fn = idx.slice(idx.indexOf("async function refreshDocsBeforeGates("), idx.indexOf("async function refreshDevsRecords("));
    expect(fn.indexOf('if (docs === "fresh") return;')).toBeLessThan(fn.indexOf("await generateGuideShots(state)"));
  });
  it("bu isteğin şartnamesi de onaylı değişiklik listesine girer", () => {
    const p3 = src("phase-3.ts");
    expect(p3).toContain("for (const s of [...all, ...mine]) {");
    expect(p3).toContain(".filter((s) => s.label === current)");
  });
});

describe("A: temel proje kopyası", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "p291-"));
  });
  afterEach(async () => rm(root, { recursive: true, force: true }));
  it("proje kopyası varsa o, yoksa .mycl kopyası", async () => {
    const state = { project_root: root } as unknown as State;
    expect((await liveDocSources(state)).guideTr).toBe(join(".mycl", "user-guide.md"));
    await mkdir(join(root, "docs"), { recursive: true });
    await writeFile(join(root, "docs", "kullanim-kilavuzu.md"), "# Kılavuz\n");
    expect((await liveDocSources(state)).guideTr).toBe(join("docs", "kullanim-kilavuzu.md"));
  });
});

describe("A: onaylı değişiklik listesi", () => {
  const specs = [
    { label: "2026-12-17-05-46-57", acs: [{ id: "AC3", statement: "İade süresi 7 gündür" }] },
    { label: "2026-12-16-10-00-00", acs: [{ id: "AC3", statement: "İade süresi 10 gündür" }, { id: "AC1", statement: "Adım 1 açılır" }] },
  ];
  it("eski → yeni çifti, valueChangedKeys ile aynı kural", () => {
    const c = valueChanges(specs);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ oldLabel: "2026-12-16-10-00-00", newLabel: "2026-12-17-05-46-57", ac: "AC3", oldStatement: "İade süresi 10 gündür", newStatement: "İade süresi 7 gündür" });
    expect([...valueChangedKeys(specs)]).toEqual(["2026-12-16-10-00-00\u0000AC3"]);
  });
  it("liste boşsa istem bayt bayt aynı; doluysa eski değer bayat sayılır", () => {
    const base = { tmpl: "{{INTENT_SUMMARY}}", intentSummary: "x", existingFeatures: "", existingUserGuide: "", existingDecisions: "", includeUserGuide: true };
    expect(approvedChangesSection([])).toBe("");
    expect(buildLivingDocsPrompt({ ...base, approvedChanges: [] })).toBe(buildLivingDocsPrompt(base));
    const p = buildLivingDocsPrompt({ ...base, approvedChanges: ['"İade süresi 10 gündür" → "İade süresi 7 gündür" (l AC3)'] });
    expect(p.startsWith(buildLivingDocsPrompt(base))).toBe(true);
    expect(p).toContain("OVERRIDE the existing documents");
    expect(p).toContain('- "İade süresi 10 gündür" → "İade süresi 7 gündür" (l AC3)');
  });
});

describe("B: kaldırılan özelliğin yardımcısı", () => {
  const REL = "mycl-e2e/bug-1797484438585.spec.ts";
  const head = [MYCL_GENERATED_E2E_MARK, "import { test, expect } from '@playwright/test';"];
  const helper = (kw: string) => [`${kw} categoryCell(page, title) {`, "  return rowFor(page, title).locator('td').nth(2);", "}"];
  const ac2 = ["test('AC2: kitap eklenir', async ({ page }) => {", "  await page.click('Ekle');", "  await expect(categoryCell(page, 'Yeni')).toHaveText('Roman');", "});"];
  const ac5 = ["test('AC5: Kategori sütunu görünür', async ({ page }) => {", "  await expect(categoryCell(page, 'Eski')).toBeVisible();", "});"];
  const base = (kw = "function") => [...head, ...helper(kw), ...ac2, ...ac5].join("\n");
  const removed = [...head, ac2[0], ac2[1], ac2[3]].join("\n");
  const cover = (b: string, a: string, withGone = true) =>
    specRemovalCoveredLines(b, REL, new Set(["AC5"]), a, withGone ? unmatchedBaseLines(b, a, REL) : undefined).lines;
  it("gövde ve kalan bloktaki salt silinen çağrı kapsanır", () => {
    const c = cover(base(), removed);
    expect(c.has(2)).toBe(true);
    expect(c.has(3)).toBe(true);
    expect(c.has(7)).toBe(true);
    expect(c.has(9)).toBe(true);
    expect(c.has(6)).toBe(false);
  });
  it("async yardımcı da", () => {
    const c = cover(base("async function"), removed);
    expect(c.has(2)).toBe(true);
    expect(c.has(3)).toBe(true);
  });
  it("giden satırlar verilmezse bugünkü kural (yalnız tanım satırı)", () => {
    const c = cover(base(), removed, false);
    expect(c.has(2)).toBe(true);
    expect(c.has(3)).toBe(false);
    expect(c.has(7)).toBe(false);
  });
  it("kalan blok yerine yeni beklenti yazdıysa çağrı yine sorulur", () => {
    const a = [...head, ac2[0], ac2[1], "  await expect(page.getByText('Yeni')).toBeVisible();", ac2[3]].join("\n");
    expect(cover(base(), a).has(7)).toBe(false);
  });
  it("yeniden adlandırılan yardımcının gövdesi gitmiş satır değildir", () => {
    const a = [...head, "function cellOf(page, title) {", helper("function")[1], "}", ac2[0], ac2[1], "  await expect(cellOf(page, 'Yeni')).toHaveText('Roman');", ac2[3]].join("\n");
    const c = cover(base(), a);
    expect(c.has(3)).toBe(false);
    expect(c.has(7)).toBe(false);
  });
  it("noktalı virgülsüz sabit kalan bloğa taşmaz (inceleme bulgusu)", () => {
    const b = [...head, "const CATEGORY = 'Roman'", "test('AC3: toplam görünür', async ({ page }) => {", "  await expect(page.getByTestId('total')).toHaveText('10')", "})", "test('AC5: Kategori sütunu', async ({ page }) => {", "  await expect(page.getByText(CATEGORY)).toBeVisible()", "})"].join("\n");
    const a = [...head, "test('AC3: toplam görünür', async ({ page }) => {", "})"].join("\n");
    const c = cover(b, a);
    expect(c.has(2)).toBe(true);
    expect(c.has(4)).toBe(false);
  });
  it("kalan blok silindi ya da yeniden adlandırıldıysa çağrı sorulur", () => {
    const a = [...head, "test('AC2: kitap eklenir (yeni)', async ({ page }) => {", ac2[1], ac2[3]].join("\n");
    expect(cover(base(), a).has(7)).toBe(false);
  });
});

describe("C: önceki doğrulama testleri açıkça", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "p291c-"));
  });
  afterEach(async () => rm(root, { recursive: true, force: true }));
  it("kaldırılan ölçütün bloğu listelenir; başka ölçüt ve imzasız dosya listelenmez", async () => {
    const { dir, suffix } = layoutFromConfig(null);
    await mkdir(join(root, dir), { recursive: true });
    const body = [
      MYCL_GENERATED_E2E_MARK,
      "import { test, expect } from '@playwright/test';",
      "test('AC5: tablo sütunları korunur', async ({ page }) => {",
      "  await expect(page.getByRole('columnheader', { name: 'Kategori' })).toBeVisible();",
      "});",
      "test('AC2: kitap eklenir', async () => {});",
    ].join("\n");
    await writeFile(join(root, dir, `bug-1797484438585${suffix}`), body);
    await writeFile(join(root, dir, `books${suffix}`), body.split("\n").slice(1).join("\n"));
    const label = formatIterationTs(1797484438585);
    const out = await supersededVerifyBlocks(root, new Map([[label, new Set(["AC5"])]]));
    expect(out).toHaveLength(1);
    expect(out[0]).toContain(`${dir}/bug-1797484438585${suffix} :: ${label} AC5 — test('AC5: tablo sütunları korunur'`);
    expect(await supersededVerifyBlocks(root, new Map())).toEqual([]);
    expect(supersededVerifySection([])).toBe("");
    expect(supersededVerifySection(out)).toContain("do not leave it for the E2E phase to fail");
  });
  it("Faz 8 her kipte, Faz 9 gerileme girdisinde", () => {
    expect(src("phase-8.ts")).toContain("+ (await supersededVerifyContext(this.state));");
    expect(src("phase-9.ts")).toContain("+ (await supersededVerifyContext(this.state)),");
    const g = src("gate-autofix.ts");
    expect(g).toContain('log.warn("gate-autofix", "önceki doğrulama testleri listelenemedi", err);');
  });
});
