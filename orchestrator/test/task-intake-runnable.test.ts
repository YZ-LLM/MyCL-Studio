// Prompt 188 (deneme 161): var olan projenin kuyruğunda tek iş vardı, deneme tavanına ulaşmış ilk kurulum işi. Kullanıcı yeni
// bir istek yazdı; iş bölücü onu bu işle "aynı" saydı (`already_queued:true`), istek yutuldu ve hiçbir iş başlamadı. Bölücü
// artık yalnız KOŞABİLİR bekleyen işleri görür; tavandaki işle eşleşme yalnız kesin kelime benzerliğiyle (0,7) olur.

import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { runCliMock } = vi.hoisted(() => ({ runCliMock: vi.fn() }));
vi.mock("../src/cli-run.js", () => ({ runClaudeCli: runCliMock }));

import { MATCHED_TASK_NOT_STARTED, queuedBehindParkedMessage } from "../src/resume-decision.js";
import { intakeAndEnqueue, intakeTasks, textSimilarity } from "../src/task-queue/intake.js";
import { appendTask, nextPendingTask, patchTask, readTasks } from "../src/task-queue/store.js";
import { MAX_TASK_AUTO_RETRIES } from "../src/task-queue/types.js";
import { codeText } from "./helpers/source-text.js";

const config = { selected_models: {}, claude_code_flags: { effort: "high" } } as never;
const split = (tasks: Array<{ text: string; priority: number; already_queued?: boolean }>) => ({
  ok: true,
  text: JSON.stringify({ kind: "task_split", tasks }),
  toolUses: [],
  turns: 1,
});
/** Deneme 161'in kuyruğundaki tek iş (deneme tavanında). */
const CAPPED =
  "Veteriner randevu uygulamasını tek MVP olarak kur: hayvan ekleme, randevu formu/listeleme, çift randevu engeli, iptal; tarayıcı arayüzü + sunucuda SQLite, giriş yok, sunucu 3210 portunda.";
/** Deneme 161'de kullanıcının yeni isteği (bölücü bunu `already_queued:true` döndürdü). */
const NEW_REQUEST = "Randevu listesine hayvan adına göre arama kutusu ekle.";

async function seedCapped(root: string): Promise<void> {
  await appendTask(root, { id: "capped", ts: 1, text: CAPPED, priority: 1, status: "pending", source: "auto" });
  await patchTask(root, "capped", { attempts: MAX_TASK_AUTO_RETRIES, last_fail: "üç denemede tamamlanamadı" });
}
const splitterInput = (): string => (runCliMock.mock.calls[0]![0] as { userMessage: string }).userMessage;
const cappedAttempts = async (root: string): Promise<number | undefined> =>
  (await readTasks(root)).find((t) => t.id === "capped")?.attempts;

describe("iş alma: bölücü yalnız koşabilir bekleyen işleri görür (prompt 188)", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "mycl-intake-runnable-"));
    runCliMock.mockReset();
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("kuyrukta yalnız tavandaki iş → bölücüye giden iletide o işin metni yok; yeni istek eklenir", async () => {
    await seedCapped(root);
    runCliMock.mockResolvedValue(split([{ text: NEW_REQUEST, priority: 1, already_queued: false }]));
    const r = await intakeTasks(config, root, NEW_REQUEST);
    expect(splitterInput()).not.toContain(CAPPED);
    expect(splitterInput()).toContain("(Kuyrukta bekleyen iş yok.)");
    expect(r.enqueued.map((t) => t.text)).toEqual([NEW_REQUEST]);
    expect(r.matchedExisting).toBe(0);
    // Tavandaki iş "Tekrar Dene" için kuyrukta kalır.
    expect(await cappedAttempts(root)).toBe(MAX_TASK_AUTO_RETRIES);
  });

  it("deneme 161: koşabilir bekleyen iş yokken already_queued:true → işaret yok sayılır, iş eklenir ve sıradaki iş odur", async () => {
    expect(textSimilarity(CAPPED, NEW_REQUEST)).toBeLessThan(0.5);
    await seedCapped(root);
    runCliMock.mockResolvedValue(split([{ text: NEW_REQUEST, priority: 1, already_queued: true }]));
    const added = await intakeAndEnqueue(config, root, NEW_REQUEST);
    expect(added.map((t) => t.text)).toEqual([NEW_REQUEST]);
    expect(nextPendingTask(await readTasks(root))?.text).toBe(NEW_REQUEST);
    expect(await cappedAttempts(root)).toBe(MAX_TASK_AUTO_RETRIES);
  });

  it("boş kuyrukta already_queued:true → işaret yok sayılır, iş eklenir", async () => {
    runCliMock.mockResolvedValue(split([{ text: NEW_REQUEST, priority: 1, already_queued: true }]));
    const r = await intakeTasks(config, root, NEW_REQUEST);
    expect(r.enqueued).toHaveLength(1);
    expect(r.matchedExisting).toBe(0);
  });

  it("tavandaki işe benzerliği 0,5 ile 0,7 arası, bölücü 'aynı' dese de → yeni iş; tavandaki iş canlanmaz (bilerek)", async () => {
    const MID =
      "Veteriner randevu uygulamasını kur: hayvan ekleme, randevu formu ve listeleme, çift randevu engeli, iptal; sunucuda SQLite, giriş yok.";
    expect(textSimilarity(CAPPED, MID)).toBeGreaterThan(0.5);
    expect(textSimilarity(CAPPED, MID)).toBeLessThanOrEqual(0.7);
    await seedCapped(root);
    runCliMock.mockResolvedValue(split([{ text: MID, priority: 1, already_queued: true }]));
    const r = await intakeTasks(config, root, MID);
    expect(r.enqueued.map((t) => t.text)).toEqual([MID]);
    expect(r.matchedExisting).toBe(0);
    expect(await cappedAttempts(root)).toBe(MAX_TASK_AUTO_RETRIES);
  });

  it("tavandaki işle neredeyse aynı metin (benzerlik 0,7 üstü) → eklenmez, iş canlandırılır", async () => {
    const NEAR = `${CAPPED} Lütfen.`;
    expect(textSimilarity(CAPPED, NEAR)).toBeGreaterThan(0.7);
    await seedCapped(root);
    runCliMock.mockResolvedValue(split([{ text: NEAR, priority: 1, already_queued: false }]));
    const r = await intakeTasks(config, root, NEAR);
    expect(r.enqueued).toHaveLength(0);
    expect(r.matchedExisting).toBe(1);
    const items = await readTasks(root);
    expect(items).toHaveLength(1);
    expect(items[0]!.attempts).toBe(0);
    expect(items[0]!.last_fail).toContain("yeni talimat");
    expect(nextPendingTask(items)?.id).toBe("capped");
  });

  it("koşabilir işe karşı already_queued:true → eklenmez; bölücü koşabilir işi görür, tavandakini görmez", async () => {
    await seedCapped(root);
    await appendTask(root, { id: "runnable", ts: 2, text: NEW_REQUEST, priority: 1, status: "pending", source: "auto" });
    const PARAPHRASE = "Randevu listesinde hayvanın adıyla arama yapılabilsin.";
    runCliMock.mockResolvedValue(split([{ text: PARAPHRASE, priority: 1, already_queued: true }]));
    const r = await intakeTasks(config, root, PARAPHRASE);
    expect(splitterInput()).toContain(NEW_REQUEST);
    expect(splitterInput()).not.toContain(CAPPED);
    expect(r.enqueued).toHaveLength(0);
    expect(r.matchedExisting).toBe(1);
    expect(await readTasks(root)).toHaveLength(2);
    expect(await cappedAttempts(root)).toBe(MAX_TASK_AUTO_RETRIES);
  });
});

describe("kuyruk sürücüsü: iletideki işlerin hepsi var olan işlerle eşleşince de kuyruk sürülür (prompt 188)", () => {
  it("parkta bekleyen akış varken ileti 'eklendi' demez, sıranın bekleyen işe geleceğini söyler; varsayılan ileti aynı", () => {
    expect(queuedBehindParkedMessage(0, null, true)).toBe(
      "📥 İletindeki iş kuyrukta zaten bekliyor (yeniden eklenmedi) — çalışan iş bitince sırası gelecek.",
    );
    for (const waiting of ["ui-review", "env-block"] as const) {
      const m = queuedBehindParkedMessage(0, waiting, true);
      expect(m).toContain("sıra bekleyen işe gelir");
      expect(m).not.toContain("kuyruğa eklendi");
    }
    expect(queuedBehindParkedMessage(1, "ui-review")).toContain("sıra yeni işe gelir");
    expect(queuedBehindParkedMessage(1, "env-block")).toContain(
      "verip `devam` yazarsan akış kaldığı fazdan sürer ve sıra yeni işe gelir; işi durdurmak için `iptal` yaz.",
    );
    expect(MATCHED_TASK_NOT_STARTED).toContain("Tekrar Dene");
  });

  it("kablolama: eşleşen işlerde de aynı korumalar ve startNextPendingTask; iş çıkmayan iletide bugünkü dönüş", () => {
    const src = codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8"));
    expect(src).toContain("const { enqueued, matchedExisting } = await intakeTasks(runtime.config, root, rawText);");
    expect(src).toContain(
      "const matchedOnly = enqueued.length === 0 && matchedExisting > 0; " +
        'if (enqueued.length === 0 && !matchedOnly) { if (noTaskNotice) emitChatMessage("system", noTaskNotice); return; } ' +
        "_drainActive = true;",
    );
    expect(src).toContain(
      "if (runtime.currentTaskId || flowRunningElsewhere() || runtime.state.pending_env_block) { " +
        "const waiting = parkWaitingKind(runtime.state, getActiveAskq() !== null); " +
        'emitChatMessage("system", queuedBehindParkedMessage(enqueued.length, waiting, matchedOnly)); return; }',
    );
    expect(src).toContain(
      'const started = await startNextPendingTask(); if (!started && matchedOnly) emitChatMessage("system", MATCHED_TASK_NOT_STARTED); }',
    );
    // Faz 6 bileşik iletisi yalnız kuyruğa ekler (başlatmaz): aynen.
    expect(src).toContain("await intakeAndEnqueue(runtime.config, runtime.state.project_root, text, { keepSourceText: false });");
  });
});
