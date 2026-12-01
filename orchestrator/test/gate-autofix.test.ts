// gate-autofix — düzeltme sonrası kurulum kararı (prompt 38). Faz 13 bulguları çoğu zaman manifest değişikliği ister;
// kurulum koşmazsa osv-scan kilit dosyasını okuduğu için aynı bulguyu verir, yeni paket kurulmadığı için testler düşer.

import { describe, expect, it } from "vitest";
import { BROAD_CATCH_LINT_RULE, courtEscalatedGuidanceLines, DEPENDENCY_UPGRADE_RULES, fixHeld, fixTouchedManifest } from "../src/gate-autofix.js";

const ROOT = "/p/proje";

describe("fixTouchedManifest — kurulum gerekir mi", () => {
  it("manifest düzenlendi → true (göreli ya da mutlak yol)", () => {
    expect(fixTouchedManifest(ROOT, ["package.json"], ["package.json"])).toBe(true);
    expect(fixTouchedManifest(ROOT, [`${ROOT}/package.json`], ["package.json"])).toBe(true);
    expect(fixTouchedManifest(ROOT, ["./requirements.txt"], ["requirements.txt", "pyproject.toml"])).toBe(true);
  });

  it("manifest düzenlenmedi → false (alt klasördeki aynı ad, kök dışı yol, kaynak dosyası)", () => {
    expect(fixTouchedManifest(ROOT, ["src/server.js"], ["package.json"])).toBe(false);
    expect(fixTouchedManifest(ROOT, ["packages/a/package.json"], ["package.json"])).toBe(false);
    expect(fixTouchedManifest(ROOT, ["/baska/package.json"], ["package.json"])).toBe(false);
    expect(fixTouchedManifest(ROOT, [], ["package.json"])).toBe(false);
    expect(fixTouchedManifest(ROOT, ["package.json"], [])).toBe(false);
  });

  it("joker girdi (`*.csproj`) yalnız kökteki dosya adına uygulanır", () => {
    expect(fixTouchedManifest(ROOT, ["App.csproj"], ["*.csproj"])).toBe(true);
    expect(fixTouchedManifest(ROOT, ["src/App.csproj"], ["*.csproj"])).toBe(false);
    expect(fixTouchedManifest(ROOT, ["App.csprojx"], ["*.csproj"])).toBe(false);
  });
});

describe("fixHeld — kapı yeniden koşsun mu", () => {
  const ran = { ran: true, editedFiles: ["package.json"] };
  it("kurulum gerekmedi ya da tuttu → evet", () => {
    expect(fixHeld(ran, { kind: "not-needed" })).toBe(true);
    expect(fixHeld(ran, { kind: "installed", cmd: "npm install" })).toBe(true);
    expect(fixHeld(ran, { kind: "no-install-command" })).toBe(true);
    expect(fixHeld(ran, { kind: "no-profile" })).toBe(true);
  });
  it("kurulum düştü → düzeltme tutmamış sayılır", () => {
    expect(fixHeld(ran, { kind: "failed", cmd: "npm install", reason: "ERESOLVE" })).toBe(false);
  });
  it("düzeltme koşmadı → hayır", () => {
    expect(fixHeld({ ran: false, editedFiles: [] }, null)).toBe(false);
  });
});

describe("courtEscalatedGuidanceLines — mahkeme kuşkulu bulunca düzeltme yönergesi (prompt 49)", () => {
  const text = courtEscalatedGuidanceLines("App.tsx import'u JSX'te kullanılıyor; kural eksik.").join("\n");
  it("mahkemenin gerekçesini taşır", () => {
    expect(text).toContain("App.tsx import'u JSX'te kullanılıyor");
  });
  it("yanlış alarm denen bulguyu bildirildiği gibi düzeltmemeyi söyler", () => {
    expect(text).toContain("Do NOT \"fix\" a finding the court called a false alarm");
    expect(text).toContain("Fix the REAL root cause the court names.");
  });
  it("ayarı doğru ölçecek biçimde düzeltmek serbest, ölçmeyecek biçimde yasak", () => {
    expect(text).toContain("Making it measure correctly is");
    expect(text).toContain("allowed; making it stop measuring is forbidden");
  });
});

// Prompt 65 (koşu 57): düzeltme açıklı doğrudan bağımlılıkları `overrides`'a koydu, npm EOVERRIDE ile reddetti.
describe("DEPENDENCY_UPGRADE_RULES — doğrudan bağımlılık kendi aralığıyla yükseltilir", () => {
  const text = DEPENDENCY_UPGRADE_RULES.join("\n");
  it("doğrudan bağımlılık: kendi sürüm aralığını yükselt; geçersiz kılma alanına koyma", () => {
    expect(text).toContain("If the vulnerable package is a DIRECT dependency");
    expect(text).toContain("raise ITS OWN version range");
    expect(text).toContain("Do NOT put a direct dependency into a version-override field");
    expect(text).toContain("EOVERRIDE");
  });
  it("geçersiz kılma alanı yalnız dolaylı paket için", () => {
    expect(text).toContain("For a vulnerable TRANSITIVE dependency");
    expect(text).toContain("The override field is ONLY for transitive packages.");
  });
});

// Prompt 95 (koşu 74): düzeltme lint için hata kaydı yakalamasını daralttı, testin koruduğu davranış bozuldu.
describe("BROAD_CATCH_LINT_RULE — testin koruduğu geniş yakalama daraltılmaz", () => {
  it("yakalanan tür daraltılmaz; kuralın kabul ettiği biçime geçilir (BLE001: logger.exception ya da yeniden fırlat)", () => {
    const t = BROAD_CATCH_LINT_RULE.join("\n");
    expect(t).toContain("do NOT narrow the caught type or change the behavior");
    expect(t).toContain("for ruff BLE001 log the exception with its traceback (`logger.exception(...)`) or re-raise.");
  });
});

// Prompt 134 (deneme 106): `overrides: { "react-router": "^7.18.3" }` react-router-dom 6 altında react-router 7'yi zorladı;
// uygulama bozuldu ve Faz 16'nın düzeltmesi override'ı geri alıp açığı geri getirdi.
describe("DEPENDENCY_UPGRADE_RULES — geçişli paket büyük sürüme zorlanmaz (prompt 134)", () => {
  const text = DEPENDENCY_UPGRADE_RULES.join("\n");
  it("(c) geçişli + büyük sürüm atlaması → overrides/resolutions yasak, doğrudan bağımlılık yükseltilir", () => {
    expect(text).toContain("If the vulnerable package is TRANSITIVE and its fixed version is a MAJOR version jump");
    expect(text).toContain("do NOT force it with `overrides` / `resolutions`");
    expect(text).toContain("Upgrade the DIRECT dependency that pulls it in (e.g. react-router-dom)");
  });
  it("davranış regresyonu: prompt 65'in doğrudan bağımlılık maddesi aynen", () => {
    expect(text).toContain("raise ITS OWN version range");
    expect(text).toContain("The override field is ONLY for transitive packages.");
  });
});
