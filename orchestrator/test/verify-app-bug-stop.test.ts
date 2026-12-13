// Prompt 206 (deneme 193, 194): doğrulama ajanı "test doğru, uygulama bozuk" deyince onarım turları durur ve teşhis taşınır.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codeText, oneLine } from "./helpers/source-text.js";
import {
  appBugInstruction,
  appBugPath,
  buildFailEvidence,
  buildFailureBugReport,
  realAppFailNote,
  repairRoundsDetail,
  runRepairRounds,
  takeAppBugDiagnosis,
  type VerifyTestRun,
} from "../src/verify-feature.js";

const red = (n: number): VerifyTestRun => ({ ok: false, output: `RED ${n}` });
const GREEN: VerifyTestRun = { ok: true, output: "GREEN" };

let root: string;
let spec: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "mycl-app-bug-"));
  spec = join(root, "verify-x.e2e.ts");
  await writeFile(spec, "test v0");
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** Sahte koşular + her turda ne yapılacağı (testi değiştir, teşhis yaz). */
function harness(results: VerifyTestRun[], act: (round: number) => Promise<void>) {
  let i = 0;
  const calls = { repairs: 0, reruns: 0 };
  return {
    calls,
    p: {
      first: results[0]!,
      repair: async (_latest: string, round: number) => {
        calls.repairs++;
        await act(round);
      },
      rerun: async () => {
        calls.reruns++;
        return results[++i]!;
      },
      specAbs: spec,
    },
  };
}

describe("teşhis dosyası → erken duruş", () => {
  it("ikinci turda teşhis yazıldı → yeniden koşu ve yeni tur yok; sonuç son kırmızı; dosya silinir", async () => {
    const h = harness([red(0), red(1), GREEN, GREEN], async (round) => {
      await writeFile(spec, `test v${round}`);
      if (round === 2) await writeFile(appBugPath(spec), "  useAnimals.js:18 unmounted.current stays true under StrictMode.\n");
    });
    const r = await runRepairRounds(h.p);
    expect(r.stop).toBe("app-bug");
    expect(r.rounds).toBe(2);
    expect(r.run).toEqual(red(1));
    expect(r.diagnosis).toBe("useAnimals.js:18 unmounted.current stays true under StrictMode.");
    expect(h.calls).toEqual({ repairs: 2, reruns: 1 });
    expect(r.runs.map((x) => x.label)).toEqual(["first run", "run after repair 1"]);
    expect(existsSync(appBugPath(spec))).toBe(false);
  });

  it("test değişmedi ve teşhis yok → bir kez yeniden koşu, yeni tur yok (kırmızı kalırsa fail)", async () => {
    const h = harness([red(0), red(1), GREEN], async () => {});
    const r = await runRepairRounds(h.p);
    expect(r.stop).toBe("unchanged");
    expect(r.rounds).toBe(1);
    expect(r.run).toEqual(red(1));
    expect(h.calls).toEqual({ repairs: 1, reruns: 1 });
    expect(r.runs.map((x) => x.label)).toEqual(["first run", "run after repair 1"]);
  });

  it("test değişmedi, yeniden koşu yeşil → yeşil döner (yeşil denetimleri çağıranda aynen)", async () => {
    const h = harness([red(0), GREEN], async () => {});
    const r = await runRepairRounds(h.p);
    expect(r.stop).toBe("unchanged");
    expect(r.run.ok).toBe(true);
  });

  it("test değişti, teşhis yok → bugünkü döngü (üç tur, erken duruş yok)", async () => {
    const h = harness([red(0), red(1), red(2), red(3)], async (round) => writeFile(spec, `test v${round}`));
    const r = await runRepairRounds(h.p);
    expect(r.stop).toBeUndefined();
    expect(r.rounds).toBe(3);
    expect(h.calls).toEqual({ repairs: 3, reruns: 3 });
  });

  it("senaryo dosyası verilmezse bugünkü döngü (teşhise bakılmaz)", async () => {
    const h = harness([red(0), red(1), red(2), red(3)], async () => {});
    const r = await runRepairRounds({ first: h.p.first, repair: h.p.repair, rerun: h.p.rerun });
    expect(r.rounds).toBe(3);
    expect(r.stop).toBeUndefined();
  });

  it("boş teşhis dosyası da teşhistir; metnin boş olduğu söylenir, dosya silinir", async () => {
    await writeFile(appBugPath(spec), "   \n");
    expect(await takeAppBugDiagnosis(spec)).toBe("(teşhis dosyası boş)");
    expect(existsSync(appBugPath(spec))).toBe(false);
    expect(await takeAppBugDiagnosis(spec)).toBeNull();
  });
});

describe("teşhisin taşınması", () => {
  it("olay ayrıntısı erken duruşun nedenini söyler; duruş yoksa biçim aynen", () => {
    expect(repairRoundsDetail(2, "fail", "e2e/x.ts", "app-bug")).toBe("rounds=2 result=fail stop=app-bug spec=e2e/x.ts");
    expect(repairRoundsDetail(1, "fail", "e2e/x.ts", "unchanged")).toBe("rounds=1 result=fail stop=unchanged spec=e2e/x.ts");
    expect(repairRoundsDetail(3, "fail", "e2e/x.ts")).toBe("rounds=3 result=fail spec=e2e/x.ts");
  });

  it("sonraki denemenin notu: teşhisin ilk 600 karakteri 1500 sınırında kesilmez", () => {
    const diag = "D".repeat(550) + "END-OF-600" + "x".repeat(400);
    const n = realAppFailNote({ failSnippet: "S".repeat(1000), waitingStep: "W".repeat(300), evidencePath: ".mycl/traces/f.md", appBugDiagnosis: diag });
    const kept = `gerçek-app doğrulaması: sorun sürüyor — ${n}`.slice(0, 1500);
    expect(kept).toContain(`doğrulama ajanının teşhisi (uygulama hatası): ${diag.slice(0, 600)}`);
    expect(kept).toContain("END-OF-600");
    expect(n).toContain("S".repeat(300) + " | doğrulama");
  });

  it("teşhis yoksa not bugünkü gibi", () => {
    const n = realAppFailNote({ failSnippet: "Test timeout of 30000ms exceeded.", waitingStep: "> 41 | click()", evidencePath: ".mycl/traces/f.md" });
    expect(n).toBe("Test timeout of 30000ms exceeded. | bekleyen adım: > 41 | click() | kanıt dosyası (Read ile okunabilir): .mycl/traces/f.md");
  });

  it("kanıt dosyasında teşhis yalnız varken ayrı bölüm", () => {
    const base = { runs: [{ label: "run", output: "x" }], waitingStep: "w", context: null };
    expect(buildFailEvidence({ ...base, appBugDiagnosis: "root cause here" })).toContain(
      "## Verification agent diagnosis (app bug, test is correct)\n\nroot cause here",
    );
    expect(buildFailEvidence(base)).not.toContain("Verification agent diagnosis");
  });

  it("elle doğrulama yolunun hata raporu teşhisi taşır; yoksa bölüm yok", () => {
    expect(buildFailureBugReport("Özellik", "e2e/x.ts", "err", "hook flag stuck")).toContain(
      "Doğrulama ajanının teşhisi (uygulama hatası, test doğru):\nhook flag stuck",
    );
    expect(buildFailureBugReport("Özellik", "e2e/x.ts", "err")).not.toContain("Doğrulama ajanının teşhisi");
  });
});

describe("kablolama", () => {
  const vf = oneLine(codeText(readFileSync(new URL("../src/verify-feature.ts", import.meta.url), "utf-8")));
  const idx = oneLine(codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8")));

  it("iki onarım iletisi de aynı çıkışı verir; iki döngü de senaryo dosyasını geçirir", () => {
    const ins = appBugInstruction("e2e/verify-x.e2e.ts");
    expect(ins).toContain("do NOT change the test file");
    expect(ins).toContain("e2e/verify-x.e2e.ts.app-bug.md");
    expect(ins).toContain("Do not edit application code.");
    expect(vf.split("appBugInstruction(specRel),").length - 1).toBe(2);
    expect(vf.split("rerun: () => runGeneratedTest(state.project_root, specRel), specAbs, });").length - 1).toBe(2);
    expect(vf).not.toContain("keep the test correct so it reports the real failure");
  });

  it("düşüş dönüşü, kanıt dosyası ve olay teşhisi taşır", () => {
    expect(vf).toContain("runs: loop.runs, appBugDiagnosis: loop.diagnosis, });");
    expect(vf).toContain("...(loop.diagnosis ? { appBugDiagnosis: loop.diagnosis } : {}),");
    expect(vf).toContain("recordRepairRounds(state.project_root, loop.rounds, result, specRel, loop.stop)");
    expect(vf).toContain("buildFailureBugReport(targetFeatureTr, specRel, snippet, appBugDiagnosis)");
  });

  it("index: kayıt ayrıntısında ` || teşhis:` (en çok 300) ve sohbet iletisinde bir satır", () => {
    expect(idx).toContain('(result.appBugDiagnosis ? ` || teşhis: ${result.appBugDiagnosis.replace(/\\s+/g, " ").slice(0, 300)}` : "") +');
    expect(idx).toContain("Doğrulama ajanının teşhisi (uygulama hatası, test doğru): ${result.appBugDiagnosis");
  });
});
