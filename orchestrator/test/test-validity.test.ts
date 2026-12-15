import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  deterministicMutations,
  filterCaughtCandidates,
  mutationKey,
  nextCaughtList,
  parseMutation,
  parseStoredSurvivors,
  pickCandidate,
  probeStrengthenVerdict,
  probeTestValidity,
  probeUnverifiedLine,
  reconcileStoredSurvivors,
  runLineMutations,
  summarizeMutationProbe,
  unmeasuredLines,
  type LineMutation,
  type MutationAttempt,
} from "../src/test-validity.js";
import { probeStrengthenFor } from "../src/phase-8.js";
import type { MyclConfig } from "../src/config.js";
import { codeText } from "./helpers/source-text.js";
describe("test-validity (mutasyon prob saf yardımcıları)", () => {
  it("pickCandidate: test/spec/d.ts DIŞLA, gerçek kaynak seç", () => {
    expect(pickCandidate(["src/foo.test.ts", "src/bar.ts"])).toBe("src/bar.ts");
    expect(pickCandidate(["src/x.spec.js", "tests/y.js", "src/z.d.ts"])).toBeUndefined();
    expect(pickCandidate(["backend/auth.py"])).toBe("backend/auth.py");
  });
  // PROMPT 44 (koşu 47): yoklama eslint.config.js'i bozup yanlış "sahte yeşil riski" uyarısı veriyordu.
  it("pickCandidate: araç ayar dosyaları aday değil; adı config olan kaynak dosyası aday", () => {
    expect(pickCandidate(["eslint.config.js", "server/app.ts"])).toBe("server/app.ts");
    expect(pickCandidate(["eslint.config.js", "vite.config.ts", "playwright.config.ts", "vitest.config.mjs", ".eslintrc.cjs"])).toBeUndefined();
    expect(pickCandidate(["src/config.ts"])).toBe("src/config.ts");
    expect(pickCandidate(["mycl-e2e/x.e2e.ts", "src/a.test.ts", "tests/b.js"])).toBeUndefined();
  });
  it("parseMutation: geçerli JSON → {old,new}; aynıysa/bozuksa null", () => {
    expect(parseMutation('{"old_line":"return true","new_line":"return false"}')).toEqual({ old_line: "return true", new_line: "return false" });
    expect(parseMutation('{"old_line":"x","new_line":"x"}')).toBeNull();
    expect(parseMutation("no json")).toBeNull();
  });
});

// ───────── Prompt 261 (deneme 284): yoklama denemediği bozukluğu "yakalandı" saymasın ─────────

type M = { file: string } & LineMutation;
const mut = (file: string, line: number, rule: LineMutation["rule"] = "strict-eq-flip"): M => ({
  file,
  line,
  rule,
  before: `  if (a === ${line}) {`,
  after: `  if (a !== ${line}) {`,
});
const att = (m: M, outcome: MutationAttempt["outcome"]): MutationAttempt => ({ ...m, outcome, ms: 1 });
const cfg = { selected_models: { model_tiers: {} } } as unknown as MyclConfig;

describe("prompt 261 A ve B: süre sınırı hedef sayıyı kesmez, kesilen aday görünür", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "mycl-p261-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });
  /** `n` satırlık dosya ve her satır için bir bozukluk (bool-flip). */
  const fileWith = async (n: number): Promise<M[]> => {
    const lines = Array.from({ length: n }, (_, i) => `v${i} = true`);
    await writeFile(join(root, "a.ts"), `${lines.join("\n")}\n`, "utf-8");
    return deterministicMutations(lines).map((x) => ({ file: "a.ts", ...x }));
  };
  /** Sahte saat: her test koşusu `steps` sırasıyla ilerletir; çıkış kodu `code`. */
  const clock = (steps: number[], out: { code: number; stdout: string } = { code: 1, stdout: "AssertionError" }) => {
    let t = 0;
    let k = 0;
    return {
      now: () => t,
      runCmd: async () => {
        t += steps[Math.min(k++, steps.length - 1)]!;
        return { ...out, stderr: "" };
      },
    };
  };

  it("denemeler eşit sürdüğünde hedef sayıdaki denemenin hepsi koşar", async () => {
    const muts = await fileWith(3);
    const c = clock([2_000, 2_000, 2_000]);
    const r = await runLineMutations({ projectRoot: root, testCmd: "t", mutations: muts, want: 3, ...c });
    expect(r.attempts.map((a) => a.outcome)).toEqual(["caught", "caught", "caught"]);
    expect(r.untried).toBe(0);
  });
  it("ikinci ve üçüncü deneme yüzde 50 yavaş olduğunda da hepsi koşar (eski 3 katta üçüncü kesiliyordu)", async () => {
    const muts = await fileWith(3);
    const c = clock([7_000, 10_500, 10_500]);
    const r = await runLineMutations({ projectRoot: root, testCmd: "t", mutations: muts, want: 3, ...c });
    expect(r.attempts.length).toBe(3);
    expect(r.untried).toBe(0);
  });
  it("hızlı takım (deneme 1 sn'den kısa), 3 aday: üçü de koşar", async () => {
    const muts = await fileWith(3);
    const c = clock([300, 450, 450]);
    const r = await runLineMutations({ projectRoot: root, testCmd: "t", mutations: muts, want: 3, ...c });
    expect(r.attempts.length).toBe(3);
  });
  it("çok sayıda geçersiz aday: sınır yine keser; denenmeyen sayı hedefe göre", async () => {
    const muts = await fileWith(9);
    const c = clock([2_000], { code: 1, stdout: "SyntaxError: bad" });
    const r = await runLineMutations({ projectRoot: root, testCmd: "t", mutations: muts, want: 3, ...c });
    // sınır 2 sn × (3 + 2) = 10 sn → beş deneme, sonra kesilir
    expect(r.attempts.length).toBe(5);
    expect(r.attempts.every((a) => a.outcome === "invalid")).toBe(true);
    expect(r.untried).toBe(3);
  });
  it("süre sınırı kapalıyken (saklanan kaçanlar) bütün adaylar denenir; yavaş takım kuralı yine geçerli", async () => {
    const muts = await fileWith(9);
    const r = await runLineMutations({ projectRoot: root, testCmd: "t", mutations: muts, timeLimit: false, ...clock([2_000]) });
    expect(r.attempts.length).toBe(9);
    expect(r.untried).toBe(0);
    const slow = await runLineMutations({ projectRoot: root, testCmd: "t", mutations: muts.slice(0, 3), timeLimit: false, ...clock([61_000]) });
    expect(slow.attempts.length).toBe(1);
    expect(slow.slow).toBe(true);
    expect(slow.untried).toBe(2);
  });
  it("model önerisi yolu (want 1): tek deneme, kesilme yok", async () => {
    const muts = await fileWith(3);
    const r = await runLineMutations({ projectRoot: root, testCmd: "t", mutations: muts.slice(0, 1), want: 1, ...clock([5_000]) });
    expect(r.attempts.length).toBe(1);
    expect(r.untried).toBe(0);
  });

  it("özet: kesilme varsa ayrıntı ve sohbet satırı sayıyı içerir; yoksa ikisi de bugünkü gibi", () => {
    const attempts = [att(mut("a.ts", 1), "caught"), att(mut("b.ts", 4, "lt-flip"), "survived")];
    const cut = summarizeMutationProbe({ source: "rules", slow: false, note: "", attempts, untried: 1, stored: 0 });
    expect(cut.summaryDetail).toBe("tried=2 caught=1 survived=1 source=rules untried=1");
    expect(cut.chatLine).toContain(" · süre sınırı yüzünden 1 aday denenmedi.");
    const plain = summarizeMutationProbe({ source: "rules", slow: false, note: "", attempts, untried: 0, stored: 0 });
    expect(plain.summaryDetail).toBe("tried=2 caught=1 survived=1 source=rules");
    expect(plain.chatLine).toBe("🧬 Test geçerliliği: 2 bozukluk denendi (kesin kurallar) — 1 yakalandı, 1 kaçtı: b.ts:4 (karşılaştırma çevrildi).");
  });
  it("özet: saklanan kaçanlar denendiyse ayrıntıda ve kaynakta görünür", () => {
    const s = summarizeMutationProbe({ source: "rules", slow: false, note: "", attempts: [att(mut("a.ts", 1), "caught")], untried: 0, stored: 1 });
    expect(s.summaryDetail).toBe("tried=1 caught=1 survived=0 source=rules stored=1");
    expect(s.chatLine).toContain("(kesin kurallar; önceki geçişte kaçan 1 bozukluk önce)");
  });

  it("saklanan kaçan taze adaylardan ÖNCE denenir, iki kez denenmez; taze adaylar hedef sayıda koşar", async () => {
    const lines = ["v0 = true", "v1 = true", "v2 = true", "v3 = true"];
    await writeFile(join(root, "a.ts"), `${lines.join("\n")}\n`, "utf-8");
    const stored = deterministicMutations(lines).map((x) => ({ file: "a.ts", ...x })).filter((m) => m.line === 4);
    const seen: string[] = [];
    const r = await probeTestValidity({
      config: cfg,
      projectRoot: root,
      testCmd: "t",
      candidateFiles: ["a.ts"],
      changedLines: null,
      first: stored,
      runCmd: async () => {
        seen.push(await readFile(join(root, "a.ts"), "utf-8"));
        return { code: 1, stdout: "AssertionError", stderr: "" };
      },
    });
    expect(seen[0]!.split("\n")[3]).toBe("v3 = false");
    expect(seen.slice(1).every((s) => s.split("\n")[3] === "v3 = true")).toBe(true);
    expect(r.attempts[0]).toMatchObject({ line: 4, outcome: "caught" });
    expect(r.attempts.filter((a) => a.line === 4).length).toBe(1);
    expect(r.attempts.length).toBe(4);
    expect(r.stored).toBe(1);
    expect(r.source).toBe("rules");
  });
  it("yavaş takımda saklanan kaçan koştuysa taze adaylar denenmez, sayıları görünür", async () => {
    const lines = ["v0 = true", "v1 = true", "v2 = true", "v3 = true"];
    await writeFile(join(root, "a.ts"), `${lines.join("\n")}\n`, "utf-8");
    const stored = deterministicMutations(lines).map((x) => ({ file: "a.ts", ...x })).filter((m) => m.line === 4);
    let t = 0;
    const r = await probeTestValidity({
      config: cfg,
      projectRoot: root,
      testCmd: "t",
      candidateFiles: ["a.ts"],
      changedLines: null,
      first: stored,
      now: () => t,
      runCmd: async () => {
        t += 61_000;
        return { code: 0, stdout: "", stderr: "" };
      },
    });
    expect(r.attempts.length).toBe(1);
    expect(r.attempts[0]).toMatchObject({ line: 4, outcome: "survived" });
    expect(r.slow).toBe(true);
    expect(r.untried).toBe(3);
    const s = summarizeMutationProbe(r);
    expect(s.summaryDetail).toContain(" untried=3");
    expect(s.chatLine).toContain("süre sınırı yüzünden 3 aday denenmedi");
  });
});

describe("prompt 261 C ve D: saklanan kaçanlar ve 'hepsini yakaladı' sözü", () => {
  const a = mut("server/app.js", 13);
  const db = mut("server/db.js", 45);
  const fresh = mut("server/routes.js", 7, "lt-flip");

  it("ara geçiş (denenmedi): saklananlar olduğu gibi kalır, bu geçişin kaçanları eklenir, aynısı iki kez saklanmaz", () => {
    const r = reconcileStoredSurvivors({ attempts: [att(a, "survived"), att(fresh, "survived")], stored: [a, db], storedTried: false });
    expect(r.unmeasured).toEqual([]);
    expect(r.keep.map((m) => `${m.file}:${m.line}`)).toEqual(["server/app.js:13", "server/db.js:45", "server/routes.js:7"]);
  });
  it("son geçiş: yakalanan saklanan düşer, yine kaçan güçlendirmeye girer, ölçülemeyen adıyla nedeniyle kalır", () => {
    const gone = mut("server/x.js", 3, "bool-flip");
    const r = reconcileStoredSurvivors({
      attempts: [att(a, "caught"), att(db, "changed"), att(fresh, "survived")],
      stored: [a, db, gone],
      storedTried: true,
    });
    expect(r.survived.map(mutationKey)).toEqual([mutationKey(fresh)]);
    expect(r.unmeasured.map((u) => [`${u.m.file}:${u.m.line}`, u.reason])).toEqual([
      ["server/db.js:45", "changed"],
      ["server/x.js:3", "untried"],
    ]);
    expect(r.keep.map((m) => `${m.file}:${m.line}`)).toEqual(["server/routes.js:7", "server/db.js:45", "server/x.js:3"]);
  });
  it("son geçiş: saklanan yine kaçarsa bu geçişin kaçanlarıyla birlikte güçlendirmeye girer", () => {
    const r = reconcileStoredSurvivors({ attempts: [att(db, "survived"), att(fresh, "survived")], stored: [db], storedTried: true });
    expect(r.survived.map((m) => `${m.file}:${m.line}`)).toEqual(["server/db.js:45", "server/routes.js:7"]);
    expect(r.unmeasured).toEqual([]);
  });
  it("'changed' olan yakalandı sayılmaz ve adıyla yazılır", () => {
    const r = reconcileStoredSurvivors({ attempts: [att(db, "changed")], stored: [db], storedTried: true });
    const u = unmeasuredLines(r.unmeasured);
    expect(u.details).toEqual(["server/db.js:45 strict-eq-flip yeniden olculemedi (satir degisti)"]);
    expect(u.chatLine).toContain("server/db.js:45 yeniden ölçülemedi (satır değişti)");
    expect(u.chatLine).toContain("yakalandı sayılmadı");
    const v = probeStrengthenVerdict({ strengthen: true, still: [], unmeasured: r.unmeasured });
    expect(v.allCaught).toBe(false);
    expect(v.open.map(mutationKey)).toEqual([mutationKey(db)]);
  });
  it("hepsi yeniden denemede yakalandıysa 'hepsini yakaladı' denir ve açık kalan yok", () => {
    const r = reconcileStoredSurvivors({ attempts: [att(a, "caught"), att(db, "caught")], stored: [a, db], storedTried: true });
    expect(r.keep).toEqual([]);
    const v = probeStrengthenVerdict({ strengthen: true, still: [], unmeasured: r.unmeasured });
    expect(v).toEqual({ open: [], allCaught: true });
  });
  it("biri hâlâ kaçıyorsa ya da güçlendirme açılmadıysa 'hepsini yakaladı' denmez; açık kalan saklanır", () => {
    expect(probeStrengthenVerdict({ strengthen: true, still: [a], unmeasured: [] })).toEqual({ open: [a], allCaught: false });
    expect(probeStrengthenVerdict({ strengthen: false, still: [], unmeasured: [] }).allCaught).toBe(false);
  });
  it("doğrulanamayan son satır sayıyı ve kalanları söyler, 'hepsini yakaladı' demez", () => {
    const line = probeUnverifiedLine([{ m: db }], true);
    expect(line).toContain("1 bozukluk yeniden ölçülemedi (server/db.js:45)");
    expect(line).toContain("doğrulanmadı");
    expect(line).not.toContain("✅");
    expect(probeUnverifiedLine([{ m: db }], false)).not.toContain("güçlendirme turundan sonra");
  });
  it("eski biçimli durum (kaçan listesi yok) hata vermeden boş liste sayılır; bozuk girişler atılır", () => {
    const old = probeStrengthenFor({ iteration_started_at: 5, probe_strengthen: { ts: 5, pending: true, done: false } });
    expect(parseStoredSurvivors(old.survivors)).toEqual([]);
    expect(parseStoredSurvivors(undefined)).toEqual([]);
    expect(parseStoredSurvivors("x")).toEqual([]);
    expect(parseStoredSurvivors([db, db, { file: "a", line: 0, rule: "bool-flip", before: "", after: "" }, { ...a, rule: "yok" }, null])).toEqual([db]);
    // başka isteğin listesi yok sayılır (bugünkü `ts` eşleşmesi)
    const other = probeStrengthenFor({ iteration_started_at: 6, probe_strengthen: { ts: 5, pending: true, done: false, survivors: [db] } });
    expect(parseStoredSurvivors(other.survivors)).toEqual([]);
  });

  it("Faz 8 kablolaması: saklananlar son geçişte önce denenir; işaret ve 'hepsini yakaladı' yalnız karar yardımcısından", () => {
    const p8 = readFileSync(new URL("../src/phase-8.ts", import.meta.url), "utf-8");
    // Prompt 260 dersi: önce blok kesilir, sonra açıklamalar atılır (dosyanın başka yerindeki düzenli ifade izlemeyi kaydırmasın).
    const probe = codeText(p8.slice(p8.indexOf("private async runMutationProbe("), p8.indexOf("private setProbeStrengthen(")));
    expect(probe).toContain('const storedTried = step.strengthen || this.probeMode() === "final";');
    expect(probe).toContain("first: storedTried ? stored : [],");
    expect(probe.indexOf("const step = probeStrengthenStep(")).toBeLessThan(probe.indexOf("await probeTestValidity("));
    expect(probe).toContain("const rec = reconcileStoredSurvivors({ attempts: run.attempts, stored, storedTried });");
    expect(probe).toContain('await this.recordProbeTrace("mutation-probe-stored-unmeasured", d);');
    expect(probe).toContain("this.keepSurvivors(rec.keep);");
    expect(probe).toContain("const verdict = probeStrengthenVerdict({ strengthen: step.strengthen, still, unmeasured: rec.unmeasured });");
    expect(probe).toContain("if (step.strengthen) { this.keepSurvivors(verdict.open); this.setProbeStrengthen({ pending: verdict.open.length > 0 }); }");
    // "hepsini yakaladı" iletisi ve kaydı tek yerde, kararın arkasında
    const allCaughtChat = '"✅ Test geçerliliği: güçlendirme turundan sonra testler bozulan davranışların hepsini yakaladı."';
    expect(probe.split(allCaughtChat).length - 1).toBe(1);
    expect(probe.split('"guclendirme turundan sonra hepsi yakalandi"').length - 1).toBe(1);
    expect(probe.indexOf("if (verdict.allCaught) {")).toBeGreaterThan(-1);
    expect(probe.indexOf("if (verdict.allCaught) {")).toBeLessThan(probe.indexOf('"guclendirme turundan sonra hepsi yakalandi"'));
    expect(probe.indexOf("if (verdict.allCaught) {")).toBeLessThan(probe.indexOf(allCaughtChat));
    expect(probe).toContain("emitChatMessage(\"system\", probeUnverifiedLine(rec.unmeasured, step.strengthen && rec.survived.length > 0));");
    // yeniden deneme bozukluğun kimliğiyle eşleşir
    expect(p8).toContain("const a = retry.attempts.find((x) => mutationKey(x) === mutationKey(m));");
  });
});

// ───────── Prompt 266 (deneme 285): aynı istekte yakalanmış bozukluk yeniden denenmez ─────────
describe("prompt 266: yakalanan ve satırı değişmeyen aday taze listeden çıkar", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "mycl-p266-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("saf: yakalanan ve değişmeyen aday elenir, yerine sıradaki gelir; hedef sayı aynı", () => {
    const cands = [mut("a.js", 1), mut("b.js", 2), mut("c.js", 3), mut("d.js", 4)];
    const r = filterCaughtCandidates(cands, [mut("a.js", 1)], 3);
    expect(r.cands.map((m) => m.file)).toEqual(["b.js", "c.js", "d.js"]);
    expect(r.skipped).toBe(1);
    expect(r.recheck).toBe(false);
  });
  it("saf: satır değiştiyse (before farklı) bozukluk yeniden adaydır", () => {
    const old = { ...mut("a.js", 1), before: "  if (a === 0) {", after: "  if (a !== 1) {" };
    const r = filterCaughtCandidates([mut("a.js", 1), mut("b.js", 2)], [old], 3);
    expect(r.cands.map((m) => m.file)).toEqual(["a.js", "b.js"]);
    expect(r.skipped).toBe(0);
  });
  it("saf: denenmemiş aday kalmadıysa eski adaylar aynen döner (boş geçmez), özet bunu söyler", () => {
    const cands = [mut("a.js", 1), mut("b.js", 2)];
    const r = filterCaughtCandidates(cands, cands, 3);
    expect(r.cands).toEqual(cands);
    expect(r.recheck).toBe(true);
    const s = summarizeMutationProbe({ source: "rules", slow: false, note: "", attempts: [att(cands[0]!, "caught")], untried: 0, stored: 0, recheckedCaught: true });
    expect(s.summaryDetail).toContain(" rechecked_caught=1");
    expect(s.chatLine).toContain("denenmemiş aday kalmadı, daha önce yakalananlar yeniden denendi");
  });
  it("saf: önceki ölçüm yoksa liste aynen (ilk geçiş); özet satırı eski biçimde", () => {
    const cands = [mut("a.js", 1), mut("b.js", 2)];
    expect(filterCaughtCandidates(cands, [], 3)).toEqual({ cands, skipped: 0, recheck: false });
    const s = summarizeMutationProbe({ source: "rules", slow: false, note: "", attempts: [att(cands[0]!, "caught")], untried: 0, stored: 0, skippedCaught: 0, recheckedCaught: false });
    expect(s.summaryDetail).toBe("tried=1 caught=1 survived=0 source=rules");
  });
  it("saf: yakalananlar birikir; yeniden denenip kaçan listeden çıkar", () => {
    const a = mut("a.js", 1);
    const b = mut("b.js", 2);
    const list = nextCaughtList([a], [att(b, "caught")]);
    expect(list.map((m) => m.file)).toEqual(["a.js", "b.js"]);
    expect(nextCaughtList(list, [att(a, "survived")]).map((m) => m.file)).toEqual(["b.js"]);
    expect(nextCaughtList(list, [att(a, "changed")]).map((m) => m.file)).toEqual(["b.js"]);
  });
  it("yeni istekte bilgi sıfırlanır; sürdürmede (aynı istek) durum dosyasından korunur", () => {
    const a = mut("a.js", 1);
    const other = probeStrengthenFor({ iteration_started_at: 6, probe_strengthen: { ts: 5, pending: false, done: false, caught: [a] } });
    expect(parseStoredSurvivors(other.caught)).toEqual([]);
    const same = probeStrengthenFor({ iteration_started_at: 5, probe_strengthen: { ts: 5, pending: false, done: false, caught: [a] } });
    expect(parseStoredSurvivors(same.caught)).toEqual([a]);
  });
  it("uçtan uca: ikinci geçişte yakalanan satırlar yerine denenmemiş satırlar denenir", async () => {
    const lines = ["v0 = true", "v1 = true", "v2 = true", "v3 = true", "v4 = true", "v5 = true"];
    await writeFile(join(root, "a.ts"), `${lines.join("\n")}\n`, "utf-8");
    const opts = {
      config: cfg,
      projectRoot: root,
      testCmd: "t",
      candidateFiles: ["a.ts"],
      changedLines: null,
      runCmd: async () => ({ code: 1, stdout: "AssertionError", stderr: "" }),
    };
    const r1 = await probeTestValidity(opts);
    expect(r1.attempts.map((x) => x.line)).toEqual([1, 2, 3]);
    const caught = nextCaughtList([], r1.attempts);
    const r2 = await probeTestValidity({ ...opts, caught });
    expect(r2.attempts.map((x) => x.line)).toEqual([4, 5, 6]);
    expect(r2.skippedCaught).toBe(3);
    expect(summarizeMutationProbe(r2).chatLine).toContain("daha önce yakalanan 3 bozukluk yeniden denenmedi");
    // üçüncü geçiş: hepsi yakalandı → eski adaylar yeniden denenir (boş geçmez)
    const r3 = await probeTestValidity({ ...opts, caught: nextCaughtList(caught, r2.attempts) });
    expect(r3.attempts.map((x) => x.line)).toEqual([1, 2, 3]);
    expect(r3.recheckedCaught).toBe(true);
    // satır değişti → yeniden aday
    lines[0] = "v0 = false";
    await writeFile(join(root, "a.ts"), `${lines.join("\n")}\n`, "utf-8");
    const r4 = await probeTestValidity({ ...opts, caught: nextCaughtList(caught, r2.attempts) });
    expect(r4.attempts[0]).toMatchObject({ line: 1, before: "v0 = false" });
  });
  it("Faz 8 kablolaması: önceki yakalananlar adaylara verilir, sonuç durum alanına yazılır", () => {
    const p8 = readFileSync(new URL("../src/phase-8.ts", import.meta.url), "utf-8");
    const probe = codeText(p8.slice(p8.indexOf("private async runMutationProbe("), p8.indexOf("private setProbeStrengthen(")));
    expect(probe).toContain("const caughtBefore = parseStoredSurvivors(probeStrengthenFor(this.state).caught);");
    expect(probe).toContain("caught: caughtBefore,");
    expect(probe).toContain("this.keepCaught(nextCaughtList(caughtBefore, run.attempts));");
  });
});
