// Prompt 108 (koşu 81): işletim sistemi bir kapı aracını başlar başlamaz öldürünce (Santa, SIGKILL) MyCL bunu kod hatası
// ya da zaman aşımı sanmasın. Komut çalıştırıcı sahtelenir; gerçek araç koşmaz.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MechanicalRunnerBase,
  execErrorResult,
  isSpawnEnvFailure,
  isToolInstallableSkip,
  killedAtStartSkip,
  probeableTool,
  shellKilledCommand,
  signalKillOf,
} from "../src/base/mechanical-runner.js";
import { isEnvironmentError, isTimeoutHang, isTimeoutHangOnly } from "../src/claude-api.js";
import { computeVerdict } from "../src/harness-verdict.js";
import type { AuditEvent, State } from "../src/types.js";

const RUFF_KILLED = "/bin/sh: line 1:   317 Killed: 9               .venv/bin/ruff check .\n";

describe("execErrorResult — MyCL zaman aşımı ile dışarıdan gelen sinyal ayrı", () => {
  it("(a) killed:true → bugünkü zaman aşımı metni (aynen)", () => {
    const r = execErrorResult({ code: null, killed: true, signal: "SIGTERM", stderr: "x" }, 120000, "semgrep scan");
    expect(r.stderr).toBe("[ENV] command timed out / process killed after 120000ms (no exit code) — x");
    expect(r.code).toBe(1);
    expect(signalKillOf(r)).toBeNull();
  });

  it("(b) signal SIGKILL, killed:false → yeni metin; zaman aşımı teşhis sınıfı ve ortam faultu tanır", () => {
    const r = execErrorResult({ code: null, killed: false, signal: "SIGKILL", stderr: "" }, 120000, "semgrep scan --config auto");
    expect(r.stderr).toContain("[ENV] killed by signal SIGKILL (not MyCL's timeout) — killed command: semgrep scan --config auto — ");
    expect(r.stderr).not.toContain("timed out");
    expect(isTimeoutHang(r.stderr)).toBe(true);
    expect(isTimeoutHangOnly(r.stderr)).toBe(true);
    expect(isSpawnEnvFailure(r)).toBe(true);
    expect(signalKillOf(r)).toEqual({ signal: "SIGKILL", command: "semgrep scan --config auto" });
  });

  it("(c) çıkış 137 + kabuğun Killed satırı → yeni metin, öldürülen araç .venv/bin/ruff", () => {
    const r = execErrorResult({ code: 137, killed: false, signal: null, stderr: RUFF_KILLED }, 120000, ".venv/bin/ruff check .");
    expect(r.code).toBe(137);
    expect(r.stderr).toContain("[ENV] killed by signal SIGKILL (not MyCL's timeout) — killed command: .venv/bin/ruff check . — ");
    const kill = signalKillOf(r);
    expect(kill?.command).toBe(".venv/bin/ruff check .");
    expect(probeableTool(kill!.command)).toBe(".venv/bin/ruff");
    expect(shellKilledCommand("sh: 1: 42 Killed  pytest -q\n")).toBe("pytest -q"); // Linux biçimi
  });

  it("(f) çıkış 1 olan sıradan lint düşüşü değişmez", () => {
    const r = execErrorResult({ code: 1, killed: false, signal: null, stderr: "E501 line too long" }, 120000, "ruff check .");
    expect(r).toEqual({ code: 1, stdout: "", stderr: "E501 line too long" });
    expect(signalKillOf(r)).toBeNull();
    expect(isSpawnEnvFailure(r)).toBe(false);
  });

  it("yoklanamayan ilk sözcük (ortam ataması, kabuk sözcüğü) → null", () => {
    expect(probeableTool("FOO=1 ruff check .")).toBeNull();
    expect(probeableTool("cd sub && ruff check .")).toBeNull();
    expect(probeableTool("")).toBeNull();
    expect(probeableTool("semgrep scan")).toBe("semgrep");
  });
});

let projectRoot: string;
beforeEach(async () => {
  projectRoot = await mkdtemp(join(tmpdir(), "mycl-killed-"));
});
afterEach(async () => {
  await rm(projectRoot, { recursive: true, force: true });
});

const state = (phase: number): State => ({
  current_phase: phase,
  session_id: "t",
  spec_approved: false,
  project_root: projectRoot,
  created_at: 0,
  updated_at: 0,
});

type Res = { code: number; stdout: string; stderr: string };
const killed = (cmd: string): Res => execErrorResult({ code: null, killed: false, signal: "SIGKILL", stderr: "" }, 1, cmd);

async function audit(): Promise<AuditEvent[]> {
  const raw = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
  return raw.trim().split("\n").map((l) => JSON.parse(l) as AuditEvent);
}

function runner(phase: number, scanCmd: string, exec: (cmd: string) => Res, extra?: string) {
  const calls: string[] = [];
  const r = new MechanicalRunnerBase({
    tag: `t-${phase}`,
    displayLabel: `Faz ${phase}`,
    phaseId: phase as State["current_phase"],
    state: state(phase),
    mechanical: {
      scan_cmd: scanCmd,
      max_rescans: 0,
      skip_unless: "always",
      ...(extra ? { extra_scans: [{ name: "semgrep", cmd: extra }] } : {}),
    },
    pass_event: `phase-${phase}-pass`,
    exec: async (cmd) => {
      calls.push(cmd);
      return exec(cmd);
    },
  } as ConstructorParameters<typeof MechanicalRunnerBase>[0]);
  return { r, calls };
}

describe("(d) yoklama da sinyalle ölürse killed_at_start atlaması; hüküm KISMİ", () => {
  for (const [phase, cmd, tool, first] of [
    [10, ".venv/bin/ruff check .", ".venv/bin/ruff", (c: string) => execErrorResult({ code: 137, stderr: RUFF_KILLED }, 1, c)],
    [14, "pytest -q", "pytest", killed],
  ] as const) {
    it(`Faz ${phase}: ${tool}`, async () => {
      const { r, calls } = runner(phase, cmd, (c) => (c === cmd ? first(c) : killed(c)));
      const out = await r.run();
      expect(out).toEqual({ kind: "skipped", reason: "killed_at_start" });
      expect(calls).toEqual([cmd, `${tool} --version`]); // tek yoklama, yeniden deneme yok
      const ev = (await audit()).find((e) => e.event === `phase-${phase}-skipped`);
      expect(ev?.detail).toBe(`killed_at_start tool="${tool}" cmd="${cmd}"`);
      expect(isToolInstallableSkip(ev?.detail)).toBe(false);
      const v = computeVerdict([
        ev!,
        { ts: 1, phase, event: `phase-${phase}-complete`, caller: "t" },
        { ts: 2, phase: 17, event: "phase-17-complete", caller: "t" },
      ] as AuditEvent[]);
      expect(v.verdict).toBe("PARTIAL");
      expect(v.blockedTools).toEqual([tool]);
      expect(v.summary).toContain(`işletim sistemi engelledi: ${tool}`);
    });
  }

  it("Faz 13 ve 16 atlaması bir kez sayılır: 'araç eksikti' güvenlik ya da E2E satırına düşmez", () => {
    const v = computeVerdict([
      { ts: 1, phase: 13, event: "semgrep-skipped", caller: "t", detail: 'killed_at_start tool="semgrep" cmd="semgrep scan"' },
      { ts: 2, phase: 16, event: "phase-16-skipped", caller: "t", detail: 'killed_at_start tool="hurl" cmd="hurl t.hurl"' },
      { ts: 3, phase: 17, event: "phase-17-complete", caller: "t" },
    ] as AuditEvent[]);
    expect(v.verdict).toBe("PARTIAL");
    expect(v.securitySkipped).toEqual([]);
    expect(v.e2eSkipped).toEqual([]);
    expect(v.blockedTools).toEqual(["semgrep", "hurl"]);
  });

  it("kabuğun Killed satırı satır sınırını aşmaz; son eşleşme alınır", () => {
    expect(shellKilledCommand("tests passed 3\nKilled  foo\n")).toBeNull();
    expect(shellKilledCommand("x 3 Killed a\n/bin/sh: line 1: 9 Killed: 9 ruff check .\n")).toBe("ruff check .");
  });

  it("ek tarama (semgrep) da aynı atlamayı alır; ileti nedeni söyler", async () => {
    const { r } = runner(13, "true-scan", (c) => (c === "true-scan" ? { code: 0, stdout: "", stderr: "" } : killed(c)), "semgrep scan");
    await r.run();
    const ev = (await audit()).find((e) => e.event === "semgrep-skipped");
    expect(ev?.detail).toBe('killed_at_start tool="semgrep" cmd="semgrep scan"');
    expect(killedAtStartSkip("semgrep", "semgrep", "SIGKILL", "semgrep scan").message).toBe(
      "⏭ semgrep atlandı — `semgrep` başlar başlamaz işletim sistemi tarafından durduruldu (SIGKILL, çıktı yok). " +
        "Proje hatası değil; bir güvenlik yazılımı (ör. Santa) bu programı engelliyor olabilir. İzin verilince yeniden koşar.",
    );
  });
});

describe("(e) yoklama çalışırsa atlama yok, teşhis sınıfı", () => {
  it("--version 0 döner → spawn_env_fault düşüşü, killed_at_start yok", async () => {
    const cmd = ".venv/bin/ruff check .";
    const { r, calls } = runner(10, cmd, (c) =>
      c === cmd ? execErrorResult({ code: 137, stderr: RUFF_KILLED }, 1, c) : { code: 0, stdout: "ruff 0.6.0", stderr: "" },
    );
    const out = await r.run();
    expect(out.kind).toBe("fail");
    expect(calls).toEqual([cmd, ".venv/bin/ruff --version"]);
    const events = await audit();
    expect(events.some((e) => String(e.detail ?? "").startsWith("killed_at_start"))).toBe(false);
    expect(events.find((e) => e.event === "phase-10-fail")?.detail).toContain("spawn_env_fault");
  });

  it("(f) çıkış 1 olan sıradan lint düşüşünde yoklama koşmaz", async () => {
    const { r, calls } = runner(10, "ruff check .", () => ({ code: 1, stdout: "E501", stderr: "" }));
    const out = await r.run();
    expect(out.kind).toBe("fail");
    expect(calls).toEqual(["ruff check ."]);
  });
});

// Prompt 111 (koşu 82, 83): pip-audit özeti stderr'e, tabloyu stdout'a yazıyor; düşüş metni ikisini de taşır.
import { gateFailureText } from "../src/base/mechanical-runner.js";

describe("kapı düşüş metni iki akışı da taşır (prompt 111)", () => {
  const TABLE = "Name  Version ID             Fix Versions\n----- ------- -------------- ------------\nflask 3.0.3   GHSA-4grg-w6v8 3.1.3";
  const SUMMARY = "Found 2 known vulnerabilities in 1 package";
  it("saf birleştirme: ikisi doluysa stderr + satır sonu + stdout; biri boşsa bugünkü metin", () => {
    expect(gateFailureText(`${SUMMARY}\n`, `${TABLE}\n`)).toBe(`${SUMMARY}\n${TABLE}`);
    expect(gateFailureText("", " eslint: 3 problems \n")).toBe("eslint: 3 problems"); // yalnız stdout (ESLint benzeri)
    expect(gateFailureText(" boom \n", "  ")).toBe("boom"); // yalnız stderr
  });
  it("ikisi doluyken stdout'un ortam imzası satırı eklenmez (ortam durdurması bugünkü gibi yalnız stderr'i görür)", () => {
    const out = gateFailureText("webServer log", "1 failed\napiRequestContext.get: connect ECONNREFUSED ::1:3000\n  at spec.ts:4");
    expect(out).toBe("webServer log\n1 failed\n  at spec.ts:4");
    expect(isEnvironmentError(out)).toBe(false);
    expect(gateFailureText("", "connect ECONNREFUSED ::1:3000")).toBe("connect ECONNREFUSED ::1:3000"); // stderr boş: bugünkü gibi
  });
  it("ana tarama (test dışı): düşüş metni ve denetim ayrıntısı özeti ve tablo satırını içerir", async () => {
    const { r } = runner(13, "pip-audit", () => ({ code: 1, stdout: TABLE, stderr: SUMMARY }));
    const out = await r.run();
    expect(out.kind).toBe("fail");
    const text = out.kind === "fail" ? out.stderr : "";
    expect(text).toContain(SUMMARY);
    expect(text).toMatch(/flask 3\.0\.3\s+GHSA-4grg-w6v8 3\.1\.3/);
    expect(text.startsWith(SUMMARY)).toBe(true); // stderr önce
    const ev = (await audit()).find((e) => e.event === "phase-13-fail");
    expect(ev?.detail).toContain("flask 3.0.3");
  });
  it("ek taramada da iki akış birlikte gelir", async () => {
    const { r } = runner(
      13,
      "main-ok",
      (c) => (c === "main-ok" ? { code: 0, stdout: "", stderr: "" } : { code: 1, stdout: TABLE, stderr: SUMMARY }),
      "pip-audit-extra",
    );
    const out = await r.run();
    expect(out.kind).toBe("fail");
    const text = out.kind === "fail" ? out.stderr : "";
    expect(text).toContain(`[semgrep]\n${SUMMARY}\n`);
    expect(text).toContain("flask 3.0.3");
  });
});
