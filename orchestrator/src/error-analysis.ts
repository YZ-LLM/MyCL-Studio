// error-analysis — F1: bir HATA olunca MyCL analiz eder. 2026-06-10 (YZLLM: "kolayca
// çözebileceği şeyi bile soruyor — kendisi en iyi çözümü bulup çözsün"): varsayılan artık
// OTO-ÇÖZÜM — ajan best_index ile en iyi çözümü seçer, failPhase sormadan uygular (kullanıcı
// kararı + alternatifleri chat'te görür). askq yalnız fallback: çözüm üretilemedi / oto-deneme
// limiti (failPhase guard) doldu / güvenlik override (Kabul et, devam et — hep insan kararı).
// Faz-fail bir helper'dan (failPhase, index.ts) tetiklenir.
//
// Backend: ORKESTRATÖR rolü (ana ajana/codegen'e GİTMEZ — kullanıcı kuralı).
// living-docs.ts deseni birebir: abonelik/CLI modunda runClaudeCli (Read/Grep/
// Glob/Bash açık → ajan kodu/hatayı inceler). Ajan tek bir {"kind":"error_analysis",
// ...} JSON bloğu döner; extractKindBlock ile parse. TR çıktı UI'da gösterilir
// (orkestrator rolü, ana ajan değil → TR meşru). Görünür + fail-closed: claude
// hatası ya da blok üretilememesi → görünür hata mesajı + audit + null id döner
// (caller askq açmaz). Sessiz fallback YOK.

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { resolve as resolvePath, relative as relPath, isAbsolute } from "node:path";
import { appendAudit } from "./audit.js";
import { extractKindBlock } from "./cli-json.js";
import Anthropic from "@anthropic-ai/sdk";
import { runClaudeCli } from "./cli-run.js";
import { translate } from "./translator.js";
import { READ_ONLY_DISALLOWED_TOOLS, withReadOnlyProject } from "./tool-policy.js";
import { resolveLlmClient, isApiAccountError, isProviderUnreachable } from "./claude-api.js";
import { backendForRole, isTurkishMode, orchestratorModelId, strongTierEffortOrMax, type MyclConfig } from "./config.js";
import { buildProjectFacts } from "./project-facts.js";
import { REQUESTED_CHANGES_TRUNCATED, requestedChangesContextForAgent } from "./phase-3.js";
import { parseAcRecords, type AcRecord } from "./behavior-consent.js";
import { readApprovedSpec } from "./phase-artifacts.js";
import { isTestPath } from "./file-classify.js";
import { resolveWorkBase } from "./fix/scope.js";
import { fileExistsAtRef } from "./git.js";
import { type AskqOption, emitAskq, emitChatMessage, emitClaudeStream, emitPhaseRunning, emitPhaseIdle, withClaudeStreamBanner } from "./ipc.js";
import { describeTouchedForFiles } from "./foreign-write-consent.js";
import { VERIFY_BEFORE_CLAIM, DECISION_PRINCIPLES, MAIN_AGENT_TURKISH_RULE, USER_FACING_CLARITY_RULE } from "./agent-language.js";
import { log } from "./logger.js";
import type { PhaseId, State } from "./types.js";

/** Faz-fail bağlamı — caller (failPhase) doldurur. */
export interface ErrorContext {
  /** Hatanın oluştuğu faz (audit + UI için). */
  phase: PhaseId;
  /** Kullanıcıya gösterilecek hata mesajı (phaseFailMessage çıktısı). */
  message: string;
  /** Opsiyonel ham hata detayı (stderr/exception) — prompt'a beslenir. */
  detail?: string;
  /**
   * Güvenlik kapısı (Faz 13, Faz 17, düz yazılmış parola bulgusu). true ise blocking'e zorlanır ve bulguyu çözmeden geçiren
   * seçenek SUNULMAZ (prompt 271 eki: kabul et, kalıcı kabul, iş listesine kaydedip devam yok); analiz bulguyu gideren
   * bütün meşru yaklaşımları tutma olasılığına göre sıralar (MyCL sırayla dener).
   */
  securityGate?: boolean;
  /**
   * YZLLM 2026-07-01 (FIX B): AYNI hata daha önce denendiyse, kullanıcının/otonun seçtiği önceki çözümler.
   * Prompt'a "bunlar uygulandı ama gate HÂLÂ fail — TEKRARLAMA, daha derin kök / farklı yaklaşım / kasıtlı mı?"
   * olarak enjekte edilir → aynı-soru döngüsü kırılır (analiz farklı bir çözüme ya da "kabul et"e yönelir).
   */
  priorAttempts?: string[];
  /**
   * YZLLM 2026-07-01 (FIX A): manuel modda aynı hata MANUAL_LOOP_MAX kez sürdü (döngü tükendi). true ise askq
   * eski çözüm listesini TEKRAR sunmaz; farklı seçenekler verir (kabul-kalıcı / farklı-yaklaşım / dur).
   */
  loopExhausted?: boolean;
}

/**
 * YZLLM 2026-07-03: kod-konumu referansı — "Kodu göster" salt-okunur popup'ını besler. Orkestratör
 * proje-kökü sınırlı okumayla (tool-handlers normalizeAndCheck) snippet'i doldurur; ön yüz dosyaya DOKUNMAZ
 * (Tauri fs yok). Konum belirlenemezse code_ref YOK → buton çıkmaz (fail-soft).
 */
export interface CodeRef {
  file: string;
  startLine: number;
  endLine: number;
  snippet: string;
}

/**
 * YZLLM 2026-07-03 (teker teker sor): tek bir DISTINCT sorun. Bir gate-fail birden çok distinct sorun
 * bulursa (SQL-injection + test parolaları + 3.taraf takvim = 3 finding), her biri ayrı ayrı sorulur.
 * İlişkili düşük-seviye sonuçlar TEK finding'te gruplanır (20 semgrep satırı = 3 finding, 20 değil).
 */
export interface ErrorFinding {
  /** GÖSTERİM metni (TR) — translator doldurur; çeviri yoksa geçici olarak EN orijinali taşır. */
  summary_tr: string;
  detail_tr?: string;
  solutions_tr: string[];
  // ANA KURAL (YZLLM 2026-07-18): main ile iletişim TAMAMEN İngilizce. _en = DOĞRULUK KAYNAĞI —
  // fix-dispatch/Faz 0 prior-analysis bu alanları kullanır; _tr YALNIZ kullanıcı gösterimi.
  summary_en?: string;
  detail_en?: string;
  /** solutions_tr ile indeks hizalı EN orijinaller (dispatch'te main'e giden metin). */
  solutions_en?: string[];
  best_index: number;
  code_ref?: CodeRef;
  /** Prompt 283: analizin yapısal hükmü — ürün kodu mu (`app`) test mi (`test`) yanlış. Ajan vermezse yok (bugünkü yol). */
  fault?: "app" | "test";
  /** Prompt 283: `fault: "test"` iken yanlış testin proje köküne göre yolu. */
  test_file?: string;
}

/** Ajanın döndüğü analiz bloğu (parse + doğrulama sonrası). */
export interface ErrorAnalysis {
  blocking: boolean;
  summary_tr: string;
  /** YZLLM 2026-06-30: teknik açıklama (dosya/satır/kod) — kullanıcıya YALNIZ "Detay" açınca gösterilir.
   *  Boş/yoksa "Detay" toggle'ı çıkmaz (geriye uyumlu). summary_tr sade kalır. */
  detail_tr?: string;
  solutions_tr: string[];
  /** Ajanın UYGULAYACAĞI çözümün 0-tabanlı index'i (doğruluk önce, sonra en düşük risk). */
  best_index: number;
  /**
   * YZLLM 2026-07-03 (teker teker sor): DISTINCT sorunların listesi. Parser HER ZAMAN ≥1 eleman verir —
   * `findings` alanı yoksa üst-seviye alanlardan tek eleman sentezlenir (geriye uyumlu: 1 finding = bugünkü
   * tek-soru yolu birebir). >1 ise orkestratör bir bulgu-kuyruğu kurar (finding-queue.ts) + teker teker sorar.
   */
  findings: ErrorFinding[];
}

/**
 * runtime.pendingErrorAnalysis ile eşleştirilen kayıt. handleAskqAnswer yeni
 * branch'i bu id ile askq cevabını analiz seçeneklerine eşler.
 */
export interface PendingErrorAnalysis {
  id: string;
  phase: PhaseId;
  blocking: boolean;
  /** YZLLM 2026-07-01 (FIX B): bu hatanın imzası — kullanıcı cevap verince seçim bu sig'e kaydedilir (karar hafızası). */
  sig?: string;
  /** 2026-07-30: fazın GERÇEK hata çıktısı (kısaltılmış). Kullanıcı "ertele" derse iş metnine kanıt olarak
   *  girer — eskiden analiz yapılamadığında iş "—" ile kuyruğa giriyordu ve hiç çözülemiyordu. */
  fail_detail?: string;
  /** Prompt 275: isteğin sözleşme bölümü (düşen eski test + onaylı ölçütler); Faz 0 onarımına aynen gider. */
  request_contract?: string;
  /** Sıralı askq seçenekleri (UI'daki sırayla — index eşlemesi için). */
  options: string[];
  /** Ajanın önerdiği çözümler (TR — kullanıcı gösterimi). "Çöz" → debug akışına bunlar bağlam olur. */
  solutions_tr: string[];
  /** solutions_tr ile indeks hizalı EN orijinaller — main'e (Faz 0/8) giden metin BUNLARDIR (ANA KURAL). */
  solutions_en?: string[];
  /**
   * 2026-06-10 (YZLLM: "hata çözümünü sorma, kendisi çözsün"): set ise askq AÇILMAMIŞTIR;
   * failPhase bu çözümü handleAskqAnswer ile otomatik route eder (aynı yol, soru yok).
   */
  auto_selected_solution?: string;
  /**
   * YZLLM 2026-07-03 (cevap-hatırlama merdiveni): bu pending, kullanıcının GERÇEK seçimi değil, kayıtlı bir
   * cevabın YENİDEN uygulanmasıdır (Kademe 2/3). handleAskqAnswer bunu görünce cevabı answer-memory'ye TEKRAR
   * kaydetmez (reuseApproved bayrağını sıfırlamasın). Yalnız applyRecalledErrorAnswer set eder.
   */
  fromRecall?: boolean;
  /**
   * YZLLM 2026-07-03 (teker teker sor): triage'ın bulduğu TÜM distinct finding'ler. >1 ise orkestratör
   * bir bulgu-kuyruğu kurar (finding-queue.ts). Bu pending yalnız KUYRUKTAKİ MEVCUT finding'i temsil eder.
   */
  findings?: ErrorFinding[];
  /**
   * YZLLM 2026-07-03: bu pending'in mesajına iliştirilmiş kod-konumu ("Kodu göster" popup'ı). handleAskqAnswer
   * için işlevsel değil; yalnız plumbing izlenebilirliği (asıl taşıyıcı emitChatMessage code_ref'idir).
   */
  code_ref?: CodeRef;
}

// Sabit seçenek etiketleri (TR — orkestrator çıktısı UI'da gösterilir).
// EXPORT: index.ts handleAskqAnswer branch'i bu BİREBİR string'lerle eşleşir
// (elle yeniden yazınca TR-karakter/yazım drift'i eşlemeyi kırardı → tek kaynak).
export const OPT_SOLVE = "Çöz";
export const OPT_REANALYZE = "Tekrar analiz et";
export const OPT_QUEUE = "İş listesine kaydet, çözmeden devam et";
// Güvenlik-baseline Unit 2: blocking gate'te kullanıcı override (bulguyu kabul edip devam).
export const OPT_ACCEPT_CONTINUE = "Kabul et, devam et";
// FIX D (YZLLM 2026-07-01): aynı gate döngüsü tükendiğinde kullanıcı bulguyu KALICI kabul eder →
// bir sonraki iterasyonda kapı o bulguyu ARTIK işaretlemez (.mycl/accepted-findings.jsonl). Döngü kalıcı kırılır.
export const OPT_ACCEPT_PERMANENT = "Kabul et — kalıcı, bir daha sorma";
// FIX A: loop tükendiğinde "elle inceleyeceğim" — işi park et, aynı soruyu körü körüne tekrarlama.
export const OPT_STOP_MANUAL = "Dur — elle inceleyeceğim";

/**
 * SAF: bu askq bir GÜVENLİK OVERRIDE'ı (bulguyu kabul edip devam / kalıcı kabul) sunuyor mu? Bu seçenekler "hep insan
 * kararı" (feedback_gate_findings_never_assume: güvenlik oto-değil). emitAskq(protected:true) ile işaretlenir → composer
 * metniyle cevaplanmaz (kullanıcıya kalır).
 */
export function askqOffersAcceptOverride(options: AskqOption[]): boolean {
  return options.some((o) => {
    const label = typeof o === "string" ? o : o.label;
    return label === OPT_ACCEPT_CONTINUE || label === OPT_ACCEPT_PERMANENT;
  });
}

/**
 * SAF: analiz çıktısından askq seçeneklerini kur (test edilebilir, yan etki yok).
 *
 * İki şekil:
 * - blocking → çözüm seçenekleri + "Tekrar analiz et" (çözmeden ilerlemek
 *   imkânsız; "iş listesine kaydet" YOK).
 * - non-blocking → ["İş listesine kaydet, çözmeden devam et", ...çözümler]
 *   + "Tekrar analiz et". Çözüm yoksa jenerik "Çöz" konur (akış tıkanmasın).
 *
 * Çözümler trim + boş eleme + dedup; her şekilde sonda "Tekrar analiz et".
 */
export function buildErrorAnalysisAskq(
  solutions_tr: string[],
  blocking: boolean,
  opts?: {
    securityGate?: boolean;
    permanentNoProvider?: boolean;
    loopExhausted?: boolean;
    allowPermanentAccept?: boolean;
  },
): { options: AskqOption[] } {
  const securityGate = opts?.securityGate === true;
  const permanentNoProvider = opts?.permanentNoProvider === true;
  const loopExhausted = opts?.loopExhausted === true;
  const allowPermanentAccept = opts?.allowPermanentAccept === true;
  const seen = new Set<string>();
  const solutions: string[] = [];
  for (const s of solutions_tr) {
    const t = typeof s === "string" ? s.trim() : "";
    if (t === "" || seen.has(t)) continue;
    seen.add(t);
    solutions.push(t);
  }

  const options: string[] = [];
  // KALICI sağlayıcı-yok (kredi/yetki bitti): "Çöz", çözüm-uygula ve "Tekrar analiz" HEPSİ bir sağlayıcı
  // (CLI/API) ister → hep aynı hatayı verir → sonsuz döngü (canlı bug). Yalnız "kaydet + devam"
  // (+ blocking gate'te kabul) sun; sağlayıcı dönünce iş listesinden tekrar denenir.
  // Prompt 271 eki (Ümit: "kullanıcı güvenlik bulgusunu kabul et geç diyemez. adı üstünde güvenlik"): güvenlik kapısında
  // bulguyu çözmeden geçiren HİÇBİR seçenek yok — "Kabul et, devam et", kalıcı kabul ve "İş listesine kaydet, çözmeden devam
  // et" sunulmaz. Kalanlar yalnız çözmeyi sürdüren ya da işi durduran seçeneklerdir.
  if (permanentNoProvider) {
    options.push(securityGate ? OPT_STOP_MANUAL : OPT_QUEUE);
    return { options };
  }
  // FIX A/D (YZLLM 2026-07-01): aynı gate döngüsü tükendi (MANUAL_LOOP_MAX/AUTO_SOLVE_MAX) → AYNI çözümleri
  // körü körüne TEKRAR sunma. Kalıcı-kabul (bulgu kasıtlıysa; güvenlikte yok) + memory-aware analizin FARKLI önerileri + park.
  if (loopExhausted) {
    if (allowPermanentAccept && !securityGate) options.push(OPT_ACCEPT_PERMANENT);
    options.push(...solutions); // buildErrorAnalysisPrompt priorAttempts enjeksiyonu → bunlar öncekilerden farklı
    options.push(OPT_STOP_MANUAL);
    options.push(OPT_REANALYZE);
    return { options };
  }
  if (!blocking) {
    // Bloklayıcı değil: çözmeden devam etme seçeneği en başta.
    options.push(OPT_QUEUE);
  }
  if (solutions.length > 0) {
    options.push(...solutions);
  } else if (!blocking || securityGate) {
    // Çözüm üretilemedi → jenerik "Çöz" (debug akışı tetiklensin). Non-blocking'de
    // ya da güvenlik kapısında bir çözme yolu şart.
    options.push(OPT_SOLVE);
  }
  // Prompt 271 eki: güvenlik kapısında kabul yerine işi durdurma seçeneği (bulgu çözülmeden geçilmez).
  if (securityGate) options.push(OPT_STOP_MANUAL);
  // Her şekilde en sonda yeniden analiz.
  options.push(OPT_REANALYZE);

  return { options };
}

/**
 * SAF: ajan serbest metninden {kind:"error_analysis"} bloğunu parse + doğrula.
 * summary_tr zorunlu (boş olamaz); solutions_tr string dizisi (yoksa []).
 * Bulunamazsa / geçersizse null (caller görünür hata verir, sessiz değil).
 */
/** Teker-teker güvenliği: en çok bu kadar ayrı soru sorulur; fazlası tek "diğer bulgular" entry'sinde
 *  birleştirilir (LLM aşırı-bölerse 20-soru felaketini önler; hiçbir bulgu SESSİZCE düşmez — KATI #4). */
const MAX_FINDINGS = 8;

/** SAF: LLM'in verdiği code_ref'i gevşek doğrula (file + satır gerekli; snippet'i orkestratör doldurur). */
function parseCodeRefLoose(obj: unknown): CodeRef | null {
  if (typeof obj !== "object" || obj === null) return null;
  const o = obj as Record<string, unknown>;
  const file = o.file;
  if (typeof file !== "string" || file.trim() === "") return null;
  const rawLine = typeof o.startLine === "number" ? o.startLine : typeof o.line === "number" ? o.line : undefined;
  if (typeof rawLine !== "number" || !Number.isFinite(rawLine)) return null;
  const startLine = Math.max(1, Math.floor(rawLine));
  const endRaw = typeof o.endLine === "number" && Number.isFinite(o.endLine) ? Math.floor(o.endLine) : startLine;
  const endLine = Math.max(startLine, endRaw);
  const snippet = typeof o.snippet === "string" ? o.snippet : "";
  return { file: file.trim(), startLine, endLine, snippet };
}

/** SAF: bir finding objesini doğrula. _en alanları DOĞRULUK KAYNAĞIDIR (yeni şema); model eski _tr
 *  şemasıyla dönerse geriye uyumla kabul edilir (_en boş kalır → dispatch sınırı tr-to-en çevirir).
 *  _en kaynaklıysa _tr geçici olarak EN kopyadır — localizeFinding çeviriyle değiştirir. */
function parseOneFinding(obj: unknown): ErrorFinding | null {
  if (typeof obj !== "object" || obj === null) return null;
  const o = obj as Record<string, unknown>;
  const str = (v: unknown): string | undefined =>
    typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
  const list = (v: unknown): string[] =>
    Array.isArray(v)
      ? v.filter((s): s is string => typeof s === "string").map((s) => s.trim()).filter((s) => s !== "")
      : [];
  const summary_en = str(o.summary_en);
  const summary = summary_en ?? str(o.summary_tr);
  if (!summary) return null;
  const solutions_en = list(o.solutions_en);
  const enSource = summary_en !== undefined || solutions_en.length > 0;
  const solutions = enSource && solutions_en.length > 0 ? solutions_en : list(o.solutions_tr);
  const rawBest = o.best_index;
  const best_index =
    typeof rawBest === "number" && Number.isInteger(rawBest) && rawBest >= 0 && rawBest < solutions.length
      ? rawBest
      : 0;
  const detail_en = str(o.detail_en);
  const detail = detail_en ?? str(o.detail_tr);
  const code_ref = parseCodeRefLoose(o.code_ref);
  const fault = o.fault === "app" || o.fault === "test" ? o.fault : undefined;
  const test_file = fault === "test" ? str(o.test_file) : undefined;
  return {
    ...(fault ? { fault } : {}),
    ...(test_file ? { test_file } : {}),
    summary_tr: summary, // _en kaynaklıysa geçici EN — localizeFinding TR'ye çevirir
    detail_tr: detail,
    solutions_tr: solutions,
    ...(summary_en !== undefined ? { summary_en } : {}),
    ...(detail_en !== undefined ? { detail_en } : {}),
    ...(enSource && solutions.length > 0 ? { solutions_en: solutions } : {}),
    best_index,
    ...(code_ref ? { code_ref } : {}),
  };
}

export function parseErrorAnalysisBlock(text: string): ErrorAnalysis | null {
  const block = extractKindBlock(text, ["error_analysis"]);
  if (!block) return null;
  const o = block as Record<string, unknown>;
  const blocking = o.blocking === true;

  // YZLLM 2026-07-03 (teker teker sor): findings[] varsa her DISTINCT sorunu ayrıştır; yoksa üst-seviye
  // alanlardan tek eleman sentezle (GERİYE UYUMLU — 1 finding = bugünkü tek-soru yolu birebir).
  let findings: ErrorFinding[] = [];
  if (Array.isArray(o.findings)) {
    findings = o.findings.map(parseOneFinding).filter((f): f is ErrorFinding => f !== null);
  }
  if (findings.length === 0) {
    const flat = parseOneFinding(o);
    if (!flat) return null; // ne findings ne düz-alan → geçersiz (caller görünür hata verir)
    findings = [flat];
  }
  // Soft cap: aşırı-bölmede fazlası TEK "diğer bulgular" entry'sinde birleşir (sessizce düşmez).
  if (findings.length > MAX_FINDINGS) {
    const head = findings.slice(0, MAX_FINDINGS - 1);
    const tail = findings.slice(MAX_FINDINGS - 1);
    const mergedSolutions = Array.from(new Set(tail.flatMap((f) => f.solutions_en ?? f.solutions_tr)));
    const fallbackFix = "Fix all remaining findings at their source";
    head.push({
      summary_tr: `Diğer ${tail.length} güvenlik bulgusu (birlikte ele alınacak)`,
      detail_tr: tail.map((f, i) => `${i + 1}. ${f.summary_tr}`).join("\n"),
      solutions_tr: mergedSolutions.length > 0 ? mergedSolutions : [fallbackFix],
      summary_en: `${tail.length} additional findings (handled together)`,
      solutions_en: mergedSolutions.length > 0 ? mergedSolutions : [fallbackFix],
      best_index: 0,
    });
    findings = head;
  }
  const head = findings[0];
  return {
    blocking,
    summary_tr: head.summary_tr,
    detail_tr: head.detail_tr,
    solutions_tr: head.solutions_tr,
    best_index: head.best_index,
    findings,
  };
}

/**
 * GÖSTERİM ÇEVİRİSİ (ANA KURAL, YZLLM 2026-07-18): analiz artık İngilizce üretir (_en = kaynak);
 * kullanıcıya gösterilecek _tr alanlarını TRANSLATOR doldurur. Yalnız _en'i olan ve henüz
 * çevrilmemiş (_tr === _en) alanlar çevrilir; cache aynı stringi bir kez çevirir. Herhangi bir
 * çeviri patlarsa false döner (caller BİR kez görünür not basar — sessiz fallback yok) ve _tr
 * EN orijinalinde kalır (içerik kaybolmaz, yalnız dili İngilizce kalır).
 */
export async function localizeFinding(
  config: MyclConfig,
  f: ErrorFinding,
  cache: Map<string, string>,
): Promise<boolean> {
  let ok = true;
  const toTr = async (en: string): Promise<string> => {
    const hit = cache.get(en);
    if (hit !== undefined) return hit;
    try {
      const r = await translate(config, en, "en-to-tr");
      cache.set(en, r.text);
      return r.text;
    } catch (e) {
      ok = false;
      log.warn("error-analysis", "gösterim çevirisi başarısız — EN gösterilecek", { error: String(e).slice(0, 120) });
      return en;
    }
  };
  if (f.summary_en && f.summary_tr === f.summary_en) f.summary_tr = await toTr(f.summary_en);
  if (f.detail_en && f.detail_tr === f.detail_en) f.detail_tr = await toTr(f.detail_en);
  if (f.solutions_en) {
    for (let i = 0; i < f.solutions_tr.length; i++) {
      if (f.solutions_tr[i] === f.solutions_en[i]) f.solutions_tr[i] = await toTr(f.solutions_en[i]!);
    }
  }
  return ok;
}

/** Snippet için okunacak bağlam satır sayısı (finding satırının etrafı). */
const CODE_SNIPPET_CONTEXT = 3;

/**
 * PROJE-KÖKÜ SINIRLI salt-okuma: finding'in code_ref'ine gerçek snippet'i ekler ("Kodu göster" popup'ı).
 * tool-handlers normalizeAndCheck deseni — dosya kök DIŞINDAysa veya okunamıyorsa `undefined` döner
 * (buton çıkmaz; fail-soft — kod gösterememek akışı bozmaz). Ön yüz dosyaya ASLA dokunmaz (snippet gömülür).
 */
async function resolveCodeRef(
  projectRoot: string,
  ref: CodeRef | undefined,
): Promise<CodeRef | undefined> {
  if (!ref || !ref.file) return undefined;
  try {
    const rootAbs = resolvePath(projectRoot);
    const abs = isAbsolute(ref.file) ? resolvePath(ref.file) : resolvePath(rootAbs, ref.file);
    // GÜVENLİK (mahkeme, YZLLM 2026-07-03): salt string/".." kontrolü YETMEZ — proje kökü İÇİNDEKİ bir symlink
    // kök DIŞINI gösterebilir (ör. SSH anahtarı). fs.realpath ile GERÇEK dosya kimliğini çöz + kök'ün realpath'ine
    // göre containment doğrula. realpath dosya yoksa throw → catch → undefined (fail-soft, buton yok).
    const rootReal = await fs.realpath(rootAbs);
    const absReal = await fs.realpath(abs);
    const rel = relPath(rootReal, absReal);
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return undefined; // kök dışı (symlink dahil) → buton yok
    const content = await fs.readFile(absReal, "utf8");
    const lines = content.split("\n");
    if (lines.length === 0) return undefined;
    const start = Math.min(Math.max(1, ref.startLine), lines.length);
    const end = Math.min(Math.max(start, ref.endLine), lines.length);
    const from = Math.max(1, start - CODE_SNIPPET_CONTEXT);
    const to = Math.min(lines.length, end + CODE_SNIPPET_CONTEXT);
    const snippet = lines
      .slice(from - 1, to)
      .map((ln, i) => `${String(from + i).padStart(4)} | ${ln}`)
      .join("\n");
    return { file: ref.file, startLine: from, endLine: to, snippet };
  } catch {
    return undefined; // okunamıyor → fail-soft
  }
}

/**
 * YZLLM 2026-07-03 (teker teker sor): TEK bir blocking finding'in özet mesajı + askq'sini emit eder, pending döner.
 * analyzeAndAskError'ın emisyon mantığının yeniden-kullanılabilir hali — bulgu-kuyruğunda finding[1..] için
 * (finding-queue advanceFindingQueue) çağrılır. Auto modda en iyi çözümü seçip askq açmaz (auto_selected_solution).
 */
export function emitBlockingFindingAskq(
  finding: ErrorFinding,
  opts: { phase: PhaseId; sig?: string; auto: boolean; rawDetail?: string },
): PendingErrorAnalysis {
  const { options } = buildErrorAnalysisAskq(finding.solutions_tr, true, { securityGate: true });
  const optionLabels = options.map((o) => (typeof o === "string" ? o : o.label));
  const id = `error_analysis_${randomUUID()}`;
  const msgDetail = finding.detail_tr ?? opts.rawDetail;
  const best = finding.solutions_tr[finding.best_index] ?? (opts.auto ? OPT_SOLVE : undefined); // prompt 271 eki: çözüm yoksa Faz 0 teşhisi
  if (opts.auto && typeof best === "string" && best.trim() !== "") {
    // Prompt 271: kendiliğinden seçim sohbete yazılmaz; kaydı çağıran (`emitQueuedFinding`) denetim kaydına yazar.
    return {
      id,
      phase: opts.phase,
      blocking: true,
      sig: opts.sig,
      options: optionLabels,
      solutions_tr: finding.solutions_tr,
      solutions_en: finding.solutions_en,
      code_ref: finding.code_ref,
      auto_selected_solution: best.trim(),
      fail_detail: (opts.rawDetail ?? finding.detail_tr ?? "").slice(0, 400),
    };
  }
  emitChatMessage(
    "assistant",
    `${finding.summary_tr}\nBu hata çözülmeden ilerlemek mümkün değil. Nasıl ilerleyelim?`,
    { detail: msgDetail, code_ref: finding.code_ref },
  );
  emitAskq({
    id,
    question: `Faz ${opts.phase} hatası — çözülmeden ilerlenemez. Nasıl ilerleyelim?`,
    options,
    // Güvenlik override (Kabul et, devam et) sunuluyor → KULLANICI-ONLY (composer metniyle cevaplanamaz).
    protected: askqOffersAcceptOverride(options),
  });
  return {
    id,
    phase: opts.phase,
    blocking: true,
    sig: opts.sig,
    options: optionLabels,
    solutions_tr: finding.solutions_tr,
    solutions_en: finding.solutions_en,
    code_ref: finding.code_ref,
    fail_detail: (opts.rawDetail ?? finding.detail_tr ?? "").slice(0, 400),
  };
}

// ───────── Prompt 275: isteğin sözleşmesi (onaylı şartname eski testten üstündür) ─────────
// CANLI KANIT (deneme 295, otopark-289): istek plaka aramasını "içeren"den "başlayan"a çevirdi; eski E2E testi "içeren"i
// bekliyordu, Faz 16 düştü; analiz kodu eski davranışa döndürmeyi önerdi ve onarım kullanıcının isteğini geri aldı. Faz 3'ün
// "changes" kaydı yoktu (etki `at_risk` diye yazılmıştı), yön kuralı analize hiç ulaşmadı. Kaynak etki kaydı değil, onaylı
// şartnamedir: düşen test istekten önce varsa ve isteğin onaylı ölçütleri varsa analiz ikisini birlikte görür.

/** Bölümün üst sınırı (ölçüt metinleri uzunsa liste görünür işaretle kesilir; kural korunur). */
export const REQUEST_CONTRACT_MAX_CHARS = 2500;
export const REQUEST_CONTRACT_RULE =
  "CONTRACT RULE: the approved acceptance criteria above are BINDING and outrank every test written before this request. " +
  "If a listed pre-request test fails because it asserts behavior one of these criteria changed, that TEST is obsolete: the " +
  "solution is to update that test's conflicting expectation to the criterion (MyCL asks the user before an old test changes). " +
  "NEVER propose reverting the app code to the old behavior, and never edit the spec. If the failing test asserts behavior no " +
  "criterion touches, it is a real regression: fix the app code.";

/** SAF: hata çıktısında geçen test dosyası yolları (yığına bağlı biçim yok: test yolu kalıbına uyan her sözcük; satır eki atılır). */
export function testFilesInOutput(output: string): string[] {
  const out = new Set<string>();
  for (const tok of output.match(/[\w@.\/\\-]+/g) ?? []) {
    const p = tok.replace(/\\/g, "/").replace(/^\.\//, "").replace(/[.-]+$/, "");
    if (p.includes(".") && !p.startsWith("/") && !p.startsWith("..") && isTestPath(p)) out.add(p);
  }
  return [...out].sort();
}

/** SAF: analiz bölümü. Ölçüt yoksa ya da düşen eski test yoksa boş (bölüm yalnız ikisi birlikteyken anlamlı). */
export function buildRequestContract(acs: readonly AcRecord[], preRequestTests: readonly string[]): string {
  if (acs.length === 0 || preRequestTests.length === 0) return "";
  let body =
    "\n\n## Request contract (the approved spec of THIS request)\n" +
    `Failing tests that existed BEFORE this request: ${preRequestTests.join(", ")}\n` +
    `Approved acceptance criteria of this request:\n${acs.map((a) => `- ${a.id}: ${a.statement}`).join("\n")}\n`;
  const room = REQUEST_CONTRACT_MAX_CHARS - REQUEST_CONTRACT_RULE.length;
  if (body.length > room) body = `${body.slice(0, room - REQUESTED_CHANGES_TRUNCATED.length - 1)}${REQUESTED_CHANGES_TRUNCATED}\n`;
  return body + REQUEST_CONTRACT_RULE;
}

/**
 * İmpure: düşen ve istek tabanında var olan testler + onaylı şartnamenin ölçütleri. Taban yoksa ya da şartname onaylı değilse
 * boş (bölüm eklenmez, analiz bugünkü gibi). Taban, düzeltme checkpoint'i değil isteğin tabanıdır ("istekten önce var olan").
 */
export async function requestContractFor(state: State, failDetail: string): Promise<string> {
  const files = testFilesInOutput(failDetail);
  if (files.length === 0) return "";
  const spec = await readApprovedSpec(state).catch(() => null);
  const acs = spec ? parseAcRecords(spec) : [];
  if (acs.length === 0) return "";
  const base = resolveWorkBase({ ...state, fix_checkpoint_ref: undefined });
  if (base.kind !== "iteration") return "";
  const old: string[] = [];
  for (const f of files) if ((await fileExistsAtRef(state.project_root, base.ref, f)) === true) old.push(f);
  return buildRequestContract(acs, old);
}

/** Pure: orkestratör analiz prompt'unu kur (test edilebilir). canInvestigate=false → API tek-atış (tool yok).
 *  projectFacts: proje-gerçekleri özeti (dil JS/TS, framework...) — ajan körüne karar vermesin. */
export function buildErrorAnalysisPrompt(
  errCtx: ErrorContext,
  canInvestigate = true,
  projectFacts?: string,
  /** Prompt 210: Faz 3 değişiklik bölümü (`requestedChangesContextForAgent`); boşsa istem bugünkü gibi. */
  changesSection?: string,
  /** Prompt 271: Türkçe kip (çevirmen yok) — bulgu metinleri Türkçe istenir; kapalıyken istem bugünkü gibi. */
  turkish = false,
): string {
  const text = [
    "You are MyCL Studio's orchestrator. A phase in the build pipeline just FAILED.",
    canInvestigate
      ? "Inspect the codebase (Read/Grep/Glob/Bash are available) to understand the failure,"
      : "Reason from the error message and raw detail below (no tools available — use the given evidence),",
    "then produce a short root-cause analysis and concrete next steps for the developer.",
    "",
    ...(projectFacts && projectFacts.trim()
      ? [
          projectFacts.trim(),
          "Use these facts: do NOT propose changes that contradict the project's nature (e.g. adding a tsconfig",
          "or TypeScript tooling to a JavaScript project). A tool that doesn't fit the project type is the TOOL's",
          "problem (skip it), not a project defect.",
          "",
        ]
      : []),
    `Failed phase: ${errCtx.phase}`,
    "Error message shown to the developer:",
    errCtx.message,
    ...(errCtx.detail && errCtx.detail.trim()
      ? ["", "Raw error detail:", errCtx.detail.slice(0, 4000)]
      : []),
    // YZLLM 2026-07-01 (FIX B): aynı hata tekrarladıysa önceki denemeleri ENJEKTE et → LLM aynı çözüme dönmesin.
    ...(errCtx.priorAttempts && errCtx.priorAttempts.length
      ? [
          "",
          "PREVIOUS ATTEMPTS for THIS SAME failure (already applied, but the gate STILL fails — so the root",
          "cause is NOT what these changed). DO NOT re-propose them:",
          ...errCtx.priorAttempts.map((s) => `- ${s}`),
          ...(errCtx.securityGate
            ? ["Find a DEEPER root cause OR a genuinely DIFFERENT approach. Repeating a fix that already failed is the wrong move."]
            : [
                "Find a DEEPER root cause OR a genuinely DIFFERENT approach. Critically: could this finding be",
                "INTENTIONAL / by-design (e.g. a dev-only seeded credential a test/review harness needs, a marker the",
                "spec asked for)? If so, it is a FALSE-POSITIVE — say so and recommend the user ACCEPT it (document it),",
                "NOT re-fix it. Repeating the same fix that already failed is the wrong move.",
                // Prompt 283 (deneme 302): "tasarım gereği kabul et, ürün koduna dokunma" seçeneği kırık testi kalıcı bırakıyordu.
                "Accepting is NEVER an option while a TEST still fails: it would leave a broken test. If the failing test is",
                'what is wrong, that is fault "test" (the test is rewritten from the approved criteria), not an acceptance.',
              ]),
        ]
      : []),
    // Prompt 271 eki (Ümit: "bütün legal yaklaşımları düşünecek. en yüksek olasılığa göre sıralayacak. sıra sıra dener"):
    // güvenlik bulgusu kabul edilemez; MyCL listeyi sırayla dener, her denemeden sonra kapı yeniden ölçülür.
    ...(errCtx.securityGate ? SECURITY_APPROACHES_RULE : []),
    ...(changesSection
      ? [
          "",
          changesSection.trim(),
          "Your solutions MUST NOT revert the listed change: never propose bringing back the OLD form of a listed behavior.",
        ]
      : []),
    "",
    "Decide whether this error is BLOCKING (the pipeline genuinely cannot proceed",
    "until it is resolved) or NON-BLOCKING (work could continue and the fix queued).",
    "",
    "Emit EXACTLY ONE JSON object as the LAST thing in your reply, no other JSON.",
    "If the failure contains MULTIPLE DISTINCT problems (e.g. a SQL-injection in a search screen, seeded test",
    "passwords, and a vulnerable 3rd-party calendar dependency = 3 DISTINCT problems), emit ONE `findings` entry",
    "per DISTINCT problem — GROUP related low-level results into a single finding (3 problems, NOT 20 separate",
    "semgrep lines). If there is only ONE problem, `findings` has exactly ONE entry.",
    '{"kind":"error_analysis","blocking":<true|false>,"findings":[{"summary_en":"<1-2 SHORT plain-language sentences IN ENGLISH: what broke, in human terms — NO file paths, line numbers, or code>","detail_en":"<fuller technical explanation IN ENGLISH (file/line/code OK) — shown ONLY on demand via Details; PREFER filling it for a code-level failure; use \"\" only for a pure environment error>","solutions_en":["<a SHORT plain-language DIRECTION IN ENGLISH — a few words, NOT a full patch, no line numbers/code/endpoint paths>","<option 2>"],"best_index":<0-based index of the solution YOU would apply>,"fault":"<app|test>","test_file":"<repo-relative path of the wrong test file when fault is test, else \"\">","code_ref":{"file":"<repo-relative path this finding is about>","startLine":<1-based line>,"endLine":<1-based end line>}}]}',
    "",
    "`code_ref` is OPTIONAL per finding: include it ONLY when the finding points to a SPECIFIC place in the",
    "project's source (so the developer can press \"Kodu göster\"). OMIT `code_ref` for findings with no single",
    "code location (e.g. a dependency CVE from npm-audit). Do NOT include a snippet — MyCL fills it from disk.",
    "",
    ...FAULT_RULE,
    "",
    ANALYSIS_LANGUAGE_RULE_EN,
    ANALYSIS_TRANSLATOR_LINE_EN,
    "summary_en = the PLAIN essence for a non-technical reader (no file:line, no code). detail_en = the technical",
    "detail (file/line/code allowed — shown only on demand); if none, use \"\". Each solution is a distinct SHORT",
    "DIRECTION (a few words — not a restatement of the error, not a full patch/step-by-step). Up to 6 solutions per finding (see solutions_en below).",
    'Do NOT include a "queue it" / "re-analyze" option — MyCL adds those automatically.',
    "",
    "DIAGNOSE THE ACTUAL ERROR, not generic causes. If a 'Spawn output' / 'actual error'",
    "is provided above, the root cause is IN THAT OUTPUT — read it. Common classes:",
    "- 'argument list too long' / E2BIG → the ENVIRONMENT (shell env too large), NOT the",
    "  project. Fix: trim env / new shell — do NOT touch project code, deps, or ports.",
    "- 'command not found' / ENOENT → missing script or dependency, NOT a port issue.",
    "- 'EADDRINUSE' / port in use → port conflict (free the port / pick another).",
    "- the SAME failure persists after a fix → the cause is NOT what you changed; widen",
    "  the diagnosis (environment/external), do NOT repeat project-level edits.",
    "- Claude account/credit/usage-limit error ('credit balance too low', usage limit, billing/auth) → an",
    "  EXTERNAL provider/billing issue, NOT a code bug. Advise topping up Claude credit or waiting for the",
    "  subscription limit to reset. Do NOT retry a dead provider.",
    "GATE INTEGRITY: NEVER propose a solution that makes a gate pass by WEAKENING it — no deleting/skipping",
    "tests, loosening assertions, disabling lint rules, eslint-disable, lowering thresholds, or editing the",
    "gate/lint/tsconfig config to ignore the failure. Fix the underlying CODE so the gate passes honestly.",
    // Prompt 218 (deneme 218): analiz "karar notunu güncelle" çözümünü seçti; ajanlar `.mycl/`'e yazamadığı için düzeltme hiç uygulanamadı.
    "MyCL's own records under `.mycl/` (decision notes, spec, audit) are NOT writable by any agent and MyCL refreshes its",
    "decision notes itself at the end of the flow — NEVER pick a solution that edits a `.mycl/` file; if a test or check",
    "fails only because it reads one, that dependency is the defect (point it at the project's own files).",
    // Prompt 271 (Ümit: "bütün legal yaklaşımları düşünecek. en yüksek olasılığa göre sıralayacak"; "herşeye uygulanabilir").
    "solutions_en: list EVERY legitimate approach (up to 6), ordered from MOST to LEAST likely to make the gate pass",
    "honestly. MyCL applies best_index first, then the others in list order, re-running the gate after each one, and",
    "never retries an approach that already failed for this problem.",
    "best_index: pick the solution YOU would apply (correctness first, then lowest",
    "risk) — MyCL may AUTO-APPLY it without asking the user. RANK by reversibility &",
    "cost: cheap reversible code/config edits FIRST; slow/destructive actions (deleting",
    "node_modules, full reinstall, wiping caches) LAST and only if the error output",
    "clearly points to corrupted deps. Prefer fixes MyCL can execute over manual ones.",
    "",
    VERIFY_BEFORE_CLAIM, // YZLLM 2026-06-12: kök-neden bir HİPOTEZDIR — doğrulamadan fix uygulama (yanlış-fix önle).
    "",
    DECISION_PRINCIPLES, // Parça 3: no-silent-fallback / kuşkuda-fail-closed / correct-by-construction (YZLLM gibi karar).
    USER_FACING_CLARITY_RULE, // YZLLM 2026-06-30: summary_tr sade/insan-odaklı, detay detail_tr'ye, çözümler kısa yön.
  ].join("\n");
  return turkish ? turkishAnalysisPrompt(text) : text;
}

/**
 * Prompt 283 (denemeler 297, 301, 302): analiz "uygulama doğru, test yanlış" diyordu ama bu yalnız metindeydi; onarım yolu
 * yine de uygulamayı ya da testi rastgele değiştirip geri alıyordu. Sonuç artık yapıda: `fault` (app | test) ve `test_file`.
 */
export const FAULT_RULE: readonly string[] = [
  'fault (REQUIRED per finding): "app" when the product code is wrong; "test" when the failing TEST is wrong — it asserts',
  "something the approved acceptance criteria do not say, or checks a criterion the wrong way (e.g. an element that CSS",
  "hides at the test's viewport). Decide from the approved criteria and the code, NOT from which side is easier to change.",
  'When fault is "test": put the wrong test file in test_file, and every solution changes ONLY that test (rewritten from',
  "the approved criteria; every criterion it checks stays checked) — never the product code, never deleting or skipping it.",
  // Prompt 290 (deneme 313): Faz 16'da genel bir kalite denetimi (erişilebilirlik, WCAG `scrollable-region-focusable`) isteğin
  // değiştirmediği bir tabloda düştü; analiz düşen testi görmeden "test" dedi. Genel kalite denetimi ölçüt dışı sayılmaz.
  "A test that checks a general product quality rule (accessibility/WCAG such as an axe scan, console errors, broken links,",
  'security headers) and fails on a real defect is fault "app", even where this request changed nothing: fix the product',
  "so the check passes. Never loosen the rule, exclude the element, raise a threshold or skip the test. If it passed in",
  "earlier runs, say what differs now (data accumulated by earlier tests, a view that only renders with enough data, viewport).",
];

const SECURITY_APPROACHES_RULE = [
  "",
  "SECURITY GATE: this is a security finding. It can NEVER be accepted, waived or deferred — it passes only when the",
  "re-run scan is genuinely clean, so every approach in `solutions_en` must truly remove the finding. NOT legitimate",
  "(never list): accepting the finding, suppression comments, ignore/allow lists, baseline files, disabling or narrowing",
  "the scanner, deleting or skipping a test, deleting the file that carries the finding without replacing what it did.",
];

const ANALYSIS_LANGUAGE_RULE_EN = "Rules: summary_en, detail_en, and every solutions_en entry MUST be in English — NEVER write Turkish.";
const ANALYSIS_TRANSLATOR_LINE_EN = "A SEPARATE translator renders Turkish for the user; you must not translate yourself.";
const ANALYSIS_LANGUAGE_RULE_TR =
  "Rules: summary_en, detail_en, and every solutions_en entry MUST be written in TURKISH (keep the field names as they are) — " +
  "there is NO translator in this mode; the user reads these texts directly, including the solutions shown as answer options.";

/**
 * SAF (prompt 271, Ümit: "mycl in kendisi ile ilgili soru sormaması gerekiyor"): kapı düşüşünün onarım kararını MyCL kendisi
 * verir mi. Kendi ürettiği projede her zaman; yabancı (entegre) projede yalnız "Oto-cevap" açıkken (kod değiştiren karar orada
 * kullanıcıda). "Oto-cevap"ın başka sorulardaki anlamı değişmez.
 */
export function selfRepairAllowed(autoAnswer: boolean, origin: string | undefined): boolean {
  return autoAnswer || origin !== "foreign";
}

/**
 * SAF (prompt 283): seçilen çözümün ait olduğu bulgu (çözüm metni o bulgunun listesinde). Serbest metin cevap hiçbir bulguya
 * ait değildir (undefined): yapısal hüküm yalnız seçimin kendi bulgusundan okunur, öteki bulgunun hükmü seçimi ezmez.
 */
export function findingOfSelection(findings: readonly ErrorFinding[] | undefined, sel: string, selEn: string): ErrorFinding | undefined {
  return findings?.find((f) => f.solutions_tr.includes(sel) || (f.solutions_en?.includes(selEn) ?? false));
}

/** SAF (prompt 283): `error-analysis` kaydına analizin yapısal hükmü (ilk bulgu); hüküm yoksa boş (kayıt bugünkü gibi). */
export function faultAuditTag(findings: readonly ErrorFinding[]): string {
  const f = findings[0];
  if (!f?.fault) return "";
  return f.fault === "test" && f.test_file ? ` fault=test test_file=${f.test_file.slice(0, 160)}` : ` fault=${f.fault}`;
}

/** Prompt 271: kendiliğinden onarımın sonucu. "bekliyor" = seçildi, kapı henüz yeniden ölçülmedi. */
export type AutoRepairResult = "bekliyor" | "tuttu" | "tutmadı";

/**
 * SAF (prompt 271): kendiliğinden seçilen onarımın denetim kaydı ayrıntısı (`error-analysis` olayı; faz kaydın `phase` alanında).
 * Sohbete yazılmayan her şey burada: hatanın özeti, seçilen çözüm, değerlendirilen öteki çözümler, sonuç. `auto_selected=true`
 * başı bugünkü kayıtla aynı kalır.
 */
export function autoRepairAuditDetail(r: {
  head?: string;
  summary: string;
  chosen: string;
  others: readonly string[];
  result: AutoRepairResult;
}): string {
  const one = (s: string, max: number) => s.replace(/\s+/g, " ").trim().slice(0, max);
  return [
    `auto_selected=true sonuç=${r.result}${r.head ? ` ${r.head}` : ""}`,
    `özet: ${one(r.summary, 300) || "—"}`,
    `seçilen: ${one(r.chosen, 300)}`,
    `öteki: ${r.others.length > 0 ? r.others.map((o) => one(o, 160)).join(" ; ") : "—"}`,
  ].join(" | ");
}

/**
 * SAF (prompt 271, deneme 292): Türkçe kipte çevirmen atlanır (`translate` metni aynen döndürür), ama istem bulgu metinlerini
 * "İngilizce yaz, çevirmen Türkçeleştirir" diye istiyordu; model alan kuralına uydu, seçenekler kullanıcıya İngilizce çıktı.
 * Türkçe kipte çelişen satırlar Türkçe isteyen satırla değişir (kaynakta doğru; sonradan düzeltme yok).
 */
export function turkishAnalysisPrompt(prompt: string): string {
  return prompt
    .replaceAll(" IN ENGLISH", " IN TURKISH")
    .replace(`${ANALYSIS_LANGUAGE_RULE_EN}\n${ANALYSIS_TRANSLATOR_LINE_EN}`, ANALYSIS_LANGUAGE_RULE_TR);
}

/**
 * Prompt 64: analiz çağrısı sağlayıcıya AĞ üzerinden ulaşılamadığı için düştü. `fail` (→ "kaydet + devam", iş deneme sayılır,
 * iterasyon durumu sıfırlanır) DEĞİL; çağıran var olan erişim beklemesini (`armLlmOutageWait`) kurar, ilerleme korunur.
 */
export interface ErrorAnalysisProviderUnreachable {
  providerUnreachable: true;
  detail: string;
}

/** SAF (prompt 64): analiz çağrısının hata metni → kalıcı (kredi/yetki), ağdan ulaşılamıyor ya da olağan başarısızlık. */
export function analysisFailureKind(errText: string): "permanent" | "unreachable" | "fail" {
  if (isApiAccountError(errText)) return "permanent";
  if (isProviderUnreachable(errText)) return "unreachable";
  return "fail";
}

/** Tip koruyucu: hata analizi sonucu "sağlayıcıya ulaşılamıyor" mu. */
export function isAnalysisProviderUnreachable(x: unknown): x is ErrorAnalysisProviderUnreachable {
  return !!x && typeof x === "object" && (x as { providerUnreachable?: unknown }).providerUnreachable === true;
}

/**
 * IMPURE: hatayı orkestratör rolüyle analiz et, UI'a özet + askq bas, runtime
 * pending eşlemesi için kaydı döndür. NON-BLOCKING — askq açar, ana akışı
 * kilitlemez. Fail-closed: claude hatası / blok üretilememesi → görünür hata
 * mesajı + audit + null (caller askq açmaz, sessiz fallback YOK).
 *
 * Backend-aware (2026-06-10): orkestratör cli → runClaudeCli (araştırmalı); api → Anthropic SDK
 * tek-atış triage (tool yok; derin araştırmayı seçilen fix downstream yapar). İkisi de aynı JSON'u üretir.
 *
 * @returns PendingErrorAnalysis (caller runtime.pendingErrorAnalysis'e yazar), sağlayıcıya ağdan ulaşılamadıysa
 *   `ErrorAnalysisProviderUnreachable` (çağıran erişim beklemesi kurar; prompt 64) ya da analiz başarısızsa null.
 */
export async function analyzeAndAskError(
  state: State,
  config: MyclConfig,
  errCtx: ErrorContext,
  opts?: {
    /**
     * 2026-06-10 (YZLLM): true → askq AÇMA; ajanın best_index çözümünü auto_selected_solution
     * olarak döndür (failPhase otomatik route eder). Çözüm üretilemediyse askq'ya düşer.
     * "Kabul et, devam et" (güvenlik override) ASLA otomatik seçilmez — o hep insan kararı.
     */
    autoResolve?: boolean;
  },
): Promise<PendingErrorAnalysis | ErrorAnalysisProviderUnreachable | null> {
  const unreachable = async (detail: string): Promise<ErrorAnalysisProviderUnreachable> => {
    await appendAudit(state.project_root, {
      ts: Date.now(),
      phase: errCtx.phase,
      event: "error-analysis-provider-unreachable",
      caller: "mycl-orchestrator",
      detail: detail.slice(0, 200),
    }).catch(() => {});
    return { providerUnreachable: true, detail };
  };
  const fail = async (msg: string, detail: string): Promise<null> => {
    // Görünür hata (sadece log.warn değil) — fail-closed.
    emitChatMessage("error", `⚠️ ${msg}`);
    await appendAudit(state.project_root, {
      ts: Date.now(),
      phase: errCtx.phase,
      event: "error-analysis-failed",
      caller: "mycl-orchestrator",
      detail: detail.slice(0, 200),
    }).catch(() => {});
    return null;
  };
  // KALICI sağlayıcı-yok (kredi/yetki): analizin KENDİSİ de bir sağlayıcı ister → "tekrar analiz" hep aynı
  // hatayı verir → SONSUZ DÖNGÜ (canlı bug). Döngüyü kır: net durum mesajı + yalnız "kaydet + devam" askq'sı
  // (Çöz/Tekrar-analiz YOK). Sağlayıcı (kredi/abonelik) dönünce iş listesinden tekrar denenir.
  const failPermanent = async (provDetail: string): Promise<PendingErrorAnalysis> => {
    const id = `error_analysis_${randomUUID()}`;
    const blocking = !!errCtx.securityGate;
    const { options } = buildErrorAnalysisAskq([], blocking, {
      securityGate: errCtx.securityGate,
      permanentNoProvider: true,
    });
    const optionLabels = options.map((o) => (typeof o === "string" ? o : o.label));
    const detail = `Anthropic kredisi/limiti tükendi — kredi yükleyin VEYA abonelik limitinin açılmasını bekleyin; ` +
      `sonra iş listesinden tekrar denenir.`;
    emitChatMessage(
      "assistant",
      `⛔ Faz ${errCtx.phase} hata analizi YAPILAMADI: ${detail} ` +
        `Bu bir ortam sorunu, kod hatası değil — "tekrar analiz" hep aynı hatayı verir. İşi kaydedip devam et.`,
    );
    emitAskq({
      id,
      question: `Faz ${errCtx.phase}: hata analizi yapılamadı (sağlayıcı tükendi). Ne yapalım?`,
      options,
      protected: askqOffersAcceptOverride(options), // güvenlik override sunuluyorsa → KULLANICI-ONLY
    });
    await appendAudit(state.project_root, {
      ts: Date.now(),
      phase: errCtx.phase,
      event: "error-analysis-no-provider",
      caller: "mycl-orchestrator",
      detail: provDetail.slice(0, 200),
    }).catch(() => {});
    return {
      id,
      phase: errCtx.phase,
      blocking,
      options: optionLabels,
      solutions_tr: [],
      // Analiz yapılamadı ama GERÇEK hata elimizde — "ertele" seçilirse iş metnine kanıt olarak girer.
      fail_detail: (errCtx.detail ?? errCtx.message ?? "").slice(0, 400),
    };
  };
  try {
    // Hata analizi ORKESTRATÖR rolüdür. Backend'e göre: cli → araştırmalı (Read/Grep/Bash);
    // api → tek-atış triage (YZLLM 2026-06-10 "bunu çözmüştük" — API modunda da çalışmalı).
    // Tek-atışta derin araştırmayı SEÇİLEN FİX downstream (Faz 0 / SDK) yapar → triage hızlı + yeterli.
    // YZLLM 2026-06-12: hata-analizi orkestratör BEYİN rolü → merdiven-dışı strong tier (Opus 4.8). Düşük
    // modelde gerçek testleri okumadan kök-neden uyduruyordu; strong + max ile sağlam akıl yürütme.
    const analysisModel = orchestratorModelId(config.selected_models);
    const useCli = backendForRole(config, "orchestrator") === "cli";
    // Proje-gerçeklerini ajana ver (YZLLM: "proje bilgisini cömertçe ver → daha iyi yanıt"; ajan JS/TS bilsin).
    const facts = await buildProjectFacts(state.project_root).catch(() => null);
    const factsSummary = facts?.summary;
    const contract = await requestContractFor(state, errCtx.detail ?? ""), changesSection = requestedChangesContextForAgent(state) + contract;
    // CANLI BUG (YZLLM 2026-07-21 ekran: şerit "boşta" derken orkestratör analiz ediyordu): eskiden tek-atış
    // emitChatMessage'dı → API yolunda (Anthropic SDK, withClaudeStreamBanner YOK) hiç çalışan-banner yayılmıyor
    // → ActivityBar runningLabel=null görüp 1-3 dk boyunca "boşta" sanıyordu. Kurulu desen (emitPhaseRunning,
    // örn. "🔎 Soru cevaplanıyor…") ile STICKY banner: hem şerit "çalışıyor" gösterir hem heartbeat "Ns sürüyor".
    // Alttaki finally emitPhaseIdle GARANTİ kapatır (banner sızıntısı yok). CLI yolunun withClaudeStreamBanner'ı
    // korunur (App generic-guard: bu spesifik banner'ı ezmez/silmez).
    emitPhaseRunning("🔎 Hata analiz ediliyor (orkestratör)…");
    let analysisText: string;
    if (useCli) {
      // Banner sızıntısı fix (2026-07-13): init→stop tek primitifte → analiz bittiğinde/patladığında banner temizlenir.
      const res = await withClaudeStreamBanner(
        { text: "cli-error-analysis", model: analysisModel, cwd: state.project_root },
        () => runClaudeCli({
        // Prompt 157: Türkçe kipte (çevirmen yok) bulgu metinleri Türkçe yazılır; kapalıyken istem aynen.
        systemPrompt: withReadOnlyProject(
          buildErrorAnalysisPrompt(errCtx, true, factsSummary, changesSection, isTurkishMode(config)) + (isTurkishMode(config) ? MAIN_AGENT_TURKISH_RULE : ""),
        ),
        userMessage: "Inspect the failure and emit the error_analysis JSON block now.",
        modelId: analysisModel,
        cwd: state.project_root,
        allowedTools: ["Read", "Grep", "Glob", "Bash"],
        disallowedTools: READ_ONLY_DISALLOWED_TOOLS, // salt-okunur hata analizi: yazma + alt-ajan yasak, Bash açık
        effort: strongTierEffortOrMax(config), // orkestratör beyin → güçlü sınıf eforu seçiliyse o, değilse en yüksek efor (prompt 213)
        onText: (t) => emitClaudeStream({ sub: "text", text: t }),
        observer: (tu) =>
          emitClaudeStream({ sub: "tool_use", tool_name: tu.name, tool_input: tu.input }),
        // idle-kill KAPALI (YZLLM 2026-06-18 — canlı Faz 8 derail KÖKÜ): Opus 4.8 max-efor düşünme
        // İÇERİĞİNİ varsayılan GİZLER → uzun sessiz düşünme `--include-partial-messages` ile bile
        // stdout satırı akıtmaz → sabit idle-timeout (eski 300s) meşru düşünmeyi YANLIŞ öldürüyordu
        // ("cli idle timeout 300000ms" → error-analysis fail → ana iş "düştü" → pipeline raydan çıktı,
        // kuyruktaki alt-işe saptı). Tek-atış analiz → idle yok.
        timeoutMs: 0,
        // Hang-timeout (YZLLM gate-fix #4, 2026-06-19): error-analysis bir TRIAGE — çoğu 1-3 dk'da biter.
        // 30dk default wall-clock hang için fazla uzun (canlı 44dk "model çalışıyor" donması). 15dk'ya sık:
        // derin araştırma+düşünme için bol, no-output hang'i 30→15dk'ya yarılar (idle yok, thinking ölmez).
        wallClockMs: 900_000,
        }),
      );
      if (res.usage) emitClaudeStream({ sub: "token_usage", usage: res.usage });
      if (!res.ok) {
        const et = String(res.error ?? "");
        // Kredi/yetki (kalıcı) → döngü-kıran dürüst failPermanent. Ağdan ulaşılamıyor → çağıran erişim beklemesi kurar
        // (prompt 64). Aksi → normal fail (reanalyze yardımcı olabilir).
        const kind = analysisFailureKind(et);
        if (kind === "permanent") return await failPermanent(et);
        if (kind === "unreachable") return await unreachable(et);
        return await fail("Hata analizi yapılamadı (claude hatası).", et);
      }
      analysisText = res.text;
    } else {
      // API yolu — Anthropic SDK tek-atış (tool yok; hata mesajı + detail'den triage).
      try {
        const { client, model } = resolveLlmClient(
          config,
          "orchestrator",
          config.api_keys.orchestrator ?? config.api_keys.main,
          analysisModel,
          { timeoutMs: 120_000 },
        );
        const response = await client.messages.create({
          model,
          max_tokens: 2048,
          system: buildErrorAnalysisPrompt(errCtx, false, factsSummary, changesSection, isTurkishMode(config)) + (isTurkishMode(config) ? MAIN_AGENT_TURKISH_RULE : ""),
          messages: [
            {
              role: "user",
              content:
                "Emit the error_analysis JSON block now, reasoning from the error message and detail provided.",
            },
          ],
        });
        analysisText = response.content
          .filter((c): c is Anthropic.TextBlock => c.type === "text")
          .map((c) => c.text)
          .join("\n");
      } catch (e) {
        const et = `${String(e)} ${(e as { constructor?: { name?: string } })?.constructor?.name ?? ""}`;
        const kind = analysisFailureKind(et);
        if (kind === "permanent") return await failPermanent(et);
        if (kind === "unreachable") return await unreachable(et);
        return await fail("Hata analizi yapılamadı (API hatası).", et);
      }
    }

    const analysis = parseErrorAnalysisBlock(analysisText);
    if (!analysis) {
      return await fail("Hata analizi bloğu üretilemedi.", "no valid {kind:error_analysis} block");
    }

    // YZLLM 2026-07-03 (Kodu göster): her finding'in code_ref'ine proje-kökü sınırlı GERÇEK snippet'i doldur
    // (okunamıyor/kök-dışı → undefined → o finding'de "Kodu göster" butonu çıkmaz). Kuyruğa da resolved gider.
    for (const f of analysis.findings) {
      f.code_ref = await resolveCodeRef(state.project_root, f.code_ref);
    }
    // GÖSTERİM ÇEVİRİSİ (ANA KURAL 2026-07-18): _en kaynak → _tr'yi translator doldurur. TÜM findings
    // burada çevrilir (kuyruk gösterimi senkron kalsın); kısa metinler + cache → maliyet küçük.
    {
      const trCache = new Map<string, string>();
      let allOk = true;
      for (const f of analysis.findings) {
        if (!(await localizeFinding(config, f, trCache))) allOk = false;
      }
      if (!allOk) {
        emitChatMessage("system", "🌐 Çevirmen şu an erişilemedi — bu hata analizi İngilizce gösteriliyor (içerik tam).");
        await appendAudit(state.project_root, {
          ts: Date.now(),
          phase: errCtx.phase,
          event: "error-analysis-translate-failed",
          caller: "mycl-orchestrator",
          detail: "en-to-tr gösterim çevirisi başarısız — EN gösterildi",
        }).catch(() => {});
      }
      // Üst-seviye ayna alanları head finding'ten TAZELE (çeviri sonrası).
      const head0 = analysis.findings[0]!;
      analysis.summary_tr = head0.summary_tr;
      analysis.detail_tr = head0.detail_tr;
      analysis.solutions_tr = head0.solutions_tr;
      analysis.best_index = head0.best_index;
    }
    const headCodeRef = analysis.findings[0]?.code_ref;

    // Güvenlik-baseline Unit 2: securityGate (blocking gate) → blocking'e zorla
    // (LLM "non-blocking" dese bile gate bloklayıcı; askq "Kabul et, devam et" sunar).
    const blocking = errCtx.securityGate ? true : analysis.blocking;
    const { options } = buildErrorAnalysisAskq(analysis.solutions_tr, blocking, {
      securityGate: errCtx.securityGate,
      // FIX A/D: döngü tükendiyse (manuel MANUAL_LOOP_MAX / oto AUTO_SOLVE_MAX) aynı çözümleri tekrar sunma;
      // kalıcı-kabul + park seçenekleri gelsin (failPhase errCtx.loopExhausted set eder).
      loopExhausted: errCtx.loopExhausted,
      allowPermanentAccept: errCtx.loopExhausted && !errCtx.securityGate,
    });
    const optionLabels = options.map((o) => (typeof o === "string" ? o : o.label));

    const id = `error_analysis_${randomUUID()}`;

    // 2026-06-10 (YZLLM: "kolayca çözebileceği şeyi bile soruyor — kendisi çözsün"):
    // autoResolve + somut çözüm varsa askq AÇILMAZ; en iyi çözüm otomatik seçilir,
    // failPhase aynı routing'i (handleAskqAnswer) otomatik sürer. Güvenlik override'ı
    // (Kabul et, devam et) hiçbir zaman otomatik seçilmez — auto yol hep ÇÖZMEYİ dener.
    // Prompt 271 eki: güvenlik kapısında çözüm üretilemediyse soru açılmaz; jenerik "Çöz" ile Faz 0 teşhis yolu denenir.
    const best = analysis.solutions_tr[analysis.best_index] ?? (opts?.autoResolve && errCtx.securityGate ? OPT_SOLVE : undefined);
    if (opts?.autoResolve && typeof best === "string" && best.trim() !== "") {
      // Prompt 271: kendiliğinden seçilen onarım sohbete yazılmaz (MyCL'in kendi işi, kullanıcıya yansımaz); özet, seçilen ve
      // öteki çözümler denetim kaydına gider (Test Mühendisi okur). Sonucu (tuttu/tutmadı) failPhase ve faz tamamlanması yazar.
      await appendAudit(state.project_root, {
        ts: Date.now(),
        phase: errCtx.phase,
        event: "error-analysis",
        caller: "mycl-orchestrator",
        detail: autoRepairAuditDetail({
          head: `blocking=${blocking} solutions=${analysis.solutions_tr.length} findings=${analysis.findings.length}${faultAuditTag(analysis.findings)}`,
          summary: analysis.summary_tr,
          chosen: best,
          others: analysis.solutions_tr.filter((_, i) => i !== analysis.best_index),
          result: "bekliyor",
        }),
      }).catch(() => {});
      return {
        id,
        phase: errCtx.phase,
        blocking, ...(contract ? { request_contract: contract } : {}),
        options: optionLabels,
        solutions_tr: analysis.solutions_tr,
        solutions_en: analysis.findings[0]?.solutions_en,
        auto_selected_solution: best.trim(),
        findings: analysis.findings,
        code_ref: headCodeRef,
      };
    }

    // ENTEGRE-MOD BİLGİLENDİRME (YZLLM 2026-07-08): "nasıl ilerleyelim?" (Çöz/…) SORULMADAN önce, bu düzeltmenin
    // EDD'den dokunacağı BELGELENMİŞ mevcut davranışı göster → kullanıcı "Çöz"ü bilerek seçer. Foreign + belgelenmiş
    // dokunulan davranış varsa; aksi sessiz (gürültü ekleme). Onay DEĞİL — kullanıcı yine mevcut askq ile karar verir.
    if (state.origin === "foreign") {
      const touchedMsg = await describeTouchedForFiles(
        state,
        config,
        analysis.findings.map((f) => f.code_ref?.file).filter((x): x is string => !!x),
      ).catch(() => undefined);
      if (touchedMsg) emitChatMessage("system", touchedMsg);
    }

    // UI'da SADE özet (orkestratör TR çıktısı). Teknik açıklama "Detay göster" ile açılır (detail_tr varsa).
    emitChatMessage(
      "assistant",
      blocking
        ? `${analysis.summary_tr}\nBu hata çözülmeden ilerlemek mümkün değil. Nasıl ilerleyelim?`
        : `${analysis.summary_tr}\nNasıl ilerleyelim?`,
      // FAIL-SAFE (mahkeme): detail_tr yoksa ham hata detayına düş → "Detay" hep içerikli (sessiz bilgi kaybı yok).
      { detail: analysis.detail_tr ?? errCtx.detail, code_ref: headCodeRef },
    );

    // askq emit → OS bildirimi mevcut askq yolundan OTOMATİK tetiklenir.
    emitAskq({
      id,
      question: blocking
        ? `Faz ${errCtx.phase} hatası — çözülmeden ilerlenemez. Nasıl ilerleyelim?`
        : `Faz ${errCtx.phase} hatası. Nasıl ilerleyelim?`,
      options,
      protected: askqOffersAcceptOverride(options), // güvenlik override (Kabul et/kalıcı) → KULLANICI-ONLY
    });

    await appendAudit(state.project_root, {
      ts: Date.now(),
      phase: errCtx.phase,
      event: "error-analysis",
      caller: "mycl-orchestrator",
      detail: `blocking=${blocking} solutions=${analysis.solutions_tr.length} findings=${analysis.findings.length}${faultAuditTag(analysis.findings)}`,
    }).catch((e) => log.error("error-analysis", "error-analysis audit yazılamadı (denetim izi eksik)", { error: String(e) }));

    return {
      id,
      phase: errCtx.phase,
      blocking, ...(contract ? { request_contract: contract } : {}),
      options: optionLabels,
      solutions_tr: analysis.solutions_tr,
      solutions_en: analysis.findings[0]?.solutions_en,
      findings: analysis.findings,
      code_ref: headCodeRef,
    };
  } catch (err) {
    // Hiçbir koşulda ana akışı bozma — ama GÖRÜNÜR + tanılanabilir (sessiz-fallback denetimi: iç fail()
    // ile aynı seviye). log.warn→log.error + hata detayını mesaja kat + audit'e yaz (müfettiş trajectory'si görsün).
    log.error("error-analysis", "analyzeAndAskError beklenmedik hata (non-fatal)", err);
    emitChatMessage("error", `⚠️ Hata analizi beklenmedik bir nedenle yapılamadı: ${String(err).slice(0, 200)}`);
    await appendAudit(state.project_root, {
      ts: Date.now(),
      phase: errCtx.phase,
      event: "error-analysis-failed",
      caller: "mycl-orchestrator",
      detail: String(err).slice(0, 200),
    }).catch(() => {});
    return null;
  } finally {
    // Analiz bitti (başarı/erken-return/hata fark etmez) → çalışan-banner GARANTİ kapanır (sızıntı yok).
    // Sonuç askq açarsa ActivityBar zaten "senden cevap bekliyorum"a geçer; auto-resolve'da caller fix banner'ı açar.
    emitPhaseIdle();
  }
}

/** Prompt 255: güvenlik kapısının otomatik kabulü reddedildi (çözümleme okunamadı; kapı düşmüş kalır, kullanıcıya sorulur). */
export const SECURITY_AUTO_ACCEPT_REFUSED_EVENT = "security-auto-accept-refused";
