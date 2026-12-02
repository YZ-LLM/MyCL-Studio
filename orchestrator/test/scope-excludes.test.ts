// Prompt 166 (koşu 148): derleme çıktısı (dist gibi üretilen dosyalar) "bu istekte değişenler" kapsamına giriyordu; test
// geçerliliği yoklaması küçültülmüş paket dosyasını bozup yanlış "test zayıf" alarmı verdi. Kaynak olmayan dizinler tek
// listeden (`NON_SOURCE_DIRS`; içe aktarma grafiğiyle aynı), uzun satır aday değil, istek metni kısaltılır.

import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { inNonSourceDir, NON_SOURCE_DIRS } from "../src/file-classify.js";
import { changedSinceIterationBase, getChangedFiles, isExcludedScopePath, recordIterationBase } from "../src/git.js";
import { deterministicMutations, FIX_REQUEST_SNIPPET_CHARS, MAX_MUTABLE_LINE_CHARS, mutationFixRequest } from "../src/test-validity.js";

describe("isExcludedScopePath — yol bölütü eşleşmesi", () => {
  it.each([
    ["dist/assets/index-BSy4IF8g.js", true],
    ["packages/web/dist/a.js", true],
    ["build/app.js", true],
    ["out/main.js", true],
    ["target/debug/x.rs", true],
    ["coverage/lcov.js", true],
    [".next/server/page.js", true],
    ["lib/python3.12/site-packages/pkg/m.py", true],
    [".venv/lib/x.py", true],
    ["src/__pycache__/m.py", true],
    [".mycl/state.json", true],
    ["error_folder/x.ts", true],
    ["src/build.ts", false],
    // inceleme bulgusu: derleme çıktısı adları yalnız kökte ya da çalışma alanı alt paket kökünde (gerçek kaynak düşmesin)
    ["src/build/x.ts", false],
    ["internal/build/foo.go", false],
    ["src/vendor/mylib.js", false],
    ["apps/web/src/out/Page.tsx", false],
    ["apps/web/dist/a.js", true],
    ["a/b/node_modules/x/i.js", true],
    ["src/builder/x.ts", false],
    ["rebuild/x.ts", false],
    ["src/distance.ts", false],
    ["src/app.ts", false],
  ])("%s → %s", (p, want) => {
    expect(isExcludedScopePath(p)).toBe(want);
  });
  it("tek kaynak: içe aktarma grafiğinin listesi + prompt 86'nın Python bölütleri", () => {
    for (const d of ["dist", "build", "out", "target", "coverage", ".next", ".nuxt", ".svelte-kit", ".turbo", "vendor", "site-packages", "venv", ".venv", "__pycache__"]) {
      expect(NON_SOURCE_DIRS.has(d), d).toBe(true);
    }
    expect(inNonSourceDir("packages/a/dist/b.js")).toBe(true);
    expect(inNonSourceDir("a/dist/b.js")).toBe(false);
    expect(inNonSourceDir("a/distx/b.js")).toBe(false);
    expect(inNonSourceDir("dist")).toBe(false); // dosya adı eşleşmez
  });
});

describe("geçici git deposu: derleme çıktısı değişenlerde yok", () => {
  let dir: string;
  const git = (...a: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { cwd: dir });
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-dist-"));
    git("init", "-q");
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "src", "a.ts"), "export const a = 1;\n");
    git("add", "-A");
    git("commit", "-q", "-m", "base");
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  it("getChangedFiles ve changedSinceIterationBase üretilen dosyayı listelemez", async () => {
    const base = await recordIterationBase(dir, 1);
    if (!base.ok) throw new Error(base.reason);
    await mkdir(join(dir, "dist", "assets"), { recursive: true });
    await writeFile(join(dir, "dist", "assets", "index-x.js"), "var a=1;if(a===1){}\n");
    await writeFile(join(dir, "src", "b.ts"), "export const b = true;\n");
    expect((await getChangedFiles(dir, undefined, { sourceScope: true })).sort()).toEqual(["src/b.ts"]);
    // güvenlik denetimlerinin yolu (silinen test, gevşetme, paralel birleştirme …) bugünkü kuralla: üretilen dosya görünür
    expect((await getChangedFiles(dir)).sort()).toEqual(["dist/assets/index-x.js", "src/b.ts"]);
    const r = await changedSinceIterationBase(dir, base.ref);
    if (!r.ok) throw new Error(r.reason);
    expect(r.files).toEqual(["src/b.ts"]);
    expect([...r.lines.keys()]).toEqual(["src/b.ts"]);
  });
});

describe("yoklama korumaları", () => {
  it("uzun (üretilmiş/küçültülmüş) satır aday değil; sınırdaki satır aday", () => {
    const long = `var a=1;if(a===1){}${"x".repeat(MAX_MUTABLE_LINE_CHARS)}`;
    expect(deterministicMutations([long])).toEqual([]);
    const ok = `if (a === b) {}`.padEnd(MAX_MUTABLE_LINE_CHARS, " ");
    expect(deterministicMutations([ok])[0]?.rule).toBe("strict-eq-flip");
  });
  it("güçlendirme isteğinde önce/sonra metinleri kısaltılır", () => {
    const before = "a".repeat(300);
    const req = mutationFixRequest([{ file: "src/x.ts", line: 1, rule: "bool-flip", before, after: `${before}b` }]);
    expect(req).toContain(`\`${"a".repeat(FIX_REQUEST_SNIPPET_CHARS)}…\` → \`${"a".repeat(FIX_REQUEST_SNIPPET_CHARS)}…\``);
    expect(req).not.toContain("a".repeat(FIX_REQUEST_SNIPPET_CHARS + 1));
    expect(mutationFixRequest([{ file: "s.ts", line: 2, rule: "lt-flip", before: "p", after: "q" }])).toContain("- s.ts:2 (lt-flip): `p` → `q`");
  });
});
