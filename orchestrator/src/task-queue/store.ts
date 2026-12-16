// task-queue/store — append/read/remove (tombstone) helpers.
//
// Pattern: abandoned-intents.ts + agent-memory/store.ts reuse. Atomic POSIX
// O_APPEND + fsync. Silme = tombstone append (`{ _deleted: id }`). Read tarafı
// tombstone'ları matchedID'leri filter eder.

import { promises as fs } from "node:fs";
import { open as openSync } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { PhaseEstimate } from "../cost-forecast.js";
import { enrichRecord } from "../record-context.js";
import { parseRequestedLanguage } from "../types.js";
import {
  MAX_TASK_AUTO_RETRIES,
  TASK_SOURCES,
  TASK_STATUSES,
  TaskQueueError,
  type PieceCodeInput,
  type TaskQueueItem,
  type TaskQueuePatch,
  type TaskQueueTombstone,
  type TaskSource,
  type TaskStatus,
} from "./types.js";

const MYCL_DIR = ".mycl";
const QUEUE_FILE = "task-queue.jsonl";

function queuePath(projectRoot: string): string {
  return join(projectRoot, MYCL_DIR, QUEUE_FILE);
}

async function appendLine<T extends object>(
  path: string,
  entry: T,
): Promise<void> {
  await fs.mkdir(dirname(path), { recursive: true });
  // v15.6 metadata enrichment (_session, _iter, _phase, _schema_v, _record_ts)
  const enriched = enrichRecord(entry, 1);
  const line = JSON.stringify(enriched) + "\n";
  const fh = await openSync(path, "a");
  try {
    await fh.write(line);
    await fh.sync();
  } finally {
    await fh.close();
  }
}

export async function appendTask(
  projectRoot: string,
  task: TaskQueueItem,
): Promise<void> {
  await appendLine(queuePath(projectRoot), task);
}

/**
 * Prompt 194: Faz 2 sonucunun iş parçalarını ve üst işin "split" yamasını TEK yazımda (tek write + fsync) ekler — parçalar
 * eklenip üst iş koşmaya devam eden yarım durum (aynı işin hem bütün hem parça olarak koşması) oluşmasın.
 */
export async function appendWorkPieces(
  projectRoot: string,
  parentId: string,
  pieces: TaskQueueItem[],
): Promise<void> {
  const parentPatch: TaskQueuePatch = { _patch: parentId, ts: Date.now(), status: "split", piece_count: pieces.length };
  await appendEntries(queuePath(projectRoot), [...pieces, parentPatch]);
}

/**
 * Prompt 198: ileti girişinin üst işini ve parçalarını TEK yazımda ekler — önce parçalar, sonra üst iş (`appendWorkPieces` deseni:
 * dosyada üst iş varsa parçaları da vardır).
 */
export async function appendMessagePieces(
  projectRoot: string,
  parent: TaskQueueItem,
  pieces: readonly TaskQueueItem[],
): Promise<void> {
  await appendEntries(queuePath(projectRoot), [...pieces, parent]);
}

/** Kayıtları tek write + fsync ile ekler (birlikte anlamlı satırlar yarım kalmasın). */
async function appendEntries(path: string, entries: readonly object[]): Promise<void> {
  await fs.mkdir(dirname(path), { recursive: true });
  const lines = entries.map((e) => JSON.stringify(enrichRecord(e, 1)) + "\n").join("");
  const fh = await openSync(path, "a");
  try {
    await fh.write(lines);
    await fh.sync();
  } finally {
    await fh.close();
  }
}

export async function removeTask(
  projectRoot: string,
  taskId: string,
): Promise<void> {
  const tombstone: TaskQueueTombstone = {
    _deleted: taskId,
    ts: Date.now(),
  };
  await appendLine(queuePath(projectRoot), tombstone);
}

/**
 * Var olan bir task'ın alanlarını günceller (append-only patch). Yalnız verilen
 * alanlar değişir; read tarafı id başına en SON patch'i taban kayda merge eder.
 * `status="done"` ile birlikte `completed_at` damgalanmalıdır (çağıran sorumlu).
 */
export async function patchTask(
  projectRoot: string,
  taskId: string,
  patch: Pick<
    TaskQueuePatch,
    | "priority"
    | "status"
    | "started_at"
    | "completed_at"
    | "attempts"
    | "last_fail"
    | "seen_count"
    | "resume_phase"
    | "resume_iter_ts"
    | "request_ts"
    | "piece_count"
    | "estimate_ms"
    | "estimate_phases"
    | "batch_scope"
    | "code_input"
  >,
): Promise<void> {
  const record: TaskQueuePatch = { _patch: taskId, ts: Date.now(), ...patch };
  await appendLine(queuePath(projectRoot), record);
}

const ESTIMATE_SOURCES: ReadonlySet<string> = new Set(["project", "shared", "baseline", "skipped"]);

/** Prompt 194: kayıttaki faz başına tahmini doğrular (bozuk satır atlanır; dizi değilse yok sayılır). */
function parseEstimatePhases(raw: unknown): PhaseEstimate[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: PhaseEstimate[] = [];
  for (const r of raw) {
    const e = r as { phase?: unknown; ms?: unknown; source?: unknown };
    if (typeof e.phase === "number" && typeof e.ms === "number" && typeof e.source === "string" && ESTIMATE_SOURCES.has(e.source)) {
      out.push({ phase: e.phase, ms: e.ms, source: e.source as PhaseEstimate["source"] });
    }
  }
  return out;
}

/** Prompt 195: kayıttaki kapsam listesi (boş olmayan dizgeler); geçersizse undefined. */
function parseScopeList(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = raw.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim());
  return out.length > 0 ? out : undefined;
}

/** Prompt 195: kayıttaki Faz 8 girdisi; spec metni yoksa geçersiz sayılır (undefined). */
function parseCodeInput(raw: unknown): PieceCodeInput | undefined {
  const r = raw as { spec?: unknown; note?: unknown; base_ref?: unknown; refused_acs?: unknown } | null;
  if (!r || typeof r !== "object" || typeof r.spec !== "string" || !r.spec.trim()) return undefined;
  const out: PieceCodeInput = { spec: r.spec, note: typeof r.note === "string" ? r.note : "" };
  if (typeof r.base_ref === "string" && /^[0-9a-f]{40}$/i.test(r.base_ref)) out.base_ref = r.base_ref;
  if (Array.isArray(r.refused_acs)) out.refused_acs = r.refused_acs.filter((x): x is string => typeof x === "string");
  return out;
}

/**
 * Tüm aktif (silinmemiş) task'ları kronolojik sırada döner.
 * Tombstone'lar `id`'ye göre filter eder.
 */
export async function readTasks(
  projectRoot: string,
): Promise<TaskQueueItem[]> {
  const p = queuePath(projectRoot);
  let raw: string;
  try {
    raw = await fs.readFile(p, "utf-8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new TaskQueueError(`read failed: ${p} — ${String(err)}`);
  }
  const lines = raw.split("\n").filter((l) => l.trim());
  const items: TaskQueueItem[] = [];
  const deletedIds = new Set<string>();
  // id → birikmiş patch (en son patch alanı kazanır; kısmî alanlar merge edilir).
  const patches = new Map<string, Partial<TaskQueueItem>>();
  for (const line of lines) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (err) {
      throw new TaskQueueError(
        `bad line in ${p}: ${line.slice(0, 100)} (${String(err)})`,
      );
    }
    const obj = parsed as Record<string, unknown>;
    if (typeof obj._deleted === "string") {
      deletedIds.add(obj._deleted);
      continue;
    }
    if (typeof obj._patch === "string") {
      const merged = { ...(patches.get(obj._patch) ?? {}) };
      if (typeof obj.priority === "number") merged.priority = obj.priority;
      if (typeof obj.status === "string" && TASK_STATUSES.has(obj.status as TaskStatus))
        merged.status = obj.status as TaskStatus;
      if (typeof obj.started_at === "number") merged.started_at = obj.started_at;
      if (typeof obj.completed_at === "number") merged.completed_at = obj.completed_at;
      if (typeof obj.attempts === "number") merged.attempts = obj.attempts;
      if (typeof obj.last_fail === "string") merged.last_fail = obj.last_fail;
      if (typeof obj.seen_count === "number") merged.seen_count = obj.seen_count;
      if (typeof obj.resume_phase === "number") merged.resume_phase = obj.resume_phase;
      if (typeof obj.resume_iter_ts === "number") merged.resume_iter_ts = obj.resume_iter_ts;
      if (typeof obj.request_ts === "number") merged.request_ts = obj.request_ts; // prompt 232
      if (typeof obj.piece_count === "number") merged.piece_count = obj.piece_count;
      if (typeof obj.estimate_ms === "number") merged.estimate_ms = obj.estimate_ms;
      const patchEst = parseEstimatePhases(obj.estimate_phases);
      if (patchEst) merged.estimate_phases = patchEst;
      // Prompt 195: `null` alanı siler (taban kayda yayılırken üstüne yazılsın diye alan tanımsız olarak tutulur).
      if (obj.batch_scope === null) merged.batch_scope = undefined;
      else {
        const scope = parseScopeList(obj.batch_scope);
        if (scope) merged.batch_scope = scope;
      }
      if (obj.code_input === null) merged.code_input = undefined;
      else {
        const input = parseCodeInput(obj.code_input);
        if (input) merged.code_input = input;
      }
      patches.set(obj._patch, merged);
      continue;
    }
    if (
      typeof obj.id === "string" &&
      typeof obj.ts === "number" &&
      typeof obj.text === "string"
    ) {
      const item: TaskQueueItem = { id: obj.id, ts: obj.ts, text: obj.text };
      // Opsiyonel alanlar — taban kayıtta varsa oku (geriye-uyumlu; eskiler yok).
      if (typeof obj.priority === "number") item.priority = obj.priority;
      if (typeof obj.status === "string" && TASK_STATUSES.has(obj.status as TaskStatus))
        item.status = obj.status as TaskStatus;
      if (typeof obj.started_at === "number") item.started_at = obj.started_at;
      if (typeof obj.completed_at === "number") item.completed_at = obj.completed_at;
      if (typeof obj.attempts === "number") item.attempts = obj.attempts;
      if (typeof obj.last_fail === "string") item.last_fail = obj.last_fail;
      if (typeof obj.source === "string" && TASK_SOURCES.has(obj.source as TaskSource))
        item.source = obj.source as TaskSource;
      if (typeof obj.from_phase === "number") item.from_phase = obj.from_phase;
      if (typeof obj.dedup_key === "string") item.dedup_key = obj.dedup_key;
      if (typeof obj.seen_count === "number") item.seen_count = obj.seen_count;
      if (typeof obj.resume_phase === "number") item.resume_phase = obj.resume_phase;
      if (typeof obj.resume_iter_ts === "number") item.resume_iter_ts = obj.resume_iter_ts;
      if (typeof obj.request_ts === "number") item.request_ts = obj.request_ts; // prompt 232
      if (typeof obj.source_text === "string") item.source_text = obj.source_text; // prompt 97: kullanıcının kendi metni
      // Prompt 194: iş parçası alanları.
      if (typeof obj.parent_id === "string") item.parent_id = obj.parent_id;
      if (typeof obj.piece_index === "number") item.piece_index = obj.piece_index;
      if (typeof obj.piece_count === "number") item.piece_count = obj.piece_count;
      if (typeof obj.requested_language === "string") item.requested_language = parseRequestedLanguage(obj.requested_language);
      if (typeof obj.estimate_ms === "number") item.estimate_ms = obj.estimate_ms;
      const baseEst = parseEstimatePhases(obj.estimate_phases);
      if (baseEst) item.estimate_phases = baseEst;
      items.push(item);
    }
  }
  return items
    .filter((it) => !deletedIds.has(it.id))
    .map((it) => {
      const patch = patches.get(it.id);
      return patch ? { ...it, ...patch } : it;
    });
}

/** Bir task'ın efektif durumu (alan yoksa "pending" — geriye-uyumlu). */
export function taskStatus(item: TaskQueueItem): TaskStatus {
  return item.status ?? "pending";
}

/**
 * Prompt 195: Faz 3–7'sini bitirip kodunun paralel kümede yazılmasını bekleyen iş parçası. Kuyrukta "pending" görünür ama
 * sıradaki iş olarak seçilmez; kümenin son üyesi Faz 8'e gelince kodu ötekilerle birlikte yazılır.
 */
export function isStagedPiece(item: TaskQueueItem): boolean {
  return item.parent_id !== undefined && taskStatus(item) === "pending" && Boolean(item.code_input?.spec);
}

/**
 * Prompt 235: MyCL'in kendi yazdığı "elle incele" notu. Kuyrukta bekleyen olarak GÖRÜNÜR ama kendiliğinden başlamaz — var olan
 * kural: deneme tavanındaki bekleyen iş otomatik seçilmez (`nextPendingTask`), listede "Bekliyor (otomatik denenmez)" ve
 * "Tekrar Dene" ile görünür. Yeni durum, alan ya da kaynak türü yok. Deneme 253: not kullanıcı isteği gibi Faz 1'den koşuyordu.
 */
export function manualReviewNote(id: string, ts: number, text: string): TaskQueueItem {
  return { id, ts, text, status: "pending", source: "manual", attempts: MAX_TASK_AUTO_RETRIES };
}

/**
 * SAF (prompt 235): döngü kırıcının otomatik cevap dalında, düşen faz bir kuyruk işine aitken iletinin metni. Kuyruğun
 * gerçekte yapacağını söyler: returnTaskToPending'in kuralıyla (kesinti beklenirken deneme sayılmaz; sayıldıktan sonra
 * tavanın altındaysa yeniden denenir, değilse listede bekler).
 */
export function loopBreakQueueMessage(phase: number, streak: number, attempts: number, outageWaiting: boolean): string {
  const head =
    `⛔ Faz ${phase} art arda ${streak} kez geçemedi VE test takımı yeşil değil (kod bozuk olabilir). ` +
    `Sessizce "tamam" saymıyorum (çıta düşmez); neden işin kaydına yazılıyor, ayrı not açmadım. `;
  if (outageWaiting) return head + "LLM erişimi kapalı: bu koşu deneme sayılmıyor, iş kuyrukta bekleyip erişim açılınca yeniden denenecek.";
  const next = attempts + 1;
  return next < MAX_TASK_AUTO_RETRIES
    ? head + `İş kuyruğa dönüp baştan yeniden denenecek (${next + 1}. deneme, en çok ${MAX_TASK_AUTO_RETRIES}); farklı yaklaşımla ele alınacak.`
    : head + `Deneme hakkı bitti (${next}/${MAX_TASK_AUTO_RETRIES}): iş listede bekliyor, kendiliğinden başlamayacak — elle inceleyip "Tekrar Dene" ile sürdür.`;
}

/**
 * Sıradaki işlenecek iş: status="pending" olanlar arasından öncelik (1=en
 * yüksek; alan yoksa Infinity = en sona) sonra eklenme zamanı (FIFO). Yoksa null.
 */
export function nextPendingTask(items: TaskQueueItem[]): TaskQueueItem | null {
  // YZLLM 2026-07-18 ("düşürme, çöz"): MAX_TASK_AUTO_RETRIES'i doldurmuş işler otomatik SEÇİLMEZ ama
  // kuyrukta pending olarak GÖRÜNÜR kalır (kaybolmaz) — kullanıcı yeni talimat verince/elle tetikleyince sürer.
  // Prompt 195: kodu paralel kümede yazılmayı bekleyen parça seçilmez (kümenin son üyesi onu Faz 8'de alır).
  const pending = items.filter(
    (it) => taskStatus(it) === "pending" && (it.attempts ?? 0) < MAX_TASK_AUTO_RETRIES && !isStagedPiece(it),
  );
  if (pending.length === 0) return null;
  // Prompt 198: ileti girişinin üst işi hiç başlamadıysa (`started_at` yok) parçaları öne geçmez — öteki işler gibi öncelik ve
  // eklenme sırasıyla seçilir, yeni iletinin parçaları önceden bekleyen işlerin önüne geçmez. İlk parçası başlayınca üst iş
  // başlamış sayılır ve kalan parçaları öne geçer (küme ardışık koşar). Üst işi kuyrukta olmayan parça bugünkü gibi öndedir.
  const ahead = (t: TaskQueueItem): boolean => {
    if (t.parent_id === undefined) return false;
    const parent = items.find((p) => p.id === t.parent_id);
    return parent === undefined || parent.started_at !== undefined;
  };
  pending.sort((a, b) => {
    // Prompt 194: iş parçaları öteki bekleyen işlerin ÖNÜNDE ve kendi sıralarıyla (önce bölünen işin parçaları, parça
    // sırasıyla). Parçası olmayan işlerin sırası değişmedi (öncelik, sonra eklenme zamanı).
    const aPiece = ahead(a);
    const bPiece = ahead(b);
    if (aPiece !== bPiece) return aPiece ? -1 : 1;
    if (aPiece && bPiece) return a.ts - b.ts || (a.piece_index ?? 0) - (b.piece_index ?? 0);
    const pa = a.priority ?? Number.POSITIVE_INFINITY;
    const pb = b.priority ?? Number.POSITIVE_INFINITY;
    if (pa !== pb) return pa - pb;
    return a.ts - b.ts;
  });
  return pending[0] ?? null;
}

/** Prompt 194: kuyrukta otomatik seçilebilecek (bekleyen, deneme tavanı dolmamış) bir iş parçası var mı. */
export function hasRunnablePiece(items: TaskQueueItem[]): boolean {
  return items.some(
    (it) => it.parent_id !== undefined && taskStatus(it) === "pending" && (it.attempts ?? 0) < MAX_TASK_AUTO_RETRIES,
  );
}

/**
 * SAF (prompt 97): yeni yineleme bir kuyruk işiyle başlarken Faz 1'e giden metin — kullanıcının kendi mesajı varsa
 * (`source_text`, tek işlik mesaj) o, yoksa görünen `text`.
 */
export function taskIntentText(task: Pick<TaskQueueItem, "text" | "source_text">): string {
  return task.source_text?.trim() ? task.source_text : task.text;
}

const SPLIT_CONTEXT_HEAD =
  "Kullanıcının iletisinin tamamı aşağıda. Bu iş yalnız yukarıdaki cümledir; iletideki öteki işler ayrı işlerdir, bu işte " +
  "yapılmaz. İletideki kısıtlar (teknoloji, veritabanı, kapı numarası, yasak, platform, biçim) bu işe de uygulanır:\n";

/**
 * SAF (prompt 270): bölünen iletide bir işin Faz 1 girdisi (`source_text` → `taskIntentText`). İşin kendi metni başta; ardından
 * kullanıcının iletisinin TAMAMI, yalnız kısıtları için: bölücü bir kısıt cümlesini ayrı iş sanıp öteki parçaya koysa da (deneme
 * 286) bu iş o kısıtı görür. İletideki öteki işler bu işte yapılmaz. Bağlam satırında rakam yok (prompt 268'in değer denetimi
 * yalnız kullanıcının yazdığı değerleri saysın).
 */
export function splitPieceIntent(pieceText: string, message: string): string {
  return `${pieceText}\n\n${SPLIT_CONTEXT_HEAD}"""\n${message}\n"""`;
}

/**
 * SAF (prompt 270): işin YALNIZ kendi metni. Paralel kümede üyelerin metinleri birleşir (birleşik niyet, kapı kısıtları, çalışma
 * ağacı ajanının brifi); orada bölünen iletinin tamamı her üyede yinelenmesin ve "öteki işler bu işte yapılmaz" cümlesi birleşik
 * işle çelişmesin diye `splitPieceIntent` eki atılır. Öteki işlerde `taskIntentText` ile aynı.
 */
export function taskOwnIntentText(task: Pick<TaskQueueItem, "text" | "source_text">): string {
  const src = task.source_text;
  return src !== undefined && src.startsWith(`${task.text}\n\n${SPLIT_CONTEXT_HEAD}`) ? task.text : taskIntentText(task);
}
