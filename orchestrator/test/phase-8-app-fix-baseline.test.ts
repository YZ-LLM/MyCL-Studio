// Prompt 115 (koşu 87): Faz 8 ana geçişinde uygulama bütünlüğü düzeltmesinden sonraki takım denetimi, düşman testinin
// bıraktığı (düzeltmeden ÖNCE de kırık) testleri düzeltmeye yüklüyordu: `this.baseline` yalnız düzeltme kipinde kurulur,
// ana geçişte mutlak kırmızı "düzeltme testleri bozdu" sayıldı ve faz düştü (~20 dk hata analizi + Faz 8 yeniden).

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { appFixSuiteVerdict, postAdversarialFailures } from "../src/phase-8.js";
import { parseFailures, testNamesLine } from "../src/regression-diff.js";

const ADV = "tests/integration/test_shipment_adversarial.py";
const three = [`FAILED ${ADV}::test_negative_weight`, `FAILED ${ADV}::test_empty_address`, `FAILED ${ADV}::test_huge_payload`];
const out = (lines: string[]) => `${lines.join("\n")}\n=== ${lines.length} failed, 8 passed in 1.2s ===`;
const src = readFileSync(new URL("../src/phase-8.ts", import.meta.url), "utf-8");

describe("düzeltmeden sonraki takım denetimi — düşman testinin kırıkları temel", () => {
  it("(a) koşu 87: düşman testinden sonra 3 kırık, düzeltmeden sonra aynı 3 kırık → ok", () => {
    const base = postAdversarialFailures(1, out(three));
    expect(base?.size).toBe(3);
    expect(appFixSuiteVerdict({ code: 1, stdout: out(three), stderr: "" }, base)).toEqual({ ok: true });
  });
  it("(b) aynı 3 kırığa 1 yeni kırık → 'new failing tests' ile düşer, yalnız yeni testi adlandırır", () => {
    const base = postAdversarialFailures(1, out(three));
    const v = appFixSuiteVerdict({ code: 1, stdout: out([...three, "FAILED tests/test_api.py::test_create_shipment"]), stderr: "" }, base);
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(v.reason).toBe("new failing tests: tests/test_api.py::test_create_shipment");
  });
  it("(c) düşman testi koşmadı (temel yok), düzeltmeden sonra kırık var → bugünkü gibi mutlak kırmızı", () => {
    const v = appFixSuiteVerdict({ code: 1, stdout: out(three), stderr: "boom" }, null);
    // Prompt 283: okunabilen düşen testler adlandırılır, ardından bugünkü çıktı sonu.
    expect(v).toEqual({ ok: false, reason: `${testNamesLine([...parseFailures(out(three))])}\nboom` });
  });
});

describe("davranış regresyonu (kural 14)", () => {
  it("düşman testi takımı yeşil bıraktıysa temel boş (null) → her kırık bugünkü gibi mutlak kırmızı", () => {
    expect(postAdversarialFailures(0, "=== 11 passed ===")).toBeNull();
    expect(appFixSuiteVerdict({ code: 1, stdout: out(three), stderr: "" }, postAdversarialFailures(0, ""))).toEqual({
      ok: false,
      reason: `${testNamesLine([...parseFailures(out(three))])}\n${out(three).slice(-300)}`,
    });
  });
  it("takım kırmızı ama ayrıştırıcı kırık okuyamadı → temel null; düzeltme sonrası okunamayan kırmızı mutlak sayılır", () => {
    expect(postAdversarialFailures(2, "Traceback: ImportError")).toBeNull();
    const base = postAdversarialFailures(1, out(three));
    expect(appFixSuiteVerdict({ code: 2, stdout: "", stderr: "Traceback: ImportError" }, base)).toEqual({
      ok: false,
      reason: "Traceback: ImportError",
    });
  });
  it("yeşil takım her zaman ok", () => {
    expect(appFixSuiteVerdict({ code: 0, stdout: "", stderr: "" }, null)).toEqual({ ok: true });
  });
  it("düzeltme kipinde çapanın temeli önce gelir; düşman testi temeli yalnız ana geçişte kurulur", () => {
    expect(src).toContain("return appFixSuiteVerdict(res, this.baseline?.failures ?? this.postAdversarialFailures);");
    expect(src).toContain("this.postAdversarialFailures = postAdversarialFailures(res.code, `${res.stdout}\\n${res.stderr}`);");
    // Düşman testi düzeltme geçişinde koşmaz (temel orada hiç kurulmaz) ve bulgusu bugünkü gibi Faz 9'a gider.
    expect(src).toContain('await this.recordProbeTrace("adversarial-test-not-run", "duzeltme gecisi (yalniz ana Faz 8 gecisinde kosar)");');
    expect(src).toContain('event: "adversarial-test-fail",');
  });
});
