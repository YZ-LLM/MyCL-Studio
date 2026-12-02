// Prompt 114 (koşu 88): işletim sistemi bir programı engelleyince akış PARK eder (işin başarısızlığı değil).
// Koşu 88'de 113'ün görünür durmasından sonra canlılık bekçisi kuyruktaki öteki işleri başlattı; her biri Faz 1-4'ü
// yeniden üretip aynı engele çarptı (1 saat 53 dakika). Park var olan düzene bağlanır: `isPipelineParked()` durumdaki
// `pending_env_block`'u okur; bekçi, uzlaştırma ve kuyruk iş başlatmaz ya da düşürmez; `devam` aynı işi engellenen
// fazdan sürdürür.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { environmentErrorAdvice, osBlockOf } from "../src/claude-api.js";
import { shouldKickQueue } from "../src/liveness-watchdog.js";
import {
  envBlockParkedNotice,
  osBlockedNextStep,
  parkWaitingKind,
  queuedBehindParkedMessage,
  resumeEntryPoint,
  stateHeldPark,
} from "../src/resume-decision.js";
import { decideBootQueueAction } from "../src/resume-detection.js";
import { osBlockedInstallText } from "../src/service-provision.js";
import type { PhaseId } from "../src/types.js";

const ESBUILD = "/p/node_modules/esbuild/bin/esbuild";
const BLOCK = { program: ESBUILD, signal: "SIGKILL", phase: 5 };
const FAIL_REASON = `[ENV] blocked by OS: ${ESBUILD} killed by SIGKILL at start`;
const src = readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8");

/** `src` içinde `start`tan başlayıp `end`e kadar olan parça (kablolama denetimi için). */
function slice(start: string, end: string): string {
  const i = src.indexOf(start);
  expect(i).toBeGreaterThanOrEqual(0);
  const j = src.indexOf(end, i + start.length);
  expect(j).toBeGreaterThan(i);
  return src.slice(i, j);
}

describe("(a) koşu 88 dizisi: park kurulu, kuyrukta başka bekleyen iş var", () => {
  it("bekçi turu hiçbir iş başlatmaz", () => {
    const st = { pending_env_block: BLOCK };
    expect(stateHeldPark(st)).toBe(true);
    expect(shouldKickQueue({ busy: false, askqOpen: stateHeldPark(st), outageWaiting: false, hasPending: true })).toBe(false);
  });
  it("isPipelineParked durumdaki parkları stateHeldPark ile okur; bekçi isPipelineParked'ı kullanır", () => {
    const parked = slice("function isPipelineParked(): boolean {", "\n}\n");
    expect(parked).toContain("stateHeldPark(runtime.state)");
    expect(src).toContain("askqOpen: isPipelineParked(),");
  });
  it("uzlaştırma parktaki işi düşürmez ve durumu sıfırlamaz (park kontrolü geri dönüşten ve sıfırlamadan önce)", () => {
    const rec = slice("async function reconcileAndDrainTasks(): Promise<void> {", "// ⚡ Aktif paralel küme");
    const parkCheck = rec.indexOf("if (isPipelineParked()) break; // kullanıcı cevabı bekleniyor → dur");
    expect(parkCheck).toBeGreaterThan(0);
    expect(rec.indexOf("await returnTaskToPending(root, id, stopReason, { noAutoRetry });")).toBeGreaterThan(parkCheck); // prompt 146: çağrı seçenek taşır
    expect(rec.indexOf('event: "iteration-state-reset"')).toBeGreaterThan(parkCheck);
  });
  it("kuyruğa bağlı olmayan akışta uzlaştırma yeni iş başlatmaz, bekleyen iş varsa bir kez söyler", () => {
    const rec = slice("async function reconcileAndDrainTasks(): Promise<void> {", "_handlingUserMessage = true; // seri garanti");
    expect(rec).toContain("if (!runtime.currentTaskId && !runtime.currentBatch && envBlock) {");
    expect(rec).toContain("emitChatMessage(\"system\", envBlockParkedNotice(envBlock, pendingCount));");
    expect(envBlockParkedNotice(BLOCK, 2)).toContain("Kuyrukta 2 bekleyen iş var");
  });
  it("açılışta park sürer: kuyruk sürülmez, yarım iş yeniden bağlanır, akış kendiliğinden yeniden denenmez", () => {
    const st = {
      current_phase: 5 as PhaseId,
      iteration_count: 1,
      iteration_started_at: 1000,
      intent_summary: "kelime kartları",
      spec_approved: true,
      pending_env_block: BLOCK,
    };
    const tasks = [
      { id: "t1", status: "running" },
      { id: "t2", status: "pending" },
    ];
    expect(decideBootQueueAction(st, tasks, [])).toEqual({ kind: "env-parked", taskId: "t1" });
    expect(decideBootQueueAction(st, [{ id: "t2", status: "pending" }], [])).toEqual({ kind: "env-parked", taskId: null });
    // Proje değişince parktaki iş "pending"e döner (releaseTaskOfOtherProject): bayraktaki kimlikle yeniden bağlanır,
    // böylece `devam` onu bitirip tamamlandı damgalar ve kuyruk aynı işi Faz 1'den ikinci kez koşmaz (inceleme bulgusu).
    const switched = { ...st, pending_env_block: { ...BLOCK, task_id: "t1" } };
    expect(decideBootQueueAction(switched, [{ id: "t1", status: "pending" }, { id: "t2", status: "pending" }], [])).toEqual({
      kind: "env-parked",
      taskId: "t1",
    });
    expect(decideBootQueueAction(switched, [{ id: "t1", status: "done" }], [])).toEqual({ kind: "env-parked", taskId: null });
    expect(src).toContain("pending_env_block: { ...osBlock, phase: n, ...(runtime.currentTaskId ? { task_id: runtime.currentTaskId } : {}) }");
    const boot = slice('if (action.kind === "env-parked") {', "\n      return;\n    }\n");
    expect(boot).toContain('await patchTask(projectRoot, action.taskId, { status: "running" });');
    expect(boot).not.toContain("kickWorkQueue");
    expect(boot).not.toContain("resumeInterruptedPhase");
    expect(src).toContain("!runtime.state.pending_diagnostic && !envBlockAtOpen && !hasPendingQueueWork");
  });
});

describe("(b) devam aynı işi engellenen fazdan sürdürür", () => {
  it("bayrak temizlenir, faz bayraktaki faza kurulur; Faz 5 için giriş Faz 4'ten ilerlemedir (Faz 1-4 koşmaz)", () => {
    const resume = slice('if (outcome.action === "resume_pipeline") {', "// Phase 6 deferred mod dispatch'leri");
    expect(resume).toContain("pending_env_block: undefined, current_phase: envBlock.phase as PhaseId");
    expect(resume).toContain("resumeEntryPoint(runtime.state.current_phase)");
    expect(resumeEntryPoint(BLOCK.phase)).toEqual({ kind: "advance", from: 4 });
    // İş kimliği değişmez: yol currentTaskId'ye dokunmaz, yeni iş başlatmaz.
    expect(resume).not.toContain("runtime.currentTaskId =");
    expect(resume).not.toContain("startNextPendingTask");
  });
});

describe("(c) program hâlâ engelliyse park yeniden kurulur, deneme sayısı değişmez", () => {
  it("durma dalı parkı kurar ve kuyruğa geri koymaz, deneme saymaz", () => {
    const stop = slice("const osBlock = osBlockOf(envReason);", "// CANLILIK (YZLLM 2026-07-18): otonom modda ortam hatasında");
    expect(stop).toContain("pending_env_block: { ...osBlock, phase: n,");
    expect(stop).not.toContain("returnTaskToPending");
    expect(stop).not.toContain("ensureAutonomousContinuation");
    expect(stop).not.toContain("_drainActive = false");
    expect(osBlockOf(FAIL_REASON)).toEqual({ program: ESBUILD, signal: "SIGKILL" });
    expect(src).not.toContain("_pendingStopHold");
  });
});

describe("(d) iptal bayrağı temizler", () => {
  it("cancel_pipeline öteki pending_* alanlarıyla birlikte temizler; yeni iterasyon da temizler", () => {
    expect(src).toContain("pending_env_block: undefined, // prompt 114: işletim sistemi engeli parkı iptalde düşer");
    expect(src).toContain("pending_env_block: undefined, // prompt 114: önceki iterasyonun işletim sistemi engeli parkı");
  });
});

describe("(e) ileti", () => {
  it("devam sözcüğünü ve fazı içerir, Çalıştır içermez", () => {
    const advice = environmentErrorAdvice(FAIL_REASON, 5);
    expect(advice).toContain("`devam`");
    expect(advice).toContain("Faz 5'ten");
    expect(advice).not.toContain("Çalıştır");
    expect(osBlockedInstallText(BLOCK).message).not.toContain("Çalıştır");
    expect(envBlockParkedNotice(BLOCK, 0)).toContain("`devam`");
    expect(envBlockParkedNotice(BLOCK, 0)).not.toContain("Çalıştır");
    expect(src).toContain("environmentErrorAdvice(envReason, n)");
  });
  it("faz ekinin ünlü ve ünsüz uyumu", () => {
    expect(osBlockedNextStep(5)).toContain("Faz 5'ten");
    expect(osBlockedNextStep(6)).toContain("Faz 6'dan");
    expect(osBlockedNextStep(8)).toContain("Faz 8'den");
    expect(osBlockedNextStep(10)).toContain("Faz 10'dan");
    expect(osBlockedNextStep(13)).toContain("Faz 13'ten");
    expect(osBlockedNextStep()).toContain("kaldığı fazdan");
  });
  it("park sürerken yeni istek gelince ileti neyin beklendiğini söyler", () => {
    expect(parkWaitingKind({ pending_env_block: BLOCK }, false)).toBe("env-block");
    const m = queuedBehindParkedMessage(1, "env-block");
    expect(m).toContain("işletim sisteminin engellediği");
    expect(m).toContain("`devam`");
  });
});

describe("(f) kuyruğa bağlı olmayan akışta park varken İş Ekle yeni işi başlatmaz", () => {
  it("driveWorkQueue parkta yalnız kuyruğa ekler", () => {
    const drive = slice("async function driveWorkQueue(rawText: string): Promise<void> {", "await startNextPendingTask();");
    expect(drive).toContain("if (runtime.currentTaskId || flowRunningElsewhere() || runtime.state.pending_env_block) {");
    expect(drive).toContain("parkWaitingKind(runtime.state, getActiveAskq() !== null)");
  });
});

describe("davranış regresyonu (kural 14)", () => {
  it("öteki ortam durmaları park değildir; bugünkü kuyruk merdiveniyle sürer", () => {
    for (const t of [
      "Error: listen EADDRINUSE: address already in use :::3000",
      "ENOSPC: no space left on device",
      "spawn E2BIG",
      "sh: vite: command not found",
      "[ENV] command timed out after 120000ms",
    ]) {
      expect(osBlockOf(t)).toBeNull();
    }
    expect(environmentErrorAdvice("Error: listen EADDRINUSE: address already in use :::3000")).toContain("'Çalıştır' ile devam");
    const env = slice("if (decision === \"stop\") {", "if (decision === \"escalate\") {");
    expect(env).toContain("await ensureAutonomousContinuation(");
  });
  it("LLM kesintisi beklemesi değişmez: bekçi yine durur", () => {
    expect(shouldKickQueue({ busy: false, askqOpen: false, outageWaiting: true, hasPending: true })).toBe(false);
    expect(shouldKickQueue({ busy: false, askqOpen: false, outageWaiting: false, hasPending: true })).toBe(true);
  });
  it("Faz 6 inceleme parkı ve öteki durum parkları aynen; park yoksa park sayılmaz", () => {
    expect(stateHeldPark({ pending_ui_review: true })).toBe(true);
    expect(stateHeldPark({ pending_ui_tweak: "renk" })).toBe(true);
    expect(stateHeldPark({ pending_diagnostic: { phase: "D2_WAITING" } })).toBe(true);
    expect(stateHeldPark({})).toBe(false);
    expect(stateHeldPark(null)).toBe(false);
    expect(parkWaitingKind({ pending_ui_review: true, pending_env_block: BLOCK }, true)).toBe("ui-review");
    expect(parkWaitingKind({}, true)).toBe("question");
    expect(parkWaitingKind({}, false)).toBeNull();
    expect(queuedBehindParkedMessage(1, "ui-review")).toContain("`tamam`");
  });
});
