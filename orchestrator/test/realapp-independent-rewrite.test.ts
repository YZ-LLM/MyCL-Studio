// Prompt 278 (deneme 297): gerçek uygulama doğrulamasında onarım testin beklentisini değiştirince iş "kısmî" bitiyordu. Koruma kalır
// (değiştirilmiş testin geçmesi kanıt değil); onarımı yapmayan ayrı bir ajan çağrısı yalnız onaylı ölçütlerden yeni test yazar, test
// değiştirilmeden bir kez koşar. İlk testin yanlış beklentisinin kökü: ajan onaylı ölçütleri görmüyordu. Süre tablosunda doğrulama satırı.

import { mkdtemp, readFile, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  acceptanceCriteriaSection,
  buildBugGateSystemPrompt,
  independentRewriteNote,
  INDEPENDENT_REWRITE_MARK,
  VERIFY_INDEPENDENT_EVENT,
} from "../src/verify-feature.js";
import {
  REALAPP_VERIFY_ROW,
  REALAPP_VERIFY_TIMING_EVENT,
  realAppVerifyRow,
  recordRealAppVerifyDuration,
  renderComparisonTable,
} from "../src/cost-forecast.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const vf = oneLine(codeText(readFileSync(new URL("../src/verify-feature.ts", import.meta.url), "utf-8")));
const idx = oneLine(codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8")));
const ACS = [
  { id: "AC1", statement: "The theme toggle button is not shown in the top bar." },
  { id: "AC2", statement: "The app always renders in the light theme." },
];

describe("doğrulama istemi onaylı ölçütleri taşır (kök neden)", () => {
  it("ölçüt bölümü her ölçütü ve iddia kapsamı kuralını içerir", () => {
    const s = acceptanceCriteriaSection(ACS);
    expect(s).toContain("- AC1: The theme toggle button is not shown in the top bar.");
    expect(s).toContain("- AC2: The app always renders in the light theme.");
    expect(s).toContain("the ONLY behavior your assertions may claim");
    expect(s).toContain("Do NOT add assertions about elements or layout the criteria do not mention");
    expect(s).toContain("1280x720 viewport");
  });
  it("ölçüt yoksa bölüm boş (bugünkü istem aynen)", () => {
    expect(acceptanceCriteriaSection([])).toBe("");
    const without = buildBugGateSystemPrompt("remove the theme toggle", "s", "snap", false, {});
    const withAcs = buildBugGateSystemPrompt("remove the theme toggle", "s", "snap", false, { acceptanceCriteria: ACS });
    expect(without).not.toContain("Approved acceptance criteria");
    expect(withAcs).toContain("Approved acceptance criteria of this request");
    expect(withAcs).toContain("- AC2: The app always renders in the light theme.");
  });
  it("kablolama: kapı ölçütleri onaylı şartnameden okur", () => {
    expect(vf).toContain("acceptanceCriteria: await approvedAcceptanceCriteria(state) }");
    expect(vf).toContain("const spec = await readApprovedSpec(state).catch(() => null); return spec ? parseAcRecords(spec) : [];");
  });
});

describe("onarım beklentiyi değiştirince bağımsız yeniden yazım", () => {
  it("yazar notu: önceki test gösterilmez, test bir kez koşar ve onarılmaz", () => {
    const n = independentRewriteNote("mycl-e2e/x-independent.e2e.ts");
    expect(n).toContain("deliberately NOT shown to you");
    expect(n).toContain("mycl-e2e/x-independent.e2e.ts");
    expect(n).toContain("runs ONCE exactly as you write it and is never repaired");
  });
  it("kablolama: kayıp varsa önce bağımsız yazım; null ise bugünkü 'kanıt sayılmadı' sonucu", () => {
    expect(vf).toContain(
      'await rounds("weakened"); const independent = aborted() ? null : await independentRealAppRewrite({',
    );
    expect(vf).toContain('return { result: independent ?? { outcome: "cannot_run", reason: "repair_changed_expectation", repairLoss: lost } };');
  });
  it("kablolama: geçmiş temizlenir, yeni dosya silinip yazılır, test onarım turu olmadan bir kez koşar", () => {
    const body = vf.slice(vf.indexOf("export async function independentRealAppRewrite("), vf.indexOf("export function buildBugGateSystemPrompt("));
    expect(body).toContain("await rm(specAbs, { force: true }); await clearHistory(root, VERIFY_PHASE_ID);");
    expect(body).toContain("const run = await runGeneratedTest(root, specRel);");
    expect(body).not.toContain("runRepairRounds");
    expect(body).toContain("containsMocking(content) || !hasSubstantiveTest(content)");
    expect(body).toContain("if (run.ok) { await audit(`pass ${tag}`); return { outcome: \"pass\", independentRewrite: true }; }");
    expect(body).toContain('outcome: "fail",');
  });
  it("geçiş kaydı bağımsız yazımı ayırt eder; olay adları", () => {
    expect(idx).toContain("${result.independentRewrite ? ` (${INDEPENDENT_REWRITE_MARK})` : \"\"}${verifyTiming}");
    expect(INDEPENDENT_REWRITE_MARK).toBe("bağımsız yeniden yazım");
    expect(VERIFY_INDEPENDENT_EVENT).toBe("verify-independent-rewrite");
  });
});

describe("süre tablosunda gerçek uygulama doğrulaması satırı", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-278-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  it("olay yoksa satır yok; varsa aynı yinelemedeki koşular toplanır", () => {
    expect(realAppVerifyRow([{ event: "phase-16-complete" }])).toBeNull();
    const row = realAppVerifyRow([
      { event: REALAPP_VERIFY_TIMING_EVENT, detail: "ms=120000" },
      { event: REALAPP_VERIFY_TIMING_EVENT, detail: "ms=102000" },
    ]);
    expect(row).toEqual({ phase: REALAPP_VERIFY_ROW, estimate_ms: 0, actual_ms: 222000, diff_ms: 222000 });
  });
  it("satır tabloda görünür ve toplama girer", () => {
    const phase17 = { phase: 17, estimate_ms: 60_000, actual_ms: 60_000, diff_ms: 0 };
    const total = (s: string) => s.split("\n").find((l) => l.startsWith("| Toplam |"));
    const t = renderComparisonTable([phase17, { phase: REALAPP_VERIFY_ROW, estimate_ms: 0, actual_ms: 180_000, diff_ms: 180_000 }]);
    expect(t).toContain(`| ${REALAPP_VERIFY_ROW} |`);
    expect(total(t)).toBe(total(renderComparisonTable([{ ...phase17, actual_ms: 240_000, diff_ms: 180_000 }])));
    expect(total(t)).not.toBe(total(renderComparisonTable([phase17])));
  });
  it("süre denetim kaydına yazılır", async () => {
    await recordRealAppVerifyDuration(dir, Date.now() - 5000);
    const log = await readFile(join(dir, ".mycl", "audit.log"), "utf-8");
    expect(log).toContain(REALAPP_VERIFY_TIMING_EVENT);
    expect(log).toMatch(/ms=\d{4,}/);
  });
  it("kablolama: kapı süreyi yazar, akış sonu tablosu satırı ekler", () => {
    expect(idx).toContain("const nowTs = await recordRealAppVerifyDuration(state.project_root, verifyWindowStart);");
    expect(idx).toContain("emitChatMessage(\"system\", runComparisonTable({ estimates: est.items, lifetimeActual: actual, runActual: phaseDurationsOfIteration(costs, iteration, since), audit, since }));");
  });
});
