// Prompt 196: model çağrılarının girdisi ve düşünceleri iz kaydına (`.mycl/trace.log`, modül `model-call`).
// Ümit: "mycl yaptığı herşeyi ve kullandığı LLM lerin düşüncelerini bile loglasın."
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { log } from "../src/logger.js";
import { CLI_THINKING_DISPLAY_ARGS, modelCallLog } from "../src/agent-trace.js";
import { withAgentRun } from "../src/agent-cost-context.js";
import { getSandboxPolicy, sandboxSettingsArgs, setSandboxPolicy } from "../src/agent-sandbox.js";
import { buildCliRunArgs, type CliRunOpts } from "../src/cli-run.js";
import { buildCliSessionArgs, type CliSessionTurnOpts } from "../src/cli-session.js";
import { codeText } from "./helpers/source-text.js";

const src = (rel: string): string => codeText(readFileSync(new URL(`../src/${rel}`, import.meta.url), "utf-8"));

describe("prompt 196 — model çağrısı iz kaydı", () => {
  it("girdi ve düşünce aynı çağrı numarasıyla yazılır; düşünce gelmezse çağrı sonunda nedeni yazılır", async () => {
    const info = vi.spyOn(log, "info").mockImplementation(() => {});
    try {
      const a = modelCallLog({ source: "cli-run", model: "m1", effort: "high", system: "SYS", user: "USER" });
      a.block({ type: "text", text: "yanıt" }); // düşünce değil → yok sayılır
      a.block({ type: "thinking", thinking: "  önce testi okuyayım  " });
      a.block({ type: "thinking", thinking: "" });
      a.end();
      const b = await withAgentRun({ label: "UX", group: "Tasarım Paneli", phase: 5 }, async () =>
        modelCallLog({ source: "sdk", model: "m2" }),
      );
      b.block({ type: "thinking", thinking: "", signature: "imza" });
      b.end();
      b.end(); // ikinci bitiş etkisiz
      const c = modelCallLog({ source: "cli-session", model: "m3" });
      c.block({ type: "redacted_thinking", data: "şifreli" });
      c.end();
      const d = modelCallLog({ source: "cli-codegen", model: "m4" });
      d.end();

      const rows = info.mock.calls
        .filter((x) => x[0] === "model-call")
        .map((x) => ({ msg: x[1], data: x[2] as Record<string, unknown> }));
      expect(rows.map((r) => r.msg)).toEqual([
        "girdi", "düşünce", "girdi", "düşünce yok", "girdi", "düşünce yok", "girdi", "düşünce yok",
      ]);
      const call = rows[0]!.data.call as number;
      expect(rows[0]!.data).toMatchObject({ call, source: "cli-run", model: "m1", effort: "high", system: "SYS", user: "USER" });
      expect(rows[1]!.data).toMatchObject({ call, source: "cli-run", text: "önce testi okuyayım" });
      expect(rows[2]!.data).toMatchObject({ call: call + 1, source: "sdk", agent: "UX" });
      expect(rows[3]!.data).toMatchObject({ call: call + 1, agent: "UX", neden: "sağlayıcı düşünce metnini boş verdi" });
      expect(rows[5]!.data).toMatchObject({ call: call + 2, neden: "sağlayıcı düşünceyi şifreli verdi" });
      expect(rows[7]!.data).toMatchObject({ call: call + 3, neden: "yanıtta düşünce bloğu yok" });
      expect(rows[4]!.data.agent).toBeUndefined(); // paralel ajan bağlamı dışında etiket yok
    } finally {
      info.mockRestore();
    }
  });

  // Prompt 197: prompt 196'nın `showThinkingSummaries` ayarı yalnız etkileşimli oturumda geçer; `-p` kipindeki ajanlarda
  // düşünce metni yine boş geldi (deneme 180). Bu test etkisiz ayarı değil, yerine geçen bayrağı kilitler.
  it("CLI ajanları düşünce özetini --thinking-display bayrağıyla ister; üç çalıştırıcı aynı kaynaktan alır", () => {
    expect(CLI_THINKING_DISPLAY_ARGS).toEqual(["--thinking-display", "summarized"]);
    const display = (args: string[]): string | undefined => {
      const i = args.indexOf("--thinking-display");
      return i < 0 ? undefined : args[i + 1];
    };
    const prev = getSandboxPolicy();
    setSandboxPolicy("off"); // ayar üretimi ev dizinini listelemesin
    try {
      const cwd = "/tmp/p197";
      const run = buildCliRunArgs({ systemPrompt: "s", userMessage: "u", modelId: "m", cwd } as unknown as CliRunOpts, null);
      const session = buildCliSessionArgs(
        { sessionId: "00000000-0000-4000-8000-000000000000", resume: false, userMessage: "u", systemPrompt: "s", modelId: "m", cwd } as unknown as CliSessionTurnOpts,
        null,
      );
      expect(display(run)).toBe("summarized");
      expect(display(session)).toBe("summarized");
    } finally {
      setSandboxPolicy(prev);
    }
    for (const file of ["cli-run.ts", "cli-session.ts", "codegen/cli-backend.ts"]) {
      expect(src(file), file).toContain("args.push(...CLI_THINKING_DISPLAY_ARGS);");
    }
    // Etkisiz ayar `--settings` değerinden çıktı (iki ilkede de).
    for (const policy of ["off", "enforce"] as const) {
      const before = getSandboxPolicy();
      setSandboxPolicy(policy);
      try {
        const args = sandboxSettingsArgs("/tmp/p197", false, undefined, undefined, {
          home: "/Users/u", platform: "darwin", listDir: () => null, guardPath: "/opt/mycl/home-guard.mjs",
          exists: () => true, execPath: "/opt/node/bin/node", emit: () => {},
        });
        expect(args[0]).toBe("--settings");
        const st = JSON.parse(args[1] ?? "{}") as { showThinkingSummaries?: unknown };
        expect(st.showThinkingSummaries).toBeUndefined();
      } finally {
        setSandboxPolicy(before);
      }
    }
  });

  it("dört çağrı yolu aynı iz yazıcısını kullanır; SDK özet ister; soru kipi kayıtları adlandırır", () => {
    for (const [file, source] of [
      ["cli-run.ts", "cli-run"],
      ["cli-session.ts", "cli-session"],
      ["codegen/cli-backend.ts", "cli-codegen"],
      ["claude-api.ts", "sdk"],
    ] as const) {
      const s = src(file);
      expect(s, file).toContain(`modelCallLog({ source: "${source}"`);
      expect(s, file).toMatch(/callLog\??\.block\(/);
      expect(s, file).toMatch(/callLog\??\.end\(\)/);
    }
    expect(src("claude-api.ts")).toContain('{ type: "adaptive" as const, display: "summarized" as const }');
    const agent = src("orchestrator-agent/agent.ts");
    expect(agent).toContain(".mycl/trace.log");
    expect(agent).toContain("kayıtta yok");
  });
});
