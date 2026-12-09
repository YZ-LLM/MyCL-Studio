// translator-backend — translator rolünün backend yönlendirmesi (v15.8).
//
// agent_backends.translator = "cli" → `claude -p` (runClaudeCli); "api" → SDK.
// `claude` yoksa "cli" seçili olsa bile SDK'ya dürüst fallback. Tüm dış bağımlılık
// mock'lu (gerçek spawn / API çağrısı YOK) — saf yönlendirme + tag-strip testi.

import { describe, expect, it, vi, beforeEach } from "vitest";
import type { MyclConfig, AgentBackend } from "../src/config.js";

const runClaudeCliMock = vi.fn();
vi.mock("../src/cli-run.js", () => ({
  runClaudeCli: (...a: unknown[]) => runClaudeCliMock(...a),
}));

let claudeAvailable = true;
vi.mock("../src/codegen/cli-backend.js", () => ({
  isClaudeAvailable: () => claudeAvailable,
}));

const sdkCreateMock = vi.fn();
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create: (...a: unknown[]) => sdkCreateMock(...a) };
    constructor(_opts: unknown) {}
  },
}));

vi.mock("../src/ipc.js", () => ({
  emitTranslation: vi.fn(),
  emitChatMessage: vi.fn(),
  emitError: vi.fn(),
}));
vi.mock("../src/logger.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { translate } from "../src/translator.js";
import { selectModelForTask } from "../src/model-catalog.js";

// Prompt 214 (bilinçli davranış değişikliği): çevirmen sabit düşük sınıf modeli yerine iş tablosunun çeviri satırından çözülen
// modeli (dengeli sınıf) kullanır; config'teki çevirmen alanı ("claude-sonnet-4-6") yine yok sayılır.
const TRANSLATION_MODEL = selectModelForTask("translation", undefined).modelId;

function makeConfig(translatorBackend: AgentBackend): MyclConfig {
  return {
    api_keys: { translator: "sk-test", main: "sk-test" },
    selected_models: { translator: "claude-sonnet-4-6", main: "claude-opus-4-8" },
    claude_code_flags: { effort: "max", betas: [] },
    agent_backends: { orchestrator: "api", translator: translatorBackend, main: "api" },
    features: {},
    timeouts_ms: {
      translator: 30_000,
      claude_subprocess_spawn: 10_000,
      claude_first_event: 60_000,
    },
  } as unknown as MyclConfig;
}

// SDK content yardımcısı — Anthropic.messages.create dönüşü.
function sdkText(text: string) {
  return { content: [{ type: "text", text }] };
}

beforeEach(() => {
  runClaudeCliMock.mockReset();
  sdkCreateMock.mockReset();
  claudeAvailable = true;
});

describe("translate — backend yönlendirme", () => {
  it("translator='cli' + claude var → runClaudeCli kullanır, SDK'ya dokunmaz", async () => {
    runClaudeCliMock.mockResolvedValue({
      ok: true,
      // claude bazen tag'i echo eder — strip edilmeli.
      text: "<text_to_translate>\nMerhaba dünya\n</text_to_translate>",
      toolUses: [],
      turns: 1,
    });

    const res = await translate(makeConfig("cli"), "Hello world", "en-to-tr");

    expect(res.text).toBe("Merhaba dünya");
    expect(res.model).toBe(TRANSLATION_MODEL); // dengeli sınıfın modeli (config.selected_models.translator yok sayılır)
    expect(runClaudeCliMock).toHaveBeenCalledTimes(1);
    expect(sdkCreateMock).not.toHaveBeenCalled();

    const opts = runClaudeCliMock.mock.calls[0][0];
    expect(opts.modelId).toBe(TRANSLATION_MODEL); // dengeli sınıfın modeli
    expect(opts.userMessage).toContain("Hello world");
    expect(opts.userMessage).toContain("<text_to_translate>");
    expect(typeof opts.systemPrompt).toBe("string");
    expect(opts.systemPrompt.length).toBeGreaterThan(0);
    // Translator read-only — tool izni VERİLMEZ.
    expect(opts.allowedTools).toBeUndefined();
    // PROMPT 43: düşünme kapalı (yalnız bu çağrıda) — çeviri ~10 kat fazla jeton üretiyordu.
    expect(opts.extraEnv).toEqual({ MAX_THINKING_TOKENS: "0" });
  });

  it("PROMPT 43: translation olayına CLI'nin çıktı jetonu yazılır; sayı yoksa alan hiç yok (uydurma 0 yok)", async () => {
    const ipc = await import("../src/ipc.js");
    const emitT = ipc.emitTranslation as unknown as ReturnType<typeof vi.fn>;
    emitT.mockClear();
    runClaudeCliMock.mockResolvedValueOnce({
      ok: true,
      text: "Merhaba",
      toolUses: [],
      turns: 1,
      usage: { input_tokens: 10, output_tokens: 242, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    });
    await translate(makeConfig("cli"), "Hello", "en-to-tr");
    expect(emitT.mock.calls.at(-1)?.[0].output_tokens).toBe(242);

    runClaudeCliMock.mockResolvedValueOnce({ ok: true, text: "Merhaba", toolUses: [], turns: 1 });
    await translate(makeConfig("cli"), "Hello", "en-to-tr");
    expect("output_tokens" in (emitT.mock.calls.at(-1)?.[0] ?? {})).toBe(false);
  });

  it("PROMPT 43: düşünmeyi kapatan ayar yalnız çevirmende (öteki araçsız çağrılara dokunulmadı)", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join, dirname } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const src = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
    const hits: string[] = [];
    const walk = (d: string): void => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith(".ts") && /MAX_THINKING_TOKENS|alwaysThinkingEnabled/.test(readFileSync(p, "utf-8"))) hits.push(p.slice(src.length + 1));
      }
    };
    walk(src);
    expect(hits).toEqual(["translator.ts"]);
  });

  it("translator='cli' ama claude YOK → görünür hata + THROW (sessiz API YOK)", async () => {
    claudeAvailable = false;
    sdkCreateMock.mockResolvedValue(sdkText("Merhaba"));

    await expect(translate(makeConfig("cli"), "Hello", "en-to-tr")).rejects.toThrow();
    // Sessizce API'ye düşmedi: SDK de CLI de çağrılmadı.
    expect(sdkCreateMock).not.toHaveBeenCalled();
    expect(runClaudeCliMock).not.toHaveBeenCalled();
  });

  it("translator='api' → SDK kullanır, CLI'a dokunmaz", async () => {
    sdkCreateMock.mockResolvedValue(sdkText("Selam"));

    const res = await translate(makeConfig("api"), "Hi", "en-to-tr");

    expect(res.text).toBe("Selam");
    expect(sdkCreateMock).toHaveBeenCalledTimes(1);
    expect(runClaudeCliMock).not.toHaveBeenCalled();
  });

  it("CLI sonucu ok=false → hata fırlatır (sessiz boş çeviri yok)", async () => {
    runClaudeCliMock.mockResolvedValue({
      ok: false,
      text: "",
      toolUses: [],
      turns: 0,
      error: "claude exit=1",
    });

    // withExpBackoff gerçek setTimeout sleep'leri (1+2+4+8s) içerir — fake timer
    // ile saniye beklemeden retry zincirini tüketip reddedişi doğrula.
    vi.useFakeTimers();
    try {
      const p = translate(makeConfig("cli"), "Hello", "en-to-tr");
      const assertion = expect(p).rejects.toThrow();
      await vi.runAllTimersAsync();
      await assertion;
    } finally {
      vi.useRealTimers();
    }
    // Her retry CLI'ı bir kez dener → SDK'ya sessizce kaçmaz.
    expect(sdkCreateMock).not.toHaveBeenCalled();
    expect(runClaudeCliMock.mock.calls.length).toBeGreaterThanOrEqual(1);
  });
});

// Prompt 214 (Ümit'in kararı): çevirmen dengeli sınıfın modeliyle koşar; kayıtlı çevirmen değeri (eski dosyalarda düşük sınıf
// modeli) hiçbir çağrının modelini belirlemez.
describe("translate — model dengeli sınıftan (prompt 214)", () => {
  it("dengeli sınıf seçiliyse o modelle koşar; kayıtlı claude-haiku-4-5 okunmaz", async () => {
    runClaudeCliMock.mockResolvedValue({ ok: true, text: "Merhaba", toolUses: [], turns: 1 });
    const cfg = makeConfig("cli");
    cfg.selected_models = {
      ...cfg.selected_models,
      translator: "claude-haiku-4-5",
      model_tiers: { balanced: "claude-sonnet-4-6" },
    };
    const res = await translate(cfg, "Hello", "en-to-tr");
    expect(res.model).toBe("claude-sonnet-4-6");
    expect(runClaudeCliMock.mock.calls[0][0].modelId).toBe("claude-sonnet-4-6");
  });
});
