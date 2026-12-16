// Prompt 246 (Ümit, 2026-12-14: "evet hocanın dediği gibi yap."): Faz 8 dilim döngüsü — döngüyü, dallanmayı ve durmayı MyCL
// yürütür; model yalnız dar bir dilimi yazar. Ajan sahtedir (oturum başına iletisi kaydedilir), test koşusu sahte sonuç verir,
// proje geçici klasörde (satır sayımı için geçici git deposu).

import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { codeText } from "./helpers/source-text.js";

const h = vi.hoisted(() => ({
  chat: [] as string[],
  messages: [] as string[],
  effects: [] as Array<() => Promise<void>>,
  cmd: "npm test" as string | null,
  cmdArgs: [] as unknown[],
  ask: vi.fn(async (_q: string, _o: string[]) => ""),
  oldAsk: vi.fn(async (_s: unknown, _c: unknown, _q: { file: string }) => "no" as "yes" | "no"),
  spec: "",
}));
vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: vi.fn((_role: string, text: string) => {
    h.chat.push(text);
  }),
}));
vi.mock("../src/codegen/backend.js", async (orig) => ({
  ...(await orig<typeof import("../src/codegen/backend.js")>()),
  createCodegenBackend: vi.fn((opts: { initialUserMessage: string }) => ({
    run: async () => {
      h.messages.push(opts.initialUserMessage);
      const eff = h.effects.shift();
      if (eff) await eff();
      return { kind: "completed", turns: 1 };
    },
    abort: () => {},
  })),
}));
vi.mock("../src/base/mechanical-runner.js", async (orig) => ({
  ...(await orig<typeof import("../src/base/mechanical-runner.js")>()),
  resolveMechanicalCmd: vi.fn(async (c: unknown) => {
    h.cmdArgs.push(c);
    return h.cmd;
  }),
}));
vi.mock("../src/behavior-consent-gate.js", async (orig) => ({
  ...(await orig<typeof import("../src/behavior-consent-gate.js")>()),
  askConsentChoice: h.ask,
  askOldTestChangeConsent: h.oldAsk,
  // Prompt 286: çağıranlar toplu biçimi kullanır; sahte her dosya için tekli sahteyi çağırır (eski sayımlar korunur).
  askOldTestChangesConsent: async (s: unknown, c: unknown, qs: Array<{ file: string }>) => {
    const m = new Map<string, "yes" | "no">();
    for (const q of qs) m.set(q.file, await (h.oldAsk as (a: unknown, b: unknown, q: unknown) => Promise<"yes" | "no">)(s, c, q));
    return m;
  },
}));
vi.mock("../src/phase-artifacts.js", async (orig) => ({
  ...(await orig<typeof import("../src/phase-artifacts.js")>()),
  readSpecForGate: vi.fn(async () => h.spec),
}));

import { readAuditLog } from "../src/audit.js";
import {
  PHASE8_OLD_TEST_RESTORED_EVENT,
  PHASE8_OLD_TEST_RETURN_EVENT,
  PHASE8_SLICE_END_EVENT,
  PHASE8_SLICE_OFF_EVENT,
  PHASE8_SLICES_EVENT,
  Phase8Controller,
  SLICE_ASK_NEXT,
  SLICE_ASK_STOP,
  doneSliceIndexes,
  parseAcTexts,
  sliceEndDetail,
  oldTestLossKey,
  sliceMessage,
  sliceOffReason,
  sliceOldTestStep,
} from "../src/phase-8.js";
import { phase8Slices, type SealedStructurePlan, type StructurePlan, type StructurePlanFile } from "../src/structure-plan.js";
import { sumNumstat } from "../src/git.js";
import type { MyclConfig } from "../src/config.js";
import type { State } from "../src/types.js";

const file = (path: string, acs: string[], action: "create" | "modify" = "create"): StructurePlanFile => ({
  path,
  action,
  acs,
  purpose: `${path} amacı`,
  adds: [],
});

describe("phase8Slices — bölmeyi kod yapar", () => {
  it("ölçüt başına dilim; çok ölçütlü dosya ilk geçtiği dilime; sıra spec'in sırası", () => {
    const plan: StructurePlan = {
      files: [file("src/a.js", ["AC2"]), file("src/shared.js", ["AC1", "AC2"]), file("test/a.test.js", ["AC2"]), file("test/b.test.js", ["AC1"])],
      dependencies: [],
    };
    const s = phase8Slices(plan, ["AC1", "AC2"]);
    expect(s.map((x) => ({ i: x.index, acs: x.acs, files: x.files.map((f) => f.path) }))).toEqual([
      { i: 1, acs: ["AC1"], files: ["src/shared.js", "test/b.test.js"] },
      { i: 2, acs: ["AC2"], files: ["src/a.js", "test/a.test.js"] },
    ]);
  });
  it("kendi dosyası kalmayan ölçüt dosyasını taşıyan dilime eklenir; hiçbir dosyaya bağlı olmayan spec ölçütü son dilime", () => {
    const plan: StructurePlan = {
      files: [file("src/x.js", ["AC1", "AC3"]), file("test/x.test.js", ["AC1", "AC3"]), file("src/y.js", ["AC2"])],
      dependencies: [],
    };
    const s = phase8Slices(plan, ["AC1", "AC2", "AC3", "AC4"]);
    expect(s.map((x) => x.acs)).toEqual([["AC1", "AC3"], ["AC2", "AC4"]]);
    expect(s.map((x) => x.index)).toEqual([1, 2]);
  });
  it("tek ölçüt tek dilim; plan sırasında olup spec'te olmayan ölçüt sona eklenir", () => {
    expect(phase8Slices({ files: [file("a.js", ["AC1"])], dependencies: [] }, ["AC1"])).toHaveLength(1);
    expect(phase8Slices({ files: [file("a.js", ["AC9"]), file("b.js", ["AC1"])], dependencies: [] }, ["AC1"]).map((x) => x.acs)).toEqual([
      ["AC1"],
      ["AC9"],
    ]);
  });
});

describe("saf parçalar", () => {
  it("dilim yolu kapalıysa neden: iş parçası, yerel yazar, plan yok, tek dilim, hepsi bitti", () => {
    const on = { isPiece: false, localSelected: false, planPresent: true, slices: 3, pending: 2 };
    expect(sliceOffReason(on)).toBeNull();
    expect(sliceOffReason({ ...on, isPiece: true })).toContain("iş parçası");
    expect(sliceOffReason({ ...on, localSelected: true })).toContain("yerel yazar");
    expect(sliceOffReason({ ...on, planPresent: false })).toBe("mühürlü yapı planı yok");
    expect(sliceOffReason({ ...on, slices: 1 })).toBe("planda 1 dilim çıktı");
    expect(sliceOffReason({ ...on, pending: 0 })).toContain("bütün dilimler bu yinelemede bitti");
  });
  it("sürdürme: yalnız bu yinelemenin, bu planın biten dilimleri; kullanıcının durdurduğu dilim bitmiş sayılmaz", () => {
    const d = (i: number, plan: string, status: string) => `slice=${i}/3 plan=${plan} acs=AC${i} files=1 added=1 deleted=0 lines=1 tries=1 status=${status} ms=5`;
    const evs = [
      { ts: 2000, event: PHASE8_SLICE_END_EVENT, detail: d(1, "abc", "green") },
      { ts: 2000, event: PHASE8_SLICE_END_EVENT, detail: d(2, "abc", "red-stopped") },
      { ts: 2000, event: PHASE8_SLICE_END_EVENT, detail: d(3, "zzz", "green") },
      { ts: 10, event: PHASE8_SLICE_END_EVENT, detail: d(3, "abc", "green") },
    ];
    expect([...doneSliceIndexes(evs, "abc", 1000)]).toEqual([1]);
  });
  it("kayıt ayrıntısı: satır, deneme, durum; 200'ü aşan yalnız işaretlenir; ölçülemezse nedeni", () => {
    const base = { index: 2, total: 3, planKey: "abc", acs: ["AC2"], tries: 2, status: "green" as const, ms: 10 };
    expect(sliceEndDetail({ ...base, lines: { added: 150, deleted: 60, files: 3 } })).toBe(
      "slice=2/3 plan=abc acs=AC2 files=3 added=150 deleted=60 lines=210 over200=yes tries=2 status=green ms=10",
    );
    expect(sliceEndDetail({ ...base, lines: { unmeasured: "git yok" } })).toContain('lines=unmeasured why="git yok" tries=2');
  });
  it("ilk ileti yalnız dilimin ölçütleri, dosyaları ve önceki dilimlerde değişen dosyaların adları; tüm spec'i okutmaz", () => {
    const m = sliceMessage({
      slice: { index: 2, acs: ["AC2"], files: [file("src/a.js", ["AC2"])] },
      total: 3,
      iteration: 1,
      acTexts: parseAcTexts("- **AC1**: bir\n- **AC2**: ücret boş kalamaz\n"),
      earlierChanged: ["src/shared.js"],
      notes: "",
    });
    expect(m).toContain("- AC2: ücret boş kalamaz");
    expect(m).not.toContain("AC1");
    expect(m).toContain("- src/a.js (create) — src/a.js amacı");
    expect(m).toContain("## Files changed by earlier slices (names only; open one only if you need its interface)\n- src/shared.js");
    expect(m).not.toMatch(/read .*spec/i);
  });
  it("numstat toplamı ve yolları", () => {
    expect(sumNumstat("3\t1\tsrc/a.js\u00002\t0\tb.js\u0000-\t-\timg.png\u0000")).toEqual({ added: 5, deleted: 1, files: 3, paths: ["src/a.js", "b.js", "img.png"] });
  });
});

// ───────── döngü (sahte ajan, sahte test koşusu) ─────────
type Run = { code: number; stdout: string; stderr: string };
type SliceCtl = {
  runSlices(
    s: { plan: SealedStructurePlan; slices: ReturnType<typeof phase8Slices>; done: Set<number> },
    opts: unknown,
    notes: { first: string; every: string },
  ): Promise<boolean>;
  sliceDecision(localSelected: boolean): Promise<unknown>;
  lastFailReason?: string;
  lastFailEscalatable?: boolean;
};

const PLAN: SealedStructurePlan = {
  version: 1,
  iteration_started_at: 1000,
  spec_hash: "s",
  hash: "abcdef0123456789",
  files: [file("src/a.js", ["AC1"]), file("test/a.test.js", ["AC1"]), file("src/b.js", ["AC2"]), file("test/b.test.js", ["AC2"])],
  dependencies: [],
};
const SLICES = phase8Slices(PLAN, ["AC1", "AC2"]);
const git = (dir: string, ...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });

let dir = "";
let runs: Run[] = [];
const ran: string[] = [];
function controller(extra: Partial<State> = {}): SliceCtl {
  const state = { project_root: dir, iteration_count: 1, iteration_started_at: 1000, stack: "node-npm", ...extra } as unknown as State;
  const c = new Phase8Controller({ state, config: {} as MyclConfig, spec: {} as never });
  vi.spyOn(c as unknown as { runCmdResult(cmd: string): Promise<Run> }, "runCmdResult").mockImplementation(async (cmd: string) => {
    ran.push(cmd);
    return runs.shift() ?? { code: 0, stdout: "ok", stderr: "" };
  });
  return c as unknown as SliceCtl;
}
const red = (name: string): Run => ({ code: 1, stdout: `FAIL ${name}`, stderr: "" });
const green: Run = { code: 0, stdout: "PASS", stderr: "" };
const ends = async () =>
  (await readAuditLog(dir)).filter((e) => e.event === PHASE8_SLICE_END_EVENT).map((e) => String(e.detail));

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "mycl-slices-"));
  git(dir, "init", "-q");
  git(dir, "config", "user.email", "t@t");
  git(dir, "config", "user.name", "t");
  await writeFile(join(dir, ".gitignore"), ".mycl/\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  h.chat.length = 0;
  h.messages.length = 0;
  h.effects.length = 0;
  h.cmd = "npm test";
  h.cmdArgs.length = 0;
  h.ask.mockReset();
  h.oldAsk.mockReset();
  h.oldAsk.mockResolvedValue("no");
  h.spec = "## Kabul ölçütleri\n- **AC1**: toplam görünür\n- **AC2**: ücret boş kalamaz\n";
  runs = [];
  ran.length = 0;
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("runSlices — döngüyü MyCL yürütür", () => {
  it("testi MyCL koşar, komut stack profilinden; satır sayısı ve durum kayda; önceki dilimin dosyaları sonrakinin iletisinde", async () => {
    h.effects.push(async () => writeFile(join(dir, "a.js"), "1\n2\n3\n"));
    runs = [green /* temel */, green, green];
    const c = controller();
    expect(await c.runSlices({ plan: PLAN, slices: SLICES, done: new Set() }, {}, { first: "\nFIRST", every: "\nEVERY" })).toBe(true);
    expect(h.cmdArgs.every((a) => JSON.stringify(a) === JSON.stringify({ type: "profile_key", key: "test" }))).toBe(true);
    expect(ran).toEqual(["npm test", "npm test", "npm test"]);
    expect(h.messages).toHaveLength(2);
    expect(h.messages[0]).toContain("slice 1 of 2");
    expect(h.messages[0]).toContain("\nFIRST\nEVERY");
    expect(h.messages[1]).not.toContain("FIRST");
    expect(h.messages[1]).toContain("\nEVERY");
    expect(h.messages[1]).toContain("## Files changed by earlier slices (names only; open one only if you need its interface)\n- a.js");
    const e = await ends();
    expect(e[0]).toMatch(/^slice=1\/2 plan=abcdef012345 acs=AC1 files=1 added=3 deleted=0 lines=3 tries=1 status=green ms=\d+$/);
    expect(e[1]).toMatch(/^slice=2\/2 plan=abcdef012345 acs=AC2 files=0 added=0 deleted=0 lines=0 tries=1 status=green ms=\d+$/);
    expect((await readAuditLog(dir)).some((x) => x.event === PHASE8_SLICES_EVENT && String(x.detail).startsWith("n=2 plan=abcdef012345 done=0"))).toBe(true);
  });
  it("düşerse aynı dilime çıktının sonuyla en çok 3 geri dönüş; sonra sorulur, «sonraki dilim» seçilirse sürer", async () => {
    runs = [green, red("t1"), red("t2"), red("t3"), red("t4"), green];
    h.ask.mockResolvedValue(SLICE_ASK_NEXT);
    const c = controller();
    expect(await c.runSlices({ plan: PLAN, slices: SLICES, done: new Set() }, {}, { first: "", every: "" })).toBe(true);
    expect(h.messages).toHaveLength(5); // dilim 1: 1 + 3 geri dönüş; dilim 2: 1
    expect(h.messages[1]).toContain("## Return 1/3: the tests failed after the previous session of this slice");
    expect(h.messages[1]).toContain("FAIL t1");
    expect(h.messages[3]).toContain("## Return 3/3");
    expect(h.ask).toHaveBeenCalledTimes(1);
    expect(h.ask.mock.calls[0]![1]).toEqual([SLICE_ASK_NEXT, SLICE_ASK_STOP]);
    const e = await ends();
    expect(e[0]).toContain("tries=4 status=red-continued");
    expect(e[1]).toContain("tries=1 status=green");
  });
  it("«durdur» seçilirse Faz 8 görünür nedenle durur, sonraki dilim koşmaz, tırmandırma yok", async () => {
    runs = [green, red("a"), red("b"), red("c"), red("d")];
    h.ask.mockResolvedValue(SLICE_ASK_STOP);
    const c = controller();
    expect(await c.runSlices({ plan: PLAN, slices: SLICES, done: new Set() }, {}, { first: "", every: "" })).toBe(false);
    expect(h.messages).toHaveLength(4);
    expect(c.lastFailReason).toContain("slice 1/2 still red after 3 returns");
    expect(c.lastFailEscalatable).toBe(false);
    expect(await ends()).toHaveLength(1);
    expect((await ends())[0]).toContain("status=red-stopped");
  });
  it("temelde de kırık olan test dilimi düşürmez (yalnız yeni kırık geri döndürür)", async () => {
    runs = [red("old"), red("old"), red("old")];
    const c = controller();
    expect(await c.runSlices({ plan: PLAN, slices: SLICES, done: new Set() }, {}, { first: "", every: "" })).toBe(true);
    expect(h.messages).toHaveLength(2);
    expect(h.ask).not.toHaveBeenCalled();
  });
  it("sürdürme: biten dilim yeniden yazılmaz; dosyaları sonraki dilimin iletisinde", async () => {
    runs = [green, green];
    const c = controller();
    expect(await c.runSlices({ plan: PLAN, slices: SLICES, done: new Set([1]) }, {}, { first: "\nFIRST", every: "" })).toBe(true);
    expect(h.messages).toHaveLength(1);
    expect(h.messages[0]).toContain("slice 2 of 2");
    expect(h.messages[0]).toContain("\nFIRST"); // kalan ilk dilim ilk notları alır
    expect(h.messages[0]).toContain("- src/a.js\n- test/a.test.js");
    expect((await ends()).map((d) => d.slice(0, 9))).toEqual(["slice=2/2"]);
  });
  it("profilde test komutu yoksa dilim doğrulanamadı diye görünür yazılır, soru yok", async () => {
    h.cmd = null;
    const c = controller();
    expect(await c.runSlices({ plan: PLAN, slices: SLICES, done: new Set() }, {}, { first: "", every: "" })).toBe(true);
    expect(ran).toEqual([]);
    expect((await ends()).every((d) => d.includes("status=unverified"))).toBe(true);
    expect(h.chat.some((t) => t.includes("test komutu stack profilinde yok"))).toBe(true);
  });
});

describe("plan yokken bugünkü yol", () => {
  it("mühürlü plan yok → dilim kapalı, nedeni denetim satırında; sohbete satır yok", async () => {
    const c = controller();
    expect(await c.sliceDecision(false)).toBeNull();
    const off = (await readAuditLog(dir)).filter((e) => e.event === PHASE8_SLICE_OFF_EVENT);
    expect(off.map((e) => e.detail)).toEqual(['reason="mühürlü yapı planı yok"']);
    expect(h.chat).toEqual([]);
  });
  it("kaynak: düzeltme kipinde dilim yolu sorulmaz; kapalıyken tek oturum dalı birebir; kapılar dilimlerden sonra", () => {
    const p8 = codeText(readFileSync(new URL("../src/phase-8.ts", import.meta.url), "utf-8"));
    expect(p8).toContain("const slicing = this.isFixMode ? null : await this.sliceDecision(local !== null);");
    expect(p8).toContain('} else { const outcome = await this.base.run(); if (!(await this.settleCodegen(outcome))) return "fail"; }');
    expect(p8).toContain("if (!this.isFixMode && !slicing) {");
    expect(p8.indexOf("const ok = await this.runSlices(slicing, backendOpts, {")).toBeLessThan(p8.indexOf("await this.runIntegrityAnchor();"));
  });
});

// ───────── Prompt 254 (deneme 276): dilim eski testte beklenti kaybettirirse dilim sonunda yakalanır ─────────
describe("runSlices — eski test ölçüsü dilim sonunda (prompt 254)", () => {
  const OLD = "tests/old.test.js";
  const OLD_TEXT = "test('x', () => {\n  expect(a).toBe(1);\n  expect(b).toBe(2);\n});\n";
  const BROKEN = "test('x', () => {\n  expect(a).toBe(1);\n});\n";
  async function withBase(): Promise<Partial<State>> {
    const { mkdir } = await import("node:fs/promises");
    await mkdir(join(dir, "tests"), { recursive: true });
    await writeFile(join(dir, OLD), OLD_TEXT);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "old test");
    const { recordIterationBase } = await import("../src/git.js");
    const b = await recordIterationBase(dir, 1000);
    if (!b.ok) throw new Error(b.reason);
    return { iteration_base_ref: b.ref, iteration_base_ts: 1000 } as Partial<State>;
  }
  const events = async (ev: string) => (await readAuditLog(dir)).filter((e) => e.event === ev).map((e) => String(e.detail));

  it("dilim eski testin beklentisini siler → aynı dilime kesin iletiyle dönülür; geri getirince sürer, soru yok", async () => {
    const extra = await withBase();
    h.effects.push(async () => writeFile(join(dir, OLD), BROKEN));
    h.effects.push(async () => writeFile(join(dir, OLD), OLD_TEXT));
    runs = [green /* temel */, green, green];
    const c = controller(extra);
    expect(await c.runSlices({ plan: PLAN, slices: SLICES, done: new Set() }, {}, { first: "", every: "" })).toBe(true);
    expect(h.messages).toHaveLength(3); // dilim 1: 1 + 1 geri dönüş; dilim 2: 1
    expect(h.messages[0]).toContain("OLD TEST PROTECTION: tests that existed BEFORE this request are the contract.");
    expect(h.messages[1]).toContain("## Return 1/3: the previous session of this slice changed a test that existed BEFORE this request");
    expect(h.messages[1]).toContain(OLD);
    expect(h.messages[1]).toContain("MYCL_OLD_TEST_OBSOLETE:");
    expect(ran).toEqual(["npm test", "npm test", "npm test"]); // eski test kaybında testler koşulmadan dönülür
    expect(await events(PHASE8_OLD_TEST_RETURN_EVENT)).toHaveLength(1);
    expect(h.oldAsk).not.toHaveBeenCalled();
    expect(h.chat.some((t) => t.includes("daha önce var olan testi değiştirdi") && t.includes("(1/3)"))).toBe(true);
  });

  it("üç geri dönüşte düzelmez → kullanıcıya sorulur; «hayır» → eski test istek tabanındaki hâline geri getirilir", async () => {
    const extra = await withBase();
    for (let i = 0; i < 4; i++) h.effects.push(async () => writeFile(join(dir, OLD), BROKEN));
    runs = [green, green, green];
    const c = controller(extra);
    expect(await c.runSlices({ plan: PLAN, slices: SLICES, done: new Set() }, {}, { first: "", every: "" })).toBe(true);
    expect(h.messages).toHaveLength(5); // dilim 1: 1 + 3 geri dönüş; dilim 2: 1
    expect(h.messages[3]).toContain("## Return 3/3: the previous session of this slice changed a test");
    expect(h.oldAsk).toHaveBeenCalledTimes(1);
    expect(h.oldAsk.mock.calls[0]![2].file).toBe(OLD);
    expect(readFileSync(join(dir, OLD), "utf-8")).toBe(OLD_TEXT);
    expect(await events(PHASE8_OLD_TEST_RESTORED_EVENT)).toEqual([OLD]);
    expect(await events("phase-8-old-test-consent")).toEqual([`no ${OLD}`]);
    expect(h.chat.some((t) => t.includes("istekten önceki hâline geri getirildi"))).toBe(true);
  });

  it("ajan «şartname istiyor» bildirirse geri dönülmeden sorulur; «evet» → dosya olduğu gibi kalır", async () => {
    const extra = await withBase();
    const c = controller(extra);
    h.effects.push(async () => {
      await writeFile(join(dir, OLD), BROKEN);
      (c as unknown as { agentText: string }).agentText += `MYCL_OLD_TEST_OBSOLETE: ${OLD} :: b is 2 :: b is gone\n`;
    });
    h.oldAsk.mockResolvedValue("yes");
    runs = [green, green, green];
    expect(await c.runSlices({ plan: PLAN, slices: SLICES, done: new Set() }, {}, { first: "", every: "" })).toBe(true);
    expect(h.messages).toHaveLength(2);
    expect(h.oldAsk).toHaveBeenCalledTimes(1);
    expect(h.oldAsk.mock.calls[0]![2]).toMatchObject({ file: OLD, oldExpectation: "b is 2", newBehavior: "b is gone" });
    expect(readFileSync(join(dir, OLD), "utf-8")).toBe(BROKEN);
    expect(await events(PHASE8_OLD_TEST_RETURN_EVENT)).toEqual([]);
  });

  it("prompt 281: dilimlerden önce (Faz 5) kalan kayıp ilk dilimin ölçüsüne girer; ajan geri getirince sürer, soru yok", async () => {
    const extra = await withBase();
    await writeFile(join(dir, OLD), BROKEN); // dilimlerden önce (deneme 300: Faz 5) değişmiş
    h.effects.push(async () => {}); // dilim 1 ilk oturum: dokunmaz
    h.effects.push(async () => writeFile(join(dir, OLD), OLD_TEXT)); // geri dönüşte eski beklentiyi geri getirir
    runs = [green, green, green];
    expect(await controller(extra).runSlices({ plan: PLAN, slices: SLICES, done: new Set() }, {}, { first: "", every: "" })).toBe(true);
    expect(h.messages).toHaveLength(3); // dilim 1: 1 + 1 geri dönüş; dilim 2: 1
    expect(await events(PHASE8_OLD_TEST_RETURN_EVENT)).toHaveLength(1);
    expect(h.oldAsk).not.toHaveBeenCalled();
    expect(readFileSync(join(dir, OLD), "utf-8")).toBe(OLD_TEXT);
  });

  it("taban yoksa ölçü koşmaz (bugünkü yol); saf adım kararları", async () => {
    await writeFile(join(dir, "old.test.js"), BROKEN);
    runs = [green, green, green];
    expect(await controller().runSlices({ plan: PLAN, slices: SLICES, done: new Set() }, {}, { first: "", every: "" })).toBe(true);
    expect(h.messages).toHaveLength(2);
    expect(h.oldAsk).not.toHaveBeenCalled();
    expect(oldTestLossKey({ file: "a", lost: ["x", "y"] })).not.toBe(oldTestLossKey({ file: "a", lost: ["x"] }));
    expect(sliceOldTestStep({ files: ["a"], reported: new Set(), tries: 1 })).toBe("return");
    expect(sliceOldTestStep({ files: ["a"], reported: new Set(), tries: 4 })).toBe("ask");
    expect(sliceOldTestStep({ files: ["a", "b"], reported: new Set(["a", "b"]), tries: 1 })).toBe("ask");
    expect(sliceOldTestStep({ files: ["a", "b"], reported: new Set(["a"]), tries: 1 })).toBe("return");
  });
});
