// Prompt 122: proje türü, veritabanı ve arayüz fazları yinelemenin değil projenin özellikleridir. Deneme 97'de bir mercek
// işinin sınıflandırması `unknown` dedi → arayüzsüz API'de Faz 6 açıldı; koşu 88'de arayüzlü projede bir izleme işi `api`
// dedi → Faz 6 atlandı (kural 9). Bilinen bilgiyi yalnız daha kesin bir sınıflandırma değiştirir.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mergeProjectFacts, shouldSkipUiPhases, type ProjectFacts } from "../src/project-type-classifier.js";

const cls = (project_type: ProjectFacts["project_type"], has_database?: boolean): ProjectFacts => ({
  project_type,
  ...(has_database !== undefined ? { has_database } : {}),
  skip_ui_phases: shouldSkipUiPhases(project_type),
});

describe("mergeProjectFacts", () => {
  it("(a) deneme 97: önceki api/true/true, yeni unknown/false/false → api, true, true (görünür satırlarla)", () => {
    const m = mergeProjectFacts({ project_type: "api", has_database: true, skip_ui_phases: true }, cls("unknown", false));
    expect(m).toMatchObject({ project_type: "api", has_database: true, skip_ui_phases: true });
    expect(m.kept).toEqual([
      "proje türü korundu: api (bu yinelemenin sınıflandırması unknown)",
      "veritabanı bilgisi korundu: var (bu yinelemenin sınıflandırması yok)",
      "arayüz fazları kapalı kaldı: proje arayüzsüz (bu yinelemenin sınıflandırması unknown)",
    ]);
  });

  it("(b) koşu 88: önceki web ve skip_ui_phases false, yeni api → skip_ui_phases false kalır (kural 9)", () => {
    const m = mergeProjectFacts({ project_type: "web", skip_ui_phases: false }, cls("api"));
    expect(m.skip_ui_phases).toBe(false);
    // Arayüzlü projenin türü arayüzsüz bir türle değişmez (kaydedilen çift tutarlı kalır).
    expect(m.project_type).toBe("web");
    expect(m.kept).toEqual([
      "proje türü korundu: web (bu yinelemenin sınıflandırması api)",
      "arayüz fazları açık kaldı: proje arayüzlü (bu yinelemenin sınıflandırması api)",
    ]);
  });

  it("zincir (doğrulama bulgusu): arayüzlü proje art arda arayüzsüz ya da unknown sınıflansa da arayüz fazları kapanmaz", () => {
    let st: ProjectFacts = { project_type: "web", skip_ui_phases: false };
    for (const t of ["api", "unknown", "cli", "api"] as const) {
      const m = mergeProjectFacts(st, cls(t));
      expect(m.skip_ui_phases).toBe(false);
      st = { project_type: m.project_type, skip_ui_phases: m.skip_ui_phases };
    }
    expect(st.project_type).toBe("web");
    // Arayüzlü bir türden ötekine (web → mobile) geçiş serbest.
    expect(mergeProjectFacts({ project_type: "web", skip_ui_phases: false }, cls("mobile")).project_type).toBe("mobile");
  });

  it("(c) önceki api, yeni web (\"arayüz ekle\") → arayüz fazları açılır", () => {
    const m = mergeProjectFacts({ project_type: "api", has_database: false, skip_ui_phases: true }, cls("web", false));
    expect(m).toMatchObject({ project_type: "web", has_database: false, skip_ui_phases: false });
    expect(m.kept).toEqual([]);
    for (const t of ["mobile", "desktop"] as const) expect(mergeProjectFacts({ project_type: "api", skip_ui_phases: true }, cls(t)).skip_ui_phases).toBe(false);
  });

  it("(d) ilk yineleme (önceki tamamlanmış yineleme yok) → sınıflandırma aynen", () => {
    for (const n of [cls("unknown", false), cls("api", true), cls("web")]) {
      expect(mergeProjectFacts(null, n)).toEqual({ ...n, kept: [] });
    }
  });

  it("önceki false yalnız unknown'un varsayılanıysa arayüzlü sayılmaz: bilinen arayüzsüz tür fazları kapatır (inceleme bulgusu)", () => {
    const m = mergeProjectFacts({ project_type: "unknown", skip_ui_phases: false }, cls("api"));
    expect(m).toMatchObject({ project_type: "api", skip_ui_phases: true });
    expect(m.kept).toEqual([]);
    // unknown → unknown: bugünkü gibi açık (kuşkuda koş).
    expect(mergeProjectFacts({ project_type: "unknown", skip_ui_phases: false }, cls("unknown")).skip_ui_phases).toBe(false);
    // Tür bilgisi olmayan eski durum: birleşen türden.
    expect(mergeProjectFacts({ skip_ui_phases: false }, cls("api")).skip_ui_phases).toBe(true);
  });

  it("veritabanı false'tan true'ya geçebilir; yeni değer yoksa önceki kalır", () => {
    expect(mergeProjectFacts({ project_type: "api", has_database: false, skip_ui_phases: true }, cls("api", true)).has_database).toBe(true);
    const kept = mergeProjectFacts({ project_type: "api", has_database: false, skip_ui_phases: true }, cls("api"));
    expect(kept.has_database).toBe(false);
    expect(kept.kept).toEqual(["veritabanı bilgisi korundu: yok (bu yinelemenin sınıflandırması belirsiz)"]); // sessiz koruma yok
  });

  it("arayüzsüz projede bilinen arayüzsüz tür ya da unknown arayüz fazlarını açmaz", () => {
    expect(mergeProjectFacts({ project_type: "api", skip_ui_phases: true }, cls("cli")).skip_ui_phases).toBe(true);
    expect(mergeProjectFacts({ project_type: "api", skip_ui_phases: true }, cls("unknown")).skip_ui_phases).toBe(true);
  });

  it("önceki değerler eksikse (eski durum) birleşen türden hesaplanır", () => {
    expect(mergeProjectFacts({}, cls("api"))).toEqual({ ...cls("api"), kept: [] });
    expect(mergeProjectFacts({ project_type: "web" }, cls("unknown")).skip_ui_phases).toBe(false);
  });
});

describe("Faz 2 kablolaması", () => {
  const src = readFileSync(new URL("../src/phase-2.ts", import.meta.url), "utf-8");
  it("önceki değerler yalnız tamamlanmış yineleme varsa verilir; korunan değer görünür yazılır", () => {
    expect(src).toContain("const priorDone = await wasPipelineCompleted(this.state.project_root).catch((e: unknown) => {");
    expect(src).toContain("Denetim kaydı okunamadı — var olan projenin önceki bilgisi korunamadı");
    expect(src).toContain("const facts = mergeProjectFacts(");
    expect(src).toContain("emitChatMessage(\"system\", `ℹ️ Var olan projenin bilgisi korundu: ${facts.kept.join(\"; \")}.`);");
    expect(src).toContain('event: "project-facts-kept",');
  });
  it("requested_language ve ui_complexity bugünkü gibi her yinelemede sınıflandırmadan yenilenir", () => {
    expect(src).toContain('const requestedLanguage = classification.requested_language ?? "unspecified";');
    expect(src).toContain("const uiComplexity = classification.ui_complexity;");
    expect(src).toContain("      requested_language: requestedLanguage,");
  });
});
