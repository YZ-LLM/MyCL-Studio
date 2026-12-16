// phase-5 — UI Build (codegen, backend denied).
//
// Spec'te UI varsa Claude UI dosyalarını yazar; backend paths denied. UI yoksa
// (spec heuristic) orchestrator bu fazı atlatır.
//
// v15.7 (2026-05-27): Dosya header rot düzeltildi — eski sürüm "phase-6"
// yazıyordu (1-indexed pseudocode'tan kayma), şimdi 0-indexed pipeline ile
// hizalı: Phase5Controller → Phase 5 = UI Build.

import { agentFileListSection } from "./structure-plan.js";
import { E2E_UNIQUE_DATA_RULES } from "./playwright-setup.js";
import { existsSync } from "node:fs";
import { readFile, readdir, rm, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { exec } from "node:child_process";
import { promisify } from "node:util";
import { appendAudit, readAuditLog, readAuditLogTail } from "./audit.js";
import {
  CODE_MAP_REPORT_INSTRUCTION,
  countCodeMapUse,
  prepareFromCodeMap,
  recordCodeMapAfterGate,
  removeUnusedPlaced,
  scenarioIdAfterRemoval,
  type PlacedFile,
} from "./code-map.js";
import { currentSpecPath, currentSpecRelPath } from "./devs-paths.js";
import { verifyApprovedSpec } from "./phase-artifacts.js";
import { createCodegenBackend, type CodegenBackend } from "./codegen/backend.js";
import { cspFixHints, scanCspViolations, ensureCspMeta } from "./csp-compliance.js";
import { runVisualDesignAgent } from "./visual-design-agent.js";
import { runDesignFanout, negotiateConflicts } from "./design-fanout.js";
import { designPanelDecision, designSynthesizedInCurrentIteration } from "./design-panel-gate.js";
import { changedFilesVsSnapshot, copySourceTree, readSnapshotFile, snapshotAttemptStart, disarmRollback, type FixSnapshot } from "./fix-snapshot.js";
import { escalatedModelEffort } from "./escalation.js";
import type { ToolDef } from "./claude-api.js";
import type { MyclConfig } from "./config.js";
import {
  buildDevServerFailMessage,
  clipHeadTail,
  devServerFailFacts,
  extractErrorLines,
  openBrowser,
  openProjectBrowserOnce,
  stopActiveDevServer,
  waitForDevServer,
} from "./dev-server-launcher.js";
import {
  detectStack,
  expectedPortsFor,
  readNodeScripts,
} from "./intent-router/handlers/command.js";
import { devServerCandidates } from "./dev-server-command.js";
import {
  installFailureReason,
  installOutputTail,
  launchWithProvision,
  confirmOsBlocked,
  osBlockedInstallProgram,
  osBlockedInstallText,
  osKilledProgram,
  type OsBlocked,
} from "./service-provision.js";
import { emitChatMessage, emitError, emitPhaseRunning } from "./ipc.js";
import {
  changedFilesSinceFixSnapshot,
  CHECK_CONFIG_FIX_GUIDANCE,
  integrityFailReason,
  integrityHeadline,
  integrityLines,
  measureRequestIntegrity,
  OLD_TEST_RESTORED_EVENT,
  reportIntegrityMeasureGaps,
  restoreOldTestLosses,
  runGateAutofix,
  SUPPRESSION_FIX_GUIDANCE,
} from "./gate-autofix.js";
import { clearHistory } from "./history.js";
import { loadProfile, resolveCommand } from "./profile-loader.js";
import { applyPrototype, DENY_SEGMENTS, surfacePrototypeModuleSearch } from "./prototype-cache.js";
import { filterAgentAuthored } from "./task-completion.js";
import { inNonSourceDir } from "./file-classify.js";
import { replaceActiveWatcher } from "./runtime-error-watcher.js";
import { ensureViteRuntimeInjection, viteSourceEditAllowed } from "./vite-runtime-injector.js";
import { log } from "./logger.js";
import { substitute } from "./template-engine.js";
import { isWriteAllowedRel, TOOLS_CODEGEN, type ToolContext } from "./tool-handlers.js";
import { translate } from "./translator.js";
import { globalConfigDir } from "./paths.js";
import { safeEnv } from "./safe-env.js";
import type { PhaseDeps } from "./phase-deps.js";
import type { AuditEvent, PhaseSpec, State } from "./types.js";
import { noteManagedApp } from "./process-utils.js";

const execAsync = promisify(exec);

// LOGIN-İSTİSNASI yolları (YZLLM 2026-06-18, tavuk-yumurta): Faz 5 backend genelde denied; bu glob'lar
// phase-deny'ı EZER (tool-handlers extra_allowed_patterns) → MİNİMAL dev-login backend'i (auth endpoint +
// session + seed kullanıcı) yazılabilir, reviewer Faz 6'da giriş yapıp authenticated UI'yi görebilsin.
// Yalnız auth/login/session yolları; geri kalan backend Faz 8'de. Non-auth app'te eşleşen dosya yok → no-op.
// .mycl/.git default-deny'ını EZMEZ (tool-handlers'da ayrı kontrol).
const AUTH_EXCEPTION_PATTERNS = [
  "**/auth/**",
  "**/login/**",
  "**/logout/**",
  "**/session/**",
  "**/auth.*",
  "**/session.*",
];

/**
 * SAF: bu Faz 5 koşusu rötuş kipinde mi? Tek ölçüt `pending_ui_tweak` alanıdır (Faz 6 "revise_ui",
 * Faz 0 arayüz düzeltmesi ve risk düzeltmesi bu alanı doldurur).
 */
export function isUiTweakRun<S extends Pick<State, "pending_ui_tweak">>(
  state: S,
): state is S & { pending_ui_tweak: string } {
  return !!state.pending_ui_tweak;
}

/**
 * SAF: akış `entering` fazına GİRERKEN durumdaki rötuş isteği bayat mı?
 *
 * Rötuş isteği TEK SEFERLİKTİR ve yalnız Faz 5'te anlam taşır. CANLI KANIT (ekransız deneme koşuları 6
 * ve 7, 2026-11-27): ajan hiçbir şey yazmadan bitince faz `fail` döndü, mahkeme "devam" dedi, akış Faz
 * 6'ya geçti ve istek durumda kaldı; uygulama yeniden açılınca iş Faz 1'den başladı ve dört faz sonra
 * gelen ilgisiz Faz 5 koşusu aynı cümleyle yine rötuş kipine girdi.
 *
 *   • Faz 6'ya giriş: akış Faz 5'i geride bıraktı → istek artık uygulanmayacak (rötuş başarısız olup
 *     kabul edildi, ya da Faz 5 kapsam dışı diye atlandı ve istek hiç denenmedi). İstek kalırsa sonraki
 *     Faz 5 koşusunu rötuş kipine sokar.
 *   • Faz 1'e giriş: yeni bir niyet turu başlıyor → önceki rötuş isteği bu işle ilgisizdir.
 *
 * Faz 5'in İÇİNDE (başarısız rötuşun yeniden denenmesi, kesintiden dönüş) istek BİLEREK durur: orada
 * silmek yeniden girişi rötuş yerine tam arayüz üretimine çevirirdi (mahkeme bulgusu, 2026-11-27).
 */
export function uiTweakStaleOnEnter(state: Pick<State, "pending_ui_tweak">, entering: number): boolean {
  return isUiTweakRun(state) && (entering === 1 || entering === 6);
}

/** Denetim kaydında "araç çağrısı engellendi" olayları (CLI yolunda codegen/cli-backend.ts yazar). */
const TOOL_DENIAL_EVENTS: ReadonlySet<string> = new Set(["overlay_gate_triggered", "tool-permission-denied"]);
/** Dosya yazan araçlar: hata ile dönerse "yazmayı denedi, engellendi" sayılır. */
const TWEAK_WRITE_TOOLS: ReadonlySet<string> = new Set(["Edit", "Write", "NotebookEdit", "MultiEdit"]);

/**
 * SAF: durumdaki rötuş isteğini Faz 6'da KULLANICI mı yazdı?
 *
 * `pending_ui_tweak` alanını üç yol doldurur ve durumda kaynağı tutan bir alan yoktur: kullanıcının
 * Faz 6 isteği (`revise_ui`), Faz 0'ın arayüz düzeltme çözümü ve Faz 9'un risk düzeltmesi. Yalnız
 * `revise_ui` denetim kaydına `ui-tweak-request` olayını yazar ve ayrıntısı isteğin ilk 200
 * karakteridir (kayıt ayrıntıyı olduğu gibi saklar). Son `ui-tweak-request` olayı durumdaki istekle
 * birebir eşleşiyorsa istek kullanıcınındır; öteki iki yol alanı kendi düzeltme metniyle doldurur ve bu
 * olayı yazmaz → eşleşme olmaz. Kuşkuda `false`: eski yol (faz başarısız) korunur.
 */
export function isUserUiTweakRequest(
  audit: readonly Pick<AuditEvent, "event" | "detail">[],
  tweak: string,
): boolean {
  for (let i = audit.length - 1; i >= 0; i--) {
    const e = audit[i]!;
    if (e.event === "ui-tweak-request") return (e.detail ?? "") === tweak.slice(0, 200);
  }
  return false;
}

/**
 * SAF: `sinceTs` anından beri denetim kaydına düşen "araç çağrısı engellendi" olaylarının sayısı.
 * Yazma aracı olsun olmasın HER engel sayılır: engellenmiş bir çağrının ardında ne denendiği bilinemez.
 */
export function countDeniedToolCalls(
  audit: readonly Pick<AuditEvent, "event" | "ts">[],
  sinceTs: number,
): number {
  return audit.filter((e) => e.ts >= sinceTs && TOOL_DENIAL_EVENTS.has(e.event)).length;
}

/**
 * SAF: hiçbir yazma kanıtı (`ui-tweak-applied`) bırakmadan biten rötuşun hükmü.
 *
 * CANLI KANIT (ekransız deneme koşuları 9 ve 10, 2026-11-27): kullanıcının Faz 6'da yazdığı cümle rötuş
 * isteği sayıldı; ajan hiçbir dosyayı değiştirmedi. Faz her seferinde `fail` döndü, mahkeme (yaklaşık
 * 2 dk) ve hata analizi (42 araç çağrısına kadar) koştu. Ortada bir hata yoktu: istekten yapılacak bir
 * değişiklik çıkmamıştı.
 *
 * `no_change` (başarısızlık değil, sonuçsuz istek) için DÖRT koşulun hepsi gerekir:
 *   1. isteği kullanıcı yazdı (düzeltme isteğinde yazma yokluğu "düzeltme uygulanmadı" demektir);
 *   2. hata veren yazma aracı çağrısı ve engellenen hiçbir çağrı yok (denedi ama olmadıysa nedeni aranmalı);
 *   3. KOŞU HİÇBİR KAYNAK DOSYAYI DEĞİŞTİRMEDİ: koşudan önce alınan kaynak kopyası ile koşudan sonraki
 *      çalışma ağacı içerikçe aynı (`changedFiles` boş liste). `null` = karşılaştırma yapılamadı →
 *      kanıt yok → `no_change` değil;
 *   4. koşu süre ya da tur tavanına takılmadı (asılı kalan ajan "değişiklik çıkmadı" demek değildir).
 * Biri bile tutmuyorsa hüküm `fail`: eski yol aynen (faz başarısız, mahkeme ve hata analizi).
 *
 * 3. koşul eskiden ajanın KOMUTLARINI ayrıştırıp "salt okunur" olduklarını kanıtlamaya çalışıyordu
 * (e15911f). Koşu 10'da pratikte hiç tutmadı: ajan her denemede `HOME=… git status …` ya da
 * `npm run build` çalıştırıyordu ve bunlar kanıtlanamıyordu. Artık ajanın NE çalıştırdığına bakılmaz,
 * dosyaların değişip değişmediğine bakılır; derleme çıktısı (`dist/`, `build/`…) kaynak sayılmaz.
 *
 * Fark VARSA ama `ui-tweak-applied` yoksa (kabuk komutuyla yazılmış değişiklik): hüküm `fail`, bu
 * değişmedi. Değişen dosyalar ize yazılır.
 *
 * FAZ 5 KAPI DÜŞÜŞÜNÜN DÜZELTME İSTEĞİ (kullanıcı rötuşu değil ve bu koşudan önceki son Faz 5 sonucu kesin bir kapı
 * düşüşü; 2026-11-28, prompt 41 — koşu 46): hükmü ajanın yazıp yazmadığı değil
 * KAPININ KENDİSİ verir → `verify_with_gates`: faz kesin kapılarına (politika taraması, kurulum, sunucunun yanıt
 * vermesi) devam eder; geçerse tamamlanır, biri düşerse o kapının nedeniyle düşer. Eskiden burada kesin `fail`
 * vardı: "kurulumu yeniden çalıştır" planında düzenlenecek dosya yoktu, kapı hiç koşmadı, üç denemede akış durdu
 * (kurulum o anda geçecekti). Engellenen araç denemeleri hükmü DEĞİŞTİRMEZ (çağıran notta sayısını yazar); ajan
 * yazmadan "başarı" çıkamaz çünkü başarıyı yalnız kesin kapılar verir.
 */
/** Faz 5'in kesin kapı düşüşleri ve başarı olayları (sonuncusu "kapı düştü" mü?). */
const PHASE5_GATE_FAIL_EVENTS: ReadonlySet<string> = new Set([
  "phase-5-install-fail",
  "phase-5-csp-violation",
  "phase-5-dev-server-fail",
  "phase-5-dev-server-5xx",
  // Faz 6 uygulamayı açamadı = Faz 5'in "uygulama açılır" kapısının kırmızısı (failPhase(5); inceleme bulgusu).
  "phase-6-app-not-open",
]);
const PHASE5_SUCCESS_EVENTS: ReadonlySet<string> = new Set(["phase-5-complete", "phase-5-tweak-complete"]);

/**
 * SAF (prompt 41 inceleme bulgusu): bu koşudan ÖNCEKİ son Faz 5 sonucu kesin bir kapı düşüşü müydü? Düzeltme isteği
 * ancak öyleyse Faz 5 kapılarıyla doğrulanabilir — kapılar tam o düşüşü ölçer. Faz 9 risk düzeltmesi ya da kullanıcı
 * hata bildiriminden gelen Faz 0 çözümü gibi isteklerde Faz 5 kapıları istenen şeyi ölçmez; orada eski kural (yazma
 * yoksa fail) sürer, yoksa "Risk düzeltildi" gibi sahte başarı çıkardı.
 */
export function lastPhase5ResultWasGateFail(audit: readonly Pick<AuditEvent, "event" | "ts">[], before: number): boolean {
  let last: string | null = null;
  let lastTs = -Infinity;
  for (const e of audit) {
    if (e.ts >= before) continue;
    if (!PHASE5_GATE_FAIL_EVENTS.has(e.event) && !PHASE5_SUCCESS_EVENTS.has(e.event)) continue;
    if (e.ts >= lastTs) {
      lastTs = e.ts;
      last = e.event;
    }
  }
  return last !== null && PHASE5_GATE_FAIL_EVENTS.has(last);
}

export function classifyEmptyTweak(input: {
  userRequested: boolean;
  /** Düzeltme isteği Faz 5'in kesin kapı düşüşünden mi geliyor (lastPhase5ResultWasGateFail)? */
  followsPhase5GateFail?: boolean;
  blockedWriteAttempts: number;
  /** Koşunun değiştirdiği kaynak dosyalar; `null` = karşılaştırma yapılamadı. */
  changedFiles: readonly string[] | null;
  capped: boolean;
}): "no_change" | "fail" | "verify_with_gates" {
  if (!input.userRequested && input.followsPhase5GateFail === true) return "verify_with_gates";
  return input.userRequested &&
    input.blockedWriteAttempts === 0 &&
    input.changedFiles !== null &&
    input.changedFiles.length === 0 &&
    !input.capped
    ? "no_change"
    : "fail";
}

/** Prompt 221: Faz 5'te yazma kaydı yokken dosya durumundan bulunan değişikliklerin denetim olayı (ayrıntı: sayı ve ilk yollar). */
export const PHASE5_FILE_STATE_EVENT = "phase-5-file-state-writes";

/**
 * SAF (prompt 221): faz başı yedeğine göre değişen dosyalardan ajanın işi sayılanlar — MyCL'in kendi çıktıları (`filterAgentAuthored`:
 * `.mycl`, `devs/`, kılavuz, belge ve görsel), bağımlılık, derleme ve test çıktısı klasörleri hariç (köke göreli, tekil).
 */
export function phase5FileStateChanges(changed: readonly string[]): string[] {
  return [...new Set(filterAgentAuthored(changed))].filter(
    (f) => !inNonSourceDir(f) && !f.split("/").some((seg) => DENY_SEGMENTS.has(seg)),
  );
}

/**
 * SAF (prompt 187, deneme 159): normal kipte ajan koşusu bittikten sonraki karar. Zorunlu dosya (package.json) denetimi
 * "değişiklik gerekmedi" kararından ÖNCE gelir. Deneme 159'da ajan onay isteyip hiçbir araç çağırmadan bitti; eski sırada önce
 * "✅ ZATEN karşılıyor" iletisi ve `phase-5-no-change-needed` olayı (iş tamamlama bunu "bitti" kanıtı sayar) yazılıyor, 5 ms
 * sonra "package.json yok" ile faz düşüyordu.
 *   • dosya yok, yazma yok → düşüş; ileti ve neden ajanın hiçbir dosya yazmadan bittiğini ve son sözünün ilk 200 karakterini
 *     taşır (mahkeme ve hata analizi nedeni görsün). Nedenin ilk 160 karakteri sabittir: tekrarlayan hata imzası (index.ts
 *     `failSignature`, nedenin ilk 160 karakteri) ajanın sözüyle değişmesin.
 *   • dosya yok, yazma var → bugünkü düşüş ve bugünkü metin.
 *   • dosya var, yazma yok → bugünkü "değişiklik gerekmedi".
 *   • dosya var, yazma var → devam.
 */
export function phase5AfterRun(input: {
  /** Faz 5'in `ui-file-write` olay sayısı. */
  uiWrites: number;
  manifestExists: boolean;
  /** Ajanın son araç çağrısından sonraki metni. */
  lastWords: string;
}): { kind: "fail"; chat: string; reason: string } | { kind: "no_change_needed" } | { kind: "continue" } {
  if (input.manifestExists) return input.uiWrites === 0 ? { kind: "no_change_needed" } : { kind: "continue" };
  if (input.uiWrites > 0) {
    return { kind: "fail", chat: "Faz 5: Claude koşusundan sonra package.json yok", reason: "package.json missing after codegen" };
  }
  const words = input.lastWords.replace(/\s+/g, " ").trim().slice(0, 200);
  return {
    kind: "fail",
    chat:
      "Faz 5: ajan hiçbir dosya yazmadan bitti (Write aracıyla yazılan dosya yok) ve package.json yok. " +
      `Ajanın son sözü (ilk 200 karakter): ${words ? `"${words}"` : "(metin yok)"}`,
    reason:
      "package.json missing after codegen; the agent finished without writing any file (no Write tool call recorded in " +
      `Phase 5). The agent's final message, verbatim (first 200 characters): ${words ? `"${words}"` : "(none)"}`,
  };
}

/** Faz 5'in kesin kapıları (2026-11-28, prompt 39): politika (CSP) taraması ve bağımlılık kurulumu; prompt 175: kural susturma. */
export type Phase5Gate = "csp" | "install" | "suppression";
export type Phase5GateStep = "pass" | "fix-and-rerun" | "fail";

/**
 * SAF (prompt 39): kesin kapı sonucu → ne yapılır. Kapı geçtiyse "pass"; düştüyse ve bu kapı için bu koşuda
 * fazın içinde düzeltme denenmediyse "fix-and-rerun" (odaklı düzeltme + aynı kapı yeniden); denendiyse "fail"
 * (bugünkü yol: güncel neden + `return "fail"`, sonra mahkeme / hata analizi). Her kapı kendi tek denemesini alır.
 */
export function phase5GateStep(failed: boolean, gate: Phase5Gate, tried: ReadonlySet<Phase5Gate>): Phase5GateStep {
  if (!failed) return "pass";
  return tried.has(gate) ? "fail" : "fix-and-rerun";
}

/**
 * Prompt 128 (inceleme bulgusu): Faz 0, bir Faz 16 (uçtan uca) düşüşünü arayüz rotasından Faz 5 rötuşuna gönderebilir; rötuş
 * hangi fazın düştüğünü bilmediği için kural koşullu cümleyle her rötuşa eklenir (e2e testine dokunmayan rötuşta etkisiz).
 */
const E2E_TWEAK_NOTE = `\n\nIf you write or edit an end-to-end test (mycl-e2e/), follow these data rules:\n${E2E_UNIQUE_DATA_RULES}`;

export class Phase5Controller {
  public statePatch: Partial<State> = {};
  /** Bu koşuda fazın içinde düzeltmesi denenen kesin kapılar (prompt 39; kapı başına tek deneme). */
  private readonly gateAutofixTried = new Set<Phase5Gate>();
  /** Bu koşu bir Faz 5 kapı düşüşünün yazmasız düzeltmesini kapılarla doğruluyor mu (prompt 41). */
  private fixVerifiedByGates = false;
  /** Fazın içinde koşan kapı düzeltmesinin ajanı (durdurulabilsin). */
  private fixBackend: { abort(): void } | null = null;
  /** Kullanıcı durdurdu mu (kapı düzeltmesi sırasında da). */
  private userAborted = false;
  /** Faz 5 yazma kısıtları — ana kod yazımı ve kapı düzeltmesi AYNI kısıtla çalışır. */
  private writeLimits: Omit<ToolContext, "project_root"> = {};
  /** Rötuş kipinde HATA ile dönen yazma aracı çağrıları (API yolu; CLI yolu denetim kaydından okunur). */
  private tweakWriteErrors = 0;
  /** Kullanıcı rötuşundan ÖNCE alınan kaynak kopyası (yoksa null); koşu bitince silinir. */
  private tweakProbeDir: string | null = null;
  /** Prompt 221: normal kipte faz başı yedeği ("değişiklik gerekmedi" kararında dosya durumunun tabanı). */
  private phaseStartSnap: FixSnapshot | undefined;
  /** Kod haritası (2026-11-27): bu koşu harita kapsamında mı (rötuş dışı) ve ajanın metni. */
  private codeMapEligible = false;
  private agentText = "";
  /** Prompt 187: ajanın son araç çağrısından sonraki metni (ilk 2000 karakter) — yazmadan biten koşunun düşüş nedeni için. */
  private lastAgentText = "";
  private mapScenarioId: string | undefined;
  /** Prompt 63: bu geçişte haritadan yerleşen dosyalar (ajanın kullanmadıklarını MyCL kapıdan önce kaldırır). */
  private mapPlaced: PlacedFile[] = [];

  private base: CodegenBackend | null = null;
  /** Fail durumunda kullanıcıya gösterilecek mesaj için error context. */
  public lastFailReason?: string;
  /** false → escalation merdivenini TIRMANMA (model gücü çözmez); index.ts okur. */
  public lastFailEscalatable?: boolean;

  private readonly state: State;
  private readonly config: MyclConfig;
  private readonly spec: PhaseSpec;
  constructor(deps: PhaseDeps) {
    this.state = deps.state;
    this.config = deps.config;
    this.spec = deps.spec;
  }

  abort(): void {
    this.userAborted = true;
    this.base?.abort();
    this.fixBackend?.abort(); // fazın içindeki kapı düzeltmesi de durur (prompt 39 inceleme bulgusu)
  }

  /** doubt-driven eskalasyon cevabını codegen backend'e iletir (index.ts routing). */
  submitAskqAnswer(askqId: string, selected_tr: string): void {
    this.base?.submitAskqAnswer?.(askqId, selected_tr);
  }

  async run(): Promise<"complete" | "fail" | "no_change"> {
    try {
      const result = await this.runInner();
      // Kapılarla doğrulanan yazmasız düzeltme TAMAMLANDIYSA Faz 5 başarı olayı yazılır (inceleme bulgusu): yoksa eski
      // kapı düşüşü "son Faz 5 sonucu" kalır ve sonraki bir düzeltme (ör. Faz 9 riski) yanlışlıkla kapılarla doğrulanırdı.
      if (result === "complete" && this.fixVerifiedByGates) {
        await appendAudit(this.state.project_root, {
          ts: Date.now(),
          phase: 5,
          event: "phase-5-tweak-complete",
          caller: "mycl-orchestrator",
          detail: "fix request without file change — verified by Faz 5 gates",
        }).catch(() => {});
      }
      // Kod haritası: Faz 5 bitince (kapı geçmese de; kapı durumu kayıtta alan) ajanın iş sonu bildirimi kayda dönüşür.
      // Rötuşta yok. Haritadan senaryo kullanıldıysa kapı geçince kullanım sayısı bir artar. Hızlandırıcıdır, kapı
      // değil: hatası fazı düşürmez (bu işlevler throw etmez, görünür yazar).
      // Kapı geçmediyse yalnız ajan bildirim yaptıysa kaydedilir: iptal ya da kod üretim hatasında bildirim olmaz, "bildirim
      // yok" iletisi gürültü olurdu (Faz 8 de yalnız kapı değerlendirmesine varan koşuda kaydeder).
      if (this.codeMapEligible && (result === "complete" || this.agentText.includes('"code_map"'))) {
        const tail = await readAuditLogTail(this.state.project_root, 200).catch(() => []);
        const done = [...tail].reverse().find((e) => e.phase === 5 && e.event === "phase-5-complete");
        await recordCodeMapAfterGate({
          state: this.state,
          phase: 5,
          gatePassed: result === "complete",
          gatesPassed: result === "complete" ? [`phase-5-complete${done?.detail ? `: ${done.detail}` : ""}`] : [],
          agentText: this.agentText,
        });
        await countCodeMapUse(this.state, 5, this.mapScenarioId, result === "complete");
      }
      return result;
    } finally {
      // Rötuş yoklama kopyası yalnız bu koşunun hükmü içindir; hangi yoldan çıkılırsa çıkılsın silinir.
      const probe = this.tweakProbeDir;
      this.tweakProbeDir = null;
      if (probe) {
        await rm(probe, { recursive: true, force: true }).catch((e: unknown) =>
          log.warn("phase-5", "rötuş yoklama kopyası silinemedi (non-fatal)", { probe, error: String(e) }),
        );
      }
    }
  }

  /**
   * Kesin kapı düştü → fazın İÇİNDE odaklı düzeltme (prompt 39). Eskiden bu iki düşüş doğrudan genel yola
   * (mahkeme, hata analizi, Faz 0, rötuş) gidiyordu: koşu 46'da 25 saniyelik düzeltme 9 dk 41 sn sürdü. Girdi kapının
   * KENDİ çıktısı (ihlal listesinin tamamı ya da kurulum komutu + çıktının son satırları). Yedek `runGateAutofix`
   * içinde alınır. Döner: düzeltme koştu mu (koşmadıysa kapı yeniden koşturulmaz).
   */
  private async fixGateInPlace(gate: Phase5Gate, label: string, errors: string): Promise<boolean> {
    this.gateAutofixTried.add(gate);
    // Durdurma düzeltme başlamadan geldiyse (kurulum/tarama sırasında) düzeltme hiç başlamaz (inceleme bulgusu).
    if (this.userAborted) return false;
    emitChatMessage("system", `🔧 Faz 5 kapısı düştü (${label}) — fazın içinde düzeltiyorum (yalnız kapının gösterdiği yer).`);
    await appendAudit(this.state.project_root, {
      ts: Date.now(),
      phase: 5,
      event: "phase-5-gate-autofix",
      caller: "mycl-orchestrator",
      detail: `${gate}: ${label}`.slice(0, 300),
    }).catch(() => {});
    const r = await runGateAutofix(this.state, this.config, 5, `Faz 5 ${label}`, errors, undefined, {
      toolContext: this.writeLimits,
      onBackend: (b) => {
        this.fixBackend = b;
        if (this.userAborted) b.abort(); // durdurma ajan kurulurken geldiyse hemen durdur
      },
    });
    this.fixBackend = null;
    // Düzeltme Faz 5'in geçmiş dosyasını (phase-history-5) paylaşır; yarım kalan düzeltme konuşması sonraki Faz 5
    // koşusuna "kaldığı yerden" diye taşınmasın (inceleme bulgusu).
    await clearHistory(this.state.project_root, 5).catch(() => {});
    return r.ran && !this.userAborted;
  }

  /** Kullanıcı kapı düzeltmesi sırasında durdurdu → ana kod yazımının durdurulmasıyla aynı sonuç (faz düşer, devam yok). */
  private async abortedDuringGateFix(): Promise<"fail"> {
    await appendAudit(this.state.project_root, {
      ts: Date.now(),
      phase: 5,
      event: "phase-5-aborted",
      caller: "user",
      detail: "during in-phase gate fix",
    }).catch(() => {});
    this.lastFailReason = "aborted during in-phase gate fix";
    return "fail";
  }

  /**
   * Prompt 113: kurulum işletim sisteminin bir programı başlar başlamaz öldürmesiyle düştü → görünür ileti, denetim kaydı
   * ve sert ortam işaretli düşüş nedeni (failPhase: mahkeme, analiz, Faz 0 ve yeniden kuyruk yok; görünür durma).
   */
  private async osBlockedInstallFail(installCmd: string, blocked: OsBlocked): Promise<"fail"> {
    const text = osBlockedInstallText(blocked);
    emitChatMessage("error", text.message);
    await appendAudit(this.state.project_root, {
      ts: Date.now(),
      phase: 5,
      event: "phase-5-install-fail",
      caller: "mycl-orchestrator",
      detail: `os_blocked program="${blocked.program}" signal=${blocked.signal} evidence=${blocked.evidence} cmd="${installCmd}"`,
    });
    this.lastFailReason = text.failReason;
    return "fail";
  }

  /** Düzeltme sonrası aynı kapının sonucu — görünür + denetim kaydı (prompt 39). */
  private async reportGateFix(gate: Phase5Gate, resolved: boolean): Promise<void> {
    const name = gate === "csp" ? "politika (CSP) taraması" : gate === "suppression" ? "kural susturma denetimi" : "bağımlılık kurulumu";
    emitChatMessage(
      "system",
      resolved
        ? `✅ Faz 5 kapısı (${name}) fazın içindeki düzeltmeden sonra geçti — faz kaldığı yerden sürüyor.`
        : `⚠️ Faz 5 kapısı (${name}) fazın içindeki düzeltmeden sonra da geçmedi — normal hata yoluna düşülüyor.`,
    );
    await appendAudit(this.state.project_root, {
      ts: Date.now(),
      phase: 5,
      event: "phase-5-gate-autofix-result",
      caller: "mycl-orchestrator",
      detail: `${gate} ${resolved ? "resolved" : "unresolved"}`,
    }).catch(() => {});
  }

  /**
   * Prompt 221: faz başı yedeğine göre bu koşuda eklenen ya da değişen proje dosyaları (`changedFilesSinceFixSnapshot`: git yedeğinde
   * referanstan beri, kopya yedeğinde içerik karşılaştırması — ince ayar kipinin ölçüsüyle aynı). MyCL'in kendi çıktıları ve silinen
   * dosyalar (haritadan yerleşip kaldırılanlar) sayılmaz (`phase5FileStateChanges`). Yedek yoksa ya da okunamazsa görünür not ve null.
   */
  private async filesChangedSincePhaseStart(): Promise<string[] | null> {
    const root = this.state.project_root;
    const changed = await changedFilesSinceFixSnapshot(root, this.phaseStartSnap);
    if (changed === null) {
      emitChatMessage(
        "system",
        "ℹ️ Faz 5: bu fazda değişen dosyalar ölçülemedi (faz başı yedeği yok ya da okunamadı) — \"değişiklik gerekmedi\" kararı yalnız yazma kaydından verildi.",
      );
      return null;
    }
    return phase5FileStateChanges(changed).filter((f) => existsSync(join(root, f)));
  }

  /**
   * Prompt 281 (deneme 300): Faz 5 bu istekten önce var olan bir testin beklentisini değiştirdiyse (ajan planın sildiği modülü içe
   * aktaran eski testi "düzeltti") dosya faz başı yedeğindeki hâline döner: test değişikliği Faz 8'in işidir ve orada eski test
   * ölçüsünden ve onay yolundan geçer. Yalnız bu fazda değişen dosyalar; ölçülemezse görünür not (akış sonu emniyeti yine ölçer).
   * İnce ayar kipinde faz başı yedeği tasarım gereği alınmaz: bu adım koşmaz, akış sonundaki geri yükleme ve emniyet ölçer.
   */
  private async restoreOldTestsTouchedHere(): Promise<void> {
    const root = this.state.project_root;
    const snap = this.phaseStartSnap;
    if (snap === undefined) return;
    const changed = await changedFilesSinceFixSnapshot(root, snap);
    const r =
      changed === null ? null : await restoreOldTestLosses(this.state, new Set(phase5FileStateChanges(changed)), (f) => readSnapshotFile(snap, root, f));
    if (r === null || r.reason) {
      emitChatMessage("system", `ℹ️ Faz 5: eski testlere dokunulup dokunulmadığı ölçülemedi (${r?.reason ?? "faz başı yedeği yok"}); akış sonu emniyeti ölçecek.`);
      return;
    }
    if (r.restored.length === 0) return;
    const files = r.restored.map((x) => x.file);
    await appendAudit(root, { ts: Date.now(), phase: 5, event: OLD_TEST_RESTORED_EVENT, caller: "mycl-orchestrator", detail: files.join(", ").slice(0, 300) });
    emitChatMessage(
      "system",
      `↩️ Faz 5 daha önce var olan testi değiştirmişti (${files.join(", ")}); test değişikliği Faz 8'in işi, dosya Faz 5 başındaki hâline döndü.`,
    );
  }

  /**
   * Kullanıcı rötuşundan önce kaynak ağacının kopyasını al (MyCL'in kendi sürecinde, ajanın kum havuzunda
   * değil). Koşu yazma kanıtı bırakmadan biterse `changedFilesVsSnapshot` bu kopyayla karşılaştırır.
   * Geri alma noktası DEĞİLDİR: rollback kurulmaz, sohbete yazılmaz, `-autofix-` yedeklerinin budamasına
   * girmez (adı farklı). Alınamazsa `null` → hüküm kanıtsız kalır → eski yol.
   */
  private async takeTweakProbe(): Promise<string | null> {
    const root = this.state.project_root;
    const backupsRoot = join(globalConfigDir(), "backups");
    const prefix = `${basename(root)}-tweak-probe-`;
    // ARTIK KOPYA BIRAKMA: kopya normalde run()'ın finally'sinde silinir; süreç rötuşun ortasında ölürse
    // (uygulama kapatıldı) kalır ve hiçbir budama onu tanımaz. Bir projede aynı anda tek rötuş koşar →
    // yenisini almadan önce bu projenin eski yoklama kopyalarını sil (fail-soft).
    const stale = await readdir(backupsRoot).catch(() => [] as string[]);
    for (const name of stale) {
      if (name.startsWith(prefix) && /^\d+$/.test(name.slice(prefix.length))) {
        await rm(join(backupsRoot, name), { recursive: true, force: true }).catch(() => {});
      }
    }
    const dir = join(backupsRoot, `${prefix}${Date.now()}`);
    try {
      await copySourceTree(root, dir);
      return dir;
    } catch (e) {
      log.warn("phase-5", "rötuş yoklama kopyası alınamadı — sonuçsuz istek hükmü verilemeyecek", { error: String(e) });
      await rm(dir, { recursive: true, force: true }).catch(() => {});
      return null;
    }
  }

  private async runInner(): Promise<"complete" | "fail" | "no_change"> {
    log.info("phase-5", "run start");
    const runStartedAt = Date.now(); // bu koşunun engel olaylarını öncekilerden ayırır

    // Prompt 176 A: onaylı spec onaydan sonra değişmişse onaylı içerik geri yazılır (görünür); uyuşuyorsa ileti yok.
    await verifyApprovedSpec(this.state, 5);
    const specPath = currentSpecPath(this.state);
    try {
      await stat(specPath);
    } catch {
      emitError("Faz 5 spec.md gerektiriyor", { specPath });
      this.lastFailReason = "spec.md missing (Phase 4 incomplete)";
      return "fail";
    }

    // Prototip-cache (item 4): greenfield + stack biliniyor + bu stack için golden
    // prototip varsa, codegen BAŞLAMADAN baseline'ı projeye kopyala → ana ajan sıfırdan
    // değil doğrulanmış baseline üzerine geliştirir. Self-guard'lı + non-blocking.
    await applyPrototype(this.state);
    // Çapraz-prototip modül araması (YZLLM 2026-06-22): niyete uygun HAZIR modüller (login/ürünler
    // sayfası gibi) TÜM prototiplerde aranıp yüzeye çıkar → ajan sıfırdan yazmaz, yeniden kullanır.
    await surfacePrototypeModuleSearch(this.state);

    let systemPrompt: string;
    try {
      const tmpl = await readFile(this.spec.prompt_template_path!, "utf-8");
      // v15.7 (2026-05-25): Feature flag inject — Playwright kapalıysa
      // template "install ETME" diyecek (PLAYWRIGHT_ENABLED=false).
      const playwrightEnabled =
        this.config.features.playwright_enabled === false ? "false" : "true";
      systemPrompt = substitute(tmpl, {
        PROJECT_ROOT: this.state.project_root,
        PLAYWRIGHT_ENABLED: playwrightEnabled,
        SPEC_PATH: currentSpecRelPath(this.state),
      });
    } catch (err) {
      log.error("phase-5", "template load failed", err);
      emitError("Şablon yüklenemedi", String(err));
      this.lastFailReason = `template load failed: ${String(err)}`;
      return "fail";
    }
    const escMe = escalatedModelEffort(this.state, this.config, "ui-codegen");
    const backendFixTweak =
      isUiTweakRun(this.state) && this.state.ui_tweak_allow_backend_for === this.state.pending_ui_tweak;
    const toolCtx: ToolContext = {
      project_root: this.state.project_root,
      // Backend yolları registry'deki spec.denied_paths'ten gelir — proje
      // tipine göre PhaseSpec'te ayarlanabilir.
      // 2026-11-28: Faz 5 düşüşünün arka uç planlı düzeltmesi (rötuş kipine çevrildi) → bu rötuşta yasak kalkar.
      extra_denied_paths: backendFixTweak ? [] : this.spec.denied_paths,
      // LOGIN-İSTİSNASI (YZLLM 2026-06-18, tavuk-yumurta): backend genelde denied AMA review için
      // MİNİMAL dev-login'in (auth endpoint + session + seed kullanıcı) backend'i yazılabilsin →
      // reviewer Faz 6'da giriş yapıp authenticated UI'yi görebilsin. Yalnız auth/login/session
      // yolları; geri kalan backend Faz 8'de. Non-auth app'te eşleşen dosya yok → no-op.
      extra_allowed_patterns: AUTH_EXCEPTION_PATTERNS,
    };
    // Kapı düzeltmesi (prompt 39) Faz 5'in yazma kısıtlarını aynen taşır (inceleme bulgusu: arka uç yasağı aşılıyordu).
    this.writeLimits = { extra_denied_paths: toolCtx.extra_denied_paths, extra_allowed_patterns: toolCtx.extra_allowed_patterns };

    // Tweak mode kontrolü: Phase 6 ui_tweak outcome'da set edilen
    // state.pending_ui_tweak okunur. Set ise initial message + audit event
    // ismi farklı; dev server zaten ayakta olduğu için spawn skip.
    const tweakDesc = isUiTweakRun(this.state) ? this.state.pending_ui_tweak : undefined;
    const isTweakMode = !!tweakDesc;
    log.info("phase-5", "mode", { isTweakMode });

    // v15.7 (2026-05-26): Ana ajan saf İngilizce. Tweak description kullanıcıdan
    // gelir (TR olabilir) → translate. State'te orijinal TR korunur. Translate
    // fail → orijinal kullanılır (translator EN içerikse verbatim döner).
    let tweakDescEn = tweakDesc;
    if (isTweakMode && tweakDesc) {
      try {
        const tr = await translate(this.config, tweakDesc, "tr-to-en");
        tweakDescEn = tr.text;
      } catch (err) {
        log.warn("phase-5", "tweak desc translation failed", err);
      }
    }

    // v15.0 Batch C: stack-aware build/install komutları. state.stack profile'ı
    // okunup install + build çözülür. Profil yok veya komut tanımsızsa
    // npm fallback (backward-compat — adminpanel ve diğer Node projeleri).
    let installCmd = "npm install";
    let buildCmd = "npm run build";
    if (this.state.stack) {
      const profile = await loadProfile(this.state.stack);
      installCmd = resolveCommand(profile, "install") ?? installCmd;
      buildCmd = resolveCommand(profile, "build") ?? buildCmd;
    }
    // MyCL'in kendi senkron kurulumu başarısız olursa GERÇEK çıktısı buraya konur;
    // dev-server tanısına eklenir ki "next: command not found" değil ASIL kurulum hatası görünsün.
    let installFailOutput = "";

    // v15.13: Tasarım fan-out — çok-perspektifli tasarım paneli (architect/ux/security/data →
    // synthesizer → .mycl/design.md). YALNIZ CREATE (ilk iterasyon) + design_workflow flag açık +
    // tweak DEĞİL. Codegen design.md'yi okuyarak uygular. Başarısız/atlanırsa designInjection=""
    // → mevcut tek-ajan davranışı birebir korunur (regresyon yok). Open/Closed: createCodegenBackend
    // yolu DEĞİŞMEZ; yalnız ÖNCESİNE branch + normal initialUserMessage'a opsiyonel ek.
    let designInjection = "";
    const designFlag = this.config.claude_code_flags.design_workflow ?? "off";
    const isCreateIteration = (this.state.iteration_count ?? 1) <= 1;
    // v15.13 spec gate: kararı saf designPanelDecision'a devret (tek-doğruluk-kaynağı, izole test).
    // "simple" → panel atlanır (tek-ajan tasarım); undefined/moderate/complex → panel KOŞAR
    // (regresyon-güvenli). designInjection="" → mevcut tek-ajan codegen yolu birebir korunur.
    const panelDecision = designPanelDecision({
      designFlag,
      isTweakMode,
      isCreateIteration,
      uiComplexity: this.state.ui_complexity,
    });
    if (panelDecision === "skip-simple") {
      emitChatMessage(
        "system",
        "🎨 UI karmaşıklığı **basit** → tek ajanlı tasarım (çok perspektifli panel atlandı).",
      );
      log.info("phase-5", "design panel skipped (ui_complexity=simple)");
    }
    // Boot-resume israf önleme (YZLLM 2026-06-10: "kapatıp açınca fazın başına gidiyor"):
    // bu iterasyonda panel ZATEN sentezlendiyse (audit) + design.md duruyorsa yeniden KOŞMA —
    // kaldığı yerden (codegen'den) devam. Kontrol edilemezse normal koş (fail-open, panel zararsız).
    let designAlreadyDone = false;
    if (panelDecision === "run") {
      try {
        const tail = await readAuditLogTail(this.state.project_root, 600);
        if (designSynthesizedInCurrentIteration(tail)) {
          await stat(join(this.state.project_root, ".mycl", "design.md"));
          designAlreadyDone = true;
          designInjection =
            "\n\nA multi-perspective design plan has been written to .mycl/design.md. Read that file FIRST and implement the UI according to it.";
          emitChatMessage(
            "system",
            "🎨 Tasarım paneli bu iterasyonda zaten tamamlanmıştı — yeniden çalıştırılmadı; mevcut `.mycl/design.md` kullanılıyor.",
          );
        }
      } catch {
        // design.md yok / audit okunamadı → panel normal koşar.
      }
    }
    if (panelDecision === "run" && !designAlreadyDone) {
      try {
        const specContent = await readFile(
          currentSpecPath(this.state),
          "utf-8",
        );
        emitChatMessage(
          "system",
          "🎨 Tasarım paneli: architect/ux/security/data perspektifleri paralel çalışıyor → sentez ediliyor…",
        );
        emitPhaseRunning("Tasarım paneli çalışıyor (4 perspektif paralel)");
        const design = await runDesignFanout(this.config, this.state.project_root, specContent);
        if (design.ok) {
          await appendAudit(this.state.project_root, {
            ts: Date.now(),
            phase: 5,
            event: "ui-design-synthesized",
            caller: "mycl-orchestrator",
            detail: `perspectives=${design.perspectivesUsed}/4 conflicts=${design.conflicts.length}`,
          });
          designInjection =
            "\n\nA multi-perspective design plan has been written to .mycl/design.md. Read that file FIRST and implement the UI according to it.";
          emitChatMessage(
            "system",
            `✅ Tasarım paneli tamam (${design.perspectivesUsed}/4 perspektif). \`.mycl/design.md\` yazıldı.`,
          );
          // Layer B: çatışma + opt-in → GERÇEK Agent Teams (abonelik) / cross-critique (API) müzakere.
          if (design.conflicts.length > 0 && (this.config.claude_code_flags.agent_teams_optin ?? false)) {
            emitChatMessage(
              "system",
              `🤝 ${design.conflicts.length} tasarım çatışması müzakereye gidiyor: ${design.conflicts.map((c) => c.topic).join("; ").slice(0, 140)}…`,
            );
            emitPhaseRunning("Tasarım çatışmaları müzakere ediliyor");
            try {
              const nego = await negotiateConflicts(
                this.config,
                this.state.project_root,
                design.designMarkdown ?? "",
                design.conflicts,
              );
              if (nego.ok) {
                await appendAudit(this.state.project_root, {
                  ts: Date.now(),
                  phase: 5,
                  event: "ui-design-negotiated",
                  caller: "mycl-orchestrator",
                  detail: `mode=${nego.mode} conflicts=${design.conflicts.length}`,
                });
                emitChatMessage(
                  "system",
                  nego.mode === "team"
                    ? "✅ Çatışmalar GERÇEK Agent Teams eş müzakeresiyle çözüldü; `.mycl/design.md` güncellendi."
                    : "✅ Çatışmalar cross-critique turuyla çözüldü (API modu); `.mycl/design.md` güncellendi.",
                );
              } else {
                emitChatMessage(
                  "system",
                  `ℹ️ Müzakere uygulanamadı (${nego.reason}) — sentezleyicinin provizyon kararı kullanılıyor.`,
                );
              }
            } catch (err) {
              log.warn("phase-5", "design negotiate error", err);
              emitChatMessage(
                "system",
                "ℹ️ Müzakere hata verdi — sentezleyicinin provizyon kararı kullanılıyor.",
              );
            }
          } else if (design.conflicts.length > 0) {
            emitChatMessage(
              "system",
              `ℹ️ ${design.conflicts.length} çelişki sentezleyicide provizyon karara bağlandı (gerçek müzakere için: Settings → agent_teams_optin).`,
            );
          }
        } else {
          emitChatMessage(
            "system",
            `⚠ Tasarım paneli atlandı (${design.reason}) — tek ajanlı tasarımla devam.`,
          );
        }
      } catch (err) {
        log.warn("phase-5", "design fan-out error", err);
        emitChatMessage("system", "⚠ Tasarım paneli hata verdi — tek ajanlı tasarımla devam.");
      }
    }

    // Kod haritası (2026-11-27): rötuş dışında, kod yazmadan ÖNCE haritaya bak. İsabet yoksa promptAddition "" →
    // bugünkü akış birebir. İsabet varsa MyCL dosyaları yerleştirir, ajana toplu inceleme talimatı eklenir.
    let codeMapAddition = "";
    if (!isTweakMode) {
      this.codeMapEligible = true;
      systemPrompt += CODE_MAP_REPORT_INSTRUCTION;
      const specText = await readFile(specPath, "utf-8").catch(() => "");
      const prep = await prepareFromCodeMap(
        this.state,
        this.config,
        5,
        `${this.state.intent_summary ?? ""}\n\n${specText.slice(0, 3000)}`,
      );
      codeMapAddition = prep.promptAddition;
      this.mapScenarioId = prep.scenarioId;
      this.mapPlaced = prep.placed;
    }
    // Prompt 180: mühürlü yapı planı varsa plan bölümü, yoksa iş paketi bölümü (prompt 162; paket yoksa "" → ileti birebir).
    const fileListSection = isTweakMode
      ? ""
      : await agentFileListSection(this.state, { phase5Writable: (rel) => isWriteAllowedRel(rel, toolCtx) });
    const initialUserMessage = isTweakMode
      ? `UI tweak requested: ${tweakDescEn}\n\nApply only the requested change. Do NOT rewrite the whole UI. ${backendFixTweak ? "This fix plan targets backend code: backend paths are allowed for THIS fix only." : "Backend paths are denied."} Edit the minimal set of files; the dev server is already running (HMR will refresh the browser). Stop when \`${buildCmd}\` succeeds.${E2E_TWEAK_NOTE}`
      : `Begin Phase 5: build the UI. Backend paths are denied. Write all UI files AND a complete package.json — EVERY library you import MUST be listed in "dependencies" (or "devDependencies"), with the pipeline scripts from the spec. Do NOT run \`${installCmd}\`, do NOT run a build, do NOT start the dev server, do NOT touch node_modules — MyCL installs dependencies and launches the dev server itself after you stop. Stop when every file is written and package.json is complete.${designInjection}${codeMapAddition}${fileListSection}`;

    // YZLLM 2026-06-10: "silme kararı verirse önce yedek al." Codegen ajanı dosya silebilir/üstüne yazabilir
    // (supersession). Tweak modu zaten debug-fix yolunda snapshot'landı; normal codegen'de burada snapshot al →
    // ajan ne silerse silsin geri alınabilir (git checkpoint / git yoksa ~/.mycl/backups).
    // 2026-11-27 (koşu 22, Faz 8'deki aynı kök): faz başı yedeği geri alma NOKTASI KURMAZ — sonraki bir düzeltmenin
    // geri alma hedefi olup arayüz kodunu silmesin. Yalnız elle dönüş için (snapshotAttemptStart).
    // Prompt 221: yedek "değişiklik gerekmedi" kararında dosya durumunun tabanıdır (yazma kaydı yokken bu fazda ne değişti).
    if (!isTweakMode) this.phaseStartSnap = await snapshotAttemptStart(this.state.project_root, Date.now());
    // Tasarım paneli/müzakere bittiyse banner'ı codegen'e geri al (staleness yok — her adım kendi etiketi).
    emitPhaseRunning(isTweakMode ? "UI rötuşu yazılıyor" : "UI kodu yazılıyor");
    // KULLANICI RÖTUŞU: koşu yazma kanıtı bırakmadan biterse "hiçbir kaynak dosya değişmedi" hükmü dosya
    // durumundan verilir → koşudan ÖNCE kaynak kopyası al. Yalnız kullanıcı isteğinde (düzeltme kaynaklı
    // rötuşta yazma yokluğu her durumda başarısızlıktır; kopya boşa alınmaz). Afişten SONRA alınır ki
    // büyük projede kopya sürerken arayüz "rötuş yazılıyor" göstersin.
    let userTweak = false;
    if (isTweakMode && tweakDesc) {
      const auditBefore = await readAuditLog(this.state.project_root).catch(() => []);
      userTweak = isUserUiTweakRequest(auditBefore, tweakDesc);
      if (userTweak) this.tweakProbeDir = await this.takeTweakProbe();
    }
    this.base = createCodegenBackend({
      tag: "phase-5",
      phaseId: 5,
      state: this.state,
      config: this.config,
      systemPrompt,
      modelId: escMe.modelId,
      effortOverride: escMe.effort,
      apiKey: this.config.api_keys.main,
      initialUserMessage,
      tools: TOOLS_CODEGEN as unknown as ToolDef[],
      allowed_tool_names: this.spec.allowed_tools,
      toolContext: toolCtx,
      betas: this.config.claude_code_flags.betas,
      // ZAMAN-KAYBI PLANI (YZLLM 2026-07-07): SDK backend (API modu) tur-bütçesi. CLI backend YOK SAYAR (wall-clock).
      // softTurnBudget nudge → mevcut UI'yi sonuçlandır; maxTurns LOUD force-conclude → dev-server+CSP hakem.
      softTurnBudget: 30,
      maxTurns: 60,
      budgetNudge:
        "⚠ TURN BUDGET: You've used most of your step budget. Do NOT open new directions, experiments, or refactors — CONCLUDE the current UI: finish the remaining screens/flows, make sure the app runs, then stop.",
      // Kod haritası iş sonu bildirimi için ajanın metni biriktirilir (son 400 KB).
      onAssistantText: (t) => {
        this.agentText = (this.agentText + t).slice(-400_000);
        this.lastAgentText = (this.lastAgentText + t).slice(0, 2000);
      },
      observer: async (ctx) => {
        // Prompt 187: araç çağrısından önceki metin "son söz" değildir (her iki arka uç da araç çağrısında gözlemciyi çağırır).
        this.lastAgentText = "";
        // Audit event ismi mode'a göre değişir:
        //   - normal mode + Write → "ui-file-write"
        //   - tweak mode + Write/Edit → "ui-tweak-applied"
        // Post-run check normal mode'da ui-file-write event sayar; tweak
        // mode'da ayrı check yapılır (statePatch'te pending_ui_tweak temizlenir).
        // Rötuşta yazma aracı hata verdiyse ajan DENEDİ ama olmadı → "sonuçsuz istek" sayılmasın
        // (bkz. classifyEmptyTweak). Mevcut kanıt yazımını değiştirmez.
        if (isTweakMode && ctx.result.is_error && TWEAK_WRITE_TOOLS.has(ctx.tool_use.name)) {
          this.tweakWriteErrors++;
        }
        if (ctx.result.is_error) return;
        if (isTweakMode && (ctx.tool_use.name === "Edit" || ctx.tool_use.name === "Write")) {
          await appendAudit(this.state.project_root, {
            ts: Date.now(),
            phase: 5,
            event: "ui-tweak-applied",
            caller: "mycl-orchestrator",
            detail: String(ctx.tool_use.input.file_path ?? ""),
          });
        } else if (ctx.tool_use.name === "Write") {
          await appendAudit(this.state.project_root, {
            ts: Date.now(),
            phase: 5,
            event: "ui-file-write",
            caller: "mycl-orchestrator",
            detail: String(ctx.tool_use.input.file_path ?? ""),
          });
        }
      },
    });

    const outcome = await this.base.run();
    if (outcome.kind === "aborted") {
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 5,
        event: "phase-5-aborted",
        caller: "user",
      });
      log.info("phase-5", "aborted", { turns: outcome.turns });
      this.lastFailReason = `aborted at turn ${outcome.turns}`;
      return "fail";
    }
    if (outcome.kind === "failed") {
      log.warn("phase-5", "codegen failed", { reason: outcome.reason });
      this.lastFailReason = outcome.reason;
      // v15.7 (2026-05-27): Batch A2 — codegen fail durumunda kullanıcıya
      // ne yapacağını söyle. Dev server otomatik başlamaz; manuel start
      // veya pipeline re-run.
      emitChatMessage(
        "system",
        `⚠ Faz 5 (UI) kod üretemedi: ${outcome.reason}\n\nSeçenekler:\n` +
          `• Sidebar'dan Faz 5'e tıkla → "✅ Çalıştır" (tekrar dene)\n` +
          `• Spec'i revize et: composer'a "yeniden tasarla" yaz\n` +
          `• Manuel UI kodu yaz, sonra Faz 5'i atla (advance ile Faz 7'e geç)`,
      );
      // state.phase_5_degraded flag — UI gözleminde araç-belirleyici. Mevcut
      // state şemasında yok, ama statePatch ile geçici işaretlenebilir.
      // Burada minimal: audit event yaz, pipeline'ı durdurma kararı caller'a.
      try {
        await appendAudit(this.state.project_root, {
          ts: Date.now(),
          phase: 5,
          event: "phase-5-degraded",
          caller: "mycl-orchestrator",
          detail: `reason="${outcome.reason.slice(0, 100)}"`,
        });
      } catch (e) {
        log.warn("phase-5", "degraded audit fail", e);
      }
      return "fail";
    }

    // Prompt 63: ajanın kullanmadığını bildirdiği, bu geçişte haritadan yerleşen dosyalar kapıdan ÖNCE kaldırılır.
    if (this.codeMapEligible) {
      const { removed } = await removeUnusedPlaced(this.state, 5, this.agentText, this.mapPlaced);
      // Prompt 98: yerleşen dosyaların hepsi kaldırıldıysa senaryo kullanılmadı — kapı geçse de sayaç artmaz.
      this.mapScenarioId = scenarioIdAfterRemoval(this.mapScenarioId, this.mapPlaced, removed);
    }

    // Çıktı bazlı doğrulama — Claude'un belirli bir marker echo etmesine
    // güvenmek yerine **diskte gerçekte ne var** ile karar verilir.
    // Normal mode: en az 1 ui-file-write + package.json
    // Tweak mode: en az 1 ui-tweak-applied (Edit veya Write)
    const audit = await readAuditLog(this.state.project_root);
    // Düzeltme isteği + yazma yok → kapılarla doğrula (prompt 41); kapılar aşağıda aynen koşar.
    let fixNoEditVerify = false;
    if (isTweakMode) {
      const tweakWrites = audit.filter(
        (e) =>
          e.phase === 5 &&
          e.event === "ui-tweak-applied" &&
          (e.ts > (this.state.updated_at ?? 0)), // sadece bu turun event'leri
      );
      if (tweakWrites.length === 0) {
        // SONUÇSUZ İSTEK mi, BAŞARISIZLIK mı? (deneme koşusu 9) Engel sayısı iki kaynaktan: API yolunda
        // gözlemcinin gördüğü hatalı yazma çağrıları; CLI yolunda kapı kancası açıkken engellenen yazma
        // gözlemciye hiç ulaşmaz, arka uç her engeli denetim kaydına yazar (bu koşunun başından beri
        // düşenler sayılır). Kapı kancası kapalıyken CLI yazma çağrısını aracın kendi sonucuyla bildirir (prompt 218 D):
        // hatalı ya da reddedilen yazma `tweakWriteErrors`'a sayılır, başarılı yazma `ui-tweak-applied` kanıtı olur ve bu
        // dala hiç gelinmez.
        // Dosya durumu: koşudan önceki kaynak kopyasıyla içerik karşılaştırması (derleme çıktısı ve
        // node_modules dışarıda). Kopya yoksa ya da karşılaştırma okunamadıysa `null` → kanıt yok.
        const probe = this.tweakProbeDir;
        const changedFiles = probe
          ? await changedFilesVsSnapshot({ method: "copy", dir: probe }, this.state.project_root).catch(() => null)
          : null;
        const verdict = classifyEmptyTweak({
          userRequested: userTweak,
          followsPhase5GateFail: lastPhase5ResultWasGateFail(audit, runStartedAt),
          blockedWriteAttempts: this.tweakWriteErrors + countDeniedToolCalls(audit, runStartedAt),
          changedFiles,
          capped: outcome.kind === "done" && outcome.capped === true,
        });
        if (changedFiles && changedFiles.length > 0) {
          // Yazma aracı kanıtı yok ama kaynak değişmiş (ör. kabuk komutuyla). Hüküm eskisi gibi `fail`;
          // hangi dosyaların değiştiği kaybolmasın.
          log.warn("phase-5", "rötuş: yazma kanıtı yok ama kaynak dosyalar değişmiş", {
            count: changedFiles.length,
            files: changedFiles.slice(0, 10),
          });
        }
        if (verdict === "verify_with_gates") {
          const blocked = this.tweakWriteErrors + countDeniedToolCalls(audit, runStartedAt);
          emitChatMessage(
            "system",
            `ℹ️ Düzeltme isteğinde dosya değişmedi${blocked > 0 ? ` (engellenen araç denemesi: ${blocked})` : ""}; ` +
              "Faz 5 kapıları yeniden koşuyor — hükmü kapılar verecek.",
          );
          await appendAudit(this.state.project_root, {
            ts: Date.now(),
            phase: 5,
            event: "phase-5-fix-no-edit-verify",
            caller: "mycl-orchestrator",
            detail: `blocked=${blocked} — "${tweakDesc.slice(0, 80)}"`,
          }).catch(() => {});
          // İstek kapılar geçince silinir: durum yaması yalnız faz TAMAMLANINCA uygulanır (index.ts Faz 5 dalı);
          // kapı düşerse istek bugünkü gibi kalır.
          this.statePatch = { ...this.statePatch, pending_ui_tweak: undefined };
          fixNoEditVerify = true;
          this.fixVerifiedByGates = true;
        } else if (verdict === "no_change") {
          // İstek tüketildi. Durumu, denetim kaydını ve kullanıcı mesajını ÇAĞIRAN yazar (index.ts ana
          // döngü), ardından Faz 6 yeniden bekler. Tek seferlik koşu bu sonucu `fail` olarak raporlar.
          this.statePatch = { ...this.statePatch, pending_ui_tweak: undefined };
          log.info("phase-5", "tweak: no change (user request, source tree unchanged)");
          return "no_change";
        }
        if (!fixNoEditVerify) emitError("Faz 5 rötuş: değişiklik uygulanmadı — Claude yazmadı", null);
        if (!fixNoEditVerify) this.lastFailReason = `tweak mode: the agent changed no file with Edit/Write (no ui-tweak-applied events); refused tool calls: ${this.tweakWriteErrors + countDeniedToolCalls(audit, runStartedAt)} (agents can not delete files — a deletion fix belongs in a MYCL_DELETE plan line, Phase 8)`;
        // YZLLM 2026-06-13 (trace kökü): "hiç event yok" = ya tweak ZATEN uygulanmış (no-op) ya da
        // ajan yazamadı. İKİSİNDE de model-gücü çözmez — daha güçlü model de aynı dosyaları okuyup
        // "yapacak şey yok" der (trace: haiku→opus-max 11 rung, her biri 30-130dk, HEPSİ aynı sonuç).
        // escalatable=false → merdiveni TIRMANMA, doğrudan error-analysis'e.
        // İSTEK BU DALDA SİLİNMEZ (2026-11-27): buraya yalnız GERÇEK başarısızlık gelir (yazma engellendi
        // ya da istek bir düzeltmeydi; sonuçsuz kullanıcı isteği yukarıda `no_change` ile ayrıldı).
        // Burada silmek Faz 5'e yeniden girişi rötuş yerine tam arayüz üretimine çevirirdi. İstek, akış
        // Faz 5'ten ÇIKTIĞI anda düşer (index.ts: Faz 6'ya ve Faz 1'e giriş; bkz. uiTweakStaleOnEnter).
        if (!fixNoEditVerify) {
          this.lastFailEscalatable = false;
          return "fail";
        }
      }
      if (!fixNoEditVerify) await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 5,
        event: "phase-5-tweak-complete",
        caller: "mycl-orchestrator",
        detail: `tweak verified: ${tweakWrites.length} file(s) changed — "${tweakDesc.slice(0, 80)}"`,
      });
      // İSTEK TÜKETİLDİ: yazma doğrulandı → faz hangi başarı yolundan biterse bitsin istek silinir.
      // Eskiden silme yalnız "dev sunucu zaten ayakta ve kimliği biliniyor" yolundaydı; dışarıdan
      // başlatılmış sunucu yolu hiç silmiyor, yeniden başlatma yolu da yamayı `{ dev_server_pid }` ile
      // EZİYORDU → başarılı rötuşun isteği Faz 6'ya bayat taşınıyordu (uygulama yeniden açıldıktan
      // sonraki rötuşta sunucu kimliği boş olduğu için tam bu yola düşülür).
      this.statePatch = { ...this.statePatch, pending_ui_tweak: undefined };
    } else {
      const uiWrites = audit.filter(
        (e) => e.phase === 5 && e.event === "ui-file-write",
      );
      // Prompt 187 (deneme 159): zorunlu dosya denetimi "değişiklik gerekmedi" kararından ÖNCE (phase5AfterRun). Dosya yokken
      // `phase-5-no-change-needed` ve "✅ ZATEN karşılıyor" yazılmaz; faz bugünkü gibi düşer, yazmasız koşuda neden zenginleşir.
      const manifestExists = await stat(join(this.state.project_root, "package.json")).then(
        () => true,
        () => false,
      );
      const after = phase5AfterRun({ uiWrites: uiWrites.length, manifestExists, lastWords: this.lastAgentText });
      if (after.kind === "fail") {
        emitError(after.chat, null);
        this.lastFailReason = after.reason;
        return "fail";
      }
      if (after.kind === "no_change_needed") {
        // Prompt 221 (deneme 228): yazma kaydı yok ama faz başı yedeğine göre proje dosyaları değiştiyse (kabuk komutuyla yazılmış)
        // "değişiklik gerekmedi" denmez; faz bugünkü yazma yolundan sürer (aşağıdaki kapılar ve sunucu aynen). Ölçülemezse bugünkü karar.
        const shellWritten = await this.filesChangedSincePhaseStart();
        if (shellWritten !== null && shellWritten.length > 0) {
          const head = shellWritten.slice(0, 5).join(", ") + (shellWritten.length > 5 ? ` (+${shellWritten.length - 5})` : "");
          emitChatMessage(
            "system",
            `ℹ️ Faz 5: dosya araçlarıyla yazma kaydı yok ama bu fazda ${shellWritten.length} proje dosyası değişti (${head}) — dosyalar kabuk komutuyla yazılmış görünüyor. "Değişiklik gerekmedi" denmedi; faz yazma yolundan sürüyor.`,
          );
          await appendAudit(this.state.project_root, {
            ts: Date.now(),
            phase: 5,
            event: PHASE5_FILE_STATE_EVENT,
            caller: "mycl-orchestrator",
            detail: `files=${shellWritten.length} ui_file_write=0 | ${shellWritten.slice(0, 8).join(", ")}${shellWritten.length > 8 ? ` (+${shellWritten.length - 8})` : ""}`.slice(0, 300),
          }).catch((e: unknown) => log.warn("phase-5", "dosya durumu izi yazılamadı", e));
        } else {
          // YZLLM 2026-06-15 (re-test8 bulgusu): Ajan DOĞAL bitti (outcome="done" — fail/abort yukarıda
          // yakalandı) ama hiç dosya yazmadı → kod spec'i ZATEN karşılıyor, DEĞİŞİKLİK GEREKMEDİ (örn.
          // önceki iterasyon çözmüş; YouTube binding gibi). Önceden bu "hata" sayılıp SONSUZ retry/loop
          // yaratıyordu ("no ui-file-write" → fail → yeniden Faz 5 → aynı sonuç). Doğru davranış:
          // zaten-karşılanıyor → fazı TEMİZ tamamla (no-op). Ajan gerçekten üretemediyse de downstream
          // (Faz 6 görsel-inceleme + Faz 8 testler + 10-17 gate'ler) yakalar → fail-safe. return YOK:
          // dev-server-start + phase-5-complete'e DÜŞ (zorunlu dosya yukarıda denetlendi).
          emitChatMessage(
            "system",
            "✅ Faz 5: Kod spec'i ZATEN karşılıyor görünüyor — değişiklik gerekmedi (ajan inceledi, yazacak yeni bir şey bulmadı). Faz temiz geçiliyor; Faz 6'da UI'yi yine de inceleyeceksin.",
          );
          await appendAudit(this.state.project_root, {
            ts: Date.now(),
            phase: 5,
            event: "phase-5-no-change-needed",
            caller: "mycl-orchestrator",
            detail: "codegen doğal bitti + hiç write yok → kod zaten spec'i karşılıyor",
          });
        }
      }

      // NOT: `phase-5-complete` audit'i dev server READY olduktan sonra yazılır
      // (aşağıda). Kullanıcı kuralı (feedback-faz-fail-propagation):
      // dev server fail → Faz 5 fail → Faz 6'ye geçilmez.
      // Bu sayede audit'te `phase-5-complete` yoksa resume akışı current_phase=5
      // kalır ve Faz 5 yeniden çalıştırılır.
    }

    // CSP UYUMLULUK GATE (YZLLM 2026-06-17): Faz 5'in ürettiği her UI %100 CSP-uyumlu olmalı, unsafe-* YOK.
    // İki deterministik adım (csp-compliance.ts). HER İKİ mode (normal + tweak) buradan geçer.
    //  1) scanCspViolations → kodda unsafe-* GEREKTİREN yapı (inline event handler / eval / new Function /
    //     string-gövdeli timer / javascript: URL / inline style) varsa: deterministik DÜZELTİLEMEZ (kod
    //     mantığı) → Faz 5 FAIL, ajan düzeltir. (Meta'yı ihlal VARKEN eklemek uygulamayı kırardı → önce tarama.)
    //  2) ensureCspMeta → kod temizken giriş HTML'ine (Vite/static) katı CSP meta-tag YOKSA MyCL kendisi ekler
    //     (ajan atlasa bile politika shiplenir → %100). Next/SSR gibi giriş HTML'i yoksa no-html (skip + log).
    let cspViolations = await scanCspViolations(this.state.project_root);
    if (phase5GateStep(cspViolations.length > 0, "csp", this.gateAutofixTried) === "fix-and-rerun") {
      // Girdi ihlal listesinin TAMAMI (dosya:satır [tür] kesit) — bugünkü 200 karakterlik kesit değil.
      const all = cspViolations.map((v) => `${v.file}:${v.line} [${v.kind}] ${v.snippet}`).join("\n");
      const ran = await this.fixGateInPlace(
        "csp",
        `CSP ihlali: ${cspViolations.length}`,
        `CSP violations (code requires unsafe-inline/unsafe-eval; fix each at the given file:line — JSX handler, CSS class, CSS custom property):\n${all}` +
          // Prompt 204: listede geçen her tür için şart ve düzeltme yolu (şablondaki uzun anlatımın yerine).
          cspFixHints(cspViolations.map((v) => v.kind)).map((h) => `\n- ${h}`).join(""),
      );
      if (this.userAborted) return this.abortedDuringGateFix();
      if (ran) cspViolations = await scanCspViolations(this.state.project_root);
      await this.reportGateFix("csp", ran && cspViolations.length === 0);
    }
    if (cspViolations.length > 0) {
      const summary = cspViolations
        .slice(0, 10)
        .map((v) => `${v.file}:${v.line} [${v.kind}] ${v.snippet}`)
        .join("\n");
      emitError("phase-5: CSP ihlali — kod unsafe-* gerektiriyor", summary);
      emitChatMessage(
        "error",
        `🔒 Faz 5: CSP ihlali (${cspViolations.length}) — üretilen kod \`unsafe-inline\`/\`unsafe-eval\` ` +
          `gerektiren yapı içeriyor (inline event handler / eval / inline style / javascript:). %100 CSP için ` +
          `bunlar düzeltilmeli (JSX onClick, harici CSS-class, CSS değişkeni). Faz 5 başarısız sayıldı.`,
      );
      this.lastFailReason = `CSP ihlali (${cspViolations.length}): ${summary.slice(0, 200)}`;
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 5,
        event: "phase-5-csp-violation",
        caller: "mycl-orchestrator",
        detail: `${cspViolations.length} ihlal: ${[...new Set(cspViolations.map((v) => v.kind))].join(",")}`,
      });
      return "fail";
    }
    // KURAL SUSTURMA (prompt 175) ve ÖLÇÜ AYARI (prompt 176 B): bu istekte eklenen onaysız susturma işareti (eslint-disable,
    // # noqa, nosemgrep …) ya da gevşetilen ölçü ayarı (dışlama, kural kapatma, eşik, kapı betiği …) Faz 5'i geçirmez. Ölçü bütün
    // istektir (istek tabanına göre net artış); CSP kapısıyla aynı yol: fazın içinde TEK düzeltme (işareti ya da gevşetmeyi kaldır,
    // nedeni düzelt), sonra yeniden ölçüm; geçmezse listeyle düşüş. Normal ve rötuş kipi.
    let supp = await this.restoreOldTestsTouchedHere().then(() => measureRequestIntegrity(this.state)); // prompt 281: önce Faz 5 eski test geri alımı
    const iterKey = this.state.iteration_started_at ?? "";
    await reportIntegrityMeasureGaps(this.state.project_root, 5, supp, "phase-5-suppression-unverified", iterKey);
    if (phase5GateStep(supp.status === "fail", "suppression", this.gateAutofixTried) === "fix-and-rerun") {
      const suppLines = integrityLines(supp.violations.filter((v) => v.kind === "rule-suppression"));
      const confLines = integrityLines(supp.violations.filter((v) => v.kind === "check-config-weakening"));
      const ran = await this.fixGateInPlace(
        "suppression",
        `${integrityHeadline(supp.violations)}: ${new Set(supp.violations.map((v) => v.file)).size} dosya`,
        [
          ...(suppLines.length > 0
            ? [
                `Rule-suppression markers added in this request (a rule must not be silenced; REMOVE each marker and fix the rule's cause at the given file:line):\n${suppLines.join("\n")}`,
                ...SUPPRESSION_FIX_GUIDANCE,
              ]
            : []),
          ...(confLines.length > 0
            ? [`Check configuration loosened in this request (revert these changes):\n${confLines.join("\n")}`, ...CHECK_CONFIG_FIX_GUIDANCE]
            : []),
        ].join("\n"),
      );
      if (this.userAborted) return this.abortedDuringGateFix();
      if (ran) {
        supp = await measureRequestIntegrity(this.state);
        await reportIntegrityMeasureGaps(this.state.project_root, 5, supp, "phase-5-suppression-unverified", iterKey);
      }
      await this.reportGateFix("suppression", ran && supp.status !== "fail");
    }
    if (supp.status === "fail") {
      const lines = integrityLines(supp.violations);
      emitChatMessage(
        "error",
        `⛔ Faz 5: bu istekte ${integrityHeadline(supp.violations)} (${lines.length}) — kural susturularak ya da ölçü gevşetilerek kapı geçilemez, nedeni düzeltilmeli. Faz 5 başarısız sayıldı.\n` +
          lines.slice(0, 10).map((l) => `• ${l}`).join("\n"),
      );
      this.lastFailReason = integrityFailReason(supp.violations); // prompt 238: susturmada düzeltme hedefi
      for (const [kind, event] of [
        ["rule-suppression", "phase-5-suppression-refused"],
        ["check-config-weakening", "phase-5-check-config-refused"],
      ] as const) {
        const vs = supp.violations.filter((v) => v.kind === kind);
        if (vs.length === 0) continue;
        await appendAudit(this.state.project_root, {
          ts: Date.now(),
          phase: 5,
          event,
          caller: "mycl-orchestrator",
          detail: integrityLines(vs).join(" | ").slice(0, 300),
        });
      }
      return "fail";
    }
    const cspMeta = await ensureCspMeta(this.state.project_root);
    if (cspMeta.action === "added") {
      emitChatMessage(
        "system",
        `🔒 CSP: kod zaten uyumlu; katı CSP politikası \`${cspMeta.file}\`'e otomatik eklendi → %100 CSP (unsafe-* yok).`,
      );
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 5,
        event: "phase-5-csp-meta-added",
        caller: "mycl-orchestrator",
        detail: `strict CSP meta eklendi: ${cspMeta.file}`,
      });
    } else if (cspMeta.action === "no-html") {
      // Vite/static giriş HTML'i yok (Next/SSR vb.) → meta deterministik eklenemez; ajan talimatı geçerli.
      log.info("phase-5", "csp meta skip — giriş HTML bulunamadı (Next/SSR olabilir)");
    }

    // Tweak mode'da dev server zaten ayakta — HMR yansıtır; spawn skip
    // (yeni spawn pid çakışmasına neden olur). pending_ui_tweak statePatch'te
    // temizlenir → Phase 6 tekrar çağrıldığında state temiz.
    if (isTweakMode && this.state.dev_server_pid) {
      this.statePatch = { ...this.statePatch, pending_ui_tweak: undefined };
      // YZLLM 2026-06-18 KRİTİK (canlı remax_BO): tweak HMR'ı dev-server'ı 500'e düşürebilir (HMR bad-state) →
      // eski kod "Tweak uygulandı, dev server zaten ayakta" deyip 200 DOĞRULAMADAN complete diyordu → TÜM route
      // 500 veren BOZUK app Faz 6 incelemesine geçiyordu. FIX: tweak sonrası dev-server'ın 2xx/3xx servis ettiğini
      // DOĞRULA. Servis ediyorsa HMR yansıttı → complete. ETMİYORSA HMR bozulmuş → bozuk server'ı ÖLDÜR +
      // aşağıdaki normal başlatma yoluna DÜŞ (return YOK → tryDevServerChain ile yeniden başlatılır).
      const tweakProbe = [...new Set([5173, 3000, 5174, 5175, 5176, 5177, 8080, 4321, 5000, 3001])];
      const serving = (
        await Promise.all(tweakProbe.map((p) => waitForDevServer(p, 1500, { okOnly2xx: true })))
      ).some(Boolean);
      if (serving) {
        emitChatMessage(
          "system",
          fixNoEditVerify
            ? "✅ Faz 5 kapıları geçti — dev server düzgün yanıt veriyor (2xx/3xx); düzeltme isteği dosya değiştirmeden çözüldü."
            : "Tweak uygulandı. Dev server düzgün yanıt veriyor (2xx/3xx) — HMR ile browser otomatik yenilendi.",
        );
        log.info("phase-5", "tweak complete (dev server serving 2xx/3xx)");
        disarmRollback(); // faz başarıyla bitti → iyi işi kilitle (geri-alınmasın)
        return "complete";
      }
      emitChatMessage(
        "system",
        "⚠️ Tweak sonrası dev server düzgün yanıt vermiyor (HMR bozulmuş olabilir) — yeniden başlatılıyor…",
      );
      log.warn("phase-5", "tweak: dev server not serving 2xx — killing + restart via normal launch");
      stopActiveDevServer(this.state); // bozuk server'ı öldür + state.dev_server_pid temizle (port serbest kalır)
      // return YOK → aşağıdaki cmds/candidates + tryDevServerChain ile temiz YENİDEN başlatma.
    }

    // Boot-resume / Faz-6-deferred re-entry: Faz 5 yeniden çalışıyor ve state'te
    // eski bir dev_server_pid kalmış olabilir. Yeni spawn'dan ÖNCE eski process'i
    // temiz kapat — aksi halde orphan + port çakışması (tweak yolu yukarıda zaten
    // skip etti, buraya yalnız gerçek (re-)spawn gerektiğinde gelinir).
    if (this.state.dev_server_pid !== undefined) {
      stopActiveDevServer(this.state);
    }

    // Dev server'ı arka planda başlat + tarayıcıyı aç. Faz 6 (UI Review) bu
    // sayede kullanıcıya görünen UI üzerinde anlamlı sorular sorabilir.
    // spawn detached → orchestrator çıkışından bağımsız yaşar; kullanıcı
    // dev server'ı kendisi durdurmalı (Ctrl+C terminalde).
    //
    // Kullanıcı kuralı (feedback-faz-fail-propagation): dev server fail →
    // hard fail. Pipeline Phase 6'ye geçmez; kullanıcı `buildDevServerFail
    // Message` diagnostic'ini görür, manuel düzeltir, "devam et" yazar →
    // current_phase=6 kalır, Phase 5 yeniden başlar.
    //
    // Chain runner (2026-05-20): tek-app yerine aday komut listesi denenir.
    // todomaster gibi full-stack projelerde `npm run dev` backend başlatır →
    // chain ikinci aday (`npm run dev:frontend` veya `npx vite`) ile Vite'a
    // ulaşır. Backward compat: tek-aday durumunda davranış aynı.
    const DEV_SERVER_TIMEOUT_MS = 20_000;
    const stack = detectStack(this.state.project_root);
    const scripts = readNodeScripts(this.state.project_root);
    const cmds = await devServerCandidates(stack, scripts, this.state.project_root); // profil `dev` öncelikli (KATI #1; non-Node web-server düzeltmesi)
    if (cmds.length === 0) {
      emitChatMessage(
        "error",
        `❌ Faz 5: Dev server için komut türetilemedi (stack=${stack}). package.json scripts kontrol edin.`,
      );
      this.lastFailReason = `dev server command not derivable (stack=${stack})`;
      return "fail";
    }
    const candidates = cmds.map((cmd) => ({
      cmd,
      ports: expectedPortsFor(cmd, scripts, this.state.project_root),
    }));
    // Vite plugin inject — UI runtime hatalarını yakalama (idempotent).
    try {
      await ensureViteRuntimeInjection(this.state.project_root, {
        allowSourceEdit: viteSourceEditAllowed(this.state),
        gitignoreOnlyIfExists: this.state.origin === "foreign",
      });
    } catch (err) {
      // Load-bearing (sessiz-fallback denetimi): bu enjeksiyon UI çalışma-anı hatalarını yakalar → başarısızsa
      // runtime hataları sessizce yakalanmayabilir. log.warn→log.error + GÖRÜNÜR (kullanıcı bilsin).
      log.error("phase-5", "vite runtime-hata yakalama enjekte edilemedi — runtime hataları yakalanmayabilir", err);
      emitChatMessage("system", "⚠️ UI çalışma anı hatalarını yakalama enjekte edilemedi — bazı çalışma anı hataları otomatik yakalanmayabilir.");
    }
    // dev-ortam ≠ proje sorunu: dev server ZATEN çalışıyor mu? Kullanıcı dışarıdan başlatmış olabilir
    // (örn. MyCL 5173'te başlatamadı, kullanıcı 5176'da elle çalıştırdı). Spawn'dan ÖNCE aday + yaygın dev
    // portlarını KISA + PARALEL yokla; biri dev-server yanıtı veriyorsa onu KULLAN — boşuna yeniden başlatma/
    // fail etme + orkestratör bunu gereksiz tam-debug'a sokmasın. Phase 6 smoke testi yanlış server'ı yine yakalar.
    const probePorts = [
      ...new Set([...candidates.flatMap((c) => c.ports), 5173, 5174, 5175, 5176, 5177, 5178, 3000]),
    ];
    const existing = (
      await Promise.all(
        // okOnly2xx: yalnız 2xx/3xx servis eden server'ı "var" say — 500-veren/ölen (tweak-kill sonrası
        // yarı-ölü) bir server'ı YENİDEN KULLANMA (bozuk-yeşil önlenir; tweak-restart race'i kapanır).
        probePorts.map(async (p) => ({ p, up: await waitForDevServer(p, 1000, { okOnly2xx: true }) })),
      )
    ).find((r) => r.up);
    if (existing) {
      emitChatMessage(
        "system",
        `✅ Dev server zaten port ${existing.p}'te çalışıyor (dışarıdan başlatılmış görünüyor) — onu kullanıyorum, yeniden başlatmıyorum.`,
      );
      // Prompt 148: bu oturumda bu proje için sekme açıldıysa yeniden açılmaz (proje başına tek sekme).
      if (!openProjectBrowserOnce(this.state.project_root, `http://localhost:${existing.p}`, openBrowser)) {
        emitChatMessage("system", `ℹ️ Uygulama bu oturumda tarayıcıda açılmıştı — yeni sekme açmıyorum (sekme kapandıysa: http://localhost:${existing.p}).`);
      }
      if (!isTweakMode) {
        try {
          await runVisualDesignAgent(this.state, existing.p, this.config);
        } catch (err) {
          log.warn("phase-5", "visual design agent (external) error (non-blocking)", err);
        }
      }
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 5,
        event: "phase-5-complete",
        caller: "mycl-orchestrator",
        detail: `external dev server detected on port ${existing.p} (not spawned)`,
      });
      log.info("phase-5", "complete (external dev server)", { port: existing.p });
      disarmRollback(); // faz başarıyla bitti → iyi işi kilitle (geri-alınmasın)
      return "complete";
    }
    // KÖK FIX (YZLLM 2026-06-17, "cache kazımasını boşver" — semptomu değil kökü çöz):
    // Bağımlılık kurulumunu MyCL'in KENDİSİ garanti eder, codegen'e BIRAKMAZ. Eski davranış:
    // codegen `npm install`'ı arka planda çalıştırıp BEKLEMEDEN "başardı (exit 0)" sanıyordu →
    // node_modules eksik → `--offline`/cache-kazıma → `sh: next: command not found` → dev-server
    // hiç kalkmıyor → Faz 5 takılıyordu. Correct-by-construction: codegen yalnız dosya + tam
    // package.json yazar; KURULUMU burada MyCL SENKRON + TAM-bekleyerek yapar.
    // STACK-AGNOSTİK: installCmd profile'dan çözülür (npm/pip/cargo…); profile yoksa npm fallback —
    // o durumda yalnız package.json varsa koş (static/no-manifest projeyi kırma). Yalnız CREATE
    // iterasyonu (tweak'te deps zaten var, dış-server kontrolü de geçildiyse server zaten ayakta).
    // Fail SOFT (sessiz fallback yok): görünür asıl-hata + dev-server yine denenir; gerçek eksik
    // bağımlılığı dev-server tanısı + error-analysis yüzeye çıkarır.
    if (isCreateIteration) {
      const runInstall =
        !!this.state.stack ||
        (await stat(join(this.state.project_root, "package.json"))
          .then(() => true)
          .catch(() => false));
      if (runInstall) {
        emitChatMessage(
          "system",
          `📦 Bağımlılıklar kuruluyor — \`${installCmd}\` (MyCL garanti eder, codegen'e bırakılmaz)…`,
        );
        const runCreateInstall = (): Promise<{ code: number; out: string }> =>
          execAsync(installCmd, {
            cwd: this.state.project_root,
            timeout: 600_000,
            maxBuffer: 16 * 1024 * 1024,
            env: { ...safeEnv(), LC_ALL: "C" },
          }).then(
            (r) => ({ code: 0, out: `${r.stdout}${r.stderr}` }),
            (e: NodeJS.ErrnoException & {
              code?: number;
              stdout?: string;
              stderr?: string;
            }) => ({
              code: typeof e.code === "number" ? e.code : 1,
              out: `${e.stdout ?? ""}${e.stderr ?? e.message ?? ""}`,
            }),
          );
        let inst = await runCreateInstall();
        // Prompt 113: işletim sistemi bir programı başlar başlamaz öldürdüyse kapı içi kurulum düzeltmesi YOK (bildirim
        // dosyasını değiştirmek engeli kaldırmaz).
        let blocked = inst.code !== 0 ? await osBlockedInstallProgram(inst.out, this.state.project_root) : null;
        if (!blocked && phase5GateStep(inst.code !== 0, "install", this.gateAutofixTried) === "fix-and-rerun") {
          // Girdi: kurulum komutu + çıktının son satırları (installFailureReason metni). Sonra AYNI kurulum adımı.
          const ran = await this.fixGateInPlace(
            "install",
            `kurulum: ${installCmd}, exit ${inst.code}`,
            installFailureReason({ cmd: installCmd, outputTail: installOutputTail(inst.out) }),
          );
          if (this.userAborted) return this.abortedDuringGateFix();
          if (ran) inst = await runCreateInstall();
          await this.reportGateFix("install", ran && inst.code === 0);
          if (ran && inst.code !== 0) blocked = await osBlockedInstallProgram(inst.out, this.state.project_root);
        }
        if (inst.code !== 0 && blocked) return this.osBlockedInstallFail(installCmd, blocked);
        if (inst.code === 0) {
          emitChatMessage("system", "📦 Bağımlılıklar kuruldu.");
          await appendAudit(this.state.project_root, {
            ts: Date.now(),
            phase: 5,
            event: "phase-5-install-ok",
            caller: "mycl-orchestrator",
            detail: installCmd,
          });
        } else {
          installFailOutput = installOutputTail(inst.out);
          // 2026-11-28 (koşu 33): kurulum düşünce uygulama BAŞLATILMAZ — başlatma hataları ("vite: command not found")
          // asıl nedenin sonucudur. Düşüş nedeni kurulum komutu + çıktının son satırları; düzeltme yoluna bu gider.
          emitChatMessage(
            "error",
            `📦 Bağımlılık kurulumu başarısız (\`${installCmd}\`, exit ${inst.code}) — uygulamayı başlatmayı denemiyorum. ` +
              `Kurulum çıktısının son satırları:\n\`\`\`\n${installFailOutput}\n\`\`\``,
          );
          await appendAudit(this.state.project_root, {
            ts: Date.now(),
            phase: 5,
            event: "phase-5-install-fail",
            caller: "mycl-orchestrator",
            detail: `${installCmd} exit=${inst.code} ${installFailOutput.slice(-300)}`,
          });
          this.lastFailReason = installFailureReason({ cmd: installCmd, outputTail: installFailOutput });
          return "fail";
        }
      }
    }
    emitChatMessage(
      "system",
      `Dev server başlatılıyor — aday komut(lar): ${cmds.map((c) => `\`${c}\``).join(", ")}…`,
    );
    // AKILLI RUN (YZLLM 2026-07-14, "MyCL stack'i biliyor; eksik olanı tamamlamaya çalışmalı ve bana söylemeli"):
    // app bir servise (DB/cache) bağlanamayıp çöktüyse (ECONNREFUSED) → launchWithProvision eksik servisi tespit eder +
    // TAMAMLAMAYA çalışır (docker-compose) + dev-server'ı BİR KEZ retry eder. TEK KAYNAK helper — "projeyi çalıştır"
    // komutu da (intent-router) AYNI helper'ı kullanır (drift yok). Başarılı retry → aşağıdaki success yoluna düşer.
    const launch = async (): Promise<Awaited<ReturnType<typeof launchWithProvision>>> => {
      const r = await launchWithProvision(
        this.state.project_root,
        candidates,
        DEV_SERVER_TIMEOUT_MS,
        // create-iterasyonda deps yukarıda zaten kuruldu; stackId emniyet ağı (kurulum atlandı/kısmî kaldıysa
        // "Cannot find module" crash'inde helper profil install'ıyla tamamlar). Deps kuruluysa detectMissingDeps=false
        // → no-op. stackId TAZE detectStack'ten (satır 583) → greenfield'de state.stack=unknown tuzağına düşmez.
        { stackId: stack },
      );
      if (r.provisionAudit) {
        await appendAudit(this.state.project_root, {
          ts: Date.now(),
          phase: 5,
          event: "phase-5-service-provision",
          caller: "mycl-orchestrator",
          detail: r.provisionAudit,
        });
      }
      return r;
    };
    let launched = await launch();
    // Prompt 113: yardımcının kurulumunda işletim sistemi bir programı öldürdüyse düzeltme yok.
    const launchKilled = (f: NonNullable<typeof launched.installFailed>) => f.osKilled ?? osKilledProgram(f.outputTail);
    let launchBlocked = launched.installFailed
      ? await confirmOsBlocked(launchKilled(launched.installFailed), this.state.project_root)
      : null;
    if (
      !launchBlocked &&
      phase5GateStep(!!launched.installFailed, "install", this.gateAutofixTried) === "fix-and-rerun" &&
      launched.installFailed
    ) {
      // Yardımcının kurulumu düştü (uygulama başlatılmadı) → fazın içinde düzelt + AYNI adım (kurulum + başlatma).
      const ran = await this.fixGateInPlace(
        "install",
        `kurulum: ${launched.installFailed.cmd}`,
        installFailureReason(launched.installFailed),
      );
      if (this.userAborted) return this.abortedDuringGateFix();
      if (ran) launched = await launch();
      await this.reportGateFix("install", ran && !launched.installFailed);
      if (ran && launched.installFailed) {
        launchBlocked = await confirmOsBlocked(launchKilled(launched.installFailed), this.state.project_root);
      }
    }
    if (launched.installFailed && launchBlocked) return this.osBlockedInstallFail(launched.installFailed.cmd, launchBlocked);
    const { result: chainResult, installFailed } = launched;
    if (installFailed) {
      // 2026-11-28 (koşu 33): yardımcının kurulumu düştü → uygulama başlatılmadı; ileti yardımcıda verildi.
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 5,
        event: "phase-5-install-fail",
        caller: "mycl-orchestrator",
        detail: `${installFailed.cmd} ${installFailed.outputTail.slice(-300)}`,
      });
      this.lastFailReason = installFailureReason(installFailed);
      return "fail";
    }
    if (!chainResult.ok || !chainResult.handle || !chainResult.cmd) {
      const lastAttempt =
        chainResult.attempts[chainResult.attempts.length - 1];
      const attemptOutput = chainResult.attempts
        .map((a) => a.output)
        .filter((o): o is string => !!o)
        .join("\n---\n");
      const diagnostic = await buildDevServerFailMessage(
        this.state.project_root,
        lastAttempt?.reason === "process_died" ? -1 : 0,
        lastAttempt?.port ?? 5173,
        DEV_SERVER_TIMEOUT_MS,
        {
          output: attemptOutput,
          commands: chainResult.attempts.map((a) => a.cmd),
          // Prompt 202: zaman aşımı "öldü" diye yazılmasın; PORT verildi mi iletide görünsün.
          lastReason: lastAttempt?.reason,
          portEnv: lastAttempt?.portEnv,
        },
      );
      const attemptsLog = chainResult.attempts
        .map((a) => `  • \`${a.cmd}\` (port=${a.port}, ${a.reason})`)
        .join("\n");
      // GERÇEK spawn çıktısı (kör-teşhis fix, YZLLM 2026-06-10): stderr/spawn-error.
      // E2BIG/ENOENT/script-eksik artık görünür → analiz DOĞRU yeri tamir eder, node_modules silmez.
      const realOutput = [
        installFailOutput
          ? `[MyCL bağımlılık kurulumu başarısız — \`${installCmd}\`]\n${installFailOutput}`
          : "",
        ...chainResult.attempts.map((a) => a.output).filter((o): o is string => !!o),
      ]
        .filter(Boolean)
        .join("\n---\n");
      // Baş + son (deneme koşusu 11): eskiden yalnız son 1500 karakter → uzun yığında ilk hata satırı düşüyordu.
      const realOutputShown = clipHeadTail(realOutput, 700, 800);
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 5,
        event: "phase-5-dev-server-fail",
        caller: "mycl-orchestrator",
        detail: `attempts=${chainResult.attempts.length} timeout=${DEV_SERVER_TIMEOUT_MS}ms${realOutput ? ` error=${extractErrorLines(realOutput, 1)[0] ?? ""} output=${realOutput.slice(-300)}` : ""}`,
      });
      emitChatMessage(
        "error",
        `${diagnostic}\n\nDenenen komutlar (hepsi başarısız):\n${attemptsLog}` +
          (realOutput ? `\n\n**Sürecin gerçek çıktısı (asıl hata):**\n\`\`\`\n${realOutputShown}\n\`\`\`` : ""),
      );
      log.warn("phase-5", "dev server chain exhausted", {
        attempts: chainResult.attempts,
      });
      // lastFailReason → failPhase → error-analysis detail. GERÇEK çıktı buraya konur ki
      // analiz "timeout" değil ASIL hatayı (E2BIG vb.) görsün → doğru fix, döngü kırılır.
      this.lastFailReason =
        `dev server chain exhausted (${chainResult.attempts.length} attempts)` +
        // Prompt 202: son denemenin gerçekleri (zaman aşımı mı çöküş mü, PORT verildi mi, çıktıdaki başka port).
        (lastAttempt ? `\n${devServerFailFacts(lastAttempt)}` : "") +
        (realOutput ? `\n\nSpawn output (the actual error — diagnose THIS, not generic causes):\n${realOutputShown}` : "");
      return "fail";
    }
    const handle = chainResult.handle;
    const usedCmd = chainResult.cmd;
    // Birleştir, ezme: rötuş kipinde yukarıda konan `pending_ui_tweak: undefined` korunmalı.
    this.statePatch = { ...this.statePatch, dev_server_pid: handle.pid };
    noteManagedApp(handle.pid, handle.port, handle.recentOutput);
    replaceActiveWatcher({
      pid: handle.pid,
      stdout: handle.stdout,
      stderr: handle.stderr,
      projectRoot: this.state.project_root,
      dbPath: `${this.state.project_root}/error_folder/mycl_errors.db`,
      config: this.config,
    });
    await appendAudit(this.state.project_root, {
      ts: Date.now(),
      phase: 5,
      event: "ui-dev-server-spawn",
      caller: "mycl-orchestrator",
      detail: `pid=${handle.pid} port=${handle.port} cmd=${usedCmd} prior_attempts=${chainResult.attempts.length}`,
    });

    // BUILD-BREAKER YAKALAMA (YZLLM 2026-06-18, canlı remax_BO HelpButton): dev-server "ayakta" YETMEZ —
    // codegen build-kıran bir hata ürettiyse (`'use client'` bileşeni server-only/`fs` modül import etmiş →
    // client bundle'a sızar → Next.js tüm build'i kırar; ya da syntax/runtime hatası) dev-server AYAKTA ama
    // `/` KALICI 5xx verir. Eskiden tryDevServerChain "ready" (herhangi HTTP yanıtı) deyip "✅ hazır" diyordu
    // → bozuk app Faz 6 incelemesine geçiyordu (kullanıcı 500 görüyordu). Artık `/` gerçekten SERVİS ediyor mu
    // (5xx HARİÇ: 2xx/3xx/4xx OK) doğrula; KALICI 5xx ise BUILD bozuk → failPhase → Faz 0 debug ASIL hatayı
    // bulup düzeltir. `serving` polling'i geçici derleme-500'ünü tolere eder, yalnız kalıcı 5xx fail eder;
    // 4xx'i kabul eder (404-on-`/` app yanlış-pozitif yok). Restart build hatasını ÇÖZMEZ → bu debug işi.
    const servingOk = await waitForDevServer(handle.port, 15_000, { serving: true });
    if (!servingOk) {
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 5,
        event: "phase-5-dev-server-5xx",
        caller: "mycl-orchestrator",
        detail: `dev server up (pid=${handle.pid} port=${handle.port}) but \`/\` serves persistent 5xx — BUILD broken`,
      });
      emitChatMessage(
        "error",
        `⚠️ Dev server ayakta (port ${handle.port}) ama \`/\` kalıcı olarak **5xx** veriyor — codegen build'i kıran bir hata üretti (en olası: \`'use client'\` bileşeni server-only/\`fs\`/\`server-only\` modülü import etmiş; ya da syntax/runtime hatası). "Ayakta" yetmez, app SERVİS etmeli → Faz 0 debug ASIL hatayı bulup düzeltecek.`,
      );
      this.lastFailReason =
        "The dev server process is UP but `/` serves a PERSISTENT 5xx response. The dev server started fine — the BUILD is broken. Most likely a `'use client'` component imports a server-only module (one that does `import 'server-only'` or uses `fs`/`node:*`), leaking it into the client bundle → Next.js fails the whole build → every route 5xx. (Other possibilities: a syntax/runtime error in a shared layout/module.) Diagnose the ACTUAL compile/build error — check client components' imports against server-only modules. Do NOT treat this as an environment/timeout/restart problem; a restart will NOT fix a broken build.";
      return "fail";
    }

    if (chainResult.attempts.length > 0) {
      const priorList = chainResult.attempts
        .map((a) => `\`${a.cmd}\``)
        .join(", ");
      emitChatMessage(
        "system",
        `Dev server hazır: pid=${handle.pid}, port ${handle.port}, komut=\`${usedCmd}\`. (Daha önce denenip başarısız olanlar: ${priorList})`,
      );
    } else {
      emitChatMessage(
        "system",
        `Dev server hazır: pid=${handle.pid}, port ${handle.port}, komut=\`${usedCmd}\`.`,
      );
    }

    // Prompt 148: Faz 5'in ilk açılışı aynen (kural 8); aynı oturumda aynı proje ve adres için ikinci sekme açılmaz.
    const opened = openProjectBrowserOnce(this.state.project_root, `http://localhost:${handle.port}`, openBrowser);
    emitChatMessage(
      "system",
      opened
        ? `✅ Dev server hazır: http://localhost:${handle.port}. Tarayıcı açılıyor.`
        : `✅ Dev server hazır: http://localhost:${handle.port}. Uygulama bu oturumda tarayıcıda açılmıştı — sekmeyi yenilemen yeter (sekme kapandıysa: http://localhost:${handle.port}).`,
    );

    // GÖRSEL TASARIM AJANI (YZLLM 2026-06-17): dev-server hazır → estetik rötuş (screenshot → vision-claude →
    // CSS güzelleştir). Faz 6 (kullanıcı incelemesi) ÖNCESİ → kullanıcı daha güzel bir başlangıç görür.
    // non-blocking (kendi içinde fail-soft) + tweak-skip (kullanıcı-spesifik tweak'i ezmesin).
    if (!isTweakMode) {
      try {
        await runVisualDesignAgent(this.state, handle.port, this.config);
      } catch (err) {
        log.warn("phase-5", "visual design agent error (non-blocking)", err);
      }
    }

    // SUCCESS path — burada `phase-5-complete` audit yazılır. Audit'te yoksa
    // resume akışı Phase 5'i yeniden çalıştırır.
    await appendAudit(this.state.project_root, {
      ts: Date.now(),
      phase: 5,
      event: "phase-5-complete",
      caller: "mycl-orchestrator",
      detail: `output_verified + dev server ready on port ${handle.port}`,
    });
    log.info("phase-5", "complete");
    disarmRollback(); // faz başarıyla bitti → iyi işi kilitle (geri-alınmasın)
    return "complete";
  }
}
