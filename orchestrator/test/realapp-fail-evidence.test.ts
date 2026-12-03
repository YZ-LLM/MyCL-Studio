import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  EVIDENCE_CONTEXT_MAX_CHARS,
  EVIDENCE_RUN_MAX_CHARS,
  WAITING_STEP_UNKNOWN,
  errorContextPath,
  extractFailSnippet,
  extractWaitingStep,
  realAppFailNote,
  writeRealAppFailEvidence,
} from "../src/verify-feature.js";
import { codeText } from "./helpers/source-text.js";

// Prompt 172 (koşu 151): "Test timeout of 30000ms exceeded" düşüşünde hangi adımda beklendiği kayıtta yoktu; yeniden deneme
// yalnız 120 karakterlik bir cümle görüyordu.
const FRAME_OUT = [
  "  1) [chromium] › mycl-e2e/bug.spec.ts:12:3 › toplamlar doğru hesaplanır",
  "    Test timeout of 30000ms exceeded.",
  "    Error: locator.click: Test timeout of 30000ms exceeded.",
  "    Call log:",
  "      - waiting for getByRole('button', { name: 'Ödendi' })",
  "      40 |   await page.goto('/');",
  "    > 41 |   await page.getByRole('button', { name: 'Ödendi' }).click();",
  "         |                                                     ^",
  "    Error Context: test-results/bug-toplamlar-chromium/error-context.md",
  "  1 failed",
].join("\n");

describe("bekleyen adım (prompt 172)", () => {
  const cases: Array<{ name: string; out: string; want: string | null }> = [
    { name: "kod çerçevesi satırı varsa o", out: FRAME_OUT, want: "> 41 |   await page.getByRole('button', { name: 'Ödendi' }).click();" },
    {
      name: "kod çerçevesi yok, 'waiting for' varsa o",
      out: "Test timeout of 30000ms exceeded.\nCall log:\n  - waiting for locator('#total')\n1 failed",
      want: "- waiting for locator('#total')",
    },
    { name: "hiçbiri yoksa null", out: "Test timeout of 30000ms exceeded.\n1 failed", want: null },
    { name: "renk kodları atılır", out: "\u001b[31m> 7 | await x();\u001b[39m", want: "> 7 | await x();" },
  ];
  for (const c of cases) {
    it(c.name, () => expect(extractWaitingStep(c.out)).toBe(c.want));
  }
  it("özet (extractFailSnippet) değişmedi: aynı çıktıdan aynı metin", () => {
    expect(extractFailSnippet(FRAME_OUT)).toContain("Test timeout of 30000ms exceeded.");
  });
});

describe("Error Context yolu (prompt 172)", () => {
  const root = "/proj/app";
  it("proje içindeki göreli yol çözülür", () => {
    expect(errorContextPath(FRAME_OUT, root)).toEqual({
      ok: true,
      abs: "/proj/app/test-results/bug-toplamlar-chromium/error-context.md",
      rel: "test-results/bug-toplamlar-chromium/error-context.md",
    });
  });
  it("proje dışı yol reddedilir", () => {
    expect(errorContextPath("Error Context: ../../etc/passwd", root)).toMatchObject({ ok: false, reason: "proje kökü dışında" });
    expect(errorContextPath("Error Context: /etc/passwd", root)).toMatchObject({ ok: false });
  });
  it("yol yoksa null", () => expect(errorContextPath("1 failed", root)).toBeNull());
});

describe("kanıt dosyası (prompt 172)", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "mycl-realapp-ev-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });
  it("koşuların çıktısı ve hata bağlamının başı tek dosyada", async () => {
    await mkdir(join(root, "test-results", "bug-toplamlar-chromium"), { recursive: true });
    const ctx = "PAGE SNAPSHOT\n" + "x".repeat(EVIDENCE_CONTEXT_MAX_CHARS + 500);
    await writeFile(join(root, "test-results", "bug-toplamlar-chromium", "error-context.md"), ctx);
    const r = await writeRealAppFailEvidence({
      projectRoot: root,
      requestTs: 111,
      slug: "verify-toplamlar",
      now: 222,
      runs: [
        { label: "first run", output: "FIRST OUTPUT\nTest timeout of 30000ms exceeded." },
        { label: "run after repair 1", output: FRAME_OUT },
      ],
    });
    expect(r).toEqual({ path: join(".mycl", "traces", "realapp-fail-111-222-verify-toplamlar.md") });
    const text = await readFile(join(root, (r as { path: string }).path), "utf-8");
    expect(text).toContain("## Output — first run");
    expect(text).toContain("FIRST OUTPUT");
    expect(text).toContain("## Output — run after repair 1");
    expect(text).toContain("Waiting step: > 41 |   await page.getByRole('button', { name: 'Ödendi' }).click();");
    expect(text).toContain("PAGE SNAPSHOT");
    expect(text).not.toContain("x".repeat(EVIDENCE_CONTEXT_MAX_CHARS + 1));
  });
  it("koşu çıktısı son 20 bin karakterle sınırlı", async () => {
    const long = "A".repeat(5000) + "B".repeat(EVIDENCE_RUN_MAX_CHARS);
    const r = await writeRealAppFailEvidence({ projectRoot: root, requestTs: 1, slug: "s", now: 2, runs: [{ label: "run", output: long }] });
    const text = await readFile(join(root, (r as { path: string }).path), "utf-8");
    expect(text).toContain("[first 5000 chars cut]");
    expect(text).not.toContain("A");
  });
  it("bağlam dosyası okunamazsa ya da proje dışındaysa bu yazılır", async () => {
    const r1 = await writeRealAppFailEvidence({ projectRoot: root, requestTs: 1, slug: "a", now: 3, runs: [{ label: "run", output: FRAME_OUT }] });
    expect(await readFile(join(root, (r1 as { path: string }).path), "utf-8")).toContain("could not be read");
    const r2 = await writeRealAppFailEvidence({
      projectRoot: root,
      requestTs: 1,
      slug: "b",
      now: 4,
      runs: [{ label: "run", output: "Error Context: ../outside.md" }],
    });
    expect(await readFile(join(root, (r2 as { path: string }).path), "utf-8")).toContain("rejected: outside the project root");
  });
  it("yazılamazsa hata döner (çağıran görünür not yazar)", async () => {
    await writeFile(join(root, ".mycl"), "dosya, klasör değil");
    const r = await writeRealAppFailEvidence({ projectRoot: root, requestTs: 1, slug: "c", now: 5, runs: [{ label: "run", output: "x" }] });
    expect(r).toHaveProperty("error");
  });
});

describe("sonraki denemenin notu (prompt 172)", () => {
  it("özet + bekleyen adım + kanıt yolu", () => {
    const n = realAppFailNote({ failSnippet: "Test timeout of 30000ms exceeded.", waitingStep: "> 41 | click()", evidencePath: ".mycl/traces/f.md" });
    expect(n).toBe("Test timeout of 30000ms exceeded. | bekleyen adım: > 41 | click() | kanıt dosyası (Read ile okunabilir): .mycl/traces/f.md");
  });
  it("bekleyen adım yoksa açıkça yazılır; kanıt yazılamadıysa nedeni", () => {
    const n = realAppFailNote({ failSnippet: "1 failed", evidenceError: "EACCES" });
    expect(n).toContain(`bekleyen adım: ${WAITING_STEP_UNKNOWN}`);
    expect(n).toContain("kanıt dosyası yazılamadı: EACCES");
  });
  it("kablolama: not işe 1500 karaktere kadar gider; denetim ve sohbet kanıt yolunu taşır", () => {
    const idx = codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8"));
    expect(idx).toContain("`gerçek-app doğrulaması: sorun sürüyor — ${realAppFailNote(result)}`");
    expect(idx).toContain("{ lastFailMax: REALAPP_FAIL_NOTE_MAX },");
    expect(idx).toContain("const REALAPP_FAIL_NOTE_MAX = 1500;");
    expect(idx).toContain("(result.evidencePath ? ` || kanıt: ${result.evidencePath}` :");
    const vf = codeText(readFileSync(new URL("../src/verify-feature.ts", import.meta.url), "utf-8"));
    // Tam Test'in düşüş satırı da kanıt yolunu gösterir (yol yoksa satır aynen)
    const ft = codeText(readFileSync(new URL("../src/full-test.ts", import.meta.url), "utf-8"));
    expect(ft).toContain('(outcome.evidencePath ? ` (kanıt: ${outcome.evidencePath})` : outcome.evidenceError ? " (kanıt dosyası yazılamadı)" : ""),');
    // geçen koşuda dosya yazılmaz: kanıt yalnız düşüş dönüşünden önce
    expect(vf.indexOf("const ev = await writeRealAppFailEvidence({")).toBeGreaterThan(vf.indexOf('return { result: { outcome: "pass" } };'));
  });
});
