// gate-autofix — düzeltme sonrası kurulum kararı (prompt 38). Faz 13 bulguları çoğu zaman manifest değişikliği ister;
// kurulum koşmazsa osv-scan kilit dosyasını okuduğu için aynı bulguyu verir, yeni paket kurulmadığı için testler düşer.

import { describe, expect, it } from "vitest";
import { fixHeld, fixTouchedManifest } from "../src/gate-autofix.js";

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
