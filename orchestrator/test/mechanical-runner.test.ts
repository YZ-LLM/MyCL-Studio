// mechanical-runner — missing command davranışı + pass/fail testleri.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  collectToolGaps,
  MechanicalRunnerBase,
  expandFilesPlaceholder,
  resolveMechanicalCmd,
  shellQuote,
  isNotApplicableSkip,
  isToolInstallableSkip,
  classifyProfileNullDetail,
  isRedundantGateCommand,
  shouldAnnounceSkip,
  clearAnnouncedSkip,
  isTestScanSpec,
  envSignatureExcerpt,
  buildFailureReason,
  buildScriptMissing,
  buildToolMissing,
  collectToolGaps as collectToolGapsP62,
  missingCommandSkipMessage,
} from "../src/base/mechanical-runner.js";
import { getSpec } from "../src/phase-registry.js";
import { writeFile } from "node:fs/promises";
import { _clearProfileCache } from "../src/profile-loader.js";
import type { State } from "../src/types.js";

let projectRoot: string;

function fakeState(): State {
  return {
    current_phase: 11,
    session_id: "test",
    spec_approved: false,
    project_root: projectRoot,
    created_at: 0,
    updated_at: 0,
  };
}

beforeEach(async () => {
  projectRoot = await mkdtemp(join(tmpdir(), "mycl-mech-"));
});

afterEach(async () => {
  await rm(projectRoot, { recursive: true, force: true });
});

describe("MechanicalRunnerBase", () => {
  it("returns pass on exit 0", async () => {
    const runner = new MechanicalRunnerBase({
      tag: "test-pass",
      phaseId: 10,
      state: fakeState(),
      mechanical: { scan_cmd: "true", max_rescans: 0, skip_unless: "always" },
      pass_event: "lint-pass",
    });
    const out = await runner.run();
    expect(out.kind).toBe("pass");
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit).toContain("lint-pass");
  });

  it("returns fail on non-zero exit when no fix_cmd", async () => {
    const runner = new MechanicalRunnerBase({
      tag: "test-fail",
      phaseId: 10,
      state: fakeState(),
      mechanical: { scan_cmd: "false", max_rescans: 0, skip_unless: "always" },
      pass_event: "lint-pass",
      fail_event: "lint-fail",
    });
    const out = await runner.run();
    expect(out.kind).toBe("fail");
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit).toContain("lint-fail");
  });

  it("returns skipped when scan_cmd is unknown (exit 127)", async () => {
    const runner = new MechanicalRunnerBase({
      tag: "test-missing",
      phaseId: 10,
      state: fakeState(),
      mechanical: {
        scan_cmd: "nonexistent-cmd-xyz",
        max_rescans: 0,
        skip_unless: "always",
      },
      pass_event: "lint-pass",
    });
    const out = await runner.run();
    expect(out.kind).toBe("skipped");
    if (out.kind === "skipped") {
      expect(out.reason).toBe("missing_command");
    }
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit).toContain("phase-10-skipped");
    expect(audit).toContain("missing_command");
  });

  it("returns skipped when npm script is missing (Missing script in stderr)", async () => {
    // Fake bir komutla stderr'e "Missing script:" yaz — bunu missing kabul edelim.
    // Bash heredoc + >&2 ile stderr'e push.
    const runner = new MechanicalRunnerBase({
      tag: "test-missing-script",
      phaseId: 11,
      state: fakeState(),
      mechanical: {
        scan_cmd: "bash -c 'echo \"npm error Missing script: lint\" >&2; exit 1'",
        max_rescans: 0,
        skip_unless: "always",
      },
      pass_event: "simplify-pass",
    });
    const out = await runner.run();
    expect(out.kind).toBe("skipped");
  });
});

describe("MechanicalRunnerBase · extra_scans", () => {
  it("happy path: scan + 1 extra → both pass; audit has both events", async () => {
    const runner = new MechanicalRunnerBase({
      tag: "test-extra-pass",
      phaseId: 13,
      state: fakeState(),
      mechanical: {
        scan_cmd: "true",
        max_rescans: 0,
        skip_unless: "always",
        extra_scans: [{ name: "semgrep", cmd: "true" }],
      },
      pass_event: "security-pass",
      fail_event: "security-fail",
    });
    const out = await runner.run();
    expect(out.kind).toBe("pass");
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit).toContain("security-pass");
    expect(audit).toContain("semgrep-pass");
  });

  it("scan pass but extra fail → final kind=fail, both events audited", async () => {
    const runner = new MechanicalRunnerBase({
      tag: "test-extra-fail",
      phaseId: 13,
      state: fakeState(),
      mechanical: {
        scan_cmd: "true",
        max_rescans: 0,
        skip_unless: "always",
        extra_scans: [{ name: "semgrep", cmd: "false" }],
      },
      pass_event: "security-pass",
      fail_event: "security-fail",
    });
    const out = await runner.run();
    expect(out.kind).toBe("fail");
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit).toContain("security-pass");
    expect(audit).toContain("semgrep-fail");
  });

  it("extra with missing command → skipped event, scan pass not affected", async () => {
    const runner = new MechanicalRunnerBase({
      tag: "test-extra-missing",
      phaseId: 13,
      state: fakeState(),
      mechanical: {
        scan_cmd: "true",
        max_rescans: 0,
        skip_unless: "always",
        extra_scans: [
          { name: "semgrep", cmd: "definitely-not-a-real-binary-xyz-123" },
        ],
      },
      pass_event: "security-pass",
    });
    const out = await runner.run();
    expect(out.kind).toBe("pass");
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit).toContain("security-pass");
    expect(audit).toContain("semgrep-skipped");
  });

  it("extra tool_error_codes exit (semgrep crash=2) → skipped, bulgu/fail DEĞİL", async () => {
    // Güvenlik-baseline Unit 3: bozuk custom kural / uyumsuz araç sürümü exit 2
    // verir → yanlış-blocking yapmasın → skip. scan pass etkilenmez.
    const runner = new MechanicalRunnerBase({
      tag: "test-tool-error",
      phaseId: 13,
      state: fakeState(),
      mechanical: {
        scan_cmd: "true",
        max_rescans: 0,
        skip_unless: "always",
        extra_scans: [{ name: "semgrep-secrets", cmd: "exit 2", tool_error_codes: [2] }],
      },
      pass_event: "security-pass",
    });
    const out = await runner.run();
    expect(out.kind).toBe("pass");
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit).toContain("semgrep-secrets-skipped");
  });

  it("exit kodu tool_error_codes'ta DEĞİLSE (gerçek bulgu=1) → fail kalır", async () => {
    const runner = new MechanicalRunnerBase({
      tag: "test-tool-error-1",
      phaseId: 13,
      state: fakeState(),
      mechanical: {
        scan_cmd: "true",
        max_rescans: 0,
        skip_unless: "always",
        // exit 1 (gerçek bulgu) tool_error_codes:[2]'de yok → fail (blocking) kalır.
        extra_scans: [{ name: "semgrep-secrets", cmd: "false", tool_error_codes: [2] }],
      },
      pass_event: "security-pass",
      fail_event: "security-fail",
    });
    const out = await runner.run();
    expect(out.kind).toBe("fail");
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit).toContain("semgrep-secrets-fail");
  });

  it("extra with require_file missing → skipped event (missing_file)", async () => {
    const runner = new MechanicalRunnerBase({
      tag: "test-require-file",
      phaseId: 17,
      state: fakeState(),
      mechanical: {
        scan_cmd: "true",
        max_rescans: 0,
        skip_unless: "always",
        extra_scans: [
          {
            name: "k6",
            cmd: "true",
            require_file: "loadtest.js",
          },
        ],
      },
      pass_event: "load-pass",
    });
    const out = await runner.run();
    expect(out.kind).toBe("pass");
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit).toContain("load-pass");
    expect(audit).toContain("k6-skipped");
    expect(audit).toContain("missing_file");
  });

  it("multiple extras: one pass + one fail → final kind=fail", async () => {
    const runner = new MechanicalRunnerBase({
      tag: "test-multi-extra",
      phaseId: 13,
      state: fakeState(),
      mechanical: {
        scan_cmd: "true",
        max_rescans: 0,
        skip_unless: "always",
        extra_scans: [
          { name: "semgrep", cmd: "true" },
          { name: "snyk", cmd: "false" },
        ],
      },
      pass_event: "security-pass",
      fail_event: "security-fail",
    });
    const out = await runner.run();
    expect(out.kind).toBe("fail");
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit).toContain("semgrep-pass");
    expect(audit).toContain("snyk-fail");
  });

  it("scan_cmd skipped → extras not run (no audit entries for them)", async () => {
    const runner = new MechanicalRunnerBase({
      tag: "test-scan-skip",
      phaseId: 13,
      state: fakeState(),
      mechanical: {
        scan_cmd: "definitely-not-a-real-binary-xyz-123",
        max_rescans: 0,
        skip_unless: "always",
        extra_scans: [{ name: "semgrep", cmd: "true" }],
      },
      pass_event: "security-pass",
    });
    const out = await runner.run();
    expect(out.kind).toBe("skipped");
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit).toContain("phase-13-skipped");
    expect(audit).not.toContain("semgrep-pass");
  });
});

describe("resolveMechanicalCmd (v15.0 Batch A)", () => {
  beforeEach(() => _clearProfileCache());

  function stateWith(stack: State["stack"], pt?: State["project_type"]): State {
    return {
      current_phase: 11,
      session_id: "test",
      spec_approved: false,
      project_root: "/tmp",
      created_at: 0,
      updated_at: 0,
      stack,
      project_type: pt,
    };
  }

  it("string spec → returned as-is (backward-compat)", async () => {
    const r = await resolveMechanicalCmd("npm test", stateWith("node-npm"));
    expect(r).toBe("npm test");
  });

  it("profile_key + node-npm stack → npm command from profile", async () => {
    const r = await resolveMechanicalCmd(
      { type: "profile_key", key: "lint" },
      stateWith("node-npm"),
    );
    expect(r).toBe("npm run lint");
  });

  it("profile_key + python-uv stack → uv command from profile", async () => {
    const r = await resolveMechanicalCmd(
      { type: "profile_key", key: "lint" },
      stateWith("python-uv"),
    );
    expect(r).toBe("uv run ruff check .");
  });

  it("profile_key + lint_fix → fix variant from profile", async () => {
    const r = await resolveMechanicalCmd(
      { type: "profile_key", key: "lint_fix" },
      stateWith("node-npm"),
    );
    expect(r).toBe("npm run lint -- --fix");
  });

  it("profile_key + stack with no profile file → null (skip)", async () => {
    // unknown.json kasten yok — stack="unknown" durumunda profil yüklenmez.
    const r = await resolveMechanicalCmd(
      { type: "profile_key", key: "lint" },
      stateWith("unknown"),
    );
    expect(r).toBeNull();
  });

  it("profile_key + key undefined in profile → null", async () => {
    // python-uv "build": null
    const r = await resolveMechanicalCmd(
      { type: "profile_key", key: "build" },
      stateWith("python-uv"),
    );
    expect(r).toBeNull();
  });

  it("profile_key + state.stack undefined → null", async () => {
    const r = await resolveMechanicalCmd(
      { type: "profile_key", key: "lint" },
      stateWith(undefined),
    );
    expect(r).toBeNull();
  });

  it("project_type spec → resolves e2e command for stack+type", async () => {
    const r = await resolveMechanicalCmd(
      { type: "project_type", which: "e2e" },
      stateWith("node-npm", "web"),
    );
    // v15.7 (2026-05-28): --headed flag eklendi (headed mode garantisi).
    expect(r).toBe("npx --no-install playwright test --headed");
  });

  it("project_type spec + library → null (explicit no runner)", async () => {
    const r = await resolveMechanicalCmd(
      { type: "project_type", which: "e2e" },
      stateWith("node-npm", "library"),
    );
    expect(r).toBeNull();
  });

  // load bloğu: Faz 17 artık sızma testi (pentest) — scan_cmd bypass edilir. Aşağıdaki
  // üç test yük komutunun koşumunu değil, generic project_type çözümleme sözleşmesini kilitler.
  it("project_type spec: load bloğu + web → k6 (node-npm)", async () => {
    const r = await resolveMechanicalCmd(
      { type: "project_type", which: "load" },
      stateWith("node-npm", "web"),
    );
    expect(r).toBe("k6 run loadtest.js");
  });

  it("project_type spec: load bloğu + library → null (no load test)", async () => {
    const r = await resolveMechanicalCmd(
      { type: "project_type", which: "load" },
      stateWith("node-npm", "library"),
    );
    expect(r).toBeNull();
  });

  it("project_type spec: load bloğu + api (python-uv) → locust", async () => {
    const r = await resolveMechanicalCmd(
      { type: "project_type", which: "load" },
      stateWith("python-uv", "api"),
    );
    expect(r).toContain("locust");
  });

  it("project_type spec + project_type undefined → default fallback", async () => {
    // QC E: state.project_type undefined → resolveMechanicalCmd "unknown"a
    // dönüştürür → resolveProjectTypeCommand "unknown" key'i yok → default
    // fallback'a düşer. node-npm e2e.default = "npm run test:e2e".
    const r = await resolveMechanicalCmd(
      { type: "project_type", which: "e2e" },
      stateWith("node-npm", undefined),
    );
    expect(r).toBe("npm run test:e2e");
  });
});

describe("MechanicalRunnerBase profile_key integration (v15.0 Batch A)", () => {
  beforeEach(() => _clearProfileCache());

  it("profile_key spec + state.stack undefined → skip with profile_resolve_null", async () => {
    const state: State = {
      current_phase: 11,
      session_id: "test",
      spec_approved: false,
      project_root: projectRoot,
      created_at: 0,
      updated_at: 0,
      // stack undefined — profile_key resolve null döner
    };
    const runner = new MechanicalRunnerBase({
      tag: "test-profile-skip",
      phaseId: 10,
      state,
      mechanical: {
        scan_cmd: { type: "profile_key", key: "lint" },
        max_rescans: 0,
        skip_unless: "always",
      },
      pass_event: "lint-pass",
    });
    const out = await runner.run();
    expect(out.kind).toBe("skipped");
    if (out.kind === "skipped") {
      expect(out.reason).toBe("profile_resolve_null");
    }
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit).toContain("phase-10-skipped");
    // QC B fix: stack undefined → audit "stack_not_detected" yazıyor; outcome
    // reason hâlâ "profile_resolve_null" ama detail kullanıcı için netleşti.
    expect(audit).toContain("stack_not_detected");
  });

  it("project_type spec (Faz 17 E2E) + library → skip (no E2E for library)", async () => {
    // v15.0 Batch B: Faz 17 e2e project_type-aware. library projeleri için
    // node-npm.json'da `library: null` → null resolve → phase skip.
    const state: State = {
      current_phase: 17,
      session_id: "test",
      spec_approved: false,
      project_root: projectRoot,
      created_at: 0,
      updated_at: 0,
      stack: "node-npm",
      project_type: "library",
    };
    const runner = new MechanicalRunnerBase({
      tag: "test-e2e-library-skip",
      phaseId: 16,
      state,
      mechanical: {
        scan_cmd: { type: "project_type", which: "e2e" },
        max_rescans: 0,
        skip_unless: "has_ui",
      },
      pass_event: "e2e-pass",
    });
    const out = await runner.run();
    expect(out.kind).toBe("skipped");
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit).toContain("phase-16-skipped");
  });

  it("profile_key spec + valid stack → resolves and executes (echo as lint)", async () => {
    // node-npm profile'ında lint = "npm run lint". Bunu mock'lamak yerine
    // null profile case'i zaten kapatıyor. Burada literal'in profile_key ile
    // aynı çalıştığını doğrula: state.stack="node-npm" + key="lint" → komut
    // resolve olur; (npm run lint kullanıcı projesi olmadan fail eder ama
    // resolveMechanicalCmd unit testi zaten doğru komut döndüğünü teyit etti).
    // Burası end-to-end skip yolu test ediliyor — resolve path'i yeşil.
    const state: State = {
      current_phase: 11,
      session_id: "test",
      spec_approved: false,
      project_root: projectRoot,
      created_at: 0,
      updated_at: 0,
      stack: "node-npm",
    };
    const runner = new MechanicalRunnerBase({
      tag: "test-profile-exec",
      phaseId: 10,
      state,
      mechanical: {
        scan_cmd: { type: "profile_key", key: "lint" },
        max_rescans: 0,
        skip_unless: "always",
      },
      pass_event: "lint-pass",
      fail_event: "lint-fail",
    });
    const out = await runner.run();
    // npm run lint package.json olmadığı için "missing_command" (Missing script veya enoent)
    // önemli olan: skipped (profile_resolve_null DEĞİL — komut resolve oldu, çalıştı, eksik
    // yapılandırma nedeniyle skip oldu — Faz 11 atlandı)
    expect(["skipped", "fail"]).toContain(out.kind);
  });
});

describe("resolveMechanicalCmd · scoped (v15.9)", () => {
  beforeEach(() => _clearProfileCache());
  function stateWith(stack: State["stack"]): State {
    return {
      current_phase: 10,
      session_id: "test",
      spec_approved: false,
      project_root: "/tmp",
      created_at: 0,
      updated_at: 0,
      stack,
    };
  }

  it("scoped_key + scope dolu → değişen dosyalara daralır (node eslint)", async () => {
    const r = await resolveMechanicalCmd(
      { type: "profile_key", key: "lint", scoped_key: "lint_scoped" },
      stateWith("node-npm"),
      ["src/a.ts", "src/b.ts"],
    );
    expect(r).toBe("npx --no-install eslint 'src/a.ts' 'src/b.ts'");
  });

  it("scope BOŞ → tüm-proje fallback (key)", async () => {
    const r = await resolveMechanicalCmd(
      { type: "profile_key", key: "lint", scoped_key: "lint_scoped" },
      stateWith("node-npm"),
      [],
    );
    expect(r).toBe("npm run lint");
  });

  it("changedScope verilmedi → tüm-proje fallback", async () => {
    const r = await resolveMechanicalCmd(
      { type: "profile_key", key: "lint", scoped_key: "lint_scoped" },
      stateWith("python-uv"),
    );
    expect(r).toBe("uv run ruff check .");
  });

  it("profil scoped_key taşımıyor (rust) → tüm-proje fallback", async () => {
    const r = await resolveMechanicalCmd(
      { type: "profile_key", key: "lint", scoped_key: "lint_scoped" },
      stateWith("rust"),
      ["src/main.rs"],
    );
    // rust profilinde lint_scoped yok → key "lint" (tüm-proje) döner (veya null)
    expect(r === null || !r.includes("{files}")).toBe(true);
    expect(r === null || !r.includes("src/main.rs")).toBe(true);
  });

  it("python-uv scoped → ruff {files}", async () => {
    const r = await resolveMechanicalCmd(
      { type: "profile_key", key: "lint", scoped_key: "lint_scoped" },
      stateWith("python-uv"),
      ["app/main.py"],
    );
    expect(r).toBe("uv run ruff check 'app/main.py'");
  });
});

describe("shellQuote + expandFilesPlaceholder", () => {
  it("shellQuote basit + boşluklu + tek-tırnaklı yol", () => {
    expect(shellQuote("src/a.ts")).toBe("'src/a.ts'");
    expect(shellQuote("dir with space/a.ts")).toBe("'dir with space/a.ts'");
    expect(shellQuote("it's.ts")).toBe("'it'\\''s.ts'");
  });

  it("expandFilesPlaceholder {files}'ı quote'lu yollarla genişletir", () => {
    expect(expandFilesPlaceholder("eslint {files}", ["a.ts", "b.ts"])).toBe(
      "eslint 'a.ts' 'b.ts'",
    );
  });

  it("injection denemesi quote içinde kalır (güvenlik)", () => {
    const r = expandFilesPlaceholder("eslint {files}", ["a.ts; rm -rf /"]);
    expect(r).toBe("eslint 'a.ts; rm -rf /'");
  });
});

// Fix 2 (YZLLM 2026-07-01, "sarı olanların sebebi"): skip N/A ↔ doğrulanmadı ayrımı.
describe("isNotApplicableSkip (skip sınıflandırma)", () => {
  it("KAVRAMSAL-N/A reason'ları true (TS aracı non-TS projesinde)", () => {
    expect(isNotApplicableSkip("ts_tool_js_project")).toBe(true);
    expect(isNotApplicableSkip("ts_tool_not_applicable")).toBe(true);
    // detail formatı "<reason> cmd=..." → ilk kelimeden çözer.
    expect(isNotApplicableSkip('ts_tool_js_project cmd="npx ts-prune"')).toBe(true);
  });
  it("araç-eksik/stub/bozuk/profil-null → false (sarı 'DOĞRULANMADI' kalır — false-green önleme)", () => {
    // MAHKEME: profile_resolve_null N/A DEĞİL (Faz 13 security:null → güvenlik taranmadı, gap).
    expect(isNotApplicableSkip("profile_resolve_null")).toBe(false);
    expect(isNotApplicableSkip("missing_command")).toBe(false);
    expect(isNotApplicableSkip("stub_script")).toBe(false);
    expect(isNotApplicableSkip("mycl_tool_broken")).toBe(false);
    expect(isNotApplicableSkip("missing_file")).toBe(false);
    expect(isNotApplicableSkip(undefined)).toBe(false);
    expect(isNotApplicableSkip("")).toBe(false);
  });
});

// YZLLM 2026-07-24 ("aracı eklemeye karar vermesi gerekiyordu ve ekleyip çalıştırması gerekiyordu"):
// hangi skip'ler kuyruğa "aracı kur + gate'i koştur" işi açar.
describe("isToolInstallableSkip (araç kurulumuyla oto-çözülebilir skip)", () => {
  it("missing_command + stub_script → true (detail 'reason cmd=...' formatıyla da)", () => {
    expect(isToolInstallableSkip("missing_command")).toBe(true);
    expect(isToolInstallableSkip('missing_command cmd="npx lighthouse"')).toBe(true);
    expect(isToolInstallableSkip('stub_script cmd="echo ok"')).toBe(true);
  });
  it("MyCL'in kendi bug'ı / iptal / profil-null / N/A / boş → false (iş AÇILMAZ)", () => {
    expect(isToolInstallableSkip("mycl_tool_broken")).toBe(false); // MyCL paketleme bug'ı — proje işi değil
    expect(isToolInstallableSkip("aborted")).toBe(false); // kullanıcı iptali
    expect(isToolInstallableSkip("ts_tool_js_project")).toBe(false); // N/A sınıfı
    expect(isToolInstallableSkip(undefined)).toBe(false);
    expect(isToolInstallableSkip("")).toBe(false);
  });

  // 2026-08-03: profilde komutun BOŞ olması iki ayrı şeydi ve ikisi de sessizce "iş açma" sayılıyordu.
  // Artık gerekçe (command_gaps) ayırıyor: kapsanan boşluk nötr, gerekçesiz boşluk GERÇEK eksik.
  it("profil boşluğu: gerekçesiz → iş AÇILIR, başka tarayıcı kapsıyorsa → açılmaz", () => {
    // Gerekçe yok (profil eksik) → gerçek boşluk.
    expect(isToolInstallableSkip('profile_resolve_null stack="python-pip"')).toBe(true);
    // Gerekçe var ama hiçbir tarayıcı kapsamıyor → yine gerçek boşluk (dürüst sarı + iş).
    expect(isToolInstallableSkip("profile_resolve_null gap=arac_yok covered=0")).toBe(true);
    // Gerekçe var + başka tarayıcı kapsıyor (örn. bağımlılık zafiyeti osv-scanner'da) → nötr, iş yok.
    expect(isToolInstallableSkip("profile_resolve_null gap=ekosistem_araci_yok covered=1")).toBe(false);
  });

  it("classifyProfileNullDetail: kapsama sayısı kararı belirler", () => {
    expect(classifyProfileNullDetail("profile_resolve_null gap=x covered=2")).toBe("not_applicable");
    expect(classifyProfileNullDetail("profile_resolve_null gap=x covered=0")).toBe("installable_gap");
    expect(classifyProfileNullDetail('profile_resolve_null stack="go"')).toBe("installable_gap");
  });
});

// OE denetimi 2026-07-29 (canlı cave kanıtı: "Faz 12 atlandı" 40 iterasyon aynı mesaj): değişmeyen
// skip mesajı aynı neden sürdükçe BİR kez chat'e yazılır; gate gerçekten koşunca kayıt sıfırlanır.
describe("shouldAnnounceSkip / clearAnnouncedSkip (skip mesajı tekrar kesme)", () => {
  it("ilk görüş → true; aynı neden tekrar → false (mesaj bir kez)", () => {
    const key = "/p1|12|main";
    expect(shouldAnnounceSkip(key, "missing_command")).toBe(true);
    expect(shouldAnnounceSkip(key, "missing_command")).toBe(false);
    expect(shouldAnnounceSkip(key, "missing_command")).toBe(false);
  });
  it("neden değişirse yeniden duyurulur", () => {
    const key = "/p2|13|extra:gitleaks";
    expect(shouldAnnounceSkip(key, "missing_command")).toBe(true);
    expect(shouldAnnounceSkip(key, "tool_error")).toBe(true); // araç kuruldu ama bozuk çıktı — farklı durum
  });
  it("gate gerçekten koşunca (clear) sonraki skip yeniden duyurulur — araç sonradan bozulma senaryosu", () => {
    const key = "/p3|10|main";
    expect(shouldAnnounceSkip(key, "missing_command")).toBe(true);
    clearAnnouncedSkip(key); // araç kuruldu, tarama koştu
    expect(shouldAnnounceSkip(key, "missing_command")).toBe(true); // araç kaldırıldı → tekrar görünür
  });
  it("farklı proje/faz/kapsam anahtarları bağımsız", () => {
    expect(shouldAnnounceSkip("/pA|12|main", "missing_command")).toBe(true);
    expect(shouldAnnounceSkip("/pB|12|main", "missing_command")).toBe(true);
    expect(shouldAnnounceSkip("/pA|14|main", "missing_command")).toBe(true);
    expect(shouldAnnounceSkip("/pA|12|extra:semgrep", "missing_command")).toBe(true);
  });
});

// 2026-08-03: MyCL'in KENDİ şablonu codegen'e `"perf": "npm run build"` yazmayı zorunlu tutuyordu →
// performans kapısı yalnız build'i tekrar çalıştırıyordu (ölçüm değil). isStubGateCommand bunu
// yakalamıyordu (yalnız echo desenini biliyor).
describe("isRedundantGateCommand (anlamsız eşitlik stub'ı)", () => {
  it("CANLI VAKA: perf script'i build'i çağırıyorsa yakalanır", () => {
    const r = isRedundantGateCommand({
      resolved: "npm run perf",
      siblings: { build: "npm run build", test: "npm test" },
      manifestScripts: { perf: "npm run build", build: "vite build", test: "vitest run" },
    });
    expect(r).toEqual({ redundant: true, sameAs: "build" });
  });

  it("gerçek ölçüm aracı yakalanmaz (yanlış alarm yok)", () => {
    expect(
      isRedundantGateCommand({
        resolved: "cargo bench",
        siblings: { build: "cargo build --release", test: "cargo test" },
      }).redundant,
    ).toBe(false);
  });

  it("boşluk/paket yöneticisi farkı sonucu değiştirmez", () => {
    const r = isRedundantGateCommand({
      resolved: "pnpm  run   perf",
      siblings: { build: "pnpm run build" },
      manifestScripts: { perf: "vite  build", build: "vite build" },
    });
    expect(r.redundant).toBe(true);
  });

  it("manifest yoksa doğrudan komutlar karşılaştırılır", () => {
    expect(
      isRedundantGateCommand({ resolved: "go build ./...", siblings: { build: "go build ./..." } }).redundant,
    ).toBe(true);
    expect(
      isRedundantGateCommand({ resolved: "go test -bench=.", siblings: { build: "go build ./..." } }).redundant,
    ).toBe(false);
  });

  it("anlamsız komut otomatik 'gerçek ölçüm ekle' işi açar", () => {
    expect(isToolInstallableSkip("redundant_gate_command sameAs=build")).toBe(true);
  });
});

// ADLİ ÖZ DENETİM BULGUSU (2026-09-10): eksik araç tespiti yalnız FAZ seviyesinde yapılıyordu.
// Bir fazın ek taramalarından biri eksikse faz yine tamamlanıyor (öteki tarayıcılar koşuyor) →
// `phase-N-skipped` hiç yazılmıyor → eksik araç "aracı kur" işine HİÇ ulaşmıyordu.
// CANLI KANIT: cave'de `gitleaks-skipped` 47 kez yazılmış, 0 kez koşmuş, hiç iş açılmamış ve araç
// bugün hâlâ kurulu değil. Boşluk fazda değil, tespitin granülerliğindeydi.
describe("collectToolGaps (tarayıcı seviyesi eksik araç)", () => {
  const ev = (event: string, phase: number, detail?: string) => ({ event, phase, detail });

  it("CANLI DURUM: faz tamamlanmışken eksik tarayıcı yine de yakalanır", () => {
    const g = collectToolGaps([
      ev("semgrep-pass", 13),
      ev("gitleaks-skipped", 13, 'missing_command cmd="gitleaks detect --source src/"'),
      ev("phase-13-complete", 13),
    ]);
    expect([...g.keys()]).toEqual(["gitleaks"]);
    expect(g.get("gitleaks")?.phase).toBe(13);
  });

  it("YANLIŞ ALARM YOK: kurulumla çözülemeyen atlama boşluk sayılmaz", () => {
    const g = collectToolGaps([
      ev("ts-prune-skipped", 11, "ts_tool_js_project"),
      ev("bir-sey-skipped", 12, "aborted"),
      ev("baska-skipped", 12, "mycl_tool_broken"),
    ]);
    expect(g.size).toBe(0);
  });

  it("faz atlamaları ve gerçek uygulama kapısı BURADA ele alınmaz (kendi yolları var)", () => {
    const g = collectToolGaps([
      ev("phase-12-skipped", 12, 'missing_command cmd="npm run perf"'),
      ev("realapp-verify-skipped", 16, "missing_command"),
    ]);
    expect(g.size).toBe(0);
  });

  it("fazın KENDİSİ zaten boşluk olarak açıldıysa çift iş açılmaz", () => {
    const events = [ev("gitleaks-skipped", 13, "missing_command")];
    expect(collectToolGaps(events).size).toBe(1);
    expect(collectToolGaps(events, new Set([13])).size).toBe(0);
  });

  it("aynı araç birden çok kez atlansa da TEK kayıt (47 tekrar → 1 iş)", () => {
    const tekrar = Array.from({ length: 47 }, () => ev("gitleaks-skipped", 13, "missing_command"));
    expect(collectToolGaps(tekrar).size).toBe(1);
  });

  it("detay taşınır (iş metnine beklenen komut girebilsin)", () => {
    const g = collectToolGaps([ev("gitleaks-skipped", 13, 'missing_command cmd="gitleaks detect"')]);
    expect(g.get("gitleaks")?.detail).toContain('cmd="gitleaks detect"');
  });

  it("detay yoksa/nesne değilse boşluk sayılmaz (kanıtsız iş açma)", () => {
    expect(collectToolGaps([{ event: "gitleaks-skipped", phase: 13 }]).size).toBe(0);
  });
});

describe("isTestScanSpec (2026-11-28)", () => {
  it("yalnız profilin test / integration anahtarı test fazıdır", () => {
    expect(isTestScanSpec({ type: "profile_key", key: "test", scoped_key: "test_scoped" })).toBe(true);
    expect(isTestScanSpec({ type: "profile_key", key: "integration" })).toBe(true);
    expect(isTestScanSpec({ type: "profile_key", key: "lint" })).toBe(false);
    expect(isTestScanSpec("npm test")).toBe(false);
  });
});

describe("envSignatureExcerpt (2026-11-28)", () => {
  it("sütun 120'den sonraki imzayı içeren parçayı verir", () => {
    const line = '{"level":50,"msg":"' + "x".repeat(200) + '","err":{"code":"ECONNREFUSED"}}';
    const part = envSignatureExcerpt(line, (s) => /ECONNREFUSED/.test(s));
    expect(part).toContain("ECONNREFUSED");
    expect(part.length).toBeLessThanOrEqual(160);
  });
  it("kısa satır aynen döner", () => {
    expect(envSignatureExcerpt("connect ECONNREFUSED", () => true)).toBe("connect ECONNREFUSED");
  });
});


// PROMPT 42: boru hattında eksik güvenlik aracı atlanıyordu; kurucu yalnız 🛡️ butonundaydı. Kurucu enjekte edilir.
describe("MechanicalRunnerBase · eksik güvenlik aracını kur, taramayı yeniden koş", () => {
  const mk = (installer: import("../src/base/mechanical-runner.js").ToolInstaller, cmd: string) =>
    new MechanicalRunnerBase({
      tag: "test-tool-install",
      phaseId: 13,
      state: fakeState(),
      mechanical: { scan_cmd: "true", max_rescans: 0, skip_unless: "always", extra_scans: [{ name: "semgrep", cmd }] },
      pass_event: "security-pass",
      fail_event: "security-fail",
      toolInstaller: installer,
    });

  it("araç yok ve tarifte → kurucu bir kez, tarama yeniden koşar ve geçer", async () => {
    const mark = join(projectRoot, "installed.mark");
    const cmd = `sh -c 'test -f "${mark}" && exit 0 || exit 127'`;
    let calls = 0;
    const out = await mk(
      {
        toolFor: () => "semgrep",
        ensure: async (bin, onAttempt) => {
          calls++;
          await (await import("node:fs/promises")).writeFile(mark, "x");
          await onAttempt(bin, true);
          return true;
        },
      },
      cmd,
    ).run();
    expect(calls).toBe(1);
    expect(out.kind).toBe("pass");
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit).toContain("security-tool-install");
    expect(audit).toContain("semgrep-pass");
    expect(audit).not.toContain("semgrep-skipped");
  });

  it("kurulum düştü → atlama (install_failed ayrıntısı), tarama yeniden koşmaz", async () => {
    let calls = 0;
    const out = await mk(
      { toolFor: () => "semgrep", ensure: async () => { calls++; return false; } },
      "sh -c 'exit 127'",
    ).run();
    expect(calls).toBe(1);
    expect(out.kind).toBe("pass"); // ek tarama atlaması ana kapıyı düşürmez (eski davranış)
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit).toContain("semgrep-skipped");
    expect(audit).toContain("install_failed=semgrep");
  });

  it("tarifte olmayan araç → kurucu çağrılmaz, eski atlama", async () => {
    let calls = 0;
    await mk({ toolFor: () => null, ensure: async () => { calls++; return true; } }, "sh -c 'exit 127'").run();
    expect(calls).toBe(0);
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit).toContain("semgrep-skipped");
    expect(audit).not.toContain("install_failed");
  });
});

// Prompt 62: koşu 49-55'in beşinde de Faz 12 paket boyutu ölçümü "build çıktısı bulunamadı" diye atlandı; boru hattında
// hiçbir faz projeyi derlemiyordu. Faz 12 ölçümlerden önce profilin `build` komutunu koşar.
describe("MechanicalRunnerBase — ölçümlerden önce derleme (build_before_scans)", () => {
  const npmState = (): State => ({ ...fakeState(), current_phase: 12, stack: "node-npm" }) as State;
  const pkg = (build: string) =>
    writeFile(join(projectRoot, "package.json"), JSON.stringify({ name: "p", version: "1.0.0", scripts: { build } }));

  it("Faz 12 tanımı ölçümlerden önce derlemeyi içeriyor", () => {
    expect(getSpec(12)?.mechanical_config?.build_before_scans).toBe(true);
  });

  it("derleme geçer → ölçümler koşar; denetimde build-pass ölçümden önce", async () => {
    await pkg("echo built");
    const runner = new MechanicalRunnerBase({
      tag: "phase-12",
      phaseId: 12,
      state: npmState(),
      mechanical: { scan_cmd: "true", max_rescans: 0, skip_unless: "always", build_before_scans: true },
      pass_event: "perf-pass",
    });
    const out = await runner.run();
    expect(out.kind).toBe("pass");
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit.indexOf("build-pass")).toBeGreaterThanOrEqual(0);
    expect(audit.indexOf("build-pass")).toBeLessThan(audit.indexOf("perf-pass"));
  });

  it("derleme düşer → faz düşer, neden derleme çıktısını taşır, ölçüm koşmaz", async () => {
    await pkg("echo boom-build-error && exit 3");
    const runner = new MechanicalRunnerBase({
      tag: "phase-12",
      phaseId: 12,
      state: npmState(),
      mechanical: { scan_cmd: "true", max_rescans: 0, skip_unless: "always", build_before_scans: true },
      pass_event: "perf-pass",
    });
    const out = await runner.run();
    expect(out.kind).toBe("fail");
    expect(out.kind === "fail" && out.stderr).toContain("build failed (`npm run build`");
    expect(out.kind === "fail" && out.stderr).toContain("boom-build-error");
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit).toContain("build-fail");
    expect(audit).not.toContain("perf-pass");
  });

  it("profilde build yok (stack bilinmiyor) → görünür atlama, ölçümler yine koşar", async () => {
    const runner = new MechanicalRunnerBase({
      tag: "phase-12",
      phaseId: 12,
      state: fakeState(),
      mechanical: { scan_cmd: "true", max_rescans: 0, skip_unless: "always", build_before_scans: true },
      pass_event: "perf-pass",
    });
    const out = await runner.run();
    expect(out.kind).toBe("pass");
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit).toContain("build-skipped");
    expect(audit).toContain("profile_build_undefined");
  });

  it("bayrak yoksa derleme koşmaz (öteki fazlar aynen)", async () => {
    await pkg("echo boom && exit 3");
    const runner = new MechanicalRunnerBase({
      tag: "phase-10",
      phaseId: 10,
      state: npmState(),
      mechanical: { scan_cmd: "true", max_rescans: 0, skip_unless: "always" },
      pass_event: "lint-pass",
    });
    expect((await runner.run()).kind).toBe("pass");
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit).not.toContain("build-");
  });

  it("buildFailureReason: komut, çıkış kodu ve çıktının sonu (uzun çıktı kırpılır)", () => {
    const r = buildFailureReason("npm run build", 1, "x".repeat(5000), "ERROR: cannot resolve './App'");
    expect(r.startsWith("build failed (`npm run build`, exit 1) — the production build is broken")).toBe(true);
    expect(r).toContain("ERROR: cannot resolve './App'");
    expect(r.length).toBeLessThan(1500);
  });
});

describe("derleme adımı — betik yok / araç yok / ortam (prompt 62 inceleme bulguları)", () => {
  const r = (code: number, stderr: string, stdout = "") => ({ code, stderr, stdout });
  it("betik yok: npm, yarn, bun, deno iletileri → atlama; betik içindeki araç yok (127) → atlama DEĞİL", () => {
    expect(buildScriptMissing(r(1, 'npm error Missing script: "build"'))).toBe(true);
    expect(buildScriptMissing(r(1, 'error Command "build" not found.'))).toBe(true);
    expect(buildScriptMissing(r(1, 'error: Script not found "build"'))).toBe(true);
    expect(buildScriptMissing(r(1, "error: Task not found: build"))).toBe(true);
    expect(buildScriptMissing(r(127, "sh: vite: command not found"))).toBe(false);
    expect(buildScriptMissing(r(1, "src/App.jsx: Unexpected token"))).toBe(false);
  });
  it("derleme komutunun kendi aracı yok → buildToolMissing; betikteki başka araç değil", () => {
    expect(buildToolMissing("dart compile exe bin/main.dart", r(127, "sh: dart: command not found"))).toBe(true);
    expect(buildToolMissing("npm run build", r(127, "sh: vite: command not found"))).toBe(false);
  });
  it("süre aşımı işareti kırpılmadan başa taşınır (ortam durdurması görsün)", () => {
    const stderr = `[ENV] command timed out / process killed after 300000ms — ${"x".repeat(5000)}`;
    const reason = buildFailureReason("npm run build", 1, "", stderr);
    expect(reason).toContain("environment fault, not a code defect");
    expect(reason).toContain("[ENV] command timed out");
  });
  it("betiği olmayan projenin atlaması sahte 'aracı kur' işi açmaz", () => {
    const gaps = collectToolGapsP62([{ event: "build-skipped", detail: 'no_build_script cmd="npm run build"', phase: 12 }] as never);
    expect(gaps.size).toBe(0);
  });
});

// Prompt 89 (koşu 69): Faz 14 pytest kurulu olmadığı için (127) atlandı ama ileti "komut tanımlı değil" dedi.
describe("missingCommandSkipMessage — atlama iletisi nedeni doğru söyler", () => {
  it("127 + stderr satırı → komut çalıştırılamadı ve son satır", () => {
    const m = missingCommandSkipMessage("Faz 14: Birim Testler", { code: 127, stdout: "", stderr: "x\nsh: pytest: command not found\n\n" });
    expect(m).toBe("⏭ Faz 14: Birim Testler atlandı — komut çalıştırılamadı (bulunamadı ya da hazırlık adımı düştü; çıkış 127) — sh: pytest: command not found");
  });
  it("127, stderr boş → yalnız neden", () => {
    expect(missingCommandSkipMessage("Faz 10: Lint", { code: 127, stdout: "", stderr: "" })).toBe(
      "⏭ Faz 10: Lint atlandı — komut çalıştırılamadı (bulunamadı ya da hazırlık adımı düştü; çıkış 127)",
    );
  });
  it("uzun stderr satırı 160 karakterde kesilir", () => {
    const m = missingCommandSkipMessage("F", { code: 127, stdout: "", stderr: "e".repeat(300) });
    expect(m.endsWith(`${"e".repeat(160)}…`)).toBe(true);
  });
  it("npm ve pnpm 'Missing script' → betik tanımlı değil", () => {
    expect(missingCommandSkipMessage("Faz 15", { code: 1, stdout: "", stderr: 'npm error Missing script: "test:integration"\n' })).toBe(
      "⏭ Faz 15 atlandı — bu projede ilgili betik tanımlı değil.",
    );
    expect(missingCommandSkipMessage("Faz 15", { code: 1, stdout: ' ERR_PNPM_NO_SCRIPT  Missing script: test\n', stderr: "" })).toBe(
      "⏭ Faz 15 atlandı — bu projede ilgili betik tanımlı değil.",
    );
  });
});
