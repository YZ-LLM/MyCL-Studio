import { beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { State } from "../src/types.js";
import type { MyclConfig } from "../src/config.js";
import { specToMarkdown } from "../src/phase-4.js";
import { formatIterationTs } from "../src/devs-paths.js";
import { priorPhrase, readBehaviorConsent, type AcRecord } from "../src/behavior-consent.js";

// translate mock (vi.hoisted — factory'den önce). Kapı yalnız İngilizce davranış metnini çevirir;
// mock kimliği aynen döndürür → test hızlı + deterministik (gerçek LLM çağrısı yok).
const { translateMock } = vi.hoisted(() => ({ translateMock: vi.fn() }));
vi.mock("../src/translator.js", () => ({ translate: translateMock }));
// saveState no-op: kapı best-effort persist eder; testte diske state yazmaya gerek yok.
vi.mock("../src/state.js", () => ({ save: vi.fn().mockResolvedValue(undefined), loadOrInit: vi.fn() }));

import { setNeverAsk } from "../src/auto-answer.js";
import {
  runBehaviorConsentGate,
  resolveConsentAnswer,
  detectStaleConsentedArtifacts,
} from "../src/behavior-consent-gate.js";
import type { BehaviorConsentRecord } from "../src/behavior-consent.js";
import { buildExistingMap, buildPhase3Impact } from "../src/phase-3.js";

const ITER_TS = new Date("2026-07-03T10:00:00").getTime();

function specMd(acs: AcRecord[]): string {
  return specToMarkdown({
    title: "T",
    scope: "s",
    acceptance_criteria: acs.map((a) => ({ id: a.id, statement: a.statement, given: a.given, when: a.when, then: a.then })),
    out_of_scope: ["x"],
    risks: [{ title: "r", detail: "d" }],
  });
}

async function setupProject(current: AcRecord[], prior: AcRecord[] | null): Promise<string> {
  const root = await fs.mkdtemp(join(tmpdir(), "bcg-"));
  const curLabel = formatIterationTs(ITER_TS);
  await fs.mkdir(join(root, "devs", "_pending", curLabel), { recursive: true });
  await fs.writeFile(join(root, "devs", "_pending", curLabel, "iter-spec.md"), specMd(current), "utf-8");
  if (prior) {
    const priorLabel = "2026-01-01-00-00-00"; // her zaman curLabel'dan eski (sözlüksel)
    await fs.mkdir(join(root, "devs", "_pending", priorLabel), { recursive: true });
    await fs.writeFile(join(root, "devs", "_pending", priorLabel, "iter-spec.md"), specMd(prior), "utf-8");
  }
  return root;
}

function makeState(root: string, iterationCount = 2): State {
  return {
    project_root: root,
    iteration_started_at: ITER_TS,
    iteration_count: iterationCount,
    origin: "mycl",
  } as unknown as State;
}

const CONFIG = {} as unknown as MyclConfig;

/**
 * Kapıyı sürer: emitAskq stdout'a JSON yazar → yakala; her açık askq'yi decide(options) ile cevapla.
 * Kapı promise'ı çözülene dek sıralı ilerle. Dönüş: {proceed, askCount}.
 */
async function driveGate(
  state: State,
  decide: (options: string[]) => string,
): Promise<{ proceed: boolean; askCount: number; questions: string[]; chats: string[] }> {
  const seen: Array<{ id: string; options: string[]; question: string }> = [];
  const chats: string[] = []; // prompt 228: kapının sohbete yazdığı iletiler
  const spy = vi.spyOn(process.stdout, "write").mockImplementation(((chunk: unknown): boolean => {
    const s = typeof chunk === "string" ? chunk : String(chunk);
    for (const l of s.split("\n")) {
      if (!l.trim()) continue;
      try {
        const o = JSON.parse(l) as { kind?: string; data?: { id?: string; options?: string[]; question?: string; text?: string } };
        if (o.kind === "askq" && o.data?.id) seen.push({ id: o.data.id, options: (o.data.options ?? []) as string[], question: o.data.question ?? "" });
        else if (o.kind === "chat_message" && typeof o.data?.text === "string") chats.push(o.data.text);
      } catch {
        /* json olmayan stdout satırı */
      }
    }
    return true;
  }) as typeof process.stdout.write);
  try {
    let settled = false;
    let proceed = true;
    const gate = runBehaviorConsentGate(state, CONFIG).then((r) => {
      settled = true;
      proceed = r;
      return r;
    });
    let answered = 0;
    for (let i = 0; i < 500 && !settled; i++) {
      while (seen.length > answered) {
        const a = seen[answered++];
        resolveConsentAnswer(a.id, decide(a.options));
      }
      await new Promise((r) => setTimeout(r, 3));
    }
    await gate;
    return { proceed, askCount: seen.length, questions: seen.map((a) => a.question), chats };
  } finally {
    spy.mockRestore();
  }
}

const YES = (o: string[]): string => o[0]; // ilk seçenek = "Evet, değiştir" (devre kesicide "Hepsini onayla")
const NO = (o: string[]): string => o[1]; // ikinci = "Hayır, dokunma"

beforeEach(() => {
  translateMock.mockImplementation((_c: unknown, text: string) =>
    Promise.resolve({ text, model: "m", attempts: 1, elapsed_ms: 0 }),
  );
});

describe("runBehaviorConsentGate — sıfır-soru yolları (aşırı-soru koruması)", () => {
  it("iterasyon 1 → hiç sormaz, devam eder, not yok", async () => {
    const root = await setupProject([{ id: "AC1", statement: "x", then: "y" }], null);
    const state = makeState(root, 1);
    const { proceed, askCount } = await driveGate(state, YES);
    expect(proceed).toBe(true);
    expect(askCount).toBe(0);
    expect(state.pending_behavior_consent_note).toBeUndefined();
  });

  it("aynı spec (değişiklik yok) → hiç sormaz", async () => {
    const acs: AcRecord[] = [{ id: "AC1", statement: "User can log in", then: "cookie set" }];
    const root = await setupProject(acs, acs);
    const { askCount } = await driveGate(makeState(root), YES);
    expect(askCount).toBe(0);
  });

  it("saf ekleme (yeni AC) → hiç sormaz", async () => {
    const prior: AcRecord[] = [{ id: "AC1", statement: "User can log in", then: "cookie set" }];
    const current: AcRecord[] = [
      { id: "AC1", statement: "User can log in", then: "cookie set" },
      { id: "AC2", statement: "User can log out", then: "cookie cleared" },
    ];
    const { askCount } = await driveGate(makeState(await setupProject(current, prior)), YES);
    expect(askCount).toBe(0);
  });
});

describe("runBehaviorConsentGate — değişen davranış onayı", () => {
  const prior: AcRecord[] = [{ id: "AC1", statement: "User can log in", then: "session cookie set" }];
  const current: AcRecord[] = [{ id: "AC1", statement: "User can log in", then: "JWT token returned" }];

  it("EVET → 1 soru, ONAYLANAN notu enjekte, consent.jsonl 'yes'", async () => {
    const root = await setupProject(current, prior);
    const state = makeState(root);
    const { proceed, askCount } = await driveGate(state, YES);
    expect(proceed).toBe(true);
    expect(askCount).toBe(1);
    expect(state.pending_behavior_consent_note).toContain("APPROVED");
    const recs = await readBehaviorConsent(root);
    expect(recs.at(-1)?.decision).toBe("yes");
  });

  it("HAYIR → REDDEDİLEN notu (dokunma), consent.jsonl 'no'", async () => {
    const root = await setupProject(current, prior);
    const state = makeState(root);
    const { askCount } = await driveGate(state, NO);
    expect(askCount).toBe(1);
    expect(state.pending_behavior_consent_note).toContain("REFUSED");
    expect((await readBehaviorConsent(root)).at(-1)?.decision).toBe("no");
  });

  it("aynı iterasyonda yeniden koş → recall sessiz yeniden-kullan (0 yeni soru)", async () => {
    const root = await setupProject(current, prior);
    const state = makeState(root);
    await driveGate(state, YES); // ilk koş: 1 soru + kayıt
    const second = await driveGate(state, YES); // aynı iterasyon → recall
    expect(second.askCount).toBe(0);
    expect(state.pending_behavior_consent_note).toContain("APPROVED"); // not yine üretildi
  });
});

// Prompt 121 (deneme 96): anılmayan eski ölçüt "kaldırılıyor" sayılmaz; yalnız yeniden yazılıp değişen davranış sorulur.
describe("runBehaviorConsentGate — fark spec'i (prompt 121)", () => {
  const PRIOR6: AcRecord[] = [
    { id: "AC1", statement: "Creating a shipment persists recipient name, address and weight", then: "201 with the stored shipment" },
    { id: "AC2", statement: "A status update is appended to the shipment", then: "the status is recorded" },
    { id: "AC3", statement: "The status history lists every update in order", then: "updates are returned oldest first" },
    { id: "AC4", statement: "Undelivered shipments can be listed", then: "only undelivered shipments are returned" },
    { id: "AC5", statement: "Deleting a shipment removes it and its status history", then: "the shipment and its history are removed" },
    { id: "AC6", statement: "Unknown shipment ids return 404", then: "404 with a JSON error" },
  ];
  const CUR5: AcRecord[] = [
    { id: "AC1", statement: "An optional estimated delivery date can be set", then: "the date is saved" },
    { id: "AC2", statement: "The estimated delivery date is optional", then: "the field is null" },
    { id: "AC3", statement: "An invalid estimated delivery date is rejected", then: "the malformed value is refused" },
    { id: "AC4", statement: "A past estimated delivery date is rejected", then: "the earlier value is refused" },
    { id: "AC5", statement: "The estimated delivery date appears in responses", then: "the date is included" },
  ];

  it("(a) önceki 6, güncel 5 yeni ölçüt → soru yok, not yok", async () => {
    const root = await setupProject(CUR5, PRIOR6);
    const state = makeState(root);
    const { proceed, askCount } = await driveGate(state, YES);
    expect(proceed).toBe(true);
    expect(askCount).toBe(0);
    expect(state.pending_behavior_consent_note).toBeUndefined();
  });

  it("(c) hiçbir şey sorma kipinde (a) dizisi → onay notunda REMOVE yok", async () => {
    setNeverAsk(true);
    try {
      const root = await setupProject(CUR5, PRIOR6);
      const state = makeState(root);
      const { askCount } = await driveGate(state, YES);
      expect(askCount).toBe(0);
      expect(state.pending_behavior_consent_note ?? "").not.toContain("REMOVE");
    } finally {
      setNeverAsk(false);
    }
  });

  it("(d) eşleşip değişen tek ölçüt → bugünkü gibi tek soru ve CHANGE notu", async () => {
    const prior: AcRecord[] = [...PRIOR6];
    const cur: AcRecord[] = [{ id: "AC1", statement: "Deleting a shipment removes it and its status history", then: "204 and an audit entry is written" }];
    const root = await setupProject(cur, prior);
    const state = makeState(root);
    const { askCount } = await driveGate(state, YES);
    expect(askCount).toBe(1);
    expect(state.pending_behavior_consent_note).toContain("- CHANGE — from:");
    expect(state.pending_behavior_consent_note).not.toContain("REMOVE");
    expect((await readBehaviorConsent(root)).at(-1)?.decision).toBe("yes");
  });

  it("aynen yeniden yazılan ölçüt sorulmaz", async () => {
    const root = await setupProject([PRIOR6[0], ...CUR5], PRIOR6);
    expect((await driveGate(makeState(root), YES)).askCount).toBe(0);
  });

  it("yabancı proje erken dönüşü aynen", async () => {
    const root = await setupProject([{ id: "AC1", statement: "Deleting a shipment removes it and its status history", then: "x" }], PRIOR6);
    const state = { ...makeState(root), origin: "foreign" } as State;
    expect((await driveGate(state, YES)).askCount).toBe(0);
  });

  it("devre kesici (MAX_CONSENT_ASKS üstü değişen ölçüt) aynen: tek soru", async () => {
    const words = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel", "india", "juliet", "kilo", "lima", "mike"];
    const prior = words.map((w, i) => ({ id: `AC${i + 1}`, statement: `Feature ${w} works`, then: `old ${w} result` }));
    const cur = words.map((w, i) => ({ id: `AC${i + 1}`, statement: `Feature ${w} works`, then: `new ${w} result` }));
    const root = await setupProject(cur, prior);
    const state = makeState(root);
    const { proceed, askCount } = await driveGate(state, YES);
    expect(askCount).toBe(1);
    expect(proceed).toBe(true);
    expect((state.pending_behavior_consent_note ?? "").split("- CHANGE — from:").length - 1).toBe(13);
  });
});

// Prompt 228 (deneme 244): Faz 3'ün etki analizi var olan bir ölçüt için `at_risk` (dayandığı koda dokunuluyor ama davranış
// tutmalı) dediyse, o önceki ölçütle eşleşen yeni ölçüt değişiklik sayılmaz. Etki kaydı Faz 3'ün kendi kurucularıyla kurulur:
// haritanın imzası ile kapının önceki ölçüt imzasının aynı biçimde olduğu da böylece sınanır.
describe("runBehaviorConsentGate — etki analizinin korunuyor (at_risk) dediği ölçüt (prompt 228)", () => {
  const DUP_OLD: AcRecord = { id: "AC1", statement: "A repeated transfer with the same transaction id moves money only once", then: "the second request returns the first result" };
  const DUP_NEW: AcRecord = { ...DUP_OLD, then: "a repeated batch is also processed only once" };
  const FUNDS_OLD: AcRecord = { id: "AC2", statement: "A transfer above the sender balance is rejected atomically", then: "409 INSUFFICIENT_FUNDS and no balance changes" };
  const FUNDS_NEW: AcRecord = { ...FUNDS_OLD, then: "a batch whose total exceeds the balance is cancelled entirely" };
  const NAME_OLD: AcRecord = { id: "AC3", statement: "Recipient name is required", then: "error under the field" };
  const NAME_NEW: AcRecord = { ...NAME_OLD, then: "error shown in red" };

  /** Önceki ölçütlerden Faz 3 haritası (E1…En önceki sırayla) ve verilen hükümlerle bu yinelemenin etki kaydı. */
  function impactOf(prior: AcRecord[], effects: Record<string, "breaks" | "changes" | "at_risk">, o: { iterTs?: number; requested?: boolean } = {}) {
    const map = buildExistingMap({ units: [], specs: [{ label: "2026-01-01-00-00-00", md: specMd(prior), units: [] }], edd: [], intent: "", foreign: false });
    const affected = Object.entries(effects).map(([id, effect]) => ({ id, effect, requested: o.requested ?? false, why: "w" }));
    return buildPhase3Impact(map, { touched_units: [], affected }, { indirect_units: [], old_tests: [] }, o.iterTs ?? ITER_TS);
  }
  const KEPT_HEAD = "ℹ️ Bu istekteki ";
  const KEPT_TEXT = "Faz 3'teki etki analizi bu davranışların korunduğunu söyledi, bu yüzden değişiklik sayılmadı ve sorulmadı:";
  const keptMessage = (n: number, prior: AcRecord[]): string =>
    `${KEPT_HEAD}${n} yeni ölçüt aşağıdaki var olan davranışlara benziyor; ${KEPT_TEXT}\n` + prior.map((p) => `• ${priorPhrase(p)}`).join("\n");

  it("aynı imzalı at_risk maddeleri: soru yok, onay kaydı yok, not ve yasak yol boş, tek görünür ileti, kapı devam eder", async () => {
    const prior = [DUP_OLD, FUNDS_OLD];
    const root = await setupProject([DUP_NEW, FUNDS_NEW], prior);
    const state = { ...makeState(root), phase3_impact: impactOf(prior, { E1: "at_risk", E2: "at_risk" }) } as State;
    const { proceed, askCount, chats } = await driveGate(state, YES);
    expect(proceed).toBe(true);
    expect(askCount).toBe(0);
    expect(await readBehaviorConsent(root)).toEqual([]);
    expect(state.pending_behavior_consent_note).toBeUndefined();
    expect(state.behavior_consent_no_paths).toBeUndefined();
    const kept = chats.filter((t) => t.includes(KEPT_TEXT));
    expect(kept).toEqual([keptMessage(2, [DUP_OLD, FUNDS_OLD])]);
    expect(kept[0]).not.toMatch(/değiştirildi|onaylandı/);
  });

  it("aynı çift, etki maddesi changes iken (istenmiş ya da istenmemiş) bugünkü gibi sorulur", async () => {
    for (const requested of [true, false]) {
      const root = await setupProject([DUP_NEW], [DUP_OLD]);
      const state = { ...makeState(root), phase3_impact: impactOf([DUP_OLD], { E1: "changes" }, { requested }) } as State;
      const { askCount, questions, chats } = await driveGate(state, YES);
      expect(askCount).toBe(1);
      expect(questions[0]).toContain(`• Şu an: ${priorPhrase(DUP_OLD)}`);
      expect(chats.some((t) => t.includes(KEPT_TEXT))).toBe(false);
      expect(state.pending_behavior_consent_note).toContain("- CHANGE — from:");
    }
  });

  it("etki kaydı başka yinelemeninse, haritasızsa ya da yoksa bugünkü gibi sorulur", async () => {
    for (const phase3_impact of [
      impactOf([DUP_OLD], { E1: "at_risk" }, { iterTs: ITER_TS - 60_000 }),
      { ...impactOf([DUP_OLD], { E1: "at_risk" }), map: "none" as const },
      undefined,
    ]) {
      const root = await setupProject([DUP_NEW], [DUP_OLD]);
      const state = { ...makeState(root), phase3_impact } as State;
      const { askCount, chats } = await driveGate(state, YES);
      expect(askCount).toBe(1);
      expect(chats.some((t) => t.includes(KEPT_TEXT))).toBe(false);
    }
  });

  it("hiçbir şey sorma kipi: at_risk çifti onaylı değişikliğe dönmez; listelenmemiş çift bugünkü gibi onaylanır", async () => {
    setNeverAsk(true);
    try {
      const prior = [DUP_OLD, NAME_OLD];
      const root = await setupProject([DUP_NEW, NAME_NEW], prior);
      const state = { ...makeState(root), phase3_impact: impactOf(prior, { E1: "at_risk" }) } as State;
      const { askCount, chats } = await driveGate(state, YES);
      expect(askCount).toBe(0);
      const note = state.pending_behavior_consent_note ?? "";
      expect(note.split("- CHANGE — from:").length - 1).toBe(1);
      expect(note).toContain(`- CHANGE — from: ${priorPhrase(NAME_OLD)} — to: ${priorPhrase(NAME_NEW)}`);
      expect(note).not.toContain(DUP_OLD.statement);
      expect((await readBehaviorConsent(root)).map((r) => [r.decision, r.priorStatement])).toEqual([["yes", priorPhrase(NAME_OLD)]]);
      expect(chats.some((t) => t.includes("1 var olan davranış değişikliği SORULMADAN otomatik onaylandı"))).toBe(true);
      expect(chats.filter((t) => t.includes(KEPT_TEXT))).toEqual([keptMessage(1, [DUP_OLD])]);
    } finally {
      setNeverAsk(false);
    }
  });

  it("karışık: at_risk çifti ve listelenmemiş çift tek soru açar; devre kesici yalnız kalanı sayar", async () => {
    const prior = [DUP_OLD, NAME_OLD];
    const root = await setupProject([DUP_NEW, NAME_NEW], prior);
    const state = { ...makeState(root), phase3_impact: impactOf(prior, { E1: "at_risk" }) } as State;
    const { askCount, questions } = await driveGate(state, YES);
    expect(askCount).toBe(1);
    expect(questions[0]).toContain(`• Şu an: ${priorPhrase(NAME_OLD)}`);
    expect(questions[0]).not.toContain(DUP_OLD.statement);
    expect((state.pending_behavior_consent_note ?? "").split("- CHANGE — from:").length - 1).toBe(1);

    // 13 değişen ölçüt devre kesiciyi açar (yukarıdaki devre kesici testi); biri at_risk ise kalan 12 tek tek sorulur.
    const words = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel", "india", "juliet", "kilo", "lima", "mike"];
    const prior13 = words.map((w, i) => ({ id: `AC${i + 1}`, statement: `Feature ${w} works`, then: `old ${w} result` }));
    const cur13 = words.map((w, i) => ({ id: `AC${i + 1}`, statement: `Feature ${w} works`, then: `new ${w} result` }));
    const root13 = await setupProject(cur13, prior13);
    const state13 = { ...makeState(root13), phase3_impact: impactOf(prior13, { E1: "at_risk" }) } as State;
    const r13 = await driveGate(state13, YES);
    expect(r13.askCount).toBe(12);
    expect(r13.questions.every((q) => q.startsWith("Var olan bir davranışı **değiştirmek** üzereyim"))).toBe(true);
    const note13 = state13.pending_behavior_consent_note ?? "";
    expect(note13.split("- CHANGE — from:").length - 1).toBe(12);
    expect(note13).not.toContain("Feature alpha works");
  });
});

describe("detectStaleConsentedArtifacts (Layer C) — SAF", () => {
  const rec = (iteration: number, decision: "yes" | "no"): BehaviorConsentRecord => ({
    ts: 1,
    iteration,
    sig: `s${iteration}${decision}`,
    decision,
    scope: "behavior-consent",
    priorStatement: `stmt-${decision}`,
    featureFiles: [],
    testFiles: [],
  });

  it("bu iterasyonda YES var + hiç .feature yazılmadı (0) → bayat bayrağı", () => {
    const out = detectStaleConsentedArtifacts([rec(2, "yes")], 2, 0);
    expect(out).toEqual(["stmt-yes"]);
  });

  it(".feature yazıldıysa (>0) → bayrak yok", () => {
    expect(detectStaleConsentedArtifacts([rec(2, "yes")], 2, 1)).toEqual([]);
  });

  it("bu iterasyonda YES yok (yalnız NO) → bayrak yok", () => {
    expect(detectStaleConsentedArtifacts([rec(2, "no")], 2, 0)).toEqual([]);
  });

  it("başka iterasyonun YES'i bu iterasyonu etkilemez", () => {
    expect(detectStaleConsentedArtifacts([rec(1, "yes")], 2, 0)).toEqual([]);
  });
  it("prompt 174 B: eski test kaydı (old-test-change) davranış onayı sayılmaz → bayat bayrağı yok", () => {
    expect(detectStaleConsentedArtifacts([{ ...rec(2, "yes"), scope: "old-test-change", testFiles: ["t/a.test.ts"] }], 2, 0)).toEqual([]);
  });
});
