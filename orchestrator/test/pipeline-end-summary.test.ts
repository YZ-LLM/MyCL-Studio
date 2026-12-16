// pipeline-end-summary — DÜRÜST akış-sonu özet (saf). YZLLM'in #1 endişesi:
// gate soft-fail olsa bile "TAMAMLANDI" DEME. Bu testler tam o davranışı kilitler.

import { describe, expect, it } from "vitest";
import {
  buildPipelineEndLines,
  type PipelineEndInput,
  type RunEvidence,
} from "../src/pipeline-end-summary.js";
import type { HarnessVerdict } from "../src/harness-verdict.js";
import type { Phase16Verification } from "../src/playwright-setup.js";

const CLEAN_V16: Phase16Verification = {
  smokeKind: "real",
  authStatus: "configured",
};

function verdict(partial: Partial<HarnessVerdict>): HarnessVerdict {
  return {
    verdict: "PASS",
    completed: true,
    gateFailures: [],
    resolvedFailures: [],
    securitySkipped: [],
    e2eSkipped: [],
    realAppSkipped: [],
    realAppSkipDetails: [],
    blockedTools: [],
    integrationMissing: false,
    exitCode: 0,
    summary: "",
    ...partial,
  };
}

function lines(over: Partial<PipelineEndInput>): string {
  return buildPipelineEndLines({
    intent: "todo app",
    v16: CLEAN_V16,
    verdict: verdict({}),
    costs: [],
    ...over,
  }).join("\n");
}

describe("pipeline-end-summary · buildPipelineEndLines", () => {
  it("her şey yeşil → '✅ Tamamlandı', uyarı YOK", () => {
    const out = lines({});
    expect(out).toContain("✅ Tamamlandı");
    expect(out).not.toContain("Dürüst uyarı");
    expect(out).not.toContain("doğrulandığını söyleyemem");
    expect(out).toContain("İstediğin: todo app");
  });

  it("gate-fail → fazları listeler + 'KISMÎ' + 'söyleyemem' (sessiz TAMAMLANDI YOK)", () => {
    const out = lines({
      verdict: verdict({
        verdict: "PARTIAL",
        gateFailures: [
          { phase: 11, event: "phase-11-fail" },
          { phase: 14, event: "phase-14-complete", detail: "soft_complete_after_fail" },
        ],
      }),
    });
    expect(out).toContain("Kalite-gate'leri geçemedi: Faz 11, Faz 14");
    expect(out).toContain("KISMÎ");
    expect(out).toContain("doğrulandığını söyleyemem");
    expect(out).not.toContain("✅ Tamamlandı");
  });

  it("güvenlik-skip → 'Güvenlik taraması atlandı' + KISMÎ (false-green koruması)", () => {
    const out = lines({
      verdict: verdict({
        verdict: "PARTIAL",
        securitySkipped: ["csp-evaluator-skipped", "semgrep-skipped"],
      }),
    });
    expect(out).toContain("Güvenlik taraması atlandı");
    expect(out).toContain("csp-evaluator-skipped");
    expect(out).toContain("KISMÎ");
  });

  it("verdict FAIL → 'BAŞARISIZ'", () => {
    const out = lines({
      verdict: verdict({
        verdict: "FAIL",
        completed: false,
        gateFailures: [{ phase: 16, event: "phase-16-fail" }],
      }),
    });
    expect(out).toContain("BAŞARISIZ");
    expect(out).not.toContain("✅ Tamamlandı");
  });

  it("Faz 16 yer-tutucu smoke + giriş yok → dürüst uyarılar", () => {
    const out = lines({
      v16: { smokeKind: "placeholder", authStatus: "placeholder" },
    });
    expect(out).toContain("özel olarak test edilmedi");
    expect(out).toContain("Giriş yapılmadı");
    expect(out).toContain("KISMÎ");
  });

  // BİLEREK DEĞİŞTİ (2026-09-15): eski test "hüküm hesaplanamadıysa yine ✅ Tamamlandı" davranışını
  // kilitliyordu. Denetim kaydı okunamamışken "tüm gate'ler yeşil" demek KANITSIZ bir iddiadır ve
  // tam da yasak olan sahte yeşildir. Yerine geçen mekanizma AYNI işte zaten kurulu: çağıran hem
  // görünür uyarı yazıyor (index.ts) hem pipeline_end'i PARTIAL emit ediyor; özet artık onlarla
  // çelişmiyor — üç kanal aynı gerçeği söylüyor.
  it("verdict null (audit okunamadı) → '✅ Tamamlandı' DEMEZ, dürüstçe doğrulanmadı der", () => {
    const out = lines({ verdict: null });
    expect(out).not.toContain("✅ Tamamlandı");
    expect(out).toContain("hesaplanamadı");
    expect(out).toContain("KISMÎ");
  });

  it("niyet boş → '(kayıtlı bir niyet özeti yok)'", () => {
    const out = lines({ intent: "" });
    expect(out).toContain("(kayıtlı bir niyet özeti yok)");
  });

  it("costs → token toplamı + per-faz döküm", () => {
    const out = lines({
      costs: [
        { phase: 5, turns: 3, input_tokens: 12000, output_tokens: 4000, cache_read_input_tokens: 8000 },
        { phase: 8, turns: 2, input_tokens: 6000, output_tokens: 2000, cache_read_input_tokens: 0 },
      ],
    });
    expect(out).toContain("🧮 Token:");
    expect(out).toContain("18k giriş");
    expect(out).toContain("6k çıkış");
    expect(out).toContain("Faz 5=16k");
    expect(out).toContain("Faz 8=8k");
  });

  it("gate-fail + güvenlik-skip + yer-tutucu birlikte → hepsi tek uyarı satırında", () => {
    const out = lines({
      v16: { smokeKind: "placeholder", authStatus: "configured" },
      verdict: verdict({
        verdict: "PARTIAL",
        gateFailures: [{ phase: 10, event: "phase-10-fail" }],
        securitySkipped: ["phase-13-skipped"],
      }),
    });
    expect(out).toContain("Kalite-gate'leri geçemedi: Faz 10");
    expect(out).toContain("Güvenlik taraması atlandı");
    expect(out).toContain("özel olarak test edilmedi");
    expect(out).toContain("KISMÎ");
  });
});

// SAHTE YEŞİL KİLİDİ (2026-09-15, canlı kanıt: cüzdan koşusu).
// "Sonuç" satırı hükme değil, uyarı listesinin doluluğuna bakıyordu. computeVerdict'in ÜÇ sert FAIL
// yolu da o listeleri BOŞ bırakır (kayıt kurcalandı / boş build sabit boş döner; "tamamlanmadı"
// yolunda koşu hiç gate'e ulaşmadığı için doğal olarak boştur) → en ağır başarısızlıklar en yeşil
// dalı tetikliyordu. Kullanıcı, Faz 2-17 hiç koşmadığı hâlde "tüm gate'ler yeşil" okudu.
// Hatanın aylarca saklanma sebebi tam olarak buydu: mevcut FAIL testi gateFailures'ı DOLU veriyor,
// yani "FAIL + üç dizi boş" kombinasyonu hiç test edilmemişti.
describe("sahte yeşil: FAIL ama uyarı listeleri boş", () => {
  const bosListeler = { gateFailures: [], securitySkipped: [], realAppSkipped: [] };

  it("pipeline TAMAMLANMADI (hiç gate koşmadı) → yeşil YAZILMAZ", () => {
    const out = lines({
      verdict: verdict({
        verdict: "FAIL",
        completed: false,
        summary: "Pipeline TAMAMLANMADI (phase-17-complete yok / hard hata).",
        exitCode: 1,
        ...bosListeler,
      }),
    });
    expect(out).not.toContain("✅ Tamamlandı");
    expect(out).toContain("BAŞARISIZ");
    expect(out).toContain("TAMAMLANMADI"); // hükmün KENDİ dürüst metni yüzeye çıkıyor
  });

  it("denetim kaydı kurcalanmış → yeşil YAZILMAZ (en güçlü güvenlik sinyali özete ulaşır)", () => {
    const out = lines({
      verdict: verdict({
        verdict: "FAIL",
        completed: true,
        summary: "Denetim kaydı kurcalanmış — sonuçlara güvenilemez.",
        exitCode: 1,
        ...bosListeler,
      }),
    });
    expect(out).not.toContain("✅ Tamamlandı");
    expect(out).toContain("kurcalanmış");
  });

  it("boş build (teslim edilebilir yok) → yeşil YAZILMAZ", () => {
    const out = lines({
      verdict: verdict({
        verdict: "FAIL",
        completed: true,
        summary: "Teslim edilebilir çıktı yok (boş build).",
        exitCode: 1,
        ...bosListeler,
      }),
    });
    expect(out).not.toContain("✅ Tamamlandı");
    expect(out).toContain("boş build");
  });

  it("PARTIAL + boş listeler → yeşil YAZILMAZ, KISMÎ der", () => {
    const out = lines({
      verdict: verdict({
        verdict: "PARTIAL",
        completed: true,
        summary: "Bazı boyutlar doğrulanmadı.",
        ...bosListeler,
      }),
    });
    expect(out).not.toContain("✅ Tamamlandı");
    expect(out).toContain("KISMÎ");
  });

  it("REGRESYON KİLİDİ: PASS + temiz → eskisi gibi '✅ Tamamlandı'", () => {
    const out = lines({ verdict: verdict({ verdict: "PASS", completed: true, ...bosListeler }) });
    expect(out).toContain("✅ Tamamlandı");
  });

  it("REGRESYON KİLİDİ: uyarı zaten varken hükmün metni İKİNCİ kez eklenmez", () => {
    const out = lines({
      verdict: verdict({
        verdict: "FAIL",
        completed: false,
        summary: "tekrarlanmamalı-imza",
        gateFailures: [{ phase: 16, event: "phase-16-fail" }],
      }),
    });
    expect(out).toContain("BAŞARISIZ");
    expect(out).not.toContain("tekrarlanmamalı-imza");
  });
});

// S5 (2026-09-18): E2E atlaması hükmü düşürüyorsa kullanıcı NEDENİNİ de görmeli — hükmü düşüren
// her sınıfın özette bir karşılığı olmalı, yoksa "neden kısmi?" sorusu cevapsız kalır.
describe("E2E atlaması özette görünür", () => {
  it("e2eSkipped doluysa uyarı satırı çıkar ve yeşil YAZILMAZ", () => {
    const out = lines({
      verdict: verdict({
        verdict: "PARTIAL",
        completed: true,
        e2eSkipped: ["install_failed"],
        summary: "E2E koşamadı",
      }),
    });
    expect(out).toContain("Uçtan uca");
    expect(out).toContain("install_failed");
    expect(out).not.toContain("✅ Tamamlandı");
  });

  it("REGRESYON KİLİDİ: e2eSkipped boşken metin değişmez", () => {
    expect(lines({ verdict: verdict({ e2eSkipped: [] }) })).toContain("✅ Tamamlandı");
  });
});

// S8 (2026-09-18): pipeline sonunda "uygulama gerçekten çalıştı mı?" diye soran hiçbir şey yoktu.
// Yerine geçen ölçüt "proje klasöründe görünür bir şey var mı"ydı — içeriğe, derlemeye, çalışmaya
// bakmıyor. CANLI KANIT: 27 dosyalık bir proje vardı, uygulama hiç açılmadı, ekran bomboştu ve akış
// bunu hiç sormadı. Aşağıdaki testler satırın hem VAR olduğunu hem de ASLA "çalışmıyor" demediğini
// kilitler — kanıt yokluğu, çalışmadığının kanıtı değildir.
describe("çalışma kanıtı satırı", () => {
  const ev = (over: Partial<RunEvidence> = {}): RunEvidence => ({
    e2ePassed: false,
    screenNotBlank: false,
    entryGraphOk: false,
    noRuntimeErrors: false,
    ...over,
  });

  it("kanıt varsa hangileri olduğu yazılır", () => {
    const out = lines({ evidence: ev({ e2ePassed: true, entryGraphOk: true }) });
    expect(out).toContain("Çalışma kanıtı");
    expect(out).toContain("E2E geçti");
    expect(out).toContain("giriş zinciri sağlam");
  });

  it("hiç kanıt yoksa DÜRÜST metin — 'çalışmıyor' DEMEZ", () => {
    const out = lines({ evidence: ev() });
    expect(out).toContain("kanıtlanmadı");
    expect(out).not.toContain("çalışmıyor");
  });

  it("dört kanıt da varsa dördü de listelenir", () => {
    const out = lines({
      evidence: ev({ e2ePassed: true, screenNotBlank: true, entryGraphOk: true, noRuntimeErrors: true }),
    });
    for (const s of ["E2E geçti", "ekran boş değil", "giriş zinciri sağlam", "çalışma zamanı hatası yok"]) {
      expect(out).toContain(s);
    }
  });

  it("REGRESYON KİLİDİ: kanıt verilmezse satır hiç basılmaz (eski çıktı birebir)", () => {
    expect(lines({})).not.toContain("Çalışma kanıtı");
  });
});

describe("düştü, düzeltildi (2026-11-28, prompt 28)", () => {
  it("düzelen fazlar sohbete yazılmaz (prompt 271); sonuç yeşil kalır, 'doğrulanmadı' denmez", () => {
    const out = lines({ verdict: verdict({ resolvedFailures: [{ phase: 10, event: "lint-fail" }, { phase: 14, event: "unit-fail" }] }) });
    expect(out).not.toContain("Düştü, düzeltildi"); // prompt 271: kendi onarımı sohbete yazılmaz, denetim kaydındadır
    expect(out).toContain("✅ Tamamlandı");
    expect(out).not.toContain("geçemedi");
    expect(out).not.toContain("doğrulanmadı");
  });
  it("yalnız çözülmemiş fazlar 'geçemedi' diye yazılır", () => {
    const out = lines({
      verdict: verdict({
        verdict: "PARTIAL",
        exitCode: 2,
        gateFailures: [{ phase: 13, event: "security-fail" }],
        resolvedFailures: [{ phase: 10, event: "lint-fail" }],
      }),
    });
    expect(out).toContain("Kalite-gate'leri geçemedi: Faz 13 —");
    expect(out).not.toContain("geçemedi: Faz 10");
    expect(out).not.toContain("Düştü, düzeltildi"); // prompt 271
  });
  it("düşman testi bulgusu 'düzeltildi' denmeden Faz 9'a devredildi diye yazılır", () => {
    const out = lines({ verdict: verdict({ resolvedFailures: [{ phase: 8, event: "adversarial-test-fail" }] }) });
    expect(out).not.toContain("Düştü, düzeltildi");
    expect(out).toContain("Faz 9 risk incelemesine devredildi");
  });
  it("MyCL'in gözlediği kırmızı takım (ajan ihlal yok dedi) ayrı cümleyle anlatılır (prompt 68)", () => {
    const out = lines({
      verdict: verdict({
        resolvedFailures: [
          { phase: 8, event: "adversarial-test-fail", detail: "MyCL observed ...; agent claimed broke=false" },
        ],
      }),
    });
    expect(out).toContain("Bağımsız düşman testi ihlal bildirmedi ama MyCL");
    expect(out).not.toContain("bir kabul ölçütü ihlali bildirdi");
  });
});

describe("uygulama açılamadı uyarısı (2026-11-28, prompt 30)", () => {
  it("yalnız açılamama → doğru adlı tek uyarı", () => {
    const out = lines({ verdict: verdict({ verdict: "PARTIAL", exitCode: 2, realAppSkipped: ["app-open-unavailable"] }) });
    expect(out).toContain("uygulama açılamadı");
    expect(out).not.toContain("fix yalnız birim-doğrulandı");
  });
});

// Prompt 186 (deneme 158): akış özeti nedeni hükmün taşıdığı ayrıntıdan yazar ("koşamadı" ya da "sayılmadı"); sabit
// "araç yok" metni kalmadı.
describe("gerçek uygulama doğrulamasının atlama nedeni (prompt 186)", () => {
  const skipped = (realAppSkipped: string[], realAppSkipDetails: string[]) =>
    lines({ verdict: verdict({ verdict: "PARTIAL", exitCode: 2, realAppSkipped, realAppSkipDetails }) });
  it("onarım beklentiyi değiştirdi → 'sayılmadı' ve kayıp; sonuç KISMÎ", () => {
    const out = skipped(["realapp-verify-skipped"], ["repair_changed_expectation: toContainText 3→2"]);
    expect(out).toContain(
      "Gerçek uygulama doğrulaması sayılmadı (doğrulama testi onarımdan sonra geçti ama onarım testin bir beklentisini değiştirdi: toContainText 3→2; değiştirilmiş testin geçmesi kanıt değil) — fix yalnız birim-doğrulandı",
    );
    expect(out).toContain("KISMÎ (tam doğrulanmadı)");
    expect(out).not.toContain("✅ Tamamlandı");
  });
  it("Playwright kurulamadı → 'koşamadı (Playwright kurulamadı)'", () => {
    const out = skipped(["realapp-verify-skipped"], ["no_playwright"]);
    expect(out).toContain("Gerçek uygulama doğrulaması koşamadı (Playwright kurulamadı) — fix yalnız birim-doğrulandı");
    expect(out).not.toContain("Playwright/dev-server yok");
  });
  it("açılamama ile birlikte → iki ayrı uyarı, her biri kendi adıyla", () => {
    const out = skipped(["app-open-unavailable", "realapp-verify-skipped"], ["guard_tripped"]);
    expect(out).toContain("uygulama açılamadı");
    expect(out).toContain("Gerçek uygulama doğrulaması sayılmadı (üretilen test hileliydi: mock/boş) —");
  });
});


// PROMPT 48 (koşu 48): aynı saniyede iz kaydı PASS, sohbet özeti KISMÎ dedi. Özet ve hüküm aynı girdiden beslenir.
import { computeVerdict, featureVerificationGaps } from "../src/harness-verdict.js";
import type { AuditEvent } from "../src/types.js";

describe("özet ile hüküm aynı girdiden (featureVerificationGaps)", () => {
  const ev = (event: string, phase = 17, detail?: string): AuditEvent =>
    ({ ts: 1, phase, event, caller: "mycl-orchestrator", ...(detail ? { detail } : {}) }) as AuditEvent;
  const PLACEHOLDER: Phase16Verification = { smokeKind: "placeholder", authStatus: "placeholder" };
  const run48 = [ev("phase-16-complete", 16), ev("phase-17-complete", 17)];

  it("koşu 48 olay kümesi (genel açılış testi, giriş yer tutucu, doğrulama yok) → hüküm de özet de KISMÎ", () => {
    const gaps = featureVerificationGaps(run48, PLACEHOLDER);
    const v = computeVerdict(run48, { verificationGaps: gaps });
    expect(v.verdict).toBe("PARTIAL");
    const out = buildPipelineEndLines({ intent: "harcama", v16: PLACEHOLDER, verdict: v, costs: [], verificationGaps: gaps, featureVerified: false }).join("\n");
    expect(out).toMatch(/KISMÎ/);
    expect(out).toMatch(/genel bir sayfa kontrolüydü/);
  });

  it("realapp-verify-pass varken iki uyarı yok, olumlu satır var; hüküm PASS", () => {
    const events = [...run48, ev("realapp-verify-pass", 16)];
    const gaps = featureVerificationGaps(events, PLACEHOLDER);
    expect(gaps).toEqual([]);
    const v = computeVerdict(events, { verificationGaps: gaps });
    expect(v.verdict).toBe("PASS");
    const out = buildPipelineEndLines({ intent: "harcama", v16: PLACEHOLDER, verdict: v, costs: [], verificationGaps: gaps, featureVerified: true }).join("\n");
    expect(out).not.toMatch(/genel bir sayfa kontrolüydü/);
    expect(out).not.toMatch(/Giriş yapılmadı/);
    expect(out).toMatch(/İsteğin temel senaryosu çalışan uygulamada uçtan uca doğrulandı/);
    expect(out).toMatch(/✅ Tamamlandı/);
  });

  it("realapp-verify-fail varken sonuç yeşil değil", () => {
    const events = [...run48, ev("realapp-verify-fail", 16, "senaryo geçmedi")];
    const gaps = featureVerificationGaps(events, PLACEHOLDER);
    const v = computeVerdict(events, { verificationGaps: gaps });
    expect(v.verdict).not.toBe("PASS");
  });

  it("phase16 verilmezse (arayüzsüz harness) eski davranış: boşluk yok", () => {
    expect(featureVerificationGaps(run48)).toEqual([]);
    expect(computeVerdict(run48).verdict).toBe("PASS");
  });
});

describe("arayüzsüz türde eksik entegrasyon testi (prompt 110)", () => {
  it("hükümle aynı satır akış özetine yazılır", () => {
    const out = lines({ verdict: verdict({ verdict: "PARTIAL", exitCode: 2, integrationMissing: true }) });
    expect(out).toContain("Entegrasyon testi koşmadı — bu proje türünde uçtan uca davranışın tek kanıtı entegrasyon testleridir.");
  });
});

// Prompt 247 (deneme 271): Faz 16 düzeltmesi önceki işlerin iki uçtan uca testini değiştirdi; iş sonu özetinde görünmüyordu.
import { oldTestChanges } from "../src/pipeline-end-summary.js";

describe("iş sonu özeti: bu istekte değişen eski testler (prompt 247)", () => {
  it("kapı düzeltmesi ve Faz 9 onayı okunur; aynı dosya ve yol bir kez; başka olay okunmaz", () => {
    const got = oldTestChanges([
      { event: "gate-autofix-old-test-changed", phase: 16, detail: "file=tests/e2e/note-tags.spec.ts gate=16" },
      { event: "gate-autofix-old-test-changed", phase: 16, detail: "file=tests/e2e/note-tags.spec.ts gate=16" },
      { event: "regression-old-test-approved", phase: 9, detail: "tests/a.test.ts units=2" },
      { event: "code-edit", phase: 16, detail: "tests/e2e/x.spec.ts" },
    ]);
    expect(got).toEqual([
      { file: "tests/e2e/note-tags.spec.ts", by: "Faz 16 kapı düzeltmesi" },
      { file: "tests/a.test.ts", by: "Faz 9, şartname istiyor onayı" },
    ]);
  });
  it("satır dosyayı ve yolu söyler, sonucu değiştirmez; liste boşsa satır yok", () => {
    const withList = lines({ oldTestsChanged: [{ file: "tests/e2e/note-tags.spec.ts", by: "Faz 16 kapı düzeltmesi" }] });
    expect(withList).toContain("Bu istekten önce var olan testlerden değişenler: tests/e2e/note-tags.spec.ts (Faz 16 kapı düzeltmesi)");
    expect(withList).toContain("Sonuç: ✅ Tamamlandı");
    expect(lines({})).not.toContain("testlerden değişenler");
    expect(lines({ oldTestsChanged: [] })).not.toContain("testlerden değişenler");
  });
});

// Prompt 252: Faz 9 çürütücüsünün yanlış alarm saydığı düşman testi kaldırılınca iş sonu özetinde adıyla görünür.
import { removedAdversarialTests } from "../src/pipeline-end-summary.js";

describe("iş sonu özeti: geçersiz sayılıp kaldırılan düşman testleri (prompt 252)", () => {
  it("kayıttan test adları okunur (aynı ad bir kez, bozuk satır atlanır); satır adları olduğu gibi gösterir", () => {
    const t = "tests/integration/note-update-adversarial.test.js > AC4 byte-for-byte unchanged";
    const got = removedAdversarialTests([
      { event: "adversarial-refuted-test-removed", detail: JSON.stringify({ file: "tests/integration/note-update-adversarial.test.js", test: t, reason: "r" }) },
      { event: "adversarial-refuted-test-removed", detail: JSON.stringify({ file: "x", test: t, reason: "r" }) },
      { event: "adversarial-refuted-test-removed", detail: "bozuk" },
      { event: "adversarial-refuted-test-kept", detail: "neden" },
    ]);
    expect(got).toEqual([t]);
    const out = lines({ removedAdversarialTests: got });
    expect(out).toContain(`Şu düşman testleri geçersiz sayılıp kaldırıldı (Faz 9 çürütücüsü bulguyu yanlış alarm saydı): ${t}.`);
    expect(out).toContain("Sonuç: ✅ Tamamlandı");
    expect(lines({})).not.toContain("geçersiz sayılıp kaldırıldı");
  });
});
