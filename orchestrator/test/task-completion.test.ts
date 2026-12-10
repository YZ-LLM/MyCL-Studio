// task-completion — "Tamamlandı" damgası gerçek iş kanıtına bağlı mı (SAF).
//
// Canlı cave kanıtı (2026-07-30): 13 Temmuz 15:52-15:58 arasında altı standart iş ortalama 70 saniyede
// "tamamlandı" damgalandı; o dakikalarda audit'te TEK bir dosya yazma olayı yok — bütün fazlar atlandı
// ya da denetim yapılamadan geçildi. Kuyruk "26 tamamlandı" gösteriyordu, kullanıcı ise hiçbir sonuç
// görmüyordu. Bu testler o sahte damgayı imkânsız kılar.

import { describe, expect, it } from "vitest";
import { decideTaskCompletion, fileStateEvidenceFiles, filterAgentAuthored, needsFileStateEvidence, NON_EVIDENCE_EVENTS } from "../src/task-completion.js";
import { WRITE_EVENTS } from "../src/fix/scope.js";

const base = {
  auditReadable: true,
  iterationWindowKnown: true,
  deliverableExists: true,
  writeEvents: WRITE_EVENTS,
};
const ev = (event: string, detail?: string) => ({ event, detail, ts: 10 });

describe("decideTaskCompletion", () => {
  it("CANLI BUG: hiç dosya yazılmamış koşu → 'Tamamlandı' DAMGALANMAZ", () => {
    const d = decideTaskCompletion({
      ...base,
      events: [
        ev("phase-10-skipped", "missing_command"),
        ev("phase-13-complete", "security_accepted_by_user"),
        ev("mahkeme-escalate-accept-continue", "Müfettiş değerlendirmesi üretilemedi"),
        ev("phase-17-complete"),
      ],
    });
    expect(d.verdict).toBe("requeue");
    if (d.verdict === "requeue") expect(d.userMessage).toContain("DAMGALANMADI");
  });

  it("dosya yazma olayı varsa → tamamlandı", () => {
    for (const w of [...WRITE_EVENTS]) {
      const d = decideTaskCompletion({ ...base, events: [ev(w, "/proj/app.js")] });
      expect(d.verdict).toBe("done");
    }
  });

  it("REGRESYON KİLİDİ: MyCL'in kendi pipeline sonu çıktıları kanıt SAYILMAZ", () => {
    // living-docs + kılavuz görselleri HER koşuda yazılır; kanıt sayılsalardı düzeltme etkisiz olurdu.
    const d = decideTaskCompletion({
      ...base,
      events: [...NON_EVIDENCE_EVENTS].map((e) => ev(e)),
    });
    expect(d.verdict).toBe("requeue");
  });

  it("'değişiklik gerekmedi' POZİTİF kanıtları tamamlandı sayılır", () => {
    for (const sig of ["phase-5-no-change-needed", "mahkeme-suppress-accept-continue", "realapp-verify-pass"]) {
      const d = decideTaskCompletion({ ...base, events: [ev(sig)] });
      expect(d.verdict).toBe("done");
      if (d.verdict === "done") expect(d.evidence.kind).toBe("no-change-needed");
    }
  });

  it("escalate (müfettiş çözemedi) kanıt DEĞİLDİR — 'bilmiyoruz' demektir", () => {
    const d = decideTaskCompletion({ ...base, events: [ev("mahkeme-escalate-accept-continue")] });
    expect(d.verdict).toBe("requeue");
  });

  it("gerçek uygulama kapısı bu işe uygulanamadıysa (nötr) → tamamlandı", () => {
    const ok = decideTaskCompletion({
      ...base,
      events: [ev("realapp-verify-skipped", "not_applicable_not_found")],
    });
    expect(ok.verdict).toBe("done");
    // Ama çıplak "koşulamadı" (araç yok) kanıt değildir.
    const no = decideTaskCompletion({ ...base, events: [ev("realapp-verify-skipped", "codegen_failed")] });
    expect(no.verdict).toBe("requeue");
  });

  it("BUGÜNKÜ davranış korunur: boş build → kuyruğa döner, mesaj metni aynı", () => {
    const d = decideTaskCompletion({ ...base, deliverableExists: false, events: [ev("code-edit")] });
    expect(d.verdict).toBe("requeue");
    if (d.verdict === "requeue") {
      expect(d.userMessage).toContain("boş build");
      expect(d.reason).toContain("sahte tamamlanma kilidi");
    }
  });

  it("audit okunamadı / iterasyon penceresi yok → eski davranış (tamamlandı) AMA görünür not", () => {
    const a = decideTaskCompletion({ ...base, auditReadable: false, events: [] });
    expect(a.verdict).toBe("done");
    if (a.verdict === "done") {
      expect(a.evidence.kind).toBe("window-unknown");
      expect(a.note).toBeTruthy(); // sessiz kalmaz (KATI #4)
    }
    const b = decideTaskCompletion({ ...base, iterationWindowKnown: false, events: [] });
    expect(b.verdict).toBe("done");
  });

  it("MAHKEME: gate döngüsündeki mahkeme false-positive kararı KANITTIR (detaydan)", () => {
    const d = decideTaskCompletion({
      ...base,
      events: [ev("phase-13-complete", "mahkeme_false_positive_suppressed")],
    });
    expect(d.verdict).toBe("done");
  });

  it("MAHKEME: gate kendi içinde oto-düzeltildiyse KANITTIR (codegen gözlemcisi bağlı değil)", () => {
    const d = decideTaskCompletion({ ...base, events: [ev("phase-13-complete", "gate_autofix_resolved")] });
    expect(d.verdict).toBe("done");
  });

  it("çıplak phase-N-complete kanıt DEĞİLDİR (her fazda yazılır, iş yapılmasa da)", () => {
    const d = decideTaskCompletion({
      ...base,
      events: [ev("phase-13-complete", "security_accepted_by_user"), ev("phase-17-complete")],
    });
    expect(d.verdict).toBe("requeue");
  });

  it("audit boş ama ajan kaynaklı değişen dosya varsa → tamamlandı (git yolu yedek kanıt)", () => {
    const d = decideTaskCompletion({ ...base, events: [], agentAuthoredFiles: ["src/app.ts"] });
    expect(d.verdict).toBe("done");
  });
});

describe("filterAgentAuthored", () => {
  it("MyCL'in kendi çıktılarını eler, gerçek kaynak dosyalarını bırakır", () => {
    const out = filterAgentAuthored([
      ".mycl/features.md",
      "devs/2026-07-30/meta.json",
      "public/docs/guide-shots/home.png",
      "README.md",
      "src/routes/login.ts",
      "views/profile.ejs",
    ]);
    expect(out).toEqual(["src/routes/login.ts", "views/profile.ejs"]);
  });

  it("2026-08-03: projeye yazılan kılavuz çıktıları kanıt SAYILMAZ (sahte tamamlanma kilidi)", () => {
    // Kılavuz artık docs/ + <statik>/docs/ altına da yazılıyor. Bunlar her tazelemede yenilendiği için
    // kanıt sayılsalardı hiçbir iş yapılmayan tur bile "tamamlandı" damgası alırdı.
    const out = filterAgentAuthored([
      "docs/kullanim-kilavuzu.md",
      "docs/user-guide.md",
      "public/docs/help-pages.json",
      "static/docs/help-pages.json", // SvelteKit
      "static/docs/guide-shots/tr/anasayfa.png",
      "src/app.ts",
    ]);
    expect(out).toEqual(["src/app.ts"]);
  });

  it("Windows tarzı ters bölü yollarında da eler (çapraz platform)", () => {
    expect(filterAgentAuthored([".mycl\\audit.log", "src\\a.ts"])).toEqual(["src\\a.ts"]);
  });
});

// Prompt 124 (deneme 97): kör nokta merceğinin doğrulama işi akışın bütün kapılarından geçip "değişiklik gerekmedi" sonucuna
// vardığında R4 onu kuyruğa döndürüyordu; iş bütünüyle yeniden koştu (17 dk) ve ancak ilgisiz bir düzeltmeyle bitti.
describe("decideTaskCompletion — mercek doğrulama işi (prompt 124)", () => {
  const LENS_KEY = "maintenance:blindspot:spec, ac3'te eşik tarihini sabit değer olarak yazıyor";
  const pev = (phase: number, event: string, detail?: string) => ({ phase, event, detail, ts: 10 });
  // Deneme 97 yineleme 5: Faz 8 kapsam dışı, dosya yazılmadı, kapılar geçti, akış bitti.
  const iter5 = [
    pev(8, "phase-8-skipped", "needed_phases"),
    pev(8, "phase-8-complete", "via=skipped reason=needed_phases"),
    pev(13, "phase-13-complete"),
    pev(17, "living-docs-update"),
    pev(17, "phase-17-complete"),
  ];

  it("(a) mercek işi, yazma yok, phase-17-complete var → done, kanıt verification-no-change, not var", () => {
    const d = decideTaskCompletion({ ...base, events: iter5, dedupKey: LENS_KEY });
    expect(d).toEqual({
      verdict: "done",
      evidence: { kind: "verification-no-change" },
      note: "🔎 Doğrulama işi: iddia kodda doğrulanmadı, değişiklik gerekmedi — iş tamamlandı.",
    });
  });

  it("(b) aynı dizi kullanıcı işinde (anahtarsız) ya da öteki sistem işinde → bugünkü gibi requeue", () => {
    expect(decideTaskCompletion({ ...base, events: iter5 }).verdict).toBe("requeue");
    for (const k of ["security:security-finding:x", "full-test:full-test-section:x", "verify-gap:verify-gap:10", "maintenance:maintenance-audit:x"]) {
      expect(decideTaskCompletion({ ...base, events: iter5, dedupKey: k }).verdict).toBe("requeue");
    }
  });

  it("(c) mercek işi, phase-17-complete yok (akış tamamlanmadı) → requeue", () => {
    const d = decideTaskCompletion({ ...base, events: [pev(8, "phase-8-skipped", "needed_phases")], dedupKey: LENS_KEY });
    expect(d.verdict).toBe("requeue");
  });

  it("(d) mercek işi, code-edit var → bugünkü gibi code-write ile done", () => {
    const d = decideTaskCompletion({ ...base, events: [pev(11, "code-edit", "/p/app/db.py"), pev(17, "phase-17-complete")], dedupKey: LENS_KEY });
    expect(d).toEqual({ verdict: "done", evidence: { kind: "code-write", events: ["code-edit"] } });
  });

  it("inceleme bulgusu: akış KISMİ bittiyse (kabul, yumuşak tamamlanma, müfettiş çözemedi) mercek işi de requeue", () => {
    const partials = [
      [pev(10, "phase-10-skipped", "missing_command"), pev(13, "phase-13-complete", "security_accepted_by_user"), pev(17, "phase-17-complete")],
      [pev(11, "simplify-fail", "x"), pev(11, "phase-11-complete", "soft_complete_after_fail"), pev(17, "phase-17-complete")],
      [pev(14, "mahkeme-escalate-accept-continue", "Müfettiş değerlendirmesi üretilemedi"), pev(17, "phase-17-complete")],
      [pev(17, "phase-17-complete", "soft_complete_after_fail")],
    ];
    for (const events of partials) {
      expect(decideTaskCompletion({ ...base, events, dedupKey: LENS_KEY }).verdict).toBe("requeue");
    }
    // Düşen kapı sonra temiz geçtiyse (yeniden koşu, ayrıntısız tamamlanma = çözüldü) mercek işi yeni kuralla tamamlanır.
    const resolved = [pev(10, "lint-fail", "E501"), pev(10, "phase-10-complete"), pev(17, "phase-17-complete")];
    const r = decideTaskCompletion({ ...base, events: resolved, dedupKey: LENS_KEY });
    expect(r.verdict === "done" && r.evidence.kind).toBe("verification-no-change");
  });

  it("boş proje (R0) ve okunamayan kayıt (R1) mercek işinde de aynen", () => {
    expect(decideTaskCompletion({ ...base, deliverableExists: false, events: iter5, dedupKey: LENS_KEY }).verdict).toBe("requeue");
    const r1 = decideTaskCompletion({ ...base, auditReadable: false, events: iter5, dedupKey: LENS_KEY });
    expect(r1.verdict === "done" && r1.evidence.kind).toBe("window-unknown");
  });
});

// Prompt 220 (deneme 228): kod yazan ajan dosyaları kabukla yazdı (Bash 22, Write 0); yazma olayı olmadığı için biten iş "hiçbir
// dosya değişmedi" diye kuyruğa döndü ve Faz 1'den yeniden koştu. Çağıran artık istek tabanından beri değişen proje dosyalarını
// (MyCL'in kendi çıktıları elenmiş) `agentAuthoredFiles` olarak verir.
describe("decideTaskCompletion — dosya durumu kanıtı (prompt 220)", () => {
  const p17 = [ev("living-docs-update"), ev("guide-shots-generated"), ev("phase-17-complete")];
  const shellWritten = ["tests/conftest.py", "tests/helpers.py", "app/db.py", "features/shipment_tracking.feature"];

  it("yazma olayı yok, ajan dosyası var → tamamlandı, kanıt dosya durumu, görünür not (sayı, örnek, kabuk)", () => {
    const d = decideTaskCompletion({ ...base, events: p17, agentAuthoredFiles: shellWritten });
    expect(d).toEqual({
      verdict: "done",
      evidence: { kind: "file-state", files: shellWritten },
      note:
        "ℹ️ Bu turda 4 proje dosyası değişti (tests/conftest.py, tests/helpers.py, app/db.py (+1)) ama hiçbir dosya yazma " +
        "kaydı yok — dosyalar dosya araçlarıyla değil kabuk komutuyla yazılmış görünüyor. İş, dosya durumundan doğrulanarak tamamlandı.",
    });
  });

  it("yalnız MyCL'in kendi dosyaları değişmiş → süzgeçten boş çıkar, R4 aynen: kuyruğa döner", () => {
    const own = filterAgentAuthored([
      ".mycl/audit.log",
      "devs/2026-12-10/spec.md",
      "docs/kullanim-kilavuzu.md",
      "docs/guide-shots/tr/anasayfa.png",
      "public/docs/help-pages.json",
      "README.md",
      "CHANGELOG.md",
    ]);
    expect(own).toEqual([]);
    const d = decideTaskCompletion({ ...base, events: p17, agentAuthoredFiles: own });
    expect(d.verdict).toBe("requeue");
    if (d.verdict === "requeue") expect(d.reason).toBe("bu iterasyonda hiçbir dosya değişmedi ve 'değişiklik gerekmedi' kanıtı da yok");
  });

  it("deneme 227: dosya kanıtı 'değişiklik gerekmedi' kanıtından ÖNCE gelir (altı dosya değiştiren iş yanlış türle bitmez)", () => {
    const six = ["src/a.js", "src/b.js", "src/c.js", "tests/unit/a.test.js", "tests/unit/b.test.js", "tests/unit/c.test.js"];
    const d = decideTaskCompletion({ ...base, events: [ev("realapp-verify-pass"), ev("phase-17-complete")], agentAuthoredFiles: six });
    expect(d.verdict === "done" && d.evidence.kind).toBe("file-state");
    // dosya kanıtı yoksa bugünkü gibi "değişiklik gerekmedi"
    const n = decideTaskCompletion({ ...base, events: [ev("realapp-verify-pass")], agentAuthoredFiles: [] });
    expect(n.verdict === "done" && n.evidence.kind).toBe("no-change-needed");
  });

  it("kural 14: yazma olayı olan işte ölçüm istenmez ve karar dosya listesinden bağımsız, birebir aynı", () => {
    const events = [ev("tdd-prod-write", "/p/app/db.py"), ev("phase-17-complete")];
    expect(needsFileStateEvidence({ ...base, events })).toBe(false);
    const a = decideTaskCompletion({ ...base, events });
    const b = decideTaskCompletion({ ...base, events, agentAuthoredFiles: shellWritten });
    expect(a).toEqual({ verdict: "done", evidence: { kind: "code-write", events: ["tdd-prod-write"] } });
    expect(b).toEqual(a);
    // paralel kümenin birleştirme olayı da yazma kanıtı (bugünkü gibi)
    expect(needsFileStateEvidence({ ...base, events: [ev("parallel-module-integrated", "src/m.ts")] })).toBe(false);
  });

  it("kural 14: R0 (boş proje) ve R1 (pencere bilinmiyor) önce gelir; ölçüm istenmez, dosya listesi kararı değiştirmez", () => {
    expect(needsFileStateEvidence({ ...base, deliverableExists: false, events: p17 })).toBe(false);
    expect(needsFileStateEvidence({ ...base, auditReadable: false, events: p17 })).toBe(false);
    expect(needsFileStateEvidence({ ...base, iterationWindowKnown: false, events: p17 })).toBe(false);
    expect(decideTaskCompletion({ ...base, deliverableExists: false, events: p17, agentAuthoredFiles: shellWritten }).verdict).toBe("requeue");
    const r1 = decideTaskCompletion({ ...base, iterationWindowKnown: false, events: p17, agentAuthoredFiles: shellWritten });
    expect(r1.verdict === "done" && r1.evidence.kind).toBe("window-unknown");
    // yalnız MyCL'in akış sonu olayları varken ölçüm istenir
    expect(needsFileStateEvidence({ ...base, events: p17 })).toBe(true);
  });

  it("taban yoksa (dosya listesi verilmez) bugünkü yol: R4 kuyruğa döndürür", () => {
    expect(decideTaskCompletion({ ...base, events: p17 }).verdict).toBe("requeue");
  });
});

describe("fileStateEvidenceFiles — MyCL'in tek seferlik yazımları kanıt değil (prompt 221)", () => {
  it("kaynak kapsamı: ajanın kaynak ve test dosyası kalır; kurulum, ayar, bildirim, kilit, şablon ve E2E klasörü elenir", () => {
    expect(
      fileStateEvidenceFiles([
        "app/db.py",
        "src/App.tsx",
        "tests/test_db.py",
        "playwright.config.ts",
        "vite.config.ts",
        "eslint.config.js",
        ".ts-prunerc.json",
        "mycl-e2e/smoke.e2e.ts",
        "mycl-e2e/auth.setup.ts",
        "package.json",
        "package-lock.json",
        ".gitignore",
        "index.html",
        "src/styles.css",
        "playwright-report/trace/viewer.js",
        "test-results/run/x.js",
        "devs/2026-12-10/notes.ts",
        "README.md",
      ]),
    ).toEqual(["app/db.py", "src/App.tsx", "tests/test_db.py"]);
  });
  it("iç içe yapılandırma (kök dışı) ve iç içe mycl-e2e adı olmayan klasör ajanın işi sayılır", () => {
    expect(fileStateEvidenceFiles(["src/app/app.config.ts", "web/mycl-e2e-notes.ts"])).toEqual(["src/app/app.config.ts", "web/mycl-e2e-notes.ts"]);
  });
});
