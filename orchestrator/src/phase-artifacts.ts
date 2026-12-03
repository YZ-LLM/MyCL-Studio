// phase-artifacts — bir fazın BİLDİRDİĞİ çıktının nerede olduğu ve gerçekten orada olup olmadığı.
//
// NEDEN (2026-09-17): bugün bir artefaktın yeri ÜÇ ayrı yerde biliniyordu — yazıcı (`withDevsPath` →
// production-schema controller), okuyucu (`currentSpecPath`) ve önkoşul mesajı. Üçü ayrışabildiği
// için mesaj `.mycl/spec.md` derken kontrol `devs/_pending/<ts>/iter-spec.md` yapıyordu; var olan
// bir dosya yanlış yerde arandı ve "spec kayboldu" diye yanlış teşhis üretildi. Tek çözücü, bu
// ayrışmayı yapısal olarak imkânsızlaştırır.
//
// `output_artifact_path` bugüne kadar YALNIZ yazma hedefi türetmek için okunuyordu; hiçbir yerde
// "bu dosya gerçekten oluştu mu?" diye bakılmıyordu. Buradaki `artifactExists` o boşluğu doldurur.

import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import { dirname, join, relative } from "node:path";
import { appendAudit } from "./audit.js";
import { currentSpecPath, finalizedSpecExists, withDevsPath } from "./devs-paths.js";
import { emitChatMessage } from "./ipc.js";
import { log } from "./logger.js";
import type { PhaseId, PhaseSpec, State } from "./types.js";

type ArtifactState = Pick<State, "project_root" | "iteration_started_at">;

/**
 * SAF: fazın bildirdiği çıktının çözülmüş yolu — yazıcının kullandığı çözümlemenin AYNISI.
 * Faz bir çıktı bildirmiyorsa (codegen / qa / mekanik fazlar) null.
 */
export function declaredArtifact(
  spec: Pick<PhaseSpec, "production_config">,
  state: ArtifactState,
): { abs: string; rel: string } | null {
  const cfg = spec.production_config;
  if (!cfg?.output_artifact_path) return null;
  // Yazıcı ile BİREBİR aynı dönüşüm: iterasyon damgası varsa devs/_pending altına taşınır.
  const rel = withDevsPath(cfg, state).output_artifact_path;
  return { abs: join(state.project_root, rel), rel };
}

/**
 * Fazın bildirdiği çıktı diskte var mı?
 *  - "yes"     : dosya var
 *  - "no"      : faz bir çıktı bildiriyor ve o çıktı YOK
 *  - "unknown" : faz çıktı bildirmiyor ya da bakılamadı (izin/IO hatası)
 *
 * "unknown" bilinçli ayrı bir değer: ölçemediğimiz bir şey için olumsuz iddia üretmeyiz. Çağıran
 * "no" ile "unknown"ı aynı sepete koyarsa yanlış alarm üretir.
 */
export async function artifactExists(
  spec: Pick<PhaseSpec, "production_config">,
  state: ArtifactState,
): Promise<"yes" | "no" | "unknown"> {
  const declared = declaredArtifact(spec, state);
  if (!declared) return "unknown";
  try {
    const st = await fs.stat(declared.abs);
    return st.isFile() && st.size > 0 ? "yes" : "no";
  } catch (e) {
    // Dosya yok → "no" (gerçek bulgu). Başka bir IO hatası (izin, bozuk yol) → "unknown".
    const code = (e as NodeJS.ErrnoException)?.code;
    return code === "ENOENT" || code === "ENOTDIR" ? "no" : "unknown";
  }
}

// ── Onaylı spec bütünlüğü (prompt 176 A) ──
// Kanıt: kargo-iter-98'de Faz 8 ajanı onaylı spec'in "Risks" bölümünü Edit ile yeniden yazdı; `spec_hash` onayda yazılıyor ama
// hiçbir yerde karşılaştırılmıyordu. Faz 8 kapısı kabul ölçütlerini kapı anında dosyadan okuduğu için ajan ölçütü değiştirerek
// kapının ölçtüğü şeyi değiştirebiliyordu. Önleme kaynağında: kod yazan ajanlar yineleme klasörüne yazamaz (`isPendingDevsRel`,
// iki arka uç ve kabuk denetimi). Emniyet ağı: onaylı içeriğin `.mycl/` altındaki kopyası (ajan yazamaz) ve fazların başındaki karşılaştırma.

/** Onaylı spec kopyasının proje köküne göre yolu. Tek kopya: her Faz 4 onayı üzerine yazar; `spec_hash` bu içeriğin özetidir. */
export const APPROVED_SPEC_REL = join(".mycl", "approved-spec.md");

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf-8").digest("hex");
}

/**
 * Faz 4 onayında: diskteki (kullanıcının onayladığı) spec içeriğini `.mycl/approved-spec.md`'ye kopyalar, içeriğin özetini döner.
 * Okuma ya da yazma düşerse fırlatır; çağıran görünür yazar.
 */
export async function saveApprovedSpec(state: Pick<State, "project_root" | "iteration_started_at">): Promise<string> {
  const text = await fs.readFile(currentSpecPath(state), "utf-8");
  const copy = join(state.project_root, APPROVED_SPEC_REL);
  await fs.mkdir(dirname(copy), { recursive: true });
  await fs.writeFile(copy, text, "utf-8");
  return sha256(text);
}

/** Onaylı kopya — yalnız varsa ve özeti `spec_hash` ile uyuşuyorsa; yoksa null. */
export async function readApprovedSpec(state: Pick<State, "project_root" | "spec_hash">): Promise<string | null> {
  if (!state.spec_hash) return null;
  const text = await fs.readFile(join(state.project_root, APPROVED_SPEC_REL), "utf-8").catch(() => null);
  return text !== null && sha256(text) === state.spec_hash ? text : null;
}

/**
 * Kapıların okuduğu spec metni: onaylı kopya (özeti uyuşuyorsa), yoksa diskteki dosya. Kabul ölçütleri bu yoldan okunur;
 * böylece dosya kapı anında değişmiş olsa da ölçü onaylı içeriktir. Dosya da yoksa fırlatır (çağıranın bugünkü hata yolu).
 */
export async function readSpecForGate(state: Pick<State, "project_root" | "iteration_started_at" | "spec_hash">): Promise<string> {
  return (await readApprovedSpec(state)) ?? (await fs.readFile(currentSpecPath(state), "utf-8"));
}

export type SpecIntegrity = "ok" | "restored" | "unverified" | "absent";

const notedUnverified = new Set<string>();

/**
 * Onaylı spec'in diskteki dosyayla karşılaştırılması — Faz 5, Faz 8 ve Faz 9 başında, Faz 8 kapısı ölçütleri okumadan önce
 * ve hükümden önce çağrılır. Hükümden SONRA çağrılmaz: akış sonu belge adımları (`devs-finalize` dosyayı birim klasörüne
 * taşır, `devs-spec-refresh` `.mycl/spec.md`'yi yazar) onaylı spec'i değiştirmez, yeni onaylı sürüm de üretmez.
 *  - "ok": özet uyuşuyor (ileti yok, ek iş yok).
 *  - "restored": dosya değişmiş ya da silinmiş → onaylı içerik geri yazıldı, görünür ileti + `spec-integrity-restored`.
 *  - "unverified": onaylı özet ya da kopya yok, ya da okunamadı → görünür not (yineleme başına bir kez) + `spec-integrity-unverified`.
 *  - "absent": korunacak onay yok (onaylı özet ve yineleme damgası yok) ya da spec akış sonunda `devs-finalize` ile birim
 *    klasörüne taşındı → bugünkü akış aynen (fazın kendi spec denetimi karar verir). Klasörü silinmiş ama taşınmamış onaylı spec
 *    "restored" olur.
 * Meşru değişiklik tek yoldan: Faz 4'ün yeniden onayı kopyayı ve özeti birlikte yeniler.
 */
export async function verifyApprovedSpec(
  state: Pick<State, "project_root" | "iteration_started_at" | "spec_hash">,
  phaseId: PhaseId,
): Promise<SpecIntegrity> {
  const path = currentSpecPath(state);
  const rel = relative(state.project_root, path);
  const unverified = async (why: string): Promise<SpecIntegrity> => {
    const key = `${state.project_root}|${state.iteration_started_at ?? "-"}|${state.spec_hash ?? "-"}|${why}`;
    if (!notedUnverified.has(key)) {
      notedUnverified.add(key);
      emitChatMessage("system", `ℹ️ Onaylı spec bütünlüğü denetlenemedi (${why}); spec dosyası olduğu gibi kullanılıyor.`);
      await appendAudit(state.project_root, {
        ts: Date.now(),
        phase: phaseId,
        event: "spec-integrity-unverified",
        caller: "mycl-orchestrator",
        detail: `phase=${phaseId} ${why}`.slice(0, 300),
      }).catch((e) => log.warn("spec-integrity", "iz kaydı yazılamadı", e));
    }
    return "unverified";
  };
  // Yineleme damgası da onaylı özet de yoksa korunacak onay yoktur (ör. yarıda kalan iş sıfırlamasından sonra toplu koşu; yol
  // genel `.mycl/spec.md`'ye düşer): denetim yok, ileti yok.
  if (!state.spec_hash && !state.iteration_started_at) return "absent";
  let current: string | null;
  try {
    current = await fs.readFile(path, "utf-8");
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    if (code !== "ENOENT") return unverified(`spec dosyası okunamadı: ${code ?? String(e)}`);
    current = null;
  }
  if (current === null) {
    // Akış sonu taşıması (`devs-finalize`, hükümden sonra) spec'i birim klasörüne taşıdıysa yokluk meşrudur: bugünkü akış aynen.
    // Onaylı özet yoksa (spec hiç onaylanmadı) da dokunulmaz — fazın kendi spec denetimi karar verir.
    if (!state.spec_hash) return "absent";
    if (state.iteration_started_at && (await finalizedSpecExists(state.project_root, state.iteration_started_at))) return "absent";
  }
  if (!state.spec_hash) return unverified("onaylı spec özeti yok");
  if (current !== null && sha256(current) === state.spec_hash) return "ok";
  const approved = await readApprovedSpec(state);
  if (approved === null) {
    return unverified(current === null ? "spec dosyası silinmiş, onaylı kopya yok" : "spec onaydan sonra değişmiş, onaylı kopya yok");
  }
  try {
    await fs.mkdir(dirname(path), { recursive: true });
    await fs.writeFile(path, approved, "utf-8");
  } catch (e) {
    return unverified(`onaylı içerik geri yazılamadı: ${String(e).slice(0, 120)}`);
  }
  emitChatMessage(
    "system",
    `⚠️ Onaylanmış spec (\`${rel}\`) Faz ${phaseId} öncesinde ${current === null ? "silinmiş" : "değiştirilmiş"} bulundu; onaylı içerik geri yazıldı. ` +
      "Spec yalnız Faz 4'te yeniden onayla değişir.",
  );
  await appendAudit(state.project_root, {
    ts: Date.now(),
    phase: phaseId,
    event: "spec-integrity-restored",
    caller: "mycl-orchestrator",
    detail: `phase=${phaseId} file=${rel} ${current === null ? "deleted" : "modified"}`,
  }).catch((e) => log.warn("spec-integrity", "iz kaydı yazılamadı", e));
  return "restored";
}
