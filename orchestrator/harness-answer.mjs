// harness-answer — ekransız koşu betiğinin (harness.mjs) bir soruyu NASIL cevaplayacağı kararı. SAF, tek fonksiyon.
//
// Betik bir insan değildir. Eski mantık `suggested_option ?? opts[0] ?? "Onayla"` idi: önerisi olmayan soruda İLK
// seçeneği körlemesine seçiyordu. Model yükseltme sorusunda ilk seçenek "Evet, geç" olduğu için betik kullanıcının
// kalıcı model ayarını değiştirdi. Kural artık şu:
//   - `protected` (yalnız kullanıcı cevaplar) işaretli soru CEVAPLANMAZ.
//   - Serbest metne açık soru (`allow_other`) öneri taşısa bile CEVAPLANMAZ (prompt 241; Ümit 2026-12-13: "alan bilgisi
//     gerektiren konuları insana sormalı"). Oto-cevap açıkken MyCL akışı ilerleten soruları kendisi yanıtlar; betiğe ulaşan
//     serbest metne açık soru, MyCL'in bilerek insana bıraktığı bir tercih ya da alan bilgisi kararıdır (deneme 262: Faz 1'in
//     "iade kayıttan mı, ters transferle mi" sorusunu betik öneriyle yanıtlamış, seçim kullanıcınınmış gibi kayda geçmişti).
//   - Onay türü soru (serbest metne kapalı) önerilen seçenek taşıyorsa o seçilir (güvenli varsayılanı soru kendisi söyler).
//   - Öneri yoksa CEVAPLANMAZ. Oto-cevap açıkken MyCL akışı ilerleten soruları zaten kendisi cevaplar; betiğe
//     ulaşan önerisiz soru, MyCL'in bilerek insana bıraktığı bir karardır (davranış değişikliği onayı, iptal,
//     kalıcı ayar). Tahmin edilmez; betik bunu görünür yazar ve koşu o soruda bekler.
//
// Dönüş: { answer: string } → bu cevap gönderilir; { answer: null, why: string } → gönderilmez.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";

/** @param {{ options?: unknown[], suggested_option?: unknown, protected?: unknown, allow_other?: unknown }} data */
export function pickHarnessAnswer(data) {
  if (data?.protected === true) {
    return { answer: null, why: "yalnız kullanıcı cevaplar (protected)" };
  }
  if (data?.allow_other === true) {
    return { answer: null, why: "kullanıcı tercihi sorusu (serbest metne açık); betik seçmez" };
  }
  const suggested = data?.suggested_option;
  if (typeof suggested === "string" && suggested.trim() !== "") {
    return { answer: suggested };
  }
  return { answer: null, why: "soru önerilen seçenek taşımıyor; betik tahmin etmez" };
}

// ───────── İnsan yanıtı (prompt 224) ─────────
// Ümit (2026-12-11): "senin koşumun sırasında bulguyu bana gösterdiğinde onu nerde göreceğim. ben bulguyu cevaplamak
// istiyorum. cevabımı koşuma dahil etmelisin." Ekransız sürücüye `--human-dir <klasör>` verilince betiğin cevaplamadığı
// soru (yukarıdaki işlev null döndü) insana taşınır: soru dosyası yazılır, yanıt dosyası beklenir, yanıt AYNI koşuya
// gönderilir. Bayrak yoksa bu bölüm hiç çağrılmaz. Bekleme mantığı tek yerde: depodaki harness.mjs ve depo dışı sürücü
// aynı işlevleri çağırır.
//   <klasör>/<kimlik>.question.json   soru (kimlik, tam metin, seçenekler, allow_other) — bekleyen soru budur
//   <klasör>/<kimlik>.answer.txt      insanın yazdığı yanıt (seçeneklerden biri; allow_other açıksa serbest metin)
//   <klasör>/<kimlik>.answer.rejected.txt   gönderilmeyen son yanıt (neden sürücü çıktısında)
//   <klasör>/answered/ ve <klasör>/closed/  yanıtlanan ve MyCL'in kendisi kapattığı soruların dosyaları

/** Sürücü çıktısında bekleyen insan yanıtının işareti (depo dışı koşucu bu satırı da görür). */
export const HUMAN_WAIT_BANNER = "İNSAN YANITI BEKLENİYOR";

/**
 * SAF: insan yanıtı klasörü proje klasörünün kendisi ya da içinde mi. İçindeyse reddedilir: MyCL projenin dosyalarını tarar ve
 * değişen dosyaları kanıt sayar; soru ve yanıt dosyaları projeye karışmasın.
 */
export function humanDirInsideProject(humanDir, projectDir) {
  const rel = relative(resolve(projectDir), resolve(humanDir));
  return rel === "" || (rel.split(/[\\/]/)[0] !== ".." && !isAbsolute(rel));
}

/** SAF: soru kimliğinin dosya adında kullanılan güvenli biçimi (kimliğin kendisi soru dosyasının içinde durur). */
export function humanFileStem(id) {
  return String(id ?? "").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120) || "soru";
}

const optionPairs = (data) =>
  (Array.isArray(data?.options) ? data.options : [])
    .map((o) =>
      typeof o === "string"
        ? { label: o, value: o }
        : o && typeof o === "object" && (typeof o.value === "string" || typeof o.label === "string")
          ? { label: String(o.label ?? o.value), value: String(o.value ?? o.label) }
          : null,
    )
    .filter(Boolean);

/**
 * SAF: insanın yazdığı yanıt gönderilebilir mi. Baştaki ve sondaki boşluk atılır (`echo` satır sonu); gerisi birebir. Seçenek
 * nesneyse etiketi ya da değeri kabul edilir, gönderilen değerdir (arayüzdeki kart da değeri gönderir). Seçenek dışı metin
 * yalnız soru serbest yanıta açıkken (allow_other) gider.
 * @returns {{ ok: true, answer: string } | { ok: false, why: string }}
 */
export function checkHumanAnswer(data, raw) {
  const text = String(raw ?? "").trim();
  if (text === "") return { ok: false, why: "yanıt boş" };
  const opts = optionPairs(data);
  const hit = opts.find((o) => o.label === text || o.value === text);
  if (hit) return { ok: true, answer: hit.value };
  if (data?.allow_other === true) return { ok: true, answer: text };
  return {
    ok: false,
    why: `yanıt seçeneklerden biriyle birebir aynı değil ve bu soru serbest yanıt kabul etmiyor; seçenekler: ${opts.map((o) => `"${o.label}"`).join(" / ") || "(yok)"}`,
  };
}

/**
 * Soruyu insana taşır ve yanıtı bekler. Soru dosyasını yazar, görünür satır basar, yanıt dosyasını `pollMs` aralıkla okur.
 * Uymayan yanıt GÖNDERİLMEZ: dosya `.answer.rejected.txt` adını alır, neden görünür yazılır, bekleme sürer. Boş dosya henüz
 * yazılmamış sayılır. Kabul edilen yanıtta iki dosya `answered/` altına taşınır ve yanıt döner. `signal` kesilirse (MyCL soruyu
 * kendisi kapattı, MyCL süreci bitti; neden `abort(neden)` ile verilir) soru dosyası `closed/` altına taşınır ve null döner.
 * @param {{ dir: string, data: { id: string, question?: unknown, options?: unknown[], allow_other?: unknown, multi_select?: unknown }, log?: (s: string) => void, pollMs?: number, signal?: AbortSignal }} p
 * @returns {Promise<string | null>}
 */
export async function waitHumanAnswer({ dir, data, log = (s) => console.error(s), pollMs = 2000, signal }) {
  const stem = humanFileStem(data.id);
  const qPath = join(dir, `${stem}.question.json`);
  const aPath = join(dir, `${stem}.answer.txt`);
  const moveTo = async (sub, ...paths) => {
    await mkdir(join(dir, sub), { recursive: true });
    for (const p of paths) await rename(p, join(dir, sub, p.slice(dir.length + 1))).catch(() => {});
  };
  await mkdir(dir, { recursive: true });
  const options = optionPairs(data).map((o) => o.label);
  await writeFile(
    qPath,
    `${JSON.stringify(
      {
        id: data.id,
        question: String(data.question ?? ""),
        options,
        allow_other: data.allow_other === true,
        multi_select: data.multi_select === true,
        answer_file: aPath,
      },
      null,
      2,
    )}\n`,
  );
  log(`[insan] ${HUMAN_WAIT_BANNER} id=${data.id} — soru: ${qPath} — yanıtı şu dosyaya yaz: ${aPath}`);
  log(`[insan] soru: ${String(data.question ?? "").replace(/\s+/g, " ").trim()}`);
  log(`[insan] seçenekler: ${options.map((o) => `"${o}"`).join(" / ") || "(yok)"}${data.allow_other === true ? " (serbest yanıt da kabul edilir)" : ""}`);
  for (;;) {
    if (signal?.aborted) {
      await moveTo("closed", qPath);
      log(`[insan] soru kapandı (${typeof signal.reason === "string" ? signal.reason : "bekleme kesildi"}), yanıt beklenmiyor: id=${data.id}`);
      return null;
    }
    let raw = null;
    try {
      raw = await readFile(aPath, "utf-8");
    } catch {
      raw = null;
    }
    if (raw !== null && raw.trim() !== "") {
      const c = checkHumanAnswer(data, raw);
      if (c.ok) {
        await moveTo("answered", qPath, aPath);
        log(`[insan] yanıt alındı ve gönderiliyor → "${c.answer}" (id=${data.id})`);
        return c.answer;
      }
      await rename(aPath, join(dir, `${stem}.answer.rejected.txt`)).catch(() => {});
      log(`[insan] HATA: yanıt GÖNDERİLMEDİ — ${c.why}. Yanıt ${stem}.answer.rejected.txt adını aldı; yeniden yaz: ${aPath}`);
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

/**
 * İnsan yanıtı beklenen süre: sürücünün süre sınırından ve akış sonu payından düşülür (MyCL'in kendi faz bütçesinde soru
 * beklemesinin düşülmesi gibi). Üst üste binen beklemeler bir kez sayılır. Bayrak yoksa hiç başlatılmaz: `pausedMs()` 0 kalır.
 */
export function createHumanWaitClock(now = () => Date.now()) {
  const open = new Set();
  let paused = 0;
  let since = 0;
  return {
    start(id) {
      if (open.size === 0) since = now();
      open.add(id);
    },
    end(id) {
      if (!open.delete(id)) return;
      if (open.size === 0) paused += now() - since;
    },
    pending: () => open.size,
    pausedMs: () => paused + (open.size > 0 ? now() - since : 0),
  };
}
