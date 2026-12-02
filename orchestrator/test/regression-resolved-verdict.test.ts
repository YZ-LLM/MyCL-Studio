// Prompt 141 (koşu 133): Faz 11'in düzeltmesi iki testi bozdu (`regression-guard-fail`, faz 11), Faz 14'ün düzeltmesi onardı
// ve regresyon koruması "fix sonrası tam test geçti" yazdı; ürün doğru, iş "done" — ama hüküm PARTIAL, `gateFailures: [11]`.

import { describe, expect, it } from "vitest";
import { computeVerdict, lastOutcomeByPhase, REGRESSION_GUARD_GREEN_DETAIL } from "../src/harness-verdict.js";
import type { AuditEvent } from "../src/types.js";

const ev = (phase: number, event: string, detail?: string): AuditEvent =>
  ({ ts: 1, phase, event, caller: "mycl-orchestrator", ...(detail !== undefined ? { detail } : {}) }) as AuditEvent;

// Koşu 133'ün olay dizisi (audit.log 11:19-11:28, kısaltılmış).
const run133 = (): AuditEvent[] => [
  ev(10, "lint-pass"),
  ev(10, "phase-10-complete"),
  ev(11, "phase-11-skipped", 'ts_tool_js_project cmd="npx --no-install ts-prune --error"'),
  ev(11, "simplify-agnostic-fail", "simplify: kopya kod 117 satır arttı"),
  ev(11, "phase-11-covered-by-extras", "simplify-agnostic"),
  ev(11, "phase-11-skipped", 'ts_tool_js_project cmd="npx --no-install ts-prune --error"'),
  ev(11, "simplify-agnostic-pass"),
  ev(11, "phase-11-covered-by-extras", "simplify-agnostic"),
  ev(11, "phase-11-complete", "gate_autofix_resolved"),
  ev(11, "regression-guard-fail", "fix REGRESYON yarattı — yeni kırılan: a non-matching substring yields the no-results message"),
  ev(11, "mahkeme-escalate-accept-continue", "Bulgu gerçek."),
  ev(13, "phase-13-complete"),
  ev(14, "unit-fail", "Kırık testler (2)"),
  ev(14, "unit-pass", 'cmd="npm test" rescans=0'),
  ev(14, "phase-14-complete", "gate_autofix_resolved"),
  ev(14, "regression-guard-pass", REGRESSION_GUARD_GREEN_DETAIL),
  ev(16, "realapp-verify-pass"),
  ev(17, "phase-17-complete"),
];

describe("lastOutcomeByPhase — sonradan tamamen onarılan regresyon (prompt 141)", () => {
  it("(a) koşu 133 → faz 11 çözüldü, açık düşüş yok, hüküm PASS", () => {
    const r = lastOutcomeByPhase(run133());
    expect(r.gateFailures).toEqual([]);
    expect(r.resolvedFailures.map((f) => f.phase)).toContain(11);
    expect(r.resolvedFailures.find((f) => f.phase === 11)?.event).toBe("regression-guard-fail");
    expect(computeVerdict(run133()).verdict).toBe("PASS");
  });
  it("(b) sonraki geçiş 'no-new' ise faz açık kalır", () => {
    const events = run133().map((e) =>
      e.event === "regression-guard-pass" ? ev(14, "regression-guard-pass", "no-regression (pre-existing 2 fail, fix added 0)") : e,
    );
    expect(lastOutcomeByPhase(events).gateFailures.map((f) => f.phase)).toEqual([11]);
    expect(computeVerdict(events).verdict).toBe("PARTIAL");
  });
  it("(c) fazın kendi kapısının düşüşü de açıksa faz açık kalır", () => {
    const events: AuditEvent[] = [
      ev(11, "simplify-agnostic-fail", "x"),
      ev(11, "regression-guard-fail", "y"),
      ev(14, "regression-guard-pass", REGRESSION_GUARD_GREEN_DETAIL),
      ev(17, "phase-17-complete"),
    ];
    expect(lastOutcomeByPhase(events).gateFailures.map((f) => f.phase)).toEqual([11]);
    // kabul tamamlanması da kendi düşüş işaretidir → açık kalır
    const accepted = [ev(11, "regression-guard-fail", "y"), ev(11, "phase-11-complete", "soft_complete_after_fail"), ev(14, "regression-guard-pass", REGRESSION_GUARD_GREEN_DETAIL)];
    expect(lastOutcomeByPhase(accepted).gateFailures.map((f) => f.phase)).toEqual([11]);
  });
  it("(d) yeşil kanıt regresyondan ÖNCE geldiyse çözüm sayılmaz", () => {
    const events: AuditEvent[] = [
      ev(10, "regression-guard-pass", REGRESSION_GUARD_GREEN_DETAIL),
      ev(11, "regression-guard-fail", "y"),
      ev(17, "phase-17-complete"),
    ];
    expect(lastOutcomeByPhase(events).gateFailures.map((f) => f.phase)).toEqual([11]);
  });
  it("yalnız unit-pass (Faz 14 daraltılmış koşabilir) regresyonu çözmez; çözülmüş faz yeniden düşerse yine açık", () => {
    const unitOnly = run133().filter((e) => e.event !== "regression-guard-pass");
    expect(lastOutcomeByPhase(unitOnly).gateFailures.map((f) => f.phase)).toEqual([11]);
    const refail = [...run133(), ev(11, "regression-guard-fail", "yine")];
    expect(lastOutcomeByPhase(refail).gateFailures.map((f) => f.phase)).toEqual([11]);
  });
  it("davranış regresyonu: temiz tamamlanma, atlama sonrası tamamlanma ve kabul tamamlanması kuralları aynen", () => {
    expect(lastOutcomeByPhase([ev(13, "security-fail"), ev(13, "phase-13-complete")]).gateFailures).toEqual([]);
    expect(
      lastOutcomeByPhase([ev(12, "perf-fail"), ev(12, "phase-12-skipped", "missing_command"), ev(12, "phase-12-complete")]).gateFailures.map(
        (f) => f.phase,
      ),
    ).toEqual([12]);
    expect(lastOutcomeByPhase([ev(13, "phase-13-complete", "soft_complete_after_fail")]).gateFailures.map((f) => f.phase)).toEqual([13]);
  });
});
