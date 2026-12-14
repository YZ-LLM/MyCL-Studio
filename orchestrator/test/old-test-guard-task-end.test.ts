// Prompt 254 (deneme 276): akış sonu eski test emniyeti düştü (hüküm PARTIAL) ama iş "tamamlandı", son ileti "✅ bitti" idi.
// Artık iş kaydı, iş sonu satırı, son ileti ve doğrulama özeti hükümle aynı şeyi söyler.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { oldTestGuardFailFiles, oldTestGuardStopReason } from "../src/task-completion.js";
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
    const guard = fn.indexOf("const guardFiles = oldTestGuardFailFiles(iterEvents); if (guardFiles !== null) {");
    expect(guard).toBeGreaterThan(0);
    expect(fn.indexOf("await returnTaskToPending(projectRoot, doneId, `eski test koruması: ${why}`, { noAutoRetry: why, lastFailMax: 400 }); await emitQueueChangedFor(projectRoot); return; }", guard)).toBeGreaterThan(guard);
    expect(guard).toBeLessThan(fn.indexOf('await patchTask(projectRoot, doneId, { status: "done", completed_at: Date.now() });'));
  });
  it("doğrulama özeti de düşüşü söyler", () => {
    const sum = idx.slice(idx.indexOf("async function emitVerificationSummary("));
    expect(sum).toContain("const guardFiles = oldTestGuardFailFiles(thisIter);");
    expect(sum).toContain("❌ **Eski test koruması düştü**");
  });
});
