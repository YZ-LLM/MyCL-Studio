// Prompt 253 (deneme 274): durmuş işten sonra "devam" denince akış Faz 1'i kuyruk dışında yer tutucu niyetle başlattı; istek
// başlangıcı, istek tabanı, kuyruk işi ve iş parçası sonu hiç kurulmadı, bütün ölçüler "ölçülemedi" kaldı, durmuş iş kuyrukta
// "bekliyor" diye yetim kaldı. Artık iş kuyruktan sohbetteki yeni istekle aynı yoldan açılır, durmuş işin akıbeti yazılır, taban
// kurulamazsa akış Faz 5'e girmeden durur.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { composeStackFingerprint } from "../src/prototype-cache.js";
import { requestBaseGate, requestBaseImpossible, resumeOpensNewRequest, stoppedTasksToClose } from "../src/resume-decision.js";
import { MAX_TASK_AUTO_RETRIES } from "../src/task-queue/types.js";
import { codeText, oneLine } from "./helpers/source-text.js";

describe("devam: canlı istek yoksa yeni istek (saf)", () => {
  it("deneme 274: başlangıç, niyet ve çalışan iş yok → yeni istek; Faz 1'de yarıda kalan istek bugünkü gibi sürer", () => {
    expect(resumeOpensNewRequest({ hasIntent: false, hasCurrentTask: false })).toBe(true);
    expect(resumeOpensNewRequest({ iterationStartedAt: 5, hasIntent: false, hasCurrentTask: false })).toBe(false);
    expect(resumeOpensNewRequest({ hasIntent: true, hasCurrentTask: false })).toBe(false);
    expect(resumeOpensNewRequest({ hasIntent: false, hasCurrentTask: true })).toBe(false);
  });
  it("kapatılan durmuş işler: yalnız deneme hakkı dolmuş bekleyen işler", () => {
    const items = [
      { id: "stopped", status: "pending", attempts: MAX_TASK_AUTO_RETRIES },
      { id: "runnable", status: "pending", attempts: 1 },
      { id: "done", status: "done", attempts: MAX_TASK_AUTO_RETRIES },
      { id: "legacy" , attempts: MAX_TASK_AUTO_RETRIES },
    ];
    expect(stoppedTasksToClose(items, MAX_TASK_AUTO_RETRIES).map((t) => t.id)).toEqual(["stopped", "legacy"]);
  });
});

describe("Faz 5 öncesi istek tabanı (saf)", () => {
  it("başlangıç yoksa durur; taban varsa geçer; git yoksa bugünkü ölçülemedi yolu; öteki taban hatasında durur", () => {
    expect(requestBaseGate({ base: { ok: false, reason: "istek başlangıcı yok" } }).kind).toBe("stop");
    expect(requestBaseGate({ iterationStartedAt: 1, base: { ok: true } })).toEqual({ kind: "go" });
    expect(requestBaseGate({ iterationStartedAt: 1, base: { ok: false, reason: "git deposu değil" } })).toEqual({
      kind: "unmeasured",
      reason: "git deposu değil",
    });
    expect(requestBaseImpossible("git durumu okunamadı: spawn git ENOENT")).toBe(true);
    expect(requestBaseGate({ iterationStartedAt: 1, base: { ok: false, reason: "git commit-tree exit 128: x" } })).toEqual({
      kind: "stop",
      reason: "istek tabanı kaydedilemedi: git commit-tree exit 128: x",
    });
  });
});

describe("madde 5: stack adı", () => {
  it("düz İngilizce 'next' sözcüğü Next.js sayılmaz; Next.js yazılırsa sayılır", () => {
    expect(composeStackFingerprint("node-npm", "React front end; the next note is shown. Express API")).toBe("node-npm_react_express");
    expect(composeStackFingerprint("node-npm", "Built with Next.js")).toBe("node-npm_react_next");
    expect(composeStackFingerprint("node-npm", "a nextjs app")).toBe("node-npm_react_next");
  });
});

describe("kablolama (kaynak metni)", () => {
  const read = (f: string) => oneLine(codeText(readFileSync(new URL(f, import.meta.url), "utf-8")));
  const idx = read("../src/index.ts");
  it("devam yolu: canlı istek yoksa kuyruktan açılır (Faz 1 kuyruk dışında koşmaz)", () => {
    // Prompt 257: devam Faz 1'i tek yoldan başlatır (`startPhase(1)` → `runPhase1InOrder`).
    expect(idx).toContain(
      'const giris = resumeEntryPoint(runtime.state.current_phase); await startPhase((giris.kind === "phase1" ? 1 : giris.from + 1) as PhaseId, "resume_pipeline");',
    );
    const at = idx.indexOf("async function runPhase1InOrder(");
    expect(at).toBeGreaterThan(0);
    const open = idx.indexOf("await openRequestFromResume(PHASE1_TEXT_PLACEHOLDER); return; }", at);
    expect(open).toBeGreaterThan(at);
    expect(open).toBeLessThan(idx.indexOf("await restartPhase1WithIntent(text);", at));
  });
  it("yeni iş sohbetteki istekle aynı başlatıcıdan; durmuş işin akıbeti kayda ve sohbete", () => {
    const fn = idx.slice(idx.indexOf("async function openRequestFromResume("), idx.indexOf("async function handleTaskQueueRemove("));
    expect(fn).toContain("if (!nextPendingTask(items)) {");
    expect(fn).toContain("const closed = stoppedTasksToClose(items, MAX_TASK_AUTO_RETRIES);");
    expect(fn).toContain('status: "dropped", completed_at: Date.now(), last_fail: `kapatıldı: yerine yeni iş açıldı (${task.id})`');
    expect(fn).toContain('event: "task-closed-replaced",');
    expect(fn).toContain("📕 Durmuş iş kapatıldı");
    expect(fn).toContain("if (!(await startNextPendingTask())) {");
  });
  it("Faz 4 → Faz 5: taban kurulamazsa görünür durur (rötuş ve Faz 0 düzeltmesi hariç)", () => {
    const hook = idx.indexOf("if (cur === 4 && next === 5) {");
    const gate = idx.indexOf(
      "const baseGate = state.pending_ui_tweak ? ({ kind: \"go\" } as const) : requestBaseGate({ iterationStartedAt: state.iteration_started_at, base: await ensureIterationBase() });",
      hook,
    );
    expect(gate).toBeGreaterThan(hook);
    const stop = idx.indexOf('if (baseGate.kind === "stop") {', gate);
    expect(idx.indexOf('event: "request-base-stop",', stop)).toBeGreaterThan(stop);
    expect(idx.indexOf("await failPhase(5 as PhaseId, {", stop)).toBeGreaterThan(stop);
    expect(idx.indexOf("lastFailEscalatable: false, }); return; }", stop)).toBeLessThan(idx.indexOf("await runStructureCheckpoint(cfg);", hook));
  });
  it("yapı planı: istek başlangıcı yokken neden ayrı yazılır", () => {
    const sp = read("../src/structure-plan.ts");
    expect(sp).toContain('if (state.iteration_started_at === undefined) return none("istek başlangıcı yok");');
    expect(sp).toContain('if (spec === null || acIds.length === 0) return none("kabul ölçütü adı okunamadı");');
  });
});
