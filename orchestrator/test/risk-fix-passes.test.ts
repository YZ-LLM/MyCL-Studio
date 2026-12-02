import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  RISK_FIX_GROUP_MAX,
  planRiskFixPasses,
  riskFixCounter,
  riskFixPassText,
  type RiskFixTarget,
  type RoutedRiskFix,
} from "../src/risk-fix-routing.js";
import { probeDeferNote, probeStrengthenFor, probeStrengthenStep } from "../src/phase-8.js";
import { codeText } from "./helpers/source-text.js";

// Prompt 170 (koşu 149-150): Faz 9 her "düzelt" kararını ayrı geçişte koşuyordu (üç arayüz geçişi komşu satırlara) ve her kod
// geçişinde test güçlendirme turu yineleniyordu.
const fx = (index: number, target: RiskFixTarget): RoutedRiskFix => ({ index, detail: `bulgu ${index + 1}`, target });
const NONE = { pendingSurvivors: false, alreadyStrengthened: false };

describe("Faz 9 geçiş planı: arayüz ve veritabanı birleşir, kod tek tek (prompt 170)", () => {
  const uiCases: Array<[number, number]> = [
    [0, 0],
    [1, 1],
    [3, 1],
    [5, 2],
  ];
  for (const [n, passCount] of uiCases) {
    it(`${n} arayüz bulgusu → ${passCount} geçiş`, () => {
      const fixes = Array.from({ length: n }, (_, i) => fx(i, 5));
      const passes = planRiskFixPasses(fixes, NONE);
      expect(passes.length).toBe(passCount);
      expect(passes.every((p) => p.kind === "fix" && p.target === 5)).toBe(true);
      const sizes = passes.map((p) => (p.kind === "fix" ? p.items.length : 0));
      expect(sizes.every((s) => s <= RISK_FIX_GROUP_MAX)).toBe(true);
      expect(sizes.reduce((a, b) => a + b, 0)).toBe(n);
    });
  }
  it("en çok 4 bulgu bir geçişte; karar sırası korunur", () => {
    expect(RISK_FIX_GROUP_MAX).toBe(4);
    const passes = planRiskFixPasses(Array.from({ length: 5 }, (_, i) => fx(i, 5)), NONE);
    expect(passes.map((p) => (p.kind === "fix" ? p.items.map((it) => it.index) : []))).toEqual([[0, 1, 2, 3], [4]]);
  });
  it("sıra: arayüz → veritabanı → kod; kod bulguları tek tek; son kod geçişi güçlendirir", () => {
    const fixes = [fx(0, 8), fx(1, 5), fx(2, 7), fx(3, 8), fx(4, 5), fx(5, 7)];
    const passes = planRiskFixPasses(fixes, NONE);
    expect(passes.map((p) => [p.kind, p.target, p.kind === "fix" ? p.items.map((it) => it.index) : []])).toEqual([
      ["fix", 5, [1, 4]],
      ["fix", 7, [2, 5]],
      ["fix", 8, [0]],
      ["fix", 8, [3]],
    ]);
    const code = passes.filter((p) => p.kind === "fix" && p.target === 8);
    expect(code.map((p) => ("strengthen" in p ? p.strengthen : null))).toEqual(["defer", "final"]);
  });
});

describe("test güçlendirme bu istekte bir kez (prompt 170)", () => {
  it("kod düzeltmesi var → yalnız son kod geçişi 'final'; ek geçiş yok", () => {
    const passes = planRiskFixPasses([fx(0, 8), fx(1, 8), fx(2, 5)], { pendingSurvivors: true, alreadyStrengthened: false });
    expect(passes.some((p) => p.kind === "strengthen")).toBe(false);
    expect(passes.filter((p) => "strengthen" in p && p.strengthen === "final").length).toBe(1);
    expect(passes[passes.length - 1]).toMatchObject({ kind: "fix", target: 8, strengthen: "final" });
  });
  it("kod düzeltmesi yok + son yoklamada kaçan var → sona tek güçlendirme geçişi", () => {
    const passes = planRiskFixPasses([fx(0, 5)], { pendingSurvivors: true, alreadyStrengthened: false });
    expect(passes.map((p) => p.kind)).toEqual(["fix", "strengthen"]);
    expect(planRiskFixPasses([], { pendingSurvivors: true, alreadyStrengthened: false })).toEqual([{ kind: "strengthen", target: 8 }]);
  });
  it("kaçan yok → ek geçiş yok", () => {
    expect(planRiskFixPasses([fx(0, 5)], NONE).map((p) => p.kind)).toEqual(["fix"]);
    expect(planRiskFixPasses([], NONE)).toEqual([]);
  });
  it("sürdürme: bu istekte güçlendirme zaten açıldıysa ikinci kez açılmaz", () => {
    const done = { pendingSurvivors: true, alreadyStrengthened: true };
    expect(planRiskFixPasses([], done)).toEqual([]);
    const passes = planRiskFixPasses([fx(0, 8), fx(1, 8)], done);
    expect(passes.map((p) => ("strengthen" in p ? p.strengthen : null))).toEqual(["defer", "defer"]);
  });
  const stepCases: Array<{ name: string; isFixMode: boolean; mode: "defer" | "final" | undefined; done: boolean; strengthen: boolean }> = [
    { name: "ana geçiş ölçer", isFixMode: false, mode: undefined, done: false, strengthen: false },
    { name: "Faz 9 dışı düzeltme geçişi bugünkü gibi açar", isFixMode: true, mode: undefined, done: false, strengthen: true },
    { name: "dağıtımın ara kod geçişi ölçer", isFixMode: true, mode: "defer", done: false, strengthen: false },
    { name: "dağıtımın son kod geçişi açar", isFixMode: true, mode: "final", done: false, strengthen: true },
    { name: "son kod geçişi, zaten açıldıysa ölçer", isFixMode: true, mode: "final", done: true, strengthen: false },
  ];
  for (const c of stepCases) {
    it(`probeStrengthenStep: ${c.name}`, () => {
      const r = probeStrengthenStep({ isFixMode: c.isFixMode, mode: c.mode, doneThisRequest: c.done });
      expect(r.strengthen).toBe(c.strengthen);
      if (!r.strengthen) expect(probeDeferNote(r.reason).length).toBeGreaterThan(0);
    });
  }
  it("güçlendirme durumu başka isteğe aitse boş başlar", () => {
    expect(probeStrengthenFor({ iteration_started_at: 5, probe_strengthen: { ts: 5, pending: true, done: true } })).toEqual({
      ts: 5,
      pending: true,
      done: true,
    });
    expect(probeStrengthenFor({ iteration_started_at: 6, probe_strengthen: { ts: 5, pending: true, done: true } })).toEqual({
      ts: 6,
      pending: false,
      done: false,
    });
  });
});

describe("birleşik düzeltme metni (prompt 170)", () => {
  const B = "\n\nSCOPE BOUNDARY";
  const H = "\n\nHARDENING BOUNDARY";
  it("tek bulgu → bugünkü metin aynen", () => {
    expect(riskFixPassText(["tek bulgu"], B, H)).toBe("tek bulgu" + B + H);
  });
  it("birden çok → numaralı liste, sınır ekleri bir kez", () => {
    const t = riskFixPassText(["a", "b", "c"], B, H);
    expect(t).toContain("Fix ALL of the following 3 findings in this one pass:");
    expect(t).toContain("1. a\n\n2. b\n\n3. c");
    expect(t.split("SCOPE BOUNDARY").length - 1).toBe(1);
    expect(t.split("HARDENING BOUNDARY").length - 1).toBe(1);
    expect(t.endsWith(B + H)).toBe(true);
  });
  it("sayaç hangi bulguları kapsadığını söyler", () => {
    expect(riskFixCounter([{ index: 0 }], 6)).toBe("1/6");
    expect(riskFixCounter([{ index: 0 }, { index: 2 }, { index: 3 }], 6)).toBe("1, 3, 4/6");
  });
});

describe("kablolama (prompt 170)", () => {
  const idx = codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8"));
  const fn = idx.slice(idx.indexOf("async function dispatchRiskFixes("), idx.indexOf("async function advanceToNextPhaseInner("));
  it("yabancı projede onay bulgu başına; yalnız onaylananlar plana girer", () => {
    const consent = fn.indexOf("fixes = fixesAll.filter((_, i) => okKeys.has(String(i)));");
    expect(consent).toBeGreaterThan(-1);
    expect(fn.indexOf("fixes.forEach((f, i) => {")).toBeGreaterThan(consent);
    expect(fn.indexOf("const passes = planRiskFixPasses(routed, { pendingSurvivors: ps.pending, alreadyStrengthened: ps.done });")).toBeGreaterThan(
      fn.indexOf("fixes.forEach((f, i) => {"),
    );
  });
  it("kod geçişine kip verilir ve geçiş bitince temizlenir; güçlendirme işareti geçiş düşse de taşınır", () => {
    expect(fn).toContain("probe_strengthen_mode: pass.kind === \"fix\" && \"strengthen\" in pass ? pass.strengthen : \"defer\"");
    expect(fn).toContain("else state = { ...state, pending_backend_fix: undefined, probe_strengthen_mode: undefined };");
    expect(fn).toContain("state = { ...state, probe_strengthen: (p8 as Phase8Controller).statePatch.probe_strengthen };");
    expect(fn).toContain("await runController(ctrl, () => ctrl.runDeferredTestStrengthening(), \"Testler güçlendiriliyor — Faz 8\");");
    expect(fn).toContain("detail: `${phaseName} <= test güçlendirme`,");
  });
  it("son kod geçişi yoklamaya varmazsa kaçanlar için tek güçlendirme geçişi eklenir (bir kez)", () => {
    expect(fn).toContain("const now = probeStrengthenFor(state); if (strengthenRan || !now.pending || now.done) break; pass = { kind: \"strengthen\", target: 8 };");
    expect(fn).toContain('if (pass.kind === "strengthen") { strengthenRan = true; if (isUserInitiatedAbort()) {');
  });
  it("tek faz koşusu güçlendirmeyi ertelemez; 'final' yoklama bütün isteğe bakar; durdurulan tur işaretlenmez", () => {
    expect(idx).toContain("const p = new Phase8Controller({ state, config: cfg, spec }); p.strengthenInThisPass();");
    const p8 = codeText(readFileSync(new URL("../src/phase-8.ts", import.meta.url), "utf-8"));
    expect(p8).toContain('return this.probeMode() === "final" ? { ...this.state, fix_checkpoint_ref: undefined } : this.state;');
    expect(p8).toContain('if (this.probeMode() === "final" && !this.userAborted) this.setProbeStrengthen({ done: true });');
    expect(p8).toContain('if (!this.isFixMode || this.probeMode() === "final") this.setProbeStrengthen({ pending: false });');
    expect(p8).toContain("this.setProbeStrengthen({ pending: true, cmd: testCmd });");
    expect(p8).toContain('(await resolveMechanicalCmd({ type: "profile_key", key: "test" }, this.state)) ?? probeStrengthenFor(this.state).cmd ?? null;');
    expect(p8).toContain('return this.strengthenLeftUnverified ? "fail" : "complete";');
  });
  it("tek bulgulu geçişin denetim satırı bugünküyle aynı biçimde", () => {
    expect(fn).toContain(": `${phaseName} <= ${items[0].detail.slice(0, 120)}`,");
    expect(fn).toContain("`${phaseName} <= ${items.length} bulgu: ${items.map((it) => it.detail.slice(0, 60)).join(\" | \")}`.slice(0, 300)");
  });
});
