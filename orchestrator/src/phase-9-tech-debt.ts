// phase-9-tech-debt — Faz 9 (Risk Review) için teknik borç kontrolü.
//
// Kullanıcı kuralı (2026-06-03): "Faz 9'da teknik borç kontrolü de yapsın" +
// "sadece o iterasyondaki iş için". Yani Faz 8'in per-dosya gate'ini tamamlar:
// Faz 9'da BU İTERASYONDA değişen/oluşturulan ÜRETİM dosyaları deterministik
// taranır (scanTechDebt), bulgular risk-review bağlamına enjekte edilir; ajan
// her birini + semantik borcu (duplikasyon/dead-code/sızan soyutlama) skip/fix/
// rule olarak gezer. ÖNCEDEN var olan proje borcu KAPSAM DIŞI (tüm proje değil).
//
// "Bu iterasyonun işi" = getChangedFiles(root, fix_checkpoint_ref):
//   - fix/iterate: checkpoint ref'inden bu yana (computeChangedScope ile aynı taban).
//   - create: ref yok → HEAD diff + untracked (greenfield'da hepsi yeni).
// Saf çekirdek (scanFiles + render) test edilebilir; IO impure katmanda.

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { hasSourceExt } from "./fix/evidence.js";
import { isGitRepo, statusChangesSinceIterationBase, type StatusChange } from "./git.js";
import { resolveWorkBase, workChangedFiles, workBaseLabel } from "./fix/scope.js";
import { buildReverseImportGraph, getAffected, type DependencyGraph } from "./fix/dep-graph/index.js";
import { inNonSourceDir } from "./file-classify.js";
import { log } from "./logger.js";
import {
  isTestPath,
  scanTechDebt,
  acceptedFindingKey,
  SECURITY_TECH_DEBT_CATEGORIES,
  type TechDebtFinding,
} from "./tech-debt-scanner.js";
import { appendAudit, readAcceptedFindings } from "./audit.js";
import type { State } from "./types.js";

export interface FileTechDebt {
  path: string;
  findings: TechDebtFinding[];
}

export interface IterationTechDebt {
  /** Yalnız bulgusu olan dosyalar (boş array = temiz). */
  files: FileTechDebt[];
  /** Bu iterasyonda taranan tüm üretim kaynak dosyaları (ajanın inceleyebileceği liste). */
  scannedFiles: string[];
  scannedCount: number;
  totalFindings: number;
  /** Diff tabanı (fix_checkpoint_ref) — audit/debug. */
  since?: string;
  /** Değişen prod dosya sayısı tavanı aştı mı (görünür not; sessiz kesme yok). */
  truncated: boolean;
  /** Proje git deposu mu — false ise değişen-dosya kapsamı belirlenemez (dürüst not). */
  gitAvailable: boolean;
  /** Prompt 165: kapsamın tabanı (`phase-9-tech-debt-scan` ayrıntısı). Prompt 200: `post-review` = akış sonundaki odaklı inceleme. */
  base?: "fix-checkpoint" | "iteration" | "head" | "post-review";
}

// Devasa iterasyonda taramayı sınırla — aşımı render'da GÖRÜNÜR not edilir.
export const MAX_SCAN_FILES = 200;

/**
 * SAF: {path, content} girdilerini tarar → IterationTechDebt çekirdeği. IO yok →
 * test edilebilir. `since`/`truncated` caller tarafından doldurulur.
 */
export function scanFiles(
  entries: { path: string; content: string }[],
  acceptedKeys?: ReadonlySet<string>,
): Pick<IterationTechDebt, "files" | "totalFindings"> {
  const files: FileTechDebt[] = [];
  let totalFindings = 0;
  for (const { path, content } of entries) {
    // FIX D (mahkeme 2026-07-01): Faz 8'de KALICI kabul edilmiş bulguları Faz 9 da atlar — yoksa
    // "Faz 8 kabul etti ama Faz 9 yeniden bulur" tutarsızlığı + Faz 9 ajanı gerçek sırrı yanlış-pozitif sanabilir.
    const findings = scanTechDebt(content, path, acceptedKeys);
    if (findings.length > 0) {
      files.push({ path, findings });
      totalFindings += findings.length;
    }
  }
  return { files, totalFindings };
}

/**
 * Faz 8 kalıcı kabul kümesi (`.mycl/accepted-findings.jsonl`, scope tech-debt) → anahtar kümesi. Faz 8 kapısı ve Faz 9
 * toplayıcısı AYNI kümeyi kullanır. Okuma hatası → boş küme (fail-open: normal tara) ama görünür uyarı.
 */
export async function readAcceptedTechDebtKeys(root: string, scope: string): Promise<Set<string>> {
  const accepted = await readAcceptedFindings(root).catch((e) => {
    log.warn(scope, "accepted-findings okunamadı (normal taramaya devam)", String(e));
    return [];
  });
  const techDebt = accepted.filter((a) => a.scope === "tech-debt");
  // Prompt 271 eki (Ümit: "kullanıcı güvenlik bulgusunu kabul et geç diyemez"; Danışman kararı a): güvenlik kategorisindeki eski
  // kabuller yok sayılır — bulgu yeniden çıkar ve çözülerek geçilir. Dosyaya dokunulmaz; yok sayılan her kabul denetim kaydına yazılır.
  for (const a of techDebt.filter((x) => SECURITY_TECH_DEBT_CATEGORIES.has(x.category))) {
    await appendAudit(root, {
      ts: Date.now(),
      phase: scope === "phase-8" ? 8 : 9,
      event: "accepted-finding-ignored-security",
      caller: "mycl-orchestrator",
      detail: `${scope} kategori=${a.category} anahtar=${acceptedFindingKey(a.file, a.category, a.snippet).slice(0, 300)}`,
    }).catch(() => {});
  }
  return new Set(
    techDebt
      .filter((a) => !SECURITY_TECH_DEBT_CATEGORIES.has(a.category))
      .map((a) => acceptedFindingKey(a.file, a.category, a.snippet)),
  );
}

/** Faz 8 kapı taramasında tek bulgu (kapı iletisi + denetim kaydı için). `line` 0 = dosya okunamadı. */
export interface GateDebtFinding {
  /** Denetim ve kapı için verilen yol (kayıttaki biçimiyle; çoğunlukla mutlak). */
  path: string;
  line: number;
  category: string;
  excerpt: string;
}

export interface GateTechDebtScan {
  /** Borcu olan (ya da okunamayan) dosyalar — kapı sayısı bunun uzunluğu. */
  debtPaths: string[];
  /** Temiz taranan dosyalar. */
  cleanPaths: string[];
  findings: GateDebtFinding[];
  /** Kalıcı kabul deposuna gidecek bulgular (proje köküne göreli yol; yalnız okunabilen dosyalar). */
  store: { rel: string; findings: TechDebtFinding[] }[];
}

/**
 * Faz 8 kapısının teknik borç taraması (2026-11-28, koşu 31): kapı ANINDA dosyaların o anki içeriği taranır.
 * Eskiden her Write/Edit anında taranıyordu; CLI kipinde gözlemci araç henüz koşmadan çağrıldığı için `Edit`te
 * DÜZENLEMEDEN ÖNCEKİ içerik taranıyor, `Bash` ya da geri almayla değişen dosya hiç yeniden taranmıyordu.
 * Kapsam çağıranda: bu yinelemede Faz 8'de yazılan/düzenlenen üretim dosyaları (Faz 9'un git farkı kapsamı DEĞİL).
 * Silinmiş dosya (ENOENT) atlanır; başka okuma hatası borç sayılır (kuşkuda dahil et). `read` test için enjekte edilir.
 */
export async function scanGateTechDebt(
  root: string,
  paths: string[],
  acceptedKeys: ReadonlySet<string>,
  read: (abs: string) => Promise<string> = (abs) => readFile(abs, "utf-8"),
): Promise<GateTechDebtScan> {
  const out: GateTechDebtScan = { debtPaths: [], cleanPaths: [], findings: [], store: [] };
  const seen = new Set<string>();
  for (const p of paths) {
    const abs = isAbsolute(p) ? p : join(root, p);
    if (seen.has(abs)) continue;
    seen.add(abs);
    // Kabul anahtarı GÖRELİ yol kullanır (Faz 9 getChangedFiles göreli döndürür) — eskisiyle aynı.
    const rel = relative(root, abs);
    let content: string;
    try {
      content = await read(abs);
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === "ENOENT") {
        log.info("phase-8", "deleted file skipped from tech debt", { path: p });
        continue;
      }
      log.warn("phase-8", "dosya okunamadı — tech-debt'te TUTULDU (kuşkuda dahil et)", { path: p, code });
      out.debtPaths.push(p);
      out.findings.push({ path: p, line: 0, category: "unreadable", excerpt: `dosya okunamadı (${code ?? String(e).slice(0, 60)})` });
      continue;
    }
    const findings = scanTechDebt(content, rel, acceptedKeys);
    out.store.push({ rel, findings });
    if (findings.length === 0) {
      out.cleanPaths.push(p);
      continue;
    }
    out.debtPaths.push(p);
    for (const f of findings) out.findings.push({ path: p, line: f.line, category: f.category, excerpt: f.excerpt });
  }
  return out;
}

/** SAF: kapı iletisi ve denetim için bulgu satırı: `yol:satır [kural] `metin``. */
export function formatGateDebtFinding(f: GateDebtFinding): string {
  return f.line > 0 ? `${f.path}:${f.line} [${f.category}] \`${f.excerpt}\`` : `${f.path} [${f.category}] ${f.excerpt}`;
}

/**
 * İmpure: bu iterasyonda değişen üretim dosyalarını bul (getChangedFiles), oku,
 * tara. Test/spec + kaynak-dışı + node_modules + silinmiş dosyalar elenir.
 */
export async function collectIterationTechDebt(
  state: State,
  /** Prompt 200: verilince yalnız bu dosyalar taranır (akış sonundaki odaklı incelemenin farkı). */
  onlyFiles?: readonly string[],
): Promise<IterationTechDebt> {
  const root = state.project_root;
  const since = state.fix_checkpoint_ref;

  // Git yoksa "bu iterasyonun değişen dosyaları" belirlenemez → boş değil, DÜRÜST not
  // (sessiz fallback yok). createCheckpoint mid-run commit yapmadığından, git varsa
  // tüm bu-iterasyon işi working tree'de (create: HEAD baseline; fix: checkpoint ref).
  let gitAvailable = false;
  try {
    gitAvailable = await isGitRepo(root);
  } catch {
    gitAvailable = false;
  }
  if (!gitAvailable) {
    return { files: [], scannedFiles: [], scannedCount: 0, totalFindings: 0, since, truncated: false, gitAvailable: false };
  }

  // Prompt 165: "bu iterasyonda değişen" = istek başından bu yana (istek tabanı); düzeltme checkpoint'i varsa o, ikisi de
  // yoksa bugünkü yol (HEAD'e göre; görünür not). Eskiden HEAD ilk açılışta kaldığı için her istekte bütün proje taranıyordu.
  let changed: string[] = [];
  let base: IterationTechDebt["base"] = "head";
  if (onlyFiles) {
    changed = [...onlyFiles];
    base = "post-review";
  } else {
    try {
      const w = await workChangedFiles(state);
      changed = w.files;
      base = workBaseLabel(w.base);
    } catch (err) {
      log.warn("phase-9-tech-debt", "getChangedFiles failed (non-fatal)", err);
    }
  }
  const prod = changed.filter(
    (f) => hasSourceExt(f) && !isTestPath(f) && existsSync(join(root, f)),
  );
  const truncated = prod.length > MAX_SCAN_FILES;
  const toScan = prod.slice(0, MAX_SCAN_FILES);

  const entries: { path: string; content: string }[] = [];
  for (const rel of toScan) {
    try {
      entries.push({ path: rel, content: await readFile(join(root, rel), "utf-8") });
    } catch (err) {
      log.warn("phase-9-tech-debt", "read failed (atlandı)", { rel, err: String(err) });
    }
  }
  // FIX D (mahkeme): Faz 8 ile aynı kabul kümesini kullan (okuma hatası → boş küme, normal tara — fail-open).
  const acceptedKeys = await readAcceptedTechDebtKeys(root, "phase-9-tech-debt");
  const { files, totalFindings } = scanFiles(entries, acceptedKeys);
  return {
    files,
    scannedFiles: entries.map((e) => e.path),
    scannedCount: entries.length,
    totalFindings,
    since,
    truncated,
    gitAvailable: true,
    base,
  };
}

/**
 * SAF: deterministik bulguları Faz 9 prompt'una enjekte edilecek markdown'a çevir.
 * {{TECH_DEBT_FINDINGS}} için.
 */
export function renderTechDebtFindings(td: IterationTechDebt): string {
  if (!td.gitAvailable) {
    return "Proje bir git deposu değil → bu iterasyonda değişen dosyalar belirlenemedi; deterministik teknik borç taraması atlandı. Riskleri yalnızca spec + audit + akıl yürütmeyle değerlendir.";
  }
  if (td.scannedCount === 0) {
    return "Bu iterasyonda taranacak değişen üretim dosyası yok (yeni/değişen kaynak bulunamadı).";
  }
  const lines: string[] = [
    `Scanned ${td.scannedCount} changed production file(s) from THIS iteration; ` +
      `${td.totalFindings} deterministic marker(s) found.`,
  ];
  if (td.truncated) {
    lines.push(
      `> NOTE: changed production files exceeded ${MAX_SCAN_FILES}; only the first ${MAX_SCAN_FILES} were scanned.`,
    );
  }
  if (td.files.length === 0) {
    lines.push(
      "No deterministic markers (TODO/FIXME/HACK, prod-mock, hardcoded credential, empty catch, skipped test).",
    );
    return lines.join("\n");
  }
  for (const f of td.files) {
    lines.push(`\n### ${f.path}`);
    for (const x of f.findings) {
      lines.push(`- L${x.line} [${x.category}] ${x.reason} — \`${x.excerpt}\``);
    }
  }
  return lines.join("\n");
}

/**
 * SAF: ajanın semantik borç için İNCELEYEBİLECEĞİ değişen dosya listesi.
 * {{TECH_DEBT_FILES}} için — ajan SADECE bu dosyaları okuyabilir (prompt sınırı).
 */
export function renderChangedFilesList(td: IterationTechDebt): string {
  if (td.scannedFiles.length === 0) return "(none — no changed production files this iteration)";
  return td.scannedFiles.map((f) => `- ${f}`).join("\n");
}

// ───────── Prompt 173: "bu istek eskiyi bozdu mu" merceğinin kesin girdileri ─────────
// Ümit (2026-12-03): "faz 9 un başka görevi de var. projenin eski halinde ne bozuldu onu da bulması gerekiyor." Mercek iki
// kesin girdiyle çalışır: değişen üretim dosyalarını import eden dosyalar (bağımlılık grafiği) ve bu istekte içeriği değişen
// ya da silinen ESKİ testler (istek tabanında var olan). Hesaplanamayan girdi sessiz boş kalmaz: "hesaplanamadı" + neden.

/** Bağımlı dosya listesinin tavanı (aşımı görünür not edilir). */
export const MAX_DEPENDENTS = 30;

export interface OldTestChange {
  path: string;
  status: "M" | "D";
  deleted: number | null;
  added: number | null;
}

export interface RegressionInputs {
  /** null → hesaplanamadı (neden `dependentsReason`). */
  dependents: string[] | null;
  dependentsReason?: string;
  /** Tavan aşıldı mı (ilk MAX_DEPENDENTS verildi). */
  dependentsTruncated: boolean;
  /**
   * Bu istekte SİLİNEN üretim dosyaları: içe aktarma grafiği var olmayan dosyaya kenar kurmaz, bunları içe aktaranlar
   * grafikten bulunamaz → listede açıkça yazılır (ajan arar). Boş dizi = yok.
   */
  deletedProd: string[];
  /** Değişen ama içe aktarma grafiğinde olmayan üretim dosyaları (bunları import edenler hesaplanmadı). Boş/undefined = yok. */
  untracedSeeds?: string[];
  /** null → hesaplanamadı (neden `oldTestsReason`). */
  oldTests: OldTestChange[] | null;
  oldTestsReason?: string;
  /**
   * Prompt 281 (deneme 300): eski testlerin karşılaştırıldığı istek tabanı (commit). Çürütücü `git diff HEAD` ile baktı, HEAD isteğin
   * başı değildi, eski testin kaybını "yeni dosya" sanıp bulguyu attı. Bulucu ve çürütücü tabanı bu satırdan okur.
   */
  oldTestsBaseRef?: string;
}

/** SAF: üretim kaynağı mı (teknik borç taramasıyla aynı süzgeç: kaynak uzantısı, test değil). */
function isProdSource(f: string): boolean {
  return hasSourceExt(f) && !isTestPath(f);
}

/**
 * SAF: bağımlı dosyalar — `getAffected` (derinlik 2) çıktısından bu istekte değişen HER dosya (test dahil) ve kaynak dışı
 * klasörler çıkar, risk sırası korunur. Tohumlar: değişen ve hâlâ var olan üretim dosyaları. `available=false` ya da tohumların
 * hiçbiri grafikte yoksa hesaplanamadı.
 */
export function selectDependents(
  graph: Pick<DependencyGraph, "available" | "forward" | "reverse" | "fileCount">,
  root: string,
  seedsProd: readonly string[],
  changedAll: readonly string[] = seedsProd,
): { list: string[] | null; reason?: string; truncated: boolean; untraced?: string[] } {
  if (seedsProd.length === 0) return { list: [], truncated: false };
  if (!graph.available) return { list: null, reason: "bağımlılık grafiği bu dilde kurulamadı", truncated: false };
  const seeds = seedsProd.map((f) => join(root, f));
  if (!seeds.some((s) => graph.forward.has(s))) {
    return { list: null, reason: "değişen dosyalar bağımlılık grafiğinde yok", truncated: false };
  }
  // Grafiğin görmediği tohumlar (çözümleyicisi olmayan dil, grafik dosya tavanı) sessiz atlanmaz: adları ayrıca döner.
  const untraced = seedsProd.filter((f) => !graph.forward.has(join(root, f)));
  const changed = new Set([...changedAll, ...seedsProd]);
  const all = getAffected(graph as DependencyGraph, seeds, 2, root)
    .map((a) => a.module)
    .filter((m) => !changed.has(m) && !inNonSourceDir(m));
  return { list: all.slice(0, MAX_DEPENDENTS), truncated: all.length > MAX_DEPENDENTS, ...(untraced.length > 0 ? { untraced } : {}) };
}

/** SAF: istek tabanında var olan test dosyalarından değişen (M) ya da silinen (D) olanlar; yeni eklenen test (A) girmez. */
export function selectOldTestChanges(changes: readonly StatusChange[]): OldTestChange[] {
  return changes
    .filter((c) => (c.status === "M" || c.status === "D") && isTestPath(c.path))
    .map((c) => ({ path: c.path, status: c.status as "M" | "D", deleted: c.deleted, added: c.added }));
}

/**
 * İmpure: iki girdiyi hesaplar. Değişen dosyalar istek tabanına göre (A/M/D, silinenler dahil, tavansız); taban yoksa bugünkü
 * değişen dosya yolu (`workChangedFiles`, silinenler görünmez). Git yoksa ya da liste alınamazsa bağımlılar hesaplanamadı
 * (sessiz "yok" değil). Eski testler YALNIZ istek tabanına göre (düzeltme checkpoint'i bu sorunun tabanı değil: "istekten önce
 * var olan test"); taban yoksa hesaplanamadı.
 */
export async function collectRegressionInputs(
  state: State,
  /** Prompt 200: verilince bağımlılar yalnız bu dosyalardan; eski test ve silinen dosya girdisi boş (odaklı inceleme). */
  onlyFiles?: readonly string[],
): Promise<RegressionInputs> {
  const root = state.project_root;
  let oldTests: OldTestChange[] | null = null;
  let oldTestsReason: string | undefined;
  let changedAll: string[] | null = null;
  let deletedProd: string[] = [];
  let changedReason: string | undefined;
  const base = resolveWorkBase({ ...state, fix_checkpoint_ref: undefined });
  if (onlyFiles) {
    // Prompt 200: akış sonundaki odaklı inceleme yalnız son risk incelemesinden sonraki ürün farkına bakar. Eski testler ve silinen
    // dosyalar ilk incelemede değerlendirildi; sonradan onaysız değişen eski testi akış sonu eski test emniyeti yakalar.
    oldTests = [];
    changedAll = [...onlyFiles];
  } else if (base.kind !== "iteration") {
    oldTestsReason = `istek tabanı yok (${"reason" in base ? base.reason : base.kind})`;
  } else {
    try {
      const r = await statusChangesSinceIterationBase(root, base.ref);
      if (r.ok) {
        oldTests = selectOldTestChanges(r.changes);
        changedAll = r.changes.map((c) => c.path);
        deletedProd = r.changes.filter((c) => c.status === "D" && isProdSource(c.path)).map((c) => c.path);
      } else oldTestsReason = r.reason;
    } catch (err) {
      oldTestsReason = String(err).slice(0, 160);
    }
  }
  if (changedAll === null) {
    // İstek tabanı yok ya da okunamadı → bugünkü değişen dosya yolu (silinenler görünmez). Git yoksa hesaplanamadı.
    let git = false;
    try {
      git = await isGitRepo(root);
    } catch {
      git = false;
    }
    if (!git) changedReason = "proje bir git deposu değil, değişen dosyalar belirlenemedi";
    else {
      try {
        changedAll = (await workChangedFiles(state)).files;
        // `getChangedFiles` git komutu düşünce de boş döner → boş liste "değişiklik yok" diye okunmaz.
        if (changedAll.length === 0) {
          changedAll = null;
          changedReason = "istek tabanı yok ve değişen dosya listesi boş; değişiklik olmadığı mı, listenin alınamadığı mı ayırt edilemedi";
        }
      } catch (err) {
        changedReason = `değişen dosyalar alınamadı: ${String(err).slice(0, 120)}`;
      }
    }
  }
  let dependents: string[] | null = null;
  let dependentsReason: string | undefined = changedReason;
  let dependentsTruncated = false;
  let untracedSeeds: string[] | undefined;
  if (changedAll !== null) {
    const seeds = changedAll.filter((f) => isProdSource(f) && existsSync(join(root, f)));
    try {
      const d = selectDependents(await buildReverseImportGraph(root), root, seeds, changedAll);
      dependents = d.list;
      dependentsReason = d.reason;
      dependentsTruncated = d.truncated;
      untracedSeeds = d.untraced;
    } catch (err) {
      dependentsReason = `bağımlılık grafiği kurulamadı: ${String(err).slice(0, 120)}`;
    }
  }
  return {
    dependents,
    dependentsReason,
    dependentsTruncated,
    deletedProd,
    untracedSeeds,
    oldTests,
    oldTestsReason,
    ...(base.kind === "iteration" && !onlyFiles ? { oldTestsBaseRef: base.ref } : {}),
  };
}

/** Bulucu bağlamındaki iki başlık (testler bu metni arar). */
export const DEPENDENTS_HEADING = "## Files that depend on the changed files";
export const OLD_TESTS_HEADING = "## Pre-existing tests changed or deleted in THIS request";

function lineCounts(t: OldTestChange): string {
  if (t.status === "D") return `deleted (${t.deleted ?? "?"} line(s) removed)`;
  return `changed (${t.deleted ?? "?"} line(s) removed or changed, ${t.added ?? "?"} added)`;
}

/** SAF: bulucu bağlamına giden iki bölüm (hesaplanamayan girdi "hesaplanamadı" + nedenle yazılır). */
export function renderRegressionInputs(r: RegressionInputs): string {
  const dep =
    r.dependents === null
      ? `hesaplanamadı (dependents could not be computed: ${r.dependentsReason ?? "unknown"})`
      : r.dependents.length === 0
        ? "(none — no file imports the changed production files, or nothing changed)"
        : r.dependents.map((d) => `- ${d}`).join("\n") +
          (r.dependentsTruncated ? `\n> NOTE: more than ${MAX_DEPENDENTS} dependents; only the first ${MAX_DEPENDENTS} (highest risk) are listed.` : "");
  const untraced =
    !r.untracedSeeds || r.untracedSeeds.length === 0 || r.dependents === null
      ? ""
      : "\n> Changed production files the import graph does NOT cover (no analyzer for the language, or graph file cap) — their " +
        "importers were NOT computed; search for them yourself:\n" +
        r.untracedSeeds.map((d) => `- ${d}`).join("\n");
  const deleted =
    r.deletedProd.length === 0
      ? ""
      : "\n> Production files DELETED in this request (the import graph cannot trace who imported them — search for imports of " +
        "these paths yourself):\n" +
        r.deletedProd.map((d) => `- ${d}`).join("\n");
  const old =
    r.oldTests === null
      ? `hesaplanamadı (could not be computed: ${r.oldTestsReason ?? "unknown"})`
      : r.oldTests.length === 0
        ? "(none)"
        : r.oldTests.map((t) => `- ${t.path} — ${lineCounts(t)}`).join("\n");
  return (
    `${DEPENDENTS_HEADING} (importers up to 2 levels; untouched code that may rely on what changed)\n---\n${dep}${untraced}${deleted}\n---\n\n` +
    `${OLD_TESTS_HEADING} (they existed before this request)\n---\n` +
    (r.oldTestsBaseRef
      ? `Request-start version of each: \`git show ${r.oldTestsBaseRef}:./<path>\` (compare with that, NOT HEAD — HEAD is not this request's start)\n`
      : "") +
    `${old}\n---\n\n`
  );
}

// ───────── Prompt 200: Faz 9'dan sonra yapılan düzeltmelerin odaklı incelemesi ─────────
// Kanıt: Faz 9'dan sonraki düzeltmeler (kapı içi düzeltme, Faz 0, Faz 8 düzeltme kipi, Faz 16 yerinde düzeltme) hiçbir risk
// incelemesinden geçmiyordu ("Faz 9 atlanır"). Akış sonunda, son risk incelemesinin gördüğü ağaçtan bu yana değişen ürün satırları
// var olan Faz 9 incelemesine daraltılmış kapsam olarak verilir (ikinci bir inceleme uygulaması yok).

/** Odaklı incelemenin bir dosyası: yol ve son risk incelemesinden bu yana eklenen ya da değişen satır aralıkları (1 tabanlı, kapalı). */
export interface PostReviewFile {
  path: string;
  /** Boş dizi: dosyada yalnız satır silindi (yeni ya da değişen satır yok). */
  ranges: Array<[number, number]>;
}

/** Odaklı incelemenin girdisi (Faz 9 denetleyicisine `setPostReviewFocus` ile verilir). */
export interface PostReviewFocus {
  /** Son risk incelemesinin gördüğü ağacın commit nesnesi (`git show <ref>:./<yol>` incelenmiş hâli verir). */
  baseRef: string;
  /** O ağacın kaydedildiği an: bu andan sonraki dış bulgular (düşman testi, kör nokta merceği) bağlama girer. */
  sinceTs: number;
  files: PostReviewFile[];
}

/** SAF (prompt 200): satır numaralarını sıralı, ardışık aralıklara sıkıştırır (tekrar ve geçersiz numara atılır). */
export function lineRanges(lines: Iterable<number>): Array<[number, number]> {
  const sorted = [...new Set(lines)].filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b);
  const out: Array<[number, number]> = [];
  for (const n of sorted) {
    const last = out[out.length - 1];
    if (last && n === last[1] + 1) last[1] = n;
    else out.push([n, n]);
  }
  return out;
}

function rangesText(ranges: readonly [number, number][], sep: string): string {
  return ranges.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(sep);
}

/**
 * SAF (prompt 200): ağaç farkından odaklı incelemenin dosyaları — Faz 9'un taradığı sınıf (kaynak uzantılı üretim dosyası, test
 * değil), ad sırasıyla. Satır haritasında olmayan dosya (yalnız satır silindi) boş aralıkla girer.
 */
export function postReviewFiles(
  files: readonly string[],
  lines: ReadonlyMap<string, ReadonlySet<number>>,
): PostReviewFile[] {
  return [...new Set(files)]
    .filter((f) => isProdSource(f))
    .sort()
    .map((path) => ({ path, ranges: lineRanges(lines.get(path) ?? []) }));
}

/** Odaklı inceleme listesinin başlığı (testler bu metni arar). */
export const POST_REVIEW_FOCUS_HEADING = "FOCUSED RE-REVIEW";

/**
 * SAF (prompt 200): bulucuların "inceleyebileceğin değişen dosyalar" listesinin odaklı hâli — yalnız son risk incelemesinden sonra
 * değişen satır aralıkları ve kapsam kuralı. API yolunda aynı metin tek ajanın dosya listesine girer.
 */
export function renderPostReviewFocus(f: PostReviewFocus): string {
  const list = f.files.map(
    (x) => `- ${x.path} — ${x.ranges.length > 0 ? `changed lines ${rangesText(x.ranges, ", ")}` : "only removed lines"}`,
  );
  return (
    `${POST_REVIEW_FOCUS_HEADING}: the files below were changed by fixes made AFTER the last risk review (later quality gates, ` +
    "error fixes). Review ONLY these changed line ranges and what they directly affect (callers, data flow, removed checks); " +
    "findings about code outside these ranges are out of scope for this pass. The version the last review saw: " +
    `\`git show ${f.baseRef}:./<path>\`.\n` +
    list.join("\n")
  );
}

/** SAF (prompt 200): denetim kaydı için kısa fark ("a.ts:10-20,31; b.ts:-"), en çok `max` karakter. */
export function compactPostReviewDiff(files: readonly PostReviewFile[], max = 400): string {
  const s = files.map((x) => `${x.path}:${x.ranges.length > 0 ? rangesText(x.ranges, ",") : "-"}`).join("; ");
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}
