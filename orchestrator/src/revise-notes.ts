// revise-notes — onay sorusunda "Revize" (prompt 260). Ümit (2026-12-15): "Revizeyi seçince şartnamenin tamamını göstersin.
// Sonra istediği yerleri alıntılayıp cevap yazabilir. Bir cevap yazdığı zaman hemen mycl çalışmaya başlamasın. … Hepsini
// birlikte gönderir mycl e."
//
// Akış: onay sorusu belgenin tamamını taşır (`askq.approval_document`, `makeApprovalDocument`). Arayüz revize notlarını
// `askq_answer.revise_notes` ile tek cevapta yollar; IPC kaydı onları sorunun kimliğiyle bırakır (`stashReviseNotes`). Dört onay
// yeri (Faz 1/2 SDK ve CLI, Faz 3/4/7 SDK ve CLI) kendi onay sorusunun kimliğiyle alır (`collectReviseNotes`); not yoksa (eski
// istemci, elle protokol, belge alanı olmayan soru) aynı arka ucun var olan tek soru yolundan "Ne değişsin?" sorulur. Ajana
// giden ileti TEK saf fonksiyonla kurulur (`buildReviseMessage`). Revizeden sonra belge bayt bayt aynıysa görünür satır ve
// `revise-no-change` kaydı (`ReviseRound`).
//
// Neden ayrı modül: dört onay yeri iki ayrı aileye (qa-askq, production-schema) ve iki taşıyıcıya dağılır; ortak bir taban
// sınıfları yok. Notların IPC'den onay yerine geçişi `submitAskqAnswer(id, seçim)` imzasını değiştirmeden yapılır (o imzayı
// bütün faz denetleyicileri ve oran sınırı çifti paylaşır; `handleAskqAnswer` boyu dondurulmuştur).

import { appendAudit } from "./audit.js";
import { emitChatMessage, type ApprovalDocument, type ReviseNote } from "./ipc.js";
import { log } from "./logger.js";
import type { AuditCaller, PhaseId } from "./types.js";

/** E: notsuz revizede sorulan serbest metinli soru. */
export const REVISE_QUESTION_TR = "Ne değişsin?";
/** F: revizeden sonra belge aynıysa sohbete yazılan satır. */
export const REVISE_UNCHANGED_TR = "Belge değişmedi: istenen değişiklik uygulanmadı";

/** Onay sorusunun sonucu: revizede kullanıcının notları da gelir (en az bir not). */
export type ApprovalDecision = "approve" | "cancel" | { revise: ReviseNote[] };

/**
 * A: onay sorusunun belge alanı. Revize seçeneğinin etiketi sorunun kendi seçeneklerinden alınır (EN "Revise"in gösterilen
 * karşılığı); bulunamazsa hata (belge alanı yanlış seçeneğe bağlanmaz).
 */
export function makeApprovalDocument(
  title: string,
  text: string,
  options_en: readonly string[],
  options_tr: readonly string[],
): ApprovalDocument {
  const i = options_en.indexOf("Revise");
  const label = i >= 0 ? options_tr[i] : undefined;
  if (label === undefined) throw new Error("makeApprovalDocument: onay seçeneklerinde Revise yok");
  return { title, text, revise_option: label };
}

/** A: Faz 1/2'de ayrı belge yok; belge soruda gösterilen özettir ve başlığı fazın adıyla kurulur ("phase-2" → "Faz 2 özeti"). */
export function summaryDocumentTitle(tag: string): string {
  const m = /^phase-(\d+)$/.exec(tag);
  return `${m ? `Faz ${m[1]}` : tag} özeti`;
}

/**
 * SAF (prompt 270): faz onay kaydını (`phase-1-intent-approve`, `phase-2-precision-complete`, `phase-3-brief-approve`) kimin
 * verdiği. Onay sorulmadan geçildiyse (`auto_conclude`) karar MyCL'indir; soru sorulup kullanıcı onayladıysa `user`.
 */
export function approvalCaller(outcome: { autoConcluded?: true }): AuditCaller {
  return outcome.autoConcluded ? "mycl-orchestrator" : "user";
}

/**
 * SAF (prompt 269): `auto_conclude` onayında sohbete düşen satır — qa-askq (CLI, SDK) ve şema üretimi çekirdeği aynı metni yazar.
 * Faz 9: bugünkü cümle (kararlar zaten verildi). Faz 1, 2 ve 3: üretilen özet kullanıcının dilinde bilgi satırı; soru sorulmaz,
 * düzeltme yeri Faz 4 spec onayıdır.
 */
export function autoConcludeLine(tag: string, question_tr: string, summary_tr: string | undefined): string {
  if (tag === "phase-9") return `✅ ${question_tr} → kararlar zaten verildi, otomatik sonuçlandırdım (ayrı onay gerekmiyor).`;
  return `📋 ${summaryDocumentTitle(tag)}: ${summary_tr ?? question_tr}\n\nOnay sorulmadan devam ediliyor; düzeltmek istediğin bir şey olursa Faz 4'teki spec onayında söyleyebilirsin.`;
}

/**
 * D: revize notlarından ajana giden ileti. SAF. Her alıntı ve fikir kullanıcının sırasıyla, kelimesi kelimesine girer:
 * kısaltma, çeviri ve yorum yok. Ajana yalnız bu yerleri değiştirmesi, geri kalanı aynen koruması ve belgenin tamamını yeniden
 * yazması söylenir. `deliver` belgenin nasıl geri verileceğini söyleyen arka uca özgü cümledir (araç adı ya da JSON bloğu).
 * Boş liste hatadır: notsuz revize ajana gitmez (E yolu önce not toplar).
 */
export function buildReviseMessage(notes: readonly ReviseNote[], deliver: string): string {
  if (notes.length === 0) throw new Error("buildReviseMessage: revize notu yok");
  const items = notes.map((n, i) =>
    n.quote === undefined
      ? `${i + 1}. General note (no quote):\n<note>\n${n.note}\n</note>`
      : `${i + 1}. Quoted passage:\n<quote>\n${n.quote}\n</quote>\nNote on this passage:\n<note>\n${n.note}\n</note>`,
  );
  return [
    `The user asked for a revision and wrote ${notes.length} note(s). Each note and each quoted passage is given verbatim, ` +
      "in the user's own words and language, in the user's order. Quoted passages are copied from the document as it was shown " +
      "to the user.",
    "",
    items.join("\n\n"),
    "",
    "Change ONLY the places these notes point to, exactly as the notes ask. Keep everything else in the document exactly as it is.",
    "Then rewrite the WHOLE document: every section, not only the changed parts, and not a diff.",
    deliver,
  ].join("\n");
}

/**
 * C: `askq_answer.revise_notes` girdisini doğrula. Geçerli öğe: boş olmayan metin `note`, varsa metin `quote` (boş alıntı
 * alıntısız sayılır). Liste yoksa, boşsa ya da bir öğesi geçersizse notların hiçbiri alınmaz (undefined): E yolu "Ne değişsin?"
 * diye sorar, yarım not listesi ajana sessizce gitmez.
 */
export function parseReviseNotes(raw: unknown): ReviseNote[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) {
    log.warn("revise-notes", "revise_notes liste değil — alınmadı, kullanıcıya sorulacak");
    return undefined;
  }
  const notes: ReviseNote[] = [];
  for (const item of raw) {
    const { quote, note } = (typeof item === "object" && item !== null ? item : {}) as { quote?: unknown; note?: unknown };
    if (typeof note !== "string" || note.trim() === "" || (quote !== undefined && typeof quote !== "string")) {
      log.warn("revise-notes", "geçersiz revize notu — liste alınmadı, kullanıcıya sorulacak", { item });
      return undefined;
    }
    notes.push(quote === undefined || quote.trim() === "" ? { note } : { quote, note });
  }
  return notes.length > 0 ? notes : undefined;
}

// IPC kaydı ile onay yeri arasındaki tek yuvalık el değiştirme: son cevabın notları, sorunun kimliğiyle. Kalıcı değil.
let stashed: { askqId: string; notes: ReviseNote[] } | null = null;

/** IPC `askq_answer` kaydı cevabı işlemeden önce çağırır; not yoksa yuva boşalır. */
export function stashReviseNotes(askqId: string, notes: ReviseNote[] | undefined): void {
  stashed = notes ? { askqId, notes } : null;
}

/** Bu kimliğin notlarını al. Yuva her alışta boşalır: başka sorunun notu alınmaz ve sonraki bir soruya sızmaz. */
export function takeReviseNotes(askqId: string | null): ReviseNote[] | undefined {
  const s = stashed;
  stashed = null;
  return s !== null && askqId !== null && s.askqId === askqId ? s.notes : undefined;
}

/**
 * E: revize notlarını topla. Arayüzün bu onay sorusu için yolladığı notlar varsa onlar; yoksa `ask` ile arka ucun var olan tek
 * soru yolundan serbest metinli "Ne değişsin?" sorulur ve cevap tek genel not olur. Boş cevapta soru yinelenir. Soru aynı ajan
 * turunun içinde sorulur (ajan turu harcamaz). Sorunun iptali (`ask` reddi) çağırana geçer.
 */
export async function collectReviseNotes(
  approvalAskqId: string | null,
  ask: (question_tr: string) => Promise<string>,
): Promise<ReviseNote[]> {
  const sent = takeReviseNotes(approvalAskqId);
  if (sent) return sent;
  for (;;) {
    const answer = (await ask(REVISE_QUESTION_TR)).trim();
    if (answer !== "") return [{ note: answer }];
  }
}

/**
 * F: revize turunun belge izi. Kullanıcı revize isteyince o anki belgenin sha'sı saklanır (`revised`); onay sorusu yeniden
 * sorulmadan önce belge aynıysa sohbete görünür satır, denetim kaydına `revise-no-change` yazılır (`reportIfUnchanged`). Yeni
 * kapı değil: soru yine sorulur, akış durmaz.
 */
export class ReviseRound {
  /** Bekleyen revizenin başladığı belge sha'sı; undefined = bekleyen revize yok, null = o an belge yoktu. */
  private baseSha: string | null | undefined = undefined;

  revised(sha: string | null): void {
    this.baseSha = sha;
  }

  async reportIfUnchanged(sha: string | null, projectRoot: string, phase: PhaseId): Promise<void> {
    if (this.baseSha === undefined) return;
    const unchanged = this.baseSha === sha;
    this.baseSha = undefined;
    if (!unchanged) return;
    emitChatMessage("system", `⚠️ ${REVISE_UNCHANGED_TR}`);
    await appendAudit(projectRoot, {
      ts: Date.now(),
      phase,
      event: "revise-no-change",
      caller: "mycl-bridge",
      detail: `sha256=${sha ?? "none"}`,
    });
  }
}
