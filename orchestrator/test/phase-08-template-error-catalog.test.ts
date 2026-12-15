// Faz 8 şablonunun "Error catalog" bölümü (prompt 67). Koşu 54-58'in beşinde de Faz 9, MyCL'in zorunlu tuttuğu hata kaydı
// uçlarından düzeltme bulgusu çıkardı (boyut sınırı yok, büyüme tavanı yok, yanıtta yığın izi, asıl hatayı yutan kayıt).
// Şablon güvenli biçimi baştan tarif eder; şema ve uç yolları aynen kalır (MyCL'in taraması şemaya bağlı).

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { templatePath } from "../src/phase-registry.js";

const tmpl = readFileSync(templatePath("phase-08-tdd.md"), "utf-8");

describe("Faz 8 şablonu — hata kaydı uçlarının güvenli varsayılanları", () => {
  it("boyut sınırı, alan kesme, büyüme tavanı, yığın izsiz liste, yanıtı düşürmeyen kayıt", () => {
    expect(tmpl).toContain("**Safe defaults — MANDATORY (any stack; Express examples in parentheses).**");
    expect(tmpl).toContain('express.json({ limit: "16kb" })');
    expect(tmpl).toContain("`error_code` 64, `location` 200, `description_tr` 2000, `stack` 8000 characters");
    expect(tmpl).toContain("the table keeps at most N rows (e.g. 1000)");
    expect(tmpl).toContain("return the newest N rows (e.g. 200, newest first) WITHOUT `stack`");
    expect(tmpl).toContain("`recordError` must never break the request path");
    // Prompt 95 (koşu 74): yakalama geniş kalır, başarısızlık yığın iziyle loglanır (ruff BLE001'in kabul ettiği biçim).
    expect(tmpl).toContain("Keep the catch BROAD (test (h) throws an arbitrary error — do NOT\n  narrow the caught type)");
    expect(tmpl).toContain('Python `except Exception: logger.exception("recording the error failed")` (ruff\'s BLE001\n  accepts this; never `pass` or a bare `print`)');
    expect(tmpl).toContain('`catch (err) { logger.error("recording the error failed", { stack: err?.stack ?? String(err) }) }`');
    expect(tmpl).toContain("message\n  first, fields second"); // şablonun kendi sıfır bağımlılıklı günlükçüsünün imzası (inceleme bulgusu)
  });
  it("TDD listesi dört güvenli varsayılanı da sınar", () => {
    expect(tmpl).toContain("(e) an over-long field is truncated");
    expect(tmpl).toContain("(f) past\n   the row cap the oldest rows are deleted");
    expect(tmpl).toContain("(g) the `/api/errors` response has\n   NO `stack` field");
    expect(tmpl).toContain("(h) when `recordError` throws, the error middleware still\n   sends the original error response;");
    // Prompt 115 (koşu 87): klasör gitignore'da, temiz kopyada yok; SQLite eksik üst klasörü kuramaz.
    // Prompt 262: liste (j) ile sürer (4xx döndüren yol katalog satırı yazmaz, 500 döndüren yazar).
    expect(tmpl).toContain("(i) with `error_folder/` absent, the app\n   starts and the first `recordError` writes a row (the directory is created);");
    expect(tmpl).toContain("creates the\n   `error_folder/` directory first if it does not exist");
  });
  it("gövde sözleşmesi: yalnız dört alan, bilinmeyen alan yok sayılır; sunucu hatasında genel Türkçe ileti (prompt 80)", () => {
    expect(tmpl).toContain("accept\n  exactly `error_code`, `location`, `description_tr`, `stack` (optional) and IGNORE every other\n  field");
    expect(tmpl).toContain("`description_tr` is a generic Turkish message");
    expect(tmpl).toContain("NEVER the raw `err.message` or a stack");
  });
  it("şema ve uç yolları aynen (MyCL'in taraması bağlı)", () => {
    expect(tmpl).toContain("CREATE TABLE IF NOT EXISTS errors (");
    expect(tmpl).toContain("  stack TEXT,");
    expect(tmpl).toContain("`POST /api/log-error`");
    expect(tmpl).toContain("`GET /api/errors`");
  });
});
