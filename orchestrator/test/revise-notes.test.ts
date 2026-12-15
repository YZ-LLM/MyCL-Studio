// Prompt 260: onay sorusunda "Revize" — notların ajana aynen gitmesi (D), notsuz revizede "Ne değişsin?" (E), revizeden sonra
// değişmeyen belgenin görünmesi (F), protokol alanları ve iki taraftaki tip aynası.

import { readFileSync } from "node:fs";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { codeText } from "./helpers/source-text.js";

vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: vi.fn(),
}));
vi.mock("../src/audit.js", async (orig) => ({
  ...(await orig<typeof import("../src/audit.js")>()),
  appendAudit: vi.fn(async () => {}),
}));

import { emitChatMessage } from "../src/ipc.js";
import { appendAudit } from "../src/audit.js";
import {
  REVISE_QUESTION_TR,
  REVISE_UNCHANGED_TR,
  ReviseRound,
  buildReviseMessage,
  collectReviseNotes,
  makeApprovalDocument,
  parseReviseNotes,
  stashReviseNotes,
  summaryDocumentTitle,
  takeReviseNotes,
} from "../src/revise-notes.js";

const src = (rel: string): string => readFileSync(new URL(rel, import.meta.url), "utf-8");

beforeEach(() => {
  vi.mocked(emitChatMessage).mockClear();
  vi.mocked(appendAudit).mockClear();
  takeReviseNotes(null); // yuvayı boşalt (testler arası sızıntı yok)
});

describe("buildReviseMessage (D: tek saf fonksiyon)", () => {
  it("alıntı ve fikirleri kullanıcının sırasıyla, kelimesi kelimesine taşır; alıntısız not genel fikirdir", () => {
    const long = "uzun ".repeat(2000).trim();
    const msg = buildReviseMessage(
      [
        { quote: "## Kabul ölçütleri\n- AC1: giriş", note: "AC1'i ikiye böl: şifre ve e-posta ayrı olsun" },
        { note: "Genel: başlıklar Türkçe kalsın — çevirme" },
        { quote: 'özel <karakter> & "tırnak"', note: long },
      ],
      "Then call write_spec with the whole updated document.",
    );
    const first = msg.indexOf("AC1'i ikiye böl");
    const second = msg.indexOf("Genel: başlıklar Türkçe kalsın — çevirme");
    const third = msg.indexOf('özel <karakter> & "tırnak"');
    expect(first).toBeGreaterThan(0);
    expect(second).toBeGreaterThan(first);
    expect(third).toBeGreaterThan(second);
    expect(msg).toContain("## Kabul ölçütleri\n- AC1: giriş"); // alıntı satır sonlarıyla aynen
    expect(msg).toContain(long); // kısaltma yok
    expect(msg).toContain("2. General note (no quote):");
    expect(msg).toContain("Change ONLY the places these notes point to");
    expect(msg).toContain("Keep everything else in the document exactly as it is.");
    expect(msg).toContain("rewrite the WHOLE document");
    expect(msg.endsWith("Then call write_spec with the whole updated document.")).toBe(true);
  });

  it("not yoksa hata: notsuz revize ajana gitmez", () => {
    expect(() => buildReviseMessage([], "x")).toThrow();
  });
});

describe("parseReviseNotes (C: askq_answer.revise_notes)", () => {
  it("geçerli liste aynen alınır; boş alıntı alıntısız sayılır", () => {
    expect(parseReviseNotes([{ quote: "a", note: "b" }, { note: "c" }, { quote: "  ", note: "d" }])).toEqual([
      { quote: "a", note: "b" },
      { note: "c" },
      { note: "d" },
    ]);
  });

  it("alan yoksa, boşsa ya da bir öğe geçersizse hiçbiri alınmaz (E yolu sorar)", () => {
    expect(parseReviseNotes(undefined)).toBeUndefined();
    expect(parseReviseNotes([])).toBeUndefined();
    expect(parseReviseNotes("not")).toBeUndefined();
    expect(parseReviseNotes([{ note: "iyi" }, { note: "   " }])).toBeUndefined();
    expect(parseReviseNotes([{ quote: 5, note: "x" }])).toBeUndefined();
  });
});

describe("not yuvası (IPC kaydı → onay yeri)", () => {
  it("notlar yalnız aynı sorunun kimliğiyle alınır; her alışta yuva boşalır", () => {
    stashReviseNotes("q1", [{ note: "n" }]);
    expect(takeReviseNotes("q2")).toBeUndefined();
    expect(takeReviseNotes("q1")).toBeUndefined(); // yanlış kimlikle alış yuvayı boşalttı
    stashReviseNotes("q1", [{ note: "n" }]);
    expect(takeReviseNotes("q1")).toEqual([{ note: "n" }]);
    expect(takeReviseNotes("q1")).toBeUndefined();
  });
});

describe("collectReviseNotes (E: notsuz revize sessiz kalmaz)", () => {
  it("arayüz notları varsa soru sorulmaz", async () => {
    stashReviseNotes("q1", [{ quote: "x", note: "y" }]);
    const ask = vi.fn(async () => "kullanılmaz");
    expect(await collectReviseNotes("q1", ask)).toEqual([{ quote: "x", note: "y" }]);
    expect(ask).not.toHaveBeenCalled();
  });

  it("not yoksa 'Ne değişsin?' sorulur, cevap tek genel not olur; boş cevap soruyu yineler", async () => {
    const answers = ["", "   ", "Tabloya tarih sütunu ekle"];
    const ask = vi.fn(async () => answers.shift()!);
    expect(await collectReviseNotes("q1", ask)).toEqual([{ note: "Tabloya tarih sütunu ekle" }]);
    expect(ask).toHaveBeenCalledTimes(3);
    expect(ask).toHaveBeenCalledWith(REVISE_QUESTION_TR);
  });

  it("başka sorunun notu kullanılmaz (soru sorulur)", async () => {
    stashReviseNotes("başka", [{ note: "yanlış" }]);
    const ask = vi.fn(async () => "doğru");
    expect(await collectReviseNotes("q1", ask)).toEqual([{ note: "doğru" }]);
  });
});

describe("ReviseRound (F: değişmeyen belge görünür)", () => {
  it("revizeden sonra sha aynıysa görünür satır ve revise-no-change kaydı; soru yine sorulur (kapı değil)", async () => {
    const round = new ReviseRound();
    round.revised("abc");
    await round.reportIfUnchanged("abc", "/tmp/p", 4);
    expect(vi.mocked(emitChatMessage)).toHaveBeenCalledWith("system", expect.stringContaining(REVISE_UNCHANGED_TR));
    expect(REVISE_UNCHANGED_TR).toBe("Belge değişmedi: istenen değişiklik uygulanmadı");
    expect(vi.mocked(appendAudit)).toHaveBeenCalledWith(
      "/tmp/p",
      expect.objectContaining({ event: "revise-no-change", phase: 4, detail: "sha256=abc" }),
    );
  });

  it("belge değiştiyse ya da bekleyen revize yoksa hiçbir şey yazılmaz; bildirim bir kez", async () => {
    const round = new ReviseRound();
    await round.reportIfUnchanged("abc", "/tmp/p", 4); // revize yok
    round.revised("abc");
    await round.reportIfUnchanged("def", "/tmp/p", 4); // değişti
    await round.reportIfUnchanged("def", "/tmp/p", 4); // bekleyen revize kalmadı
    expect(vi.mocked(emitChatMessage)).not.toHaveBeenCalled();
    expect(vi.mocked(appendAudit)).not.toHaveBeenCalled();
  });
});

describe("A: onay sorusunun belge alanı", () => {
  it("revize seçeneğinin etiketi sorunun kendi seçeneklerinden gelir", () => {
    expect(makeApprovalDocument("brief.md", "metin", ["Approve", "Revise", "Cancel"], ["Onayla", "Revize", "İptal"])).toEqual({
      title: "brief.md",
      text: "metin",
      revise_option: "Revize",
    });
    expect(() => makeApprovalDocument("t", "x", ["Approve"], ["Onayla"])).toThrow();
  });

  it("Faz 1/2 özetinin başlığı fazın adıyla kurulur", () => {
    expect(summaryDocumentTitle("phase-1")).toBe("Faz 1 özeti");
    expect(summaryDocumentTitle("phase-2")).toBe("Faz 2 özeti");
  });
});

describe("protokol ve kaynak bağları", () => {
  it("iki taraftaki tipler aynı alanları taşır (src/types/events.ts ↔ orchestrator/src/ipc.ts)", () => {
    // Yalnız arayüz bloğu ayıklanır: `codeText` düzenli ifade değişmezlerini tanımaz ve ipc.ts'teki ters tırnaklı
    // düzenli ifadeler (ör. /`[^`\n]+`/) dosyanın tamamında dize izlemesini kaydırır.
    const block = (text: string, name: string): string => {
      const start = text.indexOf(`export interface ${name} {`);
      expect(start).toBeGreaterThanOrEqual(0);
      return codeText(text.slice(start, text.indexOf("\n}", start) + 2)).trim();
    };
    const ui = src("../../src/types/events.ts");
    const orch = src("../src/ipc.ts");
    for (const text of [ui, orch]) {
      expect(block(text, "ApprovalDocument")).toBe(
        "export interface ApprovalDocument { title: string; text: string; revise_option: string; }",
      );
      expect(block(text, "ReviseNote")).toBe("export interface ReviseNote { quote?: string; note: string; }");
      expect(text).toContain("approval_document?: ApprovalDocument;");
    }
    expect(ui).toContain("revise_notes?: ReviseNote[]");
  });

  it("IPC kaydı notları cevabı işlemeden önce sorunun kimliğiyle bırakır", () => {
    const index = codeText(src("../src/index.ts"));
    const reg = index.slice(index.indexOf('ipcRouter.register("askq_answer"'));
    expect(reg.indexOf("stashReviseNotes(String(d?.id ?? \"\"), parseReviseNotes(d?.revise_notes));")).toBeGreaterThan(0);
    expect(reg.indexOf("stashReviseNotes(")).toBeLessThan(reg.indexOf("await handleAskqAnswer("));
  });

  it("dört revize yeri tek yardımcıyı çağırır; eski sabit cümleler kalmadı", () => {
    const files = [
      "../src/base/production-schema-controller.ts",
      "../src/base/production-schema-cli-backend.ts",
      "../src/base/qa-askq-controller.ts",
      "../src/base/qa-askq-cli-backend.ts",
    ].map((f) => codeText(src(f)));
    for (const text of files) {
      expect(text).toContain("buildReviseMessage(");
      expect(text).not.toContain("User asked to revise.");
      expect(text).not.toContain("The user requested a revision.");
    }
    // E: notlar her aile için kendi tek soru yolundan toplanır.
    expect(files[0]).toContain("collectReviseNotes(askqId, (q) => this.askOnce(q, [], true))");
    expect(files[2]).toContain("collectReviseNotes(approvalAskqId, (q) => this.askFreeText(toolUseId, q))");
    expect(files[3]).toContain("collectReviseNotes(this.lastAskqId, (q) => this.emitAndAwait(q, [], [], true, null, false, {}))");
  });
});
