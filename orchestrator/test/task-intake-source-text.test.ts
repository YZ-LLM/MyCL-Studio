// Prompt 97 (koşu 75): kullanıcı "Python ile bir REST API istiyorum: …" yazdı; iş ayrıştırmasının kısaltması "Python"u
// düşürdü, Faz 1 yalnız kısaltmayı gördü, ürün Node ile teslim edildi. Tek işlik mesajda Faz 1 kullanıcının kendi metnini görür.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { runCliMock } = vi.hoisted(() => ({ runCliMock: vi.fn() }));
vi.mock("../src/cli-run.js", () => ({ runClaudeCli: runCliMock }));

import { intakeAndEnqueue } from "../src/task-queue/intake.js";
import { appendTask, readTasks, taskIntentText } from "../src/task-queue/store.js";

const config = { selected_models: {}, claude_code_flags: { effort: "high" } } as never;
const split = (tasks: Array<{ text: string; priority: number; already_queued?: boolean }>) => ({
  ok: true,
  text: JSON.stringify({ kind: "task_split", tasks }),
  toolUses: [],
  turns: 1,
});
const RAW = "  Python ile bir REST API istiyorum: kişisel not defteri. Notlar SQLite'ta dursun, giriş yok.  ";

describe("intakeAndEnqueue — source_text (kullanıcının kendi metni)", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "mycl-intake-src-"));
    runCliMock.mockReset();
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("tek işlik bölme → source_text ham mesaja eşit (kırpılmış), text kısaltma olarak kalır", async () => {
    runCliMock.mockResolvedValue(split([{ text: "SQLite tabanlı not defteri REST API, girişsiz.", priority: 1 }]));
    const [item] = await intakeAndEnqueue(config, root, RAW);
    expect(item!.text).toBe("SQLite tabanlı not defteri REST API, girişsiz.");
    expect(item!.source_text).toBe(RAW.trim());
    const [back] = await readTasks(root); // kayıttan geri okununca da korunur
    expect(back!.source_text).toBe(RAW.trim());
    expect(taskIntentText(back!)).toBe(RAW.trim());
  });

  it("çok işlik bölme → source_text yok (ham mesaj öteki işleri de içerir)", async () => {
    runCliMock.mockResolvedValue(
      split([
        { text: "Giriş sayfası hatasını düzelt.", priority: 1 },
        { text: "Ayarlar sayfasına karanlık kip ekle.", priority: 2 },
      ]),
    );
    const items = await intakeAndEnqueue(config, root, "giriş bozuk, bir de karanlık kip ekle");
    expect(items).toHaveLength(2);
    for (const it of items) expect(it.source_text).toBeUndefined();
  });

  it("bölme başarısız → tek iş, text ve source_text ham metin", async () => {
    runCliMock.mockResolvedValue({ ok: false, error: "boom", text: "", toolUses: [], turns: 0 });
    const [item] = await intakeAndEnqueue(config, root, RAW);
    expect(item!.text).toBe(RAW.trim());
    expect(item!.source_text).toBe(RAW.trim());
  });

  it("Faz 6 bileşik mesaj (keepSourceText:false) → tek iş olsa da source_text yazılmaz", async () => {
    runCliMock.mockResolvedValue({ ok: false, error: "boom", text: "", toolUses: [], turns: 0 });
    const [item] = await intakeAndEnqueue(config, root, RAW, { keepSourceText: false });
    expect(item!.source_text).toBeUndefined();
  });
});

describe("taskIntentText — yinelemenin Faz 1 girdisi", () => {
  it("source_text varken onu, yokken text'i kullanır (eski kayıtlar)", async () => {
    expect(taskIntentText({ text: "kısa", source_text: "Python ile … tam metin" })).toBe("Python ile … tam metin");
    expect(taskIntentText({ text: "kısa" })).toBe("kısa");
    expect(taskIntentText({ text: "kısa", source_text: "   " })).toBe("kısa");
  });
  it("sistem işi (source_text yazılmaz) görünen metinle çalışır", async () => {
    const root = await mkdtemp(join(tmpdir(), "mycl-intake-sys-"));
    try {
      await appendTask(root, { id: "s", ts: 1, text: "güvenlik bulgusu", status: "pending", source: "security" });
      const [t] = await readTasks(root);
      expect(t!.source_text).toBeUndefined();
      expect(taskIntentText(t!)).toBe("güvenlik bulgusu");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
