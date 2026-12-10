// cli-tool-policy — `claude` başlatıcılarının (cli-run, cli-session) argv'sinde araç politikası.
//
// CANLI KANIT (ekransız deneme koşusu 6, 2026-11-27): ilgililik sınıflandırıcısı `disallowedTools`
// vermeden çağrılıyordu → `--permission-mode bypassPermissions` altında Write/Edit/Bash açık kaldı,
// model MyCL'in başlatıldığı klasöre 10 dosya yazdı. Bu dosya şunu kilitler: politika VERİLMEYEN
// çağrı tam yetkili argv üretmez (araçsız sayılır); politika VEREN çağrının argv'si değişmez.
//
// Gerçek `claude` süreci başlatılmaz: yalnız argv üreten saf işlevler çağrılır. Kum havuzu politikası
// "off" yapılır ki ayar üretimi ev dizinini listelemesin (argv'nin `--settings` kısmı bu testin konusu değil).

import { beforeAll, describe, expect, it } from "vitest";
import { homedir } from "node:os";
import { setSandboxPolicy, userInstructionExcludes } from "../src/agent-sandbox.js";
import { buildCliRunArgs, type CliRunOpts } from "../src/cli-run.js";
import { buildCliSessionArgs, type CliSessionTurnOpts } from "../src/cli-session.js";
import {
  DANGEROUS_BASH_DENY,
  PURE_REASONING_DISALLOWED_TOOLS,
  READ_ONLY_DISALLOWED_TOOLS,
  ZERO_TOOLS_DISALLOWED,
  launchToolNames,
  withDangerousBashDeny,
  zeroToolLaunchEnv,
} from "../src/tool-policy.js";

/** argv içinde `--disallowedTools` bayrağından sonraki değerler (bir sonraki `--bayrak`a kadar). */
function denyList(args: string[]): string[] {
  const i = args.indexOf("--disallowedTools");
  expect(i).toBeGreaterThanOrEqual(0);
  const out: string[] = [];
  for (let j = i + 1; j < args.length && !args[j]!.startsWith("--"); j++) out.push(args[j]!);
  return out;
}

/** Yazma, kabuk, alt ajan, okuma ve ağ: hiçbiri açık kalmamalı. */
const TAM_YETKI_ARACLARI = ["Write", "Edit", "NotebookEdit", "Bash", "Agent", "Task", "Read", "Grep", "Glob", "WebFetch", "WebSearch"];

const runBase = {
  systemPrompt: "s",
  userMessage: "u",
  modelId: "m",
  cwd: "/tmp/mycl-arac-politikasi",
};

const sessionBase = {
  sessionId: "00000000-0000-4000-8000-000000000000",
  resume: false,
  userMessage: "u",
  systemPrompt: "s",
  modelId: "m",
  cwd: "/tmp/mycl-arac-politikasi",
};

beforeAll(() => {
  setSandboxPolicy("off");
});

describe("buildCliRunArgs — araç politikası", () => {
  it("politika VERİLMEYEN çağrı tam yetkili argv üretmez: araçsız sayılır", () => {
    // Tip alanı zorunlu kılar; burada tipin göremediği yol (cast) taklit edilir.
    const args = buildCliRunArgs(runBase as unknown as CliRunOpts, null);
    expect(args).toContain("bypassPermissions"); // izin kipi değişmedi: engel yalnız deny-list
    const deny = denyList(args);
    for (const tool of TAM_YETKI_ARACLARI) expect(deny).toContain(tool);
    for (const tool of ZERO_TOOLS_DISALLOWED) expect(deny).toContain(tool);
    for (const tool of DANGEROUS_BASH_DENY) expect(deny).toContain(tool);
  });

  it("regresyon kilidi: politika veren çağrının deny-list'i eskisiyle birebir aynı", () => {
    for (const policy of [READ_ONLY_DISALLOWED_TOOLS, PURE_REASONING_DISALLOWED_TOOLS, ZERO_TOOLS_DISALLOWED, ["Bash", "Agent", "Task"]]) {
      const deny = denyList(buildCliRunArgs({ ...runBase, disallowedTools: policy }, null));
      expect(deny).toEqual(withDangerousBashDeny(policy));
    }
  });

  it("salt okunur politika genişlemez: Bash ve okuma araçları açık kalır", () => {
    const deny = denyList(buildCliRunArgs({ ...runBase, disallowedTools: READ_ONLY_DISALLOWED_TOOLS }, null));
    expect(deny).not.toContain("Bash");
    expect(deny).not.toContain("Read");
    expect(deny).toContain("Write");
  });

  it("açıkça verilen boş liste çağıranın kararıdır: yalnız tehlikeli Bash tabanı", () => {
    const deny = denyList(buildCliRunArgs({ ...runBase, disallowedTools: [] }, null));
    expect(deny).toEqual(DANGEROUS_BASH_DENY);
  });
});

describe("buildCliSessionArgs — araç politikası", () => {
  it("politika VERİLMEYEN tur tam yetkili argv üretmez: araçsız sayılır", () => {
    const args = buildCliSessionArgs(sessionBase as unknown as CliSessionTurnOpts, null);
    expect(args).toContain("bypassPermissions");
    const deny = denyList(args);
    for (const tool of TAM_YETKI_ARACLARI) expect(deny).toContain(tool);
  });

  it("regresyon kilidi: politika veren turun deny-list'i eskisiyle birebir aynı", () => {
    for (const policy of [PURE_REASONING_DISALLOWED_TOOLS, ["Write", "Edit", "NotebookEdit"]]) {
      const deny = denyList(buildCliSessionArgs({ ...sessionBase, disallowedTools: policy }, null));
      expect(deny).toEqual(withDangerousBashDeny(policy));
    }
  });
});

// CANLI KANIT (ekransız deneme koşuları 9, 10, 11; 2026-11-27): sıfır araç ret listesiyle koşan ilgililik
// sınıflandırıcısı `ListAgents`, `ToolSearch`, `SendMessage` çağırdı; bunlar ret listesinde yoktu. Sıfır araç
// politikalı çağrı artık `--tools ""` (hiç yerleşik araç yok) ve `--strict-mcp-config` (hiç MCP sunucusu yok)
// ile başlar. Prompt 222 (deneme 230: Faz 1 ajanı `ListAgents` çağırdı): öteki politikalar da izin listesi alır
// (`--tools <taban eksi ret listesi>` + `--strict-mcp-config`); ayrıntılı iddialar test/tool-launch-args.test.ts'te.
describe("sıfır araç politikası — izin listesi de boş", () => {
  /** argv'de `--tools` ve hemen ardından boş değer var mı? */
  function hasEmptyTools(args: string[]): boolean {
    const i = args.indexOf("--tools");
    return i >= 0 && args[i + 1] === "";
  }

  it("cli-run: sıfır araç politikası → `--tools \"\"` ve `--strict-mcp-config`", () => {
    const args = buildCliRunArgs({ ...runBase, disallowedTools: ZERO_TOOLS_DISALLOWED }, null);
    expect(hasEmptyTools(args)).toBe(true);
    expect(args).toContain("--strict-mcp-config");
    // Ret listesi ikinci kat olarak duruyor ve `--tools` onun değerleri arasına karışmıyor.
    expect(denyList(args)).toEqual(withDangerousBashDeny(ZERO_TOOLS_DISALLOWED));
  });

  it("cli-run: politika verilmeyen çağrı da aynı bayrakları alır", () => {
    const args = buildCliRunArgs(runBase as unknown as CliRunOpts, null);
    expect(hasEmptyTools(args)).toBe(true);
    expect(args).toContain("--strict-mcp-config");
  });

  it("cli-session: sıfır araç politikası → aynı bayraklar", () => {
    const args = buildCliSessionArgs({ ...sessionBase, disallowedTools: ZERO_TOOLS_DISALLOWED }, null);
    expect(hasEmptyTools(args)).toBe(true);
    expect(args).toContain("--strict-mcp-config");
  });

  // Prompt 222 BİLİNÇLİ DEĞİŞİKLİK: eski iddia "öteki politikalarda bu bayraklar YOK" idi. Artık her politika izin listesi
  // alır; ret listesi eskisiyle birebir aynı kalır (ikinci kat).
  it("öteki politikalar da izin listesi alır; ret listesi eskisiyle birebir aynı", () => {
    for (const policy of [
      READ_ONLY_DISALLOWED_TOOLS,
      PURE_REASONING_DISALLOWED_TOOLS,
      ["Bash", "Agent", "Task"],
      ["Write", "Edit", "NotebookEdit"],
      [],
    ]) {
      const run = buildCliRunArgs({ ...runBase, disallowedTools: policy }, null);
      const ses = buildCliSessionArgs({ ...sessionBase, disallowedTools: policy }, null);
      for (const args of [run, ses]) {
        expect(args[args.indexOf("--tools") + 1]).toBe(launchToolNames(policy).join(","));
        expect(hasEmptyTools(args)).toBe(false);
        expect(args.filter((a) => a === "--strict-mcp-config")).toHaveLength(1);
        expect(denyList(args)).toEqual(withDangerousBashDeny(policy));
      }
    }
  });
});

// CANLI KANIT (ekransız deneme koşuları 6, 7, 13; 2026-11-27): sınıflandırıcı puan yerine işe girişme metni
// üretti. Sıfır araç politikalı çağrı Claude Code'un ajan istemine EKLENMEZ, kendi istemiyle koşar
// (`--system-prompt`) ve kişisel/proje talimat dosyaları ile otomatik hafıza ona girmez (ortam değişkeni).
describe("sıfır araç politikası — kendi sistem istemi, talimat dosyası ve hafıza yok", () => {
  /** argv'de bayraktan hemen sonraki değer. */
  function valueAfter(args: string[], flag: string): string | undefined {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  }

  it("cli-run: sıfır araç politikası → `--system-prompt` var, `--append-system-prompt` yok", () => {
    const args = buildCliRunArgs({ ...runBase, disallowedTools: ZERO_TOOLS_DISALLOWED }, null);
    expect(valueAfter(args, "--system-prompt")).toBe("s");
    expect(args).not.toContain("--append-system-prompt");
  });

  it("cli-run: politika verilmeyen çağrı da `--system-prompt` alır", () => {
    const args = buildCliRunArgs(runBase as unknown as CliRunOpts, null);
    expect(valueAfter(args, "--system-prompt")).toBe("s");
    expect(args).not.toContain("--append-system-prompt");
  });

  it("cli-session: sıfır araç politikalı ilk tur → `--system-prompt`", () => {
    const args = buildCliSessionArgs({ ...sessionBase, disallowedTools: ZERO_TOOLS_DISALLOWED }, null);
    expect(valueAfter(args, "--system-prompt")).toBe("s");
    expect(args).not.toContain("--append-system-prompt");
  });

  it("REGRESYON: öteki politikalarda istem eskisi gibi `--append-system-prompt` ile, aynı yerde", () => {
    for (const policy of [
      READ_ONLY_DISALLOWED_TOOLS,
      PURE_REASONING_DISALLOWED_TOOLS,
      ["Bash", "Agent", "Task"],
      ["Write", "Edit", "NotebookEdit"],
      [],
    ]) {
      const run = buildCliRunArgs({ ...runBase, disallowedTools: policy }, null);
      // Eski argv'nin başı: -p <mesaj> --append-system-prompt <istem> --model <model>
      expect(run.slice(0, 6)).toEqual(["-p", "u", "--append-system-prompt", "s", "--model", "m"]);
      expect(run).not.toContain("--system-prompt");
      const ses = buildCliSessionArgs({ ...sessionBase, disallowedTools: policy }, null);
      expect(valueAfter(ses, "--append-system-prompt")).toBe("s");
      expect(ses).not.toContain("--system-prompt");
    }
  });

  it("ortam: sıfır araç politikası → talimat dosyaları ve otomatik hafıza kapalı", () => {
    for (const policy of [ZERO_TOOLS_DISALLOWED, undefined]) {
      expect(zeroToolLaunchEnv(policy)).toEqual({
        CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
        CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
      });
    }
  });

  it("REGRESYON: öteki politikalarda ek ortam değişkeni yok", () => {
    for (const policy of [READ_ONLY_DISALLOWED_TOOLS, PURE_REASONING_DISALLOWED_TOOLS, ["Bash", "Agent", "Task"], []]) {
      expect(zeroToolLaunchEnv(policy)).toEqual({});
    }
  });
});

// Prompt 187 (deneme 159): MyCL'in başlattığı her CLI ajanı kullanıcı düzeyi talimat dosyalarını yüklemez. Tek atış ve oturum
// üreticileri, sıfır araç politikası dahil, aynı ortak yerden (sandboxSettingsArgs) tek `--settings` değeri alır.
describe("kullanıcı düzeyi talimat dosyaları MyCL ajanlarına yüklenmez (prompt 187)", () => {
  const settingsOf = (args: string[]) => {
    expect(args.filter((a) => a === "--settings")).toHaveLength(1);
    return JSON.parse(args[args.indexOf("--settings") + 1] ?? "{}") as {
      claudeMdExcludes?: string[];
      permissions?: { deny?: string[] };
    };
  };
  const all = () => [
    buildCliRunArgs({ ...runBase, disallowedTools: ZERO_TOOLS_DISALLOWED }, null),
    buildCliRunArgs({ ...runBase, disallowedTools: READ_ONLY_DISALLOWED_TOOLS }, null),
    buildCliRunArgs({ ...runBase, disallowedTools: [] }, null),
    buildCliSessionArgs({ ...sessionBase, disallowedTools: ZERO_TOOLS_DISALLOWED }, null),
    buildCliSessionArgs({ ...sessionBase, disallowedTools: [] }, null),
  ];
  it("her politikada tek `--settings` iki deseni taşır ve izin ayarıyla birleşiktir", () => {
    expect(userInstructionExcludes(homedir())).toEqual([`${homedir()}/.claude/CLAUDE.md`, `${homedir()}/.claude/rules/**`]);
    for (const args of all()) {
      const st = settingsOf(args);
      expect(st.claudeMdExcludes).toEqual(userInstructionExcludes(homedir()));
      expect(st.permissions?.deny).toContain("Edit(//tmp/mycl-arac-politikasi/.mycl/**)");
    }
  });
  it("`--setting-sources` kullanılmaz: kullanıcı ayarları (izinler, ortam) ve projenin CLAUDE.md'si aynen yüklenir", () => {
    for (const args of all()) expect(args).not.toContain("--setting-sources");
  });
});
