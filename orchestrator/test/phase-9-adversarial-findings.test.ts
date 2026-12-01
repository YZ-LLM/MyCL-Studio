// Prompt 119 (deneme 94): Faz 8'in düşman testi bulgusu ("AC1: a newly created shipment is not persisted with an initial
// status …") Faz 9'da kayboldu. Bağlam bölümü tek başına yetmiyordu: her bulucu kendi merceğine kilitli ("Hunt ONLY this
// class of issue"), "testle kanıtlanmış spec ihlali" hiçbir merceğin sınıfı değil → bulgu çürütücüye hiç ulaşmadı, Faz 14'te
// düştü (~13 dk). Bulgular artık bulucular atlanarak doğrudan çürütücüye gider. CLI sahtelenir; gerçek ajan koşmaz.

import { beforeEach, describe, expect, it, vi } from "vitest";

const { runCliMock } = vi.hoisted(() => ({ runCliMock: vi.fn() }));
vi.mock("../src/cli-run.js", () => ({ runClaudeCli: runCliMock }));
vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: vi.fn(),
  emitAgentEvent: vi.fn(),
}));

import { runDebateReview, WAVE1_AXES, type DebateFinding, type DebateReviewContext } from "../src/phase-9-debate-review.js";
import { adversarialDebateFindings, adversarialFindingsSection } from "../src/phase-9.js";

const AC1 =
  "AC1: a newly created shipment is not persisted with an initial status — app/db.py create_shipment() inserts only the " +
  "shipments row and never writes a status_history entry. Test tests/integration/test_shipment_adversarial.py fails.";
const EVENTS = [{ phase: 8, event: "adversarial-test-fail", ts: 200, detail: AC1 }];
const OTHER1 = "Error endpoint leaks stack trace";
const OTHER2 = "Non-numeric shipment id returns 500";

const ctx = (adversarialFindings?: DebateFinding[]): DebateReviewContext => ({
  specRisks: "-",
  phase9Audit: "-",
  techDebtFindings: "-",
  changedFiles: "-",
  ...(adversarialFindings ? { adversarialFindings } : {}),
});

type Verdict = { is_real: boolean; conflicts_with_spec?: boolean; conflict?: string };
/** Bulucu: yalnız ilk Dalga 1 merceği `finderRisks` döndürür. Çürütücü: riske göre hüküm (varsayılan gerçek). */
function wire(opts: { finderRisks?: string[]; verdicts?: Record<string, Verdict>; wave1Fails?: boolean } = {}) {
  const validated: string[] = [];
  runCliMock.mockImplementation(async (p: { systemPrompt: string }) => {
    const sp = p.systemPrompt;
    if (sp.includes("adversarial VERIFIER")) {
      const risk = /\nRisk: (.*)\n/.exec(sp)?.[1] ?? "";
      validated.push(risk);
      const v = Object.entries(opts.verdicts ?? {}).find(([k]) => risk.startsWith(k))?.[1] ?? { is_real: true };
      return { ok: true, text: JSON.stringify({ kind: "verdict", ...v }) };
    }
    const wave1 = WAVE1_AXES.some((a) => sp.includes(`## YOUR SINGLE LENS: ${a.label}\n`));
    if (wave1 && opts.wave1Fails) return { ok: false, error: "cli down", text: "" };
    const first = sp.includes(`## YOUR SINGLE LENS: ${WAVE1_AXES[0].label}\n`);
    const findings = first
      ? (opts.finderRisks ?? []).map((risk) => ({ risk, decision: "fix", fix_phase: "code", severity: "medium", detail: "x" }))
      : [];
    return { ok: true, text: JSON.stringify({ kind: "findings", findings }) };
  });
  return validated;
}

// Prompt 120: gövdeli blok şart. `() => runCliMock.mockReset()` sahtenin kendisini döndürür; Vitest, beforeEach'in döndürdüğü
// fonksiyonu test sonrası temizlik kancası sayıp ARGÜMANSIZ çağırır → wire()'ın kurduğu uygulama `p` tanımsızken koşup düşer.
beforeEach(() => {
  runCliMock.mockReset();
});

describe("adversarialDebateFindings — dönüştürücü", () => {
  it("bu yinelemenin faz 8 olayları; ilk cümle (≤120) risk, ayrıntı aynen; fix/code/high", () => {
    const out = adversarialDebateFindings(
      [
        { phase: 8, event: "adversarial-test-fail", ts: 50, detail: "eski tur." },
        ...EVENTS,
        { phase: 9, event: "adversarial-test-fail", ts: 210, detail: "yanlış faz." },
      ],
      100,
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual({
      risk: AC1.slice(0, 120), // ilk cümle 120 karakterden uzun → kesilir
      decision: "fix",
      detail: AC1,
      fix_phase: "code",
      severity: "high",
      axis: "adversarial-test",
    });
    expect(out[0].risk.length).toBeLessThanOrEqual(120);
    // Kısa ilk cümle noktasıyla birlikte alınır; ayrıntı boşsa sabit risk metni.
    expect(adversarialDebateFindings([{ phase: 8, event: "adversarial-test-fail", ts: 1, detail: "Kısa. İkinci cümle." }], 0)[0].risk).toBe("Kısa.");
    expect(adversarialDebateFindings([{ phase: 8, event: "adversarial-test-fail", ts: 1 }], 0)[0]).toMatchObject({ risk: "Phase 8 adversarial test failed", detail: undefined });
  });
  it("bağlam bölümüyle aynı süzgeç ve aynı en çok 5 sınırı; bölüm aynen", () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ phase: 8, event: "adversarial-test-fail", ts: 200 + i, detail: `b${i}.` }));
    expect(adversarialDebateFindings(many, 100).map((f) => f.detail)).toEqual(["b2.", "b3.", "b4.", "b5.", "b6."]);
    expect(adversarialFindingsSection(many, 100).split("\n- ").length - 1).toBe(5);
    expect(adversarialDebateFindings([], 0)).toEqual([]);
  });
});

describe("runDebateReview — düşman testi bulgusu doğrudan çürütücüye", () => {
  it("(a) deneme 94: 1 düşman testi bulgusu + bulucuların 2 bulgusu → çürütücü 3'ünü görür; doğrulanan fix/code olur", async () => {
    const validated = wire({ finderRisks: [OTHER1, OTHER2] });
    const r = await runDebateReview("/p", "m", undefined, ctx(adversarialDebateFindings(EVENTS, 100)));
    expect(validated).toHaveLength(3);
    const adv = r.findings.find((f) => f.axis === "adversarial-test");
    expect(adv).toMatchObject({ decision: "fix", fix_phase: "code", severity: "high" });
    expect(r.rawCount).toBe(3);
    expect(r.confirmedCount).toBe(3);
  });
  it("(b) çürütücü düşman testi bulgusunu çürütürse karar listesinde yer almaz", async () => {
    wire({ finderRisks: [OTHER1], verdicts: { "AC1:": { is_real: false } } });
    const r = await runDebateReview("/p", "m", undefined, ctx(adversarialDebateFindings(EVENTS, 100)));
    expect(r.findings.map((f) => f.risk)).toEqual([OTHER1]);
  });
  it("(c) olay yoksa çürütücüye giden liste bugünküyle aynı", async () => {
    const a = wire({ finderRisks: [OTHER1, OTHER2] });
    await runDebateReview("/p", "m", undefined, ctx(adversarialDebateFindings([], 0)));
    const b = wire({ finderRisks: [OTHER1, OTHER2] });
    await runDebateReview("/p", "m", undefined, ctx());
    expect(a).toEqual([OTHER1, OTHER2]);
    expect(b).toEqual(a);
  });
});

describe("davranış regresyonu (kural 14)", () => {
  it("bulucular hiçbir şey bulmasa da düşman testi bulgusu varken erken dönüş yok", async () => {
    const validated = wire({ finderRisks: [] });
    const r = await runDebateReview("/p", "m", undefined, ctx(adversarialDebateFindings(EVENTS, 100)));
    expect(validated).toHaveLength(1);
    expect(r.findings).toHaveLength(1);
  });
  it("çürütücü patlarsa kuşkuda düşürülür", async () => {
    runCliMock.mockImplementation(async (p: { systemPrompt: string }) =>
      p.systemPrompt.includes("adversarial VERIFIER")
        ? { ok: false, error: "boom", text: "" }
        : { ok: true, text: JSON.stringify({ kind: "findings", findings: [] }) },
    );
    const r = await runDebateReview("/p", "m", undefined, ctx(adversarialDebateFindings(EVENTS, 100)));
    expect(r.findings).toEqual([]);
  });
  it("spec ile çelişen düşman testi bulgusu öteki bulgular gibi rule olur", async () => {
    wire({ verdicts: { "AC1:": { is_real: true, conflicts_with_spec: true, conflict: "out of scope" } } });
    const r = await runDebateReview("/p", "m", undefined, ctx(adversarialDebateFindings(EVENTS, 100)));
    expect(r.findings[0]).toMatchObject({ decision: "rule", fix_phase: "none" });
    expect(r.scopeBlockedCount).toBe(1);
  });
  it("Dalga 1 bulucularının hepsi düşerse fail-closed aynen (düşman testi bulgusu olsa da)", async () => {
    const validated = wire({ wave1Fails: true });
    const r = await runDebateReview("/p", "m", undefined, ctx(adversarialDebateFindings(EVENTS, 100)));
    expect(r.ok).toBe(false);
    expect(validated).toEqual([]);
  });
  it("bulucu aynı riski de bildirdiyse tekilleştirme tek karar bırakır", async () => {
    const adv = adversarialDebateFindings(EVENTS, 100);
    const validated = wire({ finderRisks: [adv[0].risk] });
    const r = await runDebateReview("/p", "m", undefined, ctx(adv));
    expect(validated).toHaveLength(1);
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0].severity).toBe("high"); // yüksek önem korunur
  });
});
