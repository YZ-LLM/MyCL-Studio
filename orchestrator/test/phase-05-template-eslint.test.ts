// Faz 5 şablonunun ESLint ayarı (prompt 59 + 66). Faz 10 lint kapısı bu ayarla koşar; ayar MyCL'in tam yeşil
// iskeletlerinden gelir. Koşu 58: React kodundaki `// eslint-disable-next-line react-hooks/exhaustive-deps` yorumu,
// eklenti kayıtlı olmadığı için "Definition for rule 'react-hooks/exhaustive-deps' was not found" diye lint'i düşürdü.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { templatePath } from "../src/phase-registry.js";

const tmpl = readFileSync(templatePath("phase-05-ui.md"), "utf-8");

describe("Faz 5 şablonu — ESLint ayarı", () => {
  it("JS ayarı react-hooks eklentisini kaydeder (kural açmadan)", () => {
    expect(tmpl).toContain('import reactHooks from "eslint-plugin-react-hooks";');
    expect(tmpl).toContain('plugins: { react, "react-hooks": reactHooks },');
    expect(tmpl).not.toContain("reactHooks.configs");
  });
  it("TS ayarı React kodu için aynı kaydı yapar", () => {
    expect(tmpl).toContain('plugins: { "react-hooks": reactHooks },');
  });
  it("geliştirme bağımlılıkları eklentiyi sayar; neden cümlesi var", () => {
    expect(tmpl).toContain("`eslint-plugin-react-hooks`");
    expect(tmpl).toContain("Definition for rule … was not found");
  });
  it("kod haritası ayarı yerleştirmez; harita dosya yerleştirse de ayar yoksa yazılır (prompt 73)", () => {
    expect(tmpl).toContain("Kod haritası ESLint ayarını hiç yerleştirmez: harita başka dosyalar yerleştirmiş olsa bile\n   projede ayar yoksa bu ayarı yaz.");
  });
  it("karışık JS/JSX + TS: JS bloğu aynen, TS önerilen kuralları yalnız TS dosyalarına; kapsam kuralı (prompt 76)", () => {
    expect(tmpl).toContain("Lint ayarı projenin bütün kaynak dosyalarını kapsamalı; bir dil ya da klasör sessizce dışarıda\n   kalmamalı (`ignores` yalnız üretilen ve dış klasörler içindir).");
    expect(tmpl).toContain("Karışık — JavaScript/JSX ve TypeScript birlikte (`eslint.config.js`)");
    const mixed = tmpl.slice(tmpl.indexOf("Karışık — JavaScript/JSX ve TypeScript birlikte"));
    expect(mixed).toContain('files: ["**/*.{js,jsx,mjs}"],');
    expect(mixed).toContain('plugins: { react, "react-hooks": reactHooks },');
    expect(mixed).toContain('"react/jsx-uses-vars": "error",');
    expect(mixed).toContain('files: ["**/*.{ts,tsx,mts,cts}"],\n       extends: [...tseslint.configs.recommended],');
    expect(mixed).toContain('"no-undef": "off",');
    expect(mixed).toContain('{ ignores: ["dist/", "node_modules/", "coverage/", ".mycl/"] },');
    expect(tmpl).toContain("Projede TypeScript kaynak dosyası varsa (ör. JSX arayüz ve TS sunucu) `typescript-eslint` de eklenir.");
  });
  it("önerilen React kural seti yasağı yerinde (prompt 59)", () => {
    expect(tmpl).toContain("önerilen\n   React kural setini (`react.configs.recommended`) ya da elle seçilmiş küresel listesi ekleme.");
  });
});
