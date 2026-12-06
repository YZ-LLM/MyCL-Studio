// Prompt 145 B (koşu 129): "Giriş yok" diyen yerel klinik uygulamasında Faz 9'un risk düzeltmesi yazma uçlarına IP başına dakikada
// 20 yazma sınırı (429) ve listelere sayfalamasız `LIMIT 1000` ekledi; kullanıcı ikisini de istemedi. Hız sınırı ve sessiz liste
// kesmesi şartname istemedikçe uygulanmaz, özette öneri olarak gösterilir. Kural bulucu, çürütücü, API şablonu ve düzeltme sınırı
// metnindedir; çürütücünün `conflicts_with_spec` hükmü bulguyu kesin yoldan öneriye çevirir.

import { readFileSync } from "node:fs";
import { codeText } from "./helpers/source-text.js";
import { describe, expect, it } from "vitest";
import {
  applyValidatorVerdict,
  DEBATE_AXES,
  finderSystemPrompt,
  HARDENING_SCOPE_RULE,
  isScopeBlockedRisk,
  OUT_OF_SCOPE_PREFIX,
  RISK_FIX_HARDENING_BOUNDARY,
  validatorSystemPrompt,
  type DebateFinding,
} from "../src/phase-9-debate-review.js";
import { riskFixScopeBoundary, scopeBlockedSummaryLine } from "../src/phase-9.js";
import { templatePath } from "../src/phase-registry.js";

const rateLimit: DebateFinding = {
  axis: "security",
  risk: "Write endpoints have no rate limiting",
  decision: "fix",
  fix_phase: "code",
  severity: "medium",
  detail: "server/app.ts:40 POST /api/animals — add per-IP throttle (429)",
} as DebateFinding;

describe("kural metni bulucu, çürütücü, API şablonu ve düzeltme sınırında", () => {
  it("kural: hız sınırı ve sessiz liste kesmesi istenmedikçe fix değil, kapsam önekli öneri; liste sınırı sayfalamayla", () => {
    expect(HARDENING_SCOPE_RULE).toContain("Rate limiting / throttling (e.g. N requests per IP, HTTP 429) and silently capping list results");
    expect(HARDENING_SCOPE_RULE).toContain(`detail starting with "${OUT_OF_SCOPE_PREFIX}"`);
    expect(HARDENING_SCOPE_RULE).toContain("never truncate silently: it comes with pagination or a visible 'showing N of M'");
  });
  it("bulucu ve çürütücü istemleri kuralı taşır; var olan kapsam kuralı aynen", () => {
    const finder = finderSystemPrompt(DEBATE_AXES[0]);
    expect(finder).toContain(HARDENING_SCOPE_RULE);
    expect(finder).toContain("In-scope real defects (missing validation, unbounded input, swallowed errors, …) stay 'fix' as before.");
    const v = validatorSystemPrompt(rateLimit, "");
    expect(v).toContain(HARDENING_SCOPE_RULE);
    expect(v).toContain("If the proposed fix adds one of these and the spec does not ask for it, set conflicts_with_spec=true.");
  });
  it("çürütücü çelişki dediğinde bulgu kesin yoldan kapsam dışı öneriye döner ve özette görünür", () => {
    const d = applyValidatorVerdict(rateLimit, { is_real: true, conflicts_with_spec: true, conflict: "the spec does not ask for rate limiting" });
    expect(d?.decision).toBe("rule");
    expect(d?.fix_phase).toBe("none");
    expect(isScopeBlockedRisk(d!)).toBe(true);
    expect(scopeBlockedSummaryLine([d!])).toContain("Write endpoints have no rate limiting");
    // şartname istiyorsa (çelişki yok) fix aynen
    expect(applyValidatorVerdict(rateLimit, { is_real: true, conflicts_with_spec: false })).toBe(rateLimit);
  });
  it("API yolu şablonu kuralı taşır", () => {
    const t = readFileSync(templatePath("phase-09-risk.md"), "utf-8");
    expect(t).toContain("Rate limiting / throttling (e.g. N requests per IP, HTTP 429) and silently capping list results");
    expect(t).toContain('list limit is genuinely required, never truncate silently: pagination or a visible "showing N of M".');
  });
  it("düzeltmeye giden metne her zaman eklenir; var olan kapsam dışı sınırı aynen", () => {
    expect(RISK_FIX_HARDENING_BOUNDARY).toContain("do NOT add rate limiting / throttling");
    expect(RISK_FIX_HARDENING_BOUNDARY).toContain("unless the spec explicitly asks for it");
    const idx = readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8");
    // Prompt 170: metin `riskFixPassText` ile kurulur (tek bulgu → `detail + sınır + sertleştirme sınırı` aynen).
    // Prompt 183: dördüncü parametre uçtan uca sözleşme bölümü (Playwright özelliği kapalıyken "").
    // Prompt 186: beşinci parametre kod geçişi işareti (çok bulgulu kod geçişine aynı yer paragrafı; tek bulgu metni aynen).
    expect(codeText(idx)).toContain("const fixText = riskFixPassText( items.map((it) => it.detail), scopeBoundary, RISK_FIX_HARDENING_BOUNDARY, e2eContractSection(e2eContractFor(cfg.features)), target === 8, );");
    expect(riskFixScopeBoundary("")).toBe("");
    expect(riskFixScopeBoundary("- Login")).toContain("SCOPE BOUNDARY — the spec's Out of Scope section:\n- Login");
  });
});
