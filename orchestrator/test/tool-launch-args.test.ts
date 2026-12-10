// tool-launch-args — prompt 222: MyCL'in `claude` ile başlattığı her ajan yalnız politikasının listelediği yerleşik araçları
// görür; kullanıcının kendi MCP sunucuları ve claude.ai bağlayıcıları hiçbir ajana yüklenmez.
//
// KANIT (deneme 230, `~/mycl-deneme/veteriner-230`, yapı 6bb1bc4): Faz 1 oturum ajanı `ListAgents` çağırdı; ret listesinde
// yoktu, reddedilmedi. 112 projenin izinde başıboş çağrılar: ToolSearch 56, ReportFindings 52, ScheduleWakeup 4, TaskStop 1,
// ListAgents 1. Ret listesi yalnız adını bildiği araçları kapatır; izin listesi (`--tools`) ve yalnız açıkça verilen MCP
// sunucuları (`--strict-mcp-config`) önceden yalnız sıfır araç politikasındaydı, artık her politikada.
//
// Gerçek `claude` süreci başlatılmaz: yalnız argv üreten işlevler çağrılır. Kum havuzu politikası "off" yapılır ki ayar
// üretimi ev dizinini listelemesin (argv'nin `--settings` kısmı bu testin konusu değil).

import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";

// Kod yazan ajanın MyCL MCP sunucuları (codebase memory, cognee): test her iki durumu da kurar.
const mcp = vi.hoisted(() => ({ cbm: null as string | null, cognee: null as string | null }));
vi.mock("../src/codebase-memory-setup.js", async (orig) => ({
  ...(await orig<typeof import("../src/codebase-memory-setup.js")>()),
  resolveCodebaseMemoryMcpConfig: () => mcp.cbm,
}));
vi.mock("../src/cognee-setup.js", async (orig) => ({
  ...(await orig<typeof import("../src/cognee-setup.js")>()),
  resolveCogneeMcpConfig: () => mcp.cognee,
}));

import { setSandboxPolicy } from "../src/agent-sandbox.js";
import { buildCliRunArgs, type CliRunOpts } from "../src/cli-run.js";
import { buildCliSessionArgs, type CliSessionTurnOpts } from "../src/cli-session.js";
import { CliCodegenBackend, codegenDisallowedTools } from "../src/codegen/cli-backend.js";
import {
  LAUNCH_BASE_TOOLS,
  PURE_REASONING_DISALLOWED_TOOLS,
  READ_ONLY_DISALLOWED_TOOLS,
  SUBAGENT_FAMILY_TOOLS,
  SUBAGENT_SPAWN_TOOLS,
  ZERO_TOOLS_DISALLOWED,
  allowedToolsArgs,
  launchToolNames,
  tierUltracodeAllowed,
  toolLaunchArgs,
  withDangerousBashDeny,
} from "../src/tool-policy.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const SIX = ["Read", "Write", "Edit", "Bash", "Grep", "Glob"];
const WEB = ["WebFetch", "WebSearch"];
/** Hiçbir politikanın listesinde olmaması gerekenler: oturumlar arası araçlar, araç arama ve eski ad `Task`. */
const NEVER = ["ListAgents", "SendMessage", "ToolSearch", "Task"];

/** Politika → beklenen `--tools` listesi (taban sırasıyla). */
const POLICIES: Array<[string, string[] | undefined, string[]]> = [
  ["sıfır araç", ZERO_TOOLS_DISALLOWED, []],
  ["politika verilmeyen çağrı", undefined, []],
  ["salt okunur", READ_ONLY_DISALLOWED_TOOLS, ["Read", "Bash", "Grep", "Glob", ...WEB]],
  ["saf akıl yürütme", PURE_REASONING_DISALLOWED_TOOLS, ["Read", "Grep", "Glob", ...WEB]],
  ["onay ajanı (Faz 3/4/7)", ["Write", "Edit", "NotebookEdit"], ["Read", "Bash", "Grep", "Glob", ...WEB, "Agent", "Workflow", "Skill"]],
  ["düşman testi", [...SUBAGENT_SPAWN_TOOLS], [...SIX, ...WEB]],
  ["görsel tasarım", ["Bash", "Agent", "Task"], ["Read", "Write", "Edit", "Grep", "Glob", ...WEB]],
  ["boş ret listesi", [], [...LAUNCH_BASE_TOOLS]],
  ["kod yazan ajan", codegenDisallowedTools("phase-5"), [...LAUNCH_BASE_TOOLS]],
  ["odaklı düzeltme", codegenDisallowedTools("gate-autofix"), [...LAUNCH_BASE_TOOLS]],
];

/** argv'de bayraktan hemen sonraki değer. */
function valueAfter(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
}

/** argv içinde `--disallowedTools` bayrağından sonraki değerler (bir sonraki `--bayrak`a kadar). */
function denyList(args: string[]): string[] {
  const i = args.indexOf("--disallowedTools");
  expect(i).toBeGreaterThanOrEqual(0);
  const out: string[] = [];
  for (let j = i + 1; j < args.length && !args[j]!.startsWith("--"); j++) out.push(args[j]!);
  return out;
}

const count = (args: string[], flag: string) => args.filter((a) => a === flag).length;

const runBase = { systemPrompt: "s", userMessage: "u", modelId: "m", cwd: "/tmp/mycl-arac-listesi" };
const sessionBase = {
  sessionId: "00000000-0000-4000-8000-000000000000",
  resume: false,
  userMessage: "u",
  systemPrompt: "s",
  modelId: "m",
  cwd: "/tmp/mycl-arac-listesi",
};

/** Kod yazan ajanın GERÇEK argv'si (özel `buildArgs`; süreç başlatılmaz). */
function codegenArgs(tag: string): string[] {
  const backend = new CliCodegenBackend({
    tag,
    state: { project_root: "/tmp/mycl-arac-listesi", current_phase: 5 },
    config: { features: {} },
    systemPrompt: "s",
    initialUserMessage: "u",
    modelId: "m",
  } as unknown as ConstructorParameters<typeof CliCodegenBackend>[0]) as unknown as {
    buildArgs(effort: string, overlay: null): string[];
  };
  return backend.buildArgs("high", null);
}

beforeAll(() => {
  setSandboxPolicy("off");
});

describe("toolLaunchArgs — politika başına izin listesi (saf)", () => {
  it("sıfır araç politikası: çıktı eskisiyle birebir aynı", () => {
    expect(toolLaunchArgs(ZERO_TOOLS_DISALLOWED)).toEqual(["--tools", "", "--strict-mcp-config"]);
    expect(toolLaunchArgs(undefined)).toEqual(["--tools", "", "--strict-mcp-config"]);
  });

  it("her politika beklenen listeyi TEK değerde virgülle alır; `--strict-mcp-config` her zaman var", () => {
    for (const [name, policy, expected] of POLICIES) {
      expect(launchToolNames(policy), name).toEqual(expected);
      expect(toolLaunchArgs(policy), name).toEqual(["--tools", expected.join(","), "--strict-mcp-config"]);
    }
  });

  it("hiçbir listede oturumlar arası araçlar, araç arama ve eski ad `Task` yok; liste tabanın dışına çıkmaz", () => {
    expect(LAUNCH_BASE_TOOLS).toEqual([...SIX, ...WEB, "Agent", "Workflow", "Skill"]);
    for (const t of NEVER) expect(LAUNCH_BASE_TOOLS).not.toContain(t);
    for (const [name, policy] of POLICIES) {
      const names = launchToolNames(policy);
      for (const t of NEVER) expect(names, `${name}/${t}`).not.toContain(t);
      for (const t of names) expect(LAUNCH_BASE_TOOLS, `${name}/${t}`).toContain(t);
    }
  });

  it("CLI'ın tabanda olmayan aracı ret listesi boşken de açılmaz", () => {
    expect(launchToolNames([])).toEqual([...LAUNCH_BASE_TOOLS]);
    for (const t of ["TodoWrite", "TaskStop", "ReportFindings", "ScheduleWakeup", "NotebookEdit", "LSP", "Monitor", "AskUserQuestion"]) {
      expect(launchToolNames([])).not.toContain(t);
    }
  });

  it("REGRESYON: her politika bugün kullandığı araçları korur", () => {
    for (const t of ["Read", "Grep", "Glob", "Bash"]) expect(launchToolNames(READ_ONLY_DISALLOWED_TOOLS)).toContain(t);
    for (const t of ["Read", "Grep", "Glob"]) expect(launchToolNames(PURE_REASONING_DISALLOWED_TOOLS)).toContain(t);
    for (const tag of ["phase-5", "phase-8", "gate-autofix", "verify-feature"]) {
      for (const t of SIX) expect(launchToolNames(codegenDisallowedTools(tag)), `${tag}/${t}`).toContain(t);
    }
    // Model keşfi WebSearch ve WebFetch'i adıyla kullanır (saf akıl yürütme politikası).
    for (const t of WEB) expect(launchToolNames(PURE_REASONING_DISALLOWED_TOOLS)).toContain(t);
  });

  it("alt ajan ailesi: Agent ya da Task yasaksa Agent, Workflow ve Skill birlikte düşer; ret listesine yeni ad yazılmaz", () => {
    for (const deny of [["Agent"], ["Task"], [...SUBAGENT_SPAWN_TOOLS]]) {
      const names = launchToolNames(deny);
      for (const t of SUBAGENT_FAMILY_TOOLS) expect(names, `${deny.join("+")}/${t}`).not.toContain(t);
      expect(names).toEqual([...SIX, ...WEB]);
    }
    expect(SUBAGENT_FAMILY_TOOLS).toEqual(["Agent", "Workflow", "Skill"]);
  });

  it("sınıf ultracode'u alan politika iş akışı ve alt ajan araçlarını görür (Ümit'in ayarı sessizce boşa düşmez)", () => {
    for (const [name, policy] of POLICIES) {
      if (!tierUltracodeAllowed("session", policy)) continue;
      for (const t of SUBAGENT_FAMILY_TOOLS) expect(launchToolNames(policy), `${name}/${t}`).toContain(t);
    }
    // Bugün ultracode'u gerçekten alan tek çağrı türü: onay ajanı (Faz 3/4/7).
    expect(tierUltracodeAllowed("session", ["Write", "Edit", "NotebookEdit"])).toBe(true);
  });
});

describe("başlatıcıların argv'si — tek kaynaktan", () => {
  it("cli-run ve cli-session: tek `--tools` (tek değer) ve tek `--strict-mcp-config`; ret listesi aynen", () => {
    for (const [name, policy, expected] of POLICIES) {
      const run = buildCliRunArgs({ ...runBase, disallowedTools: policy } as unknown as CliRunOpts, null);
      const ses = buildCliSessionArgs({ ...sessionBase, disallowedTools: policy } as unknown as CliSessionTurnOpts, null);
      for (const args of [run, ses]) {
        expect(count(args, "--tools"), name).toBe(1);
        expect(valueAfter(args, "--tools"), name).toBe(expected.join(","));
        expect(args[args.indexOf("--tools") + 2], name).toBe("--strict-mcp-config");
        expect(count(args, "--strict-mcp-config"), name).toBe(1);
        expect(denyList(args), name).toEqual(withDangerousBashDeny(policy ?? ZERO_TOOLS_DISALLOWED));
      }
    }
  });

  it("cli-run: `--advisor` aynen geçer, izin listesiyle birlikte", () => {
    const args = buildCliRunArgs({ ...runBase, disallowedTools: READ_ONLY_DISALLOWED_TOOLS, advisorModel: "opus" }, null);
    expect(valueAfter(args, "--advisor")).toBe("opus");
    expect(valueAfter(args, "--tools")).toBe(launchToolNames(READ_ONLY_DISALLOWED_TOOLS).join(","));
  });

  it("kod yazan ajan, MyCL sunucusu KAPALI: `--strict-mcp-config` yine var, `--mcp-config` yok", () => {
    mcp.cbm = null;
    mcp.cognee = null;
    for (const tag of ["phase-5", "gate-autofix"]) {
      const args = codegenArgs(tag);
      expect(valueAfter(args, "--tools"), tag).toBe(launchToolNames(codegenDisallowedTools(tag)).join(","));
      expect(count(args, "--strict-mcp-config"), tag).toBe(1);
      expect(args, tag).not.toContain("--mcp-config");
      expect(denyList(args), tag).toEqual(codegenDisallowedTools(tag));
      // Prompt 223 BİLİNÇLİ DEĞİŞİKLİK: oto onay listesi aynı adlar ve sırayla TEK değerde (eskiden ilk değer "Read" idi).
      expect(valueAfter(args, "--allowedTools"), tag).toBe("Read,Edit,Write,Bash,Grep,Glob");
      expect(valueAfter(args, "--append-system-prompt"), tag).toBe("s"); // sunucu kapalıyken ipucu yok
    }
  });

  it("kod yazan ajan, MyCL sunucusu AÇIK: `--mcp-config <yollar>` aynen, `--strict-mcp-config` tek kez", () => {
    mcp.cbm = "/p/cbm.json";
    mcp.cognee = "/p/cognee.json";
    try {
      const args = codegenArgs("phase-5");
      const i = args.indexOf("--mcp-config");
      expect(args.slice(i, i + 3)).toEqual(["--mcp-config", "/p/cbm.json", "/p/cognee.json"]);
      expect(count(args, "--mcp-config")).toBe(1);
      expect(count(args, "--strict-mcp-config")).toBe(1);
      expect(valueAfter(args, "--tools")).toBe(LAUNCH_BASE_TOOLS.join(","));
      // İpuçları faz isteminin ardına katılır (tek `--append-system-prompt`, faz istemi başta).
      expect(count(args, "--append-system-prompt")).toBe(1);
      expect(valueAfter(args, "--append-system-prompt")).toMatch(/^s\n\n\S/);
    } finally {
      mcp.cbm = null;
      mcp.cognee = null;
    }
  });
});

describe("kablolama: üç başlatıcı bayrağı yalnız tool-policy.toolLaunchArgs'tan alır", () => {
  const src = (rel: string) => oneLine(codeText(readFileSync(new URL(rel, import.meta.url), "utf-8")));

  it("üç çağrı yeri tek işleve gider", () => {
    expect(src("../src/cli-run.ts")).toContain("args.push(...toolLaunchArgs(opts.disallowedTools));");
    expect(src("../src/cli-session.ts")).toContain("args.push(...toolLaunchArgs(opts.disallowedTools));");
    expect(src("../src/codegen/cli-backend.ts")).toContain("...toolLaunchArgs(codegenDisallowedTools(opts.tag)),");
  });

  it("başlatıcılarda bayrak dizesi yazılmaz; yalnız tool-policy yazar", () => {
    for (const file of ["../src/cli-run.ts", "../src/cli-session.ts", "../src/codegen/cli-backend.ts"]) {
      const t = src(file);
      expect(t, file).not.toContain('"--tools"');
      expect(t, file).not.toContain('"--strict-mcp-config"');
      expect(t, file).not.toContain("zeroToolLaunchArgs");
    }
    const policy = src("../src/tool-policy.ts");
    expect(policy).toContain('"--tools"');
    expect(policy).toContain('"--strict-mcp-config"');
  });
});

// Prompt 223: oto onay listesi (`--allowedTools`) TEK değerde virgülle. Belgedeki değişiklik günlüğü (2.1.333): birden çok
// değerle verilen bazı listelerde başlatma durur, liste tek değere konmalı (örnek `--allowedTools "Read,Edit,Write"`).
// Kurulu 2.1.332 de tek değeri ayrıştırır (yardım: "Comma or space-separated list"). Ret listesinin yazımı değişmez.
describe("allowedToolsArgs — oto onay listesi tek değerde (prompt 223)", () => {
  it("boş ya da tanımsız liste: bayrak yok (eskisi gibi)", () => {
    expect(allowedToolsArgs(undefined)).toEqual([]);
    expect(allowedToolsArgs([])).toEqual([]);
  });

  it("dolu liste: adlar aynı sırayla, tek değerde virgülle", () => {
    expect(allowedToolsArgs(["Read"])).toEqual(["--allowedTools", "Read"]);
    expect(allowedToolsArgs(["Read", "Grep", "Glob", "Bash"])).toEqual(["--allowedTools", "Read,Grep,Glob,Bash"]);
    expect(allowedToolsArgs(["WebSearch", "WebFetch"])).toEqual(["--allowedTools", "WebSearch,WebFetch"]);
    expect(allowedToolsArgs(["Glob", "Read"])).toEqual(["--allowedTools", "Glob,Read"]); // sıra korunur
    expect(allowedToolsArgs(["mcp__cognee__recall"])).toEqual(["--allowedTools", "mcp__cognee__recall"]);
  });

  it("yalın ad olmayan girdi görünür hatayla durur (sessizce bozuk liste çıkmaz)", () => {
    for (const bad of ["Bash(git log *)", "Bash(rm *)", "Read,Edit", "Read Edit", "Read\tEdit", "", "  "]) {
      expect(() => allowedToolsArgs(["Read", bad]), JSON.stringify(bad)).toThrow(/--allowedTools yalnız yalın araç adı alır/);
    }
    expect(() => allowedToolsArgs(["Bash(git log *)"])).toThrow('"Bash(git log *)"');
  });

  it("cli-run ve cli-session: bayrak bir kez, ardından tek değer, sonra `--` ile başlayan öğe; öteki bayraklar aynı", () => {
    const allowed = ["Read", "Grep", "Glob", "Bash"];
    const run = buildCliRunArgs(
      { ...runBase, disallowedTools: READ_ONLY_DISALLOWED_TOOLS, allowedTools: allowed } as unknown as CliRunOpts,
      null,
    );
    const ses = buildCliSessionArgs(
      { ...sessionBase, disallowedTools: READ_ONLY_DISALLOWED_TOOLS, allowedTools: allowed } as unknown as CliSessionTurnOpts,
      null,
    );
    for (const args of [run, ses]) {
      const i = args.indexOf("--allowedTools");
      expect(count(args, "--allowedTools")).toBe(1);
      expect(args[i + 1]).toBe("Read,Grep,Glob,Bash");
      expect(args[i + 2]!.startsWith("--")).toBe(true);
      expect(denyList(args)).toEqual(withDangerousBashDeny(READ_ONLY_DISALLOWED_TOOLS));
      expect(valueAfter(args, "--tools")).toBe(launchToolNames(READ_ONLY_DISALLOWED_TOOLS).join(","));
      expect(count(args, "--strict-mcp-config")).toBe(1);
    }
  });

  it("cli-run ve cli-session: boş ya da tanımsız listede bayrak yok", () => {
    for (const allowedTools of [undefined, []]) {
      const run = buildCliRunArgs(
        { ...runBase, disallowedTools: PURE_REASONING_DISALLOWED_TOOLS, allowedTools } as unknown as CliRunOpts,
        null,
      );
      const ses = buildCliSessionArgs(
        { ...sessionBase, disallowedTools: PURE_REASONING_DISALLOWED_TOOLS, allowedTools } as unknown as CliSessionTurnOpts,
        null,
      );
      expect(run).not.toContain("--allowedTools");
      expect(ses).not.toContain("--allowedTools");
    }
  });

  it("kod yazan ajan: oto onay listesi aynı adlar ve sırayla tek değerde, ardından ret listesi", () => {
    mcp.cbm = null;
    mcp.cognee = null;
    const args = codegenArgs("phase-5");
    const i = args.indexOf("--allowedTools");
    expect(count(args, "--allowedTools")).toBe(1);
    expect(args[i + 1]).toBe("Read,Edit,Write,Bash,Grep,Glob");
    expect(args[i + 2]).toBe("--disallowedTools");
  });

  it("kablolama: üç başlatıcı bayrağı yalnız allowedToolsArgs'tan alır; klasör koruması listeyi dizi olarak alır", () => {
    const src = (rel: string) => oneLine(codeText(readFileSync(new URL(rel, import.meta.url), "utf-8")));
    const run = src("../src/cli-run.ts");
    const ses = src("../src/cli-session.ts");
    const cg = src("../src/codegen/cli-backend.ts");
    expect(run).toContain("args.push(...allowedToolsArgs(opts.allowedTools));");
    expect(ses).toContain("args.push(...allowedToolsArgs(opts.allowedTools));");
    expect(cg).toContain("...allowedToolsArgs(ALLOWED_TOOLS),");
    for (const [file, text] of [
      ["cli-run", run],
      ["cli-session", ses],
      ["cli-backend", cg],
    ] as const) {
      expect(text, file).not.toContain('"--allowedTools"');
    }
    expect(src("../src/tool-policy.ts")).toContain('"--allowedTools"');
    expect(ses).toContain("shouldFolderGuard({ allowedTools: opts.allowedTools })");
    expect(run).toContain("shouldFolderGuard(opts)");
  });
});
