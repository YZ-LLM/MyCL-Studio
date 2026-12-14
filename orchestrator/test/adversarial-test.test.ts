import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  ADVERSARIAL_FILE_LIST_MAX,
  ADVERSARIAL_SYSTEM,
  adversarialSystemPrompt,
  adversarialUserMessage,
  attemptedRemovals,
  parseAdversarialVerdict,
} from "../src/adversarial-test.js";
import { codeText } from "./helpers/source-text.js";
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
  // Prompt 248: ajan tam takımı değil yalnız yazdığı dosyaları koşar; tam takımı MyCL ajandan sonra koşar.
  it("yalnız kendi dosyalarını koş; her test ya geçer ya bildirilen ihlali gösterir; geçersiz testi kırmızı bırakma", () => {
    expect(ADVERSARIAL_SYSTEM).toContain("- Run ONLY the test files you wrote, not the full suite: MyCL runs the full suite itself right after you, outside");
    expect(ADVERSARIAL_SYSTEM).toContain("(3) RUN only the test files you");
    expect(ADVERSARIAL_SYSTEM).not.toContain("Run the FULL test suite.");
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
    expect(m).toContain(
      "Run ONLY the test files you wrote, with this runner's own file or test selection syntax; do not run the full command — MyCL runs it unchanged right after you.",
    );
    expect(m).not.toContain("before you finish, run the full command above unchanged");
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
    expect(p8).toContain("if (adv.ran) await this.checkSuiteAfterAdversarial(suiteCmd, adv, filesBefore);");
    expect(p8).toContain('await this.recordProbeTrace("adversarial-test-not-run", "duzeltme gecisi (yalniz ana Faz 8 gecisinde kosar)");');
    const at = codeText(readFileSync(new URL("../src/adversarial-test.ts", import.meta.url), "utf-8"));
    expect(at).toContain("userMessage: adversarialUserMessage(spec, suiteCmd, changed),");
    // Hüküm ayrıştırma aynen.
    expect(parseAdversarialVerdict('done {"broke":false,"failures":[]}')).toEqual({ broke: false, failures: [] });
  });
});

// Prompt 169 (koşu 148-149): ajan ilk yazmaya kadar 109-160 sn "neler değişti" aramasıyla geçiriyordu; liste hazır verilir.
describe("düşman testi ajanına bu istekte değişen dosyalar verilir (prompt 169)", () => {
  const SPEC = "- **AC1**: shipments persist an initial status";
  const OLD = `SPEC (acceptance criteria to attack):\n${SPEC}\n\nWrite + run adversarial tests now; then emit the JSON verdict.`;
  const cases: Array<{ name: string; changed: { prod: string[]; tests: string[] } | undefined; has: string[]; not: string[] }> = [
    { name: "liste yok → bugünkü ileti birebir", changed: undefined, has: [], not: ["Files changed in THIS request"] },
    {
      name: "iki liste → bölüm, ad sırası ve kural",
      changed: { prod: ["src/b.py", "src/a.py"], tests: ["tests/test_a.py"] },
      has: [
        "\n\nFiles changed in THIS request (production):\n- src/a.py\n- src/b.py\n\nTests added or changed in THIS request:\n- tests/test_a.py\n\n",
        "Read ONLY these files first. Search elsewhere only when you need to understand something a listed file imports.",
      ],
      not: ["- none"],
    },
    {
      name: "üretim listesi boş → none",
      changed: { prod: [], tests: ["tests/test_a.py"] },
      has: ["Files changed in THIS request (production):\n- none\n\nTests added or changed in THIS request:\n- tests/test_a.py"],
      not: [],
    },
  ];
  for (const c of cases) {
    it(c.name, () => {
      const m = adversarialUserMessage(SPEC, null, c.changed);
      if (!c.changed) expect(m).toBe(OLD);
      for (const h of c.has) expect(m).toContain(h);
      for (const n of c.not) expect(m).not.toContain(n);
      expect(m.startsWith(`SPEC (acceptance criteria to attack):\n${SPEC}`)).toBe(true);
      expect(m.endsWith("Write + run adversarial tests now; then emit the JSON verdict.")).toBe(true);
    });
  }
  it("40'tan fazla yol → ilk 40 (ad sırası) ve '+N more'", () => {
    const prod = Array.from({ length: 45 }, (_, i) => `src/f${String(i).padStart(2, "0")}.py`).reverse();
    const m = adversarialUserMessage(SPEC, null, { prod, tests: [] });
    expect(ADVERSARIAL_FILE_LIST_MAX).toBe(40);
    expect(m).toContain("- src/f00.py\n");
    expect(m).toContain("- src/f39.py\n- +5 more\n");
    expect(m).not.toContain("src/f40.py");
    expect(m).toContain("Tests added or changed in THIS request:\n- none");
  });
  it("komut ve liste birlikte: komut bölümü önce, liste sonra", () => {
    const m = adversarialUserMessage(SPEC, "pytest -q", { prod: ["src/a.py"], tests: [] });
    expect(m.indexOf("`pytest -q`")).toBeLessThan(m.indexOf("Files changed in THIS request"));
  });
  it("sistem istemi: liste yoksa birebir aynı; varsa adım 1 aramayla başlamaz", () => {
    expect(adversarialSystemPrompt(false)).toBe(ADVERSARIAL_SYSTEM);
    const withList = adversarialSystemPrompt(true);
    expect(withList).toContain('(1) read the spec ACs and the files listed under "Files changed in THIS request" — do NOT start by searching;');
    expect(withList).not.toContain("(1) read the spec ACs and the relevant source under test;");
    expect(ADVERSARIAL_SYSTEM).toContain("(1) read the spec ACs and the relevant source under test;");
  });
  it("kablolama: liste workChangedFiles'tan; HEAD yolunda ya da hatada liste yok", () => {
    const at = codeText(readFileSync(new URL("../src/adversarial-test.ts", import.meta.url), "utf-8"));
    expect(at).toContain("const changed = await adversarialChangedFiles(state);");
    expect(at).toContain("systemPrompt: adversarialSystemPrompt(changed !== undefined),");
    expect(at).toContain('if (resolveWorkBase(state).kind === "head") return undefined; const w = await workChangedFiles(state); if (w.base.kind === "head") return undefined;');
    expect(at).toContain("const existing = w.files.filter((f) => existsSync(join(state.project_root, f)));");
  });
});
