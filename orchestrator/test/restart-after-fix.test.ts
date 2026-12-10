// Prompt 69 (koşu 59): Faz 9 sonrasındaki faz içi düzeltme dosya değiştirip kapı geçince MyCL'in başlattığı uygulama
// yeniden başlatılır. Koşu 59'da Faz 13 düzeltmesi `server/app.ts`'e yeni paket ekledi; izleme kipindeki arka uç paket
// kurulmadan yeniden başlayıp çöktü, kurulumdan sonra bir daha kalkmadı ve Faz 14–17 ölü arka uca karşı geçti.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { restartAfterFixStep } from "../src/smoke-test.js";

const base = { phase: 13, editedFiles: ["server/app.ts"], installFailed: false, managedAppAlive: true };

describe("restartAfterFixStep — düzeltmeden sonra uygulama yeniden başlatılsın mı", () => {
  it("Faz 9 sonrası, dosya değişti, kurulum düşmedi, MyCL'in uygulaması çalışıyor → yeniden başlat", () => {
    expect(restartAfterFixStep(base)).toBe("restart");
    expect(restartAfterFixStep({ ...base, phase: 10 })).toBe("restart");
    expect(restartAfterFixStep({ ...base, phase: 17 })).toBe("restart");
  });
  it("Faz 9 ve öncesi → dokunma (Faz 8 kendi ölçümüyle yeniden başlatır)", () => {
    expect(restartAfterFixStep({ ...base, phase: 9 })).toBe("before-phase-10");
    expect(restartAfterFixStep({ ...base, phase: 8 })).toBe("before-phase-10");
  });
  it("düzeltme dosya değiştirmediyse → dokunma", () => {
    expect(restartAfterFixStep({ ...base, editedFiles: [] })).toBe("no-edits");
  });
  it("kurulum düştüyse → başlatma", () => {
    expect(restartAfterFixStep({ ...base, installFailed: true })).toBe("install-failed");
  });
  it("uygulama MyCL'in değil ya da çalışmıyor → dokunma", () => {
    expect(restartAfterFixStep({ ...base, managedAppAlive: false })).toBe("not-managed");
  });
});

describe("çağrı yerleri kararı kullanır", () => {
  const src = readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8");
  it("yardımcı saf kararı ve var olan yeniden başlatıcıyı kullanır", () => {
    expect(src).toContain("const step = restartAfterFixStep({");
    expect(src).toContain("await restartManagedAppAfterFix(state, runtime.config, `Faz ${phase}`)");
    expect(src).toContain("Düzeltme dosyaları değiştirdi — uygulamayı güncel hâliyle yeniden başlatıyorum");
    expect(src).toContain('event: "app-restart-after-fix"');
  });
  it("Faz 13 düzeltmesi ve kapı düzeltmesinin geçiş yolları yeniden başlatır", () => {
    expect(src).toContain("await restartAppAfterInPhaseFix(state, 13, [...sec13Edited], false);");
    // Prompt 221: karar Edit kaydı ∪ dosya durumu listesiyle (`fixChangedFiles`).
    const gate = "await restartAppAfterInPhaseFix(state, next, courtFix ? fixChangedFiles(courtFix) : [], gateFixInstallFailed);";
    expect(src.split(gate).length - 1).toBe(2);
  });
});
