// Prompt 220 (deneme 228): kod yazan ajan dosyaları kabukla yazdı (heredoc, `sed -i`, betik; Bash 22, Write 0). MyCL'in yazma
// kayıtları ajanın Write/Edit çağrılarından okunduğu için biten iş "hiçbir dosya değişmedi" sayılıp baştan koştu.
// (C) kaynağında önlem: dosya yazan ajanların talimatında "proje dosyasını dosya araçlarıyla yaz" kuralı (tek kaynak).
// (E) deneme aracının hükmü ürünle aynı pencereden: yalnız süren istek.

import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: vi.fn(),
}));

import { FILE_TOOLS_RULE, mainAgentLanguageRule, OVER_ENGINEERING_CONTROL_RULE } from "../src/agent-language.js";
import { createCodegenBackend } from "../src/codegen/backend.js";
import { ADVERSARIAL_SYSTEM, adversarialSystemPrompt } from "../src/adversarial-test.js";
import type { CodegenRunOpts } from "../src/base/codegen-controller.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const src = (rel: string) => oneLine(codeText(readFileSync(new URL(rel, import.meta.url), "utf-8")));

/** API kipinde (anahtar var, ana rol "api") fabrika SDK denetleyicisini kurar; birleşmiş sistem talimatı ondan okunur. */
function systemPromptOf(tag: string, allowed?: string[], overEng = false): string {
  const opts = {
    tag,
    phaseId: 8,
    state: { project_root: "/tmp/mycl-220" },
    config: {
      agent_backends: { main: "api" },
      api_keys: { translator: "k", main: "k" },
      features: { over_engineering_control: overEng },
    },
    systemPrompt: "BASE",
    modelId: "m",
    apiKey: "k",
    initialUserMessage: "u",
    tools: [],
    toolContext: {},
    ...(allowed ? { allowed_tool_names: allowed } : {}),
  } as unknown as CodegenRunOpts;
  const b = createCodegenBackend(opts) as unknown as { opts?: { systemPrompt: string } };
  expect(b.opts, `${tag}: SDK denetleyicisi bekleniyordu`).toBeDefined();
  return b.opts!.systemPrompt;
}

describe("FILE_TOOLS_RULE — dosya yazan ajan proje dosyasını dosya araçlarıyla yazar (C)", () => {
  it("kural metni: Write ve Edit zorunlu; yönlendirme, heredoc, yerinde düzenleme ve yazan betik yasak; kabuk komut için serbest", () => {
    const r = oneLine(FILE_TOOLS_RULE);
    expect(r).toContain("## FILE WRITES — use the file tools, never the shell");
    expect(r).toContain("ONLY with the file tools: Write for a new file, Edit for a change.");
    expect(r).toContain("no `>` or `>>` redirection, no heredoc (`cat > file <<EOF`), no `tee`");
    expect(r).toContain("no in-place edit (`sed -i` and the like)");
    expect(r).toContain("no inline script that writes a project file (an interpreter fed a heredoc or inline code");
    expect(r).toContain("The shell is for RUNNING commands: tests, builds, dependency installs, linters and formatters, code generators");
    expect(r).toContain("A file written from the shell is invisible to those checks.");
  });

  it("kural 1: stack bağımsız — paket yöneticisi, test aracı ya da çatı adı sabitlenmez", () => {
    for (const w of ["npm", "pnpm", "yarn", "pip ", "python", "pytest", "vitest", "jest", "node ", "ruby", "cargo", "django", "next.js", "vite"]) {
      expect(FILE_TOOLS_RULE.toLowerCase(), w).not.toContain(w);
    }
  });

  it("kod yazan ajanların ortak girişi kuralı ekler (Faz 5, Faz 8, kapı onarımı, gerçek uygulama düzeltmesi, paralel modül)", () => {
    const lang = mainAgentLanguageRule(false);
    const writer = ["Read", "Edit", "Write", "Bash", "Glob", "Grep"];
    for (const [tag, allowed] of [
      ["phase-5", writer],
      ["phase-8", [...writer, "AskUserQuestion"]],
      ["gate-autofix", ["Read", "Edit", "Grep", "Glob"]],
      ["verify-feature", ["Read", "Grep", "Glob", "Write", "Edit", "Bash"]],
      ["parallel-module", writer],
    ] as const) {
      expect(systemPromptOf(tag, [...allowed]), tag).toBe(`BASE${lang}${FILE_TOOLS_RULE}`);
    }
    // araç listesi verilmeyen çağrı da (bütün araçlar) kuralı alır
    expect(systemPromptOf("phase-8")).toBe(`BASE${lang}${FILE_TOOLS_RULE}`);
    // aşırı mühendislik denetimi açıkken sıra: dil, denetim, dosya kuralı
    expect(systemPromptOf("phase-8", writer, true)).toBe(`BASE${lang}${OVER_ENGINEERING_CONTROL_RULE}${FILE_TOOLS_RULE}`);
  });

  it("kural 14: yazma aracı olmayan araştırma ajanı (Faz 0 kök neden) kuralı almaz — talimatı bugünküyle aynı", () => {
    const p0 = systemPromptOf("phase-0-d1", ["Read", "Grep", "Glob", "Bash", "report_root_cause"]);
    expect(p0).toBe(`BASE${mainAgentLanguageRule(false)}`);
    expect(p0).not.toContain("## FILE WRITES");
  });

  it("düşman testi yazarı da aynı kuralı alır (yazdığı test dosyaları Write/Edit çağrılarından izlenir)", () => {
    expect(ADVERSARIAL_SYSTEM).toContain(FILE_TOOLS_RULE);
    expect(adversarialSystemPrompt(true)).toContain(FILE_TOOLS_RULE);
    expect(adversarialSystemPrompt(false)).toBe(ADVERSARIAL_SYSTEM);
  });
});

describe("harness.mjs — son hüküm yalnız süren istekten (E)", () => {
  it("hüküm ve doğrulama boşlukları `eventsSince(…, iteration_started_at)` ile süzülmüş olaylardan; bütün kayıttan hesap kalmadı", () => {
    const h = src("../harness.mjs");
    expect(h).toContain('import { computeVerdict, eventsSince, featureVerificationGaps } from "./dist/harness-verdict.js";');
    expect(h).toContain("iterationStartedAt = Number(st.iteration_started_at ?? 0) || 0;");
    expect(h).toContain("const iterEvents = eventsSince(events, iterationStartedAt);");
    expect(h).toContain(
      "const local = computeVerdict(iterEvents, { verificationGaps: featureVerificationGaps(iterEvents, v16), projectType });",
    );
    expect(h).not.toContain("computeVerdict(events,");
    expect(h).not.toContain("featureVerificationGaps(events,");
    // başlangıç okunamazsa sessiz değil (kural 4)
    expect(h).toContain("istek başlangıcı (iteration_started_at) yok — hüküm bütün kayıttan hesaplandı");
  });
});
