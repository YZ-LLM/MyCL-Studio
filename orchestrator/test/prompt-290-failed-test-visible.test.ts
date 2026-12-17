// Prompt 290 (deneme 313, kitaplik-303): Faz 16 düşünce hata analizine ve kayda yalnız geçen testler gidiyordu; genel kalite
// denetimi (erişilebilirlik) "test hatası" sayılabiliyordu; değeri değişen ve 289'dan önce kaldırılan ölçütler var olan davranış
// haritasında kalıyordu. Saf parçalar doğrudan, I/O bağları kaynak metninden sınanır.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { codeText, oneLine } from "./helpers/source-text.js";
import { failureDetail, failureRecordSnippet, parseFailures, playwrightTestId, REGRESSION_FAILURE_TEXT_MAX, regressionFailureText, regressionVerdict, testFailureDigest, withoutTestNamesLine } from "../src/regression-diff.js";
import { isTestScanSpec, scanFailureText } from "../src/base/mechanical-runner.js";
import { isEnvironmentError } from "../src/claude-api.js";
import { FAULT_RULE } from "../src/error-analysis.js";
import { specRemovalKeys, specRemovalPriorStatement, valueChangedKeys } from "../src/behavior-consent.js";
import { buildExistingMap } from "../src/phase-3.js";
import { specToMarkdown } from "../src/phase-4.js";

const src = (f: string) => oneLine(codeText(readFileSync(new URL(`../src/${f}`, import.meta.url), "utf-8")));

// Playwright liste raporu biçimi (geçenler başta, düşüş bloğu ortada, özet sonda).
const passes = Array.from({ length: 78 }, (_, i) => `  ✓  ${(i % 5) + 1} tests/e2e/bug-${i}.spec.ts:68:1 › AC1 geçen test numarası ${i} (186ms)`);
const PW = [
  "Running 79 tests using 5 workers",
  "",
  ...passes.slice(0, 40),
  "  ✘  7 tests/e2e/smoke.spec.ts:76:1 › critical/serious a11y ihlali (WCAG) (2.1s)",
  ...passes.slice(40),
  "",
  "  1) tests/e2e/smoke.spec.ts:76:1 › critical/serious a11y ihlali (WCAG) ─────────────────────────",
  "",
  "    Error: expect(received).toEqual(expected) // deep equality",
  "    - Expected  - 1",
  "    + Received  + 8",
  '    +   "id": "scrollable-region-focusable", "impact": "serious", "target": ".table-wrap"',
  "",
  "  1 failed",
  "    tests/e2e/smoke.spec.ts:76:1 › critical/serious a11y ihlali (WCAG)",
  "  78 passed (41.2s)",
].join("\n");

describe("1 — düşen test hata analizine ve kayda gider; geçenler kırpılır", () => {
  it("Playwright düşüş satırı ve blok başlığı aynı kimliğe ayrışır; işçi sırası, süre ve satır:sütun soyulur", () => {
    expect([...parseFailures(PW)]).toEqual(["tests/e2e/smoke.spec.ts › critical/serious a11y ihlali (WCAG)"]);
    expect([...parseFailures("  ✘  3 [chromium] › tests/e2e/a.spec.ts:5:1 › başlık (120ms)")]).toEqual(["[chromium] › tests/e2e/a.spec.ts › başlık"]);
  });
  it("özet düşen testin adıyla başlar ve hata iletisini taşır; geçen satırlar yok; tavan 1500 altında", () => {
    const d = testFailureDigest(PW, "");
    expect(d.startsWith("Kırık testler (1): tests/e2e/smoke.spec.ts › critical/serious a11y ihlali (WCAG)")).toBe(true);
    expect(d).toContain("[düşenlerin ayrıntısı]");
    expect(d).toContain("scrollable-region-focusable");
    expect(d).not.toContain("geçen test numarası 1 ");
    expect(d.length).toBeLessThan(1500);
  });
  it("geçen satır süzgeci koşucudan bağımsız: ✓ ✔ ok PASS --- PASS: atılır, düşüş satırları kalır", () => {
    const t = ["✓ a", "  ✔ b", "ok 1 - c", "PASS src/x.test.ts", "--- PASS: TestY (0.00s)", "not ok 2 - d", "× e", "", "", "", "FAIL f"].join("\n");
    expect(failureDetail(t)).toBe("not ok 2 - d\n× e\n\nFAIL f");
  });
  it("kayıt ayrıntısı ad satırının tamamını taşır; ad yoksa bugünkü gibi ilk 200 karakter", () => {
    const d = testFailureDigest(PW, "");
    expect(failureRecordSnippet(d)).toBe(d.split("\n")[0]);
    expect(failureRecordSnippet("x".repeat(500))).toBe("x".repeat(200));
  });
  it("kimlik koşular arası sabit: yeniden deneme eki, dakikalı süre ve satır kayması kimliği değiştirmez", () => {
    expect(playwrightTestId("[chromium] › e2e/a.spec.ts:76:1 › x (retry #1) (1m 30.2s)")).toBe("[chromium] › e2e/a.spec.ts › x");
    const a = parseFailures("  ✘  3 [chromium] › e2e/a.spec.ts:76:1 › x (2.0s)");
    const b = parseFailures("  ✘  1 [chromium] › e2e/a.spec.ts:80:1 › x (retry #1) (1m 0.5s)");
    expect([...a]).toEqual([...b]);
  });
  it("yeniden denemede geçen (flaky) test düşmüş sayılmaz", () => {
    const out = ["  ✘  1 [chromium] › e2e/a.spec.ts:5:1 › y (1.1s)", "  ✓  2 [chromium] › e2e/a.spec.ts:5:1 › y (retry #1) (0.9s)", "  1) [chromium] › e2e/a.spec.ts:5:1 › y ─────"].join("\n");
    expect([...parseFailures(out)]).toEqual([]);
  });
  it("ayrıntı düşen test adını taşıyan akıştan alınır (Jest stderr'e yazar, npm başlığı stdout'ta)", () => {
    const d = testFailureDigest("> app@1.0.0 test\n> jest", "FAIL src/a.test.ts\n  ● a › b\n\n    expect(received).toBe(expected)\n    Expected: 2");
    expect(d).toContain("[düşenlerin ayrıntısı]\nFAIL src/a.test.ts");
    expect(d).toContain("Expected: 2");
  });
  it("ayrıntı bölümü ortam imzası taramasına girmez; Faz 16'da iki akış doluyken stdout'un imzalı satırı da", () => {
    const stdout = ["  ✘  1 [chromium] › e2e/a.spec.ts:5:1 › z (1.1s)", "", "  1) [chromium] › e2e/a.spec.ts:5:1 › z ─────", "    Error: apiRequestContext.get: connect ECONNREFUSED ::1:3000", "", "  1 failed"].join("\n");
    const t = scanFailureText({ type: "project_type", which: "e2e" }, { stdout, stderr: "[WebServer] listening" });
    expect(t).toContain("ECONNREFUSED"); // hata analizi iletiyi görür
    expect(isEnvironmentError(withoutTestNamesLine(t))).toBe(false); // ortam durdurması yapmaz (eski gateFailureText gibi)
  });
  it("gerileme metni önek satırlarıyla birlikte tavana sığar; çıktının sonu kesilmez", () => {
    const out = `${PW}\nSUMMARY-END`;
    const t = regressionFailureText(regressionVerdict({ failures: new Set(), green: true }, 1, out), true, out);
    expect(t.length).toBeLessThanOrEqual(REGRESSION_FAILURE_TEXT_MAX);
    expect(t).toContain("SUMMARY-END");
  });
  it("Faz 16'nın e2e komutu test koşucusu sayılır (özet yolu); yük testi ve öteki komutlar sayılmaz", () => {
    expect(isTestScanSpec({ type: "project_type", which: "e2e" })).toBe(true);
    expect(isTestScanSpec({ type: "project_type", which: "load" })).toBe(false);
    expect(isTestScanSpec({ type: "profile_key", key: "test" })).toBe(true);
    expect(isTestScanSpec({ type: "profile_key", key: "lint" })).toBe(false);
    expect(isTestScanSpec("npm run e2e")).toBe(false);
  });
  it("mekanik koşucu düşüş kaydını failureRecordSnippet ile yazar", () => {
    expect(src("base/mechanical-runner.ts")).toContain("const snippet = failureRecordSnippet(tail);");
  });
});

describe("4 — genel kalite denetiminin gerçek kusuru uygulama hatasıdır; test gevşetilmez", () => {
  it("hata analizi kuralı", () => {
    const r = oneLine(FAULT_RULE.join(" "));
    expect(r).toContain('fails on a real defect is fault "app", even where this request changed nothing');
    expect(r).toContain("Never loosen the rule, exclude the element, raise a threshold or skip the test.");
    expect(r).toContain("data accumulated by earlier tests");
  });
});

describe("5 — değeri değişen ve 289'dan önce kaldırılan ölçüt haritadan düşer", () => {
  const md = (acs: Array<{ id: string; statement: string }>) =>
    specToMarkdown({
      title: "T",
      scope: "s",
      acceptance_criteria: acs.map((a) => ({ ...a, given: "g", when: "w", then: "t" })),
      out_of_scope: ["x"],
      risks: [{ title: "r", detail: "d" }],
    });
  const L10 = "2026-12-17-03-37-48";
  const L7 = "2026-12-17-05-46-57";

  it("valueChangedKeys: rakamları dışında aynı cümle → eski düşer; aynı rakam ya da rakamsız eşleşmez", () => {
    const specs = [
      { label: L10, acs: [{ id: "AC1", statement: "Yeni ödüncün iade tarihi tam 10 takvim günü sonrasıdır." }, { id: "AC2", statement: "Takvim günü yöntemi korunur." }, { id: "AC3", statement: "Liste 5 sütun gösterir." }] },
      { label: L7, acs: [{ id: "AC1", statement: "Yeni ödüncün iade tarihi tam 7 takvim günü sonrasıdır." }, { id: "AC2", statement: "Takvim günü yöntemi korunur." }, { id: "AC9", statement: "Liste 5 sütun gösterir." }] },
    ];
    expect([...valueChangedKeys(specs)]).toEqual([`${L10}\u0000AC1`]);
  });
  it("valueChangedKeys: yan yana yaşayan numaralı ölçütler değişiklik sayılmaz; üç sürümde iki eski de düşer", () => {
    const side = [
      { label: L10, acs: [{ id: "AC1", statement: "Adım 1 İleri düğmesi gösterir." }, { id: "AC2", statement: "Adım 2 İleri düğmesi gösterir." }, { id: "AC3", statement: "1 tuşu 1. sekmeyi açar." }] },
      { label: L7, acs: [{ id: "AC1", statement: "Adım 1 İleri düğmesi gösterir." }, { id: "AC3", statement: "2 tuşu 2. sekmeyi açar." }, { id: "AC5", statement: "Adım 3 İleri düğmesi gösterir." }] },
    ];
    expect([...valueChangedKeys(side)]).toEqual([]);
    const three = ["2026-12-01-00-00-00", "2026-12-02-00-00-00", "2026-12-03-00-00-00"].map((label, i) => ({ label, acs: [{ id: "AC1", statement: `Süre ${[10, 14, 7][i]} gündür.` }] }));
    expect([...valueChangedKeys(three)].sort()).toEqual(["2026-12-01-00-00-00\u0000AC1", "2026-12-02-00-00-00\u0000AC1"]);
  });
  it("haritada yalnız yeni değer kalır", () => {
    const m = buildExistingMap({
      units: [],
      specs: [
        { label: L10, md: md([{ id: "AC1", statement: "New loan due date is exactly 10 calendar days after the loan date" }]), units: [] },
        { label: L7, md: md([{ id: "AC1", statement: "New loan due date is exactly 7 calendar days after the loan date" }]), units: [] },
      ],
      edd: [],
      intent: "",
      foreign: false,
    });
    const st = m.kind === "ok" ? m.criteria.map((c) => c.statement) : [];
    expect(st.some((s) => s.includes(" 7 "))).toBe(true);
    expect(st.some((s) => s.includes(" 10 "))).toBe(false);
  });
  it("onaylı şartname kaldırma kaydı ölçüt anahtarlarına çevrilir; yazan ve okuyan aynı cümle", () => {
    const rec = { sig: "spec-removal:tests/e2e/bug-1.spec.ts", decision: "yes" as const, priorStatement: specRemovalPriorStatement("2026-12-17-01-54-15 AC1,AC4,AC5") };
    expect(specRemovalKeys(rec)).toEqual(["2026-12-17-01-54-15\u0000AC1", "2026-12-17-01-54-15\u0000AC4", "2026-12-17-01-54-15\u0000AC5"]);
    expect(specRemovalKeys({ ...rec, decision: "no" })).toEqual([]);
    expect(specRemovalKeys({ ...rec, sig: "old-test:tests/a.test.js" })).toEqual([]);
    expect(src("gate-autofix.ts")).toContain("priorStatement: specRemovalPriorStatement(what),");
    const p3 = src("phase-3.ts");
    expect(p3).toContain("for (const rec of await readBehaviorConsent(root).catch(() => [])) {");
    expect(p3).toContain("const writer = sortedLabels.filter((s) => s.label <= at).pop(); if (writer?.live) for (const k of specRemovalKeys(rec)) superseded.add(k);");
  });
});
