// Prompt 135 (deneme 111): akışı bitmiş (Faz 17 bu iterasyonda tamam) ama "done" damgası atılmadan kapanmış iş açılışta
// `drain` ile "pending"e çevrilip Faz 1'den BAŞTAN koşuyordu. Artık `finish`: iş baştan koşmaz, tamamlanma adımı bitirilir.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bootRealAppGateStep, decideBootQueueAction } from "../src/resume-detection.js";
import type { AuditEvent, PhaseId, State } from "../src/types.js";

type St = Parameters<typeof decideBootQueueAction>[0];

function mk(o: Partial<State> = {}): St {
  return {
    current_phase: 17 as PhaseId,
    iteration_count: 2,
    iteration_started_at: 1000,
    intent_summary: "izin talebi API'si",
    spec_approved: true,
    ...o,
  } as St;
}
function ev(event: string, ts: number, phase = 17): AuditEvent {
  return { ts, phase: phase as PhaseId, event, caller: "mycl-orchestrator" };
}
const orphan = (started_at?: number) => [{ id: "t1", status: "running", ...(started_at !== undefined ? { started_at } : {}) }];

describe("decideBootQueueAction — akışı bitmiş yetim iş (finish)", () => {
  it("(a) Faz 17 bitti + iş başladıktan SONRA phase-17-complete → finish", () => {
    expect(decideBootQueueAction(mk(), orphan(900), [ev("phase-17-complete", 5000)])).toEqual({ kind: "finish", taskId: "t1" });
    // bekleyen başka işler de olsa (yalnız tek yetim) → finish; onlar tamamlanmadan sonra sürer
    expect(
      decideBootQueueAction(mk(), [...orphan(900), { id: "t2", status: "pending" }], [ev("phase-17-complete", 5000)]),
    ).toEqual({ kind: "finish", taskId: "t1" });
  });
  it("(b) phase-17-complete yalnız işin started_at'inden ÖNCE → drain (iş akışını hiç koşmadı)", () => {
    expect(decideBootQueueAction(mk(), orphan(6000), [ev("phase-17-complete", 5000)]).kind).toBe("drain");
  });
  it("(c) started_at yok → drain (bugünkü gibi)", () => {
    expect(decideBootQueueAction(mk(), orphan(), [ev("phase-17-complete", 5000)]).kind).toBe("drain");
  });
  it("paralel küme yetimleri (birden çok running) → drain (küme kanıtı yalnız bellekte)", () => {
    const two = [
      { id: "t1", status: "running", started_at: 900 },
      { id: "t2", status: "running", started_at: 900 },
    ];
    expect(decideBootQueueAction(mk(), two, [ev("phase-17-complete", 5000)]).kind).toBe("drain");
  });
});

describe("(d) davranış regresyonu — öteki dallar aynen", () => {
  const done17 = [ev("phase-17-complete", 5000)];
  it("işletim sistemi parkı → env-parked", () => {
    const st = mk({ pending_env_block: { program: "x", signal: "s", phase: 13, task_id: "t1" } });
    expect(decideBootQueueAction(st, orphan(900), done17)).toEqual({ kind: "env-parked", taskId: "t1" });
  });
  it("iş yok → none", () => {
    expect(decideBootQueueAction(mk(), [], done17).kind).toBe("none");
    expect(decideBootQueueAction(mk(), [{ id: "d", status: "done" }], done17).kind).toBe("none");
  });
  it("Faz 2-17 arasında yarıda kalmış yetim → resume (Faz 17 tamamlanmamış dahil)", () => {
    expect(decideBootQueueAction(mk({ current_phase: 13 as PhaseId }), orphan(900), [])).toEqual({
      kind: "resume",
      phaseId: 13,
      taskId: "t1",
    });
    expect(decideBootQueueAction(mk(), orphan(900), [])).toEqual({ kind: "resume", phaseId: 17, taskId: "t1" });
  });
  it("rötuş dalı aynen: onaylı Faz 4 + bekleyen rötuş → Faz 5'ten resume", () => {
    const st = mk({ current_phase: 4 as PhaseId, pending_ui_tweak: "butonu büyüt" });
    expect(decideBootQueueAction(st, orphan(900), [ev("phase-4-complete", 1500, 4)])).toEqual({
      kind: "resume",
      phaseId: 5,
      taskId: "t1",
    });
  });
  it("Faz 1'de kalmış yetim → drain", () => {
    expect(decideBootQueueAction(mk({ current_phase: 1 as PhaseId }), orphan(900), done17).kind).toBe("drain");
  });
  it("yetim olmadan bekleyen iş → drain (Faz 17 bitmiş olsa da)", () => {
    expect(decideBootQueueAction(mk(), [{ id: "t2", status: "pending", started_at: 900 }], done17).kind).toBe("drain");
  });
  it("pending_diagnostic ya da yabancı Faz 6 parkı → bugünkü yol (finish değil)", () => {
    const diag = mk({ pending_diagnostic: { phase: "D2_WAITING", askq_id: "a", rootCauseTR: "r", options: [], ts: 1 } });
    expect(decideBootQueueAction(diag, orphan(900), done17).kind).toBe("drain");
    const foreign = mk({ current_phase: 6 as PhaseId, origin: "foreign", pending_ui_review: true });
    expect(decideBootQueueAction(foreign, orphan(900), [ev("phase-6-complete", 5000, 6)]).kind).toBe("drain");
  });
});

describe("kablolama (index.ts)", () => {
  const src = readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8");
  it("tamamlanma kuyruğu tek işlevde; normal akış sonu ve açılış yolu onu çağırır (ikinci kopya yok)", () => {
    expect(src.split("await runTaskCompletionSteps(").length - 1).toBe(2);
    expect(src.split("await runOverlayGateAtPipelineEnd(state);").length - 1).toBe(1);
    expect(src.split("await onTaskMaybeComplete(").length - 1).toBe(1);
    expect(src.split("await archiveActiveOverlay(").length - 1).toBe(1);
  });
  it("normal akış sonunda sıra değişmedi: overlay → özet → done → küme → arşiv; raporlar tamamlanmadan önce", () => {
    const body = src.slice(src.indexOf("async function runTaskCompletionSteps("));
    const order = [
      "await runOverlayGateAtPipelineEnd(state);",
      "await emitVerificationSummary(state);",
      "await onTaskMaybeComplete(state.project_root);",
      "await onBatchMaybeComplete(state.project_root);",
      "await archiveActiveOverlay(state.project_root)",
    ].map((t) => body.indexOf(t));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const end = src.indexOf("await runTaskCompletionSteps(state);");
    expect(src.lastIndexOf("await runLayerCostReport(state, cfg)", end)).toBeGreaterThan(0);
    // Prompt 291: kılavuz görüntüleri akış sonunda değil, kesin kapılardan önce (refreshDocsBeforeGates).
    expect(src.slice(src.indexOf("async function refreshDocsBeforeGates("), src.indexOf("async function refreshDevsRecords("))).toContain("await generateGuideShots(state)");
  });
  it("açılış finish dalı: iş bağlanır, ileti, kilit tutulur, önce bekletilen mesaj sonra kuyruk", () => {
    const fn = src.slice(src.indexOf("async function finishCompletedTaskAtBoot("), src.indexOf("async function emitInitialTaskQueue("));
    expect(src).toContain('if (action.kind === "finish" && runtime.state && runtime.state.project_root === projectRoot) {');
    expect(fn).toContain("if (!(await ensureOverlayForBootResume())) {");
    expect(fn).toContain("runtime.currentTaskId = taskId;");
    expect(fn).toContain("_drainTaskId = taskId;");
    expect(fn).toContain("işi yeniden koşmuyorum, tamamlanma adımını bitiriyorum.");
    const lock = fn.indexOf("_handlingUserMessage = true;");
    const run = fn.indexOf("await runTaskCompletionSteps(runtime.state, { devsRecords: true });"); // prompt 291
    const release = fn.indexOf("_handlingUserMessage = false;");
    const redirect = fn.indexOf("await handleUserMessage(r);");
    const kick = fn.indexOf("await kickWorkQueue();");
    expect(lock).toBeGreaterThan(0);
    expect(run).toBeGreaterThan(lock);
    expect(release).toBeGreaterThan(run);
    expect(redirect).toBeGreaterThan(release);
    expect(kick).toBeGreaterThan(redirect);
    expect(lock).toBeLessThan(fn.indexOf("await ensureOverlayForBootResume()"));
    // açılışta yeniden koşmayan fail-soft ekler
    for (const t of ["refreshDocsIfStale", "refreshDevsSpecs", "snapshotPrototype", "runPhaseContributionReport"]) {
      expect(fn).not.toContain(t);
    }
  });
});

describe("inceleme bulguları", () => {
  const src = readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8");
  const fn = src.slice(src.indexOf("async function finishCompletedTaskAtBoot("), src.indexOf("async function emitInitialTaskQueue("));
  it("gerçek uygulama kapısı bu iterasyonda sonuçlanmadıysa açılışta da koşar (aynı fail-closed sarmalayıcı, tek kopya)", () => {
    expect(src.split("await runRealAppGateFailClosed(").length - 1).toBe(2);
    expect(src.split("return await runRealAppGateAtPipelineEnd(state, opts);").length - 1).toBe(1);
    expect(fn).toContain("gateStep = bootRealAppGateStep(iterEvents, runtime.state.pending_realapp_verify != null);");
    const gate = fn.indexOf('if (gateStep === "run") await runRealAppGateFailClosed(runtime.state);');
    expect(gate).toBeGreaterThan(0);
    expect(fn.indexOf("await runTaskCompletionSteps(runtime.state, { devsRecords: true });")).toBeGreaterThan(gate);
    // normal akış sonunda sıra aynen: kapı → özet (hüküm) → ... → tamamlanma kuyruğu
    // Prompt 207: ana döngü çağrısı Faz 16 dönüşüne izin verir; açılış çağrısı vermez (yukarıda `runtime.state` ile, seçeneksiz).
    const g = src.indexOf("await runRealAppGateFailClosed(state, { allowPhase16Return: true });");
    expect(g).toBeGreaterThan(0);
    expect(src.indexOf("const endVerdict = await emitPipelineEndSummary(state);", g)).toBeGreaterThan(g);
    expect(src.indexOf("await runTaskCompletionSteps(state);", g)).toBeGreaterThan(g);
  });
  it("kilit zaten doluysa ya da Faz 0 doğrulaması yeniden kurulamıyorsa finish yapılmaz; bugünkü drain (kilit alınmadan)", () => {
    const busy = fn.indexOf("if (_handlingUserMessage || _draining || _pipelineDepth > 0 || runtime.controller !== null) return false;");
    const rerun = fn.indexOf('if (gateStep === "rerun-task") {');
    const lock = fn.indexOf("_handlingUserMessage = true;");
    expect(busy).toBeGreaterThan(0);
    expect(rerun).toBeGreaterThan(0);
    expect(lock).toBeGreaterThan(busy);
    expect(lock).toBeGreaterThan(rerun);
    expect(src).toContain("if (await finishCompletedTaskAtBoot(action.taskId)) return;");
  });
  it("overlay doğrulanamazsa kuyruk sürülmez ama bekletilen mesaj işlenir; damga atıldıysa hata yolunda geri alınmaz", () => {
    expect(fn).toContain('if (outcome !== "overlay-invalid") await kickWorkQueue();');
    expect(fn).toContain('outcome = "failed";');
    expect(fn).toContain("const id = runtime.currentTaskId ?? _drainTaskId;");
    expect(fn).not.toContain("_drainTaskId ?? taskId");
  });
});

describe("bootRealAppGateStep — açılışta gerçek uygulama kapısı", () => {
  const e = (event: string, detail?: string) => ({ event, ...(detail ? { detail } : {}) });
  it("kapı geçti ya da nötr uygulanamaz → skip", () => {
    for (const ev of [e("realapp-verify-pass"), e("realapp-verify-skipped", "not_applicable_not_found")]) {
      expect(bootRealAppGateStep([ev], true)).toBe("skip");
      expect(bootRealAppGateStep([e("debug-fix-selected", 'label="x" kind=ui-only'), ev], false)).toBe("skip");
    }
  });
  it("kapı done'u engelleyen sonuç yazdı (fail / cannot_run / gate-error) → rerun-task (iş done damgalanmaz)", () => {
    for (const ev of [e("realapp-verify-fail", "x"), e("realapp-verify-skipped", "no_dev_server"), e("realapp-verify-skipped", "gate-error")]) {
      expect(bootRealAppGateStep([ev], false)).toBe("rerun-task");
    }
    // son sonuç geçerli: önce düştü, sonra geçti → skip
    expect(bootRealAppGateStep([e("realapp-verify-fail", "x"), e("realapp-verify-pass")], false)).toBe("skip");
  });
  it("etiketin içindeki 'kind=' eşleşmez (gerçek tür full-stack)", () => {
    expect(bootRealAppGateStep([e("debug-fix-selected", 'label="kind=ui-only düzelt" kind=full-stack plan_len=2')], false)).toBe("run");
  });
  it("Faz 0 işareti hâlâ durumda (kapı ona ulaşmadı) → run", () => {
    expect(bootRealAppGateStep([], true)).toBe("run");
  });
  it("işaret tüketilmiş, Faz 0 kod düzeltmesi seçilmiş, sonuç yok → rerun-task (kapının kararı yeniden kurulamaz)", () => {
    expect(bootRealAppGateStep([e("debug-fix-selected", 'label="a" kind=ui-only plan_len=3')], false)).toBe("rerun-task");
    expect(bootRealAppGateStep([e("debug-fix-selected", 'label="a" kind=backend-only (auto) plan_len=3')], false)).toBe("rerun-task");
  });
  it("Faz 0 işareti yok (tam geliştirme ya da full-stack düzeltme) → run (sentez kararı aynı girdilerle yeniden verilir)", () => {
    expect(bootRealAppGateStep([], false)).toBe("run");
    expect(bootRealAppGateStep([e("debug-fix-selected", 'label="a" kind=full-stack plan_len=3')], false)).toBe("run");
  });
});
