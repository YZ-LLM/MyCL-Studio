// Prompt 239 (deneme 259): yeniden denenen işte kaplama seçicisi, susturma işaretini taşıyan ve bu istekte yazılmış test dosyasını
// `file_immutable` ile dondurdu; susturma kapısı işaretin kaldırılmasını istedi, kaplama dosyanın değişmesini yasakladı. Bu istekte
// yazılmış ya da değişmiş dosya dondurulamaz; ilk denemede bugünkü davranış; değişenler hesaplanamazsa dondurma reddedilir.
// Dosya planı dondurulmuş dosyayı değiştiremez (var olan plan doğrulaması).

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildOverlayInventory, compileOverlayFromProposal, overlayRequestChanges } from "../src/gate-overlay/compile.js";
import { loadGatePool, type GatePool } from "../src/gate-overlay/pool.js";
import { validateSelection, type OverlayContext } from "../src/gate-overlay/select.js";
import { recordIterationBase } from "../src/git.js";
import { validateStructurePlan } from "../src/structure-plan.js";
import type { State } from "../src/types.js";
import { codeText } from "./helpers/source-text.js";

const git = (dir: string, ...args: string[]) =>
  spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf-8" });
const src = (f: string) => codeText(readFileSync(new URL(`../src/${f}`, import.meta.url), "utf-8"));

let pool: GatePool;
beforeAll(async () => {
  pool = await loadGatePool();
});

const freeze = (path: string) => ({ gate_id: "file_immutable", params: { path } });
const base: OverlayContext = { projectFiles: new Set(["src/app.py", "tests/test_adv.py"]), projectDirs: new Set([".", "src", "tests"]) };

describe("1. bağlam kuralı: bu istekte yazılmış ya da değişmiş dosya dondurulamaz", () => {
  it("bu istekte değişen dosya reddedilir; değişmeyen var olan dosya kabul edilir", () => {
    const ctx: OverlayContext = { ...base, requestChanged: new Set(["tests/test_adv.py"]) };
    const r = validateSelection(freeze("tests/test_adv.py"), pool, ctx);
    expect(r).toEqual({
      ok: false,
      code: "bad_context",
      reason: "dosya bu istekte yazıldı ya da değişti: tests/test_adv.py — isteğin kendi yarım işi dondurulamaz (onarılabilir kalmalı)",
    });
    expect(validateSelection(freeze("src/app.py"), pool, ctx).ok).toBe(true);
  });

  it("değişenler hesaplanamadıysa dondurma reddedilir; öteki kapılar etkilenmez", () => {
    const ctx: OverlayContext = { ...base, requestChangedUnknown: "istek tabanı yok (istek tabanı kaydedilmemiş)" };
    const r = validateSelection(freeze("src/app.py"), pool, ctx);
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.reason).toBe(
      "bu istekte değişen dosyalar hesaplanamadı (istek tabanı yok (istek tabanı kaydedilmemiş)): bu istekte yazılmış bir dosyayı dondurmamak için dondurma reddedildi: src/app.py",
    );
    expect(validateSelection({ gate_id: "test_must_pass", params: { test_ref: "tests/test_adv.py" } }, pool, ctx).ok).toBe(true);
  });

  it("alanlar verilmezse bugünkü kural aynen; var olmayan dosya kuralı önce gelir", () => {
    expect(validateSelection(freeze("src/app.py"), pool, base).ok).toBe(true);
    const r = validateSelection(freeze("src/yok.py"), pool, { ...base, requestChanged: new Set(["src/yok.py"]) });
    expect(r.ok ? "" : r.reason).toBe("dondurulacak dosya projede yok: src/yok.py");
  });
});

describe("1–2. değişenlerin kaynağı (geçici git deposu)", () => {
  let dir: string;
  let state: State;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-overlay-req-"));
    git(dir, "init", "-q");
    await mkdir(join(dir, "src"), { recursive: true });
    await mkdir(join(dir, "tests"), { recursive: true });
    await writeFile(join(dir, ".gitignore"), ".mycl/\n");
    await writeFile(join(dir, "src", "app.py"), "def f():\n    return 1\n");
    await writeFile(join(dir, "src", "db.py"), "X = 1\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "base");
    const b = await recordIterationBase(dir, 1000);
    if (!b.ok) throw new Error(b.reason);
    state = { project_root: dir, iteration_started_at: 1000, iteration_base_ref: b.ref, iteration_base_ts: 1000 } as unknown as State;
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const firstAttemptWork = async () => {
    await writeFile(join(dir, "tests", "test_adv.py"), "def test_x():\n    try:\n        pass\n    except Exception:  # noqa: BLE001\n        pass\n");
    await writeFile(join(dir, "src", "db.py"), "X = 2\n");
  };

  it("ilk deneme: istekte henüz hiçbir şey yazılmadı → küme boş, var olan dosya dondurulabilir (bugünkü davranış)", async () => {
    const r = await overlayRequestChanges({ ...state, request_identity: { task_id: "t", ts: 1000, attempt_ts: 1000 } }, "fresh");
    expect(r).toEqual({ requestChanged: new Set() });
  });

  it("yeniden deneme: ilk denemenin tabanına göre yazılan ve değişen dosyalar; seçim derlemesi onları reddeder, değişmeyeni kabul eder", async () => {
    await firstAttemptWork();
    const retry = { ...state, iteration_started_at: 2000, iteration_base_ts: 2000, request_identity: { task_id: "t", ts: 1000, attempt_ts: 2000 } };
    const r = await overlayRequestChanges(retry, "fresh");
    expect("requestChanged" in r ? [...r.requestChanged].sort() : r).toEqual(["src/db.py", "tests/test_adv.py"]);
    const inv = await buildOverlayInventory(dir);
    const ctx = { ...inv.ctx, ...r };
    const text = JSON.stringify({
      kind: "gate_overlay",
      selections: [freeze("tests/test_adv.py"), freeze("src/db.py"), freeze("src/app.py")],
    });
    const c = compileOverlayFromProposal(text, pool, ctx);
    expect(c.parseError).toBeUndefined();
    expect(c.accepted.map((a) => a.params.path)).toEqual(["src/app.py"]);
    expect(c.rejected.map((x) => `${x.sel.params.path} ${x.code}`)).toEqual(["tests/test_adv.py bad_context", "src/db.py bad_context"]);
  });

  it("sürdürme: denemede yazılmış iş tabana göre ölçülür; paralel küme: hiçbir iş başlamadı → boş", async () => {
    await firstAttemptWork();
    const r = await overlayRequestChanges(state, "resume");
    expect("requestChanged" in r ? [...r.requestChanged].sort() : r).toEqual(["src/db.py", "tests/test_adv.py"]);
    expect(await overlayRequestChanges(state, "batch")).toEqual({ requestChanged: new Set() });
  });

  it("taban yok: ilk denemede boş (bugünkü gibi); yeniden denemede ve sürdürmede neden döner (dondurma reddedilir)", async () => {
    const noBase = { ...state, iteration_base_ref: undefined } as unknown as State;
    expect(await overlayRequestChanges(noBase, "fresh")).toEqual({ requestChanged: new Set() });
    const retry = { ...noBase, request_identity: { task_id: "t", ts: 500, attempt_ts: 1000 } } as unknown as State;
    expect(await overlayRequestChanges(retry, "fresh")).toEqual({ requestChangedUnknown: "istek tabanı yok (istek tabanı kaydedilmemiş)" });
    expect(await overlayRequestChanges(noBase, "resume")).toEqual({ requestChangedUnknown: "istek tabanı yok (istek tabanı kaydedilmemiş)" });
  });
});

describe("3. dosya planı dondurulmuş dosyayı değiştiremez (var olan plan doğrulaması)", () => {
  const plan = {
    files: [
      { path: "src/app.py", action: "modify", acs: ["AC1"], purpose: "p" },
      { path: "tests/test_app.py", action: "create", acs: ["AC1"], purpose: "t" },
    ],
  };
  const ctx = { acIds: ["AC1"], onDisk: (p: string) => p === "src/app.py" };

  it("dondurulmuş yol planda → hata ve onarım; dondurulmamışsa geçer", () => {
    const bad = validateStructurePlan(plan, { ...ctx, frozen: new Set(["src/app.py"]) });
    expect(bad.ok).toBe(false);
    expect(bad.ok ? [] : bad.errors).toContain(
      "files[0] (src/app.py): this file is frozen for this iteration (gate file_immutable) and can not be changed — leave it out of the plan and do the work without changing it",
    );
    expect(validateStructurePlan(plan, { ...ctx, frozen: new Set(["src/other.py"]) }).ok).toBe(true);
    expect(validateStructurePlan(plan, ctx).ok).toBe(true);
  });
});

describe("kablolama", () => {
  it("kaplama derlemesi değişenleri bağlama ekler, hesaplanamazsa sohbete yazar; plan adımı etkin kaplamanın dondurduklarını verir", () => {
    const idx = src("index.ts");
    expect(idx).toContain('reason === "parallel-batch" ? "batch" : reason.startsWith("resume") ? "resume" : "fresh",');
    expect(idx).toContain("inventory = { ...inventory, ctx: { ...inventory.ctx, ...reqChanges } };");
    expect(idx.indexOf("inventory = { ...inventory, ctx: { ...inventory.ctx, ...reqChanges } };")).toBeLessThan(
      idx.indexOf("const candidate = compileOverlayFromProposal(res.text, pool, inventory.ctx);"),
    );
    expect(idx).toContain("dondurma seçimleri reddedilecek (isteğin kendi işi onarılabilir kalsın).");
    const sp = src("structure-plan.ts");
    expect(sp).toContain('.filter((x) => x.gate_id === "file_immutable")');
    expect(sp).toContain("frozen, }),");
  });
});
