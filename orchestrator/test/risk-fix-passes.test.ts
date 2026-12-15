import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  RISK_FIX_GROUP_MAX,
  RISK_FIX_SAME_SPOT_LINES,
  RISK_FIX_SAME_SPOT_NOTE,
  planRiskFixPasses,
  riskFixCounter,
  riskFixPassText,
  type RiskFixPass,
  type RiskFixTarget,
  type RoutedRiskFix,
} from "../src/risk-fix-routing.js";
import { extractSourceLocations } from "../src/fix/evidence.js";
import { probeDeferNote, probeStrengthenFor, probeStrengthenStep } from "../src/phase-8.js";
import { codeText } from "./helpers/source-text.js";

// Prompt 170 (koşu 149-150): Faz 9 her "düzelt" kararını ayrı geçişte koşuyordu (üç arayüz geçişi komşu satırlara) ve her kod
// geçişinde test güçlendirme turu yineleniyordu.
const fx = (index: number, target: RiskFixTarget): RoutedRiskFix => ({ index, detail: `bulgu ${index + 1}`, target });
const NONE = { pendingSurvivors: false, alreadyStrengthened: false };

describe("Faz 9 geçiş planı: arayüz ve veritabanı birleşir, yer paylaşmayan kod bulguları tek tek (prompt 170, 186)", () => {
  const uiCases: Array<[number, number]> = [
    [0, 0],
    [1, 1],
    [3, 1],
    [5, 2],
  ];
  for (const [n, passCount] of uiCases) {
    it(`${n} arayüz bulgusu → ${passCount} geçiş`, () => {
      const fixes = Array.from({ length: n }, (_, i) => fx(i, 5));
      const passes = planRiskFixPasses(fixes, NONE);
      expect(passes.length).toBe(passCount);
      expect(passes.every((p) => p.kind === "fix" && p.target === 5)).toBe(true);
      const sizes = passes.map((p) => (p.kind === "fix" ? p.items.length : 0));
      expect(sizes.every((s) => s <= RISK_FIX_GROUP_MAX)).toBe(true);
      expect(sizes.reduce((a, b) => a + b, 0)).toBe(n);
    });
  }
  it("en çok 4 bulgu bir geçişte; karar sırası korunur", () => {
    expect(RISK_FIX_GROUP_MAX).toBe(4);
    const passes = planRiskFixPasses(Array.from({ length: 5 }, (_, i) => fx(i, 5)), NONE);
    expect(passes.map((p) => (p.kind === "fix" ? p.items.map((it) => it.index) : []))).toEqual([[0, 1, 2, 3], [4]]);
  });
  it("sıra: arayüz → veritabanı → kod; konumsuz kod bulguları tek tek; son kod geçişi güçlendirir", () => {
    const fixes = [fx(0, 8), fx(1, 5), fx(2, 7), fx(3, 8), fx(4, 5), fx(5, 7)];
    const passes = planRiskFixPasses(fixes, NONE);
    expect(passes.map((p) => [p.kind, p.target, p.kind === "fix" ? p.items.map((it) => it.index) : []])).toEqual([
      ["fix", 5, [1, 4]],
      ["fix", 7, [2, 5]],
      ["fix", 8, [0]],
      ["fix", 8, [3]],
    ]);
    const code = passes.filter((p) => p.kind === "fix" && p.target === 8);
    expect(code.map((p) => ("strengthen" in p ? p.strengthen : null))).toEqual(["defer", "final"]);
  });
});

// Prompt 186 (deneme 158): 20 kod bulgusunun 13'ü dört kusurun başka merceklerden gelen kopyasıydı; her biri ayrı geçişte koştu,
// sonraki kopyalar "repro-first ihlali … 0 dosya" ile düştü. Veri: 158'in 20 `risk-fix-dispatch` ayrıntısı (kod geçişleri, sırayla).
const RUN_158_CODE_FINDINGS = [
  "src/hooks/useAnimals.js:39 gövdeyi {name, species, ownerName, ownerPhone} olarak gönderiyor; server/app.ts:112 ise req.b",
  "src/hooks/useAppointments.js:46 {animalId, date, timeSlot} gönderiyor; server/app.ts:147-149 animal_id ve time okuyor → ",
  "src/hooks/useAppointments.js:67 `fetch(.../cancel, {method: 'PATCH'})` çağırıyor; server/app.ts:207 rotayı yalnızca POST",
  "src/hooks/useAppointments.js:83 `/api/appointments?date=...` çağırıyor; server/app.ts:138 query'yi tamamen yok sayıp tüm",
  "Spec randevuları sabit 30 dakikalık dilimlerde tutuyor; server/app.ts:26 TIME_RE ve app.ts:34-37 isValidClockTime herhan",
  "src/hooks/useAppointments.js:83 fetches `/api/appointments?date=${date}`, but the handler at server/app.ts:138 takes `_r",
  "src/hooks/useAnimals.js:39 posts `{name, species, ownerName, ownerPhone}` while server/app.ts:110-117 reads `req.body.ow",
  "src/hooks/useAppointments.js:46 posts `{animalId, date, timeSlot}`; server/app.ts:147-156 reads `animal_id` and `time` a",
  "src/hooks/useAppointments.js:67 calls `fetch(.../cancel, {method: \"PATCH\"})` while server/app.ts:207 registers only `app",
  "src/hooks/useAppointments.js:83 requests `/api/appointments?date=...`, but server/app.ts:138 ignores query params entire",
  "src/hooks/useAnimals.js:38 gövdede {name, species, ownerName, ownerPhone} gönderiyor; server/app.ts:109-111 yalnızca req",
  "src/hooks/useAppointments.js:42-45 {animalId, date, timeSlot} POST ediyor; server/app.ts:140-142 animal_id ve time bekli",
  "src/hooks/useAppointments.js:68 `fetch(/api/appointments/${id}/cancel, {method:'PATCH'})`; server/app.ts:201 yalnızca ap",
  "src/hooks/useAppointments.js:82 `/api/appointments?date=...` çağırıyor; server/app.ts:134-139 query parametresini yok sa",
  "server/index.ts:14 `app.listen(PORT, ...)` çağrısını host argümanı olmadan yapıyor; Node bu durumda 0.0.0.0 (tüm arayüzl",
  "src/context/LangContext.jsx:23 `localStorage.getItem(\"lang\")` ve src/context/ThemeContext.jsx:22 `localStorage.getItem(\"",
  "server/index.ts:14-16 `app.listen(PORT, cb)` çağrısına hiçbir `.on('error')` bağlanmamış ve SIGINT/SIGTERM dinleyicisi y",
  "tests/integration/appointments.test.ts:33 ve adversarial.test.ts:28 hayvanı `send({name, species, owner_name})` ile, ran",
  "`grep -rni 'phone|telefon' tests server src` çıktısında tests/ ve server/ altında TEK bir eşleşme yok; alan yalnızca src",
  "server/app.ts:236-243: `try { res.json(errorsStore ? errorsStore.listErrors(200) : []) } catch (listErr) { log.error(...",
];
/** index.ts'teki gibi: konum bulgu metnindeki ilk konum. */
const routedCode = (details: readonly string[]): RoutedRiskFix[] =>
  details.map((detail, index) => {
    const spot = extractSourceLocations(detail)[0];
    return { index, detail, target: 8 as const, ...(spot ? { spot } : {}) };
  });
const at = (index: number, file: string | null, line = 0): RoutedRiskFix => ({
  index,
  detail: `bulgu ${index + 1}`,
  target: 8,
  ...(file ? { spot: { file, line } } : {}),
});
const groups = (passes: RiskFixPass[]): number[][] =>
  passes.filter((p) => p.kind === "fix" && p.target === 8).map((p) => (p.kind === "fix" ? p.items.map((it) => it.index + 1) : []));

describe("aynı yeri gösteren kod bulguları tek geçiş (prompt 186)", () => {
  it("deneme 158: 20 kod bulgusu → 10 geçiş, dört kusurun kopyaları kendi grubunda", () => {
    expect(RUN_158_CODE_FINDINGS.length).toBe(20);
    const passes = planRiskFixPasses(routedCode(RUN_158_CODE_FINDINGS), NONE);
    expect(passes.length).toBe(10);
    expect(groups(passes)).toEqual([
      [1, 7, 11], // useAnimals.js:39/39/38
      [2, 8, 12], // useAppointments.js:46/46/42-45
      [3, 9, 13], // :67/:67/:68
      [4, 6, 10, 14], // :83/:83/:83/:82
      [5],
      [15, 17], // server/index.ts:14 ve :14-16
      [16],
      [18],
      [19], // konumsuz
      [20],
    ]);
    expect(passes.map((p) => ("strengthen" in p ? p.strengthen : null))).toEqual([...Array(9).fill("defer"), "final"]);
  });
  it("aralık biçimi okunmasaydı (`a.js:42-45` → konum yok) aynı veri 12 geçiş olurdu", () => {
    const withoutRanges = routedCode(RUN_158_CODE_FINDINGS).map((f) =>
      /:\d+-\d+/.test(f.detail.split(" ")[0] ?? "") ? { index: f.index, detail: f.detail, target: f.target } : f,
    );
    expect(planRiskFixPasses(withoutRanges, NONE).length).toBe(12);
  });
  it("hiçbir kod bulgusu yer paylaşmıyorsa plan eskisiyle birebir (her bulgu kendi geçişinde, son geçiş 'final')", () => {
    const fixes = [at(0, "a.js", 10), at(1, null), at(2, "b.js", 10), at(3, "a.js", 30), fx(4, 5)];
    expect(planRiskFixPasses(fixes, NONE)).toEqual([
      { kind: "fix", target: 5, items: [fixes[4]] },
      { kind: "fix", target: 8, items: [fixes[0]], strengthen: "defer" },
      { kind: "fix", target: 8, items: [fixes[1]], strengthen: "defer" },
      { kind: "fix", target: 8, items: [fixes[2]], strengthen: "defer" },
      { kind: "fix", target: 8, items: [fixes[3]], strengthen: "final" },
    ]);
  });
  it(`satır farkı ${RISK_FIX_SAME_SPOT_LINES} birlikte, 6 ayrı; başka dosya ayrı`, () => {
    expect(RISK_FIX_SAME_SPOT_LINES).toBe(5);
    expect(groups(planRiskFixPasses([at(0, "a.js", 10), at(1, "a.js", 15)], NONE))).toEqual([[1, 2]]);
    expect(groups(planRiskFixPasses([at(0, "a.js", 15), at(1, "a.js", 10)], NONE))).toEqual([[1, 2]]);
    expect(groups(planRiskFixPasses([at(0, "a.js", 10), at(1, "a.js", 16)], NONE))).toEqual([[1], [2]]);
    expect(groups(planRiskFixPasses([at(0, "a.js", 10), at(1, "b.js", 10)], NONE))).toEqual([[1], [2]]);
  });
  it("karşılaştırma geçişin İLK üyesiyle, zincirleme yok: 39, 44, 49 → {39, 44} ve {49}", () => {
    expect(groups(planRiskFixPasses([at(0, "a.js", 39), at(1, "a.js", 44), at(2, "a.js", 49)], NONE))).toEqual([[1, 2], [3]]);
  });
  it("konumsuz bulgu tek kalır; ona da kimse katılmaz", () => {
    expect(groups(planRiskFixPasses([at(0, "a.js", 10), at(1, null), at(2, "a.js", 10), at(3, null)], NONE))).toEqual([[1, 3], [2], [4]]);
  });
  it("grupta üst sınır yok (kopyalar bölünmez)", () => {
    const many = Array.from({ length: RISK_FIX_GROUP_MAX + 3 }, (_, i) => at(i, "a.js", 40));
    expect(groups(planRiskFixPasses(many, NONE))).toEqual([many.map((f) => f.index + 1)]);
  });
  it("son bulgu önceki bir gruba katılınca 'final' yine plan sırasındaki son kod geçişinde", () => {
    const passes = planRiskFixPasses([at(0, "a.js", 10), at(1, "b.js", 50), at(2, "a.js", 12)], NONE);
    expect(groups(passes)).toEqual([[1, 3], [2]]);
    expect(passes.map((p) => ("strengthen" in p ? p.strengthen : null))).toEqual(["defer", "final"]);
    const done = planRiskFixPasses([at(0, "a.js", 10), at(1, "a.js", 12)], { pendingSurvivors: true, alreadyStrengthened: true });
    expect(done.map((p) => ("strengthen" in p ? p.strengthen : null))).toEqual(["defer"]);
  });
  it("çok bulgulu KOD geçişinin metni aynı yer paragrafını taşır; tek bulgu ve arayüz/veritabanı metni bayt bayt aynı", () => {
    const B = "\n\nSCOPE BOUNDARY";
    const H = "\n\nHARDENING BOUNDARY";
    const E = "\n\nE2E";
    expect(riskFixPassText(["a", "b"], B, H, E, true)).toBe(
      `Fix ALL of the following 2 findings in this one pass:\n\n1. a\n\n2. b\n\n${RISK_FIX_SAME_SPOT_NOTE}${B}${H}${E}`,
    );
    expect(riskFixPassText(["a", "b"], B, H, E)).toBe("Fix ALL of the following 2 findings in this one pass:\n\n1. a\n\n2. b" + B + H + E);
    expect(riskFixPassText(["tek"], B, H, E, true)).toBe("tek" + B + H + E);
    expect(RISK_FIX_SAME_SPOT_NOTE).toContain("may describe the same defect seen through different lenses.");
    expect(RISK_FIX_SAME_SPOT_NOTE).toContain("Write a failing test first for each DISTINCT defect among them");
    expect(RISK_FIX_SAME_SPOT_NOTE).toContain("In your final summary say, per finding number, which test covers it.");
  });
  it("kablolama: konum bulgu metnindeki ilk konumdan, kod geçişi metne işaretlenir, sohbet satırı yeni kuralı söyler", () => {
    const idx = codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8"));
    expect(idx).toContain('import { extractFilePaths, extractSourceLocations } from "./fix/evidence.js";');
    expect(idx).toContain("const spot = extractSourceLocations(detail)[0]; routed.push({ index: i, detail, target: route.target, ...(spot ? { spot } : {}) });");
    expect(idx).toContain("e2eContractSection(e2eContractFor(cfg.features)), target === 8, );");
    expect(idx).toContain("kod bulguları tek tek, aynı yeri gösterenler tek geçişte).`,");
    expect(idx).not.toContain("kod bulguları tek tek).`");
    // çok bulgulu geçişin sohbet ve düşüş satırları (prompt 170) kod hedefinde de aynı yoldan: hepsi açık bırakılır
    expect(idx).toContain("? `⚠️ Risk ${counter} düzeltilemedi (${phaseName}) — geçişteki ${items.length} bulgunun hepsi açık bırakıldı, sonraki geçişe geçiyorum.`");
  });
});

describe("test güçlendirme bu istekte bir kez (prompt 170)", () => {
  it("kod düzeltmesi var → yalnız son kod geçişi 'final'; ek geçiş yok", () => {
    const passes = planRiskFixPasses([fx(0, 8), fx(1, 8), fx(2, 5)], { pendingSurvivors: true, alreadyStrengthened: false });
    expect(passes.some((p) => p.kind === "strengthen")).toBe(false);
    expect(passes.filter((p) => "strengthen" in p && p.strengthen === "final").length).toBe(1);
    expect(passes[passes.length - 1]).toMatchObject({ kind: "fix", target: 8, strengthen: "final" });
  });
  it("kod düzeltmesi yok + son yoklamada kaçan var → sona tek güçlendirme geçişi", () => {
    const passes = planRiskFixPasses([fx(0, 5)], { pendingSurvivors: true, alreadyStrengthened: false });
    expect(passes.map((p) => p.kind)).toEqual(["fix", "strengthen"]);
    expect(planRiskFixPasses([], { pendingSurvivors: true, alreadyStrengthened: false })).toEqual([{ kind: "strengthen", target: 8 }]);
  });
  it("kaçan yok → ek geçiş yok", () => {
    expect(planRiskFixPasses([fx(0, 5)], NONE).map((p) => p.kind)).toEqual(["fix"]);
    expect(planRiskFixPasses([], NONE)).toEqual([]);
  });
  it("sürdürme: bu istekte güçlendirme zaten açıldıysa ikinci kez açılmaz", () => {
    const done = { pendingSurvivors: true, alreadyStrengthened: true };
    expect(planRiskFixPasses([], done)).toEqual([]);
    const passes = planRiskFixPasses([fx(0, 8), fx(1, 8)], done);
    expect(passes.map((p) => ("strengthen" in p ? p.strengthen : null))).toEqual(["defer", "defer"]);
  });
  const stepCases: Array<{ name: string; isFixMode: boolean; mode: "defer" | "final" | undefined; done: boolean; strengthen: boolean }> = [
    { name: "ana geçiş ölçer", isFixMode: false, mode: undefined, done: false, strengthen: false },
    { name: "Faz 9 dışı düzeltme geçişi bugünkü gibi açar", isFixMode: true, mode: undefined, done: false, strengthen: true },
    { name: "dağıtımın ara kod geçişi ölçer", isFixMode: true, mode: "defer", done: false, strengthen: false },
    { name: "dağıtımın son kod geçişi açar", isFixMode: true, mode: "final", done: false, strengthen: true },
    { name: "son kod geçişi, zaten açıldıysa ölçer", isFixMode: true, mode: "final", done: true, strengthen: false },
  ];
  for (const c of stepCases) {
    it(`probeStrengthenStep: ${c.name}`, () => {
      const r = probeStrengthenStep({ isFixMode: c.isFixMode, mode: c.mode, doneThisRequest: c.done });
      expect(r.strengthen).toBe(c.strengthen);
      if (!r.strengthen) expect(probeDeferNote(r.reason).length).toBeGreaterThan(0);
    });
  }
  it("güçlendirme durumu başka isteğe aitse boş başlar", () => {
    expect(probeStrengthenFor({ iteration_started_at: 5, probe_strengthen: { ts: 5, pending: true, done: true } })).toEqual({
      ts: 5,
      pending: true,
      done: true,
    });
    expect(probeStrengthenFor({ iteration_started_at: 6, probe_strengthen: { ts: 5, pending: true, done: true } })).toEqual({
      ts: 6,
      pending: false,
      done: false,
    });
  });
});

describe("birleşik düzeltme metni (prompt 170)", () => {
  const B = "\n\nSCOPE BOUNDARY";
  const H = "\n\nHARDENING BOUNDARY";
  it("tek bulgu → bugünkü metin aynen", () => {
    expect(riskFixPassText(["tek bulgu"], B, H)).toBe("tek bulgu" + B + H);
  });
  it("birden çok → numaralı liste, sınır ekleri bir kez", () => {
    const t = riskFixPassText(["a", "b", "c"], B, H);
    expect(t).toContain("Fix ALL of the following 3 findings in this one pass:");
    expect(t).toContain("1. a\n\n2. b\n\n3. c");
    expect(t.split("SCOPE BOUNDARY").length - 1).toBe(1);
    expect(t.split("HARDENING BOUNDARY").length - 1).toBe(1);
    expect(t.endsWith(B + H)).toBe(true);
  });
  it("sayaç hangi bulguları kapsadığını söyler", () => {
    expect(riskFixCounter([{ index: 0 }], 6)).toBe("1/6");
    expect(riskFixCounter([{ index: 0 }, { index: 2 }, { index: 3 }], 6)).toBe("1, 3, 4/6");
  });
});

describe("kablolama (prompt 170)", () => {
  const idx = codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8"));
  const fn = idx.slice(idx.indexOf("async function dispatchRiskFixes("), idx.indexOf("async function advanceToNextPhaseInner("));
  it("yabancı projede onay bulgu başına; yalnız onaylananlar plana girer", () => {
    const consent = fn.indexOf("fixes = fixesAll.filter((_, i) => okKeys.has(String(i)));");
    expect(consent).toBeGreaterThan(-1);
    expect(fn.indexOf("fixes.forEach((f, i) => {")).toBeGreaterThan(consent);
    expect(fn.indexOf("const passes = planRiskFixPasses(routed, { pendingSurvivors: ps.pending, alreadyStrengthened: ps.done });")).toBeGreaterThan(
      fn.indexOf("fixes.forEach((f, i) => {"),
    );
  });
  it("kod geçişine kip verilir ve geçiş bitince temizlenir; güçlendirme işareti geçiş düşse de taşınır", () => {
    expect(fn).toContain("probe_strengthen_mode: \"strengthen\" in fixPass ? fixPass.strengthen : \"defer\"");
    expect(fn).toContain("else state = { ...state, pending_backend_fix: undefined, probe_strengthen_mode: undefined };");
    expect(fn).toContain("state = { ...state, probe_strengthen: (p8 as Phase8Controller).statePatch.probe_strengthen };");
    expect(fn).toContain("await runController(ctrl, () => ctrl.runDeferredTestStrengthening(), \"Testler güçlendiriliyor — Faz 8\");");
    expect(fn).toContain("detail: `${phaseName} <= test güçlendirme`,");
  });
  it("son kod geçişi yoklamaya varmazsa kaçanlar için tek güçlendirme geçişi eklenir (bir kez)", () => {
    // Prompt 189 A2: son kod geçişi kanıtla kapandıysa borçlu kalan güçlendirme de sona eklenir; borç yokken koşul öncekiyle aynı.
    expect(fn).toContain("const now = probeStrengthenFor(state); if (strengthenRan || now.done || (!now.pending && !finalStrengthenOwed)) break; pass = { kind: \"strengthen\", target: 8 };");
    expect(fn).toContain('if (pass.kind === "strengthen") { strengthenRan = true; if (isUserInitiatedAbort()) {');
  });
  it("tek faz koşusu güçlendirmeyi ertelemez; 'final' yoklama bütün isteğe bakar; durdurulan tur işaretlenmez", () => {
    // Prompt 256: çağrısı olmayan tek faz koşusu (`runPhaseOnce`) silindi; Faz 8 yalnız akış döngüsünden koşar (arkasından Faz 9
    // dağıtımı gelir). Prompt 233: Faz 8 iş parçası bilgisini alır (iş parçalarında yerel yazar kullanılmaz).
    expect(idx).not.toContain("async function runPhaseOnce(");
    expect(idx).toContain("const p8 = new Phase8Controller({ state, config: cfg, spec, isPiece: await currentTaskIsPiece(state.project_root) });");
    const p8 = codeText(readFileSync(new URL("../src/phase-8.ts", import.meta.url), "utf-8"));
    expect(p8).toContain('return this.probeMode() === "final" ? { ...this.state, fix_checkpoint_ref: undefined } : this.state;');
    expect(p8).toContain('if (this.probeMode() === "final" && !this.userAborted) this.setProbeStrengthen({ done: true });');
    // Prompt 261 D: saklanan kaçan yakalandığı ölçülmeden işaret kapanmaz.
    expect(p8).toContain('if (rec.keep.length === 0 && (!this.isFixMode || this.probeMode() === "final")) this.setProbeStrengthen({ pending: false });');
    expect(p8).toContain("this.setProbeStrengthen({ pending: true, cmd: testCmd });");
    expect(p8).toContain('(await resolveMechanicalCmd({ type: "profile_key", key: "test" }, this.state)) ?? probeStrengthenFor(this.state).cmd ?? null;');
    expect(p8).toContain('return this.strengthenLeftUnverified ? "fail" : "complete";');
  });
  it("tek bulgulu geçişin denetim satırı bugünküyle aynı biçimde", () => {
    expect(fn).toContain(": `${phaseName} <= ${items[0].detail.slice(0, 120)}`,");
    expect(fn).toContain("`${phaseName} <= ${items.length} bulgu: ${items.map((it) => it.detail.slice(0, 60)).join(\" | \")}`.slice(0, 300)");
  });
});
