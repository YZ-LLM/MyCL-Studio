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
// dosyadır; dosya alınmış yedekte vardır (geri alınabilir). Silme denetim kaydına girer; yedeğe göre değişen dosya listesinde
// (git farkı ya da kopya karşılaştırması) silinmiş görünür. Test dosyası da bu yoldan silinir ve var olan "silinmiş test"
// korumalarına aynen tabidir (düzeltme kipinde bütünlük ölçüsü ve geri alma kararı, Faz 9).
//
// Kural 15: yeni bir kapı türü ya da ajan rolü değil; MyCL'de dosya silen başka modül yoktu (yazma araçları silemez, kabuk silmesi
// kapalı). Bildirim var olan iki planın içindedir (yapı planı, onarım planı).

import { lstat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { appendAudit } from "./audit.js";
import { describeSnapshot, readSnapshotFile, type FixSnapshot } from "./fix-snapshot.js";
import { emitChatMessage } from "./ipc.js";
import { planPathError } from "./structure-plan.js";
import type { PhaseId } from "./types.js";

/** Onarım planında silinecek dosyayı bildiren satır öneki. */
export const DELETE_MARKER = "MYCL_DELETE:";
/** Olay: MyCL dosyayı sildi (`<yol> kaynak=<plan> yedek=<yedek>`) ya da dosya zaten yoktu (`<yol> zaten yok`). */
export const PLANNED_DELETE_EVENT = "planned-file-delete";
/** Olay: silme reddedildi (`<yol>: <neden>`); faz düşer. */
export const PLANNED_DELETE_REFUSED_EVENT = "planned-file-delete-refused";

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
  absent: string[];
  refused: Array<{ path: string; reason: string }>;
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
  const out: DeletionOutcome = { deleted: [], absent: [], refused: [] };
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
    if (!st.isFile()) {
      await refuse("düzenli dosya değil (klasör ya da bağlantı)");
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
  if (out.deleted.length > 0)
    emitChatMessage("system", `🗑️ Plandaki ${out.deleted.length} dosyayı MyCL sildi (yedekte duruyor): ${out.deleted.join(", ")}`);
  if (out.refused.length > 0)
    emitChatMessage(
      "system",
      `⛔ Plandaki silme yapılmadı: ${out.refused.map((r) => `${r.path} (${r.reason})`).join("; ")}`,
    );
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
