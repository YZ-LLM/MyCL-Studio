// living-docs — yaşayan proje dökümantasyonu (.mycl/features.md) + UI kullanma
// kılavuzu (.mycl/user-guide.md). MyCL projeye dokundukça (pipeline sonu) +
// mevcut projeyi ilk açışta (bootstrap) günceller. Orkestratör + Faz 1/2 ajanları
// bunları okuyup grounded soru sorar — gereksiz "X özelliği var mı?" sorusunu sormaz.
//
// Backend: ORKESTRATÖR rolü (v15.13 — ana ajana/codegen'e GİTMEZ), abonelik/CLI modunda
// runClaudeCli (Read/Grep/Glob açık → ajan kodu inceler; Bash KALDIRILDI — güvenlik). Ajan tek bir {"kind":"docs",...}
// JSON bloğu döner; YAZIMI MyCL yapar (forced-tool yok; ajan .mycl dışına yazamaz). Approval YOK.
// Fail → görünür uyarı + audit, ana akışı BLOKLAMAZ (yan-yarar, sessiz değil).

import { selectEffortForTask, resolveKnownModel } from "./model-catalog.js";
import { promises as fs } from "node:fs";
import { join, dirname } from "node:path";
import { type AdrDecision, DECISIONS_DIR_REL, parseAdrDecisions, writeAdrs } from "./adr.js";
import { appendAudit } from "./audit.js";
import { requestChangedFiles } from "./fix/scope.js";
import { adversarialTimingDetail } from "./adversarial-test.js";
import { extractKindBlock } from "./cli-json.js";
import { runClaudeCli } from "./cli-run.js";
import { runReadOnlySdkLoop } from "./sdk-read-loop.js";
import { READ_ONLY_DISALLOWED_TOOLS } from "./tool-policy.js";
import { backendForRole, claudeKeyForRole, effortBaseForModel, type MyclConfig } from "./config.js";
import { emitChatMessage, emitClaudeStream, emitTechDoc, emitPhaseRunning, emitPhaseIdle, type ClaudeUsage } from "./ipc.js";
import { log } from "./logger.js";
import { templatePath } from "./phase-registry.js";
import { resolvePublicDir } from "./public-dir.js";
import { appSourceMentions } from "./guide-shots.js";
import {
  DOCS_SCHEMA_VERSION,
  decideDocsStale,
  buildSourceDigest,
  shortHash,
  type DocsStamp,
  type FreshnessInput,
  type StaleReason,
} from "./docs-freshness.js";
import { enumerateSourceUnits } from "./edd/enumerate.js";
import { safeSourceHash } from "./edd/source-hash.js";
import { isGitRepo, getHeadSha, isWorkingTreeClean } from "./git.js";
import { substitute } from "./template-engine.js";
import type { State } from "./types.js";

const FEATURES_REL = join(".mycl", "features.md");
const USER_GUIDE_REL = join(".mycl", "user-guide.md");
// YZLLM 2026-06-20: kullanım kılavuzu çift dilli — TR + EN. EN sürümü ayrı dosyada.
const USER_GUIDE_EN_REL = join(".mycl", "user-guide.en.md");
// YZLLM 2026-06-14: TR teknik döküman + app-içi kılavuz veri-temeli (help-pages.json). İlk-açılışta + her iterasyonda üretilir.
const TECH_DOC_REL = join(".mycl", "tech-doc.md");
const HELP_PAGES_REL = join(".mycl", "help-pages.json");
// 2026-08-03 (YZLLM kararı): kılavuz PROJENİN İÇİNE de yazılır — depoyla birlikte gider, kullanıcı
// deposunda görür, ve uygulama içi "?" penceresi yayına alınmış projede de çalışır. `.mycl` kopyaları
// çalışma kaydı olarak KORUNUR (orkestratör grounding'i ve Full Test onları okur).
const PROJECT_GUIDE_TR_REL = join("docs", "kullanim-kilavuzu.md");
const PROJECT_GUIDE_EN_REL = join("docs", "user-guide.md");
/** Uygulama içi "?" penceresinin veri temeli — statik klasöre yazılır → çalışma anında `fetch` ile okunur. */
const PROJECT_HELP_PAGES_SUBPATH = join("docs", "help-pages.json");
const DOCS_STAMP_REL = join(".mycl", "docs-stamp.json");
const SENTINEL_EMPTY = "(none yet)";

/** Tek kullanım-kılavuzu sayfası: bir app-route'una eşlenen görev metni + güncelleme tarihi.
 *  Çift-yönlü link + "?" popup'ın veri temeli; Faz 5 codegen + ekran-görüntüsü boru hattı bunu okur.
 *  YZLLM 2026-06-20: ÇİFT DİLLİ — "?" popup'ında TR/EN sekmeleri bu alanları gösterir. */
export interface HelpPage {
  /** Anlatılan app-sayfasının route'u (ör. "/kullanicilar"). "?" popup + çift-yönlü link bunu kullanır. */
  route: string;
  /** Görev başlığı — Türkçe (ör. "Kullanıcı ekleme"). */
  title_tr: string;
  /** Görev başlığı — İngilizce (ör. "Add user"). */
  title_en: string;
  /** Türkçe anlatım (markdown) — "?" popup TR sekmesi. */
  body_tr: string;
  /** İngilizce anlatım (markdown) — "?" popup EN sekmesi. */
  body_en: string;
  /** MyCL'in damgaladığı son-güncelleme tarihi (YYYY-AA-GG) — yalnız içerik değişince yenilenir. */
  updated_at: string;
}

/** Deterministik tarih damgası (YYYY-AA-GG) — LLM'e ÜRETTİRİLMEZ (halüsinasyon riski). */
function stampDate(): string {
  return new Date().toISOString().slice(0, 10);
}

/** SAF: features.md'den app-route yollarını çıkar (help_pages çapraz-kontrolü için — yanlış "?" hedefini eler). */
export function extractRoutesFromFeatures(featuresMd: string): string[] {
  const routes = new Set<string>();
  for (const m of featuresMd.matchAll(/(?:^|\s|`|\(|\[)(\/[a-z0-9][a-z0-9/_-]*)/gim)) {
    routes.add(m[1].replace(/\/+$/, "") || "/");
  }
  return [...routes];
}

async function readDocSafe(projectRoot: string, rel: string): Promise<string> {
  try {
    const c = await fs.readFile(join(projectRoot, rel), "utf-8");
    return c.trim() || SENTINEL_EMPTY;
  } catch (e) {
    // errno-AYRIMI (sessiz-fallback denetimi): ENOENT = doküman gerçekten yok (SENTINEL_EMPTY meşru). Diğer hata
    // (EACCES/EIO/bozulma) = var ama okunamadı → "boş" sanıp üstüne ince doküman yazmak içerik-kaybı. Görünür.
    if ((e as { code?: string }).code !== "ENOENT") {
      log.error("living-docs", "doküman okunamadı (var ama erişilemez) — SENTINEL_EMPTY döndü, üstüne yazma riski", { rel, code: (e as { code?: string }).code });
    }
    return SENTINEL_EMPTY;
  }
}

/** Pure: living-docs prompt'unu kur (test edilebilir). */
export function buildLivingDocsPrompt(opts: {
  tmpl: string;
  intentSummary: string;
  existingFeatures: string;
  existingUserGuide: string;
  existingDecisions: string;
  includeUserGuide: boolean;
  /** Prompt 291: onaylı şartnamelerin değiştirdiği değerler (`approvedSpecChanges`, "eski → yeni"). */
  approvedChanges?: readonly string[];
}): string {
  // YZLLM 2026-06-20: kullanım kılavuzu ÇİFT DİLLİ — TR + EN ikisi de üretilir.
  const guideInstruction = opts.includeUserGuide
    ? "Produce the end-user manual for the UI in BOTH languages: `user_guide_tr_md` **in Turkish** and `user_guide_en_md` **in English** (same tasks, mirrored). One `## <Nasıl: görev>` (TR) / `## <How to: task>` (EN) heading per common task, with numbered steps a non-technical user can follow."
    : 'This project has NO end-user UI — set both `user_guide_tr_md` and `user_guide_en_md` to an empty string "".';
  // YZLLM 2026-06-14: app-içi kılavuzun veri temeli — her user-guide görevini bir app-route'una eşle ("?" popup içeriği).
  // YZLLM 2026-06-20: ÇİFT DİLLİ — "?" popup'ında TR/EN sekmeleri için her görev iki dilde.
  const helpPagesInstruction = opts.includeUserGuide
    ? 'Also produce **help_pages** — a JSON array. For EACH user-guide task emit one object {route, title_tr, title_en, body_tr, body_en}: `route` = the in-app route/path where that task happens (e.g. "/kullanicilar"); `title_tr`/`title_en` = the task name in Turkish/English; `body_tr`/`body_en` = the step-by-step help for that page in Turkish/English (these become the TR/EN tabs of the in-app "?" help popup). Routes MUST be REAL app routes (do NOT invent — they are cross-checked against features).'
    : "No UI → set `help_pages` to [].";
  // ADR (mimari karar kayıtları): yalnız GERÇEK mimari kararları yakala — uydurma/jenerik
  // ("X seçildi çünkü iyi") YASAK (mahkeme: içeriksiz ADR tiyatrodur). Mevcut kararlar verilir
  // ki ajan ÇELİŞMESİN / gereksiz yeniden-karar vermesin.
  // Prompt 218 (deneme 218): değişen karar eskiden "aynı slug + status:superseded + not" ile yeniden yazılıyordu; aynı slug
  // dosyanın üzerine yazdığı için yürürlükteki kural "superseded" görünüyor ya da eski kural (7-15 hane) karar metninde
  // kalıyordu. Artık değişen karar aynı slug ve "accepted" ile ŞİMDİKİ koda göre yeniden yazılır; karar metni yalnız
  // geçerli kuralı söyler, eskisi en çok bağlamda ya da seçeneklerde geçmiş olarak geçer.
  const adrInstruction =
    "Also produce **adr_decisions** — a JSON array of the project's REAL architecture decisions (auth strategy, data store choice, state management, API style, key security trade-offs, framework/library picks with lasting impact). Each: {slug (stable kebab-case id), title, status (accepted|proposed|superseded|deprecated), context (why the decision was needed), options (alternatives considered), decision (what was chosen), consequences (trade-offs)}. ONLY record decisions actually evidenced in the code/spec — do NOT invent or pad. If THIS iteration changed a recorded decision (e.g. a rule, limit or format), re-emit it with the SAME slug and status accepted, rewritten to the CURRENT code: its decision states ONLY the current rule; the replaced rule may appear only as history in context or options (e.g. \"Previously: …\"). Use status superseded only for a decision that is no longer in force at all. If there are no genuine architecture decisions, set adr_decisions to []. Prose in English (agent-facing, like features.md). The EXISTING decisions are provided below — keep them consistent, do NOT contradict silently.";
  const prompt = substitute(opts.tmpl, {
    INTENT_SUMMARY: opts.intentSummary || "(no intent recorded)",
    EXISTING_FEATURES: opts.existingFeatures,
    EXISTING_USER_GUIDE: opts.existingUserGuide,
    EXISTING_DECISIONS: opts.existingDecisions,
    ADR_INSTRUCTION: adrInstruction,
    USER_GUIDE_INSTRUCTION: guideInstruction,
    // Her zaman: o iterasyonun TR teknik dökümanı. Bootstrap/ilk-açılışta DERİN tarama (klasör ağacı, her modül/route/endpoint).
    TECH_DOC_INSTRUCTION:
      "Always produce **tech_doc_md** — a TURKISH technical document for THIS iteration: what was built/changed and WHY (architecture, key design decisions, modules/routes/endpoints/stores). **YZLLM 2026-06-15: her konuyu KISA ve ÖZ anlat** — her başlık altında 1-3 cümle/birkaç madde, gereksiz tekrar/dolgu YOK; okuyan hızlıca kavrasın. Tek `## <konu>` başlığı per topic, altında özet. In bootstrap/first-open mode, deeply walk the folder + subfolders (Glob/Grep/Read) so NO module/route/endpoint/store is missed — but still describe each CONCISELY (kapsam tam, anlatım kısa). No invention. File paths and code identifiers stay verbatim (English); prose in Turkish.",
    HELP_PAGES_INSTRUCTION: helpPagesInstruction,
  });
  return prompt + approvedChangesSection(opts.approvedChanges ?? []); // değişken metin yer tutucu çözümünden sonra
}

/**
 * SAF (prompt 291, deneme 314): onaylı şartnamelerin değiştirdiği değerler belge ajanına. Deneme 314'te özellik kataloğu ve teknik
 * belge (`.mycl/features.md`, `.mycl/tech-doc.md`) değeri 10 günde bırakmıştı (7 günlük işin belge adımı kesildi); ajan
 * değişmeyen bölümlere "güven" dediği için eski değer her işte yeniden yazıldı. Liste boşsa metin eklenmez (bugünkü istem).
 */
export function approvedChangesSection(changes: readonly string[]): string {
  if (changes.length === 0) return "";
  return `

## Values changed by approved specs (newest first) — these OVERRIDE the existing documents
${changes.map((c) => `- ${c}`).join("\n")}
Any document text (features.md, tech doc, user guides, help pages) that still states an OLD value above is stale, even in a
section this request did not touch: Grep the documents for it and rewrite that text to the NEW value (check the code if unsure).`;
}

/** Pure: ajan help_pages'ini doğrula + features'ta OLMAYAN route'a eşlenenleri ELE (yanlış "?" hedefini önle).
 *  features.md'de hiç route yoksa (greenfield ilk üretim) çapraz-kontrol ATLANIR. updated_at burada YOK —
 *  tarih updateLivingDocs'ta, yalnız içerik değişen sayfaya atanır. */
export function parseHelpPages(
  raw: unknown,
  knownRoutes: string[],
): Array<Omit<HelpPage, "updated_at">> {
  return parseHelpPagesDetailed(raw, knownRoutes).pages;
}

/**
 * parseHelpPages + DÜRÜSTLÜK bilgisi (2026-08-03): eski/bozuk şema geldiğinde İngilizce alanlar Türkçe
 * içerikle dolduruluyor (dayanıklılık). Bu sessiz kalırsa kullanıcı "İngilizce kılavuz" sanır ama içerik
 * Türkçedir — kullanıcının şartı "TÜRKÇE VE İNGİLİZCE 2 TANE" olduğu için bu sessiz bir söz ihlali.
 * Artık hangi sayfalarda düşüldüğü DÖNÜLÜR; çağıran görünür uyarı basar.
 */
export function parseHelpPagesDetailed(
  raw: unknown,
  knownRoutes: string[],
): { pages: Array<Omit<HelpPage, "updated_at">>; enFellBack: string[]; dropped: string[] } {
  if (!Array.isArray(raw)) return { pages: [], enFellBack: [], dropped: [] };
  const known = new Set(knownRoutes);
  const out: Array<Omit<HelpPage, "updated_at">> = [];
  const enFellBack: string[] = [];
  const dropped: string[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    if (typeof o.route !== "string" || o.route.trim() === "") continue;
    const str = (v: unknown): string => (typeof v === "string" ? v : "");
    // Çift dilli alanlar; eski şema (task_title/body_md) gelirse her iki dile düşür (dayanıklılık).
    const title_tr = str(o.title_tr) || str(o.task_title);
    const title_en = str(o.title_en) || title_tr;
    const body_tr = str(o.body_tr) || str(o.body_md);
    const body_en = str(o.body_en) || body_tr;
    if (!title_tr || !body_tr) continue; // en az TR içerik şart
    const route = o.route.replace(/\/+$/, "") || "/";
    // Prompt 289: kök sayfa ("/") arayüzlü her uygulamada vardır; özellik listesi onu yazmasa da atılmaz. Atılan rota görünür.
    if (known.size > 0 && route !== "/" && !known.has(route)) {
      dropped.push(route);
      continue;
    }
    // İngilizce alan ÜRETİLMEDİ ve Türkçeye düşüldü mü?
    if ((!str(o.title_en) && title_tr) || (!str(o.body_en) && body_tr)) enFellBack.push(route);
    out.push({ route, title_tr, title_en, body_tr, body_en });
  }
  return { pages: out, enFellBack, dropped };
}

/** Pure: ajan çıktısından docs bloğunu parse + doğrula (features_md zorunlu; tech_doc_md/help_pages opsiyonel — fail-soft). */
export function parseLivingDocsBlock(text: string): {
  features_md: string;
  user_guide_tr_md: string;
  user_guide_en_md: string;
  tech_doc_md: string;
  help_pages: Array<Omit<HelpPage, "updated_at">>;
  /** 2026-08-03: İngilizce metni üretilmeyip Türkçeye düşülen route'lar (görünür uyarı için). */
  help_en_fell_back: string[];
  /** Prompt 289: özellik listesinde bulunmadığı için atılan yardım sayfası rotaları (görünür uyarı için). */
  help_dropped: string[];
  adr_decisions: AdrDecision[];
} | null {
  const block = extractKindBlock(text, ["docs"]);
  if (!block) return null;
  const b = block as Record<string, unknown>;
  const f = b.features_md;
  if (typeof f !== "string" || f.trim() === "") return null; // features_md ZORUNLU (geriye uyumlu)
  const features_md = f;
  const str = (v: unknown): string => (typeof v === "string" ? v : "");
  // Çift dilli kılavuz; eski tek-alan (user_guide_md) gelirse TR'ye düşür (dayanıklılık).
  const user_guide_tr_md = str(b.user_guide_tr_md) || str(b.user_guide_md);
  const helpDetailed = parseHelpPagesDetailed(b.help_pages, extractRoutesFromFeatures(features_md));
  return {
    features_md,
    user_guide_tr_md,
    user_guide_en_md: str(b.user_guide_en_md),
    tech_doc_md: str(b.tech_doc_md),
    help_pages: helpDetailed.pages,
    help_en_fell_back: helpDetailed.enFellBack,
    help_dropped: helpDetailed.dropped,
    adr_decisions: parseAdrDecisions(b.adr_decisions),
  };
}

/** Mevcut `.mycl/decisions/*.md` içeriğini tek digest'e topla — living-docs ajanına "çelişme" girdisi.
 *  Dizin yoksa SENTINEL_EMPTY. Token sınırı: dosya başına ilk ~700 char. */
async function readDecisionsDigest(projectRoot: string): Promise<string> {
  const dir = join(projectRoot, DECISIONS_DIR_REL);
  let names: string[];
  try {
    names = (await fs.readdir(dir)).filter((n) => n.endsWith(".md") && n.startsWith("ADR-")).sort();
  } catch (e) {
    if ((e as { code?: string }).code !== "ENOENT") {
      log.warn("living-docs", "kararlar dizini okunamadı (var ama erişilemez)", { code: (e as { code?: string }).code });
    }
    return SENTINEL_EMPTY;
  }
  if (names.length === 0) return SENTINEL_EMPTY;
  const parts: string[] = [];
  for (const n of names) {
    try {
      parts.push((await fs.readFile(join(dir, n), "utf-8")).trim().slice(0, 700));
    } catch {
      /* tek dosya okunamadı → atla */
    }
  }
  return parts.length ? parts.join("\n\n---\n\n") : SENTINEL_EMPTY;
}

function withTrailingNewline(s: string): string {
  return s.endsWith("\n") ? s : `${s}\n`;
}

async function fileExists(p: string): Promise<boolean> {
  return fs
    .access(p)
    .then(() => true)
    .catch(() => false);
}


/**
 * I/O (prompt 291, deneme 314): kılavuz metninin canlı kaynağı. Uygulamanın gösterdiği ve testlerin okuduğu proje kopyası
 * (`docs/kullanim-kilavuzu.md`, `docs/user-guide.md`, `<statik>/docs/help-pages.json`) varsa o okunur; `.mycl` kopyası yalnız
 * proje kopyası yoksa. Eskiden fark kipi `.mycl` kopyasını temel alıyordu: Faz 8'in düzelttiği proje metni ("7 gün") akış
 * sonunda eski kopyadan ("10 gün") yeniden yazılıyordu. `.mycl` kopyaları yine aynı içerikle yazılır (öteki okuyucular için).
 */
export async function liveDocSources(state: State): Promise<{ guideTr: string; guideEn: string; help: string }> {
  const pick = async (project: string | null, mycl: string): Promise<string> =>
    project !== null && (await fileExists(join(state.project_root, project))) ? project : mycl;
  let projectHelp: string | null = null;
  try {
    // İnceleme bulgusu: proje kopyası yalnız yazıcısı onu hâlâ yazıyorsa temel (`writeProjectHelpPages` ile aynı koşul); donmuş kopya temel olmaz.
    if (await appSourceMentions(state.project_root, "help-pages.json")) projectHelp = join((await resolvePublicDir(state)).rel, PROJECT_HELP_PAGES_SUBPATH);
  } catch {
    projectHelp = null; // statik klasör çözülemedi → MyCL kopyası
  }
  return {
    guideTr: await pick(PROJECT_GUIDE_TR_REL, USER_GUIDE_REL),
    guideEn: await pick(PROJECT_GUIDE_EN_REL, USER_GUIDE_EN_REL),
    help: await pick(projectHelp, HELP_PAGES_REL),
  };
}
/** Mevcut help-pages.json'u oku (yoksa boş) — tarih karşılaştırması için. */
async function readExistingHelpPages(projectRoot: string, rel: string = HELP_PAGES_REL): Promise<HelpPage[]> {
  try {
    const arr = JSON.parse(await fs.readFile(join(projectRoot, rel), "utf-8"));
    return Array.isArray(arr) ? arr.filter((p) => p && typeof p.route === "string" && typeof p.updated_at === "string") : [];
  } catch (e) {
    // errno-AYRIMI: ENOENT = help-pages.json yok (meşru boş). Parse-hatası/EACCES = bozuk/erişilemez → görünür
    // (tarih-karşılaştırması güvenilmez → kılavuz gereksiz yeniden-çekilebilir/bayat kalabilir).
    if ((e as { code?: string }).code !== "ENOENT") {
      log.warn("living-docs", "help-pages.json okunamadı/parse edilemedi (bozuk?) — tarih karşılaştırması güvenilmez", { error: String(e) });
    }
    return [];
  }
}

/** SAF: yeni sayfalara tarih ata — içerik (body_md+task_title) DEĞİŞMEMİŞSE eski tarihi koru, değişmişse bugün.
 *  Böylece yalnız DEĞİŞEN sayfanın tarihi yenilenir (bayat değil, ama gereksiz tarih-kayması da yok). */
export function assignHelpPageDates(
  fresh: Array<Omit<HelpPage, "updated_at">>,
  existing: HelpPage[],
  today: string,
): HelpPage[] {
  const prev = new Map(existing.map((p) => [p.route, p]));
  return fresh.map((p) => {
    const old = prev.get(p.route);
    const unchanged =
      old &&
      old.body_tr === p.body_tr &&
      old.body_en === p.body_en &&
      old.title_tr === p.title_tr &&
      old.title_en === p.title_en;
    return { ...p, updated_at: unchanged ? old.updated_at : today };
  });
}

/**
 * Bootstrap — MEVCUT (MyCL-dışı) projeyi ilk açışta dökümante et. İdempotent:
 * `.mycl/features.md` zaten varsa no-op. Yalnız kod içeren projelerde çalışır
 * (boş greenfield'de pipeline-sonu hook üretir). Arka planda (await edilmeden)
 * çağrılmalı — open'ı bloklamasın. Non-blocking.
 */
export async function bootstrapLivingDocs(
  state: State,
  config: MyclConfig,
  opts?: { onboarding?: boolean },
): Promise<{
  ok: boolean;
  reason: "written" | "exists" | "empty" | "provider-skip" | "failed" | "no-access";
}> {
  try {
    // YZLLM 2026-06-14 (çıktı-başına kapı, onaylı): features.md VE tech-doc.md ikisi de varsa no-op. features.md
    // varken tech-doc.md yoksa (bu özellikten önce açılmış proje) eksik-üretimi TAMAMLA — onboarding tazelenir.
    const root = state.project_root;
    if ((await fileExists(join(root, FEATURES_REL))) && (await fileExists(join(root, TECH_DOC_REL)))) {
      // Mevcut features.md APOLOGY ise (önceki no-access koşusu: "kod tabanına erişilemiyor…") "exists" SAYMA
      // → yeniden üret (cave5: eski apology → bu sefer (A)-fix ile gerçek docs). isNoAccessDoc apology'yi yakalar.
      const existing = await readDocSafe(root, FEATURES_REL).catch(() => "");
      if (!isNoAccessDoc({ features_md: existing })) return { ok: true, reason: "exists" };
      log.info("living-docs", "mevcut features.md apology → yeniden üretiliyor");
    }
    const { isExistingProject } = await import("./phase-1-codebase-probe.js");
    if (!(await isExistingProject(state.project_root))) return { ok: false, reason: "empty" }; // boş proje → pipeline üretir
    // v15.13: docs'u ORKESTRATÖR rolü yazar (ana ajan değil — kullanıcı kuralı).
    // 2026-08-03: API modu artık ATLANMIYOR — updateLivingDocs iki arka ucu da destekliyor (salt-okunur
    // SDK araç döngüsü). Yalnız anahtar yoksa üretilemez; o durumu updateLivingDocs görünür şekilde söyler.
    emitChatMessage(
      "system",
      "📚 İlk açılış: mevcut koddan proje dökümantasyonu + kullanma kılavuzu üretiliyor…",
    );
    // Onboarding (entegrasyon) bağlamında döküman ÇEKİRDEK iş → 3× tekrar dene + fail "önemli" tonunda.
    const r = await updateLivingDocs(state, config, {
      attempts: opts?.onboarding ? 3 : 1,
      onboarding: opts?.onboarding,
    });
    // r: "written" | "failed" | "no-access" → reason'a doğrudan taşı (no-access ayrı ele alınır).
    return { ok: r === "written", reason: r };
  } catch (err) {
    log.warn("living-docs", "bootstrap failed (non-fatal)", err);
    return { ok: false, reason: "failed" };
  }
}

/**
 * Ajanın "kod tabanını okuyamadım" sinyali/özrü mü? İKİ katman:
 *  - BİRİNCİL: MYCL_NO_ACCESS belirteci (prompt-yönlendirmeli, kesin).
 *  - GÜÇLÜ apology-imzaları (tek eşleşme yeter): SADECE "döküman üretemedim" özründe geçer, gerçek feature-doc'ta
 *    ASLA — ör. "no features could be documented", "nothing was inventable". (cave5 canlı: İngilizce apology bunu
 *    içeriyordu ama eski konservatif eşik KAÇIRIYORDU → yanlış-negatif, mahkemenin uyardığı. Düzeltildi.)
 *  - ZAYIF açık-başarısızlık ibareleri (≥2 ayrı): tek tesadüfi "erişilemedi" (ör. "dosya-erişilemedi hatalarını
 *    yönetir") tetiklemesin (mahkeme false-pozitif). Olumlu formlar (erişilebilir/erişildi) eşleşmez.
 */
export function isNoAccessDoc(parsed: { features_md?: string; tech_doc_md?: string }): boolean {
  const f = (parsed.features_md ?? "").trim();
  if (/^MYCL_NO_ACCESS/i.test(f)) return true;
  const blob = `${parsed.features_md ?? ""}\n${parsed.tech_doc_md ?? ""}`.toLowerCase();
  const strong = [
    "no features could be documented", "no functionality could be documented", "could not be documented",
    "nothing was inventable", "without real code", "hiçbir özellik belgelenem", "hiçbir özellik bulunam",
  ];
  if (strong.some((m) => blob.includes(m))) return true;
  const weak = [
    // TR — olumsuz form (olumlu "erişilebilir/erişildi" eşleşmez):
    "erişilemiyor", "erişilemedi", "erişemedim", "ulaşamadım", "okuyamadım", "inceleyemedim", "göremedim",
    "okuma izni reddedil", "izni reddedil", "erişim engellendi", "erişim reddedil",
    "kod tabanına erişilem", "koda erişilem",
    // EN — açık başarısızlık (cave5: "is inaccessible", "reads denied", "denied by permission"):
    "is inaccessible", "reads denied", "denied by permission", "permission denied", "access denied",
    "cannot access", "couldn't access", "could not access", "unable to read", "could not read",
  ];
  const hits = weak.filter((m) => blob.includes(m)).length;
  return hits >= 2;
}

/**
 * Yaşayan dökümantasyonu güncelle. Non-blocking — her fail görünür uyarı + audit, ASLA throw etmez.
 * Döner: "written"=yazıldı, "failed"=üretilemedi, "no-access"=ajan kodu OKUYAMADI (özrü yazma; escalate).
 * opts.attempts → LLM geçersiz blok döndürürse tekrar dene (aralıklı; onboarding 3×). opts.onboarding →
 * entegrasyon bağlamı: fail mesajı "ana akış etkilenmez" DEMEZ (YZLLM: "entegrasyon sırasında her şey önemli").
 */
/**
 * Prompt 281 (deneme 300): uygulama içi kılavuz verisinin proje kopyası yalnız uygulama kaynağı onu hâlâ okuyorsa yazılır. İstek
 * kılavuzu kaldırınca (plan `public/docs/help-pages.json`i sildi) MyCL dosyayı yeniden yazıyordu. Yazılmazsa görünür not.
 */
async function writeProjectHelpPages(state: State, publicRel: string, helpJson: string): Promise<void> {
  if (await appSourceMentions(state.project_root, "help-pages.json"))
    await writeProjectDoc(state, join(publicRel, PROJECT_HELP_PAGES_SUBPATH), helpJson);
  else emitChatMessage("system", "ℹ️ Uygulama içi kılavuz verisi projeye yazılmadı — uygulama kaynağında onu okuyan dosya yok.");
}

/**
 * Kılavuz dosyasını hedef projenin İÇİNE yaz (depoyla gitsin). Görünür fail-soft: yazılamazsa uyarı
 * (kılavuzun `.mycl` kopyası zaten yazıldığı için akış durmaz, ama sessiz kalmaz).
 * `.gitignore` bu yolu dışlıyorsa BİR KEZ görünür not — MyCL `.gitignore`'a ASLA dokunmaz.
 */
async function writeProjectDoc(state: State, relPath: string, content: string): Promise<void> {
  const abs = join(state.project_root, relPath);
  try {
    await fs.mkdir(dirname(abs), { recursive: true });
    await fs.writeFile(abs, content, "utf-8");
  } catch (e) {
    emitChatMessage(
      "system",
      `⚠️ Kullanım kılavuzu projeye yazılamadı (${relPath}): ${String(e).slice(0, 120)}. ` +
        `Kopyası .mycl klasöründe duruyor.`,
    );
  }
}

/**
 * SAF (prompt 249): `living-docs-update` ayrıntısı: `ms=<süre> tools=<ad>:<sayı>,…[ out_tokens=<n>]` (araç adı sırasıyla). Deneme 272'de
 * adımın 106 sn'sinin ~86'sı tek çağrının tam belge üretimiydi (19,7 bin çıktı jetonu); çıktı jetonu bunu kayıtta görünür yapar.
 */
export function livingDocsTimingDetail(ms: number, toolCounts: Record<string, number>, outTokens: number): string {
  return `${adversarialTimingDetail({ ms, toolCounts }).trim()}${outTokens > 0 ? ` out_tokens=${outTokens}` : ""}`;
}

// ───────────────── Prompt 250: fark üzerinden güncelleme (yalnız etkilenen bölümler) ─────────────────
// Deneme 272: istek küçük bir arama kutusuydu, ajan bütün belgeleri baştan yazdı (19,7 bin çıktı jetonu, ~86 sn). Önceki döküman
// varken ajan yalnız etkilenen `## ` bölümlerini döndürür; MyCL onları yerine yazar, öteki bölümler bayt bayt kalır. Birleşim
// sonucu tam belgelerle aynı biçimdedir (`LivingDocsParsed`), yazma yolu değişmez.

/** Ajan çıktısının (tam ya da birleşmiş) biçimi — yazma yolu bunu okur. */
export type LivingDocsParsed = NonNullable<ReturnType<typeof parseLivingDocsBlock>>;

/** Tek bölüm değişikliği: `heading` var olan `## ` satırıyla birebir; yeni bölümde `new`, silinen bölümde `remove`. */
export interface DocSectionEdit {
  heading: string;
  body?: string;
  new?: boolean;
  remove?: boolean;
}

/** SAF: markdown'ı `## ` bölümlerine ayırır (kod çiti içindeki satırlar başlık sayılmaz); her bölümün metni bayt bayt korunur. */
export function splitDocSections(md: string): { preamble: string; sections: Array<{ heading: string; text: string }> } {
  const lines = md.split(/(?<=\n)/);
  let preamble = "";
  const sections: Array<{ heading: string; text: string }> = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    if (!inFence && /^## \S/.test(line)) {
      sections.push({ heading: line.trim(), text: line });
      continue;
    }
    if (sections.length === 0) preamble += line;
    else sections[sections.length - 1].text += line;
  }
  return { preamble, sections };
}

/** SAF: belge bölümlere güvenle ayrılabiliyor mu (en az bir bölüm, başlıklar tekil)? Değilse neden. */
export function docSectionProblem(md: string, label: string): string | null {
  const { sections } = splitDocSections(md);
  if (sections.length === 0) return `${label} bölümlere ayrılamadı (## başlığı yok)`;
  const seen = new Set<string>();
  for (const s of sections) {
    if (seen.has(s.heading)) return `${label} içinde aynı başlık iki kez var (${s.heading.slice(0, 60)})`;
    seen.add(s.heading);
  }
  return null;
}

/**
 * SAF: bölüm değişikliklerini var olan belgeye uygular. Değişmeyen bölümler ve giriş metni bayt bayt aynı kalır. Var olmayan bir
 * başlık `new` işaretsizse (ya da silinmek isteniyorsa) hata: ajanın uydurduğu ya da yanlış yazdığı başlık sessizce eklenmez.
 */
export function mergeDocSections(
  existing: string,
  edits: DocSectionEdit[],
): { ok: true; text: string; changed: number } | { ok: false; error: string } {
  if (edits.length === 0) return { ok: true, text: existing, changed: 0 };
  const { preamble, sections } = splitDocSections(existing);
  const out = sections.map((s) => ({ ...s }));
  for (const e of edits) {
    const heading = e.heading.trim();
    if (!/^## \S/.test(heading)) return { ok: false, error: `başlık "## " ile başlamıyor (${heading.slice(0, 60)})` };
    const i = out.findIndex((s) => s.heading === heading);
    if (i < 0) {
      if (e.remove || !e.new) return { ok: false, error: `bilinmeyen bölüm (${heading.slice(0, 60)})` };
      const prev = out[out.length - 1];
      if (prev && !prev.text.endsWith("\n\n")) prev.text = prev.text.endsWith("\n") ? `${prev.text}\n` : `${prev.text}\n\n`;
      out.push({ heading, text: `${heading}\n\n${(e.body ?? "").trim()}\n\n` });
      continue;
    }
    if (e.remove) {
      out.splice(i, 1);
      continue;
    }
    out[i] = { heading, text: `${heading}\n\n${(e.body ?? "").trim()}\n\n` };
  }
  const text = `${preamble}${out.map((s) => s.text).join("")}`.replace(/\s+$/, "") + "\n";
  return { ok: true, text, changed: edits.length };
}

/** Fark güncellemesi için ajanın döndürdüğü blok. */
export interface LivingDocsDelta {
  features: DocSectionEdit[];
  guideTr: DocSectionEdit[];
  guideEn: DocSectionEdit[];
  techDoc: DocSectionEdit[];
  helpPagesRaw: unknown;
  helpRemoved: string[];
  adr: AdrDecision[];
}

function parseEdits(raw: unknown): DocSectionEdit[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return null;
  const out: DocSectionEdit[] = [];
  for (const it of raw) {
    if (!it || typeof it !== "object") return null;
    const o = it as Record<string, unknown>;
    if (typeof o.heading !== "string") return null;
    if (o.remove !== true && typeof o.body !== "string") return null;
    out.push({ heading: o.heading, body: typeof o.body === "string" ? o.body : undefined, new: o.new === true, remove: o.remove === true });
  }
  return out;
}

/** SAF: `{"kind":"docs","mode":"delta",...}` bloğunu ayrıştırır; biçim bozuksa null. */
export function parseLivingDocsDeltaBlock(text: string): LivingDocsDelta | null {
  const block = extractKindBlock(text, ["docs"]);
  if (!block || block.mode !== "delta") return null;
  const features = parseEdits(block.features_md);
  const guideTr = parseEdits(block.user_guide_tr_md);
  const guideEn = parseEdits(block.user_guide_en_md);
  const techDoc = parseEdits(block.tech_doc_md);
  if (!features || !guideTr || !guideEn || !techDoc) return null;
  const removed = Array.isArray(block.help_pages_removed)
    ? block.help_pages_removed.filter((r): r is string => typeof r === "string").map((r) => r.replace(/\/+$/, "") || "/")
    : [];
  return {
    features,
    guideTr,
    guideEn,
    techDoc,
    helpPagesRaw: block.help_pages ?? [],
    helpRemoved: removed,
    adr: parseAdrDecisions(block.adr_decisions),
  };
}

/** Fark güncellemesinin üstüne kurulduğu var olan belgeler (teknik döküman tarih satırı olmadan). */
export interface ExistingLivingDocs {
  features: string;
  guideTr: string;
  guideEn: string;
  techDoc: string;
  helpPages: HelpPage[];
}

/**
 * SAF: farkı var olan belgelere uygular, tam belge biçiminde döner (yazma yolu aynı). İki dilli kılavuzda iki dilin değişiklik
 * sayısı eşit olmalı: biri güncellenip öteki eski kalmasın. Yardım sayfaları rotaya göre birleşir; özellik listesinde artık
 * bulunmayan rotalar bugünkü çapraz kontrolle düşer.
 */
export function applyLivingDocsDelta(
  existing: ExistingLivingDocs,
  delta: LivingDocsDelta,
  includeUserGuide: boolean,
): { ok: true; parsed: LivingDocsParsed; changed: number } | { ok: false; error: string } {
  if (includeUserGuide && delta.guideTr.length !== delta.guideEn.length) {
    return { ok: false, error: `kılavuzun iki dili eşit güncellenmedi (TR ${delta.guideTr.length}, EN ${delta.guideEn.length})` };
  }
  const f = mergeDocSections(existing.features, delta.features);
  if (!f.ok) return { ok: false, error: `features.md: ${f.error}` };
  const t = mergeDocSections(existing.techDoc, delta.techDoc);
  if (!t.ok) return { ok: false, error: `tech-doc.md: ${t.error}` };
  let guideTr = "";
  let guideEn = "";
  let guideChanged = 0;
  if (includeUserGuide) {
    const gt = mergeDocSections(existing.guideTr, delta.guideTr);
    if (!gt.ok) return { ok: false, error: `user-guide.md: ${gt.error}` };
    const ge = mergeDocSections(existing.guideEn, delta.guideEn);
    if (!ge.ok) return { ok: false, error: `user-guide.en.md: ${ge.error}` };
    guideTr = gt.text;
    guideEn = ge.text;
    guideChanged = gt.changed + ge.changed;
  }
  const routes = extractRoutesFromFeatures(f.text);
  const fresh = includeUserGuide ? parseHelpPagesDetailed(delta.helpPagesRaw, routes) : { pages: [], enFellBack: [], dropped: [] };
  const dropped = [...fresh.dropped];
  const known = new Set(existing.helpPages.map((p) => p.route));
  for (const r of delta.helpRemoved) {
    if (!known.has(r)) return { ok: false, error: `bilinmeyen yardım sayfası silinmek istendi (${r})` };
  }
  const removed = new Set(delta.helpRemoved);
  const freshBy = new Map(fresh.pages.map((p) => [p.route, p]));
  const routeSet = new Set(routes);
  const pages: Array<Omit<HelpPage, "updated_at">> = [];
  if (includeUserGuide) {
    for (const p of existing.helpPages) {
      if (removed.has(p.route)) continue;
      const next = freshBy.get(p.route) ?? { route: p.route, title_tr: p.title_tr, title_en: p.title_en, body_tr: p.body_tr, body_en: p.body_en };
      freshBy.delete(p.route);
      if (routeSet.size > 0 && next.route !== "/" && !routeSet.has(next.route)) {
        dropped.push(next.route);
        continue;
      }
      pages.push(next);
    }
    pages.push(...freshBy.values());
  }
  return {
    ok: true,
    parsed: {
      features_md: f.text,
      user_guide_tr_md: guideTr,
      user_guide_en_md: guideEn,
      tech_doc_md: t.text,
      help_pages: pages,
      help_en_fell_back: fresh.enFellBack,
      help_dropped: dropped,
      adr_decisions: delta.adr,
    },
    changed: f.changed + t.changed + guideChanged + fresh.pages.length + removed.size + delta.adr.length,
  };
}

/** Teknik dökümanın başına MyCL'in eklediği tarih satırını ayırır (birleşimden sonra yazma yolu yeniden ekler). */
export function stripTechDocStamp(md: string): string {
  return md.replace(/^> Son güncelleme: [^\n]*\n\n?/, "");
}

/**
 * SAF: fark güncellemesi yapılabilir mi? Değilse tam üretimin nedeni (görünür satıra gider). Önceki döküman yoksa (ilk kurulum),
 * biçimi tanınmıyorsa ya da bu istekte değişen dosyalar bilinmiyorsa tam üretim.
 */
export function deltaReadiness(existing: ExistingLivingDocs, changedFiles: string[] | null, includeUserGuide: boolean): string | null {
  const missing = (s: string): boolean => s.trim() === "" || s === SENTINEL_EMPTY;
  if (missing(existing.features) || isNoAccessDoc({ features_md: existing.features })) return "önceki özellik listesi yok";
  if (missing(existing.techDoc)) return "önceki teknik döküman yok";
  if (includeUserGuide) {
    if (missing(existing.guideTr) || missing(existing.guideEn)) return "kılavuzun iki dilinden biri yok";
    if (existing.helpPages.length === 0) return "önceki yardım sayfaları yok";
  }
  const problem =
    docSectionProblem(existing.features, "features.md") ??
    docSectionProblem(existing.techDoc, "tech-doc.md") ??
    (includeUserGuide
      ? (docSectionProblem(existing.guideTr, "user-guide.md") ?? docSectionProblem(existing.guideEn, "user-guide.en.md"))
      : null);
  if (problem) return problem;
  if (changedFiles === null) return "bu istekte değişen dosyalar bilinmiyor";
  if (changedFiles.length === 0) return "bu istekte değişen dosya kaydı boş";
  return null;
}

/** SAF (prompt 289): özellik listesinde bulunmadığı için atılan yardım sayfaları için sohbet satırı. */
export function helpDroppedMessage(routes: readonly string[]): string {
  const n = routes.length;
  return (
    `ℹ️ ${n} yardım sayfası özellik listesinde bulunmayan rotaya bağlı olduğu için yazılmadı ` +
    `(${routes.slice(0, 5).join(", ")}${n > 5 ? "…" : ""}). O sayfalarda uygulama içi Yardım düğmesi görünmez.`
  );
}

/** I/O (prompt 289, işlev boyu): yardım sayfası eksiklerini sohbete yazar — İngilizcesi Türkçeye düşülenler ve atılan rotalar. */
function reportHelpPageGaps(parsed: Pick<LivingDocsParsed, "help_en_fell_back" | "help_dropped">): void {
  const fb = parsed.help_en_fell_back;
  if (fb.length > 0) {
    emitChatMessage(
      "system",
      `⚠️ Kullanım kılavuzunun İngilizce metni ${fb.length} sayfada üretilemedi (${fb.slice(0, 3).join(", ")}${fb.length > 3 ? "…" : ""}) — ` +
        "o sayfalarda İngilizce alan şimdilik Türkçe içerikle dolduruldu. Sonraki tazelemede yeniden denenecek.",
    );
  }
  if (parsed.help_dropped.length > 0) {
    emitChatMessage("system", helpDroppedMessage(parsed.help_dropped));
    log.warn("living-docs", "yardım sayfası rotası özellik listesinde yok, atıldı", { routes: parsed.help_dropped });
  }
}

/**
 * SAF (prompt 289): kök sayfanın ("/") yardımı eksik mi. Eski sürüm "/" rotasını özellik listesinden çıkaramadığı için kök sayfanın
 * yardımını sessizce atıyordu (deneme 309: Kitaplar sayfasında Yardım düğmesi hiç olmadı). Yardım sayfası olan arayüzlü projede
 * kök sayfa yoksa fark kipi onu bu işte tamamlar (MyCL'in kendi eksiği; istenmeyen özellik değil, belgedir).
 */
export function rootHelpMissing(existing: Pick<ExistingLivingDocs, "helpPages">, includeUserGuide: boolean): boolean {
  return includeUserGuide && existing.helpPages.length > 0 && !existing.helpPages.some((p) => p.route === "/");
}

/** SAF: fark kipinin ajana verilen ek talimatı (tam kipin çıktı bölümünü geçersiz kılar). */
export function buildDeltaInstruction(
  existing: ExistingLivingDocs,
  changedFiles: string[],
  includeUserGuide: boolean,
  /** Prompt 291: ajanın okuyacağı canlı kopyaların yolları (`liveDocSources`); verilmezse `.mycl` kopyaları. */
  live: { guideTr: string; guideEn: string; help: string } = { guideTr: USER_GUIDE_REL, guideEn: USER_GUIDE_EN_REL, help: HELP_PAGES_REL },
): string {
  const heads = (md: string): string =>
    splitDocSections(md)
      .sections.map((s) => `  - ${s.heading}`)
      .join("\n");
  const files = changedFiles.slice(0, 200).map((f) => `  - ${f}`).join("\n") + (changedFiles.length > 200 ? `\n  - … (+${changedFiles.length - 200} more)` : "");
  const guide = includeUserGuide
    ? `- user guide TR (${live.guideTr}):\n${heads(existing.guideTr)}\n- user guide EN (${live.guideEn} — Read it before changing it):\n${heads(existing.guideEn)}\n- help page routes (${live.help}): ${existing.helpPages.map((p) => p.route).join(", ")}\n`
    : "";
  return `

## DELTA MODE — this OVERRIDES the "Output" section and the "COMPLETE documents" rule above
The documents already exist and stay as they are. This request changed only these files (MyCL's own diff record):
${files}

Existing section headings (exact \`## \` lines):
- features.md:
${heads(existing.features)}
- tech doc (.mycl/tech-doc.md — Read it before changing it):
${heads(existing.techDoc)}
${guide}
Inspect the changed files (and what they directly touch) and return ONLY the sections this change affects. Emit EXACTLY one block:

\`\`\`json
{"kind":"docs","mode":"delta","features_md":[{"heading":"## Exact Existing Heading","body":"<full new text of that section, without the heading line>"}],"user_guide_tr_md":[],"user_guide_en_md":[],"tech_doc_md":[],"help_pages":[],"help_pages_removed":[],"adr_decisions":[]}
\`\`\`

Rules:
- To replace a section, copy its \`heading\` EXACTLY from the lists above. A brand-new section: add \`"new":true\`. A section whose code was genuinely deleted: \`{"heading":"## X","remove":true}\`.
- Sections this change does not affect: do NOT emit them; MyCL keeps them byte for byte. Use [] for a document the change does not affect.
- If this request removed or changed a feature, every section, user-guide task and help page that mentions that feature IS affected: rewrite it to the current behavior (or remove it), so no document describes a feature that no longer exists.
- The user guide TR and EN mirror each other: when you change a task in one language, change the same task in the other (the two lists have the same length).
- \`help_pages\`: only new or changed pages, as full objects; \`help_pages_removed\`: routes whose page must go. \`adr_decisions\`: only new or changed decisions.${rootHelpMissing(existing, includeUserGuide) ? '\n- The root page (route "/") has no help page yet (an earlier MyCL version could not record it). ALSO add its help page to `help_pages` with route "/" in both languages, describing what that page does now.' : ""}
- Language rules above still hold (features.md English, tech doc Turkish, guide and help pages both languages).
- If you CANNOT read the project files, emit exactly {"kind":"docs","features_md":"MYCL_NO_ACCESS"} and stop.`;
}

export async function updateLivingDocs(
  state: State,
  config: MyclConfig,
  opts?: { attempts?: number; onboarding?: boolean; delta?: boolean; approvedChanges?: readonly string[] },
): Promise<"written" | "failed" | "no-access"> {
  // emitPhaseRunning gerçekten çağrıldıysa true → finally emitPhaseIdle'ı YALNIZ o zaman çalıştırır.
  // Provider-skip / erken-template-hatası dalında emitPhaseRunning'siz emitPhaseIdle, bekleyen bir AskQ'nun
  // _askqPending'ini yanlışlıkla temizlerdi (çapraz-aile mahkeme; ipc.ts:471 doğrulandı).
  let phaseStarted = false;
  try {
    // v15.13: Yaşayan dökümantasyonu ORKESTRATÖR rolü yazar — ana ajana (codegen) GİTMEZ
    // (kullanıcı kuralı). Orkestratör "her şeyi bilen" hafif rol → docs için doğru yer.
    // Abonelik/CLI modu birincil hedef. API modu sonraki tur — görünür not (sessiz değil).
    // 2026-08-03 (YZLLM şartı "kılavuz HER ZAMAN güncel, TR + EN"): API modunda bu adım eskiden TAMAMEN
    // atlanıyordu → kullanıcı API modundaysa kılavuz HİÇ üretilmiyordu (sözün sessizce tutulmaması).
    // Artık iki arka uç da destekleniyor: CLI/abonelik → `claude` binary; API → ortak salt-okunur SDK
    // araç döngüsü (aynı Read/Grep/Glob seti, Bash YOK). Anahtar yoksa görünür hata (sessiz atlama yok).
    const docsBackend = backendForRole(config, "orchestrator");
    const docsApiKey =
      docsBackend === "cli" ? undefined : claudeKeyForRole(config.api_keys, "orchestrator")?.trim();
    if (docsBackend !== "cli" && !docsApiKey) {
      emitChatMessage(
        "system",
        "⚠️ Kullanım kılavuzu güncellenemedi — API modundasın ama orkestratör rolü için API anahtarı yok. " +
          "Ayarlardan anahtarı gir ya da abonelik moduna geç.",
      );
      return "failed";
    }
    const includeUserGuide = !(state.skip_ui_phases ?? false);
    // Orkestratör modeli (yoksa main'e fallback — SelectedModels.orchestrator opsiyonel).
    const baseDocsModel = config.selected_models.orchestrator ?? config.selected_models.main;
    // Model guard (YZLLM 2026-07-01): katalog-dışı id (canlı: claude-fable-5) CLI'da exit=1 verip bu adımı
    // düşürüyordu. Tanınmayan model → ana modele GÖRÜNÜR fallback (kullanıcı ayarı kral: bilineni değiştirmez).
    const knownDocs = resolveKnownModel(baseDocsModel, config.selected_models.main, "dökümantasyon");
    if (knownDocs.note) emitChatMessage("system", `ℹ️ ${knownDocs.note}`);
    const docsModel = knownDocs.model;

    const [tmpl, live] = await Promise.all([fs.readFile(templatePath("living-docs.md"), "utf-8"), liveDocSources(state)]); // prompt 291: temel proje kopyası
    const prompt = buildLivingDocsPrompt({
      tmpl,
      intentSummary: state.intent_summary ?? "",
      existingFeatures: await readDocSafe(state.project_root, FEATURES_REL),
      existingUserGuide: includeUserGuide ? await readDocSafe(state.project_root, live.guideTr) : SENTINEL_EMPTY,
      existingDecisions: await readDecisionsDigest(state.project_root),
      includeUserGuide,
      approvedChanges: opts?.approvedChanges, // prompt 291
    });

    // Prompt 250: istek sonu tazelemede (çağıran `delta` ister) önceki döküman ve bu istekte değişen dosyalar biliniyorsa ajan
    // yalnız etkilenen bölümleri döndürür. Olmazsa bugünkü tam üretim, nedeni görünür satırla.
    let deltaCtx: { existing: ExistingLivingDocs; changedFiles: string[] } | null = null;
    if (opts?.delta) {
      const existing: ExistingLivingDocs = {
        features: await readDocSafe(state.project_root, FEATURES_REL),
        guideTr: includeUserGuide ? await readDocSafe(state.project_root, live.guideTr) : "",
        guideEn: includeUserGuide ? await readDocSafe(state.project_root, live.guideEn) : "",
        techDoc: stripTechDocStamp(await readDocSafe(state.project_root, TECH_DOC_REL)),
        helpPages: includeUserGuide ? await readExistingHelpPages(state.project_root, live.help) : [],
      };
      const changedFiles = await requestChangedFiles(state);
      const notReady = deltaReadiness(existing, changedFiles, includeUserGuide);
      if (notReady || !changedFiles) {
        emitChatMessage("system", `ℹ️ Döküman bu istekte baştan üretiliyor: ${notReady ?? "değişen dosyalar bilinmiyor"}.`);
      } else {
        deltaCtx = { existing, changedFiles };
      }
    }

    emitChatMessage("system", "📚 Proje dökümantasyonu güncelleniyor…");
    // YZLLM 2026-06-14: 30s heartbeat'i AKTİVE ET — bootstrap/update emitPhaseRunning çağırmadığı için onboarding'de
    // hiç çalışmıyordu. Banner açıkken heartbeat (HEARTBEAT_MS=30_000) observer'ın tool_use'larını "şu an: X" basar
    // (yedek timer KURMA). emitPhaseIdle finally'de.
    emitPhaseRunning("📚 Proje inceleniyor / döküman üretiliyor…");
    phaseStarted = true;
    emitClaudeStream({
      sub: "init",
      text: "cli-living-docs",
      model: docsModel,
      cwd: state.project_root,
    });
    // Tekrar-deneme: LLM bazen geçerli {kind:docs} bloğu döndürmüyor (aralıklı). attempts kez dene; ilkten
    // sonra "yalnız blok" hatırlatması ekle. Onboarding 3× geçer (entegrasyon dökümanı çekirdek iş).
    const maxAttempts = Math.max(1, opts?.attempts ?? 1);
    // Prompt 250: fark kipi bir kez denenir; bloğu geçersizse ya da birleşmiyorsa aynı istekte tam üretime geçilir (sessiz kayıp yok).
    let mode: "delta" | "full" = deltaCtx ? "delta" : "full";
    const deltaTries = deltaCtx ? 1 : 0;
    let deltaChanged = 0;
    // Prompt 249: adımın süresi, araç çağrısı sayıları ve (CLI yolunda) üretilen çıktı jetonu `living-docs-update` satırına.
    const started = Date.now();
    const systemFor = (m: "delta" | "full"): string =>
      m === "delta" && deltaCtx ? prompt + buildDeltaInstruction(deltaCtx.existing, deltaCtx.changedFiles, includeUserGuide, live) : prompt;
    const toolCounts: Record<string, number> = {};
    let outTokens = 0;
    let parsed: ReturnType<typeof parseLivingDocsBlock> = null;
    let noAccess = false;
    let lastDetail = "";
    for (let attempt = 1; attempt <= deltaTries + maxAttempts && !parsed && !noAccess; attempt++) {
      const fullAttempt = attempt - deltaTries; // tam kipteki deneme sırası (fark denemesi sayılmaz)
      if (mode === "full" && attempt > deltaTries + 1) {
        emitChatMessage(
          "system",
          `↻ Döküman bloğu geçersiz/eksik geldi — tekrar isteniyor (deneme ${fullAttempt}/${maxAttempts})…`,
        );
      }
      const userMessage =
          (mode === "delta"
            ? "Inspect the changed files and emit the DELTA documentation JSON block now (only the affected sections)."
            : fullAttempt === 1
            ? "Inspect the codebase and emit the updated documentation JSON block now."
            : 'Reminder: output ONLY the single {"kind":"docs", ...} JSON block — no prose before or after, no code fences. Emit it now.') +
        ' IMPORTANT: If you CANNOT read the project files (Read/Grep/Glob fail due to permission or sandbox errors), do NOT apologize or invent documentation — instead emit exactly {"kind":"docs","features_md":"MYCL_NO_ACCESS"} and stop.';
      const effort = selectEffortForTask("verification", effortBaseForModel(config, docsModel)); // hafif iş
      const onText = (t: string): void => emitClaudeStream({ sub: "text", text: t });
      const observer = (tu: { name: string; input: Record<string, unknown> }): void => {
        toolCounts[tu.name] = (toolCounts[tu.name] ?? 0) + 1;
        emitClaudeStream({ sub: "tool_use", tool_name: tu.name, tool_input: tu.input });
      };
      // salt-okunur: ajan kodu Read/Grep/Glob ile gezip JSON döner, dosyaları MyCL'in kendi Node kodu yazar.
      // Bash KALDIRILDI (çapraz-aile mahkeme): Bash açıkken salt-okunur niyete rağmen `cat > dosya << EOF`
      // ile YABANCI projenin kaynağını ezebiliyordu (tool-policy.ts belgeli kaçış). Doküman-üretimi için
      // Read/Grep/Glob yeterli — onboarding'in non-destructive garantisi buna dayanır. İKİ arka uçta da AYNI.
      const res = docsApiKey
        ? await runReadOnlySdkLoop(config, docsApiKey, {
            systemPrompt: systemFor(mode),
            userMessage,
            projectRoot: state.project_root,
            modelId: docsModel,
            effort,
            toolNames: ["Read", "Grep", "Glob"],
            maxTurns: 20,
            toolResultCap: 12_000,
            maxTokens: 16_384, // kılavuz + özellik listesi uzun olabilir (truncate riskini düşür)
            onText,
            observer,
            tag: "living-docs",
          })
        : await runClaudeCli({
            systemPrompt: systemFor(mode),
            userMessage,
            modelId: docsModel,
            cwd: state.project_root,
            allowedTools: ["Read", "Grep", "Glob"],
            disallowedTools: READ_ONLY_DISALLOWED_TOOLS, // Write/Edit/alt-ajan yasak
            effort,
            onText,
            observer,
            timeoutMs: 300_000,
          });
      // Token telemetrisi yalnız CLI yolunda gelir (SDK döngüsü kendi muhasebesini runTurn içinde yapar).
      const cliUsage = (res as { usage?: ClaudeUsage }).usage;
      if (cliUsage) emitClaudeStream({ sub: "token_usage", usage: cliUsage });
      if (cliUsage?.output_tokens) outTokens += cliUsage.output_tokens;
      if (mode === "delta" && deltaCtx) {
        const fullShape = res.ok ? parseLivingDocsBlock(res.text) : null;
        if (fullShape && isNoAccessDoc(fullShape)) {
          noAccess = true;
          lastDetail = `no-access: ajan kod tabanını okuyamadı (${(fullShape.features_md ?? "").slice(0, 80)})`;
          break;
        }
        const d = res.ok ? parseLivingDocsDeltaBlock(res.text) : null;
        const merged = d
          ? applyLivingDocsDelta(deltaCtx.existing, d, includeUserGuide)
          : { ok: false as const, error: res.ok ? "geçerli fark bloğu gelmedi" : `ajan hatası: ${String(res.error ?? "").slice(0, 80)}` };
        mode = "full";
        if (merged.ok) {
          parsed = merged.parsed;
          mode = "delta";
          deltaChanged = merged.changed;
          break;
        }
        lastDetail = `delta: ${merged.error}`;
        emitChatMessage("system", `⚠️ Döküman yalnız değişen bölümlerle güncellenemedi (${merged.error}) — bu istekte baştan üretiliyor.`);
        continue;
      }
      if (!res.ok) {
        lastDetail = String(res.error ?? "claude hatası (error alanı boş)");
        continue; // tekrar dene
      }
      const candidate = parseLivingDocsBlock(res.text);
      if (!candidate) {
        lastDetail = `no valid {kind:docs} block (çıktı başı: ${(res.text ?? "").slice(0, 100)})`;
        continue;
      }
      if (isNoAccessDoc(candidate)) {
        // Ajan kodu OKUYAMADI → MYCL_NO_ACCESS sinyali veya "erişemedim" özrü üretti. Retry FUTİL (izin
        // değişmez) → döngüyü kır + özrü döküman diye YAZMA (YZLLM: "düşünmesi lazım", körü körüne yazma).
        noAccess = true;
        lastDetail = `no-access: ajan kod tabanını okuyamadı (${(candidate.features_md ?? "").slice(0, 80)})`;
        break;
      }
      parsed = candidate;
    }

    if (noAccess) {
      // Görünür + escalate: ajan projeyi okuyamadı → döküman üretilemez. Rutin yolda uyar; onboarding'de
      // runOnboarding aksiyon-önerili tek mesajı verir (çift-mesaj yok). Audit no-access olarak.
      if (!opts?.onboarding) {
        emitChatMessage(
          "system",
          "⚠️ Dökümantasyon üretilemedi — ajan proje dosyalarını OKUYAMADI (izin/sandbox engeli). Bu tur atlandı.",
        );
      }
      await appendAudit(state.project_root, {
        ts: Date.now(),
        phase: state.current_phase ?? 0,
        event: "living-docs-no-access",
        caller: "mycl-bridge",
        detail: lastDetail.slice(0, 200),
      }).catch((e) => log.error("living-docs", "no-access audit yazılamadı (denetim izi eksik)", { error: String(e) }));
      return "no-access";
    }

    if (!parsed) {
      // onboarding'de TEK, bağlam-zengin mesajı runOnboarding verir → updateLivingDocs SUSTAR (çift-mesaj yok;
      // çapraz-aile mahkeme). Rutin pipeline'da bu fail mesajı tek kaynak → bırak (eski ton: "ana akış etkilenmez").
      if (!opts?.onboarding) {
        emitChatMessage(
          "system",
          `⚠️ Dökümantasyon üretilemedi (${maxAttempts} deneme) — bu tur atlandı (ana akış etkilenmez).`,
        );
      }
      await appendAudit(state.project_root, {
        ts: Date.now(),
        phase: state.current_phase ?? 0,
        event: "living-docs-update-failed",
        caller: "mycl-bridge",
        detail: lastDetail.slice(0, 200),
      }).catch((e) => log.error("living-docs", "update-failed audit yazılamadı (denetim izi eksik)", { error: String(e) }));
      return "failed";
    }
    await fs.writeFile(
      join(state.project_root, FEATURES_REL),
      withTrailingNewline(parsed.features_md),
      "utf-8",
    );
    if (includeUserGuide && parsed.user_guide_tr_md.trim()) {
      const guide = withTrailingNewline(parsed.user_guide_tr_md);
      await fs.writeFile(join(state.project_root, USER_GUIDE_REL), guide, "utf-8");
      await writeProjectDoc(state, PROJECT_GUIDE_TR_REL, guide);
    }
    // YZLLM 2026-06-20: kullanım kılavuzunun İngilizce sürümü ayrı dosyaya.
    if (includeUserGuide && parsed.user_guide_en_md.trim()) {
      const guideEn = withTrailingNewline(parsed.user_guide_en_md);
      await fs.writeFile(join(state.project_root, USER_GUIDE_EN_REL), guideEn, "utf-8");
      await writeProjectDoc(state, PROJECT_GUIDE_EN_REL, guideEn);
    }
    // YZLLM 2026-06-14: TR teknik döküman (.mycl/tech-doc.md) + app-içi kılavuz veri-temeli (.mycl/help-pages.json).
    // Tarih MyCL'de deterministik damgalanır (LLM'e ürettirilmez).
    if (parsed.tech_doc_md.trim()) {
      const techDoc = withTrailingNewline(`> Son güncelleme: ${stampDate()}\n\n${parsed.tech_doc_md}`);
      await fs.writeFile(join(state.project_root, TECH_DOC_REL), techDoc, "utf-8");
      emitTechDoc(techDoc);
    }
    if (includeUserGuide) {
      // Ajan çıktısı KÜMÜLATİF current set → eksik sayfa düşer (artık-kullanılmayan kılavuz temizliği). Tarih yalnız
      // içerik değişen sayfada yenilenir (assignHelpPageDates). help_pages boşsa [] yazılır (stale temizliği).
      // DÜRÜSTLÜK (KATI #4): İngilizce metin üretilemeyip Türkçeye düşüldüyse kullanıcı bunu BİLMELİ —
      // aksi halde "İngilizce kılavuz var" sanır ama içerik Türkçedir (şart: TR + EN iki dosya).
      reportHelpPageGaps(parsed); // prompt 289: İngilizceye düşülen ve atılan yardım sayfaları görünür
      const dated = assignHelpPageDates(
        parsed.help_pages,
        await readExistingHelpPages(state.project_root, live.help),
        stampDate(),
      );
      const helpJson = JSON.stringify(dated, null, 2) + "\n";
      await fs.writeFile(join(state.project_root, HELP_PAGES_REL), helpJson, "utf-8");
      // Uygulama içi "?" penceresi bunu ÇALIŞMA ANINDA `fetch("/docs/help-pages.json")` ile okur →
      // sunucu tarafı dosya okuma yok, yayına alınca da çalışır (eskiden `.mycl` gitmezse kırılıyordu).
      try {
        const pub = await resolvePublicDir(state);
        // Prompt 281 (deneme 300): istek kılavuzu kaldırdıysa (uygulama kaynağı bu dosyayı artık okumuyor) proje kopyası yeniden
        // yazılmaz — planın sildiği dosya geri gelmesin. MyCL'in kendi kopyası (`.mycl/help-pages.json`) yukarıda yine yazılır.
        await writeProjectHelpPages(state, pub.rel, helpJson);
      } catch (e) {
        log.warn("living-docs", "uygulama içi kılavuz verisi projeye yazılamadı", { error: String(e) });
      }
    }
    // ADR (mimari karar kayıtları): .mycl/decisions/ADR-NNNN-<slug>.md (MADR). Numara+tarih
    // korunur (içerik değişmediyse); kararlar TARİHSEL → silinmez. Relevance recall (source
    // "decisions") bunları Faz 2 grounding'e enjekte eder → ajan önceki kararla çelişmez.
    if (parsed.adr_decisions.length > 0) {
      const { written } = await writeAdrs(state.project_root, parsed.adr_decisions, stampDate());
      if (written > 0) {
        emitChatMessage("system", `🗏 Mimari karar kaydı güncellendi (.mycl/decisions/ — ${written} ADR).`);
      }
    }
    await appendAudit(state.project_root, {
      ts: Date.now(),
      phase: state.current_phase ?? 0,
      event: "living-docs-update",
      caller: "mycl-bridge",
      detail: `mode=${mode}${mode === "delta" ? ` sections=${deltaChanged}` : ""} ${livingDocsTimingDetail(Date.now() - started, toolCounts, outTokens)}`,
    }).catch((e) => log.error("living-docs", "update audit yazılamadı (denetim izi eksik)", { error: String(e) }));
    emitChatMessage(
      "system",
      `📚 Proje dökümantasyonu güncellendi (.mycl/features.md${includeUserGuide ? " + user-guide.md" : ""}` +
        `${mode === "delta" ? `; yalnız değişen ${deltaChanged} bölüm` : ""}).`,
    );
    return "written";
  } catch (err) {
    // Hiçbir koşulda pipeline'ı bloklama — görünür uyarı + log.
    log.warn("living-docs", "updateLivingDocs failed (non-fatal)", err);
    emitChatMessage("system", "⚠️ Yaşayan dökümantasyon güncellemesi atlandı (beklenmedik hata).");
    return "failed";
  } finally {
    // YALNIZ emitPhaseRunning çağrıldıysa kapat → provider-skip/erken-hata dalında emitPhaseRunning'siz
    // emitPhaseIdle, bekleyen AskQ'nun _askqPending'ini yanlışlıkla temizlemesin (çapraz-aile mahkeme).
    if (phaseStarted) emitPhaseIdle();
  }
}

// ───────────────────────── Tazelik (2026-08-03) ─────────────────────────
// KULLANICI ŞARTI: "KULLANIM KILAVUZU HER ZAMAN GÜNCEL TUTMALI." Eskiden tazeleme YALNIZ pipeline sonunda
// tetikleniyordu; üç manuel düğme (Full Test / Bakım Turu / Güvenlik Taraması) ve proje açılışı kılavuzu
// hiç tazelemiyordu — bakım turu bağımlılıkları güncelleyip kodu değiştirse bile kılavuz eski kalıyordu.

/** Kılavuz çıktılarının beklenen yolları (damgada ve bayatlık kontrolünde kullanılır). */
async function expectedDocOutputs(state: State): Promise<string[]> {
  const out = [FEATURES_REL, TECH_DOC_REL];
  if (!(state.skip_ui_phases ?? false)) {
    out.push(USER_GUIDE_REL, USER_GUIDE_EN_REL, HELP_PAGES_REL, PROJECT_GUIDE_TR_REL, PROJECT_GUIDE_EN_REL);
    try {
      const pub = await resolvePublicDir(state);
      out.push(join(pub.rel, PROJECT_HELP_PAGES_SUBPATH));
    } catch {
      /* statik klasör çözülemedi — o çıktı beklenenler listesine girmez */
    }
  }
  return out;
}

/** Şimdiki durumun parmak izini çıkar (git kısa yolu + kaynak özeti + çıktı özetleri). */
async function computeDocsSignature(state: State): Promise<FreshnessInput["current"]> {
  const root = state.project_root;
  let head: string | undefined;
  let dirty: boolean | undefined;
  try {
    if (await isGitRepo(root)) {
      head = (await getHeadSha(root)) ?? undefined;
      dirty = !(await isWorkingTreeClean(root));
    }
  } catch {
    head = undefined; // git okunamadı → kaynak özeti yoluna düş
  }
  // Kaynak özeti: git temizse gereksiz (HEAD yeter) — pahalı taramayı atla.
  let source_digest = "";
  let unit_count = 0;
  if (!head || dirty) {
    try {
      const units = await enumerateSourceUnits(root);
      const hashed = await Promise.all(
        units.map(async (u) => {
          if (!u.analyzable) return { path: u.unit, skipped: true };
          const r = await safeSourceHash(u.abs).catch(() => null);
          return { path: u.unit, hash: r?.hash ?? null, skipped: !r };
        }),
      );
      const built = buildSourceDigest(hashed);
      source_digest = built.digest;
      unit_count = built.count;
    } catch {
      source_digest = ""; // hesaplanamadı → damgayla eşleşmez → bayat say (kuşkuda tazele)
    }
  }
  const outputs: Record<string, string | null> = {};
  for (const rel of await expectedDocOutputs(state)) {
    try {
      outputs[rel] = shortHash(await fs.readFile(join(root, rel), "utf-8"));
    } catch {
      outputs[rel] = null; // yok/okunamıyor
    }
  }
  return { head, dirty, source_digest, unit_count, outputs };
}

/** Damgayı oku (bozuksa null → bayat say). */
async function readDocsStamp(root: string): Promise<DocsStamp | null> {
  try {
    return JSON.parse(await fs.readFile(join(root, DOCS_STAMP_REL), "utf-8")) as DocsStamp;
  } catch {
    return null;
  }
}

/** Damgayı yaz — YALNIZ üretim BAŞARILI olduğunda (başarısızda damga yazılmaz → sonraki tetikte tekrar denenir). */
async function writeDocsStamp(state: State): Promise<void> {
  const cur = await computeDocsSignature(state);
  const outputs: Record<string, string> = {};
  for (const [k, v] of Object.entries(cur.outputs)) if (v) outputs[k] = v;
  const stamp: DocsStamp = {
    schema: DOCS_SCHEMA_VERSION,
    ts: Date.now(),
    head: cur.head,
    dirty: cur.dirty,
    source_digest: cur.source_digest,
    unit_count: cur.unit_count,
    outputs,
  };
  await fs
    .writeFile(join(state.project_root, DOCS_STAMP_REL), JSON.stringify(stamp, null, 2) + "\n", "utf-8")
    .catch((e) => log.warn("living-docs", "kılavuz damgası yazılamadı", { error: String(e) }));
}

/**
 * TEK GİRİŞ NOKTASI: kılavuz bayatsa tazele, değilse HİÇBİR LLM çağrISI yapma (ucuz).
 * Pipeline koşuyorsa ertelenir (pipeline sonunda zaten çalışacak → çift üretim yok).
 */
export async function refreshDocsIfStale(
  state: State,
  config: MyclConfig,
  opts: {
    origin: "pipeline-end" | "open" | "full-test" | "maintenance" | "dast";
    force?: boolean;
    /** Prompt 291: onaylı şartnamelerin değiştirdiği değerler; yalnız belge bayatsa okunur. */
    approvedChanges?: () => Promise<string[]>;
  },
): Promise<"refreshed" | "fresh" | "failed" | "deferred"> {
  let verdict = { stale: true, reason: "no_stamp" as StaleReason, detail: "zorunlu tazeleme" };
  if (!opts.force) {
    try {
      verdict = decideDocsStale({
        stamp: await readDocsStamp(state.project_root),
        current: await computeDocsSignature(state),
        schema: DOCS_SCHEMA_VERSION,
        maxUnits: 5000,
      });
    } catch (e) {
      log.warn("living-docs", "bayatlık kontrolü yapılamadı → tazele (kuşkuda bayat)", { error: String(e) });
    }
    if (!verdict.stale) {
      await appendAudit(state.project_root, {
        ts: Date.now(),
        phase: state.current_phase,
        event: "living-docs-fresh",
        caller: "mycl-orchestrator",
        detail: `${opts.origin}: ${verdict.detail}`,
      }).catch(() => {});
      return "fresh"; // gürültü yok: taze olduğunu kullanıcıya söylemeye gerek yok
    }
  }
  if (opts.origin !== "pipeline-end") {
    emitChatMessage("system", `📚 Kullanım kılavuzu güncelleniyor (${verdict.detail})…`);
  }
  // Prompt 250: istek sonunda yalnız değişen bölümler (bu istekte değişen dosyalar bilinir); öteki tetiklerde bugünkü tam üretim.
  const approvedChanges = opts.approvedChanges ? await opts.approvedChanges().catch(() => [] as string[]) : [];
  const r = await updateLivingDocs(state, config, { delta: opts.origin === "pipeline-end", approvedChanges });
  if (r !== "written") return "failed"; // damga YAZILMAZ → bir sonraki tetikte tekrar denenir
  await writeDocsStamp(state);
  return "refreshed";
}
