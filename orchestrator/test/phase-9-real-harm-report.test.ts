// Prompt 237 (deneme 256): bulucu "para iki kez gidebilir" riskini gördü, "feels beyond this scope" deyip yazmadı. Gerçek zararlı
// riski bulucu bırakamaz; zararsız bulgularda serbestlik ve "boş liste" aynen; yinelenen istek cümlesi aynen. Yalnız metin sınanır.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { templatePath } from "../src/phase-registry.js";
import {
  DEBATE_AXES,
  DUPLICATE_REQUEST_FOCUS,
  REAL_HARM_REPORT_RULE,
  finderSystemPrompt,
} from "../src/phase-9-debate-review.js";
import { oneLine } from "./helpers/source-text.js";

const flat = (s: string) => s.replace(/\s+/g, " ");

describe("Prompt 237: gerçek zararlı risk her zaman yazılır", () => {
  it("kural zorunluluğu, dört bırakma gerekçesini ve kararın kimde olduğunu adlandırır; zararsız bulgu serbest", () => {
    expect(REAL_HARM_REPORT_RULE).toContain("A risk with real harm (money, data, security, physical safety, or damage that can not be undone) MUST be reported");
    expect(REAL_HARM_REPORT_RULE).toContain("you do not decide whether it is reported");
    for (const why of [
      "because its fix looks large",
      "because the fix seems beyond this request's scope",
      "because the app is small or local",
      "because triggering it needs a client to resend a request",
    ])
      expect(REAL_HARM_REPORT_RULE).toContain(why);
    expect(REAL_HARM_REPORT_RULE).toContain("The checker, the scope question and the user decide what happens to it.");
    expect(REAL_HARM_REPORT_RULE).toContain("Findings without such harm (style, convenience) stay optional.");
  });

  it("her bulucuda kural var; 'may still report' serbestliği kalmadı; boş liste ve gürültü cümlesi aynen", () => {
    for (const axis of DEBATE_AXES) {
      const p = finderSystemPrompt(axis);
      expect(p).toContain(`- ${REAL_HARM_REPORT_RULE}\n`);
      expect(p).not.toContain("You may still report it");
      expect(p).toContain("can NOT be 'fix'. Report it (a must when it carries real harm, see above), as decision 'rule' with fix_phase 'none'");
      expect(p).toContain("- Report ONLY real risks. If your lens finds nothing genuine, return an empty findings array (do NOT invent noise).\n");
      expect(p).toContain('Empty if nothing real: {"kind":"findings","findings":[]}');
    }
  });

  it("API şablonu aynı anlamı taşır (aynı kural metni); 'may still report' kalmadı", () => {
    const t = flat(readFileSync(templatePath("phase-09-risk.md"), "utf-8"));
    expect(t).toContain(flat(REAL_HARM_REPORT_RULE));
    expect(t).not.toContain("You may still report it");
    expect(t).toContain("can NOT be `fix`. Report it (a must when it carries real harm, see below), as `rule` with `fix_phase: none`");
  });

  it("yinelenen istek cümlesi prompt 240 hâli (ilk cümle olgu tanımı; koruma tanımı prompt 229 hâliyle aynen)", () => {
    expect(DUPLICATE_REQUEST_FOCUS).toBe(
      "A state-changing request delivered twice (retry, double click, replayed request) is real harm when applying it twice " +
        "moves money or stock twice, or makes a duplicate order, booking, message or record that can not be undone, and no guard " +
        "in the code stops the second one from being applied — that each request is valid on its own does not change this. A " +
        "guard counts only when it is enforced where the state changes (on the server or in the " +
        "data store). A disabled button or any other client-side check is not a guard: it does not stop a retried or replayed " +
        "request. A cap that only limits the size of the loss is not a guard: it does not remove the harm.",
    );
    const src = oneLine(readFileSync(new URL("../src/phase-9-debate-review.ts", import.meta.url), "utf-8"));
    expect(src.split("REAL_HARM_REPORT_RULE").length - 1).toBe(2); // tanım ve bulucu (doğrulayıcıya gitmez)
  });
});
