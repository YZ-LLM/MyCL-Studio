// Prompt 265 (C): "başkasının kaydına erişim" türü açığı yalnız Faz 9'daki model okuması arıyordu; çalışan kodda deneyen adım
// yoktu. Yeni kapı yok (kural 15): Faz 4 şartnamesi sahiplik/rol/oturum içeren istekte ayrı bir yetki ölçütü yazar, Faz 8 o
// ölçütün testini çalışan sunucuya ikinci kullanıcıyla istek atan entegrasyon testi olarak yazar. Zorlayan kapı var olandır:
// ölçüt adını taşıyan testin var ve yeşil olması (Faz 8 kapsama ölçüsü).

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { templatePath } from "../src/phase-registry.js";
import { oneLine } from "./helpers/source-text.js";

const spec = oneLine(readFileSync(templatePath("phase-04-spec.md"), "utf-8"));
const tdd = oneLine(readFileSync(templatePath("phase-08-tdd.md"), "utf-8"));

describe("Faz 4 şablonu — yetki ölçütü", () => {
  it("yalnız bu istek bir kullanıcıya ya da role ait kayıt ekliyor ya da değiştiriyorsa ayrı bir kabul ölçütü", () => {
    expect(spec).toContain(
      "**Access control (ONLY when THIS request adds or changes records that belong to a user or a role)**",
    );
    expect(spec).toContain("include ONE separate acceptance criterion stating that a request from someone who does not own the record, or who lacks the role, is REJECTED");
    expect(spec).toContain("_When_ user B (signed in, not the owner) reads, updates or deletes it, _Then_ the request is rejected");
  });
  it("sahipsiz veride uydurma ölçüt yazdırmaz; eski ölçütleri yeniden yazdırmaz", () => {
    expect(spec).toContain("**HARD: if the request has no owned, role limited or session bound record, do NOT write this criterion**");
    expect(spec).toContain("add it only for the records THIS request adds or changes; do not rewrite earlier iterations' acceptance criteria.");
  });
});

describe("Faz 8 şablonu — yetki ölçütünün testi", () => {
  it("çalışan sunucuya ikinci kullanıcıyla istek atan entegrasyon testi; birim taklidi yetmez", () => {
    expect(tdd).toContain("o AC'nin testi ÇALIŞAN sunucuya gerçek istek atan bir integration testidir — birim taklidi");
    expect(tdd).toContain("bu AC'yi KARŞILAMAZ");
    expect(tdd).toContain("Test iki ayrı kullanıcı kurar: A kaydı oluşturur; B (oturum açmış ama sahibi değil ya da rolü yok)");
    expect(tdd).toContain("Assert: B'nin isteği reddedilir ve kayıt B'ye görünmez, değişmez.");
  });
  it("zorlayan var olan kapı: testin adında ölçütün adı (kapsama ölçüsü); ölçüt yoksa test yazılmaz", () => {
    expect(tdd).toContain("Testin adında o AC'nin adı geçer (yukarıdaki KAPSAMA ÖLÇÜSÜ).");
    expect(tdd).toContain("Spec'te böyle bir AC yoksa bu testi yazma.");
  });
});

describe("stack bağımsız: yeni bölümler çerçeve, dil ya da paket adı anmaz", () => {
  const specBlock = spec.slice(spec.indexOf("**Access control (ONLY"), spec.indexOf("**Dev Workflow & Scripts"));
  const tddBlock = tdd.slice(tdd.indexOf("**Yetki ölçütü"), tdd.indexOf("Spec'te böyle bir AC yoksa bu testi yazma."));
  it("bloklar bulundu", () => {
    expect(specBlock.length).toBeGreaterThan(100);
    expect(tddBlock.length).toBeGreaterThan(100);
  });
  for (const name of ["Express", "express", "supertest", "jest", "vitest", "pytest", "Django", "Flask", "Next.js", "npm", "JWT"]) {
    it(`"${name}" geçmez`, () => {
      expect(specBlock).not.toContain(name);
      expect(tddBlock).not.toContain(name);
    });
  }
});
