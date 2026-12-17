// Prompt 288 (deneme 311, kitaplik-303): Faz 8'in Faz 9'a bıraktığı şartname onaylı eski test güncellemeleri Faz 17'den sonra geri
// yüklendi. Kök: Faz 9 gerileme merceğinin çıktısında okunabilir `findings` bloğu yoktu; eksen "koştu" sayıldı, hükümler ve bulgu
// sessizce düştü, onay kaydı yazılmadı. Saf parçalar doğrudan, I/O bağları kaynak metninden sınanır.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { codeText, oneLine } from "./helpers/source-text.js";
import { hasFindingsBlock, parseOldTestVerdicts, regressionVerdictMissing } from "../src/phase-9-debate-review.js";
import { OLD_TEST_DEFERRED_EVENT_NAME, fixReturnStep, oldTestsAwaitPhase9 } from "../src/resume-decision.js";
import { PHASE8_OLD_TEST_DEFERRED_EVENT } from "../src/phase-8.js";
import { wrongTestStatusText } from "../src/verify-feature.js";

const src = (f: string) => codeText(readFileSync(new URL(`../src/${f}`, import.meta.url), "utf-8"));

describe("1 — gerileme merceğinin okunamayan çıktısı sessizce 'koştu' sayılmaz", () => {
  it("hasFindingsBlock: yalnız findings dizisi olan blok okunabilir; boş dizi geçerli", () => {
    expect(hasFindingsBlock('```json\n{"kind":"findings","findings":[]}\n```')).toBe(true);
    expect(hasFindingsBlock('{"kind":"findings","findings":[{"risk":"r"}],"old_test_verdicts":[]}')).toBe(true);
    expect(hasFindingsBlock("Next I'll build the findings JSON.")).toBe(false);
    expect(hasFindingsBlock('{"kind":"findings"}')).toBe(false);
    expect(hasFindingsBlock('{"kind":"verdict","findings":[]}')).toBe(false);
  });
  it("regressionVerdictMissing: değişen eski test varken mercek hükümsüzse Faz 9 düşer; eski test yoksa ya da mercek okunduysa düşmez", () => {
    expect(regressionVerdictMissing(false, [{ path: "a.test.js" }])).toContain("1 eski test");
    expect(regressionVerdictMissing(true, [{ path: "a.test.js" }])).toBeNull();
    expect(regressionVerdictMissing(false, [])).toBeNull();
    expect(regressionVerdictMissing(false, null)).toBeNull();
    expect(regressionVerdictMissing(false, undefined)).toBeNull();
  });
  it("okunabilir blokta hükümler okunur (onay kaydının girdisi)", () => {
    const v = parseOldTestVerdicts('{"kind":"findings","findings":[],"old_test_verdicts":[{"path":"tests/a.test.js","spec_asks":true,"reason":"14→10"}]}');
    expect(v.get("tests/a.test.js")?.specAsks).toBe(true);
  });
  it("bulucu blok vermezse bir kez yeniden koşar, yine vermezse eksen başarısız; Faz 9 düşüşü tek dönüşte", () => {
    const p9 = oneLine(src("phase-9-debate-review.ts"));
    expect(p9).toContain("let res = await call(); if (!res.ok || !hasFindingsBlock(res.text)) {");
    expect(p9).toContain("if (!res.ok || !hasFindingsBlock(res.text)) {");
    expect(p9).toContain("res = await call(); }");
    expect(p9).toContain("if (!hasFindingsBlock(r.value.text)) {");
    expect(p9.indexOf("if (!hasFindingsBlock(r.value.text)) {")).toBeLessThan(p9.indexOf("axisOk++; texts.set(axis, r.value.text);"));
    expect(p9).toContain(": regressionVerdictMissing(regressionText !== undefined, ctx.oldTestChanges); if (failReason) {");
  });
});

describe("2 — Faz 8'in bıraktığı karar varken düzeltme dönüşü Faz 9'u atlamaz", () => {
  it("olay adı Faz 8'deki sabitle aynı", () => {
    expect(OLD_TEST_DEFERRED_EVENT_NAME).toBe(PHASE8_OLD_TEST_DEFERRED_EVENT);
  });
  it("oldTestsAwaitPhase9: son erteleme son Faz 9 tamamlanmasından sonraysa true; istek öncesi olaylar sayılmaz", () => {
    const d = (ts: number) => ({ event: OLD_TEST_DEFERRED_EVENT_NAME, ts });
    const p9 = (ts: number) => ({ event: "phase-9-complete", ts });
    expect(oldTestsAwaitPhase9([d(10), p9(20)], 0)).toBe(false); // ana geçiş: Faz 9 kararı gördü
    expect(oldTestsAwaitPhase9([d(10), p9(20), d(30)], 0)).toBe(true); // deneme 311: düzeltme dönüşü yeniden erteledi
    expect(oldTestsAwaitPhase9([d(5)], 10)).toBe(false); // önceki isteğin ertelemesi
    expect(oldTestsAwaitPhase9([p9(20)], 0)).toBe(false);
    expect(oldTestsAwaitPhase9([], 0)).toBe(false);
  });
  it("ana döngü atlama adımını yardımcıdan alır; yalnız Faz 9 ve yalnız 'skip' değişir", () => {
    const idx = oneLine(src("index.ts"));
    expect(idx).toContain("const step = await fixReturnStepWithOldTests(state, next); if (step === \"consume\") {");
    expect(idx).toContain('if (step !== "skip" || next !== 9) return step;');
    expect(idx).toContain('if (!oldTestsAwaitPhase9(await readAuditLog(state.project_root).catch(() => []), since)) return step;');
    expect(idx).toContain('return "keep"; }');
    // "keep": Faz 9 koşar, işaret durur; sonraki fazda (10) en büyük atlanacak fazı geçtiği için tüketilir
    expect(fixReturnStep({ skip_phases: [9], iteration: 13 }, 10, 13)).toBe("consume");
  });
  it("Faz 8: düzeltme kipinde de karar Faz 9'a kalır (yalnız ana Faz 8 geçişi); yoksa tek soru bugünkü gibi", () => {
    const p8 = oneLine(src("phase-8.ts"));
    expect(p8).toContain("return this.cliMode && !trialSkipsPhase9(process.env) && this.state.current_phase === 8;");
    expect(p8).toContain('if (this.phase9WillReview()) { await this.deferSliceOldTests(files, reports, "fix", "Faz 8 düzeltmesi"); oldViolations = []; } else {');
    expect(p8).toContain("const oldViolations = await this.fixOldTestViolations();");
    expect(p8).toContain("let integ = await integrityOf(this.state, [], snap, { requestAcTests: this.gateFixFailedPhase !== null });");
  });
});

describe("4 — hata analizi iletisi dosyanın bu istekteki durumunu doğru söyler", () => {
  it("yazılan, geri yüklenen, istek öncesi", () => {
    expect(wrongTestStatusText({ written: true, restored: false, unreadable: false })).toContain("yazdığı ya da değiştirdiği");
    const r = wrongTestStatusText({ written: false, restored: true, unreadable: false });
    expect(r).toContain("güncelledi ama eski test emniyeti onu istek öncesi hâline geri yükledi");
    expect(r).not.toContain("bir test değil");
    expect(wrongTestStatusText({ written: false, restored: false, unreadable: true })).toBe(
      "bu, bu istekten önce var olan bir test; MyCL bu istekte onu yazmadı ya da değiştirmedi (dosya okunamadı)",
    );
  });
  it("geri yükleme bu isteğin kayıtlarından okunur (akış sonu ve Faz 8 olayları)", () => {
    const vf = oneLine(src("verify-feature.ts"));
    expect(vf).toContain("(e.ts ?? 0) >= requestTs && /(?:^|-)old-test-restored$/.test(e.event) && (e.detail ?? \"\").includes(rel) && !(e.detail ?? \"\").includes(\"geri-alindi\"))");
    expect(vf).toContain("${wrongTestStatusText({ written, restored, unreadable: content === null })}");
  });
});
