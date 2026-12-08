// Prompt 208: Faz 8 kapısını TEK BAŞINA "testsiz kabul ölçütü" düşürünce MyCL düşüş ilan etmeden önce var olan kapı içi
// düzeltme yolunu bir kez dener (deneme 198: 32 saniyelik test adı düzeltmesi için mahkeme, hata analizi ve Faz 0 koştu, 5 dk 34 sn).
// Yanında: düşen fazın maliyet kovası Faz 0'ın kovası açılmadan önce kayda yazılır (deneme 198: Faz 8'in 15,5 dakikası kayıtta yoktu).

import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AC_COVERAGE_TURN_EVENT,
  AC_COVERAGE_TURN_RESULT_EVENT,
  acCoverageFixRequest,
  acCoverageTurnFlow,
  acCoverageTurnStep,
  decideTddGate,
  runTestOnlyTurn,
  type TddGateInput,
  type TestOnlyTurnDeps,
  type TestOnlyTurnSpec,
} from "../src/phase-8.js";
import type { GateAutofixResult } from "../src/gate-autofix.js";
import type { FixSnapshot } from "../src/fix-snapshot.js";
import { beginPhaseCost, takePhaseCost } from "../src/ipc.js";
import { phaseDurationsOfIteration } from "../src/cost-forecast.js";
import type { CostRecord } from "../src/types.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const SNAP: FixSnapshot = { method: "git", ref: "abc123" };

/** Sahte dış dünya: her çağrı kayda geçer. */
function world(o: { fix?: Partial<GateAutofixResult>; changed?: string[] | null; suiteCode?: number; restoreOk?: boolean } = {}) {
  const log = { restores: 0, suites: 0, audits: [] as Array<[string, string]>, traces: [] as Array<[string, string]>, chats: [] as string[], unverified: 0 };
  const deps: TestOnlyTurnDeps = {
    root: "/p",
    autofix: async () => ({ ran: true, editedFiles: ["tests/integration/smoke.test.js"], snapshot: SNAP, ...o.fix }),
    install: async () => ({ kind: "not-needed" }),
    aborted: () => false,
    restore: async () => {
      log.restores++;
      return o.restoreOk ?? true;
    },
    changedSince: async () => (o.changed === undefined ? ["tests/integration/smoke.test.js"] : o.changed),
    runSuite: async () => {
      log.suites++;
      return { code: o.suiteCode ?? 0 };
    },
    audit: async (event, detail) => {
      log.audits.push([event, detail]);
    },
    chat: (t) => log.chats.push(t),
    markUnverified: () => {
      log.unverified++;
    },
  };
  const spec: TestOnlyTurnSpec = {
    gateLabel: "Faz 8 acceptance-criteria coverage (AC→test)",
    request: "req",
    testCmd: "npm test",
    auditName: "acceptance-criteria test turn",
    brokeSuiteTrace: "takimi kirdi, geri alindi",
    trace: async (kind, detail) => {
      log.traces.push([kind, detail]);
    },
    chat: {
      notHeldNotRestored: "NOT-RESTORED",
      brokeSuite: (r) => `BROKE ${r}`,
      prodChanged: (n, r) => `PROD ${n} ${r}`,
      prodUnverified: "PROD-UNVERIFIED",
    },
  };
  return { log, deps, spec };
}

const gateIn = (over: Partial<TddGateInput> = {}): TddGateInput => ({
  isFixMode: false,
  acIds: ["AC5", "AC6"],
  acCov: { tagged: true, covered: ["AC5"], uncovered: ["AC6"] },
  acSource: "test-dosyası",
  acSearched: ["tests/integration/smoke.test.js"],
  greens: 2,
  minGreens: 3,
  reds: 0,
  lastEvent: "tdd-green",
  finalSuiteRun: true,
  techDebtCount: 0,
  techDebtPaths: [],
  techDebtFindings: [],
  reproOk: true,
  ...over,
});

const stepIn = (over: Partial<Parameters<typeof acCoverageTurnStep>[0]> = {}): Parameters<typeof acCoverageTurnStep>[0] => {
  const g = decideTddGate(gateIn());
  return {
    cliMode: true,
    isFixMode: false,
    acSource: "test-dosyası",
    acIds: ["AC5", "AC6"],
    uncovered: ["AC6"],
    gate: g,
    finalSuiteRun: true,
    techDebtCount: 0,
    reproOk: true,
    testCmd: "npm test",
    alreadyUsed: false,
    userAborted: false,
    budgetExceeded: null,
    ...over,
  };
};

const p8 = oneLine(codeText(readFileSync(new URL("../src/phase-8.ts", import.meta.url), "utf-8")));

describe("(a) yalnız kanıtsız ölçüt düşürüyor ve tur tutuyor → kapı aynı geçişte geçer", () => {
  it("tur tutar (takım yeşil, tdd-green), kapı baştan ölçülür ve geçer; ayrıntı ölçü=ac-kapsama n/n kaynak=test-dosyası", async () => {
    const w = world();
    const after = decideTddGate(gateIn({ acCov: { tagged: true, covered: ["AC5", "AC6"], uncovered: [] } }));
    let remeasured = 0;
    const r = await acCoverageTurnFlow({
      turn: () => runTestOnlyTurn(w.spec, w.deps),
      remeasure: async () => {
        remeasured++;
        return { gate: after };
      },
      restore: w.deps.restore,
    });
    expect(r.kind).toBe("passed");
    expect(remeasured).toBe(1);
    expect(w.log.restores).toBe(0);
    expect(w.log.audits).toEqual([["tdd-green", "final suite (MyCL anchor) after acceptance-criteria test turn: green"]]);
    expect(after.pass).toBe(true);
    expect(after.measureText).toBe("ölçü=ac-kapsama 2/2 kaynak=test-dosyası");
  });
  it("kablolama: tur kapının düşüş yolundan ÖNCE; geçen ölçü olağan geçişi (uygulama denetimi, phase-8-complete) sürdürür", () => {
    const turnAt = p8.indexOf("const turned = await this.tryAcCoverageTurn(mg); if (turned) mg = turned;");
    expect(turnAt).toBeGreaterThan(p8.indexOf("if (mg.suiteExecutionFailed) {"));
    expect(turnAt).toBeLessThan(p8.indexOf("const appCheck = gate.pass ? await this.checkAppWhole() : null;"));
    expect(turnAt).toBeLessThan(p8.indexOf('event: "phase-8-complete",'));
    expect(turnAt).toBeLessThan(p8.indexOf("this.lastFailReason = `gate fail: ${reasons.join(\"; \")}`;"));
    // ölçü baştan: kalan ölçüm işlevi yeniden çağrılır (eski sonuç kullanılmaz)
    expect(p8).toContain("const m = await this.measureTddGate(this.state.iteration_count ?? 1); return m.suiteExecutionFailed ? null : m;");
  });
  it("olay adları hüküm soneki taşımaz (tutmayan tur ayrı düşüş değildir)", () => {
    for (const e of [AC_COVERAGE_TURN_EVENT, AC_COVERAGE_TURN_RESULT_EVENT]) expect(/-(fail|pass|skipped|complete)$/.test(e)).toBe(false);
  });
});

describe("(b) tur üretim kodunu değiştirdi → reddedilir, geri alınır, bugünkü düşüş", () => {
  it("takım koşmaz, yedekten geri alınır, tur tutmamış sayılır; akış ölçüyü yinelemez", async () => {
    const w = world({ changed: ["tests/integration/smoke.test.js", "src/server.js"] });
    let remeasured = 0;
    const r = await acCoverageTurnFlow({
      turn: () => runTestOnlyTurn(w.spec, w.deps),
      remeasure: async () => {
        remeasured++;
        return { gate: { pass: true } };
      },
      restore: w.deps.restore,
    });
    expect(r.kind).toBe("not-held");
    expect(remeasured).toBe(0);
    expect(w.log.suites).toBe(0);
    expect(w.log.restores).toBe(1);
    expect(w.log.traces).toEqual([["not-held", "uretim kodu degistirildi (reddedildi): src/server.js, geri alindi"]]);
    expect(w.log.chats).toEqual(["PROD src/server.js true"]);
  });
});

describe("(c) turdan sonra takım kırmızı → geri alınır, bugünkü düşüş", () => {
  it("tdd-green yazılmaz, yedekten geri alınır", async () => {
    const w = world({ suiteCode: 1 });
    const r = await runTestOnlyTurn(w.spec, w.deps);
    expect(r.held).toBe(false);
    expect(w.log.restores).toBe(1);
    expect(w.log.audits.some(([e]) => e === "tdd-green")).toBe(false);
    expect(w.log.traces).toEqual([["reverted", "takimi kirdi, geri alindi"]]);
  });
  it("geri alınamazsa görünür ve tdd-red kaydı (bugünkü güçlendirme turu davranışı)", async () => {
    const w = world({ suiteCode: 1, restoreOk: false });
    await runTestOnlyTurn(w.spec, w.deps);
    expect(w.log.audits).toEqual([["tdd-red", "final suite after acceptance-criteria test turn: red, revert failed"]]);
    expect(w.log.unverified).toBe(1);
  });
});

describe("(d) turdan sonra bir ölçüt hâlâ kanıtsız → geri alınır, düşüş nedeni tursuzla aynı", () => {
  it("hâlâ kanıtsız ya da ad değişince başka ölçüt kanıtsız: turun değişikliği geri alınır", async () => {
    for (const uncovered of [["AC6"], ["AC5"]]) {
      const w = world();
      const still = decideTddGate(gateIn({ acCov: { tagged: true, covered: ["AC5", "AC6"].filter((x) => !uncovered.includes(x)), uncovered } }));
      const r = await acCoverageTurnFlow({ turn: () => runTestOnlyTurn(w.spec, w.deps), remeasure: async () => ({ gate: still }), restore: w.deps.restore });
      expect(r).toEqual({ kind: "still-failing", restored: true });
      expect(w.log.restores).toBe(1);
    }
  });
  it("takım koşturulamadıysa (ölçü null) da geri alınır", async () => {
    const w = world();
    const r = await acCoverageTurnFlow({ turn: () => runTestOnlyTurn(w.spec, w.deps), remeasure: async () => null, restore: w.deps.restore });
    expect(r).toEqual({ kind: "still-failing", restored: true });
  });
  it("düşüş yolu İLK ölçüyle sürer: yalnız geçen ölçü ilkinin yerine geçer; neden metni tursuz düşüşle aynı", () => {
    expect(p8).toContain("if (turned) mg = turned;");
    expect(p8.match(/\bmg = /g)?.length).toBe(2); // `let mg = await this.measureTddGate(...)` ve yalnız geçen turun ölçüsü
    const reasons = decideTddGate(gateIn()).reasons;
    expect(reasons).toHaveLength(1);
    expect(`gate fail: ${reasons.join("; ")}`).toMatch(/^gate fail: testsiz kabul kriterleri \(AC→test\): AC6 — aranan test dosyaları: tests\/integration\/smoke\.test\.js; /);
  });
  it("isteğin metni ölçüt metnini, kapının iletisini ve yolu taşır", () => {
    const req = acCoverageFixRequest({ uncovered: [{ id: "AC6", text: "Cancelled appointments show İptal edildi" }], reason: decideTddGate(gateIn()).reasons[0]! });
    expect(req).toContain("- AC6: Cancelled appointments show İptal edildi");
    expect(req).toContain("aranan test dosyaları: tests/integration/smoke.test.js");
    expect(req).toContain("First check whether a test written in this request already exercises this criterion's behavior");
    expect(req).toContain("Do NOT rename a test that carries another criterion's name");
    expect(req).toContain("Do NOT touch production code, and do NOT touch tests that existed before this request.");
  });
});

describe("(e) tur açılmaz: başka düşüş nedeni, düzeltme kipi, SDK kipi, beyan kaynağı, boş ölçüt listesi", () => {
  it("yalnız kanıtsız ölçüt düşürürken açılır", () => {
    expect(acCoverageTurnStep(stepIn())).toEqual({ run: true });
  });
  it("karışık ya da başka neden → açılmaz, not yok", () => {
    const cases: Array<Partial<TddGateInput>> = [
      { lastEvent: "tdd-red" },
      { finalSuiteRun: false },
      { techDebtCount: 1, techDebtPaths: ["src/a.js"] },
      { reproOk: false },
    ];
    for (const c of cases) {
      const g = decideTddGate(gateIn(c));
      const s = acCoverageTurnStep(stepIn({ gate: g, finalSuiteRun: c.finalSuiteRun ?? true, techDebtCount: c.techDebtCount ?? 0, reproOk: c.reproOk ?? true }));
      expect(s.run).toBe(false);
      expect(!s.run && s.note).toBeFalsy();
    }
    // kapı geçiyor → tur yok
    const pass = decideTddGate(gateIn({ acCov: { tagged: true, covered: ["AC5", "AC6"], uncovered: [] } }));
    expect(acCoverageTurnStep(stepIn({ gate: pass, uncovered: [] })).run).toBe(false);
  });
  it("düzeltme kipi, SDK kipi, beyan kaynağı, boş ölçüt listesi, ikinci tur, durdurma, komut yok → açılmaz", () => {
    for (const over of [
      { isFixMode: true },
      { cliMode: false },
      { acSource: "beyan" as const },
      { acIds: [] },
      { alreadyUsed: true },
      { userAborted: true },
      { testCmd: null },
    ]) {
      expect(acCoverageTurnStep(stepIn(over)).run).toBe(false);
    }
  });
});

describe("(f) süre bütçesi aşılmış → tur başlamaz (görünür)", () => {
  it("not döner, tur açılmaz", () => {
    const s = acCoverageTurnStep(stepIn({ budgetExceeded: { elapsedMs: 20 * 60_000, budgetMs: 12 * 60_000 } }));
    expect(s.run).toBe(false);
    expect(!s.run && s.note).toMatch(/süre bütçesini aştı .* kapı içi düzeltme turu başlatmıyorum/);
  });
  it("düzeltme yolu bütçe yüzünden başlamadıysa tur tutmamış sayılır, iz nedeni söyler", async () => {
    const w = world({ fix: { ran: false, editedFiles: [], snapshot: undefined, budgetExceeded: true } });
    const r = await runTestOnlyTurn(w.spec, w.deps);
    expect(r.held).toBe(false);
    expect(w.log.suites).toBe(0);
    expect(w.log.traces).toEqual([["not-held", "sure butcesi asildi (baslamadi)"]]);
  });
});

describe("(g) düşen fazın maliyet kaydı Faz 0'ın kovası açılmadan önce yazılır", () => {
  const idx = oneLine(codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8")));
  it("kayda yazma tek işlevde; döngü başı ve döngü dışındaki her kova açılışı önce onu çağırır", () => {
    expect(idx.split("async function flushActivePhaseCost(").length - 1).toBe(1);
    expect(idx.split("takePhaseCost()").length - 1).toBe(1);
    expect(idx).toContain("const prevCost = takePhaseCost(); if (prevCost && (prevCost.turns > 0 || prevCost.input_tokens > 0 || prevCost.phase >= 10)) {");
    expect(idx).toContain("await flushActivePhaseCost(state.project_root); const next = PHASE_TRANSITIONS[cur];");
    expect(idx).toContain("await flushActivePhaseCost(runtime.state.project_root); beginPhaseCost(0, runtime.state.iteration_count ?? 1);");
    expect(idx.split("await flushActivePhaseCost(runtime.state.project_root); beginPhaseCost(1, runtime.state.iteration_count ?? 1);").length - 1).toBe(2);
    expect(idx.split("beginPhaseCost(").length - 1).toBe(4); // üçü döngü dışında + döngüdeki faz başı
  });

  afterEach(() => {
    vi.useRealTimers();
    takePhaseCost();
  });
  it("kova ezilmeden alınınca yinelemenin faz süreleri düşen geçişi içerir", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    beginPhaseCost(8, 1);
    vi.setSystemTime(1_000_000 + 15.5 * 60_000); // düşen Faz 8 geçişi + mahkeme + hata analizi
    const failed = takePhaseCost()!; // flushActivePhaseCost'un ilk adımı
    beginPhaseCost(0, 1);
    const rec = (b: typeof failed, now: number): CostRecord => ({
      ts: now,
      phase: b.phase as CostRecord["phase"],
      iteration: b.iteration,
      duration_ms: now - b.started_at - b.askqWaitMs,
      turns: 1,
      input_tokens: 1,
      output_tokens: 1,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
    });
    const costs = [rec(failed, Date.now()), { ...rec(failed, Date.now()), duration_ms: 1.1 * 60_000 }];
    expect(phaseDurationsOfIteration(costs, 1).get(8)).toBeCloseTo(16.6 * 60_000, 3);
  });
});
