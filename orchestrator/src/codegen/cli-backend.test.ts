// codegen/cli-backend — saf yardımcılar birim testi.
//
// codegenWallClockMs (YZLLM 2026-07-07, zaman-kaybı planı): CLI codegen wall-clock tavanı faz-türüne göre.
// Eşikler kritik bir karar (medyan×5-8 pay: normal koşuya dokunmaz, patolojiyi keser) → regresyon guard.

import { describe, expect, it, vi } from "vitest";

// Araç olayları akışa köprülenir (emitClaudeStream); testte yan etki olmasın.
vi.mock("../ipc.js", async (orig) => ({
  ...(await orig<typeof import("../ipc.js")>()),
  emitClaudeStream: vi.fn(),
  emitChatMessage: vi.fn(),
}));

import { CliCodegenBackend, codegenWallClockMs, parseTestResultMarkers, toolResultsFromUserEvent } from "./cli-backend.js";

describe("codegenWallClockMs", () => {
  it("Faz 8 (TDD) → 90 dk (medyan ~12dk, patoloji 288dk)", () => {
    expect(codegenWallClockMs("phase-8")).toBe(90 * 60_000);
  });
  it("Faz 5 (UI) → 60 dk (kod-yorumu 133dk runaway)", () => {
    expect(codegenWallClockMs("phase-5")).toBe(60 * 60_000);
  });
  it("diğer codegen tag'leri → 30 dk", () => {
    expect(codegenWallClockMs("verify-feature")).toBe(30 * 60_000);
    expect(codegenWallClockMs("gate-autofix")).toBe(30 * 60_000);
    expect(codegenWallClockMs("parallel-module")).toBe(30 * 60_000);
    expect(codegenWallClockMs("bilinmeyen")).toBe(30 * 60_000);
  });
  it("tüm tavanlar pozitif ve makul (normal koşuyu asla kesmeyecek kadar yüksek)", () => {
    for (const tag of ["phase-8", "phase-5", "verify-feature"]) {
      const ms = codegenWallClockMs(tag);
      expect(ms).toBeGreaterThanOrEqual(30 * 60_000); // en az 30 dk
      expect(ms).toBeLessThanOrEqual(120 * 60_000); // 2 saat üstü mantıksız
    }
  });
});

describe("parseTestResultMarkers", () => {
  it("green + red marker'ları çıkarır (substring, regex yok)", () => {
    const out = parseTestResultMarkers(
      "bazı log\nMYCL_TEST_RESULT: green: AC1\ndaha fazla log\nMYCL_TEST_RESULT: red: AC2 kırık\n",
    );
    expect(out).toEqual([
      { green: true, detail: "green: AC1" },
      { green: false, detail: "red: AC2 kırık" },
    ]);
  });
  it("marker yoksa boş dizi", () => {
    expect(parseTestResultMarkers("hiç marker yok\nsadece text")).toEqual([]);
  });
  it("green/red dışı marker değeri yok sayılır", () => {
    expect(parseTestResultMarkers("MYCL_TEST_RESULT: maybe\n")).toEqual([]);
  });
});

// Prompt 56: araç sonuçları stream-json `user` olayında gelir; Faz 8 "önce kırmızı" kanıtını ajanın test çıktısından okur.
describe("araç sonucu (tool_result) köprüsü", () => {
  const toolUse = (id: string, command: string) => ({
    type: "assistant",
    message: { content: [{ type: "tool_use", id, name: "Bash", input: { command } }] },
  });
  const userResult = (id: string, content: unknown, isError = false) => ({
    type: "user",
    message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error: isError }] },
  });
  type Handle = { handleEvent(ev: Record<string, unknown>, onResult: () => void): void };
  const backend = (onToolResult?: (r: unknown) => void) =>
    new CliCodegenBackend({ tag: "phase-8", onToolResult } as unknown as ConstructorParameters<typeof CliCodegenBackend>[0]) as unknown as Handle;

  it("toolResultsFromUserEvent: metin ve dizi içerik; başka olay boş", () => {
    expect(toolResultsFromUserEvent(userResult("a", "çıktı"))).toEqual([{ tool_use_id: "a", isError: false, text: "çıktı" }]);
    expect(
      toolResultsFromUserEvent(userResult("b", [{ type: "text", text: "x" }, { type: "image" }, { type: "text", text: "y" }], true)),
    ).toEqual([{ tool_use_id: "b", isError: true, text: "x\ny" }]);
    expect(toolResultsFromUserEvent({ type: "assistant", message: { content: [] } })).toEqual([]);
  });

  it("eşleşen tool_use ile geri çağırma doğru ad, girdi, isError ve metinle çağrılır", () => {
    const seen: unknown[] = [];
    const b = backend((r) => seen.push(r));
    b.handleEvent(toolUse("t1", "npx vitest run 2>&1 | tail -5"), () => {});
    b.handleEvent(userResult("t1", [{ type: "text", text: " FAIL  tests/a.test.ts > x" }]), () => {});
    expect(seen).toEqual([
      { name: "Bash", input: { command: "npx vitest run 2>&1 | tail -5" }, isError: false, text: " FAIL  tests/a.test.ts > x" },
    ]);
  });

  it("eşleşmeyen tool_use_id yok sayılır", () => {
    const seen: unknown[] = [];
    const b = backend((r) => seen.push(r));
    b.handleEvent(userResult("yok", "x"), () => {});
    expect(seen).toEqual([]);
  });

  it("geri çağırma verilmediyse user olayı hiçbir şey yapmaz", () => {
    const b = backend(undefined);
    b.handleEvent(toolUse("t2", "npm test"), () => {});
    expect(() => b.handleEvent(userResult("t2", "x"), () => {})).not.toThrow();
  });
});
