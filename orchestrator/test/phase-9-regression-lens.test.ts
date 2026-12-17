// Prompt 173 (Ümit, 2026-12-03): "faz 9 un başka görevi de var. projenin eski halinde ne bozuldu onu da bulması gerekiyor."
// Faz 9'a "eski davranış bozuldu mu" merceği eklendi; girdileri kesin hesaplanır (bağımlı dosyalar, değişen ya da silinen eski
// testler). Git testleri geçici depolarda; CLI sahtelenmez, saf işlevler ve kaynak metni sınanır.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, mkdir, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildReverseImportGraph } from "../src/fix/dep-graph/index.js";
import { parseStatusChanges, recordIterationBase, statusChangesSinceIterationBase } from "../src/git.js";
import {
  DEBATE_AXES,
  REGRESSION_AXIS,
  REGRESSION_FIX_BOUNDARY,
  REGRESSION_SCOPE_EXCEPTION,
  RISK_FIX_DETAIL_MAX,
  WAVE1_AXES,
  contextBlock,
  finderSystemPrompt,
  oldTestSignalFindings,
  parseOldTestVerdicts,
  validatorSystemPrompt,
  withRegressionBoundary,
  type DebateFinding,
} from "../src/phase-9-debate-review.js";
import {
  DEPENDENTS_HEADING,
  OLD_TESTS_HEADING,
  collectRegressionInputs,
  renderRegressionInputs,
  selectDependents,
  selectOldTestChanges,
} from "../src/phase-9-tech-debt.js";
import type { State } from "../src/types.js";
import { codeText } from "./helpers/source-text.js";

const git = (dir: string, ...args: string[]) =>
  spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf-8" });

describe("girdi A: bağımlı dosyalar (prompt 173)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-reg-dep-"));
    await mkdir(join(dir, "src"), { recursive: true });
    // c → a → b zinciri: b değişirse a (1. derece) ve c (2. derece) bağımlıdır.
    await writeFile(join(dir, "src", "b.ts"), "export const b = 1;\n");
    await writeFile(join(dir, "src", "a.ts"), 'import { b } from "./b";\nexport const a = b + 1;\n');
    await writeFile(join(dir, "src", "c.ts"), 'import { a } from "./a";\nexport const c = a + 1;\n');
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("iki halkalı import zinciri: bağımlılar listelenir, değişen dosya listede yok", async () => {
    const g = await buildReverseImportGraph(dir);
    const r = selectDependents(g, dir, ["src/b.ts"]);
    expect(r.list).not.toBeNull();
    expect([...(r.list ?? [])].sort()).toEqual(["src/a.ts", "src/c.ts"]);
    const both = selectDependents(g, dir, ["src/b.ts", "src/a.ts"]);
    expect(both.list).toEqual(["src/c.ts"]);
    // inceleme bulgusu: bu istekte değişen test dosyası (b'yi import eden) bağımlı diye listelenmez
    await writeFile(join(dir, "src", "b.test.ts"), 'import { b } from "./b";\n');
    const g2 = await buildReverseImportGraph(dir);
    expect(selectDependents(g2, dir, ["src/b.ts"], ["src/b.ts", "src/b.test.ts"]).list).not.toContain("src/b.test.ts");
  });
  it("grafik kurulamazsa ya da değişen dosya grafikte yoksa 'hesaplanamadı' yazılır", async () => {
    const none = selectDependents({ available: false, forward: new Map(), reverse: new Map(), fileCount: 0 }, dir, ["src/b.ts"]);
    expect(none.list).toBeNull();
    const g = await buildReverseImportGraph(dir);
    expect(selectDependents(g, dir, ["app/main.rb"]).list).toBeNull();
    // ikinci inceleme: grafiğin görmediği tohum, öteki tohum grafikteyken de adıyla yazılır
    const mixed = selectDependents(g, dir, ["src/b.ts", "app/main.rb"]);
    expect(mixed.untraced).toEqual(["app/main.rb"]);
    const mixedText = renderRegressionInputs({ dependents: mixed.list, dependentsTruncated: false, deletedProd: [], untracedSeeds: mixed.untraced, oldTests: [] });
    expect(mixedText).toContain("import graph does NOT cover");
    expect(mixedText).toContain("- app/main.rb");
    expect(selectDependents(g, dir, ["src/b.ts"]).untraced).toBeUndefined();
    const text = renderRegressionInputs({ dependents: null, dependentsReason: none.reason, dependentsTruncated: false, deletedProd: [], oldTests: [] });
    expect(text).toContain("hesaplanamadı");
  });
  it("değişen üretim dosyası yoksa liste boş (hesaplanamadı değil)", async () => {
    const g = await buildReverseImportGraph(dir);
    expect(selectDependents(g, dir, [])).toEqual({ list: [], truncated: false });
  });
  it("inceleme bulgusu: git deposu değilse bağımlılar 'hesaplanamadı' (sessiz 'yok' değil)", async () => {
    const r = await collectRegressionInputs({ project_root: dir, iteration_started_at: 1000 } as unknown as State);
    expect(r.dependents).toBeNull();
    expect(r.dependentsReason).toContain("git deposu değil");
    expect(renderRegressionInputs(r)).toContain(`${DEPENDENTS_HEADING} (importers up to 2 levels; untouched code that may rely on what changed)\n---\nhesaplanamadı`);
  });
});

describe("girdi B: değişen ya da silinen eski testler (prompt 173)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-reg-old-"));
    git(dir, "init", "-q");
    await mkdir(join(dir, "src"), { recursive: true });
    await mkdir(join(dir, "tests"), { recursive: true });
    await writeFile(join(dir, "src", "x.ts"), "export const x = 1;\n");
    await writeFile(join(dir, "src", "x.test.ts"), "expect(x).toBe(1);\nexpect(1).toBe(1);\n");
    await writeFile(join(dir, "tests", "gone.test.ts"), "a\nb\nc\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "baseline");
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("istek tabanından sonra değişen ve silinen eski test listede, satır sayısıyla; yeni eklenen test yok", async () => {
    const base = await recordIterationBase(dir, 1000);
    if (!base.ok) throw new Error(base.reason);
    await writeFile(join(dir, "src", "x.test.ts"), "expect(x).toBe(2);\nexpect(1).toBe(1);\n");
    await unlink(join(dir, "tests", "gone.test.ts"));
    await writeFile(join(dir, "src", "new.test.ts"), "yeni\n");
    await writeFile(join(dir, "src", "x.ts"), "export const x = 2;\n");
    const r = await statusChangesSinceIterationBase(dir, base.ref);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(selectOldTestChanges(r.changes)).toEqual([
      { path: "src/x.test.ts", status: "M", deleted: 1, added: 1 },
      { path: "tests/gone.test.ts", status: "D", deleted: 3, added: 0 },
    ]);
    const st = { project_root: dir, iteration_started_at: 1000, iteration_base_ref: base.ref, iteration_base_ts: 1000 } as unknown as State;
    const inputs = await collectRegressionInputs(st);
    expect(inputs.oldTests?.map((t) => t.path)).toEqual(["src/x.test.ts", "tests/gone.test.ts"]);
    expect(inputs.dependents).not.toContain("src/x.test.ts"); // değişen test bağımlı sayılmaz
    expect(inputs.deletedProd).toEqual([]);
    const text = renderRegressionInputs(inputs);
    expect(text).toContain("- src/x.test.ts — changed (1 line(s) removed or changed, 1 added)");
    expect(text).toContain("- tests/gone.test.ts — deleted (3 line(s) removed)");
    expect(text).not.toContain("new.test.ts");
  });
  it("inceleme bulgusu: silinen üretim dosyası açıkça yazılır (grafik onu import edenleri bulamaz)", async () => {
    const base = await recordIterationBase(dir, 1000);
    if (!base.ok) throw new Error(base.reason);
    await unlink(join(dir, "src", "x.ts"));
    const st = { project_root: dir, iteration_started_at: 1000, iteration_base_ref: base.ref, iteration_base_ts: 1000 } as unknown as State;
    const inputs = await collectRegressionInputs(st);
    expect(inputs.deletedProd).toEqual(["src/x.ts"]);
    expect(renderRegressionInputs(inputs)).toContain("Production files DELETED in this request");
    expect(renderRegressionInputs(inputs)).toContain("- src/x.ts");
  });
  it("istek tabanı yoksa 'hesaplanamadı' (düzeltme checkpoint'i taban sayılmaz)", async () => {
    const st = { project_root: dir, iteration_started_at: 1000, fix_checkpoint_ref: "abcdef1" } as unknown as State;
    const inputs = await collectRegressionInputs(st);
    expect(inputs.oldTests).toBeNull();
    expect(renderRegressionInputs(inputs)).toContain(`${OLD_TESTS_HEADING} (they existed before this request)\n---\nhesaplanamadı`);
  });
  it("saf ayrıştırıcı: ikili dosyada sayı yok, kapsam dışı yollar elenir", () => {
    const ns = ["M", "img/logo.png", "D", "tests/a.test.ts", "A", ".mycl/state.json", ""].join("\0");
    const num = ["-\t-\timg/logo.png", "0\t4\ttests/a.test.ts", ""].join("\0");
    expect(parseStatusChanges(ns, num)).toEqual([
      { path: "img/logo.png", status: "M", added: null, deleted: null },
      { path: "tests/a.test.ts", status: "D", added: 0, deleted: 4 },
    ]);
  });
});

describe("bağlam, kapsam kuralı ve mercek (prompt 173)", () => {
  const base = { specRisks: "-", phase9Audit: "-", techDebtFindings: "-", changedFiles: "- src/x.ts" };
  it("iki başlık bulucu bağlamında; girdi verilmezse bağlam bugünkü gibi", () => {
    const inputs = renderRegressionInputs({ dependents: ["src/a.ts"], dependentsTruncated: false, deletedProd: [], oldTests: [] });
    const t = contextBlock({ ...base, regressionInputs: inputs });
    expect(t).toContain(DEPENDENTS_HEADING);
    expect(t).toContain(OLD_TESTS_HEADING);
    expect(t).toContain("- src/a.ts");
    expect(DEPENDENTS_HEADING).toBe("## Files that depend on the changed files");
    expect(OLD_TESTS_HEADING).toBe("## Pre-existing tests changed or deleted in THIS request");
    expect(contextBlock(base)).not.toContain(DEPENDENTS_HEADING);
  });
  it("kapsam istisnası bütün bulucularda ve çürütücüde aynı metin", () => {
    expect(REGRESSION_SCOPE_EXCEPTION).toContain("IS in scope — it must name which changed line breaks which existing behavior.");
    for (const a of DEBATE_AXES) {
      const p = finderSystemPrompt(a);
      expect(p).toContain("Do NOT raise issues about pre-existing untouched code. " + REGRESSION_SCOPE_EXCEPTION);
    }
    const f: DebateFinding = { risk: "r", decision: "fix", fix_phase: "code", severity: "high", axis: "correctness" };
    expect(validatorSystemPrompt(f)).toContain(REGRESSION_SCOPE_EXCEPTION);
  });
  it("mercek sayısı 8; regression Dalga 1'de, eski 7 merceğin sırası aynen", () => {
    expect(DEBATE_AXES).toHaveLength(8);
    expect(DEBATE_AXES.map((a) => a.key)).toEqual([
      "correctness",
      "security",
      "stride",
      "error-paths",
      "performance",
      "maintainability",
      "tech-debt",
      REGRESSION_AXIS,
    ]);
    expect(WAVE1_AXES.map((a) => a.key)).toContain(REGRESSION_AXIS);
    const lens = DEBATE_AXES.find((a) => a.key === REGRESSION_AXIS)!;
    expect(lens.focus).toContain("which changed line → which existing behavior");
    expect(lens.focus).toContain("old_test_verdicts");
  });
});

describe("eski test sert sinyal ve düzeltme sınırı (prompt 173)", () => {
  const OLD = [
    { path: "src/x.test.ts", status: "M" as const, deleted: 1 },
    { path: "tests/gone.test.ts", status: "D" as const, deleted: 3 },
  ];
  const verdictText = (v: unknown[]) => JSON.stringify({ kind: "findings", findings: [], old_test_verdicts: v });

  it("hüküm 'şartname istiyor' ise bulgu yok; 'istemiyor' ya da hüküm yoksa fix bulgusu", () => {
    const out = oldTestSignalFindings(OLD, verdictText([{ path: "src/x.test.ts", spec_asks: true, reason: "AC2 changes it" }]), []);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ decision: "fix", fix_phase: "code", severity: "high", axis: REGRESSION_AXIS });
    expect(out[0].risk).toContain("tests/gone.test.ts");
    expect(out[0].detail).toContain("the regression lens gave no verdict for this test");
    const no = oldTestSignalFindings(OLD.slice(0, 1), verdictText([{ path: "src/x.test.ts", spec_asks: false, reason: "not asked" }]), []);
    expect(no[0].detail).toContain("the spec does not ask for this change — not asked");
  });
  it("mercek koşmadıysa hepsi bulgu; mercek dosyayı zaten adlandırdıysa ikinci bulgu yok", () => {
    expect(oldTestSignalFindings(OLD, null, [])).toHaveLength(2);
    const named: DebateFinding = { risk: "x", detail: "src/x.test.ts expected 1", decision: "fix", fix_phase: "code", severity: "high", axis: REGRESSION_AXIS };
    expect(oldTestSignalFindings(OLD, null, [named]).map((f) => f.risk)).toEqual([expect.stringContaining("tests/gone.test.ts")]);
    expect(oldTestSignalFindings([], null, [])).toEqual([]);
  });
  it("hüküm ayrıştırıcısı biçimi bozuk girdiyi atlar", () => {
    const m = parseOldTestVerdicts(verdictText([{ path: "a", spec_asks: "yes" }, { spec_asks: true }, { path: "b", spec_asks: false }]));
    expect([...m.keys()]).toEqual(["b"]);
  });
  it("regression fix bulgusuna sınır eklenir; öteki bulgular ve rule aynen", () => {
    expect(REGRESSION_FIX_BOUNDARY).toBe(
      "\n\nDo NOT edit or delete a test that existed before this request to make it pass; fix the production code so the old expectation holds.",
    );
    const reg: DebateFinding = { risk: "r", detail: "d", decision: "fix", fix_phase: "code", severity: "high", axis: REGRESSION_AXIS };
    expect(withRegressionBoundary(reg).detail).toBe("d" + REGRESSION_FIX_BOUNDARY);
    expect(withRegressionBoundary({ ...reg, detail: undefined }).detail).toBe("r" + REGRESSION_FIX_BOUNDARY);
    const other = { ...reg, axis: "security" };
    expect(withRegressionBoundary(other)).toBe(other);
    const rule = { ...reg, decision: "rule" as const };
    expect(withRegressionBoundary(rule)).toBe(rule);
    // inceleme bulgusu: uzun ayrıntıda dağıtımın 2000 karakter kesmesi sınırı düşürmez
    const long = withRegressionBoundary({ ...reg, detail: "z".repeat(5000) }).detail!;
    expect(long.length).toBe(RISK_FIX_DETAIL_MAX);
    expect(long.slice(0, RISK_FIX_DETAIL_MAX).endsWith(REGRESSION_FIX_BOUNDARY)).toBe(true);
    const idx = codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8"));
    expect(idx).toContain(`const detail = (f.detail?.trim() || f.risk).slice(0, ${RISK_FIX_DETAIL_MAX});`);
  });
  it("kablolama: Faz 9 girdileri hesaplar, denetim olayı yazar, sınırı kararlara uygular", () => {
    const p9 = codeText(readFileSync(new URL("../src/phase-9.ts", import.meta.url), "utf-8"));
    // Prompt 200: akış sonundaki odaklı incelemede girdiler farkın dosyalarıyla daraltılır (`focusFiles`; tam Faz 9'da tanımsız).
    expect(p9).toContain("const regression = await collectRegressionInputs(this.state, focusFiles);");
    expect(p9).toContain('event: "phase-9-regression-inputs",');
    expect(p9).toContain("`dependents=${regression.dependents?.length ?? \"n/a\"} ` +");
    // Prompt 178: Faz 3'ün öngördüğü etkiler aynı alana eklenir.
    expect(p9).toContain("regressionInputs: renderRegressionInputs(regression) + impactContextForAgent(this.state) + (await supersededVerifyContext(this.state)), oldTestChanges: regression.oldTests,"); // prompt 291
    expect(p9).toContain("const decisions: RiskDecision[] = review.findings.map(withRegressionBoundary).map((f) => ({");
    const dr = codeText(readFileSync(new URL("../src/phase-9-debate-review.ts", import.meta.url), "utf-8"));
    expect(dr).toContain("const raw = [...wave1.findings, ...wave2.findings, ...oldTestFindings, ...(ctx.externalFindings ?? [])];");
  });
});
