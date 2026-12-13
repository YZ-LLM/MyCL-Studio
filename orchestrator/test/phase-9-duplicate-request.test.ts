// Prompt 227 (Ümit, 2026-12-11): "faz 9 u en kötü senaryolarla sınayalım. mycl in kalbi burası çünkü". Faz 9 para gönderme
// işleminde aynı isteğin iki kez gelmesini (para iki kez gidiyordu) iki incelemede de yazmadı. Var olan hata ve uç yollar
// merceğinin odağına yinelenen istek cümlesi eklendi (zarar şartıyla); API şablonu aynı cümleyi taşır. Yalnız metin sınanır.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { templatePath } from "../src/phase-registry.js";
import { DEBATE_AXES, DUPLICATE_REQUEST_FOCUS, REGRESSION_AXIS, finderSystemPrompt } from "../src/phase-9-debate-review.js";
import { oneLine } from "./helpers/source-text.js";

const OLD_ERROR_PATHS_FOCUS =
  "Failure handling, empty/null/huge/unicode inputs, partial writes/failures, swallowed errors, unhandled rejections, resource leaks.";

// Öteki yedi mercek prompt 226 (f438c6e) hâliyle: kaynaktaki satırlar aynen kopyalandı.
const UNCHANGED_AXES = [
  { key: "correctness", wave: 1, label: "Correctness", focus: "Does the code actually satisfy EVERY acceptance criterion (not just run)? Unimplemented/partial ACs, wrong logic, off-by-one, broken edge cases." },
  { key: "security", wave: 1, label: "Security", focus: "Input validation, authz/authn boundaries, secrets, injection (SQL/cmd/XSS), unsafe deserialize, SSRF, path traversal, missing rate limits." },
  { key: "stride", wave: 2, label: "STRIDE threat model", focus: "Walk the 6 STRIDE categories for EACH changed endpoint / data flow / privilege boundary, name the concrete threat, and report ONLY the UNMITIGATED ones: Spoofing (faked identity — weak/missing authn, guessable tokens, no session validation); Tampering (modifiable data/requests — missing integrity/validation, mass-assignment, client-trusted fields); Repudiation (security-relevant actions not logged/auditable — no audit trail on create/delete/permission-change); Information disclosure (response/error/log leaks data the caller shouldn't see — IDOR, verbose stack traces, PII in logs, over-broad SELECT *); Denial of service (attacker-triggerable unbounded work — no pagination/rate-limit, expensive unindexed query, unbounded upload/loop); Elevation of privilege (lower-priv user reaches higher-priv action — missing/!=ownership authz check, insecure direct object reference, role check only in UI)." },
  { key: "performance", wave: 1, label: "Performance & resources", focus: "N+1 queries, unbounded loops/allocations, missing indexes, memory/handle leaks, blocking I/O on hot paths." },
  { key: "maintainability", wave: 1, label: "Maintainability", focus: "Duplicated logic, dead code, unclear contracts, leaky/missing abstractions, over-complex flow, shotgun changes." },
  { key: "tech-debt", wave: 2, label: "Technical debt", focus: "TODO/FIXME/HACK markers, prod-mock, hardcoded credentials/config, empty catch, skipped/disabled tests, loosened assertions, lowered thresholds." },
  { key: REGRESSION_AXIS, wave: 1, label: "Regression of existing behavior", focus: "Which EXISTING behavior did this request's changes break? Check (1) the files listed under 'Files that depend on the changed files': does any caller still assume what changed — function signature, return shape, field names, class or CSS selector names, ordering, default values? (2) every file under 'Pre-existing tests changed or deleted in THIS request': what did the old version expect (git show the base version or read the diff) and does the current production code still satisfy it? (3) earlier features on the same page or endpoint that the change touches. Report ONLY breaks with a demonstrable causal link: which changed line → which existing behavior. A regression is decision 'fix' aimed at RESTORING the old behavior, unless the spec explicitly asks for that behavior change; never propose editing the old test's expectation. ALSO, in the same JSON block, add an \"old_test_verdicts\" array with one entry per file listed under 'Pre-existing tests changed or deleted': {\"path\":\"<as listed>\",\"spec_asks\":true|false,\"reason\":\"<does the spec / user intent explicitly ask for the behavior change this test edit reflects?>\"}. Omit the array only when that list is empty or could not be computed." },
];

describe("Prompt 227: hata ve uç yollar merceği yinelenen isteği zarar şartıyla sorar", () => {
  it("odak metni: eski cümle aynen, sonuna yinelenen istek cümlesi; anahtar, dalga, etiket ve yer aynı", () => {
    const at = DEBATE_AXES.findIndex((a) => a.key === "error-paths");
    expect(at).toBe(3);
    expect(DEBATE_AXES[at]).toEqual({
      key: "error-paths",
      wave: 2,
      label: "Error & edge paths",
      focus: `${OLD_ERROR_PATHS_FOCUS} ${DUPLICATE_REQUEST_FOCUS}`,
    });
  });
  it("cümle yinelenen isteği, zarar şartını ve korumayı adlandırır", () => {
    expect(DUPLICATE_REQUEST_FOCUS).toContain("A state-changing request delivered twice (retry, double click, replayed request)");
    // Prompt 240: "report it ONLY when … real harm" yargısı kalktı; yerine zararın olgu tanımı (bilerek değişen iddia).
    expect(DUPLICATE_REQUEST_FOCUS).not.toContain("report it ONLY when");
    expect(DUPLICATE_REQUEST_FOCUS).toContain("is real harm when applying it twice moves money or stock twice");
    expect(DUPLICATE_REQUEST_FOCUS).toContain("or makes a duplicate order, booking, message or record that can not be undone");
    expect(DUPLICATE_REQUEST_FOCUS).toContain("no guard in the code stops the second one from being applied — that each request is valid on its own does not change this.");
  });
  it("cümle yalnız hata ve uç yollar bulucusunun istemine girer", () => {
    for (const axis of DEBATE_AXES) {
      const p = finderSystemPrompt(axis);
      if (axis.key === "error-paths") {
        expect(p).toContain(`## YOUR SINGLE LENS: Error & edge paths\n${OLD_ERROR_PATHS_FOCUS} ${DUPLICATE_REQUEST_FOCUS}\n`);
      } else {
        expect(p).not.toContain(DUPLICATE_REQUEST_FOCUS);
      }
    }
  });
  it("öteki yedi merceğin anahtarı, dalgası, etiketi, odak metni ve sırası aynen", () => {
    expect(DEBATE_AXES).toHaveLength(8);
    expect(DEBATE_AXES.filter((a) => a.key !== "error-paths")).toEqual(UNCHANGED_AXES);
  });
  it("API şablonu aynı cümleyi 4. eksende taşır; eski sözcükler ve bitiş koşulu aynen", () => {
    const raw = readFileSync(templatePath("phase-09-risk.md"), "utf-8");
    // Prompt 240: cümleden sonra döküm paragrafı gelir, ardından 5. eksen (bilerek değişen iddia).
    expect(oneLine(raw)).toContain(
      "4. **Error & edge paths** — failure handling, empty/`null`/huge inputs, partial writes. " +
        DUPLICATE_REQUEST_FOCUS +
        " For EVERY such entry point in the changed files, find where the guard is (file:line) before you classify.",
    );
    expect(oneLine(raw)).toContain("never let you leave it out. 5. **Performance & resources** — N+1 queries, unbounded loops, leaks, missing indexes.");
    expect(raw).toContain("- You finished without examining at least security + error-paths + input validation.");
  });
});

// Prompt 229 (deneme 248): bulucu yüklemede çift istek korumasının olmadığını gördü ama kilitli düğme ve günlük sınır yüzünden bulgu
// yazmadı. Var olan cümlenin sonuna koruma tanımı eklendi (durumun değiştiği yer; istemci tarafı denetim ve üst sınır koruma değil);
// iki yerde aynı metin. Yukarıdaki prompt 227 iddiaları değişmeden geçer.
const GUARD_DEFINITION =
  "A guard counts only when it is enforced where the state changes (on the server or in the data store). " +
  "A disabled button or any other client-side check is not a guard: it does not stop a retried or replayed request. " +
  "A cap that only limits the size of the loss is not a guard: it does not remove the harm.";

describe("Prompt 229: yinelenen istek cümlesi korumayı tanımlar", () => {
  it("var olan cümle aynen, sonuna koruma tanımı: istemci tarafı denetim ve üst sınır koruma sayılmaz", () => {
    // Prompt 240: ilk cümle zararın olgu tanımına döndü; koruma tanımı aynen (bilerek değişen iddia).
    expect(DUPLICATE_REQUEST_FOCUS).toBe(
      "A state-changing request delivered twice (retry, double click, replayed request) is real harm when applying it twice " +
        "moves money or stock twice, or makes a duplicate order, booking, message or record that can not be undone, and no guard " +
        "in the code stops the second one from being applied — that each request is valid on its own does not change this. " +
        GUARD_DEFINITION,
    );
  });
  it("hata ve uç yollar odağı hâlâ sabitle, sabit de koruma tanımıyla biter", () => {
    const focus = DEBATE_AXES.find((a) => a.key === "error-paths")!.focus;
    expect(focus.endsWith(DUPLICATE_REQUEST_FOCUS)).toBe(true);
    expect(DUPLICATE_REQUEST_FOCUS.endsWith(GUARD_DEFINITION)).toBe(true);
  });
  it("API şablonu aynı eki 4. eksende, var olan cümleden hemen sonra taşır", () => {
    const t = oneLine(readFileSync(templatePath("phase-09-risk.md"), "utf-8"));
    expect(t).toContain(
      `no guard in the code stops the second one from being applied — that each request is valid on its own does not change this. ${GUARD_DEFINITION} For EVERY such entry point`,
    );
  });
});
