// task-queue/piece-log — Prompt 194 (Ümit'in isteği, 2026-12-07): "…2 csv dosyası tutarak loglayabilir. … önemli olan herşeyin
// düzgün loglanması." İki dosya, `.mycl/` altında:
//   is-parcalari.csv       — iş başına bir satır (iş parçası, bölünmeyen iş, bölünen üst iş). Kuyruktan her yazımda yeniden
//                            üretilir; kuyruktan silinen işin satırı "silindi" durumuyla kalır.
//   is-parcasi-fazlari.csv — iş × faz geçişi başına bir satır. Faz başlarken "sürüyor" yazılır; bitince sonucu (geçti, düştü,
//                            atlandı, kesildi) ve süresi yazılır. Düzeltme geçişi ayrı satırdır (`kosu_no`). Koşu yarıda kesilirse
//                            o ana kadarki satırlar kalır; önceki süreçten açık kalan satır açılışta "kesildi" olur.
// Her yazım bütün dosyayı geçici dosyaya yazıp yerine taşır (yarım dosya kalmaz). Yazılamazsa hata fırlatılır; çağıran görünür
// yazar (kural 4).
//
// Neden ayrı modül (kural 15): MyCL'de CSV yazan bir modül yok (kayıtlar NDJSON: audit.log, cost.jsonl, task-queue.jsonl). Yeni
// bir depo değil: iş tablosu kuyruktan üretilir, faz satırlarının sonucu denetim kaydından okunur; faz tablosunun tek kaynağı
// kendi dosyasıdır (başka kopyası yok).

import { promises as fs } from "node:fs";
import { dirname, join } from "node:path";
import { readAuditLog, readAuditLogTail } from "../audit.js";
import type { EstimateSource } from "../cost-forecast.js";
import { classifyCompletionDetail, lastOutcomeByPhase } from "../harness-verdict.js";
import type { AuditEvent } from "../types.js";
import { taskIntentText, taskStatus } from "./store.js";
import { MAX_TASK_AUTO_RETRIES, type TaskQueueItem, type TaskStatus } from "./types.js";

export const PIECES_CSV = "is-parcalari.csv";
export const PIECE_PHASES_CSV = "is-parcasi-fazlari.csv";

export const PIECES_HEADER = [
  "ust_is",
  "parca_kimligi",
  "sira",
  "ad",
  "metin",
  "durum",
  "tahmini_toplam_dk",
  "baslangic",
  "bitis",
  "gercek_dk",
  "sonuc",
] as const;

export const PHASES_HEADER = [
  "parca_kimligi",
  "faz",
  "kosu_no",
  "tahmini_dk",
  "tahmin_kaynagi",
  "baslangic",
  "bitis",
  "gercek_dk",
  "sonuc",
] as const;

export type PhaseRowResult = "sürüyor" | "geçti" | "düştü" | "atlandı" | "kesildi";
const RESULTS: ReadonlySet<string> = new Set<string>(["sürüyor", "geçti", "düştü", "atlandı", "kesildi"] satisfies PhaseRowResult[]);

/** Bir işin bir faz geçişi. Süreler ms; dosyada dakika (bir ondalık) ve yerel saat. */
export interface PhaseRow {
  piece: string;
  phase: number;
  /** Aynı iş ve fazın kaçıncı geçişi (1'den; düzeltme geçişleri ve yeniden denemeler ayrı satır). */
  run: number;
  start: number;
  end?: number;
  /** Bitiş − başlangıç − bu geçişte soru cevabı beklenen süre (akış sonu karşılaştırmasıyla aynı ölçü). */
  actualMs?: number;
  estimateMs?: number;
  estimateSource?: EstimateSource;
  result: PhaseRowResult;
}

const SOURCE_TR: Record<EstimateSource, string> = {
  project: "proje",
  shared: "benzer",
  baseline: "başlangıç",
  skipped: "atlanacak",
};
const SOURCE_FROM_TR = new Map<string, EstimateSource>(
  (Object.entries(SOURCE_TR) as Array<[EstimateSource, string]>).map(([k, v]): [string, EstimateSource] => [v, k]),
);
const STATUS_TR: Record<TaskStatus, string> = {
  pending: "bekliyor",
  running: "sürüyor",
  done: "tamamlandı",
  dropped: "düştü",
  split: "bölündü",
};

/** SAF: RFC 4180 hücresi — virgül, çift tırnak ya da satır sonu varsa tırnak içine alınır, içteki tırnak ikilenir. */
export function csvCell(v: string | number | undefined): string {
  if (v === undefined) return "";
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** SAF: yerel saatle "YYYY-AA-GG SS:DD:ss"; değer yoksa boş. */
export function csvTime(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return "";
  const d = new Date(ms);
  const p = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** SAF: dakika, bir ondalık, ondalık ayracı nokta ("12.5"); değer yoksa boş. */
export function csvMinutes(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return "";
  return (Math.round(ms / 6_000) / 10).toFixed(1);
}

function parseCsvTime(s: string | undefined): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(s ?? "");
  if (!m) return undefined;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])).getTime();
}

/** SAF: RFC 4180 okuma (tırnaklı hücrede virgül, ikilenmiş tırnak ve satır sonu). Boş satırlar atlanır. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endRow = (): void => {
    row.push(cell);
    cell = "";
    if (!(row.length === 1 && row[0] === "")) rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else cell += ch;
  }
  if (cell !== "" || row.length > 0) endRow();
  return rows;
}

/**
 * SAF: faz geçişinin sonucu, geçişin başlangıcından bu yana o fazın denetim olaylarından. Düşüş kararı hükmün kendi hesabıdır
 * (`lastOutcomeByPhase`, tek kaynak): geçişte çözülmemiş düşüş kaldıysa (fazın `…-fail` olayı, kabul edilmiş ya da tanınmayan
 * tamamlanma) "düştü". `failedAt` faz düşüş yolunun anıdır; ondan sonra fazın tamamlanma ya da atlama olayı yoksa yine "düştü".
 * Sonra: atlama olayı (`phase-N-skipped…`, `fix-return-skip`) ya da atlama sınıflı tamamlanma → "atlandı"; temiz tamamlanma →
 * "geçti"; hiçbiri → "kesildi".
 */
export function phaseRowOutcome(
  events: readonly AuditEvent[],
  phase: number,
  since: number,
  failedAt?: number,
): Exclude<PhaseRowResult, "sürüyor"> {
  const mine = events.filter((e) => e.ts >= since && e.phase === phase);
  if (lastOutcomeByPhase(mine).gateFailures.length > 0) return "düştü";
  let lastTs = Number.NEGATIVE_INFINITY;
  let completed = false;
  let skipped = false;
  for (const e of mine) {
    if (e.event === `phase-${phase}-complete`) {
      completed = true;
      if (classifyCompletionDetail(phase, e.detail) === "skipped") skipped = true;
    } else if (e.event.startsWith(`phase-${phase}-skipped`) || e.event === "fix-return-skip") skipped = true;
    else continue;
    lastTs = Math.max(lastTs, e.ts);
  }
  if (failedAt !== undefined && failedAt >= since && failedAt >= lastTs) return "düştü";
  if (skipped) return "atlandı";
  return completed ? "geçti" : "kesildi";
}

/** SAF: faz tablosu (başlık + satırlar). */
export function renderPhasesCsv(rows: readonly PhaseRow[]): string {
  const lines = [PHASES_HEADER.join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.piece,
        r.phase,
        r.run,
        csvMinutes(r.estimateMs),
        r.estimateSource ? SOURCE_TR[r.estimateSource] : "",
        csvTime(r.start),
        csvTime(r.end),
        csvMinutes(r.actualMs),
        r.result,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\n") + "\n";
}

/** SAF: faz tablosunu okur. Önceki süreçten "sürüyor" kalan satır "kesildi" olur; okunamayan satır atlanır. */
export function parsePhasesCsv(text: string): PhaseRow[] {
  const out: PhaseRow[] = [];
  for (const c of parseCsv(text)) {
    if (c[0] === PHASES_HEADER[0] || c.length < PHASES_HEADER.length) continue;
    const phase = Number(c[1]);
    const run = Number(c[2]);
    const start = parseCsvTime(c[5]);
    if (!c[0] || !Number.isInteger(phase) || !Number.isInteger(run) || start === undefined) continue;
    const end = parseCsvTime(c[6]);
    const actual = c[7] ? Number(c[7]) : Number.NaN;
    const est = c[3] ? Number(c[3]) : Number.NaN;
    const src = SOURCE_FROM_TR.get(c[4] ?? "");
    const result = RESULTS.has(c[8] ?? "") ? (c[8] as PhaseRowResult) : "kesildi";
    out.push({
      piece: c[0],
      phase,
      run,
      start,
      ...(end !== undefined ? { end } : {}),
      ...(Number.isFinite(actual) ? { actualMs: Math.round(actual * 60_000) } : {}),
      ...(Number.isFinite(est) ? { estimateMs: Math.round(est * 60_000) } : {}),
      ...(src ? { estimateSource: src } : {}),
      result: result === "sürüyor" ? "kesildi" : result,
    });
  }
  return out;
}

function pieceOutcome(t: TaskQueueItem, children: readonly TaskQueueItem[]): string {
  const st = taskStatus(t);
  if (st === "done") return "tamamlandı";
  if (st === "dropped") return t.last_fail ? `düştü: ${t.last_fail}` : "düştü";
  if (st === "split") {
    const done = children.filter((c) => taskStatus(c) === "done").length;
    return `${done}/${t.piece_count ?? children.length} parça bitti`;
  }
  const attempts = t.attempts ?? 0;
  if (st === "pending" && attempts > 0) {
    return `${attempts}/${MAX_TASK_AUTO_RETRIES} denemede bitmedi${t.last_fail ? `: ${t.last_fail}` : ""}`;
  }
  return "";
}

/**
 * SAF: iş tablosu. Satır başına: üst iş (parçada üst işin, öteki işte kendi kimliği), sıra (parçada sırası, bölünen üst işte 0,
 * bölünmeyen işte 1), ad, metin (Faz 3'e giden niyet), durum, toplam tahmin (bölünen üst işte parçaların toplamı, hepsinin
 * tahmini varsa), başlangıç (ilk faz satırı; yoksa kuyruğun başlangıç damgası), bitiş, gerçek süre (faz satırlarının toplamı;
 * bölünen üst işte parçalarınki dahil), sonuç. `previous`: dosyanın önceki hâli — kuyrukta artık olmayan işin satırı "silindi"
 * durumuyla korunur.
 */
export function renderPiecesCsv(
  items: readonly TaskQueueItem[],
  rows: readonly PhaseRow[],
  previous: readonly string[][] = [],
): string {
  const lines = [PIECES_HEADER.join(",")];
  for (const t of items) {
    const children = items.filter((c) => c.parent_id === t.id);
    const own = new Set([t.id, ...children.map((c) => c.id)]);
    const mine = rows.filter((r) => own.has(r.piece));
    const start = mine.length > 0 ? Math.min(...mine.map((r) => r.start)) : t.started_at;
    const ends = mine.map((r) => r.end).filter((v): v is number => v !== undefined);
    const st = taskStatus(t);
    const end = t.completed_at ?? (st === "dropped" && ends.length > 0 ? Math.max(...ends) : undefined);
    const measured = mine.filter((r) => r.actualMs !== undefined);
    const estimate =
      children.length > 0
        ? children.every((c) => c.estimate_ms !== undefined)
          ? children.reduce((a, c) => a + (c.estimate_ms ?? 0), 0)
          : undefined
        : t.estimate_ms;
    lines.push(
      [
        t.parent_id ?? t.id,
        t.id,
        t.parent_id !== undefined ? (t.piece_index ?? "") : children.length > 0 ? 0 : 1,
        t.text,
        taskIntentText(t),
        STATUS_TR[st],
        csvMinutes(estimate),
        csvTime(start),
        csvTime(end),
        measured.length > 0 ? csvMinutes(measured.reduce((a, r) => a + (r.actualMs ?? 0), 0)) : "",
        pieceOutcome(t, children),
      ]
        .map(csvCell)
        .join(","),
    );
  }
  const ids = new Set(items.map((t) => t.id));
  for (const old of previous) {
    if (old[0] === PIECES_HEADER[0] || !old[1] || ids.has(old[1])) continue;
    const kept = PIECES_HEADER.map((_, i) => old[i] ?? "");
    kept[5] = "silindi";
    lines.push(kept.map(csvCell).join(","));
  }
  return lines.join("\n") + "\n";
}

/** Tahmini olmayan faz satırına işin kayıttaki tahmini işlenir (Faz 3'te verilen tahmin Faz 1-3 satırlarına da yazılır). */
function fillEstimates(rows: PhaseRow[], items: readonly TaskQueueItem[]): void {
  for (const r of rows) {
    if (r.estimateMs !== undefined) continue;
    const e = items.find((t) => t.id === r.piece)?.estimate_phases?.find((x) => x.phase === r.phase);
    if (!e) continue;
    r.estimateMs = e.ms;
    r.estimateSource = e.source;
  }
}

interface OpenRow {
  idx: number;
  askqAtStart: number;
  failedAt?: number;
}
interface RootLog {
  rows: PhaseRow[];
  /** İş kimliği → açık (sürüyor) satırı. */
  open: Map<string, OpenRow>;
}

const roots = new Map<string, RootLog>();
let chain: Promise<unknown> = Promise.resolve();

/** Yazımlar sırayla: iki yeniden yazım iç içe geçmez. */
function serial<T>(op: () => Promise<T>): Promise<T> {
  const run = chain.then(op, op);
  chain = run.catch(() => undefined);
  return run;
}

async function rootLog(root: string): Promise<RootLog> {
  const have = roots.get(root);
  if (have) return have;
  let rows: PhaseRow[] = [];
  try {
    rows = parsePhasesCsv(await fs.readFile(join(root, ".mycl", PIECE_PHASES_CSV), "utf-8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw new Error(`${PIECE_PHASES_CSV} okunamadı: ${String(e)}`);
  }
  const fresh: RootLog = { rows, open: new Map() };
  roots.set(root, fresh);
  return fresh;
}

async function atomicWrite(path: string, content: string): Promise<void> {
  await fs.mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await fs.writeFile(tmp, content, "utf-8");
  await fs.rename(tmp, path);
}

async function writeBoth(root: string, log: RootLog, items: readonly TaskQueueItem[]): Promise<void> {
  fillEstimates(log.rows, items);
  const phasesPath = join(root, ".mycl", PIECE_PHASES_CSV);
  const piecesPath = join(root, ".mycl", PIECES_CSV);
  await atomicWrite(phasesPath, renderPhasesCsv(log.rows)).catch((e: unknown) => {
    throw new Error(`${PIECE_PHASES_CSV} yazılamadı: ${String(e)}`);
  });
  let previous: string[][] = [];
  try {
    previous = parseCsv(await fs.readFile(piecesPath, "utf-8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw new Error(`${PIECES_CSV} okunamadı: ${String(e)}`);
  }
  await atomicWrite(piecesPath, renderPiecesCsv(items, log.rows, previous)).catch((e: unknown) => {
    throw new Error(`${PIECES_CSV} yazılamadı: ${String(e)}`);
  });
}

/** Geçişin başlangıcından bu yana denetim olayları (kuyruk sonu yetmezse bütün kayıt). Okunamazsa boş (sonuç "kesildi"/"düştü"). */
async function auditSince(root: string, since: number): Promise<AuditEvent[]> {
  try {
    const tail = await readAuditLogTail(root, 3000);
    if (tail.length > 0 && tail[0]!.ts > since) return await readAuditLog(root);
    return tail;
  } catch {
    return [];
  }
}

async function closeOpen(root: string, log: RootLog, now: number, askqNow: number, taskId?: string): Promise<boolean> {
  const targets = [...log.open.entries()].filter(([id]) => taskId === undefined || id === taskId);
  if (targets.length === 0) return false;
  const since = Math.min(...targets.map(([, o]) => log.rows[o.idx]?.start ?? now));
  const events = await auditSince(root, since);
  for (const [id, o] of targets) {
    log.open.delete(id);
    const row = log.rows[o.idx];
    if (!row) continue;
    row.end = now;
    row.actualMs = Math.max(0, now - row.start - Math.max(0, askqNow - o.askqAtStart));
    row.result = phaseRowOutcome(events, row.phase, row.start, o.failedAt);
  }
  return true;
}

/**
 * Faz geçişi başladı: projede açık kalan satırlar kapanır (aynı anda tek akış koşar; sonuç denetim kaydından), bu iş ve faz için
 * "sürüyor" satırı açılır ve iki dosya yazılır.
 */
export function startPhaseRow(
  root: string,
  p: { taskId: string; phase: number; now: number; askqNow: number; items: readonly TaskQueueItem[] },
): Promise<void> {
  return serial(async () => {
    const log = await rootLog(root);
    await closeOpen(root, log, p.now, p.askqNow);
    const run = log.rows.filter((r) => r.piece === p.taskId && r.phase === p.phase).length + 1;
    log.rows.push({ piece: p.taskId, phase: p.phase, run, start: p.now, result: "sürüyor" });
    log.open.set(p.taskId, { idx: log.rows.length - 1, askqAtStart: p.askqNow });
    await writeBoth(root, log, p.items);
  });
}

/** İş bitti, kuyruğa döndü, durdu, iptal edildi ya da parçalara devredildi: işin açık satırı kapanır (sonuç denetim kaydından). */
export function closePhaseRows(
  root: string,
  p: { taskId: string; now: number; askqNow: number; items: readonly TaskQueueItem[] },
): Promise<void> {
  return serial(async () => {
    const log = await rootLog(root);
    if (await closeOpen(root, log, p.now, p.askqNow, p.taskId)) await writeBoth(root, log, p.items);
  });
}

/** Faz düşüş yoluna girdi: açık satır kapanırken faz bu andan sonra tamamlanmadıysa "düştü" sayılır. Yalnız bellekte işaret. */
export function markPhaseRowFailed(root: string, phase: number, now: number): void {
  const log = roots.get(root);
  if (!log) return;
  for (const o of log.open.values()) if (log.rows[o.idx]?.phase === phase) o.failedAt = now;
}

/** Kuyruk değişti ya da proje açıldı: iki dosya yeniden yazılır (iş tablosu kuyruktan; önceki süreçten açık satırlar "kesildi"). */
export function writeTaskLogs(root: string, items: readonly TaskQueueItem[]): Promise<void> {
  return serial(async () => writeBoth(root, await rootLog(root), items));
}
