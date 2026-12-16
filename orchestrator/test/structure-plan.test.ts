// Prompt 180: yapı planı — spec onaylandıktan sonra, kod yazılmadan önce değişecek ve yeni açılacak dosyalar; MyCL doğrular,
// mühürler, Faz 5 / Faz 8 ajanına iş paketi yerine verir ve istek sonunda plana uyumu ölçer (hükme etkisi yok).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codeText, oneLine } from "./helpers/source-text.js";

const { backendMock, stackMock } = vi.hoisted(() => ({ backendMock: vi.fn(() => "cli"), stackMock: vi.fn(() => "node-npm") }));
vi.mock("../src/config.js", async (orig) => ({ ...(await orig<typeof import("../src/config.js")>()), backendForRole: backendMock }));
vi.mock("../src/intent-router/handlers/command.js", async (orig) => ({
  ...(await orig<typeof import("../src/intent-router/handlers/command.js")>()),
  detectStack: stackMock,
}));
vi.mock("../src/escalation.js", async (orig) => ({
  ...(await orig<typeof import("../src/escalation.js")>()),
  escalatedModelEffort: () => ({ modelId: "m", modelLabel: "M", effort: "high" }),
}));
vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: vi.fn(),
  emitClaudeStream: vi.fn(),
  emitPhaseRunning: vi.fn(),
  emitPhaseIdle: vi.fn(),
}));

import { readAuditLog } from "../src/audit.js";
import { emitChatMessage } from "../src/ipc.js";
import type { MyclConfig } from "../src/config.js";
import { computeVerdict } from "../src/harness-verdict.js";
import { workPacketForAgent } from "../src/phase-3.js";
import type { State } from "../src/types.js";
import {
  agentFileListSection,
  obtainStructurePlan,
  phase5Share,
  runStructurePlanStep,
  sealedStructurePlan,
  sealStructurePlan,
  STRUCTURE_PLAN_COVERAGE_EVENT,
  STRUCTURE_PLAN_EVENT,
  STRUCTURE_PLAN_MAX_FILES,
  STRUCTURE_PLAN_MAX_REPAIRS,
  STRUCTURE_PLAN_NONE_EVENT,
  STRUCTURE_PLAN_REL,
  structurePlanChatLine,
  structurePlanCoverage,
  structurePlanCoverageDetail,
  structurePlanEventDetail,
  structurePlanForAgent,
  structurePlanHash,
  structurePlanPrecondition,
  validateStructurePlan,
  workPacketForPlanner,
  JOB_DEFINITION_HEADINGS,
  jobDefinitionText,
  planHasJobFields,
  testsForFile,
  PHASE5_OLD_TEST_RULE,
  type StructurePlan,
} from "../src/structure-plan.js";

const ITER = 1_700_000_000_000;
const AC = ["AC1", "AC2"];
const disk = new Set(["src/app.js", "test/app.test.js"]);
const onDisk = (p: string) => disk.has(p);
const ctx = { acIds: AC, onDisk };

const file = (o: Record<string, unknown> = {}) => ({ path: "src/app.js", action: "modify", acs: ["AC1", "AC2"], purpose: "wire it", adds: [], ...o });
const testFile = (o: Record<string, unknown> = {}) => ({ path: "test/app.test.js", action: "modify", acs: ["AC1", "AC2"], purpose: "tests", ...o });
const raw = (files: unknown[], deps: unknown = []) => ({ kind: "structure_plan", files, dependencies: deps });
const errs = (r: ReturnType<typeof validateStructurePlan>) => (r.ok ? [] : r.errors);

const PLAN: StructurePlan = {
  files: [
    { path: "src/app.js", action: "modify", acs: ["AC1"], purpose: "wire", adds: [] },
    { path: "src/feature.js", action: "create", acs: ["AC1", "AC2"], purpose: "feature", adds: ["makeFeature", "FEATURE_KEY"] },
    { path: "test/feature.test.js", action: "create", acs: ["AC1", "AC2"], purpose: "tests", adds: [] },
  ],
  dependencies: [{ name: "left-pad", purpose: "padding" }],
};

describe("doğrulama (a–g)", () => {
  it("geçerli örnek; adds ve dependencies verilmemişse boş", () => {
    const r = validateStructurePlan({ kind: "structure_plan", files: [file(), testFile()] }, ctx);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.plan.files[1]!.adds).toEqual([]);
      expect(r.plan.dependencies).toEqual([]);
    }
  });
  it("(a) en az bir, en çok STRUCTURE_PLAN_MAX_FILES dosya", () => {
    expect(STRUCTURE_PLAN_MAX_FILES).toBe(40);
    expect(errs(validateStructurePlan(raw([]), ctx))).toContain("files must list at least one file");
    const many = Array.from({ length: 41 }, (_, i) => ({ path: `src/f${i}.js`, action: "create", acs: ["AC1"], purpose: "p" }));
    expect(errs(validateStructurePlan(raw([...many]), ctx)).some((e) => e.includes("at most 40"))).toBe(true);
  });
  it("(b) yol kuralları", () => {
    for (const p of ["/abs/x.js", "src\\x.js", "../x.js", "src/../x.js", "./x.js", ".mycl/x.json", "devs/a.md", ".git/config", "node_modules/a/b.js", " src/x.js"]) {
      const e = errs(validateStructurePlan(raw([file({ path: p, action: "create" }), testFile()]), ctx));
      expect(e.some((x) => x.includes(`(${p})`)), p).toBe(true);
    }
  });
  it("(c) aynı yol iki kez", () => {
    expect(errs(validateStructurePlan(raw([file(), file(), testFile()]), ctx)).some((e) => e.endsWith("duplicate path"))).toBe(true);
  });
  it("(d) modify diskte olmalı, create olmamalı", () => {
    expect(errs(validateStructurePlan(raw([file({ path: "src/new.js" }), testFile()]), ctx)).some((e) => e.includes('use "create"'))).toBe(true);
    expect(errs(validateStructurePlan(raw([file({ action: "create" }), testFile()]), ctx)).some((e) => e.includes('use "modify"'))).toBe(true);
    expect(errs(validateStructurePlan(raw([file({ action: "rewrite" }), testFile()]), ctx)).some((e) => e.includes('"modify", "create" or "delete"'))).toBe(true);
  });
  it("(e) acs boş olamaz, bilinmeyen ad olamaz, her ad en az bir dosyada", () => {
    expect(errs(validateStructurePlan(raw([file({ acs: [] }), testFile()]), ctx)).some((e) => e.includes("acs must be a non-empty array"))).toBe(true);
    expect(errs(validateStructurePlan(raw([file({ acs: ["AC9"] }), testFile()]), ctx)).some((e) => e.includes("unknown acceptance criterion id AC9"))).toBe(true);
    const e = errs(validateStructurePlan(raw([file({ acs: ["AC1"] }), testFile({ acs: ["AC1"] })]), ctx));
    expect(e).toContain("acceptance criterion AC2 is not tied to any file");
  });
  it("(f) her ad en az bir test dosyasında", () => {
    const e = errs(validateStructurePlan(raw([file(), testFile({ acs: ["AC1"] })]), ctx));
    expect(e).toContain("acceptance criterion AC2 is not tied to any test file");
  });
  it("(g) amaç boş olamaz; adds ve dependencies biçimi", () => {
    expect(errs(validateStructurePlan(raw([file({ purpose: " " }), testFile()]), ctx)).some((e) => e.includes("purpose must be"))).toBe(true);
    expect(errs(validateStructurePlan(raw([file({ adds: [""] }), testFile()]), ctx)).some((e) => e.includes("adds must be"))).toBe(true);
    expect(errs(validateStructurePlan(raw([file(), testFile()], "x"), ctx))).toContain("dependencies must be an array");
    expect(errs(validateStructurePlan(raw([file(), testFile()], [{ name: "a" }]), ctx))).toContain("dependencies[0] must have a non-empty name and purpose");
  });
});

describe("onarım döngüsü (sahte çağrı)", () => {
  const good = "```json\n" + JSON.stringify(raw([file(), testFile()])) + "\n```";
  const bad = "```json\n" + JSON.stringify(raw([file({ acs: ["AC1"] }), testFile({ acs: ["AC1"] })])) + "\n```";
  const run = (texts: Array<string | { error: string }>, aborted?: () => boolean) => {
    const calls: string[] = [];
    let i = 0;
    const p = obtainStructurePlan({
      call: async (m) => {
        calls.push(m);
        const t = texts[i++]!;
        return typeof t === "string" ? { ok: true, text: t } : { ok: false, text: "", error: t.error };
      },
      validate: (r) => validateStructurePlan(r, ctx),
      aborted,
    });
    return { p, calls };
  };
  it("sınır iki onarım", () => expect(STRUCTURE_PLAN_MAX_REPAIRS).toBe(2));
  it("0, 1, 2 onarımla geçerli plan", async () => {
    for (const n of [0, 1, 2]) {
      const h = run([...Array.from({ length: n }, () => bad), good]);
      const r = await h.p;
      expect(r.kind).toBe("ok");
      expect(r.repairs).toBe(n);
      expect(h.calls).toHaveLength(n + 1);
    }
  });
  it("onarım iletisi önceki bloğu ve hataları taşır", async () => {
    const h = run([bad, good]);
    await h.p;
    expect(h.calls[1]).toContain("Previous block:");
    expect(h.calls[1]).toContain("- acceptance criterion AC2 is not tied to any file");
    expect(h.calls[1]).toContain("write only the corrected structure_plan JSON block");
  });
  it("üç geçersiz blok → üçüncü onarım yok, plan yok, neden ilk hata", async () => {
    const h = run([bad, bad, bad, good]);
    const r = await h.p;
    expect(h.calls).toHaveLength(3);
    expect(r).toEqual({ kind: "none", reason: "plan geçersiz: acceptance criterion AC2 is not tied to any file", repairs: 2 });
  });
  it("çağrı düşerse ya da blok yoksa onarım denenmez", async () => {
    const a = run([{ error: "timeout" }]);
    expect(await a.p).toMatchObject({ kind: "none", reason: "plan çağrısı düştü: timeout" });
    expect(a.calls).toHaveLength(1);
    const b = run(["no json here"]);
    expect((await b.p).kind).toBe("none");
    expect(b.calls).toHaveLength(1);
  });
  it("iptal → yeni çağrı başlamaz", async () => {
    let stop = false;
    const first: string[] = [];
    const p = obtainStructurePlan({
      call: async (m) => {
        first.push(m);
        stop = true;
        return { ok: true, text: bad };
      },
      validate: (r) => validateStructurePlan(r, ctx),
      aborted: () => stop,
    });
    expect(await p).toMatchObject({ kind: "none", reason: "durduruldu" });
    expect(first).toHaveLength(1);
    // süren çağrı sırasında durduruldu ve çağrı geçerli blok döndürdü → yine plan yok
    let stopped = false;
    const late = await obtainStructurePlan({
      call: async () => {
        stopped = true;
        return { ok: true, text: good };
      },
      validate: (r) => validateStructurePlan(r, ctx),
      aborted: () => stopped,
    });
    expect(late).toMatchObject({ kind: "none", reason: "durduruldu", repairs: 0 });
    const none = vi.fn();
    expect(await obtainStructurePlan({ call: none, validate: (r) => validateStructurePlan(r, ctx), aborted: () => true })).toMatchObject({ kind: "none" });
    expect(none).not.toHaveBeenCalled();
  });
});

describe("mühür, ajan bölümü, ölçüm", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "mycl-structure-plan-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const st = (o: Partial<State> = {}) => ({ project_root: root, iteration_started_at: ITER, spec_hash: "h1", ...o }) as State;

  it("mühür: aynı yineleme ve spec → plan; yineleme, spec_hash ya da mühür tutmazsa null", async () => {
    const seal = await sealStructurePlan(root, ITER, "h1", PLAN);
    expect(seal.hash).toBe(structurePlanHash(PLAN));
    const disk = JSON.parse(readFileSync(join(root, STRUCTURE_PLAN_REL), "utf-8"));
    expect(disk).toMatchObject({ version: 1, iteration_started_at: ITER, spec_hash: "h1", hash: seal.hash });
    expect((await sealedStructurePlan(st({ structure_plan: seal })))?.files).toEqual(PLAN.files);
    expect(await sealedStructurePlan(st({ structure_plan: seal, iteration_started_at: ITER + 1 }))).toBeNull();
    expect(await sealedStructurePlan(st({ structure_plan: seal, spec_hash: "h2" }))).toBeNull();
    expect(await sealedStructurePlan(st())).toBeNull();
    writeFileSync(join(root, STRUCTURE_PLAN_REL), JSON.stringify({ ...disk, dependencies: [] }));
    expect(await sealedStructurePlan(st({ structure_plan: seal }))).toBeNull();
    await sealedStructurePlan(st({ structure_plan: seal }));
    const notes = (await readAuditLog(root)).filter((e) => e.event === STRUCTURE_PLAN_NONE_EVENT);
    expect(notes).toHaveLength(1);
    expect(notes[0]!.detail).toBe('reason="mühür tutmuyor"');
  });
  it("mühür sıralamadan bağımsız (anahtar sırası)", () => {
    const shuffled = { dependencies: PLAN.dependencies.map((d) => ({ purpose: d.purpose, name: d.name })), files: PLAN.files };
    expect(structurePlanHash(shuffled)).toBe(structurePlanHash(PLAN));
  });
  it("ajan bölümü: plan metni; plan yoksa iş paketi bölümüyle birebir", async () => {
    const t = structurePlanForAgent(PLAN, { iteration_started_at: ITER });
    expect(t).toContain("## Structure plan (sealed by MyCL after spec approval)");
    expect(t).toContain("Files to modify:\n- src/app.js [AC1] — wire");
    expect(t).toContain("- src/feature.js [AC1, AC2] — feature (adds: makeFeature, FEATURE_KEY)");
    expect(t).toContain("New dependencies: left-pad (padding)");
    expect(t).toContain("`STRUCTURE DEVIATION: <path> — <why>`");
    const impact = {
      iteration_started_at: ITER, map: "ok", affected: [], touched_units: [], indirect_units: ["page:x"], old_tests: null,
      work_packet: { files: ["src/app.js"], old_tests: null, indirect_units: ["page:x"] },
    } as unknown as State["phase3_impact"];
    expect(structurePlanForAgent(PLAN, { iteration_started_at: ITER, phase3_impact: impact })).toContain(
      "Old tests covering them (importers and E2E tests): could not be computed (dependency graph unavailable)\nIndirectly affected units (names only): page:x\n",
    );
    const noPlan = st({ phase3_impact: impact });
    expect(await agentFileListSection(noPlan)).toBe(workPacketForAgent(noPlan));
    const seal = await sealStructurePlan(root, ITER, "h1", PLAN);
    const withPlan = st({ phase3_impact: impact, structure_plan: seal });
    expect(await agentFileListSection(withPlan)).toBe(structurePlanForAgent(PLAN, withPlan));
  });
  // Prompt 182 (deneme 154): Faz 5 planın tamamını alıyordu ve entegrasyon testi dahil dört dosyayı yazdı; Faz 8 yalnız onayladı.
  it("Faz 5 payı: test dosyası ve yazılamayan yol Faz 8'e; istisna yolu Faz 5'te; sıra korunur", () => {
    const plan: StructurePlan = {
      files: [
        { path: "src/api/users.js", action: "modify", acs: ["AC1"], purpose: "api", adds: [] },
        { path: "src/pages/Home.jsx", action: "modify", acs: ["AC1"], purpose: "page", adds: [] },
        { path: "tests/integration/x.test.ts", action: "create", acs: ["AC1"], purpose: "tests", adds: [] },
        { path: "src/api/auth/login.js", action: "create", acs: ["AC2"], purpose: "login", adds: [] },
        { path: "src/lib/count.js", action: "create", acs: ["AC2"], purpose: "count", adds: [] },
      ],
      dependencies: [],
    };
    // Faz 5'in yazma denetimi yerine aynı biçimde karar veren sahte: src/api yasak, auth istisna
    const writable = (rel: string) => !rel.startsWith("src/api/") || rel.includes("/auth/");
    const s = phase5Share(plan, writable);
    expect(s.own.map((f) => f.path)).toEqual(["src/pages/Home.jsx", "src/api/auth/login.js", "src/lib/count.js"]);
    expect(s.later.map((f) => f.path)).toEqual(["src/api/users.js", "tests/integration/x.test.ts"]);
  });
  it("Faz 5 bölümü: bırakılan blok ve satırlar; bırakılan yoksa bugünkü metin; pay boşsa '- none' + blok", () => {
    const t = structurePlanForAgent(PLAN, { iteration_started_at: ITER }, phase5Share(PLAN, () => true));
    expect(t).toContain("Files to modify:\n- src/app.js [AC1] — wire\nFiles to create:\n- src/feature.js [AC1, AC2] — feature (adds: makeFeature, FEATURE_KEY)\n");
    expect(t).not.toContain("Files to create:\n- src/feature.js [AC1, AC2] — feature (adds: makeFeature, FEATURE_KEY)\n- test/feature.test.js");
    expect(t).toContain(
      "New dependencies: left-pad (padding)\nPlanned for Phase 8 (tests and backend — do NOT write or change these files now):\n- test/feature.test.js [AC1, AC2] — tests\n" + PHASE5_OLD_TEST_RULE + "Read the files to modify first.",
    );
    expect(t).toContain("`STRUCTURE DEVIATION: <path> — <why>`");
    const noTests: StructurePlan = { files: PLAN.files.slice(0, 2), dependencies: PLAN.dependencies };
    expect(structurePlanForAgent(noTests, { iteration_started_at: ITER }, phase5Share(noTests, () => true))).toBe(
      structurePlanForAgent(noTests, { iteration_started_at: ITER }),
    );
    const none = structurePlanForAgent(PLAN, { iteration_started_at: ITER }, phase5Share(PLAN, () => false));
    expect(none).toContain("Files to modify:\n- none\nFiles to create:\n- none\n");
    expect(none).toContain("Planned for Phase 8 (tests and backend — do NOT write or change these files now):\n- src/app.js [AC1] — wire\n- src/feature.js [AC1, AC2] — feature\n- test/feature.test.js [AC1, AC2] — tests\n");
  });
  it("agentFileListSection üç yol: plan yok (iş paketi), plan + Faz 8 (tamamı), plan + Faz 5 (pay)", async () => {
    const impact = {
      iteration_started_at: ITER, map: "ok", affected: [], touched_units: [], indirect_units: [], old_tests: [],
      work_packet: { files: ["src/app.js"], old_tests: [], indirect_units: [] },
    } as unknown as State["phase3_impact"];
    const writable = () => true;
    const noPlan = st({ phase3_impact: impact });
    expect(await agentFileListSection(noPlan, { phase5Writable: writable })).toBe(workPacketForAgent(noPlan));
    const seal = await sealStructurePlan(root, ITER, "h1", PLAN);
    const withPlan = st({ phase3_impact: impact, structure_plan: seal });
    expect(await agentFileListSection(withPlan)).toBe(structurePlanForAgent(PLAN, withPlan));
    expect(await agentFileListSection(withPlan, { phase5Writable: writable })).toBe(structurePlanForAgent(PLAN, withPlan, phase5Share(PLAN, writable)));
    expect(await agentFileListSection(withPlan, { phase5Writable: writable })).toContain("Planned for Phase 8");
  });
  it("özet varken plan dosyası yoksa 'mühür tutmuyor' notu ve olayı bir kez; özet yokken sessiz", async () => {
    const seal = { iteration_started_at: ITER, spec_hash: "h1", hash: structurePlanHash(PLAN) };
    const chat = vi.mocked(emitChatMessage);
    chat.mockClear();
    expect(await sealedStructurePlan(st())).toBeNull();
    expect(await readAuditLog(root)).toEqual([]);
    expect(chat).not.toHaveBeenCalled();
    expect(await sealedStructurePlan(st({ structure_plan: seal }))).toBeNull();
    expect(await sealedStructurePlan(st({ structure_plan: seal }))).toBeNull();
    expect(chat.mock.calls.filter((c) => String(c[1]).startsWith("⚠️ Yapı planı dosyası"))).toHaveLength(1);
    const notes = (await readAuditLog(root)).filter((e) => e.event === STRUCTURE_PLAN_NONE_EVENT);
    expect(notes.map((e) => e.detail)).toEqual(['reason="mühür tutmuyor"']);
  });
  it("ölçüm: dışarıda, plansız yeni, dokunulmamış, eksik ad, bağımlılık dosyası", () => {
    const c = structurePlanCoverage(
      PLAN,
      [
        { path: "src/feature.js", status: "A" },
        { path: "src/other.js", status: "M" },
        { path: "src/gone.js", status: "D" },
        { path: "src/extra.js", status: "A" },
        { path: "package.json", status: "M" },
        { path: ".mycl/state.json", status: "M" },
      ],
      (p) => (p === "src/feature.js" ? "export function makeFeature() {}" : null),
    );
    expect(c).toMatchObject({ modify_changed: 0, modify_planned: 1, create_created: 1, create_planned: 2, deps_planned: 1, manifest_changed: true });
    expect(c.outside).toEqual(["package.json", "src/gone.js", "src/other.js"]);
    expect(c.unplanned).toEqual(["src/extra.js"]);
    expect(c.untouched).toEqual(["src/app.js", "test/feature.test.js"]);
    expect(c.missing).toEqual(["src/feature.js:FEATURE_KEY"]);
    expect(structurePlanCoverageDetail(c)).toBe(
      "modify=0/1 create=1/2 outside_existing=3 unplanned_new=1 untouched=2 missing_names=1 deps_planned=1 manifest_changed=evet | " +
        "outside: package.json, src/gone.js, src/other.js | unplanned: src/extra.js | untouched: src/app.js, test/feature.test.js | missing: src/feature.js:FEATURE_KEY",
    );
  });
  it("olay ve ileti biçimi", () => {
    expect(structurePlanEventDetail(PLAN, 1, 1234)).toBe(
      "modify=1 create=2 tests=1 deps=1 acs=2 repairs=1 ms=1234 | src/app.js, src/feature.js, test/feature.test.js",
    );
    expect(structurePlanChatLine(PLAN)).toBe("🧱 Yapı planı: 1 dosya değişecek, 2 yeni dosya, 1 yeni paket.\nsrc/app.js, src/feature.js, test/feature.test.js");
    const big = { files: Array.from({ length: 15 }, (_, i) => ({ ...PLAN.files[1]!, path: `src/f${i}.js` })), dependencies: [] };
    expect(structurePlanChatLine(big)).toContain("(+3 dosya daha)");
  });
  it("üç olay hükmü değiştirmez (adlarında hüküm soneki yok)", () => {
    const complete = { ts: 1, phase: 17 as const, event: "phase-17-complete", caller: "mycl-orchestrator" as const };
    for (const event of [STRUCTURE_PLAN_EVENT, STRUCTURE_PLAN_NONE_EVENT, STRUCTURE_PLAN_COVERAGE_EVENT]) {
      expect(/-(fail|pass|skipped|complete)$/.test(event)).toBe(false);
      const ev = { ts: 2, phase: 4 as const, event, caller: "mycl-orchestrator" as const, detail: "x" };
      expect(computeVerdict([complete, ev]).verdict).toBe(computeVerdict([complete]).verdict);
    }
  });

  describe("denetim noktası", () => {
    const cfg = {} as MyclConfig;
    const SPEC = "# Spec\n\n## Acceptance criteria\n- **AC1**: one\n- **AC2**: two\n";
    const approved = () => {
      mkdirSync(join(root, ".mycl"), { recursive: true });
      writeFileSync(join(root, ".mycl", "approved-spec.md"), SPEC);
      return createHash("sha256").update(SPEC, "utf-8").digest("hex");
    };
    beforeEach(() => {
      backendMock.mockReturnValue("cli");
      stackMock.mockReturnValue("node-npm");
    });
    it("koşul nedenleri: API kipi, bilinmeyen stack, onaysız spec", () => {
      backendMock.mockReturnValue("api");
      expect(structurePlanPrecondition({ spec_approved: true, spec_hash: "h" }, cfg, "node-npm")).toBe("API kipi");
      backendMock.mockReturnValue("cli");
      expect(structurePlanPrecondition({ spec_approved: true, spec_hash: "h" }, cfg, "unknown")).toBe("stack bilinmiyor (ilk kurulum ya da tanınmayan proje)");
      expect(structurePlanPrecondition({ spec_approved: false, spec_hash: "h" }, cfg, "node-npm")).toBe("kabul ölçütü adı okunamadı");
      expect(structurePlanPrecondition({ spec_approved: true, spec_hash: "h" }, cfg, "node-npm")).toBeNull();
    });
    it("API kipi → structure-plan-none, çağrı yok; adımın koştuğu işaretlenir", async () => {
      backendMock.mockReturnValue("api");
      const call = vi.fn();
      const hash = approved();
      expect(await runStructurePlanStep(st({ spec_approved: true, spec_hash: hash }), cfg, { call })).toEqual({
        structure_plan_checked: { iteration_started_at: ITER, spec_hash: hash },
      });
      expect(call).not.toHaveBeenCalled();
      expect((await readAuditLog(root)).map((e) => `${e.event} ${e.detail}`)).toEqual([`${STRUCTURE_PLAN_NONE_EVENT} reason=API kipi`]);
    });
    it("bilinmeyen stack → structure-plan-none", async () => {
      stackMock.mockReturnValue("unknown");
      expect((await runStructurePlanStep(st({ spec_approved: true, spec_hash: approved() }), cfg, { call: vi.fn() }))?.structure_plan).toBeUndefined();
      expect((await readAuditLog(root))[0]!.detail).toBe("reason=stack bilinmiyor (ilk kurulum ya da tanınmayan proje)");
    });
    it("rötuş kipi ve aynı yineleme ile spec için koşmuş adım → sessiz geçiş (çağrı, olay, ileti yok)", async () => {
      const hash = approved();
      const call = vi.fn();
      expect(await runStructurePlanStep(st({ spec_approved: true, spec_hash: hash, pending_ui_tweak: "başlığı büyüt" }), cfg, { call })).toBeNull();
      const checked = { iteration_started_at: ITER, spec_hash: hash };
      expect(await runStructurePlanStep(st({ spec_approved: true, spec_hash: hash, structure_plan_checked: checked }), cfg, { call })).toBeNull();
      expect(call).not.toHaveBeenCalled();
      expect(await readAuditLog(root)).toEqual([]);
      // spec yeniden onaylandıysa (özet değişti) adım yeniden koşar
      backendMock.mockReturnValue("api");
      expect(await runStructurePlanStep(st({ spec_approved: true, spec_hash: hash, structure_plan_checked: { ...checked, spec_hash: "eski" } }), cfg, { call })).not.toBeNull();
    });
    it("plan çıkaran çağrıya iş paketi yalnız paket varken gider", () => {
      expect(workPacketForPlanner({ iteration_started_at: ITER })).toBe("");
      const imp = (files: string[], iter = ITER) =>
        ({ iteration_started_at: iter, map: "ok", work_packet: { files, old_tests: [], indirect_units: [] } }) as unknown as State["phase3_impact"];
      expect(workPacketForPlanner({ iteration_started_at: ITER, phase3_impact: imp([]) })).toBe("");
      expect(workPacketForPlanner({ iteration_started_at: ITER, phase3_impact: imp(["src/a.js"], ITER - 1) })).toBe("");
      expect(workPacketForPlanner({ iteration_started_at: ITER, phase3_impact: imp(["src/a.js", "src/b.js"]) })).toBe(
        "## Existing files the Phase 3 impact analysis says this request touches\n- src/a.js\n- src/b.js\n",
      );
    });
    it("geçerli plan mühürlenir ve olay yazılır; plan zaten varsa sessizce geçer", async () => {
      mkdirSync(join(root, "src"), { recursive: true });
      writeFileSync(join(root, "src", "app.js"), "x");
      const block = raw([
        { path: "src/app.js", action: "modify", acs: ["AC1"], purpose: "wire" },
        { path: "test/app.test.js", action: "create", acs: ["AC1", "AC2"], purpose: "tests" },
      ]);
      const sys: string[] = [];
      const call = vi.fn((s: string) => {
        sys.push(s);
        return async () => ({ ok: true, text: "```json\n" + JSON.stringify(block) + "\n```" });
      });
      const state = st({ spec_approved: true, spec_hash: approved() });
      const patch = await runStructurePlanStep(state, cfg, { call });
      const seal = patch?.structure_plan;
      expect(seal).toBeDefined();
      expect(patch?.structure_plan_checked).toEqual({ iteration_started_at: ITER, spec_hash: state.spec_hash });
      expect(sys[0]).toContain("AC1, AC2");
      expect(sys[0]).toContain("- **AC1**: one");
      expect(sys[0]).not.toContain("Existing files the Phase 3 impact analysis");
      const evs = (await readAuditLog(root)).filter((e) => e.event === STRUCTURE_PLAN_EVENT);
      expect(evs).toHaveLength(1);
      expect(evs[0]!.detail).toMatch(/^modify=1 create=1 tests=1 deps=0 acs=2 repairs=0 ms=\d+ \| src\/app\.js, test\/app\.test\.js$/);
      const again = vi.fn();
      expect(await runStructurePlanStep({ ...state, structure_plan: seal! }, cfg, { call: again })).toBeNull();
      expect(again).not.toHaveBeenCalled();
      expect((await readAuditLog(root)).length).toBe(1);
    });
  });
});

describe("kablolama (kaynak metni)", () => {
  const read = (f: string) => oneLine(codeText(readFileSync(new URL(f, import.meta.url), "utf-8")));
  const idx = read("../src/index.ts");
  const sp = read("../src/structure-plan.ts");
  it("Faz 4 → Faz 5 geçişinde, etki denetiminden sonra; adımın koştuğu ve mühür kaydedilir", () => {
    // Prompt 253: adımdan önce istek tabanı kararı (taban yoksa akış burada durur).
    const hook = idx.indexOf("if (cur === 4 && next === 5) {");
    expect(hook).toBeGreaterThan(idx.indexOf("if (cur === 3 && next === 4) {"));
    expect(idx.indexOf("state = runtime.state ?? state; await runStructureCheckpoint(cfg); state = runtime.state ?? state; }", hook)).toBeGreaterThan(hook);
    expect(idx).toContain("const patch = await runStructurePlanStep(st, cfg, { aborted: () => step.stop })");
    expect(idx).toContain("runtime.state = { ...(runtime.state ?? st), ...patch }; await saveState(runtime.state);");
  });
  it("durdurma düğmesi adım sürerken adıma ulaşır (faz denetleyicisi yokken)", () => {
    const h = idx.indexOf('ipcRouter.register("abort_phase", () => {');
    const stop = idx.indexOf("if (!runtime.controller && _structurePlanStep) { _structurePlanStep.stop = true;", h);
    expect(stop).toBeGreaterThan(h);
    expect(stop).toBeLessThan(idx.indexOf('emitChatMessage("system", "Abort: aktif faz yok.");', h));
    expect(idx).toContain(".finally(() => { _structurePlanStep = null; });");
  });
  it("mühür notu yineleme başına bir kez, süreç yeniden başlasa da (denetim kaydına bakılır)", () => {
    expect(sp).toContain("e.event === STRUCTURE_PLAN_NONE_EVENT && e.detail === SEAL_MISMATCH_DETAIL && (e.ts ?? 0) >= s.iteration_started_at");
  });
  it("istek sonunda plan varsa plana uyum, yoksa iş paketi kapsaması", () => {
    const plan = idx.indexOf("const planDetail = await structurePlanCoverageEventDetail(state, integrity)");
    const packet = idx.indexOf("const detail = workPacketCoverageEventDetail(state, integrity);");
    expect(plan).toBeGreaterThan(0);
    expect(packet).toBeGreaterThan(plan);
    expect(idx).toContain("event: STRUCTURE_PLAN_COVERAGE_EVENT,");
  });
  it("salt okunur tek çağrı", () => {
    expect(sp).toContain('allowedTools: ["Read", "Grep", "Glob"],');
    expect(sp).toContain("disallowedTools: READ_ONLY_DISALLOWED_TOOLS,");
    expect(sp).toContain("timeoutMs: 300_000,");
    expect(sp).toContain('const me = escalatedModelEffort(state, config, "spec");');
    expect(sp.split("runClaudeCli(").length - 1).toBe(1);
  });
  it("şablonun ana satırları", () => {
    const t = readFileSync(new URL("../../assets/templates/structure-plan.md", import.meta.url), "utf-8");
    expect(Buffer.byteLength(t)).toBeLessThanOrEqual(4096);
    for (const s of ["{{SPEC}}", "{{AC_IDS}}", "{{WORK_PACKET}}{{IMPACT_CONTEXT}}", "Use the FEWEST files", '"action":"modify"', '"action":"create"', '"kind":"structure_plan"', "Do not assume a framework"])
      expect(t).toContain(s);
  });
});

// Prompt 233: Faz 8 yerel yazarı seçiliyken test olmayan dosyanın iş tanımı alanları (imzalar, kullanılan dosyalar, kurallar) ve
// beş sabit başlıklı iş tanımı. Yerel yazar seçili değilse alanlar istenmez, plana girmez; şema ve mühür bugünkü gibi.
describe("iş tanımı alanları (prompt 233)", () => {
  const job = (o: Record<string, unknown> = {}) => ({ signatures: ["wire(app: App): void"], uses: [], rules: ["Adlar camelCase."], ...o });
  const diskFiles: Record<string, string> = {
    "src/app.js": "export function makeApp(port:   number):\n  App {\n  return new App(port);\n}\n",
    "test/app.test.js": "test('x', () => {});\n",
  };
  const jctx = { acIds: AC, onDisk, job: { diskText: (p: string) => diskFiles[p] ?? null } };
  const feature = (o: Record<string, unknown> = {}) => ({ path: "src/feature.js", action: "create", acs: ["AC1", "AC2"], purpose: "feature", ...job(), ...o });

  it("yerel yazar seçili değilse alanlar istenmez ve plana girmez (şema ve mühür bugünkü gibi)", () => {
    const withFields = validateStructurePlan(raw([file(job()), testFile()]), ctx);
    const without = validateStructurePlan(raw([file(), testFile()]), ctx);
    expect(withFields.ok && without.ok).toBe(true);
    if (withFields.ok && without.ok) {
      expect(Object.keys(withFields.plan.files[0]!).sort()).toEqual(["acs", "action", "adds", "path", "purpose"]);
      expect(structurePlanHash(withFields.plan)).toBe(structurePlanHash(without.plan));
    }
  });

  it("test olmayan dosyada üç alan zorunlu; test dosyasında istenmez", () => {
    expect(errs(validateStructurePlan(raw([file(), testFile()]), jctx))).toEqual([
      "files[0] (src/app.js): signatures must be a non-empty array of the full signatures this file will contain",
      'files[0] (src/app.js): uses must be an array of {"path":"...","signatures":["..."]} entries (an empty array when the file uses no other project file)',
      "files[0] (src/app.js): rules must be a non-empty array of the project rules this file follows",
    ]);
    const ok = validateStructurePlan(raw([file(job()), testFile()]), jctx);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.plan.files[0]).toMatchObject({ signatures: ["wire(app: App): void"], uses: [], rules: ["Adlar camelCase."] });
      expect(Object.keys(ok.plan.files[1]!)).not.toContain("signatures");
    }
    expect(errs(validateStructurePlan(raw([file(job({ signatures: [] })), testFile()]), jctx))).toHaveLength(1);
    expect(errs(validateStructurePlan(raw([file(job({ rules: [" "] })), testFile()]), jctx))).toHaveLength(1);
    expect(errs(validateStructurePlan(raw([file(job({ uses: [{ path: "src/x.js" }] })), testFile()]), jctx))).toHaveLength(1);
    expect(errs(validateStructurePlan(raw([file(job({ uses: [{ path: "src/x.js", signatures: [] }] })), testFile()]), jctx))).toHaveLength(1);
  });

  it("kullanılan dosya: kendisi olamaz, yol kuralına uymalı, diskte ya da planda olmalı", () => {
    const e = (uses: unknown[]) => errs(validateStructurePlan(raw([feature({ uses }), testFile()]), jctx));
    expect(e([{ path: "src/feature.js", signatures: ["f()"] }])).toEqual(["src/feature.js uses src/feature.js: uses must list other files, not the file itself"]);
    expect(e([{ path: "src/nope.js", signatures: ["f()"] }])).toEqual(["src/feature.js uses src/nope.js: that file is neither in the project nor in this plan"]);
    expect(e([{ path: "../x.js", signatures: ["f()"] }])).toEqual(["src/feature.js uses ../x.js: path must not contain empty, '.' or '..' segments"]);
  });

  it("diskteki dosya: imza içerikte geçmeli (boşluk yok sayılır, düz metin)", () => {
    const e = (sig: string) => errs(validateStructurePlan(raw([feature({ uses: [{ path: "src/app.js", signatures: [sig] }] }), testFile()]), jctx));
    expect(e("makeApp(port: number): App")).toEqual([]);
    expect(e("makeApp( port:number ) :App")).toEqual([]);
    expect(e("makeApp(port: string): App")).toEqual([
      'src/feature.js uses src/app.js: signature "makeApp(port: string): App" does not appear in that file — copy it exactly as it is written there',
    ]);
  });

  it("plandaki dosya: imza o dosyanın kendi listesinde olmalı; değişecek dosyada ikisinden biri yeter", () => {
    const helper = { path: "src/helper.js", action: "create", acs: ["AC1"], purpose: "h", ...job({ signatures: ["help(x: number): number"] }) };
    const e = (sig: string) =>
      errs(validateStructurePlan(raw([helper, feature({ uses: [{ path: "src/helper.js", signatures: [sig] }] }), testFile()]), jctx));
    expect(e("help(x:number):number")).toEqual([]);
    expect(e("help(x: string): number")).toEqual([
      'src/feature.js uses src/helper.js: signature "help(x: string): number" is not one of that file\'s signatures in this plan — use the same string',
    ]);
    const app = file(job({ signatures: ["newFn(): void"] }));
    const m = (sigs: string[]) => errs(validateStructurePlan(raw([app, feature({ uses: [{ path: "src/app.js", signatures: sigs }] }), testFile()]), jctx));
    expect(m(["makeApp(port: number): App", "newFn(): void"])).toEqual([]);
    expect(m(["ghost(): void"])).toEqual([
      'src/feature.js uses src/app.js: signature "ghost(): void" is neither in that file on disk nor among its signatures in this plan',
    ]);
  });

  it("iş tanımı: beş sabit başlık, sırasıyla; testler aynı ölçütü paylaşan plan test dosyalarından", () => {
    const plan: StructurePlan = {
      files: [
        { path: "src/feature.js", action: "create", acs: ["AC1"], purpose: "özellik", adds: [], signatures: ["makeFeature(): string"], uses: [{ path: "src/app.js", signatures: ["makeApp(port: number): App"] }], rules: ["Adlar camelCase."] },
        { path: "src/leaf.js", action: "modify", acs: ["AC2"], purpose: "yaprak", adds: [], signatures: ["leaf(): void"], uses: [], rules: ["r"] },
        { path: "test/feature.test.js", action: "create", acs: ["AC1", "AC2"], purpose: "tests", adds: [] },
        { path: "test/other.test.js", action: "create", acs: ["AC2"], purpose: "tests", adds: [] },
      ],
      dependencies: [],
    };
    expect(JOB_DEFINITION_HEADINGS).toEqual([
      "Dosyanın amacı",
      "Yazılacak fonksiyonların imzaları",
      "Kullandığı öteki dosyaların fonksiyon imzaları",
      "Uyulacak proje kuralları",
      "Geçmesi gereken testler",
    ]);
    expect(testsForFile(plan, plan.files[0]!).map((f) => f.path)).toEqual(["test/feature.test.js"]);
    expect(testsForFile(plan, plan.files[1]!).map((f) => f.path)).toEqual(["test/feature.test.js", "test/other.test.js"]);
    const t = jobDefinitionText(plan, plan.files[0]!, (p) => (p === "test/feature.test.js" ? "it('```x')\n" : null));
    const at = JOB_DEFINITION_HEADINGS.map((h) => t.indexOf(`\n## ${h}\n`));
    expect(at.every((x, i) => x > 0 && (i === 0 || x > at[i - 1]!))).toBe(true);
    expect(t.startsWith("# İş tanımı: src/feature.js (yeni dosya)\n")).toBe(true);
    expect(t).toContain("## Yazılacak fonksiyonların imzaları\n- makeFeature(): string\n");
    expect(t).toContain("## Kullandığı öteki dosyaların fonksiyon imzaları\nsrc/app.js:\n- makeApp(port: number): App\n");
    expect(t).toContain("## Geçmesi gereken testler\n- test/feature.test.js [AC1, AC2]\n````\nit('```x')\n````\n");
    expect(jobDefinitionText(plan, plan.files[1]!)).toContain(
      "## Kullandığı öteki dosyaların fonksiyon imzaları\nYok (dosya projenin başka dosyasını kullanmıyor).\n",
    );
    expect(planHasJobFields(plan)).toBe(true);
    expect(planHasJobFields(PLAN)).toBe(false);
  });

  it("plan şablonunda iş tanımı yer tutucusu; yer tutucu boşken şablon bugünkü metinle aynı", () => {
    const t = readFileSync(new URL("../../assets/templates/structure-plan.md", import.meta.url), "utf-8");
    expect(t).toContain("follow what the project actually uses.\n{{JOB_DEFINITION}}\n## Output");
    const j = readFileSync(new URL("../../assets/templates/structure-plan-job.md", import.meta.url), "utf-8");
    for (const s of ["`signatures`", "`uses`", "`rules`", "{{PROJECT_RULES}}", "Test files do not carry these fields"]) expect(j).toContain(s);
  });
});
