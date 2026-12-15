// Prompt 260: onay kartının revize görünümü. Kartın durumu saf fonksiyonlardadır (src/components/askqRevise.ts); bu test aynı
// fonksiyonlarla kullanıcının yolunu yürür, kartın ve görünümün o fonksiyonlara bağlandığını kaynak metninden sınar
// (depoda arayüz için DOM test düzeneği yok).

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { codeText } from "./helpers/source-text.js";
import {
  EMPTY_REVISE_DRAFT,
  addQuote,
  canSendRevise,
  hasEmptyQuoteNote,
  optionAction,
  removeQuote,
  reviseNotesOf,
  setGeneralNote,
  setQuoteNote,
} from "../../src/components/askqRevise.ts";

const ui = (rel: string): string => codeText(readFileSync(new URL(rel, import.meta.url), "utf-8"));
const DOC = { title: ".mycl/spec.md", text: "# Spec\n- AC1: giriş\n- AC2: çıkış", revise_option: "Revize" };

describe("revize görünümü: kullanıcının yolu", () => {
  it("Revize'ye basınca cevap gitmez, görünüm açılır; öteki seçenekler ve belgesiz soru bugünkü gibi gider", () => {
    expect(optionAction("Revize", DOC)).toBe("open-revise");
    expect(optionAction("Onayla", DOC)).toBe("answer");
    expect(optionAction("İptal", DOC)).toBe("answer");
    expect(optionAction("Revize", undefined)).toBe("answer"); // belge alanı yok: eski istemci gibi tek tıkla gider (E yolu)
  });

  it("iki alıntı birikir, hiçbiri eklenince gönderilmez; fikir yokken Gönder etkin değil", () => {
    let d = EMPTY_REVISE_DRAFT;
    expect(canSendRevise(d)).toBe(false); // hiçbir şey yazılmadı
    d = addQuote(d, "  - AC1: giriş \n");
    d = addQuote(d, "- AC2: çıkış");
    d = addQuote(d, "   "); // yalnız boşluk seçimi eklenmez
    expect(d.quotes.map((q) => q.quote)).toEqual(["- AC1: giriş", "- AC2: çıkış"]);
    expect(hasEmptyQuoteNote(d)).toBe(true);
    expect(canSendRevise(d)).toBe(false); // fikri boş alıntı gönderilmez
    d = setQuoteNote(d, 0, "AC1'i ikiye böl");
    expect(canSendRevise(d)).toBe(false); // ikinci alıntının fikri hâlâ boş
    d = setQuoteNote(d, 1, "AC2 kalksın");
    expect(canSendRevise(d)).toBe(true);
  });

  it("Gönder tek cevapta bütün notları sırayla yollar (alıntılar, sonra alıntısız genel fikir)", () => {
    let d = addQuote(addQuote(EMPTY_REVISE_DRAFT, "- AC1: giriş"), "- AC2: çıkış");
    d = setQuoteNote(setQuoteNote(d, 0, " AC1'i ikiye böl "), 1, "AC2 kalksın");
    d = setGeneralNote(d, "Başlıklar Türkçe kalsın");
    expect(reviseNotesOf(d)).toEqual([
      { quote: "- AC1: giriş", note: "AC1'i ikiye böl" },
      { quote: "- AC2: çıkış", note: "AC2 kalksın" },
      { note: "Başlıklar Türkçe kalsın" },
    ]);
  });

  it("alıntı silinebilir; yalnız genel fikirle de gönderilir", () => {
    let d = addQuote(EMPTY_REVISE_DRAFT, "- AC1: giriş");
    d = removeQuote(d, 0);
    expect(d.quotes).toEqual([]);
    expect(canSendRevise(d)).toBe(false);
    d = setGeneralNote(d, "Tamamını kısalt");
    expect(canSendRevise(d)).toBe(true);
    expect(reviseNotesOf(d)).toEqual([{ note: "Tamamını kısalt" }]);
  });
});

describe("kart ve görünüm saf duruma bağlı", () => {
  const card = ui("../../src/components/AskqCard.tsx");
  const view = ui("../../src/components/AskqReviseView.tsx");

  it("seçenek tıklaması revize seçeneğinde cevap göndermez, görünümü açar", () => {
    expect(card).toContain(
      'onClick={() => (optionAction(value, approvalDocument) === "open-revise" ? setReviseOpen(true) : onAnswer(value))}',
    );
  });

  it("Gönder tek cevap yollar (revize seçeneği + notlar); Vazgeç hiçbir şey yollamaz, seçeneklere döner", () => {
    expect(card).toContain("onSend={(notes) => onAnswer(approvalDocument.revise_option, notes)}");
    expect(card).toContain("onCancel={() => setReviseOpen(false)}");
    expect(view).toContain("disabled={!canSendRevise(draft)} onClick={() => onSend(reviseNotesOf(draft))}");
    expect(view).toContain('data-testid="askq-revise-cancel" onClick={onCancel}');
    expect((view.match(/onSend\(/g) ?? []).length).toBe(1);
  });

  it("belgenin tamamı var olan renderMarkdown ile gösterilir; Alıntıla yalnız seçim varken çıkar; metinler i18n'den", () => {
    expect(view).toContain("{renderMarkdown(doc.text)}");
    expect(view).toContain('selection.trim() !== "" && (');
    expect(view).toContain("onClick={quoteSelection}");
    expect(view).toContain('t("askq.revise.quote")');
    expect(view).toContain('t("askq.revise.send")');
    expect(view).toContain('t("askq.revise.cancel")');
  });

  it("revize metinleri Türkçe ve İngilizce sözlükte var", () => {
    const i18n = readFileSync(new URL("../../src/i18n.ts", import.meta.url), "utf-8");
    for (const key of ["heading", "help", "quote", "quoted", "note_placeholder", "remove", "general_note", "general_placeholder", "empty_quote_hint", "send", "cancel"]) {
      expect(i18n.split(`"askq.revise.${key}":`).length - 1).toBe(2); // tr + en
    }
  });

  it("cevap arayüzden revise_notes alanıyla tek iletide gider; kart soru kimliği başına yenilenir", () => {
    const app = ui("../../src/App.tsx");
    expect(app).toContain('void orch.send({ kind: "askq_answer", data: { id, selected, revise_notes: notes } });');
    expect(app).toContain("approval_document: d.approval_document,");
    const chat = ui("../../src/components/ChatPanel.tsx");
    expect(chat).toContain("<PendingAskqCard key={`pending-askq-${pendingAskq.id}`} askq={pendingAskq} onAnswer={onAskqAnswer} />");
    expect(chat).toContain("approvalDocument={askq.approval_document}");
    expect(chat).toContain("onAnswer={(sel, notes) => onAnswer(askq.id, sel, notes)}");
  });
});
