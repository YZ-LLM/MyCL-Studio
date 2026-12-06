// Prompt 187 (deneme 159): Faz 5 ajanı onay isteyip hiçbir araç çağırmadan bitti. Eski sırada önce "✅ ZATEN karşılıyor" iletisi
// ve `phase-5-no-change-needed` olayı (iş tamamlama bunu "bitti" kanıtı sayar) yazılıyor, 5 ms sonra "package.json yok" ile faz
// düşüyordu. Zorunlu dosya denetimi artık "değişiklik gerekmedi" kararından ÖNCE gelir (phase5AfterRun).

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { phase5AfterRun } from "../src/phase-5.js";
import { codeText } from "./helpers/source-text.js";

const RUN_159_WORDS =
  "Bu kapsamlı bir iş; önce keşif yapıp `.mycl/design.md` ve mevcut dosyaları okuyarak bir UI fazı inşa edeceğim, bu birkaç dakika sürecek. Onay verirsen başlıyorum.";

/** index.ts `failSignature` ile aynı normalleştirme (nedenin ilk 160 karakteri; kablolama testi aşağıda). */
const signature = (reason: string) => reason.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").slice(0, 160);

function failOf(r: ReturnType<typeof phase5AfterRun>): { chat: string; reason: string } {
  if (r.kind !== "fail") throw new Error(`fail bekleniyordu, gelen: ${r.kind}`);
  return r;
}

describe("Faz 5 koşu sonrası karar: zorunlu dosya 'değişiklik gerekmedi'den önce (prompt 187)", () => {
  it("deneme 159: dosya yok ve yazma yok → düşüş; ileti ve neden ajanın yazmadan bittiğini ve son sözünü taşır", () => {
    const f = failOf(phase5AfterRun({ uiWrites: 0, manifestExists: false, lastWords: RUN_159_WORDS }));
    expect(f.chat).toContain("Faz 5: ajan hiçbir dosya yazmadan bitti");
    expect(f.chat).toContain("package.json yok");
    expect(f.chat).toContain(`Ajanın son sözü (ilk 200 karakter): "${RUN_159_WORDS}"`);
    expect(f.reason.startsWith("package.json missing after codegen; the agent finished without writing any file")).toBe(true);
    expect(f.reason).toContain(`"${RUN_159_WORDS}"`);
    expect(f.chat).not.toContain("ZATEN");
  });

  it("son söz tek satıra indirilir ve ilk 200 karakteri alınır; söz yoksa bunu söyler", () => {
    const long = `  ilk satır\n\n${"x".repeat(400)}`;
    const f = failOf(phase5AfterRun({ uiWrites: 0, manifestExists: false, lastWords: long }));
    const quoted = `"${`ilk satır ${"x".repeat(400)}`.slice(0, 200)}"`;
    expect(f.chat).toContain(quoted);
    expect(f.reason).toContain(quoted);
    expect(failOf(phase5AfterRun({ uiWrites: 0, manifestExists: false, lastWords: "  " })).chat).toContain("(metin yok)");
  });

  it("tekrarlayan hata imzası ajanın sözüyle değişmez (nedenin ilk 160 karakteri sabit)", () => {
    const a = failOf(phase5AfterRun({ uiWrites: 0, manifestExists: false, lastWords: RUN_159_WORDS }));
    const b = failOf(phase5AfterRun({ uiWrites: 0, manifestExists: false, lastWords: "Tamam, önce planı yazayım." }));
    const c = failOf(phase5AfterRun({ uiWrites: 0, manifestExists: false, lastWords: "" }));
    expect(signature(a.reason)).toBe(signature(b.reason));
    expect(signature(a.reason)).toBe(signature(c.reason));
  });

  it("dosya yok ama yazma var → bugünkü düşüş, bugünkü metin", () => {
    expect(phase5AfterRun({ uiWrites: 3, manifestExists: false, lastWords: RUN_159_WORDS })).toEqual({
      kind: "fail",
      chat: "Faz 5: Claude koşusundan sonra package.json yok",
      reason: "package.json missing after codegen",
    });
  });

  it("dosya var ve yazma yok → bugünkü 'değişiklik gerekmedi'; dosya var ve yazma var → devam", () => {
    expect(phase5AfterRun({ uiWrites: 0, manifestExists: true, lastWords: RUN_159_WORDS })).toEqual({ kind: "no_change_needed" });
    expect(phase5AfterRun({ uiWrites: 2, manifestExists: true, lastWords: "" })).toEqual({ kind: "continue" });
  });

  it("kablolama: dosya denetimi karardan önce; olay yalnız 'değişiklik gerekmedi' dalında; eski sıra kalmadı", () => {
    const p5 = codeText(readFileSync(new URL("../src/phase-5.ts", import.meta.url), "utf-8"));
    const decide =
      'const manifestExists = await stat(join(this.state.project_root, "package.json")).then( () => true, () => false, ); ' +
      "const after = phase5AfterRun({ uiWrites: uiWrites.length, manifestExists, lastWords: this.lastAgentText }); " +
      'if (after.kind === "fail") { emitError(after.chat, null); this.lastFailReason = after.reason; return "fail"; } ' +
      'if (after.kind === "no_change_needed") {';
    expect(p5).toContain(decide);
    expect(p5.indexOf('event: "phase-5-no-change-needed"')).toBeGreaterThan(p5.indexOf(decide));
    expect(p5.split('event: "phase-5-no-change-needed"').length - 1).toBe(1);
    expect(p5).not.toContain('emitError("Faz 5: Claude koşusundan sonra package.json yok", null);');
    // Son söz: araç çağrısından sonraki metin (her araç çağrısında sıfırlanır).
    expect(p5).toContain("this.lastAgentText = (this.lastAgentText + t).slice(0, 2000);");
    expect(p5).toContain('observer: async (ctx) => { this.lastAgentText = "";');
    // İmza penceresi 160 karakter (yukarıdaki sabitlik testi buna dayanır).
    const idx = codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8"));
    expect(idx).toContain('.toLowerCase() .replace(/\\d+/g, "#") .replace(/\\s+/g, " ") .slice(0, 160); return `${n}:${raw}`;');
  });
});
