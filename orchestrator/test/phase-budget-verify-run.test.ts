// Prompt 181: süre bütçesi, uygulanmış bir düzeltmenin doğrulama koşusunu engellemesin.
// Deneme 153: Faz 16 düştü; mahkeme + hata analizi + Faz 5 rötuşuyla düzeltme (~20 dk) uygulandı, akış kapılara döndü; Faz 16'ya
// yeniden girişte bütçe zaten aşıldığı için kapı HİÇ koşmadı (`phase-budget-exceeded … yeniden denenmeden önce bütçe zaten
// aşılmıştı`), düzeltme ölçülmedi ve iş Faz 1'den yeniden başlamak zorunda kaldı.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { codeText, oneLine } from "./helpers/source-text.js";
import { computeVerdict } from "../src/harness-verdict.js";
import { fixReturnStep } from "../src/resume-decision.js";
import {
  budgetReentryDecision,
  carriedFixReturn,
  isGatePhase,
  PHASE_BUDGET_VERIFY_RUN_EVENT,
} from "../src/phase-budget.js";

describe("saf karar: yeniden giriş", () => {
  const d = (o: Partial<Parameters<typeof budgetReentryDecision>[0]>) =>
    budgetReentryDecision({ phase: 16, exceeded: true, fixReturnTarget: true, exceptionUsed: false, ...o });
  it("bütçe aşılmadı → bugünkü yol (her durumda)", () => {
    expect(d({ exceeded: false })).toBe("run");
    expect(d({ exceeded: false, fixReturnTarget: false })).toBe("run");
    expect(d({ exceeded: false, phase: 8 })).toBe("run");
  });
  it("aşıldı ve düzeltme dönüşü değil → bugünkü ret", () => {
    expect(d({ fixReturnTarget: false })).toBe("stop");
  });
  it("aşıldı, düzeltme dönüşü, kapı fazı, ilk kullanım → kapı bir kez koşar", () => {
    for (const phase of [10, 11, 12, 13, 14, 15, 16, 17]) expect(d({ phase })).toBe("verify-once");
  });
  it("aynı yineleme ve fazda ikinci kullanım → bugünkü ret", () => {
    expect(d({ exceptionUsed: true })).toBe("stop");
  });
  it("aşıldı, düzeltme dönüşü, model fazı → bugünkü ret", () => {
    for (const phase of [1, 2, 3, 4, 5, 7, 8, 9]) expect(d({ phase })).toBe("stop");
    expect(isGatePhase(9)).toBe(false);
    expect(isGatePhase(18)).toBe(false);
  });
});

describe("düzeltme dönüşü işareti hedef kapıya girene kadar taşınır", () => {
  const flag = { skip_phases: [7, 8, 9], iteration: 2, failed_phase: 16 };
  it("kapılara dönüşte (Faz 10) tüketilirken faz atlatmayan işaret olarak kalır; hedefte ve öncesinde taşınır, sonrasında silinir", () => {
    expect(fixReturnStep(flag, 10, 2)).toBe("consume");
    const carried = carriedFixReturn(flag, 10, 2)!;
    expect(carried).toEqual({ skip_phases: [], iteration: 2, failed_phase: 16 });
    // boş atlama listesiyle hiçbir faz atlanmaz (bugünkü fixReturnStep "consume")
    for (const p of [11, 12, 13, 14, 15, 16, 17]) expect(fixReturnStep(carried, p, 2)).toBe("consume");
    expect(carriedFixReturn(carried, 16, 2)).toEqual(carried);
    expect(carriedFixReturn(carried, 17, 2)).toBeUndefined();
  });
  it("başka yineleme, kapı fazı olmayan hedef ya da işaret yok → bugünkü gibi silinir", () => {
    expect(carriedFixReturn(flag, 10, 3)).toBeUndefined();
    expect(carriedFixReturn({ ...flag, failed_phase: 8 }, 8, 2)).toBeUndefined();
    expect(carriedFixReturn(undefined, 10, 2)).toBeUndefined();
  });
});

describe("olay ve kablolama", () => {
  const src = oneLine(codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8")));
  it("olay adı hüküm soneki taşımaz ve hükmü değiştirmez", () => {
    expect(PHASE_BUDGET_VERIFY_RUN_EVENT).toBe("phase-budget-verify-run");
    expect(/-(fail|pass|skipped|complete)$/.test(PHASE_BUDGET_VERIFY_RUN_EVENT)).toBe(false);
    const complete = { ts: 1, phase: 16 as const, event: "phase-16-complete", caller: "mycl-orchestrator" as const };
    const ev = { ts: 2, phase: 16 as const, event: PHASE_BUDGET_VERIFY_RUN_EVENT, caller: "mycl-orchestrator" as const, detail: "elapsed=1178s budget=600s | düzeltme dönüşü: kapı bir kez koşuyor" };
    expect(computeVerdict([complete, ev]).verdict).toBe(computeVerdict([complete]).verdict);
  });
  it("yeniden giriş karar noktası: istisna önce sorulur, değilse bugünkü denetim", () => {
    const begin = src.indexOf("phaseBudgetBegin(phaseBudgetIterKey(), next, Date.now(), askqWaitTotalMs());");
    const ask = src.indexOf("const reentry = await budgetVerifyRunAtReentry(state, next); state = reentry.state; const verifyRun = reentry.verifyRun;", begin);
    const check = src.indexOf("if ( !verifyRun && await failIfPhaseBudgetExceeded( next, `yeniden denenmeden önce bütçe zaten aşılmıştı;", begin);
    expect(ask).toBeGreaterThan(begin);
    expect(check).toBeGreaterThan(ask);
  });
  it("istisna: hedef girişte işaret tüketilir, yineleme ve faz başına bir kez, görünür satır ve olay", () => {
    expect(src).toContain("const fixReturnTarget = !!fr && fr.failed_phase === next && fr.iteration === (st.iteration_count ?? 1);");
    expect(src).toContain("if (fixReturnTarget) { st = { ...st, fix_return: undefined }; runtime.state = st; await saveState(st); }");
    expect(src).toContain("exceeded: !!b && b.phase === next, fixReturnTarget, exceptionUsed: _budgetVerifyRunUsed.has(key),");
    expect(src).toContain("_budgetVerifyRunUsed.add(key);");
    expect(src).toContain("`⏱️ Faz ${next} bütçesi aşıldı ama uygulanan düzeltme henüz ölçülmedi; kapıyı bir kez koşuyorum.`");
    expect(src).toContain("event: PHASE_BUDGET_VERIFY_RUN_EVENT,");
    expect(src).toContain("detail: `elapsed=${Math.round(b.elapsedMs / 1000)}s budget=${Math.round(b.budgetMs / 1000)}s | düzeltme dönüşü: kapı bir kez koşuyor`,");
  });
  it("kapı düşüşünden gelen düzeltmede atlanacak faz olmasa da işaret kurulur; arayüz yeniden inceleme denetimi boş işareti yok sayar", () => {
    expect(src).toContain(
      'const fixReturn = typeof pending.from_failed_phase === "number" && (fixSkips.length > 0 || (!!pending.from_error_analysis && isGatePhase(pending.from_failed_phase))) ? { skip_phases: fixSkips,',
    );
    expect(src).toContain("let fixFlow = (state.fix_return?.skip_phases.length ?? 0) > 0;");
    // boş atlama listeli işaret hiçbir faz atlatmaz ve kapıya kadar taşınır
    const empty = { skip_phases: [] as number[], iteration: 1, failed_phase: 16 };
    for (const p of [5, 7, 8, 9, 10]) expect(fixReturnStep(empty, p, 1)).toBe("consume");
    expect(carriedFixReturn(empty, 5, 1)).toEqual(empty);
  });
  it("kapılara dönüşte işaret taşınır; failPhase içindeki karar noktası ve Faz 13 yolu değişmedi", () => {
    expect(src).toContain("const carried = carriedFixReturn(state.fix_return, next, state.iteration_count ?? 1);");
    expect(src).toContain("if (!carried || state.fix_return?.skip_phases.length !== 0) { state = { ...state, fix_return: carried };");
    expect(src).toContain("if (await failIfPhaseBudgetExceeded(n, ctrl?.lastFailReason ?? message)) return;");
    expect(src).toContain("if (await failIfPhaseBudgetExceeded(13 as PhaseId, outcome.stderr)) return;");
  });
});
