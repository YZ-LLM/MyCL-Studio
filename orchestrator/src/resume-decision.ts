// resume-decision — kesinti sonrası "baştan mı, kaldığı yerden mi?" kararı (SAF, test edilebilir).
//
// KÖK NEDEN (canlı cave kanıtı 2026-07-30): sağlayıcı kesintisinde pipeline duruyor, ama orphan
// uzlaştırması (reconcileAndDrainTasks) iterasyon durumunu KOŞULSUZ sıfırlıyordu
// (current_phase:1, intent_summary/spec_approved/needed_phases silinir). Erişim dönünce iş Faz 1'den
// yeniden başlıyor: niyet, brifing ve spec baştan üretiliyor. cave'de bu 23 kez oldu; Faz 1-4 toplam
// maliyetin ~%35'ini yedi ve hiçbir iş ilerlemedi.
//
// Ayrım net: TERMİNAL HATA (iş gerçekten çuvalladı) → durumu temizle, sonraki iş sıfırdan başlasın
// (bayat niyet/spec sonraki işe SIZMASIN — bu davranış 2026-07-03 mahkemesinde bilerek konuldu).
// KESİNTİ (sağlayıcı kapalı, bekliyoruz) → hiçbir şey çuvallamadı, yalnız duraklandı → durumu KORU.

import type { AgentAction } from "./orchestrator-agent/decision.js";
import type { State } from "./types.js";

/** Kesintide durum korunmalı mı? preserve=true ise çağıran state'i SIFIRLAMAZ ve resume bilgisini yazar. */
export function shouldPreserveIterationState(p: {
  /** llm-outage bekleme aktif mi (sağlayıcıya erişim yok, otomatik devam kurulu). */
  outageWaiting: boolean;
  /**
   * Kullanıcı BİLEREK başka bir faza yönlendirdi mi (sidebar'dan faz çalıştırma / açık talimat)?
   *
   * CANLI KANIT (cüzdan koşusu, 2026-09-17): Faz 7 koşarken Faz 5 istendi. Bu bir yönlendirmedir,
   * terminal hata DEĞİL — ama akış onu terminal hata sayıp iterasyon durumunu sıfırladı
   * (current_phase=1, intent_summary=undefined, spec_approved=false, iteration_started_at=undefined)
   * ve deneme sayacını tavana çıkardı. Sıfırlama artefaktı silmedi; artefakta giden TEK İŞARETÇİYİ
   * (iteration_started_at) sildi — o işaretçiyi Faz 5/8/9, düşman testi ve davranış onayı kapısı
   * birlikte okuduğu için beşi aynı anda körleşti. Hepsi tek satır uyarı bile çıkmadan oldu.
   */
  userRedirect?: boolean;
  /** İşin kesildiği faz. */
  currentPhase: number;
  /** Niyet üretilmiş mi (yoksa korunacak anlamlı ilerleme yok). */
  hasIntent: boolean;
  /** İterasyon başlangıç damgası — resume'da eşleşme anahtarı. */
  iterationStartedAt?: number;
}): { preserve: boolean; resumePhase?: number; resumeIterTs?: number; why: string } {
  // Kullanıcı yönlendirmesi ÜÇÜNCÜ durumdur: ne terminal hata ne sağlayıcı kesintisi. Kullanıcı
  // nereye gideceğini zaten söyledi; durumu silmek onun verdiği hedefi de siler.
  if (p.userRedirect) {
    return {
      preserve: true,
      resumePhase: p.currentPhase,
      ...(p.iterationStartedAt !== undefined ? { resumeIterTs: p.iterationStartedAt } : {}),
      why: "kullanıcı yönlendirmesi — terminal hata değil, iterasyon durumu korunuyor",
    };
  }
  if (!p.outageWaiting) {
    return { preserve: false, why: "kesinti yok — terminal hata: bayat durum sonraki işe sızmasın" };
  }
  if (!p.hasIntent || p.currentPhase <= 1) {
    return { preserve: false, why: "korunacak ilerleme yok (niyet üretilmemiş ya da Faz 1)" };
  }
  if (!p.iterationStartedAt) {
    return { preserve: false, why: "iterasyon damgası yok — resume doğrulanamaz, baştan güvenli" };
  }
  return {
    preserve: true,
    resumePhase: p.currentPhase,
    resumeIterTs: p.iterationStartedAt,
    why: `sağlayıcı kesintisi — Faz ${p.currentPhase} ilerlemesi korunuyor`,
  };
}

/** Bir kuyruk işi nasıl başlatılmalı. */
export type IterationStart =
  /** Bugünkü varsayılan: Faz 1'den yeni iterasyon. */
  | { kind: "fresh" }
  /** Güvenlik/pentest sistem işi: niyet bulgudan türetildiği için Faz 3'ten (mevcut davranış). */
  | { kind: "seeded"; startPhase: number }
  /** Kesintiden dönüş: kaldığı fazdan devam (niyet/spec korunmuş). */
  | { kind: "resume"; startPhase: number; note?: string };

/**
 * SAF: iş hangi modda başlatılmalı?
 *
 * resume YALNIZ çift anahtar tutarsa: (1) işte resume_phase var, (2) resume_iter_ts state'in AKTİF
 * iterasyon damgasıyla birebir aynı, (3) niyet hâlâ duruyor. Aksi halde bayat resume bilgisiyle yanlış
 * fazdan başlamaktansa baştan başlanır — ve bu GÖRÜNÜR not olarak söylenir (sessiz fallback yok).
 */
export function decideIterationStart(p: {
  task: { source?: string; from_phase?: number; resume_phase?: number; resume_iter_ts?: number; parent_id?: string };
  stateIterationStartedAt?: number;
  stateHasIntent: boolean;
}): IterationStart {
  const t = p.task;
  if (t.resume_phase !== undefined && t.resume_phase > 1) {
    const tsMatch = t.resume_iter_ts !== undefined && t.resume_iter_ts === p.stateIterationStartedAt;
    if (tsMatch && p.stateHasIntent) return { kind: "resume", startPhase: t.resume_phase };
    // Prompt 194: bayat resume'da iş parçası baştan (Faz 1) DEĞİL kendi başlangıç fazından koşar — Faz 1–2 üst işte yapıldı.
    if (t.parent_id !== undefined && t.from_phase !== undefined && t.from_phase > 1) {
      return { kind: "seeded", startPhase: t.from_phase };
    }
    return {
      kind: "fresh",
      // Not: çağıran bunu kullanıcıya söyler — "kaldığı yerden sürdürülemedi" sessiz kalmasın.
    };
  }
  // MEVCUT DAVRANIŞ (değişmedi): güvenlik sistem işi bulgudan türetilen niyetle Faz 3'ten başlar.
  // Prompt 194: iş parçası da öyle — niyet ve hassasiyet (Faz 1–2) üst işte yapıldı, parça kendi metniyle Faz 3'ten başlar.
  // Öteki kaynakların `from_phase`'i onları kaydırmaz (aşağıdaki regresyon kilidi aynen).
  if ((t.source === "security" || t.parent_id !== undefined) && t.from_phase !== undefined && t.from_phase > 1) {
    return { kind: "seeded", startPhase: t.from_phase };
  }
  return { kind: "fresh" };
}

/** SAF: resume denendi ama tutmadı mı (kullanıcıya görünür not gerekir)? */
export function resumeWasStale(p: {
  task: { resume_phase?: number; resume_iter_ts?: number };
  stateIterationStartedAt?: number;
  stateHasIntent: boolean;
}): boolean {
  if (p.task.resume_phase === undefined || p.task.resume_phase <= 1) return false;
  const tsMatch =
    p.task.resume_iter_ts !== undefined && p.task.resume_iter_ts === p.stateIterationStartedAt;
  return !(tsMatch && p.stateHasIntent);
}

// ── Prompt 232: kuyruğa dönüp yeniden başlayan iş aynı istektir ──
// Deneme damgası (`iteration_started_at`) her denemede yenidir: denetim kaydı pencereleri, `devs/_pending/<ts>` klasörü, mühürlü
// yapı planı, faz bütçesi ve yineleme başına sınırlar ona bağlıdır ve bugünkü gibi denemeye özgü kalır. İsteğe bağlı ölçüler
// (istek tabanı, gerçek uygulama doğrulamasının dosya adı, kullanıcı onayları) isteğin kimliğini kullanır.

type IdentityState = Pick<State, "iteration_started_at" | "request_identity">;

/**
 * SAF (prompt 232): denemenin istek kimliği. Kayıt bu denemenin değilse (`attempt_ts` ≠ `iteration_started_at`) bayattır: istek
 * damgası denemenin damgası, iş kimliği yok (bugünkü davranış). Kuyruğa dönüp yeniden başlayan işte damga ilk denemeninkidir.
 */
export function requestIdentityOf(s: IdentityState): { ts: number | undefined; taskId: string | undefined } {
  const r = s.request_identity;
  if (r && s.iteration_started_at !== undefined && r.attempt_ts === s.iteration_started_at) return { ts: r.ts, taskId: r.task_id };
  return { ts: s.iteration_started_at, taskId: undefined };
}

/**
 * SAF (prompt 232): iş kuyruğa dönerken kaydına yazılacak istek damgası — yalnız durum bu işin denemesine aitse (başka işin ya da
 * kuyruk dışı akışın kimliği taşınmaz). Yoksa undefined: kayıttaki damga değişmez.
 */
export function requestTsToCarry(s: IdentityState, taskId: string): number | undefined {
  const id = requestIdentityOf(s);
  return id.taskId === taskId ? id.ts : undefined;
}

/**
 * SAF (prompt 232): deneme başlarken istek kimliği. Kuyruk dışı akışta kimlik yok. Kuyruk işinin ilk denemesinde istek damgası
 * denemenin damgasıdır; kuyruğa dönüp yeniden başlayan işte (`requestTs`) ilk denemeninkidir. `adoptBase`: ilk denemenin istek
 * tabanı aranır (yeniden deneme ve durumda bu denemeye ait taban yok — damgayı silmeyen eski yolda taban zaten bu isteğindir).
 */
export function requestIdentityAtStart(p: {
  task?: { id: string; requestTs?: number };
  attemptTs: number;
  baseIsCurrent: boolean;
}): { identity: NonNullable<State["request_identity"]> | undefined; adoptBase: boolean } {
  if (!p.task) return { identity: undefined, adoptBase: false };
  const ts = p.task.requestTs ?? p.attemptTs;
  return {
    identity: { task_id: p.task.id, ts, attempt_ts: p.attemptTs },
    adoptBase: ts !== p.attemptTs && !p.baseIsCurrent,
  };
}

/**
 * SAF: "kaldığın yerden devam et" hangi noktadan başlamalı?
 *
 * `advanceToNextPhase(prev)` semantiği "prev fazından SONRAKİNE geç"tir. Faz 1 için prev=0 olur, ama
 * PHASE_TRANSITIONS[0] = null (Faz 0 pipeline dışı, tek başına çalışan hata ayıklama fazı) → döngü
 * HİÇBİR faz koşturmadan doğrudan pipeline sonuna düşer.
 *
 * CANLI KANIT (cüzdan koşusu, 2026-09-15): kullanıcı devam dedi; log aynı saniyede hem "Akış Faz
 * 1'ten devam ediyor" hem `pipeline_end` yazdı. Faz 2-17 hiç çalışmadı, üstelik özet "tamamlandı"
 * göründü. Aynı hata 2026-05-25'te `run_phase` yolunda düzeltilmiş, bu yolda düzeltilmemişti —
 * kararı saf bir fonksiyona taşımak iki yolun bir daha ayrışmasını engeller.
 */
export type ResumeEntry = { kind: "phase1" } | { kind: "advance"; from: number };

export function resumeEntryPoint(currentPhase: number): ResumeEntry {
  // Faz 1 (ve savunma olarak 1'in altı) advanceToNextPhase ile ifade EDİLEMEZ → Faz 1 doğrudan başlar.
  if (currentPhase <= 1) return { kind: "phase1" };
  return { kind: "advance", from: currentPhase - 1 };
}

// ───────── Prompt 256: faz sırası kapısı ─────────
// Ümit (2026-12-14): "fazları deterministik kod satırları gibi düşün. 2. satır çalışmadan 3. satır çalışamaz." Deneme 281'de
// Faz 2 düştü; seçilen düzeltme Faz 8'i başlattı (Faz 3-7 hiç koşmadı). İşin durumu "şu faza kadar kapandı" sayısını
// (`closed_through`) taşır; bir faz ancak sırası geldiyse başlar. Faz 0 (hata ayıklama) sıranın dışındadır.

/** Kapıya takılan faz isteği (istenen faz, kapanan son faz, düşülen faz, çağıran). */
export const PHASE_ORDER_REDIRECT_EVENT = "phase-order-redirect";
/** Hata onarım yönlendiricisi düzeltmeyi kapanmamış bir fazın ötesinde başlatmadı; düşen faz yeniden çalışır. */
export const FIX_ROUTE_REFUSED_EVENT = "fix-route-refused";
/** Prompt 257: "Faz 0 ya da altı kapandı, sıradakine geç" isteği reddedildi (döngüye girilmedi, akış sonu koşmadı). */
export const PHASE_ADVANCE_REFUSED_EVENT = "phase-advance-refused";
/** Prompt 257: akış döngüsü Faz 17 dışında bir fazdan sonra sıradaki fazı bulamadı; akış sonu koşmadı. */
export const FLOW_END_REFUSED_EVENT = "flow-end-refused";

/** Faz girişi: "şu fazı çalıştır" (`start`) ya da "şu faz kapandı, sıradakine geç" (`closed`). */
export type PhaseEntryRequest = { kind: "start" | "closed"; phase: number };
export type PhaseEntryDecision =
  /** Geçer: akış döngüsü `from` fazından sonrakini çalıştırır (PHASE_TRANSITIONS[from]). */
  | { ok: true; from: number }
  /** Prompt 257: Faz 1 başlatma isteği — döngü Faz 1'i çalıştıramaz (`PHASE_TRANSITIONS[0] = null`); Faz 1 kendi yolundan koşar. */
  | { ok: true; phase1: true }
  /** Takılır: istenen faz sırası gelmemiş; akış kapanmamış ilk fazdan (`start`) sürer. */
  | { ok: false; start: number };

/** SAF: kapanan son faz sayısını güvenli aralığa çeker (0 = hiçbir faz kapanmadı, 17 = akış sonu). */
export function clampClosedThrough(n: number | undefined): number {
  if (typeof n !== "number" || !Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(17, Math.floor(n)));
}

/**
 * SAF (prompt 256): giriş kuralı — Faz N ancak `N ≤ closed_through + 1` ise başlar. "X kapandı" çağrısı da sırayı atlayamaz
 * (`X ≤ closed_through + 1`). Geri dönüş (`N ≤ closed_through`) serbesttir. Takılan istek akışı `closed_through + 1`'den
 * yürütür. Faz 0 ve altı sıranın dışındadır (bugünkü davranış: dokunulmaz). Prompt 257: Faz 1 başlatma isteği her zaman Faz 1'i
 * çalıştırır (`phase1`); 1 ve üstü bir faz için karar hiçbir zaman `from: 0` değildir.
 */
export function phaseEntryDecision(req: PhaseEntryRequest, closedThrough: number | undefined): PhaseEntryDecision {
  const ct = clampClosedThrough(closedThrough);
  if (req.phase <= 0) return { ok: true, from: 0 };
  if (req.kind === "start" && req.phase === 1) return { ok: true, phase1: true };
  if (req.phase <= ct + 1) return { ok: true, from: req.kind === "start" ? req.phase - 1 : req.phase };
  return { ok: false, start: ct + 1 };
}

/**
 * SAF (prompt 256): akış döngüsü `cur` fazından sonrakine geçerken sayının yeni değeri. Döngünün başında `cur` kapanmış fazdır
 * (denetçi tamam döndü, sırası gelince kayıtla atlandı ya da kabul edilip geçildi); sıradakinden ileri bir değer sayıyı
 * büyütmez (kapı onu zaten girişte durdurur). Geri dönüş sayıyı düşürmez.
 */
export function closedThroughAfter(closedThrough: number | undefined, cur: number): number {
  const ct = clampClosedThrough(closedThrough);
  return cur >= 1 && cur === ct + 1 ? Math.min(17, cur) : ct;
}

/**
 * SAF (prompt 256): durum dosyasında sayı yoksa (eski proje) bir kez türetilir. Kuşkuda geride kalınır: gösterge fazından bir
 * önceki faz kapanmış sayılır (akışın bittiği durum dosyasından bilinemez; Faz 17'deki proje 16 sayılır, Faz 17 sırası gelince
 * yeniden ölçülür).
 */
export function deriveClosedThrough(currentPhase: number | undefined): number {
  if (typeof currentPhase !== "number" || !Number.isFinite(currentPhase)) return 0;
  return clampClosedThrough(currentPhase - 1);
}

/**
 * SAF (prompt 256): hata onarım yönlendiricisinin hedef fazı (`ui-only` Faz 5 rötuşu, `backend-only` Faz 8 düzeltme kipi;
 * öteki planlar yeni istektir, hedef faz yoktur). Hedef kapanmamış bir fazın ötesindeyse (`hedef > closed_through + 1`) düzeltme
 * yükü kurulmaz; düşen faz (`closed_through + 1`) yeniden çalışır.
 */
export function fixRouteGate(
  kind: string,
  closedThrough: number | undefined,
): { ok: true; target: number | null } | { ok: false; target: number; rerun: number } {
  const target = kind === "ui-only" ? 5 : kind === "backend-only" ? 8 : null;
  if (target === null) return { ok: true, target: null };
  const d = phaseEntryDecision({ kind: "start", phase: target }, closedThrough);
  return d.ok ? { ok: true, target } : { ok: false, target, rerun: d.start };
}

/**
 * SAF (2026-11-28, ekransız deneme koşusu 32): bir faz düştüğünde kurulu kullanıcı durdurması bu düşüşe mi ait?
 *
 * KANIT: Faz 9 çalışırken orkestratör `run_phase` (Faz 9) verdi → durdurma bayrağı ve "Faz 9'dan devam" kuruldu. Faz 9
 * durmadı, normal bitti; bayraklar yalnız `failPhase` içinde tüketildiği için kurulu kaldı. 11 dakika sonra Faz 10'un
 * regresyon düşüşü "sen yönlendirdin" sayıldı ve akış Faz 9'a döndü (kullanıcı bir şey yazmamıştı).
 *
 * KURAL: durdurma, durdurulan fazın (`abortedPhase`) kendi düşüşüne aittir. Başka fazın düşüşü → "stale" (bayraklar
 * atılır, düşüş normal işlenir). Durdurulan faz bilinmiyorsa (`null`, ör. faz denetleyicisi dışı bir iş) → eski davranış.
 */
export function decideUserAbortOnFail(p: {
  flag: boolean;
  abortedPhase: number | null;
  failedPhase: number;
}): "none" | "redirect" | "stale" {
  if (!p.flag) return "none";
  if (p.abortedPhase === null || p.abortedPhase === p.failedPhase) return "redirect";
  return "stale";
}

/** SAF: biten faz, kurulu durdurmanın hedefi mi? Evet → durdurma tutmadı (faz normal bitti), bayraklar atılmalı. */
export function userAbortOutlivedPhase(p: { flag: boolean; abortedPhase: number | null; completedPhase: number }): boolean {
  return p.flag && p.abortedPhase !== null && p.abortedPhase === p.completedPhase;
}

/**
 * SAF (2026-11-28, ekransız deneme koşusu 33): Faz 0 düzeltmesinin hangi yoldan uygulanacağı.
 *
 * KURAL: düşen faz Faz 5 ise (error-analysis akışı) `backend-only` etiketi rötuş kipine (`ui-only`) çevrilir.
 * `backend-only` Faz 8'den başlar; Faz 5'in kapısı (CSP taraması, bağımlılık kurulumu, uygulamanın açılması) ve Faz 6
 * incelemesi hiç yeniden koşmazdı. Rötuş kipi Faz 5'i koşar ve paket bildirimi (ör. `package.json`) Faz 5'in kapsamındadır.
 * Öteki etiketler ve öteki fazlar değişmez (`full-stack` zaten Faz 1'den başlar).
 */
export function fixRouteKind<K extends string>(planned: K, fromFailedPhase: number | undefined): K | "ui-only" {
  if (fromFailedPhase === 5 && planned === "backend-only") return "ui-only";
  return planned;
}

/**
 * SAF (2026-11-28, prompt 46; koşu 47): geç bir fazın (10+) hata analizinden gelen düzeltmesinden sonra hangi fazlar
 * ATLANIR (ana geçişte bu iterasyonda zaten tamamlandılar). Koşu 47'de iki dakikalık düzeltme 45 dakika sürdü: akış
 * Faz 9 risk incelemesini (ve ui-only'de Faz 7-8'i) baştan yürüdü; risk incelemesi her geçişte yeni risk buldu.
 *  - `backend-only` (Faz 8 düzeltme kipi) → [9]
 *  - `ui-only` (Faz 5 rötuşu → Faz 6 incelemesi AYNEN, kural 9) → [7, 8, 9]
 *  - düşen faz < 10, hata analizinden gelmeyen düzeltme (kullanıcı hata bildirimi), `full-stack`/yeni iterasyon → []
 * Kesin kapılar (10-16) her durumda yeniden koşar; düşen fazın kapısı da böylece yeniden ölçülür.
 */
export function fixReturnSkips(input: {
  kind: string;
  failedPhase: number | undefined;
  fromErrorAnalysis: boolean;
  /** Bu iterasyonda TEMİZ tamamlanmış fazlar; verilirse yalnız bunlar atlanır (kanıtsız atlama yok). */
  completedInIteration?: ReadonlySet<number>;
}): number[] {
  if (!input.fromErrorAnalysis || input.failedPhase === undefined || input.failedPhase < 10) return [];
  const base = input.kind === "backend-only" ? [9] : input.kind === "ui-only" ? [7, 8, 9] : [];
  const done = input.completedInIteration;
  return done ? base.filter((p) => done.has(p)) : base;
}

/**
 * SAF (prompt 46): ana döngü bu fazı düzeltme dönüşü olarak atlamalı mı? İşaret yalnız KENDİ iterasyonunda ve atlanacak
 * son fazdan önce geçerlidir; bayat işaret (başka iterasyon) ya da tüketilmiş işaret (son atlanacak fazı geçti) hiçbir
 * zaman faz atlatmaz. Döner: "skip" | "consume" (işareti temizle, fazı koş) | "keep" (işaret dursun, fazı koş).
 */
export function fixReturnStep(
  flag: { skip_phases: number[]; iteration: number } | undefined,
  next: number,
  iteration: number,
): "skip" | "consume" | "keep" | "none" {
  if (!flag) return "none";
  if (flag.iteration !== iteration || flag.skip_phases.length === 0) return "consume";
  if (next > Math.max(...flag.skip_phases)) return "consume";
  return flag.skip_phases.includes(next) ? "skip" : "keep";
}

/** Prompt 288: Faz 8'in eski test kararını Faz 9'a bıraktığı olay (adı `phase-8.ts`'teki `PHASE8_OLD_TEST_DEFERRED_EVENT` ile aynı; test bağlar). */
export const OLD_TEST_DEFERRED_EVENT_NAME = "phase-8-old-test-deferred";

/**
 * SAF (prompt 288, deneme 311): bu istekte Faz 8'in Faz 9'a bıraktığı eski test kararı, ondan sonra tamamlanan bir Faz 9 olmadan
 * duruyor mu. Duruyorsa düzeltme dönüşü Faz 9'u atlamaz: gerileme merceği kararı kayda geçirir; atlanırsa akış sonu emniyeti
 * şartnamenin istediği güncellemeyi geri yükler. `since`: istek başı (sürdürülen işte ilk denemenin başı).
 */
export function oldTestsAwaitPhase9(events: ReadonlyArray<{ event: string; ts?: number }>, since: number): boolean {
  let deferred = 0;
  let reviewed = 0;
  for (const e of events) {
    const ts = e.ts ?? 0;
    if (ts < since) continue;
    if (e.event === OLD_TEST_DEFERRED_EVENT_NAME) deferred = Math.max(deferred, ts);
    else if (e.event === "phase-9-complete") reviewed = Math.max(reviewed, ts);
  }
  return deferred > reviewed;
}

/**
 * SAF (prompt 114): işletim sistemi engelinden sonra kullanıcının adımı. Akış park eder; ▶ Çalıştır düğmesi uygulamayı
 * başlatır, işi sürdürmez — işi sürdüren `devam`dır.
 */
export function osBlockedNextStep(phase?: number): string {
  const where = typeof phase === "number" ? `Faz ${phase}'${phase % 10 === 0 || [6, 9].includes(phase % 10) ? "dan" : [3, 4, 5].includes(phase % 10) ? "ten" : "den"}` : "kaldığı fazdan";
  return `Programa izin ver, sonra sohbete \`devam\` yaz; akış ${where} sürer.`;
}

/** Kuyruğa eklenen yeni işin arkasında beklediği park türü. */
export type ParkWaiting = "ui-review" | "env-block" | "question" | null;

/**
 * SAF (prompt 114): durumun kendisinde tutulan parklar (açılışta da korunur). `isPipelineParked()` bunları ve bellekteki
 * bekleyen soruları birlikte okur; canlılık bekçisi ve kuyruk uzlaştırması bu yüzden parkta iş başlatmaz ya da düşürmez.
 */
export function stateHeldPark(state: {
  pending_ui_tweak?: string;
  pending_diagnostic?: unknown;
  pending_ui_review?: boolean;
  pending_env_block?: { program: string; signal: string; phase: number };
} | null | undefined): boolean {
  return (
    Boolean(state?.pending_ui_tweak) ||
    Boolean(state?.pending_diagnostic) ||
    Boolean(state?.pending_ui_review) ||
    Boolean(state?.pending_env_block)
  );
}

/** SAF (prompt 114): yeni iş kuyruğa eklendiğinde çalışan akış neyi bekliyor? */
export function parkWaitingKind(
  state: { pending_ui_review?: boolean; pending_env_block?: unknown } | null | undefined,
  askqOpen: boolean,
): ParkWaiting {
  if (state?.pending_ui_review) return "ui-review";
  if (state?.pending_env_block) return "env-block";
  return askqOpen ? "question" : null;
}

/**
 * SAF (prompt 114): işletim sistemi engeli parkı sürerken kullanıcıya bir kez söylenen ileti (açılışta ve kuyrukta bekleyen
 * iş varken). Akış kendiliğinden yeniden denemez; `devam` sürdürür, `iptal` durdurur.
 */
export function envBlockParkedNotice(block: { program: string; phase: number }, pendingCount: number): string {
  const queued = pendingCount > 0 ? ` Kuyrukta ${pendingCount} bekleyen iş var; bu engel kalkmadan başlatmıyorum.` : "";
  return (
    `⏸️ Akış bekliyor (Faz ${block.phase}): işletim sistemi \`${block.program}\` programını engelledi (proje hatası değil).` +
    `${queued} ${osBlockedNextStep(block.phase)} İşi durdurmak için \`iptal\` yaz.`
  );
}

/**
 * SAF (2026-11-28, ekransız deneme koşusu 35): yeni istek, parkta bekleyen işin arkasında kuyruğa eklendiğinde ileti.
 * KANIT: kullanıcı "Uygulama açılmıyor … Düzelt." yazdı; ileti yalnız "çalışan iş bitince" dedi. Çalışan iş kullanıcının
 * arayüz onayını bekliyordu; kullanıcı ne yapacağını bilmedi ve hiçbir şey olmadı. İleti neyin beklendiğini ve akışı
 * hangi cevabın sürdüreceğini söyler. Kuyruk sırası değişmez. Prompt 188: `alreadyQueued` → iletideki işlerin hepsi kuyrukta
 * zaten olan işlerle eşleşti (yeni kayıt yok); ileti "eklendi" demez, sıranın bekleyen işe geleceğini söyler.
 */
export function queuedBehindParkedMessage(count: number, waiting: ParkWaiting, alreadyQueued = false): string {
  const head = alreadyQueued
    ? "📥 İletindeki iş kuyrukta zaten bekliyor (yeniden eklenmedi) — çalışan iş bitince sırası gelecek."
    : `📥 ${count} iş kuyruğa eklendi (öncelikle) — çalışan iş bitince sırayla, her biri Faz 1'den işlenecek.`;
  const nextWork = alreadyQueued ? "bekleyen işe" : "yeni işe";
  if (waiting === "ui-review") {
    return (
      `${head} Çalışan iş Faz 6 arayüz incelemesinde **senin onayını bekliyor**: uygulamayı inceleyip \`tamam\` ` +
      `yazarsan akış sürer ve sıra ${nextWork} gelir; değişiklik istiyorsan onu yaz, işi durdurmak için \`iptal\` yaz.`
    );
  }
  if (waiting === "env-block") {
    return (
      `${head} Çalışan iş, işletim sisteminin engellediği bir program yüzünden **senin iznini bekliyor**: programa izin ` +
      `verip \`devam\` yazarsan akış kaldığı fazdan sürer ve sıra ${nextWork} gelir; işi durdurmak için \`iptal\` yaz.`
    );
  }
  if (waiting === "question") {
    return `${head} Çalışan iş açık bir soruya **senin cevabını bekliyor**: sorudaki seçeneklerden birini seçersen akış sürer.`;
  }
  return head;
}

/**
 * Prompt 188: iletideki işlerin hepsi kuyrukta zaten olan işlerle eşleşti, akış boşta ama hiçbir iş başlamadı (ör. paralel
 * küme sürüyor). Sessiz kalınmaz: kullanıcıya bunu ve ne yapacağını söyleyen tek satır.
 */
export const MATCHED_TASK_NOT_STARTED =
  'ℹ️ İletindeki iş kuyrukta zaten var ama şu an hiçbir iş başlatılamadı; iş listesinde "⏸️ Bekliyor" görünüyorsa ' +
  '"Tekrar Dene" ile başlatabilir, "⏳ Sırada" görünüyorsa çalışan iş bitince sırasını bekleyebilirsin.';

// ---------------------------------------------------------------------------------------------------------------
// TEK AKIŞ KURALI (2026-11-28, prompt 26; koşu 31 ve 38). Açılıştaki kendiliğinden sürdürme kullanıcı iletisi
// kilidinin DIŞINDA koşuyor. O sırada gelen "devam et" `resume_pipeline` kararıyla İKİNCİ bir boru hattı
// başlatıyordu; iki akış aynı projede aynı anda kod yazdı (koşu 31'de arka uç iki kez: `.js` ve `.ts`).

/** Bir kullanıcı kararının çalışan bir akışla ilişkisi. */
export type DecisionFlowKind =
  /** Akış başlatır ya da sürdürür (faz koşturur, kod yazar, bağımlılık değiştirir) → akış sürerken REDDEDİLİR. */
  | "starts-flow"
  /** Faz yönlendirmesi: çalışan denetleyici varsa onu durdurup oradan sürdürür (prompt 22) — kendi dalı karar verir. */
  | "redirect"
  /** Yeni iş: başlatılmaz, kuyruğa eklenir — kendi dalı karar verir. */
  | "queue"
  /** Akışa dokunmaz (sohbet, soru cevabı, hafıza, iptal onayı sorusu…). */
  | "safe";

/**
 * SAF: karar türünü sınıfla. Switch EKSİKSİZ (`never`): yeni bir karar türü eklenince derleme burada kırılır →
 * tek akış kuralını sessizce atlayamaz (önden çöz).
 */
export function decisionFlowKind(action: AgentAction): DecisionFlowKind {
  switch (action) {
    case "approve_ui":
    case "revise_ui":
    case "resume_pipeline":
    case "debug_triage":
    case "verify_feature":
      return "starts-flow";
    case "run_phase":
      return "redirect";
    case "develop_new_or_iter":
      return "queue";
    case "chat":
    case "ask_clarify":
    case "cancel_pipeline":
    case "save_memory_proposal":
    case "set_optional_phases":
    case "answer_askq":
    // Bakım turu yalnız onay sorusu açar; başlatma anında kendi denetimi var (handleAskqAnswer bakım dalı).
    case "run_maintenance":
    // Uygulamayı çalıştırma iş kuyruğundan (command_direct) geçer; kuyruk akış sürerken bekletir.
    case "run_project":
    case "fallback_to_classifier":
      return "safe";
    default: {
      const unreachable: never = action;
      return unreachable;
    }
  }
}

/** SAF: ikinci akış reddedilince kullanıcıya yazılacak ileti (hangi fazın sürdüğünü söyler). */
export function flowAlreadyRunningMessage(phase: number | null | undefined, droppedRequest?: string): string {
  const where = typeof phase === "number" ? `Faz ${phase}` : "Akış";
  const base =
    `▶️ ${where} zaten sürüyor — ikinci bir akış başlatmadım (iki akış aynı projede aynı anda kod yazardı). ` +
    "Bitince akış kendiliğinden sürecek; başka bir faza geçmek istersen o fazı yaz.";
  // Sessiz düşüş yok (KATI #4): bekletilmeyen istek adıyla söylenir.
  if (!droppedRequest?.trim()) return base;
  const t = droppedRequest.trim();
  return `${base} Bu isteğini bekletmedim: "${t.slice(0, 80)}${t.length > 80 ? "…" : ""}" — akış bitince yeniden yazarsan işlerim.`;
}

/**
 * SAF: bu giriş, sürmekte olan akışın DIŞINDAN mı geliyor (ikinci akış olur mu)?
 * - Hiçbir şey sürmüyorsa (sayaç 0, denetleyici boş) → hayır, yeni akış serbest.
 * - Çağıranın taşıdığı akış işareti sürenin işaretiyse → akışın KENDİ iç içe çağrısı (failPhase → advance…) → hayır.
 * - Aksi hâlde → evet. Eski bir akıştan kalan işaret (o akışın zamanlayıcısı) sürenin işareti olmadığı için evet sayılır.
 */
export function isForeignFlowEntry(p: {
  depth: number;
  controllerBusy: boolean;
  store: symbol | undefined;
  active: symbol | null;
}): boolean {
  if (p.depth === 0 && !p.controllerBusy) return false;
  return !(p.store !== undefined && p.store === p.active);
}


/**
 * SAF (prompt 70; CI'daki kararsız uçtan uca test): uzlaştırmanın gördüğü yarım iş ŞU AN açık olan projeye mi ait?
 * İş kimliği ve kuyruk sürücüsü süreç genelindedir; proje değişince (proje açma, test başlatıcısı) eski projenin
 * yarım işi kimliğiyle kalıyordu. Uzlaştırma onu "terminal hata" sayıp YENİ projenin niyetini ve spec onayını
 * siliyordu (ikinci senaryo Faz 4'te "intent_summary missing" ile düştü). Kök bilinmiyorsa (eski kayıt) bugünkü
 * davranış: işi açık projeye ait say.
 */
export function taskBelongsToOtherProject(p: { taskRoot: string | null; activeRoot: string }): boolean {
  return p.taskRoot !== null && p.taskRoot !== p.activeRoot;
}

/**
 * SAF (prompt 75; koşu 61): Faz 8 düzeltme kipindeki "önce kırmızı" zorunluluğu kapı düzeltmesi muafiyetine girer mi?
 * Düzeltme, hata analizinin seçtiği çözüm olarak Faz 10+ kesin kapısının düşüşünden geldiyse hata kapının KENDİ bulgusudur:
 * kırmızıyı MyCL kapıda ölçtü, yeşili düzeltmeden sonra aynı kapıyı yeniden koşarak ölçer (kapı yeniden koşmadan hüküm
 * yeşil olmaz — düşüş olayı sonraki temiz tamamlanmaya kadar açık kalır). Koşu 61'de lint düzeltmesi için "önce kırmızı"
 * istendi, ajanlar anlamsız testler yazdı, yineleme sıfırlandı. Faz 9 risk düzeltmesi, kullanıcı hata bildirimi, başka
 * iterasyondan kalan ya da başka düzeltmeye ait köken → muaf değil (bugünkü gibi). Döner: muafsa düşen faz, değilse null.
 */
export function gateFixReproExemptPhase(p: {
  origin: { failed_phase: number; iteration: number; for_fix: string } | undefined;
  pendingFix: string | undefined;
  iteration: number;
}): number | null {
  const o = p.origin;
  if (!o || !p.pendingFix) return null;
  if (o.iteration !== p.iteration || o.for_fix !== p.pendingFix) return null;
  return o.failed_phase >= 10 ? o.failed_phase : null;
}

/**
 * SAF: isteğe bağlı faz (5 UI üretimi, 7 veritabanı) Faz 3 kapsamı dışında mı. Öteki fazlar zorunlu (false). Kapsam
 * tanımsız ya da boşsa ("tüm fazlar") false.
 */
export function phaseOutOfScope(phaseId: number, neededPhases: readonly number[] | undefined): boolean {
  if (phaseId !== 5 && phaseId !== 7) return false;
  if (!neededPhases || neededPhases.length === 0) return false;
  return !neededPhases.includes(phaseId);
}

/**
 * SAF (prompt 94; koşu 69, 74): kapsam kararı. Faz 2 "veritabanı var — Faz 7 çalışacak" dediyse (`has_database: true`)
 * ve projede henüz şema kaynağı yoksa, Faz 3'ün kapsam listesi 7'yi unutsa bile Faz 7 koşar ("forced"): yoksa şema
 * oluşmuyor, Faz 13'ün şema denetimi "ölçülemedi" ile atlanıyor, hüküm PARTIAL oluyordu. Şema zaten varsa bugünkü kural
 * (sonraki yinelemede şema değişikliği gerekmiyorsa kapsam 7'yi atlayabilir). `schemaPresent` null = bakılmadı.
 */
export function phaseScopeDecision(p: {
  phaseId: number;
  neededPhases: readonly number[] | undefined;
  hasDatabase: boolean | undefined;
  schemaPresent: boolean | null;
}): "run" | "skip" | "forced" {
  if (!phaseOutOfScope(p.phaseId, p.neededPhases)) return "run";
  if (p.phaseId === 7 && p.hasDatabase === true && p.schemaPresent === false) return "forced";
  return "skip";
}

/**
 * Prompt 217 (Ümit, 2026-12-10: "faz 9 u atla sen koşarken"): deneme koşularını kısaltan süreç anahtarı. MyCL süreci bu
 * ortam değişkeni "1" iken başlatıldıysa Faz 9 (risk incelemesi) o süreçte koşmaz — YALNIZ deneme içindir, inceleme
 * yapılmaz. Ayarlar, arayüz, IPC ve orkestratör kararı bunu bilmez; kapsam kuralı (`phaseOutOfScope`, yalnız 5 ve 7) aynen.
 * Atlama görünür kayıt (`phase-9-skipped`, ayrıntı `TRIAL_SKIP_PHASE_9_REASON`) ve iletiyle yazılır; hüküm KISMİ olur.
 */
export const TRIAL_SKIP_PHASE_9_ENV = "MYCL_TRIAL_SKIP_PHASE_9";
/** Atlama kaydının nedeni: `phase-9-skipped` ayrıntısı bununla başlar, hüküm (`riskReviewSkipped`) bu önekle tanır. */
export const TRIAL_SKIP_PHASE_9_REASON = `trial_switch ${TRIAL_SKIP_PHASE_9_ENV}=1`;

/** SAF (prompt 217): deneme anahtarı açık mı. Yalnız tam "1" açar; yok, boş, "0", "true" kapalı (bugünkü davranış). */
export function trialSkipsPhase9(env: Readonly<Record<string, string | undefined>>): boolean {
  return env[TRIAL_SKIP_PHASE_9_ENV] === "1";
}

/**
 * SAF (prompt 253, deneme 274): "devam" Faz 1 girişine düştüğünde sürdürülecek canlı bir istek var mı. Durmuş işten sonra durum
 * sıfırlanmıştı (`iteration-state-reset terminal_fail`): istek başlangıcı, niyet ve çalışan kuyruk işi yoktu; akış Faz 1'i kuyruk
 * dışında yer tutucu niyetle başlatıyordu → istek tabanı, kuyruk işi, iş parçası başı ve sonu hiç kurulmadı. Canlı istek yoksa iş
 * sohbetten yazılan yeni istekle aynı yoldan (kuyruk) açılır; Faz 1'de yarıda kalan bir istek (başlangıcı var) bugünkü gibi sürer.
 */
export function resumeOpensNewRequest(p: { iterationStartedAt?: number; hasIntent: boolean; hasCurrentTask: boolean }): boolean {
  return p.iterationStartedAt === undefined && !p.hasIntent && !p.hasCurrentTask;
}

/**
 * SAF (prompt 253): yeni iş açılınca kapatılan durmuş işler — kuyrukta bekleyen ama otomatik deneme hakları dolduğu için hiç
 * seçilmeyecek işler ("bekliyor"). Kapatılmazsa sessiz yetim kayıt kalır (kural 4).
 */
export function stoppedTasksToClose<T extends { status?: string; attempts?: number }>(items: readonly T[], maxRetries: number): T[] {
  return items.filter((t) => (t.status ?? "pending") === "pending" && (t.attempts ?? 0) >= maxRetries);
}

/** Prompt 253: istek tabanının gerçekten kurulamayacağı nedenler (proje git deposu değil ya da git okunamıyor). */
export function requestBaseImpossible(reason: string): boolean {
  return reason === "git deposu değil" || reason.startsWith("git durumu okunamadı");
}

/**
 * SAF (prompt 253): kod yazılmadan önce (Faz 4 → Faz 5) istek tabanı kararı. İstek başlangıcı yoksa ya da taban kaydı tabanın
 * olabileceği bir nedenle düştüyse akış durur (eski test koruması, susturma koruması, kapsam ölçümü ve gerileme girdileri bu
 * tabana bakar; bugün körken iş "geçti" diyordu). Taban gerçekten olamıyorsa (git yok) bugünkü "ölçülemedi, devam" yolu kalır.
 */
export function requestBaseGate(p: {
  iterationStartedAt?: number;
  base: { ok: true } | { ok: false; reason: string };
}): { kind: "go" } | { kind: "unmeasured"; reason: string } | { kind: "stop"; reason: string } {
  if (p.iterationStartedAt === undefined) return { kind: "stop", reason: "istek başlangıcı yok (akış bir istek açılmadan başladı)" };
  if (p.base.ok) return { kind: "go" };
  if (requestBaseImpossible(p.base.reason)) return { kind: "unmeasured", reason: p.base.reason };
  return { kind: "stop", reason: `istek tabanı kaydedilemedi: ${p.base.reason}` };
}
