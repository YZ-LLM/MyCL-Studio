// Faz 8 şablonunun "Validate input at the boundary" maddesi (prompt 71). Koşu 56-60'ta Faz 9 her koşuda aynı girdi
// doğrulama eksiklerinden düzeltme bulgusu çıkardı: metin alanında uzunluk sınırı yok, bozuk ya da aşırı büyük gövde 400
// yerine 500, tür zorlaması (`Boolean(x)`, `Number(null)`). Şablon somut kuralları baştan tarif eder (prompt 67 emsali).

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { templatePath } from "../src/phase-registry.js";

const tmpl = readFileSync(templatePath("phase-08-tdd.md"), "utf-8");

describe("Faz 8 şablonu — girdi doğrulamasının somut kuralları", () => {
  it("üç zorunlu kural: uzunluk sınırı (arayüzle aynı değer), gövde ayrıştırma hataları, açık tür denetimi", () => {
    expect(tmpl).toContain("**Concrete validation rules — MANDATORY (any stack; Express examples in parentheses).**");
    expect(tmpl).toContain("(a) **Max length on every text field.**");
    expect(tmpl).toContain('also when this section is\n   "resilience N/A"');
    expect(tmpl).toContain("Exception:\n   `POST /api/log-error` truncates instead of rejecting (Error catalog section).");
    expect(tmpl).toContain("The UI's `maxLength` (or the stack's\n   equivalent input limit) uses the SAME value");
    expect(tmpl).toContain("malformed JSON → 400, oversized body → 413");
    expect(tmpl).toContain('`err.type === "entity.parse.failed"` / `err.type === "entity.too.large"`');
    expect(tmpl).toContain("(c) **Explicit type checks — no coercion.**");
    expect(tmpl).toContain("No truthiness coercion\n   (`Boolean(x)` accepts `\"yes\"`) and no silent conversion (`Number(null)` is `0`).");
  });
  it("TDD listesi üç kuralı da sınar", () => {
    expect(tmpl).toContain("- A text field one character over its max length → 400.");
    expect(tmpl).toContain("- Malformed JSON body → 400; oversized body → 413 (neither is a 500).");
    expect(tmpl).toContain('- A field of the wrong type (e.g. `done: "yes"`, `currentPage: null`) → 400.');
  });
  it("büyük gövdeyi 400 sayan eski TDD satırı kalmadı (413 ile çelişirdi)", () => {
    expect(tmpl).not.toContain("Malformed/oversized input → 400");
  });
});
