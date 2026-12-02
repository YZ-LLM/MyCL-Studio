// phase-6 — UI İncelemesi (DEFERRED mode).
//
// Faz 5 dev server + browser auto-open ile biter ve STOP. Faz 6 askq önceden
// AÇILMAZ — geliştiricinin bir sonraki turn'undaki free-form cevabı intent
// classification ile yorumlanır:
//   - approve_ui  → phase-6-complete, Faz 7'e geç
//   - revise_ui   → Faz 5'ya geri dön, geri bildirimle yeniden yaz
//   - cancel_pipeline → durur
//   - mixed (approve + revise) → revise kazanır
//   - ambiguous → v15: fallback askq (4 seçenek)
//
// Bu controller askq açmaz, AC döngüsü yapmaz, fix turn'ü tetiklemez. Sadece
// chat'e kısa bir yön gösterici mesaj yazıp "deferred" döner. Orchestrator
// state.current_phase = 6 yapıp STOP eder; bir sonraki user_message router'da
// Phase 6 context'inde işlenir (classifier currentPhase=6 ile çağrılır).

import { formatA11yReport, runAccessibilityScan } from "./accessibility-scan.js";
import { blankScreenDetail, captureAndCompare, formatVisualReport } from "./visual-regression.js";
import { join } from "node:path";
import { appendAudit } from "./audit.js";
import type { MyclConfig } from "./config.js";
import { emitChatMessage } from "./ipc.js";
import { log } from "./logger.js";
import { selectRecentRuntimeErrors } from "./errors-db.js";

/** Faz 6 incelemesinde "bu koşuda" sayılan çalışma zamanı hatası penceresi. */
const RUNTIME_ERROR_WINDOW_MS = 10 * 60_000;
import type { PhaseDeps } from "./phase-deps.js";
import { ensureDevServerForReview } from "./smoke-test.js";
import type { State } from "./types.js";
import { hasSourceExt, isCosmeticFile, isTestPath } from "./file-classify.js";
import { isExcludedScopePath } from "./git.js";
import type { ResolvedUnit } from "./fix/route-resolver.js";

/**
 * Görsel önce/sonra raporunu kur (SALT-RAPOR; ASLA throw etmez — a11y deseni). Önceki Faz 6
 * tabanıyla piksel karşılaştırır; "hiçbir şey sorma" modunda kullanıcı gözünün emniyet ağı.
 * Taban terfisi advanceToNextPhase(6)'da (onay/oto-geçiş) — burada yalnız çekim + rapor.
 */
async function buildVisualReport(
  state: State,
  port: number | undefined,
): Promise<{ text: string; nearlyBlank: boolean; blankDetail: string }> {
  try {
    const url = `http://localhost:${port ?? 5173}`;
    const result = await captureAndCompare(url, state.project_root);
    await appendAudit(state.project_root, {
      ts: Date.now(),
      phase: 6,
      event: result.ran ? "visual-diff" : "visual-diff-skipped",
      caller: "mycl-orchestrator",
      detail: result.ran
        ? `baseline=${result.baselineExisted} routes=${result.diffs.length} changed=${result.diffs.filter((d) => d.status !== "unchanged").length} page_errors=${result.diffs.reduce((n, d) => n + (d.pageErrorCount ?? 0), 0)}`
        : (result.skippedReason ?? "").slice(0, 120),
    }).catch(() => {});
    return {
      text: formatVisualReport(result),
      // BOŞ SAYFA BAYRAĞI (2026-09-17): eskiden yalnız rapor METNİNE gömülüyordu, hiçbir karar bunu
      // okumuyordu. Canlı kanıt (cüzdan koşusu): `/` neredeyse tek renkti — uygulama hiç mount
      // olmuyordu çünkü giriş dosyası yazılmamıştı — ve inceleme yine de onaylandı. Bayrak artık
      // state'e taşınıyor ve onay kapısı onu görüyor.
      nearlyBlank: result.diffs.some((d) => d.nearlyBlank),
      // NEDEN (2026-11-27): boş ekran kaydı artık aynı açılışta tarayıcının bildirdiği ilk birkaç
      // hatayı taşır. Ekran boş değilse boş dizgi (eski davranış).
      blankDetail: blankScreenDetail(result.diffs),
    };
  } catch (err) {
    log.warn("phase-6", "görsel karşılaştırma raporu kurulamadı (non-fatal)", { error: String(err) });
    return {
      text: "🖼️ **Görsel karşılaştırma:** yapılamadı (beklenmedik hata; incelemeyi engellemez).",
      nearlyBlank: false, // ölçülemedi → "boş" İDDİA EDİLMEZ (yanlış alarm yasağı)
      blankDetail: "",
    };
  }
}

/**
 * Erişilebilirlik raporunu kur (SALT-RAPOR; ASLA throw etmez → inceleme akışını bozmaz).
 * Port bilinmiyorsa yaygın 5173'e düşer (yanlışsa tarama görünür "taranamadı" der). Audit'e yazar.
 */
async function buildA11yReport(state: State, port: number | undefined): Promise<string> {
  try {
    const url = `http://localhost:${port ?? 5173}`;
    const result = await runAccessibilityScan(url);
    await appendAudit(state.project_root, {
      ts: Date.now(),
      phase: 6,
      event: result.ran ? "a11y-scan" : "a11y-scan-skipped",
      caller: "mycl-orchestrator",
      detail: result.ran
        ? `${result.violations.length} violation(s)`
        : (result.skippedReason ?? "").slice(0, 120),
    }).catch(() => {});
    return formatA11yReport(result);
  } catch (err) {
    log.warn("phase-6", "erişilebilirlik raporu kurulamadı (non-fatal)", { error: String(err) });
    return "♿ **Erişilebilirlik (WCAG):** taranamadı (beklenmedik hata; incelemeyi engellemez).";
  }
}

export class Phase6Controller {
  public statePatch: Partial<State> = {};
  /** Fail durumunda kullanıcıya gösterilecek mesaj için error context. */
  public lastFailReason?: string;

  private readonly state: State;
  private readonly config: MyclConfig;
  constructor(deps: PhaseDeps) {
    this.state = deps.state;
    // config — dev server canlı değilse yeniden başlatmak için gerekli.
    this.config = deps.config;
    // spec şu an kullanılmıyor; v15.1.2 PhaseDeps pattern'i (gelecekte erişilebilir).
    void deps.spec;
  }

  async run(): Promise<"deferred" | "app-not-open"> {
    log.info("phase-6", "deferred start");

    // Dev server gerçekten ayakta mı? UI incelemesi "uygulama tarayıcıda açık"
    // varsayar. Boot-resume bu fazı advanceToNextPhase(5) ile yeniden çalıştırır
    // → Faz 5 (dev server spawn) ATLANIR; ayrıca uygulama kapanınca process ölür
    // ama pid state'te kalır. Eskiden hem "çalışmıyor" hem "tarayıcıda açıldı"
    // çelişkili mesajları çıkıyordu. Canlı değilse YENİDEN BAŞLAT.
    // TEK doğruluk kaynağı (DRY): controller + orkestratör reask yolu (index.ts) aynı garantiyi kullanır.
    const dev = await ensureDevServerForReview(this.state, this.config);
    if (dev.ok && !dev.alreadyAlive) {
      // Yeni pid'i persist et — deferred yol normalde state kaydetmez; engine
      // bu statePatch'i uygular (yeniden açılışta zombi/yanlış pid olmasın).
      this.statePatch = { dev_server_pid: this.state.dev_server_pid };
    } else if (!dev.ok) {
      // 2026-11-28 (ekransız deneme koşuları 34 ve 35): uygulama açılamayınca Faz 6 incelemeye park ediyordu; kurulum
      // çıktısı hiçbir düzeltme yoluna gitmiyor, kullanıcının "açılmıyor, düzelt" isteği parkın arkasında kuyrukta
      // kalıyordu ("hiçbir şey sorma" kipinde ise açılmamış uygulama otomatik onaylanıyordu). "Uygulamanın açılması"
      // Faz 5'in kapısıdır → bu durum Faz 5'in KIRMIZISIDIR: park YOK, onay YOK; çağıran nedeni Faz 5'in düşüş yoluna
      // verir (`failPhase(5)`; ortam kaynaklıysa o yolun ortam denetimi durdurur, kod düzeltmesine göndermez).
      this.lastFailReason =
        dev.failReason ?? `dev server could not be started for the UI review${dev.firstError ? `: ${dev.firstError}` : ""}`;
      emitChatMessage(
        "system",
        "⚠ **Faz 6: UI İncelemesi** — uygulama açılamadı (yukarıdaki tanıya bak). Açılmayan arayüzü incelemeye sunmuyorum: " +
          "bu, Faz 5'in kapısının (uygulamanın açılması) kırmızısı.",
      );
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 6,
        event: "phase-6-app-not-open",
        caller: "mycl-orchestrator",
        detail: `dev_server_restart_failed${dev.firstError ? ` | ${dev.firstError.slice(0, 200)}` : ""}`,
      });
      return "app-not-open";
    }

    // ♿ Erişilebilirlik (WCAG) SALT-RAPOR — dev-server ayakta, tam da kullanıcının UI'yi incelediği an.
    // Mahkeme kararı: GATE DEĞİL (false-positive→tıkanma riski) → bilgi olarak incelemeye eklenir, oto-fix yok,
    // hiçbir şeyi bloklamaz. Hata olursa görünür "taranamadı" (sessiz değil). Bütünüyle best-effort.
    const a11yReport = await buildA11yReport(this.state, dev.port);
    // 🖼️ Görsel önce/sonra (iterasyonlar arası) SALT-RAPOR — aynı desen; never-ask'ta da görünür.
    const visual = await buildVisualReport(this.state, dev.port);
    const visualReport = visual.text;

    emitChatMessage(
      "system",
      "👀 **Faz 6: UI İncelemesi** — Uygulama tarayıcıda açıldı.\n\n" +
        a11yReport +
        "\n\n" +
        visualReport +
        "\n\nUI'yi inceledikten sonra composer'a yaz:\n" +
        // Prompt 167: yeniden açılan incelemenin onayında akış Faz 10'a geçer (Faz 7-9 kod kesinleşmeden önce koştu).
        `• Beğendiysen → \`tamam\` / \`devam et\` / \`onayla\` → ${
          this.state.ui_rereview?.pending && this.state.ui_rereview.ts === this.state.iteration_started_at ? "Faz 10'a" : "Faz 7'e"
        } geçeriz.\n` +
        "• Değişiklik istiyorsan → ne istediğini doğal cümleyle yaz (örn. _\"butonun rengini koyulaştır\"_) → Faz 5'da uygulanır.\n" +
        "• İptal etmek istiyorsan → `iptal` / `vazgeç` → pipeline durur.",
    );

    // ÇALIŞMA ZAMANI HATASI BAYRAĞI (2026-09-18): uygulama açıldıktan sonra tarayıcı/dev-server
    // hata yayınladıysa bunu onay kapısına taşı. Bu sinyalin bugüne kadar hiçbir tüketicisi yoktu:
    // Vite sürekli "Failed to load url /src/main.jsx" diye bağırdı, uygulama hiç açılmadı ve hiçbir
    // karar bunu görmedi. Okumak best-effort — okunamazsa hata SAYILMAZ (ölçemediğine iddia yok).
    let runtimeHata = 0;
    try {
      const rows = await selectRecentRuntimeErrors(
        join(this.state.project_root, "error_folder", "mycl_errors.db"),
        RUNTIME_ERROR_WINDOW_MS,
      );
      runtimeHata = rows.length;
    } catch (err) {
      log.warn("phase-6", "runtime hata sayımı okunamadı (non-fatal)", { error: String(err) });
    }

    // Boş ekran bayrağını park durumuna taşı — onay kapısı (approve_ui) bunu okuyacak.
    this.statePatch = {
      ...this.statePatch,
      ui_review_blank: visual.nearlyBlank,
      ui_review_runtime_errors: runtimeHata,
    };
    await appendAudit(this.state.project_root, {
      ts: Date.now(),
      phase: 6,
      event: "phase-6-deferred",
      caller: "mycl-orchestrator",
      detail: visual.blankDetail,
    });

    return "deferred";
  }
}

/**
 * Prompt 140 (koşu 129; 128, 124, 120, 107): Faz 6 iletisi kullanıcıya onay için BİREBİR şu üç komutu yazdırır. Park
 * varken bu komutlardan biri birebir yazılınca onay orkestratör modeline sorulmadan işlenir — niyet tahmini değil, MyCL'in
 * kendi yazdırdığı komutun karşılığı. Kullanıcıya yazdırılmayan sözcük (ör. "ok", "devam") EKLENMEZ.
 */
export const PHASE6_APPROVE_COMMANDS: readonly string[] = ["tamam", "devam et", "onayla"];

/**
 * SAF: ileti, normalleştirildikten sonra (baş/son boşluk ve sondaki noktalama atılır, iç boşluklar teke iner, Türkçe küçük
 * harf) Faz 6 onay komutlarından biriyle BİREBİR aynı mı? Ek sözcük ("tamam ama butonu büyüt") eşleşmez.
 */
export function isPhase6ApproveCommand(text: string): boolean {
  const norm = text
    .trim()
    // İleti komutları satır içi kod olarak gösterir (`tamam`); kopyalanınca gelen ters tırnak ve tırnaklar sözcük değildir.
    .replace(/^[`"'“”‘’\s]+/u, "")
    .replace(/[`"'“”‘’\s.!?,;:…]+$/u, "")
    .replace(/\s+/g, " ")
    .toLocaleLowerCase("tr-TR");
  return PHASE6_APPROVE_COMMANDS.includes(norm);
}

/**
 * SAF: Faz 6 onayı geldi — boş ekran yüzünden bir kez teyit istenmeli mi?
 *
 * Boş bir ekran "gördüm ve beğendim" anlamına gelemez; çıplak onay bir kez geri çevrilir. Ama bu bir
 * gate DEĞİL: kullanıcı ısrar ederse (bayrak temizlendiği için) ikinci onay geçer — irade ezilmez.
 * CANLI KANIT (cüzdan koşusu, 2026-09-16): giriş dosyası hiç yazılmadığı için ekran bomboştu, görsel
 * tarama bunu tespit edip rapora yazdı, ama hiçbir karar okumadı ve inceleme onaylandı (sahte yeşil).
 */
export type BlankScreenGate = { kind: "confirm-needed" } | { kind: "accept" };

export function blankScreenGate(state: { ui_review_blank?: boolean }): BlankScreenGate {
  return state.ui_review_blank ? { kind: "confirm-needed" } : { kind: "accept" };
}

/**
 * SAF: Faz 6 onayı geldi — çalışma zamanı hatası yüzünden bir kez teyit istenmeli mi?
 *
 * `blankScreenGate`'in ikizi ve aynı sözleşme: GATE DEĞİL, bilinçli onay. Bayrak teyit istenirken
 * temizlendiği için ikinci onay geçer — kullanıcının fazına bloklayıcı kapı konmaz (KATI #9).
 * Uygulama açılırken hata fırlatıyorsa "gördüm ve beğendim" demek zor; bunu bir kez sormak,
 * kullanıcının kırık bir uygulamayı farkında olmadan onaylamasını engeller.
 */
export type RuntimeErrorGate = { kind: "confirm-needed"; count: number } | { kind: "accept" };

export function runtimeErrorGate(state: { ui_review_runtime_errors?: number }): RuntimeErrorGate {
  const n = state.ui_review_runtime_errors ?? 0;
  return n > 0 ? { kind: "confirm-needed", count: n } : { kind: "accept" };
}

// ───────── Prompt 167: arayüz onayından SONRA arayüz değişti mi ─────────
// Kanıt (koşu 148 ve 6 istek daha): Faz 5 kapsam dışı bırakılınca Faz 6 var olan arayüzü gösterip onay alıyor, arayüz sonra
// Faz 8'de değişiyordu (`HomePage.jsx` onaydan 3 dk sonra) → değişen arayüz hiç incelenmiyordu (kural 9'un amacı).

/**
 * Bileşen, işaretleme ve sunucu tarafı şablon dosyaları (arayüzü doğrudan oluşturur). Stack'e özel yol yok; uzantı kümesi
 * (inceleme bulgusu: sunucu şablonları da — EJS, Pug, Handlebars, ERB, Jinja, Nunjucks, Liquid, Mustache, Razor, Twig, Blade).
 */
const UI_COMPONENT_EXTS = [
  ".jsx", ".tsx", ".vue", ".svelte", ".astro",
  ".ejs", ".pug", ".jade", ".hbs", ".handlebars", ".mustache", ".erb", ".j2", ".jinja", ".jinja2", ".njk",
  ".liquid", ".cshtml", ".razor", ".twig", ".blade.php",
];

/**
 * SAF: onaydan sonra değişen dosyaları sınıfla. Testler ve kaynak olmayan dizinler (166) sayılmaz. Arayüz: dosya bir sayfa
 * birimine bağlanıyorsa (`resolveUnits`, içe aktarma grafiğiyle paylaşılan dosyalar dahil) ya da biçim/işaretleme/bileşen
 * dosyasıysa (`isCosmeticFile` — belge ve düz metin hariç — ve bileşen uzantıları). Çözücü kullanılamadıysa (`units` null)
 * arayüz sayılmayan kaynak dosyası "sınıflandırılamadı" olur (kuşkuda yeniden aç).
 */
export function classifyUiImpact(
  files: readonly string[],
  units: readonly ResolvedUnit[] | null,
): { ui: string[]; other: string[]; unclassified: string[] } {
  const pageFiles = new Set((units ?? []).filter((u) => u.type === "page").flatMap((u) => u.files));
  const out = { ui: [] as string[], other: [] as string[], unclassified: [] as string[] };
  for (const f of files) {
    if (isTestPath(f) || isExcludedScopePath(f)) continue;
    const lower = f.toLowerCase();
    const markup = (isCosmeticFile(f) && !/\.(md|markdown|txt)$/.test(lower)) || UI_COMPONENT_EXTS.some((e) => lower.endsWith(e));
    if (pageFiles.has(f) || markup) out.ui.push(f);
    else if (units === null && hasSourceExt(f)) out.unclassified.push(f);
    else out.other.push(f);
  }
  return out;
}

export type UiReReview = "reopen" | "measure" | "none";

/**
 * SAF (prompt 167): Faz 9 bitip Faz 10 başlamadan önceki denetim noktasının kararı.
 * - Arayüzsüz proje, yabancı projede bütünleştirme kipi, bu istekte onay kaydı yok, hata düzeltme akışı → "none" (bugünkü gibi).
 * - Faz 5 KOŞTU ve onaydan sonra arayüz dosyası değişti → "measure" (yalnız kayıt; yeniden açma yok).
 * - Faz 5 kapsam dışı ve onaydan sonra arayüz değişti, sınıflandırılamayan kaynak değişti ya da değişenler ölçülemedi →
 *   "reopen" (istek başına bir kez). "Hiçbir şey sorma" kipinde de "reopen" — Faz 6 orada bugünkü gibi otomatik geçer.
 */
export function uiReReviewDecision(i: {
  skipUi: boolean;
  foreign: boolean;
  reviewed: boolean;
  fixFlow: boolean;
  phase5OutOfScope: boolean;
  alreadyReopened: boolean;
  impact: { ui: number; unclassified: number } | "unknown";
}): UiReReview {
  if (i.skipUi || i.foreign || !i.reviewed || i.fixFlow) return "none";
  if (!i.phase5OutOfScope) return i.impact !== "unknown" && i.impact.ui > 0 ? "measure" : "none";
  const touched = i.impact === "unknown" || i.impact.ui > 0 || i.impact.unclassified > 0;
  if (!touched || i.alreadyReopened) return "none";
  return "reopen";
}
