// Prompt 174 A (Ümit, 2026-12-03): "performans için kendiliğinden düzeltilsin. node modules gibi framework klasörü hakkındaki
// bakım için öneri olarak yazılsın." Faz 9 bulgusunun gösterdiği dosyaların hepsi kaynak olmayan dizindeyse öneri olur.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  FRAMEWORK_RULE_EXEMPT_AXES,
  FRAMEWORK_SUGGESTION_PREFIX,
  REGRESSION_AXIS,
  frameworkFolderToSuggestion,
  type DebateFinding,
} from "../src/phase-9-debate-review.js";
import { codeText } from "./helpers/source-text.js";

const f = (detail: string | undefined, axis = "performance", decision: "fix" | "rule" = "fix"): DebateFinding => ({
  risk: "Slow startup",
  decision,
  fix_phase: decision === "fix" ? "code" : "none",
  severity: "medium",
  axis,
  detail,
});

describe("çerçeve klasörü bulgusu öneri (prompt 174 A)", () => {
  it("bütün yollar kaynak dışı dizinde → rule/none, sabit önekli ayrıntı", () => {
    const d = "node_modules/heavy-lib/index.js:120 and vendor/x/y.php:3 load synchronously";
    const out = frameworkFolderToSuggestion(f(d));
    expect(out).toMatchObject({ decision: "rule", fix_phase: "none" });
    expect(out.detail).toBe(FRAMEWORK_SUGGESTION_PREFIX + d);
    expect(frameworkFolderToSuggestion(f(".venv/lib/python3.12/site-packages/pkg/mod.py:9 leaks")).decision).toBe("rule");
  });
  const same: Array<[string, DebateFinding]> = [
    ["karışık (bir yol proje kaynağı) → aynen", f("node_modules/a/index.js:1 is called from src/server.ts:40 in a loop")],
    ["yol yok → aynen", f("the startup is slow")],
    ["ayrıntı yok, risk yolsuz → aynen", f(undefined)],
    ["proje kaynağı (performans) → aynen, kendiliğinden düzeltme sürer", f("src/db.ts:12 N+1 query")],
    ["zaten rule → aynen", f("node_modules/a/index.js:1", "performance", "rule")],
    ["gerileme ekseni (çerçeve yolu olsa da) → aynen", f("node_modules/a/index.js:1 changed shape", REGRESSION_AXIS)],
    ["doğruluk → aynen", f("node_modules/a/index.js:1", "correctness")],
    ["güvenlik → aynen", f("node_modules/a/index.js:1", "security")],
  ];
  for (const [name, x] of same) it(name, () => expect(frameworkFolderToSuggestion(x)).toBe(x));
  it("muaf eksenler: gerileme, doğruluk, güvenlik, STRIDE, düşman testi", () => {
    expect([...FRAMEWORK_RULE_EXEMPT_AXES].sort()).toEqual(["adversarial-test", "correctness", REGRESSION_AXIS, "security", "stride"].sort());
  });
  it("kablolama: çürütücü hükmünden sonra uygulanır", () => {
    const dr = codeText(readFileSync(new URL("../src/phase-9-debate-review.ts", import.meta.url), "utf-8"));
    expect(dr.indexOf("const applied = frameworkFolderToSuggestion(verdictApplied);")).toBeGreaterThan(
      dr.indexOf("const verdictApplied = applyValidatorVerdict(f, verdict);"),
    );
  });
});
