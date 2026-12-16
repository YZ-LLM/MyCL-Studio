// Prompt 181: süre bütçesi, uygulanmış bir düzeltmenin doğrulama koşusunu engellemesin.
// Deneme 153: Faz 16 düştü; mahkeme + hata analizi + Faz 5 rötuşuyla düzeltme (~20 dk) uygulandı, akış kapılara döndü; Faz 16'ya
// yeniden girişte bütçe zaten aşıldığı için kapı HİÇ koşmadı (`phase-budget-exceeded … yeniden denenmeden önce bütçe zaten
// aşılmıştı`), düzeltme ölçülmedi ve iş Faz 1'den yeniden başlamak zorunda kaldı.
// Prompt 185: kesin kapıya (10–17) yeniden giriş her zaman ölçümdür. Süresini aşıp GEÇMİŞ bir kapıya aynı yinelemede yeniden
// girilince (Faz 16 kurulumundan sonraki yeniden koşu, geç düzeltme yeniden denetimi, sonraki bir kapının düzeltme dönüşü) iş
// "bütçe aşıldı" diye duruyordu; "yineleme ve faz başına bir kez" sınırı da kalktı.

import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { codeText, oneLine } from "./helpers/source-text.js";
import { computeVerdict } from "../src/harness-verdict.js";
import { fixReturnStep } from "../src/resume-decision.js";
import {
  budgetReentryDecision,
  carriedFixReturn,
  isGatePhase,
  PHASE_BUDGET_VERIFY_RUN_EVENT,
  phaseBudgetActiveStatus,
  phaseBudgetBegin,
  resetPhaseBudgets,
} from "../src/phase-budget.js";

const MIN = 60_000;
const MODEL_PHASES = [1, 2, 3, 4, 5, 7, 8, 9];
const GATE_PHASES = [10, 11, 12, 13, 14, 15, 16, 17];

describe("saf karar: yeniden giriş", () => {
  it("bütçe aşılmadı → bugünkü yol (kapı fazı ve model fazı)", () => {
    for (const phase of [...MODEL_PHASES, ...GATE_PHASES]) expect(budgetReentryDecision({ phase, exceeded: false })).toBe("run");
  });
  it("aşıldı, kesin kapı, düzeltme dönüşü değil (ör. Faz 16 kurulumundan sonraki yeniden koşu) → artık ret değil, ölçüm koşusu", () => {
    // Eskiden "stop": karar girişin düzeltme dönüşünün hedefi olup olmadığına bakıyordu; girdisi artık yalnız faz ve aşım.
    expect(budgetReentryDecision({ phase: 16, exceeded: true })).toBe("verify-run");
  });
  it("aşıldı ve kesin kapı (10–17) → ölçüm koşusu", () => {
    for (const phase of GATE_PHASES) expect(budgetReentryDecision({ phase, exceeded: true })).toBe("verify-run");
  });
  it("aynı yineleme ve fazda ikinci kez → artık ret değil, yine ölçüm koşusu (bir kez sınırı yok)", () => {
    expect([1, 2].map(() => budgetReentryDecision({ phase: 14, exceeded: true }))).toEqual(["verify-run", "verify-run"]);
  });
  it("aşıldı ve model fazı (1–9) → bugünkü ret", () => {
    for (const phase of MODEL_PHASES) expect(budgetReentryDecision({ phase, exceeded: true })).toBe("stop");
    expect(isGatePhase(9)).toBe(false);
    expect(isGatePhase(18)).toBe(false);
  });
});

describe("bulgunun kilidi (gerçek sayaç): süresini aşıp geçen faza aynı yinelemede yeniden giriş", () => {
  beforeEach(() => resetPhaseBudgets());
  afterEach(() => resetPhaseBudgets());
  const k = "/proje#1-0";
  it("Faz 14 dilimi 12 dk (bütçe 5 dk), Faz 15'e geçildi, Faz 14'e yeniden girildi → aşıldı, karar ölçüm koşusu", () => {
    phaseBudgetBegin(k, 14, 0, 0);
    phaseBudgetBegin(k, 15, 12 * MIN, 0);
    phaseBudgetBegin(k, 14, 13 * MIN, 0);
    const s = phaseBudgetActiveStatus(13 * MIN, 0);
    expect(s).toMatchObject({ phase: 14, elapsedMs: 12 * MIN, budgetMs: 5 * MIN, exceeded: true });
    expect(budgetReentryDecision({ phase: 14, exceeded: !!s && s.exceeded && s.phase === 14 })).toBe("verify-run");
  });
  it("aynı kurgu Faz 8 için (dilim 31 dk, bütçe 30 dk) → bugünkü ret", () => {
    phaseBudgetBegin(k, 8, 0, 0);
    phaseBudgetBegin(k, 9, 31 * MIN, 0);
    phaseBudgetBegin(k, 8, 32 * MIN, 0);
    const s = phaseBudgetActiveStatus(32 * MIN, 0);
    expect(s).toMatchObject({ phase: 8, elapsedMs: 31 * MIN, budgetMs: 30 * MIN, exceeded: true });
    expect(budgetReentryDecision({ phase: 8, exceeded: !!s && s.exceeded && s.phase === 8 })).toBe("stop");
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
  it("olay adı hüküm soneki taşımaz ve hükmü değiştirmez (iki ayrıntıda da)", () => {
    expect(PHASE_BUDGET_VERIFY_RUN_EVENT).toBe("phase-budget-verify-run");
    expect(/-(fail|pass|skipped|complete)$/.test(PHASE_BUDGET_VERIFY_RUN_EVENT)).toBe(false);
    const complete = { ts: 1, phase: 16 as const, event: "phase-16-complete", caller: "mycl-orchestrator" as const };
    const ev = { ts: 2, phase: 16 as const, event: PHASE_BUDGET_VERIFY_RUN_EVENT, caller: "mycl-orchestrator" as const, detail: "elapsed=1178s budget=600s | düzeltme dönüşü: kapı bir kez koşuyor" };
    expect(computeVerdict([complete, ev]).verdict).toBe(computeVerdict([complete]).verdict);
    const ev2 = { ...ev, detail: "elapsed=726s budget=600s | yeniden giriş: kapı yalnız ölçülüyor" };
    expect(computeVerdict([complete, ev2]).verdict).toBe(computeVerdict([complete]).verdict);
  });
  it("yeniden giriş karar noktası: ölçüm kararı önce sorulur, değilse bugünkü denetim", () => {
    const begin = src.indexOf("phaseBudgetBegin(phaseBudgetIterKey(), next, Date.now(), askqWaitTotalMs());");
    const ask = src.indexOf("const reentry = await budgetVerifyRunAtReentry(state, next); state = reentry.state; const verifyRun = reentry.verifyRun;", begin);
    const check = src.indexOf("if ( !verifyRun && await failIfPhaseBudgetExceeded( next, `yeniden denenmeden önce bütçe zaten aşılmıştı;", begin);
    expect(ask).toBeGreaterThan(begin);
    expect(check).toBeGreaterThan(ask);
  });
  it("karar yalnız faz ve aşımla, bir kez sınırı yok; işaret tüketimi aynen, yalnız metni seçer: iki ileti ve iki olay ayrıntısı", () => {
    expect(src).toContain("const fixReturnTarget = !!fr && fr.failed_phase === next && fr.iteration === (st.iteration_count ?? 1);");
    expect(src).toContain("if (fixReturnTarget) { st = { ...st, fix_return: undefined }; runtime.state = st; await saveState(st); }");
    expect(src).toContain("const decision = budgetReentryDecision({ phase: next, exceeded: !!b && b.phase === next });");
    expect(src).toContain('if (decision !== "verify-run" || !b) return { state: st, verifyRun: false };');
    expect(src).not.toMatch(/_budgetVerifyRun/); // prompt 185: silinen "bir kez" kümesi kaynakta yok
    expect(src).toContain(
      "fixReturnTarget ? `⏱️ Faz ${next} bütçesi aşıldı ama uygulanan düzeltme henüz ölçülmedi; kapıyı bir kez koşuyorum.` : `⏱️ Faz ${next} bütçesi bu işte aşılmıştı; kapıya yeniden girildi, yeni düzeltme ya da analiz başlatmadan yalnız ölçüyorum.`,",
    );
    expect(src).toContain("event: PHASE_BUDGET_VERIFY_RUN_EVENT,");
    expect(src).toContain("const spent = `elapsed=${Math.round(b.elapsedMs / 1000)}s budget=${Math.round(b.budgetMs / 1000)}s`;");
    expect(src).toContain('detail: `${spent} | ${fixReturnTarget ? "düzeltme dönüşü: kapı bir kez koşuyor" : "yeniden giriş: kapı yalnız ölçülüyor"}`,');
  });
  it("Faz 13 bulgu kuyruğu: bütçesi aşılmış yeniden girişte sıradaki bulgunun düzeltmesine geçilmez, kuyruk biter, kapı bir kez ölçülür", () => {
    const entry = src.indexOf("const verifyRun = reentry.verifyRun;");
    const at = src.indexOf('if (verifyRun && advanceDecision(runtime.findingQueue) === "asked") {', entry);
    const cut = src.indexOf("runtime.findingQueue = null;", at);
    const adv = src.indexOf("const r = await advanceFindingQueue();", at);
    expect(at).toBeGreaterThan(entry);
    expect(cut).toBeGreaterThan(at);
    expect(adv).toBeGreaterThan(cut); // else dalı: bugünkü ilerletme
    expect(src.slice(at, adv)).toContain("güvenlik kapısını bir kez ölçüyorum.");
    expect(src.slice(at, adv)).not.toContain("answerAskqAutomatically");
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
    expect(src).toContain("if (await failIfPhaseBudgetExceeded(13 as PhaseId, stderr)) return;"); // prompt 271: Faz 13 düşüşü handleSecurityGateFail içinde
  });
});
