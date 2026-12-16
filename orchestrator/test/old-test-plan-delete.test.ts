// Prompt 281 (deneme 300, otopark-289, "Kılavuz sayfasını kaldır"): yapı planı `src/lib/help.js`i sildi; onu içe aktaran eski test
// `src/lib/format.test.js` planda yoktu, Faz 5 ajanı onu değiştirdi, Faz 8 sormadı (kayıp dilimden önceydi), Faz 9 çürütücüsü HEAD'e
// baktı ve iş akış sonunda eski test emniyetinde KISMİ bitti. Ayrıca kılavuz görüntüleri yeniden üretildi, boş klasör silinemedi,
// aynı eski beklenti iki kez soruldu.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codeText, oneLine } from "./helpers/source-text.js";

vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: vi.fn(),
  emitAskq: vi.fn(),
}));

import { emitAskq } from "../src/ipc.js";
import { appendAudit, readAuditLog } from "../src/audit.js";
import { appendBehaviorConsent, readBehaviorConsent } from "../src/behavior-consent.js";
import { askOldTestChangeConsent } from "../src/behavior-consent-gate.js";
import {
  measureOldTestLosses,
  OLD_TEST_PLAN_DELETE_APPROVED_EVENT,
  putBackRestoredOldTests,
  restoreOldTestLosses,
} from "../src/gate-autofix.js";
import { recordIterationBase } from "../src/git.js";
import { appSourceMentions } from "../src/guide-shots.js";
import {
  applyPlannedDeletions,
  namesFromDeletedModules,
  planDeleteCoveredLines,
  PLANNED_DELETE_EVENT,
  structurePlanDeletedPath,
  testBlocks,
} from "../src/planned-deletion.js";
import { renderRegressionInputs, type RegressionInputs } from "../src/phase-9-tech-debt.js";
import { deletedImporterErrors, PHASE5_OLD_TEST_RULE, sealStructurePlan, structurePlanForAgent, phase5Share, type StructurePlan } from "../src/structure-plan.js";
import type { MyclConfig } from "../src/config.js";
import type { State } from "../src/types.js";

const src = (rel: string) => oneLine(codeText(readFileSync(new URL(`../src/${rel}`, import.meta.url), "utf-8")));
const git = (dir: string, ...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mycl-281-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

// Deneme 300'deki dosyanın kısaltılmış hâli: iki biçim işlevinin testleri ve silinen modülün testleri aynı dosyada.
const FORMAT_TEST = [
  'import { describe, it, expect } from "vitest";',
  'import { formatFee, formatLogTime } from "./format";',
  'import { sanitizeRoute, shotUrl } from "./help";',
  "",
  'describe("formatFee", () => {',
  '  it("ücreti TL ile yazar", () => {',
  '    expect(formatFee(12)).toBe("12 TL");',
  "  });",
  "});",
  "",
  'describe("sanitizeRoute", () => {',
  '  it("eğik çizgiyi atar", () => {',
  '    expect(sanitizeRoute("/kilavuz")).toBe("kilavuz");',
  "  });",
  '  it("görüntü yolunu kurar", () => {',
  '    expect(shotUrl("tr", "/")).toBe("/docs/guide-shots/tr/anasayfa.png");',
  "  });",
  "});",
  "",
].join("\n");
// Faz 5 ajanının bıraktığı hâl: silinen modülün içe aktarması ve testleri gitti, biçim testleri aynen.
const FORMAT_AFTER = FORMAT_TEST.split("\n")
  .filter((_, i) => i !== 2 && (i < 10 || i > 18))
  .join("\n");

describe("plan silmesine bağlı satırlar (saf)", () => {
  const deleted = new Set(["src/lib/help.js"]);
  it("silinen modülden içe aktarılan adlar ve modül çözülür; başka modül ad vermez", () => {
    expect(namesFromDeletedModules(FORMAT_TEST, "src/lib/format.test.js", deleted)).toEqual({ names: ["sanitizeRoute", "shotUrl"], modules: ["src/lib/help.js"] });
    expect(namesFromDeletedModules(FORMAT_TEST, "src/lib/format.test.js", new Set(["src/lib/other.js"]))).toEqual({ names: [], modules: [] });
    const req = 'const { a: b, c } = require("../lib/help");\n';
    expect(namesFromDeletedModules(req, "src/tests/x.test.js", deleted).names).toEqual(["b", "c"]);
    const py = "from app.help import sanitize, route as r\nimport app.help as h\n";
    expect(namesFromDeletedModules(py, "tests/test_x.py", new Set(["app/help.py"])).names).toEqual(["sanitize", "r", "h"]);
  });
  it("yalnız silinen modülü anan test bloklarının satırları; biçim testleri ve karışık describe'ın kendi satırları dışarıda", () => {
    const lines = FORMAT_TEST.split("\n");
    const cov = planDeleteCoveredLines(FORMAT_TEST, "src/lib/format.test.js", deleted);
    expect(cov.modules).toEqual(["src/lib/help.js"]);
    expect([...cov.lines].sort((a, b) => a - b)).toEqual([10, 11, 12, 13, 14, 15, 16, 17]);
    for (const i of cov.lines) expect(lines[i]).not.toContain("formatFee");
    const mixed = ['describe("hepsi", () => {', '  it("a", () => { expect(formatFee(1)).toBe("1 TL"); });', '  it("b", () => { expect(sanitizeRoute("/")).toBe(""); });', "});", ""].join("\n");
    const head = 'import { sanitizeRoute } from "./help";\nimport { formatFee } from "./format";\n';
    const m = planDeleteCoveredLines(head + mixed, "src/lib/x.test.js", deleted);
    expect([...m.lines]).toEqual([4]); // yalnız sanitizeRoute testi; describe satırı ve formatFee testi onaylanmaz
    expect(planDeleteCoveredLines(FORMAT_TEST, "src/lib/format.test.js", new Set()).lines.size).toBe(0);
  });
  it("Python test blokları girintiyle", () => {
    const py = ["from app.help import sanitize", "", "def test_fee():", "    assert fee(1) == 1", "", "def test_sanitize():", "    assert sanitize('/') == ''", ""];
    expect(testBlocks(py, true)).toEqual([
      { start: 2, end: 3 },
      { start: 5, end: 6 },
    ]);
    expect([...planDeleteCoveredLines(py.join("\n"), "tests/test_x.py", new Set(["app/help.py"])).lines]).toEqual([5, 6]);
  });
});

describe("yapı planı: silinen dosyayı içe aktaran dosya planda olmalı", () => {
  const f = (path: string, action: "modify" | "create" | "delete") => ({ path, action, acs: ["AC1"], purpose: "p", adds: [] });
  it("plan dışındaki içe aktaran hata verir; planda olan (değişen ya da silinen) vermez", () => {
    const importers = (p: string) => (p === "src/lib/help.js" ? ["src/pages/GuidePage.jsx", "src/lib/format.test.js"] : []);
    const errs = deletedImporterErrors([f("src/lib/help.js", "delete"), f("src/pages/GuidePage.jsx", "delete")], importers);
    expect(errs).toEqual([
      'src/lib/help.js is deleted but src/lib/format.test.js imports it — add src/lib/format.test.js to the plan ("modify", or "delete" if it only serves the deleted file)',
    ]);
    expect(deletedImporterErrors([f("src/lib/help.js", "delete"), f("src/pages/GuidePage.jsx", "delete"), f("src/lib/format.test.js", "modify")], importers)).toEqual([]);
    expect(deletedImporterErrors([f("src/lib/help.js", "modify")], importers)).toEqual([]);
  });
  it("kablolama: grafik yalnız silme bildirilince kurulur, doğrulayıcıya verilir", () => {
    const sp = src("structure-plan.ts");
    expect(sp).toContain("if (ctx.importersOf) errors.push(...deletedImporterErrors(files, ctx.importersOf));");
    expect(sp).toContain("importersOf: (p) => importers.get(p) ?? [],");
    expect(sp).toContain("const g = dels.length > 0 ? await (graph ??= buildReverseImportGraph(root).catch(() => null)) : null;");
  });
  it("Faz 5 ajanına eski test kuralı söylenir; Faz 8'in plan bölümü değişmez", () => {
    const plan: StructurePlan = { files: [f("src/a.jsx", "modify"), f("test/a.test.js", "create")], dependencies: [] };
    expect(structurePlanForAgent(plan, { iteration_started_at: 1 }, phase5Share(plan, () => true))).toContain(PHASE5_OLD_TEST_RULE);
    expect(structurePlanForAgent(plan, { iteration_started_at: 1 })).not.toContain(PHASE5_OLD_TEST_RULE);
  });
});

describe("eski test ölçüsü plan silmesini onaylar; geri yükleme", () => {
  async function project(planFiles?: StructurePlan["files"]): Promise<State> {
    git(dir, "init", "-q");
    git(dir, "config", "user.email", "t@t");
    git(dir, "config", "user.name", "t");
    mkdirSync(join(dir, "src", "lib"), { recursive: true });
    writeFileSync(join(dir, ".gitignore"), ".mycl/\n");
    writeFileSync(join(dir, "src", "lib", "help.js"), "export const sanitizeRoute = (r) => r;\nexport const shotUrl = () => '';\n");
    writeFileSync(join(dir, "src", "lib", "format.test.js"), FORMAT_TEST);
    mkdirSync(join(dir, "e2e"), { recursive: true });
    writeFileSync(join(dir, "e2e", "guide.e2e.ts"), 'test("kılavuz açılır", async ({ page }) => {\n  await page.goto("/kilavuz");\n});\n');
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "base");
    const b = await recordIterationBase(dir, 1000);
    if (!b.ok) throw new Error(b.reason);
    const plan: StructurePlan = {
      files: planFiles ?? [
        { path: "src/lib/help.js", action: "delete", acs: ["AC1"], purpose: "kılavuz kalkıyor", adds: [] },
        { path: "src/lib/format.test.js", action: "modify", acs: ["AC1"], purpose: "silinen modülün testleri", adds: [] },
      ],
      dependencies: [],
    };
    const seal = await sealStructurePlan(dir, 1000, "s", plan);
    return {
      project_root: dir,
      iteration_count: 1,
      iteration_started_at: 1000,
      iteration_base_ref: b.ref,
      iteration_base_ts: 1000,
      spec_hash: "s",
      structure_plan: seal,
      current_phase: 8,
    } as unknown as State;
  }

  it("silinen modülün testleri gidince soru yok: onay kaydı ve görünür satır bir kez; biçim testi kaybı yine ihlal", async () => {
    const state = await project();
    unlinkSync(join(dir, "src", "lib", "help.js"));
    writeFileSync(join(dir, "src", "lib", "format.test.js"), FORMAT_AFTER);
    const m = await measureOldTestLosses(state);
    expect(m).toMatchObject({ ok: true, violations: [] });
    const ev = (await readAuditLog(dir)).filter((e) => e.event === OLD_TEST_PLAN_DELETE_APPROVED_EVENT);
    expect(ev.map((e) => e.detail)).toEqual([expect.stringContaining("src/lib/format.test.js units=")]);
    expect((await readBehaviorConsent(dir)).filter((r) => r.sig === "plan-delete:src/lib/format.test.js")).toHaveLength(1);
    await measureOldTestLosses(state); // ikinci ölçüm yeni kayıt yazmaz
    expect((await readAuditLog(dir)).filter((e) => e.event === OLD_TEST_PLAN_DELETE_APPROVED_EVENT)).toHaveLength(1);
    writeFileSync(join(dir, "src", "lib", "format.test.js"), FORMAT_AFTER.replace('    expect(formatFee(12)).toBe("12 TL");\n', ""));
    const m2 = await measureOldTestLosses(state);
    expect(m2.ok && m2.violations.map((v) => v.file)).toEqual(["src/lib/format.test.js"]);
  });

  it("prompt 282 (deneme 301): önceki denemenin planı sildiği modül kayıttan; planın sildiği test dosyası içe aktarma bağı aranmadan", async () => {
    // Sürdürülen işte bugünkü plan yalnız E2E testini siliyor; help.js'i önceki denemenin planı silmişti (yalnız kayıtta).
    const state = await project([{ path: "e2e/guide.e2e.ts", action: "delete", acs: ["AC1"], purpose: "kılavuz testi", adds: [] }]);
    await appendAudit(dir, { ts: 1500, phase: 8, event: PLANNED_DELETE_EVENT, caller: "t", detail: "src/lib/help.js kaynak=structure-plan yedek=x" });
    unlinkSync(join(dir, "src", "lib", "help.js"));
    unlinkSync(join(dir, "e2e", "guide.e2e.ts"));
    writeFileSync(join(dir, "src", "lib", "format.test.js"), FORMAT_AFTER);
    const m = await measureOldTestLosses(state);
    expect(m).toMatchObject({ ok: true, violations: [] });
    const ev = (await readAuditLog(dir)).filter((e) => e.event === OLD_TEST_PLAN_DELETE_APPROVED_EVENT).map((e) => e.detail);
    expect(ev).toEqual(
      expect.arrayContaining([expect.stringContaining("src/lib/format.test.js units="), expect.stringMatching(/^e2e\/guide\.e2e\.ts units=\d+ silinen=e2e\/guide\.e2e\.ts$/)]),
    );
  });

  it("onarım planının silmesi ve istekten önceki silme onaylamaz", async () => {
    const state = await project([{ path: "e2e/guide.e2e.ts", action: "modify", acs: ["AC1"], purpose: "p", adds: [] }]);
    await appendAudit(dir, { ts: 1500, phase: 8, event: PLANNED_DELETE_EVENT, caller: "t", detail: "src/lib/help.js kaynak=fix-plan yedek=x" });
    await appendAudit(dir, { ts: 500, phase: 8, event: PLANNED_DELETE_EVENT, caller: "t", detail: "src/lib/help.js kaynak=structure-plan yedek=x" });
    unlinkSync(join(dir, "src", "lib", "help.js"));
    writeFileSync(join(dir, "src", "lib", "format.test.js"), FORMAT_AFTER);
    const m = await measureOldTestLosses(state);
    expect(m.ok && m.violations.map((v) => v.file)).toEqual(["src/lib/format.test.js"]);
    expect((await readAuditLog(dir)).some((e) => e.event === OLD_TEST_PLAN_DELETE_APPROVED_EVENT)).toBe(false);
  });

  it("silme olayı ayrıntısı: yalnız yapı planı kaynaklı dosya satırı", () => {
    expect(structurePlanDeletedPath("src/lib/help.js kaynak=structure-plan yedek=/b (alınma: x)")).toBe("src/lib/help.js");
    expect(structurePlanDeletedPath("src/lib/help.js zaten yok kaynak=structure-plan")).toBe("src/lib/help.js");
    expect(structurePlanDeletedPath("src/lib/help.js kaynak=fix-plan yedek=/b")).toBeNull();
    expect(structurePlanDeletedPath("public/docs/ silmelerle boşaldı, kaldırıldı kaynak=structure-plan")).toBeNull();
    expect(structurePlanDeletedPath("public/docs/x/ boş klasör kaldırıldı kaynak=structure-plan")).toBeNull();
  });

  it("modül diskte duruyorsa (silme henüz yapılmadı, ör. Faz 5) onay yok; geri yükleme tabanı yazar, geri koyma eskiyi", async () => {
    const state = await project();
    writeFileSync(join(dir, "src", "lib", "format.test.js"), FORMAT_AFTER);
    const r = await restoreOldTestLosses(state, new Set(["src/lib/format.test.js"]));
    expect(r.restored.map((x) => x.file)).toEqual(["src/lib/format.test.js"]);
    expect(readFileSync(join(dir, "src", "lib", "format.test.js"), "utf-8")).toBe(FORMAT_TEST);
    await putBackRestoredOldTests(dir, r.restored);
    expect(readFileSync(join(dir, "src", "lib", "format.test.js"), "utf-8")).toBe(FORMAT_AFTER);
    expect((await restoreOldTestLosses(state, new Set(["other.test.js"]))).restored).toEqual([]);
    expect((await readAuditLog(dir)).some((e) => e.event === OLD_TEST_PLAN_DELETE_APPROVED_EVENT)).toBe(false);
  });
});

describe("akış sonu ve faz bağlantıları (kaynak)", () => {
  it("Faz 17: hükümden önce geri yükle ve koş; kırmızı → Faz 17 düşer, var olan onarım yolu", () => {
    const fn = src("index.ts").slice(src("index.ts").indexOf("async function runPostReviewCheck("));
    expect(fn.indexOf("const restored = await restoreOldTestsAndRerun(stateIn);")).toBeGreaterThan(0);
    expect(fn).toContain('if (restored.kind === "red") { await failPhase(17, { lastFailReason: restored.reason, lastFailEscalatable: false }); return "stopped"; }');
    expect(fn.indexOf("const restored = await restoreOldTestsAndRerun(stateIn);")).toBeLessThan(fn.indexOf("const base = state.risk_review_base;"));
    const rg = src("regression-guard.ts");
    expect(rg).toContain("await putBackRestoredOldTests(root, r.restored);");
    expect(rg).toContain("if (run.code === 0) {");
  });
  it("Faz 5 kendi değiştirdiği eski testi geri alır; Faz 8 ilk dilim boş kümeyle başlar", () => {
    expect(src("phase-5.ts")).toContain("const r = changed === null ? null : await restoreOldTestLosses(this.state, new Set(phase5FileStateChanges(changed)), (f) => readSnapshotFile(snap, root, f));");
    expect(src("phase-5.ts")).toContain("if (snap === undefined) return;");
    expect(src("phase-8.ts")).toContain("const oldBefore = await this.oldTestLossKeys().then((k) => (firstPending && k ? new Set<string>() : k));");
  });
  it("Faz 9 gerileme girdisi istek tabanını söyler; taban yoksa satır yok", () => {
    const inputs: RegressionInputs = { dependents: [], dependentsTruncated: false, deletedProd: [], oldTests: [], oldTestsBaseRef: "abc123" };
    expect(renderRegressionInputs(inputs)).toContain("`git show abc123:./<path>` (compare with that, NOT HEAD");
    expect(renderRegressionInputs({ ...inputs, oldTestsBaseRef: undefined })).not.toContain("git show");
  });
  it("kılavuz görüntüsü ve verisi yalnız uygulama kaynağı onları anıyorsa üretilir", () => {
    expect(src("guide-shots.ts")).toContain("if (!(await appSourceMentions(state.project_root, GUIDE_SHOTS_TOKEN))) {");
    expect(src("living-docs.ts")).toContain('if (await appSourceMentions(state.project_root, "help-pages.json"))');
  });
});

describe("uygulama kaynağı anıyor mu", () => {
  it("test dışı kaynak anarsa true; yalnız test, belge ya da görüntü anarsa false", async () => {
    mkdirSync(join(dir, "src"), { recursive: true });
    mkdirSync(join(dir, "tests"), { recursive: true });
    writeFileSync(join(dir, "tests", "removed.test.js"), 'expect(html).not.toContain("guide-shots");\n');
    writeFileSync(join(dir, "README.md"), "guide-shots\n");
    expect(await appSourceMentions(dir, "guide-shots")).toBe(false);
    writeFileSync(join(dir, "src", "help.js"), "export const shotUrl = (l, r) => `/docs/guide-shots/${l}/${r}.png`;\n");
    expect(await appSourceMentions(dir, "guide-shots")).toBe(true);
  });
});

describe("boş klasör (denetimli silme)", () => {
  const open = { writable: () => true, frozen: new Set<string>() };
  let backup = "";
  beforeEach(() => {
    backup = mkdtempSync(join(tmpdir(), "mycl-281-bk-"));
  });
  afterEach(() => rmSync(backup, { recursive: true, force: true }));
  const snap = () => ({ method: "copy" as const, dir: backup, takenAt: 1 });

  it("silmelerle boşalan üst klasörler kalkar; kök düzeyi ve dolu klasör kalır", async () => {
    for (const d of [dir, backup]) {
      mkdirSync(join(d, "public", "docs", "guide-shots", "tr"), { recursive: true });
      writeFileSync(join(d, "public", "docs", "guide-shots", "tr", "a.png"), "png");
      writeFileSync(join(d, "public", "docs", "help-pages.json"), "{}");
    }
    writeFileSync(join(dir, "public", "favicon.ico"), "i");
    const r = await applyPlannedDeletions({
      projectRoot: dir,
      items: [
        { path: "public/docs/guide-shots/tr/a.png", source: "structure-plan" },
        { path: "public/docs/help-pages.json", source: "structure-plan" },
      ],
      check: open,
      backup: snap(),
      phase: 8,
    });
    expect(r.deleted).toEqual(["public/docs/guide-shots/tr/a.png", "public/docs/help-pages.json"]);
    expect(r.removedDirs).toEqual(["public/docs/guide-shots/tr", "public/docs/guide-shots", "public/docs"]);
    expect(existsSync(join(dir, "public"))).toBe(true);
    const ev = (await readAuditLog(dir)).filter((e) => e.event === PLANNED_DELETE_EVENT).map((e) => String(e.detail));
    expect(ev).toContain("public/docs/guide-shots/tr/ silmelerle boşaldı, kaldırıldı kaynak=structure-plan");
  });

  it("planın bildirdiği boş klasör (içinde yalnız boş klasörler) kalkar; bağlantı ya da dosya varsa reddedilir", async () => {
    mkdirSync(join(dir, "public", "docs", "guide-shots", "en"), { recursive: true });
    const ok = await applyPlannedDeletions({ projectRoot: dir, items: [{ path: "public/docs/guide-shots", source: "fix-plan" }], check: open, backup: snap(), phase: 9 });
    expect(ok.removedDirs).toContain("public/docs/guide-shots");
    expect(existsSync(join(dir, "public", "docs", "guide-shots"))).toBe(false);
    mkdirSync(join(dir, "public", "x"), { recursive: true });
    symlinkSync(join(dir, "public"), join(dir, "public", "x", "link"));
    const no = await applyPlannedDeletions({ projectRoot: dir, items: [{ path: "public/x", source: "fix-plan" }], check: open, backup: snap(), phase: 9 });
    expect(no.refused[0]!.reason).toContain("klasör boş değil");
    expect(existsSync(join(dir, "public", "x"))).toBe(true);
  });
});

describe("aynı eski beklenti bir istekte bir kez sorulur", () => {
  it("aynı dosya ve aynı eski beklenti için önceki karar kullanılır, soru çıkmaz; yeni kayıp kayda yazılır", async () => {
    const state = { project_root: dir, iteration_count: 1 } as unknown as State;
    await appendBehaviorConsent(dir, {
      ts: 1,
      iteration: 1,
      sig: "old-test:tests/theme-removed.test.js",
      decision: "yes",
      scope: "old-test-change",
      priorStatement: "menüde /kilavuz bağlantısı bulunur",
      featureFiles: [],
      testFiles: ["tests/theme-removed.test.js"],
      approvedLoss: ["for ( const href of [ \"/kilavuz\" ] ) {"],
    });
    const d = await askOldTestChangeConsent(state, {} as MyclConfig, {
      file: "tests/theme-removed.test.js",
      oldExpectation: "menüde /kilavuz bağlantısı bulunur",
      newBehavior: "kılavuz yok",
      approvedLoss: ["for ( const path of [ \"/kilavuz\" ] ) {"],
    });
    expect(d).toBe("yes");
    expect(vi.mocked(emitAskq)).not.toHaveBeenCalled();
    const recs = (await readBehaviorConsent(dir)).filter((r) => r.sig === "old-test:tests/theme-removed.test.js");
    expect(recs.map((r) => r.approvedLoss)).toEqual([["for ( const href of [ \"/kilavuz\" ] ) {"], ["for ( const path of [ \"/kilavuz\" ] ) {"]]);
  });
});
