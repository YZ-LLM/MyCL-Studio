// Prompt 165: "bu istekte değişenler" tabanı HEAD değil, isteğin başladığı andaki durum. MyCL projeye yalnız bir kez commit
// atıyordu → sonraki her istekte bütün proje "değişmiş" görünüyordu. Testler geçici git depolarında; kullanıcının deposuna
// (HEAD, indeks, çalışma ağacı, stash) dokunulmadığı da kanıtlanır.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { codeText } from "./helpers/source-text.js";
import { mkdtemp, mkdir, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { changedSinceIterationBase, ITERATION_BASE_REF, parseAddedLines, recordIterationBase, unquoteGitPath } from "../src/git.js";
import { computeChangedScope, resolveWorkBase, workChangedFiles } from "../src/fix/scope.js";
import { collectIterationTechDebt } from "../src/phase-9-tech-debt.js";
import type { State } from "../src/types.js";

const git = (dir: string, ...args: string[]) =>
  spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf-8" });
const out = (dir: string, ...args: string[]) => git(dir, ...args).stdout;

describe("istek tabanı (geçici git deposu)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-base-"));
    git(dir, "init", "-q");
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "src", "first.ts"), "export const a = 1;\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "MyCL baseline");
    // ilk commit'ten SONRA yazılmış eski işler (MyCL bir daha commit atmıyor)
    await writeFile(join(dir, "src", "old.ts"), "export const o = 1;\nexport const p = 2;\n");
    await writeFile(join(dir, "src", "gone.ts"), "export const g = 1;\n");
    await writeFile(join(dir, ".gitignore"), "ignored.log\n");
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("(a) tabandan sonra yalnız yeni dosya ve düzenleme değişmiş sayılır, satır numaralarıyla; (c) silinen listede yok", async () => {
    const base = await recordIterationBase(dir, 1000);
    expect(base.ok).toBe(true);
    if (!base.ok) return;
    expect(out(dir, "rev-parse", ITERATION_BASE_REF).trim()).toBe(base.ref);
    await writeFile(join(dir, "src", "new.ts"), "export const n = 1;\nexport const m = 2;\n");
    await writeFile(join(dir, "src", "old.ts"), "export const o = 1;\nexport const p = 3;\n");
    await unlink(join(dir, "src", "gone.ts"));
    const r = await changedSinceIterationBase(dir, base.ref);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect([...r.files].sort()).toEqual(["src/new.ts", "src/old.ts"]);
    expect([...(r.lines.get("src/new.ts") ?? [])]).toEqual([1, 2]);
    expect([...(r.lines.get("src/old.ts") ?? [])]).toEqual([2]);
  });

  it("(b) kayıt ve karşılaştırma kullanıcının HEAD'ini, indeksini, çalışma ağacını ve stash'ini değiştirmez", async () => {
    git(dir, "add", "src/old.ts"); // kullanıcının kısmi indeksi
    const before = {
      head: out(dir, "rev-parse", "HEAD"),
      status: out(dir, "status", "--porcelain"),
      index: out(dir, "ls-files", "-s"),
      stash: out(dir, "stash", "list"),
      branches: out(dir, "branch", "--list"),
    };
    const base = await recordIterationBase(dir, 1000);
    expect(base.ok).toBe(true);
    if (base.ok) await changedSinceIterationBase(dir, base.ref);
    expect({
      head: out(dir, "rev-parse", "HEAD"),
      status: out(dir, "status", "--porcelain"),
      index: out(dir, "ls-files", "-s"),
      stash: out(dir, "stash", "list"),
      branches: out(dir, "branch", "--list"),
    }).toEqual(before);
  });

  it("(d) sırlar, MyCL dosyaları, hata klasörü, bağımlılıklar ve yok sayılanlar ağaçta yok (kullanıcı .env'i izliyor olsa bile)", async () => {
    await writeFile(join(dir, ".env"), "SECRET=1\n");
    await writeFile(join(dir, ".env.local"), "SECRET=2\n");
    await mkdir(join(dir, ".mycl"), { recursive: true });
    await writeFile(join(dir, ".mycl", "state.json"), "{}\n");
    await mkdir(join(dir, "error_folder"), { recursive: true });
    await writeFile(join(dir, "error_folder", "e.txt"), "x\n");
    await mkdir(join(dir, "node_modules", "p"), { recursive: true });
    await writeFile(join(dir, "node_modules", "p", "i.js"), "x\n");
    await writeFile(join(dir, "ignored.log"), "x\n");
    git(dir, "add", "-f", ".env"); // kullanıcı .env'i izlemeye almış
    const base = await recordIterationBase(dir, 1000);
    expect(base.ok).toBe(true);
    if (!base.ok) return;
    const tree = out(dir, "ls-tree", "-r", "--name-only", base.ref).split("\n").filter(Boolean);
    for (const bad of [".env", ".env.local", ".mycl/state.json", "error_folder/e.txt", "node_modules/p/i.js", "ignored.log"]) {
      expect(tree, bad).not.toContain(bad);
    }
    expect(tree).toContain("src/old.ts");
  });

  it("(e) taban yoksa eski yol + görünür işaret (denetim olayı); (g) Faz 9 taraması ve kapsam istek tabanını kullanır", async () => {
    await writeFile(join(dir, "src", "old.ts"), "// TODO: eski borç\nexport const o = 1;\n");
    const st = { project_root: dir, iteration_started_at: 1000 } as unknown as State;
    const noBase = await workChangedFiles(st);
    expect(noBase.base.kind).toBe("head");
    expect(noBase.files).toContain("src/old.ts"); // eski yol: HEAD'e göre izlenmeyen eski iş de "değişmiş"
    const audit = await readFile(join(dir, ".mycl", "audit.log"), "utf-8");
    expect(audit).toContain('"event":"iteration-base-missing"');
    expect(audit).toContain("neden=istek tabanı kaydedilmemiş");

    const base = await recordIterationBase(dir, 1000);
    if (!base.ok) throw new Error(base.reason);
    await writeFile(join(dir, "src", "new.ts"), "// FIXME: yeni borç\nexport const n = 1;\n");
    const withBase = { ...st, iteration_base_ref: base.ref, iteration_base_ts: 1000 } as State;
    const w = await workChangedFiles(withBase);
    expect(w.base.kind).toBe("iteration");
    expect(w.files).toEqual(["src/new.ts"]);
    const td = await collectIterationTechDebt(withBase);
    expect(td.base).toBe("iteration");
    expect(td.scannedFiles).toEqual(["src/new.ts"]); // eski borç (old.ts) kapsam dışı
    const sc = await computeChangedScope(dir, undefined, 1000, withBase);
    expect(sc.files).toContain("src/new.ts");
    expect(sc.files).not.toContain("src/old.ts");
  });

  it("inceleme bulguları: kancalar tetiklenmez; Python ortamı ve sır dosyaları değişmiş sayılmaz", async () => {
    const hook = join(dir, ".git", "hooks", "post-index-change");
    await writeFile(hook, `#!/bin/sh\necho x >> "${join(dir, "hook-fired")}"\n`, { mode: 0o755 });
    const base = await recordIterationBase(dir, 1000);
    if (!base.ok) throw new Error(base.reason);
    await mkdir(join(dir, ".venv", "lib", "site-packages", "pkg"), { recursive: true });
    await writeFile(join(dir, ".venv", "lib", "site-packages", "pkg", "m.py"), "x = 1\n");
    await writeFile(join(dir, "server.pem"), "KEY\n");
    await writeFile(join(dir, "src", "new.ts"), "export const n = 1;\n");
    const r = await changedSinceIterationBase(dir, base.ref);
    if (!r.ok) throw new Error(r.reason);
    expect(r.files).toEqual(["src/new.ts"]);
    await expect(readFile(join(dir, "hook-fired"), "utf-8")).rejects.toThrow();
  });
  it("git'in tırnağa aldığı dosya adları satır numaralarında doğru anahtarla", () => {
    expect(unquoteGitPath("b/new\\nline.ts")).toBe("b/new\nline.ts");
    expect(unquoteGitPath("b/a\\\"q.ts")).toBe('b/a"q.ts');
    expect(unquoteGitPath("b/\\303\\247.ts")).toBe("b/ç.ts");
    const m = parseAddedLines('+++ "b/new\\nline.ts"\n@@ -0,0 +1,2 @@');
    expect([...(m.get("new\nline.ts") ?? [])]).toEqual([1, 2]);
  });

  it("(f) git deposu değil → eski yol (neden döner)", async () => {
    const plain = await mkdtemp(join(tmpdir(), "mycl-nogit-"));
    try {
      expect(await recordIterationBase(plain, 1)).toEqual({ ok: false, reason: "git deposu değil" });
    } finally {
      await rm(plain, { recursive: true, force: true });
    }
  });
});

describe("resolveWorkBase — öncelik sırası", () => {
  const sha = "a".repeat(40);
  it("düzeltme checkpoint'i → istek tabanı → HEAD; başka isteğin tabanı kullanılmaz", () => {
    expect(resolveWorkBase({ fix_checkpoint_ref: "abc1234", iteration_base_ref: sha, iteration_base_ts: 5, iteration_started_at: 5 })).toEqual({
      kind: "fix-checkpoint",
      ref: "abc1234",
    });
    expect(resolveWorkBase({ iteration_base_ref: sha, iteration_base_ts: 5, iteration_started_at: 5 })).toEqual({ kind: "iteration", ref: sha });
    expect(resolveWorkBase({ iteration_base_ref: sha, iteration_base_ts: 4, iteration_started_at: 5 })).toEqual({
      kind: "head",
      reason: "istek tabanı başka bir isteğe ait",
    });
    expect(resolveWorkBase({ iteration_started_at: 5 })).toEqual({ kind: "head", reason: "istek tabanı kaydedilmemiş" });
    expect(resolveWorkBase({})).toEqual({ kind: "head", reason: "istek başlangıcı yok" });
  });
  it("kablolama: istek başında kayıt; Faz 8 yoklaması ve kapsamlı kapılar tabanı kullanır; Faz 9 kaydı tabanı yazar", () => {
    const idx = readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8");
    // Prompt 232: istek başındaki iki nokta önce denemenin istek kimliğini kurar, taban kaydı onun içinde (tek çağrı).
    expect(idx.match(/await beginRequestIdentity\(/g)?.length).toBe(2);
    expect(idx.match(/await ensureIterationBase\(\);/g)?.length).toBe(1);
    expect(idx).toContain("state.iteration_started_at, state); // prompt 165");
    // Prompt 171: değişken adına bağlı değil — yoklamanın aday hesabı durumu dördüncü girdi olarak verir (taban `resolveWorkBase`
    // ile seçilir; davranışı yukarıdaki `computeChangedScope` testleri sınar), satırlar istek tabanındaysa oradan gelir.
    const p8 = codeText(readFileSync(new URL("../src/phase-8.ts", import.meta.url), "utf-8"));
    const cand = p8.slice(p8.indexOf("private async mutationCandidates("), p8.indexOf("private async runMutationProbe("));
    expect(cand).toMatch(/computeChangedScope\( \w+\.project_root, \w+\.fix_checkpoint_ref, \w+\.iteration_started_at, \w+, \)/);
    expect(p8).toContain('work && work.base.kind === "iteration" && work.lines');
    const p9 = readFileSync(new URL("../src/phase-9.ts", import.meta.url), "utf-8");
    expect(p9).toContain('base=${techDebt.base ?? "head"}');
    const df = readFileSync(new URL("../src/devs-finalize.ts", import.meta.url), "utf-8");
    expect(df).toContain("computeChangedScope(state.project_root, undefined, ts, { ...state, fix_checkpoint_ref: undefined })");
  });
});
