// Prompt 167: Faz 5 kapsam dışı bırakılan istekte Faz 6 onayı arayüz değişmeden ÖNCE alınıyor, arayüz sonra Faz 8'de
// değişiyordu (koşu 148 + 6 istek). Kaynağında önleme (Faz 3 kapsam kuralı), gösterilen = uygulanan (brif listesi) ve kesin
// emniyet (onay anının ağacı ↔ Faz 9 sonrası ağaç; arayüz değiştiyse Faz 6 bir kez yeniden).

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { changedSinceIterationBase, recordUiReviewBase } from "../src/git.js";
import { resolveUnits } from "../src/fix/route-resolver.js";
import { classifyUiImpact, uiReReviewDecision } from "../src/phase-6.js";
import { briefPhaseLists, computeNeededPhases } from "../src/phase-3.js";

const src = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf-8");
import { codeText, oneLine } from "./helpers/source-text.js";

describe("uiReReviewDecision — tablo", () => {
  const base = { skipUi: false, foreign: false, reviewed: true, fixFlow: false, phase5OutOfScope: true, alreadyReopened: false };
  it.each([
    ["Faz 5 kapsam dışı + arayüz değişti → yeniden aç", { impact: { ui: 2, unclassified: 0 } }, "reopen"],
    ["Faz 5 kapsam dışı + sınıflandırılamayan kaynak → yeniden aç", { impact: { ui: 0, unclassified: 1 } }, "reopen"],
    ["Faz 5 kapsam dışı + ölçülemedi → yeniden aç (güvenli taraf)", { impact: "unknown" as const }, "reopen"],
    ["Faz 5 kapsam dışı + arayüz değişmedi → hiçbir şey", { impact: { ui: 0, unclassified: 0 } }, "none"],
    ["istekte zaten bir kez yeniden açıldı → hiçbir şey", { alreadyReopened: true, impact: { ui: 3, unclassified: 0 } }, "none"],
    ["Faz 5 koştu + arayüz değişti → yalnız ölç", { phase5OutOfScope: false, impact: { ui: 1, unclassified: 0 } }, "measure"],
    ["Faz 5 koştu + yalnız sınıflandırılamayan → hiçbir şey", { phase5OutOfScope: false, impact: { ui: 0, unclassified: 2 } }, "none"],
    ["arayüzsüz proje → hiçbir şey", { skipUi: true, impact: { ui: 2, unclassified: 0 } }, "none"],
    ["yabancı proje (bütünleştirme kipi) → hiçbir şey", { foreign: true, impact: { ui: 2, unclassified: 0 } }, "none"],
    ["bu istekte onay kaydı yok → hiçbir şey", { reviewed: false, impact: { ui: 2, unclassified: 0 } }, "none"],
    ["hata düzeltme akışı → hiçbir şey", { fixFlow: true, impact: { ui: 2, unclassified: 0 } }, "none"],
  ])("%s", (_t, over, want) => {
    expect(uiReReviewDecision({ ...base, ...(over as object) } as Parameters<typeof uiReReviewDecision>[0])).toBe(want);
  });
});

describe("classifyUiImpact", () => {
  it("sayfa birimi, işaretleme/bileşen → arayüz; test, kaynak olmayan dizin ve belge sayılmaz; çözücü yoksa kaynak sınıflanamaz", () => {
    const units = [
      { type: "page" as const, key: "home", files: ["src/lib/i18n/messages.js"] },
      { type: "endpoint" as const, key: "api", files: ["server/routes.ts"] },
    ];
    const files = ["src/pages/Home.jsx", "src/lib/i18n/messages.js", "server/routes.ts", "src/app.css", "src/a.test.ts", "dist/x.js", "README.md"];
    expect(classifyUiImpact(files, units)).toEqual({
      ui: ["src/pages/Home.jsx", "src/lib/i18n/messages.js", "src/app.css"],
      other: ["server/routes.ts", "README.md"],
      unclassified: [],
    });
    expect(classifyUiImpact(["server/routes.ts", "src/x.vue"], null)).toEqual({ ui: ["src/x.vue"], other: [], unclassified: ["server/routes.ts"] });
    // sunucu tarafı şablonları da arayüz
    expect(classifyUiImpact(["views/list.ejs", "templates/a.html.j2", "resources/views/x.blade.php", "Views/Home.cshtml"], []).ui).toEqual([
      "views/list.ejs",
      "templates/a.html.j2",
      "resources/views/x.blade.php",
      "Views/Home.cshtml",
    ]);
  });
});

describe("onay anının ağacı (geçici git deposu)", () => {
  let dir: string;
  const git = (...a: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { cwd: dir });
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-uirev-"));
    git("init", "-q");
    await mkdir(join(dir, "src", "pages"), { recursive: true });
    await mkdir(join(dir, "server"), { recursive: true });
    await writeFile(join(dir, "src", "pages", "X.jsx"), "export default function X() { return <p>a</p>; }\n");
    await writeFile(join(dir, "server", "x.ts"), "export const a = 1;\n");
    git("add", "-A");
    git("commit", "-q", "-m", "base");
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  const decide = async (units: "resolve" | null) => {
    const b = await recordUiReviewBase(dir, 1);
    if (!b.ok) throw new Error(b.reason);
    return async () => {
      const r = await changedSinceIterationBase(dir, b.ref);
      if (!r.ok) throw new Error(r.reason);
      const u = units === "resolve" ? await resolveUnits(dir, r.files).catch(() => null) : null;
      const c = classifyUiImpact(r.files, u);
      return uiReReviewDecision({
        skipUi: false, foreign: false, reviewed: true, fixFlow: false, phase5OutOfScope: true, alreadyReopened: false,
        impact: { ui: c.ui.length, unclassified: c.unclassified.length },
      });
    };
  };
  // CI 47682923584: aynı boyda yeniden yazılan dosya, git'in durum önbelleğinde (saniye düzeyinde değişiklik zamanı) aynı saniyeye
  // düşünce değişmemiş sayılabiliyor (hipotez). Yeni içerik her yazımda boyu değiştirir; durum karşılaştırması değişikliği hep görür.
  it("onaydan sonra src/pages/X.jsx düzenlendi → yeniden aç", async () => {
    const after = await decide("resolve");
    await writeFile(join(dir, "src", "pages", "X.jsx"), "export default function X() { return <p>bb</p>; }\n");
    expect(await after()).toBe("reopen");
  });
  it("yalnız server/x.ts ve bir test düzenlendi → açma", async () => {
    const after = await decide("resolve");
    await writeFile(join(dir, "server", "x.ts"), "export const a = 22;\n");
    await writeFile(join(dir, "server", "x.test.ts"), "it('a', () => {});\n");
    expect(await after()).toBe("none");
  });
  it("çözücü kullanılamıyor ve arayüz türüne uymayan kaynak değişti → yeniden aç (kuşkuda)", async () => {
    const after = await decide(null);
    await writeFile(join(dir, "server", "x.ts"), "export const a = 33;\n");
    expect(await after()).toBe("reopen");
  });
});

describe("Faz 3: kapsam kuralı ve gösterilen = uygulanan", () => {
  it("brif: arayüzlü projede Faz 6 ve her projede Faz 8 çalışacak; yalnız Faz 5 ve 7 atlanacak görünebilir", () => {
    expect(briefPhaseLists([7], false)).toEqual({
      running: [4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17],
      skipped: [{ phase: 5, why: "atlanacak" }],
    });
    expect(briefPhaseLists([], true)).toEqual({
      running: [4, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17],
      skipped: [
        { phase: 5, why: "atlanacak" },
        { phase: 6, why: "atlanacak — arayüzsüz proje" },
        { phase: 7, why: "atlanacak" },
      ],
    });
    expect(computeNeededPhases([5, 6, 7, 8])).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);
  });
  it("şablon ve araç açıklaması: kullanıcının göreceği/yazacağı yeni şey varsa Faz 5 gerekir", () => {
    const tmpl = oneLine(readFileSync(new URL("../../assets/templates/phase-03-brief.md", import.meta.url), "utf-8"));
    expect(tmpl).toContain("If the request brings anything NEW or DIFFERENT that the user will SEE or TYPE in the UI");
    expect(tmpl).toContain("Phase 5 IS required, even when the main work is database or logic.");
    expect(tmpl).toContain('"DB schema change only" means nothing visible changes at all.');
    expect(oneLine(src("../src/phase-3.ts"))).toContain("Phase 5 IS required even when the main work is database or logic");
  });
});

describe("akış kablolaması", () => {
  // Prompt 168: kaynak metni iddiaları açıklamasız, tekleştirilmiş metinde (açıklamadaki çağrı adı sayılmasın).
  const idx = codeText(src("../src/index.ts"));
  it("Faz 6'dan çıkışta onay ağacı; Faz 9 → 10 arasında karar; yeniden açılınca Faz 6'nın var olan yolu", () => {
    const a = idx.indexOf("if (cur === 6 && next === 7) {");
    const b = idx.indexOf("if (cur === 9 && next === 10) {");
    const adv = idx.indexOf("state = { ...state, current_phase: next }; {");
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    expect(adv).toBeGreaterThan(b);
    expect(idx.slice(b, adv)).toContain("cur = 5 as PhaseId;");
  });
  it("Faz 6 onayları (normal, bileşik, hiçbir şey sorma) yeniden açılmış incelemede Faz 10'a geçer", () => {
    expect(idx.match(/await advanceAfterUiReview\(\);/g)?.length).toBe(3);
    expect(idx.match(/advanceToNextPhase\(6\)/g)?.length).toBe(1); // yalnız yardımcının içinde (açıklamalar sayılmaz)
    const fn = idx.slice(idx.indexOf("async function advanceAfterUiReview("));
    expect(fn.slice(0, 600)).toContain("await advanceToNextPhase(9);");
    // yeniden açılan incelemenin onayında görsel taban da yükseltilir; park iletisi doğru fazı söyler
    expect(fn.slice(0, 600).indexOf("await promoteVisualBaseline(runtime.state.project_root);")).toBeLessThan(fn.indexOf("await advanceToNextPhase(9);"));
    expect(codeText(src("../src/phase-6.ts"))).toContain('this.state.ui_rereview?.pending && this.state.ui_rereview.ts === this.state.iteration_started_at ? "Faz 10\'a" : "Faz 7\'e"');
  });
  it("kullanıcının rötuş isteği kapsam dışı Faz 5'i atlatmaz; kayıt olayları", () => {
    expect(idx).toContain("const scopeDecision = isPhaseSkippedByScope(state, next) && !tweakOverridesScope");
    expect(idx).toContain('event: "phase-6-reopened",');
    expect(idx).toContain('event: "ui-changed-after-review",');
    expect(idx).toContain("detail: `files=${n} reopened=false`,");
  });
});
