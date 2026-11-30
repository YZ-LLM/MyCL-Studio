// Faz 5 şablonu — Faz 13'ün her koşuda yeniden düzelttiği iki bulgu baştan önlenir (prompt 79; koşu 55-64): test
// araçlarının açıklı eski sürümleri (osv-scanner GHSA-5xrq-8626-4rw; on koşunun onunda) ve dil çerezinin değişkenden kurulan
// düzenli ifadeyle okunması (semgrep detect-non-literal-regexp; on koşunun dokuzunda). İki madde de kod haritası gözden geçirme
// kuralının (prompt 78) okuduğu zorunlu bölümlerde durur.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { templatePath } from "../src/phase-registry.js";

const tmpl = readFileSync(templatePath("phase-05-ui.md"), "utf-8");
const section = (start: string, end: string) => tmpl.slice(tmpl.indexOf(start), tmpl.indexOf(end, tmpl.indexOf(start)));

describe("Faz 5 şablonu — Faz 13 bulgularını baştan önleyen kurallar", () => {
  it("asgari sürümler pipeline-aware scripts (MANDATORY) bölümünde", () => {
    const s = section("### MANDATORY pipeline-aware scripts", "## Tweak mode");
    expect(s).toContain("`vite` `^6.4.4` ya da yenisi, `vitest` `^3.2.6` ya da");
    expect(s).toContain('`"overrides": { "tinypool": "^2.1.2" }`');
    expect(s).toContain('yarn: `"resolutions"`; pnpm: `"pnpm": { "overrides": … }`'); // paket yöneticisine göre (kural 1)
    expect(s).toContain("GHSA-5xrq-8626-4rw");
  });
  it("dil çerezi bölüyerek okunur, değişkenden düzenli ifade kurulmaz (Dil Sistemi, MANDATORY)", () => {
    const s = section("## Dil Sistemi (i18n) — MANDATORY", "## Kılavuz Sistemi");
    expect(s).toContain('`document.cookie.split("; ").find((c) => c.startsWith("lang="))?.slice(5)`');
    expect(s).toContain("Do NOT build a\n  regular expression from a variable (`new RegExp(name)`)");
    expect(s).toContain("`detect-non-literal-regexp`");
  });
});

// Prompt 80 (koşu 62, 63, 66): istemci `scope/message/context` gönderiyordu, sunucu ona uyunca `context` sınırsız kaldı.
describe("Faz 5 şablonu — /api/log-error gövde sözleşmesi (Hata Kodları Sayfası bölümünde)", () => {
  it("istemci tam olarak dört alanı, sunucunun uzunluklarıyla kesip gönderir; sessiz catch gövdesinde gerekçe", () => {
    const s = section("## Hata Kodları Sayfası (MANDATORY", "## Dil Sistemi");
    expect(s).toContain("**`/api/log-error` body contract — MANDATORY (shared with the Phase 8 server).**");
    expect(s).toContain("sends EXACTLY `{ error_code, location, description_tr, stack }`");
    expect(s).toContain("(64 / 200 / 2000 / 8000)");
    expect(s).toContain("export function reportError({ error_code, location, description_tr, stack }) {");
    expect(s).toContain("// best-effort: logging must never throw, retry, or recurse");
  });
});
