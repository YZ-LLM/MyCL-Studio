// Prompt 85 (koşu 69): Faz 5'in atlandığı komut satırı projesinde stack Faz 8 boyunca `unknown` kaldı; çapa profil test
// komutu bulamadı, harita kaydı alınamadı. Ajan önce bildirim dosyasını yazar; MyCL çapadan önce stack'i yeniden tespit eder
// (tek yer: `redetectStackIfUnknown`, faz geçişi de kullanır).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { redetectStackIfUnknown } from "../src/intent-router/handlers/command.js";
import {
  devCommandStack,
  firstStepSection,
  integrationTestsLine,
  phase8ProjectSections,
  PROJECT_MANIFEST_SECTION,
  projectContractSection,
  projectManifestSection,
  templateDevCommand,
} from "../src/phase-8.js";
import { isCompoundShellCommand, loadProfile, profileCoreCommand, resolveCommand } from "../src/profile-loader.js";
import { defaultStackForLanguage } from "../src/types.js";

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

// Prompt 100 (koşu 76): stack bilinmiyor ama istenen dil biliniyor → o dilin varsayılan profilinin sözleşmesi.
describe("dil sözleşmesi — Faz 8 ilk adım (prompt 100)", () => {
  it("dil → varsayılan stack eşlemesi", () => {
    expect(defaultStackForLanguage("python")).toBe("python-pip");
    expect(defaultStackForLanguage("javascript-typescript")).toBe("node-npm");
    expect(defaultStackForLanguage("go")).toBe("go");
    expect(defaultStackForLanguage("rust")).toBe("rust");
    expect(defaultStackForLanguage("ruby")).toBe("ruby");
    expect(defaultStackForLanguage("php")).toBe("php");
    expect(defaultStackForLanguage("java-kotlin")).toBe("maven");
    expect(defaultStackForLanguage("csharp")).toBe("dotnet");
    expect(defaultStackForLanguage("dart")).toBe("dart");
    expect(defaultStackForLanguage("elixir")).toBe("elixir");
    expect(defaultStackForLanguage("swift")).toBe("swift");
    expect(defaultStackForLanguage("unspecified")).toBeNull();
    expect(defaultStackForLanguage(undefined)).toBeNull();
  });

  it("profil komutunun asıl kısmı: hazırlık ön eki atılır, ön eksiz komut aynen", () => {
    expect(profileCoreCommand("{ a || b; } || exit 127; .venv/bin/python -m pytest")).toBe(".venv/bin/python -m pytest");
    expect(profileCoreCommand("npm test")).toBe("npm test");
    expect(isCompoundShellCommand("{ [ -x .venv/bin/python ] || python3 -m venv .venv; }")).toBe(true);
    expect(isCompoundShellCommand("npm install")).toBe(false);
  });

  it("python + HTTP projesi: requirements.txt, test ve lint asıl komutları, Procfile sözleşmesi, kurulum cümlesi", async () => {
    const profile = await loadProfile("python-pip");
    const s = projectContractSection({ language: "python", stackId: "python-pip", profile, httpProject: true });
    expect(s).toContain("## PROJECT CONTRACT — FIRST STEP (this project is python; MyCL uses the python-pip profile)");
    expect(s).toContain("create `requirements.txt` at the project root BEFORE any source file");
    expect(s).toContain("(it prepares `.venv` and installs `requirements.txt` into it)");
    expect(s).toContain("runs the tests with `.venv/bin/python -m pytest`");
    expect(s).toContain("lints with `.venv/bin/ruff check .`");
    expect(s).toContain("the `web:` line of a `Procfile`");
    expect(s).toContain("Declare every runtime dependency there BEFORE you install it; to run your tests you may install the declared dependencies with MyCL's install command");
    expect(s).toContain("Never install a package that is not declared — MyCL rebuilds the environment from that file only, so an undeclared package does not exist for MyCL.");
    expect(s).not.toContain("exit 127");
    expect(s).not.toContain("python3 -m venv");
  });

  it("HTTP değilse başlatma cümlesi yok; Node'da package.json ve npm komutları aynen", async () => {
    const py = projectContractSection({ language: "python", stackId: "python-pip", profile: await loadProfile("python-pip"), httpProject: false });
    expect(py).not.toContain("starts the server");
    const node = projectContractSection({ language: "javascript-typescript", stackId: "node-npm", profile: await loadProfile("node-npm"), httpProject: true });
    expect(node).toContain("create `package.json`");
    expect(node).toContain("(`npm install`)");
    expect(node).toContain("runs the tests with `npm test`, lints with `npm run lint`, and starts the server with `npm run dev`.");
  });

  it("entegrasyon testi satırı (prompt 110, 112): profilin integration çekirdeği; komut ya da profil yoksa satır yok", async () => {
    const py = integrationTestsLine(await loadProfile("python-pip"));
    expect(py).toBe(
      "\n\nMyCL runs the integration tests with `.venv/bin/python -m pytest tests/integration/` in Phase 15 — put the end-to-end " +
        "tests (for an HTTP project: request → response → database state) where that command finds them; without them Phase 15 is skipped.",
    );
    expect(py).not.toContain("rc=$?");
    expect(integrationTestsLine(await loadProfile("node-npm"))).toContain(
      "MyCL runs the integration tests with `npm run --silent test:integration` in Phase 15",
    );
    const base = await loadProfile("python-pip");
    expect(integrationTestsLine({ ...base!, commands: { ...base!.commands, integration: undefined } })).toBe("");
    expect(integrationTestsLine(null)).toBe("");
    // Sözleşme bölümü artık bu cümleyi taşımaz (iki kez yazılmasın).
    expect(projectContractSection({ language: "python", stackId: "python-pip", profile: base, httpProject: true })).not.toContain(
      "integration tests",
    );
  });

  it("Faz 8 proje bölümleri (prompt 112): satır harita yerleştirmesinden sonra da, dil sözleşmesiyle birlikte de bir kez; düzeltme kipinde yok", async () => {
    const py = await loadProfile("python-pip");
    const line = integrationTestsLine(py);
    const count = (t: string) => t.split("MyCL runs the integration tests with").length - 1;
    const contract = projectContractSection({ language: "python", stackId: "python-pip", profile: py, httpProject: true });
    // Harita requirements.txt yerleştirdi → stack python-pip tespit ediliyor: sözleşme yok, satır var.
    const placed = phase8ProjectSections({ freshStack: "python-pip", isFixMode: false, languageContract: contract, integrationLine: line });
    expect(placed).not.toContain("## PROJECT CONTRACT");
    expect(count(placed)).toBe(1);
    expect(placed).toContain(".venv/bin/python -m pytest tests/integration/");
    // Stack bilinmiyor, istenen dil python → profil dilin varsayılanından; sözleşme + satır, satır bir kez.
    expect(devCommandStack("unknown", "python")).toBe("python-pip");
    const fresh = phase8ProjectSections({ freshStack: "unknown", isFixMode: false, languageContract: contract, integrationLine: line });
    expect(fresh).toContain("## PROJECT CONTRACT");
    expect(count(fresh)).toBe(1);
    // Düzeltme kipinde satır yok.
    expect(phase8ProjectSections({ freshStack: "python-pip", isFixMode: true, languageContract: contract, integrationLine: line })).toBe("");
  });

  it("profil yok → '' (genel bölümle sürülür)", () => {
    expect(projectContractSection({ language: "python", stackId: "python-pip", profile: null, httpProject: true })).toBe("");
  });

  it("ilk adım seçimi: sözleşme varsa o; unspecified (sözleşme '') → prompt 85 metni; düzeltme kipinde ve bildirim dosyası varken yok", () => {
    expect(firstStepSection("unknown", false, "\n\n## PROJECT CONTRACT")).toBe("\n\n## PROJECT CONTRACT");
    expect(firstStepSection("unknown", false, "")).toBe(PROJECT_MANIFEST_SECTION);
    expect(firstStepSection("unknown", true, "\n\n## PROJECT CONTRACT")).toBe("");
    expect(firstStepSection("python-pip", false, "\n\n## PROJECT CONTRACT")).toBe("");
  });

  it("DEV_COMMAND: stack unknown + python → python-pip sözleşmesi; dil yoksa bugünkü iki sözleşmeli metin; stack biliniyorsa aynen", async () => {
    expect(devCommandStack("unknown", "python")).toBe("python-pip");
    expect(devCommandStack("unknown", "unspecified")).toBe("unknown");
    expect(devCommandStack("node-npm", "python")).toBe("node-npm");
    const py = await loadProfile("python-pip");
    const text = templateDevCommand(devCommandStack("unknown", "python"), resolveCommand(py, "dev"));
    expect(text).toContain("the `web:` line of a `Procfile`");
    expect(text).toContain("(fallback when there is no Procfile: `.venv/bin/python -m uvicorn main:app --reload`)");
    expect(templateDevCommand(devCommandStack("unknown", undefined), null)).toContain("Node: the package.json `dev` script");
  });
});
