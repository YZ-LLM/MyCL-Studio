// Prompt 267 (deneme 280): Faz 8 düzeltme kipinin test temeli istek çapasından geçer. Aynı istekte bozulan iki test, düzeltme
// öncesi koşuda kırık olduğu için "önceden kırık" sayılıyordu; Faz 8 altı kez "no-regression (pre-existing 2 fail)" yazdı. Kural
// tek kaynakta (`regression-guard.ts` `withRequestAnchor`, `anchorFor`); Faz 8 ikinci bir uygulama yazmaz.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ANCHOR_UNREADABLE_LINE,
  baselineFixedTests,
  baselineRedSet,
  fixBaselineLine,
  fixRegressionLine,
} from "../src/phase-8.js";
import { withRequestAnchor } from "../src/regression-guard.js";
import { baselineFromRun, computeRegression, type RegressionBaseline } from "../src/regression-diff.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const A = "notes > AC4 edits a note";
const B = "notes > AC4 rejects empty title";
const OLD = "legacy > unrelated broken test";

/** Faz 8 kapısının kararı (phase-8.ts düzeltme kipi): temel kırmızı ve çıktı ayrıştırılmışsa yalnız yeni kırılma düşürür. */
const gateGreen = (base: RegressionBaseline, after: string[]): boolean => computeRegression(base.failures, new Set(after)).regressed.length === 0;
const raw = (failing: string[]): RegressionBaseline => ({ failures: new Set(failing), green: failing.length === 0 });

describe("Faz 8 düzeltme temeli istek çapasından geçer", () => {
  it("düzeltme öncesi iki test kırık, çapada ikisi de geçiyor, düzeltmeden sonra hâlâ kırık → hüküm yeşil DEĞİL", () => {
    const base = withRequestAnchor(raw([A, B]), new Set());
    expect([...base.failures]).toEqual([]);
    expect(base.brokenInRequest).toEqual([A, B]);
    expect(gateGreen(base, [A, B])).toBe(false);
  });
  it("aynı kurulumda testler çapada da kırıksa → bugünkü gibi yeşil (önceden var olan)", () => {
    const base = withRequestAnchor(raw([A, B]), new Set([A, B]));
    expect(base.brokenInRequest).toBeUndefined();
    expect(gateGreen(base, [A, B])).toBe(true);
  });
  it("çapa okunamıyor ya da yok (ilk istek) → temel aynen, bugünkü gibi yeşil", () => {
    const base = withRequestAnchor(raw([A, B]), null);
    expect([...base.failures]).toEqual([A, B]);
    expect(gateGreen(base, [A, B])).toBe(true);
  });
  it("yabancı projede istekten önce de kırık alakasız test düzeltmeyi düşürmez; bu istekte bozulan düşürür", () => {
    const base = withRequestAnchor(raw([OLD, A]), new Set([OLD]));
    expect([...base.failures]).toEqual([OLD]);
    expect(gateGreen(base, [OLD])).toBe(true);
    expect(gateGreen(base, [OLD, A])).toBe(false);
  });
  it("temel yeşilse ve ayrıştırılamayan kırmızıda davranış aynı", () => {
    const green = raw([]);
    expect(withRequestAnchor(green, new Set([A]))).toBe(green);
    expect(baselineFromRun(1, "no parsable failures here")).toBeNull();
  });
});

describe("mesajlar doğruyu söyler", () => {
  it("temel satırı çapadan sonraki sayıyı ve bu istekte bozulanların sayısını ayrıca söyler", () => {
    const line = fixBaselineLine(withRequestAnchor(raw([OLD, A, B]), new Set([OLD])));
    expect(line).toContain("📋 Test temeli: 1 test düzeltmeden ÖNCE de KIRIK");
    expect(line).toContain("2 kırık test bu istekte daha önce kırıldı");
    expect(fixBaselineLine(raw([OLD]))).toBe(
      "📋 Test temeli: 1 test düzeltmeden ÖNCE de KIRIK (düzeltme dışı). Düzeltme sonrası yalnız YENİ kırılma gate'i düşürür.",
    );
    expect(fixBaselineLine(raw([]))).toBe("📋 Test temeli YEŞİL — fix sonrası HERHANGİ bir kırmızı regresyon sayılır.");
  });
  it("kapı düşünce bu istekte bozulan testler adlarıyla, \"önce geçen\" denmeden söylenir", () => {
    const line = fixRegressionLine([A, B], 1, [A, B]);
    expect(line).toContain(`bu istekte daha önce bozulan 2 test düzeltmeden sonra da DÜŞÜYOR`);
    expect(line).toContain(`${A} | ${B}`);
    expect(line).not.toContain("önce GEÇEN");
    // çapa yoksa metin bugünkü gibi
    expect(fixRegressionLine(["x"], 0, [])).toBe(
      "🔴 Faz 8: fix REGRESYON yaptı — önce GEÇEN şu test(ler) şimdi DÜŞÜYOR: x. (Önceden var olan 0 fail ayrı — onlar düzeltme dışı.)",
    );
  });
  it("çapa okunamazsa görünür satır", () => {
    expect(ANCHOR_UNREADABLE_LINE).toContain("çapa) okunamadı — test temeli düzeltme öncesi koşuya göre alındı");
  });
});

describe("\"geçiş başında kırık mıydı\" soruları bütün kümeye bakar", () => {
  it("bu istekte bozulup bu geçişte düzelen test \"temelde kırık olup yeşile döndü\" sayılır", () => {
    const base = withRequestAnchor(raw([OLD, A]), new Set([OLD]));
    expect([...baselineRedSet(base)].sort()).toEqual([A, OLD].sort());
    expect(baselineFixedTests(baselineRedSet(base), 0, "")).toEqual([OLD, A]);
  });
});

describe("Faz 8 kablolaması: tek kaynak", () => {
  const p8raw = readFileSync(new URL("../src/phase-8.ts", import.meta.url), "utf-8");
  const p8 = oneLine(codeText(p8raw.slice(p8raw.indexOf("const baseCmd = await resolveMechanicalCmd"), p8raw.indexOf("// Prompt 189 A2: dağıtıcı aday verdiyse"))));
  it("temel çapadan geçer; okuma hatası görünür", () => {
    expect(p8).toContain(
      "const base = raw && !raw.green ? withRequestAnchor(raw, await anchorFor(this.state, baseCmd, () => emitChatMessage(\"system\", ANCHOR_UNREADABLE_LINE))) : raw;",
    );
    expect(p8).toContain('emitChatMessage("system", fixBaselineLine(base));');
  });
  it("Faz 8 çapa kuralını kendisi uygulamaz (ikinci uygulama yok)", () => {
    expect(p8raw).not.toContain("requestSuiteAnchor(");
    expect(p8raw).toContain('import { anchorFor, withRequestAnchor } from "./regression-guard.js";');
    const guard = readFileSync(new URL("../src/regression-guard.ts", import.meta.url), "utf-8");
    expect(guard).toContain("export async function anchorFor(state: State, cmd: string, onUnreadable?: (error: string) => void)");
  });
});

describe("aynı gerileme imzası: bu istekte bozulanlar merdiveni kesmez", () => {
  const src = readFileSync(new URL("../src/phase-8.ts", import.meta.url), "utf-8");
  const p8 = oneLine(codeText(src.slice(src.indexOf("// YZLLM 2026-06-12 (#2): AYNI regresyon"), src.indexOf("_lastRegressionSig.set(key, sig);"))));
  it("imza bu istekte bozulanları dışarıda bırakır; boş imza tekrar sayılmaz", () => {
    expect(p8).toContain(
      'const earlier = this.baseline.brokenInRequest ?? []; const sig = reg.regressed.filter((t) => !earlier.includes(t)).sort().join("\\n");',
    );
    expect(p8).toContain('if (sig !== "" && _lastRegressionSig.get(key) === sig) {');
  });
});
