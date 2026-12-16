// Prompt 146 (Ümit'in isteği: "her fazın max timeout kaç olmalıdır düşün. her faz ayrı iş yapıyor"): faz başına üst süre bütçesi.
// Koşu 116: Faz 8 düşüşleri 17/31/34 dk, iş 2 saatte bitmedi; koşu 138: Faz 16 33 dk; koşu 123: Faz 13 ~17 dk döngü.

import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  evaluatePhaseBudget,
  fmtMin,
  PHASE_BUDGET_MIN,
  phaseBudgetActiveStatus,
  phaseBudgetBegin,
  phaseBudgetExceededNow,
  phaseBudgetMs,
  phaseBudgetPause,
  registerPhaseBudgetGuard,
  resetPhaseBudgets,
} from "../src/phase-budget.js";
import { askqWaitTotalMs, clearActiveAskq, emitAskq, registerWorkIndependentAskq } from "../src/ipc.js";
import { runGateAutofix } from "../src/gate-autofix.js";
import type { MyclConfig } from "../src/config.js";
import type { State } from "../src/types.js";

const MIN = 60_000;
afterEach(() => {
  registerPhaseBudgetGuard(null);
  resetPhaseBudgets();
});

describe("(a) saf bütçe", () => {
  it("tablo: danışman değerleri; Faz 6 ve Faz 0 bütçesiz", () => {
    expect(PHASE_BUDGET_MIN).toEqual({ 1: 8, 2: 4, 3: 2, 4: 6, 5: 25, 7: 6, 8: 30, 9: 10, 10: 5, 11: 5, 12: 6, 13: 15, 14: 5, 15: 5, 16: 10, 17: 8 });
    expect(phaseBudgetMs(8)).toBe(30 * MIN);
    expect(phaseBudgetMs(6)).toBeNull();
    expect(phaseBudgetMs(0)).toBeNull();
  });
  it("soru bekleme düşülür; sınırın iki tarafı (eşit = aşılmadı, +1 ms = aşıldı)", () => {
    const base = { phase: 13, priorMs: 0, segStartMs: 0 };
    expect(evaluatePhaseBudget({ ...base, nowMs: 15 * MIN, segAskqWaitMs: 0 })!.exceeded).toBe(false);
    expect(evaluatePhaseBudget({ ...base, nowMs: 15 * MIN + 1, segAskqWaitMs: 0 })!.exceeded).toBe(true);
    // 20 dk geçti ama 6 dk'sı kullanıcının cevabını beklemekle geçti → 14 dk → aşılmadı
    const s = evaluatePhaseBudget({ ...base, nowMs: 20 * MIN, segAskqWaitMs: 6 * MIN })!;
    expect(s.elapsedMs).toBe(14 * MIN);
    expect(s.exceeded).toBe(false);
    expect(evaluatePhaseBudget({ ...base, phase: 6, nowMs: 99 * MIN, segAskqWaitMs: 0 })).toBeNull();
    expect(fmtMin(16.5 * MIN)).toBe("16.5");
    expect(fmtMin(15 * MIN)).toBe("15");
  });
  it("dilimler: fazın kendine dönüşü aynı bütçeye sayılır; akış dururken geçen boşta bekleme (Faz 6 incelemesi, erişim beklemesi) sayılmaz", () => {
    const k = "p#1-100";
    phaseBudgetBegin(k, 5, 0, 0);
    expect(phaseBudgetActiveStatus(10 * MIN, 0)!.elapsedMs).toBe(10 * MIN);
    phaseBudgetBegin(k, 6, 10 * MIN, 0); // Faz 6 (bütçesiz) → Faz 5 dilimi ŞİMDİ kapanır; koşan dilim yok
    expect(phaseBudgetActiveStatus(11 * MIN, 0)).toBeNull();
    phaseBudgetPause(11 * MIN, 0); // akış durdu (inceleme bekleniyor)
    // 3 saat sonra rötuşla Faz 5'e dönüldü → yeni dilim, önceki 10 dk taşınır, boşta bekleme sayılmaz
    phaseBudgetBegin(k, 5, 190 * MIN, 0);
    const s = phaseBudgetActiveStatus(200 * MIN, 0)!;
    expect(s.elapsedMs).toBe(20 * MIN);
    expect(s.exceeded).toBe(false);
    expect(phaseBudgetActiveStatus(206 * MIN, 0)!.exceeded).toBe(true); // 10 + 16 = 26 > 25
  });
  it("faz değişiminde önceki dilim ŞİMDİ kapanır (araya giren mahkeme/analiz düşen faza sayılır); soru beklemesi düşülür", () => {
    const k = "p#1-100";
    phaseBudgetBegin(k, 13, 0, 0);
    // Faz 13 düştü; mahkeme + hata analizi 12 dk sürdü, düzeltme için Faz 8'e geçildi
    phaseBudgetBegin(k, 8, 12 * MIN, 0);
    expect(phaseBudgetActiveStatus(13 * MIN, 0)!.phase).toBe(8); // ölçülen koşan faz
    // düzeltme bitti, Faz 13 yeniden girildi → önceki 12 dk taşınır
    phaseBudgetBegin(k, 13, 20 * MIN, 0);
    expect(phaseBudgetActiveStatus(24 * MIN, 0)!.elapsedMs).toBe(16 * MIN);
    // dilim içindeki işe ait soru beklemesi düşülür
    phaseBudgetBegin(k, 2, 0, 1_000);
    expect(phaseBudgetActiveStatus(9 * MIN, 1_000 + 6 * MIN)!.elapsedMs).toBe(3 * MIN);
  });
  it("koşan dilim yokken (akış dışı çağrı: kenar çubuğu, açılış sonrası) denetim yok", () => {
    expect(phaseBudgetActiveStatus(1, 0)).toBeNull();
    phaseBudgetBegin("p#1-1", 5, 0, 0);
    phaseBudgetPause(1 * MIN, 0);
    expect(phaseBudgetActiveStatus(500 * MIN, 0)).toBeNull();
  });
  it("kayıtlı denetim yoksa (birim testleri) aşım yok — bugünkü davranış", () => {
    expect(phaseBudgetExceededNow()).toBeNull();
    registerPhaseBudgetGuard(() => ({ phase: 13, elapsedMs: 1, budgetMs: 15 * MIN, exceeded: false }));
    expect(phaseBudgetExceededNow()).toBeNull();
  });
});

describe("soru bekleme sayacı (ipc) — yığından türetilir; işten bağımsız soru sayılmaz", () => {
  afterEach(() => {
    clearActiveAskq();
    registerWorkIndependentAskq(() => false);
    vi.useRealTimers();
  });
  it("işe ait soru açıkken geçen süre sayılır; kapanınca durur; proje değişimindeki toplu temizlik de kapatır", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const t0 = askqWaitTotalMs();
    emitAskq({ id: "q1", question: "?", options: [] });
    vi.setSystemTime(1_000_000 + 5 * MIN);
    expect(askqWaitTotalMs() - t0).toBe(5 * MIN);
    clearActiveAskq("q1");
    vi.setSystemTime(1_000_000 + 9 * MIN);
    expect(askqWaitTotalMs() - t0).toBe(5 * MIN);
    emitAskq({ id: "q2", question: "?", options: [] });
    vi.setSystemTime(1_000_000 + 10 * MIN);
    clearActiveAskq(); // proje değişimi
    vi.setSystemTime(1_000_000 + 60 * MIN);
    expect(askqWaitTotalMs() - t0).toBe(6 * MIN);
  });
  it("açılıştaki model yükseltme sorusu gibi işten bağımsız soru sayılmaz (inceleme bulgusu: yoksa bütçe hiç aşılmazdı)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(2_000_000);
    registerWorkIndependentAskq((id) => id.startsWith("model_upgrade_"));
    const t0 = askqWaitTotalMs();
    emitAskq({ id: "model_upgrade_x", question: "?", options: [] });
    vi.setSystemTime(2_000_000 + 30 * MIN);
    expect(askqWaitTotalMs() - t0).toBe(0);
  });
});

describe("(b) karar noktaları — bütçe aşılmışken yeni düzeltme, mahkeme ya da hata analizi başlamaz", () => {
  it("runGateAutofix: düzeltme ajanı başlatılmaz, ran:false + budgetExceeded", async () => {
    registerPhaseBudgetGuard(() => ({ phase: 13, elapsedMs: 16 * MIN, budgetMs: 15 * MIN, exceeded: true }));
    const r = await runGateAutofix({ project_root: "/yok" } as State, {} as MyclConfig, 13, "Faz 13", "x");
    expect(r).toEqual({ ran: false, editedFiles: [], budgetExceeded: true });
  });
  const src = readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8");
  it("failPhase: denetim hesap/ortam/işletim sistemi engeli dönüşlerinden SONRA, döngü kırıcı ve analizden ÖNCE", () => {
    const fp = src.indexOf("async function failPhase(");
    const env = src.indexOf("pending_env_block: { ...osBlock, phase: n", fp);
    const check = src.indexOf("if (await failIfPhaseBudgetExceeded(n, ctrl?.lastFailReason ?? message)) return;", fp);
    const streak = src.indexOf("gateFailStreak.set(n, streak);", fp);
    const analysis = src.indexOf("const analysis = await analyzeAndAskError(runtime.state, runtime.config, errCtx, {", fp);
    expect(env).toBeGreaterThan(fp);
    expect(check).toBeGreaterThan(env);
    expect(streak).toBeGreaterThan(check);
    expect(analysis).toBeGreaterThan(check);
  });
  it("Faz 13'ün kendi analiz yolu ve kapı yolundaki mahkeme+düzeltme de bütçeye bakar", () => {
    const f13 = src.indexOf("if (await failIfPhaseBudgetExceeded(13 as PhaseId, stderr)) return;"); // prompt 271: handleSecurityGateFail
    expect(f13).toBeGreaterThan(0);
    expect(src.indexOf("const pending = await analyzeAndAskError(runtime.state, runtime.config, errCtx, { autoResolve: autoApply })", f13)).toBeGreaterThan(f13);
    expect(src).toContain("phaseBudgetExceededNow() === null // prompt 146");
  });
  it("düşüş: görünür neden + son kanıt + phase-budget-exceeded + Tekrar Dene", () => {
    expect(src).toContain('`⏱️ Faz ${n} süre bütçesini aştı: ${fmtMin(b.elapsedMs)} dk (bütçe ${fmtMin(b.budgetMs)} dk); son durum: ');
    expect(src).toContain('event: "phase-budget-exceeded",');
    expect(src).toContain('"Tekrar Dene" ile yeniden başlatabilirsin.');
  });
  it("yeniden giriş (fazın yeniden denenmesi) bütçe aşılmışsa başlamaz; akış durunca koşan dilim kapanır", () => {
    const begin = src.indexOf("phaseBudgetBegin(phaseBudgetIterKey(), next, Date.now(), askqWaitTotalMs());");
    const reentry = src.indexOf("`yeniden denenmeden önce bütçe zaten aşılmıştı; son düşüş: ${_lastFailReasonByPhase.get(next) ?? \"(kayıt yok)\"}`", begin);
    expect(reentry).toBeGreaterThan(begin);
    // Prompt 181/185: aradaki tek ek, kesin kapıya yeniden girişteki ölçüm kararının satırları (phase-budget-verify-run.test.ts).
    expect(reentry - begin).toBeLessThan(900);
    // inceleme bulgusu: döngü dışında açılan Faz 1 dilimi Faz 1 ilerlemeden biterse kapanır
    expect(src.split("    if (_pipelineDepth === 0) phaseBudgetPause(Date.now(), askqWaitTotalMs());").length - 1).toBe(2);
    expect(src).toContain("phaseBudgetPause(Date.now(), askqWaitTotalMs()); // prompt 146");
    expect(src).toContain("registerWorkIndependentAskq((id) => isWorkIndependentAskqId(id));");
  });
  it("dilim başlangıçları faz girişlerinde; proje değişiminde sayım sıfırlanır", () => {
    expect(src).toContain("phaseBudgetBegin(phaseBudgetIterKey(), next, Date.now(), askqWaitTotalMs());");
    expect(src.split("phaseBudgetBegin(phaseBudgetIterKey(), 1, Date.now(), askqWaitTotalMs());").length - 1).toBe(2);
    expect(src).toContain("resetPhaseBudgets(); // prompt 146");
  });
});

describe("(c) bu nedenle düşen iş kendiliğinden yeniden koşmaz", () => {
  const src = readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8");
  it("düşüş _pendingNoAutoRetry kurar; uzlaştırma onu returnTaskToPending'e taşır; iş deneme tavanına çekilir", () => {
    const fn = src.slice(src.indexOf("async function failIfPhaseBudgetExceeded("));
    expect(fn.slice(0, 2500)).toContain("_pendingNoAutoRetry = true;");
    expect(src).toContain("await returnTaskToPending(root, id, stopReason, { noAutoRetry });");
    // Prompt 172: `last_fail` sınırı `lastFail`te (varsayılan 200; gerçek uygulama düşüşü için yükseltilir).
    // Prompt 232: kayıt isteğin damgasını da taşır (`identity`; durum bu işin denemesine ait değilse boş).
    expect(src).toContain('await patchTask(projectRoot, taskId, { status: "pending", attempts: MAX_TASK_AUTO_RETRIES, last_fail: lastFail, ...identity });');
    expect(src).toContain("const lastFail = failNote.slice(0, opts.lastFailMax ?? 200);");
    expect(src).toContain("otomatik olarak yeniden KOŞMAYACAK");
  });
  it("inceleme bulguları: bayrak yalnız kuyruk işi/küme varken kurulur (sızmaz); paralel küme de deneme tavanına çekilir", () => {
    const fn = src.slice(src.indexOf("async function failIfPhaseBudgetExceeded("));
    const guard = fn.indexOf("if (runtime.currentTaskId || runtime.currentBatch) {");
    expect(guard).toBeGreaterThan(0);
    expect(fn.indexOf("_pendingNoAutoRetry = true;")).toBeGreaterThan(guard);
    expect(src).toContain('await patchTask(root, tid, batchNoAutoRetry ? { status: "pending", attempts: MAX_TASK_AUTO_RETRIES } : { status: "pending" });');
  });
});
