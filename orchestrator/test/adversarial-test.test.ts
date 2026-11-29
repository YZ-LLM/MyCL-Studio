import { describe, expect, it } from "vitest";
import { ADVERSARIAL_SYSTEM, attemptedRemovals, parseAdversarialVerdict } from "../src/adversarial-test.js";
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
