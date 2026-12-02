// cli-result-completion — tek atışlık CLI çağrısı ilk `result` olayıyla tamamlanır (prompt 51).
//
// CANLI KANIT (koşu 51, tarif-sunucu-51): ajan arka planda süreç bıraktığında (`node server/index.ts &`) CLI o görev bitene
// kadar çıkmadı; Faz 8 odaklı düzeltmesi 9 dk 16 sn, mahkeme 9 dk, hata analizi 5 dk 25 sn sonuçtan sonra boşta bekledi.
// Gerçek `claude` başlatılmaz: `spawn` sahte süreç döner, süreç grubu kapatma taklit edilir, zamanlayıcılar sahte.

import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  spawnMock: vi.fn(),
  killCounted: vi.fn(async () => ({ before: 3, remaining: 0 })),
  killTree: vi.fn(),
  logInfo: vi.fn(),
  recordTokenUsage: vi.fn(),
}));

vi.mock("node:child_process", async (orig) => ({
  ...(await orig<typeof import("node:child_process")>()),
  spawn: h.spawnMock,
}));
vi.mock("../src/dev-server-launcher.js", async (orig) => ({
  ...(await orig<typeof import("../src/dev-server-launcher.js")>()),
  killProcessGroupCounted: h.killCounted,
  killProcessTree: h.killTree,
  // Prompt 136: ajan bitişindeki artık dinleyici süpürmesi bu testte makinede gerçek lsof/ps koşturmasın.
  beginAgentProcessRun: () => () => {},
}));
vi.mock("../src/agent-sandbox.js", async (orig) => ({
  ...(await orig<typeof import("../src/agent-sandbox.js")>()),
  guardSandboxOrWarn: () => true,
  sandboxSettingsArgs: () => [],
}));
vi.mock("../src/claude-folder-guard.js", () => ({
  shouldFolderGuard: () => false,
  wrapReadOnlyClaude: (cmd: string, args: string[]) => ({ cmd, args }),
}));
vi.mock("../src/gate-overlay/enforce.js", async (orig) => ({
  ...(await orig<typeof import("../src/gate-overlay/enforce.js")>()),
  overlaySettingsFor: async () => null,
  verifyOverlayCanary: async () => null,
}));
vi.mock("../src/codebase-memory-setup.js", () => ({ resolveCodebaseMemoryMcpConfig: () => null }));
vi.mock("../src/cognee-setup.js", () => ({ resolveCogneeMcpConfig: () => null }));
vi.mock("../src/pause.js", () => ({ waitIfPaused: async () => {} }));
// Gerçek kullanıcı klasörüne (agent-skills varlık denetimi) bakılmasın.
vi.mock("../src/paths.js", async (orig) => ({
  ...(await orig<typeof import("../src/paths.js")>()),
  globalConfigDir: () => "/nonexistent/mycl-test-home",
}));
vi.mock("../src/audit.js", async (orig) => ({
  ...(await orig<typeof import("../src/audit.js")>()),
  appendAudit: vi.fn(async () => {}),
}));
vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emit: vi.fn(),
  emitChatMessage: vi.fn(),
  emitClaudeStream: vi.fn(),
  recordTokenUsage: h.recordTokenUsage,
}));
vi.mock("../src/logger.js", () => ({
  log: { info: h.logInfo, warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { runClaudeCli } from "../src/cli-run.js";
import { CliCodegenBackend, RESULT_GRACE_MS } from "../src/codegen/cli-backend.js";

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  pid = 4242;
  kill = vi.fn();
  line(ev: Record<string, unknown>): void {
    this.stdout.write(`${JSON.stringify(ev)}\n`);
  }
}

let child: FakeChild;
let spawned: Promise<void>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  h.spawnMock.mockReset();
  h.killCounted.mockClear();
  h.killTree.mockClear();
  h.logInfo.mockClear();
  h.recordTokenUsage.mockClear();
  let markSpawned!: () => void;
  spawned = new Promise((r) => (markSpawned = r));
  h.spawnMock.mockImplementation(() => {
    child = new FakeChild();
    markSpawned();
    return child;
  });
});
afterEach(() => {
  vi.useRealTimers();
});

/** Akış satırlarının okunmasını bekle (readline + mikro görevler; zamanlayıcılar sahte olduğundan setImmediate gerçek). */
const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
};

const assistant = (text: string) => ({ type: "assistant", message: { content: [{ type: "text", text }] } });
const result = (over: Record<string, unknown> = {}) => ({
  type: "result",
  is_error: false,
  num_turns: 19,
  result: "ok",
  usage: { input_tokens: 10, output_tokens: 5 },
  ...over,
});

const runOpts = {
  systemPrompt: "SYS",
  userMessage: "görev",
  modelId: "claude-sonnet-4-6",
  cwd: "/tmp/p",
  allowedTools: ["Read"],
  disallowedTools: ["Write", "Edit"],
};

function completionLog(): Record<string, unknown> | undefined {
  const call = h.logInfo.mock.calls.find((c) => c[1] === "call completed");
  return call?.[2] as Record<string, unknown> | undefined;
}

describe("runClaudeCli — ilk sonuç olayı çağrının sonudur", () => {
  it("sonuç geldi, süreç açık kaldı → kısa pay içinde tamamlanır ve süreç grubu kapatılır", async () => {
    const p = runClaudeCli(runOpts);
    await spawned;
    child.line(assistant("cevap"));
    child.line(result());
    await flush();
    await vi.advanceTimersByTimeAsync(RESULT_GRACE_MS + 10);
    await flush();
    const r = await p;
    expect(r.ok).toBe(true);
    expect(r.text).toBe("cevap");
    expect(r.turns).toBe(19);
    expect(h.killCounted).toHaveBeenCalledWith(4242);
    expect(completionLog()).toMatchObject({ completion: "result", exitedAfterResult: false, processesBefore: 3 });
  });

  it("MyCL'in kapatması sırasında süreç sinyalle kapanır (close null) → yine sonuçla başarılı tamamlanır", async () => {
    h.killCounted.mockImplementationOnce(async () => {
      child.emit("close", null); // gerçek süreçte SIGTERM'in doğurduğu kapanış
      await new Promise((r) => setImmediate(r));
      return { before: 2, remaining: 0 };
    });
    const p = runClaudeCli(runOpts);
    await spawned;
    child.line(assistant("cevap"));
    child.line(result());
    await flush();
    await vi.advanceTimersByTimeAsync(RESULT_GRACE_MS + 10);
    await flush();
    const r = await p;
    expect(r.ok).toBe(true);
    expect(r.error).toBeUndefined();
    expect(completionLog()).toMatchObject({ completion: "result", processesBefore: 2 });
  });

  it("sonuç yok, süreç kapandı → bugünkü gibi (çıkış koduyla), sayımlı kapatma yok", async () => {
    const p = runClaudeCli(runOpts);
    await spawned;
    child.line(assistant("yarım"));
    await flush();
    child.emit("close", 0);
    const r = await p;
    expect(r.ok).toBe(true);
    expect(r.text).toBe("yarım");
    expect(h.killCounted).not.toHaveBeenCalled();
    expect(completionLog()).toMatchObject({ completion: "close" });
  });

  it("sonuçtan sonra ikinci sonuç gelse de ilk sonuç döner; kullanım bir kez sayılır", async () => {
    const p = runClaudeCli(runOpts);
    await spawned;
    child.line(assistant("ilk"));
    child.line(result({ num_turns: 19 }));
    child.line(assistant("geç tur"));
    child.line(result({ num_turns: 1 }));
    await flush();
    await vi.advanceTimersByTimeAsync(RESULT_GRACE_MS + 10);
    await flush();
    const r = await p;
    expect(r.text).toBe("ilk");
    expect(r.turns).toBe(19);
    expect(h.recordTokenUsage).toHaveBeenCalledTimes(1);
  });

  it("hata sonucu → hata olarak tamamlanır (çıkış kodu çapası korunur)", async () => {
    const p = runClaudeCli(runOpts);
    await spawned;
    child.line(result({ is_error: true, result: "You've hit your session limit" }));
    await flush();
    await vi.advanceTimersByTimeAsync(RESULT_GRACE_MS + 10);
    await flush();
    const r = await p;
    expect(r.ok).toBe(false);
    expect(r.error).toContain("claude exit=1");
    expect(r.error).toContain("You've hit your session limit");
  });

  it("sonuçtan sonra süreç pay içinde kendiliğinden kapanırsa close ile tamamlanır", async () => {
    const p = runClaudeCli(runOpts);
    await spawned;
    child.line(assistant("cevap"));
    child.line(result());
    await flush();
    child.emit("close", 0);
    const r = await p;
    expect(r.ok).toBe(true);
    expect(h.killCounted).not.toHaveBeenCalled();
    expect(completionLog()).toMatchObject({ completion: "close", exitedAfterResult: true });
  });
});

describe("CliCodegenBackend — ilk sonuç olayı çağrının sonudur", () => {
  const backend = () =>
    new CliCodegenBackend({
      tag: "gate-autofix",
      phaseId: 8,
      state: { project_root: "/tmp/p", current_phase: 8 },
      config: { claude_code_flags: { effort: "high" } },
      systemPrompt: "SYS",
      modelId: "claude-opus-4-8",
      effortOverride: "high",
      apiKey: "",
      initialUserMessage: "fix",
      tools: [],
      toolContext: { project_root: "/tmp/p" },
    } as unknown as ConstructorParameters<typeof CliCodegenBackend>[0]);

  it("sonuç geldi, süreç açık kaldı → done, süreç grubu kapatıldı", async () => {
    const p = backend().run();
    await spawned;
    child.line(result({ num_turns: 19 }));
    await flush();
    await vi.advanceTimersByTimeAsync(RESULT_GRACE_MS + 10);
    await flush();
    const out = await p;
    expect(out).toMatchObject({ kind: "done", turns: 19 });
    expect(h.killCounted).toHaveBeenCalledWith(4242);
    expect(completionLog()).toMatchObject({ completion: "result", exitedAfterResult: false });
  });

  it("kapatma sırasında gelen close(null) koşuyu hataya çevirmez", async () => {
    h.killCounted.mockImplementationOnce(async () => {
      child.emit("close", null);
      await new Promise((r) => setImmediate(r));
      return { before: 2, remaining: 0 };
    });
    const p = backend().run();
    await spawned;
    child.line(result({ num_turns: 7 }));
    await flush();
    await vi.advanceTimersByTimeAsync(RESULT_GRACE_MS + 10);
    await flush();
    const out = await p;
    expect(out).toMatchObject({ kind: "done", turns: 7 });
  });

  it("hata sonucu → failed (gerekçe çıkış kodu çapasıyla)", async () => {
    const p = backend().run();
    await spawned;
    child.line(result({ is_error: true, result: "boom" }));
    await flush();
    await vi.advanceTimersByTimeAsync(RESULT_GRACE_MS + 10);
    await flush();
    const out = await p;
    expect(out.kind).toBe("failed");
    expect((out as { reason: string }).reason).toContain("claude CLI exit=1");
  });

  it("sonuç yok, süreç kapandı → bugünkü gibi", async () => {
    const p = backend().run();
    await spawned;
    child.emit("close", 0);
    const out = await p;
    expect(out).toMatchObject({ kind: "done" });
    expect(h.killCounted).not.toHaveBeenCalled();
  });
});

describe("kalıcı oturum (cli-session.ts) aynen kalır", () => {
  it("sonuçla bitirme payı kalıcı oturumda kullanılmaz", () => {
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "src", "cli-session.ts"), "utf-8");
    expect(src).not.toContain("RESULT_GRACE_MS");
    expect(src).not.toContain("killProcessGroupCounted");
  });
});
