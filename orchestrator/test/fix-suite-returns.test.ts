// Prompt 251 (deneme 273): Faz 9'un arayüz düzeltmesi on testi kırdı; "tweak verified" birim testlerini koşmuyordu, Faz 10'un
// gerileme koruması kırıkları "önceden var olan" saydı, akış kırmızı takımla Faz 14'e kadar yürüdü. Artık Faz 9'un her düzeltme
// geçişinden sonra MyCL takımı koşar, yeni kırılmada aynı düzeltmeye en çok 3 kez döner (prompt 280: sormaz, Faz 9 düşer); gerileme temeli isteğin
// çapasına göre. Sahte düzeltme ve sahte test koşusu; gerçek model yok.

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ chat: [] as string[], cmd: null as string | null }));
vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: vi.fn((_r: string, t: string) => void h.chat.push(t)),
}));
vi.mock("../src/base/mechanical-runner.js", async (orig) => ({
  ...(await orig<typeof import("../src/base/mechanical-runner.js")>()),
  resolveMechanicalCmd: vi.fn(async () => h.cmd),
}));

import { appendAudit } from "../src/audit.js";
import { regressionFailureText, regressionVerdict } from "../src/regression-diff.js";
import {
  FIX_SUITE_EVENT,
  captureFixSuiteBase,
  captureRegressionBaseline,
  failureSetKey,
  fixWithSuiteReturns,
  recordFixSuiteOutcome,
  requestSuiteAnchor,
  withRequestAnchor,
  type FixSuiteRun,
} from "../src/regression-guard.js";
import { codeText } from "./helpers/source-text.js";

const CMD = "npm test";
const red = (...names: string[]): FixSuiteRun => ({ cmd: CMD, code: 1, out: names.map((n) => ` × ${n}`).join("\n") });
const green: FixSuiteRun = { cmd: CMD, code: 0, out: "all passed" };
const tmp = () => mkdtempSync(join(tmpdir(), "mycl-fix-suite-"));
const events = (root: string) =>
  readFileSync(join(root, ".mycl/audit.log"), "utf-8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as { event: string; detail?: string });

beforeEach(() => {
  h.chat = [];
  h.cmd = null;
});

describe("istek çapası (saf)", () => {
  const adv = (failures: string[] | null, ts = 10, cmd = CMD) => ({ phase: 8, event: "adversarial-red-tests", ts, detail: JSON.stringify({ cmd, failures, files: [] }) });
  it("son kayıt (düşman testi ya da Faz 9 düzeltmesi) çapadır; yoksa Faz 8 tam takım yeşilse boş küme", () => {
    expect(requestSuiteAnchor([adv(["A"]), { phase: 9, event: FIX_SUITE_EVENT, ts: 20, detail: JSON.stringify({ cmd: CMD, failures: ["A", "C"], files: [] }) }], 0, CMD)).toEqual(new Set(["A", "C"]));
    expect(requestSuiteAnchor([{ phase: 8, event: "phase-8-complete", ts: 5, detail: "green=3/3 tdd=true suite=true repro=true" }], 0, CMD)).toEqual(new Set());
    expect(requestSuiteAnchor([], 0, CMD)).toBeNull();
    expect(requestSuiteAnchor([adv(null)], 0, CMD)).toBeNull();
    expect(requestSuiteAnchor([adv(["A"], 10, "pytest")], 0, CMD)).toBeNull();
    expect(requestSuiteAnchor([adv(["A"], 1)], 5, CMD)).toBeNull(); // önceki isteğin kaydı
  });
  it("deneme 273: çapada geçen ama düzeltmeden önce kırık testler önceden var olan sayılmaz; metin nedenini söyler", () => {
    const base = withRequestAnchor({ failures: new Set(["A", "B1", "B2"]), green: false }, new Set(["A"]));
    expect([...base.failures]).toEqual(["A"]);
    expect(base.brokenInRequest).toEqual(["B1", "B2"]);
    const out = " × A\n × B1\n × B2";
    const v = regressionVerdict(base, 1, out);
    expect(v).toEqual({ kind: "new", regressed: ["B1", "B2"], preExisting: 1 });
    expect(regressionFailureText(v, true, out, base.brokenInRequest)).toContain("were broken earlier in THIS request (not pre-existing)");
    // Taban doğruyken (bütün kırıklar çapada) aynen; çapa yoksa aynen.
    const same = { failures: new Set(["A"]), green: false };
    expect(withRequestAnchor(same, new Set(["A"]))).toBe(same);
    expect(withRequestAnchor(same, null)).toBe(same);
  });
  it("gerileme koruması temeli çapayla alınır (sahte test koşusu, geçici klasör)", async () => {
    const root = tmp();
    h.cmd = `node -e "console.log(' × A'); console.log(' × B'); process.exit(1)"`;
    await appendAudit(root, { ts: 100, phase: 8, event: "adversarial-red-tests", caller: "mycl-orchestrator", detail: JSON.stringify({ cmd: h.cmd, failures: ["A"], files: [] }) });
    const base = await captureRegressionBaseline({ project_root: root, iteration_started_at: 50 } as never, 10);
    expect(base && [...base.failures]).toEqual(["A"]);
    expect(base?.brokenInRequest).toEqual(["B"]);
    expect(h.chat.some((t) => t.includes("1 kırık test bu istekte daha önce kırıldı"))).toBe(true);
  });
});

describe("Faz 9 düzeltmesi sonrası takım ve geri dönüş (sahte düzeltme, sahte takım)", () => {
  const base = { failures: new Set(["A"]), green: false };
  it("düzeltme takımı kırar, hata çıktısıyla aynı düzeltmeye dönülür ve düzelir", async () => {
    const notes: string[] = [];
    const runs = [red("A", "B"), red("A")];
    const o = await fixWithSuiteReturns({
      label: "Risk 1/2 (Faz 5 (UI))",
      baseline: base,
      runFix: async (n) => (notes.push(n), "changed"),
      runSuite: async () => runs.shift()!,
    });
    expect(o.status).toBe("green");
    expect(o.tries).toBe(2);
    expect(notes[0]).toBe("");
    expect(notes[1]).toContain("it broke tests (return 1/3)");
    expect(notes[1]).toContain("B");
    expect(h.chat).toContain("↩️ Risk 1/2 (Faz 5 (UI)): düzeltme önceden geçen testleri kırdı, aynı düzeltmeye geri dönülüyor (1/3).");
    const root = tmp();
    expect(await recordFixSuiteOutcome({ project_root: root } as never, "Risk 1/2", o)).toBeUndefined();
    const ev = events(root).find((e) => e.event === FIX_SUITE_EVENT);
    expect(JSON.parse(ev!.detail!)).toMatchObject({ cmd: CMD, failures: ["A"], tries: 2, status: "green" });
  });
  it("prompt 280: aynı testler aynı biçimde kırılırsa yaklaşım yinelenmez; soru yok, durma nedeni kırık testleri taşır, çapa yazılmaz", async () => {
    let fixes = 0;
    const o = await fixWithSuiteReturns({ label: "Risk 1, 3/3", baseline: base, runFix: async () => (fixes++, "changed"), runSuite: async () => red("A", "B") });
    expect(fixes).toBe(2); // ilk geçiş + bir geri dönüş; ikinci geçiş aynı kümeyi verdi (299'da dört geçiş boşa döndü)
    expect(o).toMatchObject({ status: "red-stopped", tries: 2, repeated: true });
    expect(h.chat.some((t) => t.includes("aynı yaklaşım yinelenmez") && t.includes("sıradaki yaklaşım denenecek"))).toBe(true);
    expect(h.chat.some((t) => t.includes("Ne yapalım"))).toBe(false);
    const root = tmp();
    const stop = await recordFixSuiteOutcome({ project_root: root } as never, "Risk 1, 3/3", o);
    expect(stop).toContain("aynı yaklaşım yinelenmez");
    expect(stop).toContain("sıradaki yaklaşım gerekiyor");
    expect(stop).toContain("B");
    expect(stop).not.toContain("kullanıcı durdurdu");
    expect(events(root).map((e) => [e.event, e.detail])).toEqual([["risk-fix-suite-red-stopped", "Risk 1, 3/3 tries=2 repeated=true"]]);
  });
  it("prompt 280: her geçişte farklı kırılırsa üç geri dönüş sürer, sonra soru olmadan durur", async () => {
    const runs = [red("A", "B"), red("A", "C"), red("A", "D"), red("A", "E")];
    let fixes = 0;
    const o = await fixWithSuiteReturns({ label: "R", baseline: base, runFix: async () => (fixes++, "changed"), runSuite: async () => runs.shift()! });
    expect(fixes).toBe(4); // ilk geçiş + 3 geri dönüş
    expect(o.status).toBe("red-stopped");
    expect(o.repeated).toBeUndefined();
    const stop = await recordFixSuiteOutcome({ project_root: tmp() } as never, "R", o);
    expect(stop).toContain("3 geri dönüşten sonra da testleri kırıyor");
  });
  it("prompt 280: kırık küme okunamıyorsa (ayrıştırılamayan çıktı) aynı sonuç sayılmaz", () => {
    expect(failureSetKey(1, " × B\n × A")).toBe(failureSetKey(1, " × A\n × B"));
    expect(failureSetKey(1, "segfault")).toBeNull();
    expect(failureSetKey(0, "ok")).toBeNull();
  });
  it("takım koşulamazsa (komut yok) görünür satır, akış sürer; kanıtla kapanan geçişte takım koşulmaz", async () => {
    const root = tmp();
    const fb = await captureFixSuiteBase({ project_root: root } as never);
    expect(fb).toEqual({ unavailable: "stack profilinde test komutu yok" });
    expect(h.chat).toContain("⚠️ Faz 9 düzeltmeleri test takımıyla doğrulanamıyor: stack profilinde test komutu yok — düzeltmeler bugünkü gibi sürüyor, takımı Faz 14 koşacak.");
    expect(events(root).map((e) => e.event)).toEqual(["risk-fix-suite-unverified"]);
    const runSuite = vi.fn();
    const o = await fixWithSuiteReturns({ label: "R", baseline: null, runFix: async () => "unchanged", runSuite });
    expect(o.status).toBe("unchanged");
    expect(runSuite).not.toHaveBeenCalled();
  });
});

describe("kablolama (index.ts)", () => {
  const idx = codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8"));
  const fn = idx.slice(idx.indexOf("async function dispatchRiskFixes("), idx.indexOf("async function advanceToNextPhaseInner("));
  it("her düzeltme geçişi döngüye sarılır; temel ilk geçişten önce; takım yoksa geçiş bugünkü gibi tek kez", () => {
    expect(fn).toContain("fixSuite ??= await captureFixSuiteBase(state);");
    expect(fn).toContain('if ("unavailable" in fs9) { await runOnce(""); continue; }');
    expect(fn).toContain("const outcome = await fixWithSuiteReturns({ label: suiteLabel, baseline: fs9.baseline, runFix: runOnce, runSuite: () => runFixSuite(state), });");
    expect(fn).not.toContain("askConsentChoice"); // prompt 280: 3/3 sorusu yok
    expect(fn).toContain("const stop = await recordFixSuiteOutcome(state, suiteLabel, outcome); if (stop) return { state, stop };");
  });
  it("düzeltme testleri kırmaya devam ederse Faz 9 düşer (hata analizi), Faz 10'a geçilmez (iki çağıran)", () => {
    const main = idx.indexOf(
      "const dispatched = await dispatchRiskFixes(state, cfg, p9.riskDecisions); state = dispatched.state; runtime.state = state; if (dispatched.stop) {",
      idx.indexOf("if (next === 9) {"),
    );
    expect(main).toBeGreaterThan(0);
    expect(idx.indexOf("await failPhase(9, { lastFailReason: dispatched.stop, lastFailEscalatable: false }); return; }", main)).toBeLessThan(
      idx.indexOf("await recordPhaseComplete(9);", main),
    );
    expect(idx).toContain('await failPhase(9, { lastFailReason: dispatched.stop, lastFailEscalatable: false }); return "stopped"; }');
  });
});
