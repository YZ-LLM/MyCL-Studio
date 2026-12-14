// Prompt 248 (deneme 271): Faz 8'in bağımsız düşman testi adımı 443 sn sürdü; 330 sn'si ajanın korumalı alanında tam takımı
// iki kez koşmasıydı (port açılamadı, 33 test ortam yüzünden düştü). Artık ajan yalnız yazdığı dosyaları koşar, tam takımı MyCL
// koşar; adımın süresi ve araç sayıları denetim satırına yazılır. Sahte ajan; gerçek model çağrısı yok.

import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  tools: [] as string[],
  text: '{"broke":false,"failures":[]}',
  ok: true,
  userMessages: [] as string[],
}));
vi.mock("../src/cli-run.js", async (orig) => ({
  ...(await orig<typeof import("../src/cli-run.js")>()),
  runClaudeCli: vi.fn(async (opts: { userMessage: string; observer?: (tu: { name: string; input: unknown }) => void }) => {
    h.userMessages.push(opts.userMessage);
    for (const name of h.tools) opts.observer?.({ name, input: name === "Bash" ? { command: "npx vitest run a.test.js" } : { file_path: "/p/a.test.js" } });
    return h.ok ? { ok: true, text: h.text } : { ok: false, text: "", error: "x" };
  }),
}));
vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: vi.fn(),
  emitClaudeStream: vi.fn(),
}));
vi.mock("../src/phase-artifacts.js", async (orig) => ({
  ...(await orig<typeof import("../src/phase-artifacts.js")>()),
  readSpecForGate: vi.fn(async () => "- **AC1**: notes can be pinned"),
}));
vi.mock("../src/config.js", async (orig) => ({
  ...(await orig<typeof import("../src/config.js")>()),
  backendForRole: vi.fn(() => "cli"),
}));
vi.mock("../src/model-catalog.js", async (orig) => ({
  ...(await orig<typeof import("../src/model-catalog.js")>()),
  selectModelForTask: vi.fn(() => ({ modelId: "m" })),
}));
vi.mock("../src/fix/scope.js", async (orig) => ({
  ...(await orig<typeof import("../src/fix/scope.js")>()),
  resolveWorkBase: vi.fn(() => ({ kind: "head" })),
}));

import { adversarialTimingDetail, runAdversarialTester } from "../src/adversarial-test.js";
import type { MyclConfig } from "../src/config.js";
import type { State } from "../src/types.js";
import { codeText } from "./helpers/source-text.js";

const state = { project_root: "/p" } as unknown as State;
const config = { selected_models: {} } as unknown as MyclConfig;

describe("düşman testi süresi ve araç sayısı (prompt 248)", () => {
  beforeEach(() => {
    h.tools = [];
    h.text = '{"broke":false,"failures":[]}';
    h.ok = true;
    h.userMessages = [];
  });
  it("saf ayrıntı: ad sırasıyla sayılar; araç yoksa none; süre yoksa boş", () => {
    expect(adversarialTimingDetail({ ms: 443123.4, toolCounts: { Write: 2, Bash: 4, Read: 9 } })).toBe(" ms=443123 tools=Bash:4,Read:9,Write:2");
    expect(adversarialTimingDetail({ ms: 10, toolCounts: {} })).toBe(" ms=10 tools=none");
    expect(adversarialTimingDetail({})).toBe("");
  });
  it("ajan koşunca sonuç süre ve araç sayılarını taşır", async () => {
    h.tools = ["Read", "Read", "Write", "Bash"];
    const r = await runAdversarialTester(state, config, "npm test");
    expect(r.ran).toBe(true);
    expect(r.toolCounts).toEqual({ Read: 2, Write: 1, Bash: 1 });
    expect(typeof r.ms).toBe("number");
    expect(r.ms).toBeGreaterThanOrEqual(0);
  });
  it("ajan hata verse de süre ve araç sayısı ölçülür", async () => {
    h.ok = false;
    h.tools = ["Read"];
    const r = await runAdversarialTester(state, config, "npm test");
    expect(r.ran).toBe(false);
    expect(r.toolCounts).toEqual({ Read: 1 });
    expect(adversarialTimingDetail(r)).toMatch(/^ ms=\d+ tools=Read:1$/);
  });
  it("test komutu MyCL'in verdiği komuttur (profil); ajana tam takımı koşma denmez", async () => {
    await runAdversarialTester(state, config, "npm test");
    expect(h.userMessages[0]).toContain("do not search the filesystem for test tools: `npm test`");
    expect(h.userMessages[0]).toContain("do not run the full command — MyCL runs it unchanged right after you.");
  });
  it("kablolama: süre satırı `adversarial-test-ran` ayrıntısına; tam takım ajandan sonra MyCL'de aynı komutla", () => {
    const p8 = codeText(readFileSync(new URL("../src/phase-8.ts", import.meta.url), "utf-8"));
    expect(p8).toContain('`${adv.ran ? "bagimsiz dusman testi kostu" : adv.note}${adversarialTimingDetail(adv)}`');
    expect(p8).toContain("if (adv.ran) await this.checkSuiteAfterAdversarial(suiteCmd, adv, filesBefore);");
    expect(p8).toContain("const res = await this.runCmdResult(suiteCmd);");
  });
});
