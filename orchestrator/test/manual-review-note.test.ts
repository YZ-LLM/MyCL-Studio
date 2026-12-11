// Prompt 235: MyCL'in kendi yazdığı "elle incele" notu kuyrukta görünür kalır ama kendiliğinden başlamaz; döngü kırıcı kuyruk
// işi varken ayrı not açmaz (neden işin `last_fail` alanına), iletisi kuyruğun gerçekte yapacağını söyler; kullanıcı "dur —
// elle inceleyeceğim" deyince o anki iş kendiliğinden yeniden başlamaz (var olan noAutoRetry).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codeText, oneLine } from "./helpers/source-text.js";
import { appendTask, loopBreakQueueMessage, manualReviewNote, nextPendingTask, readTasks } from "../src/task-queue/store.js";
import { MAX_TASK_AUTO_RETRIES, type TaskQueueItem } from "../src/task-queue/types.js";

let root = "";
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "mycl-note-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const user = (id: string, ts: number): TaskQueueItem => ({ id, ts, text: `kullanıcı işi ${id}`, status: "pending", source: "manual" });

describe("not kendiliğinden başlamaz, listede görünür", () => {
  it("not deneme tavanında bekleyen iştir (var olan kural); yeni alan ya da durum yok", () => {
    expect(manualReviewNote("n1", 5, "Faz 8 … (elle incele): x")).toEqual({
      id: "n1",
      ts: 5,
      text: "Faz 8 … (elle incele): x",
      status: "pending",
      source: "manual",
      attempts: MAX_TASK_AUTO_RETRIES,
    });
  });

  it("nextPendingTask notu seçmez, kullanıcının eklediği işi seçer; yalnız not varken iş yok", async () => {
    await appendTask(root, manualReviewNote("n1", 1, "Faz 8 art arda 3 kez geçemedi + testler yeşil değil (elle incele): old test changed"));
    await appendTask(root, manualReviewNote("n2", 2, "Faz 9 güvenlik bulgusu (elle inceleme): x"));
    await appendTask(root, manualReviewNote("n3", 3, "Faz 8 hatası (kullanıcı elle inceleyecek): y"));
    let items = await readTasks(root);
    expect(nextPendingTask(items)).toBeNull();
    // listede bekleyen olarak görünür (kaybolmaz)
    expect(items.map((t) => [t.id, t.status])).toEqual([
      ["n1", "pending"],
      ["n2", "pending"],
      ["n3", "pending"],
    ]);
    await appendTask(root, user("u1", 4));
    items = await readTasks(root);
    expect(nextPendingTask(items)?.id).toBe("u1");
  });
});

describe("döngü kırıcının iletisi kuyruğun gerçekte yapacağını söyler", () => {
  it("hak varsa kaçıncı denemeyle baştan yeniden denenecek; hak bittiyse listede bekler; kesintide deneme sayılmaz", () => {
    const first = loopBreakQueueMessage(8, 3, 0, false);
    expect(first).toContain("ayrı not açmadım");
    expect(first).toContain(`İş kuyruğa dönüp baştan yeniden denenecek (2. deneme, en çok ${MAX_TASK_AUTO_RETRIES})`);
    expect(first).not.toContain("durdurdum");
    expect(loopBreakQueueMessage(8, 3, 1, false)).toContain("(3. deneme, en çok 3)");
    const last = loopBreakQueueMessage(8, 3, 2, false);
    expect(last).toContain("Deneme hakkı bitti (3/3): iş listede bekliyor, kendiliğinden başlamayacak");
    expect(loopBreakQueueMessage(8, 3, 1, true)).toContain("bu koşu deneme sayılmıyor");
  });
});

describe("bağlantı (kaynak)", () => {
  const src = oneLine(codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8")));

  it("notu yazan üç yer aynı yardımcıyı kullanır; elle yazılmış pending not kalmadı", () => {
    expect(src.split("manualReviewNote(randomUUID(), Date.now(),").length - 1).toBe(3);
    expect(src).not.toMatch(/text: `Faz \$\{[a-z.]+\} [^`]*elle incele[^`]*`, status: "pending", source: "manual", \}/);
  });

  it("döngü kırıcı: kuyruk işi varken ayrı not yok, neden _pendingStopReason ile last_fail'e; küme ya da kuyruk dışı akışta not", () => {
    const at = src.indexOf("if (otoCevap && !suiteGreen) {");
    const branch = src.slice(at, at + 1600);
    expect(branch).toContain("const queueTaskId = runtime.currentTaskId; if (queueTaskId && !runtime.currentBatch) { _pendingStopReason = loopNote;");
    expect(branch.indexOf("return; }")).toBeLessThan(branch.indexOf("await appendTask(runtime.state.project_root, manualReviewNote("));
    expect(src).toContain('const stopReason = _pendingStopReason ?? "pipeline iş tamamlanmadan durdu (terminal hata/kesinti)";');
  });

  it("kullanıcı 'dur' deyince o anki iş noAutoRetry ile durur (iki akış); bayrak uzlaştırmada returnTaskToPending'e gider", () => {
    expect(src.split("const stoppedTask = holdCurrentTaskForManualReview(").length - 1).toBe(2);
    expect(src).toContain("if (!runtime.currentTaskId && !runtime.currentBatch) return false; _pendingNoAutoRetry = `${why} (kullanıcı durdurdu)`;");
    expect(src).toContain("await returnTaskToPending(root, id, stopReason, { noAutoRetry });");
    expect(src).toContain('typeof opts.noAutoRetry === "string" ? `⏸️ İş durdu: ${opts.noAutoRetry} — kuyrukta bekliyor, otomatik olarak yeniden KOŞMAYACAK.');
    // askq cevabından sonra uzlaştırma koşar (o anki işi kuyruğa döndüren yol)
    expect(src).toContain("await handleAskqAnswer(String(d?.id ?? \"\"), selected);");
  });
});
