// Prompt 194, ikinci kısım (Ümit'in isteği, 2026-12-07): "mycl faz 3 te her bir iş parçası başına süre tahmini versin" ve
// "…2 csv dosyası tutarak loglayabilir. … önemli olan herşeyin düzgün loglanması." İki dosya `.mycl/` altında:
// `is-parcalari.csv` (iş başına bir satır) ve `is-parcasi-fazlari.csv` (iş × faz geçişi başına bir satır). Faz satırının sonucu
// hükmün kendi hesabından (`lastOutcomeByPhase`) çıkar; Faz 3 tahmini işin adıyla yazılır, kayıt yetersizse açıkça söylenir.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appendFile, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderEstimateMessage, type PhaseEstimate } from "../src/cost-forecast.js";
import type { AuditEvent } from "../src/types.js";
import {
  PHASES_HEADER,
  PIECES_CSV,
  PIECES_HEADER,
  PIECE_PHASES_CSV,
  closePhaseRows,
  csvCell,
  csvMinutes,
  csvTime,
  markPhaseRowFailed,
  parseCsv,
  parsePhasesCsv,
  phaseRowOutcome,
  renderPhasesCsv,
  renderPiecesCsv,
  startPhaseRow,
  writeTaskLogs,
  type PhaseRow,
} from "../src/task-queue/piece-log.js";
import { MAX_TASK_AUTO_RETRIES, type TaskQueueItem } from "../src/task-queue/types.js";
import { codeText } from "./helpers/source-text.js";

const ev = (phase: number, event: string, ts: number, detail?: string): AuditEvent =>
  ({ ts, phase, event, caller: "mycl-orchestrator", ...(detail !== undefined ? { detail } : {}) }) as AuditEvent;

/** Yerel saatle tam saniye (dosyadaki saat biçimi saniye hassasiyetinde). */
const T0 = new Date(2026, 11, 7, 10, 0, 0).getTime();

describe("piece-log: CSV hücresi, saat, dakika ve okuma", () => {
  it("virgül, tırnak ve satır sonu taşıyan hücre tırnaklanır; okuma aynı hücreleri geri verir", () => {
    expect(csvCell(undefined)).toBe("");
    expect(csvCell(3)).toBe("3");
    expect(csvCell("düz metin")).toBe("düz metin");
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("x\ny")).toBe('"x\ny"');
    const cells = ["a,b", 'say "hi"', "x\ny", "", "ç"];
    expect(parseCsv(cells.map(csvCell).join(",") + "\n1,2\n\n")).toEqual([cells, ["1", "2"]]);
    expect(parseCsv("1,2\r\n3,4")).toEqual([
      ["1", "2"],
      ["3", "4"],
    ]);
  });

  it("saat yerel ve saniyeli, süre bir ondalık dakika; değer yoksa boş", () => {
    expect(csvTime(new Date(2026, 11, 7, 9, 5, 3).getTime())).toBe("2026-12-07 09:05:03");
    expect(csvTime(undefined)).toBe("");
    expect(csvMinutes(90_000)).toBe("1.5");
    expect(csvMinutes(65_000)).toBe("1.1");
    expect(csvMinutes(0)).toBe("0.0");
    expect(csvMinutes(12 * 60_000)).toBe("12.0");
    expect(csvMinutes(undefined)).toBe("");
  });
});

describe("piece-log: faz geçişinin sonucu (hükmün hesabıyla aynı)", () => {
  it("temiz tamamlanma geçti; geçişten önceki ve başka fazın olayları sayılmaz", () => {
    expect(phaseRowOutcome([ev(3, "phase-3-complete", 200, "sha256=abc")], 3, 100)).toBe("geçti");
    expect(phaseRowOutcome([ev(10, "phase-10-complete", 200)], 10, 100)).toBe("geçti");
    expect(phaseRowOutcome([ev(3, "phase-3-fail", 50), ev(3, "phase-3-complete", 200)], 3, 100)).toBe("geçti");
    expect(phaseRowOutcome([ev(3, "phase-3-fail", 50)], 3, 100)).toBe("kesildi");
    expect(phaseRowOutcome([ev(4, "phase-4-complete", 200)], 3, 100)).toBe("kesildi");
    expect(phaseRowOutcome([], 3, 100)).toBe("kesildi");
  });

  it("çözülmeyen düşüş, kabul edilen ve tanınmayan tamamlanma düştü; düşüşten sonra temiz tamamlanma geçti", () => {
    expect(phaseRowOutcome([ev(13, "phase-13-complete", 150), ev(13, "semgrep-fail", 200)], 13, 100)).toBe("düştü");
    expect(phaseRowOutcome([ev(13, "phase-13-fail", 150), ev(13, "phase-13-complete", 200)], 13, 100)).toBe("geçti");
    expect(phaseRowOutcome([ev(13, "phase-13-complete", 200, "security_accepted_by_user")], 13, 100)).toBe("düştü");
    expect(phaseRowOutcome([ev(12, "phase-12-complete", 200, "soft_complete_after_fail")], 12, 100)).toBe("düştü");
    expect(phaseRowOutcome([ev(10, "phase-10-complete", 200, "tanınmayan ayrıntı")], 10, 100)).toBe("düştü");
    // Atlamadan sonra gelen tamamlanma kapının geçtiğini kanıtlamaz (hükümle aynı).
    expect(
      phaseRowOutcome([ev(13, "phase-13-fail", 110), ev(13, "phase-13-skipped", 120), ev(13, "phase-13-complete", 130)], 13, 100),
    ).toBe("düştü");
  });

  it("atlama olayı ve atlama sınıflı tamamlanma atlandı", () => {
    expect(
      phaseRowOutcome([ev(7, "phase-7-skipped-by-scope", 150), ev(7, "phase-7-complete", 160, "needed_phases=1,2,3")], 7, 100),
    ).toBe("atlandı");
    expect(phaseRowOutcome([ev(9, "fix-return-skip", 150, "failed_phase=13 skip=9")], 9, 100)).toBe("atlandı");
  });

  it("faz düşüş yolunun anı: sonrasında tamamlanma yoksa düştü, varsa geçti; geçişten önceki an sayılmaz", () => {
    expect(phaseRowOutcome([], 13, 100, 150)).toBe("düştü");
    expect(phaseRowOutcome([ev(13, "phase-13-complete", 200)], 13, 100, 150)).toBe("geçti");
    expect(phaseRowOutcome([ev(13, "phase-13-complete", 200)], 13, 100, 250)).toBe("düştü");
    expect(phaseRowOutcome([], 13, 100, 50)).toBe("kesildi");
  });
});

describe("piece-log: faz tablosu", () => {
  it("satır yazılır ve okunur; önceki süreçten 'sürüyor' kalan satır 'kesildi' olur; bozuk satır atlanır", () => {
    const rows: PhaseRow[] = [
      {
        piece: "p1",
        phase: 3,
        run: 1,
        start: T0,
        end: T0 + 90_000,
        actualMs: 90_000,
        estimateMs: 120_000,
        estimateSource: "project",
        result: "geçti",
      },
      { piece: "p1", phase: 4, run: 1, start: T0 + 90_000, result: "sürüyor" },
    ];
    const text = renderPhasesCsv(rows);
    expect(text.split("\n")[0]).toBe(PHASES_HEADER.join(","));
    expect(text).toContain(`p1,3,1,2.0,proje,${csvTime(T0)},${csvTime(T0 + 90_000)},1.5,geçti\n`);
    expect(text).toContain(`p1,4,1,,,${csvTime(T0 + 90_000)},,,sürüyor\n`);
    const back = parsePhasesCsv(text);
    expect(back[0]).toEqual(rows[0]);
    expect(back[1]).toEqual({ piece: "p1", phase: 4, run: 1, start: T0 + 90_000, result: "kesildi" });
    expect(parsePhasesCsv(`${PHASES_HEADER.join(",")}\nbozuk satır\n,3,1,,,x,,,geçti\n`)).toEqual([]);
  });
});

describe("piece-log: iş tablosu", () => {
  it("bölünmeyen iş: sıra 1, tahmin, ilk faz satırının başlangıcı, bitiş damgası, faz sürelerinin toplamı", () => {
    const single: TaskQueueItem = {
      id: "s1",
      ts: 1,
      text: "Giriş sayfası",
      status: "done",
      started_at: T0,
      completed_at: T0 + 600_000,
      estimate_ms: 480_000,
    };
    const rows: PhaseRow[] = [
      { piece: "s1", phase: 3, run: 1, start: T0 + 60_000, end: T0 + 120_000, actualMs: 60_000, result: "geçti" },
      { piece: "s1", phase: 4, run: 1, start: T0 + 120_000, end: T0 + 300_000, actualMs: 150_000, result: "geçti" },
    ];
    const csv = parseCsv(renderPiecesCsv([single], rows));
    expect(csv[0]).toEqual([...PIECES_HEADER]);
    expect(csv[1]).toEqual([
      "s1",
      "s1",
      "1",
      "Giriş sayfası",
      "Giriş sayfası",
      "tamamlandı",
      "8.0",
      csvTime(T0 + 60_000),
      csvTime(T0 + 600_000),
      "3.5",
      "tamamlandı",
    ]);
  });

  it("bölünen üst iş ve parçaları: üst işte sıra 0, parçaların toplam tahmini ve süresi; parçada deneme notu; tırnaklama", () => {
    const parent: TaskQueueItem = { id: "u1", ts: 1, text: "Mağaza", status: "split", piece_count: 2, started_at: T0 };
    const p1: TaskQueueItem = {
      id: "p1",
      ts: 2,
      text: "Sepet, ödeme",
      parent_id: "u1",
      piece_index: 1,
      piece_count: 2,
      status: "done",
      completed_at: T0 + 900_000,
      estimate_ms: 300_000,
    };
    const p2: TaskQueueItem = {
      id: "p2",
      ts: 3,
      text: 'Yorum "yıldız"',
      parent_id: "u1",
      piece_index: 2,
      piece_count: 2,
      status: "pending",
      attempts: 1,
      last_fail: "Faz 13 düştü",
      estimate_ms: 200_000,
    };
    const rows: PhaseRow[] = [
      { piece: "u1", phase: 1, run: 1, start: T0, end: T0 + 60_000, actualMs: 60_000, result: "geçti" },
      { piece: "p1", phase: 3, run: 1, start: T0 + 100_000, end: T0 + 200_000, actualMs: 100_000, result: "geçti" },
      { piece: "p2", phase: 3, run: 1, start: T0 + 300_000, end: T0 + 330_000, actualMs: 30_000, result: "düştü" },
    ];
    const text = renderPiecesCsv([parent, p1, p2], rows);
    expect(text).toContain('"Sepet, ödeme"');
    expect(text).toContain('"Yorum ""yıldız"""');
    const csv = parseCsv(text);
    expect(csv[1]).toEqual(["u1", "u1", "0", "Mağaza", "Mağaza", "bölündü", "8.3", csvTime(T0), "", "3.2", "1/2 parça bitti"]);
    expect(csv[2]).toEqual([
      "u1",
      "p1",
      "1",
      "Sepet, ödeme",
      "Sepet, ödeme",
      "tamamlandı",
      "5.0",
      csvTime(T0 + 100_000),
      csvTime(T0 + 900_000),
      "1.7",
      "tamamlandı",
    ]);
    expect(csv[3]).toEqual([
      "u1",
      "p2",
      "2",
      'Yorum "yıldız"',
      'Yorum "yıldız"',
      "bekliyor",
      "3.3",
      csvTime(T0 + 300_000),
      "",
      "0.5",
      `1/${MAX_TASK_AUTO_RETRIES} denemede bitmedi: Faz 13 düştü`,
    ]);
    // Parçalardan birinin tahmini yoksa üst işin toplamı yazılmaz (yarım toplam yok).
    const p2NoEstimate: TaskQueueItem = { ...p2 };
    delete p2NoEstimate.estimate_ms;
    expect(parseCsv(renderPiecesCsv([parent, p1, p2NoEstimate], rows))[1]![6]).toBe("");
  });

  it("iptal edilen işin bitişi son faz satırının bitişi; kuyruktan silinen işin satırı 'silindi' durumuyla kalır", () => {
    const dropped: TaskQueueItem = { id: "d1", ts: 1, text: "Rapor", status: "dropped", last_fail: "kullanıcı iptali" };
    const rows: PhaseRow[] = [
      { piece: "d1", phase: 3, run: 1, start: T0, end: T0 + 30_000, actualMs: 30_000, result: "geçti" },
      { piece: "d1", phase: 4, run: 1, start: T0 + 30_000, end: T0 + 45_000, actualMs: 15_000, result: "kesildi" },
    ];
    const other: TaskQueueItem = { id: "o1", ts: 2, text: "Öteki", status: "pending" };
    const first = parseCsv(renderPiecesCsv([dropped, other], rows));
    expect(first[1]![5]).toBe("düştü");
    expect(first[1]![8]).toBe(csvTime(T0 + 45_000));
    expect(first[1]![10]).toBe("düştü: kullanıcı iptali");
    const second = parseCsv(renderPiecesCsv([dropped], rows, first));
    expect(second).toHaveLength(3);
    expect(second[2]).toEqual(["o1", "o1", "1", "Öteki", "Öteki", "silindi", "", "", "", "", ""]);
    expect(parseCsv(renderPiecesCsv([dropped], rows, second))).toEqual(second);
  });
});

describe("piece-log: dosyaya yazım (geçici proje klasörü)", () => {
  let root = "";
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "mycl-piece-log-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const audit = async (...events: AuditEvent[]): Promise<void> => {
    await mkdir(join(root, ".mycl"), { recursive: true });
    await appendFile(join(root, ".mycl", "audit.log"), events.map((e) => JSON.stringify(e) + "\n").join(""), "utf-8");
  };
  const csvOf = async (name: string): Promise<string[][]> => parseCsv(await readFile(join(root, ".mycl", name), "utf-8"));

  const piece: TaskQueueItem = {
    id: "p1",
    ts: 1,
    text: "Sepet",
    parent_id: "u1",
    piece_index: 1,
    piece_count: 2,
    status: "running",
    estimate_ms: 300_000,
    estimate_phases: [
      { phase: 3, ms: 120_000, source: "project" },
      { phase: 4, ms: 180_000, source: "baseline" },
    ],
  };

  it("faz başlarken 'sürüyor' satırı açılır; sonraki faz başlayınca öncekinin sonucu, süresi ve tahmini yazılır", async () => {
    await startPhaseRow(root, { taskId: "p1", phase: 3, now: T0, askqNow: 1_000, items: [piece] });
    expect((await csvOf(PIECE_PHASES_CSV))[1]).toEqual(["p1", "3", "1", "2.0", "proje", csvTime(T0), "", "", "sürüyor"]);
    await audit(ev(3, "phase-3-complete", T0 + 50_000, "sha256=x"));
    // Geçişte 30 sn soru cevabı beklendi → gerçek süreden düşülür (90 − 30 = 60 sn).
    await startPhaseRow(root, { taskId: "p1", phase: 4, now: T0 + 90_000, askqNow: 31_000, items: [piece] });
    const rows = await csvOf(PIECE_PHASES_CSV);
    expect(rows[0]).toEqual([...PHASES_HEADER]);
    expect(rows[1]).toEqual(["p1", "3", "1", "2.0", "proje", csvTime(T0), csvTime(T0 + 90_000), "1.0", "geçti"]);
    expect(rows[2]).toEqual(["p1", "4", "1", "3.0", "başlangıç", csvTime(T0 + 90_000), "", "", "sürüyor"]);
    const pieces = await csvOf(PIECES_CSV);
    expect(pieces[1]!.slice(0, 7)).toEqual(["u1", "p1", "1", "Sepet", "Sepet", "sürüyor", "5.0"]);
    expect(pieces[1]![9]).toBe("1.0");
  });

  it("aynı fazın ikinci geçişi ayrı satırdır; düşüş yolundaki faz 'düştü', yeniden koşup tamamlanan 'geçti'", async () => {
    const items: TaskQueueItem[] = [{ id: "t1", ts: 1, text: "Tek iş", status: "running" }];
    await startPhaseRow(root, { taskId: "t1", phase: 13, now: T0, askqNow: 0, items });
    markPhaseRowFailed(root, 13, T0 + 10_000);
    await startPhaseRow(root, { taskId: "t1", phase: 13, now: T0 + 20_000, askqNow: 0, items });
    await audit(ev(13, "phase-13-complete", T0 + 30_000));
    // Başka işin kapanışı bu işin açık satırına dokunmaz.
    await closePhaseRows(root, { taskId: "baska", now: T0 + 35_000, askqNow: 0, items });
    expect((await csvOf(PIECE_PHASES_CSV))[2]![8]).toBe("sürüyor");
    await closePhaseRows(root, { taskId: "t1", now: T0 + 40_000, askqNow: 0, items });
    const rows = await csvOf(PIECE_PHASES_CSV);
    expect(rows.slice(1).map((r) => [r[0], r[1], r[2], r[7], r[8]])).toEqual([
      ["t1", "13", "1", "0.3", "düştü"],
      ["t1", "13", "2", "0.3", "geçti"],
    ]);
  });

  it("süreç yeniden başlarsa açık kalan satır 'kesildi' olur, önceki satırlar kalır ve geçiş sayısı sürer", async () => {
    await startPhaseRow(root, { taskId: "p1", phase: 8, now: T0, askqNow: 0, items: [piece] });
    vi.resetModules();
    const fresh = await import("../src/task-queue/piece-log.js");
    await fresh.writeTaskLogs(root, [piece]);
    expect((await csvOf(PIECE_PHASES_CSV)).slice(1)).toEqual([["p1", "8", "1", "", "", csvTime(T0), "", "", "kesildi"]]);
    await fresh.startPhaseRow(root, { taskId: "p1", phase: 8, now: T0 + 60_000, askqNow: 0, items: [piece] });
    const rows = await csvOf(PIECE_PHASES_CSV);
    expect(rows.slice(1).map((r) => [r[2], r[8]])).toEqual([
      ["1", "kesildi"],
      ["2", "sürüyor"],
    ]);
  });

  it("kuyruktan silinen işin satırı dosyada 'silindi' olarak kalır", async () => {
    const other: TaskQueueItem = { id: "o1", ts: 2, text: "Öteki", status: "pending" };
    await writeTaskLogs(root, [piece, other]);
    await writeTaskLogs(root, [piece]);
    const pieces = await csvOf(PIECES_CSV);
    expect(pieces.map((r) => [r[1], r[5]])).toEqual([
      ["parca_kimligi", "durum"],
      ["p1", "sürüyor"],
      ["o1", "silindi"],
    ]);
  });

  it("yazılamazsa ya da okunamazsa dosya adıyla hata verir (sessiz atlama yok); sonraki yazım satırları kaybetmez", async () => {
    await startPhaseRow(root, { taskId: "p1", phase: 3, now: T0, askqNow: 0, items: [piece] });
    const blocker = join(root, ".mycl", `${PIECE_PHASES_CSV}.${process.pid}.tmp`);
    await mkdir(blocker);
    await expect(startPhaseRow(root, { taskId: "p1", phase: 4, now: T0 + 60_000, askqNow: 0, items: [piece] })).rejects.toThrow(
      /is-parcasi-fazlari\.csv yazılamadı/,
    );
    await rm(blocker, { recursive: true });
    await writeTaskLogs(root, [piece]);
    expect((await csvOf(PIECE_PHASES_CSV)).slice(1).map((r) => [r[1], r[8]])).toEqual([
      ["3", "kesildi"],
      ["4", "sürüyor"],
    ]);
    const other = await mkdtemp(join(tmpdir(), "mycl-piece-log-bad-"));
    try {
      await mkdir(join(other, ".mycl", PIECE_PHASES_CSV), { recursive: true });
      await expect(writeTaskLogs(other, [piece])).rejects.toThrow(/is-parcasi-fazlari\.csv okunamadı/);
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  });
});

describe("Faz 3 tahmini: işin adı ve kayıt yetersizliği", () => {
  const est: PhaseEstimate[] = [
    { phase: 1, ms: 0, source: "skipped" },
    { phase: 2, ms: 0, source: "skipped" },
    { phase: 3, ms: 120_000, source: "project" },
    { phase: 4, ms: 300_000, source: "baseline" },
  ];

  it("ad verilmezse ileti bugünküyle aynı; ad verilirse başlıkta ad ve kaydı olmayan fazlar için açık uyarı", () => {
    const plain = renderEstimateMessage(est);
    expect(plain.startsWith("⏳ Süre tahmini (kayıtlardan;")).toBe(true);
    expect(plain).not.toContain("Kayıt yetersiz");
    expect(renderEstimateMessage(est, {})).toBe(plain);
    const named = renderEstimateMessage(est, { label: "İş parçası 1/2 «Sepet»" });
    expect(named.startsWith("⏳ Süre tahmini — İş parçası 1/2 «Sepet» (kayıtlardan;")).toBe(true);
    expect(named).toContain("• Atlanacak: Faz 1, 2");
    expect(named).toContain("⚠️ Kayıt yetersiz: Faz 4 için geçmiş süre kaydı yok");
    expect(renderEstimateMessage([{ phase: 3, ms: 60_000, source: "shared" }], { label: "İş «x»" })).not.toContain(
      "Kayıt yetersiz",
    );
  });
});

describe("prompt 194 ikinci kısım: akışa bağlantı (index.ts)", () => {
  const src = codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8"));
  const count = (s: string): number => src.split(s).length - 1;

  it("faz satırı ana döngüde ve Faz 1'in iki başlangıç yolunda açılır; atlama olaylarından önce", () => {
    // Prompt 195: dördüncü yer — kodu kümede bekletilemeyen parçanın Faz 8 satırı bugünkü Faz 8'den hemen önce açılır.
    expect(count("await logPhaseStart(")).toBe(4);
    expect(src).toContain("await logPhaseStart(state.project_root, 8);");
    expect(count("await logPhaseStart(runtime.state.project_root, 1);")).toBe(2);
    const at = src.indexOf("await logPhaseStart(state.project_root, next);");
    expect(at).toBeGreaterThan(src.indexOf('emitPhaseChanged(cur, next, "running");'));
    expect(at).toBeLessThan(src.indexOf('event: "fix-return-skip"'));
    expect(at).toBeLessThan(src.indexOf("event: `phase-${next}-skipped-by-scope`"));
  });

  it("düşüş yolları işaret koyar; iş bitişi, parçalara devir ve proje değişimi açık satırı kapatır", () => {
    expect(count("markPhaseRowFailed(")).toBe(3);
    expect(src).toContain('markPhaseRowFailed(state.project_root, 13, Date.now());');
    const end = src.slice(src.indexOf("async function notePieceEnd("));
    expect(end.indexOf("await logPhaseRowsClose(projectRoot, taskId);")).toBeGreaterThan(-1);
    expect(end.indexOf("await logPhaseRowsClose(projectRoot, taskId);")).toBeLessThan(end.indexOf("if (!task) return;"));
    // Prompt 195: üçüncü yer — parça Faz 3–7'yi bitirip kodunu kümeye bırakınca açık satırı (Faz 7) kapanır.
    expect(count("await logPhaseRowsClose(root, task.id);")).toBe(3);
    expect(src).toContain("await logPhaseRowsClose(oldRoot, id);");
  });

  it("iki CSV kuyruk her değiştiğinde ve proje açılınca yazılır; yazım hatası sohbette görünür", () => {
    // Prompt 253: beşinci yer — "devam" yeni iş açıp durmuş işleri kapatınca.
    expect(count("writeTaskLogs(")).toBe(5);
    expect(src).toContain("⚠️ İş parçası kaydı (CSV) yazılamadı: ");
  });

  it("Faz 3 tahmini işin adıyla gösterilir, iş kaydına yazılır; parçada Faz 1-2 tahmine girmez", () => {
    expect(src).toContain("renderEstimateMessage(items, task ? { label: pieceLabel(task) } : undefined)");
    expect(src).toContain("if (task) await recordTaskEstimate(state.project_root, task, items);");
    expect(src).toContain(
      "if (task && next.phase_estimate) await recordTaskEstimate(state.project_root, task, next.phase_estimate.items);",
    );
    expect(src).toContain("await patchTask(root, task.id, { estimate_ms: total, estimate_phases: [...items] });");
    expect(src).toContain('event: "work-piece-estimate"');
    expect(src).toContain("if (pieceFrom !== undefined && p < pieceFrom) {");
  });
});

describe("prompt 194 ek kararı: bölme paralel çalışma ayarına bağlı, bölünmeyen iş tek iş parçası", () => {
  const src = codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8"));
  const fnBody = (name: string): string => {
    const at = src.indexOf(`async function ${name}(`);
    return src.slice(at, src.indexOf("async function ", at + 10));
  };

  it("ayar kapalıyken bölme noktası hiçbir şey yapmaz (kuyruk okuma, model çağrısı, ileti yok); bölünürse sıralı koşu sohbette söylenir", () => {
    const fn = fnBody("runWorkSplitCheckpoint");
    const gate = fn.indexOf("if (cfg.features.parallel_task_batching !== true) return true;");
    expect(gate).toBeGreaterThan(-1);
    expect(gate).toBeLessThan(fn.indexOf("await readTasks(root)"));
    expect(gate).toBeLessThan(fn.indexOf("proposeWorkPieces("));
    // Prompt 195: parçalar artık paralel kümeye girer; ileti bunu söyler (eski "aynı anda değil, sırayla" sözü kaldırıldı).
    expect(fn).toContain("Kapsamı ayrık parçaların kodu, parçalar Faz 3–7'yi bitirince izole worktree'lerde ");
    expect(fn).not.toContain("henüz almadığı");
  });

  it("başlangıç ve bitiş satırı her işte yazılır; bölünmeyen iş kendi üst işi ve 1/1 sırasıdır", () => {
    expect(fnBody("notePieceEnd")).not.toContain("task.parent_id === undefined) return");
    expect(src).toContain("parent=${task.parent_id ?? task.id} sira=${task.piece_index ?? 1}/${task.piece_count ?? 1} sonuc=");
    expect(src).toContain("parent=${next.parent_id ?? next.id} sira=${next.piece_index ?? 1}/${next.piece_count ?? 1} deneme=");
  });
});
