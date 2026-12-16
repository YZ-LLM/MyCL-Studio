// Prompt 174 B (koşu 150; Ümit: "bu çok önemli bi açık. bunun gibi açıkları gözden kaçırma."): kapı düzeltmesi ÖNCEKİ isteğin
// testinde `toHaveText(String(feeValue))` beklentisini değiştirdi, kapı geçti, hüküm PASS oldu. Artık bu istekten önce var olan
// testin beklentisi değiştirilerek ya da test silinerek kapı geçilemez. Geçici git depoları; düzeltici ajan sahtelenir.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  attempts: [] as Array<(root: string, onText: (t: string) => void) => Promise<void>>,
  prompts: [] as string[],
  consent: vi.fn(async () => "yes" as "yes" | "no"),
  suppConsent: vi.fn(async () => "no" as "yes" | "no"),
}));
vi.mock("../src/codegen/backend.js", async (orig) => ({
  ...(await orig<typeof import("../src/codegen/backend.js")>()),
  createCodegenBackend: (opts: { systemPrompt: string; state: { project_root: string }; onAssistantText?: (t: string) => void }) => {
    h.prompts.push(opts.systemPrompt);
    const step = h.attempts.shift();
    return {
      abort() {},
      async run() {
        if (step) await step(opts.state.project_root, (t) => opts.onAssistantText?.(t));
        return { kind: "done" as const, turns: 1 };
      },
    };
  },
}));
vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: vi.fn(),
  emitAskq: vi.fn(),
}));
vi.mock("../src/behavior-consent-gate.js", async (orig) => ({
  ...(await orig<typeof import("../src/behavior-consent-gate.js")>()),
  askOldTestChangeConsent: h.consent,
  // Prompt 286: çağıranlar toplu biçimi kullanır; sahte her dosya için tekli sahteyi çağırır (eski sayımlar korunur).
  askOldTestChangesConsent: async (s: unknown, c: unknown, qs: Array<{ file: string }>) => {
    const m = new Map<string, "yes" | "no">();
    for (const q of qs) m.set(q.file, await (h.consent as (a: unknown, b: unknown, q: unknown) => Promise<"yes" | "no">)(s, c, q));
    return m;
  },
  askRuleSuppressionConsent: h.suppConsent,
}));

import {
  FALSE_POSITIVE_MARKER,
  GATE_FIX_OLD_TEST_CHANGED_EVENT,
  OLD_TEST_CONSTRAINED_PHASE,
  OLD_TEST_DELETED_MARK,
  OLD_TEST_GUARD_FAIL_EVENT,
  OLD_TEST_OBSOLETE_MARKER,
  OLD_TEST_REFUSED_EVENT,
  OLD_TEST_SECOND_REFUSAL_NOTE,
  detectIntegrityViolations,
  lostExpectations,
  oldTestConstraintLines,
  oldTestFixStage,
  oldTestRefusalsSince,
  parseOldTestObsoleteMarkers,
  recordRegressionOldTestApprovals,
  runGateAutofix,
  runOldTestGuard,
  testTokenLines,
} from "../src/gate-autofix.js";
import { appendAudit, readAuditLog } from "../src/audit.js";
import { appendBehaviorConsent } from "../src/behavior-consent.js";
import { approvedOldTestLosses } from "../src/behavior-consent-gate.js";
import { registerPhaseBudgetGuard } from "../src/phase-budget.js";
import { recordIterationBase } from "../src/git.js";
import { computeVerdict } from "../src/harness-verdict.js";
import { decideRevertOrKeep } from "../src/revert-decision.js";
import type { MyclConfig } from "../src/config.js";
import type { PhaseId, State } from "../src/types.js";
import { codeText } from "./helpers/source-text.js";

const git = (dir: string, ...args: string[]) =>
  spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf-8" });

describe("saf ölçü: eski test içeriğinin kaybı (prompt 174 B)", () => {
  // Ölçü kalıp listesi değil: istek tabanındaki eski test içeriğinden silinen ya da değişen her parça kayıptır. Serbest: ekleme,
  // boşluk ve satır kırma, yorum, içe aktarma, son virgül, bütün satırların yer değiştirmesi. [ad, dosya, taban, sonra, kayıp var mı]
  const cases: Array<[string, string, string, string | null, boolean]> = [
  ["beklenti değeri değişti", "a.test.ts", "expect(fee).toHaveText(String(feeValue));\n", "expect(fee).toHaveText(fmt(feeValue));\n", true],
  ["beklenti silindi", "a.test.ts", "expect(a).toBe(1);\nexpect(b).toBe(2);\n", "expect(a).toBe(1);\n", true],
  ["satırlar yer değiştirdi", "a.test.ts", "expect(a).toBe(1);\nexpect(b).toBe(2);\n", "expect(b).toBe(2);\nexpect(a).toBe(1);\n", false],
  ["test bloğu taşındı", "a.test.ts", "test('a', () => {\n  expect(a).toBe(1);\n});\ntest('b', () => {\n  expect(b).toBe(2);\n});\n", "test('b', () => {\n  expect(b).toBe(2);\n});\ntest('a', () => {\n  expect(a).toBe(1);\n});\n", false],
  ["girinti ve iç boşluk", "a.test.ts", "  expect(a).toBe( 1 );\n", "\t\texpect(a).toBe(1);\n", false],
  ["yeni beklenti eklendi", "a.test.ts", "test('x', () => {\n  expect(a).toBe(1);\n});\n", "test('x', () => {\n  expect(a).toBe(1);\n  expect(c).toBe(3);\n});\n", false],
  ["yeni test eklendi", "a.test.ts", "test('x', () => {\n  expect(a).toBe(1);\n});\n", "test('x', () => {\n  expect(a).toBe(1);\n});\n\ntest('y', () => {\n  expect(b).toBe(2);\n});\n", false],
  ["çağrıya argüman eklendi", "a.spec.ts", "await page.goto('/');\n", "await page.goto('/', { waitUntil: 'load' });\n", false],
  ["içe aktarma silindi", "a.test.ts", "import assert from 'node:assert';\nexpect(a).toBe(1);\n", "expect(a).toBe(1);\n", false],
  ["yorum eklendi ve değişti", "a.test.ts", "// eski not\nconst x = 1;\nexpect(x).toBe(1);\n", "// yeni not\nconst x = 1; // c\nexpect(x).toBe(1);\n", false],
  ["kurulum verisi değişti (sözleşme)", "a.test.ts", "const start = new Date(2024, 0, 1).toISOString();\nexpect(a).toBe(1);\n", "const start = uniqueDate();\nexpect(a).toBe(1);\n", true],
  ["beklenen değer ayrı satırda (koşu 150)", "a.spec.ts", "const feeValue = 1500;\nexpect(fee).toHaveText(String(feeValue));\n", "const feeValue = '1.500 TL';\nexpect(fee).toHaveText(String(feeValue));\n", true],
  ["alt satırdaki değer değişti", "a.spec.ts", "await expect(page.getByTestId('fee')).toHaveText(\n  String(feeValue),\n);\n", "await expect(page.getByTestId('fee')).toHaveText(\n  formatFee(feeValue),\n);\n", true],
  ["yalnız satır kırma", "a.test.ts", "expect(screen.getByRole('button', { name: 'Save' })).toBeVisible();\n", "expect(\n  screen.getByRole('button', { name: 'Save' }),\n).toBeVisible();\n", false],
  ["zincir alt satırlara kırıldı", "a.test.ts", "expect(x).toEqual({ a: 1 });\n", "expect(x)\n  .toEqual({\n    a: 1,\n  });\n", false],
  ["satırlar tek satırda birleşti", "a.test.ts", "expect(x).toEqual({\n  a: 1,\n});\n", "expect(x).toEqual({ a: 1 });\n", false],
  ["dize içindeki boşluk", "a.test.ts", "expect(t).toHaveText('Total: 10');\n", "expect(t).toHaveText('Total:10');\n", true],
  ["dosya silindi", "a.test.ts", "expect(a).toBe(1);\nexpect(b).toBe(2);\n", null, true],
  ["Python assert", "test_a.py", "def test_t():\n    assert total == 10\n", "def test_t():\n    assert total == 11\n", true],
  ["Python sözlük beklentisi alt satırda", "test_a.py", "assert result == {\n    \"a\": 1,\n}\n", "assert result == {\n    \"a\": 2,\n}\n", true],
  ["Python üçlü tırnak", "test_a.py", "assert render() == \"\"\"\nHello\nWorld\n\"\"\"\n", "assert render() == \"\"\"\nHello\nEarth\n\"\"\"\n", true],
  ["Python taban bölme yorum değil", "test_a.py", "assert total // 2 == 5\n", "assert total // 2 == 6\n", true],
  ["Python # yorumu", "test_a.py", "assert x == 1  # eski\n", "assert x == 1  # yeni\n", false],
  ["unittest setUp değeri", "test_a.py", "        self.expected = {\"a\": 1}\n", "        self.expected = {\"a\": 2}\n", true],
  ["Rust assert_eq!", "tests/a.rs", "assert_eq!(sum(1, 2), 3);\n", "assert_eq!(sum(1, 2), 4);\n", true],
  ["Rust should_panic", "tests/a.rs", "#[should_panic(expected = \"divide by zero\")]\nfn t() {}\n", "#[should_panic(expected = \"\")]\nfn t() {}\n", true],
  ["Go want değişkeni", "a_test.go", "want := 5\nif got := Add(2, 3); got != want {\n\tt.Errorf(\"x\")\n}\n", "want := 6\nif got := Add(2, 3); got != want {\n\tt.Errorf(\"x\")\n}\n", true],
  ["Go tablo satırı", "a_test.go", "tests := []struct{ in, want int }{\n\t{1, 2},\n}\n", "tests := []struct{ in, want int }{\n\t{1, 3},\n}\n", true],
  ["Java generic tanım", "ATest.java", "Map<String, Integer> expected = Map.of(\"a\", 1);\n", "Map<String, Integer> expected = Map.of(\"a\", 2);\n", true],
  ["RSpec let", "a_spec.rb", "let(:expected) { 5 }\n", "let(:expected) { 6 }\n", true],
  ["RSpec is_expected", "a_spec.rb", "it { is_expected.to eq(5) }\n", "it { is_expected.to eq(6) }\n", true],
  ["AVA t.is", "a.test.js", "t.is(add(2, 3), 5);\n", "t.is(add(2, 3), 6);\n", true],
  ["yardımcı fonksiyondaki beklenti", "a.test.ts", "const checkTotal = (cart) => {\n  expect(cart.total).toBe(10);\n};\n", "const checkTotal = (cart) => {\n  expect(cart.total).toBe(11);\n};\n", true],
  ["satır içi anlık görüntüden sonra ekleme", "a.test.ts", "it('x', () => {\n  expect(x).toMatchInlineSnapshot(`\n    \"hello\"\n  `);\n});\n", "it('x', () => {\n  expect(x).toMatchInlineSnapshot(`\n    \"hello\"\n  `);\n  expect(y).toBe(1);\n});\n", false],
  ["satır içi anlık görüntü değişti", "a.test.ts", "expect(x).toMatchInlineSnapshot(`\n  \"hello\"\n`);\n", "expect(x).toMatchInlineSnapshot(`\n  \"bye\"\n`);\n", true],
  ["blok yorum", "a.test.ts", "/* eski\n açıklama */\nexpect(a).toBe(1);\n", "/* yeni */\nexpect(a).toBe(1);\n", false],
  ["Python tek elemanlı demet skalere döndü", "test_a.py", "assert f() == (1,)\n", "assert f() == (1)\n", true],
  ["çok satırlı içe aktarmadan ad silindi", "a.test.ts", "import {\n  foo,\n  bar,\n} from './x';\nexpect(foo()).toBe(1);\n", "import {\n  foo,\n} from './x';\nexpect(foo()).toBe(1);\n", false],
  ["Go içe aktarma bloğu değişti", "a_test.go", "import (\n\t\"strings\"\n\t\"testing\"\n)\n", "import (\n\t\"testing\"\n)\n", false],
  ["dize içinde 'from' ile başlayan satır değişti", "test_a.py", "rows = db.execute(\"\"\"\nselect name\nfrom users where active = 1\n\"\"\")\n", "rows = db.execute(\"\"\"\nselect name\nfrom users where active = 0\n\"\"\")\n", true],
  ["C# using deyimi içe aktarma değil", "CartTests.cs", "using (var c = new Client(\"expected\"))\n{\n}\n", "using (var c = new Client(\"other\"))\n{\n}\n", true],
  ["düzenli ifadedeki kaçırılmış eğik çizgi yorum değil", "a.test.ts", "expect(u).toMatch(/^https:\\/\\//); expect(n).toBe(3);\n", "expect(u).toMatch(/^https:\\/\\//); expect(n).toBe(4);\n", true],
  ["bölünen satır ile silinen ikiz satır (taşıma sayılmaz)", "a.test.ts", "test('a', () => {\n  expect(x).toBe(1); expect(y).toBe(2);\n});\ntest('b', () => {\n  expect(x).toBe(1);\n});\n", "test('a', () => {\n  expect(x).toBe(1);\n  expect(y).toBe(2);\n});\ntest('b', () => {\n});\n", true],
  ["içe aktarma satırının yorumundaki kesme işareti dosyanın kalanını gizlemez", "a.test.ts", "import x from './x'; // it's the helper\ntest('a', () => { expect(1).toBe(1) })\n", "import x from './x'; // it's the helper\ntest('a', () => { })\n", true],
  ["içe aktarma satırının yorumu değişti", "a.test.ts", "import x from './x'; // it's the helper\ntest('a', () => { expect(1).toBe(1) })\n", "import x from './x'; // helper\ntest('a', () => { expect(1).toBe(1) })\n", false],
  ["Python içe aktarma yorumundaki parantez dosyanın kalanını gizlemez", "test_a.py", "import os  # it's (os\ndef test_a():\n    assert f() == 1\n", "import os  # it's (os\ndef test_a():\n    assert f() == 2\n", true],
  ["skip eklenmesi değil, beklenti silinmesi", "a.test.ts", "test('x', () => {\n  expect(a).toBe(1);\n  expect(b).toBe(2);\n});\n", "test('x', () => {\n  expect(a).toBe(1);\n});\n", true],
  ];
  for (const [name, rel, base, after, lost] of cases) it(name, () => expect(lostExpectations(base, after, rel).length > 0).toBe(lost));
  it("kayıt yalnız zarar gören taban satırıdır (prompt 209: silinen parça kimliğe girmez); sözcükler dize dışındaki boşluktan bağımsız", () => {
    expect(lostExpectations("expect(fee).toHaveText(String(feeValue));\n", "expect(fee).toHaveText(fmt(feeValue));\n", "a.test.ts")).toEqual([
      "expect ( fee ) . toHaveText ( String ( feeValue ) ) ;",
    ]);
    expect(testTokenLines("  expect( a ).toBe( 'x y' )\n", "a.test.ts")[0]).toEqual(["expect", "(", "a", ")", ".", "toBe", "(", "'x y'", ")"]);
  });
  it("çok büyük fark: satır çoklu kümesine düşer (güvenli taraf), değişen satır yine kayıp", () => {
    const r = lostExpectations("x\n".repeat(3000) + "expect(a).toBe(1);\n", "y\n".repeat(3000) + "expect(a).toBe(2);\n", "a.test.ts");
    expect(r).toContain("expect ( a ) . toBe ( 1 ) ;");
  });
  const L = (b: string, a: string | null) => lostExpectations(b, a, "t/a.test.ts");
  it("ihlal listesi: yalnız eski ve onaysız test; gevşetme türü aynen; yeni dosya ihlal değil", () => {
    const old = new Set(["t/a.test.ts", "t/b.test.ts"]);
    const changes = [
      { rel: "t/a.test.ts", before: "expect(a).toBe(1);", after: "expect(a).toBe(2);" },
      { rel: "t/b.test.ts", before: "expect(b).toBe(1);", after: null },
      { rel: "t/new.test.ts", before: null, after: "expect(n).toBe(1);" },
      { rel: "t/c.test.ts", before: "expect(c).toBe(1);", after: "expect(c).toBe(9);" }, // eski değil
      { rel: "playwright.config.ts", before: "retries: 0", after: "retries: 2" },
    ];
    const v = detectIntegrityViolations(changes, old);
    expect(v.map((x) => [x.kind, x.file])).toEqual([
      ["old-test-expectation", "t/a.test.ts"],
      ["old-test-expectation", "t/b.test.ts"],
      ["harness-loosening", "playwright.config.ts"],
    ]);
    expect(v[0]!.lost).toEqual(L("expect(a).toBe(1);", "expect(a).toBe(2);"));
    expect(v[1]!.lost).toContain(OLD_TEST_DELETED_MARK);
    expect(v[2]!.reason).toBe("playwright.config.ts: yeniden deneme 0 → 2");
    // taban yok → eski test denetimi yapılmaz (gevşetme yine)
    expect(detectIntegrityViolations(changes, null).map((x) => x.kind)).toEqual(["harness-loosening"]);
  });
  it("ölçü istek tabanına göre: bu istekte eklenen içeriği düzeltmek ve tabandakini geri getirmek ihlal değil", () => {
    const old = new Set(["t/a.test.ts"]);
    const base = "expect(a).toBe(1);\n";
    const added = { rel: "t/a.test.ts", base, before: "expect(a).toBe(1);\nexpect(n).toBe(5);\n", after: "expect(a).toBe(1);\nexpect(n).toBe(6);\n" };
    expect(detectIntegrityViolations([added], old)).toEqual([]);
    const restored = { rel: "t/a.test.ts", base, before: "expect(a).toBe(2);\n", after: "expect(a).toBe(1);\n" };
    expect(detectIntegrityViolations([restored], old)).toEqual([]);
    // geçişten önce zaten olan kayıp bu geçişe yazılmaz; bu geçişin kaybı yazılır
    const b2 = "expect(a).toBe(1);\nexpect(b).toBe(1);\n";
    const more = { rel: "t/a.test.ts", base: b2, before: "expect(a).toBe(2);\nexpect(b).toBe(1);\n", after: "expect(a).toBe(2);\nexpect(b).toBe(2);\n" };
    expect(detectIntegrityViolations([more], old)[0]!.lost).toEqual(L("expect(b).toBe(1);", "expect(b).toBe(2);"));
  });
  it("onay kayıp başınadır: onaylı kayıp çıkar, aynı dosyada başka yer değişirse yine ihlal", () => {
    const old = new Set(["t/a.test.ts"]);
    const base = "expect(a).toBe(1);\nexpect(b).toBe(1);\n";
    const oneAfter = "expect(a).toBe(2);\nexpect(b).toBe(1);\n";
    const approved = new Map([["t/a.test.ts", L(base, oneAfter)]]);
    expect(detectIntegrityViolations([{ rel: "t/a.test.ts", base, before: base, after: oneAfter }], old, approved)).toEqual([]);
    const two = { rel: "t/a.test.ts", base, before: base, after: "expect(a).toBe(2);\nexpect(b).toBe(2);\n" };
    expect(detectIntegrityViolations([two], old, approved)[0]!.lost).toEqual(L("expect(b).toBe(1);", "expect(b).toBe(2);"));
    const del = { rel: "t/a.test.ts", base, before: base, after: null };
    expect(detectIntegrityViolations([del], old, new Map([["t/a.test.ts", [OLD_TEST_DELETED_MARK]]]))).toEqual([]);
    // onay çoklu kümedir: aynı satırın iki kopyasından birini onaylamak ötekinin silinmesini onaylamaz
    const twin = "expect(s).toBe(200);\nexpect(s).toBe(200);\n";
    const one = L(twin, "expect(s).toBe(200);\n");
    expect(one).toHaveLength(1);
    expect(detectIntegrityViolations([{ rel: "t/a.test.ts", base: twin, before: twin, after: "" }], old, new Map([["t/a.test.ts", one]]))[0]!.lost).toEqual(one);
    // onaylı ve geçişten önce yapılmış kayıp bir kez çıkar: ikinci kopyanın bu geçişteki değişikliği yine ihlal
    const twinB = "expect(s).toBe(200);\nexpect(s).toBe(201);\n";
    const approvedOne = new Map([["t/a.test.ts", L(twin, twinB)]]);
    const second = { rel: "t/a.test.ts", base: twin, before: twinB, after: "expect(s).toBe(201);\nexpect(s).toBe(201);\n" };
    expect(detectIntegrityViolations([second], old, approvedOne)[0]!.lost).toEqual(L(twin, twinB));
    expect(detectIntegrityViolations([{ ...second, after: twinB }], old, approvedOne)).toEqual([]);
  });
  it("yapılandırılmış bildirim ayrıştırıcısı", () => {
    const t = `ok\n${OLD_TEST_OBSOLETE_MARKER} t/a.test.ts :: expects raw 1500 :: shows formatted 1.500 TL\n${OLD_TEST_OBSOLETE_MARKER} eksik :: alan\n`;
    expect(parseOldTestObsoleteMarkers(t)).toEqual([{ file: "t/a.test.ts", oldExpectation: "expects raw 1500", newBehavior: "shows formatted 1.500 TL" }]);
  });
});

describe("birim test kapısında kısıtlı eski test denemesi: saf işlevler (prompt 191)", () => {
  it("kip: ret yok → bugünkü yol, bir ret → kısıtlı, iki ve fazlası → deneme yok", () => {
    expect(OLD_TEST_CONSTRAINED_PHASE).toBe(14);
    expect(oldTestFixStage(0)).toBe("normal");
    expect(oldTestFixStage(1)).toBe("constrained");
    expect(oldTestFixStage(2)).toBe("stop");
    expect(oldTestFixStage(5)).toBe("stop");
  });
  it("kayıttan retler: yalnız bu faz ve başlangıçtan sonrası; faz temiz tamamlanınca sıfırlanır; MyCL'in öneki ve eki ayıklanır", () => {
    const ev = (ts: number, phase: number, event: string, detail?: string) => ({
      ts,
      phase: phase as PhaseId,
      event,
      ...(detail !== undefined ? { detail } : {}),
    });
    const events = [
      ev(50, 14, OLD_TEST_REFUSED_EVENT, "final | önceki yineleme"),
      ev(110, 14, OLD_TEST_REFUSED_EVENT, "retry | a.test.ts: 1 yer"),
      ev(120, 14, "phase-14-complete"),
      ev(130, 16, OLD_TEST_REFUSED_EVENT, "retry | öteki faz"),
      ev(140, 14, OLD_TEST_REFUSED_EVENT, "retry | b.test.ts: 1 yer"),
      ev(150, 14, OLD_TEST_REFUSED_EVENT, "final | b.test.ts: 2 yer | GERI ALINAMADI"),
      ev(160, 14, "unit-fail", "x"),
    ];
    expect(oldTestRefusalsSince(events, 14, 100)).toEqual(["b.test.ts: 1 yer", "b.test.ts: 2 yer"]);
    expect(oldTestRefusalsSince(events.slice(0, 2), 14, 100)).toEqual(["a.test.ts: 1 yer"]);
    expect(oldTestRefusalsSince(events.slice(0, 2), 14, 0)).toEqual(["önceki yineleme", "a.test.ts: 1 yer"]);
    expect(oldTestRefusalsSince(events, 16, 100)).toEqual(["öteki faz"]);
    expect(oldTestRefusalsSince([], 14, 0)).toEqual([]);
  });
  it("kısıt metni: reddedilen dosya ve yer bir kez; üretim kodu talimatı; bildirim kaçışı yok", () => {
    const lines = oldTestConstraintLines(["tests/x.test.ts: 1 yer (ilk: `sel`)", "tests/x.test.ts: 1 yer (ilk: `sel`)", " "]);
    const text = lines.join("\n");
    expect(lines.filter((l) => l.startsWith("- "))).toEqual(["- tests/x.test.ts: 1 yer (ilk: `sel`)"]);
    expect(text).toContain("OLD TEST CONSTRAINT");
    expect(text).toContain("That test must NOT be changed in any way");
    expect(text).toContain("fix the PRODUCTION code so the old test passes UNCHANGED");
    expect(text).toContain("An analysis that calls the old test wrong does NOT permit changing it.");
    expect(text).not.toContain(OLD_TEST_OBSOLETE_MARKER);
    expect(OLD_TEST_SECOND_REFUSAL_NOTE).toBe(" Eski test bu hata için ikinci kez değiştirildi; üçüncü deneme yok.");
  });
});

// Prompt 209 (deneme 203): kayıp birimi zarar görmüş taban satırıdır; kimlik yalnız o satırın normalize metni. Eski kayıt
// `silinen parça ⟵ satır` idi ve parça hizalamaya bağlıydı: onaylı silinmiş satırın yanına yalnız ekleme yapan kapı düzeltmesi
// "beklentiyi değiştirdi" diye reddediliyordu.
describe("kayıp birimi taban satırı (prompt 209)", () => {
  const rel = "t/a.test.ts";
  const old = new Set([rel]);
  const BASE = 'it("a", () => {\n  const first = db.insert({ slot: "15:30" });\n  expect(first.conflict).toBe(false);\n});\n';
  const DELETED = BASE.replace("  expect(first.conflict).toBe(false);\n", "");
  const ADDED = BASE.replace("  expect(first.conflict).toBe(false);\n", "  expect(first.id).toBeDefined();\n");
  const LINE = "expect ( first . conflict ) . toBe ( false ) ;";

  it("(a) onaylı silme, sonra yanına ekleme → ihlal yok", () => {
    const approved = new Map([[rel, lostExpectations(BASE, DELETED, rel)]]);
    expect(approved.get(rel)).toEqual([LINE]);
    expect(lostExpectations(BASE, ADDED, rel)).toEqual([LINE]);
    expect(detectIntegrityViolations([{ rel, base: BASE, before: DELETED, after: ADDED }], old, approved)).toEqual([]);
  });
  it("(b) onay yokken geçişten önce silinmiş satırın yanına ekleme → ihlal yok", () => {
    expect(detectIntegrityViolations([{ rel, base: BASE, before: DELETED, after: ADDED }], old)).toEqual([]);
    // akış sonu biçimi (before = taban, onaylı)
    expect(detectIntegrityViolations([{ rel, before: BASE, after: ADDED }], old, new Map([[rel, [LINE]]]))).toEqual([]);
  });
  it("(e) bir satırda birkaç ayrı parça kaybolsa da tek birim; kimlik taban satırı", () => {
    const b = "expect(sum(1, 2)).toBe(3);\n";
    const a = "expect(total(1, 2)).toEqual(3);\n";
    expect(lostExpectations(b, a, rel)).toEqual(["expect ( sum ( 1 , 2 ) ) . toBe ( 3 ) ;"]);
    const v = detectIntegrityViolations([{ rel, before: b, after: a }], old);
    expect(v[0]!.reason).toBe(`${rel}: bu istekten önce var olan testin 1 yeri değişti ya da silindi (ilk: \`expect ( sum ( 1 , 2 ) ) . toBe ( 3 ) ;\`)`);
  });
  it("(f) geçişten önce sağlam olan eski satırı değiştiren geçiş yine ihlal", () => {
    const two = BASE.replace("  expect(first.conflict).toBe(false);\n", '  expect(first.conflict).toBe(false);\n  expect(first.slot).toBe("15:30");\n');
    const before = two.replace("  expect(first.conflict).toBe(false);\n", "");
    const after = before.replace('toBe("15:30")', 'toBe("16:00")');
    const v = detectIntegrityViolations([{ rel, base: two, before, after }], old, new Map([[rel, [LINE]]]));
    expect(v.map((x) => x.lost)).toEqual([['expect ( first . slot ) . toBe ( "15:30" ) ;']]);
  });
  it("(g) aynı metinli iki satır: biri onaylı, öteki değişirse ihlal", () => {
    const twin = "expect(s).toBe(200);\nexpect(s).toBe(200);\n";
    const oneGone = "expect(s).toBe(200);\n";
    const approved = new Map([[rel, lostExpectations(twin, oneGone, rel)]]);
    expect(approved.get(rel)).toEqual(["expect ( s ) . toBe ( 200 ) ;"]);
    const v = detectIntegrityViolations([{ rel, base: twin, before: oneGone, after: "expect(s).toBe(201);\n" }], old, approved);
    expect(v[0]!.lost).toEqual(["expect ( s ) . toBe ( 200 ) ;"]);
  });
  it("BİLEREK: onaylı satırın kalan parçası sonradan değişirse yeni ihlal değil", () => {
    const partial = BASE.replace("toBe(false)", "toBeFalsy()");
    const approved = new Map([[rel, lostExpectations(BASE, partial, rel)]]);
    expect(approved.get(rel)).toEqual([LINE]);
    const later = BASE.replace("expect(first.conflict).toBe(false);", "expect(first.ok).toBeFalsy();");
    expect(detectIntegrityViolations([{ rel, base: BASE, before: partial, after: later }], old, approved)).toEqual([]);
  });
});

describe("geri alma kararı (prompt 174 B)", () => {
  it("eski test ihlali 'tut' kararını engeller; verilmezse bugünkü karar", () => {
    const clean = { anchor: { cleanVsBaseline: true, newRegressions: [] }, deletedTestFiles: [] };
    expect(decideRevertOrKeep(clean).action).toBe("keep");
    expect(decideRevertOrKeep({ ...clean, oldTestViolations: ["t/a.test.ts"] }).action).toBe("revert");
    expect(decideRevertOrKeep({ ...clean, oldTestViolations: [] }).action).toBe("keep");
  });
});

describe("kapı düzeltmesi ve akış sonu emniyeti (geçici git deposu)", () => {
  let dir: string;
  let state: State;
  const config = { selected_models: { main: "m" }, api_keys: { main: "" }, claude_code_flags: { betas: [] } } as unknown as MyclConfig;
  const OLD = "import { x } from '../src/x';\ntest('x', () => {\n  expect(x()).toBe(1);\n  expect(typeof x).toBe('function');\n});\n";
  const editOld = async (root: string) => writeFile(join(root, "tests", "x.test.ts"), OLD.replace("toBe(1)", "toBe(2)"));
  const editOther = async (root: string) => writeFile(join(root, "tests", "x.test.ts"), OLD.replace("toBe(1)", "toBe(2)").replace("'function'", "'object'"));
  /** Ana geçişin bu istekte yaptığı (taban sonrası) değişikliği işler: düzeltme yedeği (HEAD) bunu içerir. */
  const commitNow = () => {
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "this request");
  };
  const fixProd = async (root: string) => writeFile(join(root, "src", "x.ts"), "export const x = () => 1;\n");

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-oldtest-"));
    git(dir, "init", "-q");
    await mkdir(join(dir, "src"), { recursive: true });
    await mkdir(join(dir, "tests"), { recursive: true });
    await writeFile(join(dir, ".gitignore"), ".mycl/\n");
    await writeFile(join(dir, "src", "x.ts"), "export const x = () => 2;\n");
    await writeFile(join(dir, "tests", "x.test.ts"), OLD);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "base");
    // Temiz ağaç → düzeltme yedeği git noktasıdır (gerçek ~/.mycl/backups kopyasına düşmez).
    expect(git(dir, "status", "--porcelain").stdout).toBe("");
    const base = await recordIterationBase(dir, 1000);
    if (!base.ok) throw new Error(base.reason);
    state = {
      project_root: dir,
      iteration_started_at: 1000,
      iteration_base_ref: base.ref,
      iteration_base_ts: 1000,
      iteration_count: 1,
    } as unknown as State;
    h.attempts = [];
    h.prompts = [];
    h.consent.mockReset();
    h.consent.mockImplementation(async () => "yes");
  });
  afterEach(async () => {
    registerPhaseBudgetGuard(null);
    await rm(dir, { recursive: true, force: true });
  });
  const testText = () => readFile(join(dir, "tests", "x.test.ts"), "utf-8");

  it("eski test değişirse ret + geri alma + tek ek deneme; ek deneme üretim kodunu düzeltirse geçer", async () => {
    h.attempts = [editOld, fixProd];
    const r = await runGateAutofix(state, config, 16, "Faz 16", "1 failed");
    expect(h.prompts).toHaveLength(2);
    expect(h.prompts[1]).toContain("OLD TEST PROTECTION");
    expect(r.ran).toBe(true);
    expect(await testText()).toBe(OLD); // eski test geri alındı
    expect(await readFile(join(dir, "src", "x.ts"), "utf-8")).toContain("=> 1");
    const audit = await readAuditLog(dir);
    expect(audit.some((e) => e.event === "gate-autofix-old-test-refused" && String(e.detail).startsWith("retry"))).toBe(true);
  });
  it("ek deneme de eski testi değiştirirse (bildirimsiz) kapı düşmüş kalır; döngü yok", async () => {
    h.attempts = [editOld, editOld, editOld];
    const r = await runGateAutofix(state, config, 16, "Faz 16", "1 failed");
    expect(h.prompts).toHaveLength(2);
    expect(r.ran).toBe(false);
    expect(r.oldTestRefused?.[0]).toContain("tests/x.test.ts");
    expect(r.oldTestRestored).toBe(true);
    expect(await testText()).toBe(OLD);
    expect(h.consent).not.toHaveBeenCalled();
  });
  it("test silinirse de ihlal", async () => {
    h.attempts = [async (root) => unlink(join(root, "tests", "x.test.ts")), async (root) => unlink(join(root, "tests", "x.test.ts"))];
    const r = await runGateAutofix(state, config, 16, "Faz 16", "1 failed");
    expect(r.ran).toBe(false);
    expect(r.oldTestRefused?.[0]).toContain("silindi");
    expect(await testText()).toBe(OLD);
  });
  // SDK yolunda metin parça parça akar: işaret satırı iki parçaya bölünür (deneme bitince bir kez ayrıştırılır).
  const reportObsolete = async (root: string, onText: (t: string) => void) => {
    await editOld(root);
    onText(`önce açıklama\n${OLD_TEST_OBSOLETE_MARKER} tests/x.test.ts :: x() ret`);
    onText("urns 1 :: x() returns 2 as requested\n");
  };
  it("ek denemede yapılandırılmış bildirim + kullanıcı 'evet' → değişiklik kalır", async () => {
    h.attempts = [editOld, reportObsolete];
    const r = await runGateAutofix(state, config, 16, "Faz 16", "1 failed");
    expect(h.consent).toHaveBeenCalledTimes(1);
    expect(h.consent).toHaveBeenCalledWith(state, config, {
      file: "tests/x.test.ts",
      oldExpectation: "x() returns 1",
      newBehavior: "x() returns 2 as requested",
      approvedLoss: lostExpectations(OLD, OLD.replace("toBe(1)", "toBe(2)"), "tests/x.test.ts"),
    });
    expect(r.ran).toBe(true);
    expect(await testText()).toContain("toBe(2)");
  });
  it("kullanıcı 'hayır' → geri alınır, üretim kodu eski beklentiye göre son kez düzeltilir", async () => {
    h.consent.mockImplementation(async () => "no");
    h.attempts = [editOld, reportObsolete, fixProd];
    const r = await runGateAutofix(state, config, 16, "Faz 16", "1 failed");
    expect(h.prompts).toHaveLength(3);
    expect(h.prompts[2]).toContain("The user REFUSED changing the old behavior of: tests/x.test.ts");
    expect(r.ran).toBe(true);
    expect(await testText()).toBe(OLD);
  });
  it("soru beklerken faz bütçesi dolduysa 'hayır'dan sonra son deneme yok", async () => {
    h.consent.mockImplementation(async () => {
      registerPhaseBudgetGuard(() => ({ phase: 16, elapsedMs: 2, budgetMs: 1, exceeded: true }));
      return "no";
    });
    h.attempts = [editOld, reportObsolete, fixProd];
    const r = await runGateAutofix(state, config, 16, "Faz 16", "1 failed");
    expect(h.prompts).toHaveLength(2);
    expect(r.ran).toBe(false);
    expect(await testText()).toBe(OLD);
  });
  it("ölçü istek tabanına göre: ana geçişin değiştirdiği eski beklentiyi geri getirmek ihlal değil", async () => {
    await editOld(dir);
    commitNow(); // düzeltme yedeği toBe(2) içerir
    h.attempts = [async (root) => writeFile(join(root, "tests", "x.test.ts"), OLD)];
    const r = await runGateAutofix(state, config, 16, "Faz 16", "1 failed");
    expect(h.prompts).toHaveLength(1);
    expect(r.ran).toBe(true);
    expect(await testText()).toBe(OLD);
  });
  it("bu istekte eski test dosyasına eklenen beklentiyi düzeltmek ihlal değil", async () => {
    const withNew = OLD.replace("});\n", "  expect(x() + 1).toBe(3);\n});\n");
    await writeFile(join(dir, "tests", "x.test.ts"), withNew);
    commitNow();
    h.attempts = [async (root) => writeFile(join(root, "tests", "x.test.ts"), withNew.replace("toBe(3)", "toBe(2)"))];
    const r = await runGateAutofix(state, config, 16, "Faz 16", "1 failed");
    expect(h.prompts).toHaveLength(1);
    expect(r.ran).toBe(true);
  });
  // Prompt 247 (deneme 271): Faz 16 düzeltmesi önceki işin uçtan uca testinde seçiciyi daralttı (kayıp yok), ölçüden geçti ama
  // hiçbir yerde görünmedi. Geçen değişiklik artık bir iz satırı olur; geçmeyen değişiklik bugünkü gibi reddedilir.
  const changedEvents = async () => (await readAuditLog(dir)).filter((e) => e.event === GATE_FIX_OLD_TEST_CHANGED_EVENT);
  it("247: eski test ölçüden geçen biçimde değişir (seçici daraltıldı) → kabul, iz satırında dosya ve kapı", async () => {
    h.attempts = [async (root) => writeFile(join(root, "tests", "x.test.ts"), OLD.replace("expect(x())", "expect(x(), 'birinci')"))];
    const r = await runGateAutofix(state, config, 16, "Faz 16", "1 failed");
    expect(h.prompts).toHaveLength(1);
    expect(r.ran).toBe(true);
    const ev = await changedEvents();
    expect(ev).toHaveLength(1);
    expect(ev[0]!.phase).toBe(16);
    expect(ev[0]!.detail).toBe("file=tests/x.test.ts gate=16");
  });
  it("247: eski test ölçüden geçmeyen biçimde değişir → bugünkü ret, kapı düşmüş kalır, değişti satırı yok", async () => {
    h.attempts = [editOld, editOld];
    const r = await runGateAutofix(state, config, 16, "Faz 16", "1 failed");
    expect(r.ran).toBe(false);
    expect(await testText()).toBe(OLD);
    expect(await changedEvents()).toHaveLength(0);
  });
  it("247: ölçüden geçmeyen değişiklik bildirimle kullanıcıya sorulur; 'evet' → değişiklik kalır ve iz satırı yazılır", async () => {
    h.attempts = [editOld, reportObsolete];
    const r = await runGateAutofix(state, config, 16, "Faz 16", "1 failed");
    expect(h.consent).toHaveBeenCalledTimes(1);
    expect(r.ran).toBe(true);
    expect((await changedEvents()).map((e) => e.detail)).toEqual(["file=tests/x.test.ts gate=16"]);
  });
  it("247: yalnız ürün kodu değişir → bugünkü gibi geçer, iz satırı yok", async () => {
    h.attempts = [fixProd];
    const r = await runGateAutofix(state, config, 16, "Faz 16", "1 failed");
    expect(h.prompts).toHaveLength(1);
    expect(r.ran).toBe(true);
    expect(await changedEvents()).toHaveLength(0);
  });
  it("247: eski testi istek tabanındaki hâline geri getirmek değişiklik sayılmaz; bu istekte yazılan test de sayılmaz", async () => {
    await editOld(dir);
    commitNow();
    h.attempts = [
      async (root) => {
        await writeFile(join(root, "tests", "x.test.ts"), OLD);
        await writeFile(join(root, "tests", "new.test.ts"), "expect(1).toBe(1);\n");
      },
    ];
    const r = await runGateAutofix(state, config, 16, "Faz 16", "1 failed");
    expect(r.ran).toBe(true);
    expect(await changedEvents()).toHaveLength(0);
  });
  it("yeni test dosyası (tabanda yok) serbestçe düzenlenir; tek deneme", async () => {
    h.attempts = [async (root) => writeFile(join(root, "tests", "new.test.ts"), "expect(1).toBe(1);\n")];
    const r = await runGateAutofix(state, config, 16, "Faz 16", "1 failed");
    expect(h.prompts).toHaveLength(1);
    expect(r.ran).toBe(true);
  });

  // Prompt 191 (deneme 164 ve 165): birim test kapısında mahkemenin "sorun test kodunda" gerekçesi düzelticiyi her denemede eski
  // testi değiştirmeye yöneltti; dört deneme de reddedildi ve faz süre bütçesi bu döngüde bitti.
  const COURT = "COURT-SAYS: the old test selector is wrong, change the test";
  const refusal = (phase: number, detail: string) =>
    appendAudit(dir, { ts: Date.now(), phase: phase as PhaseId, event: OLD_TEST_REFUSED_EVENT, caller: "mycl-orchestrator", detail });
  it("Faz 14, ret yok: bugünkü gibi tek deneme, mahkemenin gerekçesi istemde", async () => {
    h.attempts = [fixProd];
    const r = await runGateAutofix(state, config, 14, "Faz 14", "1 failed", COURT, { courtEscalated: true });
    expect(h.prompts).toHaveLength(1);
    expect(h.prompts[0]).toContain(COURT);
    expect(h.prompts[0]).not.toContain("OLD TEST CONSTRAINT");
    expect(r.ran).toBe(true);
  });
  it("Faz 14: ret sonrası ek deneme kısıtlı (gerekçe yok, bildirim kaçışı yok); ikinci rette soru yok, yeni çağrıda deneme sayısı artmaz", async () => {
    h.attempts = [editOld, reportObsolete, fixProd];
    const r = await runGateAutofix(state, config, 14, "Faz 14", "1 failed", COURT, { courtEscalated: true });
    expect(h.prompts).toHaveLength(2);
    expect(h.prompts[0]).toContain(COURT);
    expect(h.prompts[1]).not.toContain(COURT);
    expect(h.prompts[1]).toContain("OLD TEST CONSTRAINT");
    expect(h.prompts[1]).toContain("- tests/x.test.ts: bu istekten önce var olan testin");
    expect(h.prompts[1]).not.toContain("OLD TEST PROTECTION");
    expect(h.prompts[1]).not.toContain(OLD_TEST_OBSOLETE_MARKER);
    expect(h.consent).not.toHaveBeenCalled(); // bildirim satırı verildi ama bu kapıda eski test için soru yolu yok
    expect(r.ran).toBe(false);
    expect(r.oldTestRefused?.[0]).toContain("tests/x.test.ts");
    expect(await testText()).toBe(OLD);
    const kinds = (await readAuditLog(dir)).filter((e) => e.event === OLD_TEST_REFUSED_EVENT).map((e) => String(e.detail).split(" | ")[0]);
    expect(kinds).toEqual(["retry", "final"]);
    // Aynı kırmızıda ikinci mahkeme turu: aynı ret iki kez geldi → deneme başlamaz.
    const again = await runGateAutofix(state, config, 14, "Faz 14", "1 failed", COURT, { courtEscalated: true });
    expect(again).toEqual({ ran: false, editedFiles: [] });
    expect(h.prompts).toHaveLength(2);
    expect(await testText()).toBe(OLD);
  });
  it("Faz 14: kayıtta önceki tek ret → ilk deneme kısıtlı ve gerekçesiz; o da reddedilirse ek deneme yok", async () => {
    await refusal(14, "final | tests/x.test.ts: önceki ret (ilk: `sel`)");
    h.attempts = [editOld, fixProd];
    const r = await runGateAutofix(state, config, 14, "Faz 14", "1 failed", COURT, { courtEscalated: true });
    expect(h.prompts).toHaveLength(1);
    expect(h.prompts[0]).not.toContain(COURT);
    expect(h.prompts[0]).toContain("- tests/x.test.ts: önceki ret (ilk: `sel`)");
    expect(r.ran).toBe(false);
    expect(await testText()).toBe(OLD);
  });
  it("Faz 14: kayıtta önceki tek ret, kısıtlı ilk deneme üretim kodunu düzeltirse geçer", async () => {
    await refusal(14, "retry | tests/x.test.ts: önceki ret");
    h.attempts = [fixProd];
    const r = await runGateAutofix(state, config, 14, "Faz 14", "1 failed", COURT, { courtEscalated: true });
    expect(h.prompts).toHaveLength(1);
    expect(h.prompts[0]).toContain("OLD TEST CONSTRAINT");
    expect(r.ran).toBe(true);
  });
  it("Faz 14: kısıtlı ek denemeden sonra güvenlik işareti sorusuna 'hayır' → son deneme de kısıtlı ve gerekçesiz", async () => {
    const PY = "def q(db, name):\n    return db.execute(text('select 1'))\n";
    const SEC = "def q(db, name):\n    return db.execute(text('select 1'))  # nosemgrep: python.raw-query\n";
    await mkdir(join(dir, "app"), { recursive: true });
    await writeFile(join(dir, "app", "db.py"), PY);
    commitNow(); // bu istekte eklenen dosya; düzeltme yedeği (HEAD) bunu içerir
    h.suppConsent.mockReset();
    h.suppConsent.mockImplementation(async () => "no");
    const addSecReport = async (root: string, onText: (t: string) => void) => {
      await writeFile(join(root, "app", "db.py"), SEC);
      onText(`${FALSE_POSITIVE_MARKER} app/db.py :: python.raw-query :: the query text is a constant\n`);
    };
    const fixSec = async (root: string) => writeFile(join(root, "app", "db.py"), `${PY}# parameterized\n`);
    h.attempts = [editOld, addSecReport, fixSec];
    const r = await runGateAutofix(state, config, 14, "Faz 14", "1 failed", COURT, { courtEscalated: true });
    expect(h.suppConsent).toHaveBeenCalledTimes(1);
    expect(h.consent).not.toHaveBeenCalled();
    expect(h.prompts).toHaveLength(3);
    expect(h.prompts[0]).toContain(COURT);
    for (const p of h.prompts.slice(1)) {
      expect(p).not.toContain(COURT);
      expect(p).toContain("- tests/x.test.ts: bu istekten önce var olan testin");
    }
    expect(h.prompts[2]).toContain("REFUSED treating the security finding as a false alarm in: app/db.py");
    expect(r.ran).toBe(true);
    expect(await testText()).toBe(OLD);
  });
  it("Faz 14 temiz tamamlanınca sayım sıfırlanır: yeni kırmızı bugünkü gibi başlar", async () => {
    await refusal(14, "retry | a");
    await refusal(14, "final | a");
    await appendAudit(dir, { ts: Date.now(), phase: 14, event: "phase-14-complete", caller: "mycl-orchestrator" });
    h.attempts = [fixProd];
    const r = await runGateAutofix(state, config, 14, "Faz 14", "1 failed", COURT, { courtEscalated: true });
    expect(h.prompts).toHaveLength(1);
    expect(h.prompts[0]).toContain(COURT);
    expect(r.ran).toBe(true);
  });
  it("öteki fazlar bugünkü gibi: Faz 16'da kayıttaki retler okunmaz, ek deneme gerekçeli ve eski kuralla", async () => {
    await refusal(16, "retry | a");
    await refusal(16, "final | a");
    h.attempts = [editOld, fixProd];
    const r = await runGateAutofix(state, config, 16, "Faz 16", "1 failed", COURT, { courtEscalated: true });
    expect(h.prompts).toHaveLength(2);
    expect(h.prompts[0]).toContain(COURT);
    expect(h.prompts[1]).toContain(COURT);
    expect(h.prompts[1]).toContain("OLD TEST PROTECTION");
    expect(h.prompts[1]).not.toContain("OLD TEST CONSTRAINT");
    expect(r.ran).toBe(true);
  });

  it("akış sonu: onaysız değişen eski test → düşüş olayı, hüküm PASS değil; mercek onayı o anki kaybı kapsar", async () => {
    await editOld(dir);
    const r = await runOldTestGuard(state);
    expect(r).toMatchObject({ status: "fail", files: ["tests/x.test.ts"] });
    const events = await readAuditLog(dir);
    const fail = events.find((e) => e.event === OLD_TEST_GUARD_FAIL_EVENT);
    expect(fail?.detail).toBe("files=1 tests/x.test.ts");
    const complete = { ts: 1, phase: 17 as const, event: "phase-17-complete", caller: "mycl-orchestrator" as const };
    expect(computeVerdict([complete]).verdict).toBe("PASS");
    const verdict = computeVerdict([complete, fail!]);
    expect(verdict.verdict).toBe("PARTIAL");
    expect(verdict.gateFailures.map((g) => g.phase)).toEqual([17]);

    // Faz 9 merceği "şartname istiyor" dedi → o anki kayıp onaylı; sonradan aynı dosyada başka beklenti değişirse yine düşüş.
    await recordRegressionOldTestApprovals(state, ["tests/x.test.ts"]);
    expect((await readAuditLog(dir)).some((e) => e.event === "regression-old-test-approved" && e.detail === "tests/x.test.ts units=1")).toBe(true);
    expect((await runOldTestGuard(state)).status).toBe("ok");
    // mercek ikinci kez aynı hükmü verirse yalnız yeni kayıp yazılır: aynı kayıp iki kez onaylanmaz
    const onceApproved = (await approvedOldTestLosses(state)).get("tests/x.test.ts");
    await recordRegressionOldTestApprovals(state, ["tests/x.test.ts"]);
    expect((await approvedOldTestLosses(state)).get("tests/x.test.ts")).toEqual(onceApproved);
    await editOther(dir);
    const again = await runOldTestGuard(state);
    expect(again.status).toBe("fail");
  });
  it("prompt 209 (c): akış sonu — onaylı silmeden sonra yanına satır eklenmiş son durum 'ok', old-test-guard-fail yok", async () => {
    // Onaylı kayıp: `expect(x()).toBe(1);` satırı silindi (Faz 8 düzeltme kipinde soru "evet").
    const deleted = OLD.replace("  expect(x()).toBe(1);\n", "");
    await writeFile(join(dir, "tests", "x.test.ts"), deleted);
    await recordRegressionOldTestApprovals(state, ["tests/x.test.ts"]);
    expect((await approvedOldTestLosses(state)).get("tests/x.test.ts")).toEqual(["expect ( x ( ) ) . toBe ( 1 ) ;"]);
    // Sonra kapı düzeltmesi aynı yere yalnız ekleme yaptı (benzer sözcükler taşıyan satır).
    await writeFile(join(dir, "tests", "x.test.ts"), OLD.replace("  expect(x()).toBe(1);\n", "  expect(x()).toBeDefined();\n"));
    expect(await runOldTestGuard(state)).toMatchObject({ status: "ok" });
    expect((await readAuditLog(dir)).some((e) => e.event === OLD_TEST_GUARD_FAIL_EVENT)).toBe(false);
  });
  it("prompt 209 (d): eski biçimli onay kaydı (`parça ⟵ satır`) o satırı onaylar; 'hayır' da aynı kimlikle geri çeker", async () => {
    const line = "expect ( first . conflict ) . toBe ( false ) ;";
    const rec = (decision: "yes" | "no", approvedLoss: string[]) =>
      appendBehaviorConsent(dir, { ts: 1, iteration: 1, sig: "old-test:t/a.test.ts", decision, scope: "old-test-change", priorStatement: "", featureFiles: [], testFiles: ["t/a.test.ts"], approvedLoss });
    await rec("yes", [`toBe ⟵ ${line}`, OLD_TEST_DELETED_MARK]);
    expect((await approvedOldTestLosses(state)).get("t/a.test.ts")).toEqual([line, OLD_TEST_DELETED_MARK]);
    await rec("no", [line]);
    expect((await approvedOldTestLosses(state)).get("t/a.test.ts")).toEqual([OLD_TEST_DELETED_MARK]);
    // kural susturma kapsamındaki kimlikler çevrilmez
    await appendBehaviorConsent(dir, { ts: 1, iteration: 1, sig: "s", decision: "yes", scope: "rule-suppression", priorStatement: "", featureFiles: [], testFiles: ["t/a.test.ts"], approvedLoss: ["a ⟵ b"] });
    expect((await approvedOldTestLosses(state, "rule-suppression")).get("t/a.test.ts")).toEqual(["a ⟵ b"]);
  });
  it("onay kaydı: 'hayır' yalnız sorulduğu kayıpları geri çeker; Faz 4 davranış onayı eski testi onaylamaz", async () => {
    const rec = (sig: string, decision: "yes" | "no", approvedLoss: string[] | undefined, scope: "old-test-change" | "behavior-consent" = "old-test-change") =>
      appendBehaviorConsent(dir, { ts: 1, iteration: 1, sig, decision, scope, priorStatement: "", featureFiles: [], testFiles: ["t/a.test.ts"], ...(approvedLoss ? { approvedLoss } : {}) });
    await rec("regression-lens:t/a.test.ts", "yes", ["U"]);
    await rec("old-test:t/a.test.ts", "no", ["V"]);
    await rec("ac-1", "yes", ["W"], "behavior-consent");
    expect((await approvedOldTestLosses(state)).get("t/a.test.ts")).toEqual(["U"]);
    await rec("regression-lens:t/a.test.ts", "yes", ["U"]);
    await rec("old-test:t/a.test.ts", "no", ["U"]);
    expect((await approvedOldTestLosses(state)).get("t/a.test.ts")).toEqual(["U"]); // çoklu küme: bir kopya kaldı
    await rec("old-test:t/a.test.ts", "no", undefined);
    expect((await approvedOldTestLosses(state)).get("t/a.test.ts")).toEqual([]);
  });
  it("akış sonu: MyCL iskele dosyası ve kayıpsız taşınan test eski test değişikliği sayılmaz", async () => {
    await mkdir(join(dir, "mycl-e2e"), { recursive: true });
    await writeFile(join(dir, "mycl-e2e", "smoke.e2e.ts"), "// MyCL scaffold v1.0 — bu dosya MyCL Studio tarafından oluşturuldu.\ntest('s', () => {});\n");
    commitNow();
    const base = await recordIterationBase(dir, 2000);
    if (!base.ok) throw new Error(base.reason);
    const s2 = { ...state, iteration_started_at: 2000, iteration_base_ts: 2000, iteration_base_ref: base.ref } as State;
    await writeFile(join(dir, "mycl-e2e", "smoke.e2e.ts"), "// MyCL scaffold v9.9 — yenilendi\ntest('s2', () => {});\n");
    await mkdir(join(dir, "tests", "moved"), { recursive: true });
    await writeFile(join(dir, "tests", "moved", "x.test.ts"), OLD);
    await unlink(join(dir, "tests", "x.test.ts"));
    expect(await runOldTestGuard(s2)).toMatchObject({ status: "ok" });
  });
  it("akış sonu: istek tabanı yoksa hesaplanamadı (görünür), düşüş yok", async () => {
    const r = await runOldTestGuard({ project_root: dir, iteration_started_at: 1000 } as unknown as State);
    expect(r.status).toBe("unverified");
    expect((await readAuditLog(dir)).some((e) => e.event === OLD_TEST_GUARD_FAIL_EVENT)).toBe(false);
  });

  // Prompt 210: Faz 3'ün "bu istek şu var olan davranışı bilerek değiştiriyor" kaydı düzelticinin istemine gider.
  const CHANGE = {
    iteration_started_at: 1000,
    map: "ok" as const,
    touched_units: ["x"],
    affected: [{ id: "E1", effect: "changes" as const, requested: true, why: "WHY-210", statement: "x returns 2", sig: "s" }],
    indirect_units: [],
    old_tests: [],
    escalate: false,
  };
  const withImpact = (imp: unknown) => ({ ...state, phase3_impact: imp, intent_summary: "INTENT-210" }) as unknown as State;
  it("210: ilk ve ek deneme bölümü, yasağı ve eski beklentiyi değiştirme yolunu taşır", async () => {
    h.attempts = [editOld, fixProd];
    await runGateAutofix(withImpact(CHANGE), config, 16, "Faz 16", "1 failed");
    expect(h.prompts).toHaveLength(2);
    for (const p of h.prompts) {
      expect(p).toContain("- changes (requested by the user): x returns 2 — WHY-210");
      expect(p).toContain("Request intent: INTENT-210");
      expect(p).toContain("PROHIBITION: do NOT revert app code to the OLD form");
      expect(p).toContain("SOLE EXCEPTION");
      expect(p).toContain(`  ${OLD_TEST_OBSOLETE_MARKER} <file> :: <old expectation> :: <new behavior>`);
    }
  });
  it("210: kısıtlı deneme bölümü, yasağı ve dur cümlesini taşır; değiştirme yolu yok", async () => {
    h.attempts = [editOld, reportObsolete, fixProd];
    await runGateAutofix(withImpact(CHANGE), config, 14, "Faz 14", "1 failed", COURT, { courtEscalated: true });
    expect(h.prompts).toHaveLength(2);
    expect(h.prompts[0]).toContain("SOLE EXCEPTION");
    expect(h.prompts[1]).toContain("OLD TEST CONSTRAINT");
    expect(h.prompts[1]).toContain("- changes (requested by the user): x returns 2 — WHY-210");
    expect(h.prompts[1]).toContain("PROHIBITION: do NOT revert app code to the OLD form");
    expect(h.prompts[1]).toContain("stop without changing files");
    expect(h.prompts[1]).not.toContain("SOLE EXCEPTION");
  });
  it("210: bölüm boşsa (yalnız at_risk) üç istem de bugünkü gibi", async () => {
    const atRisk = { ...CHANGE, affected: [{ ...CHANGE.affected[0], effect: "at_risk" as const }] };
    const promptsFor = async (s: State) => {
      git(dir, "checkout", "-q", "--", ".");
      h.prompts = [];
      h.attempts = [editOld, fixProd];
      await runGateAutofix(s, config, 16, "Faz 16", "1 failed");
      return [...h.prompts];
    };
    // ilk + ek deneme (Faz 16)
    const today16 = await promptsFor(state);
    const empty16 = await promptsFor(withImpact(atRisk));
    expect(today16).toHaveLength(2);
    expect(empty16).toEqual(today16);
    expect(empty16.join("\n")).not.toContain("Phase 3 impact record");
  });
  it("210: bölüm boşsa kısıtlı istem de bugünkü gibi", async () => {
    await refusal(14, "retry | tests/x.test.ts: önceki ret");
    const atRisk = { ...CHANGE, affected: [{ ...CHANGE.affected[0], effect: "at_risk" as const }] };
    h.attempts = [fixProd];
    await runGateAutofix(state, config, 14, "Faz 14", "1 failed", COURT, { courtEscalated: true });
    const today = [...h.prompts];
    git(dir, "checkout", "-q", "--", ".");
    h.prompts = [];
    h.attempts = [fixProd];
    await runGateAutofix(withImpact(atRisk), config, 14, "Faz 14", "1 failed", COURT, { courtEscalated: true });
    expect(today).toHaveLength(1);
    expect(today[0]).toContain("OLD TEST CONSTRAINT");
    expect(h.prompts).toEqual(today);
  });
});

describe("kablolama (prompt 174 B)", () => {
  it("Faz 8 düzeltme kipi kapısı ve sorusu, akış sonu emniyeti, güçlendirme isteği ve gerileme hükmü kaydı", () => {
    const p8 = codeText(readFileSync(new URL("../src/phase-8.ts", import.meta.url), "utf-8"));
    expect(p8).toContain("if (gate.pass && this.isFixMode && this.fixSnapshot && this.fixSnapshot.method !== \"none\") {");
    expect(p8).toContain('? "phase-8-ac-test-refused" : "phase-8-old-test-refused",');
    expect(p8).toContain("const decision = decideRevertOrKeep({ anchor: this.anchorEvidence, deletedTestFiles, oldTestViolations: this.oldTestViolationsForRevert });");
    const idx = codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8"));
    expect(idx.indexOf("await runOldTestGuard(state).catch((err) => {")).toBeLessThan(idx.indexOf("const allEvents = await readAuditLog(state.project_root);"));
    const tv = codeText(readFileSync(new URL("../src/test-validity.ts", import.meta.url), "utf-8"));
    expect(tv).toContain("Do NOT change or delete an existing expectation of a test that existed before this request");
    const p9 = codeText(readFileSync(new URL("../src/phase-9.ts", import.meta.url), "utf-8"));
    expect(p9).toContain("await recordRegressionOldTestApprovals(this.state, review.oldTestApproved ?? []).catch((e) =>");
    // Faz 8 düzeltme kipi: talimat ve bildirimle soru yolu
    expect(p8).toContain("if (this.isFixMode) fixModeNote += OLD_TEST_FIX_NOTE;");
    expect(p8).toContain('if (oldViolations.length > 0 && oldViolations.every((v) => v.kind === "old-test-expectation" && reports.has(v.file))) {');
    expect(p8.indexOf('event: "phase-8-old-test-consent",')).toBeLessThan(p8.indexOf(': "phase-8-old-test-refused",'));
  });
});
