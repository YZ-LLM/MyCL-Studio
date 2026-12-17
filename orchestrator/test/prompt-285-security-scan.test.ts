// Prompt 285 (deneme 305, kitaplik-303): ilk kurulumun gerçek uygulama doğrulama dosyası Faz 13'ten SONRA yazıldığı için kendi
// isteğinde taranmadı; sonraki isteğin Faz 13'ü dosyada `new RegExp(esc(…))` buldu (detect-non-literal-regexp), düzeltme eski test
// koruması tarafından iki kez reddedildi ("5 yer değişti"), iş 24 dk'da bitmedi. Artık: doğrulama dosyası yazıldığı adımda Faz 13'ün
// semgrep kurallarıyla taranır (bulguyu yazan yol düzeltir), yazan ajanlar düz metin eşleştirmesi kuralını taşır, MyCL'in önceki bir
// istekte yazdığı doğrulama dosyasındaki yalnız güvenlik düzeltmesi dar sınırla onaylanır.

import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseSemgrepJson, scanFilesForSecurity } from "../src/base/mechanical-runner.js";
import { getSpec } from "../src/phase-registry.js";
import { E2E_UNIQUE_DATA_RULES, PLAIN_TEXT_MATCH_RULE } from "../src/playwright-setup.js";
import { securityFact, VERIFY_SECURITY_SCAN_EVENT } from "../src/verify-feature.js";
import {
  approveSecurityFixLosses,
  assertionTails,
  lostExpectations,
  OLD_TEST_SECURITY_FIX_APPROVED_EVENT,
  securityFixUnits,
} from "../src/gate-autofix.js";
import type { State } from "../src/types.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const src = (f: string) => oneLine(codeText(readFileSync(new URL(`../src/${f}`, import.meta.url), "utf-8")));
const vf = src("verify-feature.ts");
const ga = src("gate-autofix.ts");

const FINDING_JSON = JSON.stringify({
  results: [
    {
      check_id: "javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp",
      path: "tests/e2e/bug-1.spec.ts",
      start: { line: 6, col: 3 },
      end: { line: 6, col: 70 },
      extra: { message: "RegExp() called with a `name`\n function argument" },
    },
  ],
  errors: [],
});
const CLEAN_JSON = JSON.stringify({ results: [], errors: [] });
const SCOPED = (getSpec(13)?.mechanical_config?.extra_scans ?? []).filter(
  (e) => e.scoped_cmd_template?.includes("{files}") && /\bsemgrep\b/.test(e.scoped_cmd_template),
);

describe("dosyaya daraltılmış Faz 13 semgrep taraması", () => {
  it("semgrep JSON çıktısı okunur; okunamayan çıktı null", () => {
    expect(parseSemgrepJson(FINDING_JSON)).toEqual([
      { path: "tests/e2e/bug-1.spec.ts", rule: "detect-non-literal-regexp", line: 6, endLine: 6, message: "RegExp() called with a `name` function argument" },
    ]);
    expect(parseSemgrepJson(`uyarı satırı\n${CLEAN_JSON}`)).toEqual([]);
    expect(parseSemgrepJson("Error: boom")).toBeNull();
    expect(parseSemgrepJson('{"errors":[]}')).toBeNull();
  });

  it("Faz 13'ün dosyaya daraltılabilen semgrep taramalarının hepsi `--json` ile verilen dosyada koşar; aynı bulgu bir kez", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mycl-285-"));
    try {
      const cmds: string[] = [];
      const scan = await scanFilesForSecurity(dir, ["tests/e2e/bug-1.spec.ts"], async (cmd, cwd) => {
        cmds.push(cmd);
        expect(cwd).toBe(dir);
        return { code: 1, stdout: FINDING_JSON, stderr: "" };
      });
      expect(SCOPED.length).toBeGreaterThanOrEqual(4);
      expect(cmds).toHaveLength(SCOPED.length);
      for (const c of cmds) {
        expect(c).toContain("'tests/e2e/bug-1.spec.ts'");
        expect(c.endsWith(" --json")).toBe(true);
      }
      expect(cmds.some((c) => c.startsWith("semgrep --config auto "))).toBe(true);
      expect(scan).toEqual({ kind: "findings", findings: parseSemgrepJson(FINDING_JSON), skipped: [] });
      // Faz 13 ile aynı dışlama dosyası (semgrep'in varsayılanı tests/ klasörünü atlar).
      expect(await readFile(join(dir, ".semgrepignore"), "utf-8")).not.toBe("");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("temiz; koşamayan tarama sessizce temiz sayılmaz (adı ve nedeni), hiçbiri koşamadıysa `skipped`", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mycl-285-"));
    try {
      expect(await scanFilesForSecurity(dir, ["a.ts"], async () => ({ code: 0, stdout: CLEAN_JSON, stderr: "" }))).toEqual({ kind: "clean", skipped: [] });
      let n = 0;
      const mixed = await scanFilesForSecurity(dir, ["a.ts"], async () =>
        n++ === 0 ? { code: 127, stdout: "", stderr: "semgrep: command not found" } : { code: 0, stdout: CLEAN_JSON, stderr: "" },
      );
      expect(mixed.kind).toBe("clean");
      expect(mixed.skipped).toEqual([`${SCOPED[0]!.name}: araç yok`]);
      const none = await scanFilesForSecurity(dir, ["a.ts"], async () => ({ code: 2, stdout: "", stderr: "fatal" }));
      expect(none.kind).toBe("skipped");
      expect(none.skipped).toHaveLength(SCOPED.length);
      expect(none.skipped[0]).toContain("çıkış 2");
      const unread = await scanFilesForSecurity(dir, ["a.ts"], async () => ({ code: 1, stdout: CLEAN_JSON, stderr: "" }));
      expect(unread.kind).toBe("skipped");
      expect(unread.skipped[0]).toContain("bulgu okunamadı");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("doğrulama dosyası yazıldığı adımda taranır (kaynağında önleme)", () => {
  it("ilk yazım: bağ denetiminden sonra, koşudan önce; bulguyu yazan yol bir kez düzeltir, kalırsa dosya silinir ve olgusuyla bağımsız yazım", () => {
    const core = vf.slice(vf.indexOf("async function verifyIntentCore("));
    const at = (s: string) => core.indexOf(s);
    expect(at("const sec = await ensureSecureSpec(state.project_root, specRel,")).toBeGreaterThan(at("const bound = await ensureAcBound("));
    expect(at("const sec = await ensureSecureSpec(state.project_root, specRel,")).toBeLessThan(at("const firstRun = await runGeneratedTest(state.project_root, specRel);"));
    expect(core).toContain("const rebound = sec.rewritten && sec.findings.length === 0 ? acBindingErrors(await safeRead(specAbs), new Set(acs.map((a) => a.id))) : [];");
    expect(core).toContain(
      'if (sec.findings.length > 0 || rebound.length > 0) { await rm(specAbs, { force: true }); return { result: (aborted() ? null : await rewrite([sec.findings.length > 0 ? securityFact(sec.seen) : unboundFact(rebound)])) ?? { outcome: "cannot_run", reason: "guard_tripped" } }; }',
    );
    expect(vf).toContain("await regenerate(");
    expect(vf).toContain("Rewrite ${specRel} without the flagged code and keep every assertion. ${PLAIN_TEXT_MATCH_RULE}");
  });
  it("onarım turundan sonra geçen içerik de taranır; bağımsız yazımın her denemesi koşmadan taranır", () => {
    expect(vf).toContain(
      'const late = beforeRepair !== null ? await securityFindingsOf(state.project_root, specRel, "repaired", budget.clean, budget.track) : []; if (late.length > 0) { await rounds("pass"); await rm(specAbs, { force: true }); return { result: (aborted() ? null : await rewrite([securityFact(budget.track.seen)])) ?? { outcome: "cannot_run", reason: "guard_tripped" } }; } await rounds("pass"); return { result: { outcome: "pass" } };',
    );
    const body = vf.slice(vf.indexOf("export async function independentRealAppRewrite("), vf.indexOf("export function buildBugGateSystemPrompt("));
    expect(body.indexOf("const insecure = await securityFindingsOf(root, specRel, tag, p.clean, p.track);")).toBeGreaterThan(body.indexOf("const unbound = acBindingErrors("));
    expect(body.indexOf("const insecure = await securityFindingsOf(root, specRel, tag, p.clean, p.track);")).toBeLessThan(body.indexOf("const run = await runGeneratedTest(root, specRel);"));
    expect(body).toContain("await audit(`insecure ${tag} ${insecure[0]}`); await rm(specAbs, { force: true }); facts.push(securityFact(insecure)); continue;");
  });
  it("adım sonu süpürmesi: adımın değiştirdiği ve bulgusuz taranmamış doğrulama dosyası taranır, bulgu taşıyan silinir", () => {
    expect(vf).toContain("const out = await verifyIntentCore(intentEn, deps, budget); await sweepInsecureVerifySpecs(deps.state.project_root, budget.prior, budget.clean); return out;");
    expect(vf).toContain("for (const f of [specRel, e2eSpecPath(layout, `${slug}-independent`)]) budget.prior.set(f, await safeRead(join(state.project_root, f)));");
    expect(vf).toContain('for (const [rel, before] of prior) { const abs = join(root, rel); const now = (await fileExists(abs)) ? await safeRead(abs) : null; if (now === null || now === before || clean.get(rel) === now) continue; if ((await securityFindingsOf(root, rel, "sweep")).length === 0) continue; await rm(abs, { force: true });');
    expect(vf).toContain('if (scan.kind !== "findings") clean?.set(rel, await safeRead(join(root, rel)));');
    expect(VERIFY_SECURITY_SCAN_EVENT).toBe("verify-security-scan");
    // Kapı olayı yazılmaz: `-fail` son eki hükmün açık kapı düşüşü olurdu.
    expect(VERIFY_SECURITY_SCAN_EVENT.endsWith("-fail")).toBe(false);
  });
});

describe("test yazan ajanlar düz metin eşleştirmesi kuralını taşır", () => {
  it("ortak veri kuralı (her yazım ve onarım istemi) kuralı taşır; eski cümle aynen", () => {
    expect(E2E_UNIQUE_DATA_RULES).toContain(PLAIN_TEXT_MATCH_RULE);
    expect(E2E_UNIQUE_DATA_RULES).toContain("when checking the test's OWN generated unique value inside longer text, a substring match is fine.");
    expect(PLAIN_TEXT_MATCH_RULE).toContain("NEVER build a RegExp from a variable");
    expect(PLAIN_TEXT_MATCH_RULE).toContain("`locator(sel, { hasText: value })`");
    expect(securityFact(["line 6: detect-non-literal-regexp — x"])).toContain("line 6: detect-non-literal-regexp — x");
    expect(securityFact(["x"])).toContain(PLAIN_TEXT_MATCH_RULE);
  });
});

const BASE = [
  "// MyCL generated E2E",
  "import { test, expect } from '@playwright/test';",
  "function esc(s: string) { return s.replaceAll('.', '[.]'); }",
  "test('AC1 liste', async ({ page }) => {",
  "  const opt = sel.getByRole('option', { name: new RegExp(esc(memberName)) });",
  "  await expect(sel.getByRole('option', { name: new RegExp(esc(title)) })).toHaveCount(0);",
  "  await expect(page.getByText('Kaydedildi')).toBeVisible();",
  "});",
].join("\n");
const FIXED = [
  "// MyCL generated E2E",
  "import { test, expect } from '@playwright/test';",
  "test('AC1 liste', async ({ page }) => {",
  "  const opt = sel.getByRole('option', { name: memberName });",
  "  await expect(sel.getByRole('option', { name: title })).toHaveCount(0);",
  "  await expect(page.getByText('Kaydedildi')).toBeVisible();",
  "});",
].join("\n");
const REL = "tests/e2e/bug-1.spec.ts";

describe("eski MyCL doğrulama dosyasında güvenlik düzeltmesinin sınırı (deneme 305 biçimi)", () => {
  it("işaretli satır, onun kullandığı ve artık anılmayan kaçış işlevi ve o işlevi kullanan öteki satır sınırdadır; düzeltmenin kaybı sınırın içinde", () => {
    const units = securityFixUnits(BASE, FIXED, REL, [{ line: 6, endLine: 6 }]);
    const lost = lostExpectations(BASE, FIXED, REL);
    expect(lost.length).toBe(3);
    for (const u of lost) expect(units).toContain(u);
  });
  it("sınır dışı: beklenti metnini değiştiren satır; işaretli satırın kullanmadığı tanım eklenmez", () => {
    const weakened = FIXED.replace("getByText('Kaydedildi')", "getByText('Kaydedil')");
    const units = securityFixUnits(BASE, weakened, REL, [{ line: 6, endLine: 6 }]);
    const outside = lostExpectations(BASE, weakened, REL).filter((u) => !units.includes(u));
    expect(outside).toHaveLength(1);
    expect(outside[0]).toContain("Kaydedildi");
    // İşaret yalnız 7. satırda (kaçış işlevini kullanmıyor) → işlev ve 5. satır sınıra girmez.
    const narrow = securityFixUnits(BASE, FIXED, REL, [{ line: 7, endLine: 7 }]);
    expect(lostExpectations(BASE, FIXED, REL).filter((u) => !narrow.includes(u))).toHaveLength(3);
  });
  it("aday olmayan ihlal taranmadan aynen kalır: kullanıcının testi (işaretsiz), silinen test, başka tür", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mycl-285-"));
    try {
      const state = { project_root: dir } as State;
      const userBase = BASE.replace("// MyCL generated E2E\n", "");
      const v = { kind: "old-test-expectation" as const, file: REL, reason: "r", lost: lostExpectations(userBase, FIXED, REL) };
      expect(await approveSecurityFixLosses(state, [v], [{ rel: REL, before: userBase, after: FIXED }])).toEqual([v]);
      const del = { ...v, lost: ["x", "<deleted>"] };
      expect(await approveSecurityFixLosses(state, [del], [{ rel: REL, before: BASE, after: null }])).toEqual([del]);
      const other = { kind: "harness-loosening" as const, file: REL, reason: "r" };
      expect(await approveSecurityFixLosses(state, [other], [{ rel: REL, before: BASE, after: FIXED }])).toEqual([other]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it("iddia kuyrukları: güvenlik düzeltmesi konuyu değiştirir, kuyruğu değiştiremez (`.not`, eşleştirici, beklenen değer)", () => {
    const sorted = (t: string) => assertionTails(t, REL).sort();
    expect(assertionTails(BASE, REL)).toEqual([". toHaveCount ( 0 )", ". toBeVisible ( )"]);
    expect(sorted(FIXED)).toEqual(sorted(BASE));
    expect(sorted(FIXED.replace(").toHaveCount(0)", ").not.toHaveCount(0)"))).not.toEqual(sorted(BASE));
    expect(sorted(FIXED.replace(").toHaveCount(0)", ").toHaveCount(1)"))).not.toEqual(sorted(BASE));
    expect(sorted(FIXED.replace(").toBeVisible()", ").toBeHidden()"))).not.toEqual(sorted(BASE));
    expect(assertionTails("await expect.soft(x).toBe(2);", REL)).toEqual([". toBe ( 2 )"]);
  });
  it("kablolama: Faz 8 ve kapı düzeltmesinin ölçüsü ile akış sonu ölçüsü aynı onaydan geçer; onay kayda yazılmaz, her ölçüm içerikle karar verir", () => {
    expect(ga).toContain("...(await approveSpecRemovalLosses( state, await approveValueChangeLosses(state, await approveSecurityFixLosses(state, detectIntegrityViolations(withBase, oldTests, approved), withBase), withBase, approved), withBase, )),"); // prompt 287: şartname kaldırma onayı en dışta
    expect(ga).toContain("const kept = await approveSpecRemovalLosses( state, await approveValueChangeLosses(state, await approveSecurityFixLosses(state, violations, changes), changes, ctx.approved), changes, ); return { ok: true, violations: await approvePlanDeletionLosses(state, kept, changes), unknown };");
    expect(ga).toContain("if (sorted(base) !== sorted(after)) { securityFixAllowanceCache.set(key, null); return null; }");
    expect(ga).toContain('if (now.kind === "skipped" || now.skipped.length > 0) transient = true; else if (now.kind === "clean") {');
    expect(ga).toContain('if (was.kind === "findings") units = securityFixUnits(base, after, rel, was.findings);');
    expect(ga).toContain("if (!transient) securityFixAllowanceCache.set(key, units);");
    expect(ga).toContain('typeof base === "string" && isMyclGeneratedE2e(base) && typeof c?.after === "string";');
    expect(ga).toContain(".trimStart().startsWith(MYCL_GENERATED_E2E_MARK); }"); // BOM ayıklaması öteki işaret denetimleriyle aynı (düz karakter)
    const fn = ga.slice(ga.indexOf("export async function approveSecurityFixLosses("), ga.indexOf("async function structurePlanDeletionsOfRequest("));
    expect(fn).not.toContain("appendBehaviorConsent");
    expect(OLD_TEST_SECURITY_FIX_APPROVED_EVENT).toBe("old-test-security-fix-approved");
  });
});
