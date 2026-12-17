// planned-deletion — MyCL'in TEK dosya silme yolu (prompt 279).
//
// CANLI KANIT (deneme 298, otopark-289, "Yardım düğmesini kaldır"): yapı planı ve dört onarım planı "HelpButton.jsx dosyasını sil"
// dedi; yazar ajanlar yedi kez `rm` denedi, kabuk kuralı (`tool-policy.ts` `Bash(rm *)`) her seferinde reddetti, dosya hiç silinmedi
// ve iş Faz 8'de kaldı. Ajanların meşru silme yolu yoktu. `rm` yasağı gevşemez; silme, planın bildirdiği yolu MyCL'in kendisinin
// silmesiyle olur: yapı planında `"action":"delete"`, onarım planında `MYCL_DELETE: <yol>` satırı. MyCL dosyayı yazar ajan
// başlamadan önce siler.
//
// Şartlar (hepsi kesin): yol yapı planının yol kuralına uyar (proje kökü içinde, `.mycl/`, `.git/`, `devs/`, bağımlılık ve
// derleme klasörleri dışında); Faz 8'in yazma sınırı o yola yazmaya izin verir (ajan talimat dosyaları ve fazın yasak yolları
// silinemez: silme yazmanın izin verildiği yerde serbesttir, başka yerde değil); kapı dosyayı dondurmamıştır; dosya düzenli
// dosyadır (ya da içinde dosya ve bağlantı olmayan klasör, prompt 281); dosya alınmış yedekte vardır (geri alınabilir). Silme denetim kaydına girer; yedeğe göre değişen dosya listesinde
// (git farkı ya da kopya karşılaştırması) silinmiş görünür. Test dosyası da bu yoldan silinir ve var olan "silinmiş test"
// korumalarına aynen tabidir (düzeltme kipinde bütünlük ölçüsü ve geri alma kararı, Faz 9).
//
// Kural 15: yeni bir kapı türü ya da ajan rolü değil; MyCL'de dosya silen başka modül yoktu (yazma araçları silemez, kabuk silmesi
// kapalı). Bildirim var olan iki planın içindedir (yapı planı, onarım planı).

import { lstat, readdir, readFile, rmdir, unlink } from "node:fs/promises";
import { join, posix } from "node:path";
import { appendAudit } from "./audit.js";
import { describeSnapshot, readSnapshotFile, type FixSnapshot } from "./fix-snapshot.js";
import { emitChatMessage } from "./ipc.js";
import { listOldE2eTests, verifySpecLabel } from "./playwright-setup.js";
import { planPathError } from "./structure-plan.js";
import type { PhaseId } from "./types.js";

/** Onarım planında silinecek dosyayı bildiren satır öneki. */
export const DELETE_MARKER = "MYCL_DELETE:";
/** Olay: MyCL dosyayı sildi (`<yol> kaynak=<plan> yedek=<yedek>`) ya da dosya zaten yoktu (`<yol> zaten yok`). */
export const PLANNED_DELETE_EVENT = "planned-file-delete";
/** Olay: silme reddedildi (`<yol>: <neden>`); faz düşer. */
export const PLANNED_DELETE_REFUSED_EVENT = "planned-file-delete-refused";

/**
 * SAF (prompt 282, deneme 301): yapı planı silme olayının ayrıntısından silinen dosyanın yolu; yapı planı dışı kaynak, red ve klasör
 * satırı için null. Sürdürülen işte önceki denemenin planı sildiği modülü bugünkü mühürlü plan artık anmaz; kayıt onu taşır.
 */
export function structurePlanDeletedPath(detail: string): string | null {
  const m = /^(\S+) (?:zaten yok )?kaynak=structure-plan(?: |$)/.exec(detail);
  return m && !m[1]!.endsWith("/") ? m[1]! : null;
}

export type DeletionSource = "structure-plan" | "fix-plan";
export interface PlannedDeletion {
  path: string;
  source: DeletionSource;
}

/**
 * SAF: metindeki `MYCL_DELETE: <yol>` bildirimleri (satır içinde de geçebilir; ters tırnak ve sondaki noktalama atılır, `./`
 * öneki kalkar). Sıra korunur, tekrarlar atılır.
 */
export function parseDeleteMarkers(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/MYCL_DELETE:\s*`?([^\s`]+)`?/g)) {
    const path = m[1]!.replace(/[.,;:)\]]+$/, "").replace(/^\.\//, "");
    if (path !== "" && !out.includes(path)) out.push(path);
  }
  return out;
}

/** Silme denetiminin girdileri (saf karar için dışarıdan verilir). */
export interface DeletionCheck {
  /** Fazın yazma sınırı bu yola yazmaya izin veriyor mu (`isWriteAllowedRel` + fazın yasak yolları). */
  writable: (rel: string) => boolean;
  /** Bu yinelemenin kapılarının dondurduğu dosyalar. */
  frozen: ReadonlySet<string>;
}

/** SAF: yolun silinmeme nedeni (Türkçe) ya da null (silinebilir). Disk ve yedek denetimi ayrı (`applyPlannedDeletions`). */
export function deletionRefusal(rel: string, check: DeletionCheck): string | null {
  const pe = planPathError(rel);
  if (pe) return `yol kuralı: ${pe}`;
  if (!check.writable(rel)) return "fazın yazma sınırı dışında (korunan yol)";
  if (check.frozen.has(rel)) return "bu yinelemenin kapısı dosyayı dondurdu";
  return null;
}

export interface DeletionOutcome {
  deleted: string[];
  /** Prompt 281: kaldırılan boş klasörler (planın bildirdiği boş klasör ya da silmelerle boşalan üst klasör). */
  removedDirs: string[];
  absent: string[];
  refused: Array<{ path: string; reason: string }>;
}

/**
 * I/O (prompt 281, deneme 300): klasör ağacında dosya ya da bağlantı yoksa (yalnız boş klasörler) en derinden başlayarak
 * özyinelemesiz `rmdir` ile kaldırır ve null döner; varsa hiçbir şey kaldırmaz ve bulunan ilk girdinin yolunu döner. `rmdir` dolu
 * klasörü kaldıramaz: arada bir dosya belirirse hata fırlar, veri silinmez.
 */
async function removeEmptyTree(abs: string): Promise<string | null> {
  const dirs: string[] = [];
  const walk = async (d: string): Promise<string | null> => {
    dirs.push(d);
    for (const e of await readdir(d, { withFileTypes: true })) {
      if (!e.isDirectory()) return join(d, e.name); // dosya ya da bağlantı (bağlantının girdisi klasör sayılmaz)
      const hit = await walk(join(d, e.name));
      if (hit) return hit;
    }
    return null;
  };
  const hit = await walk(abs);
  if (hit) return hit;
  for (const d of dirs.reverse()) await rmdir(d);
  return null;
}

/**
 * I/O (prompt 281): silinen dosyaların boşalan üst klasörleri kaldırılır (git boş klasörü tutmaz; boş klasör bırakmak "silinmedi"
 * sanılır ve sonraki adımı yanıltır). Özyinelemesiz `rmdir`: dolu klasörde durur. Kök düzeyindeki klasörler (`src/`, `public/`)
 * ve silme denetiminden geçmeyen yollar kalır.
 */
async function pruneEmptiedParents(
  root: string,
  deleted: readonly string[],
  check: DeletionCheck,
  removed: string[],
  note: (dir: string) => Promise<void>,
): Promise<void> {
  const parents = [...new Set(deleted.map((f) => posix.dirname(f)))].sort((a, b) => b.split("/").length - a.split("/").length);
  for (const start of parents) {
    for (let d = start; d.includes("/") && !removed.includes(d); d = posix.dirname(d)) {
      if (deletionRefusal(d, check)) break;
      if (!(await rmdir(join(root, d)).then(() => true, () => false))) break; // dolu (ENOTEMPTY) ya da yok → dur
      removed.push(d);
      await note(d);
    }
  }
}

/** I/O: silme sonucunun sohbet satırları (silinenler, kaldırılan boş klasörler, reddedilenler). */
function reportDeletions(out: DeletionOutcome): void {
  if (out.deleted.length > 0 || out.removedDirs.length > 0)
    emitChatMessage(
      "system",
      `🗑️ Plandaki ${out.deleted.length} dosyayı MyCL sildi (yedekte duruyor): ${out.deleted.join(", ")}` +
        (out.removedDirs.length > 0 ? `; boş kalan klasörler de kaldırıldı: ${out.removedDirs.join(", ")}` : ""),
    );
  if (out.refused.length > 0)
    emitChatMessage(
      "system",
      `⛔ Plandaki silme yapılmadı: ${out.refused.map((r) => `${r.path} (${r.reason})`).join("; ")}`,
    );
}

/**
 * I/O: planın bildirdiği dosyaları siler. Her yol önce `deletionRefusal`dan, sonra diskten (düzenli dosya mı) ve yedekten (yedekte
 * var mı) geçer; geçmeyen silinmez ve reddi kayda ve sohbete yazılır. Zaten yoksa not düşülür (yeniden koşuda olağan). Yedek yoksa
 * (`none`) hiçbir dosya silinmez: geri alınamayacak silme yapılmaz.
 */
export async function applyPlannedDeletions(p: {
  projectRoot: string;
  items: readonly PlannedDeletion[];
  check: DeletionCheck;
  backup: FixSnapshot | null;
  phase: PhaseId;
}): Promise<DeletionOutcome> {
  const out: DeletionOutcome = { deleted: [], removedDirs: [], absent: [], refused: [] };
  const audit = (event: string, detail: string) =>
    appendAudit(p.projectRoot, { ts: Date.now(), phase: p.phase, event, caller: "mycl-orchestrator", detail: detail.slice(0, 600) });
  for (const item of p.items) {
    const refuse = async (reason: string) => {
      out.refused.push({ path: item.path, reason });
      await audit(PLANNED_DELETE_REFUSED_EVENT, `${item.path}: ${reason} kaynak=${item.source}`);
    };
    const rule = deletionRefusal(item.path, p.check);
    if (rule) {
      await refuse(rule);
      continue;
    }
    const abs = join(p.projectRoot, item.path);
    const st = await lstat(abs).catch((e: NodeJS.ErrnoException) => (e.code === "ENOENT" ? null : e));
    if (st === null) {
      out.absent.push(item.path);
      await audit(PLANNED_DELETE_EVENT, `${item.path} zaten yok kaynak=${item.source}`);
      continue;
    }
    if (st instanceof Error) {
      await refuse(`dosya okunamadı (${String(st.message).slice(0, 120)})`);
      continue;
    }
    if (st.isDirectory()) {
      // Prompt 281: boş klasör kaldırılır (içinde veri yok, yedek gerekmez); içinde dosya ya da bağlantı varsa reddedilir.
      const left = await removeEmptyTree(abs).catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))));
      if (left instanceof Error) await refuse(`klasör kaldırılamadı (${left.message.slice(0, 120)})`);
      else if (left !== null) await refuse(`klasör boş değil (${posix.relative(p.projectRoot, left)}); dosyaları tek tek bildir`);
      else {
        out.removedDirs.push(item.path);
        await audit(PLANNED_DELETE_EVENT, `${item.path}/ boş klasör kaldırıldı kaynak=${item.source}`);
      }
      continue;
    }
    if (!st.isFile()) {
      await refuse("düzenli dosya ya da klasör değil (bağlantı)");
      continue;
    }
    if (!p.backup || p.backup.method === "none") {
      await refuse("yedek alınamadı — silinen dosya geri alınamazdı");
      continue;
    }
    const saved = await readSnapshotFile(p.backup, p.projectRoot, item.path).catch(() => undefined);
    if (typeof saved !== "string") {
      await refuse(saved === null ? "dosya yedekte yok — silinen dosya geri alınamazdı" : "yedek okunamadı");
      continue;
    }
    try {
      await unlink(abs);
    } catch (e) {
      await refuse(`silinemedi (${String(e).slice(0, 120)})`);
      continue;
    }
    out.deleted.push(item.path);
    await audit(PLANNED_DELETE_EVENT, `${item.path} kaynak=${item.source} yedek=${describeSnapshot(p.backup)}`);
  }
  const source = p.items[0]?.source ?? "structure-plan";
  await pruneEmptiedParents(p.projectRoot, out.deleted, p.check, out.removedDirs, (d) =>
    audit(PLANNED_DELETE_EVENT, `${d}/ silmelerle boşaldı, kaldırıldı kaynak=${source}`),
  );
  reportDeletions(out);
  return out;
}

/** SAF: düzeltme kipi notuna eklenen satır (Türkçe; fix notunun dili): silmeyi MyCL yapar, ajan silmez. */
export function fixDeleteNote(paths: readonly string[]): string {
  return (
    `- Plandaki silinecek dosyaları (${paths.join(", ")}) MyCL sen başlamadan yedekli siler; sen başladığında yoklar. Sen dosya ` +
    "silemezsin (kabukta `rm` kapalı) ve başka yolla da deneme. Bu dosyaların içe aktarmalarını ve kullanımlarını kaldır. Başka " +
    "bir dosyanın da silinmesi gerekiyorsa son raporunda yolunu ve nedenini yaz ve işin kalanını bitir; MyCL o dosyayı bu geçişte silmez, onu dolanmaya çalışma."
  );
}

/**
 * SAF (prompt 279, deneme 298): dosya silen onarım planı arayüz ince ayar yoluna (Faz 5) gitmez — ince ayar ajanı silemez ve
 * silme Faz 8 düzeltme kipinde ajandan önce yapılır. Plan `MYCL_DELETE` satırı taşıyorsa `ui-only` → `backend-only`; öteki
 * türler (`full-stack`, `new-iteration`, `backend-only`) aynen kalır.
 */
export function kindForPlanWithDeletion<K extends string>(kind: K, plan: string): K | "backend-only" {
  return kind === "ui-only" && parseDeleteMarkers(plan).length > 0 ? "backend-only" : kind;
}

/**
 * Prompt 280 (deneme 299): Faz 9 bulgu yazarına silme kuralı. Bulgu "dosyayı sil" diyordu ama işaret satırı yoktu; risk düzeltmesi
 * Faz 8 düzeltme kipinde koştu, silinecek bir şey bulunmadı, aynı düzeltme dört kez boşa döndü. Satır ilk satırlarda olmalı
 * (düzeltme metni 2000 karakterde kesilir).
 */
export const RISK_DELETE_RULE =
  "When the fix is deleting a file (e.g. a component left with no user), START detail with one line per file: " +
  "`MYCL_DELETE: <path relative to the project root>` and use fix_phase 'code'. Code-writing agents can not delete files; " +
  "MyCL deletes the file with a backup before the Phase 8 fix agent starts. Prose such as \"delete the file\" without that line is not applied.";

/** SAF (prompt 280): silme bildiren risk bulgusu Faz 8 düzeltme kipine gider (silmeyi yalnız orası yapar); öteki bulgular aynen. */
export function fixPhaseForDeletion(fixPhase: string | undefined, detail: string | undefined): string | undefined {
  return parseDeleteMarkers(detail ?? "").length > 0 ? "code" : fixPhase;
}

// ───────── Plan silmesine bağlı eski test kaybı (prompt 281) ─────────
// CANLI KANIT (deneme 300, otopark-289, "Kılavuz sayfasını kaldır"): yapı planı `src/lib/help.js`i sildi; o modülü içe aktaran eski
// test `src/lib/format.test.js` yalnız o içe aktarmayı ve `sanitizeRoute` testlerini kaybetti (`formatFee`, `formatLogTime` aynen
// kaldı). Bu kayıp isteğin kendisidir: silinen modülün testleri kalamaz. Soru sorulmaz, kayda "plan silmesiyle onaylı" yazılır.
// Ölçü kesindir ve dardır: yalnız silinen modülden içe aktarılan adları anan test bloklarının satırları onaylanır; başka bir
// beklenti değişirse soru yine çıkar.

const MODULE_EXTS = [".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".mts", ".cts", ".vue", ".svelte"];

/** SAF: içe aktarma belirtecinin proje köküne göre aday yolları (göreli JS/TS yolu ya da Python modülü). */
function moduleCandidates(spec: string, fromRel: string, python: boolean): string[] {
  const dir = posix.dirname(fromRel);
  if (python) {
    const lead = /^\.+/.exec(spec)?.[0].length ?? 0;
    const rest = spec.slice(lead).replace(/\./g, "/");
    let base = dir;
    for (let k = 1; k < lead; k++) base = posix.dirname(base);
    return (lead > 0 ? [base] : ["", "src"]).flatMap((r) => {
      const p = posix.normalize(posix.join(r, rest));
      return [`${p}.py`, `${p}/__init__.py`];
    });
  }
  if (!spec.startsWith(".")) return [];
  const p = posix.normalize(posix.join(dir, spec));
  return [p, ...MODULE_EXTS.map((e) => p + e), ...MODULE_EXTS.map((e) => `${p}/index${e}`)];
}

/** SAF: içe aktarma deyiminin bağladığı adlar (`a`, `b as c` → c, `* as ns` → ns, `{ a: b }` → b, varsayılan ad). */
function bindingNames(clause: string): string[] {
  return clause
    .replace(/[{}()]/g, ",")
    .split(",")
    .map((s) => s.trim().replace(/^type\s+/, ""))
    .map((s) => /\bas\s+([\w$]+)$/.exec(s)?.[1] ?? (s.includes(":") ? s.split(":")[1]!.trim() : /^([\w$]+)/.exec(s)?.[1] ?? ""))
    .filter((n) => n !== "" && n !== "*" && n !== "type");
}

/** SAF: tabandaki testin silinen modüllerden içe aktardığı adlar ve o modüller (`deleted` proje köküne göre yollar). */
export function namesFromDeletedModules(base: string, rel: string, deleted: ReadonlySet<string>): { names: string[]; modules: string[] } {
  const python = rel.endsWith(".py");
  const names: string[] = [];
  const modules: string[] = [];
  const hit = (spec: string, bound: readonly string[]) => {
    const m = moduleCandidates(spec, rel, python).find((c) => deleted.has(c));
    if (!m) return;
    if (!modules.includes(m)) modules.push(m);
    for (const n of bound) if (!names.includes(n)) names.push(n);
  };
  const res = python
    ? [
        ...[...base.matchAll(/^[ \t]*from\s+([\w.]+)\s+import\s+\(?([\w\s,]+?)\)?[ \t]*$/gm)].map((m) => [m[1]!, bindingNames(m[2]!)] as const),
        ...[...base.matchAll(/^[ \t]*import\s+([\w.]+)(?:\s+as\s+(\w+))?/gm)].map((m) => [m[1]!, [m[2] ?? m[1]!.split(".").pop()!]] as const),
      ]
    : [
        ...[...base.matchAll(/\bimport\s+(?:type\s+)?([\w$*{}\s,]+?)\s+from\s*['"]([^'"]+)['"]/g)].map((m) => [m[2]!, bindingNames(m[1]!)] as const),
        ...[...base.matchAll(/\b(?:const|let|var)\s+([\w${}\s,:]+?)\s*=\s*require\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map(
          (m) => [m[2]!, bindingNames(m[1]!)] as const,
        ),
      ];
  for (const [spec, bound] of res) hit(spec, bound);
  return { names, modules };
}

/** SAF: test bloklarının satır aralıkları (JS/TS: `describe`/`it`/`test`… parantez dengesiyle; Python: `def test…`/`class Test…` girintiyle). */
export function testBlocks(lines: readonly string[], python: boolean): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  const indent = (l: string) => /^[ \t]*/.exec(l)![0].length;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (python) {
      if (!/^[ \t]*(?:async\s+)?def\s+test|^[ \t]*class\s+Test/.test(l)) continue;
      let end = i;
      for (let j = i + 1; j < lines.length && (lines[j]!.trim() === "" || indent(lines[j]!) > indent(l)); j++) if (lines[j]!.trim() !== "") end = j;
      out.push({ start: i, end });
      continue;
    }
    if (!/^\s*(?:describe|context|suite|it|test)(?:\.[\w$]+)*\s*\(/.test(l)) continue;
    out.push({ start: i, end: bracketEnd(lines, i) });
  }
  return out;
}

/**
 * SAF: `i`. satırda açılan ilk parantez grubunun kapandığı satır (dize ve `//` yorumu atlanır; kapanmazsa son satır). `body` (prompt
 * 284, işlev tanımı) verilirse parametre ve tür parantezleri sayılmaz: derinlik 0'daki ilk `{` gövdedir; gövdeden önce derinlik 0'da
 * `;` gelirse (gövdesiz ok işlevi) o satır. Gövdeden önce `<…>` içindeki `{` (dönüş ya da kısıt türü) gövde sayılmaz.
 */
export function bracketEnd(lines: readonly string[], i: number, body = false): number {
  let angle = 0;
  let depth = 0;
  let opened = false;
  let q: string | null = null;
  for (let j = i; j < lines.length; j++) {
    const s = lines[j]!;
    for (let k = 0; k < s.length; k++) {
      const c = s[k]!;
      if (q) {
        if (c === "\\") k++;
        else if (c === q) q = null;
        continue;
      }
      if (c === "/" && s[k + 1] === "/") break;
      if (c === '"' || c === "'" || c === "`") q = c;
      else if (body && !opened && c === "<") angle++; // tür açısı: `Promise<{ id: number }>`, `<T extends { … }>`
      else if (body && !opened && c === ">" && s[k - 1] !== "=") angle = Math.max(0, angle - 1);
      else if (c === "(" || c === "{" || c === "[") {
        if (!body || (c === "{" && depth === 0 && angle === 0)) opened = true;
        depth++;
      } else if (c === ")" || c === "}" || c === "]") depth--;
      else if (body && !opened && c === ";" && depth === 0) return j;
      if (opened && depth === 0) return j;
    }
    if (q !== "`") q = null; // tek satırlık dize satır sonunda biter
  }
  return lines.length - 1;
}

/**
 * SAF (prompt 281): taban metninde plan silmesine bağlı satırlar — en içteki test bloğu "silinen modüle bağlı" olan satırlar. Blok
 * bağlıdır: metni silinen modülden içe aktarılan bir adı anar ve içindeki her test bloğu da bağlıdır (karışık `describe`'ın kendi
 * satırları onaylanmaz). Ad yoksa ya da test bloğu bulunmazsa boş küme.
 */
export function planDeleteCoveredLines(base: string, rel: string, deleted: ReadonlySet<string>): { lines: Set<number>; modules: string[] } {
  const { names, modules } = namesFromDeletedModules(base, rel, deleted);
  const covered = new Set<number>();
  if (names.length === 0) return { lines: covered, modules };
  const lines = base.split("\n");
  const blocks = testBlocks(lines, rel.endsWith(".py"));
  const re = new RegExp(`(?<![\\w$])(?:${names.map((n) => n.replace(/[$]/g, "\\$")).join("|")})(?![\\w$])`);
  const memo = new Map<number, boolean>();
  const related = (k: number): boolean => {
    if (memo.has(k)) return memo.get(k)!;
    const b = blocks[k]!;
    const kids = blocks.map((c, i) => [c, i] as const).filter(([c]) => c.start > b.start && c.end <= b.end).map(([, i]) => i);
    const v = re.test(lines.slice(b.start, b.end + 1).join("\n")) && kids.every(related);
    memo.set(k, v);
    return v;
  };
  for (let l = 0; l < lines.length; l++) {
    let inner = -1;
    blocks.forEach((b, k) => {
      if (b.start <= l && l <= b.end && (inner < 0 || b.start > blocks[inner]!.start)) inner = k;
    });
    if (inner >= 0 && related(inner)) covered.add(l);
  }
  return { lines: covered, modules };
}

/**
 * SAF (prompt 287, deneme 309: "Kitaplar aramasını kaldır" isteğinin Faz 9 onarım turu eski isteklerin doğrulama testlerindeki arama
 * bloklarını silmek istedi, iki kez reddedilip geri alındı): taban metninde, bu isteğin şartnamesinin kaldırdığı ya da değiştirdiği
 * ölçütlere (`acs`, AC kimlikleri) ait test blokları. Blok bağlıdır: başlık satırındaki AC kimliklerinin HEPSİ `acs`'tedir ve içindeki
 * her test bloğu da bağlıdır; başlığında AC kimliği olmayan blok (ör. `describe`) yalnız en az bir alt bloğu varsa ve hepsi bağlıysa
 * bağlıdır. Blok dışındaki satır (sabit, yardımcı) yalnız yeni hâlde artık kullanılmayan bir adı tanımlıyorsa ve beklenti içermiyorsa
 * bağlıdır (`after` null: dosya silindi → her blok dışı satır, ama yalnız bütün AC'li bloklar bağlıysa). `all`: dosyadaki AC'li
 * blokların hepsi bağlı mı.
 */
export function specRemovalCoveredLines(
  base: string,
  rel: string,
  acs: ReadonlySet<string>,
  after: string | null,
  /** Prompt 291: tabanın `after`da eşi olmayan satırları (`unmatchedBaseLines`); verilirse silinen yardımcının gövdesi ve çağrıları da bağlıdır. */
  gone?: ReadonlySet<number> | null,
): { lines: Set<number>; all: boolean } {
  const lines = base.split("\n");
  const blocks = testBlocks(lines, rel.endsWith(".py"));
  const ids = blocks.map((b) => [...lines[b.start]!.matchAll(/\bAC\d+\b/g)].map((m) => m[0]));
  const memo = new Map<number, boolean>();
  const related = (k: number): boolean => {
    if (memo.has(k)) return memo.get(k)!;
    const b = blocks[k]!;
    const kids = blocks.map((c, i) => [c, i] as const).filter(([c]) => c.start > b.start && c.end <= b.end).map(([, i]) => i);
    const own = ids[k]!;
    const v = own.length > 0 ? own.every((a) => acs.has(a)) && kids.every(related) : kids.length > 0 && kids.every(related);
    memo.set(k, v);
    return v;
  };
  const tagged = blocks.map((_, k) => k).filter((k) => ids[k]!.length > 0);
  const all = tagged.length > 0 && tagged.every(related);
  const covered = new Set<number>();
  for (let l = 0; l < lines.length; l++) {
    let inner = -1;
    blocks.forEach((b, k) => {
      if (b.start <= l && l <= b.end && (inner < 0 || b.start > blocks[inner]!.start)) inner = k;
    });
    if (inner >= 0) {
      if (related(inner)) covered.add(l);
      continue;
    }
    if (after === null) {
      if (all) covered.add(l);
      continue;
    }
    const name = DECLARED_NAME.exec(lines[l]!)?.[1]; // prompt 291: `async function` da
    const usedAfter = name !== undefined && nameRe(name).test(after);
    if (name !== undefined && !usedAfter && !/\b(?:expect|assert)\b/.test(lines[l]!)) covered.add(l);
  }
  if (after !== null && gone) coverRemovedHelpers(lines, blocks, related, after, rel, gone, covered);
  return { lines: covered, all };
}

/** Blok dışı satırın tanımladığı ad (`const x =`, `function x(`, `async function x(`, `x:`); yoksa undefined. */
const DECLARED_NAME = /^\s*(?:(?:export\s+)?(?:async\s+)?(?:const|let|var|function)\s+)?([A-Za-z_$][\w$]*)\s*[:=(]/;
const nameRe = (name: string): RegExp => new RegExp(`(?<![\\w$])${name.replace(/\$/g, "\\$")}(?![\\w$])`);

/**
 * SAF (prompt 291, deneme 314: "Kategori sütununu kaldır" isteğinde eski test onayı sorusu yine çıktı). Kaldırılan ölçütün bloğunun
 * kullandığı ve yeni hâlde adı hiç geçmeyen (silinmiş) blok dışı yardımcı, kaldırılan özelliğin parçasıdır:
 * - gövdesinin giden satırları bağlıdır (eskiden yalnız tanım satırı; `return rowFor(…).locator(…)` soruya gidiyordu);
 * - başka (kalan) bir ölçütün bloğunda yalnız o yardımcının sonucunu bekleyen giden satır (`expect(categoryCell(…))…`) bağlıdır,
 *   ancak o blok yeni hâlde yerine yeni bir beklenti eklemediyse (değiştirilen ya da zayıflatılan beklenti yine sorulur).
 * Yardımcı yeniden adlandırıldıysa ya da taşındıysa gövdesi giden satır değildir, bağlanmaz. Gövde aralığı ilk test bloğunda durur.
 * Kalan risk (inceleme bulgusu): kaldırılan ve kalan ölçütün ortak kullandığı genel bir yardımcı (`cellFor(page, satır, sütun)`)
 * silinirse kalan bloktaki salt silinen çağrı da bağlanır; yapısal olarak ayırt edilemez. Var olan önlem: Faz 9 gerileme
 * merceği, sonra koşuyorsa, bu istekte değişen her eski testi (onaylı olsa da) görür; Faz 9 risk düzeltmesinden dönüşte görmez.
 */
function coverRemovedHelpers(
  lines: readonly string[],
  blocks: ReadonlyArray<{ start: number; end: number }>,
  related: (k: number) => boolean,
  after: string,
  rel: string,
  gone: ReadonlySet<number>,
  covered: Set<number>,
): void {
  const innerOf = (l: number): number => {
    let inner = -1;
    blocks.forEach((b, k) => {
      if (b.start <= l && l <= b.end && (inner < 0 || b.start > blocks[inner]!.start)) inner = k;
    });
    return inner;
  };
  const afterLines = after.split("\n");
  const afterBlocks = testBlocks(afterLines, rel.endsWith(".py"));
  for (let l = 0; l < lines.length; l++) {
    if (innerOf(l) >= 0) continue;
    const name = DECLARED_NAME.exec(lines[l]!)?.[1];
    if (name === undefined || nameRe(name).test(after)) continue;
    const uses = lines.map((_, i) => i).filter((i) => i !== l && nameRe(name).test(lines[i]!));
    if (!uses.some((i) => innerOf(i) >= 0 && related(innerOf(i)))) continue; // kaldırılan ölçütün bloğu kullanmıyorsa bağ yok
    const end = Math.min(bracketEnd(lines, l, true), l + 30);
    // İnceleme bulgusu: gövde aralığı yalnız blok dışı satırlar; ilk test bloğunda durur (noktalı virgülsüz tanım taşmasın).
    for (let i = l; i <= end && innerOf(i) < 0; i++) if (gone.has(i)) covered.add(i);
    const subject = new RegExp(`^\\s*(?:await\\s+)?expect\\s*\\(\\s*${name.replace(/\$/g, "\\$")}\\s*\\(`);
    for (const i of uses) {
      const k = innerOf(i);
      if (k < 0 || related(k) || !gone.has(i) || !subject.test(lines[i]!) || (lines[i]!.match(/\bexpect\s*\(/g) ?? []).length !== 1) continue;
      if (!blockAddsAssertion(lines, blocks[k]!, afterLines, afterBlocks)) covered.add(i);
    }
  }
}

/** Taban bloğunun yeni hâli (aynı başlık satırı) tabanda olmayan bir beklenti satırı ekliyor mu; eşi yoksa evet sayılır (sorulur). */
function blockAddsAssertion(
  lines: readonly string[],
  b: { start: number; end: number },
  afterLines: readonly string[],
  afterBlocks: ReadonlyArray<{ start: number; end: number }>,
): boolean {
  const title = lines[b.start]!.trim();
  const nb = afterBlocks.find((x) => afterLines[x.start]!.trim() === title);
  if (!nb) return true; // inceleme bulgusu: kalan blok silindi ya da yeniden adlandırıldı → bağ kurulamaz, soru sorulur
  const had = new Set(lines.slice(b.start, b.end + 1).map((s) => s.trim()));
  return afterLines.slice(nb.start, nb.end + 1).some((s) => !had.has(s.trim()) && /\b(?:expect|assert)\b/.test(s));
}

/**
 * I/O (prompt 291, deneme 314): bu isteğin şartnamesinin kaldırdığı ya da değiştirdiği önceki ölçütlerin (`removed`: etiket → AC
 * kimlikleri, `specRemovedAcsByLabel`) MyCL doğrulama testlerinde HÂLÂ duran blokları: `<dosya> :: <etiket> <AC> — <başlık>`. Bağ
 * yapısaldır (prompt 287): dosya damgası → etiket (`verifySpecLabel`), test başlığındaki AC kimliği → ölçüt. Deneme 314'te Faz 9
 * yalnız birini (konusu sütunun kendisi olanı) şans eseri buldu; öteki ("tablo sütunları korunur") Faz 16'da düştü. Liste Faz 8
 * yazarına ve Faz 9 gerileme merceğine verilir. Okunamazsa görünür hata fırlatır (çağıran görünür kılar; sessiz boş yok).
 */
export async function supersededVerifyBlocks(projectRoot: string, removed: ReadonlyMap<string, ReadonlySet<string>>): Promise<string[]> {
  if (removed.size === 0) return [];
  const out: string[] = [];
  for (const rel of await listOldE2eTests(projectRoot)) {
    const text = await readFile(join(projectRoot, rel), "utf-8").catch(() => "");
    const label = verifySpecLabel(rel, text);
    const acs = label !== null ? removed.get(label) : undefined;
    if (!acs) continue;
    const lines = text.split("\n");
    for (const b of testBlocks(lines, rel.endsWith(".py"))) {
      const ids = [...lines[b.start]!.matchAll(/\bAC\d+\b/g)].map((m) => m[0]).filter((a) => acs.has(a));
      if (ids.length > 0) out.push(`${rel} :: ${label} ${[...new Set(ids)].join(",")} — ${lines[b.start]!.trim().slice(0, 160)}`);
    }
  }
  return out;
}

/** SAF (prompt 291): Faz 8 yazarına ve Faz 9 merceğine giden bölüm; liste boşsa boş metin (bugünkü istem bayt bayt aynı). */
export function supersededVerifySection(blocks: readonly string[]): string {
  if (blocks.length === 0) return "";
  return (
    "\n\n## Earlier verification tests of criteria this request removes or changes (MyCL structural link)\n" +
    blocks.slice(0, 40).map((b) => `- ${b}`).join("\n") +
    (blocks.length > 40 ? `\n- … (+${blocks.length - 40} more)` : "") +
    "\nEach listed test block asserts a criterion this request's approved spec removes or changes. Update the block to the new " +
    "behavior or delete it, in this request — do not leave it for the E2E phase to fail. MyCL approves these edits without asking.\n"
  );
}
