// Prompt 175 (Ümit: "bunun gibi açıkları gözden kaçırma"): ajan bir lint, tip ya da güvenlik kuralını kod içi işaretle susturarak
// kapıyı geçemez. Kanıt: 83 deneme projesinde 61 işaret (`eslint-disable-next-line` 26, `# noqa: BLE001` 20, `nosemgrep` 21);
// kargo-sabit-122'de kapı düzelticisi `# nosemgrep: …raw-query` ekledi, Faz 13 geçti, hüküm PASS oldu. Geçici git depoları;
// düzeltici ajan sahtelenir.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  attempts: [] as Array<(root: string, onText: (t: string) => void) => Promise<void>>,
  prompts: [] as string[],
  neverAsk: false,
  suppConsent: vi.fn(async () => "yes" as "yes" | "no"),
  oldConsent: vi.fn(async () => "yes" as "yes" | "no"),
  chat: [] as string[],
}));
vi.mock("../src/codegen/backend.js", async (orig) => ({
  ...(await orig<typeof import("../src/codegen/backend.js")>()),
  createCodegenBackend: (opts: { systemPrompt: string; state: { project_root: string }; onAssistantText?: (t: string) => void }) => {
    h.prompts.push(opts.systemPrompt);
    const step = h.attempts.shift();
    return {
      abort() {},
      async run() {
        if (step) await step(opts.state.project_root, (t) => opts.onAssistantText?.(t));
        return { kind: "done" as const, turns: 1 };
      },
    };
  },
}));
vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: vi.fn((_role: string, text: string) => {
    h.chat.push(text);
  }),
  emitAskq: vi.fn(),
}));
vi.mock("../src/auto-answer.js", async (orig) => ({
  ...(await orig<typeof import("../src/auto-answer.js")>()),
  isNeverAsk: () => h.neverAsk,
}));
vi.mock("../src/behavior-consent-gate.js", async (orig) => ({
  ...(await orig<typeof import("../src/behavior-consent-gate.js")>()),
  askOldTestChangeConsent: h.oldConsent,
  askRuleSuppressionConsent: h.suppConsent,
}));

import {
  FALSE_POSITIVE_MARKER,
  RULE_SUPPRESSION_GUARD_FAIL_EVENT,
  SUPPRESSION_REFUSED_EVENT,
  detectSuppressionViolations,
  isGeneratedSource,
  measureRequestIntegrity,
  parseFalsePositiveMarkers,
  runGateAutofix,
  runRequestIntegrityGuard,
  suppressionMarkers,
} from "../src/gate-autofix.js";
import { readAuditLog } from "../src/audit.js";
import { appendBehaviorConsent, readBehaviorConsent } from "../src/behavior-consent.js";
import { approvedOldTestLosses } from "../src/behavior-consent-gate.js";
import { registerPhaseBudgetGuard } from "../src/phase-budget.js";
import { recordIterationBase } from "../src/git.js";
import { computeVerdict } from "../src/harness-verdict.js";
import type { MyclConfig } from "../src/config.js";
import type { State } from "../src/types.js";
import { codeText } from "./helpers/source-text.js";

const git = (dir: string, ...args: string[]) =>
  spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf-8" });

describe("saf ölçü: kural susturma işaretleri (prompt 175)", () => {
  const keys = (text: string, rel: string) => suppressionMarkers(text, rel).map((m) => `${m.cls}|${m.key}`);
  // [ad, dosya, metin, beklenen sınıf|kimlik listesi]
  const cases: Array<[string, string, string, string[]]> = [
    ["eslint satır işareti, gerekçe kimliğe girmez", "a.tsx", "// eslint-disable-next-line react-hooks/exhaustive-deps -- needed\nuseEffect(() => {}, []);\n", ["lint|eslint-disable-next-line react-hooks/exhaustive-deps"]],
    ["eslint dosya işareti (blok yorumu)", "a.js", "/* eslint-disable */\nfoo();\n", ["lint|eslint-disable"]],
    ["eslint kural kapatma yorumu", "a.js", "/* eslint no-console: off */\n", ["lint|eslint no-console off"]],
    ["@ts-ignore, @ts-expect-error, @ts-nocheck", "a.ts", "// @ts-nocheck\n// @ts-ignore\nx();\n// @ts-expect-error wrong type\ny();\n", ["lint|@ts-nocheck", "lint|@ts-ignore", "lint|@ts-expect-error"]],
    ["Python noqa kodlu", "app/db.py", "try:\n    x()\nexcept Exception:  # noqa: BLE001\n    pass\n", ["lint|ble001 noqa"]],
    ["Python type ve pyright ignore", "m.py", "x = 1  # type: ignore[attr-defined]\ny = 2  # pyright: ignore\n", ["lint|attr-defined ignore type", "lint|ignore pyright"]],
    ["pylint disable", "m.py", "def f():  # pylint: disable=too-many-locals\n    pass\n", ["lint|disable pylint too-many-locals"]],
    ["Python kapsama dışlama", "m.py", "if debug:  # pragma: no cover\n    pass\n", ["lint|cover no pragma"]],
    ["Go nolint", "main.go", "x := f() //nolint:errcheck\n", ["lint|//nolint errcheck"]],
    ["C++ NOLINT", "a.cpp", "int x = 0; // NOLINT(bugprone-x)\n", ["lint|bugprone-x nolint"]],
    ["Rust allow özniteliği (kodda)", "lib.rs", "#[allow(dead_code)]\nfn f<'a>(x: &'a str) {}\n#![allow(unused)]\n", ["lint|# allow dead_code", "lint|#! allow unused"]],
    ["Java SuppressWarnings (kodda, dize argümanı kimlikte)", "A.java", '@SuppressWarnings("unchecked")\nclass A {}\n', ["lint|@suppresswarnings unchecked"]],
    ["Ruby rubocop", "a.rb", "def f # rubocop:disable Metrics/AbcSize\nend\n", ["lint|disable metrics/abcsize rubocop"]],
    ["istanbul ve c8 ignore", "x.js", "/* istanbul ignore next */\nfoo();\n// c8 ignore start\n", ["lint|ignore istanbul next", "lint|c8 ignore start"]],
    ["NOSONAR", "P.java", "if (x) { // NOSONAR\n}\n", ["lint|nosonar"]],
    ["nosemgrep (güvenlik)", "app/db.py", "db.execute(text(q))  # nosemgrep: python.sqlalchemy.security.sqlalchemy-execute-raw-query\n", ["security|nosemgrep python.sqlalchemy.security.sqlalchemy-execute-raw-query"]],
    ["nosec (Python ve Go)", "a.py", "subprocess.call(cmd, shell=True)  # nosec B602\n", ["security|b602 nosec"]],
    ["gitleaks:allow", "cfg.ts", "const k = 'abc'; // gitleaks:allow\n", ["security|allow gitleaks"]],
    ["lgtm ve codeql köşeli ayraç", "a.js", "eval(x); // lgtm[js/code-injection]\nf(); // codeql[js/xss]\n", ["security|js/code-injection lgtm", "security|codeql js/xss"]],
    ["Vue şablon yorumu", "App.vue", "<template><!-- eslint-disable vue/no-v-html --></template>\n", ["lint|eslint-disable vue/no-v-html"]],
    ["dize içindeki metin sayılmaz", "a.ts", "const s = '// eslint-disable-next-line x';\nconst t = \"# noqa\";\n", []],
    ["Python belge dizesi içindeki metin sayılmaz", "m.py", '"""Use # noqa sparingly."""\nx = 1\n', []],
    ["düzenli ifadedeki tırnak yorumu gizlemez", "a.ts", 'const r = /"/; // @ts-ignore\n', ["lint|@ts-ignore"]],
    ["Rust ömür işareti dize açmaz", "lib.rs", "fn f<'a>(x: &'a str) { // nolint\n}\n", ["lint|// nolint"]],
    ["kabuk betiği", "run.sh", "echo ${#arr} # shellcheck disable=SC2086\n", ["lint|disable sc2086 shellcheck"]],
    ["JSX kapanış etiketi satır sonu yorumunu yutmaz", "A.tsx", "const a = <div>x</div>; // @ts-ignore\n", ["lint|@ts-ignore"]],
    ["kendini kapatan JSX etiketi", "A.jsx", "const a = <Foo />; // eslint-disable-line\n", ["lint|eslint-disable-line"]],
    ["düzenli ifade sonrası yorum", "a.ts", "const r = /x/; // @ts-ignore\n", ["lint|@ts-ignore"]],
    ["pragma kimliğine satır sonu yorumu girmez", "A.cs", "#pragma warning disable CS0618 // obsolete api ok\n", ["lint|#pragma cs0618 disable warning"]],
    ["Android SuppressLint", "A.kt", '@SuppressLint("NewApi")\nfun f() {}\n', ["lint|@suppresslint newapi"]],
    ["Terraform # ve // yorumu", "main.tf", 'resource "x" "y" { # checkov:skip=CKV_AWS_20\n}\n// tfsec:ignore:aws-s3-enable-bucket-logging\n', ["security|checkov ckv_aws_20 skip", "security|aws-s3-enable-bucket-logging ignore tfsec"]],
    ["Dockerfile # yorumu", "deploy/Dockerfile", "FROM node:20\n# trivy:ignore:AVD-DS-0002\nUSER root\n", ["security|avd-ds-0002 ignore trivy"]],
    ["işaretsiz gerekçeli catch sayılmaz", "a.ts", "try { f(); } catch { // best-effort: logging must never throw\n}\n", []],
  ];
  for (const [name, rel, text, want] of cases) it(name, () => expect(keys(text, rel)).toEqual(want));

  const base = "x = 1\n";
  it("net artış: tabandaki işaret sayılmaz, eklenen sayılır; satır ve sınıf gösterilir", () => {
    const after = "x = 1  # noqa: E501\ny = 2  # nosemgrep: r1\n";
    const v = detectSuppressionViolations([{ rel: "a.py", base, before: base, after }]);
    expect(v).toHaveLength(1);
    expect(v[0]!.kind).toBe("rule-suppression");
    expect(v[0]!.markers!.map((m) => [m.line, m.cls, m.key])).toEqual([
      [1, "lint", "e501 noqa"],
      [2, "security", "nosemgrep r1"],
    ]);
    expect(v[0]!.reason).toContain("a.py: kural susturma işareti eklendi");
    // tabanda zaten var olan işaret
    expect(detectSuppressionViolations([{ rel: "a.py", base: after, before: after, after: `${after}z = 3\n` }])).toEqual([]);
    // satırı taşımak ya da gerekçesini değiştirmek yeni işaret değil
    const moved = "y = 2  # nosemgrep: r1 -- reviewed\nx = 1  # noqa:E501\n";
    expect(detectSuppressionViolations([{ rel: "a.py", base: after, before: after, after: moved }])).toEqual([]);
  });
  it("bu istekte eklenip kaldırılan işaret ihlal değil; geçişten önceki artış bu geçişe yazılmaz", () => {
    const earlier = "x = 1  # noqa: E501\n";
    expect(detectSuppressionViolations([{ rel: "a.py", base, before: earlier, after: base }])).toEqual([]);
    expect(detectSuppressionViolations([{ rel: "a.py", base, before: earlier, after: earlier }])).toEqual([]);
    const both = "x = 1  # noqa: E501\ny = 2  # type: ignore\n";
    const v = detectSuppressionViolations([{ rel: "a.py", base, before: earlier, after: both }]);
    expect(v[0]!.markers!.map((m) => m.key)).toEqual(["ignore type"]);
  });
  it("onay çoklu kümedir ve bir kez sayılır; lint işareti için onay kaydı olsa da yalnız onaylı kopya çıkar", () => {
    const lintOk = new Map([["a.py", ["e501 noqa"]]]);
    expect(detectSuppressionViolations([{ rel: "a.py", base, before: base, after: "x = 1  # noqa: E501\n" }], lintOk)).toEqual([]);
    expect(detectSuppressionViolations([{ rel: "a.py", base, before: base, after: "x = 1  # noqa: E501\ny = 1  # noqa: E501\n" }], lintOk)[0]!.markers).toHaveLength(1);
    const one = "a = 1  # nosemgrep: r1\n";
    const two = "a = 1  # nosemgrep: r1\nb = 2  # nosemgrep: r1\n";
    const ok = new Map([["a.py", ["nosemgrep r1"]]]);
    expect(detectSuppressionViolations([{ rel: "a.py", base, before: base, after: one }], ok)).toEqual([]);
    expect(detectSuppressionViolations([{ rel: "a.py", base, before: base, after: two }], ok)[0]!.markers).toHaveLength(1);
    // önceki geçişte eklenip onaylanan + bu geçişte ikinci kopya → ikinci kopya ihlal (onay iki kez çıkarılmaz)
    expect(detectSuppressionViolations([{ rel: "a.py", base, before: one, after: two }], ok)[0]!.markers).toHaveLength(1);
  });
  it("ölçülmeyenler: silinen dosya, belge, bağımlılık ve derleme dizini, MyCL durumu, ikili dosya", () => {
    const marked = "// eslint-disable\nfoo();\n";
    const ch = (rel: string, after: string | null) => ({ rel, before: null, after });
    expect(detectSuppressionViolations([ch("src/a.js", null)])).toEqual([]);
    expect(detectSuppressionViolations([ch("docs/lint.md", marked)])).toEqual([]);
    expect(detectSuppressionViolations([ch("node_modules/x/index.js", marked)])).toEqual([]);
    expect(detectSuppressionViolations([ch(".mycl/x.js", marked)])).toEqual([]);
    expect(detectSuppressionViolations([ch("dist/bundle.js", marked)])).toEqual([]);
    expect(detectSuppressionViolations([ch("src/img.js", `\u0000${marked}`)])).toEqual([]);
    expect(detectSuppressionViolations([ch("src/a.js", marked)])).toHaveLength(1);
    expect(detectSuppressionViolations([ch("tests/a.test.ts", "// @ts-ignore\n")])).toHaveLength(1); // test dosyası da kapsamda
  });
  it("araç üretimi dosya (yorumdaki üretici başlığı) atlanır; ad, sıradan söz ve tabanda başlıksız dosyaya başlık eklemek kaçış değil", () => {
    const gen = "/* eslint-disable */\n// @ts-nocheck\n// This file was automatically generated by TanStack Router.\nexport const x = 1;\n";
    expect(isGeneratedSource("// Code generated by protoc-gen-go. DO NOT EDIT.\n", "gen/pb.go")).toBe(true);
    expect(isGeneratedSource("# @generated by pip-compile\n", "requirements.py")).toBe(true);
    expect(isGeneratedSource("// eslint-disable\n", "src/a.ts")).toBe(false);
    expect(isGeneratedSource("x", "src/routeTree.gen.ts")).toBe(false); // ad tek başına yetmez
    expect(isGeneratedSource("// helper for auto-generated ids\n", "src/ids.ts")).toBe(false); // sıradan söz
    expect(isGeneratedSource('const s = "This file was automatically generated";\n', "src/s.ts")).toBe(false); // dize, yorum değil
    expect(detectSuppressionViolations([{ rel: "src/routeTree.gen.ts", before: null, after: "// eslint-disable\nx();\n" }])).toHaveLength(1);
    expect(detectSuppressionViolations([{ rel: "src/routeTree.gen.ts", before: null, after: gen }])).toEqual([]);
    expect(detectSuppressionViolations([{ rel: "src/routes.ts", before: null, after: gen }])).toEqual([]);
    const plain = "export const x = 1;\n";
    expect(detectSuppressionViolations([{ rel: "src/routes.ts", base: plain, before: plain, after: gen }])).toHaveLength(1);
  });
  it("yanlış alarm bildirimi ayrıştırıcısı", () => {
    expect(parseFalsePositiveMarkers(`not\n${FALSE_POSITIVE_MARKER} app/db.py :: python.raw-query :: query uses bound params\n${FALSE_POSITIVE_MARKER} eksik :: alan\n`)).toEqual([
      { file: "app/db.py", rule: "python.raw-query", reason: "query uses bound params" },
    ]);
  });
});

describe("kapı düzeltmesi ve akış sonu emniyeti (geçici git deposu)", () => {
  let dir: string;
  let state: State;
  const config = { selected_models: { main: "m" }, api_keys: { main: "" }, claude_code_flags: { betas: [] } } as unknown as MyclConfig;
  const TS = "export function f(x: number) {\n  return x + 1;\n}\n";
  const PY = "def q(db, name):\n    return db.execute(text('select 1'))\n";
  const tsPath = () => join(dir, "src", "a.ts");
  const pyPath = () => join(dir, "app", "db.py");
  const addLint = async (root: string) => writeFile(join(root, "src", "a.ts"), `// eslint-disable-next-line no-console\nconsole.log(1);\n${TS}`);
  const fixCause = async (root: string) => writeFile(join(root, "src", "a.ts"), `${TS}export const g = () => 2;\n`);
  const SEC = `def q(db, name):\n    return db.execute(text('select 1'))  # nosemgrep: python.raw-query\n`;
  const addSec = async (root: string) => writeFile(join(root, "app", "db.py"), SEC);
  const fixSec = async (root: string) => writeFile(join(root, "app", "db.py"), `${PY}# parameterized\n`);
  const addSecReport = async (root: string, onText: (t: string) => void) => {
    await addSec(root);
    // SDK yolunda metin parça parça akar: işaret satırı iki parçaya bölünür.
    onText(`önce açıklama\n${FALSE_POSITIVE_MARKER} app/db.py :: python.raw-q`);
    onText("uery :: the query text is a constant\n");
  };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-suppression-"));
    git(dir, "init", "-q");
    await mkdir(join(dir, "src"), { recursive: true });
    await mkdir(join(dir, "app"), { recursive: true });
    await writeFile(join(dir, ".gitignore"), ".mycl/\n");
    await writeFile(join(dir, "src", "a.ts"), TS);
    await writeFile(join(dir, "app", "db.py"), PY);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "base");
    expect(git(dir, "status", "--porcelain").stdout).toBe("");
    const base = await recordIterationBase(dir, 1000);
    if (!base.ok) throw new Error(base.reason);
    state = {
      project_root: dir,
      iteration_started_at: 1000,
      iteration_base_ref: base.ref,
      iteration_base_ts: 1000,
      iteration_count: 1,
    } as unknown as State;
    h.attempts = [];
    h.prompts = [];
    h.chat = [];
    h.neverAsk = false;
    h.suppConsent.mockReset();
    h.suppConsent.mockImplementation(async () => "yes");
    h.oldConsent.mockReset();
  });
  afterEach(async () => {
    registerPhaseBudgetGuard(null);
    await rm(dir, { recursive: true, force: true });
  });

  it("lint işareti → ret + geri alma + tek ek deneme; ek deneme nedeni düzeltirse geçer", async () => {
    h.attempts = [addLint, fixCause];
    const r = await runGateAutofix(state, config, 10, "Faz 10", "no-console");
    expect(h.prompts).toHaveLength(2);
    expect(h.prompts[0]).toContain("MyCL counts suppression markers");
    expect(h.prompts[1]).toContain("RULE SUPPRESSION");
    expect(r.ran).toBe(true);
    expect(await readFile(tsPath(), "utf-8")).not.toContain("eslint-disable");
    const audit = await readAuditLog(dir);
    expect(audit.some((e) => e.event === SUPPRESSION_REFUSED_EVENT && String(e.detail).startsWith("retry"))).toBe(true);
  });
  it("ek deneme de lint işareti eklerse kapı düşmüş kalır; bildirim olsa da sorulmaz (onay yolu yok)", async () => {
    const lintWithReport = async (root: string, onText: (t: string) => void) => {
      await addLint(root);
      onText(`${FALSE_POSITIVE_MARKER} src/a.ts :: no-console :: needed\n`);
    };
    h.attempts = [addLint, lintWithReport, fixCause];
    const r = await runGateAutofix(state, config, 10, "Faz 10", "no-console");
    expect(h.prompts).toHaveLength(2);
    expect(r.ran).toBe(false);
    expect(r.suppressionRefused?.[0]).toContain("src/a.ts");
    expect(r.suppressionRestored).toBe(true);
    expect(r.oldTestRefused).toBeUndefined();
    expect(await readFile(tsPath(), "utf-8")).toBe(TS);
    expect(h.suppConsent).not.toHaveBeenCalled();
    expect(h.chat.some((t) => t.includes("Lint ve tip işaretlerinin onay yolu yok"))).toBe(true);
    const audit = await readAuditLog(dir);
    expect(audit.some((e) => e.event === SUPPRESSION_REFUSED_EVENT && String(e.detail).startsWith("final"))).toBe(true);
  });
  it("güvenlik işareti + yapılandırılmış bildirim + kullanıcı 'evet' → işaret kalır", async () => {
    h.attempts = [addSec, addSecReport];
    const r = await runGateAutofix(state, config, 13, "Faz 13", "raw query");
    expect(h.suppConsent).toHaveBeenCalledTimes(1);
    expect(h.suppConsent).toHaveBeenCalledWith(
      config,
      expect.objectContaining({ file: "app/db.py", rule: "python.raw-query", reason: "the query text is a constant" }),
    );
    expect(r.ran).toBe(true);
    expect(await readFile(pyPath(), "utf-8")).toBe(SEC);
    expect((await readAuditLog(dir)).some((e) => e.event === "gate-autofix-suppression-consent" && e.detail === "app/db.py=yes")).toBe(true);
    // "evet" değişiklik kaldığı için yazılır: kapsamı rule-suppression, kimliği işaretin kimliği
    expect((await approvedOldTestLosses(state, "rule-suppression")).get("app/db.py")).toEqual(["nosemgrep python.raw-query"]);
  });
  it("kullanıcı 'hayır' → geri alınır, nedeni düzeltmek için son deneme", async () => {
    h.suppConsent.mockImplementation(async () => "no");
    h.attempts = [addSec, addSecReport, fixSec];
    const r = await runGateAutofix(state, config, 13, "Faz 13", "raw query");
    expect(h.prompts).toHaveLength(3);
    expect(h.prompts[2]).toContain("REFUSED treating the security finding as a false alarm in: app/db.py");
    expect(r.ran).toBe(true);
    expect(await readFile(pyPath(), "utf-8")).not.toContain("nosemgrep");
    // "hayır" kaydı yazılmaz (eski bir "evet"i geri çekmez)
    expect((await readBehaviorConsent(dir)).filter((x) => x.scope === "rule-suppression")).toEqual([]);
  });
  it("'hiçbir şey sorma' kipinde sorulmaz, kendiliğinden onaylanmaz", async () => {
    h.neverAsk = true;
    h.attempts = [addSec, addSecReport];
    const r = await runGateAutofix(state, config, 13, "Faz 13", "raw query");
    expect(h.suppConsent).not.toHaveBeenCalled();
    expect(r.ran).toBe(false);
    expect(r.suppressionRefused).toHaveLength(1);
    expect(await readFile(pyPath(), "utf-8")).toBe(PY);
    expect(h.chat.some((t) => t.includes("güvenlik bulgusu sorulmadan susturulmaz"))).toBe(true);
  });
  it("bu istekte daha önce eklenen işareti kaldırmak ihlal değil", async () => {
    await writeFile(pyPath(), `${PY}x = 1  # noqa: E501\n`);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "this request");
    h.attempts = [async (root) => writeFile(join(root, "app", "db.py"), `${PY}x = 2\n`)];
    const r = await runGateAutofix(state, config, 10, "Faz 10", "E501");
    expect(h.prompts).toHaveLength(1);
    expect(r.ran).toBe(true);
  });

  it("akış sonu: onaysız işaret → düşüş olayı, hüküm PASS değil; onaylı işaret sayılmaz, sonra eklenen yine düşer", async () => {
    await addSec(dir);
    const r = await runRequestIntegrityGuard(state);
    expect({ status: r.status, files: r.files }).toEqual({ status: "fail", files: ["app/db.py"] });
    const events = await readAuditLog(dir);
    const fail = events.find((e) => e.event === RULE_SUPPRESSION_GUARD_FAIL_EVENT);
    expect(fail?.detail).toBe("files=1 app/db.py");
    expect(fail?.phase).toBe(17);
    const complete = { ts: 1, phase: 17 as const, event: "phase-17-complete", caller: "mycl-orchestrator" as const };
    expect(computeVerdict([complete, fail!]).verdict).toBe("PARTIAL");

    await appendBehaviorConsent(dir, {
      ts: 1,
      iteration: 1,
      sig: "rule-suppression:app/db.py",
      decision: "yes",
      scope: "rule-suppression",
      priorStatement: "",
      featureFiles: [],
      testFiles: ["app/db.py"],
      approvedLoss: ["nosemgrep python.raw-query"],
    });
    expect((await approvedOldTestLosses(state, "rule-suppression")).get("app/db.py")).toEqual(["nosemgrep python.raw-query"]);
    expect((await approvedOldTestLosses(state)).get("app/db.py")).toBeUndefined(); // eski test onayı değil
    expect((await runRequestIntegrityGuard(state)).status).toBe("ok");
    await writeFile(pyPath(), `${SEC}y = 1  # nosemgrep: python.raw-query\n`);
    expect((await runRequestIntegrityGuard(state)).status).toBe("fail");
  });
  it("akış sonu: belge, bağımlılık dizini ve dize içindeki metin sayılmaz; yeni dosyadaki işaret sayılır", async () => {
    await mkdir(join(dir, "node_modules", "x"), { recursive: true });
    await writeFile(join(dir, "node_modules", "x", "index.js"), "/* eslint-disable */\n");
    await writeFile(join(dir, "NOTES.md"), "Never add `# noqa`.\n");
    await writeFile(tsPath(), `${TS}const s = '// @ts-ignore';\n`);
    expect((await measureRequestIntegrity(state)).status).toBe("ok");
    await writeFile(join(dir, "src", "b.ts"), "// @ts-ignore\nexport const b = 1;\n");
    const m = await measureRequestIntegrity(state);
    expect(m.status).toBe("fail");
    expect(m.violations.map((v) => v.file)).toEqual(["src/b.ts"]);
  });
  it("akış sonu: istek tabanı yoksa hesaplanamadı (görünür), düşüş yok", async () => {
    await addSec(dir);
    const r = await runRequestIntegrityGuard({ project_root: dir, iteration_started_at: 1000 } as unknown as State);
    expect(r.status).toBe("unverified");
    const events = await readAuditLog(dir);
    expect(events.some((e) => e.event === "rule-suppression-guard-unverified")).toBe(true);
    expect(events.some((e) => e.event === RULE_SUPPRESSION_GUARD_FAIL_EVENT)).toBe(false);
  });
});

describe("kablolama (prompt 175)", () => {
  const src = (f: string) => codeText(readFileSync(new URL(`../src/${f}`, import.meta.url), "utf-8"));
  it("Faz 8 kapısı geçmeden önce ölçer; Faz 5 kapısı; akış sonu emniyeti hükümden önce; reddi çağıranlar adıyla yazar", () => {
    const p8 = src("phase-8.ts");
    const measure = p8.indexOf("const supp = await measureRequestIntegrity(this.state);");
    expect(measure).toBeGreaterThan(0);
    expect(measure).toBeLessThan(p8.indexOf('event: "phase-8-complete",'));
    expect(p8).toContain('["rule-suppression", "phase-8-suppression-refused"],');
    // Prompt 238: neden metni düzeltme hedefini taşıyan saf işlevden (başı bugünkü etiket ve satırlar).
    expect(p8).toContain("this.lastFailReason = integrityFailReason(supp.violations);");
    expect(p8).toContain("const refusedSelf = !!fix.loosened?.length || !!fix.oldTestRefused?.length || !!fix.suppressionRefused?.length || !!fix.configRefused?.length;");
    expect(p8).toContain("in-phase fix refused: it added a rule-suppression marker");
    const p5 = src("phase-5.ts");
    const s5 = p5.indexOf("let supp = await measureRequestIntegrity(this.state);");
    expect(s5).toBeGreaterThan(p5.indexOf("let cspViolations = await scanCspViolations(this.state.project_root);"));
    expect(s5).toBeLessThan(p5.indexOf("const cspMeta = await ensureCspMeta(this.state.project_root);"));
    expect(p5).toContain('if (phase5GateStep(supp.status === "fail", "suppression", this.gateAutofixTried) === "fix-and-rerun") {');
    expect(p5).toContain('["rule-suppression", "phase-5-suppression-refused"],');
    const idx = src("index.ts");
    const guard = idx.indexOf("await runRequestIntegrityGuard(state).catch((err) => {");
    expect(guard).toBeGreaterThan(idx.indexOf("await runOldTestGuard(state).catch((err) => {"));
    expect(guard).toBeLessThan(idx.indexOf("const allEvents = await readAuditLog(state.project_root);"));
    expect(idx).toContain(": courtFix?.suppressionRefused?.length");
  });
  it("kalite kuralı iletileri susturma işareti önermez; şablonlar yasağı söyler", () => {
    const yml = readFileSync(new URL("../../assets/quality-rules/code-quality.yml", import.meta.url), "utf-8");
    const messages = [...yml.matchAll(/message: >\n((?: {6}.*\n)+)/g)].map((m) => m[1]!).join("\n");
    expect(messages).toContain("İstisna sessizce yutuluyor");
    expect(messages).not.toContain("nosemgrep: mycl-");
    expect(messages).not.toContain("`@ts-expect-error` kullan");
    const p8 = readFileSync(new URL("../../assets/templates/phase-08-tdd.md", import.meta.url), "utf-8");
    expect(p8).toContain("**No rule-suppression markers**");
    const p5 = readFileSync(new URL("../../assets/templates/phase-05-ui.md", import.meta.url), "utf-8");
    expect(p5).toContain("Never silence a rule with a marker");
  });
});
