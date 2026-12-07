// log-view — 📜 Kayıtlar görünümünün okuyucusu (prompt 196, ikinci kısım). Ümit: "ayrıca tüm logları bi yerde göstersin. ben
// adım adım okuyabiliyim. arama yapabiliyim."
//
// `.mycl/` altındaki kayıt dosyalarını satır satır akışla okur (boy sınırı yok; bellekte yalnız döndürülecek satırlar tutulur),
// aranan metni büyük küçük harf ayırmadan içeren satırları alır, zamana göre sıralar ve en yeni `limit` satırı döndürür. Sınır
// ve kısaltma görünürdür: yanıt aramaya uyan toplam satır sayısını taşır, uzun satırın sonuna kalan karakter sayısı ve tam
// satırın yeri yazılır. Satır kimliği `<dosya>:<satır numarası>` biçimindedir; fikir iletisi bu kimlikle kayda bağlanır.
//
// history.log'dan yalnız kullanıcı iletileri alınır: geri kalanı (sohbet, ana ajan akışı, çeviri) olay yayınlayıcısının
// trace.log'a yazdığı `ipc-out` satırlarının aynısıdır, iki kez gösterilmez. İş parçası CSV tabloları alınmaz: satırları
// task-queue.jsonl ve audit.log'dan üretilir. Okunamayan dosya yanıtta hata olarak yazılır (sessiz atlama yok); hiç oluşmamış
// dosya hata değildir.
//
// Neden ayrı modül (kural 15): history-loader yalnız sohbet geçmişini okur, audit.ts yalnız denetim kaydını; birden çok kayıt
// dosyasını tek zaman sırasında birleştiren okuyucu yoktu. Yeni kayıt dosyası ya da depo değildir, yalnız okur.

import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createInterface } from "node:readline";
import { join } from "node:path";

/** Görünümün okuduğu `.mycl/` dosyaları. */
export const LOG_VIEW_FILES = [
  "trace.log",
  "audit.log",
  "history.log",
  "decisions.jsonl",
  "agent-decisions.jsonl",
  "traces/agents.jsonl",
  "cost.jsonl",
  "task-queue.jsonl",
] as const;

/** Bir yanıtta en çok kaç satır döner (en yeniler). */
export const LOG_VIEW_LIMIT = 2000;
/** Bir satırın görünümde gösterilen en çok karakteri; fazlası görünür işaretle kısaltılır. */
export const LOG_VIEW_TEXT_MAX = 4000;

export interface LogViewRow {
  /** `<dosya>:<satır>` — satır numarası dosyada 1'den başlar. */
  id: string;
  file: string;
  line: number;
  /** ms; zamanı olmayan satır aynı dosyadaki bir önceki satırın zamanını alır (yeri korunur). */
  ts: number;
  text: string;
}

export interface LogViewResult {
  query: string;
  /** Zamana göre eskiden yeniye. */
  rows: LogViewRow[];
  /** Aramaya uyan toplam satır (sınırdan önce). */
  matched: number;
  errors: string[];
}

function lineTs(o: unknown): number | null {
  if (!o || typeof o !== "object") return null;
  const r = o as { ts?: unknown; _record_ts?: unknown };
  // Yazılış zamanı önce: task-queue.jsonl'de `ts` işin oluşturulma zamanıdır, satır sonradan yazılmış olabilir.
  if (typeof r._record_ts === "number" && Number.isFinite(r._record_ts)) return r._record_ts;
  if (typeof r.ts === "number" && Number.isFinite(r.ts)) return r.ts;
  if (typeof r.ts === "string") {
    const t = Date.parse(r.ts);
    if (Number.isFinite(t)) return t;
  }
  return null;
}

function isUserChat(o: unknown): boolean {
  const r = o as { kind?: unknown; data?: { role?: unknown } } | null;
  return r?.kind === "chat_message" && r.data?.role === "user";
}

const fold = (s: string): string => s.toLocaleLowerCase("tr-TR");

/** Dosyayı satır satır okur. Okuma hatası her Node sürümünde döngüyü bitirir ve fırlatılır (süreç düşmez, döngü asılı kalmaz). */
async function scanLines(path: string, onLine: (raw: string, lineNo: number) => void): Promise<void> {
  const input = createReadStream(path, { encoding: "utf8" });
  const rl = createInterface({ input, crlfDelay: Infinity });
  let failed: Error | undefined;
  input.on("error", (err) => {
    failed = err;
    rl.close();
  });
  let lineNo = 0;
  for await (const raw of rl) onLine(raw, ++lineNo);
  if (failed) throw failed;
}

export async function readLogView(
  projectRoot: string,
  query: string,
  opts: { limit?: number; textMax?: number } = {},
): Promise<LogViewResult> {
  const limit = opts.limit ?? LOG_VIEW_LIMIT;
  const textMax = opts.textMax ?? LOG_VIEW_TEXT_MAX;
  const needle = fold(query.trim());
  const all: LogViewRow[] = [];
  const errors: string[] = [];
  let matched = 0;
  for (const file of LOG_VIEW_FILES) {
    const path = join(projectRoot, ".mycl", file);
    const keep: LogViewRow[] = [];
    let lastTs = 0;
    try {
      if (!(await stat(path)).isFile()) throw new Error("dosya değil");
      await scanLines(path, (raw, lineNo) => {
        if (!raw.trim()) return;
        let parsed: unknown = null;
        try {
          parsed = JSON.parse(raw);
        } catch {
          // JSON olmayan satır da gösterilir; zamanı bir önceki satırınki.
        }
        const ts = lineTs(parsed) ?? lastTs;
        lastTs = ts;
        if (file === "history.log" && !isUserChat(parsed)) return;
        if (needle && !fold(raw).includes(needle)) return;
        matched++;
        const text =
          raw.length > textMax
            ? `${raw.slice(0, textMax)} … [+${raw.length - textMax} karakter; tamamı .mycl/${file} satır ${lineNo}]`
            : raw;
        keep.push({ id: `${file}:${lineNo}`, file, line: lineNo, ts, text });
        if (keep.length >= limit * 2) keep.splice(0, keep.length - limit);
      });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        errors.push(`.mycl/${file} okunamadı: ${(err as Error).message}`);
      }
    }
    all.push(...keep.slice(-limit));
  }
  // Kararlı sıralama: aynı zamandaki satırlar dosya ve satır sırasını korur.
  all.sort((a, b) => a.ts - b.ts);
  return { query, rows: all.slice(-limit), matched, errors };
}
