// askqRevise — onay sorusunun revize görünümünün SAF durumu (prompt 260). React'sız: kart ve görünüm bu fonksiyonlarla çalışır,
// testler (orchestrator/test/askq-revise-card.test.ts) aynı fonksiyonları sınar.
//
// Ümit (2026-12-15): "Revizeyi seçince şartnamenin tamamını göstersin. Sonra istediği yerleri alıntılayıp cevap yazabilir. Bir
// cevap yazdığı zaman hemen mycl çalışmaya başlamasın. … Bunların hepsi senin programındaki gibi birikir. Hepsini birlikte
// gönderir mycl e."

import type { ApprovalDocument, ReviseNote } from "../types/events";

/** Bir alıntı ve altındaki fikir. */
export interface ReviseQuote {
  quote: string;
  note: string;
}

/** Revize görünümünün taslağı: eklenme sırasıyla alıntılar ve alıntısız genel fikir. Hiçbiri eklenince gönderilmez. */
export interface ReviseDraft {
  quotes: ReviseQuote[];
  general: string;
}

export const EMPTY_REVISE_DRAFT: ReviseDraft = { quotes: [], general: "" };

/** Seçenek tıklanınca ne olur: belge alanı olan soruda revize seçeneği görünümü açar (cevap gitmez), öteki her seçenek gider. */
export function optionAction(value: string, doc: ApprovalDocument | undefined): "answer" | "open-revise" {
  return doc !== undefined && value === doc.revise_option ? "open-revise" : "answer";
}

/** Seçilen parçayı alıntı olarak ekle (altına boş fikir kutusu). Kenar boşlukları atılır; yalnız boşluk seçildiyse eklenmez. */
export function addQuote(d: ReviseDraft, selected: string): ReviseDraft {
  const quote = selected.trim();
  if (quote === "") return d;
  return { ...d, quotes: [...d.quotes, { quote, note: "" }] };
}

export function setQuoteNote(d: ReviseDraft, index: number, note: string): ReviseDraft {
  return { ...d, quotes: d.quotes.map((q, i) => (i === index ? { ...q, note } : q)) };
}

export function removeQuote(d: ReviseDraft, index: number): ReviseDraft {
  return { ...d, quotes: d.quotes.filter((_, i) => i !== index) };
}

export function setGeneralNote(d: ReviseDraft, general: string): ReviseDraft {
  return { ...d, general };
}

/** Fikri yazılmamış alıntı var mı (o hâlde "Gönder" kapalı ve görünümde ipucu çıkar: boş alıntı gönderilmez). */
export function hasEmptyQuoteNote(d: ReviseDraft): boolean {
  return d.quotes.some((q) => q.note.trim() === "");
}

/** "Gönder" etkin mi: en az bir fikir yazılmış ve fikri boş alıntı yok. */
export function canSendRevise(d: ReviseDraft): boolean {
  return !hasEmptyQuoteNote(d) && (d.quotes.length > 0 || d.general.trim() !== "");
}

/** Tek cevapta gidecek notlar: alıntılar eklenme sırasıyla, sonra genel fikir (yazıldıysa, alıntısız). */
export function reviseNotesOf(d: ReviseDraft): ReviseNote[] {
  const notes: ReviseNote[] = d.quotes.map((q) => ({ quote: q.quote, note: q.note.trim() }));
  if (d.general.trim() !== "") notes.push({ note: d.general.trim() });
  return notes;
}
