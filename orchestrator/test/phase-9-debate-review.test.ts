import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  applyValidatorVerdict,
  contextBlock,
  DEBATE_AXES,
  finderSystemPrompt,
  isScopeBlockedRisk,
  OUT_OF_SCOPE_PREFIX,
  validatorSystemPrompt,
  WAVE1_AXES,
  WAVE2_AXES,
  type DebateFinding,
} from "../src/phase-9-debate-review.js";
import { adversarialFindingsSection, riskFixScopeBoundary, scopeBlockedSummaryLine } from "../src/phase-9.js";
import { templatePath } from "../src/phase-registry.js";
import { substitute } from "../src/template-engine.js";

describe("Faz 9 dalga bölünmesi (YZLLM 2026-06-30)", () => {
  it("Dalga 1 + Dalga 2 TÜM eksenleri örtüşmesiz kapsar (8 eksen, bulgu düşmez)", () => {
    expect(WAVE1_AXES.length + WAVE2_AXES.length).toBe(DEBATE_AXES.length);
    const keys1 = new Set(WAVE1_AXES.map((a) => a.key));
    const keys2 = new Set(WAVE2_AXES.map((a) => a.key));
    // Örtüşme yok (bir eksen iki dalgada olamaz).
    for (const k of keys1) expect(keys2.has(k)).toBe(false);
    // Birleşim = tüm eksenler.
    expect(new Set([...keys1, ...keys2]).size).toBe(DEBATE_AXES.length);
  });

  it("Dalga 2 = rafine eksenler (örtüştüğü Dalga-1 eksenini tamamlar)", () => {
    const keys2 = WAVE2_AXES.map((a) => a.key).sort();
    expect(keys2).toEqual(["error-paths", "stride", "tech-debt"]);
    const keys1 = new Set(WAVE1_AXES.map((a) => a.key));
    // Örtüşen çiftlerin temel yarısı Dalga 1'de olmalı (rafine ondan sonra gelsin).
    expect(keys1.has("correctness")).toBe(true); // error-paths bunu rafine eder
    expect(keys1.has("security")).toBe(true); // stride bunu rafine eder
    expect(keys1.has("maintainability")).toBe(true); // tech-debt bunu rafine eder
  });
});

// Prompt 53 (koşu 48, istek "Giriş olmasın"): Faz 9 bulucusu "kimlik denetimi yok" bulup giriş ekletti; bulucu ve
// çürütücü şartnamenin kapsam ve kapsam dışı bölümlerini görmüyordu.
describe("Faz 9 — şartnamenin kapsamı", () => {
  const ctx = {
    specRisks: "- R1",
    specScope: "- Single shared expense list",
    specOutOfScope: "- Login / authentication",
    intentSummary: "expense tracker, no login",
    phase9Audit: "",
    techDebtFindings: "",
    changedFiles: "server/index.ts",
  };
  const authFinding: DebateFinding = {
    risk: "No authentication on state-mutating endpoints",
    decision: "fix",
    fix_phase: "code",
    severity: "high",
    axis: "security",
    detail: "server/index.ts:40 POST /api/expenses has no identity check",
  };

  it("bağlam metni niyet özetini, Scope ve Out of Scope bölümlerini içerir", () => {
    const t = contextBlock(ctx);
    expect(t).toContain("## User intent (summary)\n---\nexpense tracker, no login");
    expect(t).toContain("## Spec scope (from spec.md)\n---\n- Single shared expense list");
    expect(t).toContain("## Spec OUT OF SCOPE (from spec.md) — things the user deliberately left out\n---\n- Login / authentication");
  });
  it("bölüm yoksa tek satırlık not geçer", () => {
    const t = contextBlock({ ...ctx, specOutOfScope: "(no 'Out of Scope' section in spec)" });
    expect(t).toContain("(no 'Out of Scope' section in spec)");
  });
  it("bulucu yönergesinde kapsam kuralı var", () => {
    const p = finderSystemPrompt(DEBATE_AXES[0]);
    expect(p).toContain("can NOT be 'fix'");
    expect(p).toContain(`its detail MUST start with "${OUT_OF_SCOPE_PREFIX}"`);
    expect(p).toContain("In-scope real defects (missing validation, unbounded input, swallowed errors, …) stay 'fix' as before.");
  });
  it("çürütücü yönergesi önerilen çözümün şartnameyle çelişip çelişmediğine bakar ve kapsamı görür", () => {
    const p = validatorSystemPrompt(authFinding, "## Spec OUT OF SCOPE\n- Login\n");
    expect(p).toContain("does the PROPOSED FIX conflict with the spec");
    expect(p).toContain('"conflicts_with_spec":false');
    expect(p).toContain("## Spec OUT OF SCOPE\n- Login");
  });
  it("hüküm: gerçek değil → düşer; gerçek + çelişki → rule (kapsam önekiyle); gerçek + çelişki yok → aynen", () => {
    expect(applyValidatorVerdict(authFinding, { is_real: false })).toBeNull();
    expect(applyValidatorVerdict(authFinding, null)).toBeNull();
    const blocked = applyValidatorVerdict(authFinding, {
      is_real: true,
      conflicts_with_spec: true,
      conflict: "the spec deliberately excludes login",
    });
    expect(blocked).toMatchObject({ decision: "rule", fix_phase: "none" });
    expect(blocked?.detail?.startsWith(`${OUT_OF_SCOPE_PREFIX} the spec deliberately excludes login — `)).toBe(true);
    expect(isScopeBlockedRisk(blocked!)).toBe(true);
    expect(applyValidatorVerdict(authFinding, { is_real: true, conflicts_with_spec: false })).toBe(authFinding);
  });
  it("özet satırı kapsam nedeniyle koda dönmeyen bulguları gösterir; yoksa boş", () => {
    expect(scopeBlockedSummaryLine([{ risk: "x", decision: "fix" }])).toBe("");
    const line = scopeBlockedSummaryLine([
      { risk: "No authentication", decision: "rule", detail: `${OUT_OF_SCOPE_PREFIX} login excluded` },
      { risk: "Unbounded input", decision: "fix" },
    ]);
    expect(line).toBe("📌 Şartnamede kapsam dışı bıraktığın için eklenmedi: No authentication. İstersen ayrı iş olarak iste.");
  });
  it("risk düzeltmesi metnine kapsam dışı sınır eklenir; bölüm yoksa eklenmez", () => {
    const b = riskFixScopeBoundary("- Login / authentication");
    expect(b).toContain("SCOPE BOUNDARY — the spec's Out of Scope section:\n- Login / authentication");
    expect(b).toContain("This fix adds NOTHING that is out of scope. If the fix would need something out of scope, stop and write that instead.");
    expect(riskFixScopeBoundary("(no 'Out of Scope' section in spec)")).toBe("");
    expect(riskFixScopeBoundary("")).toBe("");
  });
  it("API yolu şablonu aynı bölümleri ve kuralı alır, yer tutucu kalmaz", () => {
    const out = substitute(readFileSync(templatePath("phase-09-risk.md"), "utf-8"), {
      SPEC_RISKS: "- R1",
      SPEC_SCOPE: "- Single list",
      SPEC_OUT_OF_SCOPE: "- Login",
      INTENT_SUMMARY: "no login",
      OUT_OF_SCOPE_PREFIX,
      PHASE_9_AUDIT: "",
      TECH_DEBT_FINDINGS: "",
      TECH_DEBT_FILES: "",
      CONVERSATION_CONTEXT: "",
    });
    expect(out).toContain("## Spec OUT OF SCOPE (from spec.md) — things the user deliberately left out\n\n---\n- Login");
    expect(out).toContain('its detail MUST start with\n"Out of scope:"');
    expect(out).not.toMatch(/\{\{\s*\w+/);
  });
});

describe("adversarialFindingsSection — bu turun Faz 8 düşman testi bulguları Faz 9'a gider (prompt 68)", () => {
  it("yalnız bu turdan, faz 8, adversarial-test-fail", () => {
    const out = adversarialFindingsSection(
      [
        { phase: 8, event: "adversarial-test-fail", ts: 50, detail: "eski tur" },
        { phase: 8, event: "adversarial-test-fail", ts: 150, detail: "yeni bulgu" },
        { phase: 9, event: "adversarial-test-fail", ts: 160, detail: "yanlış faz" },
        { phase: 8, event: "tdd-green", ts: 170, detail: "başka olay" },
      ],
      100,
    );
    expect(out).toContain("## Phase 8 independent adversarial tester findings (THIS iteration)");
    expect(out).toContain("- yeni bulgu");
    expect(out).not.toContain("eski tur");
    expect(out).not.toContain("yanlış faz");
    expect(out).not.toContain("başka olay");
  });
  it("bulgu yoksa boş", () => {
    expect(adversarialFindingsSection([], 0)).toBe("");
  });
});
