// Prompt 161 (Ümit'in isteği): test geçerliliği yoklaması bozukluğu KESİN kurallarla üretir, bu işte değişen satırlardan en
// çok 3 deneme yapar, yakalanmayan için tek test güçlendirme turu verip aynı bozuklukları yeniden dener. Model yalnız yedek.

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const runReasoningMock = vi.fn();
vi.mock("../src/llm-reasoning.js", async (orig) => ({
  ...(await orig<typeof import("../src/llm-reasoning.js")>()),
  runReasoning: (...a: unknown[]) => runReasoningMock(...a),
}));

import { parseAddedLines } from "../src/git.js";
import {
  applyLineMutation,
  deterministicMutations,
  looksLikeCompileError,
  mutationFixRequest,
  probeTestValidity,
  runLineMutations,
  selectMutations,
  summarizeMutationProbe,
  type LineMutation,
} from "../src/test-validity.js";
import type { MyclConfig } from "../src/config.js";

const one = (line: string) => deterministicMutations([line])[0];

describe("deterministicMutations — kurallar (tablo)", () => {
  it.each([
    ["  if (a === b) {", "strict-eq-flip", "  if (a !== b) {"],
    ["  if (a !== b) {", "strict-eq-flip", "  if (a === b) {"],
    ["  if a == b:", "eq-flip", "  if a != b:"],
    ["  if (n < max) {", "lt-flip", "  if (n >= max) {"],
    ["  if (n > 0) {", "gt-flip", "  if (n <= 0) {"],
    ["  while (i <= n) {", "le-flip", "  while (i > n) {"],
    ["  ok = n >= limit;", "ge-flip", "  ok = n < limit;"],
    ["  return a && b;", "logic-and-or", "  return a || b;"],
    ["  if a and b:", "logic-word", "  if a or b:"],
    ["  enabled = true;", "bool-flip", "  enabled = false;"],
    ["    return False", "bool-flip", "    return True"],
    ["  const retries = 3;", "int-plus-one", "  const retries = 4;"],
  ])("%s → %s", (line, rule, after) => {
    expect(one(line)).toEqual({ line: 1, rule, before: line, after });
  });
  it.each([
    [""],
    ["   "],
    ["// if (a === b) return true;"],
    ["# if a == b: return True"],
    [" * when x > 3 then"],
    ['import { a } from "./b";'],
    ["from os import path"],
    ['const fs = require("fs");'],
    ['console.log("count", n > 0);'],
    ["print(a == b)"],
    ['  msg = "a === b and true 42";'],
    ["  type L = Array<string>;"],
    ["  const f = (x) => x;"],
    ["  return value;"],
  ])("aday değil: %s", (line) => {
    expect(deterministicMutations([line])).toEqual([]);
  });
  it("satır başına tek bozukluk, kural sırası sabit; satır sonu yorumu ve ondalık sayı dokunulmaz", () => {
    expect(one("  if (a === b && c) {")?.rule).toBe("strict-eq-flip");
    expect(one("  return x; // count > 3")).toBeUndefined();
    expect(one("  const r = 1.5;")).toBeUndefined();
    expect(one("  const id = item2;")).toBeUndefined();
  });
  it("çok satırlı dize, belge yorumu, blok yorum ve tip gövdeleri aday değil (inceleme bulgusu)", () => {
    const py = ['def f(x):', '    """', "    Return True when x > 1.", '    """', "    return x > 1"];
    expect(deterministicMutations(py).map((m) => m.line)).toEqual([5]);
    const js = ["const q = `", "  SELECT * FROM t WHERE a > 1", "`;", "/*", "  enabled = true", "*/", "let on = true;"];
    expect(deterministicMutations(js).map((m) => m.line)).toEqual([7]);
    const ts = ["interface Opts {", "  strict: true;", "  level: 3;", "}", "const n = 3;"];
    expect(deterministicMutations(ts).map((m) => m.line)).toEqual([5]);
    expect(deterministicMutations(["type Level = 1 | 2 | 3;"])).toEqual([]);
  });
  it("tek satırlık dize ve belge yorumu ile dize ya da düzenli ifade içindeki ayraç sonraki satırları gizlemez (inceleme bulgusu)", () => {
    expect(deterministicMutations(["const msg = `hi ${name}`;", "if (a === b) {", "const n = 3;"]).map((m) => m.line)).toEqual([2, 3]);
    expect(deterministicMutations(['def f(x):', '    """Return x."""', "    return x > 1"]).map((m) => m.line)).toEqual([3]);
    expect(deterministicMutations(["const s = '`';", "ok = true;"]).map((m) => m.line)).toEqual([2]);
    expect(deterministicMutations(['s = "\'\'\'"', "ok = True"]).map((m) => m.line)).toEqual([2]);
    expect(deterministicMutations(["const re = /`/;", "ok = true;"]).map((m) => m.line)).toEqual([2]);
    expect(deterministicMutations(["s := `a > 1`", "ok := true"]).map((m) => m.line)).toEqual([2]);
    expect(deterministicMutations(["type X =", "  | { a: 1 }", "  | { b: 2 };", "const t = { strict: true };"]).map((m) => m.line)).toEqual([4]);
  });
  it.each([
    ['logging.info("retry %d of %d", n, 3)'],
    ['log.Printf("attempt %d/%d", i, 3)'],
    ['LOG.info("port {}", 8080);'],
    ['println!("{}", 1);'],
  ])("günlük satırı aday değil: %s", (line) => {
    expect(deterministicMutations([line])).toEqual([]);
  });
  it("yalnız izin verilen (bu işte değişen) satırlar", () => {
    const lines = ["a = true", "b = true", "c = true"];
    expect(deterministicMutations(lines, new Set([2])).map((m) => m.line)).toEqual([2]);
    expect(deterministicMutations(lines).map((m) => m.line)).toEqual([1, 2, 3]);
  });
});

describe("seçim ve uygulama", () => {
  const m = (line: number): LineMutation => ({ line, rule: "bool-flip", before: "x", after: "y" });
  it("en çok N, dosyalara yayılarak, kesin sıra (dosya adı, satır)", () => {
    const sel = selectMutations(
      [
        { file: "src/b.ts", mutations: [m(9), m(2)] },
        { file: "src/a.ts", mutations: [m(5), m(1), m(7)] },
      ],
      3,
    );
    expect(sel.map((x) => `${x.file}:${x.line}`)).toEqual(["src/a.ts:1", "src/b.ts:2", "src/a.ts:5"]);
  });
  it("satır numarasıyla uygula; satır değiştiyse null", () => {
    const mm = { line: 2, rule: "bool-flip" as const, before: "b = true", after: "b = false" };
    expect(applyLineMutation("a = true\nb = true\nc = true", mm)).toBe("a = true\nb = false\nc = true");
    expect(applyLineMutation("a = true\nb = 1\nc = true", mm)).toBeNull();
  });
  it("git farkından eklenen satırlar", () => {
    const diff = ["+++ b/src/a.ts", "@@ -3,0 +4,2 @@", "@@ -10 +12 @@", "@@ -20,3 +23,0 @@", "+++ /dev/null", "@@ -1 +1 @@"].join("\n");
    expect([...(parseAddedLines(diff).get("src/a.ts") ?? [])]).toEqual([4, 5, 12]);
    // boşluklu dosya adında git başlığın sonuna sekme koyar
    expect([...(parseAddedLines("+++ b/my file.ts\t\n@@ -1 +1 @@").get("my file.ts") ?? [])]).toEqual([1]);
    const git = readFileSync(new URL("../src/git.ts", import.meta.url), "utf-8");
    expect(git).toContain('"--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/",');
  });
  it("derleme/sözdizimi hatası sezgisi", () => {
    expect(looksLikeCompileError("SyntaxError: Unexpected token ')'")).toBe(true);
    expect(looksLikeCompileError("src/a.ts(3,1): error TS1005: ';' expected.")).toBe(true);
    expect(looksLikeCompileError("AssertionError: expected 3 to be 4")).toBe(false);
    expect(looksLikeCompileError("./a.go:12:3: duplicate case 2 in switch\nFAIL x [build failed]")).toBe(true);
    expect(looksLikeCompileError("[ERROR] COMPILATION ERROR :")).toBe(true);
    expect(looksLikeCompileError("error[E0308]: mismatched types")).toBe(true);
  });
});

describe("çalıştırma (geçici dizin, sahte test koşucusu)", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "mycl-mut-"));
    runReasoningMock.mockReset();
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });
  const write = (f: string, s: string) => writeFile(join(root, f), s, "utf-8");

  it("yakalandı / kaçtı / geçersiz; her denemeden sonra dosya geri alınır; istenen sonuç sayısında durur", async () => {
    await write("a.ts", "export const on = true;\nexport const n = 1;\nexport const k = 2;\n");
    const muts = deterministicMutations((await readFile(join(root, "a.ts"), "utf-8")).split("\n")).map((x) => ({ file: "a.ts", ...x }));
    const outputs = [
      { code: 1, stdout: "AssertionError", stderr: "" },
      { code: 1, stdout: "SyntaxError: bad", stderr: "" },
      { code: 0, stdout: "ok", stderr: "" },
    ];
    let i = 0;
    const seen: string[] = [];
    const r = await runLineMutations({
      projectRoot: root,
      testCmd: "t",
      mutations: muts,
      want: 2,
      runCmd: async () => {
        seen.push(await readFile(join(root, "a.ts"), "utf-8"));
        return outputs[i++]!;
      },
    });
    expect(r.attempts.map((a) => a.outcome)).toEqual(["caught", "invalid", "survived"]);
    expect(seen[0]).toContain("on = false");
    expect(await readFile(join(root, "a.ts"), "utf-8")).toBe("export const on = true;\nexport const n = 1;\nexport const k = 2;\n");
  });
  it("süre: ilk koşu 60 sn'den uzunsa tek deneme (slow); toplam ilk koşunun want + 2 katını aşmaz (prompt 261 A)", async () => {
    await write("a.ts", "a = true\nb = true\nc = true\n");
    const muts = deterministicMutations(["a = true", "b = true", "c = true"]).map((x) => ({ file: "a.ts", ...x }));
    let t = 0;
    const slow = await runLineMutations({
      projectRoot: root, testCmd: "t", mutations: muts, now: () => t,
      runCmd: async () => { t += 61_000; return { code: 1, stdout: "", stderr: "" }; },
    });
    expect(slow.attempts.length).toBe(1);
    expect(slow.slow).toBe(true);
    expect(slow.untried).toBe(2); // prompt 261 B: kalan iki aday görünür
    // Prompt 261 A: eski sabit 3 katta 10 + 15 = 25 sn'den sonra üçüncü kesiliyordu (deneme 284); şimdi sınır 10 × 5 = 50 sn.
    let t2 = 0;
    const steps = [10_000, 15_000, 1_000];
    let k = 0;
    const all = await runLineMutations({
      projectRoot: root, testCmd: "t", mutations: muts, now: () => t2,
      runCmd: async () => { t2 += steps[k++]!; return { code: 1, stdout: "", stderr: "" }; },
    });
    expect(all.attempts.length).toBe(3);
    expect(all.slow).toBe(false);
    expect(all.untried).toBe(0);
  });
  it("kurallar aday ürettiyse model çağrılmaz; aday yoksa model önerisi yedek", async () => {
    const cfg = { selected_models: { model_tiers: {} } } as unknown as MyclConfig;
    await write("a.ts", "export const on = true;\n");
    const r = await probeTestValidity({
      config: cfg, projectRoot: root, testCmd: "t", candidateFiles: ["a.ts"], changedLines: null,
      runCmd: async () => ({ code: 1, stdout: "", stderr: "" }),
    });
    expect(r.source).toBe("rules");
    expect(runReasoningMock).not.toHaveBeenCalled();
    await write("b.ts", "export function f(x) {\n  return x;\n}\n");
    runReasoningMock.mockResolvedValue({ ok: true, text: '{"old_line":"  return x;","new_line":"  return -x;"}' });
    const r2 = await probeTestValidity({
      config: cfg, projectRoot: root, testCmd: "t", candidateFiles: ["b.ts"], changedLines: null,
      runCmd: async () => ({ code: 0, stdout: "", stderr: "" }),
    });
    expect(r2.source).toBe("model");
    expect(r2.attempts[0]).toMatchObject({ file: "b.ts", line: 2, rule: "model-suggested", outcome: "survived" });
    // değişen satır kapsamı dışındaki dosya aday olmaz
    const r3 = await probeTestValidity({
      config: cfg, projectRoot: root, testCmd: "t", candidateFiles: ["a.ts"], changedLines: new Map(),
      runCmd: async () => ({ code: 1, stdout: "", stderr: "" }),
    });
    expect(r3.source).not.toBe("rules");
  });
});

describe("özet, istek ve Faz 8 akışı", () => {
  it("özet olayı, tek satır ve kaçanlar", () => {
    const s = summarizeMutationProbe({
      source: "rules",
      slow: false,
      note: "",
      attempts: [
        { file: "a.ts", line: 1, rule: "bool-flip", before: "x", after: "y", outcome: "caught", ms: 1 },
        { file: "b.ts", line: 4, rule: "lt-flip", before: "p", after: "q", outcome: "survived", ms: 1 },
        { file: "c.ts", line: 2, rule: "eq-flip", before: "r", after: "s", outcome: "invalid", ms: 1 },
      ],
    });
    expect(s.summaryDetail).toBe("tried=2 caught=1 survived=1 source=rules skipped=1");
    expect(s.chatLine).toBe("🧬 Test geçerliliği: 2 bozukluk denendi (kesin kurallar) — 1 yakalandı, 1 kaçtı: b.ts:4 (karşılaştırma çevrildi).");
    expect(s.survived).toEqual([{ file: "b.ts", line: 4, rule: "lt-flip", before: "p", after: "q" }]);
    const req = mutationFixRequest(s.survived);
    expect(req).toContain("- b.ts:4 (lt-flip): `p` → `q`");
    expect(req).toContain("Do NOT change the production code for these lines.");
  });
  it("Faz 8: tek güçlendirme turu → takım yeşilse tdd-green yeniden + aynı bozukluklar; kırmızıysa geri alma; hâlâ kaçıyorsa uyarı", () => {
    const p8 = readFileSync(new URL("../src/phase-8.ts", import.meta.url), "utf-8");
    // Prompt 208: tur gövdesi kabul ölçütü turuyla ortak (`runTestOnlyTurn`); güçlendirme turu ona kendi iz ve iletilerini verir.
    const fn = p8.slice(p8.indexOf("export async function runTestOnlyTurn("));
    const body = fn.slice(0, fn.indexOf("\n/**", 10));
    expect(body.indexOf("await d.restore(fix.snapshot)")).toBeGreaterThan(body.indexOf("if (res.code !== 0) {"));
    // inceleme bulguları: tutmayan tur geri alınır; tur yeni geri alma noktası kurduysa kaldırılır
    expect(body.indexOf("await d.restore(fix.snapshot!)")).toBeLessThan(body.indexOf("if (res.code !== 0) {"));
    // tutmayan tur: yedek varsa her zaman geri al (Write/Bash ile yazılan test de); gevşetme reddinde onun geri alma sonucu
    // Prompt 174 B: eski test reddi de kendini geri aldı → onun sonucu kullanılır; prompt 175: susturma reddi de
    expect(body).toContain("const refusedSelf = !!fix.loosened?.length || !!fix.oldTestRefused?.length || !!fix.suppressionRefused?.length || !!fix.configRefused?.length;");
    expect(body).toContain("? fix.configRestored !== false"); // prompt 176 B: ölçü ayarı reddi de kendini geri aldı
    expect(body).toContain("const needRestore = fix.snapshot !== undefined && !refusedSelf;");
    expect(body).toContain("? fix.loosenedRestored !== false");
    expect(body).toContain("? fix.oldTestRestored !== false");
    expect(body).toContain("? fix.suppressionRestored !== false");
    const turn = p8.slice(p8.indexOf("private async testOnlyTurn("), p8.indexOf("private acTurnUsed"));
    expect(turn.match(/runGateAutofix\(/g)?.length).toBe(1);
    expect(turn).toContain("if (rollbackBefore === null && peekRollback() !== null) disarmRollback();");
    const strengthen = p8.slice(p8.indexOf("private async strengthenTurn("), p8.indexOf("private async testOnlyTurn("));
    expect(strengthen).toContain('kind === "not-held" ? "mutation-probe-fix-not-held" : kind === "reverted" ? "mutation-probe-fix-reverted" : "mutation-probe-prod-check-unverified"');
    expect(strengthen).toContain('auditName: "mutation test-strengthening turn",');
    expect(strengthen.indexOf("mutations: survived,")).toBeGreaterThan(strengthen.indexOf("if (!t.held) return [...survived];"));
    // kapı penceresi son test sonucuna kadar (güven katmanı izleri yeşil çapayı itemez)
    expect(p8).toContain("const last10 = p9.slice(0, lastResultIdx + 1).slice(-10);");
    expect(body.indexOf('await d.audit("tdd-green", `final suite (MyCL anchor) after ${t.auditName}: green`);')).toBeGreaterThan(body.indexOf("if (res.code !== 0) {"));
    const probe = p8.slice(p8.indexOf("private async runMutationProbe("), p8.indexOf("private async strengthenTestsForSurvivors("));
    // Prompt 170: güçlendirme yalnız `probeStrengthenStep` izin verince; ertelenen geçiş de kayıt ve uyarıyı yazar.
    // Prompt 261 C: güçlendirmeye bu geçişin kaçanları ve yine kaçan saklananlar birlikte girer.
    expect(probe).toContain("still = rec.survived.length > 0 ? await this.strengthenTestsForSurvivors(testCmd, rec.survived) : [];");
    expect(probe.indexOf("await this.strengthenTestsForSurvivors(")).toBeGreaterThan(-1);
    expect(probe.indexOf('event: "tdd-tests-weak",')).toBeGreaterThan(probe.indexOf("await this.strengthenTestsForSurvivors("));
    expect(probe).toContain('await this.recordProbeTrace("mutation-probe-summary", sum.summaryDetail);');
    // yoklamanın koştuğu geçişler değişmedi: yalnız gerçek yeşil takımda, ana ve düzeltme geçişinde
    expect(p8).toContain("if (res.code === 0) {\n      await this.runMutationProbe(cmd);");
  });
});
