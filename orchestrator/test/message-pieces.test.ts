// Prompt 198 (deneme 186): "Hayvan listesine türe göre filtre ekle. Ayrıca randevu listesine tarihe göre artan ya da azalan
// sıralama seçeneği ekle." iletisi ileti girişinde iki AYRI üst işe bölündü; ikisi de tek parça sayıldı, Prompt 195'in paralel küme
// yolu hiç çalışmadı ve kayıtta nedenini söyleyen satır yoktu. Ayar açıkken aynı iletiden çıkan işler artık bir üst işin
// parçalarıdır (ortak `parent_id`, `piece_index`, `piece_count`) ve küme yoluna girer; küme kurulamazsa nedeni denetim kaydına ve
// sohbete yazılır. Ayar kapalıyken bugünkü davranış aynen kalır.

import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { runCliMock } = vi.hoisted(() => ({ runCliMock: vi.fn() }));
vi.mock("../src/cli-run.js", () => ({ runClaudeCli: runCliMock }));

import { decideIterationStart } from "../src/resume-decision.js";
import { intakeTasks, messagePieces, splitPieceIntent } from "../src/task-queue/intake.js";
import { appendTask, hasRunnablePiece, nextPendingTask, readTasks } from "../src/task-queue/store.js";
import type { TaskQueueItem } from "../src/task-queue/types.js";
import { splitEligibility } from "../src/task-queue/work-pieces.js";
import { codeText } from "./helpers/source-text.js";

const base = { selected_models: {}, claude_code_flags: { effort: "high" } };
const ON = { ...base, features: { parallel_task_batching: true } } as never;
const OFF = { ...base, features: { parallel_task_batching: false } } as never;
const split = (tasks: Array<{ text: string; priority: number; already_queued?: boolean }>) => ({
  ok: true,
  text: JSON.stringify({ kind: "task_split", tasks }),
  toolUses: [],
  turns: 1,
});
const MESSAGE =
  "Hayvan listesine türe göre filtre ekle. Ayrıca randevu listesine tarihe göre artan ya da azalan sıralama seçeneği ekle.";
const TWO = [
  { text: "Hayvan listesine türe göre filtre ekle.", priority: 1 },
  { text: "Randevu listesine tarihe göre artan ya da azalan sıralama seçeneği ekle.", priority: 2 },
];

describe("messagePieces (saf): iletinin işleri bir üst işin parçaları", () => {
  it("parça sırası bugünkü kuyruk sırası (öncelik, sonra iletideki sıra); üst iş koşmaz; parçalar Faz 1'den başlar, yeniden bölünmez", () => {
    const items: TaskQueueItem[] = [
      { id: "b", ts: 100, text: "ikinci", priority: 2, status: "pending", source: "auto" },
      { id: "a", ts: 101, text: "birinci", priority: 1, status: "pending", source: "auto" },
    ];
    let n = 0;
    const { parent, pieces } = messagePieces("ileti", items, { now: 5000, newId: () => `p${++n}` });
    expect(parent).toEqual({ id: "p1", ts: 5000, text: "ileti", status: "split", source: "auto", piece_count: 2, priority: 1 });
    expect(pieces.map((p) => [p.id, p.ts, p.piece_index, p.piece_count, p.parent_id, p.priority, p.text, p.status])).toEqual([
      ["a", 5001, 1, 2, "p1", 1, "birinci", "pending"],
      ["b", 5002, 2, 2, "p1", 2, "ikinci", "pending"],
    ]);
    for (const p of pieces) {
      expect(p.from_phase).toBeUndefined();
      expect(decideIterationStart({ task: p, stateHasIntent: false })).toEqual({ kind: "fresh" });
      expect(splitEligibility(p, [parent, ...pieces])).toMatchObject({ kind: "skip", visible: false });
    }
  });
});

describe("intakeTasks — paralel çalışma ayarı", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "mycl-msg-pieces-"));
    runCliMock.mockReset();
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("açık: iki iş bir üst işin parçaları olarak tek yazımda eklenir (önce parçalar); bölme denetim kaydına yazılır", async () => {
    runCliMock.mockResolvedValue(split(TWO));
    const r = await intakeTasks(ON, root, MESSAGE);
    expect(r.matchedExisting).toBe(0);
    expect(r.enqueued.map((t) => t.piece_index)).toEqual([1, 2]);
    const items = await readTasks(root);
    const parent = items.find((t) => t.status === "split")!;
    expect(parent.text).toBe(MESSAGE);
    expect(parent.piece_count).toBe(2);
    const pieces = items.filter((t) => t.parent_id === parent.id);
    expect(pieces.map((t) => t.text)).toEqual(TWO.map((t) => t.text));
    for (const p of pieces) {
      expect(p.piece_count).toBe(2);
      // Prompt 270: çok işli ileti — Faz 1 parçanın kendi metnini ve kısıtları için iletinin tamamını görür.
      expect(p.source_text).toBe(splitPieceIntent(p.text, MESSAGE));
    }
    const raw = (await readFile(join(root, ".mycl", "task-queue.jsonl"), "utf-8")).trim().split("\n");
    expect(raw).toHaveLength(3);
    expect(JSON.parse(raw[2]!).id).toBe(parent.id); // üst iş en sonda: dosyada üst iş varsa parçaları da vardır
    expect(nextPendingTask(items)?.id).toBe(pieces[0]!.id);
    expect(hasRunnablePiece(items)).toBe(true); // parça olmayan işlerin eski kümesi bu işleri almaz
    const audit = await readFile(join(root, ".mycl", "audit.log"), "utf-8");
    expect(audit).toContain('"event":"work-split"');
    expect(audit).toContain(`ileti bölündü: parent=${parent.id} parca=2`);
  });

  it("kapalı: bugünkü gibi iki ayrı iş; üst iş ve parça alanı yok", async () => {
    runCliMock.mockResolvedValue(split(TWO));
    const r = await intakeTasks(OFF, root, MESSAGE);
    expect(r.enqueued).toHaveLength(2);
    const items = await readTasks(root);
    expect(items.map((t) => t.text)).toEqual(TWO.map((t) => t.text));
    for (const t of items) {
      expect(t.status).toBe("pending");
      expect(t.parent_id).toBeUndefined();
      expect(t.piece_count).toBeUndefined();
    }
  });

  it("açık ama tek iş: bugünkü tek kayıt, kullanıcının kendi metniyle (bölme kararı Faz 2'de verilir)", async () => {
    runCliMock.mockResolvedValue(split([TWO[0]!]));
    const r = await intakeTasks(ON, root, MESSAGE);
    expect(r.enqueued).toHaveLength(1);
    const items = await readTasks(root);
    expect(items).toHaveLength(1);
    expect(items[0]!.parent_id).toBeUndefined();
    expect(items[0]!.source_text).toBe(MESSAGE);
  });

  it("açık: işlerden biri kuyrukta zaten varsa kalan tek iş parça olmaz", async () => {
    await appendTask(root, { id: "old", ts: 1, text: TWO[1]!.text, priority: 1, status: "pending", source: "auto" });
    runCliMock.mockResolvedValue(split([TWO[0]!, { ...TWO[1]!, already_queued: true }]));
    const r = await intakeTasks(ON, root, MESSAGE);
    expect(r.enqueued).toHaveLength(1);
    expect(r.matchedExisting).toBe(1);
    expect((await readTasks(root)).every((t) => t.parent_id === undefined && t.status !== "split")).toBe(true);
  });
});

describe("nextPendingTask — iletinin parçaları önceden bekleyen işlerin önüne geçmez", () => {
  const older: TaskQueueItem = { id: "o", ts: 10, text: "önceki iş", status: "pending", priority: 1 };
  const parent: TaskQueueItem = { id: "m", ts: 5000, text: "ileti", status: "split", piece_count: 2, priority: 1 };
  const p1: TaskQueueItem = { id: "a", ts: 5001, text: "a", status: "pending", parent_id: "m", piece_index: 1, piece_count: 2, priority: 1 };
  const p2: TaskQueueItem = { id: "b", ts: 5002, text: "b", status: "pending", parent_id: "m", piece_index: 2, piece_count: 2, priority: 2 };

  it("üst iş başlamadan öncelik ve eklenme sırası (bugünkü sıra); ilk parça başlayınca kalan parça öne geçer", () => {
    expect(nextPendingTask([older, parent, p1, p2])?.id).toBe("o");
    expect(nextPendingTask([{ ...older, status: "done" }, parent, p1, p2])?.id).toBe("a");
    expect(nextPendingTask([older, { ...parent, started_at: 6000 }, { ...p1, status: "done" }, p2])?.id).toBe("b");
  });

  it("Prompt 194'ün parçası (üst işi koşmuştu) ve üst işi kuyrukta olmayan parça bugünkü gibi öndedir", () => {
    expect(nextPendingTask([older, { ...parent, started_at: 4000 }, p1, p2])?.id).toBe("a");
    expect(nextPendingTask([older, p1, p2])?.id).toBe("a");
  });
});

describe("akışa bağlantı", () => {
  const src = codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8"));
  const fnBody = (name: string): string => {
    const at = src.indexOf(`async function ${name}(`);
    return src.slice(at, src.indexOf("async function ", at + 10));
  };

  it("ilk parça başlayınca üst işin başlangıcı yazılır (kalan parçalar öne geçer)", () => {
    const start = fnBody("startNextPendingTask");
    const running = start.indexOf('status: "running",');
    const stamp = start.indexOf("await patchTask(root, nextParent.id, { started_at: Date.now() })");
    expect(running).toBeGreaterThan(-1);
    expect(stamp).toBeGreaterThan(running);
    expect(start).toContain("if (nextParent && nextParent.started_at === undefined) {");
  });

  it("parça kümesi kurulamazsa nedeni denetim kaydına ve sohbete yazılır; eski küme de kayda yazar", () => {
    const skip = fnBody("pieceBatchSkip");
    expect(skip).toContain('event: "piece-batch-skip"');
    expect(skip).toContain("için paralel küme kurulmadı: ${reason}");
    const form = fnBody("formPieceBatch");
    expect(form).toContain(
      'if (later.length === 0) { await pieceBatchSkip(root, task, "kümeye girecek sonraki bekleyen iş parçası yok"); return null; }',
    );
    expect(form).toContain('await pieceBatchSkip(root, task, "proje bir git deposu değil");');
    expect(form).toContain("if (!members) { await pieceBatchSkip(");
    expect(form).not.toContain("batchSkipNotice(");
    const plan = fnBody("planPieceBatch");
    expect(plan).toContain('await pieceBatchSkip(root, task, "parça bu oturumda paralel kümeden çıkmıştı");');
    expect(plan).toContain("await pieceBatchSkip(root, undefined, `iş kuyruğu okunamadı (");
    expect(fnBody("batchSkipNotice")).toContain('event: "task-batch-skip"');
  });

  it("iletinin parçalarında genel 📥 satırı yazılmaz (satırı ileti girişi yazar); parçanın tahmini başlangıç fazına göre", () => {
    expect(fnBody("driveWorkQueue")).toContain("if (enqueued.length > 1 && enqueued.some((t) => t.parent_id === undefined)) {");
    expect(src).toContain("const pieceFrom = queued?.parent_id !== undefined ? queued.from_phase : undefined;");
  });

  it("parçalar yazılamazsa işler bugünkü gibi ayrı eklenir; küme kurulamayacağı kayda ve sohbete yazılır", () => {
    const intake = codeText(readFileSync(new URL("../src/task-queue/intake.ts", import.meta.url), "utf-8"));
    const body = intake.slice(intake.indexOf("async function enqueueMessagePieces("));
    expect(body).toContain("const written = after.some((t) => t.id === parent.id);");
    expect(body).toContain("for (const it of items) if (!present.has(it.id)) await appendTask(projectRoot, it);");
    expect(body).toContain("`küme kurulamadı: ileti parçaları kuyruğa yazılamadı, işler ayrı eklendi (");
    expect(body).toContain("paralel küme kurulamayacak, işler sırayla koşacak.");
    // Ayar kapalıyken her iş bugünkü gibi bulunduğu anda eklenir.
    expect(intake).toContain("if (!asPieces) await appendTask(projectRoot, item);");
    expect(intake).toContain("const asPieces = config.features?.parallel_task_batching === true;");
  });
});
