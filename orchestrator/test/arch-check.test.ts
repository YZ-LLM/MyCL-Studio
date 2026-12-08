// arch-check — "taranacak dosya yok" durumunun çıkış kodu sözleşmesi (gerçek süreç, tmpdir).
// Eskiden 0 dosyada "katman ihlali yok" deyip çıkış 0 veriyordu → ölçmeden "geçti" (ör. JS olmayan proje).

import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { copyFile, mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "arch-check.mjs");
let dir = "";
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "arch-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});
const run = (...args: string[]) => spawnSync("node", [SCRIPT, ...args], { cwd: dir, encoding: "utf-8" }).status;
const runFull = (...args: string[]) => spawnSync("node", [SCRIPT, ...args], { cwd: dir, encoding: "utf-8" });

describe("arch-check · ölçülemeyen proje", () => {
  it("kaynak dosyası olmayan proje (ör. yalnız Python) → çıkış 3 (ölçülmedi), 0 değil", async () => {
    await writeFile(join(dir, "main.py"), "print('x')\n");
    expect(run("--project", ".")).toBe(3);
  });

  it("temiz JS kaynağı olan proje → çıkış 0", async () => {
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "src", "a.ts"), "export const a = 1;\n");
    expect(run("--project", ".")).toBe(0);
  });

  it("kapsamlı (scoped) modda eşleşen dosya yoksa → çıkış 0 (değişen dosyalar arasında kaynak yok, meşru)", async () => {
    await writeFile(join(dir, "README.md"), "# x\n");
    expect(run("README.md")).toBe(0);
  });
});

// Prompt 203 (deneme 190): Vitest birim testi ESLint'e denetlettiği örnek kodda `react` geçirip `fs` import ettiği için "istemci"
// sayıldı ve Faz 10'u düşürdü. Test dosyaları ölçülmez (tek ölçüt `isMeasuredSourcePath`); ihlal iletisi istemci sayılma nedenini yazar.
const TEST_LIKE = 'import { readFileSync } from "node:fs";\nconst SNIPPET = `import { useState } from "react";`;\nexport const x = readFileSync;\n';

describe("arch-check · test dosyaları ölçülmez", () => {
  it("proje taramasında test dosyası sayılmaz, ürün kodu temizse çıkış 0 ve sayı yalnız ürün dosyası", async () => {
    await mkdir(join(dir, "src"), { recursive: true });
    await mkdir(join(dir, "tests", "unit"), { recursive: true });
    await writeFile(join(dir, "src", "a.ts"), "export const a = 1;\n");
    await writeFile(join(dir, "tests", "unit", "eslint-react-hooks-config.test.js"), TEST_LIKE);
    const r = runFull("--project", ".");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("1 dosya tarandı");
  });

  it("kaynak dosyaların hepsi testse ölçülecek dosya kalmaz → çıkış 3 (proje ve dosya listesi kipi)", async () => {
    await mkdir(join(dir, "tests", "unit"), { recursive: true });
    await writeFile(join(dir, "tests", "unit", "a.test.js"), TEST_LIKE);
    expect(run("--project", ".")).toBe(3);
    expect(run("tests/unit/a.test.js")).toBe(3);
  });

  it("dosya listesi kipinde test dosyası atlanır, ürün dosyasındaki gerçek ihlal yine düşer", async () => {
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "src", "App.test.jsx"), TEST_LIKE);
    await writeFile(join(dir, "src", "App.jsx"), 'import React from "react";\nimport fs from "fs";\nexport default fs;\n');
    const r = runFull("src/App.test.jsx", "src/App.jsx");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("src/App.jsx");
    expect(r.stderr).not.toContain("App.test.jsx");
  });
});

describe("arch-check · ihlal iletisi istemci sayılma nedenini yazar", () => {
  it("UI kitaplığı import'u → kitaplığın adı", async () => {
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "src", "C.jsx"), 'import { useState } from "react";\nimport pg from "pg";\nexport default pg;\n');
    const r = runFull("--project", ".");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("istemci sayılma nedeni: UI kitaplığı import'u: react");
  });

  it('"use client" yönergesi', async () => {
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "src", "c.ts"), '"use client";\nimport fs from "fs";\nexport default fs;\n');
    expect(runFull("--project", ".").stderr).toContain('istemci sayılma nedeni: "use client" yönergesi');
  });

  it(".vue uzantısı", async () => {
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "src", "C.vue"), '<script>\nimport fs from "fs";\n</script>\n');
    expect(runFull("--project", ".").stderr).toContain("istemci sayılma nedeni: .vue uzantısı");
  });
});

describe("arch-check · test ölçütü yüklenemezse", () => {
  it("dist yoksa denetim koşmadığını görünür söyler, çıkış 2 ('ihlal yok' demez)", async () => {
    const lone = join(dir, "lone");
    await mkdir(join(lone, "src"), { recursive: true });
    await copyFile(SCRIPT, join(lone, "arch-check.mjs"));
    await writeFile(join(lone, "src", "a.ts"), "export const a = 1;\n");
    const r = spawnSync("node", [join(lone, "arch-check.mjs"), "--project", "."], { cwd: lone, encoding: "utf-8" });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("denetim koşmadı");
    expect(r.stdout).not.toContain("katman ihlali yok");
  });
});
