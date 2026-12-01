import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { ADVERSARIAL_SYSTEM, adversarialUserMessage, attemptedRemovals, parseAdversarialVerdict } from "../src/adversarial-test.js";
describe("adversarial-test verdict (SON JSON bloğu)", () => {
  it("broke=true + failures", () => {
    const t = 'I wrote tests...\n{"broke":true,"failures":["AC5: 403 beklenirken 200 döndü"]}';
    expect(parseAdversarialVerdict(t)).toEqual({ broke: true, failures: ["AC5: 403 beklenirken 200 döndü"] });
  });
  it("birden çok JSON → SONUNCU verdict alınır", () => {
    const t = '{"x":1} ara metin {"broke":false,"failures":[]}';
    expect(parseAdversarialVerdict(t)).toEqual({ broke: false, failures: [] });
  });
  it("verdict yoksa null", () => { expect(parseAdversarialVerdict("no verdict")).toBeNull(); });
  // 2026-11-28 (koşu 37): metindeki süslü ayraç ve kod bloğu hükmü düşürmesin.
  it("bulgu metninde süslü ayraç olsa da ayrışır", () => {
    const t = 'done\n{"broke":true,"failures":["AC2: returns { error: \\"x\\" } instead of 400"]}';
    expect(parseAdversarialVerdict(t)).toEqual({ broke: true, failures: ['AC2: returns { error: "x" } instead of 400'] });
  });
  it("kod bloğu içindeki hüküm ayrışır", () => {
    const t = 'Result:\n```json\n{\n  "broke": false,\n  "failures": []\n}\n```\n';
    expect(parseAdversarialVerdict(t)).toEqual({ broke: false, failures: [] });
  });
  it("ayraçsız düz hüküm ayrışmaya devam eder; sonrasındaki kapanmamış ayraç bozmaz", () => {
    const t = 'const f = () => { return 1; }\n{"broke":false,"failures":[]}\ntrailing {';
    expect(parseAdversarialVerdict(t)).toEqual({ broke: false, failures: [] });
  });
});

// Prompt 57 (koşu 54): düşman testi bildirilmemiş bir paketle test yazdı; sonraki kurulum paketi budayınca test düştü.
describe("ADVERSARIAL_SYSTEM — yalnız bildirilmiş paketler", () => {
  it("bağımlılık kuralı yönergede", () => {
    expect(ADVERSARIAL_SYSTEM).toContain("Use ONLY packages already listed in the project's dependency manifest (dev dependencies included).");
    expect(ADVERSARIAL_SYSTEM).toContain("Do NOT install, add, update or remove any package");
    expect(ADVERSARIAL_SYSTEM).toContain("do NOT edit the manifest or the lock file");
  });
});

// Prompt 68 (koşu 58): ajan "ihlal yok" deyip kırmızı test bıraktı.
describe("ADVERSARIAL_SYSTEM — bitirmeden önce takım beyanla tutarlı", () => {
  it("tam takımı koş; her test ya geçer ya bildirilen ihlali gösterir; geçersiz testi kırmızı bırakma", () => {
    expect(ADVERSARIAL_SYSTEM).toContain("Run the FULL test suite.");
    expect(ADVERSARIAL_SYSTEM).toContain("demonstrate a real AC violation that you list in");
    expect(ADVERSARIAL_SYSTEM).toContain("fix that test case or remove it (Edit) — never leave it red.");
  });
});

// Prompt 74 (koşu 61): ajan deney betiğini proje köküne kopyaladı ve silemedi.
describe("ADVERSARIAL_SYSTEM — karalama dosyaları projeye girmez", () => {
  it("karalama yalnız $TMPDIR'de; projeye yalnız test dosyası; geçici dosya kopyalama yok", () => {
    expect(ADVERSARIAL_SYSTEM).toContain("## FILES — scratch stays out of the project");
    expect(ADVERSARIAL_SYSTEM).toContain("Keep scratch and experiment files ONLY under $TMPDIR.");
    expect(ADVERSARIAL_SYSTEM).toContain("You cannot delete project files, so do NOT copy temporary files into the project.");
  });
});

describe("attemptedRemovals — ajanın silmeye çalıştığı proje dosyaları (prompt 74)", () => {
  const root = "/p/bagis";
  it("koşu 61 biçimi: mutlak yol, -f bayrağı", () => {
    expect(attemptedRemovals(["rm -f /p/bagis/mock-http-test.mjs"], root)).toEqual(["mock-http-test.mjs"]);
  });
  it("göreli yol proje kökünden; zincir ve alt kabuk; cd izlenir", () => {
    expect(attemptedRemovals(["npm test && rm scratch.mjs"], root)).toEqual(["scratch.mjs"]);
    expect(attemptedRemovals(["(cd src && rm tmp.ts)"], root)).toEqual(["src/tmp.ts"]);
    expect(attemptedRemovals(["cd /tmp", "rm x.mjs"], root)).toEqual([]); // cd proje dışına → proje dosyası değil
  });
  it("proje dışı, joker, değişken ve rm olmayan komut atlanır", () => {
    expect(attemptedRemovals(["rm /tmp/claude/x.mjs", "rm *.mjs", "rm $F", "cat rm.txt", "echo rm a.js"], root)).toEqual([]);
  });
});

// Prompt 126 (deneme 93, 98, 100): ajan test aracını bulmak için `find /` ve `find ~` koşturdu; MyCL komutu zaten biliyordu.
describe("düşman testi ajanına MyCL'in test komutu verilir; proje dışında arama yok (prompt 126)", () => {
  const SPEC = "- **AC1**: shipments persist an initial status";
  it("(a) suiteCmd verilince kullanıcı iletisi komutu birebir içerir", () => {
    const m = adversarialUserMessage(SPEC, ".venv/bin/python -m pytest -q");
    expect(m).toContain(
      "The project's test command — run tests exactly with this; do not search the filesystem for test tools: `.venv/bin/python -m pytest -q`",
    );
    expect(m).toContain("To run a subset, use this runner's own file or test selection syntax; before you finish, run the full command above unchanged.");
    expect(m).toContain("running it as given is allowed — the no-install rule is about YOU adding or installing packages.");
    expect(m.startsWith(`SPEC (acceptance criteria to attack):\n${SPEC}`)).toBe(true);
    expect(m.endsWith("Write + run adversarial tests now; then emit the JSON verdict.")).toBe(true);
  });
  it("(b) null iken bugünkü ileti birebir (kural sistem isteminde)", () => {
    expect(adversarialUserMessage(SPEC, null)).toBe(
      `SPEC (acceptance criteria to attack):\n${SPEC}\n\nWrite + run adversarial tests now; then emit the JSON verdict.`,
    );
    expect(adversarialUserMessage(SPEC, "  ")).toBe(adversarialUserMessage(SPEC, null));
  });
  it("(c) sistem isteminde proje dışı arama yasağı var", () => {
    expect(ADVERSARIAL_SYSTEM).toContain(
      "Do not search or list anything outside the project directory (no `find /`, no `find ~`, no listing home",
    );
    expect(ADVERSARIAL_SYSTEM).toContain("directories); the test command you are given is how to run tests.");
  });
  it("kablolama ve davranış regresyonu: aynı komut ajana ve takım sonrası koşuya gider; düzeltme geçişinde koşmaz", () => {
    const p8 = readFileSync(new URL("../src/phase-8.ts", import.meta.url), "utf-8");
    expect(p8).toContain("const adv = await runAdversarialTester(this.state, this.config, suiteCmd).catch(");
    expect(p8).toContain("if (adv.ran) await this.checkSuiteAfterAdversarial(suiteCmd, adv);");
    expect(p8).toContain('await this.recordProbeTrace("adversarial-test-not-run", "duzeltme gecisi (yalniz ana Faz 8 gecisinde kosar)");');
    const at = readFileSync(new URL("../src/adversarial-test.ts", import.meta.url), "utf-8");
    expect(at).toContain("userMessage: adversarialUserMessage(spec, suiteCmd),");
    // Hüküm ayrıştırma aynen.
    expect(parseAdversarialVerdict('done {"broke":false,"failures":[]}')).toEqual({ broke: false, failures: [] });
  });
});
