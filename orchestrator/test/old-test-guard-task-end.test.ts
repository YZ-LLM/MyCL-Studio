// Prompt 254 (deneme 276): akış sonu eski test emniyeti düştü (hüküm PARTIAL) ama iş "tamamlandı", son ileti "✅ bitti" idi.
// Artık iş kaydı, iş sonu satırı, son ileti ve doğrulama özeti hükümle aynı şeyi söyler.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { oldTestGuardFailFiles, oldTestGuardStopReason, openGateSplit, verdictTaskStop } from "../src/task-completion.js";
import { codeText, oneLine } from "./helpers/source-text.js";

describe("eski test emniyeti düşen iş (saf)", () => {
  it("düşüş kaydının dosyaları; düşüş yoksa null", () => {
    expect(oldTestGuardFailFiles([{ event: "phase-17-complete" }])).toBeNull();
    expect(
      oldTestGuardFailFiles([
        { event: "realapp-verify-pass" },
        { event: "old-test-guard-fail", detail: "files=2 tests/e2e/a.spec.ts, tests/b.test.js" },
      ]),
    ).toEqual(["tests/e2e/a.spec.ts", "tests/b.test.js"]);
    expect(oldTestGuardFailFiles([{ event: "old-test-guard-fail", detail: "" }])).toEqual([]);
  });
  it("durma nedeni: neyin eksik olduğu ve kullanıcının ne yapabileceği", () => {
    const r = oldTestGuardStopReason(["tests/e2e/a.spec.ts"]);
    expect(r).toContain("daha önce var olan testin beklentisi onaysız değişti (tests/e2e/a.spec.ts)");
    expect(r).toContain("yeni bir istekte açıkça yaz");
    expect(r).toContain("yeniden dene");
  });
});

describe("kablolama (kaynak metni)", () => {
  const idx = oneLine(codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8")));
  it("iş «Tamamlandı» damgalanmadan önce emniyet düşüşüne bakılır; düştüyse iş durur (otomatik yeniden koşmaz)", () => {
    const fn = idx.slice(idx.indexOf("async function onTaskMaybeComplete("), idx.indexOf("async function runRealAppGateFailClosed("));
    // Prompt 255: eski test dalı genel kuralın bir hâli (tek yol: hüküm PASS değilse iş durur).
    const guard = fn.indexOf("const verdictStop = auditReadable && windowComplete ? verdictTaskStop(iterEvents) : null; if (verdictStop !== null) {");
    expect(guard).toBeGreaterThan(0);
    expect(fn.indexOf("await returnTaskToPending(projectRoot, doneId, `hüküm PASS değil: ${why}`, { noAutoRetry: why, lastFailMax: 400 }); await emitQueueChangedFor(projectRoot); return; }", guard)).toBeGreaterThan(guard);
    expect(fn).not.toContain("oldTestGuardFailFiles(");
    expect(guard).toBeLessThan(fn.indexOf('await patchTask(projectRoot, doneId, { status: "done", completed_at: Date.now() });'));
  });
  it("doğrulama özeti de düşüşü söyler", () => {
    const sum = idx.slice(idx.indexOf("async function emitVerificationSummary("));
    expect(sum).toContain("const { blocking: openGates, userAccepted } = openGateSplit(thisIter);");
    expect(sum).toContain("&& !openGatePhases.has(n);");
    expect(sum).toContain("❌ **Düşük kalan kapı**");
    expect(sum).toContain("❌ **Eski test koruması düştü**");
  });
});

// Prompt 255 (deneme 277): Faz 13 otomatik kabulle geçildi (`security_accepted_auto`), hüküm PARTIAL ama iş "tamamlandı" idi.
describe("hüküm PASS değilse iş durur (prompt 255, saf)", () => {
  const ev = (phase: number, event: string, detail?: string) => ({ phase, event, ts: 1, ...(detail !== undefined ? { detail } : {}) });
  it("277: semgrep düştü, onarım gerileme yarattı, MyCL kendiliğinden kabul etti → iş durur, neden kapıyı söyler", () => {
    const events = [
      ev(13, "semgrep-fail", "2 Code Findings"),
      ev(13, "phase-13-complete", "gate_autofix_resolved"),
      ev(13, "regression-guard-fail", "fix REGRESYON yarattı"),
      ev(13, "phase-13-complete", "security_accepted_auto"),
      ev(14, "unit-fail"),
      ev(14, "unit-pass"),
      ev(14, "phase-14-complete", "gate_autofix_resolved"),
      ev(17, "phase-17-complete"),
    ];
    const s = verdictTaskStop(events);
    expect(s?.phases).toEqual([13]);
    expect(s?.reason).toContain("hüküm KISMÎ, düşük kalan kapı: Faz 13");
    expect(s?.reason).toContain("işi yeniden dene");
  });
  it("PASS (açık düşüş yok) → durmaz; düşüp temiz çözülen kapı durdurmaz", () => {
    expect(verdictTaskStop([ev(10, "lint-fail"), ev(10, "phase-10-complete", "gate_autofix_resolved"), ev(17, "phase-17-complete")])).toBeNull();
  });
  it("kullanıcının soruya cevap vererek kabul ettiği güvenlik bulgusu durdurmaz; özette ayrı kümede", () => {
    const events = [ev(13, "semgrep-fail"), ev(13, "phase-13-complete", "security_accepted_by_user"), ev(17, "phase-17-complete")];
    expect(verdictTaskStop(events)).toBeNull();
    const split = openGateSplit(events);
    expect(split.blocking).toEqual([]);
    expect(split.userAccepted.map((f) => f.phase)).toEqual([13]);
  });
  it("254'ün eski test düşüşü aynı kuralın hâli: neden eski test cümlesi; başka kapıyla birlikte ikisi de yazılır", () => {
    const only = verdictTaskStop([ev(17, "phase-17-complete"), ev(17, "old-test-guard-fail", "files=1 tests/e2e/a.spec.ts")]);
    expect(only?.phases).toEqual([17]);
    expect(only?.reason).toBe(oldTestGuardStopReason(["tests/e2e/a.spec.ts"]));
    const both = verdictTaskStop([
      ev(13, "semgrep-fail"),
      ev(13, "phase-13-complete", "security_accepted_auto"),
      ev(17, "phase-17-complete"),
      ev(17, "old-test-guard-fail", "files=1 tests/e2e/a.spec.ts"),
    ]);
    expect(both?.phases).toEqual([13, 17]);
    expect(both?.reason).toContain("Faz 13 (semgrep-fail)");
    expect(both?.reason).toContain("tests/e2e/a.spec.ts");
  });
});
