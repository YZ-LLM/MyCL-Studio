// Prompt 287 (deneme 309 ve 310, kitaplik-303): şartnamenin açıkça değiştirdiği ya da kaldırdığı davranış için gereksiz sorular ve
// boşa dönen onarım turları. Saf parçalar doğrudan, I/O bağları kaynak metninden sınanır.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { codeText, oneLine } from "./helpers/source-text.js";
import { specToMarkdown } from "../src/phase-4.js";
import { formatIterationTs } from "../src/devs-paths.js";
import { buildExistingMap, buildPhase3Impact, countedPendingLabels, escalatedItems, impactEscalation } from "../src/phase-3.js";
import { isExpectationLossId, singleUnitTag } from "../src/behavior-consent-gate.js";
import { parseOldTestObsoleteMarkers, specRemovedAcsByLabel, unmatchedBaseLines, OLD_TEST_FIX_NOTE } from "../src/gate-autofix.js";
import { MYCL_GENERATED_E2E_MARK, PLAIN_TEXT_MATCH_RULE, verifySpecLabel } from "../src/playwright-setup.js";
import { specRemovalCoveredLines } from "../src/planned-deletion.js";
import { sliceOldTestOwner } from "../src/phase-8.js";
import { ADVERSARIAL_SYSTEM } from "../src/adversarial-test.js";
import type { Phase3Impact, State } from "../src/types.js";

const src = (f: string) => codeText(readFileSync(new URL(`../src/${f}`, import.meta.url), "utf-8"));

describe("A — dilim sonu eski test sorusu Faz 9 incelemesine bırakılır", () => {
  it("bütün dosyalar bildirildi ve Faz 9 incelemesi koşacak → phase-9; aksi her durumda soru", () => {
    const reported = new Set(["a.test.js", "b.test.js"]);
    expect(sliceOldTestOwner({ files: ["a.test.js", "b.test.js"], reported, phase9Reviews: true })).toBe("phase-9");
    expect(sliceOldTestOwner({ files: ["a.test.js", "c.test.js"], reported, phase9Reviews: true })).toBe("ask");
    expect(sliceOldTestOwner({ files: ["a.test.js"], reported, phase9Reviews: false })).toBe("ask");
    expect(sliceOldTestOwner({ files: [], reported, phase9Reviews: true })).toBe("ask");
  });
  it("dilim döngüsü kararı sliceOldTestOwner'dan alır; ertelemede soru yerine kayıt ve sohbet satırı", () => {
    const p8 = oneLine(src("phase-8.ts"));
    expect(p8).toContain('sliceOldTestOwner({ files, reported: new Set(reports.keys()), phase9Reviews: this.phase9WillReview() }) === "phase-9"');
    // prompt 288: deneme anahtarı Faz 9'u atlıyorsa ya da Faz 9 içindeki risk düzeltmesiyse soru bugünkü gibi; düzeltme dönüşünün atlaması engel değil
    expect(p8).toContain("return this.cliMode && !trialSkipsPhase9(process.env) && this.state.current_phase === 8;");
    expect(p8).toContain("const files = allFiles.filter((f) => !this.deferredOldTests.has(key(f))); if (files.length === 0) return;");
    expect(p8).toContain("await this.deferSliceOldTests(files, reports, `${slice.index}/${total}`, label); } else await this.settleSliceOldTests(lost, files, reports, label);");
  });
});

describe("A — bozuk soru metni: cümle içinde alıntılanan işaret", () => {
  it("ters tırnak içindeki işaretin alanı kapanan ters tırnakta biter", () => {
    const text = "Dosyanın başına `MYCL_OLD_TEST_OBSOLETE: src/a.test.js :: süre 14 gün :: süre 10 gün (AC3)` satırını yorum olarak ekledim.";
    expect(parseOldTestObsoleteMarkers(text)).toEqual([{ file: "src/a.test.js", oldExpectation: "süre 14 gün", newBehavior: "süre 10 gün (AC3)" }]);
  });
  it("alıntıdan sonra cümlede başka satır içi kod varsa alan yine ilk kapanan ters tırnakta biter", () => {
    const text = "I updated it (`MYCL_OLD_TEST_OBSOLETE: tests/a.spec.ts :: shows search box :: search removed`) and also adjusted `helpers.ts`.";
    expect(parseOldTestObsoleteMarkers(text)).toEqual([{ file: "tests/a.spec.ts", oldExpectation: "shows search box", newBehavior: "search removed" }]);
  });
  it("yalnız işaretin kendisi ters tırnaktaysa alan kesilmez (bugünkü gibi okunur)", () => {
    expect(parseOldTestObsoleteMarkers("`MYCL_OLD_TEST_OBSOLETE:` tests/x.spec.ts :: shows search box :: search removed")).toEqual([
      { file: "tests/x.spec.ts", oldExpectation: "shows search box", newBehavior: "search removed" },
    ]);
  });
  it("aynı değişiklik kesişimi yalnız beklenti satırıyla: ortak kapanış ya da gezinme satırı sayılmaz", () => {
    expect(isExpectationLossId("await expect ( page ) . toHaveURL ( /books/ ) ;")).toBe(true);
    expect(isExpectationLossId("self . assertEqual ( a , 1 )")).toBe(true);
    expect(isExpectationLossId("} ) ;")).toBe(false);
    expect(isExpectationLossId("await page . goto ( \"/\" ) ;")).toBe(false);
    expect(isExpectationLossId("const expected = 3 ;")).toBe(false);
    expect(oneLine(src("behavior-consent-gate.ts"))).toContain("const ids = new Set(q.approvedLoss.map(oldTestLossId).filter(isExpectationLossId));");
  });
  it("satır başındaki işaret bugünkü gibi okunur", () => {
    expect(parseOldTestObsoleteMarkers("MYCL_OLD_TEST_OBSOLETE: x.test.js :: eski :: yeni")).toEqual([{ file: "x.test.js", oldExpectation: "eski", newBehavior: "yeni" }]);
  });
  it("düzeltme notu işaretin yerini söyler (cümle içinde değil, dosyaya yazılmaz)", () => {
    expect(OLD_TEST_FIX_NOTE).toContain("never inside a sentence, never quoted again in a summary, and never written into any file");
  });
  it("aynı işte aynı değişiklik ikinci kez sorulmaz: aynı eski beklenti ya da kesişen kayıp; ilgisiz beklenti yine sorulur", () => {
    const g = oneLine(src("behavior-consent-gate.ts"));
    expect(g).toContain("r.sig === `old-test:${q.file}` && sameRequestRecord(r, state.iteration_count ?? 1, taskId) && (r.priorStatement === q.oldExpectation.slice(0, 500) || (r.approvedLoss ?? []).some((u) => ids.has(oldTestLossId(u))))");
  });
});

describe("B — etki sorusu yalnız istenmeyen değişiklik için", () => {
  it("istenen bozma ya da değiştirme yükseltilmez; istenmeyen yükseltilir", () => {
    expect(impactEscalation([{ effect: "breaks", requested: true }]).escalate).toBe(false);
    expect(impactEscalation([{ effect: "breaks", requested: false }]).escalate).toBe(true);
    expect(escalatedItems([{ effect: "breaks", requested: true }, { effect: "changes", requested: false }]).map((a) => a.effect)).toEqual(["changes"]);
  });
  it("sayfa etiketi yalnız tek birimde", () => {
    expect(singleUnitTag("page:books")).toBe(" [page:books]");
    expect(singleUnitTag("page:books, page:loans, page:members")).toBe("");
    expect(singleUnitTag(undefined)).toBe("");
  });
  it("gerekçe şeması dil dayatmaz (Türkçe modda İngilizce gerekçe gelmesin)", () => {
    expect(src("phase-3.ts")).not.toContain("One English sentence");
  });
  it("Faz 8 davranış kapısı istenen maddeyi sormaz (köprü)", () => {
    const g = oneLine(src("behavior-consent-gate.ts"));
    expect(g).toContain('imp0.affected.filter((a) => a.effect !== "at_risk" && a.requested).map((a) => a.sig)');
    expect(g).toContain("if (requestedSigs.has(c.priorSig)) return true;");
  });
});

describe("C — şartnamenin kaldırdığı ölçütün doğrulama testi yapısal bağla onaylı", () => {
  const md = (acs: Array<{ id: string; statement: string }>) =>
    specToMarkdown({
      title: "T",
      scope: "s",
      acceptance_criteria: acs.map((a) => ({ ...a, given: "g", when: "w", then: "t" })),
      out_of_scope: ["x"],
      risks: [{ title: "r", detail: "d" }],
    });
  const L2 = "2026-12-16-20-00-00";
  const L7 = "2026-12-16-23-00-00";
  const map = buildExistingMap({
    units: [],
    specs: [
      { label: L2, md: md([{ id: "AC1", statement: "Books page has a search box" }, { id: "AC2", statement: "Search filters by title" }]), units: ["page:books"] },
      { label: L7, md: md([{ id: "AC7", statement: "Books page has a search box" }]), units: ["page:books", "page:loans"] },
    ],
    edd: [],
    intent: "",
    foreign: false,
  });
  const crit = () => (map.kind === "ok" ? map.criteria : []);
  it("aynı imzalı ölçütün bütün kaynakları (etiket ve AC) haritada", () => {
    const c = crit().find((x) => x.statement.includes("search box"))!;
    expect(c.sources).toEqual([{ label: L2, ac: "AC1" }, { label: L7, ac: "AC7" }]);
  });
  const ITER = 1_800_000_000_000;
  const impactWith = (requested: boolean, over: Partial<Phase3Impact> = {}): Pick<State, "phase3_impact" | "iteration_started_at"> => {
    const id = crit().find((x) => x.statement.includes("search box"))!.id;
    const imp = buildPhase3Impact(map, { touched_units: [], affected: [{ id, effect: "breaks", requested, why: "w" }] }, { indirect_units: [], old_tests: [] }, ITER);
    return { phase3_impact: { ...imp, ...over }, iteration_started_at: ITER };
  };
  it("istenen kaldırma → etiket başına AC kümesi; istenmeyen kabulsüz → boş; kabul edilen → dolu", () => {
    const m = specRemovedAcsByLabel(impactWith(true));
    expect([...m.entries()].map(([k, v]) => [k, [...v]])).toEqual([[L2, ["AC1"]], [L7, ["AC7"]]]);
    expect(specRemovedAcsByLabel(impactWith(false)).size).toBe(0);
    expect(specRemovedAcsByLabel(impactWith(false, { escalate: true, decision: "continue" })).size).toBe(2);
    expect(specRemovedAcsByLabel({ ...impactWith(true), iteration_started_at: ITER + 1 }).size).toBe(0);
  });
  it("doğrulama dosyası etiketi: bug-<damga> adı ve MyCL imzası", () => {
    const ts = 1797442113433;
    expect(verifySpecLabel(`mycl-e2e/bug-${ts}.spec.ts`, `${MYCL_GENERATED_E2E_MARK}\nimport x`)).toBe(formatIterationTs(ts));
    expect(verifySpecLabel(`mycl-e2e/bug-${ts}-search.spec.ts`, `${MYCL_GENERATED_E2E_MARK}\n`)).toBe(formatIterationTs(ts));
    expect(verifySpecLabel(`mycl-e2e/bug-${ts}.spec.ts`, "import x")).toBeNull();
    expect(verifySpecLabel("mycl-e2e/books.spec.ts", `${MYCL_GENERATED_E2E_MARK}\n`)).toBeNull();
  });

  const BASE = [
    "// MyCL generated E2E",
    "import { test, expect } from '@playwright/test';",
    "const booksFilterLabel = 'Ara';",
    "const keep = 'Kitaplar';",
    "test('AC7: Kitaplar sayfasındaki arama kutusu değişmeden kalır', async ({ page }) => {",
    "  await expect(page.getByLabel(booksFilterLabel)).toBeVisible();",
    "});",
    "test('AC8: başlık görünür', async ({ page }) => {",
    "  await expect(page.getByText(keep)).toBeVisible();",
    "});",
  ].join("\n");
  const AFTER = [BASE.split("\n").slice(0, 2), "const keep = 'Kitaplar';", BASE.split("\n").slice(7)].flat().join("\n");
  it("kaldırılan ölçütün bloğu ve artık kullanılmayan sabiti kapsanır; başka ölçütün bloğu kapsanmaz", () => {
    const r = specRemovalCoveredLines(BASE, "mycl-e2e/bug-1.spec.ts", new Set(["AC7"]), AFTER);
    expect([...r.lines].sort((a, b) => a - b)).toEqual([2, 4, 5, 6]);
    expect(r.all).toBe(false);
  });
  it("dosyanın bütün AC blokları kaldırılan ölçütlerse silme tamamen kapsanır", () => {
    const r = specRemovalCoveredLines(BASE, "mycl-e2e/bug-1.spec.ts", new Set(["AC7", "AC8"]), null);
    expect(r.all).toBe(true);
    expect(r.lines.size).toBe(BASE.split("\n").length);
  });
  it("bir blok başka ölçütse silme kapsanmaz (yalnız ilgili blok)", () => {
    const r = specRemovalCoveredLines(BASE, "mycl-e2e/bug-1.spec.ts", new Set(["AC7"]), null);
    expect(r.all).toBe(false);
    expect([...r.lines].sort((a, b) => a - b)).toEqual([4, 5, 6]);
  });
  it("onay zinciri iki yerde; onaylı silme geri alma nedeni değil", () => {
    const g = oneLine(src("gate-autofix.ts"));
    expect(g).toContain("...(await approveSpecRemovalLosses( state, await approveValueChangeLosses(");
    expect(g).toContain("const kept = await approveSpecRemovalLosses( state, await approveValueChangeLosses(");
    const p8 = oneLine(src("phase-8.ts"));
    expect(p8).toContain("deletedTestFiles = deletedTestFiles.filter((p) => !(approved.get(p) ?? []).includes(OLD_TEST_DELETED_MARK));");
  });
  it("Faz 3 haritası: bitmemiş spec countedPendingLabels kuralıyla sayılır", () => {
    const p3 = oneLine(src("phase-3.ts"));
    expect(p3).toContain("counted: countedPendingLabels(all, verifyLabels, reqTs !== undefined ? formatIterationTs(reqTs) : current) };"); // prompt 291: countedIterSpecs
    expect(p3).toContain("if (s.pending && !counted.has(s.label)) continue;");
  });
  it("countedPendingLabels: doğrulama dosyası var ve sıradaki spec de doğrulamalı ya da yok → sayılır", () => {
    const v = new Set(["L1", "L3"]);
    const specs = [
      { label: "L1", pending: true },
      { label: "L3", pending: true },
    ];
    expect([...countedPendingLabels(specs, v, "L9")].sort()).toEqual(["L1", "L3"]);
  });
  it("countedPendingLabels: arada doğrulamasız spec (aynı isteğin sonraki denemesi olabilir) → belirsiz, sayılmaz", () => {
    const v = new Set(["L1"]);
    expect([...countedPendingLabels([{ label: "L1", pending: true }, { label: "L2", pending: true }], v, "L9")]).toEqual([]);
    expect([...countedPendingLabels([{ label: "L1", pending: true }, { label: "L2", pending: false }], v, "L9")]).toEqual([]);
  });
  it("countedPendingLabels: doğrulamasız ya da bu isteğin kendi denemesi sayılmaz; bitmiş spec kurala girmez", () => {
    expect([...countedPendingLabels([{ label: "L1", pending: true }], new Set(), "L9")]).toEqual([]);
    expect([...countedPendingLabels([{ label: "L5", pending: true }], new Set(["L5"]), "L5")]).toEqual([]);
    expect([...countedPendingLabels([{ label: "L1", pending: false }], new Set(["L1"]), "L9")]).toEqual([]);
  });
  it("unmatchedBaseLines: aynı metinli iki satırdan giden konumla bulunur", () => {
    const base = ["test('AC1 a', () => {", "  expect(h).toBe(1);", "});", "test('AC2 b', () => {", "  expect(h).toBe(1);", "  expect(k).toBe(2);", "});"].join("\n");
    const after = ["test('AC1 a', () => {", "  expect(h).toBe(1);", "});", "test('AC2 b', () => {", "  expect(k).toBe(2);", "});"].join("\n");
    expect([...unmatchedBaseLines(base, after, "a.spec.ts")!]).toEqual([4]);
    expect(unmatchedBaseLines(base, null, "a.spec.ts")!.size).toBe(7);
  });
  it("onay havuzu yalnız gerçekten giden kapsanan satırlardan", () => {
    const g = oneLine(src("gate-autofix.ts"));
    expect(g).toContain("const gone = acs && typeof base === \"string\" ? unmatchedBaseLines(base, c!.after, v.file) : null;"); // prompt 291: kapsamadan önce
    expect(g).toContain("[...cov.lines].filter((i) => gone.has(i))");
    // inceleme bulgusu: silme işareti yalnız öteki bütün kayıplar onaylandıysa (AC'siz blok kalan kayıptır)
    expect(g).toContain("(v.lost ?? []).includes(OLD_TEST_DELETED_MARK) && take.length === others.length) take.push(OLD_TEST_DELETED_MARK);");
  });
});

describe("D — yeni test dosyası yazıldığı Faz 8'de taranır", () => {
  it("düşman testi talimatı değişkenden RegExp kurmayı yasaklar", () => {
    expect(ADVERSARIAL_SYSTEM).toContain(`- When a test must find a value inside longer text: ${PLAIN_TEXT_MATCH_RULE}`);
  });
  it("son takım yeşilse düşman testinden sonra tarama; onarım test yalnız turuyla; Faz 13 yerine geçmez", () => {
    const p8 = oneLine(src("phase-8.ts"));
    expect(p8).toContain("await this.runIndependentAdversarialTest(cmd); await this.scanNewTestFiles(cmd);");
    expect(p8).toContain('if (c.status !== "A" || !isTestPath(c.path)) continue;');
    expect(p8).toContain("const r = await scanFilesForSecurity(root, files, undefined, NEW_TEST_SCAN_PHASES);");
    expect(p8).toContain('gateLabel: "Faz 8 security scan of this request\'s new test files"');
  });
  it("hata analizi iletisi dosyanın bu istekte yazılıp yazılmadığını istek tabanından söyler", () => {
    const v = oneLine(src("verify-feature.ts"));
    expect(v).toContain("((await requestChangedFiles(state).catch(() => null)) ?? []).includes(rel)");
    expect(v).toContain("bu test MyCL'in bu istekte yazdığı ya da değiştirdiği bir test ama gerçek uygulama doğrulama testi değil");
  });
});
