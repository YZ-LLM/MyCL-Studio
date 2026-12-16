// Prompt 177: Faz 8 kapısının "her kabul ölçütü testle kapsandı" ölçüsü ajanın kendi `MYCL_TEST_RESULT: green: AC1,…` satırına
// dayanıyordu (koşu kayıtları, veteriner-uzun-140: her istekte tek satır + `ölçü=ac-kapsama 5/5`). Kanıt artık test dosyalarıdır:
// ölçüt adı bu istekte eklenen ya da değişen bir test dosyasında, bir dizede (test ya da grup adı) ya da test işlevinin adında yeni
// geçmeli. Ayrıca doğrulama testinin onarım turu beklenti kaybettiremez. Saf tablolar + geçici git deposunda kanıt ölçümü.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ chat: [] as string[] }));
vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: vi.fn((_role: string, text: string) => {
    h.chat.push(text);
  }),
}));

import {
  AC_CLAIM_UNBACKED_EVENT,
  AC_EVIDENCE_UNMEASURED_EVENT,
  AC_NOT_EXPECTED_EVENT,
  Phase8Controller,
  acCoverage,
  acNamesByLine,
  acNamesInTestSource,
  acNamesInText,
  acTestEvidence,
  hasInlineTestMarker,
  decideTddGate,
  refusedAcIds,
  type AcFileEvidence,
  type TddGateInput,
} from "../src/phase-8.js";
import { expectationProfile, repairExpectationLoss, VERIFY_REPAIR_WEAKENED_EVENT } from "../src/verify-feature.js";
import { normalizeBehaviorSig, parseAcRecords } from "../src/behavior-consent.js";
import { recordIterationBase } from "../src/git.js";
import { pendingSpecPath } from "../src/devs-paths.js";
import type { MyclConfig } from "../src/config.js";
import type { State } from "../src/types.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const git = (dir: string, ...args: string[]) =>
  spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf-8" });

describe("saf: ölçüt adları (aralık açılır, yorum sayılmaz)", () => {
  it("metindeki adlar", () => {
    const cases: Array<[string, string[]]> = [
      ["appointment fee field (AC1-AC5)", ["AC1", "AC2", "AC3", "AC4", "AC5"]],
      ["AC1–AC3", ["AC1", "AC2", "AC3"]],
      ["AC1..AC3", ["AC1", "AC2", "AC3"]],
      ["AC1-5", ["AC1", "AC2", "AC3", "AC4", "AC5"]],
      ["AC2, AC4 bütünsel", ["AC2", "AC4"]],
      ["ac3 küçük harf", ["AC3"]],
      ["MAC1 BAC2", []],
      ["AC5-AC2 (ters aralık açılmaz)", ["AC2", "AC5"]],
      ["AC1 - ücret görünür", ["AC1"]],
      ["AC3 - 5 karakterden kısa ad reddedilir", ["AC3"]],
      ["AC3 — 5 hatalı girişte kilit", ["AC3"]],
      ["AC1 - AC3 boşluklu önekli aralık", ["AC1", "AC2", "AC3"]],
      ["AC1-AC90 (çok geniş: yalnız uçlar)", ["AC1", "AC90"]],
    ];
    for (const [t, want] of cases) expect([...acNamesInText(t)].sort(), t).toEqual([...want].sort());
  });

  it("test kaynağı: dize ve işlev adı sayılır, yorum sayılmaz (vitest, pytest, go)", () => {
    const ts = [
      'import { describe, it } from "vitest";',
      "// AC9 yorumda",
      "/* AC8 blok yorumda */",
      'describe("appointment fee field (AC1-AC3)", () => {',
      "  it('AC4 ücret boş kalamaz', () => { expect(1).toBe(1); });",
      "});",
    ].join("\n");
    expect(acNamesInTestSource(ts, "src/fee.test.ts").sort()).toEqual(["AC1", "AC2", "AC3", "AC4"]);
    const py = ['# AC7 yorum', "def test_ac1_fee():", '    """AC2: belge dizesi"""', "    assert True", "def test_AC3_x(): pass", "class TestAC4Fee: pass", "def test_back10(): pass"].join("\n");
    expect(acNamesInTestSource(py, "tests/test_fee.py").sort()).toEqual(["AC1", "AC2", "AC3", "AC4"]);
    expect(acNamesInTestSource('func TestAC5Fee(t *testing.T) { t.Run("AC6 boş", nil) } // AC7', "fee_test.go").sort()).toEqual(["AC5", "AC6"]);
  });
});

describe("saf: kesin kanıt (acTestEvidence) — bu istekte eklenen ya da değişen satırdaki ad", () => {
  const ids = ["AC1", "AC2", "AC3"];
  const all = (t: string) => new Set(t.split("\n").map((_, i) => i + 1));
  it("bu istekte yeni test dosyasındaki adlar kapsar", () => {
    const t = 'it("AC1 x")\nit("AC2 y")';
    expect(acTestEvidence(ids, [{ rel: "a.test.ts", after: t, added: all(t) }])).toEqual({
      covered: ["AC1", "AC2"],
      uncovered: ["AC3"],
      searched: ["a.test.ts"],
    });
  });
  it("eski dosyanın dokunulmamış satırındaki ad sayılmaz; aynı dosyaya eklenen satır sayılır", () => {
    const t = 'it("AC1 eski")\nit("başka")';
    expect(acTestEvidence(ids, [{ rel: "o.test.ts", after: t, added: new Set([2]) }]).covered).toEqual([]);
    const t2 = 'it("AC1 eski")\nit("AC2 yeni")';
    expect(acTestEvidence(ids, [{ rel: "o.test.ts", after: t2, added: new Set([2]) }]).covered).toEqual(["AC2"]);
  });
  it("var olan testin adı yerinde değiştirildiyse (aynı ölçüt numarası) sayılır", () => {
    const t = "it('AC2 ücret sıfır olabilir', () => {});";
    expect(acTestEvidence(ids, [{ rel: "fee.test.ts", after: t, added: new Set([1]) }]).covered).toEqual(["AC2"]);
  });
  it("yorumdaki ad, silinen dosya ve hiç test olmaması kapsamaz", () => {
    const t = '// AC1\nit("x")';
    expect(acTestEvidence(ids, [{ rel: "a.test.ts", after: t, added: all(t) }]).covered).toEqual([]);
    expect(acTestEvidence(ids, [{ rel: "d.test.ts", after: null, added: new Set() }])).toEqual({ covered: [], uncovered: ids, searched: [] });
    expect(acTestEvidence(ids, [])).toEqual({ covered: [], uncovered: ids, searched: [] });
  });
  it("koşu kayıtlarındaki adlandırma ölçüyü karşılar (`appointment fee field (AC1-AC5) > AC5`)", () => {
    const t = 'describe("appointment fee field (AC1-AC5)", () => { it("AC5", () => {}); });';
    expect(acTestEvidence(["AC1", "AC2", "AC3", "AC4", "AC5"], [{ rel: "tests/integration/appointmentFee.test.ts", after: t, added: all(t) }]).uncovered).toEqual([]);
  });
  it("çok satırlı dizede ad, geçtiği satıra yazılır (şablon dizesi, Python belge dizesi)", () => {
    const ts = "it(`AC1 ilk satır\nikinci satır`, () => {});\nit(\"AC2 sonraki\", () => {});";
    expect(acNamesByLine(ts, "a.test.ts")).toEqual([["AC1"], [], ["AC2"]]);
    const py = 'def test_fee():\n    """AC4 ücret gösterilir\n    ayrıntı\n    """\n    assert True\n';
    const rows = acNamesByLine(py, "test_fee.py");
    expect(rows[1]).toEqual(["AC4"]);
    expect(rows[3]).toEqual([]);
    // Yalnız ilk satırı (adın satırı) değişen çok satırlı ad sayılır; yalnız kapanış satırı değişen eski ad sayılmaz.
    expect(acTestEvidence(["AC1"], [{ rel: "a.test.ts", after: ts, added: new Set([1]) }]).covered).toEqual(["AC1"]);
    const old = "it(`AC1 eski ad\nsürüyor`, () => {});";
    expect(acTestEvidence(["AC1"], [{ rel: "a.test.ts", after: old, added: new Set([2]) }]).covered).toEqual([]);
  });
  it("testini kaynak dosyada tutan diller: Rust ve Deno işareti", () => {
    expect(hasInlineTestMarker("#[cfg(test)]\nmod tests { #[test] fn ac1_fee() {} }")).toBe(true);
    expect(hasInlineTestMarker('Deno.test("AC1 ücret", () => {});')).toBe(true);
    expect(hasInlineTestMarker("export const fee = 1;")).toBe(false);
  });
});

describe("saf: davranış onayında 'dokunma' denen ölçüt bu istekte test beklemez", () => {
  const spec = "## Kabul ölçütleri\n- **AC1**: fee is shown\n- **AC2**: list shows only today instead of all\n";
  const sig = normalizeBehaviorSig(parseAcRecords(spec).find((a) => a.id === "AC2")!);
  it("yalnız bu yinelemenin 'no' kararı, davranış onayı kapsamı", () => {
    expect(refusedAcIds(spec, [{ iteration: 3, scope: "behavior-consent", decision: "no", sig }], 3)).toEqual(["AC2"]);
    expect(refusedAcIds(spec, [{ iteration: 2, scope: "behavior-consent", decision: "no", sig }], 3)).toEqual([]);
    expect(refusedAcIds(spec, [{ iteration: 3, scope: "behavior-consent", decision: "yes", sig }], 3)).toEqual([]);
    expect(refusedAcIds(spec, [{ iteration: 3, scope: "old-test-change", decision: "no", sig }], 3)).toEqual([]);
  });
});

describe("kapı kararı: kesin kanıt × ajan beyanı", () => {
  const ids = ["AC1", "AC2", "AC3"];
  const base = (over: Partial<TddGateInput>): TddGateInput => ({
    isFixMode: false,
    acIds: ids,
    acCov: { tagged: false, covered: [], uncovered: ids },
    greens: 2,
    minGreens: 3,
    reds: 0,
    lastEvent: "tdd-green",
    finalSuiteRun: true,
    techDebtCount: 0,
    techDebtPaths: [],
    techDebtFindings: [],
    reproOk: true,
    ...over,
  });
  const file = (covered: string[]) => ({
    acCov: { tagged: true, covered, uncovered: ids.filter((i) => !covered.includes(i)) },
    acSource: "test-dosyası" as const,
    acSearched: ["src/fee.test.ts"],
  });
  it("kanıt tam (beyan olsun olmasın) + MyCL'in son koşusu yeşil → geçer; ölçü metni kaynağı gösterir", () => {
    const d = decideTddGate(base(file(ids)));
    expect(d.pass).toBe(true);
    expect(d.measureText).toBe("ölçü=ac-kapsama 3/3 kaynak=test-dosyası");
  });
  it("kanıt eksik, ajan hepsini beyan etti → düşer; ileti ölçütü ve aranan dosyaları söyler", () => {
    const d = decideTddGate(base(file(["AC1"])));
    expect(d.pass).toBe(false);
    expect(d.reasons).toContain(
      "testsiz kabul kriterleri (AC→test): AC2, AC3 — aranan test dosyaları: src/fee.test.ts; her ölçüt adı bu istekte yazdığın bir testin adında geçmeli (örn. it('AC4 …'), describe('… (AC1-AC5)'), def test_ac4_…)",
    );
  });
  it("hiç test dosyası değişmedi → ileti bunu söyler", () => {
    const d = decideTddGate(base({ ...file([]), acSearched: [] }));
    expect(d.reasons[0]).toContain("bu istekte eklenen ya da değişen test dosyası yok");
  });
  it("kanıt tam ama MyCL'in son koşusu kırmızı → düşer", () => {
    expect(decideTddGate(base({ ...file(ids), lastEvent: "tdd-red", reds: 1 })).pass).toBe(false);
  });
  it("bütün ölçütler beklenmiyor (davranış onayında 'dokunma') → kapsama yolu, sayım eşiğine düşmez", () => {
    const d = decideTddGate(base({ acIds: [], acCov: { tagged: true, covered: [], uncovered: [] }, acSource: "test-dosyası", acSearched: [] }));
    expect(d.pass).toBe(true);
    expect(d.measure).toBe("ac-kapsama");
    expect(d.measureText).toBe("ölçü=ac-kapsama 0/0 kaynak=test-dosyası");
  });
  it("beyan yolu (SDK kipi ya da taban yok): bugünkü karar, ölçü metninde kaynak=beyan", () => {
    const d = decideTddGate(base({ acCov: acCoverage(ids, ["green: AC1,AC2,AC3"]) }));
    expect(d.pass).toBe(true);
    expect(d.measureText).toBe("ölçü=ac-kapsama 3/3 kaynak=beyan");
    const none = decideTddGate(base({ acCov: acCoverage(ids, ["green: hepsi geçti"]) }));
    expect(none.measure).toBe("yeşil-sayısı"); // beyan yoksa bugünkü sayım eşiği
  });
});

describe("kesin kanıt ölçümü (geçici git deposu)", () => {
  let dir = "";
  const spec = "# Spec\n\n## Kabul ölçütleri\n- **AC1**: fee is shown\n- **AC2**: fee cannot be empty\n- **AC3**: total updates\n";
  const ctrl = (s: State) =>
    new Phase8Controller({ state: s, config: {} as MyclConfig, spec: {} as never }) as unknown as {
      acFileEvidence(ids: string[]): Promise<AcFileEvidence>;
    };
  let state: State;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-ac-ev-"));
    git(dir, "init", "-q");
    await writeFile(join(dir, ".gitignore"), ".mycl/\n");
    await mkdir(join(dir, "tests"), { recursive: true });
    await writeFile(join(dir, "tests", "old.test.ts"), 'it("AC1 önceki isteğin ölçütü", () => {});\n');
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "base");
    const base = await recordIterationBase(dir, 1000);
    if (!base.ok) throw new Error(base.reason);
    state = { project_root: dir, iteration_started_at: 1000, iteration_base_ref: base.ref, iteration_base_ts: 1000, iteration_count: 1 } as unknown as State;
    const sp = pendingSpecPath(dir, 1000);
    await mkdir(dirname(sp), { recursive: true });
    await writeFile(sp, spec);
    h.chat = [];
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("eski dosyada yerinde değiştirilen test adı sayılır; dokunulmamış satır sayılmaz", async () => {
    await writeFile(join(dir, "tests", "old.test.ts"), 'it("AC1 önceki isteğin ölçütü", () => {});\nit("AC2 bu isteğin ölçütü", () => {});\n');
    let ev = await ctrl(state).acFileEvidence(["AC1", "AC2"]);
    expect(ev).toMatchObject({ kind: "ok", covered: ["AC2"], uncovered: ["AC1"] });
    await writeFile(join(dir, "tests", "old.test.ts"), 'it("AC1 bu isteğin yeni ölçütü (yerinde)", () => {});\n');
    ev = await ctrl(state).acFileEvidence(["AC1", "AC2"]);
    expect(ev).toMatchObject({ kind: "ok", covered: ["AC1"], uncovered: ["AC2"] });
  });

  it("Rust: testini kaynakta tutan değişen dosya aranır", async () => {
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "src", "fee.rs"), "pub fn fee() -> u32 { 1 }\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn ac1_fee_shown() {}\n}\n");
    const ev = await ctrl(state).acFileEvidence(["AC1"]);
    expect(ev).toMatchObject({ kind: "ok", covered: ["AC1"], searched: ["src/fee.rs"] });
  });

  it("yeni test dosyası kapsar; eski dosyadaki AC1 sayılmaz; yeniden çağrıda dosyalar yeniden okunur", async () => {
    await writeFile(join(dir, "tests", "fee.test.ts"), 'describe("fee (AC2)", () => { it("x", () => {}); });\n');
    let ev = await ctrl(state).acFileEvidence(["AC1", "AC2", "AC3"]);
    expect(ev).toEqual({ kind: "ok", expected: ["AC1", "AC2", "AC3"], notExpected: [], covered: ["AC2"], uncovered: ["AC1", "AC3"], searched: ["tests/fee.test.ts"] });
    await writeFile(join(dir, "tests", "fee.test.ts"), 'describe("fee (AC1-AC3)", () => { it("x", () => {}); });\n');
    ev = await ctrl(state).acFileEvidence(["AC1", "AC2", "AC3"]);
    expect(ev.kind === "ok" && ev.uncovered).toEqual([]);
  });

  it("davranış onayında 'dokunma' denen ölçüt beklenmez", async () => {
    const sig = normalizeBehaviorSig(parseAcRecords(spec).find((a) => a.id === "AC3")!);
    await mkdir(join(dir, ".mycl"), { recursive: true });
    await writeFile(
      join(dir, ".mycl", "behavior-consent.jsonl"),
      `${JSON.stringify({ ts: 1, iteration: 1, sig, decision: "no", scope: "behavior-consent", priorStatement: "x", featureFiles: [], testFiles: [] })}\n`,
    );
    await writeFile(join(dir, "tests", "fee.test.ts"), 'it("AC1 ve AC2", () => {});\n');
    const ev = await ctrl(state).acFileEvidence(["AC1", "AC2", "AC3"]);
    expect(ev).toMatchObject({ kind: "ok", expected: ["AC1", "AC2"], notExpected: ["AC3"], uncovered: [] });
  });

  it("node --test uzantıları (.test.mjs, .spec.cts) aranır", async () => {
    await writeFile(join(dir, "tests", "fee.test.mjs"), 'test("AC1 ücret gösterilir", () => {});\n');
    const ev = await ctrl(state).acFileEvidence(["AC1"]);
    expect(ev).toMatchObject({ kind: "ok", covered: ["AC1"], searched: ["tests/fee.test.mjs"] });
  });

  it("taşınan ya da kopyalanan eski test dosyasının değişmeyen satırları sayılmaz; değişen satırı sayılır", async () => {
    const old = 'it("AC1 önceki isteğin ölçütü", () => {});\nit("ikinci", () => {});\nit("üçüncü", () => {});\n';
    await writeFile(join(dir, "tests", "old.test.ts"), old);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "three tests");
    const base = await recordIterationBase(dir, 2000);
    if (!base.ok) throw new Error(base.reason);
    const s2 = { ...state, iteration_started_at: 2000, iteration_base_ref: base.ref, iteration_base_ts: 2000 } as State;
    const sp = pendingSpecPath(dir, 2000);
    await mkdir(dirname(sp), { recursive: true });
    await writeFile(sp, spec);
    await mkdir(join(dir, "tests", "unit"), { recursive: true });
    await rm(join(dir, "tests", "old.test.ts"));
    await writeFile(join(dir, "tests", "unit", "moved.test.ts"), old);
    let ev = await ctrl(s2).acFileEvidence(["AC1"]);
    expect(ev).toMatchObject({ kind: "ok", covered: [], uncovered: ["AC1"] });
    await writeFile(join(dir, "tests", "unit", "moved.test.ts"), old.replace("ikinci", "AC1 bu isteğin ölçütü"));
    ev = await ctrl(s2).acFileEvidence(["AC1"]);
    expect(ev).toMatchObject({ kind: "ok", covered: ["AC1"] });
  });

  it("git kopya aramasını daraltırsa (renameLimit uyarısı) ölçülemedi; bütün dosya sessizce yeni sayılmaz", async () => {
    git(dir, "config", "diff.renameLimit", "1");
    await writeFile(join(dir, "tests", "a.test.ts"), 'it("AC2 a", () => {});\n');
    await writeFile(join(dir, "tests", "b.test.ts"), 'it("AC1 önceki isteğin ölçütü", () => {});\nit("yeni", () => {});\n');
    const ev = await ctrl(state).acFileEvidence(["AC1"]);
    expect(ev.kind).toBe("unmeasured");
    expect(ev.kind === "unmeasured" && ev.reason).toContain("taşıma ve kopya tespiti daraldı");
  });

  it("istek tabanı yok → ölçülemedi (neden görünür; kapı ajanın beyanını kullanır)", async () => {
    const ev = await ctrl({ ...state, iteration_base_ref: undefined } as State).acFileEvidence(["AC1"]);
    expect(ev).toEqual({ kind: "unmeasured", reason: "istek tabanı kaydedilmemiş" });
  });
});

describe("kapı kablolaması (prompt 177)", () => {
  const p8 = oneLine(codeText(readFileSync(new URL("../src/phase-8.ts", import.meta.url), "utf-8")));
  it("CLI kipinde, düzeltme kipi dışında ve ölçüt listesi boş değilken kanıt test dosyalarından; SDK ve düzeltme kipi bugünkü gibi", () => {
    expect(p8).toContain("if (this.cliMode && !this.isFixMode && acIds.length > 0) {");
    expect(p8).toContain('acIds = ev.expected; acCov = { tagged: true, covered: ev.covered, uncovered: ev.uncovered }; acSource = "test-dosyası"; acSearched = ev.searched;');
    expect(p8).toContain("acIds, acCov, acSource, acSearched, greens,");
  });
  it("beyan ile kanıt ayrışınca olay; ölçülemezse ve beklenmeyen ölçütte görünür not (istek başına bir kez)", () => {
    expect(p8).toContain("const unbacked = claimed.filter((id) => !ev.covered.includes(id));");
    expect(p8).toContain("event: AC_CLAIM_UNBACKED_EVENT,");
    expect(p8).toContain("await noteAcEvidenceOnce( root, iterTs, AC_EVIDENCE_UNMEASURED_EVENT, ev.reason,");
    expect(p8).toContain("await noteAcEvidenceOnce( root, iterTs, AC_NOT_EXPECTED_EVENT,");
    expect([AC_CLAIM_UNBACKED_EVENT, AC_EVIDENCE_UNMEASURED_EVENT, AC_NOT_EXPECTED_EVENT]).toEqual([
      "ac-claim-unbacked",
      "ac-evidence-unmeasured",
      "ac-not-expected",
    ]);
  });
  it("ajan talimatı ve şablon ölçünün test adı olduğunu söyler", () => {
    expect(p8).toContain("KAPSAMA ÖLÇÜSÜ test dosyalarıdır, bu satır DEĞİL");
    const tpl = readFileSync(new URL("../../assets/templates/phase-08-tdd.md", import.meta.url), "utf-8");
    expect(tpl).toContain("**KAPSAMA ÖLÇÜSÜ (MyCL kapıda dosyalardan kendisi ölçer):**");
    expect(tpl).toContain("**Yorum satırındaki ad sayılmaz**");
  });
});

describe("doğrulama testi onarımı beklenti kaybettiremez", () => {
  const B = [
    'test("ücret kaydedilir", async ({ page }) => {',
    '  await page.getByRole("button", { name: "Kaydet" }).click();',
    '  await expect(page.getByText("Kaydedildi")).toBeVisible();',
    '  await expect(page.locator("#total")).toHaveText("150 TL");',
    "});",
    "",
  ].join("\n");
  const totalLine = '  await expect(page.locator("#total")).toHaveText("150 TL");';
  it("yalnız seçici ya da veri değişti → kayıp yok", () => {
    expect(repairExpectationLoss(B, B.replace('"Kaydet"', '"Save"').replace("#total", "[data-testid=total]"))).toEqual([]);
    expect(repairExpectationLoss(B, B.replace("});\n", "  await expect(page).toHaveURL(/ok/);\n});\n"))).toEqual([]);
  });
  it("beklenti silindi ya da yoruma alındı → sayı ve eşleştirici kaybı", () => {
    expect(repairExpectationLoss(B, B.replace(`${totalLine}\n`, ""))).toEqual(["expect sayısı 2→1", "toHaveText 1→0"]);
    expect(repairExpectationLoss(B, B.replace(totalLine, `  // ${totalLine.trim()}`))).toEqual(["expect sayısı 2→1", "toHaveText 1→0"]);
  });
  it("eşleştirici zayıfladı (toHaveText → toBeVisible) → kayıp", () => {
    expect(repairExpectationLoss(B, B.replace('toHaveText("150 TL")', "toBeVisible()"))).toEqual(["toHaveText 1→0"]);
  });
  it("expect.soft / expect.poll sayılır; dizedeki 'expect(' sayılmaz", () => {
    expect(expectationProfile('await expect.soft(a).toHaveURL(/x/); await expect.poll(f).toBe(1); const s = "expect(x)";').expects).toBe(2);
  });
  it("kablolama: onarımdan sonra kayıp varsa sonuç pass değil (kapı: cannot_run repair_changed_expectation, prompt 186; elle doğrulama: 'doğrulayamadım')", () => {
    const vf = oneLine(codeText(readFileSync(new URL("../src/verify-feature.ts", import.meta.url), "utf-8")));
    // Prompt 179: karşılaştırma İLK onarım turundan önceki içerikle (döngüden önce alınır).
    expect(vf).toContain("if (!firstRun.ok && !aborted()) beforeRepair = await safeRead(specAbs); const loop = await runRepairRounds({");
    expect(vf).toContain("const lost = beforeRepair !== null ? repairExpectationLoss(beforeRepair, finalSpec, specRel) : [];");
    expect(vf).toContain('event: VERIFY_REPAIR_WEAKENED_EVENT, caller: "mycl-orchestrator", detail: `${specRel}: ${lost.join(", ")}`.slice(0, 300), }); await rounds("weakened"); const independent = aborted() ? null : await independentRealAppRewrite({', ); expect(vf).toContain('return { result: independent ?? { outcome: "cannot_run", reason: "repair_changed_expectation", repairLoss: lost } };');
    expect(vf).toContain("if (run.ok) repairLoss = repairExpectationLoss(beforeRepair, specContent, specRel);");
    expect(VERIFY_REPAIR_WEAKENED_EVENT).toBe("verify-repair-weakened");
  });
});
