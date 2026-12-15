// Prompt 256: fazlar sırayla yürür — tek sıra kapısı. Ümit (2026-12-14): "fazları deterministik kod satırları gibi düşün."
// Deneme 281: Faz 1 kapandı, Faz 2 düştü, seçilen "backend-only" düzeltme Faz 8'i başlattı (Faz 3–7 hiç koşmadı) ve Faz 8
// "spec.md missing" ile üç kez düştü.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  clampClosedThrough,
  closedThroughAfter,
  deriveClosedThrough,
  fixRouteGate,
  phaseEntryDecision,
} from "../src/resume-decision.js";
import { codeText, oneLine } from "./helpers/source-text.js";

describe("giriş kuralı (saf): Faz N ancak N ≤ closed_through + 1 ise başlar", () => {
  it("tablo: başlat", () => {
    const rows: Array<[number, number, ReturnType<typeof phaseEntryDecision>]> = [
      // [istenen faz, kapanan son faz, karar]
      [1, 0, { ok: true, phase1: true }], // prompt 257: Faz 1 isteği Faz 1'i çalıştırır (döngü Faz 1'i çalıştıramaz)
      [1, 9, { ok: true, phase1: true }], // geri dönüş de Faz 1'in kendi yolundan
      [2, 0, { ok: false, start: 1 }],
      [2, 1, { ok: true, from: 1 }],
      [8, 1, { ok: false, start: 2 }], // deneme 281
      [8, 7, { ok: true, from: 7 }],
      [8, 13, { ok: true, from: 7 }], // geri dönüş serbest (Faz 14 düzeltmesi)
      [5, 17, { ok: true, from: 4 }], // akış bitti, hata bildirimi Faz 5'e döner
      [17, 16, { ok: true, from: 16 }],
      [9, 3, { ok: false, start: 4 }], // kenar çubuğundan ileri istek
      [0, 0, { ok: true, from: 0 }], // Faz 0 sıranın dışında
    ];
    for (const [phase, ct, want] of rows) {
      expect(phaseEntryDecision({ kind: "start", phase }, ct), `start ${phase} @ct=${ct}`).toEqual(want);
    }
  });
  it("prompt 257: 1 ve üstü bir faz için karar hiçbir zaman `from: 0` değildir (başlat ya da kapandı)", () => {
    for (let phase = 1; phase <= 17; phase++) {
      for (let ct = 0; ct <= 17; ct++) {
        for (const kind of ["start", "closed"] as const) {
          const d = phaseEntryDecision({ kind, phase }, ct);
          expect(d.ok && "from" in d ? d.from : 1, `${kind} ${phase} @ct=${ct}`).not.toBe(0);
        }
      }
    }
  });
  it("tablo: kapandı bildirimi de sırayı atlayamaz", () => {
    expect(phaseEntryDecision({ kind: "closed", phase: 1 }, 0)).toEqual({ ok: true, from: 1 });
    expect(phaseEntryDecision({ kind: "closed", phase: 6 }, 5)).toEqual({ ok: true, from: 6 });
    expect(phaseEntryDecision({ kind: "closed", phase: 13 }, 0)).toEqual({ ok: false, start: 1 });
    expect(phaseEntryDecision({ kind: "closed", phase: 9 }, 16)).toEqual({ ok: true, from: 9 }); // arayüz yeniden incelemesi
  });
  it("sayı: yalnız sıradaki faz kapanınca artar; geri dönüş düşürmez; bozuk değer 0", () => {
    expect(closedThroughAfter(0, 1)).toBe(1);
    expect(closedThroughAfter(1, 2)).toBe(2);
    expect(closedThroughAfter(5, 3)).toBe(5); // geri dönüş
    expect(closedThroughAfter(2, 4)).toBe(2); // sıradan ileri: artmaz (kapı girişte durdurur)
    expect(closedThroughAfter(16, 17)).toBe(17);
    expect(closedThroughAfter(undefined, 0)).toBe(0);
    expect(clampClosedThrough(Number.NaN)).toBe(0);
    expect(clampClosedThrough(40)).toBe(17);
  });
  it("göç türetmesi kuşkuda geride kalır", () => {
    expect(deriveClosedThrough(1)).toBe(0);
    expect(deriveClosedThrough(7)).toBe(6);
    expect(deriveClosedThrough(17)).toBe(16);
    expect(deriveClosedThrough(undefined)).toBe(0);
  });
});

describe("hata onarım yönlendiricisi (saf)", () => {
  it("deneme 281: Faz 1 kapandı, Faz 2 düştü, backend-only → yük kurulmaz, Faz 2 yeniden çalışır", () => {
    expect(fixRouteGate("backend-only", 1)).toEqual({ ok: false, target: 8, rerun: 2 });
    expect(fixRouteGate("ui-only", 1)).toEqual({ ok: false, target: 5, rerun: 2 });
  });
  it("Faz 14 düştü (Faz 13'e kadar kapandı) → Faz 8'e düzeltme dönüşü serbest", () => {
    expect(fixRouteGate("backend-only", 13)).toEqual({ ok: true, target: 8 });
  });
  it("Faz 5 düşüşünün rötuşa çevrilmesi sırası geldiği için geçer; yeni istek planları hedef fazsızdır", () => {
    expect(fixRouteGate("ui-only", 4)).toEqual({ ok: true, target: 5 });
    expect(fixRouteGate("full-stack", 0)).toEqual({ ok: true, target: null });
    expect(fixRouteGate("new-iteration", 0)).toEqual({ ok: true, target: null });
  });
  it("akış bitmişken (17) hata bildirimi Faz 8 ya da 5'e gider", () => {
    expect(fixRouteGate("backend-only", 17).ok).toBe(true);
    expect(fixRouteGate("ui-only", 17).ok).toBe(true);
  });
});

describe("kablolama (kaynak metni)", () => {
  const idx = oneLine(codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8")));
  const fnBody = (name: string) => {
    const at = idx.indexOf(`async function ${name}(`);
    expect(at, name).toBeGreaterThan(0);
    return idx.slice(at, idx.indexOf(" async function ", at + 20));
  };

  it("yönlendirici kapıyı checkpoint'ten, iz kaydından ve yüklerden ÖNCE sorar; takılınca düşen faz yeniden çalışır", () => {
    const kind = idx.indexOf("const kind = fixRouteKind(plannedKind, pending.from_failed_phase);");
    const gate = idx.indexOf("const routeGate = fixRouteGate(kind, runtime.state.closed_through);", kind);
    expect(gate).toBeGreaterThan(kind);
    for (const later of [
      'event: "debug-fix-selected",',
      "const cp = await createCheckpoint(runtime.state.project_root);",
      "pending_backend_fix: fixPayload,",
      "pending_ui_tweak: fixPayload,",
    ]) {
      expect(idx.indexOf(later, kind), later).toBeGreaterThan(gate);
    }
    const refusedEnd = idx.indexOf("const allEvents = await readAuditLog(runtime.state.project_root)", gate);
    expect(refusedEnd).toBeGreaterThan(gate);
    const refused = idx.slice(gate, refusedEnd);
    expect(refused).toContain("henüz kapanmadı; düzeltme sonraki bir fazda uygulanamaz. Faz ${routeGate.rerun} yeniden çalıştırılıyor.");
    expect(refused).toContain("event: FIX_ROUTE_REFUSED_EVENT,");
    expect(refused).toContain("pending_diagnostic: undefined");
    expect(refused).toContain('await startPhase(routeGate.rerun as PhaseId, "fix-route-refused"); return; }');
    expect(refused).not.toContain("fix_return");
    expect(refused).not.toContain("buildRealAppVerifyMarker");
    // Prompt 257: hiçbir faz kapanmamış ve canlı istek yokken düzeltme metnini taşıyan yeni istek açılır (kapsamlı düzeltmenin yolu).
    const asNew = refused.indexOf("if (routeGate.rerun === 1 && noLiveRequest) { await openFixAsNewRequest(");
    expect(asNew).toBeGreaterThan(0);
    expect(refused.indexOf("fixPayload, ); return; }", asNew)).toBeLessThan(refused.indexOf('await startPhase(routeGate.rerun as PhaseId, "fix-route-refused");'));
    expect(idx.indexOf("const fixPayload = `Fix request: ${selected.label}", kind)).toBeLessThan(gate + 200);
    const full = fnBody("openFixAsNewRequest");
    expect(full).toContain("[MyCL AUTOMATED FIX — NOT a user feature request.");
    expect(full).toContain("pending_diagnostic: undefined, fix_return: undefined,");
    expect(full).toContain('await executeAgentDecision({ action: "develop_new_or_iter", reason, topic_slug: "debug-full-stack-fix" }, autoFixIntent);');
    expect(idx).toContain("await openFixAsNewRequest( `🔧 Kapsamlı düzeltme (MyCL — pipeline hatasını gidermek için): **${selected.label}**");
  });

  it("tohumlanan iş Faz 1/2'yi sırayla atlama kaydıyla kapatır, göstergeyi ileri yazmaz; Faz 3 sırası gelince koşar", () => {
    const seeded = idx.slice(idx.indexOf("if (opts?.seedIntent && opts.startPhase && opts.startPhase > 1) {"));
    const block = seeded.slice(0, seeded.indexOf('"seeded-iteration");') + 20);
    expect(block).not.toContain("current_phase: opts.startPhase");
    expect(block).toContain('await skipPhasesInOrder(opts.startPhase - 1, "seeded_intent",');
    expect(block).toContain('await startPhase(opts.startPhase as PhaseId, "seeded-iteration");');
    const skip = fnBody("skipPhasesInOrder");
    expect(skip).toContain("for (let p = ct + 1; p <= upTo; p++) {");
    expect(skip).toContain('await stampPhaseCompletion(runtime.state, p as PhaseId, { kind: "skipped", reason });');
    expect(skip).toContain("closed_through: p,");
    // Sayı 2 iken Faz 3 sırası gelmiştir.
    expect(phaseEntryDecision({ kind: "start", phase: 3 }, 2)).toEqual({ ok: true, from: 2 });
  });

  it("paralel küme Faz 1–8'i atlama kaydıyla kapatıp Faz 9'u kapıdan başlatır", () => {
    expect(idx).toContain(
      'runtime.state = { ...runtime.state, closed_through: 0 }; await skipPhasesInOrder(8, "parallel_batch", "parçalar paralel kümede yazılıp birleştirildi"); await startPhase(9 as PhaseId, "parallel-batch-merge"); return true;',
    );
  });

  it("kenar çubuğu ve model isteği: ileri faz kapanmamış ilk faza düşer (spec denetiminden önce); çalışan akış durdurulmaz", () => {
    const run = fnBody("handleRunPhase");
    const gate = run.indexOf(
      'if (!phaseEntryDecision({ kind: "start", phase: phaseId }, runtime.state.closed_through).ok) { await keepForwardPhaseRequest(phaseId); await startPhase(phaseId, "run_phase"); return; }',
    );
    expect(gate).toBeGreaterThan(0);
    expect(gate).toBeLessThan(run.indexOf("if (await phaseMissingRequiredSpec(phaseId)) {"));
    const ask = fnBody("emitPhaseRunAskq");
    const askGate = ask.indexOf('if (!phaseEntryDecision({ kind: "start", phase: phaseId }, runtime.state.closed_through).ok) {');
    expect(askGate).toBeGreaterThan(0);
    expect(askGate).toBeLessThan(ask.indexOf("markUserInitiatedAbort();"));
    expect(ask).toContain('phaseOrderGate({ kind: "start", phase: phaseId }, "run_phase-busy");');
    expect(phaseEntryDecision({ kind: "start", phase: 9 }, 3)).toEqual({ ok: false, start: 4 });
  });

  it("prompt 257: kapının ileri isteği izinli yolun iki işini korur (bekleyen cevap hariç); sırası gelince koşacağı söylenir", () => {
    const ask = fnBody("emitPhaseRunAskq");
    expect(ask).toContain(
      'if (busy) await keepForwardPhaseRequest(phaseId as PhaseId); else emitChatMessage("system", "Bekleyen bir cevap var. Önce mevcut askq\'yu sonuçlandır."); return; }',
    );
    expect(ask).toContain('await keepForwardPhaseRequest(phaseId as PhaseId); await startPhase(phaseId as PhaseId, "run_phase"); return; }');
    expect(idx).toContain('phaseOrderGate({ kind: "start", phase: target }, "boundary-redirect"); await keepForwardPhaseRequest(target); return false; }');
    const keep = fnBody("keepForwardPhaseRequest");
    expect(keep).toContain("const opensNew = clampClosedThrough(runtime.state.closed_through) === 0 && resumeOpensNewRequest({");
    expect(keep).toContain("await markUserRequestedPhase(phaseId, opensNew);");
    expect(keep).toContain("sırası gelince koşacak.");
    const mark = fnBody("markUserRequestedPhase");
    expect(mark).toContain("needed_phases: updatedScope,");
    expect(mark).toContain("syncNeededPhases();");
  });

  it("giriş: kapı tek akış kuralından sonra; döngü başında sıradaki faz kapanınca sayı artar", () => {
    const adv = idx.slice(idx.indexOf("export async function advanceToNextPhase("), idx.indexOf("async function advanceToNextPhaseInner("));
    expect(adv.indexOf('const g = phaseOrderGate({ kind: "closed", phase: from }, via);')).toBeGreaterThan(
      adv.indexOf("emitChatMessage(\"system\", flowAlreadyRunningMessage(runningFlowPhase()));"),
    );
    const inner = idx.slice(idx.indexOf("async function advanceToNextPhaseInner("));
    const loop = inner.indexOf("while (true) {");
    const rec = inner.indexOf("state = await recordClosedThrough(state, cur);", loop);
    expect(rec).toBeGreaterThan(loop);
    expect(rec).toBeLessThan(inner.indexOf("if (await takeBoundaryRedirect()) return;", loop));
    expect(fnBody("recordClosedThrough")).toContain("const ctNext = closedThroughAfter(ctNow, cur); if (ctNext === ctNow) return state;");
  });

  it("prompt 257: Faz 0 ve altından ilerleme döngüye girmeden reddedilir; akış sonu yalnız Faz 17 kapanınca", () => {
    const adv = idx.slice(idx.indexOf("export async function advanceToNextPhase("), idx.indexOf("async function advanceToNextPhaseInner("));
    const refuse = adv.indexOf("if (from <= 0) { refuseAdvanceFromPhase0(from, via); return; }");
    expect(refuse).toBeGreaterThan(adv.indexOf("emitChatMessage(\"system\", flowAlreadyRunningMessage(runningFlowPhase()));"));
    expect(refuse).toBeLessThan(adv.indexOf("_pipelineDepth++;"));
    expect(refuse).toBeLessThan(adv.indexOf('const g = phaseOrderGate({ kind: "closed", phase: from }, via);'));
    const refuser = idx.slice(idx.indexOf("function refuseAdvanceFromPhase0("), idx.indexOf("export async function advanceToNextPhase("));
    expect(refuser).toContain("event: PHASE_ADVANCE_REFUSED_EVENT,");
    expect(refuser).toContain("detail: `from=${from} via=${via}`");
    const inner = idx.slice(idx.indexOf("async function advanceToNextPhaseInner("));
    const end = inner.indexOf("if (next === null || next === undefined) {");
    expect(inner.indexOf("if (cur !== 17) { await refuseFlowEnd(state, cur); return; }", end)).toBe(end + "if (next === null || next === undefined) { ".length);
    expect(fnBody("refuseFlowEnd")).toContain("event: FLOW_END_REFUSED_EVENT,");
  });

  it("prompt 257: Faz 1 tek yoldan — devam, kenar çubuğu ve kapı `runPhase1InOrder`; yarım istek kendi metniyle, sayı 0", () => {
    expect(fnBody("startPhase")).toContain('if ("phase1" in g) { await runPhase1InOrder(); return; }');
    expect(idx).toContain('await startPhase((giris.kind === "phase1" ? 1 : giris.from + 1) as PhaseId, "resume_pipeline");');
    expect(fnBody("handleRunPhase")).toContain("if (phaseId === 1) { await runPhase1InOrder(); return; }");
    // tanım, `runPhase1InOrder` ve açılıştaki yarım Faz 1 (kendi kayıt metniyle; değişmedi)
    expect(idx.split("restartPhase1WithIntent(").length - 1).toBe(3);
    expect(idx).toContain("void restartPhase1WithIntent(interrupted.intentText)");
    const p1 = fnBody("runPhase1InOrder");
    expect(p1).toContain("await openRequestFromResume(PHASE1_TEXT_PLACEHOLDER); return; }");
    expect(p1).toContain(
      "const text = await phase1RestartText(runtime.state); runtime.state = { ...runtime.state, current_phase: 1, closed_through: 0, updated_at: Date.now() }; await saveState(runtime.state); await restartPhase1WithIntent(text);",
    );
    const txt = fnBody("phase1RestartText");
    const order = [
      "if (st.intent_summary) return st.intent_summary;",
      "const taskText = await currentTaskIntentText(st.project_root); if (taskText) return taskText;",
      "const interrupted = await detectInterruptedPhase1({ ...st, current_phase: 1 }); if (interrupted) return interrupted.intentText;",
      "Faz 1 isteği senden yeniden isteyecek.",
      "return PHASE1_TEXT_PLACEHOLDER;",
    ].map((s) => txt.indexOf(s));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("yeni iş, düşen iş ve vazgeçilen niyet sayıyı sıfırlar", () => {
    expect(idx).toContain("if (!opts?.resumePaused) runtime.state = { ...runtime.state, fix_return: undefined, closed_through: 0 };");
    const dropped = idx.slice(idx.indexOf("function droppedIterationReset(): Partial<State> {"));
    expect(dropped.slice(0, dropped.indexOf("};") + 2)).toContain("closed_through: 0,");
    // yeni yineleme, düşen iş, vazgeçilen niyet; prompt 257: yeniden başlayan Faz 1 (`runPhase1InOrder`)
    expect(idx.split("current_phase: 1, closed_through: 0,").length - 1).toBe(4);
  });

  it("çağrısı olmayan tek seferlik faz koşusu silindi", () => {
    expect(idx).not.toContain("async function runPhaseOnce(");
    expect(idx).not.toContain('"only_run"');
  });
});
