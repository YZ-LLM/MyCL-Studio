// Prompt 249 (deneme 272): Faz 17'den sonra 432 sn geçti; gerçek uygulama doğrulaması 266 sn, yaşayan döküman 106 sn. İz kaydı
// iki adımda da sürenin keşfe ya da ikinci koşuya değil model üretimine gittiğini gösterdi (doğrulama: 9 okuma 31 sn, tek düşünme
// aralığı 166 sn, yazma 55 sn, testi MyCL 4 sn'de koştu; döküman: 8 araç 8 sn, tam belge üretimi ~86 sn). Adım satırlarına süre ve
// araç sayısı yazılır ki sonraki ölçüm kayıttan okunsun.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { livingDocsTimingDetail } from "../src/living-docs.js";
import { toolCountObserver } from "../src/verify-feature.js";
import { codeText } from "./helpers/source-text.js";

const src = (f: string) => codeText(readFileSync(new URL(`../src/${f}`, import.meta.url), "utf-8"));

describe("akış sonu adımlarının süre satırı (prompt 249)", () => {
  it("yaşayan döküman ayrıntısı: süre, ad sırasıyla araç sayıları, varsa çıktı jetonu", () => {
    expect(livingDocsTimingDetail(105_600.4, { Read: 3, Grep: 4, Glob: 1, Bash: 1 }, 19758)).toBe(
      "ms=105600 tools=Bash:1,Glob:1,Grep:4,Read:3 out_tokens=19758",
    );
    expect(livingDocsTimingDetail(10, {}, 0)).toBe("ms=10 tools=none");
  });
  it("doğrulama gözlemcisi araç çağrısını ada göre sayar", async () => {
    const counts: Record<string, number> = {};
    const obs = toolCountObserver(counts);
    for (const name of ["Read", "Read", "Write", "Read"]) await obs({ tool_use: { name } });
    expect(counts).toEqual({ Read: 3, Write: 1 });
  });
  it("kablolama: doğrulama ve onarım çağrılarının hepsi sayılır; satırlar geçti ve düştü ayrıntısının sonunda", () => {
    const vf = src("verify-feature.ts");
    const core = vf.slice(vf.indexOf("export async function verifyIntentAgainstApp("), vf.indexOf("export async function writeRealAppFailEvidence("));
    expect(core.split("{ state, config, modelId, apiKey, toolCtx, toolCounts: deps.toolCounts, budget },").length - 1).toBe(4); // prompt 284: adım sayacı da
    expect(vf).toContain("...(deps.toolCounts ? { observer: toolCountObserver(deps.toolCounts) } : {}),");
    expect(vf).toContain("return { result: core.result, statePatch: dev.statePatch, toolCounts };");
    const idx = src("index.ts");
    expect(idx).toContain("const verifyTiming = adversarialTimingDetail({ ms: nowTs - verifyWindowStart, toolCounts: verifyToolCounts ?? {} });");
    expect(idx).toContain('event: "realapp-verify-pass", caller: "mycl-orchestrator", detail: `${marker.fix_label ?? marker.bug_intent_tr.slice(0, 80)}${result.independentRewrite ? ` (${INDEPENDENT_REWRITE_MARK})` : ""}${verifyTiming}`,');
    expect(idx).toContain("` ||${verifyTiming}`,");
    const ld = src("living-docs.ts");
    expect(ld).toContain("toolCounts[tu.name] = (toolCounts[tu.name] ?? 0) + 1;");
    expect(ld).toContain('event: "living-docs-update", caller: "mycl-bridge", detail: `mode=${mode}${mode === "delta" ? ` sections=${deltaChanged}` : ""} ${livingDocsTimingDetail(Date.now() - started, toolCounts, outTokens)}`,');
  });
  it("davranış regresyonu: atlanan doğrulamanın ayrıntısı (hükmün okuduğu `not_applicable_…`) değişmedi", () => {
    expect(src("index.ts")).toContain("detail: `not_applicable_${result.reason}`,");
  });
});
