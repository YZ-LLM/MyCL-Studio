// AskqCard — AskUserQuestion render kartı. Spec §4.2.
// Multi-select varyant: multiSelect=true ise checkbox + "Seçilenleri uygula"
// CTA. Default tek-seçim radio benzeri davranış değişmez.
// Prompt 260: onay sorusu belge taşıyorsa (`approvalDocument`) "Revize" hemen gönderilmez; kart revize görünümüne geçer
// (AskqReviseView): belgenin tamamı, birikerek eklenen alıntılar ve fikirler, tek "Gönder". Öteki seçenekler ve belge alanı
// olmayan sorular bugünkü gibi tek tıkla gider.

import { useState } from "react";
import type { ApprovalDocument, ReviseNote } from "../types/events";
import { AskqReviseView } from "./AskqReviseView";
import { optionAction } from "./askqRevise";

export type AskqOption = string | { label: string; value: string };

interface Props {
  question: string;
  options: AskqOption[];
  allowOther?: boolean;
  multiSelect?: boolean;
  /** v15.7 (2026-05-26): Ana ajan önerisi — bu seçenek vurgulanır. */
  suggestedOption?: string;
  /** Prompt 260: onay sorusunun belgesi; varsa revize seçeneği revize görünümünü açar. */
  approvalDocument?: ApprovalDocument;
  /** `notes` yalnız revize görünümünün "Gönder"iyle gelir (seçim yine revize seçeneğidir). */
  onAnswer: (selected: string | string[], notes?: ReviseNote[]) => void;
}

function optLabel(o: AskqOption): string {
  return typeof o === "string" ? o : o.label;
}
function optValue(o: AskqOption): string {
  return typeof o === "string" ? o : o.value;
}

export function AskqCard({
  question,
  options,
  allowOther,
  multiSelect,
  suggestedOption,
  approvalDocument,
  onAnswer,
}: Props) {
  const [otherText, setOtherText] = useState("");
  const [otherMode, setOtherMode] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [reviseOpen, setReviseOpen] = useState(false);

  if (multiSelect) {
    const toggle = (value: string): void => {
      setPicked((prev) => {
        const next = new Set(prev);
        if (next.has(value)) next.delete(value);
        else next.add(value);
        return next;
      });
    };
    return (
      <div className="askq-card msg" data-testid="askq-card" role="group" aria-label="MyCL sorusu">
        {/* role="alert": soru belirdiği anda ekran okuyucuya kesintili (assertive) duyurulur —
            cevap beklendiği kaçmasın (2.1.208 ekran okuyucu modu esinli). Görsel değişiklik yok. */}
        <div className="askq-question" role="alert">{question}</div>
        <div className="askq-options askq-multi">
          {options.map((o) => {
            const value = optValue(o);
            const label = optLabel(o);
            const checked = picked.has(value);
            return (
              <label key={value} className="askq-checkbox-row">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggle(value)}
                />
                <span>{label}</span>
              </label>
            );
          })}
        </div>
        <div className="askq-multi-actions">
          <button
            type="button"
            className="askq-option askq-apply"
            data-testid="askq-apply"
            disabled={picked.size === 0}
            onClick={() => onAnswer(Array.from(picked))}
          >
            Seçilenleri uygula ({picked.size})
          </button>
          <button
            type="button"
            className="askq-option askq-cancel"
            onClick={() => onAnswer([])}
          >
            Vazgeç
          </button>
        </div>
      </div>
    );
  }

  // Prompt 260: revize görünümü — "Gönder" notlarla TEK cevap yollar, "Vazgeç" hiçbir şey yollamadan seçeneklere döner.
  if (reviseOpen && approvalDocument) {
    return (
      <AskqReviseView
        doc={approvalDocument}
        onSend={(notes) => onAnswer(approvalDocument.revise_option, notes)}
        onCancel={() => setReviseOpen(false)}
      />
    );
  }

  return (
    <div className="askq-card msg" data-testid="askq-card" role="group" aria-label="MyCL sorusu">
      <div className="askq-question" role="alert">{question}</div>
      {suggestedOption && (
        <div className="askq-suggestion" title="Orkestra ajanının önerisi">
          <span className="askq-suggestion-icon" aria-hidden>🤖</span>
          <span>Orkestra Ajan Cevabı: <strong>{suggestedOption}</strong></span>
        </div>
      )}
      <div className="askq-options">
        {options.map((o) => {
          const value = optValue(o);
          const label = optLabel(o);
          const isSuggested = suggestedOption !== undefined && label === suggestedOption;
          return (
            <button
              key={value}
              type="button"
              data-testid="askq-option"
              className={`askq-option${isSuggested ? " askq-option-suggested" : ""}`}
              // Prompt 260: belge alanı olan soruda revize seçeneği cevap göndermez, revize görünümünü açar.
              onClick={() => (optionAction(value, approvalDocument) === "open-revise" ? setReviseOpen(true) : onAnswer(value))}
            >
              {label}
            </button>
          );
        })}
        {allowOther && !otherMode && (
          <button
            type="button"
            className="askq-option"
            onClick={() => setOtherMode(true)}
          >
            Cevap yaz…
          </button>
        )}
        {allowOther && otherMode && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (otherText.trim()) onAnswer(otherText.trim());
            }}
          >
            <input
              type="text"
              className="askq-other-input"
              data-testid="askq-other-input"
              autoFocus
              placeholder="Cevabınızı yazın…"
              value={otherText}
              onChange={(e) => setOtherText(e.target.value)}
            />
          </form>
        )}
      </div>
    </div>
  );
}
