// Prompt 238 (deneme 258): bağımsız düşman testi ajanı kendi test dosyasına `# noqa: BLE001` yazdı; susturma kapısı Faz 8'i düşürdü,
// düzeltme turları işarete dokunmadan üretim kodunu değiştirdi, üçüncü düşüşte iş Faz 1'den yeniden başladı.
// (1) yasak metni tek kaynaktan düşman testi ajanına da gider; (2) kapının düşüş nedeni düzeltmenin hedefini (dosya ve satır) taşır;
// (3) bu istekte yazılmış test dosyasındaki işaretin kaldırılması eski test korumasına takılmaz.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: vi.fn(),
  emitAskq: vi.fn(),
}));

import { ADVERSARIAL_SYSTEM } from "../src/adversarial-test.js";
import { LOCAL_WRITER_SYSTEM } from "../src/phase-8-local-writer.js";
import { RULE_SUPPRESSION_BAN, SUPPRESSION_FIX_GUIDANCE } from "../src/agent-language.js";
import {
  SUPPRESSION_FIX_GUIDANCE as GATE_GUIDANCE,
  SUPPRESSION_FIX_TARGET,
  integrityFailReason,
  integrityFailTag,
  integrityLines,
  integrityOf,
  measureRequestIntegrity,
  type IntegrityViolation,
} from "../src/gate-autofix.js";
import { recordIterationBase } from "../src/git.js";
import { templatePath } from "../src/phase-registry.js";
import { substitute } from "../src/template-engine.js";
import type { State } from "../src/types.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const git = (dir: string, ...args: string[]) =>
  spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf-8" });
const src = (f: string) => codeText(readFileSync(new URL(`../src/${f}`, import.meta.url), "utf-8"));

describe("1. yasak metni tek kaynaktan düşman testi ajanına da gider", () => {
  it("düşman testi talimatında yasak ve işaretsiz yazım yolları var; metin Faz 8 şablonuyla aynı sabitten", () => {
    expect(ADVERSARIAL_SYSTEM).toContain("## NO RULE-SUPPRESSION MARKERS — in your test files too\n");
    expect(ADVERSARIAL_SYSTEM).toContain(`\n- ${RULE_SUPPRESSION_BAN}\n${SUPPRESSION_FIX_GUIDANCE.join("\n")}\n`);
    expect(RULE_SUPPRESSION_BAN).toContain("`# noqa`");
    expect(RULE_SUPPRESSION_BAN).toContain("MyCL counts the markers added in this request and fails the phase; fix the rule's cause instead.");
    expect(SUPPRESSION_FIX_GUIDANCE.join("\n")).toContain("- ruff BLE001 (broad except): log with `logger.exception(...)` or re-raise.");
    // Bilinmeyen 2: kendi yasağı olmayan öteki kod yazan ajan yerel yazardı; aynı metni alır.
    expect(LOCAL_WRITER_SYSTEM.endsWith(`No rule-suppression markers: ${RULE_SUPPRESSION_BAN}`)).toBe(true);
    // Kapı düzeltmesinin yolları aynı dizidir (taşındı, kopyalanmadı).
    expect(GATE_GUIDANCE).toBe(SUPPRESSION_FIX_GUIDANCE);
  });

  it("Faz 8 şablonu yasağı tek yer tutucudan taşır; doldurulan şablonda metin aynen; yasak metni kaynakta bir kez yazılı", () => {
    const raw = readFileSync(templatePath("phase-08-tdd.md"), "utf-8");
    expect(raw).toContain("- **No rule-suppression markers** — {{RULE_SUPPRESSION_BAN}}\n");
    expect(raw.split("{{RULE_SUPPRESSION_BAN}}").length - 1).toBe(1);
    const out = substitute(raw, {
      PROJECT_ROOT: "/p",
      SPEC_PATH: "devs/spec.md",
      DEV_COMMAND: "npm run dev",
      NO_WALL_CLOCK_TEST_RULE: "R",
      LOCAL_WRITER_RULE: "",
      RULE_SUPPRESSION_BAN,
    });
    expect(out).toContain(`- **No rule-suppression markers** — ${RULE_SUPPRESSION_BAN}\n`);
    const p8 = oneLine(src("phase-8.ts"));
    expect(p8).toContain("SPEC_PATH: currentSpecRelPath(this.state), RULE_SUPPRESSION_BAN,");
    for (const f of ["phase-8.ts", "adversarial-test.ts", "gate-autofix.ts", "phase-5.ts", "phase-8-local-writer.ts"]) {
      expect(src(f)).not.toContain("coverage-ignore comments and the like");
      expect(src(f)).not.toContain('"- ruff BLE001 (broad except)');
    }
  });
});

describe("2. susturma kapısının düşüş nedeni düzeltmenin hedefini taşır", () => {
  const supp = (file: string, line: number, text: string): IntegrityViolation => ({
    kind: "rule-suppression",
    file,
    reason: `${file}:${line} ${text}`,
    markers: [{ line, text } as never],
  });

  it("deneme 258 biçimi: başı bugünkü gibi (imza değişmez), sonda dosya ve satır hedefi; başka dosyada değişiklik düzeltme değil", () => {
    const v = [supp("tests/integration/test_withdraw_adversarial.py", 39, "noqa: BLE001")];
    const r = integrityFailReason(v);
    expect(r.startsWith("rule suppression added: tests/integration/test_withdraw_adversarial.py:39 noqa: BLE001 — ")).toBe(true);
    expect(r.endsWith(SUPPRESSION_FIX_TARGET)).toBe(true);
    expect(SUPPRESSION_FIX_TARGET).toContain("FIX TARGET: each rule-suppression marker listed above, in that file at that line.");
    expect(SUPPRESSION_FIX_TARGET).toContain("Remove the marker there and resolve the warning it silenced in that same place");
    expect(SUPPRESSION_FIX_TARGET).toContain(
      "Changing behaviour in any other file, production code included, is not a fix for this gate: the marker stays and the gate fails again.",
    );
  });

  it("çok işarette 600 karakteri aşmaz, hedef cümlesi kesilmez", () => {
    const v = Array.from({ length: 40 }, (_, i) => supp(`tests/t${i}.py`, i + 1, "noqa: BLE001"));
    const r = integrityFailReason(v);
    expect(r.length).toBeLessThanOrEqual(600);
    expect(r.endsWith(SUPPRESSION_FIX_TARGET)).toBe(true);
    expect(r.startsWith("rule suppression added: tests/t0.py:1 noqa: BLE001; ")).toBe(true);
  });

  it("susturma yoksa (yalnız ölçü ayarı) neden bugünkü biçimin aynısı", () => {
    const v: IntegrityViolation[] = [{ kind: "check-config-weakening", file: "pyproject.toml", reason: "r", weakened: ["ruff: ignore BLE001"] }];
    expect(integrityFailReason(v)).toBe(`${integrityFailTag(v)}: ${integrityLines(v).join("; ")}`.slice(0, 600));
  });

  it("Faz 8 ve Faz 5 kapısı nedeni bu işlevden alır (hata analizi ve düzeltme turu bu metni görür)", () => {
    expect(src("phase-8.ts")).toContain("this.lastFailReason = integrityFailReason(supp.violations);");
    expect(src("phase-5.ts")).toContain("this.lastFailReason = integrityFailReason(supp.violations);");
  });
});

describe("3. bu istekte yazılmış test dosyasındaki işareti kaldırmak eski test korumasına takılmaz (geçici git deposu)", () => {
  let dir: string;
  let state: State;
  const OLD = "def test_old():\n    assert 1 + 1 == 2\n";
  const ADV = (marker: string) =>
    `def test_withdraw_adversarial():\n    try:\n        withdraw(-1)\n    except Exception as e:${marker}\n        assert str(e)\n`;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-adv-supp-"));
    git(dir, "init", "-q");
    await mkdir(join(dir, "tests"), { recursive: true });
    await writeFile(join(dir, ".gitignore"), ".mycl/\n");
    await writeFile(join(dir, "tests", "test_old.py"), OLD);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "base");
    const base = await recordIterationBase(dir, 1000);
    if (!base.ok) throw new Error(base.reason);
    state = {
      project_root: dir,
      iteration_started_at: 1000,
      iteration_base_ref: base.ref,
      iteration_base_ts: 1000,
      iteration_count: 1,
    } as unknown as State;
    // Düşman testi ajanı bu istekte yeni test dosyası yazdı, işaretle.
    await writeFile(join(dir, "tests", "test_withdraw_adversarial.py"), ADV("  # noqa: BLE001"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("işaret kapıyı düşürür; düzeltme işareti o satırda kaldırınca kapı geçer ve eski test ihlali yok", async () => {
    const before = await measureRequestIntegrity(state);
    expect(before.status).toBe("fail");
    expect(integrityFailReason(before.violations)).toMatch(/^rule suppression added: tests\/test_withdraw_adversarial\.py:\d+ /);
    expect(integrityFailReason(before.violations)).toContain(SUPPRESSION_FIX_TARGET);
    // Düzeltme dizisinin noktası (Faz 8 düzeltme kipi git noktası alır): o anki hâl.
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "checkpoint");
    const ref = git(dir, "rev-parse", "HEAD").stdout.trim();
    await writeFile(join(dir, "tests", "test_withdraw_adversarial.py"), ADV(""));
    const integ = await integrityOf(state, [], { method: "git", ref });
    expect(integ.violations.filter((v) => v.kind === "old-test-expectation")).toEqual([]);
    expect((await measureRequestIntegrity(state)).status).toBe("ok");
  });

  it("karşı örnek: aynı düzeltme turu istekten önce var olan testin beklentisini değiştirirse koruma yine yakalar", async () => {
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "checkpoint");
    const ref = git(dir, "rev-parse", "HEAD").stdout.trim();
    await writeFile(join(dir, "tests", "test_old.py"), "def test_old():\n    assert 1 + 1 == 3\n");
    const integ = await integrityOf(state, [], { method: "git", ref });
    expect(integ.violations.map((v) => `${v.kind} ${v.file}`)).toContain("old-test-expectation tests/test_old.py");
  });
});
