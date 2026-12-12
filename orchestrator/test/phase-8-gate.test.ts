// phase-8-gate — Faz 8 kapısının son kararı (decideTddGate), ölçüt adı kesmesi (testResultAuditDetail) ve
// "kırmızı önce" kararı + izi (evaluateReproFirst).
//
// CANLI KANIT (ekransız deneme koşusu 18, 2026-11-27; arayüzsüz Node.js CLI, 6 kabul ölçütü): ajan bütün ölçütleri
// tek satırda bildirdi (`tdd-green | green: AC1,…,AC6`), MyCL'in kendi son koşusu yeşildi (`final suite … pass`);
// kapı `greens=2 < minGreens=3` diye "AC coverage yetersiz: 2/3 green" ile düştü. Düzeltme kipindeki ikinci denemede
// "kırmızı önce" kuralının neden uygulandığı (hangi dosyalar değişti, liste okundu mu) hiçbir kayıtta yoktu.
//
// Gerçek git/dosya sistemi kullanılmaz: değişen dosya listesi ve denetim yazımı taklit edilir.

import { RULE_SUPPRESSION_BAN } from "../src/agent-language.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { changedVsSnapshotMock, getChangedFilesMock, appendAuditMock, logInfoMock } = vi.hoisted(() => ({
  changedVsSnapshotMock: vi.fn(),
  getChangedFilesMock: vi.fn(),
  appendAuditMock: vi.fn(async () => {}),
  logInfoMock: vi.fn(),
}));

vi.mock("../src/fix-snapshot.js", async (orig) => ({
  ...(await orig<typeof import("../src/fix-snapshot.js")>()),
  changedFilesVsSnapshot: changedVsSnapshotMock,
}));
vi.mock("../src/git.js", async (orig) => ({
  ...(await orig<typeof import("../src/git.js")>()),
  getChangedFiles: getChangedFilesMock,
}));
vi.mock("../src/audit.js", async (orig) => ({
  ...(await orig<typeof import("../src/audit.js")>()),
  appendAudit: appendAuditMock,
}));
vi.mock("../src/logger.js", () => ({
  log: { info: logInfoMock, warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { readFileSync } from "node:fs";
import { templatePath } from "../src/phase-registry.js";
import { substitute } from "../src/template-engine.js";
import { realAppRuntimeNote } from "../src/runtime-error-watcher.js";
import { realAppStepEligible } from "../src/mechanical-skip-signal.js";
import { loadProfile, resolveCommand } from "../src/profile-loader.js";
import {
  acCoverage,
  adversarialScratchStep,
  adversarialSuiteVerdict,
  selectAdversarialScratch,
  baselineFixedProof,
  baselineFixedTests,
  hasReproRedThenGreen,
  observedTestRed,
  reproEventsForPass,
  apiTargetsFromText,
  appCheckFailDetail,
  appProbeStep,
  devOutputChatBlock,
  devOutputTail,
  DEV_OUTPUT_MAX_CHARS,
  appRestartStep,
  apiStartFailureText,
  lastAppCheckFailed,
  appWholeFailureText,
  decideAppWholeResponse,
  templateDevCommand,
  NO_WALL_CLOCK_TEST_RULE,
  decideTddGate,
  evaluateReproFirst,
  testResultAuditDetail,
  type TddGateInput,
} from "../src/phase-8.js";

const ALTI = ["AC1", "AC2", "AC3", "AC4", "AC5", "AC6"];
const SAYIM_ILETISI = /yeşil sonuç bildirimi yetersiz/;
const REPRO_ILETISI = "repro-first ihlali: bug'ı yeniden üreten failing test (kırmızı→yeşil) yok";

/** Koşu 18'in ilk denemesi: iki yeşil olay — ajanın tek satırı ve MyCL'in son koşusu. */
function kosu18(over: Partial<TddGateInput> = {}, ajanSatiri = "green: AC1,AC2,AC3,AC4,AC5,AC6"): TddGateInput {
  const details = [ajanSatiri, "final suite (MyCL anchor, ajanın son test komutu): pass"];
  return {
    isFixMode: false,
    acIds: ALTI,
    acCov: acCoverage(ALTI, details),
    greens: 2,
    minGreens: 3,
    reds: 0,
    lastEvent: "tdd-green",
    finalSuiteRun: true,
    techDebtCount: 0,
    techDebtPaths: [],
    techDebtFindings: [],
    reproOk: true,
    ...over,
  };
}

describe("decideTddGate — yeşil ölçüsü", () => {
  it("düzeltme kipi dışı, 6 ölçüt, TAM iki yeşil olay (biri altı adı taşıyor), eşik 3 → geçer, puan 100", () => {
    const d = decideTddGate(kosu18());
    expect(d.pass).toBe(true);
    expect(d.measure).toBe("ac-kapsama");
    expect(d.score).toBe(100);
    expect(d.measureText).toBe("ölçü=ac-kapsama 6/6 kaynak=beyan");
    expect(d.reasons).toEqual([]);
  });

  it("aynı durum, bir ölçüt adı eksik → düşer; sayım iletisi YOK, testsiz kabul kriterleri VAR; eskalasyon yok, suite yeşil", () => {
    const d = decideTddGate(kosu18({}, "green: AC1,AC2,AC3,AC4,AC5"));
    expect(d.pass).toBe(false);
    expect(d.reasons.some((r) => SAYIM_ILETISI.test(r))).toBe(false);
    expect(d.reasons.some((r) => r.startsWith("testsiz kabul kriterleri (AC→test): AC6"))).toBe(true);
    // Controller: lastFailEscalatable = codeQualityFail && !regressionRepeated; lastFailSuiteGreen = suiteGreen.
    expect(d.codeQualityFail).toBe(false);
    expect(d.suiteGreen).toBe(true);
  });

  it("ölçüt adı yok, iki yeşil olay, eşik 3 → düşer; ileti yeni sayım metnini taşıyor (eski 'AC coverage' değil)", () => {
    const d = decideTddGate(kosu18({}, "green: bütün testler geçti"));
    expect(d.pass).toBe(false);
    expect(d.measure).toBe("yeşil-sayısı");
    expect(d.reasons).toContain("yeşil sonuç bildirimi yetersiz: 2/3");
    expect(d.reasons.join(";")).not.toMatch(/AC coverage/);
    expect(d.codeQualityFail).toBe(true); // eskisi gibi: yetersiz yeşil kod hatası sayılır
    expect(d.suiteGreen).toBe(false);
  });

  it("düzeltme kipi, bütün ölçüt adları var, yeşil olay eşiğin altında → yine sayımdan düşer", () => {
    const d = decideTddGate(kosu18({ isFixMode: true }));
    expect(d.pass).toBe(false);
    expect(d.measure).toBe("yeşil-sayısı");
    expect(d.reasons).toContain("yeşil sonuç bildirimi yetersiz: 2/3");
  });

  it("ölçüt listesi boş (spec okunamadı) → sayım eşiği aynen", () => {
    const d = decideTddGate(kosu18({ acIds: [], acCov: acCoverage([], ["green: AC1"]) }));
    expect(d.measure).toBe("yeşil-sayısı");
    expect(d.pass).toBe(false);
  });

  // Kural 14 (c): öteki koşullar ölçüt kapsaması tamken de kapıyı düşürür.
  it("REGRESYON: son tam koşu kırmızı / teknik borç / son olay yeşil değil → kapsama tam olsa da düşer", () => {
    const kirmizi = decideTddGate(kosu18({ lastEvent: "tdd-red", reds: 1 }));
    expect(kirmizi.pass).toBe(false);
    expect(kirmizi.reasons).toContain("final tam-suite KIRMIZI — MyCL'in kendi son test koşusu geçmedi");
    // Prompt 106 (koşu 79): Python projesinde "(npm test)" yazıyordu — kapı iletisi stack'ten bağımsız.
    expect(kirmizi.reasons.join(" ")).not.toContain("npm test");
    expect(kirmizi.codeQualityFail).toBe(true);
    const borc = decideTddGate(
      kosu18({
        techDebtCount: 1,
        techDebtPaths: ["src/a.js"],
        techDebtFindings: [1, 2, 3, 4].map((line) => ({ path: "src/a.js", line, category: "todo_comment", excerpt: `// TODO ${line}` })),
      }),
    );
    expect(borc.pass).toBe(false);
    // 2026-11-28: ileti her bulgu için yol, satır, kural ve satır metnini veriyor (en çok üç, gerisi sayıyla).
    expect(borc.reasons).toContain(
      "1 dosyada tech debt: src/a.js:1 [todo_comment] `// TODO 1`; src/a.js:2 [todo_comment] `// TODO 2`; src/a.js:3 [todo_comment] `// TODO 3` (+1 bulgu daha)",
    );
    const kosmadi = decideTddGate(kosu18({ lastEvent: "tdd-unverified", finalSuiteRun: false }));
    expect(kosmadi.pass).toBe(false);
    expect(kosmadi.reasons).toContain("final tam-suite doğrulaması yapılamadı (yeşil sonuç yok)");
  });

  it("REGRESYON: ölçüt adı taşımayan akışta eşik ve puan eskisi gibi (greens/minGreens)", () => {
    const d = decideTddGate(kosu18({ greens: 3 }, "green: bütün testler geçti"));
    expect(d.pass).toBe(true);
    expect(d.score).toBe(100);
    expect(d.measureText).toBe("ölçü=yeşil-sayısı 3/3");
  });
});

describe("testResultAuditDetail — ölçüt adları kesilmez", () => {
  it("25 ölçüt tek satırda bildirildi → 25'i de kapsanmış sayılır", () => {
    const ids = Array.from({ length: 25 }, (_, k) => `AC${k + 1}`);
    const satir = `${ids.join(",")} — bütünsel test takımı geçti`;
    expect(satir.length).toBeGreaterThan(100); // eski kesme (100 karakter) sondaki adları kaybederdi
    const cov = acCoverage(ids, [testResultAuditDetail(satir)]);
    expect(cov.uncovered).toEqual([]);
    expect(cov.covered).toHaveLength(25);
  });

  it("kesme sözcük ortasına düşerse yarım ad başka ölçütü kapsanmış göstermez (`… AC12` → `AC1` değil)", () => {
    const satir = `${"x".repeat(96)} AC12`;
    const cov = acCoverage(["AC1", "AC12"], [testResultAuditDetail(satir)]);
    expect(cov.covered).toEqual(["AC12"]);
    expect(cov.uncovered).toEqual(["AC1"]);
  });

  it("REGRESYON: 100 karakteri aşmayan bildirim birebir aynı yazılır", () => {
    expect(testResultAuditDetail("AC1,AC2 testleri geçti")).toBe("AC1,AC2 testleri geçti");
  });
});

describe("evaluateReproFirst — düzeltme kipi, kopya yedek yolu", () => {
  beforeEach(() => {
    changedVsSnapshotMock.mockReset();
    getChangedFilesMock.mockReset();
    appendAuditMock.mockClear();
    logInfoMock.mockClear();
  });
  const girdi = {
    projectRoot: "/tmp/mycl-repro-testi",
    isFixMode: true,
    pendingBackendFix: true,
    checkpointRef: null,
    fixSnapshot: { method: "copy" as const, dir: "/tmp/mycl-repro-yedek" },
    events: [{ event: "tdd-green" }, { event: "tdd-green" }],
  };
  /** `gate repro` iz satırının alanları. */
  function reproIzi(): Record<string, unknown> {
    const call = logInfoMock.mock.calls.find((c) => c[1] === "gate repro");
    expect(call, "gate repro iz satırı yazılmadı").toBeDefined();
    return call![2] as Record<string, unknown>;
  }

  it("pending_backend_fix dolu, yalnız test dosyası değişmiş → muaf, repro-exempt denetimi, izde liste ve kategori", async () => {
    changedVsSnapshotMock.mockResolvedValue(["tests/cli.test.js"]);
    const r = await evaluateReproFirst(girdi);
    expect(r.reproRequired).toBe(false);
    expect(r.reproOk).toBe(true);
    expect(appendAuditMock).toHaveBeenCalledWith(
      "/tmp/mycl-repro-testi",
      expect.objectContaining({ event: "repro-exempt", detail: expect.stringContaining("kategori=runtime-prod-değişikliği-yok") }),
    );
    const iz = reproIzi();
    expect(iz.fix_mode).toBe(true);
    expect(iz.repro_required).toBe(false);
    expect(iz.exempt_category).toBe("runtime-prod-değişikliği-yok");
    expect(iz.list_state).toBe("liste-güvenilir");
    expect(iz.changed).toEqual(["tests/cli.test.js"]);
    expect(iz.runtime_prod_count).toBe(0);
  });

  it("liste null (kopya karşılaştırması okunamadı) → kırmızı önce zorunlu kalır; iz bunu söyler; kapı iletisi aynı", async () => {
    changedVsSnapshotMock.mockResolvedValue(null);
    const r = await evaluateReproFirst(girdi);
    expect(r.reproRequired).toBe(true);
    expect(r.reproOk).toBe(false); // yeşiller var ama önce kırmızı yok
    expect(appendAuditMock).not.toHaveBeenCalled();
    const iz = reproIzi();
    expect(iz.list_state).toBe("kopya-okunamadı");
    expect(iz.changed_count).toBeNull();
    // lastFailReason = `gate fail: ${reasons.join("; ")}` — "kırmızı önce" metni eskisiyle birebir aynı.
    const d = decideTddGate(kosu18({ isFixMode: true, greens: 4, reproOk: r.reproOk }));
    expect(`gate fail: ${d.reasons.join("; ")}`).toBe(`gate fail: ${REPRO_ILETISI}`);
  });

  it("REGRESYON: düzeltme kipi dışında hiçbir liste okunmaz, kırmızı önce istenmez", async () => {
    const r = await evaluateReproFirst({ ...girdi, isFixMode: false });
    expect(r.reproRequired).toBe(false);
    expect(changedVsSnapshotMock).not.toHaveBeenCalled();
    expect(reproIzi().list_state).toBe("kipte-değil");
  });

  // Prompt 75 (koşu 61): lint düşüşünün düzeltmesinde "önce kırmızı" istendi, ajanlar anlamsız testler yazdı.
  it("kapı düzeltmesi (Faz 10 düşüşü): üretim dosyası değişse ya da liste okunamasa da muaf; denetimde kategori ve düşen faz", async () => {
    changedVsSnapshotMock.mockResolvedValue(null);
    const r = await evaluateReproFirst({ ...girdi, gateFixFailedPhase: 10 });
    expect(r.reproRequired).toBe(false);
    expect(r.reproOk).toBe(true);
    expect(r.exemptCategory).toBe("kapı-düzeltmesi");
    expect(appendAuditMock).toHaveBeenCalledWith(
      "/tmp/mycl-repro-testi",
      expect.objectContaining({ event: "repro-exempt", detail: expect.stringContaining("kategori=kapı-düzeltmesi düşen_faz=10") }),
    );
    expect(reproIzi().repro_source).toBe("not-required");
  });

  it("REGRESYON: kapı düzeltmesi değilse (null) üretim dosyası değişince kırmızı önce zorunlu kalır", async () => {
    changedVsSnapshotMock.mockResolvedValue(["src/server.js"]);
    const r = await evaluateReproFirst({ ...girdi, gateFixFailedPhase: null });
    expect(r.reproRequired).toBe(true);
    expect(r.reproOk).toBe(false);
  });

  it("izde değişen dosya listesi 20 yolla sınırlı, fazlası sayıyla", async () => {
    changedVsSnapshotMock.mockResolvedValue(Array.from({ length: 23 }, (_, k) => `tests/t${k}.test.js`));
    await evaluateReproFirst(girdi);
    const iz = reproIzi();
    expect(iz.changed_count).toBe(23);
    expect(iz.changed).toHaveLength(21);
    expect((iz.changed as string[])[20]).toBe("… +3 dosya daha");
  });
});

// Koşu 50 (aliskanlik-sunucu-50): uygulama yalnız Faz 5'te başlatıldı; arka uç yazıldıktan sonra yeniden başlatılmadı,
// arayüzün /api çağrıları vekil hatasıyla düştü, hiçbir kapı ölçmedi (prompt 50).
describe("appRestartStep — Faz 8 bitince uygulama", () => {
  it("arayüz var + MyCL süreci ayakta → yeniden başlat ve ölç", () => {
    expect(appRestartStep({ uiBuiltByPipeline: true, appProcessAlive: true })).toBe("restart-and-measure");
  });
  it("süreç yok → dokunma", () => {
    expect(appRestartStep({ uiBuiltByPipeline: true, appProcessAlive: false })).toBe("leave");
  });
  it("süreç yok ama son ölçüm düştü (kendi yeniden başlatması öldürmüş olabilir) → yeniden başlat ve ölç", () => {
    expect(appRestartStep({ uiBuiltByPipeline: true, appProcessAlive: false, lastAppCheckFailed: true })).toBe(
      "restart-and-measure",
    );
  });
  it("arayüz yok → ölçüm yok (süreç ayakta olsa da)", () => {
    expect(appRestartStep({ uiBuiltByPipeline: false, appProcessAlive: true })).toBe("no-ui");
    expect(appRestartStep({ uiBuiltByPipeline: false, appProcessAlive: false })).toBe("no-ui");
  });
  // Prompt 99 (koşu 76): arayüzsüz HTTP projesinde sunucu Faz 8'e kadar hiç başlatılmaz; açılmadığı ancak Faz 12'de görüldü.
  it("API (uygun) + süreç yok → başlat ve ölç; süreç ayaktaysa da", () => {
    const eligible = realAppStepEligible({ uiBuiltByPipeline: false, origin: "mycl", projectType: "api" });
    expect(appRestartStep({ uiBuiltByPipeline: false, appEligible: eligible, appProcessAlive: false })).toBe("restart-and-measure");
    expect(appRestartStep({ uiBuiltByPipeline: false, appEligible: eligible, appProcessAlive: true })).toBe("restart-and-measure");
  });
  it("arayüzlü + süreç yok → dokunma (bugünkü kural, uygunluk değiştirmez)", () => {
    expect(appRestartStep({ uiBuiltByPipeline: true, appEligible: true, appProcessAlive: false })).toBe("leave");
  });
  it("komut satırı / kitaplık / yabancı API → ölçüm yok", () => {
    for (const p of [
      { projectType: "cli" },
      { projectType: "library" },
      { origin: "foreign", projectType: "api" },
    ]) {
      const appEligible = realAppStepEligible({ uiBuiltByPipeline: false, ...p });
      expect(appRestartStep({ uiBuiltByPipeline: false, appEligible, appProcessAlive: false })).toBe("no-ui");
    }
  });
});

describe("apiStartFailureText — arayüzsüz HTTP projesinde sunucu açılmadı (prompt 99)", () => {
  it("Python: Procfile sözleşmesi, $PORT ve profilin kurulum komutu", async () => {
    const profile = await loadProfile("python-pip");
    const text = apiStartFailureText({
      lines: ["app did not start: spawned process exited before ready"],
      startContract: templateDevCommand("python-pip", resolveCommand(profile, "dev")),
      installCommand: resolveCommand(profile, "install"),
    });
    expect(text).toContain("- app did not start: spawned process exited before ready");
    expect(text).toContain("MyCL could not start the server. Make it start with: the `web:` line of a `Procfile`");
    expect(text).toContain("listening on `$PORT`.");
    expect(text).toContain(`MyCL installs dependencies with \`${resolveCommand(profile, "install")}\``);
    expect(text).toContain("declare every runtime dependency where that command reads it.");
    expect(text).not.toContain("UI's API target");
  });
  it("kurulum komutu tanımsız profil → bildirim dosyasına yönlendirir", () => {
    const text = apiStartFailureText({ lines: [], startContract: "x", installCommand: null });
    expect(text).toContain("The stack profile defines no install command");
  });
  it("Node başlatma sözleşmesi bugünkü metin (profilin geliştirme komutu)", () => {
    expect(templateDevCommand("node-npm", "npm run dev")).toBe("`npm run dev`");
  });
});

describe("decideAppWholeResponse — uygulama bütün hâlinde yanıt veriyor mu", () => {
  const PAGE = "http://localhost:5173/";
  const doc = { url: PAGE, resourceType: "document", status: 200 };
  it("aynı kaynağa veri isteği 500 → düşer", () => {
    const d = decideAppWholeResponse({
      pageUrl: PAGE,
      requests: [doc, { url: "http://localhost:5173/api/habits", resourceType: "fetch", status: 500 }],
      runtimeLines: [],
    });
    expect(d.pass).toBe(false);
    expect(d.lines).toEqual(["data request /api/habits returned 500"]);
  });
  it("aynı kaynağa veri isteği 404 → düşer", () => {
    const d = decideAppWholeResponse({
      pageUrl: PAGE,
      requests: [{ url: "http://localhost:5173/api/x?y=1", resourceType: "xhr", status: 404 }],
      runtimeLines: [],
    });
    expect(d.pass).toBe(false);
    expect(d.lines[0]).toBe("data request /api/x?y=1 returned 404");
  });
  it("bağlantı kurulamayan aynı kaynak veri isteği → düşer", () => {
    const d = decideAppWholeResponse({
      pageUrl: PAGE,
      requests: [{ url: "http://localhost:5173/api/h", resourceType: "fetch", failure: "net::ERR_CONNECTION_REFUSED" }],
      runtimeLines: [],
    });
    expect(d.pass).toBe(false);
    expect(d.lines[0]).toContain("could not connect (net::ERR_CONNECTION_REFUSED)");
  });
  it("başka kaynağa giden istek sayılmaz; veri olmayan 404 (görsel) sayılmaz", () => {
    const d = decideAppWholeResponse({
      pageUrl: PAGE,
      requests: [
        { url: "https://api.example.com/v1", resourceType: "fetch", status: 500 },
        { url: "http://localhost:5173/favicon.ico", resourceType: "image", status: 404 },
        { url: "http://localhost:5173/api/ok", resourceType: "fetch", status: 200 },
        { url: "http://localhost:5173/api/auth", resourceType: "fetch", status: 401 },
      ],
      runtimeLines: [],
    });
    expect(d).toEqual({ pass: true, lines: [] });
  });
  it("hiç istek yok → geçer", () => {
    expect(decideAppWholeResponse({ pageUrl: PAGE, requests: [], runtimeLines: [] }).pass).toBe(true);
  });
  it("izleyici vekil hatası kaydetti → düşer (istekler temiz olsa da)", () => {
    const d = decideAppWholeResponse({
      pageUrl: PAGE,
      requests: [doc],
      runtimeLines: [
        { category: "vite", line: "[vite] http proxy error: /api/habits" },
        { category: "infra", line: "Error: connect ECONNREFUSED 127.0.0.1:4000" },
        { category: "exception", line: "TypeError: x is undefined" },
      ],
    });
    expect(d.pass).toBe(false);
    expect(d.lines).toEqual([
      "dev server output: [vite] http proxy error: /api/habits",
      "dev server output: Error: connect ECONNREFUSED 127.0.0.1:4000",
    ]);
  });
});

describe("apiTargetsFromText + appWholeFailureText — düşüş nedeni", () => {
  it("bağlantı adresi izleyici satırından, vekil hedefi ayar dosyasından", () => {
    const t = apiTargetsFromText(
      [{ name: "vite.config.js", text: 'server: { proxy: { "/api": "http://localhost:4000" } }' }],
      [{ line: "Error: connect ECONNREFUSED 127.0.0.1:4000" }],
    );
    expect(t).toEqual(["127.0.0.1:4000", "http://localhost:4000 (vite.config.js)"]);
  });
  it("neden metni satırları, geliştirme komutunu ve API hedefini içerir", () => {
    const text = appWholeFailureText({
      lines: ["data request /api/habits returned 500"],
      devCommand: "npm run dev",
      apiTargets: ["http://localhost:4000 (vite.config.js)"],
    });
    expect(text).toContain("- data request /api/habits returned 500");
    expect(text).toContain("dev command MyCL runs to open the app: npm run dev");
    expect(text).toContain("UI's API target (proxy / base address): http://localhost:4000 (vite.config.js)");
  });
});

describe("Faz 8 şablonu — uygulama bütün hâlinde çalışır maddesi", () => {
  it("geliştirme komutu yer tutucusu profilden dolduruluyor, artık yer tutucu kalmıyor", () => {
    const out = substitute(readFileSync(templatePath("phase-08-tdd.md"), "utf-8"), {
      PROJECT_ROOT: "/p",
      SPEC_PATH: "devs/spec.md",
      DEV_COMMAND: templateDevCommand("node-npm", "npm run dev"),
      // Prompt 231: şablonun yeni yer tutucusu; substitute bilinmeyen değişkende durur.
      NO_WALL_CLOCK_TEST_RULE,
      // Prompt 233: yerel yazarın koşullu talimatı; yerel yazım kapalıyken boş (şablon bugünkü metin).
      LOCAL_WRITER_RULE: "",
      // Prompt 238: susturma yasağı tek kaynaktan.
      RULE_SUPPRESSION_BAN,
    });
    expect(out).toContain("The project's dev command — **`npm run dev`**, the command MyCL runs to open the app");
    expect(out).toContain("projenin geliştirme komutu\n  (`npm run dev`)");
    expect(out).not.toMatch(/\{\{\s*DEV_COMMAND/);
  });
  it("Node'da profilde komut yoksa açık tarif", () => {
    expect(templateDevCommand("node-npm", null)).toBe("the stack's dev command (none is defined in the stack profile)");
  });
  // Prompt 93 (koşu 73): Node dışında başlatma sözleşmesi kökteki Procfile'ın web: satırı; ajan bunu bilmeli.
  it("Node dışı bilinen stack: Procfile web: satırı, PATH ve PORT; yedek profil komutu", () => {
    expect(templateDevCommand("python-pip", ".venv/bin/python -m uvicorn main:app --reload")).toBe(
      "the `web:` line of a `Procfile` at the project root — MyCL runs it from the project root with the dependency folder's " +
        "`bin` on PATH and the port in the `PORT` environment variable, so the server MUST listen on `$PORT` " +
        "(fallback when there is no Procfile: `.venv/bin/python -m uvicorn main:app --reload`)",
    );
  });
  it("stack bilinmiyor (yeni proje): iki sözleşme birlikte", () => {
    expect(templateDevCommand("unknown", null)).toBe(
      "Node: the package.json `dev` script; any other ecosystem: the `web:` line of a `Procfile` at the project root, run " +
        "from the project root with the dependency folder's `bin` on PATH; the server MUST listen on the port in the `PORT` " +
        "environment variable",
    );
  });
});

describe("realAppRuntimeNote — gerçek uygulama doğrulaması düşüş notu", () => {
  it("tekrarsız, en çok 5 satır; satır yoksa boş", () => {
    expect(realAppRuntimeNote([])).toBe("");
    const lines = ["a", "a", "b", "c", "d", "e", "f"].map((line) => ({ line }));
    expect(realAppRuntimeNote(lines)).toBe("a; b; c; d; e (+1 satır daha)");
  });
});

describe("lastAppCheckFailed — bu yinelemede son ölçüm düştü mü", () => {
  const ev = (event: string, ts: number, detail?: string) => ({ phase: 8, event, ts, detail });
  it("son ilgili olay fail → true; sonra pass ya da resolved → false", () => {
    expect(lastAppCheckFailed([ev("phase-8-app-check-fail", 10)], 0)).toBe(true);
    expect(lastAppCheckFailed([ev("phase-8-app-check-fail", 10), ev("phase-8-app-check-pass", 20)], 0)).toBe(false);
    expect(
      lastAppCheckFailed([ev("phase-8-app-check-fail", 10), ev("phase-8-app-check-autofix-result", 20, "resolved")], 0),
    ).toBe(false);
    expect(
      lastAppCheckFailed([ev("phase-8-app-check-fail", 10), ev("phase-8-app-check-autofix-result", 20, "unresolved")], 0),
    ).toBe(true);
  });
  it("yineleme başlangıcından önceki olay sayılmaz; olay yoksa false", () => {
    expect(lastAppCheckFailed([ev("phase-8-app-check-fail", 10)], 50)).toBe(false);
    expect(lastAppCheckFailed([], 0)).toBe(false);
  });
});

describe("decideAppWholeResponse — sayfanın kendi iptal ettiği istek", () => {
  it("net::ERR_ABORTED bağlantı hatası sayılmaz", () => {
    const d = decideAppWholeResponse({
      pageUrl: "http://localhost:5173/",
      requests: [
        { url: "http://localhost:5173/api/h", resourceType: "fetch", failure: "net::ERR_ABORTED" },
        { url: "http://localhost:5173/api/h", resourceType: "fetch", status: 200 },
      ],
      runtimeLines: [],
    });
    expect(d.pass).toBe(true);
  });
});

// Prompt 52: koşu 51'de iki ölçüm de yeniden başlatmadan ~2 sn sonra yapıldı (arka uç henüz dinlemiyor olabilirdi);
// düşüş nedeninde geliştirme sürecinin kendi çıktısı yoktu.
describe("appProbeStep — ölçüm hazır olmayı bekler", () => {
  const LIMIT = 30_000;
  const STEP = 2_500;
  it("ilk yoklama geçti → hemen geçer", () => {
    expect(appProbeStep({ attempts: [{ pass: true }], elapsedMs: 1_000, limitMs: LIMIT, intervalMs: STEP })).toBe("pass");
  });
  it("ilk yoklama düştü, süre var → bekle; ikinci geçti → geçer", () => {
    expect(appProbeStep({ attempts: [{ pass: false }], elapsedMs: 2_000, limitMs: LIMIT, intervalMs: STEP })).toBe("retry");
    expect(
      appProbeStep({ attempts: [{ pass: false }, { pass: true }], elapsedMs: 5_000, limitMs: LIMIT, intervalMs: STEP }),
    ).toBe("pass");
  });
  it("hepsi düştü ve süre doldu → düşer", () => {
    const attempts = Array.from({ length: 10 }, () => ({ pass: false }));
    expect(appProbeStep({ attempts, elapsedMs: 28_000, limitMs: LIMIT, intervalMs: STEP })).toBe("fail");
  });
  it("erken denemedeki vekil satırı geçen son yoklamayı düşürmez (her deneme kendi penceresiyle karar verir)", () => {
    const early = decideAppWholeResponse({
      pageUrl: "http://localhost:5173/",
      requests: [],
      runtimeLines: [{ category: "vite", line: "[vite] http proxy error: /api/recipes" }],
    });
    const late = decideAppWholeResponse({ pageUrl: "http://localhost:5173/", requests: [], runtimeLines: [] });
    expect(early.pass).toBe(false);
    expect(appProbeStep({ attempts: [early, late], elapsedMs: 6_000, limitMs: LIMIT, intervalMs: STEP })).toBe("pass");
  });
});

describe("devOutputTail — düşüş nedenine giren süreç çıktısı", () => {
  it("son 40 satır, boş satır atılır, satır başına kırpma", () => {
    const lines = Array.from({ length: 60 }, (_, i) => `[dev:backend] line ${i}`);
    lines.push("", "   ", "x".repeat(500));
    const out = devOutputTail(lines);
    expect(out).toHaveLength(40);
    expect(out[0]).toBe("[dev:backend] line 21");
    expect(out[39]).toBe(`${"x".repeat(DEV_OUTPUT_MAX_CHARS)}…`);
  });
  it("sır kalıbı taşıyan satır yazılmaz", () => {
    expect(devOutputTail(["ANTHROPIC_API_KEY=sk-ant-abcdefghijklmnop123"])).toEqual(["[line hidden: looks like a secret]"]);
  });
  it("sohbet bloğu ve denetim ayrıntısı süreç çıktısını taşır; çıktı yoksa eklenmez", () => {
    expect(devOutputChatBlock([])).toBe("");
    expect(devOutputChatBlock(["[dev:backend] Error: listen EADDRINUSE :4000"])).toContain(
      "[dev:backend] Error: listen EADDRINUSE :4000",
    );
    expect(appCheckFailDetail(["data request /api/recipes returned 500"], [])).toBe("data request /api/recipes returned 500");
    expect(appCheckFailDetail(["a"], ["b", "c"])).toBe("a || dev output: b ⏎ c");
  });
});

// Prompt 56 (koşu 48-54): "kırmızı önce" kapısı 14 kez düştü — ajanlar testleri koştu ama yalnız `green` işareti yazdı.
// Kırmızıyı MyCL ajanın test komutunun çıktısından kendisi görür; karar `is_error`'a değil çıktıya dayanır.
describe("observedTestRed — ajanın test çıktısında MyCL'in gördüğü kırmızı", () => {
  const none = new Set<string>();
  const failing = "\n FAIL  tests/a.test.ts > x\n × a > x 3ms\n Test Files  1 failed (1)\n";
  it("boruyla biten kırık vitest çıktısı → kırmızı", () => {
    const r = observedTestRed("npx vitest run tests/a.test.ts 2>&1 | tail -40", failing, none);
    expect(r.red).toBe(true);
    expect(r.red && r.detail).toContain("MyCL observed agent test output: 2 failing (first: tests/a.test.ts > x)");
  });
  it("yalnız düzeltme öncesi temeldeki kırıkları taşıyan çıktı → değil", () => {
    expect(observedTestRed("npm test 2>&1 | tail -60", failing, new Set(["tests/a.test.ts > x", "a > x"])).red).toBe(false);
  });
  it("geçen çıktı ve 'command not found' → değil", () => {
    expect(observedTestRed("npx vitest run", " ✓ tests/a.test.ts (3 tests) 12ms\n Test Files  1 passed (1)\n", none).red).toBe(false);
    expect(observedTestRed("npm test", "sh: vitest: command not found\n", none).red).toBe(false);
  });
  it("test komutu olmayan Bash → değil", () => {
    expect(observedTestRed("cat tests/a.test.ts", failing, none).red).toBe(false);
    expect(observedTestRed("npx eslint .", failing, none).red).toBe(false);
  });
});

describe("reproEventsForPass — düzeltme kipinde kanıt yalnız bu geçişten", () => {
  const ev = (event: string, ts: number) => ({ event, ts });
  it("ana geçişte kırmızı, düzeltme geçişinde yalnız yeşil → kapı düşer", () => {
    const events = [ev("tdd-red", 10), ev("tdd-green", 20), ev("tdd-green", 110)];
    expect(hasReproRedThenGreen(reproEventsForPass(events, true, 100))).toBe(false);
  });
  it("düzeltme geçişinde gözlenen kırmızı sonra yeşil → geçer", () => {
    const events = [ev("tdd-green", 20), ev("tdd-red", 105), ev("tdd-green", 120)];
    expect(hasReproRedThenGreen(reproEventsForPass(events, true, 100))).toBe(true);
  });
  it("düzeltme kipi dışında bütün olaylar (eskisi gibi)", () => {
    const events = [ev("tdd-red", 10), ev("tdd-green", 20)];
    expect(reproEventsForPass(events, false, 100)).toEqual(events);
  });
});

// Prompt 60 (koşu 55): düşman testi AC5 ihlalini kırık testlerle gösterdi; düzeltme yalnız üretim kodunu değiştirdi ve MyCL'in
// kendi koşusu geçti (iki kırık test yeşile döndü) — kapı yine "önce kırmızı yok" dedi.
describe("baselineFixedTests — temelde kırık olup yeşile dönenler", () => {
  const base = new Set(["tests/adv.test.js > AC5 a", "tests/adv.test.js > AC5 b"]);
  it("koşu geçti → temeldekilerin hepsi", () => {
    expect(baselineFixedTests(base, 0, "")).toEqual(["tests/adv.test.js > AC5 a", "tests/adv.test.js > AC5 b"]);
  });
  it("kırmızı ve ayrıştırılabilir → temel ∖ şimdi; fark boşsa boş", () => {
    expect(baselineFixedTests(base, 1, " × tests/adv.test.js > AC5 b 3ms\n")).toEqual(["tests/adv.test.js > AC5 a"]);
    expect(baselineFixedTests(base, 1, " × tests/adv.test.js > AC5 a 1ms\n × tests/adv.test.js > AC5 b 3ms\n")).toEqual([]);
  });
  it("ayrıştırılamayan kırmızı ya da temel yok → boş", () => {
    expect(baselineFixedTests(base, 1, "Error: boom\n")).toEqual([]);
    expect(baselineFixedTests(null, 0, "")).toEqual([]);
  });
});

describe("baselineFixedProof — saf karar", () => {
  const ok = {
    isFixMode: true,
    listState: "liste-güvenilir" as const,
    changed: ["src/lib/weeklyTotal.js"],
    newTestFiles: new Set<string>(),
    baselineFixed: ["t1", "t2"],
  };
  it("temelde 2 kırık yeşile döndü, test dosyası değişmedi → kanıt var", () => {
    expect(baselineFixedProof(ok)).toBe(true);
  });
  it("var olan bir test dosyası değişti → yok; yalnız yeni test dosyası eklendi → var", () => {
    expect(baselineFixedProof({ ...ok, changed: [...ok.changed, "tests/adv.test.js"] })).toBe(false);
    expect(
      baselineFixedProof({ ...ok, changed: [...ok.changed, "tests/new.test.js"], newTestFiles: new Set(["tests/new.test.js"]) }),
    ).toBe(true);
  });
  it("test ayarı, manifest ya da tanınmayan uzantılı test değişti → yok (kanıt yalnız üretim kodu düzeltmesiyle)", () => {
    expect(baselineFixedProof({ ...ok, changed: [...ok.changed, "vitest.config.ts"] })).toBe(false);
    expect(baselineFixedProof({ ...ok, changed: [...ok.changed, "package.json"] })).toBe(false);
    expect(baselineFixedProof({ ...ok, changed: [...ok.changed, "src/a.test.mjs"] })).toBe(false);
  });
  it("yeşile dönen yok, düzeltme kipi değil ya da liste güvenilmez → yok", () => {
    expect(baselineFixedProof({ ...ok, baselineFixed: [] })).toBe(false);
    expect(baselineFixedProof({ ...ok, isFixMode: false })).toBe(false);
    expect(baselineFixedProof({ ...ok, listState: "kopya-okunamadı", changed: null })).toBe(false);
  });
});

describe("evaluateReproFirst — temelde kırık testin yeşile dönmesi kanıtı (kopya yedek yolu)", () => {
  let snapDir = "";
  beforeEach(async () => {
    changedVsSnapshotMock.mockReset();
    logInfoMock.mockClear();
    const { mkdtemp, mkdir, writeFile } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    snapDir = await mkdtemp(join(tmpdir(), "mycl-p60-snap-"));
    await mkdir(join(snapDir, "tests"), { recursive: true });
    await writeFile(join(snapDir, "tests", "adv.test.js"), "// düşman testi (geçişten önce vardı)\n");
  });
  afterEach(async () => {
    const { rm } = await import("node:fs/promises");
    await rm(snapDir, { recursive: true, force: true });
  });
  const girdi = () => ({
    projectRoot: "/tmp/mycl-p60-proje",
    isFixMode: true,
    pendingBackendFix: true,
    checkpointRef: null,
    fixSnapshot: { method: "copy" as const, dir: snapDir },
    events: [{ event: "tdd-green" }],
    baselineFixed: ["tests/adv.test.js > AC5 a", "tests/adv.test.js > AC5 b"],
  });
  const iz = (): Record<string, unknown> =>
    logInfoMock.mock.calls.find((c) => c[1] === "gate repro")![2] as Record<string, unknown>;

  it("yalnız üretim kodu değişti → geçer, kaynak baseline-fixed, sayı izde", async () => {
    changedVsSnapshotMock.mockResolvedValue(["src/lib/weeklyTotal.js"]);
    const r = await evaluateReproFirst(girdi());
    expect(r.reproOk).toBe(true);
    expect(r.reproSource).toBe("baseline-fixed");
    expect(iz().repro_source).toBe("baseline-fixed");
    expect(iz().baseline_fixed_count).toBe(2);
  });
  it("geçişten önce var olan test dosyası değişti → kanıt yok", async () => {
    changedVsSnapshotMock.mockResolvedValue(["src/lib/weeklyTotal.js", "tests/adv.test.js"]);
    const r = await evaluateReproFirst(girdi());
    expect(r.reproOk).toBe(false);
    expect(r.reproSource).toBe("none");
  });
  it("yalnız yeni test dosyası eklendi → kanıt var", async () => {
    changedVsSnapshotMock.mockResolvedValue(["src/lib/weeklyTotal.js", "tests/new.test.js"]);
    expect((await evaluateReproFirst(girdi())).reproOk).toBe(true);
  });
  it("yeşile dönen test yok → bugünkü gibi düşer", async () => {
    changedVsSnapshotMock.mockResolvedValue(["src/lib/weeklyTotal.js"]);
    const r = await evaluateReproFirst({ ...girdi(), baselineFixed: [] });
    expect(r.reproOk).toBe(false);
    expect(r.reproSource).toBe("none");
  });
  it("gözlenen kırmızı→yeşil varsa kaynak observed-red (bugünkü yol)", async () => {
    changedVsSnapshotMock.mockResolvedValue(["src/lib/weeklyTotal.js"]);
    const r = await evaluateReproFirst({ ...girdi(), events: [{ event: "tdd-red" }, { event: "tdd-green" }] });
    expect(r.reproSource).toBe("observed-red");
  });
});

// Prompt 68 (koşu 58): düşman testi "ihlal yok" dedi ama yazdığı dört test kırmızıydı; MyCL takımı ondan sonra koşmuyordu.
describe("adversarialSuiteVerdict — beyan × MyCL'in takım koşusu", () => {
  const fails = ["tests/adv.test.js > AC1 adversarial: preserves leading whitespace", "tests/adv.test.js > AC2 b"];
  it("ihlal yok × yeşil → bugünkü gibi; ihlal var × yeşil → bugünkü gibi", () => {
    expect(adversarialSuiteVerdict({ claimedBroke: false, suiteCode: 0, failures: [] }).kind).toBe("green");
    expect(adversarialSuiteVerdict({ claimedBroke: true, suiteCode: 0, failures: [] }).kind).toBe("green");
  });
  it("ihlal yok × kırmızı (ayrıştırılabilir) → çelişki; ileti ve ayrıntı kırık testleri ve beyanı taşır", () => {
    const v = adversarialSuiteVerdict({ claimedBroke: false, suiteCode: 1, failures: fails });
    expect(v.kind).toBe("contradiction");
    if (v.kind !== "contradiction") return;
    expect(v.parsed).toBe(true);
    expect(v.detail).toContain("MyCL observed after adversarial tester: suite red, 2 failing");
    expect(v.detail).toContain("agent claimed broke=false");
    expect(v.message).toContain('Düşman testi "ihlal yok" dedi ama yazdığı testlerden 2 tanesi kırmızı');
    expect(v.message).toContain("Faz 9 ele alacak.");
  });
  it("ihlal yok × kırmızı (ayrıştırılamaz) → yine çelişki, 'ayrıştırılamadı'", () => {
    const v = adversarialSuiteVerdict({ claimedBroke: false, suiteCode: 1, failures: [] });
    expect(v.kind).toBe("contradiction");
    if (v.kind !== "contradiction") return;
    expect(v.parsed).toBe(false);
    expect(v.detail).toContain("could not be parsed");
    expect(v.message).toContain("kırık testler ayrıştırılamadı");
  });
  it("ihlal var × kırmızı (ayrıştırılabilir ya da değil) → ajan zaten bildirdi, tekrar yok", () => {
    expect(adversarialSuiteVerdict({ claimedBroke: true, suiteCode: 1, failures: fails }).kind).toBe("already-reported");
    expect(adversarialSuiteVerdict({ claimedBroke: true, suiteCode: 1, failures: [] }).kind).toBe("already-reported");
  });
});

// Prompt 74 (koşu 61): düşman testi ajanı proje köküne `mock-http-test.mjs` bıraktı, `rm` yasak olduğu için silemedi.
describe("selectAdversarialScratch — yalnız ajandan önce olmayan ve ajanın silmeye çalıştığı dosya", () => {
  const before = ["package.json", "src/app.ts", "tests/app.test.ts"];
  it("kökte yeni ve silinmeye çalışılmış .mjs kaldırılır; yeni düşman testi kalır", () => {
    const after = [...before, "mock-http-test.mjs", "tests/x.adversarial.test.ts"];
    expect(selectAdversarialScratch(before, after, ["mock-http-test.mjs"])).toEqual(["mock-http-test.mjs"]);
  });
  it("var olan (değişmiş olsa da) dosya silinmeye çalışılsa da kalır", () => {
    expect(selectAdversarialScratch(before, before, ["src/app.ts"])).toEqual([]);
  });
  it("silinmeye çalışılmayan yeni dosya kalır (stack'e göre test düzeni: Tests/, X.Tests/, _test.ts, conftest.py)", () => {
    const after = [...before, "Tests/AppTests/EdgeTests.swift", "App.Tests/EdgeTests.cs", "main_test.ts", "conftest.py"];
    expect(selectAdversarialScratch(before, after, [])).toEqual([]);
  });
  it("dışlama kümesindekiler sayılmaz", () => {
    expect(selectAdversarialScratch(before, [...before, "node_modules/x.js"], ["node_modules/x.js"])).toEqual([]);
  });
});

describe("adversarialScratchStep — güvenli değilse kaldırma yok", () => {
  const before = ["src/app.ts"];
  it("yeni ve silinmeye çalışılmış karalama → kaldır; deneme yoksa bir şey yok", () => {
    expect(adversarialScratchStep(before, [...before, "scratch.mjs"], ["scratch.mjs"])).toEqual({ kind: "remove", files: ["scratch.mjs"] });
    expect(adversarialScratchStep(before, [...before, "scratch.mjs"], [])).toEqual({ kind: "none" });
  });
  it("liste alınamadıysa atlanır", () => {
    expect(adversarialScratchStep(null, before, ["scratch.mjs"]).kind).toBe("skip");
    expect(adversarialScratchStep(before, null, ["scratch.mjs"]).kind).toBe("skip");
  });
  it("önceden var olan dosya kaybolduysa (taşınmış olabilir) kaldırma yok", () => {
    expect(adversarialScratchStep(before, ["src/moved.ts"], ["src/moved.ts"]).kind).toBe("skip");
  });
  it("olağandışı çok aday → kaldırma yok", () => {
    const many = Array.from({ length: 21 }, (_, i) => `s${i}.mjs`);
    expect(adversarialScratchStep(before, [...before, ...many], many).kind).toBe("skip");
  });
});
