// Prompt 215 (deneme 207, 2026-12-09): güçlü sınıfın modeli (claude-fable-5-2) kullanıcının mesajını güvenlik süzgecine taktı;
// orkestratör ajanı aynı modelle ikinci kez denedi, yine düştü ve mesaj cevapsız kaldı. Artık CLI orkestratörü bu reddi tanıyınca
// aynı denemeyi bir kez dengeli sınıfın modeliyle yineler (görünür ileti). runClaudeCli sahte — gerçek CLI ya da model çağrısı yok.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { MyclConfig } from "../../src/config.js";
import type { State } from "../../src/types.js";

const runClaudeCliMock = vi.fn();
const emitChatMessageMock = vi.fn();
vi.mock("../../src/cli-run.js", () => ({
  runClaudeCli: (...a: unknown[]) => runClaudeCliMock(...a),
}));
vi.mock("../../src/orchestrator-agent/agent.js", () => ({
  buildOrchestratorSystemPrompt: vi.fn(async () => "SYS PROMPT"),
}));
vi.mock("../../src/ipc.js", () => ({
  emitAgentEvent: vi.fn(),
  emitChatMessage: (...a: unknown[]) => emitChatMessageMock(...a),
}));
vi.mock("../../src/logger.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { CliOrchestratorBackend, CliOrchestratorError } from "../../src/orchestrator-agent/cli-orchestrator.js";
import { isCliSafeguardRefusal, isCliUsageLimitError } from "../../src/cli-rate-limit.js";
import { log } from "../../src/logger.js";

/** Deneme 207'nin iz kaydındaki gerçek hata metni (kayıt sonunu "…" ile kesmişti). */
const REFUSAL =
  "claude exit=1 :: API Error: Fable 5.2's safeguards flagged this message (https://www.anthropic.com/legal/aup). " +
  "This sometimes happens with safe, normal conversations. Claude Code can't respond to this message with Fable 5.2.\n\n" +
  "Try rephrasing the request in a new session or change your model.\n\nLearn more: https://supp…";
const LIMIT = "claude exit=1 :: You've hit your session limit · resets 6pm";
const TIMEOUT = "cli idle timeout 180000ms";
/** STRICT_NUDGE'ın başlığı (dışa aktarılmıyor): ikinci denemenin sıkı uyarısı. */
const NUDGE_MARK = "ÖNCEKİ ÇIKTIDA GEÇERLİ JSON KARAR BULUNAMADI";

const STRONG = "claude-fable-5-2";
const BALANCED = "claude-opus-5-5";

function makeConfig(tiers: { strong?: string; balanced?: string }): MyclConfig {
  return {
    selected_models: { translator: "x", main: "claude-opus-4-8", orchestrator: "claude-opus-4-8", model_tiers: tiers },
    api_keys: {},
    // Sınıf eforları farklı: çağrının eforu hangi modelle koştuğunu gösterir (prompt 213 kuralı).
    claude_code_flags: { effort: "max", betas: [], effort_by_tier: { strong: "low", balanced: "medium" } },
    agent_backends: { orchestrator: "cli", translator: "cli", main: "cli" },
    features: {},
    timeouts_ms: { translator: 30000, claude_subprocess_spawn: 10000, claude_first_event: 60000 },
  } as unknown as MyclConfig;
}

const state = { project_root: "/tmp/proj", current_phase: 9 } as unknown as State;

function fence(obj: unknown): string {
  return "```json\n" + JSON.stringify(obj) + "\n```";
}
const fail = (error: string) => ({ ok: false, text: "", toolUses: [], turns: 0, error });
const decided = (reason: string) => ({ ok: true, text: fence({ action: "chat", reason }), toolUses: [], turns: 1 });
const calls = (): Array<{ modelId: string; effort: string; systemPrompt: string }> =>
  runClaudeCliMock.mock.calls.map((c) => c[0] as { modelId: string; effort: string; systemPrompt: string });

const SWITCH_MESSAGE =
  `⚠️ Güçlü sınıfın modeli (${STRONG}) bu mesajı güvenlik süzgecine takıldığı için yanıtlamadı; ` +
  `aynı mesajı dengeli sınıfın modeliyle (${BALANCED}) yeniden deniyorum.`;

beforeEach(() => {
  runClaudeCliMock.mockReset();
  emitChatMessageMock.mockReset();
  vi.mocked(log.warn).mockClear();
});

describe("(a) isCliSafeguardRefusal — güvenlik süzgeci reddini tanır", () => {
  it("deneme 207'nin gerçek hata metni → evet", () => {
    expect(isCliSafeguardRefusal(REFUSAL)).toBe(true);
  });

  it("abonelik sınırı, zaman aşımı ve boş metin → hayır", () => {
    expect(isCliUsageLimitError(LIMIT)).toBe(true); // girdi gerçekten abonelik sınırı metni
    expect(isCliSafeguardRefusal(LIMIT)).toBe(false);
    expect(isCliSafeguardRefusal(TIMEOUT)).toBe(false);
    expect(isCliSafeguardRefusal("")).toBe(false);
  });
});

describe("CliOrchestratorBackend — güvenlik süzgeci reddinde dengeli sınıfın modeline geçiş", () => {
  it("(b) güçlü model reddeder → aynı deneme dengeli modelle ve onun eforuyla; karar döner; ileti bir kez, iki kimlikle", async () => {
    runClaudeCliMock.mockResolvedValueOnce(fail(REFUSAL)).mockResolvedValueOnce(decided("dengeli cevap"));
    const dec = await new CliOrchestratorBackend(makeConfig({ strong: STRONG, balanced: BALANCED }), state).respond("selam");
    expect(dec.action).toBe("chat");
    expect(dec.reason).toBe("dengeli cevap");
    const [first, second] = calls();
    expect(calls()).toHaveLength(2);
    expect(first!.modelId).toBe(STRONG);
    expect(first!.effort).toBe("low");
    expect(second!.modelId).toBe(BALANCED);
    expect(second!.effort).toBe("medium");
    // Aynı deneme yinelenir: istem aynı, sıkı uyarı eklenmez (deneme hakkı harcanmadı).
    expect(second!.systemPrompt).toBe(first!.systemPrompt);
    expect(second!.systemPrompt).not.toContain(NUDGE_MARK);
    expect(emitChatMessageMock).toHaveBeenCalledTimes(1);
    expect(emitChatMessageMock).toHaveBeenCalledWith("system", SWITCH_MESSAGE);
    // İz kaydı hangi modelden hangisine geçildiğini yazar.
    expect(log.warn).toHaveBeenCalledWith("cli-orchestrator", expect.any(String), expect.objectContaining({ from: STRONG, to: BALANCED }));
  });

  it("(c) iki sınıf aynı model → başka modele geçilmez; bugünkü hata (iki çağrı, ikincisi sıkı uyarıyla)", async () => {
    runClaudeCliMock.mockResolvedValue(fail(REFUSAL));
    await expect(
      new CliOrchestratorBackend(makeConfig({ strong: STRONG, balanced: STRONG }), state).respond("selam"),
    ).rejects.toBeInstanceOf(CliOrchestratorError);
    expect(calls().map((c) => c.modelId)).toEqual([STRONG, STRONG]);
    expect(calls()[1]!.systemPrompt).toContain(NUDGE_MARK);
    expect(emitChatMessageMock).not.toHaveBeenCalled();
  });

  it.each([
    ["zaman aşımı", fail(TIMEOUT)],
    ["abonelik sınırı", fail(LIMIT)],
    ["ayrıştırma hatası (karar bloğu yok)", { ok: true, text: "karar yok burada", toolUses: [], turns: 1 }],
  ])("(d) ret olmayan düşüş (%s) → ikinci deneme aynı modelle, sıkı uyarıyla (eski davranış)", async (_name, firstResult) => {
    runClaudeCliMock.mockResolvedValueOnce(firstResult).mockResolvedValueOnce(decided("ikinci"));
    const dec = await new CliOrchestratorBackend(makeConfig({ strong: STRONG, balanced: BALANCED }), state).respond("selam");
    expect(dec.reason).toBe("ikinci");
    expect(calls().map((c) => c.modelId)).toEqual([STRONG, STRONG]);
    expect(calls()[0]!.systemPrompt).not.toContain(NUDGE_MARK);
    expect(calls()[1]!.systemPrompt).toContain(NUDGE_MARK);
    expect(emitChatMessageMock).not.toHaveBeenCalled();
  });

  it("(e) iki model de reddeder → CliOrchestratorError bugünkü gibi; toplam üç çağrı, ileti bir kez", async () => {
    runClaudeCliMock.mockResolvedValue(fail(REFUSAL));
    await expect(
      new CliOrchestratorBackend(makeConfig({ strong: STRONG, balanced: BALANCED }), state).respond("selam"),
    ).rejects.toThrow(CliOrchestratorError);
    expect(calls().map((c) => c.modelId)).toEqual([STRONG, BALANCED, BALANCED]);
    expect(emitChatMessageMock).toHaveBeenCalledTimes(1);
  });

  it("(e) ret ikinci denemede gelirse de geçiş hak harcamaz: en çok üç çağrı, model bir kez değişir", async () => {
    runClaudeCliMock
      .mockResolvedValueOnce({ ok: true, text: "karar yok burada", toolUses: [], turns: 1 })
      .mockResolvedValueOnce(fail(REFUSAL))
      .mockResolvedValueOnce(decided("dengeli"));
    const dec = await new CliOrchestratorBackend(makeConfig({ strong: STRONG, balanced: BALANCED }), state).respond("selam");
    expect(dec.reason).toBe("dengeli");
    expect(calls().map((c) => c.modelId)).toEqual([STRONG, STRONG, BALANCED]);
    expect(calls()[2]!.systemPrompt).toBe(calls()[1]!.systemPrompt); // sıkı uyarılı deneme aynen yinelendi
    expect(emitChatMessageMock).toHaveBeenCalledTimes(1);
  });

  it("(g) prompt 219: dengeli modelle yineleme ultracode anahtarını da dengeli sınıftan alır (efor gibi)", async () => {
    const cases: Array<[Record<string, boolean>, boolean[]]> = [
      [{ strong: true }, [true, false]],
      [{ balanced: true }, [false, true]],
      [{}, [false, false]],
    ];
    for (const [byTier, want] of cases) {
      runClaudeCliMock.mockReset();
      runClaudeCliMock.mockResolvedValueOnce(fail(REFUSAL)).mockResolvedValueOnce(decided("dengeli cevap"));
      const base = makeConfig({ strong: STRONG, balanced: BALANCED });
      const config = {
        ...base,
        claude_code_flags: { ...base.claude_code_flags, ultracode_by_tier: byTier },
      } as unknown as MyclConfig;
      await new CliOrchestratorBackend(config, state).respond("selam");
      const c = runClaudeCliMock.mock.calls.map((x) => x[0] as { modelId: string; effort: string; tierUltracode?: boolean });
      expect(c.map((x) => x.modelId), JSON.stringify(byTier)).toEqual([STRONG, BALANCED]);
      expect(c.map((x) => x.effort), JSON.stringify(byTier)).toEqual(["low", "medium"]);
      // Anahtar modelden çözülür; tek atışlık çağrı olduğu için çalıştırıcı onu argv'ye koymaz (tier-ultracode.test.ts (d)).
      expect(c.map((x) => x.tierUltracode === true), JSON.stringify(byTier)).toEqual(want);
    }
  });
});

const loadTs = async (): Promise<typeof import("typescript")> => {
  const mod = await import("typescript");
  return ((mod as { default?: typeof mod }).default ?? mod) as typeof import("typescript");
};

describe("(f) index.ts'teki 'ajan cevap veremedi' iletisi", () => {
  it("'orkestratör model seçimi' yönlendirmesi kalmadı; ileti güçlü sınıfın modelini gösteriyor (sözdizim ağacı)", async () => {
    const ts = await loadTs();
    type TsNode = import("typescript").Node;
    const src = readFileSync(new URL("../../src/index.ts", import.meta.url), "utf-8");
    const sf = ts.createSourceFile("index.ts", src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const texts: string[] = [];
    const visit = (n: TsNode): void => {
      if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) texts.push(n.text);
      ts.forEachChild(n, visit);
    };
    visit(sf);
    expect(texts.filter((t) => t.includes("orkestratör model seçim"))).toEqual([]);
    expect(texts).toContain(
      "). Lütfen tekrar yaz; sorun sürerse Ayarlar'dan güçlü sınıfın modelini kontrol et (orkestratör ajanı o modelle çalışır).",
    );
  }, 30_000);
});
