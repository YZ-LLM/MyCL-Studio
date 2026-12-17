// Prompt 292 (deneme 315, kitaplik-303): Faz 11 ve 12 33 işin 33'ünde ek ölçümlerle gerçekten ölçtü, ama kayıt ve sohbet ana
// komut için "atlandı" diyordu ve geçti olaylarında ölçülen değer yoktu.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAIN_SKIP_STAYS_VISIBLE, mainSkipIsInfoWhenCovered, MechanicalRunnerBase, measuredResultLine } from "../src/base/mechanical-runner.js";
import { lastOutcomeByPhase } from "../src/harness-verdict.js";
import type { AuditEvent, State } from "../src/types.js";

let root: string;
const state = (phase: number): State =>
  ({ current_phase: phase, session_id: "t", spec_approved: false, project_root: root, created_at: 0, updated_at: 0 }) as State;
const MISSING = "bash -c 'echo \"npm error Missing script: perf\" >&2; exit 1'";
const runner = (phase: number, extraCmd: string) =>
  new MechanicalRunnerBase({
    tag: `phase-${phase}`,
    phaseId: phase as never,
    state: state(phase),
    mechanical: {
      scan_cmd: MISSING,
      max_rescans: 0,
      skip_unless: "always",
      run_extras_when_main_skipped: true,
      extra_scans: [{ name: "olcum", cmd: extraCmd, tool_error_codes: [3] }],
    },
    pass_event: "perf-pass",
  });
const audit = () => readFile(join(root, ".mycl/audit.log"), "utf-8");

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "p292-"));
});
afterEach(async () => rm(root, { recursive: true, force: true }));

describe("saf yardımcılar", () => {
  it("ölçülen değer: girintisiz son dolu satır, uyarı ve ayrıntı satırları atlanır", () => {
    expect(measuredResultLine("perf-web: uyarı — bütçe dosyası yazılamadı (x)\nperf-web: bütçe içinde — sayfa performans skoru 92/100 (u)\n")).toBe(
      "perf-web: bütçe içinde — sayfa performans skoru 92/100 (u)",
    );
    expect(measuredResultLine("db-schema (performance): temiz — 3 şema/migration dosyası tarandı\n  bilgi (kapıyı düşürmez):\n    · a: b\n")).toBe(
      "db-schema (performance): temiz — 3 şema/migration dosyası tarandı",
    );
    expect(measuredResultLine("")).toBe("");
  });
  it("bilgi kuralı yalnız Faz 11 ve 12 (Faz 10 lint ve Faz 13 güvenlik bugünkü gibi atlama)", () => {
    expect([10, 11, 12, 13].map(mainSkipIsInfoWhenCovered)).toEqual([false, true, true, false]);
  });
  it("işletim sisteminin engellediği araç ve MyCL'in bozuk aracı bilgiye çevrilmez (hükümde KISMİ korunur)", () => {
    expect([...MAIN_SKIP_STAYS_VISIBLE].sort()).toEqual(["killed_at_start", "mycl_tool_broken"]);
  });
});

describe("ana komut atlaması", () => {
  it("ek ölçüm koştu → atlama değil bilgi; geçti olayında ölçülen değer", async () => {
    const out = await runner(12, "bash -c 'echo \"olcum: skor 90/100\"'").run();
    expect(out.kind).toBe("skipped");
    const a = await audit();
    expect(a).not.toContain('"phase-12-skipped"');
    expect(a).toContain('"phase-12-main-not-run"');
    expect(a).toContain("missing_command");
    expect(a).toContain("measured_by=olcum");
    expect(a).toContain(`result=\\"olcum: skor 90/100\\"`);
    expect(a).toContain('"phase-12-covered-by-extras"');
    expect(a.indexOf('"phase-12-main-not-run"')).toBeLessThan(a.indexOf('"phase-12-covered-by-extras"'));
  });
  it("ek ölçüm de ölçemedi → bugünkü atlama olayı", async () => {
    await runner(12, "bash -c 'exit 3'").run();
    const a = await audit();
    expect(a).toContain('"phase-12-skipped"');
    expect(a).not.toContain("main-not-run");
  });
  it("Faz 13'te ek tarama koşsa da atlama olayı aynen (güvenlik boşluğu)", async () => {
    await runner(13, "true").run();
    const a = await audit();
    expect(a).toContain('"phase-13-skipped"');
    expect(a).not.toContain("main-not-run");
  });
});

describe("hüküm", () => {
  const ev = (phase: number, event: string, detail?: string): AuditEvent =>
    ({ ts: 1, phase, event, caller: "mycl-orchestrator", ...(detail !== undefined ? { detail } : {}) }) as AuditEvent;
  it("bilgi olayı hükümde atlama gibi okunur (eski sırayla aynı sonuç)", () => {
    const old = [ev(12, "perf-fail"), ev(12, "phase-12-skipped", "missing_command"), ev(12, "phase-12-complete")];
    const now = [ev(12, "perf-fail"), ev(12, "phase-12-main-not-run", "missing_command measured_by=x"), ev(12, "phase-12-complete")];
    expect(lastOutcomeByPhase(now).gateFailures.map((f) => f.phase)).toEqual(lastOutcomeByPhase(old).gateFailures.map((f) => f.phase));
    const resolved = [ev(12, "bundle-budget-fail"), ev(12, "bundle-budget-pass"), ev(12, "phase-12-main-not-run", "x"), ev(12, "phase-12-covered-by-extras", "bundle-budget"), ev(12, "phase-12-complete")];
    expect(lastOutcomeByPhase(resolved).gateFailures).toEqual([]);
  });
});
