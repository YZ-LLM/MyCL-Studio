// regression-guard — fix/debug SONRASI tam test regresyonu (YZLLM 2026-06-12: "güveni kökten sağlamlaştır").
//
// SORUN: Faz 8 (TDD) testleri bir kez geçince, SONRAKİ fazlardaki (10-17 lint/perf/güvenlik) gate-autofix VEYA
// debug düzeltmeleri kodu değiştirir ama testleri YENİDEN KOŞMAZ → bir fix başka bir özelliği sessizce bozabilir
// (regresyon) ve "yeşil" sahte olur. Bu guard: bir fix uygulandıktan sonra TÜM test takımını koşar; kırmızıysa
// regresyon yakalanır (sessiz bozulma engellenir). Faz 8'in anchor'ıyla aynı test komutunu kullanır.

import { promisify } from "node:util";
import { exec } from "node:child_process";
import { resolveMechanicalCmd } from "./base/mechanical-runner.js";
import { isApiAccountError, isEnvironmentError } from "./claude-api.js";
import { safeEnv } from "./safe-env.js";
import { appendAudit, readAuditLog } from "./audit.js";
import { ADVERSARIAL_RED_TESTS_EVENT, adversarialRedTestsSince, parseAdversarialRedTests, refutedAdversarialPlan } from "./phase-8.js";
import { emitChatMessage } from "./ipc.js";
import { log } from "./logger.js";
import { REGRESSION_GUARD_GREEN_DETAIL } from "./harness-verdict.js";
import { OLD_TEST_RESTORED_EVENT, putBackRestoredOldTests, restoreOldTestLosses } from "./gate-autofix.js";
import type { MyclConfig } from "./config.js";
import type { PhaseId, State } from "./types.js";
import { baselineFromRun, parseFailures, regressionFailureText, regressionVerdict, testNamesLine, type RegressionBaseline } from "./regression-diff.js";

/**
 * Prompt 251: Faz 9 düzeltmesinden sonra MyCL'in kabul ettiği takım durumu (yeşil, yeni kırılma yok ya da kullanıcı kırmızıyla
 * devam dedi). Ayrıntı düşman testi kaydıyla aynı JSON (`{cmd, failures, files}`); isteğin test çapası olarak okunur.
 */
export const FIX_SUITE_EVENT = "risk-fix-suite";

type AnchorEvent = { phase: number; event: string; ts?: number; detail?: unknown };

/**
 * SAF (prompt 251, deneme 273): bu isteğin son kabul edilen test durumu (çapa): yinelemenin son düşman testi kaydı (Faz 8 sonu) ya da
 * son Faz 9 düzeltme kaydı (`FIX_SUITE_EVENT`), hangisi sonraysa; ikisi de yoksa ve Faz 8 tam takım yeşille kapandıysa (`suite=true`)
 * boş küme. Kayıt okunamıyor, kümesi bilinmiyor ya da başka komutla alınmışsa null (çapa yok: temel bugünkü gibi).
 */
export function requestSuiteAnchor(events: ReadonlyArray<AnchorEvent>, sinceTs: number, cmd: string): Set<string> | null {
  let last: AnchorEvent | null = null;
  let suiteGreen = false;
  for (const e of events) {
    if ((e.ts ?? 0) < sinceTs) continue;
    if ((e.phase === 8 && e.event === ADVERSARIAL_RED_TESTS_EVENT) || (e.phase === 9 && e.event === FIX_SUITE_EVENT)) last = e;
    if (e.phase === 8 && e.event === "phase-8-complete" && /(?:^|\s)suite=true(?:\s|$)/.test(String(e.detail ?? ""))) suiteGreen = true;
  }
  if (!last) return suiteGreen ? new Set() : null;
  const r = parseAdversarialRedTests(last.detail);
  if (!r || r.failures === null || r.cmd !== cmd) return null;
  return new Set(r.failures);
}

/**
 * SAF (prompt 251): düzeltme öncesi temelden, isteğin çapasında geçen testleri çıkarır. Deneme 273: Faz 9'un arayüz düzeltmesi on
 * testi kırdı; Faz 10'un lint düzeltmesinden önce alınan temel onları "önceden var olan" saydı, kırmızı takım Faz 14'e kadar yürüdü.
 * Çapa yoksa ya da temel yeşilse temel aynen.
 */
export function withRequestAnchor(base: RegressionBaseline, anchor: Set<string> | null): RegressionBaseline {
  if (!anchor || base.green) return base;
  const broken = [...base.failures].filter((t) => !anchor.has(t));
  if (broken.length === 0) return base;
  return { failures: new Set([...base.failures].filter((t) => anchor.has(t))), green: false, brokenInRequest: broken };
}

/**
 * Çapayı denetim kaydından okur; okunamazsa null (temel bugünkü gibi, görünür log). Prompt 267: Faz 8 düzeltme kipi de aynı yolu
 * kullanır (kural tek kaynakta); `onUnreadable` verilirse okuma hatası çağırana da bildirilir (sohbet satırı için).
 */
export async function anchorFor(state: State, cmd: string, onUnreadable?: (error: string) => void): Promise<Set<string> | null> {
  try {
    return requestSuiteAnchor(await readAuditLog(state.project_root), state.iteration_started_at ?? 0, cmd);
  } catch (e) {
    log.warn("regression-guard", "istek çapası okunamadı — temel düzeltme öncesi koşuya göre", { error: String(e) });
    onUnreadable?.(String(e));
    return null;
  }
}

const execAsync = promisify(exec);

async function runSuite(cmd: string, root: string): Promise<{ code: number; out: string }> {
  try {
    const r = await execAsync(cmd, { cwd: root, timeout: 300_000, maxBuffer: 8 * 1024 * 1024, env: { ...safeEnv(), LC_ALL: "C" } });
    return { code: 0, out: `${r.stdout ?? ""}\n${r.stderr ?? ""}` };
  } catch (e) {
    const err = e as { code?: number; stdout?: string; stderr?: string };
    return { code: typeof err.code === "number" ? err.code : 1, out: `${err.stdout ?? ""}\n${err.stderr ?? ""}` };
  }
}

/**
 * Kapı düzeltmesi BAŞLAMADAN önce test temeli (2026-11-28, ekransız deneme koşusu 32). KANIT: takım düzeltmeden önce
 * de 4 kırık testle kırmızıydı; Faz 10'un lint düzeltmesinden sonra denetim "bu fix BAŞKA testleri bozdu" dedi ve akış
 * ikinci bir Faz 9'a döndü (24 dk 46 sn). Faz 8 aynı işi temel alarak yapıyordu; kural aynı (`baselineFromRun`).
 * Test komutu yok / çözümlenemedi / ortam hatası / çıktı ayrıştırılamadı → null (denetim bugünkü mutlak davranışta kalır;
 * komut ve ortam sorunlarını denetimin kendisi görünür söyler).
 */
export async function captureRegressionBaseline(state: State, afterPhase: PhaseId): Promise<RegressionBaseline | null> {
  let cmd: string | null;
  try {
    cmd = await resolveMechanicalCmd({ type: "profile_key", key: "test" }, state);
  } catch (e) {
    log.warn("regression-guard", "temel: test komutu çözümlenemedi", { error: String(e) });
    return null;
  }
  if (!cmd) return null;
  emitChatMessage("system", `📋 Faz ${afterPhase} düzeltmesi öncesi test temeli alınıyor (önceden kırık testleri yeni kırılmalardan ayırmak için)…`);
  const { code, out } = await runSuite(cmd, state.project_root);
  if (code !== 0 && (isApiAccountError(out) || isEnvironmentError(out))) return null;
  const raw = baselineFromRun(code, out);
  const base = raw === null ? null : withRequestAnchor(raw, await anchorFor(state, cmd));
  const earlier = base?.brokenInRequest?.length ?? 0;
  emitChatMessage(
    "system",
    base === null
      ? "📋 Test temeli: takım kırmızı ama kırık testler ayrıştırılamadı — düzeltme sonrası kırmızı, regresyon sayılacak."
      : base.green
        ? "📋 Test temeli YEŞİL — düzeltme sonrası herhangi bir kırık regresyon sayılır."
        : `📋 Test temeli: ${base.failures.size} test düzeltmeden ÖNCE de kırık. Düzeltme sonrası yalnız YENİ kırılma regresyon sayılır.` +
          (earlier > 0
            ? ` ${earlier} kırık test bu istekte daha önce kırıldı (isteğin son kabul edilen test koşusunda geçiyordu) — önceden var olan sayılmadı.`
            : ""),
  );
  return base;
}

export interface RegressionResult {
  ran: boolean; // test takımı gerçekten koşturuldu mu
  pass?: boolean; // koştuysa geçti mi
  note: string;
  /** Düşüşte dolu (prompt 58): yeni kırılan testler + önceden kırık sayısı + test çıktısı özeti (`regressionFailureText`). */
  failureText?: string;
}

/**
 * Bir fix sonrası tam test takımını koş (regresyon guard). Test komutu yoksa/çalıştırılamazsa `ran:false` (sessiz —
 * yanlış-red yazma). Çevre/hesap hatasında da ran:false (proje hatası değil). Görünür mesaj + audit (regresyonsa fail).
 */
export async function runRegressionGuard(
  state: State,
  config: MyclConfig,
  afterPhase: PhaseId,
  /** `captureRegressionBaseline` sonucu; null = temel yok (mutlak davranış). */
  baseline: RegressionBaseline | null = null,
): Promise<RegressionResult> {
  void config;
  // resolveMechanicalCmd null = "test komutu tanımlı değil" (meşru). AMA throw = profil/çözümleme
  // SORUNU — bunu "komut yok" sanıp sessiz atlamak, regresyonu doğrulanmadığı halde "güvenli" gösterir.
  let cmd: string | null;
  try {
    cmd = await resolveMechanicalCmd({ type: "profile_key", key: "test" }, state);
  } catch (e) {
    log.error("regression-guard", "test komutu çözümlenemedi (profil sorunu olabilir)", { error: String(e) });
    emitChatMessage(
      "system",
      `⚠️ Regresyon guard (Faz ${afterPhase}): test komutu ÇÖZÜMLENEMEDİ → fix regresyon açısından DOĞRULANAMADI (ne onaylandı ne reddedildi). Profil/ortamı kontrol et.`,
    );
    return { ran: false, note: "test komutu çözümlenemedi — regresyon doğrulanamadı (görünür)" };
  }
  if (!cmd) return { ran: false, note: "test komutu yok — regresyon guard atlandı" };
  emitChatMessage("system", `🛡️ Regresyon guard (Faz ${afterPhase} düzeltmesi sonrası) — tüm testleri yeniden koşuyorum: \`${cmd.slice(0, 70)}\``);
  const run = await runSuite(cmd, state.project_root);
  const code = run.code;
  // Eskisiyle aynı: yeşil koşunun çıktısı ortam/hesap denetimine girmez.
  const out = code === 0 ? "" : run.out;
  // Çevre/hesap hatası (komut yok, E2BIG, kredi) → proje regresyonu DEĞİL → yanlış-red yazma. AMA sessizce
  // geçme (sessiz-fallback denetimi): regresyon ne onaylandı ne reddedildi → fix DOĞRULANMADI; bunu GÖRÜNÜR
  // kıl ki "yeşil" sanılmasın (kullanıcı/müfettiş regresyonun kontrol EDİLMEDİĞİNİ bilsin).
  if (isApiAccountError(out) || isEnvironmentError(out)) {
    emitChatMessage(
      "system",
      `⚠️ Regresyon guard (Faz ${afterPhase}): testler ORTAM/hesap hatası verdi (proje regresyonu değil) → fix ` +
        `regresyon açısından DOĞRULANAMADI (ne onay ne red). Ortamı düzeltip tekrar koşman önerilir. (${out.trim().slice(0, 100)})`,
    );
    return { ran: false, note: "ortam/hesap hatası — regresyon doğrulanamadı (görünür)" };
  }
  const v = regressionVerdict(baseline, code, out);
  const pass = v.kind === "green" || v.kind === "no-new";
  const shown = v.kind === "new" ? `${v.regressed.slice(0, 5).join(" | ").slice(0, 200)}${v.regressed.length > 5 ? ` (+${v.regressed.length - 5} daha)` : ""}` : "";
  await appendAudit(state.project_root, {
    ts: Date.now(),
    phase: afterPhase,
    event: pass ? "regression-guard-pass" : "regression-guard-fail",
    caller: "mycl-orchestrator",
    detail:
      v.kind === "green"
        ? REGRESSION_GUARD_GREEN_DETAIL // prompt 141: hüküm bu ayrıntıyı tam takım yeşil kanıtı sayar (tek kaynak)
        : v.kind === "no-new"
          ? `no-regression (pre-existing ${v.preExisting} fail, fix added 0)`
          : v.kind === "new"
            ? `fix REGRESYON yarattı — yeni kırılan: ${shown}`
            : `fix sonrası testler kırmızı (temel yok ya da ayrıştırılamadı): ${out.trim().slice(0, 150)}`,
  });
  emitChatMessage(
    "system",
    v.kind === "green"
      ? "✅ Regresyon guard: fix başka bir yeri bozmadı — tüm testler geçti."
      : v.kind === "no-new"
        ? `✅ Regresyon guard: önceden kırık ${v.preExisting} test var, bu düzeltme yeni bir şey kırmadı.`
        : v.kind === "new"
          ? `🔴 Regresyon guard: bu düzeltme şu testleri YENİ kırdı: ${shown}` +
            `${v.preExisting > 0 ? ` (önceden kırık ${v.preExisting} test ayrı)` : ""}. Düzeltilmeli.`
          : "🔴 Regresyon guard: düzeltmeden sonra testler kırmızı; düzeltme öncesi durum bilinmediği ya da çıktı ayrıştırılamadığı için kırmızı regresyon sayıldı.",
  );
  return {
    ran: true,
    pass,
    note: pass ? (v.kind === "no-new" ? "yeni kırılma yok" : "geçti") : "regresyon",
    ...(pass ? {} : { failureText: regressionFailureText(v, baseline !== null, out, baseline?.brokenInRequest) }),
  };
}

// ───────────────── Prompt 251: Faz 9 düzeltmesinden sonra tam takım ve aynı düzeltmeye geri dönüş ─────────────────

/** Bir düzeltmeye en çok kaç kez geri dönülür (prompt 246'daki dilim döngüsüyle aynı sınır). */
export const FIX_SUITE_MAX_RETURNS = 3;

/** Takım koşusu: koştu (komut, çıkış kodu, çıktı) ya da koşulamadı (görünür neden). */
export type FixSuiteRun = { cmd: string; code: number; out: string } | { unavailable: string };

/** Stack profilinin `test` komutuyla tam takımı koşar. Komut yok, çözümlenemiyor ya da ortam/hesap hatası: koşulamadı (neden). */
export async function runFixSuite(state: State): Promise<FixSuiteRun> {
  let cmd: string | null;
  try {
    cmd = await resolveMechanicalCmd({ type: "profile_key", key: "test" }, state);
  } catch (e) {
    return { unavailable: `test komutu çözümlenemedi (${String(e).slice(0, 80)})` };
  }
  if (!cmd) return { unavailable: "stack profilinde test komutu yok" };
  const r = await runSuite(cmd, state.project_root);
  if (r.code !== 0 && (isApiAccountError(r.out) || isEnvironmentError(r.out))) {
    return { unavailable: `test koşusu ortam ya da hesap hatası verdi (${r.out.trim().slice(0, 80)})` };
  }
  return { cmd, code: r.code, out: r.out };
}

/** SAF: geri dönüşte düzeltmeye eklenen bölüm (MyCL'in koştuğu takımın kesilmiş hata çıktısı). */
export function fixSuiteReturnNote(failureText: string, returnNo: number): string {
  return (
    `\n\n## MyCL ran the full test suite after your fix — it broke tests (return ${returnNo}/${FIX_SUITE_MAX_RETURNS})\n` +
    "These tests passed before your fix. Make them pass again while keeping the fix; do not delete or skip a test to get green.\n\n" +
    failureText
  );
}

export type FixSuiteStatus = "green" | "unchanged" | "unverified" | "red-stopped";

/** SAF (prompt 280): koşunun kırık test kümesi, sıralı ve tek dizi (ayrıştırılamazsa null → karşılaştırılmaz). */
export function failureSetKey(code: number, out: string): string | null {
  const base = baselineFromRun(code, out);
  return base && !base.green ? [...base.failures].sort().join("\n") : null;
}

/**
 * Prompt 251 (deneme 273): Faz 9 düzeltmesinden sonra MyCL tam takımı koşar; düzeltmeden önceki temele göre yeni kırılma varsa aynı
 * düzeltmeye kesilmiş hata çıktısıyla geri döner (en çok `FIX_SUITE_MAX_RETURNS`). `runFix` düzeltme geçişini koşar ("unchanged":
 * kanıtla kapandı, kod değişmedi → takım koşulmaz). Takım koşulamazsa "unverified" (çağıran görünür yazar, akış bugünkü gibi sürer).
 * Kayıt ve ileti çağıranın.
 *
 * Prompt 280 (deneme 299): dönüşler bitince kullanıcıya "Faz 10'a geç / durdur" SORULMAZ — çözümsüz bir soruydu. Sonuç "red-stopped"
 * olur; çağıran Faz 9'u düşürür ve var olan hata analizi yolu (prompt 271: yaklaşımlar olasılık sırasıyla, tutmayan yinelenmez)
 * sıradaki yaklaşımı dener. Aynı yaklaşım aynı sonucu verirse de yinelenmez: bir dönüşün kırık test kümesi bir öncekiyle aynıysa
 * (299'da dört geçiş hiçbir dosyayı değiştirmeden aynı testte kaldı) dönüşler orada biter.
 */
export async function fixWithSuiteReturns(p: {
  label: string;
  baseline: RegressionBaseline | null;
  runFix: (returnNote: string) => Promise<"changed" | "unchanged">;
  runSuite: () => Promise<FixSuiteRun>;
}): Promise<{ status: FixSuiteStatus; tries: number; run?: { cmd: string; code: number; out: string }; unavailable?: string; failureText?: string; repeated?: true }> {
  let note = "";
  let tries = 0;
  let prevKey: string | null = null;
  for (;;) {
    tries++;
    if ((await p.runFix(note)) === "unchanged") return { status: "unchanged", tries };
    const run = await p.runSuite();
    if ("unavailable" in run) return { status: "unverified", tries, unavailable: run.unavailable };
    const v = regressionVerdict(p.baseline, run.code, run.out);
    if (v.kind === "green" || v.kind === "no-new") return { status: "green", tries, run };
    const failureText = regressionFailureText(v, p.baseline !== null, run.out, p.baseline?.brokenInRequest);
    const key = failureSetKey(run.code, run.out);
    const repeated = key !== null && key === prevKey;
    prevKey = key;
    if (repeated || tries > FIX_SUITE_MAX_RETURNS) {
      emitChatMessage(
        "system",
        `🛑 ${p.label}: ${repeated ? "geri dönüş aynı testleri aynı biçimde kırdı (aynı yaklaşım yinelenmez)" : `${FIX_SUITE_MAX_RETURNS} geri dönüşten sonra da düzeltme testleri kırıyor`} — MyCL hata analizine geçiyor, sıradaki yaklaşım denenecek.`,
      );
      return { status: "red-stopped", tries, run, failureText, ...(repeated ? { repeated: true as const } : {}) };
    }
    note = fixSuiteReturnNote(failureText, tries);
    emitChatMessage("system", `↩️ ${p.label}: düzeltme önceden geçen testleri kırdı, aynı düzeltmeye geri dönülüyor (${tries}/${FIX_SUITE_MAX_RETURNS}).`);
  }
}

/** SAF: `FIX_SUITE_EVENT` ayrıntısı (düşman testi kaydıyla aynı biçim; ayrıştırılamayan kırmızıda küme bilinmiyor). */
export function fixSuiteDetail(
  run: { cmd: string; code: number; out: string },
  tries: number,
  status: FixSuiteStatus | "adversarial-removed",
): string {
  const base = baselineFromRun(run.code, run.out);
  const failures = run.code === 0 ? [] : base ? [...base.failures] : null;
  const full = JSON.stringify({ cmd: run.cmd, failures, files: [], tries, status });
  return full.length <= 3_500 ? full : JSON.stringify({ cmd: run.cmd, failures: null, files: [], tries, status });
}

/** Faz 9 düzeltmelerinin takım temeli: düzeltmeden önceki koşu (isteğin çapasına göre) ya da koşulamama nedeni. */
export type FixSuiteBase = { baseline: RegressionBaseline | null } | { unavailable: string };

/**
 * Prompt 251: Faz 9 dağıtımının ilk düzeltme geçişinden önce takım bir kez koşulur (temel). Koşulamazsa görünür satır ve kayıt;
 * düzeltmeler bugünkü gibi sürer (prompt 246'nın `unverified` deseni), Faz 14 takımı yine koşar.
 */
export async function captureFixSuiteBase(state: State): Promise<FixSuiteBase> {
  const run = await runFixSuite(state);
  if ("unavailable" in run) {
    emitChatMessage(
      "system",
      `⚠️ Faz 9 düzeltmeleri test takımıyla doğrulanamıyor: ${run.unavailable} — düzeltmeler bugünkü gibi sürüyor, takımı Faz 14 koşacak.`,
    );
    await appendAudit(state.project_root, {
      ts: Date.now(),
      phase: 9,
      event: "risk-fix-suite-unverified",
      caller: "mycl-orchestrator",
      detail: run.unavailable.slice(0, 200),
    }).catch((e: unknown) => log.warn("regression-guard", "risk-fix-suite-unverified yazılamadı", e));
    return run;
  }
  const raw = baselineFromRun(run.code, run.out);
  return { baseline: raw === null ? null : withRequestAnchor(raw, await anchorFor(state, run.cmd)) };
}

/**
 * Prompt 251: bir düzeltme geçişinin takım sonucunu yazar. Kabul edilen durum (yeşil, yeni kırılma yok, kullanıcı kırmızıyla devam)
 * `FIX_SUITE_EVENT` olur ve isteğin yeni çapasıdır. Kullanıcı durdurduysa durma nedeni döner (çağıran Faz 9'u düşürür).
 */
export async function recordFixSuiteOutcome(
  state: State,
  label: string,
  o: Awaited<ReturnType<typeof fixWithSuiteReturns>>,
): Promise<string | undefined> {
  const audit = (event: string, detail: string) =>
    appendAudit(state.project_root, { ts: Date.now(), phase: 9, event, caller: "mycl-orchestrator", detail }).catch((e: unknown) =>
      log.warn("regression-guard", `${event} yazılamadı`, e),
    );
  if (o.status === "unchanged") return undefined;
  if (o.status === "unverified") {
    emitChatMessage("system", `⚠️ ${label}: test takımı koşulamadı (${o.unavailable ?? "bilinmeyen neden"}) — düzeltme doğrulanamadı, akış sürüyor.`);
    await audit("risk-fix-suite-unverified", `${label}: ${(o.unavailable ?? "").slice(0, 160)}`);
    return undefined;
  }
  if (!o.run) return undefined;
  if (o.status === "red-stopped") {
    // Prompt 280: soru yok; neden kırık testleri taşır ki Faz 9'un hata analizi (prompt 271) onları görsün.
    await audit("risk-fix-suite-red-stopped", `${label} tries=${o.tries}${o.repeated ? " repeated=true" : ""}`.slice(0, 200));
    return (
      `Faz 9 düzeltmesi (${label}) ${o.repeated ? `${o.tries}. geçişte aynı testleri aynı biçimde kırdı (aynı yaklaşım yinelenmez)` : `${FIX_SUITE_MAX_RETURNS} geri dönüşten sonra da testleri kırıyor`}; ` +
      `düzeltme geri alındı, sıradaki yaklaşım gerekiyor.\n${(o.failureText ?? "").slice(0, 800)}`
    );
  }
  await audit(FIX_SUITE_EVENT, fixSuiteDetail(o.run, o.tries, o.status));
  if (o.tries > 1) {
    emitChatMessage("system", `✅ ${label}: ${o.tries - 1} geri dönüşten sonra düzeltme önceden geçen hiçbir testi kırmıyor.`);
  }
  return undefined;
}

/** Prompt 252: çürütülen düşman testi bulgusunun kaldırılan her kırmızı testi (ayrıntı JSON {file, test, reason}). */
export const ADVERSARIAL_REFUTED_REMOVED_EVENT = "adversarial-refuted-test-removed";
/** Prompt 252: çürütülen bulgunun kırmızı testi kaldırılamadı ya da kaldırılmadı (ayrıntı: neden). */
export const ADVERSARIAL_REFUTED_KEPT_EVENT = "adversarial-refuted-test-kept";

/**
 * Prompt 252 (deneme 273): Faz 9 çürütücüsü düşman testi bulgusunu yanlış alarm saydıysa bulgu düşüyor ama kırmızı test diskte kalıp
 * takımı Faz 14'e kadar kırmızı taşıyordu. Karar saf `refutedAdversarialPlan`'da (yalnız düşman testi ajanının bu istekte yarattığı
 * dosyalar; dosya bütünüyle, prompt 218 C deseni). Her kaldırma denetim kaydına ve sohbete; sonra takım koşulur ve sonuç isteğin
 * çapası olur (prompt 251; kırmızı kalan testler Faz 9 düzeltmelerinin temelidir). Çürütülen düşman testi bulgusu yoksa hiçbir şey.
 */
export async function removeRefutedAdversarialTests(
  state: State,
  events: ReadonlyArray<{ phase: number; event: string; ts?: number; detail?: unknown }>,
  sinceTs: number,
  verdicts: { refutedReasons: string[]; other: number },
): Promise<void> {
  const root = state.project_root;
  const audit = (event: string, detail: string) =>
    appendAudit(root, { ts: Date.now(), phase: 9, event, caller: "mycl-orchestrator", detail: detail.slice(0, 1000) }).catch((e: unknown) =>
      log.warn("regression-guard", `${event} yazılamadı`, e),
    );
  const plan = refutedAdversarialPlan(adversarialRedTestsSince(events, sinceTs), {
    refuted: verdicts.refutedReasons.length,
    other: verdicts.other,
  });
  if (plan.kind === "none") return;
  if (plan.kind === "keep") {
    await audit(ADVERSARIAL_REFUTED_KEPT_EVENT, plan.reason);
    emitChatMessage(
      "system",
      `⚠️ Çürütülen düşman testi bulgusunun kırmızı testi kaldırılmadı: ${plan.reason}. Takım kırmızı kalabilir; Faz 14 yeniden ölçer.`,
    );
    return;
  }
  const reason = (verdicts.refutedReasons[0]!.split(/(?<=[.!?])\s/)[0] ?? "").trim().slice(0, 300);
  const { lstat, realpath, rm } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const realRoot = await realpath(root).catch(() => null);
  const removedTests: string[] = [];
  const removedFiles: string[] = [];
  for (const { file, tests } of plan.files) {
    const abs = join(root, file);
    let problem: string | null = null;
    try {
      const st = await lstat(abs);
      const real = await realpath(abs);
      if (!st.isFile() || realRoot === null || !real.startsWith(realRoot + "/")) problem = "normal proje dosyası değil";
      else await rm(abs);
    } catch (e) {
      problem = (e as { code?: string }).code ?? "hata";
    }
    if (problem) {
      await audit(ADVERSARIAL_REFUTED_KEPT_EVENT, `${file}: ${problem}`);
      emitChatMessage("system", `⚠️ Çürütülen düşman testinin dosyası kaldırılamadı (${file}: ${problem}) — kırmızı test takımda kalıyor.`);
      continue;
    }
    removedFiles.push(file);
    for (const test of tests) {
      removedTests.push(test);
      await audit(ADVERSARIAL_REFUTED_REMOVED_EVENT, JSON.stringify({ file: file.slice(0, 200), test: test.slice(0, 400), reason }));
    }
  }
  if (removedFiles.length === 0) return;
  emitChatMessage(
    "system",
    `🧹 Faz 9 çürütücüsü düşman testi bulgusunu yanlış alarm saydı ("${reason}"). Şu düşman testleri geçersiz sayılıp kaldırıldı: ` +
      `${removedTests.join("; ")}. Kaldırılan dosya: ${removedFiles.join(", ")} (dosya bütünüyle gitti; içindeki öteki düşman testleri de).`,
  );
  const run = await runFixSuite(state);
  if ("unavailable" in run) {
    emitChatMessage("system", `ℹ️ Kaldırmadan sonra test takımı koşulamadı (${run.unavailable}) — takımı Faz 14 ölçecek.`);
    return;
  }
  await audit(FIX_SUITE_EVENT, fixSuiteDetail(run, 1, "adversarial-removed"));
  if (run.code !== 0) {
    const n = baselineFromRun(run.code, run.out)?.failures.size;
    emitChatMessage(
      "system",
      `ℹ️ Kaldırmadan sonra takımda hâlâ ${n ?? "sayısı okunamayan"} kırık test var — Faz 9 düzeltmeleri bu koşuya göre ölçülür, Faz 14 yeniden ölçer.`,
    );
  }
}

// ───────── Prompt 255: kapı onarımı gerileme yaratırsa geri al ve aynı onarıma dön ─────────

/** Prompt 255: gerileme yaratan kapı onarımı geri alındı, aynı onarıma dönülüyor. */
export const GATE_FIX_REGRESSION_RETURN_EVENT = "gate-fix-regression-return";
/** Prompt 255: dönüş hakkı bitti ya da geri alma yapılamadı; onarım geri alınmış (ya da alınamamış) hâlde akış durur. */
export const GATE_FIX_REGRESSION_STOP_EVENT = "gate-fix-regression-stop";
export const GATE_FIX_ASK_RETRY = "Onarımı 3 kez daha dene";
export const GATE_FIX_ASK_STOP = "Dur — kapı düşmüş kalsın";

/**
 * Prompt 255 (deneme 277): kapı içi onarım kapıyı geçirdi ama önceden geçen testleri kırdı (`regression-guard-fail`). Onarım geri
 * alınır (ilk onarımdan önceki yedek) ve AYNI onarım kırılan testlerin çıktısıyla yeniden koşar, en çok `FIX_SUITE_MAX_RETURNS`
 * kez (prompt 246, 251, 254 deseni). Kırık testle sonraki faza geçilmez:
 * - "resolved": yeniden onarım kapıyı geçirdi ve takım temele göre yeni kırılma göstermedi (ya da takım koşulamadı: bugünkü
 *   "doğrulanamadı" yolu, görünür satırı `runRegressionGuard` yazar).
 * - "gate-fail": yeniden onarım tutmadı ya da kapı yine düştü (kod onarımdan sonraki hâlinde; çağıranın bugünkü hata yolu).
 * - "stopped": hak bitti (ve kullanıcı durdurdu ya da soru verilmedi) ya da geri alma yapılamadı → onarım geri alınmış hâlde,
 *   kapı düşmüş kalır; çağıran görünür durur.
 * Kayıt ve ileti bu işlevde; geri alma, onarım, kapı ve takım koşusu çağırandan.
 */
export async function gateFixRegressionReturns(p: {
  phase: number;
  label: string;
  failureText: string;
  restore: () => Promise<boolean>;
  retryFix: (returnNote: string) => Promise<"gate-pass" | "gate-fail" | "not-held">;
  guard: () => Promise<{ ran: boolean; pass?: boolean; failureText?: string }>;
  record: (event: string, detail: string) => Promise<void>;
  /** Verilirse hak bitince sorulur ("tekrar dene" yeni bir 3 dönüş açar); verilmezse doğrudan "stopped" (çağıran sorar). */
  ask?: (question: string, options: string[]) => Promise<string>;
}): Promise<{ kind: "resolved" | "gate-fail"; returns: number } | { kind: "stopped"; returns: number; failureText: string; restored: boolean }> {
  let text = p.failureText;
  let returns = 0;
  let round = 0;
  for (;;) {
    const restored = await p.restore();
    if (!restored) {
      await p.record(GATE_FIX_REGRESSION_STOP_EVENT, `phase=${p.phase} returns=${returns} restored=false`);
      emitChatMessage(
        "error",
        `🛑 ${p.label}: onarım önceden geçen testleri kırdı ve onarım GERİ ALINAMADI (yedek yok ya da geri yükleme düştü) — akış duruyor, elle bak.\n\n${text.slice(0, 700)}`,
      );
      return { kind: "stopped", returns, failureText: text, restored: false };
    }
    if (round >= FIX_SUITE_MAX_RETURNS) {
      emitChatMessage("system", `🛑 ${p.label}: ${FIX_SUITE_MAX_RETURNS} geri dönüşten sonra da onarım önceden geçen testleri kırıyor; onarım geri alındı.`);
      const pick = p.ask
        ? await p.ask(
            `${p.label}: kapı onarımı ${FIX_SUITE_MAX_RETURNS} geri dönüşten sonra da önceden geçen testleri kırıyor. Onarım geri alındı, ` +
              `kapı düşmüş durumda. Kırık testler ve çıktının sonu:\n\n${text.slice(0, 900)}\n\nNe yapalım?`,
            [GATE_FIX_ASK_RETRY, GATE_FIX_ASK_STOP],
          )
        : GATE_FIX_ASK_STOP;
      if (pick !== GATE_FIX_ASK_RETRY) {
        await p.record(GATE_FIX_REGRESSION_STOP_EVENT, `phase=${p.phase} returns=${returns} restored=true`);
        return { kind: "stopped", returns, failureText: text, restored: true };
      }
      round = 0;
    }
    round++;
    returns++;
    await p.record(GATE_FIX_REGRESSION_RETURN_EVENT, `phase=${p.phase} return=${round}/${FIX_SUITE_MAX_RETURNS} | ${text.slice(0, 200)}`);
    emitChatMessage(
      "system",
      `↩️ ${p.label}: onarım önceden geçen testleri kırdı; onarım geri alındı, aynı onarıma kırık testlerle dönülüyor (${round}/${FIX_SUITE_MAX_RETURNS}).`,
    );
    const r = await p.retryFix(fixSuiteReturnNote(text, round));
    if (r !== "gate-pass") return { kind: "gate-fail", returns };
    const g = await p.guard();
    if (!g.ran || g.pass !== false) return { kind: "resolved", returns };
    text = g.failureText ?? "";
  }
}

export type OldTestRestoreOutcome =
  | { kind: "none" }
  | { kind: "green"; files: string[] }
  | { kind: "kept"; files: string[]; reason: string }
  | { kind: "red"; files: string[]; reason: string };

/**
 * I/O (prompt 281, deneme 300): akış sonu hükmünden önce. Bu istekte onaysız değişmiş eski test (plan silmesine bağlı kayıplar önce
 * onaylanır) istek tabanındaki hâline geri yüklenir ve tam takım koşar. Yeşil → iş sürer, kayıt "eski test geri yüklendi" (akış sonu
 * emniyeti artık kayıp görmez). Kırmızı → gerçek gerileme: geri yüklenen test diskte kalır, çağıran fazı düşürür ve var olan sıralı
 * onarım yolu uygulamayı düzeltir. Takım koşamazsa test eski içeriğine döner ve emniyet bugünkü gibi düşer (görünür satır).
 */
export async function restoreOldTestsAndRerun(state: State): Promise<OldTestRestoreOutcome> {
  const root = state.project_root;
  const r = await restoreOldTestLosses(state, null);
  if (r.restored.length === 0) return { kind: "none" };
  const files = r.restored.map((x) => x.file);
  const note = (detail: string) =>
    appendAudit(root, { ts: Date.now(), phase: 17, event: OLD_TEST_RESTORED_EVENT, caller: "mycl-orchestrator", detail: detail.slice(0, 400) }).catch((e) =>
      log.warn("regression-guard", "eski test geri yükleme kaydı yazılamadı", e),
    );
  const run = await runFixSuite(state);
  if ("unavailable" in run) {
    await putBackRestoredOldTests(root, r.restored);
    await note(`${files.join(", ")} suite=unavailable geri-alindi (${run.unavailable})`);
    emitChatMessage(
      "system",
      `⚠️ Onaysız değişmiş eski test (${files.join(", ")}) geri yüklenip ölçülemedi: ${run.unavailable}. Değişiklik yerinde bırakıldı, eski test emniyeti hükmü verecek.`,
    );
    return { kind: "kept", files, reason: run.unavailable };
  }
  if (run.code === 0) {
    await note(`${files.join(", ")} suite=green`);
    emitChatMessage("system", `↩️ Eski test geri yüklendi: ${files.join(", ")} istekten önceki hâline döndü, test takımı yeşil (\`${run.cmd}\`).`);
    return { kind: "green", files };
  }
  await note(`${files.join(", ")} suite=red`);
  emitChatMessage(
    "system",
    `⛔ Eski test geri yüklendi (${files.join(", ")}) ve test takımı kırıldı — bu gerçek bir gerileme; MyCL hata analizine geçiyor, uygulama düzeltilecek.`,
  );
  return {
    kind: "red",
    files,
    reason:
      `Daha önce var olan test (${files.join(", ")}) bu istekte onaysız değişmişti; MyCL onu istekten önceki hâline geri yükledi ve ` +
      `test takımı kırıldı (\`${run.cmd}\`). Bu gerçek bir gerileme: uygulamayı düzelt; testi değiştirme ya da silme.\n` +
      namesFirst(run.out) + run.out.slice(-1500), // prompt 283: düşen testler önce (hata analizi onları görür)
  };
}

/** SAF (prompt 283): çıktıdan okunabilen düşen testlerin ad satırı ve satır sonu; okunamazsa boş (metin bugünkü gibi). */
export function namesFirst(output: string): string {
  const names = [...parseFailures(output)];
  return names.length > 0 ? `${testNamesLine(names)}\n` : "";
}
