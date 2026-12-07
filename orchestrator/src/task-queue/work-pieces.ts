// task-queue/work-pieces — Prompt 194 (Ümit'in isteği, 2026-12-07): "iş parçası faz değil. faz 2 den çıkan sonucun içindeki
// her bir ayrı iş, iş parçasıdır." Faz 2 bitince (Faz 3 başlamadan) zenginleştirilmiş özet ayrı işlere bölünür: model önerir
// (ileti girişi bölmesinin aynı araçsız tek atış yolu: `runSplitModel`), kesin kapı (`decidePieceSplit`) karar verir. İki ya da
// daha çok parça çıkarsa her biri kuyruğa üst işe bağlı bir iş parçası olarak eklenir ve Faz 3'ten koşar; üst iş "split" olur ve
// bütün parçaları bitince biter (`splitParentOutcome`). Tek parça çıkarsa akış bugünkü gibi sürer (yalnız karar kaydedilir).
//
// Neden ayrı modül (kural 15): intake.ts kullanıcının İLETİSİNİ Faz 1'den önce birbirinden bağımsız işlere böler (kuyruk
// mükerrer denetimiyle, öncelikle); burası bir işin Faz 2 SONUCUNU sıralı ve üst işe bağlı parçalara böler. İkisi farklı
// girdi, farklı kayıt ve farklı sıralama kuralı taşır; ortak olan model çağrısı tek yerde kaldı (intake.ts `runSplitModel`).

import { extractKindBlock } from "../cli-json.js";
import type { MyclConfig } from "../config.js";
import type { RequestedLanguage } from "../types.js";
import { runSplitModel, textSimilarity } from "./intake.js";
import { taskStatus } from "./store.js";
import { MAX_WORK_PIECES, type TaskQueueItem } from "./types.js";

export const PIECE_SPLIT_PROMPT = `Sen MyCL'in iş parçası ayrıştırma yardımcısısın. Sana bir işin kullanıcı isteği ve Faz 2'nin zenginleştirilmiş özeti verilecek. Görevin, özetin içindeki AYRI işleri bulmak.

1. İş parçası, kendi başına teslim edilip test edilebilen, kullanıcının ayrı bir özellik olarak tanıyacağı iştir (kendi spec'i ve kendi testleri olur). Aynı özelliğin katmanları (arayüz + sunucu + veritabanı), alt adımları (ekle/sil/düzenle) ve ayrıntıları TEK parçadır. Kuşkuda TEK parça döndür; bölme uğruna bölme yok.
2. Parçaları uygulanma sırasına koy: her parça yalnız kendinden ÖNCEKİ parçalara dayanabilir (örn. önce giriş, sonra girişe dayanan sayfa).
3. Her parçanın "text" alanı: özetin YALNIZ o işe ait kısmı + bütün ortak kısıtlar (programlama dili, çerçeve, veritabanı, platform, 'arayüz yok' gibi sınırlar ve kullanıcının açık seçimleri) AYNEN. Özetin dilinde ve özetin sözcükleriyle yaz; uydurma ekleme, başka parçanın işini koyma.
4. Her parçanın "title" alanı: işin en fazla 10 sözcüklük Türkçe adı.
5. Özet tek bir iş anlatıyorsa TEK elemanlı dizi döndür.

ÇIKTI — yalnızca TEK bir JSON bloğu, etrafında başka metin YOK:
\`\`\`json
{"kind":"work_split","pieces":[{"title":"<kısa Türkçe ad>","text":"<özetin bu işe ait kısmı + ortak kısıtlar>"}]}
\`\`\`

Kurallar: Geçerli JSON (çift tırnak, trailing comma YOK). Açıklama/yorum yazma.`;

export function pieceSplitUser(userRequest: string, enrichedSummary: string): string {
  return (
    `Kullanıcı isteği:\n"""\n${userRequest}\n"""\n\n` +
    `Faz 2 zenginleştirilmiş özeti:\n"""\n${enrichedSummary}\n"""\n\n` +
    `İş parçalarını ayrıştırıp work_split JSON bloğunu şimdi üret.`
  );
}

export interface ProposedPiece {
  /** Kısa Türkçe ad — kuyrukta görünen metin. */
  title: string;
  /** Özetin bu işe ait kısmı + ortak kısıtlar — parçanın Faz 3'e giden niyeti. */
  text: string;
}

/**
 * SAF: {kind:work_split} bloğunu okur. Blok yoksa, dizi boşsa ya da TEK bir parça bile adsız/metinsizse null (yarısı geçerli bir
 * bölme güvenilmez → kapı tek parçaya düşer).
 */
export function parsePieceSplit(raw: string): ProposedPiece[] | null {
  const block = extractKindBlock(raw, ["work_split"]) as { pieces?: unknown } | null;
  if (!block || !Array.isArray(block.pieces) || block.pieces.length === 0) return null;
  const out: ProposedPiece[] = [];
  for (const p of block.pieces) {
    const rec = p as { title?: unknown; text?: unknown };
    if (typeof rec.title !== "string" || !rec.title.trim()) return null;
    if (typeof rec.text !== "string" || !rec.text.trim()) return null;
    out.push({ title: rec.title.trim(), text: rec.text.trim() });
  }
  return out;
}

export type PieceSplitDecision =
  | { kind: "single"; reason: string; note?: string }
  | { kind: "split"; pieces: ProposedPiece[] };

/** Parça adlarının birbirine bu kadar benzemesi aynı işin iki kez yazıldığını gösterir (ileti girişinin mükerrer eşiği). */
const DUPLICATE_TITLE_SIMILARITY = 0.7;

/**
 * SAF kesin kapı: model önerir, burası karar verir. Öneri yok/okunamadı, tek parça, tavanı aşan sayı ya da birbirinin aynısı
 * adlar → TEK parça (iş bugünkü gibi sürer). Sessiz düşüş yok: tek parça dışındaki her ret kullanıcıya görünür `note` taşır.
 */
export function decidePieceSplit(proposed: readonly ProposedPiece[] | null): PieceSplitDecision {
  if (proposed === null) {
    return {
      kind: "single",
      reason: "model önerisi alınamadı ya da okunamadı",
      note: "⚠️ İş parçalarına bölme yapılamadı (model önerisi alınamadı ya da okunamadı) — iş tek parça olarak sürüyor.",
    };
  }
  if (proposed.length <= 1) return { kind: "single", reason: "tek iş" };
  if (proposed.length > MAX_WORK_PIECES) {
    return {
      kind: "single",
      reason: `${proposed.length} parça önerildi (en çok ${MAX_WORK_PIECES})`,
      note: `⚠️ Model ${proposed.length} iş parçası önerdi (en çok ${MAX_WORK_PIECES}) — bölünmedi, iş tek parça olarak sürüyor.`,
    };
  }
  for (let i = 0; i < proposed.length; i++) {
    for (let j = i + 1; j < proposed.length; j++) {
      const a = proposed[i]!.title;
      const b = proposed[j]!.title;
      if (a.toLocaleLowerCase("tr") === b.toLocaleLowerCase("tr") || textSimilarity(a, b) > DUPLICATE_TITLE_SIMILARITY) {
        return {
          kind: "single",
          reason: `aynı iş iki kez önerildi: "${a}" / "${b}"`,
          note: `⚠️ Önerilen iş parçalarından ikisi aynı iş ("${a.slice(0, 60)}") — bölünmedi, iş tek parça olarak sürüyor.`,
        };
      }
    }
  }
  return { kind: "split", pieces: proposed.map((p) => ({ title: p.title.slice(0, 120), text: p.text })) };
}

/**
 * SAF: kuyruğa eklenecek parça kayıtları. Parça üst işin kaynağını ve önceliğini taşır, Faz 3'ten başlar (`from_phase` deseni),
 * metni kendi kısmıdır (`source_text` → Faz 3'e giden niyet), görünen adı kısa başlıktır. `ts` monoton: parça sırası korunur.
 */
export function piecesToTasks(
  parent: TaskQueueItem,
  pieces: readonly ProposedPiece[],
  opts: { now: number; newId: () => string; requestedLanguage?: RequestedLanguage },
): TaskQueueItem[] {
  return pieces.map((p, i) => ({
    id: opts.newId(),
    ts: opts.now + i,
    text: p.title,
    source_text: p.text,
    status: "pending",
    source: parent.source ?? "auto",
    from_phase: 3,
    parent_id: parent.id,
    piece_index: i + 1,
    piece_count: pieces.length,
    ...(parent.priority !== undefined ? { priority: parent.priority } : {}),
    ...(opts.requestedLanguage ? { requested_language: opts.requestedLanguage } : {}),
  }));
}

export type SplitEligibility =
  /** Bölme kararı şimdi verilir (Faz 2'den geçen, kararı verilmemiş iş). */
  | { kind: "decide" }
  /** İşin parçaları zaten var (yarım kalmış bölme) → yeniden bölmeden üst işi "split" yapıp parçalara devret. */
  | { kind: "adopt"; pieceCount: number }
  /** Bölme yok; `visible` ise neden kayda ve sohbete yazılır (yalnız kuyruğa bağlı olmayan akış). */
  | { kind: "skip"; reason: string; visible: boolean };

/**
 * SAF: Faz 2 → Faz 3 geçişinde bu iş için bölme kararı verilir mi? Parça yeniden bölünmez; kararı verilmiş iş (bölünmeyen işte
 * `piece_count` 1) ikinci kez sorulmaz; Faz 2'yi atlayan iş (güvenlik sistem işi: `from_phase` > 1) bölünmez.
 */
export function splitEligibility(task: TaskQueueItem | undefined, items: readonly TaskQueueItem[]): SplitEligibility {
  if (!task) return { kind: "skip", reason: "akış bir kuyruk işine bağlı değil", visible: true };
  if (task.parent_id !== undefined) return { kind: "skip", reason: "iş parçası yeniden bölünmez", visible: false };
  const children = items.filter((t) => t.parent_id === task.id).length;
  if (children > 0) return { kind: "adopt", pieceCount: children };
  if (task.piece_count !== undefined) return { kind: "skip", reason: "bölme kararı daha önce verildi", visible: false };
  if (task.from_phase !== undefined && task.from_phase > 1) {
    return { kind: "skip", reason: "Faz 2'den geçmeyen iş", visible: false };
  }
  return { kind: "decide" };
}

/**
 * SAF: bölünmüş üst işin durumu. Bekleyen ya da koşan parçası varsa sürer ("keep"); bütün parçaları (silinen olmadan)
 * tamamlandıysa "done"; parça kalmadıysa, biri iptal edildiyse ya da silindiyse "dropped" (tamamlanmış sayılmaz).
 */
export function splitParentOutcome(parent: TaskQueueItem, items: readonly TaskQueueItem[]): "keep" | "done" | "dropped" {
  const pieces = items.filter((t) => t.parent_id === parent.id);
  if (pieces.some((p) => taskStatus(p) === "pending" || taskStatus(p) === "running")) return "keep";
  if (pieces.length === 0) return "dropped";
  const expected = parent.piece_count ?? pieces.length;
  return pieces.length >= expected && pieces.every((p) => taskStatus(p) === "done") ? "done" : "dropped";
}

/** SAF: sohbet ve kayıt satırlarındaki parça adı — "İş parçası 2/3 «ad»"; parça değilse işin adı. */
export function pieceLabel(task: Pick<TaskQueueItem, "text" | "piece_index" | "piece_count" | "parent_id">): string {
  const title = `«${task.text.slice(0, 80)}»`;
  if (task.parent_id === undefined) return `İş ${title}`;
  return `İş parçası ${task.piece_index ?? "?"}/${task.piece_count ?? "?"} ${title}`;
}

/** Faz 2 sonucunu modelle parçalara ayırır; hata ya da okunamayan çıktı → null (kapı tek parçaya düşer, görünür not). */
export async function proposeWorkPieces(
  config: MyclConfig,
  projectRoot: string,
  userRequest: string,
  enrichedSummary: string,
): Promise<ProposedPiece[] | null> {
  const text = await runSplitModel(config, projectRoot, {
    systemPrompt: PIECE_SPLIT_PROMPT,
    userMessage: pieceSplitUser(userRequest, enrichedSummary),
    bannerText: "cli-work-split",
    cliFailLog: "iş parçası bölmesi (CLI) başarısız — iş tek parça sürer",
  });
  return text === null ? null : parsePieceSplit(text);
}
