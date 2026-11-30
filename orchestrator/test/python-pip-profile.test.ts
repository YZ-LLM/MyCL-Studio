// Prompt 86 (koşu 69): stack python-pip olduktan sonra kapıların hepsi `missing_command` ile atlandı (ruff, pip-audit, pytest
// yok; Mac'te sistem Python'una pip ile kurulum yasak). Profil artık projenin `.venv`'inde koşar ve MyCL kapı araçlarını oraya
// kurar; kurulum yardımcısı zincirli komutu kabukla koşar.

import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadProfile, resolveCommand } from "../src/profile-loader.js";
import { commandSegments } from "../src/phase-8.js";
import { tryInstallDeps } from "../src/service-provision.js";

/** Parçanın ilk gerçek sözcüğü (kabuk grup ve test parantezleri atlanır). */
const firstWord = (seg: string): string =>
  seg.trim().split(/\s+/).filter((w) => !["{", "}", "[", "]", "!"].includes(w))[0] ?? "";

describe("python-pip profili — projenin .venv'i", () => {
  it("deps_dir .venv; Python aracı koşan hiçbir parça çıplak pip/pytest/ruff/pip-audit/python ile başlamıyor", async () => {
    const profile = await loadProfile("python-pip");
    expect(profile?.deps_dir).toBe(".venv");
    const keys = ["install", "test", "lint", "lint_fix", "lint_scoped", "lint_fix_scoped", "security", "integration", "run", "dev", "outdated"];
    for (const k of keys) {
      const cmd = resolveCommand(profile, k as Parameters<typeof resolveCommand>[1]);
      expect(cmd, k).toBeTruthy();
      for (const s of commandSegments(cmd!)) {
        const w = firstWord(s.text);
        expect(["pip", "pip3", "pytest", "ruff", "pip-audit", "python"].includes(w), `${k}: ${s.text.trim()}`).toBe(false);
      }
    }
    // Kapı komutlarında hazırlık düşerse 127 → görünür atlama (kod bulgusu değil; inceleme bulgusu).
    expect(resolveCommand(profile, "test")).toMatch(/\} \|\| exit 127; \.venv\/bin\/python -m pytest$/);
    expect(resolveCommand(profile, "lint")).toMatch(/\} \|\| exit 127; \.venv\/bin\/ruff check \.$/);
    expect(resolveCommand(profile, "security")).toMatch(/\} \|\| exit 127; \.venv\/bin\/pip-audit$/);
    // Kurulum anahtarı düşüşü görünür kalır (Faz 5 / sağlama): 127'ye çevrilmez.
    expect(resolveCommand(profile, "install")).not.toContain("exit 127");
    expect(resolveCommand(profile, "integration")).toMatch(
      /^\{ \[ -d tests\/integration \] \|\| \{ echo "tests\/integration yok — entegrasyon testi tanımlı değil" >&2; exit 127; \}; \} && /,
    );
    expect(resolveCommand(profile, "integration")).toMatch(
      /\.venv\/bin\/python -m pytest tests\/integration\/; rc=\$\?; \[ "\$rc" -eq 5 \] && \{ echo "tests\/integration: hiç test toplanmadı" >&2; exit 127; \}; exit \$rc$/,
    );
  });
});

describe("tryInstallDeps — kurulum komutu kabukla koşar", () => {
  it("zincirli komut çalışır", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mycl-install-"));
    try {
      const r = await tryInstallDeps(dir, "mkdir -p a && touch a/b");
      expect(r.ok).toBe(true);
      expect(existsSync(join(dir, "a", "b"))).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

// Prompt 96 (koşu 74): tests/integration vardı ama boştu; pytest çıkış 5 ("hiç test toplanmadı") kapı düşüşü sayıldı,
// mahkeme kabulü kanıt fazında reddedildi, ~10 dk düzeltme turu geldi. Boş klasör, klasörün yokluğuyla aynı görünür atlama.
describe("python-pip integration — boş ya da olmayan klasör görünür atlama (127), kırık test kapıyı düşürür", () => {
  const run = async (opts: { pytestRc: number; withDir: boolean }) => {
    const dir = await mkdtemp(join(tmpdir(), "mycl-pip-int-"));
    try {
      await mkdir(join(dir, ".venv", "bin"), { recursive: true });
      // Sahte araçlar: ENSURE'un -x denetimlerini geçer; python yalnız `-m pytest` için FAKE_RC döner.
      const py = '#!/bin/sh\nif [ "$1" = "-m" ] && [ "$2" = "pytest" ]; then exit "$FAKE_RC"; fi\nexit 0\n';
      await writeFile(join(dir, ".venv", "bin", "python"), py);
      for (const t of ["pytest", "ruff", "pip-audit"]) await writeFile(join(dir, ".venv", "bin", t), "#!/bin/sh\nexit 0\n");
      for (const t of ["python", "pytest", "ruff", "pip-audit"]) await chmod(join(dir, ".venv", "bin", t), 0o755);
      if (opts.withDir) await mkdir(join(dir, "tests", "integration"), { recursive: true });
      const cmd = resolveCommand(await loadProfile("python-pip"), "integration")!;
      const r = spawnSync("/bin/sh", ["-c", cmd], { cwd: dir, encoding: "utf-8", env: { ...process.env, FAKE_RC: String(opts.pytestRc) } });
      return { code: r.status, stderr: r.stderr };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
  it("klasör var, pytest 5 (hiç test toplanmadı) → 127 ve nedeni stderr'de", async () => {
    const r = await run({ pytestRc: 5, withDir: true });
    expect(r.code).toBe(127);
    expect(r.stderr).toContain("tests/integration: hiç test toplanmadı");
  });
  it("klasör var, pytest 1 (kırık test) → 1 (kapı düşer)", async () => {
    expect((await run({ pytestRc: 1, withDir: true })).code).toBe(1);
  });
  it("klasör var, pytest 0 → 0", async () => {
    expect((await run({ pytestRc: 0, withDir: true })).code).toBe(0);
  });
  it("klasör yok → 127 ve 'yok' iletisi", async () => {
    const r = await run({ pytestRc: 0, withDir: false });
    expect(r.code).toBe(127);
    expect(r.stderr).toContain("tests/integration yok — entegrasyon testi tanımlı değil");
  });
});
