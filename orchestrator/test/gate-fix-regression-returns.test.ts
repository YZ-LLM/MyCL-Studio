// Prompt 255 (deneme 277): Faz 13'ün güvenlik onarımı kapıyı geçirdi ama önceden geçen iki testi kırdı (`regression-guard-fail`);
// onarım geri alınmadı, çözümleme okunamadı ve MyCL kapıyı kendiliğinden kabul etti. Artık gerileme yaratan kapı onarımı geri
// alınır, aynı onarıma kırık testlerin çıktısıyla en çok 3 kez dönülür, sonra sorulur; okunamayan çözümleme kapıyı kabul ettirmez.
// Sahte geri alma, sahte onarım ve sahte takım koşusu; gerçek model yok.

import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ chat: [] as string[] }));
vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: vi.fn((_r: string, t: string) => void h.chat.push(t)),
}));

import {
  FIX_SUITE_MAX_RETURNS,
  GATE_FIX_ASK_RETRY,
  GATE_FIX_ASK_STOP,
  GATE_FIX_REGRESSION_RETURN_EVENT,
  GATE_FIX_REGRESSION_STOP_EVENT,
  gateFixRegressionReturns,
} from "../src/regression-guard.js";
import { securityAnalysisUnreadable } from "../src/error-analysis.js";
import { codeText } from "./helpers/source-text.js";

type Guard = { ran: boolean; pass?: boolean; failureText?: string };
function harness(o: { restoreOk?: boolean; fix?: Array<"gate-pass" | "gate-fail" | "not-held">; guards?: Guard[]; ask?: string[] }) {
  const calls = { restore: 0, notes: [] as string[], records: [] as Array<[string, string]>, asks: [] as string[] };
  const fix = [...(o.fix ?? [])];
  const guards = [...(o.guards ?? [])];
  const asks = [...(o.ask ?? [])];
  const run = () =>
    gateFixRegressionReturns({
      phase: 13,
      label: "Faz 13 (Güvenlik) onarımı",
      failureText: "Kırık testler (newly broken by the fix, 2): tests/a.test.js > AC5",
      restore: async () => {
        calls.restore++;
        return o.restoreOk ?? true;
      },
      retryFix: async (note) => {
        calls.notes.push(note);
        return fix.shift() ?? "gate-pass";
      },
      guard: async () => guards.shift() ?? { ran: true, pass: true },
      record: async (event, detail) => void calls.records.push([event, detail]),
      ...(o.ask ? { ask: async (q: string) => (calls.asks.push(q), asks.shift() ?? GATE_FIX_ASK_STOP) } : {}),
    });
  return { calls, run };
}

beforeEach(() => {
  h.chat.length = 0;
});

describe("gerileme yaratan kapı onarımı geri alınır, aynı onarıma dönülür (prompt 255)", () => {
  it("ilk dönüşte takım yeşil → çözüldü; önce geri alındı, onarım kırık testleri gördü", async () => {
    const { calls, run } = harness({ guards: [{ ran: true, pass: true }] });
    expect(await run()).toEqual({ kind: "resolved", returns: 1 });
    expect(calls.restore).toBe(1);
    expect(calls.notes[0]).toContain("tests/a.test.js > AC5");
    expect(calls.records.map((r) => r[0])).toEqual([GATE_FIX_REGRESSION_RETURN_EVENT]);
    expect(calls.records[0]?.[1]).toContain(`return=1/${FIX_SUITE_MAX_RETURNS}`);
    expect(h.chat.some((t) => t.startsWith("↩️ Faz 13 (Güvenlik) onarımı: onarım önceden geçen testleri kırdı; onarım geri alındı"))).toBe(true);
  });
  it("3 dönüşte de gerileme → onarım geri alınmış hâlde durur, sorulur; 'dur' seçilirse stopped", async () => {
    const red: Guard = { ran: true, pass: false, failureText: "Kırık testler (newly broken by the fix, 1): tests/b.test.js > keeps" };
    const { calls, run } = harness({ guards: [red, red, red], ask: [GATE_FIX_ASK_STOP] });
    const r = await run();
    expect(r).toMatchObject({ kind: "stopped", returns: 3, restored: true });
    expect(calls.restore).toBe(4); // her dönüşten önce ve sonda bir kez
    expect(calls.notes).toHaveLength(3);
    expect(calls.asks).toHaveLength(1);
    expect(calls.asks[0]).toContain("tests/b.test.js > keeps");
    expect(calls.records.at(-1)).toEqual([GATE_FIX_REGRESSION_STOP_EVENT, "phase=13 returns=3 restored=true"]);
  });
  it("hak bitince 'tekrar dene' yeni bir 3 dönüş açar", async () => {
    const red: Guard = { ran: true, pass: false, failureText: "x" };
    const { calls, run } = harness({ guards: [red, red, red, { ran: true, pass: true }], ask: [GATE_FIX_ASK_RETRY] });
    expect(await run()).toEqual({ kind: "resolved", returns: 4 });
    expect(calls.asks).toHaveLength(1);
  });
  it("soru verilmezse hak bitince doğrudan stopped (çağıran sorar)", async () => {
    const red: Guard = { ran: true, pass: false, failureText: "x" };
    const { run } = harness({ guards: [red, red, red] });
    expect(await run()).toMatchObject({ kind: "stopped", returns: 3 });
  });
  it("geri alma yapılamazsa dönülmez: görünür durur", async () => {
    const { calls, run } = harness({ restoreOk: false });
    expect(await run()).toMatchObject({ kind: "stopped", returns: 0, restored: false });
    expect(calls.notes).toHaveLength(0);
    expect(h.chat.some((t) => t.includes("GERİ ALINAMADI"))).toBe(true);
  });
  it("yeniden onarım kapıyı geçirmezse ya da tutmazsa gate-fail (bugünkü hata yolu)", async () => {
    expect(await harness({ fix: ["gate-fail"] }).run()).toEqual({ kind: "gate-fail", returns: 1 });
    expect(await harness({ fix: ["not-held"] }).run()).toEqual({ kind: "gate-fail", returns: 1 });
  });
  it("takım koşulamazsa çözüldü sayılır (bugünkü 'doğrulanamadı' yolu)", async () => {
    expect(await harness({ guards: [{ ran: false }] }).run()).toEqual({ kind: "resolved", returns: 1 });
  });
});

describe("okunamayan güvenlik çözümlemesi kapıyı kabul ettirmez (prompt 255)", () => {
  it("çözümleme koştu, sonuç yok → okunamadı; koşmadıysa (yakınsama kırıcı) ya da sonuç varsa değil", () => {
    expect(securityAnalysisUnreadable({ analysisRan: true, pending: null })).toBe(true);
    expect(securityAnalysisUnreadable({ analysisRan: false, pending: null })).toBe(false);
    expect(securityAnalysisUnreadable({ analysisRan: true, pending: { id: "x" } })).toBe(false);
  });
  const src = codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8"));
  it("Faz 13: okunamayınca görünür hata + kayıt; otomatik kabul dalına girilmez, kullanıcı sorusu açılır", () => {
    const i = src.indexOf("const analysisUnreadable = securityAnalysisUnreadable({");
    const autoBranch = src.indexOf("if (auto && !analysisUnreadable && !sec13RegressionStopped) {", i);
    expect(i).toBeGreaterThan(0);
    expect(src.indexOf("event: SECURITY_AUTO_ACCEPT_REFUSED_EVENT,", i)).toBeGreaterThan(i);
    expect(autoBranch).toBeGreaterThan(i);
    // Otomatik kabul yalnız bu dalın içinde; dalın dışı bugünkü kullanıcı sorusu.
    expect(src.indexOf("answerAskqAutomatically(", autoBranch)).toBeGreaterThan(autoBranch);
  });
  it("Faz 13 ve genel kapılar: gerileme koruması kırmızıysa geri alıp dönüş yardımcısı çağrılır", () => {
    expect(src).toContain("const ret13 = rg13.ran && rg13.pass === false ? await gateFixRegressionReturns({");
    expect(src).toContain("const ret = rg.ran && rg.pass === false ? await gateFixRegressionReturns({");
    expect(src).toContain('if (ret?.kind === "stopped") { await failPhase(next, {');
  });
});
