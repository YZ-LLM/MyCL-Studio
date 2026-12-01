// Prompt 117 (deneme 91): işletim sistemi ruff'ı başlar başlamaz öldürdü; Faz 10'un tek olayı
// `phase-10-skipped killed_at_start` oldu ve MyCL'in stack'ten bağımsız ek kontrolleri (kod kalitesi, mimari, giriş zinciri)
// hiç koşmadı. Faz 10 artık Faz 11-13 gibi ana komut atlansa da ek kontrolleri koşar. Komut çalıştırıcı sahtelenir.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MechanicalRunnerBase,
  execErrorResult,
  extrasCoverMainDimension,
} from "../src/base/mechanical-runner.js";
import { computeVerdict, lastOutcomeByPhase } from "../src/harness-verdict.js";
import { PHASE_SPECS } from "../src/phase-registry.js";
import type { AuditEvent, MechanicalConfig, State } from "../src/types.js";

const RUFF = ".venv/bin/ruff check .";
const RUFF_KILLED = "/bin/sh: line 1:   317 Killed: 9               .venv/bin/ruff check .\n";
type Res = { code: number; stdout: string; stderr: string };
const OK: Res = { code: 0, stdout: "", stderr: "" };
const killed = (cmd: string): Res => execErrorResult({ code: null, killed: false, signal: "SIGKILL", stderr: "" }, 1, cmd);

let projectRoot: string;
beforeEach(async () => {
  projectRoot = await mkdtemp(join(tmpdir(), "mycl-p10-"));
});
afterEach(async () => {
  await rm(projectRoot, { recursive: true, force: true });
});

async function audit(): Promise<AuditEvent[]> {
  const raw = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
  return raw.trim().split("\n").map((l) => JSON.parse(l) as AuditEvent);
}

/** Faz 10'un GERÇEK ayarı (bayrak dahil); yalnız ana komut ve ek kontrollerin komutları sahte. */
function phase10(exec: (cmd: string) => Res) {
  const real = PHASE_SPECS[10]!.mechanical_config!;
  const calls: string[] = [];
  const mechanical: MechanicalConfig = {
    ...real,
    scan_cmd: RUFF,
    fix_cmd: undefined,
    max_rescans: 0,
    extra_scans: [
      { name: "entry-graph", cmd: "entry-graph-check" },
      { name: "code-quality", cmd: "quality-check" },
      { name: "architecture", cmd: "arch-check" },
    ],
  };
  const r = new MechanicalRunnerBase({
    tag: "t-p10",
    displayLabel: "Faz 10",
    phaseId: 10,
    state: { current_phase: 10, session_id: "t", spec_approved: false, project_root: projectRoot, created_at: 0, updated_at: 0 },
    mechanical,
    pass_event: "lint-pass",
    fail_event: "lint-fail",
    exec: async (cmd: string) => {
      calls.push(cmd);
      return exec(cmd);
    },
  } as ConstructorParameters<typeof MechanicalRunnerBase>[0]);
  return { r, calls };
}

describe("Faz 10 kaydı", () => {
  it("bayrak açık: ana lint atlansa da ek kontroller koşar", () => {
    expect(PHASE_SPECS[10]?.mechanical_config?.run_extras_when_main_skipped).toBe(true);
    const names = (PHASE_SPECS[10]?.mechanical_config?.extra_scans ?? []).map((e) => e.name);
    expect(names).toEqual(expect.arrayContaining(["entry-graph", "code-quality", "architecture"]));
  });
});

describe("ana tarama atlanınca ek kontroller (prompt 117)", () => {
  it("(a) ana tarama killed_at_start ile atlanır, ek kontroller geçer → atlama + phase-10-covered-by-extras", async () => {
    const { r, calls } = phase10((c) =>
      c === RUFF ? execErrorResult({ code: 137, stderr: RUFF_KILLED }, 1, c) : c === ".venv/bin/ruff --version" ? killed(c) : OK,
    );
    const out = await r.run();
    expect(out).toEqual({ kind: "skipped", reason: "killed_at_start" });
    expect(calls).toEqual(expect.arrayContaining(["entry-graph-check", "quality-check", "arch-check"]));
    const events = await audit();
    // Ana atlama olayı aynen.
    expect(events.find((e) => e.event === "phase-10-skipped")?.detail).toBe(`killed_at_start tool=".venv/bin/ruff" cmd="${RUFF}"`);
    expect(events.find((e) => e.event === "phase-10-covered-by-extras")?.detail).toBe("entry-graph,code-quality,architecture");
    for (const n of ["entry-graph", "code-quality", "architecture"]) expect(events.some((e) => e.event === `${n}-pass`)).toBe(true);
    // Hükümdeki blockedTools aynen: ruff yine koşmadı.
    const v = computeVerdict([
      ...events,
      { ts: 1, phase: 10, event: "phase-10-complete", caller: "t" },
      { ts: 2, phase: 17, event: "phase-17-complete", caller: "t" },
    ] as AuditEvent[]);
    expect(v.verdict).toBe("PARTIAL");
    expect(v.blockedTools).toEqual([".venv/bin/ruff"]);
  });

  it("(b) ana komut missing_command ile atlanır, code-quality bulgu verir → faz düşer", async () => {
    const { r } = phase10((c) =>
      c === RUFF ? { code: 127, stdout: "", stderr: "sh: .venv/bin/ruff: No such file or directory" } : c === "quality-check" ? { code: 1, stdout: "1 Code Finding", stderr: "" } : OK,
    );
    const out = await r.run();
    expect(out.kind).toBe("fail");
    const events = await audit();
    expect(events.find((e) => e.event === "phase-10-skipped")?.detail).toBe(`missing_command cmd="${RUFF}"`);
    expect(events.some((e) => e.event === "code-quality-fail")).toBe(true);
  });

  it("(c) ana tarama koşar ve geçer → bugünkü gibi (kapsama olayı yok)", async () => {
    const { r, calls } = phase10(() => OK);
    const out = await r.run();
    expect(out.kind).toBe("pass");
    expect(calls[0]).toBe(RUFF);
    const events = await audit();
    expect(events.some((e) => e.event === "phase-10-skipped")).toBe(false);
    expect(events.some((e) => e.event === "phase-10-covered-by-extras")).toBe(false);
  });

  it("aborted atlamasında ek kontroller başlamaz", async () => {
    const { r, calls } = phase10(() => OK);
    r.abort();
    const out = await r.run();
    expect(out).toEqual({ kind: "skipped", reason: "aborted" });
    expect(calls).not.toContain("quality-check");
  });
});

describe("doğrulama özeti: Faz 10'da kapsama Lint'i 'geçti' yapmaz (kural 14)", () => {
  it("Faz 10 kapsansa da özet bugünkü atlama yolundan geçer (kurulum işi açılır); Faz 11-13 bugünkü gibi ölçülmüş sayılır", () => {
    expect(extrasCoverMainDimension(10)).toBe(false);
    for (const n of [11, 12, 13]) expect(extrasCoverMainDimension(n)).toBe(true);
    const src = readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8");
    expect(src).toContain("if (skip && covered && extrasCoverMainDimension(n)) {");
  });
});

describe("hüküm: ana komut atlanırken düzeltilen ek kontrol çözülmüş sayılır (inceleme bulgusu)", () => {
  const ev = (ts: number, event: string, detail?: string): AuditEvent =>
    ({ ts, phase: 10, event, caller: "t", ...(detail ? { detail } : {}) }) as AuditEvent;
  const SKIP = `missing_command cmd="${RUFF}"`;
  it("ek kontrol düştü, yeniden koşuda kapsama olayında adı var ve faz temiz tamamlandı → çözüldü", () => {
    const r = lastOutcomeByPhase([
      ev(1, "phase-10-skipped", SKIP),
      ev(2, "code-quality-fail", "1 finding"),
      ev(3, "phase-10-covered-by-extras", "entry-graph,code-quality,architecture"),
      ev(4, "phase-10-skipped", SKIP),
      ev(5, "code-quality-pass"),
      ev(6, "phase-10-covered-by-extras", "entry-graph,code-quality,architecture"),
      ev(7, "phase-10-complete"),
    ]);
    expect(r.gateFailures).toEqual([]);
    expect(r.resolvedFailures.map((f) => f.event)).toEqual(["code-quality-fail"]);
  });
  it("yeniden koşuda ek kontrol yine düştü → açık kalır", () => {
    const r = lastOutcomeByPhase([
      ev(1, "code-quality-fail", "1 finding"),
      ev(2, "phase-10-skipped", SKIP),
      ev(3, "code-quality-fail", "1 finding"),
      ev(4, "phase-10-covered-by-extras", "code-quality"),
    ]);
    expect(r.gateFailures.map((f) => f.event)).toEqual(["code-quality-fail"]);
  });
  it("ilk düşüş ek kontrolün, sonra ana lint de düştü → ek kontrol geçse de çözülmez (inceleme bulgusu)", () => {
    const r = lastOutcomeByPhase([
      ev(1, "lint-pass"),
      ev(2, "code-quality-fail", "1 finding"),
      ev(3, "lint-fail", "E501"),
      ev(4, "code-quality-pass"),
      ev(5, "phase-10-skipped", SKIP),
      ev(6, "code-quality-pass"),
      ev(7, "phase-10-covered-by-extras", "entry-graph,code-quality,architecture"),
      ev(8, "phase-10-complete"),
    ]);
    expect(r.gateFailures.map((f) => f.event)).toEqual(["code-quality-fail"]);
  });
  it("ana aracın düşüşü atlamadan sonra kapsamayla çözülmez (bugünkü gibi)", () => {
    const r = lastOutcomeByPhase([
      ev(1, "lint-fail", "E501"),
      ev(2, "phase-10-skipped", `killed_at_start tool=".venv/bin/ruff" cmd="${RUFF}"`),
      ev(3, "phase-10-covered-by-extras", "entry-graph,code-quality,architecture"),
      ev(4, "phase-10-complete"),
    ]);
    expect(r.gateFailures.map((f) => f.event)).toEqual(["lint-fail"]);
  });
});
