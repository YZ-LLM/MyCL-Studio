// court-wall-clock — mahkeme turunun toplam süre sınırı (prompt 192).
//
// CANLI KANIT (deneme 166): Faz 8 düşüşünden sonra mahkeme 11 dk sürdü; turun toplam süre sınırı yoktu (CLI yolunda varsayılan
// 30 dk, SDK yolunda hiç). Artık tek sabit (INSPECTOR_WALL_CLOCK_MS, 300 sn) iki yola da verilir. Sınırda kesilen tur hüküm
// uydurmaz: bugünkü "değerlendirme üretilemedi" yoluna düşer ve nedeni (`timedOutMs`) taşır. Bu neden sağlayıcı zincirine
// sayılmaz, sağlayıcı beklemesini kurmaz; iletiler nedeni doğru söyler.
//
// Gerçek `claude` ya da API çağrılmaz: runClaudeCli ve runReadOnlySdkLoop taklit edilir; çağrıya verilen seçenekler ve dönen
// sonucun izlediği yol denetlenir. index.ts kablolaması kaynak metninden denetlenir (açıklamalar atılır).

import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { codeText } from "./helpers/source-text.js";

const h = vi.hoisted(() => ({
  runCli: vi.fn(),
  runSdk: vi.fn(),
  chat: vi.fn(),
}));
vi.mock("../src/cli-run.js", async (orig) => ({
  ...(await orig<typeof import("../src/cli-run.js")>()),
  runClaudeCli: h.runCli,
}));
vi.mock("../src/sdk-read-loop.js", async (orig) => ({
  ...(await orig<typeof import("../src/sdk-read-loop.js")>()),
  runReadOnlySdkLoop: h.runSdk,
}));
vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: h.chat,
  emitClaudeStream: vi.fn(),
  emitPhaseRunning: vi.fn(),
  emitPhaseIdle: vi.fn(),
}));

import {
  INSPECTOR_WALL_CLOCK_MS,
  courtGateStep,
  courtTimeoutText,
  inspectClarify,
  mahkemeRuling,
  runInspectorPass,
  type InspectorContext,
} from "../src/inspector.js";
import type { MyclConfig } from "../src/config.js";

/** CLI/abonelik: inspectorClaudeEnv undefined → claude binary yolu. */
const cliCfg = { agent_backends: { main: "cli" }, api_keys: { main: "", translator: "t" } } as unknown as MyclConfig;
/** API kipi + Claude anahtarı → SDK araç döngüsü yolu. */
const apiCfg = { agent_backends: { main: "api" }, api_keys: { main: "test-key", translator: "t" } } as unknown as MyclConfig;

const ctx: InspectorContext = {
  intent: "niyet",
  trajectory: "yörünge",
  outcomes: "sonuçlar",
  decision: "karar",
  projectRoot: "/tmp/mycl-court-wall-clock",
};

/** cli-run'ın süre tavanında döndüğü sonuç (done(..., "wall")). */
const CUT_CLI = {
  ok: false,
  text: "",
  toolUses: [],
  turns: 3,
  error: `cli wall-clock cap ${INSPECTOR_WALL_CLOCK_MS}ms aşıldı (olası sonsuz-döngü)`,
  wallClockExceeded: true as const,
};
const VERDICT_AGREE = '```json\n{"stance":"agree","reason":"temiz"}\n```';

function chatTexts(): string[] {
  return h.chat.mock.calls.map((c) => String(c[1]));
}

beforeEach(() => {
  h.runCli.mockReset();
  h.runSdk.mockReset();
  h.chat.mockReset();
});

describe("mahkeme turu süre sınırı: tek sabit iki yola da verilir", () => {
  it("sınır 300 sn (deneme 165'teki 4:13'lük gerçek tur kesilmez)", () => {
    expect(INSPECTOR_WALL_CLOCK_MS).toBe(300_000);
  });

  it("CLI yolu: runClaudeCli'ye wallClockMs olarak sabit verilir", async () => {
    h.runCli.mockResolvedValue({ ok: true, text: VERDICT_AGREE, toolUses: [], turns: 1 });
    await runInspectorPass(cliCfg, ctx);
    expect(h.runCli).toHaveBeenCalledTimes(1);
    expect(h.runCli.mock.calls[0]![0].wallClockMs).toBe(INSPECTOR_WALL_CLOCK_MS);
    expect(h.runSdk).not.toHaveBeenCalled();
  });

  it("SDK yolu: runReadOnlySdkLoop'a aynı sabit wallClockMs olarak verilir", async () => {
    h.runSdk.mockResolvedValue({ ok: true, text: VERDICT_AGREE });
    await runInspectorPass(apiCfg, ctx);
    expect(h.runSdk).toHaveBeenCalledTimes(1);
    expect(h.runSdk.mock.calls[0]![2].wallClockMs).toBe(INSPECTOR_WALL_CLOCK_MS);
    expect(h.runCli).not.toHaveBeenCalled();
  });

  it("sabit tek yerde: inspector.ts iki yola da adıyla verir, sayı başka yerde yazılmaz", () => {
    const src = codeText(readFileSync(new URL("../src/inspector.ts", import.meta.url), "utf-8"));
    expect(src.split("wallClockMs: INSPECTOR_WALL_CLOCK_MS").length - 1).toBe(2);
    expect(src.split("300_000").length - 1).toBe(1);
  });
});

describe("sınırda kesilen tur bugünkü 'değerlendirme üretilemedi' yoluna düşer", () => {
  it("tek geçiş: escalate + providerUnavailable + timedOutMs; gerekçe nedeni söyler; sohbette görünür satır", async () => {
    h.runCli.mockResolvedValue(CUT_CLI);
    const v = await runInspectorPass(cliCfg, ctx);
    expect(v.stance).toBe("escalate");
    expect(v.providerUnavailable).toBe(true);
    expect(typeof v.timedOutMs).toBe("number");
    expect(v.reason).toBe(`Müfettiş değerlendirmesi üretilemedi (${courtTimeoutText(v.timedOutMs!)}) → güvenli taraf: insana.`);
    expect(h.chat).toHaveBeenCalledWith(
      "system",
      expect.stringMatching(/Bağımsız denetim: mahkeme süre sınırında kesildi, \d+ sn\. Hüküm yok; değerlendirme üretilemedi sayılıyor\.$/),
    );
  });

  it("kesilen turun kısmi metninde hüküm bloğu olsa da hüküm uydurulmaz", async () => {
    h.runCli.mockResolvedValue({ ...CUT_CLI, text: VERDICT_AGREE });
    const v = await runInspectorPass(cliCfg, ctx);
    expect(v.stance).toBe("escalate");
    expect(v.timedOutMs).toBeDefined();
  });

  it("SDK yolu da aynı: kesilen döngü escalate + timedOutMs", async () => {
    h.runSdk.mockResolvedValue({ ok: false, text: "", error: "SDK wall-clock cap 300000ms aşıldı", wallClockExceeded: true });
    const v = await runInspectorPass(apiCfg, ctx);
    expect(v.stance).toBe("escalate");
    expect(v.providerUnavailable).toBe(true);
    expect(v.timedOutMs).toBeDefined();
  });

  it("davranış regresyonu: sınıra varmayan hata metni ve alanları bugünküyle aynı, süre iletisi yok", async () => {
    h.runCli.mockResolvedValue({ ok: false, text: "", toolUses: [], turns: 0, error: "rate_limit_error" });
    const v = await runInspectorPass(cliCfg, ctx);
    expect(v).toEqual({
      stance: "escalate",
      reason: "Müfettiş değerlendirmesi üretilemedi → güvenli taraf: insana.",
      providerUnavailable: true,
    });
    expect(chatTexts().some((t) => t.includes("süre sınırında kesildi"))).toBe(false);
  });

  it("davranış regresyonu: sınır içinde biten tur aynı hükmü verir", async () => {
    h.runCli.mockResolvedValue({
      ok: true,
      text: '```json\n{"stance":"flag","reason":"yanlış alarm","evidence":"koştum"}\n```',
      toolUses: [],
      turns: 2,
    });
    const v = await runInspectorPass(cliCfg, ctx);
    expect(v).toEqual({ stance: "flag", reason: "yanlış alarm", evidence: "koştum" });
  });

  it("netleştirme mahkemesi: kesilen tur → insana sorulur (bugünkü yol), özet nedeni söyler", async () => {
    h.runCli.mockResolvedValue(CUT_CLI);
    const r = await inspectClarify(cliCfg, {
      projectRoot: "/tmp/mycl-court-wall-clock",
      intent: "niyet",
      trajectory: "yörünge",
      question: "Hangisi?",
      options: ["A", "B"],
    });
    expect(r.ask).toBe(true);
    expect(r.summary).toMatch(
      /^Müfettiş değerlendirmesi üretilemedi \(mahkeme süre sınırında kesildi, \d+ sn\) → güvenli taraf: sana soruyorum\.$/,
    );
  });

  it("hüküm eşlemesi nedeni taşır (tek geçiş ve tartışma); kapı adımı 'fail-path' (yönlendirmeli deneme yok)", () => {
    const outcome = { stance: "escalate" as const, reason: "x", providerUnavailable: true as const, timedOutMs: 300_000 };
    const single = mahkemeRuling({ acted: true, decision: { level: "flag", reason: "x" }, outcome });
    expect(single).toMatchObject({ action: "escalate", providerUnavailable: true, timedOutMs: 300_000 });
    const debate = mahkemeRuling({
      acted: true,
      decision: { level: "debate", reason: "x" },
      outcome: { resolution: "escalate", rounds: 1, summary: "x", finalVerdict: outcome },
    });
    expect(debate).toMatchObject({ action: "escalate", providerUnavailable: true, timedOutMs: 300_000 });
    expect(
      courtGateStep({ action: single.action, autoMode: true, attempted: false, providerUnavailable: single.providerUnavailable }),
    ).toBe("fail-path");
  });

  it("courtTimeoutText saniyeye yuvarlar", () => {
    expect(courtTimeoutText(300_000)).toBe("mahkeme süre sınırında kesildi, 300 sn");
    expect(courtTimeoutText(299_600)).toBe("mahkeme süre sınırında kesildi, 300 sn");
  });
});

describe("index.ts kablolaması: hükümsüz tur kabul edilip geçilmez, süre sınırı sağlayıcı zincirine girmez", () => {
  const src = codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8"));

  it("kapı döngüsü escalate hükmüyle bayrağı ve nedeni failPhase'e taşır", () => {
    expect(src).toContain(
      'gateLoopEscalateRuling = { action: "escalate", summary: ruling.summary, ' +
        "...(ruling.providerUnavailable ? { providerUnavailable: true } : {}), " +
        "...(ruling.timedOutMs !== undefined ? { timedOutMs: ruling.timedOutMs } : {}), };",
    );
  });

  it("failPhase yeniden kullanımda bayrakları geri koyar (Faz 10, 11, 12 hükümsüz turu kabul edip geçmez)", () => {
    expect(src).toContain("ruling = { convened: true, ...ctrl.priorGateRuling };");
    // Kabul edip devam dalı sağlayıcı dalında atlanır; bayrak artık yeniden kullanımda da gelir.
    expect(src).toContain('const providerEscalate = ruling.action === "escalate" && ruling.providerUnavailable === true;');
    expect(src).toContain("!proofGateEscalate && !providerEscalate");
  });

  it("süre sınırı sağlayıcı zincirine sayılmaz ve sağlayıcı beklemesini kurmaz; denetim kaydı nedeni söyler (prompt 271: sohbete yazılmaz)", () => {
    expect(src).toContain("const cutMs = ruling.timedOutMs; if (cutMs === undefined) _inspectorUnavailableChain++;");
    expect(src).toContain("if (cutMs === undefined && _inspectorUnavailableChain > INSPECTOR_UNAVAILABLE_MAX) {");
    expect(src).toContain("cutMs === undefined ? `müfettişe ulaşılamadı (${_inspectorUnavailableChain}. kez) — kabul-devam reddedildi, gerçek çözüme yönlendirildi` : `${courtTimeoutText(cutMs)} — kabul-devam reddedildi, gerçek çözüme yönlendirildi`");
  });
});
