// Prompt 207 (deneme 193, 194): akış sonundaki gerçek uygulama doğrulaması düşünce iş kuyruğa dönmeden bir kez Faz 16'ya dönülür;
// Faz 16'nın var olan onarım döngüsü hatayı akış içinde düzeltir, kapı yeniden koşar.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codeText, oneLine } from "./helpers/source-text.js";
import { computeVerdict, lastRealAppVerdict } from "../src/harness-verdict.js";
import { detectInterruptedPhase2To9Pure } from "../src/resume-detection.js";
import {
  appBugPath,
  phase16RanThisIteration,
  realAppNotFoundIsNeutral,
  realAppPhase16ReturnDecision,
  realAppReturnedThisIteration,
  REALAPP_PHASE16_RETURN_EVENT,
  runRepairRounds,
} from "../src/verify-feature.js";
import type { AuditEvent } from "../src/types.js";

let t = 0;
const ev = (phase: number, event: string, detail?: string): AuditEvent =>
  ({ ts: ++t, phase, event, caller: "mycl-orchestrator", ...(detail !== undefined ? { detail } : {}) }) as AuditEvent;

const idx = oneLine(codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8")));
const gateFn = idx.slice(idx.indexOf("async function runRealAppGateAtPipelineEnd("), idx.indexOf("async function releaseTaskOfOtherProject("));
const yes = { fromMainLoop: true, phase16InScope: true, alreadyReturned: false, userStopped: false };

describe("(a) ilk düşüş: kuyruk değişmez, işaret kaydedilir, döngü Faz 16'dan sürer", () => {
  it("karar: ana döngü + Faz 16 koştu + dönülmedi + durdurulmadı → dön", () => {
    expect(realAppPhase16ReturnDecision(yes)).toEqual({ ret: true });
  });
  it("dönüş dalı iş kimliğini boşaltmaz, kuyruğa koymaz; işaret ve olay `return`'den önce, ana döngü cur=15", () => {
    expect(gateFn).toContain("if (!phase16Return) { runtime.currentTaskId = null; _drainTaskId = null; }");
    const branch = gateFn.slice(gateFn.indexOf("if (phase16Return) {"), gateFn.indexOf('return "phase16-return";'));
    expect(branch).toContain("event: REALAPP_PHASE16_RETURN_EVENT,");
    expect(branch).toContain("realapp_phase16_return: { ts: state.iteration_started_at ?? 0, iter: state.iteration_count ?? 1, at: Date.now() },");
    expect(branch).toContain("await saveState(state);");
    expect(branch).not.toContain("returnTaskToPending");
    expect(branch).not.toContain("kuyruğa geri kondu");
    expect(branch).toContain("bir kez Faz 16'da onarılacak");
    // `realapp-verify-fail` kaydı dönüşten ÖNCE, bugünkü gibi yazılır
    expect(gateFn.indexOf('event: "realapp-verify-fail",')).toBeLessThan(gateFn.indexOf("if (phase16Return) {"));
    expect(idx).toContain(
      'const gate = await runRealAppGateFailClosed(state, { allowPhase16Return: true }); state = runtime.state ?? state; if (gate === "phase16-return") { cur = 15 as PhaseId; continue; }',
    );
  });
  it("olay adı hüküm sonekiyle bitmez", () => {
    expect(REALAPP_PHASE16_RETURN_EVENT).toBe("realapp-phase16-return");
    expect(/-(fail|pass|skipped|complete)$/.test(REALAPP_PHASE16_RETURN_EVENT)).toBe(false);
  });
});

describe("(b) dönüşten sonra geçti: hüküm PASS, özet ilk düşüşü ❌ saymaz", () => {
  const events = [
    ev(16, "phase-16-complete"),
    ev(17, "phase-17-complete"),
    ev(16, "realapp-verify-fail", "Error: expect(locator).toHaveCount"),
    ev(16, REALAPP_PHASE16_RETURN_EVENT, "iter=1"),
    ev(16, "e2e-fail", "1 failed"),
    ev(16, "phase-16-complete", "gate_autofix_resolved"),
    ev(17, "phase-17-complete"),
    ev(16, "realapp-verify-pass", "tam-develop"),
  ];
  it("hüküm PASS; ilk düşüş çözülmüş olarak kalır", () => {
    const v = computeVerdict(events);
    expect(v.verdict).toBe("PASS");
    expect(v.gateFailures).toEqual([]);
    expect(v.resolvedFailures.map((f) => f.phase)).toContain(16);
  });
  it("özet son kapı sonucuna bakar", () => {
    expect(lastRealAppVerdict(events)?.event).toBe("realapp-verify-pass");
    expect(idx).toContain("const realappLast = lastRealAppVerdict(thisIter);");
    expect(idx).toContain('const realappFail = realappLast?.event === "realapp-verify-fail";');
  });
});

describe("(c) dönüşten sonra yine düştü: kuyruğa döner, ikinci dönüş yok", () => {
  it("karar: bu yinelemede dönülmüş → dönme", () => {
    expect(realAppPhase16ReturnDecision({ ...yes, alreadyReturned: true }).ret).toBe(false);
  });
  it("işaret yinelemeye bağlı: aynı yineleme evet, başka yineleme hayır", () => {
    const flag = { ts: 100, iter: 2, at: 5 };
    expect(realAppReturnedThisIteration({ realapp_phase16_return: flag, iteration_started_at: 100, iteration_count: 2 })).toBe(true);
    expect(realAppReturnedThisIteration({ realapp_phase16_return: flag, iteration_started_at: 200, iteration_count: 3 })).toBe(false);
    expect(realAppReturnedThisIteration({ iteration_started_at: 100, iteration_count: 2 })).toBe(false);
  });
  it("Faz 16 tamamlanması kapı düşüşünü çözmez; son düşüş açık → KISMİ", () => {
    const v = computeVerdict([
      ev(17, "phase-17-complete"),
      ev(16, "realapp-verify-fail", "x"),
      ev(16, REALAPP_PHASE16_RETURN_EVENT),
      ev(16, "phase-16-complete"),
      ev(17, "phase-17-complete"),
      ev(16, "realapp-verify-fail", "y"),
    ]);
    expect(v.verdict).toBe("PARTIAL");
    expect(v.gateFailures.map((f) => f.event)).toEqual(["realapp-verify-fail"]);
  });
  it("dönüş olmayan akışta düşüş bugünkü gibi açık", () => {
    const v = computeVerdict([ev(16, "phase-16-complete"), ev(17, "phase-17-complete"), ev(16, "realapp-verify-fail", "x")]);
    expect(v.verdict).toBe("PARTIAL");
  });
  it("süreç dönüşün ortasında ölürse sürdürme Faz 16'dan; işaret kayıtlı olduğu için ikinci dönüş yok", () => {
    const audit = [
      ev(16, "phase-16-complete"),
      ev(17, "phase-17-complete"),
      ev(16, "realapp-verify-fail", "x"),
      ev(16, REALAPP_PHASE16_RETURN_EVENT),
    ];
    expect(detectInterruptedPhase2To9Pure({ current_phase: 16, iteration_count: 1, iteration_started_at: 0 }, audit)).toEqual({ phaseId: 16 });
    const state = { realapp_phase16_return: { ts: 0, iter: 1, at: 9 }, iteration_started_at: 0, iteration_count: 1 };
    expect(realAppPhase16ReturnDecision({ ...yes, alreadyReturned: realAppReturnedThisIteration(state) }).ret).toBe(false);
    expect(gateFn).toContain("current_phase: 16 as PhaseId,");
  });
});

describe("(d) dönüşten sonra `not_found` nötr değil", () => {
  it("sentezde dönüş yoksa nötr (bugünkü), dönüş varsa değil; Faz 0 işaretinde hiç nötr değil", () => {
    expect(realAppNotFoundIsNeutral(true, false)).toBe(true);
    expect(realAppNotFoundIsNeutral(true, true)).toBe(false);
    expect(realAppNotFoundIsNeutral(false, false)).toBe(false);
    expect(gateFn).toContain(
      'if (realAppNotFoundIsNeutral(synthesized, returnedThisIter) && result.outcome === "cannot_run" && result.reason === "not_found") {',
    );
  });
});

describe("(e) Faz 16 kapsam dışı ya da açılış çağrısı: bugünkü yol", () => {
  it("karar", () => {
    expect(realAppPhase16ReturnDecision({ ...yes, fromMainLoop: false }).ret).toBe(false);
    expect(realAppPhase16ReturnDecision({ ...yes, phase16InScope: false }).ret).toBe(false);
    expect(realAppPhase16ReturnDecision({ ...yes, userStopped: true }).ret).toBe(false);
  });
  it("Faz 16 koştu mu: atlama damgası ya da hiç tamamlanma yoksa hayır", () => {
    expect(phase16RanThisIteration([ev(16, "e2e-pass"), ev(16, "phase-16-complete")])).toBe(true);
    expect(phase16RanThisIteration([ev(16, "phase-16-skipped", "no ui"), ev(16, "phase-16-complete")])).toBe(false);
    expect(phase16RanThisIteration([ev(16, "phase-16-skipped-by-scope"), ev(16, "phase-16-complete")])).toBe(false);
    expect(phase16RanThisIteration([ev(15, "phase-15-complete")])).toBe(false);
  });
  it("açılıştaki çağrı seçeneksiz (dönüş yok)", () => {
    expect(idx).toContain('if (gateStep === "run") await runRealAppGateFailClosed(runtime.state);');
    expect(gateFn).toContain("fromMainLoop: opts.allowPhase16Return === true,");
  });
});

describe("(f) bayat teşhis dosyası iş başında silinir, ilk koşu yeşil olsa da", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "mycl-stale-app-bug-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });
  it("ilk koşu yeşil → tur yok, bayat dosya silinmiş", async () => {
    const spec = join(root, "verify-x.e2e.ts");
    await writeFile(spec, "test");
    await writeFile(appBugPath(spec), "old diagnosis from an interrupted run");
    const r = await runRepairRounds({
      first: { ok: true, output: "GREEN" },
      repair: async () => {},
      rerun: async () => ({ ok: true, output: "GREEN" }),
      specAbs: spec,
    });
    expect(r.rounds).toBe(0);
    expect(r.stop).toBeUndefined();
    expect(existsSync(appBugPath(spec))).toBe(false);
  });
  it("kırmızı ilk koşuda bayat dosya bu turun teşhisi sayılmaz", async () => {
    const spec = join(root, "verify-y.e2e.ts");
    await writeFile(spec, "v0");
    await writeFile(appBugPath(spec), "stale");
    let n = 0;
    const r = await runRepairRounds({
      first: { ok: false, output: "RED" },
      repair: async () => {
        await writeFile(spec, `v${++n}`);
      },
      rerun: async () => ({ ok: true, output: "GREEN" }),
      specAbs: spec,
    });
    expect(r.stop).toBeUndefined();
    expect(r.diagnosis).toBeUndefined();
    expect(r.run.ok).toBe(true);
  });
});
