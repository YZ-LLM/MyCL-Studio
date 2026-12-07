// Prompt 194 (Ümit'in isteği, 2026-12-07): "faz 2 den çıkan sonucun içindeki her bir ayrı iş, iş parçasıdır." Faz 2 bitince
// zenginleştirilmiş özet ayrı işlere bölünür (model önerir, kesin kapı karar verir), iki ya da daha çok iş çıkarsa her biri
// kuyruğa üst işe bağlı bir iş parçası olarak eklenir ve Faz 3'ten, öteki bekleyen işlerin önünde, kendi sırasıyla koşar.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { runCliMock } = vi.hoisted(() => ({ runCliMock: vi.fn() }));
vi.mock("../src/cli-run.js", () => ({ runClaudeCli: runCliMock }));

import { decideIterationStart, resumeWasStale } from "../src/resume-decision.js";
import { intakeAndEnqueue } from "../src/task-queue/intake.js";
import {
  appendTask,
  appendWorkPieces,
  hasRunnablePiece,
  nextPendingTask,
  patchTask,
  readTasks,
  taskIntentText,
} from "../src/task-queue/store.js";
import { MAX_TASK_AUTO_RETRIES, MAX_WORK_PIECES, TASK_STATUSES, type TaskQueueItem } from "../src/task-queue/types.js";
import {
  PIECE_SPLIT_PROMPT,
  decidePieceSplit,
  parsePieceSplit,
  pieceLabel,
  piecesToTasks,
  proposeWorkPieces,
  splitEligibility,
  splitParentOutcome,
} from "../src/task-queue/work-pieces.js";
import { codeText } from "./helpers/source-text.js";

const config = { selected_models: {}, claude_code_flags: { effort: "high" } } as never;
const block = (pieces: unknown) => "```json\n" + JSON.stringify({ kind: "work_split", pieces }) + "\n```";
const cli = (text: string) => ({ ok: true, text, toolUses: [], turns: 1 });

const PARENT: TaskQueueItem = {
  id: "parent-1",
  ts: 1000,
  text: "Not defteri: giriş ve istatistik sayfası",
  source_text: "Python ile not defteri: kullanıcı girişi ve bir istatistik sayfası olsun.",
  status: "running",
  source: "auto",
  priority: 2,
  started_at: 1500,
};
const TWO = [
  { title: "Kullanıcı girişi", text: "Users log in with email and password. Python, Flask, SQLite." },
  { title: "İstatistik sayfası", text: "A stats page shows note counts per user. Python, Flask, SQLite." },
];

describe("parsePieceSplit + decidePieceSplit (model önerir, kesin kapı karar verir)", () => {
  it("geçerli blok okunur; blok yoksa, dizi boşsa ya da tek parça bile adsız/metinsizse null", () => {
    expect(parsePieceSplit(block(TWO))).toEqual(TWO);
    expect(parsePieceSplit("bölemedim")).toBeNull();
    expect(parsePieceSplit(block([]))).toBeNull();
    expect(parsePieceSplit(block([TWO[0], { title: "", text: "x" }]))).toBeNull();
    expect(parsePieceSplit(block([TWO[0], { title: "Y" }]))).toBeNull();
  });

  it("öneri yok → tek parça + görünür not; tek iş → tek parça, not yok", () => {
    const none = decidePieceSplit(null);
    expect(none.kind).toBe("single");
    expect(none.kind === "single" && none.note).toContain("tek parça olarak sürüyor");
    const one = decidePieceSplit([TWO[0]!]);
    expect(one).toEqual({ kind: "single", reason: "tek iş" });
  });

  it("tavanı aşan parça sayısı ya da aynı iş iki kez → bölünmez, görünür not", () => {
    const many = Array.from({ length: MAX_WORK_PIECES + 1 }, (_, i) => ({ title: `Ayrı özellik numara ${i}`, text: `t${i}` }));
    const tooMany = decidePieceSplit(many);
    expect(tooMany.kind).toBe("single");
    expect(tooMany.kind === "single" && tooMany.note).toContain(`en çok ${MAX_WORK_PIECES}`);
    const dup = decidePieceSplit([TWO[0]!, { title: "kullanıcı girişi", text: "başka metin" }]);
    expect(dup.kind).toBe("single");
    expect(dup.kind === "single" && dup.note).toContain("aynı iş");
  });

  it("iki ayrı iş → bölünür (sıra korunur)", () => {
    expect(decidePieceSplit(TWO)).toEqual({ kind: "split", pieces: TWO });
  });
});

describe("piecesToTasks — parça kayıtları", () => {
  it("üst iş bağı, sıra, Faz 3'ten başlangıç, kaynak ve öncelik üst işten, görünen ad başlık, niyet kendi kısmı", () => {
    let n = 0;
    const tasks = piecesToTasks(PARENT, TWO, { now: 5000, newId: () => `p${++n}`, requestedLanguage: "python" });
    expect(tasks).toHaveLength(2);
    tasks.forEach((t, i) => {
      expect(t).toMatchObject({
        id: `p${i + 1}`,
        ts: 5000 + i,
        text: TWO[i]!.title,
        source_text: TWO[i]!.text,
        status: "pending",
        source: "auto",
        from_phase: 3,
        parent_id: "parent-1",
        piece_index: i + 1,
        piece_count: 2,
        priority: 2,
        requested_language: "python",
      });
      expect(taskIntentText(t)).toBe(TWO[i]!.text); // Faz 3'e giden niyet parçanın kendi metni
    });
  });
});

describe("splitEligibility — aynı iş iki kez bölünmez, parça yeniden bölünmez", () => {
  it("kuyruğa bağlı olmayan akış → görünür atlama", () => {
    expect(splitEligibility(undefined, [])).toMatchObject({ kind: "skip", visible: true });
  });
  it("parça → atlanır; kararı verilmiş iş → atlanır; Faz 2'yi atlayan sistem işi → atlanır (sessiz)", () => {
    expect(splitEligibility({ ...PARENT, parent_id: "x", from_phase: 3 }, [])).toMatchObject({ kind: "skip", visible: false });
    expect(splitEligibility({ ...PARENT, piece_count: 1 }, [])).toMatchObject({ kind: "skip", visible: false });
    expect(splitEligibility({ ...PARENT, source: "security", from_phase: 3 }, [])).toMatchObject({ kind: "skip", visible: false });
  });
  it("parçaları zaten kuyrukta → yeniden bölmeden devret; kararı verilmemiş iş → karar", () => {
    const child: TaskQueueItem = { id: "c1", ts: 1, text: "c", parent_id: "parent-1", piece_index: 1, piece_count: 2 };
    expect(splitEligibility(PARENT, [PARENT, child])).toEqual({ kind: "adopt", pieceCount: 1 });
    expect(splitEligibility(PARENT, [PARENT])).toEqual({ kind: "decide" });
  });
});

describe("splitParentOutcome — üst iş bütün parçaları bitince biter", () => {
  const piece = (i: number, status: TaskQueueItem["status"], extra: Partial<TaskQueueItem> = {}): TaskQueueItem => ({
    id: `c${i}`,
    ts: i,
    text: `c${i}`,
    parent_id: "parent-1",
    piece_index: i,
    piece_count: 2,
    status,
    ...extra,
  });
  const parent: TaskQueueItem = { ...PARENT, status: "split", piece_count: 2 };
  it("bekleyen (tavanda bile) ya da koşan parça varsa sürer", () => {
    expect(splitParentOutcome(parent, [piece(1, "done"), piece(2, "running")])).toBe("keep");
    expect(splitParentOutcome(parent, [piece(1, "done"), piece(2, "pending", { attempts: MAX_TASK_AUTO_RETRIES })])).toBe("keep");
  });
  it("bütün parçalar tamamlandı → done; biri iptal ya da silindi ya da hiç parça yok → dropped", () => {
    expect(splitParentOutcome(parent, [piece(1, "done"), piece(2, "done")])).toBe("done");
    expect(splitParentOutcome(parent, [piece(1, "done"), piece(2, "dropped")])).toBe("dropped");
    expect(splitParentOutcome(parent, [piece(1, "done")])).toBe("dropped"); // ikinci parça silinmiş
    expect(splitParentOutcome(parent, [])).toBe("dropped");
  });
  it("parça adı: sıra/sayı ve başlık; parça olmayan iş kendi adıyla", () => {
    expect(pieceLabel(piece(2, "running"))).toBe("İş parçası 2/2 «c2»");
    expect(pieceLabel(PARENT)).toBe(`İş «${PARENT.text}»`);
  });
});

describe("kuyruk deposu — parçalar tek yazımda, bağ ve sıra kalıcı", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "mycl-work-pieces-"));
    runCliMock.mockReset();
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("appendWorkPieces parçaları ve üst işin split yamasını aynı yazımda ekler; geri okununca bağ ve alanlar korunur", async () => {
    await appendTask(root, PARENT);
    let n = 0;
    const pieces = piecesToTasks(PARENT, TWO, { now: 5000, newId: () => `p${++n}`, requestedLanguage: "python" });
    await appendWorkPieces(root, PARENT.id, pieces);
    const raw = (await readFile(join(root, ".mycl", "task-queue.jsonl"), "utf-8")).trim().split("\n");
    expect(raw).toHaveLength(4); // üst iş + 2 parça + üst işin yaması
    const items = await readTasks(root);
    const parent = items.find((t) => t.id === PARENT.id)!;
    expect(parent.status).toBe("split");
    expect(parent.piece_count).toBe(2);
    const back = items.filter((t) => t.parent_id === PARENT.id);
    expect(back.map((t) => [t.piece_index, t.piece_count, t.from_phase, t.requested_language])).toEqual([
      [1, 2, 3, "python"],
      [2, 2, 3, "python"],
    ]);
    expect(TASK_STATUSES.has("split")).toBe(true);
  });

  it("tahmin alanları yama ile yazılır ve geri okunur (bozuk satır atlanır)", async () => {
    await appendTask(root, PARENT);
    await patchTask(root, PARENT.id, {
      piece_count: 1,
      estimate_ms: 600_000,
      estimate_phases: [
        { phase: 3, ms: 120_000, source: "project" },
        { phase: 5, ms: 0, source: "skipped" },
      ],
    });
    const [t] = await readTasks(root);
    expect(t!.piece_count).toBe(1);
    expect(t!.estimate_ms).toBe(600_000);
    expect(t!.estimate_phases).toEqual([
      { phase: 3, ms: 120_000, source: "project" },
      { phase: 5, ms: 0, source: "skipped" },
    ]);
  });

  it("nextPendingTask: parçalar öteki bekleyen işlerin önünde ve kendi sıralarıyla; parçası olmayan işlerin sırası aynı", () => {
    const other: TaskQueueItem = { id: "o", ts: 10, text: "öteki", status: "pending", priority: 1 };
    const p2: TaskQueueItem = { id: "b", ts: 5001, text: "b", status: "pending", parent_id: "x", piece_index: 2, piece_count: 2, priority: 9 };
    const p1: TaskQueueItem = { id: "a", ts: 5000, text: "a", status: "pending", parent_id: "x", piece_index: 1, piece_count: 2, priority: 9 };
    expect(nextPendingTask([other, p2, p1])?.id).toBe("a");
    expect(nextPendingTask([other, { ...p1, status: "done" }, p2])?.id).toBe("b");
    expect(nextPendingTask([other, { ...p1, status: "done" }, { ...p2, status: "done" }])?.id).toBe("o");
    // Tavandaki parça otomatik seçilmez (bugünkü yeniden deneme kuralı) → sıradaki parça ya da öteki iş.
    expect(nextPendingTask([other, { ...p1, attempts: MAX_TASK_AUTO_RETRIES }, p2])?.id).toBe("b");
    expect(hasRunnablePiece([other, p1])).toBe(true);
    expect(hasRunnablePiece([other, { ...p1, attempts: MAX_TASK_AUTO_RETRIES }])).toBe(false);
    // Üst iş (split) otomatik seçilmez.
    expect(nextPendingTask([{ ...PARENT, status: "split" }])).toBeNull();
  });

  it("ileti girişinin ayrıştırması bozulmadı: aynı model yolu, aynı istem ve aynı ayrıştırma", async () => {
    runCliMock.mockResolvedValue(
      cli(JSON.stringify({ kind: "task_split", tasks: [{ text: "Not defteri API", priority: 1 }] })),
    );
    const [item] = await intakeAndEnqueue(config, root, "not defteri API istiyorum");
    expect(item!.text).toBe("Not defteri API");
    expect(runCliMock.mock.calls[0]![0].systemPrompt).toContain("iş-ayrıştırma yardımcısısın");
    expect(runCliMock.mock.calls[0]![0].userMessage).toContain("not defteri API istiyorum");
  });

  it("proposeWorkPieces aynı yoldan iş parçası istemiyle çağırır; okunamayan ya da başarısız çağrı → null", async () => {
    runCliMock.mockResolvedValueOnce(cli(block(TWO)));
    expect(await proposeWorkPieces(config, root, "istek", "summary")).toEqual(TWO);
    const call = runCliMock.mock.calls[0]![0];
    expect(call.systemPrompt).toBe(PIECE_SPLIT_PROMPT);
    expect(call.userMessage).toContain("istek");
    expect(call.userMessage).toContain("summary");
    runCliMock.mockResolvedValueOnce({ ok: false, error: "boom", text: "", toolUses: [], turns: 0 });
    expect(await proposeWorkPieces(config, root, "istek", "summary")).toBeNull();
  });
});

describe("decideIterationStart — parça Faz 3'ten başlar", () => {
  it("parça (üst işi var) → seeded; bayat resume'da da Faz 1'e değil başlangıç fazına", () => {
    expect(decideIterationStart({ task: { source: "auto", from_phase: 3, parent_id: "x" }, stateHasIntent: false })).toEqual({
      kind: "seeded",
      startPhase: 3,
    });
    const stale = { task: { from_phase: 3, parent_id: "x", resume_phase: 8, resume_iter_ts: 1 }, stateIterationStartedAt: 2, stateHasIntent: true };
    expect(decideIterationStart(stale)).toEqual({ kind: "seeded", startPhase: 3 });
    expect(resumeWasStale(stale)).toBe(true);
  });
  it("güvenlik işinin bayat resume'u bugünkü gibi baştan", () => {
    expect(
      decideIterationStart({
        task: { source: "security", from_phase: 3, resume_phase: 8, resume_iter_ts: 1 },
        stateIterationStartedAt: 2,
        stateHasIntent: true,
      }),
    ).toEqual({ kind: "fresh" });
  });
});

describe("kablolama (index.ts)", () => {
  const src = codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8"));

  it("Faz 2 → Faz 3 geçişinde bölme noktası; bölündüyse akış biter ve parçalara devredilir", () => {
    expect(src).toContain(
      "if (cur === 2 && next === 3) { const go = await runWorkSplitCheckpoint(cfg); state = runtime.state ?? state; if (!go) return; }",
    );
    expect(src).toContain(
      "function handOffToPieces(): void { runtime.currentTaskId = null; _drainTaskId = null; _lastDevelopText = null; _drainActive = true; }",
    );
    // Tek parça: karar kaydedilir, akış bugünkü gibi sürer.
    expect(src).toContain('if (decision.kind === "single") { await patchTask(root, task.id, { piece_count: 1 })');
    expect(src).toContain("await appendWorkPieces(root, task.id, pieces);");
  });

  it("parça Faz 3'ten kendi satırı ve istenen diliyle başlar; kümeye girmez; bitişte satır ve üst iş kapanışı", () => {
    expect(src).toContain("...(opts.requestedLanguage ? { requested_language: opts.requestedLanguage } : {}),");
    expect(src).toContain('event: "work-piece-start"');
    expect(src).toContain("if (hasRunnablePiece(queued)) return false;");
    expect(src).toContain('await notePieceEnd(projectRoot, doneId, "done");');
    expect(src).toContain('await notePieceEnd(runtime.state.project_root, cancelledId, "dropped", "kullanıcı iptali");');
    expect(src).toContain("if (await settleSplitParents(projectRoot, items)) items = await readTasks(projectRoot);");
    expect(src).toContain("await dropPendingPiecesOf(runtime.state.project_root, id, before);");
  });
});
