// Prompt 183 (deneme 155 ve 156): MyCL'in uçtan uca katmanı bir sözleşmedir. Faz 9 denetçisi Faz 16'dan önceki eksik ayar
// dosyasını "ölü yapılandırma" saydı, düzeltme betiği ve bağımlılığı bildirimden sildi ve bunların varlığına bağlı bir proje
// testi yazdı; Faz 16'nın kurulumu bağımlılığı geri yazınca test kırmızı kaldı. Tek sabit metin üç isteme verilir.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { E2E_CONTRACT_TEXT, e2eContractFor, e2eContractSection, MYCL_E2E_DIR } from "../src/playwright-setup.js";
import { contextBlock, scopeContextBlock, validatorSystemPrompt, type DebateReviewContext } from "../src/phase-9-debate-review.js";
import { riskFixPassText } from "../src/risk-fix-routing.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const read = (f: string) => oneLine(codeText(readFileSync(new URL(`../src/${f}`, import.meta.url), "utf-8")));

describe("uçtan uca sözleşme metni", () => {
  it("Playwright özelliği açıkken metin, kapalıyken boş; bölüm boş metinde boş", () => {
    expect(e2eContractFor({ playwright_enabled: true })).toBe(E2E_CONTRACT_TEXT);
    expect(e2eContractFor({})).toBe(E2E_CONTRACT_TEXT);
    // Prompt 184: eksik yapılandırmada çökmez (alan yoksa özellik açık sayılır).
    expect(e2eContractFor(undefined)).toBe(E2E_CONTRACT_TEXT);
    expect(e2eContractFor(null)).toBe(E2E_CONTRACT_TEXT);
    expect(e2eContractFor({ playwright_enabled: false })).toBe("");
    expect(e2eContractSection("")).toBe("");
    expect(e2eContractSection("X")).toBe("\n\nX\n");
  });
  it("söylemesi gerekenler; stack ya da paket yöneticisi adı yok, klasör adı sabitten", () => {
    expect(E2E_CONTRACT_TEXT).toContain(`\`${MYCL_E2E_DIR}/\``);
    expect(E2E_CONTRACT_TEXT).toContain("MyCL-managed parts");
    expect(E2E_CONTRACT_TEXT).toContain("is EXPECTED: do NOT");
    expect(E2E_CONTRACT_TEXT).toContain("Do NOT remove the end-to-end test script or the end-to-end test dependency");
    expect(E2E_CONTRACT_TEXT).toContain("Do NOT write project tests that depend on whether these parts exist or not.");
    expect(E2E_CONTRACT_TEXT).not.toMatch(/npm|yarn|pnpm|bun\b|pip|playwright|node|package\.json|python/i);
  });
});

describe("sözleşme üç isteme gider (özellik kapalıyken istemler bugünkü gibi)", () => {
  const ctx: DebateReviewContext = { specRisks: "r", phase9Audit: "a", techDebtFindings: "t", changedFiles: "c" };
  const finding = { risk: "x", decision: "fix" as const, fix_phase: "code" as const, severity: "low" as const, axis: "correctness" };
  it("Faz 9 çok ajanlı yol: bulucu bağlamı ve çürütücü kapsam bölümü", () => {
    const on = { ...ctx, e2eContract: e2eContractFor({ playwright_enabled: true }) };
    const off = { ...ctx, e2eContract: e2eContractFor({ playwright_enabled: false }) };
    expect(scopeContextBlock(on)).toContain(E2E_CONTRACT_TEXT);
    expect(contextBlock(on)).toContain(E2E_CONTRACT_TEXT);
    expect(validatorSystemPrompt(finding, scopeContextBlock(on))).toContain(E2E_CONTRACT_TEXT);
    expect(scopeContextBlock(off)).toBe(scopeContextBlock(ctx));
    expect(contextBlock(off)).toBe(contextBlock(ctx));
    expect(contextBlock(off)).not.toContain("MYCL END-TO-END LAYER");
  });
  it("Faz 9 bulgusundan açılan düzeltme geçişinin notu", () => {
    const sec = e2eContractSection(E2E_CONTRACT_TEXT);
    expect(riskFixPassText(["tek"], "B", "H", sec)).toBe("tek" + "B" + "H" + sec);
    expect(riskFixPassText(["a", "b"], "B", "H", sec).endsWith(sec)).toBe(true);
    expect(riskFixPassText(["tek"], "B", "H", e2eContractSection(""))).toBe(riskFixPassText(["tek"], "B", "H"));
  });
  it("kablolama: tek ajanlı Faz 9, çok ajanlı Faz 9 bağlamı, risk düzeltme metni ve kapı içi düzeltici", () => {
    const p9 = read("phase-9.ts");
    expect(p9).toContain("systemPrompt += eddGrounding + impactContextForAgent(this.state) + e2eContractSection(e2eContractFor(this.config.features));");
    expect(p9).toContain("e2eContract: e2eContractFor(this.config.features),");
    // Prompt 186: çağrının sonuna kod geçişi bayrağı eklendi (`target === 8`; çok bulgulu kod geçişine aynı yer notu).
    expect(read("index.ts")).toContain("RISK_FIX_HARDENING_BOUNDARY, e2eContractSection(e2eContractFor(cfg.features)), target === 8, );");
    expect(read("gate-autofix.ts")).toContain('...(e2eContractFor(config.features) ? [e2eContractFor(config.features), ""] : []),');
  });
});
