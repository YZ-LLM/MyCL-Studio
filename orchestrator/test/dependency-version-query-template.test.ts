// Prompt 134: ajanlar bağımlılık sürümünü ezberden yazıyordu (Python `flask==3.1.0`, Node `"react-router-dom": "^6.28.0"`);
// Faz 13 her denemede açığı yakalayıp düzeltmek zorunda kalıyordu (91, 93, 94, 98, 105, 106, 107). Sürüm paket yöneticisinin
// salt okuma sorgusundan okunur.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { templatePath } from "../src/phase-registry.js";

const p5 = readFileSync(templatePath("phase-05-ui.md"), "utf-8");
const p8 = readFileSync(templatePath("phase-08-tdd.md"), "utf-8");

describe("bağımlılık sürümü salt okuma sorgusundan (prompt 134)", () => {
  it("(a) iki şablonda sorgu kuralı ve 'ezberden yazılmaz' cümlesi", () => {
    expect(p5).toContain("**Sürüm EZBERDEN yazılmaz.**");
    expect(p5).toContain("`npm view <paket> version`, `pip index versions\n     <paket>`");
    expect(p5).toContain("Sorgu\n     yapılamazsa (ağ yok) ezberden eski bir tam sürüm YAZMA");
    expect(p8).toContain("**Dependency versions are NEVER written from memory.**");
    expect(p8).toContain("`npm view <package> version`, `pip index versions <package>`");
    expect(p8).toContain("If the query cannot run (no network), do NOT write an old exact version\n  from memory");
  });
  it("prompt 137 (koşu 120): iki şablonda paketlerin birbirine uyumu denetlenir (eş bağımlılık sorgusu, aynı ana sürüm hattı)", () => {
    expect(p5).toContain("**Paketlerin BİRBİRİNE uyumu da denetlenir.**");
    expect(p5).toContain("`npm view <paket>@<sürüm>\n     peerDependencies`");
    expect(p5).toContain("AYNI uyumlu ana sürüm hattında tut");
    expect(p5).toContain("uyumlu hattın en yenisini seç");
    expect(p8).toContain("**Packages must also be compatible WITH EACH OTHER.**");
    expect(p8).toContain("`npm view <package>@<version> peerDependencies`");
    expect(p8).toContain("on the SAME compatible major line");
    expect(p8).toContain("pick the newest version of the compatible line");
  });
  it("prompt 139 B (koşu 128, 120): ESLint iskeletinin sürüm hatları sabit; peerOptional da bağlayıcı", () => {
    expect(p5).toContain("**İskeletin sürüm hatları SABİTTİR**");
    expect(p5).toContain("`eslint` `^9`, `@eslint/js` `^9` (ikisi AYNI ana hatta;");
    expect(p5).toContain("`eslint-plugin-react` `^7` (eş bağımlılığı en çok `eslint ^9.7`");
    expect(p5).toContain("`eslint-plugin-react-hooks` `^7`, `typescript-eslint` `^8`, `globals`\n     `^17`");
    expect(p5).toContain("bu hatların en yenisinden seç (`npm view <paket>@^<ana> version`)");
    expect(p5).toContain("`peerOptional` da BAĞLAYICIDIR");
    expect(p8).toContain("`peerOptional` is BINDING too");
    // İskelet ayarı hâlâ ESLint 9 düz ayarı (hatlar ona göre yazıldı).
    expect(p5).toContain("ESLint 9 düz ayarında");
  });
  it("(b) Faz 5'te sorgu kurulum yasağının açık istisnası", () => {
    expect(p5).toContain("komutu ÇALIŞTIRMA. (TEK İSTİSNA: aşağıdaki salt okuma sürüm sorgusu — kurulum değildir.)");
    expect(p5).toContain("Bu sorgu kurulum DEĞİLDİR; kurulum yine MyCL'in işidir.");
  });
  it("davranış regresyonu: 'kurulumu MyCL yapar' kuralı ve öteki maddeler aynen", () => {
    expect(p5).toContain("**Bağımlılık KURULUMUNU MyCL yapar — sen YALNIZ package.json'a YAZ.**");
    expect(p5).toContain("sen durunca MyCL kurulumu\n   (registry'den, senkron, tam-bekleyerek) KENDİSİ yapar ve dev server'ı başlatır.");
    expect(p5).toContain("**Import ettiğin her paket package.json'da OLMALI.**");
    expect(p8).toContain("- If `package.json` exists, prefer the existing `npm test` script.");
  });
});
