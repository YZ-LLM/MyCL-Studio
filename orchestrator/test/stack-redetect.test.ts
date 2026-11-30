// Prompt 85 (koşu 69): Faz 5'in atlandığı komut satırı projesinde stack Faz 8 boyunca `unknown` kaldı; çapa profil test
// komutu bulamadı, harita kaydı alınamadı. Ajan önce bildirim dosyasını yazar; MyCL çapadan önce stack'i yeniden tespit eder
// (tek yer: `redetectStackIfUnknown`, faz geçişi de kullanır).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { redetectStackIfUnknown } from "../src/intent-router/handlers/command.js";
import { PROJECT_MANIFEST_SECTION, projectManifestSection } from "../src/phase-8.js";

describe("redetectStackIfUnknown — stack yeniden tespiti (tek yer)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-stack-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  it("bildirim dosyası yoksa null (durum değişmez)", () => {
    expect(redetectStackIfUnknown({ project_root: dir, stack: "unknown" }, "test")).toBeNull();
    expect(redetectStackIfUnknown({ project_root: dir }, "test")).toBeNull();
  });
  it("requirements.txt varken python-pip döner", async () => {
    await writeFile(join(dir, "requirements.txt"), "");
    expect(redetectStackIfUnknown({ project_root: dir, stack: "unknown" }, "test")).toBe("python-pip");
  });
  it("stack zaten biliniyorsa dokunmaz", async () => {
    await writeFile(join(dir, "requirements.txt"), "");
    expect(redetectStackIfUnknown({ project_root: dir, stack: "node-npm" }, "test")).toBeNull();
  });
});

describe("projectManifestSection — bildirim dosyası yokken Faz 8 ajanına ilk adım", () => {
  it("stack bilinmiyorken (proje boş) bölüm var", () => {
    expect(projectManifestSection("unknown", false)).toBe(PROJECT_MANIFEST_SECTION);
    expect(PROJECT_MANIFEST_SECTION).toContain("## PROJECT MANIFEST — FIRST STEP");
    expect(PROJECT_MANIFEST_SECTION).toContain("even if there are no third-party dependencies");
  });
  it("bildirim dosyası varken (ör. package.json → node-npm) yok", () => {
    expect(projectManifestSection("node-npm", false)).toBe("");
  });
  it("düzeltme kipinde yok", () => {
    expect(projectManifestSection("unknown", true)).toBe("");
  });
});
