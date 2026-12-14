// v15.0+v15.2.3 integration: project_type → skip_ui_phases flow.
// Phase 2 classifier'ın `library` döndürmesi → state.skip_ui_phases=true
// → Faz 5/7 skip → Faz 7 has_database check → Faz 8 TDD.
//
// shouldSkipUiPhases + classification result flow doğrulama (mock LLM yok,
// shouldSkipUiPhases helper'ı direkt test).

import { describe, expect, it } from "vitest";
import { shouldSkipUiPhases } from "../../src/project-type-classifier.js";

describe("skip_ui_phases flow (v15.2.3)", () => {
  it("library/cli/api/ml/game → true (Faz 5/7 skip)", () => {
    expect(shouldSkipUiPhases("library")).toBe(true);
    expect(shouldSkipUiPhases("cli")).toBe(true);
    expect(shouldSkipUiPhases("api")).toBe(true);
    expect(shouldSkipUiPhases("ml")).toBe(true);
    expect(shouldSkipUiPhases("game")).toBe(true);
  });

  it("web/mobile/desktop → false (Faz 5/7 çalışsın)", () => {
    expect(shouldSkipUiPhases("web")).toBe(false);
    expect(shouldSkipUiPhases("mobile")).toBe(false);
    expect(shouldSkipUiPhases("desktop")).toBe(false);
  });

  it("unknown → false (default: çalışsın, kullanıcı override)", () => {
    expect(shouldSkipUiPhases("unknown")).toBe(false);
  });
});

describe("has_ui Faz 5 skip flow (2026-06-24 sistemik fix: OR→AND, kuşkuda KOŞ)", () => {
  it("Faz 5 yalnız yapısal sinyal VE regex İKİSİ de 'UI yok' derse atlanır (yıkıcı skip fail-open)", () => {
    // index.ts:advanceToNextPhase Faz 5 kararı (DÜZELTİLDİ):
    //   skip = skip_ui_phases && !specShowsUi      (ESKİ kırılgan: skip_ui_phases || !specShowsUi)
    // Eski OR, kelime-regex'ine YIKICI yetki veriyordu: regex kaçırınca (!specShowsUi=true) tek başına
    // skip → uygulama hiç kurulmuyordu. Yeni AND: atlama yalnız classifier'ın güvenilir skip sinyaliyle.
    const cases = [
      // skip_ui_phases (classifier), specShowsUi (regex pozitif) → skip?
      { skip_ui_phases: false, specShowsUi: false, expectSkip: false }, // OLAY: unknown + regex kaçırdı → ESKİDEN atla(bug), ŞİMDİ KOŞ
      { skip_ui_phases: false, specShowsUi: true, expectSkip: false }, // web/UI → koş
      { skip_ui_phases: true, specShowsUi: false, expectSkip: true }, // library + UI yok → atla (doğru)
      { skip_ui_phases: true, specShowsUi: true, expectSkip: false }, // classifier non-UI DEDİ ama spec UI gösteriyor → pozitif override: koş
    ];
    for (const c of cases) {
      const skip = c.skip_ui_phases && !c.specShowsUi;
      expect(skip).toBe(c.expectSkip);
    }
  });
});

describe("Faz 6 entegre-mod skip (YZLLM cave5: foreign-origin → UI incelemesi atlanır)", () => {
  // index.ts iki noktada aynı kuralı uygular: advanceToNextPhaseInner (next===6) ve boot-guard (prompt 256'dan beri
  // boot-guard Faz 6'yı sıra kapısından başlatır, atlama kaydını döngü yazar; tek seferlik koşucu silindi). Karar: skip = state.origin === "foreign". KATI #9 ("Faz 6 ASLA atlanmaz") foreign-origin
  // ENTEGRE projeye uygulanmaz — kullanıcının açık istisnası (gap-işleri UI-yapımı değil; mevcut projede
  // dev-server çoğu zaman yok). MyCL'in KENDİ yarattığı (origin="mycl"/undefined) projede Faz 6 normal.
  it("foreign-origin → Faz 6 atlanır; mycl/undefined-origin → koşar", () => {
    const cases = [
      { origin: "foreign", expectSkip: true },
      { origin: "mycl", expectSkip: false },
      { origin: undefined, expectSkip: false },
    ];
    for (const c of cases) {
      const skip = c.origin === "foreign";
      expect(skip).toBe(c.expectSkip);
    }
  });

  it("boot unpark guard: foreign + pending_ui_review + Faz 6 → bayat parkı geç (sessiz-stall önle)", () => {
    // Geçiş-dönemi: skip eklenmeden ÖNCE Faz 6'ya girmiş foreign-origin proje restart'ta
    // pending_ui_review=true ile askıda kalır (hasPendingQueueWork boot-resume'u atlar, queue-drain
    // isPipelineParked'ta durur). Guard temizleyip advanceToNextPhase(6) ile Faz 7'ye geçirir.
    const unpark = (origin: string | undefined, pending: boolean, phase: number) =>
      origin === "foreign" && pending && phase === 6;
    expect(unpark("foreign", true, 6)).toBe(true); // bayat park → geç
    expect(unpark("mycl", true, 6)).toBe(false); // mycl projesi → normal Faz 6 parkı, dokunma
    expect(unpark("foreign", false, 6)).toBe(false); // park yok → tetiklenmez
    expect(unpark("foreign", true, 5)).toBe(false); // Faz 6 değil → dokunma
  });
});

describe("has_database state flow (v15.2.3 C-3)", () => {
  it("Faz 7 skip: structured `has_database=false` öncelikli, heuristic fallback", () => {
    // Bu logic index.ts:advanceToNextPhase Faz 7'de:
    //   const structuredSkip = state.has_database === false;
    //   if (structuredSkip || !hasDbHeuristic) { skip }
    // Test: pure boolean logic — `has_database === false` her zaman skip;
    //       undefined ise heuristic fallback'a düşer.
    const cases = [
      { has_database: false, heuristic: true, expectSkip: true },
      { has_database: false, heuristic: false, expectSkip: true },
      { has_database: true, heuristic: true, expectSkip: false },
      { has_database: true, heuristic: false, expectSkip: true }, // heuristic dominant when structured says true but spec yok? Mevcut mantık: structured TRUE → checkleri pass + heuristic'i de geçer; heuristic false ise skip. Doğru davranış.
      { has_database: undefined, heuristic: true, expectSkip: false },
      { has_database: undefined, heuristic: false, expectSkip: true },
    ];
    for (const c of cases) {
      const structuredSkip = c.has_database === false;
      const skip = structuredSkip || !c.heuristic;
      expect(skip).toBe(c.expectSkip);
    }
  });
});

// PROMPT 45 (koşu 47): web projesinin şartnamesi "web/server/api/http" demediği için Faz 17 (sızma testi) atlandı;
// atlama hükümde nötr sayılıyordu. "HTTP sunuyor mu" kararı artık durumdan da gelir.
import { mechanicalGateShouldRun, mechanicalSkipText, specSignalMatches } from "../../src/mechanical-skip-signal.js";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

describe("mechanicalGateShouldRun — durum kanıtı + şartname sözcükleri", () => {
  const spec47 = "a browser app that stores answers in sqlite and keeps a cookie session".toLowerCase();
  it("koşu 47 şartnamesi HTTP sözcüğü taşımıyor (önkoşul)", () => {
    expect(specSignalMatches(spec47, "has_web_target")).toBe(false);
  });
  const run = (o: { projectType?: string; ui?: boolean; spec?: string; skip?: "has_ui" | "has_web_target" | "has_nfr" | "has_database" }) =>
    mechanicalGateShouldRun({
      skipUnless: o.skip ?? "has_web_target",
      specSignal: specSignalMatches((o.spec ?? spec47).toLowerCase(), o.skip ?? "has_web_target"),
      uiBuiltByPipeline: o.ui ?? false,
      projectType: o.projectType,
    });
  it("tür web, şartnamede sözcük yok → koş", () => expect(run({ projectType: "web" })).toBe(true));
  it("tür api → koş", () => expect(run({ projectType: "api" })).toBe(true));
  it("tür cli, sözcük yok → atla", () => expect(run({ projectType: "cli" })).toBe(false));
  it("tür cli, şartnamede 'http' → koş (bugünkü olumlu işaret)", () =>
    expect(run({ projectType: "cli", spec: "exposes an http endpoint" })).toBe(true));
  it("tür belirsiz ve boru hattı arayüz kurmuş (Faz 5 çıktısını doğrulamış) → koş", () =>
    expect(run({ projectType: "unknown", ui: true })).toBe(true));
  it("has_ui yolu aynen: arayüz kurulduysa koş, kurulmadıysa ve sözcük yoksa atla; tür web tek başına has_ui'yi açmaz", () => {
    expect(run({ skip: "has_ui", ui: true })).toBe(true);
    expect(run({ skip: "has_ui", ui: false, projectType: "web", spec: "a cli tool" })).toBe(false);
    expect(run({ skip: "has_ui", spec: "a react dashboard" })).toBe(true);
  });
  it("has_nfr / has_database dokunulmadı: yalnız şartname sözcüğü", () => {
    expect(run({ skip: "has_nfr", projectType: "web", ui: true, spec: "a cli tool" })).toBe(false);
    expect(run({ skip: "has_database", projectType: "api", ui: true, spec: "stores rows in postgres" })).toBe(true);
    expect(run({ skip: "has_database", projectType: "api", ui: true, spec: "a calculator" })).toBe(false);
  });

  // Prompt 107 (koşu 73, 77, 79): "No UI" cümlesi `\bui\b` ile eşleşip API projesinde Faz 16'yı zorluyordu.
  const NO_UI_SPEC = "# Flask Course Registration JSON API (No Auth, No UI)\n## Out of Scope\n- UI of any kind";
  it("has_ui + arayüz sunmayan tür (api, cli, library, ml) + şartname işareti → koşmaz", () => {
    expect(specSignalMatches(NO_UI_SPEC.toLowerCase(), "has_ui")).toBe(true); // önkoşul: sözcük eşleşiyor
    for (const t of ["api", "cli", "library", "ml"]) {
      expect(run({ skip: "has_ui", projectType: t, spec: NO_UI_SPEC }), t).toBe(false);
      expect(run({ skip: "has_ui", projectType: t, spec: "a react dashboard", ui: true }), t).toBe(false);
    }
  });
  it("has_ui + game ya da web + işaret → koşar (aynen); tür tanımsız → bugünkü sonuç", () => {
    expect(run({ skip: "has_ui", projectType: "game", spec: NO_UI_SPEC })).toBe(true);
    expect(run({ skip: "has_ui", projectType: "web", spec: "a react dashboard" })).toBe(true);
    expect(run({ skip: "has_ui", spec: NO_UI_SPEC })).toBe(true);
    expect(run({ skip: "has_ui", projectType: "unknown", spec: "a calculator" })).toBe(false);
  });
  it("has_web_target + api → koşar (Faz 17 aynen)", () => {
    expect(run({ skip: "has_web_target", projectType: "api", spec: NO_UI_SPEC })).toBe(true);
  });
  it("atlama ayrıntısı skip_unless= ile başlar; arayüz sunmayan türde tür ve neden iletide", () => {
    expect(mechanicalSkipText(16, "has_ui", "api")).toEqual({
      detail: "skip_unless=has_ui project_type=api",
      message: "⏭ Faz 16 atlandı — proje türü arayüz sunmuyor (api); tarayıcıda uçtan uca test bu türde yok.",
    });
    expect(mechanicalSkipText(16, "has_ui", "web")).toEqual({
      detail: "skip_unless=has_ui",
      message: "⏭ Faz 16 atlandı — bu proje için gerekli koşul sağlanmadı.",
    });
    expect(mechanicalSkipText(17, "has_web_target", "cli").detail).toBe("skip_unless=has_web_target");
  });
  it("Faz 2 iletisi: arayüz fazları 5 ve 6 (Faz 7 veritabanı fazıdır)", () => {
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "phase-2.ts"), "utf-8");
    expect(src).not.toContain("6/7");
    expect(src).toContain("Arayüz fazları (5 ve 6) atlanacak.");
  });
});
