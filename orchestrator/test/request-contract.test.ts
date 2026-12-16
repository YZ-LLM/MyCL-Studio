// Prompt 275 (deneme 295, otopark-289): MyCL kendi onarımında kullanıcının isteğini geri almasın; onaylı şartname eski testten
// üstündür. Üç parça: (1) eski E2E testleri Faz 3'ün eski test listesinde, (2) analiz düşen eski testi isteğin onaylı ölçütleriyle
// birlikte görür, (3) kapı düşüşü onarımı bu isteğin ölçüt testini değiştiremez.

import { describe, expect, it } from "vitest";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buildErrorAnalysisPrompt, buildRequestContract, REQUEST_CONTRACT_RULE, testFilesInOutput } from "../src/error-analysis.js";
import { requestAcTestLosses } from "../src/gate-autofix.js";
import { listOldE2eTests } from "../src/playwright-setup.js";
import { selectOldTestChanges } from "../src/phase-9-tech-debt.js";
import type { StatusChange } from "../src/git.js";
import { templatePath } from "../src/phase-registry.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const ACS = [
  { id: "AC1", statement: "Plate search lists only records whose plate STARTS WITH the typed text" },
  { id: "AC2", statement: "Typing TST returns no result; typing 06T returns the 06TST01 record" },
];

const PW_FAIL = [
  "Running 6 tests using 1 worker",
  "  ✘  3 [chromium] › mycl-e2e/plate-search.e2e.ts:14:5 › plate search › finds plate by inner text (2.1s)",
  "  1) [chromium] › mycl-e2e/plate-search.e2e.ts:14:5 › plate search › finds plate by inner text",
  "    Error: expect(locator).toHaveCount(expected)",
  "      at /Users/x/proj/mycl-e2e/plate-search.e2e.ts:20:7",
].join("\n");

describe("analiz: düşen eski test + onaylı ölçütler", () => {
  it("Playwright çıktısındaki test dosyası bulunur (yığına bağlı biçim yok; satır eki ve mutlak yol atılır)", () => {
    expect(testFilesInOutput(PW_FAIL)).toEqual(["mycl-e2e/plate-search.e2e.ts"]);
    expect(testFilesInOutput("FAILED tests/test_plates.py::test_contains - assert 0 == 1")).toEqual(["tests/test_plates.py"]);
    expect(testFilesInOutput("lint: src/plates.ts:3 no-unused-vars")).toEqual([]);
  });

  it("ölçüt ve düşen eski test birlikteyse bölüm: ölçütler bağlayıcı, eski testi güncelle, kodu geri alma", () => {
    const s = buildRequestContract(ACS, ["mycl-e2e/plate-search.e2e.ts"]);
    expect(s).toContain("Failing tests that existed BEFORE this request: mycl-e2e/plate-search.e2e.ts");
    expect(s).toContain("- AC1: Plate search lists only records whose plate STARTS WITH the typed text");
    expect(s).toContain("update that test's conflicting expectation to the criterion");
    expect(s).toContain("NEVER propose reverting the app code to the old behavior");
    expect(s).toContain("it is a real regression: fix the app code");
    expect(s.endsWith(REQUEST_CONTRACT_RULE)).toBe(true);
  });

  it("ölçüt yoksa ya da düşen test istekten önce yoksa bölüm boş (analiz bugünkü gibi)", () => {
    expect(buildRequestContract([], ["mycl-e2e/plate-search.e2e.ts"])).toBe("");
    expect(buildRequestContract(ACS, [])).toBe("");
  });

  it("uzun ölçüt listesi görünür işaretle kesilir, kural korunur", () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ id: `AC${i + 1}`, statement: "x".repeat(60) }));
    const s = buildRequestContract(many, ["mycl-e2e/a.e2e.ts"]);
    expect(s.length).toBeLessThanOrEqual(2500 + 2);
    expect(s).toContain("… [truncated by MyCL]");
    expect(s.endsWith(REQUEST_CONTRACT_RULE)).toBe(true);
  });

  it("analiz istemi bölümü taşır; geri alma yasağı ve tek çözüm sayısı (en çok 6) — çelişen '2-4' yok", () => {
    const contract = buildRequestContract(ACS, ["mycl-e2e/plate-search.e2e.ts"]);
    const p = buildErrorAnalysisPrompt({ phase: 16, message: "Faz 16 düştü", detail: PW_FAIL } as never, true, undefined, contract);
    expect(p).toContain("CONTRACT RULE:");
    expect(p).toContain("Your solutions MUST NOT revert the listed change");
    expect(p).toContain("Up to 6 solutions per finding");
    expect(p).not.toContain("2-4 solutions per finding");
    // Bölüm yoksa istem bugünkü gibi (sözleşme kuralı yok).
    expect(buildErrorAnalysisPrompt({ phase: 16, message: "Faz 16 düştü", detail: PW_FAIL } as never, true)).not.toContain("CONTRACT RULE:");
  });

  it("kablolama: analiz bölümü hesaplar, bekleyen analiz kaydı taşır, Faz 0 onarım metnine aynen gider", () => {
    const ea = codeText(readFileSync(new URL("../src/error-analysis.ts", import.meta.url), "utf-8"));
    expect(ea).toContain('const contract = await requestContractFor(state, errCtx.detail ?? ""), changesSection = requestedChangesContextForAgent(state) + contract;');
    expect(ea.split("...(contract ? { request_contract: contract } : {})").length - 1).toBe(2);
    const idx = codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8"));
    expect(idx).toContain('`\\nProposed solutions:\\n${solutionsEn.join("\\n")}` : "") + (cached.request_contract ?? "");');
  });
});

describe("onarım bu isteğin ölçüt testini değiştiremez (requestAcTestLosses)", () => {
  const base = "import { test } from '@playwright/test';\ntest('old: finds plate by inner text', async () => {});\n";
  const before = base + "test('AC1 plate search starts with typed text', async () => {});\ntest('AC2 TST gives no result', async () => {});\n";

  it("ölçüt adını taşıyan, bu istekte eklenmiş satır değişti ya da silindi → kayıp; hangi ölçüt olduğu yazılır", () => {
    const after = base + "test('AC1 plate search contains typed text', async () => {});\ntest('AC2 TST gives no result', async () => {});\n";
    const r = requestAcTestLosses(before, after, base, ["AC1", "AC2"]);
    expect(r.acs).toEqual(["AC1"]);
    expect(r.lost).toEqual(["test('AC1 plate search starts with typed text', async () => {});"]);
  });

  it("dosya silindi → bu istekte eklenmiş bütün ölçüt satırları kayıp", () => {
    expect(requestAcTestLosses(before, null, base, ["AC1", "AC2"]).acs).toEqual(["AC1", "AC2"]);
  });

  it("ekleme, girinti, yer değiştirme ve istek tabanındaki satır kayıp değil; onaylı şartnamede olmayan ad sayılmaz", () => {
    const moved = base + "test('AC2 TST gives no result', async () => {});\n  test('AC1   plate search starts with typed text', async () => {});\ntest('AC3 extra', () => {});\n";
    expect(requestAcTestLosses(before, moved, base, ["AC1", "AC2"])).toEqual({ acs: [], lost: [] });
    const oldChanged = before.replace("old: finds plate by inner text", "old: finds plate by prefix");
    expect(requestAcTestLosses(before, oldChanged, base, ["AC1", "AC2"]).lost).toEqual([]);
    const withAc9 = before + "test('AC9 not in spec', () => {});\n";
    expect(requestAcTestLosses(withAc9, before, base, ["AC1", "AC2"]).lost).toEqual([]);
  });

  it("istek bu dosyayı yarattı (tabanda yok) → ölçüt satırlarının hepsi bu istekte eklenmiş sayılır", () => {
    expect(requestAcTestLosses(before, base, null, ["AC1", "AC2"]).acs).toEqual(["AC1", "AC2"]);
  });

  it("kablolama: yalnız Faz 8'in kapı düşüşü onarımında ölçülür; onay yolu yok; ret kaydı ve geri alma", () => {
    const p8 = codeText(readFileSync(new URL("../src/phase-8.ts", import.meta.url), "utf-8"));
    expect(p8.split("integrityOf(this.state, [], this.fixSnapshot, { requestAcTests: this.gateFixFailedPhase !== null })").length - 1).toBe(2);
    expect(p8).toContain('oldViolations.every((v) => v.kind === "old-test-expectation" && reports.has(v.file))');
    expect(p8).toContain('? "phase-8-ac-test-refused" : "phase-8-old-test-refused",');
    const ga = codeText(readFileSync(new URL("../src/gate-autofix.ts", import.meta.url), "utf-8"));
    expect(ga).toContain("...(opts.requestAcTests ? await requestAcTestViolations(state, testChanges) : []),");
    // Kapı düzelticisi (runGateAutofix) seçeneği vermez: davranışı değişmez.
    expect(ga).not.toContain("integrityOf(state, [...editedFiles], snapshot, {");
  });
});

describe("eski E2E testleri eski test sayılır", () => {
  it("istek başında duran E2E testleri listelenir; MyCL iskele içeriği ve başka ek listelenmez; klasör yoksa boş", async () => {
    const root = await mkdtemp(join(tmpdir(), "mycl-e2e-old-"));
    expect(await listOldE2eTests(root)).toEqual([]);
    await mkdir(join(root, "mycl-e2e", "sub"), { recursive: true });
    await writeFile(join(root, "mycl-e2e", "plate-search.e2e.ts"), "import { test } from '@playwright/test';\n");
    await writeFile(join(root, "mycl-e2e", "sub", "login.e2e.ts"), "import { test } from '@playwright/test';\n");
    await writeFile(join(root, "mycl-e2e", "smoke.e2e.ts"), "// MyCL scaffold v9.9\nimport { test } from '@playwright/test';\n");
    await writeFile(join(root, "mycl-e2e", "helpers.ts"), "export const x = 1;\n");
    expect(await listOldE2eTests(root)).toEqual(["mycl-e2e/plate-search.e2e.ts", "mycl-e2e/sub/login.e2e.ts"]);
    expect(await readFile(join(root, "mycl-e2e", "helpers.ts"), "utf-8")).toBe("export const x = 1;\n"); // dokunulmaz
  });

  it("Faz 9 eski test onayı girdisi değişen ve silinen E2E testini kapsar", () => {
    const changes = [
      { path: "mycl-e2e/plate-search.e2e.ts", status: "M", added: 2, deleted: 2 },
      { path: "mycl-e2e/old.e2e.ts", status: "D", added: 0, deleted: 9 },
      { path: "mycl-e2e/new.e2e.ts", status: "A", added: 5, deleted: 0 },
    ] as unknown as StatusChange[];
    expect(selectOldTestChanges(changes).map((c) => c.path)).toEqual(["mycl-e2e/plate-search.e2e.ts", "mycl-e2e/old.e2e.ts"]);
  });

  it("Faz 3 etiketleri ve Faz 8 şablonu E2E testlerini eski test diye anar", () => {
    const p3 = codeText(readFileSync(new URL("../src/phase-3.ts", import.meta.url), "utf-8"));
    expect(p3).toContain("this.oldE2e = await listOldE2eTests(this.state.project_root)");
    expect(p3).toContain("expandImpact(this.existingMap, r.impact.touched_units, this.depGraph, this.state.project_root, this.oldE2e)");
    expect(p3).toContain("Old tests covering the touched files (importers and E2E tests): ");
    const tdd = oneLine(readFileSync(templatePath("phase-08-tdd.md"), "utf-8"));
    expect(tdd).toContain("Tek istisna — onaylı şartname eski testten üstündür");
    expect(tdd).toContain('-o -name "*.e2e.*"');
    expect(tdd).toContain("MYCL_OLD_TEST_OBSOLETE: <dosya> :: <eski beklenti> :: <yeni davranış (ACn)>");
  });
});
