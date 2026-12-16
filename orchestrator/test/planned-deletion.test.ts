// Prompt 279 (deneme 298): ajanların meşru silme yolu yoktu (kabukta `rm` kapalı); "Yardım düğmesini kaldır" işi öksüz kalan
// HelpButton.jsx silinemediği için Faz 8'de kaldı. Tek silme yolu: plan bildirir (yapı planı `delete`, onarım planı
// `MYCL_DELETE`), MyCL yedekten sonra ve ajandan önce, yazma sınırı ve donmuş dosya denetimiyle siler.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codeText, oneLine } from "./helpers/source-text.js";

vi.mock("../src/ipc.js", async (orig) => ({ ...(await orig<typeof import("../src/ipc.js")>()), emitChatMessage: vi.fn() }));

import { readAuditLog } from "../src/audit.js";
import {
  applyPlannedDeletions,
  deletionRefusal,
  fixDeleteNote,
  fixPhaseForDeletion,
  RISK_DELETE_RULE,
  kindForPlanWithDeletion,
  parseDeleteMarkers,
  PLANNED_DELETE_EVENT,
  PLANNED_DELETE_REFUSED_EVENT,
} from "../src/planned-deletion.js";
import {
  DELETE_TAG,
  phase5Share,
  plannedDeletionLines,
  structurePlanChatLine,
  structurePlanCoverage,
  structurePlanCoverageDetail,
  structurePlanForAgent,
  testsForFile,
  validateStructurePlan,
  type StructurePlan,
} from "../src/structure-plan.js";
import { productionFiles } from "../src/phase-8-local-writer.js";
import { isWriteAllowedRel } from "../src/tool-handlers.js";

const src = (rel: string) => oneLine(codeText(readFileSync(new URL(`../src/${rel}`, import.meta.url), "utf-8")));
const open = { writable: () => true, frozen: new Set<string>() };

describe("onarım planı bildirimi (MYCL_DELETE)", () => {
  it("satır başında ve satır içinde okunur; ters tırnak, ./ ve sondaki noktalama atılır; tekrar atılır", () => {
    const plan = "Plan:\n1) MYCL_DELETE: src/components/HelpButton.jsx\n- MYCL_DELETE: `./src/a.css`.\nthen MYCL_DELETE: src/x.js; MYCL_DELETE: src/components/HelpButton.jsx";
    expect(parseDeleteMarkers(plan)).toEqual(["src/components/HelpButton.jsx", "src/a.css", "src/x.js"]);
    expect(parseDeleteMarkers("Delete the unused file src/a.jsx")).toEqual([]);
  });
  it("silen plan arayüz ince ayarına gitmez: ui-only → backend-only; öteki türler aynen", () => {
    const plan = "Remove the orphan.\nMYCL_DELETE: src/components/HelpButton.jsx";
    expect(kindForPlanWithDeletion("ui-only", plan)).toBe("backend-only");
    expect(kindForPlanWithDeletion("ui-only", "Change the button colour in src/App.css")).toBe("ui-only");
    expect(kindForPlanWithDeletion("full-stack", plan)).toBe("full-stack");
    expect(kindForPlanWithDeletion("new-iteration", plan)).toBe("new-iteration");
  });
  it("kablolama: Faz 0 türü onarım metninden düzeltir; şema satırı anlatır", () => {
    const p0 = src("phase-0.ts");
    expect(p0).toContain("planKind: kindForPlanWithDeletion(planKind, planSummary),");
    expect(p0).toContain("To delete a file add one line per file: `MYCL_DELETE: <path relative to the project root>`");
  });
  it("düzeltme notu: MyCL siler, ajan başka yolla denemez", () => {
    const n = fixDeleteNote(["src/a.jsx"]);
    expect(n).toContain("src/a.jsx");
    expect(n).toContain("sen başlamadan yedekli siler");
    expect(n).toContain("başka yolla da deneme");
  });
});

describe("silme denetimi (saf)", () => {
  it("yol kuralı, yazma sınırı ve donmuş dosya", () => {
    expect(deletionRefusal("src/a.jsx", open)).toBeNull();
    expect(deletionRefusal("../x.js", open)).toContain("yol kuralı");
    expect(deletionRefusal("/etc/passwd", open)).toContain("yol kuralı");
    expect(deletionRefusal(".mycl/state.json", open)).toContain("yol kuralı");
    expect(deletionRefusal(".git/HEAD", open)).toContain("yol kuralı");
    expect(deletionRefusal("node_modules/a/index.js", open)).toContain("yol kuralı");
    expect(deletionRefusal("src/a.jsx", { writable: () => false, frozen: new Set() })).toContain("yazma sınırı");
    expect(deletionRefusal("src/a.jsx", { writable: () => true, frozen: new Set(["src/a.jsx"]) })).toContain("dondurdu");
  });
  it("gerçek yazma sınırı: ajan talimat dosyası silinemez", () => {
    const ctx = { project_root: "/p" };
    expect(deletionRefusal("CLAUDE.md", { writable: (r) => isWriteAllowedRel(r, ctx), frozen: new Set() })).not.toBeNull();
    expect(deletionRefusal("src/a.jsx", { writable: (r) => isWriteAllowedRel(r, ctx), frozen: new Set() })).toBeNull();
  });
});

describe("silme (disk, yedek, kayıt)", () => {
  let root: string;
  let backup: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "mycl-279-"));
    backup = mkdtempSync(join(tmpdir(), "mycl-279-bk-"));
    mkdirSync(join(root, "src", "dir"), { recursive: true });
    mkdirSync(join(backup, "src"), { recursive: true });
    writeFileSync(join(root, "src", "a.jsx"), "export default 1;\n");
    writeFileSync(join(backup, "src", "a.jsx"), "export default 1;\n");
    writeFileSync(join(root, "src", "new.js"), "x\n");
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(backup, { recursive: true, force: true });
  });
  const snap = () => ({ method: "copy" as const, dir: backup, takenAt: 1 });

  it("yedekteki dosya silinir ve kayda düşer; zaten yoksa not", async () => {
    const r = await applyPlannedDeletions({
      projectRoot: root,
      items: [
        { path: "src/a.jsx", source: "fix-plan" },
        { path: "src/gone.jsx", source: "fix-plan" },
      ],
      check: open,
      backup: snap(),
      phase: 8,
    });
    expect(r).toEqual({ deleted: ["src/a.jsx"], removedDirs: [], absent: ["src/gone.jsx"], refused: [] });
    expect(existsSync(join(root, "src", "a.jsx"))).toBe(false);
    const ev = (await readAuditLog(root)).filter((e) => e.event === PLANNED_DELETE_EVENT).map((e) => e.detail);
    expect(ev[0]).toContain("src/a.jsx kaynak=fix-plan yedek=");
    expect(ev[1]).toContain("src/gone.jsx zaten yok");
  });
  it("yedek yok, dosya yedekte yok, klasör, kural ihlali → silinmez, red kaydı", async () => {
    const r1 = await applyPlannedDeletions({ projectRoot: root, items: [{ path: "src/a.jsx", source: "structure-plan" }], check: open, backup: { method: "none" }, phase: 8 });
    expect(r1.refused[0]!.reason).toContain("yedek alınamadı");
    const r2 = await applyPlannedDeletions({ projectRoot: root, items: [{ path: "src/new.js", source: "structure-plan" }], check: open, backup: snap(), phase: 8 });
    expect(r2.refused[0]!.reason).toContain("yedekte yok");
    writeFileSync(join(root, "src", "dir", "keep.js"), "x\n"); // prompt 281: boş klasör kaldırılır, dolu klasör reddedilir
    const r3 = await applyPlannedDeletions({ projectRoot: root, items: [{ path: "src/dir", source: "structure-plan" }], check: open, backup: snap(), phase: 8 });
    expect(r3.refused[0]!.reason).toContain("klasör boş değil");
    const r4 = await applyPlannedDeletions({ projectRoot: root, items: [{ path: "../x", source: "fix-plan" }], check: open, backup: snap(), phase: 8 });
    expect(r4.refused[0]!.reason).toContain("yol kuralı");
    expect(existsSync(join(root, "src", "a.jsx"))).toBe(true);
    expect(existsSync(join(root, "src", "new.js"))).toBe(true);
    const refused = (await readAuditLog(root)).filter((e) => e.event === PLANNED_DELETE_REFUSED_EVENT);
    expect(refused).toHaveLength(4);
  });
});

describe("yapı planında delete eylemi", () => {
  const plan: StructurePlan = {
    files: [
      { path: "src/Layout.jsx", action: "modify", acs: ["AC1"], purpose: "drop the help button", adds: [] },
      { path: "src/HelpButton.jsx", action: "delete", acs: ["AC1"], purpose: "the removed feature's component", adds: [] },
      { path: "tests/help.test.js", action: "create", acs: ["AC1"], purpose: "proves removal", adds: [] },
    ],
    dependencies: [],
  };
  it("doğrulama: silinecek dosya diskte olmalı ve ad eklemez; silinen test ölçüt testi sayılmaz", () => {
    const onDisk = (p: string) => p !== "tests/help.test.js" && p !== "src/missing.jsx";
    expect(validateStructurePlan(plan, { acIds: ["AC1"], onDisk }).ok).toBe(true);
    const bad = validateStructurePlan(
      { files: [...plan.files, { path: "src/missing.jsx", action: "delete", acs: ["AC1"], purpose: "x", adds: ["y"] }], dependencies: [] },
      { acIds: ["AC1"], onDisk },
    );
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.errors.join("\n")).toContain('action is "delete" but the file does not exist');
      expect(bad.errors.join("\n")).toContain('a file with action "delete" can not add names');
    }
    const onlyDeletedTest = validateStructurePlan(
      { files: [{ path: "tests/old.test.js", action: "delete", acs: ["AC1"], purpose: "x", adds: [] }], dependencies: [] },
      { acIds: ["AC1"], onDisk: () => true },
    );
    expect(onlyDeletedTest.ok).toBe(false);
  });
  it("Faz 5 payına girmez, Faz 8'e bırakılan listede etiketli; Faz 8 istemi silme bölümünü taşır", () => {
    const share = phase5Share(plan, () => true);
    expect(share.own.map((f) => f.path)).toEqual(["src/Layout.jsx"]);
    const p5 = structurePlanForAgent(plan, { iteration_started_at: 1 }, share);
    expect(p5).toContain(`- src/HelpButton.jsx${DELETE_TAG} [AC1]`);
    expect(p5).not.toContain("Files MyCL deletes before you start");
    const p8 = structurePlanForAgent(plan, { iteration_started_at: 1 });
    expect(p8).toContain("Files MyCL deletes before you start");
    expect(p8).toContain("- src/HelpButton.jsx [AC1] — the removed feature's component");
    expect(plannedDeletionLines(plan.files.filter((f) => f.action !== "delete"))).toBe("");
  });
  it("kapsam ölçümü: planlı silme plan dışı sayılmaz, yapılmadıysa dokunulmamış", () => {
    const done = structurePlanCoverage(plan, [{ path: "src/Layout.jsx", status: "M" }, { path: "src/HelpButton.jsx", status: "D" }], () => null);
    expect(done).toMatchObject({ delete_done: 1, delete_planned: 1, outside: [] });
    expect(structurePlanCoverageDetail(done)).toContain("delete=1/1 ");
    const notDone = structurePlanCoverage(plan, [{ path: "src/Layout.jsx", status: "M" }], () => null);
    expect(notDone.untouched).toContain("src/HelpButton.jsx");
  });
  it("ileti, yerel yazar ve test listesi silinecek dosyayı yazılacak dosya saymaz", () => {
    expect(structurePlanChatLine(plan)).toContain("1 dosya değişecek, 1 yeni dosya, 1 dosya silinecek");
    expect(productionFiles(plan).map((f) => f.path)).toEqual(["src/Layout.jsx"]);
    const withDeletedTest: StructurePlan = { ...plan, files: [...plan.files, { path: "tests/old.test.js", action: "delete", acs: ["AC1"], purpose: "x", adds: [] }] };
    expect(testsForFile(withDeletedTest, plan.files[0]!).map((f) => f.path)).toEqual(["tests/help.test.js"]);
  });
});

describe("Faz 8 kablolaması", () => {
  const p8 = src("phase-8.ts");
  it("ana geçişin faz başı yedeği tutulur; silme yedekten ve temelden sonra, ajandan önce", () => {
    expect(p8).toContain("if (!this.isFixMode) this.phaseStartSnap = await snapshotAttemptStart(this.state.project_root, Date.now());");
    expect(p8).toContain('this.fixPassStartTs = Date.now(); if (!(await this.runPlannedDeletions(toolCtx))) return "fail";');
    expect(p8.indexOf("this.baselineCmd = baseCmd;")).toBeLessThan(p8.indexOf("if (!(await this.runPlannedDeletions(toolCtx)))"));
    expect(p8.indexOf("if (!(await this.runPlannedDeletions(toolCtx)))")).toBeLessThan(p8.indexOf("const outcome = await this.base.run();"));
  });
  it("kaynaklar: düzeltme kipinde onarım planı, ana geçişte yapı planı; yedek kipine göre; red fazı düşürür", () => {
    expect(p8).toContain('this.fixDeletePaths = parseDeleteMarkers(this.state.pending_backend_fix ?? "");');
    const fn = p8.slice(p8.indexOf("private async runPlannedDeletions("), p8.indexOf("private async rollbackFixIfNeeded("));
    expect(fn).toContain('.filter((f) => f.action === "delete")');
    expect(fn).toContain("check: { writable: (rel) => isWriteAllowedRel(rel, toolCtx), frozen: frozenFilesOfIteration() }");
    expect(fn).toContain("backup: this.isFixMode ? this.fixSnapshot : this.phaseStartSnap,");
    expect(fn).toContain("this.lastFailReason = `planned file deletion refused:");
  });
});

// Prompt 280 (deneme 299): Faz 9 bulgusu "HelpButton.jsx'i sil" diyordu ama işaret satırı yoktu; risk düzeltmesi Faz 8 düzeltme
// kipinde dört kez boşa döndü. Bulgu yazarı satırı yazar; silen bulgu Faz 8'e yönlenir; Faz 8'in var olan silme yolu siler.
describe("Faz 9 risk düzeltmesi silme bildirir", () => {
  it("silen bulgu kod düzeltmesine (Faz 8) gider; öteki bulgular aynen", () => {
    expect(fixPhaseForDeletion("ui", "MYCL_DELETE: src/components/HelpButton.jsx\nOrphaned component")).toBe("code");
    expect(fixPhaseForDeletion(undefined, "MYCL_DELETE: src/a.jsx")).toBe("code");
    expect(fixPhaseForDeletion("ui", "Fix by deleting the orphaned src/components/HelpButton.jsx")).toBe("ui");
    expect(fixPhaseForDeletion("db", undefined)).toBe("db");
  });
  it("kural bulgu yazarının iki yolunda da var (tartışmalı inceleme istemi, tek ajan şablonu)", () => {
    expect(RISK_DELETE_RULE).toContain("START detail with one line per file: `MYCL_DELETE: <path relative to the project root>`");
    const debate = src("phase-9-debate-review.ts");
    expect(debate).toContain("`- ${RISK_DELETE_RULE}\\n` +");
    const tpl = readFileSync(new URL("../../assets/templates/phase-09-risk.md", import.meta.url), "utf-8");
    expect(tpl).toContain("START the decision's detail with one line per file: `MYCL_DELETE: <path relative to the project root>`");
  });
  it("kablolama: yönlendirme bulgunun ayrıntısına bakar; metin Faz 8 düzeltme kipine `pending_backend_fix` olarak gider", () => {
    const idx = src("index.ts");
    expect(idx).toContain("const route = resolveRiskFixTarget(fixPhaseForDeletion(f.fix_phase, f.detail), {");
    expect(idx).toContain("pending_backend_fix: passText");
    expect(src("phase-8.ts")).toContain('this.fixDeletePaths = parseDeleteMarkers(this.state.pending_backend_fix ?? "");');
  });
  it("Faz 8 ajanına tutulmayan söz verilmez: raporda bildirilen silme bu geçişte yapılmaz", () => {
    const tpl = readFileSync(new URL("../../assets/templates/phase-08-tdd.md", import.meta.url), "utf-8");
    expect(tpl).toContain("MyCL does not delete it during your pass");
    expect(tpl).not.toContain("repair plan deletes it with a `MYCL_DELETE: <path>` line");
    expect(fixDeleteNote(["a.js"])).toContain("MyCL o dosyayı bu geçişte silmez");
  });
});
