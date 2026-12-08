// Prompt 183 (deneme 156): test güçlendirme turu "üretim koduna dokunma" talimatına rağmen üretim dosyasını değiştirdi
// (`function` → `export function`, satırı elle değiştirip geri alma); ölçen kesin bir denetim yoktu ve değişen liste
// `gate repro`nun muafiyetinden çıktı. Artık tur, yedeğine göre değişen dosyalarda üretim kodu varsa reddedilir.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { changedFilesSinceFixSnapshot } from "../src/gate-autofix.js";
import { reproTraceFields, strengthenProdGuard } from "../src/phase-8.js";
import { codeText, oneLine } from "./helpers/source-text.js";

describe("strengthenProdGuard", () => {
  it("yalnız test dosyaları ya da bildirim → kabul", () => {
    expect(strengthenProdGuard(["tests/unit/a.test.jsx", "src/b.test.ts"], [])).toEqual({ kind: "accept" });
    expect(strengthenProdGuard(["package.json", "package-lock.json", "tests/x.test.js"], ["tests/x.test.js"])).toEqual({ kind: "accept" });
  });
  it("bir üretim dosyası → ret ve adı (yedeğe göre ya da Edit ile görülen)", () => {
    expect(strengthenProdGuard(["src/pages/HomePage.jsx", "tests/unit/h.test.jsx"], [])).toEqual({
      kind: "reject",
      files: ["src/pages/HomePage.jsx"],
    });
    expect(strengthenProdGuard([], ["src/app.py"])).toEqual({ kind: "reject", files: ["src/app.py"] });
  });
  it("liste hesaplanamadı → denetlenemedi; Edit'te üretim dosyası görüldüyse yine ret", () => {
    expect(strengthenProdGuard(null, ["tests/a.test.ts"])).toEqual({ kind: "unverified" });
    expect(strengthenProdGuard(null, ["src/a.ts"])).toEqual({ kind: "reject", files: ["src/a.ts"] });
  });
  it("ölçüt `gate repro`nun runtime_prod ölçütüyle aynı", () => {
    const changed = ["package.json", "src/pages/HomePage.jsx", "tests/unit/p.test.js", "vite.config.js", "src/api/x.ts"];
    const g = strengthenProdGuard(changed, []);
    const repro = reproTraceFields(false, { changed } as Parameters<typeof reproTraceFields>[1]);
    expect(g.kind === "reject" ? g.files : []).toEqual(repro.runtime_prod);
  });
  it("yedek yoksa değişen dosyalar hesaplanamaz (null; boş liste değil)", async () => {
    expect(await changedFilesSinceFixSnapshot("/p", undefined)).toBeNull();
    expect(await changedFilesSinceFixSnapshot("/p", { method: "none" })).toBeNull();
  });
  it("kablolama: karar takım koşusundan önce; ret kaçanları aynen döndürür", () => {
    const p8 = oneLine(codeText(readFileSync(new URL("../src/phase-8.ts", import.meta.url), "utf-8")));
    // Prompt 208: tur gövdesi ortak (`runTestOnlyTurn`); karar ve iz metni aynı.
    const fn = p8.slice(p8.indexOf("export async function runTestOnlyTurn("), p8.indexOf("async function turnKeptProdCode("));
    const guard = fn.indexOf("if (!(await turnKeptProdCode(t, d, fix.snapshot, fix.editedFiles))) return { held: false };");
    expect(guard).toBeGreaterThan(fn.indexOf("if (!fixHeld(fix, inst) || d.aborted()) {"));
    expect(guard).toBeLessThan(fn.indexOf("const res = await d.runSuite(t.testCmd);"));
    const helper = p8.slice(p8.indexOf("async function turnKeptProdCode("));
    expect(helper).toContain("const guard = strengthenProdGuard(await d.changedSince(snap), edited);");
    expect(helper).toContain('await t.trace("not-held", `uretim kodu degistirildi (reddedildi): ${names}`');
    expect(helper).toContain('"uretim dosyasi denetimi yapilamadi');
    expect(p8).toContain("changedSince: (snap) => changedFilesSinceFixSnapshot(root, snap),");
  });
});
