// Prompt 97 (koşu 75): kullanıcı "Python ile bir REST API istiyorum: …" yazdı; iş ayrıştırmasının kısaltması "Python"u
// düşürdü, Faz 1 yalnız kısaltmayı gördü, ürün Node ile teslim edildi. Tek işlik mesajda Faz 1 kullanıcının kendi metnini görür.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { runCliMock } = vi.hoisted(() => ({ runCliMock: vi.fn() }));
vi.mock("../src/cli-run.js", () => ({ runClaudeCli: runCliMock }));

import { intakeAndEnqueue, SPLIT_PROMPT, splitPieceIntent } from "../src/task-queue/intake.js";
import { appendTask, readTasks, taskIntentText, taskOwnIntentText } from "../src/task-queue/store.js";
import { missingRequestValues } from "../src/phase-4.js";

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

  it("prompt 270: çok işlik bölme → her işte kendi metni başta, iletinin tamamı kısıtlar için ardında", async () => {
    runCliMock.mockResolvedValue(
      split([
        { text: "Giriş sayfası hatasını düzelt.", priority: 1 },
        { text: "Ayarlar sayfasına karanlık kip ekle.", priority: 2 },
      ]),
    );
    const msg = "giriş bozuk, bir de karanlık kip ekle";
    const items = await intakeAndEnqueue(config, root, msg);
    expect(items).toHaveLength(2); // bağımsız iki talep bugünkü gibi iki iş
    for (const it of items) {
      expect(it.source_text).toBe(splitPieceIntent(it.text, msg));
      expect(it.source_text!.startsWith(`${it.text}\n\n`)).toBe(true);
      expect(it.source_text).toContain(`"""\n${msg}\n"""`);
      expect(it.source_text).toContain("öteki işler ayrı işlerdir, bu işte yapılmaz");
    }
    const back = await readTasks(root); // kayıttan geri okununca da korunur
    expect(back.map((t) => taskIntentText(t))).toEqual(items.map((t) => t.source_text));
  });

  it("prompt 270 (deneme 286): ikinci parça yalnız kısıt cümlesiyse kısıtlar ilk işin Faz 1 girdisinde görünür", async () => {
    const msg286 =
      "Küçük bir ekip görev takip uygulaması yap: kullanıcı e-posta ve parola ile kayıt olup giriş yapar. " +
      "Tarayıcıdan kullanılan arayüz ve sunucuda SQLite olsun. Uygulama 3210 portunda çalışsın, 3001 kullanılmasın.";
    runCliMock.mockResolvedValue(
      split([
        { text: "Küçük bir ekip görev takip uygulaması yap: e-posta ve parola ile kayıt/giriş.", priority: 1 },
        { text: "Tarayıcıdan kullanılan arayüz olsun, sunucuda SQLite kullanılsın. Uygulama 3210 portunda çalışsın, 3001 kullanılmasın.", priority: 2 },
      ]),
    );
    const [first] = await intakeAndEnqueue(config, root, msg286);
    expect(first!.text).not.toContain("3210");
    const intent = taskIntentText(first!);
    for (const c of ["3210", "3001", "SQLite", "Tarayıcıdan kullanılan arayüz"]) expect(intent).toContain(c);
    // Prompt 268'in şartname denetimi (Faz 4 `userRequestText` = bu metin): 3210 şartnamede yoksa uyarı çıkar.
    expect(missingRequestValues(intent, "Görev takip uygulaması; sunucu 3001 kapısını kullanmaz.")).toEqual(["3210"]);
    expect(missingRequestValues(intent, "Uygulama 3210 kapısında çalışır; 3001 kullanılmaz.")).toEqual([]);
    expect(missingRequestValues(first!.text, "Görev takip uygulaması.")).toEqual([]); // eskiden: parçanın metni kısıtı taşımıyordu
  });

  it("prompt 270: bölme talimatı kısıt cümlesinin tek başına iş olmadığını deneme 286 örneğiyle söyler", () => {
    expect(SPLIT_PROMPT).toContain("KISIT İŞ DEĞİLDİR");
    expect(SPLIT_PROMPT).toContain("tek başına iş OLAMAZ; uygulandığı işin metnine eklenir");
    expect(SPLIT_PROMPT).toContain("deneme 286");
    expect(SPLIT_PROMPT).toContain("Uygulama 3210 portunda çalışsın, 3001 kullanılmasın.");
    // Bağımsız talepler bugünkü gibi bölünür (kural korunur).
    expect(SPLIT_PROMPT).toContain('Bölme YALNIZCA gerçekten ayrı, bağımsız talepler için');
  });

  it("prompt 270: taskOwnIntentText bölünen iletinin ekini atar; öteki işlerde taskIntentText ile aynı", () => {
    const piece = { text: "Giriş sayfası hatasını düzelt.", source_text: splitPieceIntent("Giriş sayfası hatasını düzelt.", "giriş bozuk, bir de karanlık kip ekle") };
    expect(taskOwnIntentText(piece)).toBe("Giriş sayfası hatasını düzelt.");
    expect(taskIntentText(piece)).toContain("karanlık kip");
    const single = { text: "kısa", source_text: "Python ile … tam metin" };
    expect(taskOwnIntentText(single)).toBe(taskIntentText(single));
    expect(taskOwnIntentText({ text: "yalnız metin" })).toBe("yalnız metin");
    const ownPiece = { text: "Parça A", source_text: "Parça A için özetin kendi kısmı" }; // Faz 2 iş parçası (prompt 194)
    expect(taskOwnIntentText(ownPiece)).toBe("Parça A için özetin kendi kısmı");
  });

  it("prompt 270: bağlam satırında rakam yok (268'in değer denetimi yalnız kullanıcının değerlerini sayar)", () => {
    const ctx = splitPieceIntent("", "").replace(/"""/g, "");
    expect(/\d/.test(ctx)).toBe(false);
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
