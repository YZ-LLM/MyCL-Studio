// AskqReviseView — onay sorusunda "Revize"ye basınca açılan görünüm (prompt 260). Belgenin tamamı okunur; kullanıcı bir yeri
// seçince "Alıntıla" düğmesi çıkar, alıntılar altlarındaki fikir kutularıyla BİRİKİR, alıntısız genel bir fikir kutusu da var.
// Hiçbiri eklenince gönderilmez: "Gönder" hepsini TEK cevapta yollar, "Vazgeç" hiçbir şey yollamadan üç seçeneğe döner.
// Durum saf fonksiyonlarla tutulur (askqRevise.ts); metinler src/i18n.ts'ten, renkler var olan CSS değişkenlerinden.

import { useEffect, useRef, useState } from "react";
import type { ApprovalDocument, ReviseNote } from "../types/events";
import { t } from "../i18n";
import { renderMarkdown } from "./GuideModal";
import {
  EMPTY_REVISE_DRAFT,
  addQuote,
  canSendRevise,
  hasEmptyQuoteNote,
  removeQuote,
  reviseNotesOf,
  setGeneralNote,
  setQuoteNote,
  type ReviseDraft,
} from "./askqRevise";

interface Props {
  doc: ApprovalDocument;
  /** Bütün notlar tek cevapta (en az bir fikir yazılmadan çağrılmaz). */
  onSend: (notes: ReviseNote[]) => void;
  /** Görünümü kapat; hiçbir şey gönderilmez. */
  onCancel: () => void;
}

export function AskqReviseView({ doc, onSend, onCancel }: Props) {
  const [draft, setDraft] = useState<ReviseDraft>(EMPTY_REVISE_DRAFT);
  const [selection, setSelection] = useState("");
  const docRef = useRef<HTMLDivElement>(null);

  // Belge içindeki seçimi izle (fareyle de klavyeyle de). Seçim belgenin dışına çıkınca (ör. "Alıntıla"ya geçerken) bekleyen
  // seçim korunur; belgede seçim kalkınca düğme kaybolur.
  useEffect(() => {
    const onSelectionChange = (): void => {
      const box = docRef.current;
      const sel = window.getSelection();
      if (!box || !sel || !sel.anchorNode || !box.contains(sel.anchorNode)) return;
      if (sel.focusNode && !box.contains(sel.focusNode)) return;
      setSelection(sel.toString());
    };
    document.addEventListener("selectionchange", onSelectionChange);
    return () => document.removeEventListener("selectionchange", onSelectionChange);
  }, []);

  // Açılınca belge odağa gelir (klavyeyle okunup kaydırılabilsin).
  useEffect(() => {
    docRef.current?.focus();
  }, []);

  const quoteSelection = (): void => {
    setDraft((d) => addQuote(d, selection));
    setSelection("");
    window.getSelection()?.removeAllRanges();
  };

  return (
    <div className="askq-card msg askq-revise" data-testid="askq-revise" role="group" aria-label={t("askq.revise.heading")}>
      <div className="askq-question">
        {t("askq.revise.heading")}: {doc.title}
      </div>
      <div className="askq-revise-help">{t("askq.revise.help")}</div>
      <div
        ref={docRef}
        className="askq-revise-doc"
        data-testid="askq-revise-doc"
        tabIndex={0}
        role="document"
        aria-label={doc.title}
      >
        {renderMarkdown(doc.text)}
      </div>
      {selection.trim() !== "" && (
        <button
          type="button"
          className="askq-option askq-revise-quote-btn"
          data-testid="askq-revise-quote"
          // Basarken odak ve seçim belgeden kaçmasın (seçim düğmeye basınca silinmez).
          onMouseDown={(e) => e.preventDefault()}
          onClick={quoteSelection}
        >
          ❝ {t("askq.revise.quote")}
        </button>
      )}
      {draft.quotes.length > 0 && (
        <ol className="askq-revise-list">
          {draft.quotes.map((q, i) => (
            <li key={i} className="askq-revise-item" data-testid="askq-revise-item">
              <blockquote className="askq-revise-quote" aria-label={t("askq.revise.quoted")}>
                {q.quote}
              </blockquote>
              <textarea
                className="askq-revise-note"
                autoFocus
                rows={2}
                aria-label={`${t("askq.revise.quoted")} ${i + 1}`}
                placeholder={t("askq.revise.note_placeholder")}
                value={q.note}
                onChange={(e) => setDraft((d) => setQuoteNote(d, i, e.target.value))}
              />
              <button type="button" className="askq-option askq-revise-remove" onClick={() => setDraft((d) => removeQuote(d, i))}>
                {t("askq.revise.remove")}
              </button>
            </li>
          ))}
        </ol>
      )}
      <label className="askq-revise-general">
        <span>{t("askq.revise.general_note")}</span>
        <textarea
          className="askq-revise-note"
          rows={2}
          placeholder={t("askq.revise.general_placeholder")}
          value={draft.general}
          onChange={(e) => setDraft((d) => setGeneralNote(d, e.target.value))}
        />
      </label>
      {hasEmptyQuoteNote(draft) && <div className="askq-revise-hint">{t("askq.revise.empty_quote_hint")}</div>}
      <div className="askq-multi-actions">
        <button
          type="button"
          className="askq-option askq-apply"
          data-testid="askq-revise-send"
          disabled={!canSendRevise(draft)}
          onClick={() => onSend(reviseNotesOf(draft))}
        >
          {t("askq.revise.send")}
        </button>
        <button type="button" className="askq-option askq-cancel" data-testid="askq-revise-cancel" onClick={onCancel}>
          {t("askq.revise.cancel")}
        </button>
      </div>
    </div>
  );
}
