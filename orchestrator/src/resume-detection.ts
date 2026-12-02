// resume-detection — SAF: boot-resume faz tespiti (audit + state → karar).
//
// index.ts'ten ayrıştırıldı (index.ts `void main()` ile boot tetiklediğinden
// test edilemiyordu). Burada IO yok → orchestrator vitest'te test edilebilir.

import type { AuditEvent, PhaseId, State } from "./types.js";

/**
 * Faz 2-17 yarıda mı kaldı? state.current_phase 2-17 + bu iterasyonda
 * `phase-N-complete` YOK → resume sinyali (phaseId döner).
 *
 * scopeStartTs (bu iterasyona ait event sınırı) STATE-ÖNCELİKLİ: audit tail'i
 * (son N) uzun iterasyonda `iteration-N-start`'ı kaçırırsa, audit.find undefined
 * döner ve scopeStartTs 0'a düşerdi → ÖNCEKİ iterasyonun phase-complete'i "bu
 * iterasyon tamamlandı" sanılır → resume yanlışlıkla atlanır (deferred Faz 6
 * takılı kalır). state.iteration_started_at bu bağımlılığı kırar; audit fallback
 * yalnızca alan henüz set edilmemiş eski state'ler için.
 */
export function detectInterruptedPhase2To9Pure(
  state: Pick<
    State,
    "current_phase" | "iteration_count" | "iteration_started_at"
  >,
  audit: AuditEvent[],
): { phaseId: PhaseId } | null {
  const cp = state.current_phase;
  // YZLLM 2026-06-11: "devam için faz tıklatma — neyi çalıştıracağı belli." 2-9 → 2-17: MEKANİK fazlar (10-17,
  // örn. Faz 13 Güvenlik) yarıda kalınca da boot'ta OTOMATİK devam (tıklat-prompt'una düşmesin).
  if (cp < 2 || cp > 17) return null;
  const iterCount = state.iteration_count ?? 1;
  let scopeStartTs = 0;
  if (iterCount > 1) {
    scopeStartTs =
      state.iteration_started_at ??
      audit.find((e) => e.event === `iteration-${iterCount}-start`)?.ts ??
      0;
  }
  // Prompt 143 (koşu 134 → 135): MEKANİK fazlar (10-16). Faz 12'nin ek taramaları sürerken akış kesildi: kayıtta
  // `phase-12-skipped` (ana komut yok) ve iki ek tarama geçişi vardı, tamamlanma yoktu; eski kural atlamayı "ele alındı" sayıp
  // null döndü ve iş Faz 1'den BAŞTAN koştu. Ek taramalı yolda atlama olayı ek taramalardan ÖNCE yazılır; saf atlama yolunda
  // ardından `phase-N-complete` gelir. Bu yüzden "ele alındı" yalnız `phase-N-complete`'tir:
  //   • tamamlanma yok → {N} (mekanik faz tekrarlanabilir, yeniden koşar);
  //   • tamamlanma var ve ondan SONRA yalnız fazın kendi geçiş/bilgi olayları (ör. `regression-guard-pass`,
  //     `app-restart-after-fix`) ya da faz 0 izleyici olayları varsa akış N ile N+1 arasında durmuş → {N+1};
  //   • tamamlanmadan sonra BAŞKA bir fazın olayı (ileri gidip geri dönmüş ya da düzeltme yolu geri sarmış), fazın kendi bir
  //     `-fail` olayı (ör. kapı içi düzeltmeden sonra `regression-guard-fail`) ya da geç düzeltmenin yeniden denetimi
  //     (`late-fix-recheck*`; denetimi başlatan faz yeniden koşacaktır) varsa o tamamlanma BAYAT → {N} (inceleme bulguları).
  // Faz 17 aynen (tamamlandıysa null; tamamlama adımını açılıştaki `finish` dalı bitirir).
  if (cp >= 10 && cp <= 16) {
    const scoped = audit.filter((e) => e.ts > scopeStartTs);
    let lastDone = -1;
    for (let i = scoped.length - 1; i >= 0; i--) {
      if (scoped[i]!.event === `phase-${cp}-complete`) {
        lastDone = i;
        break;
      }
    }
    if (lastDone < 0) return { phaseId: cp as PhaseId };
    const stale = scoped
      .slice(lastDone + 1)
      .some(
        (e) =>
          (typeof e.phase === "number" && e.phase !== 0 && e.phase !== cp) ||
          e.event.endsWith("-fail") ||
          e.event.startsWith("late-fix-recheck"),
      );
    return { phaseId: (stale ? cp : cp + 1) as PhaseId };
  }
  // complete VEYA skipped → o faz ele alındı (skip kasıtlı, yeniden koşma). Yoksa yarıda kalmış → resume.
  const handled = audit.some(
    (e) => e.ts > scopeStartTs && (e.event === `phase-${cp}-complete` || e.event === `phase-${cp}-skipped`),
  );
  // YZLLM 2026-06-12: bir faz GERÇEKTEN tamamlanınca advanceToNextPhase current_phase'i İLERLETİR (index.ts:
  // `current_phase = next`). Demek ki current_phase HÂLÂ N ise faz PARK ETMİŞ/yeniden-açılmış demektir — gerçekten
  // bitseydi N'de durmazdık. Park nedenleri: onay fazı (2/3/4/7) verify-up geri-dönüşüyle yeni onay açtı; ya da
  // codegen/risk fazı (5/8/9) güvenlik-fix/verify-up ile YENİDEN girildi ama bitmeden oturum koptu (BAYAT
  // phase-N-complete önceki koşudan kalır). Her iki halde de bayat complete'e rağmen RESUME et — "soldan faza tıkla"
  // DEMESİN ("nerede kaldıysak orayı aç"). Re-run bitince loop ilerler → döngü yok.
  // HARİÇ: Faz 6 (deferred UI review — tamamlanmamışsa aşağıda zaten resume edilir) + mekanik gate'ler (10-17,
  // tamamlanırsa truly-done, redo istemez). Kuyruksuz boot-resume katmanı ayrıca pending_diagnostic/
  // pending_ui_tweak'te resume yapmaz — bkz index.ts boot akışı. Kuyrukta yetim iş varken bekleyen rötuşun
  // nasıl sürdürüldüğü: decideBootQueueAction / uiTweakResumePhase.
  const RESUMABLE_PARKED = new Set<number>([2, 3, 4, 5, 7, 8, 9]);
  if (handled && !RESUMABLE_PARKED.has(cp)) return null;
  return { phaseId: cp as PhaseId };
}

/**
 * SAF: açılışta "pipeline ortasında mı?" kararı — açılış tetikleyicilerinin (ilk açılış dökümantasyonu,
 * kılavuz bayatlık kontrolü, EDD devamı) kapısı.
 *
 * KÖK NEDEN (YZLLM 2026-08-04, cave kopyası): eski hesap `current_phase > 1` idi — bu, YARIDA kalmış
 * pipeline ile TAMAMLANMIŞ pipeline'ı ayırt etmiyordu. Faz 17'si bitmiş, kuyruğu boş bir proje her
 * açılışta "ortada" sayılıyor ve açılış tetikleyicileri atlanıyordu → "kılavuz her zaman güncel" sözü
 * tamamlanmış her entegre projede ÖLÜYDÜ (cave: docs/ hiç üretilmemiş, damga yok, dökümantasyon bayat).
 *
 * Bitmiş pipeline tanımı: son fazda (17) VE yarıda kalmış faz yok (`detectInterruptedPhase2To9Pure`
 * null — yani Faz 17 bu iterasyonda complete/skipped ile ele alınmış). Eski koruma amaçları korunur:
 * kuyrukta iş varken / faz yarıdayken / kullanıcı seçimi beklenirken ağır açılış işleri yine başlamaz.
 */
export function computeMidPipeline(input: {
  currentPhase: number | undefined;
  /** detectInterruptedPhase2To9Pure sonucu — null ise yarıda kalmış faz yok. */
  interruptedPhase: { phaseId: PhaseId } | null;
  hasPendingQueueWork: boolean;
  pendingUiTweak: boolean;
  pendingDiagnostic: boolean;
}): boolean {
  const cp = input.currentPhase ?? 1;
  const finished = cp === 17 && input.interruptedPhase === null;
  return (
    (cp > 1 && !finished) ||
    input.hasPendingQueueWork ||
    input.interruptedPhase !== null ||
    input.pendingUiTweak ||
    input.pendingDiagnostic
  );
}

/**
 * boot-resume bloğunun ÖZEL-DÖNÜŞ bayrakları — bu durumlarda kuyruk-resume DEVREYE GİRMEZ (index.ts boot bloğu
 * kendi özel yolunu işler: Faz 0 debug re-emit `pending_diagnostic`; foreign Faz 6 unpark).
 * decideBootQueueAction bunları dışlar → çift-işlem/çakışma olmaz.
 *
 * BEKLEYEN RÖTUŞ ARTIK BURADA DEĞİL (2026-11-27, ekransız deneme koşusu 7): eskiden üçüncü dal
 * `pending_ui_tweak && current_phase <= 9` idi ve yorum "index.ts açılış bloğu kendi özel yoluyla işler"
 * diyordu. Öyle bir yol YOK: açılış bloğu yalnız kendi devamını bastırıyor, kuyruk ise `drain` ile yetim
 * işi `pending` yapıp Faz 1'den baştan sürüyordu (onaylanmış niyet, brif ve spec yeniden üretildi).
 * Bekleyen rötuş artık kuyruğu durdurmaz; yalnız HANGİ fazdan sürüleceğini belirler (uiTweakResumePhase).
 */
function bootResumeStandDown(
  state: Pick<State, "pending_diagnostic" | "pending_ui_review" | "current_phase" | "origin">,
): boolean {
  if (state.pending_diagnostic) return true;
  if (state.origin === "foreign" && state.pending_ui_review && state.current_phase === 6) return true;
  return false;
}

/**
 * SAF: bekleyen rötuş isteği (`pending_ui_tweak`, Faz ≤ 9) varken açılışta hangi fazdan sürülür?
 * `null` → rötuş bu kararı etkilemiyor (istek yok ya da kapı fazında düzeltme planı; eski davranış).
 *
 *   • Faz 5, ya da spec'i ONAYLI Faz 4 → Faz 5 (rötuş sürdürülür). İsteği koyan iki yol da
 *     (`revise_ui`, Faz 0 arayüz düzeltmesi) `current_phase = 4` yazıp ilerler; Faz 4 orada bir
 *     BAŞLANGIÇ NOKTASIDIR → Faz 4 yeniden koşturulmaz (onaylanmış spec yeniden üretilmez).
 *     Spec onaylı DEĞİLSE Faz 4 gerçekten yarıdadır → kesinti tespitinin verdiği faz, onay atlanmaz.
 *     SINIR: `spec_approved` Faz 4 yeniden koşarken sıfırlanmaz (yalnız yeni iterasyon, düşen iş ve
 *     Faz 2 vazgeçmesinde). Spec dosyası kaybolduğu için Faz 4'e düşülüp onay sorusunda kapanılmışsa
 *     bayrak hâlâ doğrudur ve bu durum başlangıç noktasından ayırt edilemez.
 *   • Faz 6-9 → kesinti tespitinin verdiği faz; istek BAYATTIR ve düşürülür. Akış Faz 5'i geçtiyse o
 *     isteğin Faz 5 koşusu bitmiştir (başarısız rötuşa mahkeme "devam" dedi ya da başarılı rötuş isteği
 *     silmeden ilerledi). Faz 6 parkında (`pending_ui_review`) bu, Faz 6 beklemesine dönmek demektir.
 *   • Faz 2-3 → kesinti tespitinin verdiği faz; istek durur (yalnız eski hatanın ürettiği durum).
 */
function uiTweakResumePhase(
  state: Pick<State, "pending_ui_tweak" | "current_phase" | "spec_approved">,
  interrupted: PhaseId,
): { phaseId: PhaseId; dropUiTweak: boolean } | null {
  const cp = state.current_phase ?? 0;
  if (!state.pending_ui_tweak || cp > 9) return null;
  if (cp >= 6) return { phaseId: interrupted, dropUiTweak: true };
  if (cp === 5 || (cp === 4 && state.spec_approved === true)) {
    return { phaseId: 5 as PhaseId, dropUiTweak: false };
  }
  return { phaseId: interrupted, dropUiTweak: false };
}

export type BootQueueAction =
  | {
      kind: "resume";
      phaseId: PhaseId;
      taskId: string;
      /** true → durumdaki `pending_ui_tweak` bayattır; sürdürmeden ÖNCE silinmeli (çağıran yazar). */
      dropUiTweak?: true;
    }
  | { kind: "drain" }
  /**
   * Prompt 135: yetim işin akışı bitmişti (bu iterasyonda Faz 17 ele alındı, iş başladıktan SONRA `phase-17-complete`),
   * yalnız akış sonunun tamamlanma adımı ("done" damgası) yarıda kaldı → iş baştan koşmaz; tamamlanma adımı bitirilir.
   */
  | { kind: "finish"; taskId: string }
  /** Prompt 114: işletim sistemi engeli parkı sürüyor → iş kendiliğinden sürdürülmez; yarım iş (varsa) yeniden bağlanır. */
  | { kind: "env-parked"; taskId: string | null }
  | { kind: "none" };

/**
 * SAF: boot'ta iş-kuyruğu ne yapmalı? YARIM iterasyon diskte "running" orphan bırakır. Onu körlemesine
 * "pending"e alıp Faz 1'den koşmak (bugünkü davranış → tekrar sorar) YERİNE: iterasyon MID-FLIGHT ise
 * (running orphan + detectInterruptedPhase2To9Pure phaseId + intent_summary dolu + standDown yok) →
 * KALDIĞI FAZDAN devam et ("resume"). Aksi (yeni pending iş / Faz-1 orphan / standDown) → "drain"
 * (mevcut flip→pending + Faz 1'den koşma). Hiç iş yoksa "none".
 * Bekleyen rötuş isteği (Faz ≤ 9) "resume"u ENGELLEMEZ; yalnız fazı belirler ve bayatsa `dropUiTweak`
 * ile düşürülmesini ister (bkz. uiTweakResumePhase).
 *
 * YZLLM 2026-07-03: kullanıcı "yarım iterasyonu kapat-aç'ta kaldığı yerden devam et" istedi; kök —
 * current_phase doğru persist ediliyordu ama kuyruk-sürücü current_phase'e bakmadan Faz 1'den koşuyordu.
 */
export function decideBootQueueAction(
  state: Pick<
    State,
    | "current_phase"
    | "iteration_count"
    | "iteration_started_at"
    | "intent_summary"
    | "pending_diagnostic"
    | "pending_ui_tweak"
    | "pending_ui_review"
    | "pending_env_block"
    | "spec_approved"
    | "origin"
  >,
  tasks: { id: string; status?: string; started_at?: number }[],
  audit: AuditEvent[],
): BootQueueAction {
  const orphan = tasks.find((t) => (t.status ?? "pending") === "running");
  // Prompt 114: işletim sistemi engeli parkı açılışta da sürer — iş kendiliğinden yeniden denenmez (kuyruk sürülmez,
  // yarım iş yeniden başlatılmaz); kullanıcı izin verip `devam` yazınca aynı iş kaldığı fazdan sürer.
  // Proje değiştiyse parktaki iş "pending"e dönmüştür (releaseTaskOfOtherProject) → bayraktaki kimlikle yeniden bağlanır.
  // Prompt 116: kuyruğun içeriğinden BAĞIMSIZ (iş yoksa da) — park "iş yok" erken dönüşünden önce gelir; iş yoksa taskId null.
  if (state.pending_env_block) {
    const parked = tasks.find((t) => t.id === state.pending_env_block?.task_id && (t.status ?? "pending") === "pending");
    return { kind: "env-parked", taskId: orphan?.id ?? parked?.id ?? null };
  }
  const hasWork = tasks.some((t) => {
    const s = t.status ?? "pending";
    return s === "pending" || s === "running";
  });
  if (!hasWork) return { kind: "none" };
  // FAZ 6 PARKI kesinti tespitinden BAĞIMSIZ sürdürülür: `pending_ui_review` "inceleme bekleniyor"un
  // kendi işaretidir. Aynı iterasyonda daha önce onaylanmış bir Faz 6 varsa (onaydan sonra arayüz
  // düzeltmesi Faz 5'e dönüp Faz 6'yı yeniden park ettiyse) bayat `phase-6-complete` tespiti `null`
  // yapar; eskiden bu `drain` demekti → park etmiş iş Faz 1'den baştan başlardı.
  const parkedAtUiReview = state.pending_ui_review === true && state.current_phase === 6;
  const rd =
    detectInterruptedPhase2To9Pure(state, audit) ?? (parkedAtUiReview ? { phaseId: 6 as PhaseId } : null);
  if (
    orphan &&
    rd &&
    typeof state.intent_summary === "string" &&
    state.intent_summary.trim() !== "" &&
    !bootResumeStandDown(state)
  ) {
    const tweak = uiTweakResumePhase(state, rd.phaseId);
    if (tweak) {
      return {
        kind: "resume",
        phaseId: tweak.phaseId,
        taskId: orphan.id,
        ...(tweak.dropUiTweak ? { dropUiTweak: true as const } : {}),
      };
    }
    return { kind: "resume", phaseId: rd.phaseId, taskId: orphan.id };
  }
  // Prompt 135 (deneme 111): akışı bitmiş ama "done" damgası atılmadan kapanmış iş eskiden `drain` ile "pending"e çevrilip
  // Faz 1'den BAŞTAN koşuyordu (Faz 4 aynı spec'i yeniden yazdı). "Bitmiş akış" tanımı computeMidPipeline ile aynı: son fazda
  // (17) ve yarıda kalmış faz yok. Ek olarak Faz 17'nin tamamlanması işin başlamasından SONRA olmalı (iş akışı gerçekten koştu);
  // `started_at` yoksa ya da tamamlanma işten önceyse bugünkü `drain` aynen. Yalnız TEK yetim iş: paralel kümenin dosya kanıtı
  // (`currentBatch`) yalnız bellektedir, açılışta kurulamaz → küme yetimleri bugünkü gibi `drain`.
  const runningCount = tasks.filter((t) => (t.status ?? "pending") === "running").length;
  if (orphan && runningCount === 1 && rd === null && state.current_phase === 17 && !bootResumeStandDown(state)) {
    const startedAt = orphan.started_at;
    const finishedAfterStart =
      typeof startedAt === "number" &&
      startedAt > 0 &&
      audit.some((e) => e.event === "phase-17-complete" && e.ts > startedAt);
    if (finishedAfterStart) return { kind: "finish", taskId: orphan.id };
  }
  return { kind: "drain" };
}

/**
 * Prompt 135 (inceleme bulgusu): açılışta "akışı bitmiş iş" tamamlanırken gerçek uygulama doğrulama kapısı ne olacak?
 * Kapı `phase-17-complete`'ten SONRA koşar ve "done"u engelleyebilir; kapanış onun sırasında olmuş olabilir.
 *   • Bu iterasyonun son `realapp-verify-*` olayı geçti ya da nötr uygulanamaz → kapı sonuçlanmış → `skip`; başarısız ya da
 *     koşamadı (done'u engelleyen sonuç) → `rerun-task`.
 *   • Faz 0 işareti (`pending_realapp_verify`) hâlâ durumda → kapı ona hiç ulaşmamış → `run` (aynı işaretle, birebir).
 *   • İşaret yok ama bu iterasyonda Faz 0 kod düzeltmesi seçilmiş (`debug-fix-selected`, `kind=ui-only|backend-only` — işareti
 *     kuran iki dal) → işaret kapı karar vermeden ÖNCE tüketildiği için kapının o kararı açılışta yeniden kurulamaz (sentez
 *     yoluna düşer, bambaşka bir doğrulama olur) → `rerun-task`: bugünkü `drain` (iş baştan koşar; sessiz "done" yok).
 *   • Aksi → sentez yolu; kapının "koşmuyor" kararı olay yazmaz ama aynı girdilerle yeniden verilir → `run`.
 */
export function bootRealAppGateStep(
  iterEvents: { event: string; detail?: string }[],
  hasPhase0Marker: boolean,
): "skip" | "run" | "rerun-task" {
  const verdicts = iterEvents.filter((e) => e.event.startsWith("realapp-verify-"));
  if (verdicts.length > 0) {
    // Yalnız "done"u ENGELLEMEYEN sonuçlar tamamlamaya izin verir: geçti ya da nötr uygulanamaz. fail / cannot_run / gate-error
    // olayı kapı işi kuyruğa döndürmeden ÖNCE yazılır; kapanış arada olduysa iş "running" kalır → finish YAPILMAZ (son inceleme
    // bulgusu: yoksa kaydedilmiş bir başarısız doğrulamaya rağmen "done" damgalanırdı) → bugünkü drain.
    const last = verdicts[verdicts.length - 1];
    const allowsDone =
      last.event === "realapp-verify-pass" ||
      (last.event === "realapp-verify-skipped" && String(last.detail ?? "").startsWith("not_applicable"));
    return allowsDone ? "skip" : "rerun-task";
  }
  if (hasPhase0Marker) return "run";
  // Ayrıntı biçimi: `label="<serbest metin>" kind=<tür> …` — etiketin İÇİNDEKİ bir "kind=" eşleşmesin diye kapanış tırnağına
  // bağlı. (Hata analizinden gelen Faz 0 düzeltmesi işaret kurmaz ama yine `rerun-task` olur: yön güvenli, yalnız pahalı.)
  const phase0Fix = iterEvents.some(
    (e) => e.event === "debug-fix-selected" && /" kind=(ui-only|backend-only)(\s|$)/.test(String(e.detail ?? "")),
  );
  return phase0Fix ? "rerun-task" : "run";
}

/**
 * SAF: proje açılışında boot-check narrator'ı (runBootStatusCheck) çalışmalı mı?
 *
 * runBootStatusCheck, yarıda kalan iş varsa kullanıcıya TEK cümle durum özeti yazar. AMA iş-kuyruğu tek
 * sürücüdür ve emitInitialTaskQueue kuyruk-işini zaten anlatır ("İş başlıyor / 🔄 Yeni iterasyon / 📍 kaldığım
 * yerden devam"). Boot-check kuyruk-işini bilmediğinden, kuyruk sürerken `current_phase=1 + intent boş →
 * "Niyet bekleniyor — ne yapmak istersin?"` matris kuralını seçip kullanıcıdan İKİNCİ kez niyet istiyordu
 * (redundant + yanıltıcı: iş metni niyeti zaten belli ediyor). Kuyruk = tek sürücü + tek narrator.
 *
 * YZLLM 2026-07-06 ("iş kuyruğundan işi aldı, ne istediğimiz kabak gibi ortada — MyCL akıllı olmalı").
 *
 * Kurallar: (1) greenfield/temiz açılış (yeni proje, henüz niyet yok) → boot-check YOK. (2) kuyrukta
 * bekleyen/koşan iş VAR → boot-check YOK (kuyruk sürücüsü anlatır). (3) aksi + yarıda/devam eden iş
 * göstergesi (mid-pipeline / bekleyen tweak / canlı dev server) → boot-check koşsun.
 */
export function shouldRunBootStatusCheck(
  state: Pick<
    State,
    "current_phase" | "iteration_count" | "intent_summary" | "pending_ui_tweak" | "dev_server_pid"
  >,
  hasPendingQueueWork: boolean,
): boolean {
  const cp = state.current_phase ?? 0;
  const isCleanStart = cp <= 1 && (state.iteration_count ?? 1) === 1 && !state.intent_summary;
  if (isCleanStart) return false;
  if (hasPendingQueueWork) return false;
  return (cp > 0 && cp < 17) || !!state.pending_ui_tweak || state.dev_server_pid !== undefined;
}
