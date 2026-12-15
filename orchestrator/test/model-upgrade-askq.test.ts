// Model yükseltme sorusu — otomatik cevaplayan bir araç kullanıcının KALICI model ayarını değiştirmesin.
//
// Olay: ekransız koşu betiği (harness.mjs) soruları `suggested_option ?? opts[0] ?? "Onayla"` ile cevaplıyordu.
// Model yükseltme sorusu öneri taşımıyordu ve ilk seçeneği "Evet, geç" idi → betik ana modeli ve strong katmanı
// kalıcı olarak değiştirdi. Düzeltme: soru güvenli varsayılanı kendisi taşır ve yalnız kullanıcı cevaplar.
// Prompt 264 (Ümit, 2026-12-15): soruları kendiliğinden cevaplayan deneme betikleri depodan kalktı; betiğin cevap mantığını
// sınayan bölüm onlarla birlikte silindi. Burada yalnız ürünün sorusu ve cevabın yorumu sınanır.

import { describe, expect, it } from "vitest";
import {
  buildModelUpgradeAskq,
  isModelUpgradeAccepted,
  MODEL_UPGRADE_NO,
  MODEL_UPGRADE_YES,
} from "../src/model-discovery.js";

describe("model yükseltme sorusu güvenli varsayılanı kendisi taşır", () => {
  const q = buildModelUpgradeAskq("id-1", "claude-fable-5-2");

  it("önerilen seçenek 'Hayır, kalsın'", () => {
    expect(q.suggested_option).toBe("Hayır, kalsın");
    expect(q.suggested_option).toBe(MODEL_UPGRADE_NO);
  });

  it("yalnız kullanıcı cevaplar (protected) işaretli", () => {
    expect(q.protected).toBe(true);
  });

  it("insan için seçenekler ve sıra AYNI: ['Evet, geç', 'Hayır, kalsın'], başka cevap yazılamaz", () => {
    expect(q.options).toEqual(["Evet, geç", "Hayır, kalsın"]);
    expect(q.allow_other).toBe(false);
    expect(q.question).toContain("claude-fable-5-2");
  });
});

describe("cevabın yorumu — insan akışı değişmedi", () => {
  it("'Evet, geç' → kabul (eskisi gibi geçilir)", () => {
    expect(isModelUpgradeAccepted(MODEL_UPGRADE_YES)).toBe(true);
  });
  it("'Hayır, kalsın' → ret", () => {
    expect(isModelUpgradeAccepted(MODEL_UPGRADE_NO)).toBe(false);
  });
  it("betiklerin uydurduğu cevaplar ('Onayla', boş) kabul SAYILMAZ", () => {
    expect(isModelUpgradeAccepted("Onayla")).toBe(false);
    expect(isModelUpgradeAccepted("")).toBe(false);
  });
});
