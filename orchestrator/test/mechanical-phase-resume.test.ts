// Prompt 143 (koşu 134 → 135): Faz 12'nin ek taramaları sürerken akış kesildi (`phase-12-skipped` + iki ek tarama geçişi, tamamlanma
// yok, current_phase 12). Açılışta kesinti tespiti atlamayı "ele alındı" saydı → null → drain → iş Faz 1'den BAŞTAN (Faz 1-4
// yeniden üretildi). Mekanik fazlar (10-16) için "ele alındı" yalnız `phase-N-complete`'tir.

import { describe, expect, it } from "vitest";
import { computeMidPipeline, decideBootQueueAction, detectInterruptedPhase2To9Pure } from "../src/resume-detection.js";
import type { AuditEvent, PhaseId, State } from "../src/types.js";

const ev = (ts: number, phase: number, event: string, detail?: string): AuditEvent =>
  ({ ts, phase: phase as PhaseId, event, caller: "mycl-orchestrator", ...(detail ? { detail } : {}) }) as AuditEvent;
type St = Parameters<typeof decideBootQueueAction>[0];
const st = (cp: number, o: Partial<State> = {}): St =>
  ({ current_phase: cp as PhaseId, iteration_count: 7, iteration_started_at: 1000, intent_summary: "Sahipler sayfası", ...o }) as St;
const running = [{ id: "t1", status: "running", started_at: 900 }];

// Koşu 134'ün yeniden koşusu, 12:17:29 (kısaltılmış).
const run134 = (): AuditEvent[] => [
  ev(1100, 10, "phase-10-complete"),
  ev(1200, 11, "phase-11-complete"),
  ev(1300, 12, "phase-12-skipped", 'missing_command cmd="npm run perf"'),
  ev(1301, 12, "bundle-budget-pass"),
  ev(1302, 12, "db-schema-perf-pass"),
];

describe("mekanik faz kesintisi — kaldığı fazdan (prompt 143)", () => {
  it("(a) 134: Faz 12 atlama + ek tarama geçişleri, tamamlanma yok → {12}; kuyruk → resume (Faz 1'den baştan DEĞİL)", () => {
    expect(detectInterruptedPhase2To9Pure(st(12), run134())).toEqual({ phaseId: 12 });
    expect(decideBootQueueAction(st(12), running, run134())).toEqual({ kind: "resume", phaseId: 12, taskId: "t1" });
  });
  it("(b) phase-12-complete var, current_phase hâlâ 12 → akış 12 ile 13 arasında durmuş → {13}", () => {
    const events = [...run134(), ev(1303, 12, "phase-12-covered-by-extras", "bundle-budget,db-schema-perf"), ev(1304, 12, "phase-12-complete")];
    expect(detectInterruptedPhase2To9Pure(st(12), events)).toEqual({ phaseId: 13 });
    expect(decideBootQueueAction(st(12), running, events)).toEqual({ kind: "resume", phaseId: 13, taskId: "t1" });
    // Faz 16 tamamlandı, current_phase 16 → Faz 17'den
    expect(detectInterruptedPhase2To9Pure(st(16), [ev(1500, 16, "phase-16-complete")])).toEqual({ phaseId: 17 });
  });
  it("BAYAT tamamlanma: akış ileri gidip N'ye geri döndüyse (geç düzeltmenin yeniden denetimi) N yeniden koşar", () => {
    // Faz 10 tamamlandı, Faz 11'in düzeltmesi ürün dosyasına dokundu → akış Faz 10'a döndü, Faz 10 koşarken kesildi.
    const events = [
      ev(1100, 10, "phase-10-complete"),
      ev(1200, 11, "simplify-agnostic-fail"),
      ev(1210, 11, "late-fix-recheck", "package.json"),
    ];
    expect(detectInterruptedPhase2To9Pure(st(10), events)).toEqual({ phaseId: 10 });
    // İnceleme bulgusu 1: yeniden denetimi BAŞLATAN faz (13) kendisi yeniden koşarken kesildi — sonrasında yalnız düşük fazlar
    // ve 13'ün olayları var; late-fix-recheck damgası tamamlanmayı bayat yapar → {13} (eskiden {14} — kapı atlanırdı).
    const p13 = [
      ev(1300, 13, "phase-13-complete", "gate_autofix_resolved"),
      ev(1301, 13, "late-fix-recheck", "package.json"),
      ev(1400, 10, "phase-10-complete"),
      ev(1500, 11, "phase-11-complete"),
      ev(1600, 12, "phase-12-complete"),
      ev(1700, 13, "security-pass"),
    ];
    expect(detectInterruptedPhase2To9Pure(st(13), p13)).toEqual({ phaseId: 13 });
    // yeniden denetim damgasından hemen sonra kesildi (current_phase henüz 10'a yazılmadı) → {13}
    expect(detectInterruptedPhase2To9Pure(st(13), p13.slice(0, 2))).toEqual({ phaseId: 13 });
    // İnceleme bulgusu 2: kapı içi düzeltme tamamlanmayı yazdı, sonra regresyon koruması düştü → tamamlanma bayat → {N}
    const rg = [ev(1300, 14, "phase-14-complete", "gate_autofix_resolved"), ev(1301, 14, "regression-guard-fail", "x")];
    expect(detectInterruptedPhase2To9Pure(st(14), rg)).toEqual({ phaseId: 14 });
    // tamamlanmadan sonra yalnız fazın kendi geçiş/bilgi olayları ve faz 0 izleyici olayı → {N+1}
    const ok = [
      ev(1300, 14, "phase-14-complete", "gate_autofix_resolved"),
      ev(1301, 14, "regression-guard-pass", "fix sonrası tam test geçti"),
      ev(1302, 14, "app-restart-after-fix", "restarted"),
      ev(1303, 0, "runtime-error-captured"),
    ];
    expect(detectInterruptedPhase2To9Pure(st(14), ok)).toEqual({ phaseId: 15 });
    // önceki yinelemenin tamamlanması kapsam dışı → yine {10}
    expect(detectInterruptedPhase2To9Pure(st(10), [ev(500, 10, "phase-10-complete")])).toEqual({ phaseId: 10 });
  });
  it("(c) Faz 17 tamamlanmış → null; finish dalı ve computeMidPipeline 'bitmiş akış' aynen", () => {
    const done = [ev(1600, 16, "phase-16-complete"), ev(1700, 17, "phase-17-complete")];
    expect(detectInterruptedPhase2To9Pure(st(17), done)).toBeNull();
    expect(decideBootQueueAction(st(17), running, done)).toEqual({ kind: "finish", taskId: "t1" });
    expect(
      computeMidPipeline({ currentPhase: 17, interruptedPhase: null, hasPendingQueueWork: false, pendingUiTweak: false, pendingDiagnostic: false }),
    ).toBe(false);
    // Faz 17 yarıda → {17} (aynen)
    expect(detectInterruptedPhase2To9Pure(st(17), [ev(1600, 16, "phase-16-complete")])).toEqual({ phaseId: 17 });
  });
  it("(d) Faz 2-9 kuralları aynen: onay fazı bayat tamamlanmayla parkta → aynı faz; Faz 6 tamam → null", () => {
    expect(detectInterruptedPhase2To9Pure(st(8), [ev(1100, 8, "phase-8-complete")])).toEqual({ phaseId: 8 });
    expect(detectInterruptedPhase2To9Pure(st(6), [ev(1100, 6, "phase-6-complete")])).toBeNull();
    expect(detectInterruptedPhase2To9Pure(st(5), [ev(1100, 5, "phase-5-skipped")])).toEqual({ phaseId: 5 });
    expect(detectInterruptedPhase2To9Pure(st(1), [])).toBeNull();
  });
  it("davranış regresyonu: env-parked, none, standDown ve niyet boş dalları aynen", () => {
    expect(
      decideBootQueueAction(st(12, { pending_env_block: { program: "x", signal: "s", phase: 12, task_id: "t1" } }), running, run134()),
    ).toEqual({ kind: "env-parked", taskId: "t1" });
    expect(decideBootQueueAction(st(12), [], run134()).kind).toBe("none");
    expect(decideBootQueueAction(st(12, { intent_summary: "" }), running, run134()).kind).toBe("drain");
    const diag = st(12, { pending_diagnostic: { phase: "D2_WAITING", askq_id: "a", rootCauseTR: "r", options: [], ts: 1 } as State["pending_diagnostic"] });
    expect(decideBootQueueAction(diag, running, run134()).kind).toBe("drain");
  });
});
