// Prompt 179: gerçek uygulama doğrulaması — doğrulama testine tek onarım yerine en son koşunun çıktısıyla en çok üç onarım turu.
// Deneme 152: tek tur ilk hatayı düzeltti, onarımdan sonraki koşu başka bir test yazım hatasıyla düştü ve iş Faz 1'den yeniden koştu.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { codeText, oneLine } from "./helpers/source-text.js";
import { computeVerdict } from "../src/harness-verdict.js";
import {
  repairExpectationLoss,
  repairRoundNote,
  repairRoundsDetail,
  runRepairRounds,
  VERIFY_REPAIR_MAX_ROUNDS,
  VERIFY_REPAIR_ROUNDS_EVENT,
  type VerifyTestRun,
} from "../src/verify-feature.js";

const vf = oneLine(codeText(readFileSync(new URL("../src/verify-feature.ts", import.meta.url), "utf-8")));

/** Sahte koşular: sırayla verilen sonuçlar; onarım çağrıları (tur, aldığı çıktı) kaydedilir. */
function harness(results: VerifyTestRun[], opts: { abortAfterRound?: number } = {}) {
  const repairs: Array<{ round: number; output: string }> = [];
  let i = 0;
  let abortedNow = false;
  return {
    repairs,
    p: {
      first: results[0]!,
      repair: async (latest: string, round: number) => {
        repairs.push({ round, output: latest });
        if (opts.abortAfterRound === round) abortedNow = true;
      },
      rerun: async () => results[++i]!,
      aborted: () => abortedNow,
    },
  };
}

const red = (n: number): VerifyTestRun => ({ ok: false, output: `RED ${n}` });
const GREEN: VerifyTestRun = { ok: true, output: "GREEN" };

describe("onarım döngüsü (sahte koşular)", () => {
  it("sınır üç tur", () => {
    expect(VERIFY_REPAIR_MAX_ROUNDS).toBe(3);
  });
  it("ilk koşu yeşil → onarım yok, tek koşu", async () => {
    const h = harness([GREEN]);
    const r = await runRepairRounds(h.p);
    expect(r.rounds).toBe(0);
    expect(r.run.ok).toBe(true);
    expect(h.repairs).toEqual([]);
    expect(r.runs).toEqual([{ label: "run", output: "GREEN" }]);
  });
  it("birinci, ikinci ya da üçüncü turda yeşil → ilk yeşilde durur", async () => {
    for (const greenAt of [1, 2, 3]) {
      const results = [red(0), ...Array.from({ length: greenAt - 1 }, (_, k) => red(k + 1)), GREEN];
      const h = harness(results);
      const r = await runRepairRounds(h.p);
      expect(r.rounds).toBe(greenAt);
      expect(r.run.ok).toBe(true);
      expect(h.repairs).toHaveLength(greenAt);
    }
  });
  it("üç turda da kırmızı → dördüncü onarım yok; kanıt etiketleri numaralı", async () => {
    const h = harness([red(0), red(1), red(2), red(3), GREEN]);
    const r = await runRepairRounds(h.p);
    expect(r.rounds).toBe(3);
    expect(r.run).toEqual(red(3));
    expect(h.repairs).toHaveLength(3);
    expect(r.runs.map((x) => x.label)).toEqual(["first run", "run after repair 1", "run after repair 2", "run after repair 3"]);
    expect(r.runs.map((x) => x.output)).toEqual(["RED 0", "RED 1", "RED 2", "RED 3"]);
  });
  it("her tur EN SON koşunun çıktısını alır (ikinci tura ikinci koşunun hatası)", async () => {
    const h = harness([red(0), red(1), red(2), red(3)]);
    await runRepairRounds(h.p);
    expect(h.repairs).toEqual([
      { round: 1, output: "RED 0" },
      { round: 2, output: "RED 1" },
      { round: 3, output: "RED 2" },
    ]);
  });
  it("iptal turlar arasında gelirse yeni tur başlamaz (başlamış tur yeniden koşuyla biter)", async () => {
    const h = harness([red(0), red(1), red(2)], { abortAfterRound: 1 });
    const r = await runRepairRounds(h.p);
    expect(r.rounds).toBe(1);
    expect(h.repairs).toHaveLength(1);
    expect(r.run.ok).toBe(false);
    const before = harness([red(0)]);
    const r0 = await runRepairRounds({ ...before.p, aborted: () => true });
    expect(r0.rounds).toBe(0);
    expect(before.repairs).toEqual([]);
  });
  it("177: ikinci turda beklenti azaldıysa ilk içerikle karşılaştırma kaybı yakalar", async () => {
    const original = 'test("t", async ({ page }) => {\n  await expect(page.locator("#a")).toHaveText("1");\n  await expect(page.locator("#b")).toHaveText("2");\n});\n';
    let spec = original;
    const h = harness([red(0), red(1), GREEN]);
    const beforeRepair = spec; // ilk onarımdan önce alınır
    await runRepairRounds({
      ...h.p,
      repair: async (latest, round) => {
        await h.p.repair(latest, round);
        // tur 1: yalnız seçici; tur 2: bir beklenti silindi
        spec = round === 1 ? spec.replace('"#a"', '"[data-testid=a]"') : spec.replace(/  await expect\(page.locator\("#b"\)\).*\n/, "");
      },
    });
    expect(repairExpectationLoss(beforeRepair, spec)).toEqual(["expect sayısı 2→1", "toHaveText 2→1"]);
  });
});

describe("tur notu, olay ve kablolama", () => {
  it("ilk turun iletisi bugünkü gibi (not yok); sonraki turlar tur bilgisini taşır", () => {
    expect(repairRoundNote(1)).toBe("");
    const n = repairRoundNote(2);
    expect(n).toContain("REPAIR ROUND 2 of 3");
    expect(n).toContain("your previous fix did not make the test pass");
    expect(n).toContain("The failure below is from the LATEST run");
    expect(n).toContain("do NOT repeat the same fix");
    expect(repairRoundNote(3)).toContain("REPAIR ROUND 3 of 3");
  });
  it("olay ayrıntısı; adında hüküm soneki yok ve hükmü değiştirmez", () => {
    expect(repairRoundsDetail(2, "pass", "mycl-e2e/verify-x.e2e.ts")).toBe("rounds=2 result=pass spec=mycl-e2e/verify-x.e2e.ts");
    expect(VERIFY_REPAIR_ROUNDS_EVENT).toBe("verify-repair-rounds");
    expect(/-(fail|pass|skipped|complete)$/.test(VERIFY_REPAIR_ROUNDS_EVENT)).toBe(false);
    const complete = { ts: 1, phase: 17 as const, event: "phase-17-complete", caller: "mycl-orchestrator" as const };
    for (const result of ["pass", "fail", "weakened", "aborted"] as const) {
      const ev = { ts: 2, phase: 17 as const, event: VERIFY_REPAIR_ROUNDS_EVENT, caller: "mycl-orchestrator" as const, detail: repairRoundsDetail(3, result, "s") };
      expect(computeVerdict([complete, ev]).verdict).toBe(computeVerdict([complete]).verdict);
    }
  });
  it("iki çağrı yeri aynı döngüyü kullanır; ilk onarım iletisi metni korunur, tur notu önce gelir", () => {
    expect(vf.split("await runRepairRounds({").length - 1).toBe(2);
    expect(vf.split("repairRoundNote(n) +").length - 1).toBe(2);
    expect(vf).toContain("repairRoundNote(n) + `\\n\\nPREVIOUS ATTEMPT FAILED. The test at ${specRel} failed:\\n${buildRepairContext(latest)}");
    expect(vf).toContain("repairRoundNote(n) + `\\n\\nPREVIOUS RUN FAILED:\\n${buildRepairContext(latest)}");
    expect(vf).not.toContain("bir kez düzeltmeyi deniyorum");
    expect(vf).toContain("— düzeltmeyi deniyorum (${n}/${VERIFY_REPAIR_MAX_ROUNDS})");
  });
  it("gerçek uygulama doğrulaması: iptal → cannot_run aborted; düşüşte bütün koşular kanıt dosyasına; olay her sonuçta", () => {
    expect(vf).toContain('if (!run.ok && aborted()) { await rounds("aborted"); return { result: { outcome: "cannot_run", reason: "aborted" } }; }');
    expect(vf).toContain("first: firstRun, aborted, repair:");
    expect(vf).toContain("runs: loop.runs,");
    expect(vf.indexOf('await rounds("fail");')).toBeLessThan(vf.indexOf("const ev = await writeRealAppFailEvidence({"));
    expect(vf).toContain('await rounds("pass"); return { result: { outcome: "pass" } };');
    expect(vf).toContain('await rounds("guard_tripped"); return { result: { outcome: "cannot_run", reason: "guard_tripped" } };');
    // elle doğrulama (sohbet yolu): sonuç ve beklenti kaybı aynı olaya
    // Prompt 206: erken duruşun nedeni (`loop.stop`) de geçer.
    expect(vf).toContain('await recordRepairRounds(state.project_root, repairRounds, repairLoss.length > 0 ? "weakened" : run.ok ? "pass" : "fail", specRel, loop.stop);');
  });
});

// Prompt 186 (deneme 158): onarımdan sonra geçen ama bir beklentisi değişen test hile koruması nedeniyle (`guard_tripped`) düşüyordu;
// sohbet "üretilen test hileliydi" dedi. Artık ayrı neden ve kayıp listesi taşınır; olay ve tur sonucu aynen.
describe("onarım beklentiyi değiştirdi: ayrı neden (prompt 186)", () => {
  it("zayıflatılmış onarım yolu yeni nedeni ve kaybı döndürür; olay ve tur sonucu aynen", () => {
    expect(vf).toContain(
      'detail: `${specRel}: ${lost.join(", ")}`.slice(0, 300), }); await rounds("weakened"); const independent = aborted() ? null : await independentRealAppRewrite({', ); expect(vf).toContain('return { result: independent ?? { outcome: "cannot_run", reason: "repair_changed_expectation", repairLoss: lost } };',
    );
    expect(vf).toContain('reason: "repair_changed_expectation"; repairLoss: string[];');
  });
  it("guard_tripped yalnız üç hile korumasında kalır (mock ısrarı, boş test ısrarı, yeşilden sonra hile)", () => {
    expect(vf.split('return { result: { outcome: "cannot_run", reason: "guard_tripped" } };').length - 1).toBe(3);
  });
  it("deneme 158'in kaybı: `toContainText` → `toHaveCount(0)`", () => {
    const before = 'await expect(row).toContainText("İptal edildi"); await expect(a).toContainText("x"); await expect(b).toContainText("y");';
    const after = 'await expect(rows).toHaveCount(0); await expect(a).toContainText("x"); await expect(b).toContainText("y");';
    expect(repairExpectationLoss(before, after)).toEqual(["toContainText 3→2"]);
  });
});
