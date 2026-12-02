// audit — append-only NDJSON audit log.
//
// Yer: <project_root>/.mycl/audit.log
// Format: her satır bir JSON AuditEvent. POSIX append (O_APPEND) atomic'tir
// satır boyutlarında — concurrent writer'lar bile iç içe geçmez (POSIX
// PIPE_BUF garantisi içinde).
//
// Kurallar (ADR-010):
// - Yalnızca MyCL orchestrator + bridge yazar; Claude doğrudan yazmaz.
// - Event isimleri ASCII safe (TR karakter yok).
// - caller alanı zorunlu — kim yazdığını belgelemek için.

import { promises as fs } from "node:fs";
import { open as openSync } from "node:fs/promises";
import { join, dirname } from "node:path";
import { enrichRecord } from "./record-context.js";
import { ledgerAppend } from "./audit-ledger.js";
import type { AuditEvent, CostRecord, DecisionRecord } from "./types.js";

const AUDIT_FILE = "audit.log";
const DECISIONS_FILE = "decisions.jsonl";
const COST_FILE = "cost.jsonl";
const MYCL_DIR = ".mycl";

const ASCII_RE = /^[\x20-\x7E]+$/;

export class AuditError extends Error {
  override readonly name = "AuditError";
}

/**
 * Spec.md beklenirken bulunamadığında atılır. Caller faz controller'ı bunu
 * yakalayıp emitError + return fail yapmalı — sessizce boş context'le devam
 * etmek YASAK (fallback yok).
 */
export class SpecMissingError extends Error {
  override readonly name = "SpecMissingError";
}

/**
 * Spec.md'de istenen bölüm bulunamadığında atılır.
 */
export class SpecSectionMissingError extends Error {
  override readonly name = "SpecSectionMissingError";
}

function auditPath(projectRoot: string): string {
  return join(projectRoot, MYCL_DIR, AUDIT_FILE);
}

/**
 * Tek event append eder. ASCII validation + atomic line write (O_APPEND).
 */
export async function appendAudit(
  projectRoot: string,
  event: AuditEvent,
): Promise<void> {
  if (!ASCII_RE.test(event.event)) {
    throw new AuditError(
      `event name must be ASCII safe: ${JSON.stringify(event.event)}`,
    );
  }
  // v15.6: metadata enrichment (`_schema_v`, `_session`, `_iter`, `_phase`,
  // `_record_ts`) — dataset/replay için sabit anchor alanları.
  const enriched = enrichRecord(event, 1);
  const line = JSON.stringify(enriched) + "\n";
  const p = auditPath(projectRoot);
  await fs.mkdir(dirname(p), { recursive: true });
  // O_APPEND mode'da yazılan her satır POSIX append guarantee'sinden
  // faydalanır (PIPE_BUF altında atomic).
  // Süreç içi tanık (audit-ledger.ts): hüküm bu dosyadan geri okunuyor → yazılan her satırın özeti
  // bellekte tutulur, hüküm öncesinde dosya onunla karşılaştırılır. Yazım davranışı aynı.
  await ledgerAppend(p, line, "strict", async () => {
    const fh = await openSync(p, "a");
    try {
      await fh.write(line);
      await fh.sync();
    } finally {
      await fh.close();
    }
  });
}

/** Hükmün üretildiği defterin mutlak yolu (bütünlük doğrulaması için). */
export function auditLogPath(projectRoot: string): string {
  return auditPath(projectRoot);
}

/**
 * ADR karar kaydı append eder (`.mycl/decisions.jsonl`). appendAudit ile aynı
 * atomic O_APPEND deseni; enrichRecord YOK (ADR kendi sabit şemasını taşır).
 * Karar veren fazlar (Brief/Spec/DB) onay anında çağırır.
 */
export async function appendDecision(
  projectRoot: string,
  rec: DecisionRecord,
): Promise<void> {
  const line = JSON.stringify(rec) + "\n";
  const p = join(projectRoot, MYCL_DIR, DECISIONS_FILE);
  await fs.mkdir(dirname(p), { recursive: true });
  const fh = await openSync(p, "a");
  try {
    await fh.write(line);
    await fh.sync();
  } finally {
    await fh.close();
  }
}

const HANDOFFS_FILE = "handoffs.jsonl";
const WTF_FILE = "wtf.jsonl";

/**
 * WTF / "gotcha" kaydı (Cichra karar-yakalama, 4. biçim): "bu tuhaf/sezgi-dışı şey BİLEREK böyle, sebebi şu —
 * dokunurken dikkat (tuzak / taşıyıcı kod)". Gelecekteki insan/yapay-zekânın load-bearing bir şeyi yanlışlıkla
 * bozmasını önler. AYRI dosya (`.mycl/wtf.jsonl`); recall'a enjekte edilir (dokunmadan ÖNCE okunur). appendDecision deseni.
 */
export interface WtfRecord {
  ts: number;
  /** İlgili dosya/konum (varsa). */
  location?: string;
  /** "Şu tuhaf görünüyor ama X yüzünden bilerek böyle / Y'ye dokunma" — kısa. */
  note: string;
}

export async function appendWtf(projectRoot: string, rec: WtfRecord): Promise<void> {
  const line = JSON.stringify(rec) + "\n";
  const p = join(projectRoot, MYCL_DIR, WTF_FILE);
  await fs.mkdir(dirname(p), { recursive: true });
  const fh = await openSync(p, "a");
  try {
    await fh.write(line);
    await fh.sync();
  } finally {
    await fh.close();
  }
}

/** wtf.jsonl'i okur (bozuk satır atlanır). Dosya yoksa []. */
export async function readWtf(projectRoot: string): Promise<WtfRecord[]> {
  const p = join(projectRoot, MYCL_DIR, WTF_FILE);
  let raw: string;
  try {
    raw = await fs.readFile(p, "utf-8");
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new AuditError(`wtf read failed: ${String(err)}`);
  }
  const out: WtfRecord[] = [];
  for (const line of raw.split("\n").filter((l) => l.trim())) {
    try {
      out.push(JSON.parse(line) as WtfRecord);
    } catch (err) {
      console.error(`[wtf] bad line skipped: ${line.slice(0, 100)} (${err})`);
    }
  }
  return out;
}

/**
 * KALICI KABUL KAYDI (FIX D, YZLLM 2026-07-01: "kabul edilen bulgu bir daha sorulmasın").
 * Kullanıcı bir gate bulgusunu (tech-debt) KALICI kabul edince buraya yazılır → tech-debt-scanner
 * o (dosya+kategori+snippet) anahtarını sonraki iterasyonlarda ATLAR → aynı-soru döngüsü kalıcı kırılır.
 * GÖRÜNÜR + geri-alınabilir: `.mycl/accepted-findings.jsonl` satırını silmek bulguyu yeniden aktive eder.
 * snippet NORMALİZE saklanır (scanner ile aynı) — FARKLI snippet (yeni gerçek parola) → farklı anahtar → yine işaretlenir.
 */
export interface AcceptedFinding {
  ts: number;
  /** Bulgu kapsamı — şimdilik yalnız tech-debt gate. */
  scope: "tech-debt";
  /** Bulgunun geçtiği dosya (proje-göreli veya scanner'ın verdiği path). */
  file: string;
  /** tech-debt kategorisi (todo_comment/mock_in_prod/hardcoded_credential/empty_catch/skipped_test). */
  category: string;
  /** NORMALİZE snippet (acceptedFindingKey ile aynı normalizasyon — eşleşme için). */
  snippet: string;
  /** Kullanıcının kabul gerekçesi (opsiyonel — "kasıtlı dev-login", vb.). */
  reason?: string;
}

const ACCEPTED_FINDINGS_FILE = "accepted-findings.jsonl";

export async function appendAcceptedFinding(projectRoot: string, rec: AcceptedFinding): Promise<void> {
  const line = JSON.stringify(rec) + "\n";
  const p = acceptedFindingsPath(projectRoot);
  await fs.mkdir(dirname(p), { recursive: true });
  // "additions" tanığı: MyCL'in yazmadığı EKLENMİŞ satır yakalanır (bir bulguyu kalıcı susturur);
  // satır SİLMEK serbest kalır — yukarıda belgelenen "satırı sil → bulgu yeniden aktif" akışı korunur.
  await ledgerAppend(p, line, "additions", async () => {
    const fh = await openSync(p, "a");
    try {
      await fh.write(line);
      await fh.sync();
    } finally {
      await fh.close();
    }
  });
}

/** Kalıcı kabul kaydının mutlak yolu (bütünlük doğrulaması için). */
export function acceptedFindingsPath(projectRoot: string): string {
  return join(projectRoot, MYCL_DIR, ACCEPTED_FINDINGS_FILE);
}

/** accepted-findings.jsonl'i okur (bozuk satır atlanır). Dosya yoksa []. */
export async function readAcceptedFindings(projectRoot: string): Promise<AcceptedFinding[]> {
  const p = join(projectRoot, MYCL_DIR, ACCEPTED_FINDINGS_FILE);
  let raw: string;
  try {
    raw = await fs.readFile(p, "utf-8");
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new AuditError(`accepted-findings read failed: ${String(err)}`);
  }
  const out: AcceptedFinding[] = [];
  for (const line of raw.split("\n").filter((l) => l.trim())) {
    try {
      out.push(JSON.parse(line) as AcceptedFinding);
    } catch (err) {
      console.error(`[accepted-findings] bad line skipped: ${line.slice(0, 100)} (${err})`);
    }
  }
  return out;
}

/**
 * Yapılandırılmış faz DEVİR (handoff) kaydı (Missions disiplini): bir faz tamamlanınca / başarısız
 * olunca durum + yapılan-iş özeti + keşfedilen sorunlar. AYRI dosya (`.mycl/handoffs.jsonl`) — audit.log'u
 * KİRLETMEZ (gate'lerin `lastEvent`/event-sayım mantığını bozmaz). Zemin: resume + uzun-koşu recall +
 * "doğrulama ilk denemede nadiren geçer → hedefli takip-özelliği" (yeniden-yazım değil). appendDecision deseni.
 */
export interface HandoffRecord {
  ts: number;
  phase: number;
  iteration: number;
  status: "complete" | "fail" | "aborted";
  /** Yapılan iş / sonuç özeti (kısa). */
  summary: string;
  /** Keşfedilen ama bu fazda kapanmayan sorunlar (sonraki iterasyon/takip için). */
  discovered?: string[];
}

export async function appendHandoff(
  projectRoot: string,
  rec: HandoffRecord,
): Promise<void> {
  const line = JSON.stringify(rec) + "\n";
  const p = join(projectRoot, MYCL_DIR, HANDOFFS_FILE);
  await fs.mkdir(dirname(p), { recursive: true });
  const fh = await openSync(p, "a");
  try {
    await fh.write(line);
    await fh.sync();
  } finally {
    await fh.close();
  }
}

/** handoffs.jsonl'i okur (bozuk satır atlanır). Dosya yoksa []. */
export async function readHandoffs(
  projectRoot: string,
): Promise<HandoffRecord[]> {
  const p = join(projectRoot, MYCL_DIR, HANDOFFS_FILE);
  let raw: string;
  try {
    raw = await fs.readFile(p, "utf-8");
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new AuditError(`handoffs read failed: ${String(err)}`);
  }
  const out: HandoffRecord[] = [];
  for (const line of raw.split("\n").filter((l) => l.trim())) {
    try {
      out.push(JSON.parse(line) as HandoffRecord);
    } catch (err) {
      console.error(`[handoffs] bad line skipped: ${line.slice(0, 100)} (${err})`);
    }
  }
  return out;
}

/** decisions.jsonl'i okur (bozuk satır atlanır). Dosya yoksa []. */
export async function readDecisions(
  projectRoot: string,
): Promise<DecisionRecord[]> {
  const p = join(projectRoot, MYCL_DIR, DECISIONS_FILE);
  let raw: string;
  try {
    raw = await fs.readFile(p, "utf-8");
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new AuditError(`decisions read failed: ${String(err)}`);
  }
  const out: DecisionRecord[] = [];
  for (const line of raw.split("\n").filter((l) => l.trim())) {
    try {
      out.push(JSON.parse(line) as DecisionRecord);
    } catch (err) {
      console.error(`[decisions] bad line skipped: ${line.slice(0, 100)} (${err})`);
    }
  }
  return out;
}

/**
 * Per-faz token kaydı append eder (`.mycl/cost.jsonl`). appendDecision deseni.
 * index.ts her faz tamamlanınca (kova boş değilse) çağırır.
 */
export async function appendCost(
  projectRoot: string,
  rec: CostRecord,
): Promise<void> {
  const line = JSON.stringify(rec) + "\n";
  const p = join(projectRoot, MYCL_DIR, COST_FILE);
  await fs.mkdir(dirname(p), { recursive: true });
  const fh = await openSync(p, "a");
  try {
    await fh.write(line);
    await fh.sync();
  } finally {
    await fh.close();
  }
}

/**
 * ADR kayıtlarını kompakt, token-hafif metne çevirir (Faz 0 + orkestratör
 * context enjeksiyonu için). Boşsa açık bir "(no prior decisions)" döner.
 */
export function formatDecisions(decisions: DecisionRecord[]): string {
  if (decisions.length === 0) return "(no prior decisions recorded)";
  return decisions
    .map((d) => {
      const reason = d.reason ? ` — ${d.reason.slice(0, 80)}` : "";
      return `- Phase ${d.phase} (iter ${d.iteration}): ${d.chosen}${reason}`;
    })
    .join("\n");
}

/** cost.jsonl'i okur (bozuk satır atlanır). Dosya yoksa []. */
export async function readCosts(projectRoot: string): Promise<CostRecord[]> {
  const p = join(projectRoot, MYCL_DIR, COST_FILE);
  let raw: string;
  try {
    raw = await fs.readFile(p, "utf-8");
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new AuditError(`cost read failed: ${String(err)}`);
  }
  const out: CostRecord[] = [];
  for (const line of raw.split("\n").filter((l) => l.trim())) {
    try {
      out.push(JSON.parse(line) as CostRecord);
    } catch (err) {
      console.error(`[cost] bad line skipped: ${line.slice(0, 100)} (${err})`);
    }
  }
  return out;
}

/**
 * Pipeline en az bir kez son fazı (Faz 17) tamamladı mı? Audit log'da
 * `phase-17-complete` event'i varsa true. Kullanıcı yeni mesaj yazınca
 * handleUserMessage bunu kontrol eder; true ise yeni iterasyon başlatır.
 * Backward compat: eski state'lerde `phase-20-complete` event'i kalmış
 * olabilir (v15.3 öncesi); o da pipeline tamamlandı sayılır.
 */
export async function wasPipelineCompleted(
  projectRoot: string,
): Promise<boolean> {
  const events = await readAuditLog(projectRoot);
  return events.some(
    (e) => e.event === "phase-17-complete" || e.event === "phase-20-complete",
  );
}

/**
 * Spec.md'den belirli bir başlık altındaki bölümü çıkarır. qa-askq fazlarına
 * (Faz 6 AC, Faz 9 Risks) context enjeksiyonu için.
 *
 * Fallback YASAK:
 *   - Spec.md dosya yoksa → `SpecMissingError` throw.
 *   - Diğer fs error (permission) → `AuditError` throw.
 *   - Heading bulunamazsa → `SpecSectionMissingError` throw.
 *
 * Caller catch edip emitError + return fail yapmalı — sessizce boş string
 * dönmek hata gizler.
 *
 * Section regex: `## Heading` ile başlayan satırdan bir sonraki `## ` veya
 * EOF'a kadar — section gövdesi.
 */
export async function extractSpecSection(
  projectRoot: string,
  heading: string,
  // Faz 3 (devs/, YZLLM 2026-06-16): per-iter caller currentSpecPath(state) geçer; default kök (geri-uyum).
  specPath: string = join(projectRoot, MYCL_DIR, "spec.md"),
): Promise<string> {
  let raw: string;
  try {
    raw = await fs.readFile(specPath, "utf-8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      throw new SpecMissingError(`spec.md not found at ${specPath}`);
    }
    throw new AuditError(`spec.md read failed: ${String(err)}`);
  }
  const lines = raw.split("\n");
  const start = lines.findIndex(
    (l) => l.trim().toLowerCase() === `## ${heading.toLowerCase()}`,
  );
  if (start < 0) {
    throw new SpecSectionMissingError(
      `section "## ${heading}" not found in spec.md`,
    );
  }
  const rest = lines.slice(start + 1);
  const endRel = rest.findIndex((l) => /^## /.test(l));
  const body = endRel < 0 ? rest : rest.slice(0, endRel);
  return body.join("\n").trim();
}

/**
 * v15.7 (2026-05-25): Sadece audit'in SON N event'ini okur. Büyük projelerde
 * audit.log MB seviyesine çıkar (100+ iterasyon → 2-5 MB); caller'ların çoğu
 * sadece son birkaç event'e ihtiyaç duyar. Bu helper full read yerine tail
 * okur → ~5K input token + disk I/O tasarrufu/agent call.
 *
 * Boyut < 100 KB ise full read fallback (tail logic overkill). Büyükse:
 * fs.open + offset-based read; ilk partial line drop (tail rastgele yerden
 * başlayabilir).
 *
 * **DİKKAT — bu fonksiyonu KULLANMA YERLERİ:**
 * - `wasPipelineCompleted` (tarihte herhangi bir phase-17-complete arıyor; tail
 *   yetmez) — readAuditLog kullansın.
 * - Per-iteration check eden caller'lar — full audit gerekli.
 *
 * Kullanılabilir yerler:
 * - Agent context build (son 10 event inject ediliyor, 100 tail bol bol yeter)
 * - Phase gate evaluation (sadece o phase'in event'leri lazım)
 * - detectInterruptedPhase1 (son iteration-N-start aramak için)
 */
export async function readAuditLogTail(
  projectRoot: string,
  maxLines = 500,
): Promise<AuditEvent[]> {
  const p = auditPath(projectRoot);
  let stats;
  try {
    stats = await fs.stat(p);
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new AuditError(`audit stat failed: ${String(err)}`);
  }
  const FULL_READ_THRESHOLD = 100 * 1024; // < 100 KB → fallback full
  if (stats.size <= FULL_READ_THRESHOLD) {
    const all = await readAuditLog(projectRoot);
    return all.slice(-maxLines);
  }
  // Tail read: son ~maxLines * 250 byte (heuristic, audit event ~200 byte ort.)
  const tailBytes = Math.min(stats.size, maxLines * 250);
  const fh = await fs.open(p, "r");
  try {
    const buf = Buffer.alloc(tailBytes);
    await fh.read(buf, 0, tailBytes, stats.size - tailBytes);
    const raw = buf.toString("utf-8");
    // İlk partial satırı drop — tail offset rastgele yerden başlamış olabilir
    const firstNewline = raw.indexOf("\n");
    const usable = firstNewline >= 0 ? raw.slice(firstNewline + 1) : raw;
    const lines = usable.split("\n").filter((l) => l.trim());
    const events: AuditEvent[] = [];
    for (const line of lines) {
      try {
        events.push(JSON.parse(line) as AuditEvent);
      } catch {
        // bozuk satır skip (full read'deki davranışla tutarlı)
      }
    }
    return events.slice(-maxLines);
  } finally {
    await fh.close();
  }
}

/**
 * Prompt 152: denetim kaydının İLK geçerli olayının zaman damgası (projenin MyCL'deki ilk kaydı; kayıt yalnız eklenir, hiç
 * kırpılmaz). Yalnız dosyanın başı okunur. Dosya yoksa `undefined`; başka okuma hatası fırlatır (çağıran görünür yazar).
 */
export async function readFirstAuditTimestamp(projectRoot: string): Promise<number | undefined> {
  const p = auditPath(projectRoot);
  let fh;
  try {
    fh = await fs.open(p, "r");
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new AuditError(`audit open failed: ${String(err)}`);
  }
  try {
    // Satır satır, parça parça okunur (inceleme bulgusu: sabit 64 KB ilk satırı uzun olan kayıtta yaşı hep "bilinmiyor"
    // yapardı). En çok 4 MB; ilk geçerli olay bulununca durur.
    const CHUNK = 64 * 1024;
    const MAX = 4 * 1024 * 1024;
    let pos = 0;
    let carry = "";
    const firstTs = (line: string): number | undefined => {
      if (!line.trim()) return undefined;
      try {
        const ts = (JSON.parse(line) as { ts?: unknown }).ts;
        if (typeof ts === "number" && Number.isFinite(ts) && ts > 0) return ts;
      } catch {
        // bozuk satır → sonraki satır (readAuditLog ile aynı tolerans)
      }
      return undefined;
    };
    while (pos < MAX) {
      const buf = Buffer.alloc(CHUNK);
      const { bytesRead } = await fh.read(buf, 0, CHUNK, pos);
      if (bytesRead === 0) return firstTs(carry);
      pos += bytesRead;
      const parts = (carry + buf.subarray(0, bytesRead).toString("latin1")).split("\n");
      carry = parts.pop() ?? "";
      for (const raw of parts) {
        const ts = firstTs(Buffer.from(raw, "latin1").toString("utf-8"));
        if (ts !== undefined) return ts;
      }
    }
    return undefined;
  } finally {
    await fh.close();
  }
}

/**
 * Tüm audit history'sini okur. Bozuk satırlar atlanır (warn'a düşer).
 */
export async function readAuditLog(projectRoot: string): Promise<AuditEvent[]> {
  const p = auditPath(projectRoot);
  let raw: string;
  try {
    raw = await fs.readFile(p, "utf-8");
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new AuditError(`audit read failed: ${String(err)}`);
  }
  const lines = raw.split("\n").filter((l) => l.trim());
  const events: AuditEvent[] = [];
  for (const line of lines) {
    try {
      events.push(JSON.parse(line) as AuditEvent);
    } catch (err) {
      console.error(`[audit] bad line skipped: ${line.slice(0, 100)} (${err})`);
    }
  }
  return events;
}
