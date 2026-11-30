// Prompt 86 (koşu 69): stack python-pip olduktan sonra kapıların hepsi `missing_command` ile atlandı (ruff, pip-audit, pytest
// yok; Mac'te sistem Python'una pip ile kurulum yasak). Profil artık projenin `.venv`'inde koşar ve MyCL kapı araçlarını oraya
// kurar; kurulum yardımcısı zincirli komutu kabukla koşar.

import { existsSync } from "node:fs";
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
    expect(resolveCommand(profile, "integration")).toMatch(/^\{ \[ -d tests\/integration \] \|\| exit 127; \} && /);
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
