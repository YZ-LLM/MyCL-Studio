// resume-decision — kesinti sonrası "baştan mı, kaldığı yerden mi?" (SAF).
//
// Canlı cave kanıtı (2026-07-30): sağlayıcı kesintisinde orphan uzlaştırması iterasyon durumunu
// KOŞULSUZ sıfırlıyordu → iş Faz 1'den yeniden başlıyor, niyet/brifing/spec baştan üretiliyordu.
// 23 kez oldu; Faz 1-4 toplam maliyetin ~%35'ini yedi ve hiçbir iş ilerlemedi.

import { describe, expect, it } from "vitest";
import {
  gateFixReproExemptPhase,
  phaseOutOfScope,
  phaseScopeDecision,
  taskBelongsToOtherProject,
  decideUserAbortOnFail,
  userAbortOutlivedPhase,
  shouldPreserveIterationState,
  decideIterationStart,
  resumeEntryPoint,
  resumeWasStale,
  decisionFlowKind,
  flowAlreadyRunningMessage,
  isForeignFlowEntry,
} from "../src/resume-decision.js";

describe("shouldPreserveIterationState", () => {
  const base = { currentPhase: 8, hasIntent: true, iterationStartedAt: 1000 };

  it("KESİNTİ YOK (terminal hata) → durum sıfırlanır: BUGÜNKÜ davranış birebir korunur", () => {
    const r = shouldPreserveIterationState({ ...base, outageWaiting: false });
    expect(r.preserve).toBe(false);
    // Gerekçe: bayat niyet/spec sonraki işe sızmamalı (2026-07-03 mahkeme kararı).
    expect(r.why).toContain("terminal");
  });

  it("kesinti VAR + iterasyon ilerlemiş → durum KORUNUR, kaldığı faz kaydedilir", () => {
    const r = shouldPreserveIterationState({ ...base, outageWaiting: true });
    expect(r).toMatchObject({ preserve: true, resumePhase: 8, resumeIterTs: 1000 });
  });

  it("kesinti var ama niyet yok / Faz 1 → korunacak ilerleme yok, baştan", () => {
    expect(shouldPreserveIterationState({ ...base, outageWaiting: true, hasIntent: false }).preserve).toBe(false);
    expect(shouldPreserveIterationState({ ...base, outageWaiting: true, currentPhase: 1 }).preserve).toBe(false);
  });

  it("iterasyon damgası yoksa resume doğrulanamaz → baştan (bayat resume riski yok)", () => {
    const r = shouldPreserveIterationState({ ...base, outageWaiting: true, iterationStartedAt: undefined });
    expect(r.preserve).toBe(false);
  });
});

describe("decideIterationStart", () => {
  it("resume bilgisi + damga eşleşmesi + niyet → kaldığı fazdan devam", () => {
    const s = decideIterationStart({
      task: { resume_phase: 9, resume_iter_ts: 500 },
      stateIterationStartedAt: 500,
      stateHasIntent: true,
    });
    expect(s).toEqual({ kind: "resume", startPhase: 9 });
  });

  it("damga UYUŞMUYOR (arada başka iterasyon olmuş) → baştan (yanlış fazdan başlamaktansa)", () => {
    const s = decideIterationStart({
      task: { resume_phase: 9, resume_iter_ts: 500 },
      stateIterationStartedAt: 777,
      stateHasIntent: true,
    });
    expect(s).toEqual({ kind: "fresh" });
    expect(resumeWasStale({ task: { resume_phase: 9, resume_iter_ts: 500 }, stateIterationStartedAt: 777, stateHasIntent: true })).toBe(true);
  });

  it("niyet bu arada silinmişse → baştan", () => {
    const s = decideIterationStart({
      task: { resume_phase: 9, resume_iter_ts: 500 },
      stateIterationStartedAt: 500,
      stateHasIntent: false,
    });
    expect(s).toEqual({ kind: "fresh" });
  });

  it("MEVCUT DAVRANIŞ korunur: güvenlik işi from_phase'ten başlar (seeded)", () => {
    const s = decideIterationStart({
      task: { source: "security", from_phase: 3 },
      stateIterationStartedAt: 1,
      stateHasIntent: false,
    });
    expect(s).toEqual({ kind: "seeded", startPhase: 3 });
  });

  it("REGRESYON KİLİDİ: full-test/bakım işlerinin from_phase'i onları KAYDIRMAZ (yalnız security)", () => {
    for (const source of ["full-test", "maintenance", "verify-gap", "manual", "auto"]) {
      const s = decideIterationStart({
        task: { source, from_phase: 3 },
        stateIterationStartedAt: 1,
        stateHasIntent: true,
      });
      expect(s).toEqual({ kind: "fresh" });
    }
  });

  it("resume bilgisi olmayan iş → bugünkü davranış (fresh)", () => {
    expect(decideIterationStart({ task: {}, stateHasIntent: true, stateIterationStartedAt: 1 })).toEqual({
      kind: "fresh",
    });
    // resume_phase=1 anlamsız (zaten baş) → fresh
    expect(
      decideIterationStart({ task: { resume_phase: 1, resume_iter_ts: 1 }, stateHasIntent: true, stateIterationStartedAt: 1 }),
    ).toEqual({ kind: "fresh" });
  });

  it("resumeWasStale: resume bilgisi olmayan işte YANLIŞ uyarı vermez", () => {
    expect(resumeWasStale({ task: {}, stateIterationStartedAt: 1, stateHasIntent: true })).toBe(false);
    expect(
      resumeWasStale({ task: { resume_phase: 9, resume_iter_ts: 500 }, stateIterationStartedAt: 500, stateHasIntent: true }),
    ).toBe(false);
  });
});

// CANLI KANIT (cüzdan koşusu, 2026-09-15): "devam et" denince Faz 2-17 HİÇ koşmadan pipeline
// sonlandı. Kök: current_phase=1 iken advanceToNextPhase(0) çağrılıyordu ve PHASE_TRANSITIONS[0]
// null olduğu için döngü ilk adımda kırılıyordu. Aynı hata 2026-05-25'te run_phase yolunda
// düzeltilmiş, resume yolunda düzeltilmemişti.
describe("resumeEntryPoint — 'kaldığın yerden devam' başlangıç noktası", () => {
  it("Faz 1'de devam → advance DEĞİL, Faz 1 doğrudan başlar (faz atlama yok)", () => {
    expect(resumeEntryPoint(1)).toEqual({ kind: "phase1" });
  });

  it("savunma: 0 veya negatif faz da Faz 1'e düşer (advanceToNextPhase(0) asla üretilmez)", () => {
    expect(resumeEntryPoint(0)).toEqual({ kind: "phase1" });
    expect(resumeEntryPoint(-1)).toEqual({ kind: "phase1" });
  });

  it("REGRESYON KİLİDİ: Faz 2 ve üstünde eski davranış aynen (bir önceki fazdan advance)", () => {
    expect(resumeEntryPoint(2)).toEqual({ kind: "advance", from: 1 });
    expect(resumeEntryPoint(5)).toEqual({ kind: "advance", from: 4 });
    expect(resumeEntryPoint(17)).toEqual({ kind: "advance", from: 16 });
  });
});

// CANLI KANIT (cüzdan koşusu, 2026-09-17): Faz 7 koşarken kullanıcı Faz 5'i istedi. Bu bir
// YÖNLENDİRMEDİR, terminal hata değil — ama kuyruk uzlaştırması "park değil + çalışan iş var"
// durumunu koşulsuz terminal hata sayıp iterasyon durumunu sıfırladı (current_phase=1,
// intent_summary=undefined, spec_approved=false, iteration_started_at=undefined) ve deneme sayacını
// tavana çıkardı. Sıfırlama artefaktı silmedi; artefakta giden TEK İŞARETÇİYİ sildi — o işaretçiyi
// Faz 5/8/9, düşman testi ve davranış onayı kapısı birlikte okuduğu için beşi aynı anda körleşti.
describe("shouldPreserveIterationState — kullanıcı yönlendirmesi üçüncü durum", () => {
  const taban = { currentPhase: 7, hasIntent: true, iterationStartedAt: 1789492860037 };

  it("kullanıcı yönlendirmesi: durum KORUNUR (terminal hata sayılmaz)", () => {
    const r = shouldPreserveIterationState({ ...taban, outageWaiting: false, userRedirect: true });
    expect(r.preserve).toBe(true);
    expect(r.resumePhase).toBe(7);
    expect(r.resumeIterTs).toBe(1789492860037);
    expect(r.why).toContain("kullanıcı yönlendirmesi");
  });

  it("yönlendirme, kesinti bayrağından BAĞIMSIZ önceliklidir", () => {
    expect(shouldPreserveIterationState({ ...taban, outageWaiting: true, userRedirect: true }).preserve).toBe(true);
  });

  it("yönlendirmede niyet/damga eksikse bile durum korunur — kullanıcı hedefi zaten söyledi", () => {
    const r = shouldPreserveIterationState({
      currentPhase: 1,
      hasIntent: false,
      outageWaiting: false,
      userRedirect: true,
    });
    expect(r.preserve).toBe(true);
    expect(r.resumeIterTs).toBeUndefined(); // olmayan damga UYDURULMAZ
  });

  it("REGRESYON KİLİDİ: yönlendirme YOKKEN terminal hata davranışı birebir aynı", () => {
    const r = shouldPreserveIterationState({ ...taban, outageWaiting: false });
    expect(r.preserve).toBe(false);
    expect(r.why).toContain("terminal hata");
  });

  it("REGRESYON KİLİDİ: kesinti dalı aynen çalışır (yönlendirme yokken)", () => {
    const r = shouldPreserveIterationState({ ...taban, outageWaiting: true, userRedirect: false });
    expect(r.preserve).toBe(true);
    expect(r.why).toContain("sağlayıcı kesintisi");
  });

  it("REGRESYON KİLİDİ: kesintide niyet yoksa yine korunmaz", () => {
    const r = shouldPreserveIterationState({
      currentPhase: 1,
      hasIntent: false,
      outageWaiting: true,
      userRedirect: false,
    });
    expect(r.preserve).toBe(false);
  });
});

// 2026-11-28 (koşu 32): Faz 9 için kurulan durdurma Faz 9 normal bitince asılı kaldı; 11 dk sonra Faz 10'un düşüşü
// "sen yönlendirdin" sayılıp akış Faz 9'a döndü.
describe("kullanıcı durdurması yalnız durdurulan fazın düşüşüne ait", () => {
  it("durdurulan faz düşer → redirect (bugünkü gibi)", () => {
    expect(decideUserAbortOnFail({ flag: true, abortedPhase: 9, failedPhase: 9 })).toBe("redirect");
  });
  it("koşu 32: Faz 9 için kurulan bayrak, Faz 10 düşüşünde → stale (yönlendirme sayılmaz)", () => {
    expect(decideUserAbortOnFail({ flag: true, abortedPhase: 9, failedPhase: 10 })).toBe("stale");
  });
  it("bayrak yok → none; durdurulan faz bilinmiyor → eski davranış (redirect)", () => {
    expect(decideUserAbortOnFail({ flag: false, abortedPhase: 9, failedPhase: 9 })).toBe("none");
    expect(decideUserAbortOnFail({ flag: true, abortedPhase: null, failedPhase: 4 })).toBe("redirect");
  });
  it("durdurulan faz normal biterse bayrak atılmalı; başka faz bitince değil", () => {
    expect(userAbortOutlivedPhase({ flag: true, abortedPhase: 9, completedPhase: 9 })).toBe(true);
    expect(userAbortOutlivedPhase({ flag: true, abortedPhase: 9, completedPhase: 8 })).toBe(false);
    expect(userAbortOutlivedPhase({ flag: false, abortedPhase: 9, completedPhase: 9 })).toBe(false);
    expect(userAbortOutlivedPhase({ flag: true, abortedPhase: null, completedPhase: 9 })).toBe(false);
  });
});

describe("tek akış kuralı (2026-11-28, koşu 31 ve 38)", () => {
  const A = Symbol("a");
  const B = Symbol("b");
  it("hiçbir şey sürmüyorsa yeni akış serbest", () => {
    expect(isForeignFlowEntry({ depth: 0, controllerBusy: false, store: undefined, active: null })).toBe(false);
  });
  it("açılıştaki sürdürme sürerken kullanıcı iletisinden gelen giriş ikinci akıştır", () => {
    expect(isForeignFlowEntry({ depth: 1, controllerBusy: false, store: undefined, active: A })).toBe(true);
  });
  it("akış dışında koşan denetleyici (açılıştaki Faz 1 sürdürmesi) de sayılır", () => {
    expect(isForeignFlowEntry({ depth: 0, controllerBusy: true, store: undefined, active: null })).toBe(true);
  });
  it("akışın kendi iç içe çağrısı (failPhase → advance) serbest", () => {
    expect(isForeignFlowEntry({ depth: 2, controllerBusy: true, store: A, active: A })).toBe(false);
  });
  it("biten bir akıştan kalan işaret, süren başka akışın içine giremez", () => {
    expect(isForeignFlowEntry({ depth: 1, controllerBusy: false, store: B, active: A })).toBe(true);
  });
  it("karar sınıflaması: devam/arayüz/hata ayıklama akış başlatır; faz yönlendirmesi ve yeni iş kendi dalında", () => {
    expect(decisionFlowKind("resume_pipeline")).toBe("starts-flow");
    expect(decisionFlowKind("approve_ui")).toBe("starts-flow");
    expect(decisionFlowKind("debug_triage")).toBe("starts-flow");
    expect(decisionFlowKind("run_phase")).toBe("redirect");
    expect(decisionFlowKind("develop_new_or_iter")).toBe("queue");
    expect(decisionFlowKind("chat")).toBe("safe");
    expect(decisionFlowKind("cancel_pipeline")).toBe("safe");
  });
  it("ileti süren fazı söyler; bekletilmeyen isteği adıyla yazar", () => {
    expect(flowAlreadyRunningMessage(9)).toContain("Faz 9 zaten sürüyor");
    expect(flowAlreadyRunningMessage(9)).not.toContain("bekletmedim");
    expect(flowAlreadyRunningMessage(8, "Giriş sayfası çöküyor")).toContain('"Giriş sayfası çöküyor"');
  });
});


// PROMPT 46 (koşu 47): geç fazın düzeltmesinden sonra akış Faz 9'u (ve ui-only'de 7-8'i) baştan yürüdü; iki dakikalık
// düzeltme 45 dakika sürdü. Düzeltme dönüşü kesin kapılara döner.
import { fixReturnSkips, fixReturnStep } from "../src/resume-decision.js";

describe("fixReturnSkips — düzeltmeden sonra atlanacak fazlar", () => {
  const fea = { fromErrorAnalysis: true };
  it("backend-only + düşen faz 13 → Faz 9 atlanır", () =>
    expect(fixReturnSkips({ ...fea, kind: "backend-only", failedPhase: 13 })).toEqual([9]));
  it("ui-only + düşen faz 13 → Faz 6 koşar, 7-8-9 atlanır", () =>
    expect(fixReturnSkips({ ...fea, kind: "ui-only", failedPhase: 13 })).toEqual([7, 8, 9]));
  it("düşen faz 8 (ya da 5, 9) → hiçbir şey atlanmaz", () => {
    for (const f of [5, 8, 9]) expect(fixReturnSkips({ ...fea, kind: "backend-only", failedPhase: f })).toEqual([]);
  });
  it("hata analizinden gelmeyen düzeltme (kullanıcı hata bildirimi) → hiçbir şey atlanmaz", () =>
    expect(fixReturnSkips({ fromErrorAnalysis: false, kind: "backend-only", failedPhase: 13 })).toEqual([]));
  it("yalnız bu iterasyonda temiz tamamlanmış fazlar atlanır (kenar çubuğundan Faz 12'ye atlanınca Faz 9 koşar)", () => {
    expect(fixReturnSkips({ ...fea, kind: "backend-only", failedPhase: 12, completedInIteration: new Set([1, 2, 3, 4]) })).toEqual([]);
    expect(fixReturnSkips({ ...fea, kind: "ui-only", failedPhase: 13, completedInIteration: new Set([7, 9]) })).toEqual([7, 9]);
  });
  it("full-stack / yeni iterasyon → hiçbir şey atlanmaz", () => {
    expect(fixReturnSkips({ ...fea, kind: "full-stack", failedPhase: 13 })).toEqual([]);
    expect(fixReturnSkips({ ...fea, kind: "new-iteration", failedPhase: 16 })).toEqual([]);
  });
});

describe("fixReturnStep — işaret yalnız kendi iterasyonunda ve tüketilene dek geçerli", () => {
  const flag = { skip_phases: [7, 8, 9], iteration: 2 };
  it("ui-only dönüşü: 5 ve 6 koşar (işaret durur), 7-8-9 atlanır, 10'da tüketilir", () => {
    expect(fixReturnStep(flag, 5, 2)).toBe("keep");
    expect(fixReturnStep(flag, 6, 2)).toBe("keep");
    for (const p of [7, 8, 9]) expect(fixReturnStep(flag, p, 2)).toBe("skip");
    expect(fixReturnStep(flag, 10, 2)).toBe("consume");
  });
  it("tüketildikten sonra (işaret yok) ikinci geçişte Faz 9 koşar", () => {
    expect(fixReturnStep(undefined, 9, 2)).toBe("none");
  });
  it("bayat işaret (başka iterasyon) faz atlatmaz, temizlenir", () => {
    expect(fixReturnStep(flag, 9, 3)).toBe("consume");
    expect(fixReturnStep({ skip_phases: [], iteration: 2 }, 9, 2)).toBe("consume");
  });
});

describe("taskBelongsToOtherProject — yarım iş açık projeye mi ait (prompt 70)", () => {
  it("başka kök → başka projenin işi", () => {
    expect(taskBelongsToOtherProject({ taskRoot: "/a", activeRoot: "/b" })).toBe(true);
  });
  it("aynı kök → açık projenin işi (bugünkü uzlaştırma)", () => {
    expect(taskBelongsToOtherProject({ taskRoot: "/a", activeRoot: "/a" })).toBe(false);
  });
  it("kök bilinmiyor → bugünkü davranış (açık projenin işi)", () => {
    expect(taskBelongsToOtherProject({ taskRoot: null, activeRoot: "/a" })).toBe(false);
  });
});

describe("gateFixReproExemptPhase — kapı düzeltmesinde önce kırmızı zorunlu mu (prompt 75)", () => {
  const fix = "Fix request: add eslint config";
  const origin = (failed_phase: number, iteration = 3, for_fix = fix) => ({ failed_phase, iteration, for_fix });
  it("Faz 10/13/14 kapısı + hata analizi → muaf (düşen faz döner)", () => {
    for (const ph of [10, 13, 14]) {
      expect(gateFixReproExemptPhase({ origin: origin(ph), pendingFix: fix, iteration: 3 })).toBe(ph);
    }
  });
  it("Faz 9 risk düzeltmesi ya da kullanıcı hata bildirimi (köken yok / Faz < 10) → muaf değil", () => {
    expect(gateFixReproExemptPhase({ origin: undefined, pendingFix: fix, iteration: 3 })).toBeNull();
    expect(gateFixReproExemptPhase({ origin: origin(9), pendingFix: fix, iteration: 3 })).toBeNull();
    expect(gateFixReproExemptPhase({ origin: origin(8), pendingFix: fix, iteration: 3 })).toBeNull();
  });
  it("başka iterasyondan kalmış ya da başka düzeltmeye ait köken → muaf değil", () => {
    expect(gateFixReproExemptPhase({ origin: origin(10, 2), pendingFix: fix, iteration: 3 })).toBeNull();
    expect(gateFixReproExemptPhase({ origin: origin(10), pendingFix: "Risk fix: something else", iteration: 3 })).toBeNull();
    expect(gateFixReproExemptPhase({ origin: origin(10), pendingFix: undefined, iteration: 3 })).toBeNull();
  });
});

// Prompt 94 (koşu 69, 74): Faz 2 "veritabanı var — Faz 7 çalışacak" dedi, Faz 3 kapsamı 7'yi unuttu, şema oluşmadı,
// Faz 13'ün şema denetimi atlandı ve hüküm PARTIAL oldu.
describe("phaseScopeDecision — veritabanı varsa ve şema yoksa Faz 7 kapsamdan bağımsız koşar", () => {
  const scope = [4, 8, 9, 10];
  it("has_database + şema yok + kapsamda 7 yok → forced (atlanmaz)", () => {
    expect(phaseScopeDecision({ phaseId: 7, neededPhases: scope, hasDatabase: true, schemaPresent: false })).toBe("forced");
  });
  it("has_database + şema var + kapsamda 7 yok → skip (bugünkü gibi)", () => {
    expect(phaseScopeDecision({ phaseId: 7, neededPhases: scope, hasDatabase: true, schemaPresent: true })).toBe("skip");
  });
  it("has_database false ya da tanımsız + kapsamda 7 yok → skip", () => {
    expect(phaseScopeDecision({ phaseId: 7, neededPhases: scope, hasDatabase: false, schemaPresent: null })).toBe("skip");
    expect(phaseScopeDecision({ phaseId: 7, neededPhases: scope, hasDatabase: undefined, schemaPresent: null })).toBe("skip");
  });
  it("kapsam tanımsız (tüm fazlar) ya da 7 kapsamdaysa → run", () => {
    expect(phaseScopeDecision({ phaseId: 7, neededPhases: undefined, hasDatabase: true, schemaPresent: false })).toBe("run");
    expect(phaseScopeDecision({ phaseId: 7, neededPhases: [7, 8], hasDatabase: false, schemaPresent: null })).toBe("run");
  });
  it("Faz 5 ve öteki fazlar değişmez", () => {
    expect(phaseScopeDecision({ phaseId: 5, neededPhases: scope, hasDatabase: true, schemaPresent: false })).toBe("skip");
    expect(phaseOutOfScope(8, scope)).toBe(false);
    expect(phaseOutOfScope(6, [4])).toBe(false);
    expect(phaseOutOfScope(5, [])).toBe(false);
  });
});
