// Prompt 148 (koşu 141; aynı iki düşüş 125 ve 130'da): MyCL'in kendi ürettiği dosyalar her projede iki kapıyı düşürüyordu —
// duman testi şablonundaki boş `.catch(() => {})` (Faz 10 `mycl-swallowed-error-js`) ve simgesiz giriş sayfasının `/favicon.ico`
// 404'ü (Faz 16 konsol hatası). Ayrıca Ümit: "her projeyi kendi sekmesinde aç … pc yoruluyor".

import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { browserTabKey, noteProjectBrowserOpened, openProjectBrowserOnce, resetOpenedBrowserTabs } from "../src/dev-server-launcher.js";
import { templatePath } from "../src/phase-registry.js";

describe("(a) duman testi şablonu kendi kalite kuralından geçer", () => {
  const src = readFileSync(new URL("../src/playwright-setup.ts", import.meta.url), "utf-8");
  it("kuralın yasakladığı boş .catch(() => {}) şablonda yok; gerekçe yorumlu biçim var", () => {
    expect(src).not.toMatch(/\.catch\(\s*\(\s*\)\s*=>\s*\{\s*\}\s*\)/);
    expect(src).toContain(".catch(() => { /* best-effort: the app may stay on the login path; the load-state wait below still guards */ });");
    // kuralın kabul ettiği biçim (code-quality.yml pattern-not-regex) bu satırı dışlar
    const notRe = /\.catch\(\s*(?:(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>|function\s*[\w$]*\s*\([^)]*\))\s*\{\s*(?:(?:\/\/[^\n]*|\/\*(?:[^*]|\*(?!\/))*\*\/)\s*)+\}\s*\)/;
    expect(notRe.test(".catch(() => { /* best-effort: the app may stay on the login path; the load-state wait below still guards */ })")).toBe(true);
  });
  it("kural ve taradığı yollar aynen; eski smoke dosyaları yenilensin diye iskelet sürümü arttı", () => {
    const rules = readFileSync(new URL("../../assets/quality-rules/code-quality.yml", import.meta.url), "utf-8");
    expect(rules).toContain('- pattern: "$P.catch(() => {})"');
    expect(src).toContain("const MYCL_SCAFFOLD_VERSION: readonly [number, number] = [16, 1];");
  });
});

describe("(b) Faz 5 şablonu: giriş sayfası simge bildirir", () => {
  it("madde stack bağımsız; data: adresi ya da gerçekten var olan dosya", () => {
    const t = readFileSync(templatePath("phase-05-ui.md"), "utf-8");
    expect(t).toContain("**The entry page declares an icon**");
    expect(t).toContain('add `<link rel="icon" href="data:,">` to its `<head>`');
    expect(t).toContain("point `href` at an icon file that REALLY exists in the project");
    expect(t).toContain("the browser requests `/favicon.ico` on its own");
  });
});

describe("(c) proje başına tek sekme", () => {
  afterEach(() => resetOpenedBrowserTabs());
  it("aynı proje + aynı adres için ikinci açma open çalıştırmaz; farklı proje ya da farklı port için çalıştırır", () => {
    const open = vi.fn();
    expect(openProjectBrowserOnce("/p/a", "http://localhost:5173", open)).toBe(true);
    expect(openProjectBrowserOnce("/p/a", "http://localhost:5173?theme=dark", open)).toBe(false); // sorgu dizesi anahtara girmez
    expect(open).toHaveBeenCalledTimes(1);
    expect(openProjectBrowserOnce("/p/b", "http://localhost:5173", open)).toBe(true);
    expect(openProjectBrowserOnce("/p/a", "http://localhost:5174", open)).toBe(true); // sunucu başka porta kalktı → eski sekme ölü
    expect(open).toHaveBeenCalledTimes(3);
  });
  it("kullanıcının açık komutu işaretler; sonraki otomatik açma tekrar açmaz", () => {
    const open = vi.fn();
    noteProjectBrowserOpened("/p/c", "http://localhost:3000");
    expect(openProjectBrowserOnce("/p/c", "http://localhost:3000", open)).toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect(browserTabKey("/p/c", "http://localhost:3000/x?y=1")).toBe("/p/c|localhost:3000");
  });
  it("kablolama: Faz 5 iki yer ve Faz 6 açıcısı tek sekme işlevini kullanır; açık komut her zaman açar", () => {
    const p5 = readFileSync(new URL("../src/phase-5.ts", import.meta.url), "utf-8");
    const smoke = readFileSync(new URL("../src/smoke-test.ts", import.meta.url), "utf-8");
    const cmd = readFileSync(new URL("../src/intent-router/handlers/command.ts", import.meta.url), "utf-8");
    expect(p5.split("openProjectBrowserOnce(this.state.project_root,").length - 1).toBe(2);
    expect(p5).not.toMatch(/^\s*openBrowser\(`http/m);
    expect(smoke).toContain("openProjectBrowserOnce(state.project_root, `http://localhost:${result.handle.port}?theme=dark`, openBrowser)");
    expect(cmd).toContain("openBrowser(`http://localhost:${handle.port}`); // kullanıcının açık komutu: her zaman açar");
    expect(cmd).toContain("noteProjectBrowserOpened(state.project_root, `http://localhost:${handle.port}`);");
  });
});
