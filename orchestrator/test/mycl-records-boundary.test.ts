// Prompt 218 (deneme 218): kural değişikliği isteğinde akış Faz 14'te kilitlendi. Bağımsız düşman testçisi, ajanların yazamadığı
// karar notunu (`.mycl/decisions/`) okuyan bir test bıraktı; Faz 14 onarımı, hata analizi ve Faz 8 düzeltmesi hep o dosyayı
// düzenlemeye çalıştı (yazım reddedildi, kayıt yine "code-edit" dedi).
// (a) talimatlar: spec, düşman testçisi, Faz 8 test yazarı ve hata analizi `.mycl/` kayıtlarına bağlı ölçüt, test ya da çözüm üretmez.
// (b) C: düşman testinin `.mycl/` okuyan yeni dosyası geçersiz test sayılıp kaldırılır; `docs/` okuyan sayılmaz.
// (c) D: reddedilen yazma `code-edit` (ya da başka yazma kanıtı) üretmez; ret ayrı ve görünür kayıttır.
// (d) B: akış sonundaki belge tazelemesi karar notunu aynı slug ve yeni kuralla yeniler.

import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

// Araç olayları akışa ve sohbete köprülenir; testte yan etki olmasın, sohbet iletisi okunabilsin.
vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitClaudeStream: vi.fn(),
  emitChatMessage: vi.fn(),
}));

import { ADVERSARIAL_SYSTEM } from "../src/adversarial-test.js";
import { DECISIONS_DIR_REL, parseAdrDecisions, writeAdrs } from "../src/adr.js";
import { CliCodegenBackend } from "../src/codegen/cli-backend.js";
import { buildErrorAnalysisPrompt } from "../src/error-analysis.js";
import { emitChatMessage } from "../src/ipc.js";
import { buildLivingDocsPrompt, parseLivingDocsBlock } from "../src/living-docs.js";
import { adversarialMyclReaders, adversarialScratchStep, readsMyclRecords } from "../src/phase-8.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const readText = (rel: string): string => readFileSync(new URL(rel, import.meta.url), "utf-8");

let root = "";
afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = "";
  vi.mocked(emitChatMessage).mockClear();
});
const freshRoot = (): string => (root = mkdtempSync(join(tmpdir(), "mycl-218-")));

describe("(a) talimatlar: ajanların yazamadığı MyCL kayıtlarına bağlı ölçüt, test ve çözüm yok", () => {
  it("bağımsız düşman testçisi `.mycl/` okuyan test yazmaz, böyle bir dosyanın kaldırılacağını bilir; projenin kendi dosyaları serbest", () => {
    const sys = oneLine(ADVERSARIAL_SYSTEM);
    expect(sys).toContain("## TEST THE PRODUCT, NOT MyCL's RECORDS");
    expect(sys).toContain(
      "Never read, assert on or depend on anything under `.mycl/` (MyCL's own records: decision notes, spec, audit).",
    );
    expect(sys).toContain("MyCL removes a new test file that reads `.mycl/`.");
    expect(sys).toContain("If an AC mentions a MyCL record, skip that part.");
    expect(sys).toContain("The project's own files outside `.mycl/` (its docs included) are fine to test.");
  });

  it("spec yazımı (Faz 4): `.mycl/` kaydını denetleyen kabul ölçütü yok; karar notu güncellemesi ölçüt olmaz", () => {
    const t = oneLine(readText("../../assets/templates/phase-04-spec.md"));
    expect(t).toContain(
      "No AC may check MyCL's own records under `.mycl/` (decision notes in `.mycl/decisions/`, spec, brief, features, audit)",
    );
    expect(t).toContain("MyCL refreshes its decision notes itself at the end of the flow, so such an AC can never pass.");
    expect(t).toContain("do NOT make the decision-note update an AC");
  });

  it("akış başındaki not (Faz 2): karar notunu MyCL akış sonunda kendisi günceller; `.mycl/` düzenlemesi istenmez", () => {
    const t = oneLine(readText("../../assets/templates/phase-02-precision.md"));
    expect(t).toContain(
      "tell the user that MyCL updates the decision note itself at the end of the flow (no agent can edit `.mycl/`)",
    );
    expect(t).toContain("never ask for, plan or require an edit to a file under `.mycl/` as part of this request.");
  });

  it("Faz 8 test yazarı: testler `.mycl/` altını okumaz", () => {
    const t = oneLine(readText("../../assets/templates/phase-08-tdd.md"));
    expect(t).toContain("Tests must not read, assert on or depend on anything under `.mycl/`");
  });

  it("E — hata analizi `.mycl/` düzenlemesi gerektiren çözümü seçmez", () => {
    const p = oneLine(buildErrorAnalysisPrompt({ phase: 14, message: "unit tests failed" } as never, true));
    expect(p).toContain("MyCL's own records under `.mycl/` (decision notes, spec, audit) are NOT writable by any agent");
    expect(p).toContain("NEVER pick a solution that edits a `.mycl/` file;");
    expect(p).toContain("that dependency is the defect (point it at the project's own files).");
  });
});

describe("(b) C — düşman testinin `.mycl/` okuyan yeni dosyası geçersiz test", () => {
  it("readsMyclRecords: kodda `.mycl/` altına giden yol sayılır; docs/, devs/, benzer adlar, yorum ve açıklama metni sayılmaz", () => {
    const readers = [
      'const note = readFileSync(path.join(root, ".mycl", "decisions", "ADR-0013-owner-phone.md"), "utf-8");',
      "expect(fs.readFileSync('.mycl/decisions/ADR-0013.md', 'utf8')).not.toMatch(/en az 7/i);",
      "const spec = await readFile(`${ROOT}/.mycl/spec.md`, 'utf8');",
      "with open(os.path.join(ROOT, '.mycl', 'decisions', 'ADR-0013.md')) as f:",
      'const p = "../.mycl/audit.log";',
      'const p = ".mycl/x.md"; // .mycl okunuyor',
      "// açıklama\nconst adr = readFileSync('.mycl/decisions/ADR-0013.md', 'utf8');",
    ];
    for (const t of readers) expect(readsMyclRecords(t), t).toBe(true);
    const others = [
      'const doc = readFileSync(path.join(root, "docs", "decisions.md"), "utf-8");',
      'const page = readFileSync("devs/pages/home/page-spec.md", "utf-8");',
      'import cfg from "./.myclrc.json";',
      'const x = require("./foo.mycl.js");',
      "// AC6 concerns MyCL's own record (.mycl/decisions) — not tested here",
      '// readFileSync(".mycl/decisions/ADR-0013.md") is not allowed',
      " * Reads '.mycl/spec.md' — forbidden, MyCL rewrites it",
      "# os.path.join(ROOT, '.mycl', 'decisions')",
      'it.skip("AC6 concerns .mycl/decisions", () => {});',
    ];
    for (const t of others) expect(readsMyclRecords(t), t).toBe(false);
  });

  it("adversarialMyclReaders: yalnız ajanın yazdığı, diskte duran ve `.mycl/` okuyan proje dosyaları; `.mycl/` altındaki yazma denemesi aday olmaz", async () => {
    const r = freshRoot();
    await mkdir(join(r, "tests", "integration"), { recursive: true });
    await mkdir(join(r, ".mycl", "decisions"), { recursive: true });
    await writeFile(join(r, "tests/integration/a.test.js"), 'const n = readFileSync(join(ROOT, ".mycl", "decisions", "ADR-0013.md"), "utf8");\n');
    await writeFile(join(r, "tests/integration/b.test.js"), 'const d = readFileSync(join(ROOT, "docs", "x.md"), "utf8");\n');
    await writeFile(join(r, ".mycl/decisions/ADR-0013.md"), "see .mycl/decisions\n");
    const written = [
      join(r, "tests/integration/a.test.js"),
      "tests/integration/b.test.js",
      join(r, ".mycl/decisions/ADR-0013.md"),
      join(r, "tests/integration/yok.test.js"),
    ];
    expect(await adversarialMyclReaders(r, written)).toEqual(["tests/integration/a.test.js"]);
  });

  it("yeni okuyucu kaldırılacaklar arasında; ajandan önce var olan okuyucu kaldırılmaz (karalama temizliğinin güvenlik kuralı)", () => {
    const before = ["src/app.js", "tests/old.test.js"];
    const after = ["src/app.js", "tests/old.test.js", "tests/new-reader.test.js", "tests/new-ok.test.js"];
    expect(adversarialScratchStep(before, after, ["tests/new-reader.test.js", "tests/old.test.js"])).toEqual({
      kind: "remove",
      files: ["tests/new-reader.test.js"],
    });
  });

  it("kablolama: okuyucular takım koşusundan ÖNCE aynı temizlik adımına girer; kaldırılan ve kalan ayrı kayıt ve ileti", () => {
    const p8 = codeText(readText("../src/phase-8.ts"));
    const call =
      "await this.removeAdversarialScratch( filesBefore, attemptedRemovals(adv.bashCommands ?? [], this.state.project_root), " +
      "await adversarialMyclReaders(this.state.project_root, adv.writtenFiles ?? []), );";
    expect(p8.split(call).length - 1).toBe(1);
    expect(p8.indexOf(call)).toBeLessThan(p8.indexOf("if (adv.ran) await this.checkSuiteAfterAdversarial(suiteCmd, adv, filesBefore);"));
    expect(p8).toContain(
      "const step = adversarialScratchStep(filesBefore, await listProjectFilesStrict(root), [...attempted, ...myclReaders]);",
    );
    expect(p8).toContain('await audit(readers.has(rel) ? "adversarial-invalid-test-removed" : "adversarial-scratch-removed", rel);');
    expect(p8).toContain('await audit("adversarial-invalid-test-kept", kept.join(", "));');
    // Okuyucu yoksa adım bugünküyle aynı: erken dönüş iki liste de boşken.
    expect(p8).toContain("if (attempted.length === 0 && myclReaders.length === 0) return;");
  });
});

describe("(c) D — reddedilen yazma yazma kanıtı üretmez; ret ayrı ve görünür kayıt", () => {
  type Ctx = { tool_use: { name: string; input: Record<string, unknown> }; result: { is_error: boolean } };
  type Handle = {
    handleEvent(ev: Record<string, unknown>, onResult: () => void): void;
    evidenceFlushPromise: Promise<void> | null;
    overlayActive: boolean;
  };
  const make = (projectRoot: string, observer: (ctx: Ctx) => Promise<void>) =>
    new CliCodegenBackend({
      tag: "gate-autofix",
      state: { project_root: projectRoot, current_phase: 14 },
      observer,
    } as unknown as ConstructorParameters<typeof CliCodegenBackend>[0]) as unknown as Handle;
  const toolUse = (id: string, name: string, input: Record<string, unknown>) => ({
    type: "assistant",
    message: { content: [{ type: "tool_use", id, name, input }] },
  });
  const toolResult = (id: string, isError: boolean, content: string) => ({
    type: "user",
    message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error: isError }] },
  });
  const resultEv = (denials: unknown[]) => ({ type: "result", subtype: "success", is_error: false, num_turns: 3, permission_denials: denials });
  const recorder = () => {
    const calls: Array<{ name: string; path: string; isError: boolean }> = [];
    const observer = async (ctx: Ctx): Promise<void> => {
      calls.push({ name: ctx.tool_use.name, path: String(ctx.tool_use.input.file_path ?? ctx.tool_use.input.command ?? ""), isError: ctx.result.is_error });
    };
    return { calls, observer };
  };

  it("overlay kapalı: reddedilen Edit gözlemciye tool_use anında DEĞİL, araç sonucuyla is_error:true olarak gider", async () => {
    const { calls, observer } = recorder();
    const b = make(freshRoot(), observer);
    b.handleEvent(toolUse("e1", "Edit", { file_path: "/p/.mycl/decisions/ADR-0013.md", old_string: "7", new_string: "10" }), () => {});
    expect(calls).toEqual([]);
    b.handleEvent(toolResult("e1", true, "Permission to edit /p/.mycl/decisions/ADR-0013.md has been denied."), () => {});
    await b.evidenceFlushPromise;
    expect(calls).toEqual([{ name: "Edit", path: "/p/.mycl/decisions/ADR-0013.md", isError: true }]);
  });

  it("overlay kapalı: uygulanan Edit bir kez is_error:false ile gider; yazma dışı araç bugünkü gibi tool_use anında", async () => {
    const { calls, observer } = recorder();
    const b = make(freshRoot(), observer);
    b.handleEvent(toolUse("e2", "Edit", { file_path: "/p/src/app.js", old_string: "a", new_string: "b" }), () => {});
    b.handleEvent(toolUse("x1", "Bash", { command: "npm test" }), () => {});
    expect(calls).toEqual([{ name: "Bash", path: "npm test", isError: false }]);
    b.handleEvent(toolResult("e2", false, "The file /p/src/app.js has been updated."), () => {});
    b.handleEvent(resultEv([]), () => {});
    await b.evidenceFlushPromise;
    expect(calls).toEqual([
      { name: "Bash", path: "npm test", isError: false },
      { name: "Edit", path: "/p/src/app.js", isError: false },
    ]);
  });

  it("code-edit yazan iki gözlemci is_error'da kanıt yazmaz (Faz 8 ve Faz içi onarım)", () => {
    expect(oneLine(readText("../src/gate-autofix.ts"))).toContain(
      'observer: async (ctx) => { if (ctx.result.is_error) return; if (ctx.tool_use.name !== "Edit" && ctx.tool_use.name !== "MultiEdit") return;',
    );
    expect(oneLine(readText("../src/phase-8.ts"))).toContain(
      '} else if (name === "Edit" || name === "MultiEdit") { if (!is_error) { const path = String(input.file_path ?? input.path ?? ""); this.checkConsentViolation(path, audits); audits.push({ event: "code-edit", detail: path });',
    );
  });

  it("overlay kapalı: sonuçtaki yazma reddi tool-permission-denied + hedef yol olarak yazılır, overlay'e mal edilmez, sohbette görünür; kanıt yok", async () => {
    const r = freshRoot();
    const { calls, observer } = recorder();
    const b = make(r, observer);
    const target = join(r, ".mycl/decisions/ADR-0013-owner-phone-optional-field.md");
    b.handleEvent(toolUse("e3", "Edit", { file_path: target, old_string: "7", new_string: "10" }), () => {});
    b.handleEvent(resultEv([{ tool_name: "Edit", tool_use_id: "e3", tool_input: { file_path: target } }]), () => {});
    await b.evidenceFlushPromise;
    const audit = await readFile(join(r, ".mycl", "audit.log"), "utf-8");
    expect(audit).toContain('"event":"tool-permission-denied"');
    expect(audit).toContain("ADR-0013-owner-phone-optional-field.md");
    expect(audit).not.toContain("overlay_gate_triggered");
    expect(calls).toEqual([]);
    const chat = vi.mocked(emitChatMessage).mock.calls.map(([, m]) => String(m));
    expect(chat.some((m) => m.includes("yazma girişimi reddedildi, dosya değişmedi (ajanlara kapalı yol)"))).toBe(true);
    expect(chat.some((m) => m.includes("İterasyon gate'i"))).toBe(false);
  });

  it("overlay açık: kanıt bugünkü gibi sonuç olayına kadar bekler, ret overlay_gate_triggered; hata veren yazma is_error:true ile gider", async () => {
    const r = freshRoot();
    const { calls, observer } = recorder();
    const b = make(r, observer);
    b.overlayActive = true;
    b.handleEvent(toolUse("w1", "Write", { file_path: "/p/src/ok.js", content: "x" }), () => {});
    b.handleEvent(toolUse("w2", "Write", { file_path: "/p/config.ts", content: "y" }), () => {});
    b.handleEvent(toolUse("w3", "Edit", { file_path: "/p/src/bad.js", old_string: "yok", new_string: "z" }), () => {});
    b.handleEvent(toolResult("w1", false, "File created successfully"), () => {});
    b.handleEvent(toolResult("w3", true, "String to replace not found in file."), () => {});
    expect(calls).toEqual([]);
    b.handleEvent(resultEv([{ tool_name: "Write", tool_use_id: "w2", tool_input: { file_path: "/p/config.ts" } }]), () => {});
    await b.evidenceFlushPromise;
    expect(calls).toEqual([
      { name: "Write", path: "/p/src/ok.js", isError: false },
      { name: "Edit", path: "/p/src/bad.js", isError: true },
    ]);
    expect(await readFile(join(r, ".mycl", "audit.log"), "utf-8")).toContain('"event":"overlay_gate_triggered"');
  });
});

describe("(d) B — akış sonundaki belge tazelemesi karar notunu yeni kuralla yeniler", () => {
  it("talimat: değişen karar aynı slug, accepted ve yalnız geçerli kural; eski 'superseded + not' kalıbı yok", () => {
    const p = oneLine(
      buildLivingDocsPrompt({
        tmpl: "{{ADR_INSTRUCTION}}",
        intentSummary: "",
        existingFeatures: "",
        existingUserGuide: "",
        existingDecisions: "",
        includeUserGuide: false,
      }),
    );
    expect(p).toContain(
      "If THIS iteration changed a recorded decision (e.g. a rule, limit or format), re-emit it with the SAME slug and status accepted, rewritten to the CURRENT code: its decision states ONLY the current rule;",
    );
    expect(p).toContain("Use status superseded only for a decision that is no longer in force at all.");
    expect(p).not.toContain("status:superseded + a note");
  });

  it("aynı slug yeni kuralla gelince dosya yenilenir: numara korunur, tarih bugüne gelir, karar metninde eski kural kalmaz", async () => {
    const r = freshRoot();
    const slug = "owner-phone-optional-field";
    const old = parseAdrDecisions([
      {
        slug,
        title: "Owner phone: optional field",
        status: "accepted",
        context: "Clinic staff need a way to contact the owner.",
        options: "1) free text 2) 7-15 digits (chosen)",
        decision: "Phone is validated as 7-15 digits when non-empty.",
        consequences: "Low friction.",
      },
    ]);
    await writeAdrs(r, old, "2026-12-09");
    const block = JSON.stringify({
      kind: "docs",
      features_md: "# Features\n",
      adr_decisions: [
        {
          slug,
          title: "Owner phone: optional field, at least 10 digits",
          status: "accepted",
          context: "Previously: 7-15 digits. Short numbers were not reachable.",
          options: "1) keep 7-15 digits 2) at least 10 digits (chosen)",
          decision: "Phone is validated as at least 10 digits when non-empty; shorter numbers are rejected.",
          consequences: "Short local numbers are no longer accepted.",
        },
      ],
    });
    const parsed = parseLivingDocsBlock(block);
    expect(parsed).not.toBeNull();
    expect((await writeAdrs(r, parsed!.adr_decisions, "2026-12-10")).written).toBe(1);
    const files = readdirSync(join(r, DECISIONS_DIR_REL));
    expect(files).toEqual([`ADR-0001-${slug}.md`]);
    const text = readFileSync(join(r, DECISIONS_DIR_REL, files[0]!), "utf-8");
    const decision = text.split("## Decision\n")[1]!.split("\n## ")[0]!;
    expect(decision).toContain("at least 10 digits");
    expect(decision).not.toContain("7-15");
    expect(text).toContain("- Number: 1\n");
    expect(text).toContain("- Status: accepted\n");
    expect(text).toContain("- Date: 2026-12-10\n");
  });
});
