// base/mechanical-runner — LLM olmadan lokal komut çalıştıran fazlar (Faz 10-17).
//
// Pattern:
//   1. scan_cmd çalıştır → exit=0 ise pass-event yaz, complete.
//   2. exit!=0 ve fix_cmd varsa fix_cmd çalıştır, sonra scan_cmd tekrar.
//   3. max_rescans'a kadar 1-2 tekrarla; hâlâ fail'se phase-N-fail.
//
// Audit event isimleri faz başına PhaseSpec.required_audits[0] alınır.

import { ensureSecurityToolOnce, securityToolForCommand } from "../tool-ensure.js";
import { exec } from "node:child_process";
import { access, readFile } from "node:fs/promises";
import { dirname, extname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { appendAudit } from "../audit.js";
import { buildProjectFacts } from "../project-facts.js";
import { ensureTsPruneConfig, ensureSemgrepIgnore, isNextJsProject, NEXT_TSPRUNE_IGNORE } from "../ensure-gate-configs.js";
import { emitChatMessage, emitClaudeStream } from "../ipc.js";
import { log } from "../logger.js";
import {
  loadProfile,
  resolveCommand,
  resolveProjectTypeCommand,
  type ProfileCommandKey,
} from "../profile-loader.js";
import { safeEnv } from "../safe-env.js";
import { stripAnsi } from "../strip-ansi.js";
import { failureRecordSnippet, testFailureDigest } from "../regression-diff.js";
import { isEnvironmentError } from "../claude-api.js";
import { getSpec } from "../phase-registry.js";
import type {
  MechanicalCommandSpec,
  MechanicalConfig,
  PhaseId,
  State,
} from "../types.js";

const execp = promisify(exec);

export interface MechanicalRunOpts {
  /** İç tanımlayıcı (günlük + audit için, örn. "phase-16"). Sohbete YAZILMAZ. */
  tag: string;
  /**
   * Sohbete yazılacak Türkçe etiket (örn. "Faz 16: E2E Testler"). Verilmezse
   * `tag` kullanılır (geriye dönük uyum). v15.8 (2026-05-30): kullanıcıya
   * "phase-16" gibi iç ad sızmasın diye eklendi.
   */
  displayLabel?: string;
  phaseId: PhaseId;
  state: State;
  mechanical: MechanicalConfig;
  /** Pass durumunda yazılacak audit event (örn. "lint-pass"). */
  pass_event: string;
  /** Fail durumunda yazılacak audit event (örn. "lint-fail"). */
  fail_event?: string;
  /** Komutlar için timeout (ms). default 120000. */
  timeout_ms?: number;
  /**
   * v15.9: Değişen kapsam (projectRoot-relative dosyalar). Doluysa scope'lanabilir
   * gate'ler (scoped_key/scoped_cmd_template taşıyan) yalnız bu dosyalara daralır;
   * boş/undefined → tüm-proje (mevcut davranış).
   */
  changedScope?: string[];
  /**
   * Eksik güvenlik aracı kurucusu (prompt 42). Verilmezse gerçek kurucu (tool-ensure: tek uçuş + başarısızlık
   * belleği). Testte enjekte edilir — gerçek brew/go koşmaz.
   */
  toolInstaller?: ToolInstaller;
  /**
   * Komut çalıştırıcı (prompt 108). Verilmezse gerçek kabuk (`/bin/sh -c`, `execErrorResult` sınıflaması). Testte
   * enjekte edilir — gerçek araç koşmaz.
   */
  exec?: (cmd: string, timeoutMs: number) => Promise<{ code: number; stdout: string; stderr: string }>;
}

/** Ek taramada eksik aracı kurma bağımlılığı (enjekte edilebilir). */
export interface ToolInstaller {
  /** Komutun kurulabilir güvenlik aracı; yoksa null (kurucu çağrılmaz). */
  toolFor(cmd: string): string | null;
  /** Aracı kurmayı dene (tek uçuş); `onAttempt` yalnız gerçek denemede bir kez. */
  ensure(bin: string, onAttempt: (bin: string, ok: boolean) => void | Promise<void>): Promise<boolean>;
}

const DEFAULT_TOOL_INSTALLER: ToolInstaller = {
  toolFor: securityToolForCommand,
  ensure: (bin, onAttempt) => ensureSecurityToolOnce(bin, { onAttempt }),
};

export type MechanicalOutcome =
  | { kind: "pass"; rescans: number }
  | { kind: "fail"; rescans: number; stderr: string }
  | { kind: "skipped"; reason: string };

// Skip reason SINIFLANDIRMASI (YZLLM 2026-07-01, "sarı olanların sebebi"): bir gate atlandığında iki AYRI durum var:
//   (a) UYGULANAMAZ (N/A) — araç bu proje tipine KAVRAMSAL olarak uygulanamaz (TS aracı JS projesinde).
//       Bu bir eksiklik DEĞİL → nötr sunulur (sarı "aracı ekle" uyarısı YANLIŞ alarm olurdu).
//   (b) DOĞRULANMADI — araç kurulabilirdi ama yok / stub / MyCL-aracı bozuk / girdi eksik / profilde komut yok →
//       GERÇEK boşluk, sarı uyar. Şüpheli reason'ı (a)'ya koyma → false-green (kontrol edilmedi ama "geçerli değil" sanılır).
// MAHKEME (2026-07-01, çapraz-aile): `profile_resolve_null` BİLEREK N/A'DAN ÇIKARILDI — profilde komut null olması
// (ör. dart/deno `security: null`) "bu stack güvenli" DEMEK DEĞİL; Faz 13 güvenlik boyutu null iken nötr sunmak
// false-green + harness-verdict'in securitySkip→PARTIAL kararıyla çelişir. Yalnız KAVRAMSAL-N/A (TS-tool) burada.
export const GATE_SKIP_NOT_APPLICABLE = new Set<string>([
  "ts_tool_js_project", // TS aracı (ts-prune/tsc) JS projesinde — .ts kaynağı yok
  "ts_tool_not_applicable", // TS aracı ama tsconfig yok
]);

/** Bir skip reason "uygulanamaz (N/A)" mı (nötr sunulmalı) yoksa "doğrulanmadı" mı (sarı uyarı). SAF. */
export function isNotApplicableSkip(reason: string | undefined | null): boolean {
  if (!reason) return false;
  // detail formatı: "<reason> cmd=..." → ilk kelime reason'dır.
  return GATE_SKIP_NOT_APPLICABLE.has(String(reason).trim().split(/\s+/)[0]);
}

/**
 * SAF: TARAYICI SEVİYESİ araç boşlukları — "faz geçti ama içindeki bir ek tarama aracı yok".
 *
 * KÖK NEDEN (adli öz denetim, 2026-09-10): eksik araç tespiti yalnız FAZ seviyesinde yapılıyordu.
 * Bir fazın ek taramalarından biri eksikse faz yine tamamlanıyor (öteki tarayıcılar koşuyor), bu
 * yüzden `phase-N-skipped` hiç yazılmıyor ve eksik araç "aracı kur" işine HİÇ ulaşmıyordu. Canlı
 * kanıt: cave'de `gitleaks-skipped` 47 kez yazılmış, 0 kez koşmuş, hiç iş açılmamış, araç hâlâ
 * kurulu değil. Boşluk fazda değil, tespitin granülerliğindeydi.
 *
 * `phaseGapPhases`: fazın KENDİSİ zaten boşluk olarak ele alınmış faz numaraları → çift iş açılmaz.
 * Yalnız `isToolInstallableSkip` geçen (araç gerçekten eksik) atlamalar döner — yanlış alarm yasağı.
 */
export function collectToolGaps(
  events: ReadonlyArray<{ event?: string; phase?: number; detail?: unknown }>,
  phaseGapPhases: ReadonlySet<number> = new Set(),
): Map<string, { phase: number; detail: string }> {
  const out = new Map<string, { phase: number; detail: string }>();
  for (const e of events) {
    const ev = e.event ?? "";
    if (!ev.endsWith("-skipped")) continue;
    // Faz atlamaları ve gerçek uygulama kapısı AYRI ele alınıyor (kendi mesajları/işleri var).
    if (ev.startsWith("phase-") || ev === "realapp-verify-skipped") continue;
    if (!isToolInstallableSkip(typeof e.detail === "string" ? e.detail : undefined)) continue;
    const tool = ev.slice(0, -"-skipped".length);
    const ph = Number(e.phase ?? 0);
    if (phaseGapPhases.has(ph)) continue;
    if (!out.has(tool)) out.set(tool, { phase: ph, detail: typeof e.detail === "string" ? e.detail : "" });
  }
  return out;
}

/**
 * SAF (prompt 117): ana komut atlanmış ama ek taramalar koşmuşsa (`covered-by-extras`) doğrulama özeti boyutu "ölçüldü"
 * sayar mı? Faz 11-13'te EVET (2026-08-03 kararı: ek taramalar boyutu ölçer; "aracı kur" işi yanlış alarm olurdu). Faz
 * 10'da HAYIR: MyCL'in ek kontrolleri (kod kalitesi, mimari, giriş zinciri) dilin lint aracının yerini tutmaz → özet
 * bugünkü gibi "atlandı" der ve eksik lint aracının kurulum işi aynen açılır (inceleme bulgusu: aksi hâlde iş kaybolurdu).
 */
export function extrasCoverMainDimension(phase: number): boolean {
  return phase !== 10;
}

/**
 * SAF (prompt 292): ana komutun atlaması, ek ölçümlerden biri koştuysa atlama değil bilgi mi. Ek ölçümleri ana boyutu kapsayan
 * fazlar (`extrasCoverMainDimension`); Faz 13 hariç: orada eksik güvenlik aracı ek taramalar koşsa da gerçek boşluktur (hüküm
 * `isSecuritySkip` ile KISMİ). Pratikte Faz 11 (kopya kod) ve Faz 12 (paket boyutu, veritabanı indeksi, sayfa skoru).
 */
export function mainSkipIsInfoWhenCovered(phase: number): boolean {
  return extrasCoverMainDimension(phase) && phase !== 13;
}

/**
 * Prompt 292 inceleme bulgusu: bu nedenler ek ölçümler koşsa da bilgiye çevrilmez, bugünkü atlama olarak yazılır. İşletim
 * sisteminin engellediği araç hükümde KISMİ'ye sayılır (`killedAtStartTool` yalnız `-skipped` okur); MyCL'in bozuk aracı
 * MyCL'in kendi hatasıdır ve görünür kalmalı.
 */
export const MAIN_SKIP_STAYS_VISIBLE: ReadonlySet<string> = new Set(["killed_at_start", "mycl_tool_broken"]);

/**
 * SAF (prompt 292): ölçüm aracının tek satırlık sonucu (ör. "perf-web: bütçe içinde — sayfa performans skoru 92/100").
 * Girintisiz son dolu satır; girintili ayrıntı ve "uyarı" satırları atlanır. Yoksa "".
 */
export function measuredResultLine(stdout: string): string {
  const lines = stdout.split("\n").filter((l) => l.trim() && !/^\s/.test(l) && !/: uyarı(\s|$)/.test(l));
  return (lines[lines.length - 1] ?? "").trim().slice(0, 200);
}

/** SAF (YZLLM 2026-07-24 "aracı eklemeye karar vermesi ve çalıştırması gerekiyordu"): bir gate-skip'i
 *  ARAÇ KURULUMUYLA oto-çözülebilir mi? missing_command (araç/komut sistemde yok) + stub_script (echo-stub,
 *  gerçek kontrol yok) → EVET (kuyruğa "aracı kur + gate'i koştur" işi açılır). mycl_tool_broken (MyCL'in
 *  KENDİ paketleme bug'ı — proje işi değil), aborted (kullanıcı iptali), profile_resolve_null (stack bu
 *  boyutu tanımlamıyor — profil işi) ve N/A sınıfı → HAYIR (yalnız görünür kalır). */
export function isToolInstallableSkip(reason: string | undefined | null): boolean {
  if (!reason) return false;
  const first = String(reason).trim().split(/\s+/)[0];
  if (first === "missing_command" || first === "stub_script" || first === "redundant_gate_command") return true;
  // 2026-08-03: profilde komut BOŞ olması iki ayrı şey olabilir —
  //  (a) gerekçesi yazılmış ve başka bir tarayıcı kapsıyor  → nötr, iş açma (yanlış alarm olurdu)
  //  (b) gerekçesiz boşluk (profil eksik)                    → GERÇEK eksik → "aracı kur" işi aç
  // Ayrım skip detayına yazılan `gap=` / `covered=` alanlarından okunur (aşağıdaki sınıflandırıcı).
  if (first === "profile_resolve_null") return classifyProfileNullDetail(String(reason)) === "installable_gap";
  return false;
}

/** SAF: `profile_resolve_null gap=<neden> covered=<n>` detayını sınıflandır. */
export function classifyProfileNullDetail(detail: string): "not_applicable" | "installable_gap" {
  const covered = /covered=(\d+)/.exec(detail)?.[1];
  const hasGap = detail.includes("gap=");
  // Gerekçe VAR ve en az bir tarayıcı kapsıyorsa nötr; aksi halde gerçek boşluk.
  return hasGap && Number(covered ?? 0) > 0 ? "not_applicable" : "installable_gap";
}

// OE denetimi (YZLLM onayı 2026-07-29): DEĞİŞMEYEN skip mesajları chat'e aynı neden sürdükçe BİR kez
// yazılır (canlı cave kanıtı: "Faz 12 atlandı — komut tanımlı değil" 40 iterasyon boyunca her tur aynı
// mesaj). Yalnız chat tekrarı kesilir — audit event'i HER iterasyon yazılmaya devam eder ve doğrulama
// özeti atlanan boyutları her tur listeler (KATI #4 görünürlük kaybolmaz). Gate GERÇEKTEN koştuğunda
// kayıt silinir → araç sonradan kaldırılır/bozulursa skip YENİDEN duyurulur; neden değişirse de duyurulur.
// Bellek içi (süreç yeniden başlarsa bir kez daha söylenir — kasıtlı, kalıcı dosya durumu gerekmez).
const announcedSkips = new Map<string, string>(); // key(proje|faz|kapsam) → son duyurulan skip nedeni

/** SAF karar: bu skip chat'e duyurulmalı mı? İlk görüş / neden değişimi → true (ve kaydedilir). */
export function shouldAnnounceSkip(key: string, reason: string): boolean {
  if (announcedSkips.get(key) === reason) return false;
  announcedSkips.set(key, reason);
  return true;
}

/** Gate gerçekten koştu (pass/fail) → skip kaydını sil ki sonraki skip yeniden duyurulsun. */
export function clearAnnouncedSkip(key: string): void {
  announcedSkips.delete(key);
}

const DEFAULT_TIMEOUT = 120_000;
/** Prompt 62: derleme adımının süre sınırı (üretim derlemesi testten uzun sürebilir). */
const BUILD_TIMEOUT_MS = 300_000;

/**
 * SAF (prompt 62): derleme düşüşünün nedeni — komut, çıkış kodu ve derleme çıktısının SONU (derleyiciler hatayı sona yazar).
 * Hata analizi 1500'den keser; çıktı sonu 1300 karaktere sığdırılır.
 */
export function buildFailureReason(cmd: string, code: number, stdout: string, stderr: string): string {
  const out = stripAnsi(`${stdout}\n${stderr}`).trim();
  // Ortam işareti (`execCmd`'in süre aşımı / süreç başlatma öneki, `[ENV] …`) stderr'in BAŞINDA durur; sondan kırpmada
  // kaybolursa failPhase ortam durdurması yerine kod düzeltmesine giderdi (inceleme bulgusu) → işaret satırı ayrıca başa.
  const envLine = stripAnsi(stderr).trimStart().startsWith("[ENV]") ? `${stripAnsi(stderr).trimStart().split("\n")[0]!.slice(0, 240)}\n` : "";
  const tail = out.length > 1100 ? `…${out.slice(-1100)}` : out;
  const head = envLine
    ? `build could not complete (\`${cmd.slice(0, 80)}\`, exit ${code}) — environment fault, not a code defect\n${envLine}`
    : `build failed (\`${cmd.slice(0, 80)}\`, exit ${code}) — the production build is broken\n`;
  return `${head}\n${tail}`;
}

/**
 * SAF (prompt 62 inceleme bulgusu): derleme BETİĞİ projede tanımlı değil mi — paket yöneticisinin "betik yok" iletisi
 * (npm/pnpm: `isMissingCommand`'in satırları; yarn: `Command "build" not found`; bun: `Script not found`; deno:
 * `Task not found`). Çıkış 127 tek başına sayılmaz: betik var ama içindeki araç yoksa (`sh: vite: command not found`)
 * derleme gerçekten kırıktır.
 */
export function buildScriptMissing(result: { code: number; stdout: string; stderr: string }): boolean {
  if (result.code === 0) return false;
  const s = `${result.stderr}\n${result.stdout}`;
  if (result.code !== 127 && isMissingCommand(result)) return true;
  // npm/pnpm yalnız `isMissingCommand` ile (sütun 0 + araç çıktısı yok korumaları; gevşek "Missing script:" kırık bir
  // workspace derlemesini "betik yok" diye gizlerdi — inceleme bulgusu). Öteki yöneticilerin iletileri:
  return /Command "[\w:.-]+" not found|error: Script not found|Task not found/i.test(s);
}

/** SAF (prompt 62): derleme komutunun KENDİ aracı kurulu değil mi (`<araç>: command not found`, ilk sözcük). */
export function buildToolMissing(cmd: string, result: { code: number; stderr: string }): boolean {
  if (result.code !== 127) return false;
  const tool = cmd.trim().split(/\s+/)[0] ?? "";
  return Boolean(tool) && new RegExp(`(^|\\s|:)${tool.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: (command )?not found`).test(result.stderr);
}

/**
 * MechanicalCommandSpec'i resolve eder → çalıştırılabilir komut string'i
 * veya null (profile/state eksik → skip semantiği).
 *
 * Üç biçim (v15.0 Batch A):
 *   - string: literal komut, doğrudan döner (backward-compat).
 *   - profile_key: `state.stack` profilinden komut alır.
 *   - project_type: Faz 16 (E2E) için stack + project_type kombinasyonu. `load` ucu
 *     Faz 17 pentest'e geçtiğinden üretimde koşmaz (yalnız birim testlerinde).
 */
/** Shell tek-tırnak quote (regex yok): tek tırnakları '\'' ile escape. */
export function shellQuote(p: string): string {
  return `'${p.split("'").join("'\\''")}'`;
}

/** `{files}` placeholder'ını shell-safe scope yollarıyla genişlet. */
export function expandFilesPlaceholder(template: string, files: string[]): string {
  return template.split("{files}").join(files.map(shellQuote).join(" "));
}

/**
 * Bu kapının komutu, başka bir boyutun komutunun AYNISI mı? (paket yöneticisi script'leri açılarak)
 * Karşılaştırılan boyutlar: build/test/lint — bir kapının bunlardan birini tekrar çalıştırması ölçüm değildir.
 */
async function checkRedundantAgainstSiblings(
  state: State,
  key: string,
  resolved: string,
): Promise<{ redundant: boolean; sameAs?: string }> {
  if (!state.stack) return { redundant: false };
  // Yalnız ölçüm/analiz kapıları için anlamlı (build'in kendisi build'e eşit olabilir).
  if (!["perf", "simplify", "security", "integration"].includes(key)) return { redundant: false };
  try {
    const profile = await loadProfile(state.stack);
    const siblings: Record<string, string | null> = {};
    for (const k of ["build", "test", "lint"] as const) {
      if (k === key) continue;
      siblings[k] = resolveCommand(profile, k as ProfileCommandKey);
    }
    const scripts = await readManifestScripts(state.project_root);
    return isRedundantGateCommand({ resolved, siblings, manifestScripts: scripts });
  } catch {
    return { redundant: false }; // profil/manifest okunamadı → kuşkuda ENGELLEME (yanlış alarm yasağı)
  }
}

/** package.json scripts (yoksa boş) — "npm run X" gövdesini açmak için. */
async function readManifestScripts(projectRoot: string): Promise<Record<string, string>> {
  try {
    const { readFile } = await import("node:fs/promises");
    const raw = await readFile(join(projectRoot, "package.json"), "utf-8");
    const parsed = JSON.parse(raw) as { scripts?: Record<string, string> };
    return parsed.scripts ?? {};
  } catch {
    return {};
  }
}

/** Profildeki `command_gaps` girdisini oku (komut null ise NEDEN + neyle kapsanıyor). null = gerekçe yok. */
export async function resolveCommandGap(
  stack: State["stack"] & string,
  spec: MechanicalCommandSpec,
): Promise<{ reason: string; covered_by?: string[] } | null> {
  if (typeof spec === "string" || spec.type !== "profile_key") return null;
  try {
    const profile = (await loadProfile(stack)) as unknown as {
      command_gaps?: Record<string, { reason?: string; covered_by?: string[] }>;
    };
    const g = profile?.command_gaps?.[spec.key];
    return g?.reason ? { reason: g.reason, covered_by: g.covered_by } : null;
  } catch {
    return null; // profil okunamadı → gerekçe yok say (kuşkuda GERÇEK boşluk → görünür kalır)
  }
}

export async function resolveMechanicalCmd(
  spec: MechanicalCommandSpec,
  state: State,
  changedScope?: string[],
): Promise<string | null> {
  if (typeof spec === "string") return spec;
  // QC A: union exhaustiveness — yeni `type` eklenirse TS `never` branch'inde
  // compile-time error verir. Sessizce yanlış kola düşmez.
  switch (spec.type) {
    case "profile_key": {
      if (!state.stack) return null;
      const profile = await loadProfile(state.stack);
      // v15.9 scoped: scoped_key tanımlı + scope dolu + profilde {files} şablonu
      // varsa → değişen dosyalara daralt. Aksi → tüm-proje key fallback.
      if (spec.scoped_key && changedScope && changedScope.length > 0) {
        const scopedTmpl = resolveCommand(profile, spec.scoped_key as ProfileCommandKey);
        if (scopedTmpl && scopedTmpl.includes("{files}")) {
          return expandFilesPlaceholder(scopedTmpl, changedScope);
        }
      }
      return resolveCommand(profile, spec.key as ProfileCommandKey);
    }
    case "project_type": {
      if (!state.stack) return null;
      const projectType = state.project_type ?? "unknown";
      const profile = await loadProfile(state.stack);
      return resolveProjectTypeCommand(profile, spec.which, projectType);
    }
    default: {
      const _exhaustive: never = spec;
      void _exhaustive;
      return null;
    }
  }
}

/**
 * scan_cmd çalıştırıldığında "komut/script yok" durumunu fail'den ayırır.
 *
 * KURAL: "atlandı" demek ARAÇ HİÇ ÇALIŞMADI demektir. Bunun kanıtı aracın kendi serbest çıktısı OLAMAZ —
 * çalışan bir test ya da lint koşusu çıktısına her şeyi yazabilir. Eski hâl stdout + stderr'in TAMAMINDA
 * "command not found" / "Missing script:" arıyordu ve çıkış koduna bakmıyordu → başarısız bir test koşusu,
 * iddia iletisinde bu sözcükler geçtiği için "atlandı" sayılıyor, faz tamamlanıyor, hüküm GEÇTİ çıkıyordu
 * (kaçış yolu avı, 2026-11-26: gerçek kırmızı vitest paketiyle gösterildi). Bir komut satırı aracını sınayan
 * sıradan bir projede bu, kötü niyet olmadan da olur.
 * Kabul edilen kanıtlar (yalnız BAŞLATICININ sözü):
 *   - çıkış kodu 127 (kabuk: komut bulunamadı; npm betiği içinden de 127 olarak döner),
 *   - çıkış kodu sıfır DEĞİL ve paket yöneticisinin KENDİ hata satırı (sütun 0'da, birebir yazımla):
 *     npm "Missing script:" / "could not determine executable to run" / "npx canceled due to missing packages"
 *     — stderr'de, ve stdout'ta araç çıktısı YOKKEN; pnpm "ERR_PNPM_NO_SCRIPT  Missing script:".
 * SINIR (dürüst): bir test bilerek tam bu biçimde bir satır basar ve sıfır dışı kodla çıkarsa yine
 * yanıltır. Bu, test komutunun tanımını değiştirmekle ("test": "exit 127") aynı sınıftır ve ayrı ele alınır.
 */
// npm ailesi: satır SÜTUN 0'da başlar (girintili alıntı — bir testin bastığı alt süreç çıktısı — sayılmaz) ve
// büyük küçük harf birebirdir.
const NPM_MISSING_LINES: readonly RegExp[] = [
  /^npm (error|ERR!) Missing script:/m,
  /^npm (error|ERR!) could not determine executable to run/m,
  /^npm (error|ERR!) npx canceled due to missing packages/m,
];
const PNPM_MISSING_LINE = /^ ?ERR_PNPM_NO_SCRIPT\s+Missing script:/m;

/**
 * SAF: stdout'ta ARACIN kendi çıktısı var mı. npm "betik yok" derken hiçbir şey çalıştırmamıştır → stdout boştur
 * (en fazla npm'in kendi satırları ve "> paket@sürüm betik" yankısı). Araç çıktısı varsa bir şey KOŞMUŞTUR
 * (ör. workspaces: bir pakette betik yok, ötekinde testler kırmızı) → "komut yok" denemez.
 */
function hasToolStdout(stdout: string): boolean {
  for (const line of stdout.split("\n")) {
    const t = line.trim();
    if (t === "" || t.startsWith("> ") || t.startsWith("npm ")) continue;
    return true;
  }
  return false;
}

/**
 * SAF (prompt 89; koşu 69): `isMissingCommand` iki ayrı durumu kapsar; atlama iletisi hangisi olduğunu söyler. Koşu 69'da
 * Faz 14 `pytest` kurulu olmadığı için (127) atlandı ama ileti "komut tanımlı değil" dedi (profilde tanımlıydı); prompt
 * 86'dan sonra python-pip hazırlığı düşerse de 127 döner ve neden görünmüyordu. Denetim satırı (`missing_command cmd="…"`)
 * DEĞİŞMEZ — araç boşluğu ayrıştırıcıları ona bağlı; yalnız sohbet iletisi ayrılır.
 */
export function missingCommandSkipMessage(label: string, result: { code: number; stdout: string; stderr: string }): string {
  const both = `${result.stderr}\n${result.stdout}`;
  if (result.code !== 127 && (/^npm (error|ERR!) Missing script:/m.test(result.stderr) || PNPM_MISSING_LINE.test(both))) {
    return `⏭ ${label} atlandı — bu projede ilgili betik tanımlı değil.`;
  }
  const last = stripAnsi(result.stderr)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .pop();
  const tail = last ? ` — ${last.length > 160 ? `${last.slice(0, 160)}…` : last}` : "";
  const why = result.code === 127 ? "bulunamadı ya da hazırlık adımı düştü; çıkış 127" : `çıkış ${result.code}`;
  return `⏭ ${label} atlandı — komut çalıştırılamadı (${why})${tail}`;
}

export function isMissingCommand(result: {
  code: number;
  stdout: string;
  stderr: string;
}): boolean {
  if (result.code === 127) return true;
  if (result.code === 0) return false;
  if (NPM_MISSING_LINES.some((re) => re.test(result.stderr))) return !hasToolStdout(result.stdout);
  // pnpm hata satırını stdout'a da yazabiliyor → iki akışa bakılır.
  return PNPM_MISSING_LINE.test(`${result.stderr}\n${result.stdout}`);
}

/**
 * Ortam/spawn faulti (KOD veya TEST hatası DEĞİL): runner süreci bile başlatılamadı —
 * E2BIG / posix_spawn / ARG_MAX (argument list too long) / ENOMEM / EAGAIN. Testler
 * KOŞMADI. Bu durum tdd-red SAYILMAMALI: kod-fix → rollback → tekrar döngüsünü tetikler
 * (adminpanel 21-iterasyon Faz 8 loop'unun çekirdeği, deep-research 2026-06-13). Ortam
 * faultu → tdd-unverified + halt (kullanıcı ortamı temizler), kod codegen'i tetiklenmez.
 */
export function isSpawnEnvFailure(result: {
  code: number;
  stdout: string;
  stderr: string;
}): boolean {
  const s = `${result.stderr}\n${result.stdout}`;
  return (
    /\bE2BIG\b/.test(s) ||
    /posix_spawn/i.test(s) ||
    /argument list too long/i.test(s) ||
    /\bENOMEM\b/.test(s) ||
    /spawn \S+ EAGAIN/.test(s) ||
    // execCmd'in spawn-fault/timeout işareti (YZLLM 2026-06-23 sessiz-fallback denetimi): timeout-kill
    // (SIGTERM/SIGKILL, code=null) errno metni TAŞIMAZ → işaret olmazsa "normal fail" sanılıp fix-döngüsüne girer.
    /\[ENV\] (command timed out|spawn failed|killed by signal)/i.test(s)
  );
}

/**
 * SAF (prompt 111; koşu 82, 83): kapı düşüş metni aracın İKİ çıktı akışını da taşır. pip-audit özeti ("Found 2 known
 * vulnerabilities in 1 package") stderr'e, tabloyu (paket, sürüm, kimlik, düzeltilen sürüm) stdout'a yazıyor; eski
 * `stderr || stdout` tabloyu atıyordu ve düzeltici açığın hangi pakette olduğunu tahmin etti. stderr önce gelir (ilk
 * satır ve ortam imzası penceresi bugünkü gibi); biri boşsa bugünkü metin aynen.
 * İkisi doluyken stdout'un ortam imzası taşıyan satırları eklenmez: ortam durdurması (`isEnvironmentError`) bugün
 * stdout'u görmüyordu; E2E raporundaki bir "ECONNREFUSED" satırı kod düzeltmesi yerine ortam durdurması yapmasın
 * (inceleme bulgusu, davranış regresyonu).
 */
export function gateFailureText(stderr: string, stdout: string, isEnvLine: (line: string) => boolean = isEnvironmentError): string {
  const e = stderr.trim();
  const o = stdout.trim();
  if (!e || !o) return e || o;
  const kept = o
    .split(/\r?\n/)
    .filter((l) => !isEnvLine(l))
    .join("\n")
    .trim();
  return kept ? `${e}\n${kept}` : e;
}

/**
 * SAF (prompt 108; koşu 81): kabuğun "öldürülen çocuk" satırından komutu çıkar. bash biçimi:
 * `/bin/sh: line 1:   317 Killed: 9               .venv/bin/ruff check .` (Linux'ta `Killed` iki nokta ve numarasız).
 */
export function shellKilledCommand(stderr: string): string | null {
  // Satır içinde kalır ve SON eşleşmeyi alır: kabuğun satırı çıktının sonundadır, aracın kendi çıktısı önce gelir.
  const all = [...stderr.matchAll(/^[^\n]*?\b\d+[ \t]+Killed(?::[ \t]*\d+)?[ \t]+(\S[^\n]*?)[ \t]*$/gm)];
  return all.length ? all[all.length - 1][1] : null;
}

/**
 * SAF (prompt 108): kabuk komutunun reddedilen sonucunu sınıfla. Üç durum ayrı:
 * - Node `killed === true` → MyCL'in kendi zaman aşımı (bugünkü metin aynen).
 * - SIGKILL/SIGTERM ile ölüm ama `killed` yok, ya da çıkış 137 (kabuk dilinde SIGKILL ile ölen çocuk) → dışarıdan
 *   gelen sinyal; öldürülen komut (kabuğun `Killed` satırından, yoksa çalıştırılan komut) metne girer.
 * - Dize errno → spawn faultu.
 * Koşu 81'de semgrep 0,4 sn'de öldü ve ileti "120000ms zaman aşımı" dedi; ruff'ın 137'si sıradan lint düşüşü sayıldı.
 * Öteki sinyaller (SIGSEGV gibi) bugünkü gibi sıradan düşüştür.
 */
export function execErrorResult(
  e: { code?: number | string | null; stdout?: string; stderr?: string; message?: string; killed?: boolean; signal?: string | null },
  timeoutMs: number,
  cmd: string,
): { code: number; stdout: string; stderr: string } {
  const numericCode = typeof e.code === "number";
  const spawnErrno = !numericCode && typeof e.code === "string" ? e.code : "";
  let stderr = String(e.stderr ?? e.message ?? "");
  const signal =
    e.signal === "SIGKILL" || e.signal === "SIGTERM" ? e.signal : e.code === 137 ? "SIGKILL" : null;
  if (e.killed === true) {
    stderr = `[ENV] command timed out / process killed after ${timeoutMs}ms (no exit code) — ${stderr}`;
  } else if (signal) {
    const killedCmd = (shellKilledCommand(stderr) ?? cmd).replace(/\s+/g, " ").trim();
    stderr = `[ENV] killed by signal ${signal} (not MyCL's timeout) — killed command: ${killedCmd} — ${stderr}`;
  } else if (spawnErrno) stderr = `[ENV] spawn failed (${spawnErrno}) — ${stderr}`;
  return {
    code: numericCode ? (e.code as number) : 1,
    stdout: String(e.stdout ?? ""),
    stderr,
  };
}

/** SAF (prompt 108): sonuç dışarıdan gelen sinyalle öldürülme işareti taşıyorsa sinyal ve öldürülen komut; yoksa null. */
export function signalKillOf(result: { stderr: string }): { signal: string; command: string } | null {
  const m = /\[ENV\] killed by signal (\S+) \(not MyCL's timeout\) — killed command: ([^\n]*?) — /.exec(result.stderr);
  return m ? { signal: m[1], command: m[2] } : null;
}

const NOT_A_TOOL = new Set([
  ".", "cd", "env", "exec", "eval", "source", "sh", "bash", "zsh", "dash", "if", "for", "while", "until", "time",
  "nice", "nohup", "sudo", "true", "false", "echo", "test", "[", "export", "set", "command", "xargs", "timeout",
]);

/**
 * SAF (prompt 108): öldürülen komutun yoklanabilir aracı — ilk sözcük. Ortam ataması, kabuk sözcüğü ya da kabuk
 * için güvenli olmayan karakter taşıyorsa null (yoklanamaz → teşhis sınıfı kalır).
 */
export function probeableTool(command: string): string | null {
  const first = command.trim().split(/\s+/)[0] ?? "";
  if (!first || first.includes("=") || NOT_A_TOOL.has(first)) return null;
  return /^[\w./@+~-]+$/.test(first) ? first : null;
}

/** Yoklama (`<araç> --version`) süre sınırı. */
export const KILLED_AT_START_PROBE_MS = 10_000;

/** SAF (prompt 108): başlar başlamaz öldürülen aracın atlama ayrıntısı ve görünür iletisi. */
export function killedAtStartSkip(
  label: string,
  tool: string,
  signal: string,
  cmd: string,
): { detail: string; message: string } {
  return {
    detail: `killed_at_start tool="${tool}" cmd="${cmd}"`,
    message:
      `⏭ ${label} atlandı — \`${tool}\` başlar başlamaz işletim sistemi tarafından durduruldu (${signal}, çıktı yok). ` +
      `Proje hatası değil; bir güvenlik yazılımı (ör. Santa) bu programı engelliyor olabilir. İzin verilince yeniden koşar.`,
  };
}

/**
 * 2026-06-10 (YZLLM logları): MyCL'in KENDİ node aracı (csp-check.mjs / headers-check.mjs) bundle'da
 * kendi modülünü bulamayınca "Cannot find module '/Applications/MyCL Studio.app/...'" ile çöküyordu →
 * MyCL bunu PROJE güvenlik hatası sanıp sqlite3'ü v6'ya (kırıcı!) yükseltmeye çalıştı. Bu MyCL'in
 * paketleme bug'ı, projenin sorunu DEĞİL. Tespit: modül-çözüm hatası + yolun MyCL kurulumunu (app
 * bundle / _up_ / Applications) işaret etmesi. SAF. Projenin KENDİ "Cannot find module"'ı (bare paket /
 * proje yolu) bundle işaretçisi taşımaz → yanlışlıkla skip edilmez (gerçek proje hatası fail kalır).
 */
export function isMyclToolBroken(
  result: { code: number; stdout: string; stderr: string },
  cmd: string,
  toolDir?: string,
): boolean {
  // Yalnız MyCL'in KENDİ aracı koşturulduysa (orchestrator kökündeki .mjs betiği) sorulur. Projenin test ya da
  // lint komutunun çıktısında "Cannot find module … Applications" geçmesi bu sınıfa SOKMAZ (çıktı serbest metindir).
  if (result.code === 0 || !invokesMyclTool(cmd, toolDir)) return false;
  const s = `${result.stderr}\n${result.stdout}`;
  const moduleNotFound = /Cannot find module/i.test(s) || /ERR_MODULE_NOT_FOUND/.test(s);
  const pointsAtMyclInstall = /(MyCL Studio\.app|\.app\/Contents|[/\\]_up_[/\\]|[/\\]Applications[/\\])/.test(s);
  return moduleNotFound && pointsAtMyclInstall;
}

/** MyCL'in gömülü araçlarının durduğu dizin: orchestrator kökü (bu dosya src/base ya da dist/base altında). */
const MYCL_TOOL_DIR = resolvePath(dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * SAF: komut MyCL'in KENDİ gömülü aracını mı çağırıyor (`node "<orchestrator kökü>/x.mjs" …`).
 * Biçime değil KONUMA bakılır: projenin kendi `node scripts/x.mjs` betiği bu sınıfa girmez. REGEX YOK.
 */
export function invokesMyclTool(cmd: string, toolDir: string = MYCL_TOOL_DIR): boolean {
  const t = cmd.trimStart();
  if (!t.startsWith("node ")) return false;
  let rest = t.slice(5).trimStart();
  let path: string;
  if (rest.startsWith('"') || rest.startsWith("'")) {
    const end = rest.indexOf(rest[0]!, 1);
    if (end === -1) return false;
    path = rest.slice(1, end);
  } else {
    const sp = rest.indexOf(" ");
    path = sp === -1 ? rest : rest.slice(0, sp);
  }
  return path.endsWith(".mjs") && dirname(path) === toolDir;
}

/** Araç adından önce gelebilen başlatıcı sözcükleri ve bayrakları (araç DEĞİLLER). */
const LAUNCHER_WORDS = new Set(["npx", "pnpx", "bunx", "pnpm", "yarn", "bun", "npm", "exec", "dlx", "x", "--"]);
const TS_ONLY_TOOLS = new Set(["ts-prune", "ts-morph", "tsc"]);

/**
 * SAF: komutun ÇALIŞTIRDIĞI program yalnız TypeScript'e özgü mü (ts-prune / ts-morph / tsc).
 * Yalnız çalıştırılan programın adına bakılır; bağımsız değişkenlerdeki yol parçaları (`vitest run src/tsc`)
 * ve `npm run tsc:check` gibi BETİK adları araç sayılmaz. REGEX YOK.
 */
export function invokesTsOnlyTool(cmd: string): boolean {
  for (const raw of cmd.trim().split(" ")) {
    if (raw === "") continue;
    if (LAUNCHER_WORDS.has(raw) || raw.startsWith("-")) continue;
    let tok = raw;
    if ((tok.startsWith('"') && tok.endsWith('"')) || (tok.startsWith("'") && tok.endsWith("'"))) tok = tok.slice(1, -1);
    const slash = tok.lastIndexOf("/");
    return TS_ONLY_TOOLS.has(slash === -1 ? tok : tok.slice(slash + 1));
  }
  return false;
}

/**
 * 2026-06-10 (YZLLM): TypeScript-only bir araç (ts-prune/ts-morph/tsc) JS projesinde (tsconfig yok) çöktüğünde
 * bu PROJE hatası DEĞİL — araç bu proje tipine UYGULANAMAZ. Eski davranış: ts-prune ts-morph FileNotFoundError
 * ile patlıyor → MyCL "proje hatası" sanıp "tsconfig oluştur + yeni iterasyon" gibi saçma fix'e gidiyordu.
 * Tespit: ts-morph/ts-prune/tsc imzası + (FileNotFoundError | tsconfig bulunamadı). SAF.
 */
/**
 * 2026-06-11 (YZLLM: "Faz 12 1 saniyede geçti — normal mi?"): gate script'i GERÇEK kontrol değil, echo-stub
 * ("vite build && echo 'perf check passed'" gibi). Echo'yla "geçti" basan script o boyutu DOĞRULAMAZ → gate
 * görünür biçimde atlanır (sahte-yeşil sayılmaz). SAF.
 * Prompt 102 (koşu 77): sözcükler AYRI sözcük olarak aranır — eskiden Türkçe "yok" içindeki "ok" python-pip'in entegrasyon
 * komutunu yer tutucu sayıyordu, Faz 15 Python projelerinde hiç koşmuyordu. Sınır Unicode harfine bakar (`\b` ASCII
 * olduğu için "çok" içindeki "ok"u ayrı sözcük sanırdı).
 */
export function isStubGateCommand(cmd: string): boolean {
  return /echo\s+['"][^'"]*(?<![\p{L}\p{N}_])(pass|passed|ok|success|check)(?![\p{L}\p{N}_])[^'"]*['"]/iu.test(cmd);
}

/**
 * SAF: aracın KENDİ söylediği neden — çıktısının ilk anlamlı satırı, kendi ad önekinden arındırılmış.
 * Aracın adı zaten mesajın başında geçtiği için "bundle-budget: bundle-budget ..." tekrarı olmasın.
 */
export function toolReasonLine(name: string, stdout: string, stderr: string): string | undefined {
  const line = `${stdout}\n${stderr}`
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!line) return undefined;
  const stripped = line.startsWith(`${name}:`) ? line.slice(name.length + 1).trim() : line;
  return stripped.slice(0, 160) || undefined;
}

/**
 * SAF: `tool_error_codes` tetiklendiğinde kullanıcıya yazılacak atlama mesajı.
 *
 * Sabit metin "araç düzgün çalışmadı" diyordu ve bu ÇOĞU ZAMAN yanlıştı: bu yola giren taramaların
 * büyük kısmı (bundle-budget, perf-web, db-schema-perf, osv, sadeleştirme) "ölçülecek bir şey yok"
 * demek için de aynı çıkış kodunu kullanıyor. Canlı kanıt (2026-09-12, tarayıcı koşusu): tek ekranda
 * üç tarama birden "araç/sürüm sorunu" dedi, oysa üç araç da sağlamdı. Yanlış sebep söylemek,
 * atlamayı gizlemekten farklı bir dürüstlük kaybıdır — kullanıcı olmayan bir arıza kovalar.
 *
 * Öncelik: aracın kendi açıklaması > faz kaydındaki sabit not > eski metin. Böylece neden UYDURULMAZ,
 * kaynağından gelir; hiçbiri yoksa davranış birebir eskisi gibi kalır.
 */
export function toolErrorSkipMessage(
  name: string,
  code: number,
  note?: string,
  toolSays?: string,
): string {
  const reason = toolSays?.trim() || note?.trim();
  return reason
    ? `⏭ ${name} atlandı — ${reason} (çıkış kodu ${code}; bulgu değil).`
    : `⏭ ${name} atlandı — araç düzgün çalışmadı (çıkış kodu ${code}; bulgu değil, araç/sürüm sorunu).`;
}

/**
 * SAF (2026-08-03): "anlamsız eşitlik" stub'ı — bir kapının komutu BAŞKA bir kapının komutunun aynısı mı?
 *
 * CANLI KANIT: MyCL'in kendi Faz 5 şablonu codegen'e `"perf": "npm run build"` yazmayı ZORUNLU tutuyordu
 * ("prod build başarılı = performans temeli tamam" varsayımı). Sonuç: performans kapısı yalnız build'i
 * TEKRAR çalıştırıyordu — hiçbir performans ölçümü yok, ama kapı yeşil. `isStubGateCommand` yalnız
 * `echo "passed"` desenini yakaladığı için bu sessizce geçiyordu.
 *
 * Paket yöneticisi `run <script>` biçimindeki komutlar manifest gövdesine açılır (npm/pnpm/yarn/bun);
 * açılmış gövde başka bir boyutun gövdesiyle aynıysa bu kapı O boyutu ölçüyordur, kendi boyutunu DEĞİL.
 */
export function isRedundantGateCommand(inp: {
  /** Bu kapının çözülmüş komutu (örn. "npm run perf"). */
  resolved: string;
  /** Diğer boyutların çözülmüş komutları (örn. { build: "npm run build", test: "npm test" }). */
  siblings: Readonly<Record<string, string | null | undefined>>;
  /** package.json scripts (varsa) — "npm run X" gövdesini açmak için. */
  manifestScripts?: Readonly<Record<string, string>>;
}): { redundant: boolean; sameAs?: string } {
  // Script gövdesi başka bir script'i çağırabilir (canlı vaka: perf → "npm run build" → "vite build").
  // Bu yüzden ÖZYİNELEMELİ açılım; döngüye karşı derinlik tavanı + görülen script kaydı.
  const expand = (cmd: string, depth = 0, seen = new Set<string>()): string => {
    const norm = cmd.trim().replace(/\s+/g, " ");
    if (depth >= 5) return norm;
    const m = /^(?:npm|pnpm|yarn|bun)(?: run)? ([\w:-]+)$/.exec(norm);
    const scriptName = m?.[1];
    if (!scriptName || seen.has(scriptName)) return norm;
    const body = inp.manifestScripts?.[scriptName];
    if (!body) return norm;
    seen.add(scriptName);
    return expand(body, depth + 1, seen);
  };
  const mine = expand(inp.resolved);
  if (!mine) return { redundant: false };
  for (const [key, sib] of Object.entries(inp.siblings)) {
    if (!sib) continue;
    if (expand(sib) === mine) return { redundant: true, sameAs: key };
  }
  return { redundant: false };
}

export function isTsToolNotApplicable(
  result: { code: number; stdout: string; stderr: string },
  cmd: string,
): boolean {
  // "Uygulanamaz" kararı ancak koşturulan KOMUT bir TypeScript aracıysa verilir. Eski hâl araç adını da
  // çıktıda arıyordu → başarısız bir test koşusunun çıktısında "tsc" ve "FileNotFoundError" sözcükleri
  // geçince kapı nötr "uygulanamaz" sayılıp atlanıyordu (kaçış yolu avı, 2026-11-26, YÜKSEK).
  if (result.code === 0 || !invokesTsOnlyTool(cmd)) return false;
  const s = `${result.stderr}\n${result.stdout}`;
  const tsTool = /ts-morph|ts-prune|\btsc\b/i.test(s);
  const configMiss =
    /FileNotFoundError/i.test(s) ||
    /could not find a? ?tsconfig/i.test(s) ||
    /tsconfig\.json['"]? ?(not found|does not exist|bulunamadı)/i.test(s) ||
    /No inputs were found in config/i.test(s);
  return tsTool && configMiss;
}

/**
 * SAF (2026-11-28): imza taşıyan uzun bir satırdan imzayı İÇEREN en çok 160 karakterlik parça. Baştan kesmek
 * sütun 120'den sonraki errno'yu (örn. JSON günlük satırı) düşürüp ortam durdurmasını kaybettirirdi.
 */
export function envSignatureExcerpt(line: string, matches: (s: string) => boolean, width = 160): string {
  const l = line.trim();
  if (l.length <= width) return l;
  for (let start = 0; start < l.length; start += 20) {
    const part = l.slice(start, start + width);
    if (matches(part)) return part;
  }
  return l.slice(0, width);
}

/** SAF (prompt 290): tarama komutu proje türüne göre e2e komutu mu (Faz 16). */
export function isE2eSpec(spec: MechanicalCommandSpec): boolean {
  return typeof spec === "object" && spec.type === "project_type" && spec.which === "e2e";
}

/**
 * SAF: tarama komutu bir test koşucusu mu (profilin `test` / `integration` anahtarı ya da proje türüne göre e2e komutu; stack'e
 * bağlı değil). Prompt 290 (deneme 313): Faz 16'nın e2e komutu bu kümede değildi; düşüş metni çıktının başından kesiliyordu ve
 * hata analizine yalnız geçen testler gidiyordu.
 */
export function isTestScanSpec(spec: MechanicalCommandSpec): boolean {
  if (typeof spec !== "object") return false;
  if (spec.type === "project_type") return isE2eSpec(spec);
  return spec.type === "profile_key" && (spec.key === "test" || spec.key === "integration");
}

/**
 * SAF: kapı düşüş metni. Test fazında (profilin `test` / `integration` anahtarı, prompt 290'dan beri Faz 16'nın e2e komutu da)
 * kırık testlerle başlayan özet; öbür fazlarda iki akış birlikte (prompt 111). Ortam durdurmasının eski 1500 karakter penceresindeki
 * imza satırları özete taşınır. Prompt 290: Faz 16 önce `gateFailureText`'ten geçiyordu; iki akış doluyken stdout'un ortam imzalı
 * satırı (E2E raporundaki "ECONNREFUSED") durdurma yapmasın diye özetin stdout sonundan da atılır.
 */
export function scanFailureText(spec: MechanicalCommandSpec, r: { stdout: string; stderr: string }): string {
  if (!isTestScanSpec(spec)) return gateFailureText(r.stderr, r.stdout);
  const legacy = r.stderr.trim() || r.stdout.trim();
  const envLines = legacy
    .slice(0, 1500)
    .split(/\r?\n/)
    .filter((l) => isEnvironmentError(l))
    .slice(0, 2)
    .map((l) => envSignatureExcerpt(l, isEnvironmentError));
  const dropEnv = isE2eSpec(spec) && r.stderr.trim() ? isEnvironmentError : undefined;
  return testFailureDigest(r.stdout, r.stderr, envLines, undefined, dropEnv);
}

export class MechanicalRunnerBase {
  private aborted = false;
  /** YZLLM 2026-06-14: fail eden extra-scan'ların TAM çıktısı — outcome.stderr'e katılır ki error-analysis,
   *  main-scan'in (örn. eslint E2BIG) ardındaki GERÇEK bulguları (semgrep "N Code Findings") görüp maskelemesin. */
  private extraFailOutputs: string[] = [];
  /** Prompt 292: ek ölçümler sonucu belli olana kadar bekletilen ana komut atlaması (`recordMainSkip`). */
  private pendingMainSkip: { detail: string; write: () => Promise<void> } | null = null;
  /** Prompt 292: geçen ek ölçümlerin tek satırlık sonucu (ad → satır); bilgi satırında gösterilir. */
  private measuredLines = new Map<string, string>();

  constructor(private readonly opts: MechanicalRunOpts) {}

  /**
   * Prompt 292 (Faz 11 ve 12 her işte "atlandı" görünüyordu, oysa ek ölçümler her işte koşuyordu): ana komutun atlama olayı
   * (`phase-N-skipped`) ve sohbet satırı. Ek ölçümleri ana boyutu kapsayan fazda (`mainSkipIsInfoWhenCovered`) yazım ek ölçümler
   * bitene kadar bekletilir (`flushMainSkip`); öteki fazlarda bugünkü gibi hemen yazılır.
   */
  private async recordMainSkip(detail: string, reason: string, message: string): Promise<void> {
    const { opts } = this;
    const skipKey = `${opts.state.project_root}|${opts.phaseId}|main`;
    const write = async (): Promise<void> => {
      await appendAudit(opts.state.project_root, {
        ts: Date.now(),
        phase: opts.phaseId,
        event: `phase-${opts.phaseId}-skipped`,
        caller: "mycl-orchestrator",
        detail,
      });
      if (shouldAnnounceSkip(skipKey, reason)) emitChatMessage("system", message);
    };
    const deferred = opts.mechanical.run_extras_when_main_skipped && (opts.mechanical.extra_scans?.length ?? 0) > 0;
    if (deferred && mainSkipIsInfoWhenCovered(opts.phaseId) && !MAIN_SKIP_STAYS_VISIBLE.has(reason)) this.pendingMainSkip = { detail, write };
    else await write();
  }

  /**
   * Prompt 292: bekletilen ana komut atlaması. Ek ölçümlerden en az biri gerçekten koştuysa boyut ölçülmüştür: atlama değil bilgi
   * (`phase-N-main-not-run`, ayrıntı: ana komutun nedeni ve ölçen taramalar) ve ölçülen değerlerle tek sohbet satırı. Hiçbiri
   * koşmadıysa bugünkü atlama olayı ve iletisi.
   */
  private async flushMainSkip(ranExtras: readonly string[]): Promise<void> {
    const p = this.pendingMainSkip;
    this.pendingMainSkip = null;
    if (!p) return;
    if (ranExtras.length === 0) return p.write();
    const { opts } = this;
    await appendAudit(opts.state.project_root, {
      ts: Date.now(),
      phase: opts.phaseId,
      event: `phase-${opts.phaseId}-main-not-run`,
      caller: "mycl-orchestrator",
      detail: `${p.detail} measured_by=${ranExtras.join(",")}`.slice(0, 400),
    });
    const values = ranExtras.map((n) => this.measuredLines.get(n)).filter((v): v is string => Boolean(v));
    emitChatMessage(
      "system",
      `ℹ️ ${this.label}: projenin kendi ölçüm komutu yok ya da bu projeye uymuyor; ölçümü MyCL yaptı (${ranExtras.join(", ")}).` +
        (values.length > 0 ? `\n${values.map((v) => `• ${v}`).join("\n")}` : ""),
    );
  }

  /** Sohbete yazılacak Türkçe faz etiketi (iç "phase-N" sızmaz). */
  private get label(): string {
    return this.opts.displayLabel ?? this.opts.tag;
  }

  /**
   * Mechanical runner abort — bir sonraki komut başlatmadan önce yakalanır.
   * Çalışmakta olan exec() çağrısı tamamlanmasını bekler (promisify(exec)
   * child handle vermiyor). Bu pratikte yeterli: scan komutu 60sn'lik
   * timeout'a sahip; abort bir scan + fix cycle'ında en geç 2× cycle süresinde
   * etki eder.
   */
  abort(): void {
    if (this.aborted) return;
    this.aborted = true;
    log.info(this.opts.tag, "abort requested");
  }

  async run(): Promise<MechanicalOutcome> {
    const { opts } = this;
    const timeout = opts.timeout_ms ?? DEFAULT_TIMEOUT;

    emitClaudeStream({
      sub: "init",
      text: `mech-${opts.tag}`,
      model: "none",
      cwd: opts.state.project_root,
    });

    // Önden-doğru (YZLLM 2026-07-01, "sarı kalmasın"): bu faz semgrep kullanıyorsa (Faz 10 code-quality /
    // Faz 13 güvenlik seti — hep extra_scans'te) `.semgrepignore` yaz (yoksa) → minified-OLMAYAN vendor
    // bundle'ları (CKEditor/TinyMCE `bundles/`) taranıp false-positive üretmesin. CLI --exclude minified'ı
    // eler, bu dizin-anchored vendor'ı. Var olana dokunmaz; fail-soft.
    if ((opts.mechanical.extra_scans ?? []).some((e) => /\bsemgrep\b/.test(e.cmd))) {
      const si = await ensureSemgrepIgnore(opts.state.project_root).catch(() => "present" as const);
      if (si === "written") log.info(opts.tag, "wrote .semgrepignore (vendor/minified false-positive önleme)");
    }

    // Prompt 62: ölçümlerden önce derleme (yalnız bayrağı açan fazlar; Faz 12). Düşerse faz düşer, ölçüm koşmaz.
    if (opts.mechanical.build_before_scans && !this.aborted) {
      const built = await this.runBuildStep();
      if (built) return built;
    }

    // Ana scan loop'u (mevcut behavior) — sonuç pass/fail/skipped.
    const mainOutcome = await this.runMainScan(timeout);

    // Extra scans (opsiyonel — Faz 13 semgrep, vs.) — main scan sonucu ne olursa olsun çalışır.
    // 2026-08-03 DÜZELTME: eskiden ana tarama atlanınca ek taramalar da atlanıyordu. Faz 13'te ana komut
    // stack profilinden gelir ve dört stack'te (dart/deno/flutter/swift) BOŞ → o projelerde semgrep dahil
    // TÜM güvenlik taramaları hiç koşmadı (sıfır güvenlik doğrulaması). Ek taramalar stack'ten BAĞIMSIZ
    // olduğu için ana komutun yokluğu onları geçersiz kılmaz. Bayrak opt-in → diğer fazlarda davranış aynı.
    if (mainOutcome.kind === "skipped" && !opts.mechanical.run_extras_when_main_skipped) {
      return mainOutcome;
    }

    const extras = opts.mechanical.extra_scans;
    if (!extras || extras.length === 0) {
      if (mainOutcome.kind === "pass") emitChatMessage("system", `✅ ${this.label} — geçti.`);
      return mainOutcome;
    }

    let anyFail = mainOutcome.kind === "fail";
    let ranExtras: string[] = [];
    // Ekstra taramalar (örn. Faz 13: semgrep/gitleaks/csp/headers) BAĞIMSIZ + salt-okunur → PARALEL koş.
    // Saf hız kazancı; kod YAZMADIKLARI için çakışma riski yok (yalnız analiz). abort'ta hiç başlatma.
    // (Fazlar-ARASI paralel DEĞİL — o faz-makinesini/singleton'ı bozar; yalnız faz-İÇİ bağımsız taramalar.)
    if (!this.aborted) {
      const extraResults = await Promise.all(
        extras.map((extra) => this.runExtraScan(extra, timeout)),
      );
      if (extraResults.some((r) => r === "fail")) anyFail = true;
      // GERÇEKTEN koşan (atlanmayan) ek taramaların adları — ana boyut atlandıysa kapsama kanıtı.
      ranExtras = extras.filter((_, i) => extraResults[i] !== "skipped").map((e) => e.name);
    }
    await this.flushMainSkip(ranExtras); // prompt 292: bekletilen ana komut atlaması (bilgi ya da bugünkü atlama)

    // 2026-08-03 (mahkeme bulgusu): ana tarama atlandı AMA ek taramalar gerçekten koştuysa, bu boyut
    // ÖLÇÜLDÜ demektir. Bunu görünür kıl — yoksa doğrulama özeti her turda "DOĞRULANMADI" deyip gereksiz
    // "aracı kur" işi açıyordu (node projelerinde `npm run perf` script'i yok → kalıcı sahte sarı).
    if (mainOutcome.kind === "skipped" && ranExtras.length > 0) {
      await appendAudit(opts.state.project_root, {
        ts: Date.now(),
        phase: opts.phaseId,
        event: `phase-${opts.phaseId}-covered-by-extras`,
        caller: "mycl-orchestrator",
        detail: ranExtras.join(","),
      }).catch(() => {});
    }
    // Kombinasyon: main fail veya herhangi bir extra fail ise final fail.
    if (anyFail) {
      // YZLLM 2026-06-14: extra-scan BULGULARINI da stderr'e KAT — yoksa error-analysis yalnız main-scan çıktısını
      // (örn. eslint E2BIG) görüp gerçek bulguları (semgrep "N Code Findings") MASKELİYOR → yanlış teşhis + loop.
      const mainStderr = mainOutcome.kind === "fail" ? mainOutcome.stderr : "";
      const stderr = [mainStderr, ...this.extraFailOutputs].filter((s) => s.trim()).join("\n\n---\n\n");
      return {
        kind: "fail",
        rescans: mainOutcome.kind === "fail" ? mainOutcome.rescans : 0,
        stderr,
      };
    }
    // TÜM alt-taramalar da geçti → şimdi dürüstçe "geçti" denebilir.
    if (mainOutcome.kind === "pass") emitChatMessage("system", `✅ ${this.label} — geçti (tüm alt taramalar dahil).`);
    return mainOutcome;
  }

  /**
   * Prompt 62: profilin `build` komutunu koş. Döner: düşüşte fazın sonucu (`fail`), geçti ya da atlandıysa null (faz sürer).
   * Profilde komut yok ya da proje betiği yok → görünür atlama (paket boyutu ölçümü bugünkü gibi kendisi atlanır).
   */
  private async runBuildStep(): Promise<MechanicalOutcome | null> {
    const { opts } = this;
    const audit = (event: string, detail: string): Promise<void> =>
      appendAudit(opts.state.project_root, {
        ts: Date.now(),
        phase: opts.phaseId,
        event,
        caller: "mycl-orchestrator",
        detail: detail.slice(0, 300),
      }).catch(() => {});
    const skipKey = `${opts.state.project_root}|${opts.phaseId}|build`;
    let cmd: string | null = null;
    try {
      cmd = await resolveMechanicalCmd({ type: "profile_key", key: "build" }, opts.state);
    } catch (e) {
      log.warn(opts.tag, "build komutu çözümlenemedi", { error: String(e) });
    }
    if (!cmd) {
      await audit("build-skipped", `profile_build_undefined stack="${opts.state.stack ?? "?"}"`);
      if (shouldAnnounceSkip(skipKey, "profile_build_undefined"))
        emitChatMessage("system", `⏭ ${this.label}: derleme komutu tanımsız, paket boyutu ölçülemedi.`);
      return null;
    }
    emitChatMessage("system", `🔨 ${this.label}: ölçümlerden önce proje derleniyor — \`${cmd.slice(0, 80)}\``);
    const result = await this.execCmd(cmd, BUILD_TIMEOUT_MS);
    log.info(opts.tag, "build step", { cmd, code: result.code });
    // Ayrıntının ilk sözcüğü bilerek `missing_command` DEĞİL: `collectToolGaps` onu "kurulacak tarama aracı" sayıp her
    // doğrulama özetine sahte bir "aracı kur" işi açıyordu (inceleme bulgusu).
    if (buildScriptMissing(result)) {
      await audit("build-skipped", `no_build_script cmd="${cmd}"`);
      if (shouldAnnounceSkip(skipKey, "no_build_script"))
        emitChatMessage("system", `⏭ ${this.label}: projede derleme betiği yok (\`${cmd.slice(0, 60)}\`), paket boyutu ölçülemedi.`);
      return null;
    }
    if (buildToolMissing(cmd, result)) {
      await audit("build-skipped", `build_tool_unavailable cmd="${cmd}"`);
      if (shouldAnnounceSkip(skipKey, "build_tool_unavailable"))
        emitChatMessage("system", `⏭ ${this.label}: derleme aracı bu makinede yok (\`${cmd.split(/\s+/)[0]}\`), derleme ve paket boyutu ölçülemedi.`);
      return null;
    }
    if (result.code === 0) {
      await audit("build-pass", `cmd="${cmd}"`);
      return null;
    }
    const reason = buildFailureReason(cmd, result.code, result.stdout, result.stderr);
    await audit("build-fail", `exit=${result.code} cmd="${cmd}"`);
    emitChatMessage("system", `❌ ${this.label}: derleme düştü (\`${cmd.slice(0, 60)}\`, çıkış ${result.code}) — ölçümler koşmadı.`);
    return { kind: "fail", rescans: 0, stderr: reason };
  }

  /**
   * Tek bir extra scan komutu çalıştır. Audit'e `{name}-pass` / `{name}-fail`
   * / `{name}-skipped` event'i yazar. require_file set ise yokluğunda skipped.
   * Returns: "pass" | "fail" | "skipped"
   */
  private async runExtraScan(
    extra: NonNullable<MechanicalConfig["extra_scans"]>[number],
    timeout_ms: number,
  ): Promise<"pass" | "fail" | "skipped"> {
    const { opts } = this;
    // OE denetimi: aynı skip nedeni sürdükçe chat mesajı bir kez (audit her zaman yazılır).
    const skipKey = `${opts.state.project_root}|${opts.phaseId}|extra:${extra.name}`;

    // require_file: project_root içinde dosya yoksa skip (örn. snyk için
    // ".snyk", k6 için "loadtest.js").
    if (extra.require_file) {
      try {
        await access(join(opts.state.project_root, extra.require_file));
      } catch (e) {
        const code = (e as { code?: string }).code;
        // errno-AYRIMI (sessiz-fallback denetimi): yalnız ENOENT "gerçekten yok → meşru skip". Dosya VAR ama
        // okunamıyorsa (EACCES/ELOOP/EIO) bunu "yok" sanmak, güvenlik/perf gate'ini (snyk/k6) sessiz no-op
        // yapar ve tekrarlayan izin/bozulma sorununu maskeler → fail-closed + GÖRÜNÜR.
        if (code && code !== "ENOENT") {
          log.error(opts.tag, `${extra.name} require_file access error (not ENOENT)`, { code, file: extra.require_file });
          await appendAudit(opts.state.project_root, {
            ts: Date.now(),
            phase: opts.phaseId,
            event: `${extra.name}-access-error`,
            caller: "mycl-orchestrator",
            detail: `code=${code} file="${extra.require_file}"`,
          });
          emitChatMessage(
            "system",
            `❌ ${extra.name}: gerekli dosya (${extra.require_file}) VAR ama erişilemiyor (${code}) — ortam sorunu, ` +
              `gate ATLANMADI (sessiz no-op değil). Erişimi düzeltip tekrar koş.`,
          );
          return "fail";
        }
        await appendAudit(opts.state.project_root, {
          ts: Date.now(),
          phase: opts.phaseId,
          event: `${extra.name}-skipped`,
          caller: "mycl-orchestrator",
          detail: `missing_file file="${extra.require_file}"`,
        });
        if (shouldAnnounceSkip(skipKey, "missing_file"))
          emitChatMessage(
            "system",
            `⏭ ${extra.name} atlandı — gerekli dosya yok (${extra.require_file}).`,
          );
        return "skipped";
      }
    }

    // v15.9 scoped: scoped_cmd_template + scope dolu → değişen dosyalara daralt;
    // aksi → cmd (tüm-proje) fallback.
    const effectiveCmd =
      extra.scoped_cmd_template &&
      opts.changedScope &&
      opts.changedScope.length > 0 &&
      extra.scoped_cmd_template.includes("{files}")
        ? expandFilesPlaceholder(extra.scoped_cmd_template, opts.changedScope)
        : extra.cmd;
    let result = await this.execCmd(effectiveCmd, timeout_ms);
    log.info(opts.tag, "extra scan", {
      name: extra.name,
      cmd: effectiveCmd,
      code: result.code,
    });

    // KATI #4 (prompt 42): güvenlik aracı eksikse atlamak YOK — tarifi olan araç önce kurulur (süreç içi tek uçuş;
    // paralel taramalar aynı kurulumu bekler), kurulum tutarsa aynı tarama BİR kez yeniden koşar. Tutmazsa bugünkü
    // atlama aynen (kurucunun görünür hata iletisiyle); tarifte olmayan araçta davranış aynen.
    let installFailedTool: string | null = null;
    if (isMissingCommand(result)) {
      const installer = opts.toolInstaller ?? DEFAULT_TOOL_INSTALLER;
      const tool = installer.toolFor(effectiveCmd);
      if (tool) {
        const ok = await installer.ensure(tool, (bin, success) =>
          appendAudit(opts.state.project_root, {
            ts: Date.now(),
            phase: opts.phaseId,
            event: "security-tool-install",
            caller: "mycl-orchestrator",
            detail: `${bin} ${success ? "installed" : "failed"} (for ${extra.name})`,
          }),
        );
        if (ok) {
          result = await this.execCmd(effectiveCmd, timeout_ms);
          log.info(opts.tag, "extra scan (after tool install)", { name: extra.name, code: result.code });
        } else {
          installFailedTool = tool;
        }
      }
    }

    if (isMissingCommand(result)) {
      await appendAudit(opts.state.project_root, {
        ts: Date.now(),
        phase: opts.phaseId,
        event: `${extra.name}-skipped`,
        caller: "mycl-orchestrator",
        detail: `missing_command cmd="${extra.cmd}"${installFailedTool ? ` install_failed=${installFailedTool}` : ""}`,
      });
      if (shouldAnnounceSkip(skipKey, "missing_command"))
        emitChatMessage(
          "system",
          installFailedTool
            ? `⏭ ${extra.name} atlandı — \`${installFailedTool}\` kurulu değil ve bu oturumda kurulamadı (elle kurulum yolu yukarıdaki iletide).`
            : `⏭ ${extra.name} atlandı — bu araç sistemde kurulu değil.`,
        );
      return "skipped";
    }

    // Prompt 108: araç başlar başlamaz işletim sistemince öldürüldü (yoklama da öldü) → eksik araç gibi görünür atlama.
    // Kurucu ve yeniden deneme yok (kurmak engeli kaldırmaz); hüküm KISMİ (harness-verdict).
    const blocked = await this.killedAtStart(result);
    if (blocked) {
      const skip = killedAtStartSkip(extra.name, blocked.tool, blocked.signal, extra.cmd);
      await appendAudit(opts.state.project_root, {
        ts: Date.now(),
        phase: opts.phaseId,
        event: `${extra.name}-skipped`,
        caller: "mycl-orchestrator",
        detail: skip.detail,
      });
      if (shouldAnnounceSkip(skipKey, "killed_at_start")) emitChatMessage("system", skip.message);
      return "skipped";
    }

    // MyCL'in KENDİ aracı bozuk (bundle path module-not-found) → PROJE hatası DEĞİL → skip + dürüst rapor.
    // Proje koduna/bağımlılığına DOKUNMA (sqlite3-v6 felaketi buradan çıktı). Güvenlik açığı anlamına gelmez.
    if (isMyclToolBroken(result, effectiveCmd)) {
      await appendAudit(opts.state.project_root, {
        ts: Date.now(),
        phase: opts.phaseId,
        event: `${extra.name}-skipped`,
        caller: "mycl-orchestrator",
        detail: `mycl_tool_broken code=${result.code} cmd="${extra.cmd}"`,
      });
      if (shouldAnnounceSkip(skipKey, "mycl_tool_broken"))
        emitChatMessage(
          "system",
          `⏭ ${extra.name} atlandı — MyCL'in kendi tarama aracı çalışmadı (paketleme bug'ım, proje sorunu DEĞİL; güvenlik açığı anlamına GELMEZ). Bunu kendi tarafımda düzelteceğim.`,
        );
      return "skipped";
    }
    // TS-only araç JS projesinde (tsconfig yok) → uygulanamaz → skip (tsconfig oluştur saçmalığı yok).
    if (isTsToolNotApplicable(result, effectiveCmd)) {
      await appendAudit(opts.state.project_root, {
        ts: Date.now(),
        phase: opts.phaseId,
        event: `${extra.name}-skipped`,
        caller: "mycl-orchestrator",
        detail: `ts_tool_not_applicable code=${result.code} cmd="${extra.cmd}"`,
      });
      if (shouldAnnounceSkip(skipKey, "ts_tool_not_applicable"))
        emitChatMessage(
          "system",
          `⏭ ${extra.name} atlandı — bu TypeScript aracı JS projesine (tsconfig yok) uygulanamaz. Bu bir proje hatası DEĞİL; tsconfig oluşturmuyorum.`,
        );
      return "skipped";
    }

    // Güvenlik-baseline Unit 3: "araç düzgün çalışmadı" exit kodları (örn. semgrep
    // fatal/bozuk-kural=2, gitleaks eski-sürüm bilinmeyen-komut=126) → BULGU değil →
    // fail değil SKIP. Bozuk custom kural / uyumsuz araç sürümü projeyi yanlış-
    // bloklamasın (review landmine). Atlama harness-verdict'te securitySkipped→PARTIAL.
    if (extra.tool_error_codes && extra.tool_error_codes.includes(result.code)) {
      await appendAudit(opts.state.project_root, {
        ts: Date.now(),
        phase: opts.phaseId,
        event: `${extra.name}-skipped`,
        caller: "mycl-orchestrator",
        detail: `tool_error code=${result.code} cmd="${extra.cmd}"`,
      });
      if (shouldAnnounceSkip(skipKey, "tool_error"))
        emitChatMessage(
          "system",
          toolErrorSkipMessage(
            extra.name,
            result.code,
            extra.tool_error_note,
            toolReasonLine(extra.name, result.stdout, result.stderr),
          ),
        );
      return "skipped";
    }

    // Tarama GERÇEKTEN koştu (pass/fail) → skip kaydını sil; sonraki skip yeniden duyurulur.
    clearAnnouncedSkip(skipKey);

    if (result.code === 0) {
      // Prompt 292: ölçülen değer kayda ve sohbete (ör. sayfa skoru, paket boyutu, kopya satır sayısı); yoksa bugünkü satır.
      const measured = measuredResultLine(result.stdout);
      if (measured) this.measuredLines.set(extra.name, measured);
      await appendAudit(opts.state.project_root, {
        ts: Date.now(),
        phase: opts.phaseId,
        event: `${extra.name}-pass`,
        caller: "mycl-orchestrator",
        detail: `cmd="${extra.cmd}"` + (measured ? ` result="${measured.replace(/"/g, "'")}"` : ""),
      });
      const passOut = extra.show_output_on_pass ? result.stdout.trim() : "";
      emitChatMessage(
        "system",
        passOut
          ? `✅ ${extra.name} — geçti.\n${passOut.slice(0, 2000)}`
          : `✅ ${extra.name} — geçti${measured ? `: ${measured}` : "."}`,
      );
      return "pass";
    }

    const extraTail = gateFailureText(result.stderr, result.stdout); // prompt 111: iki akış birlikte
    const extraSnippet = extraTail.slice(0, 200);
    await appendAudit(opts.state.project_root, {
      ts: Date.now(),
      phase: opts.phaseId,
      event: `${extra.name}-fail`,
      caller: "mycl-orchestrator",
      detail: extraSnippet,
    });
    emitChatMessage(
      "system",
      `❌ ${extra.name} — başarısız.` +
        (extraSnippet ? ` (${extraSnippet.slice(0, 120)})` : ""),
    );
    // Tam çıktıyı (snippet değil) topla → error-analysis bu bulguları main-scan'in (örn. E2BIG) ardında görsün,
    // maskelenmesin (gerçek-koşu: Faz 10 eslint-E2BIG semgrep'in 2 bulgusunu gizleyip loop yaptırdı).
    if (extraTail) this.extraFailOutputs.push(`[${extra.name}]\n${extraTail.slice(0, 2000)}`);
    return "fail";
  }

  /**
   * Mevcut ana scan akışı (scan_cmd + fix_cmd loop). Önceden inline `run()`
   * gövdesindeydi; extra_scans pattern'ı eklenince ayrı method'a çıkarıldı.
   */
  private async runMainScan(timeout: number): Promise<MechanicalOutcome> {
    const { opts } = this;
    // OE denetimi: aynı skip nedeni sürdükçe chat mesajı bir kez (audit her zaman yazılır).
    const skipKey = `${opts.state.project_root}|${opts.phaseId}|main`;
    // v15.0 Batch A: scan_cmd ve fix_cmd artık literal string olabilir veya
    // profile_key/project_type resolver spec'i. Resolve sonucu null ise (profile
    // yok, key tanımsız) → phase-N-skipped (subprocess spawn denemesi yok).
    let scanCmd = await resolveMechanicalCmd(
      opts.mechanical.scan_cmd,
      opts.state,
      opts.changedScope,
    );
    if (scanCmd === null) {
      log.info(opts.tag, "scan cmd unresolved — skipping phase", {
        spec: opts.mechanical.scan_cmd,
        stack: opts.state.stack,
        project_type: opts.state.project_type,
      });
      // QC B: stack undefined vs profile-key missing ayrımı — kullanıcıya net
      // mesaj. Stack tespit edilmediyse "proje stack'i tespit edilemedi",
      // tespit edildi ama profil/key yoksa "bu stack için komut tanımlı değil".
      const stackDetected = Boolean(opts.state.stack);
      // 2026-08-03: profilde komut yoksa GEREKÇE var mı? (command_gaps) — gerekçeli ve başka bir tarayıcıyla
      // kapsanan boşluk NÖTR sunulur; gerekçesiz boşluk GERÇEK eksiktir → otomatik "aracı kur" işi açılır.
      const gap = stackDetected ? await resolveCommandGap(opts.state.stack!, opts.mechanical.scan_cmd) : null;
      const auditDetail = stackDetected
        ? `profile_resolve_null stack="${opts.state.stack}"` +
          (gap ? ` gap=${gap.reason} covered=${gap.covered_by?.length ?? 0}` : "")
        : `stack_not_detected`;
      const userMsg = stackDetected
        ? gap && (gap.covered_by?.length ?? 0) > 0
          ? `➖ ${this.label}: bu proje türünde ayrı bir araç yok — bu boyut ${gap.covered_by!.join(", ")} tarafından kapsanıyor.`
          : `⏭ ${this.label} atlandı — bu proje türü için tanımlı komut yok. Bu boyut DOĞRULANMADI.`
        : `⏭ ${this.label} atlandı — projenin teknoloji türü tespit edilemedi.`;
      await this.recordMainSkip(auditDetail, stackDetected ? "profile_resolve_null" : "stack_not_detected", userMsg);
      return { kind: "skipped", reason: "profile_resolve_null" };
    }
    // 2026-08-03: ANLAMSIZ EŞİTLİK — bu kapının komutu başka bir boyutun komutuyla aynıysa (canlı örnek:
    // `perf` = `npm run build`) bu kapı KENDİ boyutunu ölçmüyordur. Sahte yeşil yerine görünür atlama +
    // otomatik iş ("bu boyutu gerçekten ölçen bir komut ekle").
    if (typeof opts.mechanical.scan_cmd !== "string" && opts.mechanical.scan_cmd.type === "profile_key") {
      const redundant = await checkRedundantAgainstSiblings(opts.state, opts.mechanical.scan_cmd.key, scanCmd);
      if (redundant.redundant) {
        const detail = `redundant_gate_command sameAs=${redundant.sameAs} cmd="${scanCmd}"`;
        await this.recordMainSkip(
          detail,
          "redundant_gate_command",
          `⚠️ ${this.label} atlandı — komutu "${redundant.sameAs}" boyutunun komutuyla AYNI (${scanCmd}). ` +
            `Bu, o boyutu tekrar çalıştırmaktır; bu boyut DOĞRULANMADI. Gerçekten ölçen bir komut gerekiyor.`,
        );
        return { kind: "skipped", reason: detail };
      }
    }
    // 2026-06-11 (YZLLM "1 saniyede geçti — normal mi?"): echo-stub script (gerçek kontrol değil) → bu boyut
    // DOĞRULANMAZ; sahte-yeşil yerine görünür skip.
    if (isStubGateCommand(scanCmd)) {
      await this.recordMainSkip(
        `stub_script cmd="${scanCmd}"`,
        "stub_script",
        `⚠️ ${this.label} atlandı — script gerçek bir kontrol içermiyor (echo-stub: "${scanCmd.slice(0, 80)}"). Bu boyut DOĞRULANMADI; gerçek bir kontrol komutu ekleyin.`,
      );
      return { kind: "skipped", reason: "stub_script" };
    }
    // TS-only araç (ts-prune/tsc) + JS projesi (tsconfig kalıntısı olsa bile .ts kaynağı yok) → koşmak anlamsız
    // (boş tarama = sahte-yeşil). project-facts dile bakar (kaynak dosyalardan).
    if (/ts-prune|\btsc\b/.test(scanCmd)) {
      const facts = await buildProjectFacts(opts.state.project_root).catch(() => null);
      if (facts?.language === "javascript") {
        await this.recordMainSkip(
          `ts_tool_js_project cmd="${scanCmd}"`,
          "ts_tool_js_project",
          `⏭ ${this.label} atlandı — TypeScript aracı ama proje JavaScript (kaynakta .ts yok${facts.hasTsconfig ? "; tsconfig.json kalıntı görünüyor" : ""}). Boş tarama "geçti" sayılmaz.`,
        );
        return { kind: "skipped", reason: "ts_tool_js_project" };
      }
    }
    // Önden-doğru (YZLLM 2026-06-19, "sarı kalmasın"): Faz 11 ts-prune Next.js-AWARE.
    // Buraya geldiyse (ts-prune + JS-skip geçilmedi) proje TypeScript. Next.js ise
    // framework-convention export'ları false-positive vermesin diye `.ts-prunerc.json` yaz
    // (yoksa) → ts-prune temiz tarar → fail-then-fix (sarı) OLMAZ. [[project_gate_fix_requirements_0619]]
    if (/ts-prune/.test(scanCmd)) {
      const tsp = await ensureTsPruneConfig(opts.state.project_root).catch(() => "present" as const);
      if (tsp === "written") {
        log.info(opts.tag, "wrote Next.js-aware .ts-prunerc.json (ts-prune false-positive önleme)");
      }
      // ASIL ETKİ (YZLLM canlı-test 0621): config-ignore bu ts-prune sürümünde UYGULANMIYOR ama CLI
      // `-i` ÇALIŞIYOR (ampirik: Vestel). Next.js'te framework-convention + tool-config regex'ini CLI
      // `-i` ile enjekte et → middleware/layout/global-error/page/vitest.config false-positive'leri elenir.
      // Tek-tırnak shell-güvenli (regex'te tek-tırnak yok; execCmd /bin/sh -c).
      if (await isNextJsProject(opts.state.project_root)) {
        scanCmd = `${scanCmd} -i '${NEXT_TSPRUNE_IGNORE}'`;
        log.info(opts.tag, "ts-prune -i Next.js-aware ignore enjekte edildi (config-ignore etkisiz)");
      }
    }
    const fixCmd = opts.mechanical.fix_cmd
      ? await resolveMechanicalCmd(opts.mechanical.fix_cmd, opts.state, opts.changedScope)
      : null;
    // QC C: scan_cmd resolve oldu ama fix_cmd verildiği halde resolve null —
    // profil'de scan tanımlı, fix tanımsız (örn. python-uv `lint` var,
    // `lint_fix` eksik kalırsa). Log uyarısı: scan fail durumunda direkt fail
    // olacak, kullanıcı bunu fark edebilsin.
    if (opts.mechanical.fix_cmd && fixCmd === null) {
      log.warn(opts.tag, "fix_cmd spec defined but resolved null — no auto-fix", {
        spec: opts.mechanical.fix_cmd,
        stack: opts.state.stack,
      });
    }

    let rescans = 0;
    while (true) {
      if (this.aborted) {
        log.info(opts.tag, "aborted at scan boundary", { rescans });
        return { kind: "skipped", reason: "aborted" };
      }
      const scanResult = await this.execCmd(scanCmd, timeout);
      log.info(opts.tag, "scan result", {
        cmd: scanCmd,
        code: scanResult.code,
        stdout_len: scanResult.stdout.length,
        stderr_len: scanResult.stderr.length,
      });
      // Komut/script projede yok → fail değil skip. Birçok proje (lint scripti
      // olmayan repo, ts-prune kurulu olmayan repo, vs.) için Faz 10-16'nın
      // hard fail etmesi pipeline'ı keserdi. Bu yolla pipeline devam eder.
      if (isMissingCommand(scanResult)) {
        log.info(opts.tag, "scan cmd missing — skipping phase", { cmd: scanCmd });
        await this.recordMainSkip(`missing_command cmd="${scanCmd}"`, "missing_command", missingCommandSkipMessage(this.label, scanResult));
        return { kind: "skipped", reason: "missing_command" };
      }
      // MyCL'in kendi aracı bozuk (bundle module-not-found) → proje hatası DEĞİL → skip.
      if (isMyclToolBroken(scanResult, scanCmd)) {
        log.warn(opts.tag, "mycl tool broken — skipping (own packaging bug)", { cmd: scanCmd });
        await this.recordMainSkip(
          `mycl_tool_broken cmd="${scanCmd}"`,
          "mycl_tool_broken",
          `⏭ ${this.label} atlandı — MyCL'in kendi aracı çalışmadı (paketleme bug'ım, proje sorunu DEĞİL).`,
        );
        return { kind: "skipped", reason: "mycl_tool_broken" };
      }
      // TS-only araç (ts-prune/ts-morph/tsc) JS projesinde (tsconfig yok) → uygulanamaz → skip.
      // YZLLM vakası: Faz 11 ts-prune JS projesinde çöküp "tsconfig oluştur + yeni iterasyon" saçmalığına yol açtı.
      if (isTsToolNotApplicable(scanResult, scanCmd)) {
        log.warn(opts.tag, "TS tool not applicable (no tsconfig / JS project) — skipping", { cmd: scanCmd });
        await this.recordMainSkip(
          `ts_tool_not_applicable cmd="${scanCmd}"`,
          "ts_tool_not_applicable",
          `⏭ ${this.label} atlandı — bu TypeScript aracı JS projesine (tsconfig yok) uygulanamaz. Proje hatası DEĞİL; tsconfig oluşturmuyorum.`,
        );
        return { kind: "skipped", reason: "ts_tool_not_applicable" };
      }
      // Prompt 108 (koşu 81): araç başlar başlamaz işletim sistemince öldürüldü (yoklama da öldü) → eksik araç gibi
      // görünür atlama; mahkeme, kapı içi düzeltme ve yeniden deneme yok. Yoklama çalışırsa aşağıdaki teşhis sınıfı.
      const blocked = await this.killedAtStart(scanResult);
      if (blocked) {
        const skip = killedAtStartSkip(this.label, blocked.tool, blocked.signal, scanCmd);
        log.warn(opts.tag, "tool killed at start by the OS — skipping", { cmd: scanCmd, tool: blocked.tool });
        await this.recordMainSkip(skip.detail, "killed_at_start", skip.message);
        return { kind: "skipped", reason: "killed_at_start" };
      }
      // Tarama GERÇEKTEN koştu (skip sınıfına girmedi) → skip kaydını sil; sonraki skip yeniden duyurulur.
      clearAnnouncedSkip(skipKey);
      // Ortam/spawn faultu VEYA timeout (süreç bile başlatılamadı / asıldı) → testler KOŞMADI. Bunu "fail"
      // (kod hatası) sanıp fix_cmd retry + orkestratör codegen döngüsüne sokmak YANLIŞ (adminpanel 21-iter kökü).
      // GÖRÜNÜR fail + [ENV]-imzalı stderr döndür (retry YOK) → failPhase'in isEnvironmentError gate'i durdurur.
      if (isSpawnEnvFailure(scanResult)) {
        const why = scanResult.stderr.trim() || scanResult.stdout.trim();
        log.error(opts.tag, "spawn/timeout env-fault — halting (NOT a project failure)", { cmd: scanCmd, why: why.slice(0, 200) });
        await appendAudit(opts.state.project_root, {
          ts: Date.now(),
          phase: opts.phaseId,
          event: opts.fail_event ?? `phase-${opts.phaseId}-fail`,
          caller: "mycl-orchestrator",
          detail: `spawn_env_fault cmd="${scanCmd}" ${why.slice(0, 160)}`,
        });
        emitChatMessage(
          "system",
          `🔴 ${this.label} — komut çalıştırılamadı/asıldı (ortam: bellek/işlem/timeout). Bu PROJE hatası DEĞİL; ` +
            `kod kurcalamıyorum. Ortamı düzeltip tekrar koş. (${why.slice(0, 120)})`,
        );
        return { kind: "fail", rescans, stderr: why };
      }
      if (scanResult.code === 0) {
        await appendAudit(opts.state.project_root, {
          ts: Date.now(),
          phase: opts.phaseId,
          event: opts.pass_event,
          caller: "mycl-orchestrator",
          detail: `cmd="${scanCmd}" rescans=${rescans}`,
        });
        // "geçti" mesajı BURADA atılmaz (YZLLM 2026-06-11: Faz 13 'geçti' dedi, semgrep sonra fail oldu —
        // yanıltıcı). Final mesajı run() tüm extra taramalar bitince atar.
        return { kind: "pass", rescans };
      }

      if (!fixCmd || rescans >= opts.mechanical.max_rescans) {
        // v15.7 (2026-05-27): Playwright "No tests found", ESLint, npm gibi
        // tool'lar hatayı stdout'a yazıyor. stderr boşsa stdout'a düş ki
        // audit + chat snippet'i boş kalmasın.
        // 2026-11-28: test fazında (profilin `test` / `integration` anahtarı) kısa neden kırık testlerle başlar;
        // stderr'deki geçen testlerin günlükleri asıl kırığı örtmesin (koşu 37). Öbür fazlar eskisi gibi.
        // Ortam durdurması (index.ts isEnvironmentError) eskiden bu metnin ilk 1500 karakterine bakıyordu; o pencerede
        // imza taşıyan satırlar özete taşınır → baştaki errno yine durdurur. (Bilinen sınır: özetin taşıdığı sonda bir imza
        // varsa bu yeni bir durdurma olabilir; eskiden o kısım 1500 penceresinin dışında kalıyordu.)
        const tail = scanFailureText(opts.mechanical.scan_cmd, scanResult);
        const snippet = failureRecordSnippet(tail); // prompt 290: kayıt düşen test adlarını taşır
        // Fail audit'i fail_event opsiyoneline bağlama (sessiz-fallback denetimi): fail_event tanımsız bir
        // faz başarısız olursa müfettiş trajectory'si audit.jsonl'den HİÇ fail kaydı görmez (gözle görünür
        // ❌ var ama makine-izi yok → boşluk). Her zaman bir fail event yaz (yoksa jenerik phase-N-fail).
        await appendAudit(opts.state.project_root, {
          ts: Date.now(),
          phase: opts.phaseId,
          event: opts.fail_event ?? `phase-${opts.phaseId}-fail`,
          caller: "mycl-orchestrator",
          detail: snippet,
        });
        emitChatMessage(
          "system",
          `❌ ${this.label} — başarısız.` +
            (snippet ? ` (${snippet.slice(0, 120)})` : ""),
        );
        // v15.7 (2026-05-27): outcome.stderr field'a da fallback uygula —
        // caller (örn. only-run handler) bu field'ı consume edebilir; sadece
        // stderr verirken stdout-only hataları kaybediyorduk.
        return { kind: "fail", rescans, stderr: tail };
      }

      log.info(opts.tag, "fix attempt", { cmd: fixCmd, rescans });
      await this.execCmd(fixCmd, timeout);
      rescans++;
    }
  }

  /**
   * Prompt 108: sonuç dışarıdan gelen sinyalle öldürülmüşse öldürülen aracı bir kez `<araç> --version` ile yokla; yoklama
   * da sinyalle ölürse araç bu ortamda çalıştırılamıyor → { tool, signal }. Yoklama çalışır ya da yoklanamazsa null
   * (teşhis sınıfı kalır; sahte yeşil yok).
   */
  private async killedAtStart(result: { stderr: string }): Promise<{ tool: string; signal: string } | null> {
    const kill = signalKillOf(result);
    if (!kill) return null;
    const tool = probeableTool(kill.command);
    if (!tool) return null;
    const probe = await this.execCmd(`${tool} --version`, KILLED_AT_START_PROBE_MS);
    const probeKill = signalKillOf(probe);
    log.info(this.opts.tag, "killed-at-start probe", { tool, code: probe.code, killed: probeKill !== null });
    return probeKill ? { tool, signal: probeKill.signal } : null;
  }

  private async execCmd(
    cmd: string,
    timeout_ms: number,
  ): Promise<{ code: number; stdout: string; stderr: string }> {
    if (this.opts.exec) return this.opts.exec(cmd, timeout_ms);
    try {
      const { stdout, stderr } = await execp(cmd, {
        cwd: this.opts.state.project_root,
        timeout: timeout_ms,
        // Güvenlik: hassas env'leri filtrele (safe-env allowlist).
        env: { ...safeEnv(), LC_ALL: "C" },
        maxBuffer: 10 * 1024 * 1024,
      });
      return { code: 0, stdout: String(stdout), stderr: String(stderr) };
    } catch (err) {
      // Timeout-kill ve spawn-fault GERÇEK exit DEĞİL. code:1'e (normal lint/test fail) yıkamak, asılan aracı/
      // ortam-faultunu sessiz "proje-fail"e çevirir → boşuna fix_cmd retry + orkestratör codegen-rollback
      // döngüsü (adminpanel 21-iter Faz 8 KÖKÜ, 2026-06-23 denetimi). stderr [ENV] işaretlenir ki
      // isSpawnEnvFailure (scan loop) + isEnvironmentError (failPhase) yakalayıp döngüyü retry'sız durdursun.
      // Sınıflama `execErrorResult`ta (prompt 108: MyCL zaman aşımı ile dışarıdan gelen sinyal ayrı).
      return execErrorResult(err as Parameters<typeof execErrorResult>[0], timeout_ms, cmd);
    }
  }
}

// ───────── Prompt 285: dosyaya daraltılmış Faz 13 semgrep taraması ─────────

/** Prompt 285: bir semgrep bulgusu (dosya köke göreli, satırlar 1 tabanlı). */
export interface SecurityFinding {
  path: string;
  rule: string;
  line: number;
  endLine: number;
  message: string;
}

/** Prompt 285: dosya taraması. `skipped`: koşamayan ya da çıktısı okunamayan taramalar (adı ve nedeni). */
export type FileSecurityScan =
  | { kind: "clean"; skipped: string[] }
  | { kind: "findings"; findings: SecurityFinding[]; skipped: string[] }
  | { kind: "skipped"; skipped: string[] };

/** SAF (prompt 285): semgrep `--json` çıktısındaki bulgular; JSON okunamazsa null. */
export function parseSemgrepJson(stdout: string): SecurityFinding[] | null {
  const at = stdout.indexOf("{");
  if (at < 0) return null;
  let doc: { results?: unknown };
  try {
    doc = JSON.parse(stdout.slice(at)) as { results?: unknown };
  } catch {
    return null;
  }
  if (!Array.isArray(doc.results)) return null;
  const out: SecurityFinding[] = [];
  for (const r of doc.results as Array<{ path?: unknown; check_id?: unknown; start?: { line?: unknown }; end?: { line?: unknown }; extra?: { message?: unknown } }>) {
    const line = typeof r.start?.line === "number" ? r.start.line : null;
    if (line === null) continue;
    out.push({
      path: String(r.path ?? ""),
      rule: String(r.check_id ?? "").split(".").pop() ?? "",
      line,
      endLine: typeof r.end?.line === "number" ? r.end.line : line,
      message: String(r.extra?.message ?? "").replace(/\s+/g, " ").trim().slice(0, 200),
    });
  }
  return out;
}

async function defaultScanExec(cmd: string, cwd: string): Promise<{ code: number; stdout: string; stderr: string }> {
  const timeout = 180_000;
  try {
    const { stdout, stderr } = await execp(cmd, { cwd, timeout, env: { ...safeEnv(), LC_ALL: "C" }, maxBuffer: 10 * 1024 * 1024 });
    return { code: 0, stdout: String(stdout), stderr: String(stderr) };
  } catch (err) {
    return execErrorResult(err as Parameters<typeof execErrorResult>[0], timeout, cmd);
  }
}

/** Prompt 289: MyCL'in yazdığı yeni test ve doğrulama dosyalarının yazıldığı adımda geçtiği taramalar — Faz 10 kalite ve Faz 13 güvenlik. */
export const NEW_TEST_SCAN_PHASES: readonly PhaseId[] = [10, 13];

/** Prompt 294: taramanın bir kuralı (kural dosyasından: ad, diller, ileti). */
export interface ScanRule {
  id: string;
  languages: string[];
  message: string;
}

/** SAF (prompt 294): verilen fazların dosyaya daraltılabilen semgrep taramaları (`scanFilesForSecurity` ile aynı seçim). */
function fileScopedSemgrepScans(phases: readonly PhaseId[]): Array<{ name: string; scoped_cmd_template?: string }> {
  return phases
    .flatMap((p) => getSpec(p)?.mechanical_config?.extra_scans ?? [])
    .filter((e) => e.scoped_cmd_template?.includes("{files}") && /\bsemgrep\b/.test(e.scoped_cmd_template));
}

/**
 * SAF (prompt 294): semgrep kural dosyasındaki kurallar. MyCL'in kural dosyaları tek biçimde yazılır (`- id:`, `languages: [...]`,
 * `message:` satır içi ya da `>`/`|` blok); okunamayan alan boş kalır.
 */
export function parseSemgrepRules(yml: string): ScanRule[] {
  const lines = yml.split("\n");
  const rules: ScanRule[] = [];
  lines.forEach((line, i) => {
    const id = /^\s*- id:\s*([\w.-]+)\s*$/.exec(line)?.[1];
    if (!id) return;
    const rule: ScanRule = { id, languages: [], message: "" };
    for (let j = i + 1; j < lines.length && !/^\s*- id:/.test(lines[j]!); j++) {
      const lang = /^\s*languages:\s*\[([^\]]*)\]/.exec(lines[j]!);
      if (lang) rule.languages = lang[1]!.split(",").map((s) => s.trim()).filter(Boolean);
      const msg = /^(\s*)message:\s*(.*)$/.exec(lines[j]!);
      if (!msg) continue;
      const inline = msg[2]!.trim();
      if (inline && !/^[>|][-+]?$/.test(inline)) rule.message = inline.replace(/^["']|["']$/g, "");
      else {
        const body: string[] = [];
        for (let k = j + 1; k < lines.length && (lines[k]!.trim() === "" || lines[k]!.search(/\S/) > msg[1]!.length); k++) body.push(lines[k]!.trim());
        rule.message = body.join(" ").replace(/\s+/g, " ").trim();
      }
    }
    rules.push(rule);
  });
  return rules;
}

/** Semgrep dil adı (dosya uzantısından); bilinmeyen uzantıda dil süzülmez (kuşkuda bütün kurallar). */
const SEMGREP_LANGUAGE_BY_EXT: Readonly<Record<string, string>> = {
  ".js": "javascript", ".mjs": "javascript", ".cjs": "javascript", ".jsx": "javascript",
  ".ts": "typescript", ".tsx": "typescript", ".mts": "typescript", ".cts": "typescript",
  ".py": "python", ".go": "go", ".rb": "ruby", ".java": "java", ".kt": "kotlin", ".php": "php",
  ".rs": "rust", ".cs": "csharp", ".swift": "swift", ".scala": "scala",
};

/**
 * I/O (prompt 294, deneme 317): yazılacak dosyaya uygulanacak tarama kuralları — tek kaynak taramanın kendisi: `scanFilesForSecurity`'nin
 * koştuğu semgrep komutlarındaki MyCL kural dosyaları okunur (kural eklenince yazar da görür), dosyanın diline uymayanlar düşer.
 * Kayıt deposundan (`auto`, `p/…`) koşan paketler adıyla döner: kuralları önceden listelenemez (semgrep onları tarama anında indirir).
 */
export async function scanRulesForFile(
  rel: string,
  phases: readonly PhaseId[] = NEW_TEST_SCAN_PHASES,
): Promise<{ rules: ScanRule[]; registryPacks: string[]; localIds: string[] }> {
  const lang = SEMGREP_LANGUAGE_BY_EXT[extname(rel).toLowerCase()];
  const rules: ScanRule[] = [];
  const registryPacks: string[] = [];
  const localIds: string[] = []; // bütün MyCL kural adları (dil süzgecinden önce): kayıttaki bulgunun kaynağını ayırmak için
  for (const scan of fileScopedSemgrepScans(phases)) {
    const config = /--config\s+("([^"]+)"|(\S+))/.exec(scan.scoped_cmd_template ?? "");
    const target = config?.[2] ?? config?.[3];
    if (!target) continue;
    if (!/\.ya?ml$/i.test(target)) {
      if (!registryPacks.includes(target)) registryPacks.push(target);
      continue;
    }
    const yml = await readFile(target, "utf-8").catch(() => null);
    for (const r of yml === null ? [] : parseSemgrepRules(yml)) {
      if (!localIds.includes(r.id)) localIds.push(r.id);
      const fits = !lang || r.languages.length === 0 || r.languages.some((l) => l === lang || l === "generic" || l === "regex");
      if (fits && !rules.some((x) => x.id === r.id)) rules.push(r);
    }
  }
  return { rules, registryPacks, localIds };
}

/**
 * I/O (prompt 285, deneme 305): Faz 13'ün dosyaya daraltılabilen semgrep taramalarını (`scoped_cmd_template`; tek kaynak Faz 13
 * tanımı) verilen dosyalarda `--json` ile koşar. Kapı olayı yazmaz (Faz 13'ün `-fail` olayı hükmü açar); çağıran kendi olayını yazar.
 * Araç yok, beklenmeyen çıkış ya da okunamayan çıktı → o tarama `skipped` listesine nedeniyle girer (sessiz "temiz" yok); hiçbiri
 * koşamadıysa sonuç `skipped`.
 */
export async function scanFilesForSecurity(
  cwd: string,
  files: readonly string[],
  exec: (cmd: string, cwd: string) => Promise<{ code: number; stdout: string; stderr: string }> = defaultScanExec,
  // Prompt 289 (deneme 312): MyCL'in yazdığı yeni testler Faz 10'un engelleyici kalite kuralından da (`code-quality`) geçsin diye
  // çağıran fazları seçer; varsayılan bugünkü gibi yalnız Faz 13.
  phases: readonly PhaseId[] = [13],
): Promise<FileSecurityScan> {
  const scans = fileScopedSemgrepScans(phases);
  if (scans.length === 0 || files.length === 0) return { kind: "skipped", skipped: [`Faz ${phases.join(", ")}'te dosyaya daraltılabilen tarama yok`] };
  // Faz 13 ile aynı dışlama dosyası (semgrep'in varsayılanı `tests/` klasörünü atlar; MyCL'inki atlamaz).
  await ensureSemgrepIgnore(cwd).catch(() => "present" as const);
  const results = await Promise.all(
    scans.map(async (e) => ({ name: e.name, r: await exec(`${expandFilesPlaceholder(e.scoped_cmd_template!, [...files])} --json`, cwd) })),
  );
  const findings: SecurityFinding[] = [];
  const skipped: string[] = [];
  for (const { name, r } of results) {
    const parsed = r.code === 0 || r.code === 1 ? parseSemgrepJson(r.stdout) : null;
    if (!parsed || (r.code === 1 && parsed.length === 0)) {
      skipped.push(`${name}: ${isMissingCommand(r) ? "araç yok" : `çıkış ${r.code}${parsed ? ", bulgu okunamadı" : ""}`}`);
      continue;
    }
    for (const f of parsed) if (!findings.some((x) => x.path === f.path && x.rule === f.rule && x.line === f.line)) findings.push(f);
  }
  if (findings.length > 0) return { kind: "findings", findings, skipped };
  return skipped.length === scans.length ? { kind: "skipped", skipped } : { kind: "clean", skipped };
}
