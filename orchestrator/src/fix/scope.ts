// fix/scope — "değişen kapsam" hesabı: git diff ile değişen kaynak dosyalar +
// bağımlılık-grafiği blast-radius'u. Scoped mekanik gate'ler (Faz 10/13/14)
// bunu kullanır → lint/güvenlik/birim-test yalnız değişen koda + onu import
// edenlere koşar. Tamamen deterministik (git + AST grafiği; LLM yok).
//
// YZLLM 2026-06-12 "yalnız değişen dosyaları denetle": git YOKSA (non-git proje, örn. adminpanel) git diff boş
// dönüyor → eskiden scoped HİÇ uygulanmıyor, gate'ler tüm-projeyi tarayıp ALAKASIZ açık (survey-sanitize) flag'liyordu.
// Çözüm: git boşsa codegen'in AUDIT'e yazdığı dosyalardan (tdd-prod-write/code-edit/ui-file-write) değişen-dosya türet.
// Boş kapsam (değişiklik yok / git+audit ikisi de boş) → available:false → caller tüm-proje fallback (false-confidence engeli).

import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { changedSinceIterationBase, getChangedFiles, isExcludedScopePath } from "../git.js";
import { appendAudit, readAuditLog } from "../audit.js";
import type { State } from "../types.js";
import { log } from "../logger.js";
import { emitChatMessage } from "../ipc.js";
import { buildReverseImportGraph, getAffected } from "./dep-graph/index.js";
import { hasSourceExt } from "./evidence.js";

// Dosyaya yazan/değiştiren TÜM audit event'leri — hepsinin detail'i file_path.
// EKSİK-kapsam tehlikeli (gate dokunulan dosyayı atlar → false-green), fazla-kapsam
// zararsız (zaten yalnız codegen'in dokunduğu dosyalar, tüm-proje değil) → kuşkuda DAHİL ET.
// Faz 8: tdd-prod-write/tdd-test-write/code-edit · Faz 5: ui-file-write (Write) / ui-tweak-applied (Edit).
/** TEK DOĞRULUK KAYNAĞI: task-completion.ts de bunu kullanır (kanıt kümesi iki yerde ayrışmasın). */
export const WRITE_EVENTS: ReadonlySet<string> = new Set([
  "tdd-prod-write",
  "tdd-test-write",
  "code-edit",
  "ui-file-write",
  "ui-tweak-applied",
  // Prompt 195: paralel kümede worktree'de yazılıp ana ağaca birleştirilen dosya (ajanın kendi yazma olayları worktree'nin
  // kaydında kalır; ana kayda birleştirme anında dosya başına bu olay yazılır). detail = projeye göre yol.
  "parallel-module-integrated",
]);

/** Non-git fallback: codegen'in bu iterasyonda yazdığı dosyalar (audit write-event'lerinden). Deterministik. */
async function changedFilesFromAudit(projectRoot: string, sinceTs: number): Promise<string[]> {
  const events = await readAuditLog(projectRoot).catch((e) => {
    // readAuditLog ENOENT'i (audit yok) zaten [] yapar → bu catch yalnız GERÇEK hatayı (bozulma) maskeler.
    // Sessiz [] = non-git değişen-dosya türetmesi BOŞ → scope yanlış (sessiz-fallback denetimi). Görünür kıl.
    log.error("fix-scope", "audit okunamadı — non-git değişen-dosya scope'u boş türetildi (gerçek hata)", { error: String(e) });
    return [];
  });
  const out = new Set<string>();
  for (const e of events) {
    if (e.ts < sinceTs || !e.detail) continue;
    if (WRITE_EVENTS.has(e.event)) {
      // detail = file_path (hepsi). Claude Code tool'ları MUTLAK yol verir → projeye göre
      // relative'e indir (getChangedFiles ile tutarlı); zaten relative ise olduğu gibi kalır.
      const t = e.detail.trim();
      const rel = t.startsWith(projectRoot) ? t.slice(projectRoot.length).replace(/^[/\\]+/, "") : t;
      if (rel) out.add(rel);
    }
  }
  return [...out];
}

export interface ChangedScope {
  /** Değişen kaynak dosyalar ∪ blast-radius (projectRoot-relative). */
  files: string[];
  /** Kapsam hesaplanabildi mi (değişiklik vardı). false → tüm-proje fallback. */
  available: boolean;
  /** Diff tabanı (checkpoint ref, varsa) — audit/debug. */
  since?: string;
}

const BLAST_RADIUS_DEPTH = 2;

/**
 * Scope'lanamayan sistem-seviye mekanik fazlar — scoped-touch modunda atlanır
 * (tam taramada/büyük milestone'da koşar). Sadeleştirme(11)/Perf(12)/
 * Entegrasyon(15)/Pentest(17) (Faz 17 artık sızma testi; yük testi otomatik
 * koşumu kalktı, buradaki giriş yalnız skip listesinde durur): doğası gereği
 * tüm-graf/tüm-sistem. Lint(10)/
 * Güvenlik(13)/Birim(14) scoped veya tüm-proje koşmaya devam eder.
 */
export const SCOPED_SKIP_PHASES: ReadonlySet<number> = new Set([11, 12, 15, 17]);

/**
 * Scoped-touch modu mu (değişen kapsama daralt) yoksa full mod mu (greenfield/
 * ilk build → tüm gate'ler tüm-proje)? İterasyon > 1 veya fix checkpoint'i
 * varsa scoped. İlk iterasyon + fix yok → full (büyük milestone).
 */
export function shouldComputeScope(state: {
  iteration_count?: number;
  fix_checkpoint_ref?: string;
}): boolean {
  return (state.iteration_count ?? 1) > 1 || Boolean(state.fix_checkpoint_ref);
}

/**
 * Değişen kapsamı hesapla. `since` (checkpoint ref) verilirse o commit'ten bu
 * yana; yoksa HEAD'den. Kaynak-dışı (package.json, README) ve silinmiş dosyalar
 * elenir; kalan değişenler + onları import edenler (blast-radius) birleşir.
 */
export async function computeChangedScope(
  projectRoot: string,
  since?: string,
  iterationStartTs?: number,
  /** Prompt 165: verilirse taban `resolveWorkBase` sırasıyla (düzeltme checkpoint'i → istek tabanı → HEAD) seçilir. */
  baseState?: Pick<State, "fix_checkpoint_ref" | "iteration_base_ref" | "iteration_base_ts" | "iteration_started_at">,
): Promise<ChangedScope> {
  let changed: string[] = [];
  try {
    changed = baseState
      ? (await workChangedFiles({ project_root: projectRoot, ...baseState })).files
      : await getChangedFiles(projectRoot, since, { sourceScope: true });
  } catch (err) {
    log.warn("fix/scope", "getChangedFiles failed (non-fatal)", err);
  }
  // YZLLM 2026-06-12: git diff boş (non-git proje / git yok) → audit write-event'lerinden değişen dosyaları türet
  // → scoped non-git'te de çalışır ("yalnız değişen dosyaları denetle"; yoksa full → alakasız flag).
  if (changed.length === 0 && iterationStartTs !== undefined) {
    // Prompt 166 (inceleme bulgusu): denetim kaydı yedeği de aynı kapsam dışlamasından geçer (derleme çıktısı geri gelmesin).
    changed = (await changedFilesFromAudit(projectRoot, iterationStartTs).catch(() => [])).filter((f) => !isExcludedScopePath(f));
  }

  // Yalnız var-olan kaynak dosyalar (lint/test argümanı olabilir; silinmiş/
  // kaynak-dışı elenir).
  const changedSource = changed.filter(
    (f) => hasSourceExt(f) && existsSync(join(projectRoot, f)),
  );
  if (changedSource.length === 0) {
    return { files: [], available: false, since };
  }

  const all = new Set<string>(changedSource);
  try {
    const graph = await buildReverseImportGraph(projectRoot);
    if (graph.available) {
      const seeds = changedSource.map((f) => (isAbsolute(f) ? f : join(projectRoot, f)));
      for (const a of getAffected(graph, seeds, BLAST_RADIUS_DEPTH, projectRoot)) {
        if (hasSourceExt(a.module)) all.add(a.module);
      }
    }
  } catch (err) {
    // blast-radius (sessiz-fallback denetimi): graf inşası başarısızsa scope yalnız değişen-dosyalara DARALIR →
    // etkilenen (import-eden) dosyalar taranmadan gate geçer (false-green riski). log.warn→log.error + görünür kıl.
    log.error("fix/scope", "blast-radius (ters-import grafiği) başarısız — scope yalnız değişen-dosyalar (etkilenen dosyalar atlanmış olabilir)", err);
    emitChatMessage("system", "⚠️ Etki yarıçapı hesaplanamadı — gate yalnız değişen dosyalara koştu; import eden dosyalar atlanmış olabilir.");
  }

  return { files: [...all], available: true, since };
}

// ───────── Prompt 165: "bu istekte değişenler" tabanı ─────────

export type WorkBase =
  | { kind: "fix-checkpoint"; ref: string }
  | { kind: "iteration"; ref: string }
  | { kind: "head"; reason: string };

/**
 * SAF: değişen kapsamın tabanı. Sıra: düzeltme checkpoint'i (geçerli sha; düzeltme başladığı andan beri — en dar ve en kesin,
 * bugünkü davranış aynen) → istek tabanı (bu isteğe aitse) → HEAD (bugünkü yol; neden döner, çağıran görünür yazar).
 */
export function resolveWorkBase(
  state: Pick<State, "fix_checkpoint_ref" | "iteration_base_ref" | "iteration_base_ts" | "iteration_started_at">,
): WorkBase {
  const fx = state.fix_checkpoint_ref;
  if (fx && /^[0-9a-f]{4,40}$/i.test(fx)) return { kind: "fix-checkpoint", ref: fx };
  if (state.iteration_started_at === undefined) return { kind: "head", reason: "istek başlangıcı yok" };
  if (!state.iteration_base_ref) return { kind: "head", reason: "istek tabanı kaydedilmemiş" };
  if (state.iteration_base_ts !== state.iteration_started_at) return { kind: "head", reason: "istek tabanı başka bir isteğe ait" };
  return { kind: "iteration", ref: state.iteration_base_ref };
}

/** Kayıt ayrıntısı için tabanın kısa adı. */
export function workBaseLabel(b: WorkBase): "fix-checkpoint" | "iteration" | "head" {
  return b.kind;
}

const _baseNoted = new Set<string>();

/**
 * Prompt 165: istek tabanı kullanılamadı → bugünkü yol çalışır AMA görünür (kural 4): sohbete tek satır + denetim olayı
 * `iteration-base-missing` — istek başına bir kez (birden çok tüketici aynı nedeni tekrar yazmasın).
 */
export async function noteIterationBaseMissing(projectRoot: string, iterationTs: number | undefined, reason: string): Promise<void> {
  const key = `${projectRoot}|${iterationTs ?? 0}`;
  if (_baseNoted.has(key)) return;
  _baseNoted.add(key);
  emitChatMessage(
    "system",
    `ℹ️ Bu istekte değişen dosyalar istek başındaki duruma göre hesaplanamadı (${reason}) — eski yol kullanılıyor (son kayda ya da denetim kaydına göre; önceki işler de "değişmiş" görünebilir).`,
  );
  await appendAudit(projectRoot, {
    ts: Date.now(),
    phase: 0,
    event: "iteration-base-missing",
    caller: "mycl-orchestrator",
    detail: `neden=${reason}`.slice(0, 200),
  }).catch((e: unknown) => log.warn("fix/scope", "iteration-base-missing yazılamadı", e));
}

/**
 * Prompt 221: bu istekte (istek tabanından beri) eklenen ya da değişen dosyalar, dosya durumundan. Düzeltme checkpoint'i bu sorunun
 * tabanı değildir ("bu istekte ne değişti"). Taban yoksa ya da okunamazsa görünür not (`noteIterationBaseMissing`, istek başına bir
 * kez) ve `null`: çağıran bugünkü yoluna (yazma olaylarına) döner. Prompt 220'nin tamamlanma kanıtı ve Faz 8 borç taraması kullanır.
 */
export async function requestChangedFiles(
  state: Pick<State, "project_root" | "fix_checkpoint_ref" | "iteration_base_ref" | "iteration_base_ts" | "iteration_started_at">,
): Promise<string[] | null> {
  let reason: string;
  try {
    const base = resolveWorkBase({ ...state, fix_checkpoint_ref: undefined });
    if (base.kind === "iteration") {
      const r = await changedSinceIterationBase(state.project_root, base.ref);
      if (r.ok) return r.files;
      reason = r.reason;
    } else reason = base.kind === "head" ? base.reason : "istek tabanı seçilemedi";
  } catch (e) {
    reason = `dosya durumu ölçülemedi: ${String(e).slice(0, 120)}`;
  }
  await noteIterationBaseMissing(state.project_root, state.iteration_started_at, reason).catch(() => {});
  return null;
}

/**
 * Prompt 165: bu işte eklenen/değişen dosyalar (silinenler hariç) ve — istek tabanında — eklenen/değişen satırlar. Taban
 * `resolveWorkBase` sırasıyla; istek tabanı okunamazsa görünür not + HEAD yolu. `lines` yalnız istek tabanında dolu (öteki
 * yollarda çağıran `getChangedLineNumbers` kullanır).
 */
export async function workChangedFiles(
  state: Pick<State, "project_root" | "fix_checkpoint_ref" | "iteration_base_ref" | "iteration_base_ts" | "iteration_started_at">,
): Promise<{ files: string[]; lines: Map<string, Set<number>> | null; base: WorkBase }> {
  const base = resolveWorkBase(state);
  if (base.kind === "iteration") {
    const r = await changedSinceIterationBase(state.project_root, base.ref);
    if (r.ok) return { files: r.files, lines: r.lines, base };
    await noteIterationBaseMissing(state.project_root, state.iteration_started_at, r.reason);
    const head = { kind: "head" as const, reason: r.reason };
    return { files: await getChangedFiles(state.project_root, undefined, { sourceScope: true }), lines: null, base: head };
  }
  if (base.kind === "head") await noteIterationBaseMissing(state.project_root, state.iteration_started_at, base.reason);
  return {
    files: await getChangedFiles(state.project_root, base.kind === "fix-checkpoint" ? base.ref : undefined, { sourceScope: true }),
    lines: null,
    base,
  };
}
