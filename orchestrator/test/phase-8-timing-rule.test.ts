// Prompt 231 (denemeler 248 ve 250; proje e-cuzdan-236): Faz 9 bulgusunun düzeltme turunda yazılan test "200 bin satırlık geçmişte
// yükleme 60 ms altında biter" diye duvar saatine iddia yazdı (`const MAX_TOPUP_MS = 60`). Tek başına geçti; sonraki istekte MyCL'in
// tam koşusu paralel çalışırken düştü ve Faz 8 üç kez düştü. Ajanın geçerli hamlesi yoktu (üretim kodu zaten tek toplama sorgusu,
// ayarla ayırmak ölçü gevşetmesi, eski testi değiştirmek bildirimsiz yasak) ve düşen testin adı MyCL'in hiçbir kaydında yoktu.
// Üç bağımsız değişiklik: (1) yeni testler süre eşiğine dayanmaz, (2) eski testteki süre eşiği için bildirim satırı kullanılabilir
// (kullanıcıya bugünkü gibi sorulur), (3) düz kırmızı tam koşuda düşen testin adı kayda, iletiye ve düşüş nedenine girer.

import { RULE_SUPPRESSION_BAN } from "../src/agent-language.js";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { codeText, oneLine } from "./helpers/source-text.js";
import { templatePath } from "../src/phase-registry.js";
import { substitute } from "../src/template-engine.js";
import { decideTddGate, NO_WALL_CLOCK_TEST_RULE, templateDevCommand, type TddGateInput } from "../src/phase-8.js";
import {
  OLD_TEST_FIX_NOTE,
  OLD_TEST_OBSOLETE_MARKER,
  OLD_TEST_MARKER_PLACEMENT,
  OLD_TEST_TIMING_CASE,
  oldTestRetryRules,
  parseOldTestObsoleteMarkers,
} from "../src/gate-autofix.js";
import { parseFailures, testFailureDigest, testNamesLine, withoutTestNamesLine } from "../src/regression-diff.js";

const p8Src = () => readFileSync(new URL("../src/phase-8.ts", import.meta.url), "utf-8");

describe("prompt 231 · 1. yeni testler süre eşiğine dayanmaz", () => {
  const raw = readFileSync(templatePath("phase-08-tdd.md"), "utf-8");

  it("şablonun katı kısıtlar listesi kuralı tek yer tutucudan taşır; doldurulan şablonda kural metni aynen", () => {
    expect(raw).toContain("product and the project's own files instead.\n- {{NO_WALL_CLOCK_TEST_RULE}}\n");
    expect(raw.split("{{NO_WALL_CLOCK_TEST_RULE}}").length - 1).toBe(1);
    const out = substitute(raw, {
      PROJECT_ROOT: "/p",
      SPEC_PATH: "devs/spec.md",
      DEV_COMMAND: templateDevCommand("node-npm", "npm run dev"),
      NO_WALL_CLOCK_TEST_RULE,
      // Prompt 233: yerel yazarın koşullu talimatı; yerel yazım kapalıyken boş (şablon bugünkü metin).
      LOCAL_WRITER_RULE: "",
      // Prompt 238: susturma yasağı tek kaynaktan.
      RULE_SUPPRESSION_BAN,
    });
    expect(out).toContain(`\n- ${NO_WALL_CLOCK_TEST_RULE}\n`);
    expect(out).not.toMatch(/\{\{\s*NO_WALL_CLOCK_TEST_RULE/);
  });

  it("kuralın anlamı: duvar saati ya da süre eşiği iddiası yok; yükten bağımsız ölçüler; koşucunun zaman aşımı kapsam dışı", () => {
    for (const s of [
      "Tests do NOT assert on elapsed wall-clock time or a time threshold",
      'finishes in under N ms',
      "such a test passes on its own and fails when the full suite runs in parallel or the machine is busy.",
      "Prove a performance property with a measure that does not depend on machine load:",
      "the number of rows read",
      "the number of queries or calls made",
      "the shape of the query",
      "how that number grows as the input grows.",
      "A test runner's timeout is not an assertion and is not covered by this rule.",
    ]) {
      expect(NO_WALL_CLOCK_TEST_RULE).toContain(s);
    }
  });

  it("Faz 8'in şablon doldurması ve hata düzeltme kipinin yeniden üretim adımı aynı sabiti kullanır", () => {
    const p8 = oneLine(codeText(p8Src()));
    expect(p8).toContain("), NO_WALL_CLOCK_TEST_RULE, });");
    expect(p8).toContain(
      "Repro yazmadan patch yapma.\\n` + ` ${NO_WALL_CLOCK_TEST_RULE}\\n` + `2. SONRA minimal patch uygula (plan'daki dosyalara DAR scope).\\n` +",
    );
    // Kapı düzeltmesi kipi test yazdırmaz; metni aynen.
    expect(p8).toContain("`- Bulguyu yeniden üretmek için test YAZMA (ör. lint/güvenlik/sadeleştirme bulgusu için anlamsız test).\\n` +");
  });
});

describe("prompt 231 · 2. eski testteki süre eşiği için bildirim satırı", () => {
  const rules = oldTestRetryRules([
    {
      kind: "old-test-expectation",
      file: "tests/store-topup-history-scan.test.js",
      reason: "tests/store-topup-history-scan.test.js: bu istekten önce var olan testin 10 yeri değişti ya da silindi",
    },
  ] as never);

  it("iki kullanım yeri aynı sabitten: düzeltme kipi notu sabitle biter, ek denemenin kuralları sabiti son satır olarak taşır", () => {
    // Prompt 287: işaret yeri kuralı süre sabitinin hemen ardından gelir (iki yerde de).
    expect(OLD_TEST_FIX_NOTE.endsWith(` ${OLD_TEST_TIMING_CASE} ${OLD_TEST_MARKER_PLACEMENT}`)).toBe(true);
    expect(rules.slice(-2)).toEqual([OLD_TEST_TIMING_CASE, OLD_TEST_MARKER_PLACEMENT]);
    const ga = codeText(readFileSync(new URL("../src/gate-autofix.ts", import.meta.url), "utf-8"));
    expect(ga.split("OLD_TEST_TIMING_CASE").length - 1).toBe(3); // tanım ve iki kullanım
    // Kapı düzeltmesinin ek denemesi kuralları `oldTestRetryRules`'tan alır (sabit oradan gelir).
    expect(ga).toContain("...(old.length > 0 ? oldTestRetryRules(old) : []),");
  });

  it("birinci izin durumu ve ek denemenin öteki satırları söz olarak aynen", () => {
    expect(OLD_TEST_FIX_NOTE).toContain(
      "ONLY if this fix genuinely invalidates an old expectation (the old test asserted the buggy behavior), you may update it, and " +
        `you MUST then print one line per such file: ${OLD_TEST_OBSOLETE_MARKER} <file> :: <old expectation> :: <new behavior> — MyCL then asks the user.`,
    );
    expect(rules).toContain("The old test's expectation is assumed CORRECT. Fix the PRODUCTION code so the old expectation holds — or, if the reported");
    expect(rules).toContain("ONLY if you conclude the old expectation is genuinely invalidated by the change THIS request intends, you may update it,");
    expect(rules).toContain(`and you MUST then print one line per such file: ${OLD_TEST_OBSOLETE_MARKER} <file> :: <old expectation> :: <new behavior>`);
    expect(rules).toContain("MyCL will then ask the user whether the existing behavior may change. Without that line the edit is rejected again.");
  });

  it("ikinci durum yalnız süre eşiği yüzünden yük altında düşen eski test için; bildirim satırı zorunlu; yasaklar sayılı", () => {
    expect(OLD_TEST_TIMING_CASE).toContain(
      "if an old test fails ONLY because it asserts a wall-clock time threshold (it passes when run on its own and fails when the " +
        "full suite runs in parallel or the machine is busy)",
    );
    expect(OLD_TEST_TIMING_CASE).toContain("proves the SAME property with a measure that does not depend on machine load");
    expect(OLD_TEST_TIMING_CASE).toContain(
      `you MUST then print one line per such file: ${OLD_TEST_OBSOLETE_MARKER} <file> :: <old expectation> :: <new behavior> — MyCL then asks the user.`,
    );
    for (const p of ["raise the threshold", "add retries", "skip the test", "exclude it", "move it to another run configuration"]) {
      expect(OLD_TEST_TIMING_CASE).toContain(p);
    }
  });

  it("ajanın bildirim satırı bugünkü ayrıştırıcıyla okunur; kapı kodu aynı (bildirimsiz ret, bildirimle soru, sorma kipinde soru yok)", () => {
    const line =
      `${OLD_TEST_OBSOLETE_MARKER} tests/store-topup-history-scan.test.js :: topup finishes under 60 ms on 200k rows :: ` +
      "topup reads the daily total with one aggregate query";
    expect(parseOldTestObsoleteMarkers(line)).toEqual([
      {
        file: "tests/store-topup-history-scan.test.js",
        oldExpectation: "topup finishes under 60 ms on 200k rows",
        newBehavior: "topup reads the daily total with one aggregate query",
      },
    ]);
    const p8 = codeText(p8Src());
    expect(p8).toContain("if (this.isFixMode) fixModeNote += OLD_TEST_FIX_NOTE;");
    expect(p8).toContain('if (oldViolations.length > 0 && oldViolations.every((v) => v.kind === "old-test-expectation" && reports.has(v.file))) {');
    expect(p8).toContain('? "phase-8-ac-test-refused" : "phase-8-old-test-refused",');
  });
});

describe("prompt 231 · 3. düz kırmızı tam koşuda düşen testin adı", () => {
  // Deneme 250'nin biçimi: geçen bir testin stderr çıktısı başta (bugünkü kayıt bunun ilk 120 karakteriydi), düşen test sonda.
  const VITEST_OUT = [
    "stderr | tests/unit/client-error-report.test.js > arayüz hata günlüğü (AC9) > AC9 başarısız (4xx) fetch yanıtı /api/log-error",
    "Error: request failed",
    "",
    " ❯ tests/store-topup-history-scan.test.js (1 test | 1 failed) 412ms",
    "   × topup history scan > reads only today's total on a long history 401ms",
    "",
    "⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯",
    "",
    " FAIL  tests/store-topup-history-scan.test.js > topup history scan > reads only today's total on a long history",
    "AssertionError: expected 74 to be less than 60",
    "",
    " Test Files  1 failed | 41 passed (42)",
  ].join("\n");
  const RED_REASON = "final tam-suite KIRMIZI — MyCL'in kendi son test koşusu geçmedi";
  const base: TddGateInput = {
    isFixMode: false,
    acIds: [],
    acCov: { tagged: false, covered: [], uncovered: [] },
    greens: 3,
    minGreens: 3,
    reds: 1,
    lastEvent: "tdd-red",
    finalSuiteRun: true,
    techDebtCount: 0,
    techDebtPaths: [],
    techDebtFindings: [],
    reproOk: true,
  };

  it("var olan ayrıştırıcı düşen testi bulur (vitest iki biçimde yazar); geçen testin stderr satırı ad sayılmaz", () => {
    expect([...parseFailures(VITEST_OUT)]).toEqual([
      "topup history scan > reads only today's total on a long history",
      "tests/store-topup-history-scan.test.js > topup history scan > reads only today's total on a long history",
    ]);
  });

  it("kapı kararı: kimlik verilirse KIRMIZI nedeni ad satırını kendi satırında taşır; ortam ve hesap taraması o satırı görmez", () => {
    const ids = [...parseFailures(VITEST_OUT)];
    const line = testNamesLine(ids);
    expect(line).toBe(
      "Kırık testler (2): topup history scan > reads only today's total on a long history | " +
        "tests/store-topup-history-scan.test.js > topup history scan > reads only today's total on a long history",
    );
    const d = decideTddGate({ ...base, finalSuiteFailures: ids });
    expect(d.pass).toBe(false);
    expect(d.reasons).toEqual([`${RED_REASON}\n${line}`]);
    // Controller'ın düşüş nedeni (`gate fail: …`) hata analizine gider; ortam/hesap imzası taraması ad satırını atar.
    expect(withoutTestNamesLine(`gate fail: ${d.reasons.join("; ")}`)).toBe(`gate fail: ${RED_REASON}`);
  });

  it("kimlik yoksa ya da boşsa neden bugünkü metin; koşu yapılamadıysa (kırmızı değil) ad satırı yok", () => {
    expect(decideTddGate(base).reasons).toEqual([RED_REASON]);
    expect(decideTddGate({ ...base, finalSuiteFailures: [] }).reasons).toEqual([RED_REASON]);
    expect(decideTddGate({ ...base, lastEvent: null, finalSuiteRun: false, finalSuiteFailures: ["x"] }).reasons).toEqual([
      "final tam-suite doğrulaması yapılamadı (yeşil sonuç yok)",
    ]);
  });

  it("ad satırı çok testte ilk 12 adı gösterir, gerisi sayıyla; `testFailureDigest` aynı satırla başlar (çıkarılan yardımcı)", () => {
    const many = Array.from({ length: 14 }, (_, i) => `suite > t${i + 1}`);
    expect(testNamesLine(many)).toBe(`Kırık testler (14): ${many.slice(0, 12).join(" | ")} (+2 daha)`);
    const out = many.map((n) => `   × ${n} 3ms`).join("\n");
    expect(testFailureDigest(out, "").startsWith(`${testNamesLine(many)}\n\n`)).toBe(true);
  });

  it("tam koşu: düz kırmızıda kayıt ve ileti aynı ad satırını taşır, kapı kararına gider; regresyon dalı ve boş ayrıştırma aynen", () => {
    const p8 = oneLine(codeText(p8Src()));
    expect(p8).toContain(
      "this.anchorFailedTests = pass ? [] : this.baseline ? [...anchorNewRegressions] : [...parseFailures(`${res.stdout}\\n${res.stderr}`)]; " +
        "if (this.anchorFailedTests.length > 0 && !this.baseline) { const namesLine = testNamesLine(this.anchorFailedTests); " +
        "detailTail = `FAIL — ${namesLine}`; verdictMsg = `${verdictMsg}\\n${namesLine}`; }",
    );
    // Koşunun başında sıfırlanır: erken dönüşte (test komutu yok, koşucu yok, ortam hatası) önceki koşunun adları kalmaz.
    expect(p8).toContain(
      "private async runIntegrityAnchor(): Promise<void> { this.anchorFailedTests = []; if (this.cliMode) await Promise.allSettled(this.testResultWrites);",
    );
    // Ad satırı regresyon kararından SONRA ve kayıttan ÖNCE hesaplanır; regresyon dalı ile bugünkü metinler aynen.
    expect(p8.indexOf("this.anchorFailedTests = pass ? [] : this.baseline")).toBeGreaterThan(p8.indexOf("if (!pass && this.baseline) {"));
    expect(p8.indexOf("this.anchorFailedTests = pass ? [] : this.baseline")).toBeLessThan(
      p8.indexOf("detail: `final suite (MyCL anchor, ${source}): ${detailTail}`,"),
    );
    expect(p8).toContain('let detailTail = pass ? "pass" : `FAIL — ${(res.stderr || res.stdout).slice(0, 120)}`;');
    expect(p8).toContain(': "🔴 Faz 8 final tam-suite (MyCL doğrulaması): BAŞARISIZ — gate fail (regresyon / sessiz teknik borç önlendi).";');
    expect(p8).toContain("detailTail = `REGRESYON: ${reg.regressed.slice(0, 5).join(\" | \").slice(0, 200)}`;");
    expect(p8).toContain('emitChatMessage("system", verdictMsg);');
    expect(p8).toContain("finalSuiteFailures: this.anchorFailedTests, });");
    expect(p8).toContain("this.lastFailReason = `gate fail: ${reasons.join(\"; \")}`;");
  });
});
