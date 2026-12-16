// Prompt 189 A2 (deneme 162): kaynağı düşman testi olan bulgunun geçişi, önceki bir düzeltme geçişinin onu zaten giderdiği MyCL'in
// kendi ölçümüyle kanıtlanıyorsa ajan koşmadan kapanır. Karar saf işlevde; dört koşulun her biri tek tek tutmayınca geçiş koşar,
// küme boş ya da bilinmiyorsa geçiş koşar. Kayıt Faz 8 ana geçişinde yazılır, Faz 9 dağıtımı okur.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  ADVERSARIAL_RED_TESTS_EVENT,
  adversarialProjectFiles,
  adversarialRedTestsDetail,
  adversarialRedTestsSince,
  evidenceClosureDecision,
  parseAdversarialRedTests,
  type AdversarialRedTests,
} from "../src/phase-8.js";
import { ADVERSARIAL_TEST_AXIS, adversarialDebateFindings } from "../src/phase-9.js";
import { codeText } from "./helpers/source-text.js";

const CMD = "npm test";
const FAILS = ["tests/HomePage.test.jsx > AC2 inci", "tests/HomePage.test.jsx > AC2 NFD"];
const FILES = ["tests/HomePage.adversarial.test.jsx"];
const RED: AdversarialRedTests = { cmd: CMD, failures: FAILS, files: FILES };
/** Dört koşulun dördü de tutuyor; her test yalnız bir girdiyi bozar. */
const OK = {
  red: RED,
  baseline: { failures: new Set<string>(["tests/legacy.test.js > önceden kırık"]) },
  baselineCmd: CMD,
  earlierPassFixedCount: 2,
  present: new Set<string>(FILES),
};

describe("kanıtla kapanış kararı (prompt 189 A2, SAF)", () => {
  it("dört koşul da tutunca geçiş kapanır", () => {
    expect(evidenceClosureDecision(OK)).toEqual({ close: true });
  });

  it("1: düşman testi sonrası kırık kümesi bilinmiyorsa ya da boşsa geçiş koşar", () => {
    expect(evidenceClosureDecision({ ...OK, red: null })).toEqual({ close: false, reason: "red_set_unknown" });
    expect(evidenceClosureDecision({ ...OK, red: { ...RED, failures: null } })).toEqual({ close: false, reason: "red_set_unknown" });
    expect(evidenceClosureDecision({ ...OK, red: { ...RED, failures: [] } })).toEqual({ close: false, reason: "red_set_empty" });
  });

  it("2: geçiş öncesi temelde testlerden biri kırıksa, temel yoksa ya da başka komutla alındıysa geçiş koşar", () => {
    expect(evidenceClosureDecision({ ...OK, baseline: { failures: new Set([FAILS[1]!]) } })).toEqual({
      close: false,
      reason: "still_red_in_baseline",
    });
    expect(evidenceClosureDecision({ ...OK, baseline: null })).toEqual({ close: false, reason: "no_baseline" });
    expect(evidenceClosureDecision({ ...OK, baselineCmd: null })).toEqual({ close: false, reason: "no_baseline" });
    expect(evidenceClosureDecision({ ...OK, baselineCmd: "npx vitest run" })).toEqual({ close: false, reason: "baseline_cmd_differs" });
  });

  it("3: bu dağıtımda temelde kırık olup yeşile dönen test yoksa (önceki geçiş yoksa da) geçiş koşar", () => {
    expect(evidenceClosureDecision({ ...OK, earlierPassFixedCount: 0 })).toEqual({ close: false, reason: "no_earlier_fix" });
  });

  it("4: düşman testi ajanının dosyaları bilinmiyorsa ya da biri diskte yoksa geçiş koşar", () => {
    expect(evidenceClosureDecision({ ...OK, red: { ...RED, files: [] }, present: new Set<string>() })).toEqual({
      close: false,
      reason: "files_unknown",
    });
    expect(evidenceClosureDecision({ ...OK, present: new Set<string>() })).toEqual({ close: false, reason: "files_missing" });
    const two = { ...RED, files: ["tests/a.test.js", "tests/b.test.js"] };
    expect(evidenceClosureDecision({ ...OK, red: two, present: new Set(["tests/a.test.js"]) })).toEqual({
      close: false,
      reason: "files_missing",
    });
  });
});

describe("yinelemenin düşman testi kaydı (prompt 189 A2, SAF)", () => {
  const ev = (ts: number, r: AdversarialRedTests | string) => ({
    phase: 8,
    event: ADVERSARIAL_RED_TESTS_EVENT,
    ts,
    detail: typeof r === "string" ? r : adversarialRedTestsDetail(r),
  });

  it("ayrıntı gidiş dönüşte aynı; biçim tutmazsa null", () => {
    expect(parseAdversarialRedTests(adversarialRedTestsDetail(RED))).toEqual(RED);
    expect(parseAdversarialRedTests(adversarialRedTestsDetail({ ...RED, failures: null }))).toEqual({ ...RED, failures: null });
    expect(parseAdversarialRedTests("bozuk")).toBeNull();
    expect(parseAdversarialRedTests("null")).toBeNull();
    expect(parseAdversarialRedTests(JSON.stringify({ cmd: 1, failures: [], files: [] }))).toBeNull();
    expect(parseAdversarialRedTests(JSON.stringify({ cmd: CMD, failures: [1], files: [] }))).toBeNull();
    expect(parseAdversarialRedTests(JSON.stringify({ cmd: CMD, failures: [] }))).toBeNull();
  });

  it("uzun liste kesilmez: küme bilinmiyor yazılır (kesilmiş liste kanıt sayılmaz)", () => {
    const many = {
      cmd: CMD,
      failures: Array.from({ length: 200 }, (_, i) => `tests/x.test.js > uzun bir test adı ${i}`),
      files: ["tests/x.test.js"],
    };
    expect(parseAdversarialRedTests(adversarialRedTestsDetail(many))).toEqual({ cmd: CMD, failures: null, files: [] });
  });

  it("yalnız bu yinelemenin Faz 8 kaydı sayılır; kayıt yoksa null", () => {
    expect(adversarialRedTestsSince([ev(5, RED)], 10)).toBeNull();
    expect(adversarialRedTestsSince([ev(15, RED)], 10)).toEqual(RED);
    expect(adversarialRedTestsSince([{ ...ev(15, RED), phase: 9 }], 10)).toBeNull();
    expect(adversarialRedTestsSince([{ ...ev(15, RED), event: "adversarial-test-fail" }], 10)).toBeNull();
  });

  it("birden çok koşu birleşir; biri bilinmiyorsa, okunamıyorsa ya da komutlar farklıysa küme bilinmiyor", () => {
    const other: AdversarialRedTests = { cmd: CMD, failures: ["tests/y.test.js > b"], files: ["tests/y.test.js"] };
    expect(adversarialRedTestsSince([ev(11, RED), ev(12, other)], 10)).toEqual({
      cmd: CMD,
      failures: [...FAILS, "tests/y.test.js > b"],
      files: [...FILES, "tests/y.test.js"],
    });
    expect(adversarialRedTestsSince([ev(11, RED), ev(12, { ...other, failures: null })], 10)?.failures).toBeNull();
    expect(adversarialRedTestsSince([ev(11, RED), ev(12, "bozuk")], 10)?.failures).toBeNull();
    expect(adversarialRedTestsSince([ev(11, RED), ev(12, { ...other, cmd: "pytest" })], 10)?.failures).toBeNull();
    expect(adversarialRedTestsSince([ev(12, "bozuk")], 10)).toEqual({ cmd: "", failures: null, files: [] });
  });

  it("dosya yolları: proje içi, köke göreli, tekil, sıralı; proje dışı atlanır, ad deseniyle süzülmez (kural 1)", () => {
    expect(
      adversarialProjectFiles(
        ["/p/tests/b.test.js", "/p/tests/a.test.js", "tests/b.test.js", "/tmp/x.mjs", "/p/../q/z.js", "", "/p/src/Helper.Tests.cs"],
        "/p",
      ),
    ).toEqual(["src/Helper.Tests.cs", "tests/a.test.js", "tests/b.test.js"]);
  });

  it("yeni olay adları hükmü etkilemez (-fail/-skipped ile bitmez, ASCII)", () => {
    for (const name of [ADVERSARIAL_RED_TESTS_EVENT, "risk-fix-closed-by-evidence"]) {
      expect(name.endsWith("-fail") || name.endsWith("-skipped")).toBe(false);
      expect(/^[\x20-\x7e]+$/.test(name)).toBe(true);
    }
  });
});

describe("düşman testi bulgusunun ekseni karara taşınır (prompt 189 A2)", () => {
  it("çürütücüye giden bulgu sabit eksenle gelir, karar eşlemesi ekseni taşır", () => {
    expect(ADVERSARIAL_TEST_AXIS).toBe("adversarial-test");
    expect(adversarialDebateFindings([{ phase: 8, event: "adversarial-test-fail", ts: 1, detail: "AC2 kırıldı." }], 0)[0]?.axis).toBe(
      ADVERSARIAL_TEST_AXIS,
    );
    const p9 = codeText(readFileSync(new URL("../src/phase-9.ts", import.meta.url), "utf-8"));
    expect(p9).toContain("axis?: string; }");
    expect(p9).toContain("fix_phase: f.fix_phase, axis: f.axis, }));");
  });
});

describe("kablolama: kanıtla kapanış (prompt 189 A2)", () => {
  const p8 = codeText(readFileSync(new URL("../src/phase-8.ts", import.meta.url), "utf-8"));
  const idx = codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8"));
  const fn = idx.slice(idx.indexOf("async function dispatchRiskFixes("), idx.indexOf("async function advanceToNextPhaseInner("));
  const adv = codeText(readFileSync(new URL("../src/adversarial-test.ts", import.meta.url), "utf-8"));

  it("düşman testi ajanının Write/Edit yolları toplanır (çıktı ayrıştırılmaz)", () => {
    expect(adv).toContain(
      'if (tu.name === "Write" || tu.name === "Edit") { const f = (tu.input as { file_path?: unknown } | undefined)?.file_path; ' +
        'if (typeof f === "string") writtenFiles.push(f); }',
    );
    expect(adv).toContain('return { ran: true, broke: true, failures: v.failures, note: "AC ihlali bulundu", bashCommands, writtenFiles, ...t };');
    expect(adv).toContain('return { ran: true, broke: false, note: "dayandı", bashCommands, writtenFiles, ...t };');
  });

  it("Faz 8 ana geçişi: düşman testinden sonraki takım koşusunun kırıkları kayda yazılır (koşamadıysa bilinmiyor)", () => {
    expect(p8).toContain("await this.recordAdversarialRedTests(suiteCmd, null, adv, filesBefore); return; }");
    expect(p8).toContain(
      "await this.recordAdversarialRedTests( suiteCmd, res.code === 0 ? [] : this.postAdversarialFailures ? [...this.postAdversarialFailures] : null, adv, filesBefore, );",
    );
    expect(p8).toContain("const files = adversarialProjectFiles(adv.writtenFiles ?? [], root).filter((f) => existsSync(join(root, f)));");
    expect(p8).toContain("event: ADVERSARIAL_RED_TESTS_EVENT,");
  });

  it("Faz 8 düzeltme geçişi: karar temelden sonra, ajandan önce; kapanınca başarı yolunun temizliği, tamamlanma olayı yok", () => {
    expect(p8).toContain("this.baseline = base; this.baselineCmd = baseCmd;");
    expect(p8).toContain(
      'if (this.isFixMode && this.evidenceClosure && !this.userAborted && (await this.closeByEvidenceIfProven())) return "complete"; ' +
        "this.fixPassStartTs = Date.now(); if (!(await this.runPlannedDeletions(toolCtx))) return \"fail\"; if (slicing) {",
    );
    // Prompt 246: düzeltme kipinde dilim yolu yok (`slicing` null) → bugünkü tek oturum dalı.
    expect(p8).toContain("const slicing = this.isFixMode ? null : await this.sliceDecision(local !== null);");
    expect(p8).toContain('} else { const outcome = await this.base.run(); if (!(await this.settleCodegen(outcome))) return "fail"; }');
    expect(p8.indexOf("this.baselineCmd = baseCmd;")).toBeLessThan(p8.indexOf("(await this.closeByEvidenceIfProven())"));
    const close = p8.slice(p8.indexOf("private async closeByEvidenceIfProven("), p8.indexOf("async runDeferredTestStrengthening("));
    expect(close).toContain("const d = evidenceClosureDecision({");
    expect(close).toContain("this.closedByEvidence = true; disarmRollback(); clearRegressionSig(root, this.state.iteration_count ?? 1); return true;");
    expect(close).not.toContain("phase-8-complete");
    expect(close).not.toContain("this.base.run(");
    expect(p8).toContain("get baselineFixedCount(): number { return this.baselineFixedTests.length; }");
  });

  it("Faz 9 dağıtımı: aday yalnız bütün bulguları düşman testi kaynaklı kod geçişine, koşudan önce verilir", () => {
    expect(fn).toContain("const adversarialIdx = new Set(fixes.flatMap((f, i) => (f.axis === ADVERSARIAL_TEST_AXIS ? [i] : [])));");
    expect(fn).toContain("const p8c = p8 as Phase8Controller | null; if (p8c && items.every((it) => adversarialIdx.has(it.index))) {");
    expect(fn).toContain(
      "p8c.setEvidenceClosureCandidate({ red: adversarialRedTestsSince(events, state.iteration_started_at ?? 0), earlierPassFixedCount, });",
    );
    expect(fn.indexOf("p8c.setEvidenceClosureCandidate(")).toBeLessThan(
      fn.indexOf("const r = await runController(ctrl, () => ctrl.run(), `Risk düzeltiliyor — ${phaseName}`);"),
    );
  });

  it("Faz 9 dağıtımı: kapanış iletisi, kaydı ve düzeltilmiş sayımı; kapılarını geçen geçişin kanıtı biriktirilir", () => {
    expect(fn).toContain(
      'if (p8c?.closedByEvidence) { closed = true; closedCount += items.length; if ("strengthen" in fixPass && fixPass.strengthen === "final") finalStrengthenOwed = true; ' +
        'emitChatMessage("system", `✅ Risk ${counter} önceki düzeltme geçişinde giderildi (bağımsız düşman testi artık geçiyor).`);',
    );
    expect(fn).toContain('event: "risk-fix-closed-by-evidence",');
    expect(fn).toContain("} else { if (p8c) earlierPassFixedCount += p8c.baselineFixedCount; emitChatMessage(");
    // Kapanan yoksa özet iletisi bugünküyle aynı.
    expect(fn).toContain(
      "`🔧 Faz 9 risk düzeltmeleri tamamlandı (${fixes.length} risk işlendi` + (closedCount > 0 ? `; ${closedCount} risk önceki geçişte " +
        "giderildiği kanıtlandığı için yeniden düzeltilmedi` : \"\") + `). Kalite kapıları (Faz 10+) değişiklikleri doğrulayacak.`,",
    );
  });

  it("ertelenen son güçlendirme turu tam bir kez: son kod geçişi kanıtla kapandıysa var olan tek başına geçiş koşar", () => {
    expect(fn).toContain(
      'const now = probeStrengthenFor(state); if (strengthenRan || now.done || (!now.pending && !finalStrengthenOwed)) break; pass = { kind: "strengthen", target: 8 };',
    );
    expect(fn).toContain('if (pass.kind === "strengthen") { strengthenRan = true;');
  });
});
