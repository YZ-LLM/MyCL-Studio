// security-convergence — Faz 13'ün kendi düzeltmesinin yineleme kararı (prompt 47) ve kapıyı düşüren bulgu sayacı.

import { describe, expect, it } from "vitest";
import {
  countBlockingSecurityFindings,
  SECURITY_AUTOFIX_MAX,
  securityAutofixNext,
} from "../src/security-convergence.js";

describe("securityAutofixNext — bulgu azalıyorsa fazın içinde bir deneme daha", () => {
  it("ilk düşüş → dene", () => expect(securityAutofixNext({ attempts: 0, prevCount: 4, curCount: 4 })).toBe("try"));
  it("4 → 2 → yeniden dene", () => expect(securityAutofixNext({ attempts: 1, prevCount: 4, curCount: 2 })).toBe("try"));
  it("2 → 2 → düş", () => expect(securityAutofixNext({ attempts: 1, prevCount: 2, curCount: 2 })).toBe("stop"));
  it("2 → 3 → düş", () => expect(securityAutofixNext({ attempts: 2, prevCount: 2, curCount: 3 })).toBe("stop"));
  it("üçüncü denemeden sonra → düş (azalsa da)", () =>
    expect(securityAutofixNext({ attempts: SECURITY_AUTOFIX_MAX, prevCount: 3, curCount: 1 })).toBe("stop"));
  it("sayı okunamıyorsa → düş", () => expect(securityAutofixNext({ attempts: 1, prevCount: null, curCount: 1 })).toBe("stop"));
});

describe("countBlockingSecurityFindings — kapının birleşik çıktısından", () => {
  it("semgrep Code Findings + osv düşüren sayısı + öteki düşen taramalar", () => {
    const out = [
      "npm audit found 1 high", // başlıksız ana tarama çıktısı → 1
      "[semgrep]\nRan 300 rules\n3 Code Findings",
      "[osv-scanner]\nosv-scanner: 2 bulgu kapıyı düşürüyor, 5 bulgu bilgi (1 bağımlılık kaynağı tarandı)",
      "[security-headers]\nsecurity-headers: HTTP backend var ama …",
    ].join("\n\n---\n\n");
    expect(countBlockingSecurityFindings(out)).toBe(1 + 3 + 2 + 1);
  });
  it("boş çıktı → null", () => {
    expect(countBlockingSecurityFindings("")).toBeNull();
    expect(countBlockingSecurityFindings(undefined)).toBeNull();
  });
});

// Prompt 111 (koşu 82, 83): pip-audit sayısı okunmuyordu → 4 → 6 kötüleşme ile 6 → 2 iyileşme ayırt edilemiyordu.
describe("countBlockingSecurityFindings — pip-audit sayısı (prompt 111)", () => {
  it("\"Found 4 known vulnerabilities in 2 packages\" → 4; tekil biçim de okunur", () => {
    expect(countBlockingSecurityFindings("Found 4 known vulnerabilities in 2 packages\nName Version ID Fix Versions")).toBe(4);
    expect(countBlockingSecurityFindings("Found 1 known vulnerability in 1 package")).toBe(1);
  });
  it("semgrep ve osv sayıları değişmez; bloklar toplanır", () => {
    const out = [
      "Found 2 known vulnerabilities in 1 package\nflask 3.0.3 GHSA-xxxx 3.1.3",
      "[semgrep]\nRan 300 rules\n3 Code Findings",
      "[osv-scanner]\nosv-scanner: 2 bulgu kapıyı düşürüyor, 5 bulgu bilgi (1 bağımlılık kaynağı tarandı)",
    ].join("\n\n---\n\n");
    expect(countBlockingSecurityFindings(out)).toBe(2 + 3 + 2);
  });
});
