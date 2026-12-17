// verify-feature — Niyete bağlı gerçek E2E testi üret + çalıştır + dürüst rapor.
//
// v15.8 (2026-05-30): Kullanıcı "X özelliğini test et" dediğinde MyCL artık
// genel bir duman testi çalıştırıp "geçti" demek yerine, O ÖZELLİK için
// hedefli bir Playwright testi yazar (ana ajan), çalıştırır ve dürüstçe
// raporlar.
//
// Mimari kural: orkestratör (TR) bu handler'ı çağırır; özellik ifadesi
// translator ile EN'e çevrilir; ana/codegen ajan SADECE İngilizce çalışır.
//
// Dürüstlük ilkesi: yanlış yeşil ÜRETME. Ajan özelliği bulamazsa test
// dosyası yazmaz → handler bunu tespit edip "bulamadım" der. Trivial
// sayfa-yükleme testi prompt'ta yasak.

import { exec } from "node:child_process";
import { createHash } from "node:crypto";
import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { appendAudit, readAuditLog } from "./audit.js";
import { createCodegenBackend } from "./codegen/backend.js";
import type { CodegenOutcome } from "./base/codegen-controller.js";
import type { ToolDef } from "./claude-api.js";
import type { MyclConfig } from "./config.js";
import { selectModelForTask } from "./model-catalog.js";
import { tryDevServerChain } from "./dev-server-launcher.js";
import { isProcessAliveSync, managedAppUrl, noteManagedApp } from "./process-utils.js";
import { clearHistory } from "./history.js";
import { save as saveState } from "./state.js";
import {
  detectStack,
  expectedPortsFor,
  readNodeScripts,
} from "./intent-router/handlers/command.js";
import { devServerCandidates } from "./dev-server-command.js";
import { emitChatMessage } from "./ipc.js";
import { log } from "./logger.js";
import { buildCodebaseSnapshot } from "./phase-1-codebase-probe.js";
import {
  assessPhase16Verification,
  ensureAuthTemplate,
  ensurePlaywrightInstalled,
  ensurePlaywrightScaffold,
  e2eSpecPath,
  E2E_UNIQUE_DATA_RULES,
  E2E_VIEWPORT,
  e2eViewportRule,
  MYCL_E2E_LAYOUT,
  MYCL_GENERATED_E2E_MARK,
  PLAIN_TEXT_MATCH_RULE,
  resolveE2eLayout,
  type E2eLayout,
} from "./playwright-setup.js";
import { loadProfile } from "./profile-loader.js";
import { TOOLS_CODEGEN, type ToolContext } from "./tool-handlers.js";
import { managedAppInstruction } from "./tool-policy.js";
import { translate } from "./translator.js";
import type { PhaseId, State } from "./types.js";
import { requestIdentityOf } from "./resume-decision.js";
import { stripAnsi } from "./strip-ansi.js";
import { testTokenLines } from "./gate-autofix.js";
import { parseAcRecords, type AcRecord } from "./behavior-consent.js";
import { readApprovedSpec } from "./phase-artifacts.js";
import { bracketEnd, testBlocks } from "./planned-deletion.js";
import { NEW_TEST_SCAN_PHASES, scanFilesForSecurity, scanRulesForFile, type ScanRule } from "./base/mechanical-runner.js";
import { requestChangedFiles } from "./fix/scope.js";

const execAsync = promisify(exec);
// Prompt 131: yeni test iki kez koşar (--repeat-each=2); test başına 30 sn sınırla iki koşu + tarayıcı açılışı 90 sn'yi aşabilir.
const TEST_RUN_TIMEOUT_MS = 150_000;

/**
 * SAF (prompt 131, deneme 104): yeni yazılan testin koşu komutu. `--repeat-each=2` aynı veritabanında iki kez koşturur:
 * sabit yazılmış "tekil" değer (tarih, saat, yuva, e-posta…) ikinci koşuda ilkinin kaydına çarpar ve HEMEN düşer; var olan
 * onarma döngüsü çıktıyla düzeltir — bir sonraki yinelemenin Faz 16'sını beklemez. Dar rastgele aralık (`% 50`) yalnız
 * rastlantıyla çakışır; onu ölçüm değil kural metni (E2E_UNIQUE_DATA_RULES, geniş aralık) önler. İnceleme bulgusu (Playwright
 * 1.60): her tekrar ayrı bir işçi grubudur; iskelette `workers` ve `fullyParallel` yok → birden çok işçi varsa iki tekrar
 * PARALEL koşar (paralel çakışma da görünür), tek işçide art arda.
 */
export function generatedTestCommand(specRelPath: string): string {
  return `npx --no-install playwright test ${specRelPath} --repeat-each=2 --reporter=line`;
}
const DEV_SERVER_TIMEOUT_MS = 20_000;
/** Codegen + run için ayrılan phase history slotu (16 = E2E). */
const VERIFY_PHASE_ID = 16 as const;

export interface VerifyFeatureResult {
  /** index.ts state'e merge edip persist eder (dev server başlatıldıysa pid). */
  statePatch?: Partial<State>;
  /**
   * v15.8 (2026-05-30): Gerçek test başarısızlığında dead-end yerine çözüm
   * devri. index.ts bunu görürse debug_triage'ı (Faz 0 D1) bugReport ile
   * başlatır — kök neden araştırması + fix. Kullanıcı kuralı: "çözümsüz
   * bırakmamalı."
   */
  followUp?: { kind: "debug_triage"; bugReport: string };
}

/**
 * Gerçek test başarısızlığını Faz 0 D1'in doğru araştıracağı bir bug raporuna
 * çevirir. Test mock kullanmadığı için fail = gerçek sinyal; D1 "özellik mi
 * bozuk, test mi hatalı" ayrımını yapsın diye yönergeli.
 */
export function buildFailureBugReport(
  featureTr: string,
  specRel: string,
  errorSnippet: string,
  /** Prompt 206: doğrulama ajanının kök neden teşhisi (uygulama hatası); yoksa bölüm yazılmaz. */
  appBugDiagnosis?: string,
): string {
  return [
    `"${featureTr}" özelliği için otomatik üretilen E2E testi (${specRel}) BAŞARISIZ oldu.`,
    `Bu test MOCK KULLANMIYOR — gerçek uygulamayı/backend'i test ediyor, yani bu gerçek bir hata sinyali.`,
    ``,
    `Hata çıktısı:`,
    errorSnippet || "(çıktı yok)",
    ``,
    ...(appBugDiagnosis ? [`Doğrulama ajanının teşhisi (uygulama hatası, test doğru):`, appBugDiagnosis, ``] : []),
    `CERRAHİ ol: Hatada adı geçen yolu/komponenti (örn. başarısız HTTP isteğinin route handler'ı veya ilgili component) DOĞRUDAN oku ve kök nedeni adlandır. Neden UYGULAMA KODUNDADIR — OS/process forensiği (lsof, ps, dosya handle) YAPMA. Özellik mi bozuk, test mi hatalı ayır; uygun düzeltmeyi öner. Birkaç dosya okuyunca yeterli bilgin olur — uzun keşfe dalma.`,
  ].join("\n");
}

/** "Anket Oluşturma Sayfası" → "anket-olusturma-sayfasi" güvenli dosya adı. */
export function slugifyFeature(text: string): string {
  const map: Record<string, string> = {
    ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u",
    Ç: "c", Ğ: "g", İ: "i", Ö: "o", Ş: "s", Ü: "u",
  };
  const ascii = text.replace(/[çğıöşüÇĞİÖŞÜ]/g, (m) => map[m] ?? m);
  const slug = ascii
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
  return slug || "ozellik";
}

/**
 * Prompt 230 (deneme 249): `verifyIntentAgainstApp`'in test adı — tek yer. Önek, istek damgası (verildiyse) ve niyet tek
 * `slugifyFeature` çağrısından geçer; damga önekten hemen sonra gelir, 50 karakterlik kesmede kaybolmaz. Gerçek uygulama
 * doğrulaması istek damgasını (`iteration_started_at`; eski test korumasının istek tabanı da ona bağlı) verir: iki isteğin özeti
 * aynı sözlerle başlasa da ad farklı, aynı istekte (yeniden deneme, düzeltme turu, kesintiden sonra sürdürme) hep aynı. Damga
 * verilmezse ad bugünkü gibi (Full Test). Prompt 232: kuyruğa dönüp yeniden başlayan işte damga ilk denemeninkidir
 * (`requestIdentityOf`); önceden her deneme yeni damga aldığı için düşen denemenin testi yerinde kalıyordu.
 */
export function verifySpecSlug(prefix: string, intentEn: string, requestTs?: number): string {
  // Prompt 283 (deneme 302): ad kullanıcının isteğindeki sözcükleri TAŞIMAZ; istekteki bir sözcük dosya adına geçip o isteğin
  // dosya adına bakan onaylı ölçütünü kırmaz (302: "kilavuz" adlı doğrulama dosyası AC5'i kırdı). İstek damgası verilirse ad
  // yalnız önek ve damgadır: niyet metni her kapı koşusunda yeniden çevrilir, metne bağlı ad aynı istekte değişebilirdi
  // (prompt 232: bir istek, bir dosya). Damga yoksa (Tam Test) niyet yalnız rakamlı özetle girer: aynı niyet aynı ad.
  if (requestTs !== undefined) return slugifyFeature(`${prefix} ${requestTs}`);
  return slugifyFeature(`${prefix} ${createHash("sha256").update(intentEn).digest().readUInt32BE(0)}`);
}

/** Prompt 283: 283 öncesi ad (niyetin sözcükleriyle). Yalnız o adla yazılmış dosya diskteyse o ad sürer (yeni kopya açılmaz). */
export function legacyVerifySpecSlug(prefix: string, intentEn: string, requestTs?: number): string {
  return slugifyFeature(requestTs === undefined ? `${prefix} ${intentEn}` : `${prefix} ${requestTs} ${intentEn}`);
}

/**
 * Prompt 283: doğrulama testinin adı. 283 öncesi adla yazılmış dosya diskte duruyorsa o ad kullanılır: dosya silinmez
 * (önceki isteğin testi eski test korumasında kayıp sayılırdı), yanına aynı işi yapan ikinci dosya da açılmaz.
 */
export async function resolveVerifySpecSlug(root: string, layout: E2eLayout, prefix: string, intentEn: string, requestTs?: number): Promise<string> {
  const legacy = legacyVerifySpecSlug(prefix, intentEn, requestTs);
  const kept = await access(join(root, e2eSpecPath(layout, legacy))).then(() => true, () => false);
  return kept ? legacy : verifySpecSlug(prefix, intentEn, requestTs);
}

/**
 * Üretilen testte ağ-mock'lama (sahte cevap) var mı? Yanlış-yeşil önleme.
 * route.fulfill/abort = sahte response; page.route/context.route = intercept;
 * MSW/vi.mock/jest.mock = modül/sunucu mock. Herhangi biri → gerçek doğrulama
 * DEĞİL.
 */
export function containsMocking(content: string): boolean {
  return /page\.route\s*\(|context\.route\s*\(|\.fulfill\s*\(|\.abort\s*\(|routeFromHAR|setupServer|mockResponse|\bvi\.mock\b|\bjest\.mock\b/.test(
    content,
  );
}

/**
 * SAF (MAHKEME BULGU 2 — false-green guard): üretilen E2E gerçekten bir şey doğruluyor mu? Playwright'ta
 * exit-code 0, `test.skip`/`test.fixme` gövdesi ya da hiç `expect()` olmayan boş test için de 0'dır → "pass"
 * SAHTE olur. Mekanik asgari çıta: en az bir `expect(` VAR + `test.skip`/`test.fixme`/`describe.skip` YOK.
 * (LLM prompt'u zaten güçlü assertion istiyor; bu onun mekanik yedeği — correct-by-construction.)
 */
export function hasSubstantiveTest(content: string): boolean {
  if (/\b(?:test|describe|it)\.(?:skip|fixme)\s*\(/.test(content)) return false; // atlanmış test = doğrulama değil
  // expect( VEYA expect.soft( / expect.poll( (Playwright soft-assertion & polling) — hepsi gerçek assertion.
  if (!/\bexpect(?:\.\w+)?\s*\(/.test(content)) return false; // hiç assertion yok = vacuous
  return true;
}

/**
 * SAF (prompt 177): testin beklenti profili — `expect(` çağrı sayısı (`expect.soft(` / `expect.poll(` dahil) ve eşleştirici
 * adlarının (`toHaveText`, `toBeVisible` …) çoklu kümesi. Yorum ve dize içindeki metin sayılmaz (`testTokenLines`). Ölçü,
 * MyCL'in kendi ürettiği Playwright testleri içindir.
 */
export function expectationProfile(content: string, rel = "test.ts"): { expects: number; matchers: Map<string, number> } {
  const toks = testTokenLines(content, rel).flat();
  let expects = 0;
  const matchers = new Map<string, number>();
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!;
    if (t === "expect" && toks[i - 1] !== ".") {
      if (toks[i + 1] === "(" || (toks[i + 1] === "." && /^(?:soft|poll)$/.test(toks[i + 2] ?? "") && toks[i + 3] === "(")) expects++;
    } else if (toks[i - 1] === "." && /^to[A-Z]\w*$/.test(t) && toks[i + 1] === "(") {
      matchers.set(t, (matchers.get(t) ?? 0) + 1);
    }
  }
  return { expects, matchers };
}

/**
 * SAF (prompt 177): doğrulama testinin onarım turu beklenti kaybettirdi mi — `expect(` sayısı azaldıysa ya da bir eşleştirici
 * onarımdan sonra daha az geçiyorsa (ör. `toHaveText` kayboldu). Seçici, gezinme ya da test verisi değişikliği (aynı sayıda ve
 * türde beklenti) kayıp değildir. Boş dizi → kayıp yok.
 */
export function repairExpectationLoss(before: string, after: string, rel = "test.ts"): string[] {
  const b = expectationProfile(before, rel);
  const a = expectationProfile(after, rel);
  const out: string[] = [];
  if (a.expects < b.expects) out.push(`expect sayısı ${b.expects}→${a.expects}`);
  for (const [m, n] of b.matchers) {
    const left = a.matchers.get(m) ?? 0;
    if (left < n) out.push(`${m} ${n}→${left}`);
  }
  return out;
}

/** Olay adı: onarım turu beklenti kaybettirdi (prompt 177). */
export const VERIFY_REPAIR_WEAKENED_EVENT = "verify-repair-weakened";

// ───────── Prompt 179: doğrulama testinin onarım turları ─────────
// Deneme 151 ve 152: tek onarım turu ilk hatayı (kapalı düğme) düzeltti, onarımdan sonraki koşu başka bir test yazım hatasıyla
// (strict mode violation) düştü ve bütün iş Faz 1'den yeniden koştu. Onarım en çok bu kadar tur, her tur EN SON koşunun
// çıktısıyla; ilk yeşilde durur. İki çağrı yeri (`verifyFeatureHandler`, `verifyIntentAgainstApp`) aynı döngüyü kullanır.

/** En çok onarım turu (her tur: onarım ajanı + testin yeniden koşusu). */
export const VERIFY_REPAIR_MAX_ROUNDS = 3;
/** Olay adı: en az bir onarım turu koştuysa doğrulama başına bir kez (`rounds=<n> result=<…> spec=<yol>`; hükme anlam yüklenmez). */
export const VERIFY_REPAIR_ROUNDS_EVENT = "verify-repair-rounds";

export interface VerifyTestRun {
  ok: boolean;
  output: string;
}

/** SAF: ikinci ve sonraki turun ek notu (İngilizce); ilk tur "" → ilk onarım iletisi bugünküyle aynı. */
export function repairRoundNote(round: number, max = VERIFY_REPAIR_MAX_ROUNDS): string {
  if (round <= 1) return "";
  return (
    `\n\nREPAIR ROUND ${round} of ${max}: your previous fix did not make the test pass. The failure below is from the LATEST ` +
    "run, after your previous fix — do NOT repeat the same fix; find what is still wrong."
  );
}

/**
 * Onarım döngüsü: koşu kırmızıyken ve tur sınırın altındayken onarım (`repair`, en son koşunun çıktısıyla) ve yeniden koşu
 * (`rerun`); ilk yeşilde durur. İptal (`aborted`) yeni tur başlatmaz; başlamış tur yeniden koşuyla biter (bugünkü kural). `runs`:
 * kanıt dosyasının koşuları (`first run`, `run after repair N`; onarım yoksa tek `run`).
 */
export async function runRepairRounds(p: {
  first: VerifyTestRun;
  repair: (latestOutput: string, round: number) => Promise<void>;
  rerun: () => Promise<VerifyTestRun>;
  aborted?: () => boolean;
  onRound?: (round: number) => void;
  max?: number;
  /** Prompt 206: senaryo dosyası (mutlak). Verilirse her onarımdan sonra teşhis dosyasına ve senaryonun değişip değişmediğine bakılır. */
  specAbs?: string;
}): Promise<RepairRoundsOutcome> {
  const max = p.max ?? VERIFY_REPAIR_MAX_ROUNDS;
  // Prompt 207: yarıda kesilmiş bir koşudan kalan teşhis dosyası bu koşunun teşhisi sanılmasın ve projede kalmasın — iş başında,
  // tur koşsa da koşmasa da silinir (metni kullanılmaz).
  if (p.specAbs !== undefined) await takeAppBugDiagnosis(p.specAbs);
  let run = p.first;
  const runs = [{ label: "first run", output: run.output }];
  let rounds = 0;
  while (!run.ok && rounds < max && !(p.aborted?.() ?? false)) {
    rounds++;
    p.onRound?.(rounds);
    // Prompt 190 (deneme 163): turu başlatan başarısız koşunun neden düştüğü kayıtta yoktu (yalnız `verify-repair-rounds`
    // olayı). Çıktısının son 300 karakteri iz kaydına (yalnız gözlem; onarım iletisi ve döngü aynı; denetim kaydına yazılmaz).
    log.info("verify-feature", "onarım turunu başlatan koşu", { round: rounds, output_tail: run.output.slice(-300) });
    const specBefore = p.specAbs !== undefined ? await safeRead(p.specAbs) : null;
    await p.repair(run.output, rounds);
    if (p.specAbs !== undefined) {
      // Prompt 206 (deneme 193, 194): ajan "test doğru, uygulama bozuk" deyip teşhisi yazdıysa yeniden koşu ve yeni tur yok;
      // sonuç son kırmızı koşu (fail). Teşhis okunur, dosya silinir.
      const diagnosis = await takeAppBugDiagnosis(p.specAbs);
      if (diagnosis !== null) return { run, rounds, runs, stop: "app-bug", diagnosis };
      if ((await safeRead(p.specAbs)) === specBefore) {
        // Ajan testi değiştirmedi, teşhis de yazmadı: kararsız ilk koşu kendiliğinden geçebilir → bir kez yeniden koş, yeni tur yok.
        run = await p.rerun();
        runs.push({ label: `run after repair ${rounds}`, output: run.output });
        return { run, rounds, runs, stop: "unchanged" };
      }
    }
    run = await p.rerun();
    runs.push({ label: `run after repair ${rounds}`, output: run.output });
  }
  return { run, rounds, runs: rounds === 0 ? [{ label: "run", output: run.output }] : runs };
}

/** Prompt 206: onarım döngüsünün sonucu; `stop` yalnız erken duruşta (teşhis yazıldı ya da senaryo değişmedi). */
export interface RepairRoundsOutcome {
  run: VerifyTestRun;
  rounds: number;
  runs: Array<{ label: string; output: string }>;
  stop?: RepairStop;
  /** `stop === "app-bug"` iken doğrulama ajanının kök neden teşhisi. */
  diagnosis?: string;
}
export type RepairStop = "app-bug" | "unchanged";

/** Prompt 206: doğrulama ajanının kök neden teşhisini yazdığı geçici dosya — senaryo dosyasının yanında. */
export function appBugPath(spec: string): string {
  return `${spec}.app-bug.md`;
}

/** Teşhis metninin üst sınırı (dosya okunduktan sonra). */
export const APP_BUG_DIAGNOSIS_MAX = 4_000;

/**
 * Prompt 206: teşhis dosyası varsa metnini al ve dosyayı sil (projede kalmaz; silinemezse görünür uyarı). Yoksa null. Boş dosya
 * da teşhis sayılır (ajan "uygulama hatası" dedi) ama metnin boş olduğu söylenir.
 */
export async function takeAppBugDiagnosis(specAbs: string): Promise<string | null> {
  const path = appBugPath(specAbs);
  let text: string;
  try {
    text = await readFile(path, "utf-8");
  } catch {
    return null;
  }
  try {
    await rm(path, { force: true });
  } catch (e) {
    log.warn("verify-feature", "teşhis dosyası silinemedi", e);
    emitChatMessage("system", `⚠️ Doğrulama ajanının teşhis dosyası silinemedi, projede kaldı: ${path} (${String(e).slice(0, 160)})`);
  }
  const t = text.trim().slice(0, APP_BUG_DIAGNOSIS_MAX);
  return t.length > 0 ? t : "(teşhis dosyası boş)";
}

/** SAF (prompt 206): iki onarım iletisinin ortak "uygulama hatası" çıkışı (İngilizce). */
export function appBugInstruction(specRel: string): string {
  return (
    ` If the BEHAVIOR itself is wrong and the test is correct, do NOT change the test file: write the root cause (file, line, ` +
    `mechanism; a few sentences) to ${appBugPath(specRel)} and stop. Do not edit application code.`
  );
}

export type RepairRoundsResult = "pass" | "fail" | "weakened" | "aborted" | "guard_tripped";

// ───────── Prompt 207: akış sonundaki kapı düşünce bir kez Faz 16'ya dönüş ─────────
// Deneme 193 ve 194: Faz 9'un bir düzeltmesi çalışan uygulamayı bozdu, bunu yalnız akış sonundaki kapı yakaladı ve tek yol işi
// kuyruğa döndürmekti (ilk akış KISMİ, ikinci deneme Faz 1'den). Kapının yazdığı senaryo projede kalır ve Faz 16 onu koşar; Faz 16'nın
// var olan onarım döngüsü hatayı akış içinde düzeltir. Kararlar saf (birim testli); yan etkiler `index.ts`'te.

/** Olay adı: kapı düştü, iş kuyruğa dönmeden Faz 16'ya dönüldü (adı `-fail`/`-pass`/`-skipped` ile bitmez; hükme anlam yüklemez). */
export const REALAPP_PHASE16_RETURN_EVENT = "realapp-phase16-return";

/** SAF: dönüş işareti bu yinelemeye mi ait (`iteration_started_at` ve yineleme sayısı birlikte; başka yinelemenin işareti sayılmaz). */
export function realAppReturnedThisIteration(
  s: Pick<State, "realapp_phase16_return" | "iteration_started_at" | "iteration_count">,
): boolean {
  const r = s.realapp_phase16_return;
  return r !== undefined && r.ts === (s.iteration_started_at ?? 0) && r.iter === (s.iteration_count ?? 1);
}

/**
 * SAF: Faz 16 bu yinelemede gerçekten koştu mu (kapsamında mı) — son `phase-16-complete` bir atlamanın (`phase-16-skipped…`)
 * damgası değilse. Hiç tamamlanmadıysa ya da son tamamlanma atlamaysa false (dönüş yapılmaz, bugünkü yol).
 */
export function phase16RanThisIteration(iterEvents: ReadonlyArray<{ event: string; detail?: string }>): boolean {
  let ran = false;
  let skippedPending = false;
  for (const e of iterEvents) {
    if (e.event.startsWith("phase-16-skipped")) skippedPending = true;
    else if (e.event === "phase-16-complete") {
      ran = !skippedPending && !String(e.detail ?? "").includes("skipped");
      skippedPending = false;
    }
  }
  return ran;
}

/** SAF: kapı `fail` döndüğünde Faz 16'ya dönülür mü; dönülmezse nedeni (iz kaydı için). */
export function realAppPhase16ReturnDecision(p: {
  /** Çağrı ana döngüden mi (açılıştaki "akışı bitmiş iş" yolu dönemez). */
  fromMainLoop: boolean;
  phase16InScope: boolean;
  alreadyReturned: boolean;
  userStopped: boolean;
}): { ret: true } | { ret: false; why: string } {
  if (!p.fromMainLoop) return { ret: false, why: "çağrı ana döngüden değil" };
  if (p.userStopped) return { ret: false, why: "kullanıcı durdurdu" };
  if (p.alreadyReturned) return { ret: false, why: "bu yinelemede Faz 16'ya bir kez dönüldü" };
  if (!p.phase16InScope) return { ret: false, why: "Faz 16 bu yinelemede koşmadı" };
  return { ret: true };
}

/**
 * SAF: sentezlenmiş kapının "uygulanamadı" (`cannot_run` + `not_found`) sonucu nötr mü. Faz 16'ya dönülmüş yinelemede değil: aynı
 * senaryo ilk koşuda yazılıp düşmüştü, şimdi yazılamaması kanıt yokluğudur (öteki `cannot_run` nedenleriyle aynı yol).
 */
export function realAppNotFoundIsNeutral(synthesized: boolean, returnedThisIteration: boolean): boolean {
  return synthesized && !returnedThisIteration;
}

/** SAF: `verify-repair-rounds` ayrıntısı; erken duruşta nedeni (`stop=app-bug` / `stop=unchanged`). */
export function repairRoundsDetail(rounds: number, result: RepairRoundsResult, specRel: string, stop?: RepairStop): string {
  return `rounds=${rounds} result=${result}${stop ? ` stop=${stop}` : ""} spec=${specRel}`.slice(0, 300);
}

/** Onarım turu koştuysa (`rounds` ≥ 1) `verify-repair-rounds` olayı; koşmadıysa olay yok. */
async function recordRepairRounds(root: string, rounds: number, result: RepairRoundsResult, specRel: string, stop?: RepairStop): Promise<void> {
  if (rounds < 1) return;
  await appendAudit(root, {
    ts: Date.now(),
    phase: VERIFY_PHASE_ID,
    event: VERIFY_REPAIR_ROUNDS_EVENT,
    caller: "mycl-orchestrator",
    detail: repairRoundsDetail(rounds, result, specRel, stop),
  }).catch((e) => log.warn("verify-feature", "onarım turu kaydı yazılamadı", e));
}

/** Üretilen spec'ten `test('...')` / `test("...")` başlıklarını çıkar. */
export function extractTestTitles(content: string): string[] {
  const titles: string[] = [];
  const re = /\btest(?:\.\w+)?\s*\(\s*(['"`])([^'"`]+)\1/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    if (m[2]) titles.push(m[2].trim());
    if (titles.length >= 10) break;
  }
  return titles;
}

/** Dosyayı oku; okunamazsa boş string (guard'lar boş içerikte false döner). */
async function safeRead(path: string): Promise<string> {
  try {
    return await readFile(path, "utf-8");
  } catch {
    return "";
  }
}

/**
 * Prompt 81 (koşu 67): iki doğrulama yönergesinin seçici kuralı. Koşu 67'de test `getByLabel('Student', { exact: true })`
 * ile "strict mode violation … resolved to 2 elements" düştü (aynı etiket sayfada iki kez); onarma da kaynağı derlenmiş
 * pakette aradı. Playwright seçicileri sıkıdır; seçici özelliğin bölgesine kapsanır, kaynak yalnız kaynak klasörlerinde aranır.
 */
export const SELECTOR_RULES = [
  "- **Playwright locators are STRICT:** a locator that matches more than one element FAILS (\"strict mode violation\"). Scope every locator to the feature's region — e.g. `page.getByRole(\"form\", { name: … }).getByLabel(…)`, `page.locator(\"form\").filter({ hasText: … })`, or inside a row/card `row.getByRole(…)`. Prefer role + accessible name. If the same label/text appears more than once on the page, you MUST scope it.",
  "- Search the project's SOURCE folders for pages and components. Do NOT read build output (`dist/`, `build/`) — it is minified and not what you edit.",
  // Prompt 87 (koşu 70): ajan `?lang=en` ile dili sabitledi, sayfa `t("reservations.startLabel")` kullanıyordu; çeviri
  // dosyasını okumadan "Start time" tahmin etti (gerçeği "Start"), test 30 sn bekleyip düştü.
  "- UI text that comes from translation keys (e.g. `t(\"reservations.startLabel\")`, `$t(…)`, `{% trans %}`) is NOT the key name: open the app's translation catalog and use the exact string of the language your test runs in. If you force a language (query parameter, cookie, header), take EVERY label, button and heading from that language's catalog. Never guess visible text from a key name.",
  // Prompt 186 (deneme 158): ilk taslak iptal edilen randevuyu satırda "İptal edildi" diye aradı (uygulama onu etkin listeden
  // çıkarıyordu) ve sayfanın dilini isteğin dili sandı (test tarayıcısının dili ayrıdır).
  "- The CLAIM you verify comes from the request; HOW the app presents that outcome comes from the code. Before you assert what the page shows after an action (a status label, a message, a changed or removed row, a count), read the component that renders that state and assert the presentation the code really uses: a cancelled or completed item may get a label, move to another view, or leave an active-only list. Never invent a label or a place. If the code contradicts what the request asks for, keep the request's claim: the test must fail and report it.",
  "- The test browser's language is not the request's language: unless the project's Playwright config sets \"locale\", the browser runs with Playwright's default (normally en-US). If the app picks its language from the browser or a stored preference, find out in the source which language your test will get, then force a language the way the app itself supports, or use the labels of the language the browser will get.",
].join("\n");

/**
 * SAF (prompt 81): onarma denemesinin girdisi — önce ilk hata satırları (`extractFailSnippet`: düşen seçici ya da beklenti;
 * Playwright bunları çıktının BAŞINDA verir, koşu 67'de son 1500 karakter adı vermiyordu), ardından bugünkü çıktı kuyruğu.
 */
export function buildRepairContext(output: string): string {
  return (
    "FIRST FAILURE — fix the selector or expectation named here FIRST; on a strict mode violation, scope THAT selector:\n" +
    `<<<\n${extractFailSnippet(output)}\n>>>\n` +
    `OUTPUT TAIL:\n<<<\n${output.slice(-1500)}\n>>>` +
    // Prompt 186 (deneme 158): uygulama iptal edileni etkin listeden çıkarıyordu, üçüncü onarım `toContainText`'i
    // `toHaveCount(0)` yaptı. Önce durumun gösterildiği yer aranır; beklentinin türü yalnız başka gösterim yoksa değişir.
    "\nIf the page does not show what an assertion expects, do not swap the assertion for a different kind of check right away: first find in the source WHERE the app presents that state (another filter, tab, list or detail view) and move the assertion there, keeping the same kind of check. Change the kind of check only when the app presents that outcome in no other way." +
    // Prompt 128: onarma da sabit tarih/yuva bırakmasın (deneme 102'de düzeltme aynı sabit yuvayı kopyaladı).
    `\nWhen you fix the test, keep these data rules:\n${E2E_UNIQUE_DATA_RULES}`
  );
}

export function buildSystemPrompt(
  featureEn: string,
  slug: string,
  snapshot: string,
  authConfigured: boolean,
  layout: E2eLayout = MYCL_E2E_LAYOUT,
): string {
  const specRel = e2eSpecPath(layout, slug);
  const smokeRel = e2eSpecPath(layout, "smoke");
  return `You are MyCL Studio's feature-verification agent. Write ONE Playwright E2E test that GENUINELY exercises a specific feature in the running app, then stop.

FEATURE TO TEST (English): ${featureEn}

HARD RULES:
- Write the test to EXACTLY this path: ${specRel}
- The file's FIRST line must be exactly: ${MYCL_GENERATED_E2E_MARK}
- Use Read / Grep / Glob to LOCATE the real page, route, and component for this feature in this project. Do NOT guess selectors blindly — ground every selector in what you actually find in the code.
${SELECTOR_RULES}
${E2E_UNIQUE_DATA_RULES}
- **NO MOCKING — ABSOLUTELY FORBIDDEN.** Do NOT intercept, stub, fake, or mock the application's own API. That means: NO \`page.route(...)\`, NO \`route.fulfill(...)\`, NO \`route.abort(...)\`, NO \`routeFromHAR\`, NO MSW / \`setupServer\` / \`mockResponse\`, NO \`vi.mock\` / \`jest.mock\`. The test MUST hit the REAL running backend. A test that fakes a 201 success and asserts the resulting toast is a LIE — it proves nothing about whether the feature works.
- **SUCCESS = PERSISTED END STATE, observed independently.** The test MUST do: (1) navigate to the feature's page, (2) perform the REAL user action (fill the form, click submit/create) — with UNIQUE values per the UNIQUE DATA PER RUN rule above (the text AND every date/time/slot or other unique field), (3) then NAVIGATE to where the created item should appear (e.g. the list page) and ASSERT that the new item is actually there (e.g. the unique text appears in a list card/row). A success message / toast ALONE is NOT acceptable — the frontend can show it even when nothing was really saved.
- A trivial page-load or title-only test is FORBIDDEN.
- baseURL is set in playwright.config.ts — use relative navigation (page.goto('/...')).
- ${e2eViewportRule()}
${
  authConfigured
    ? `- This app requires login. Read .mycl/auth.json and replicate the login flow from ${smokeRel} (go to loginPath, fill username/password from auth.json, submit, wait for redirect) BEFORE testing the feature.`
    : `- No login credentials are configured (.mycl/auth.json has placeholders or is missing). If the feature is behind login, note that the test may stop at the login wall — still write the most meaningful test you can for the public part.`
}

IF YOU CANNOT FIND OR CANNOT REALLY TEST THE FEATURE:
- If you genuinely cannot locate this feature in the codebase (no matching page/route/component), OR you cannot verify it against the REAL backend without mocking, DO NOT fabricate a test and DO NOT write the file. Instead, end your turn with a short plain-text explanation. The absence of the file is the signal that the feature could not be verified. NEVER mock to make a green test — an honest "couldn't verify" is far better than a fake pass.

RATIONALIZATIONS → REBUTTALS (do NOT fall for these):
- "I'll mock the API so the test is reliable." → A mocked API tests your mock, not the feature. FORBIDDEN. Hit the real backend or write no file.
- "A success toast appeared, so it worked." → The frontend can show a toast even when nothing was saved. Navigate to the list and assert the unique value is actually there.
- "I can't find the exact selector, I'll guess one." → Guessed selectors create flaky fake-greens. Ground every selector in code you read; if you can't, explain instead of guessing.
- "A page-load/title check is good enough to pass." → It proves nothing about the feature. FORBIDDEN.

RED FLAGS — stop and reconsider if you are about to:
- type \`page.route\`, \`route.fulfill\`, \`vi.mock\`, \`jest.mock\`, or set up MSW;
- assert only on a toast/success message and not on persisted state;
- write the file despite not having located the real page/route/component.

VERIFICATION — "seems right" is never enough:
- The action uses UNIQUE values (text AND every date/time/slot or other unique field, drawn from a WIDE random range) so the assertion cannot pass on stale data and a re-run cannot collide with it.
- Success is proven by re-navigating and finding that unique value persisted, observed independently of the submit response.
- Every selector traces to code you actually read in this project.

APP STRUCTURE (auto-generated snapshot):
${snapshot}

Work: explore with Read/Grep, then Write ${specRel} (or explain why you can't). Use Bash only to inspect (e.g. ls); do NOT run the test yourself — MyCL runs it after you finish.`;
}

interface TestRunResult {
  ok: boolean;
  output: string;
}

async function runGeneratedTest(
  projectRoot: string,
  specRelPath: string,
): Promise<TestRunResult> {
  try {
    const { stdout, stderr } = await execAsync(
      generatedTestCommand(specRelPath),
      { cwd: projectRoot, timeout: TEST_RUN_TIMEOUT_MS, maxBuffer: 2_000_000 },
    );
    return { ok: true, output: (stdout || "") + (stderr ? `\n${stderr}` : "") };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    const output =
      (e.stdout || "") + (e.stderr ? `\n${e.stderr}` : "") + (e.message ? `\n${e.message}` : "");
    return { ok: false, output };
  }
}

/**
 * Dev server canlı değilse başlatmayı dene. Canlıysa no-op.
 * Döner: { alive, statePatch? } — yeni başlatıldıysa pid statePatch'te.
 */
async function ensureDevServerAlive(
  state: State,
): Promise<{ alive: boolean; statePatch?: Partial<State> }> {
  if (state.dev_server_pid && isProcessAliveSync(state.dev_server_pid)) {
    return { alive: true };
  }
  // Başlatmayı dene — Phase 5 ile aynı aday-komut zinciri.
  const stack = detectStack(state.project_root);
  const scripts = readNodeScripts(state.project_root);
  const cmds = await devServerCandidates(stack, scripts, state.project_root); // profil `dev` öncelikli (KATI #1)
  if (cmds.length === 0) return { alive: false };
  const candidates = cmds.map((cmd) => ({
    cmd,
    ports: expectedPortsFor(cmd, scripts, state.project_root),
  }));
  emitChatMessage(
    "system",
    "Uygulama çalışmıyor — başlatmayı deniyorum…",
  );
  const chain = await tryDevServerChain(
    state.project_root,
    candidates,
    DEV_SERVER_TIMEOUT_MS,
  );
  if (chain.ok && chain.handle) {
    noteManagedApp(chain.handle.pid, chain.handle.port, chain.handle.recentOutput);
    return {
      alive: true,
      statePatch: { dev_server_pid: chain.handle.pid },
    };
  }
  return { alive: false };
}

/**
 * Ana giriş — orkestratör `verify_feature` action'ında çağırır.
 * targetFeatureTr: kullanıcının dilindeki özellik ifadesi (Türkçe).
 */
export async function verifyFeatureHandler(
  targetFeatureTr: string,
  deps: { state: State; config: MyclConfig },
): Promise<VerifyFeatureResult> {
  const { state, config } = deps;
  emitChatMessage(
    "system",
    `🔬 "${targetFeatureTr}" özelliği için gerçek bir test yazıp çalıştıracağım…`,
  );

  // 1. TR → EN (ana ajan İngilizce çalışır)
  let featureEn: string;
  try {
    const tr = await translate(config, targetFeatureTr, "tr-to-en");
    featureEn = tr.text.trim() || targetFeatureTr;
  } catch (err) {
    log.warn("verify-feature", "translate failed; using TR text", err);
    featureEn = targetFeatureTr;
  }

  // 2. Dev server canlı mı / başlat
  const dev = await ensureDevServerAlive(state);
  if (!dev.alive) {
    emitChatMessage(
      "system",
      "❌ Uygulamayı çalıştıramadım. Önce üst menüden ▶ Çalıştır ile başlat, sonra tekrar dene.",
    );
    await appendAudit(state.project_root, {
      ts: Date.now(),
      phase: VERIFY_PHASE_ID,
      event: "verify-feature-no-server",
      caller: "mycl-orchestrator",
      detail: targetFeatureTr.slice(0, 120),
    });
    return {};
  }

  // KÖK FİX (kod-analiz 2026-06-07): dev-server YENİ başlatıldıysa PID'i HEMEN persist et. Eskiden PID
  // yalnız fonksiyonun normal dönüşünde (statePatch) yazılırdı; aradaki bir adım (playwright/snapshot/
  // codegen) throw ederse PID hiç kaydedilmez → dev-server ORPHAN kalırdı (MEMORY smoke_bash_side_effects
  // ile aynı sınıf). Diskte PID olunca gracefulShutdown / sonraki oturum onu öldürebilir.
  if (
    dev.statePatch?.dev_server_pid &&
    state.dev_server_pid !== dev.statePatch.dev_server_pid
  ) {
    await saveState({ ...state, ...dev.statePatch, updated_at: Date.now() });
  }

  // 3. Playwright + scaffold + auth (mevcut yardımcılar)
  if (state.stack?.startsWith("node-")) {
    await ensurePlaywrightInstalled(state.project_root, state.stack);
  }
  let defaultPort = 5173;
  let devCommand: string | null = null;
  try {
    const profile = state.stack ? await loadProfile(state.stack) : null;
    if (profile?.default_port) defaultPort = profile.default_port;
    devCommand = profile?.commands?.dev ?? null; // webServer bloğu için (önden-doğru)
  } catch {
    /* default kalsın */
  }
  // Yükseltme/taşıma notu (hangi dosyalar taşındı, hangi testler artık Faz 16'da koşmuyor) yalnız dosyalar
  // değiştiğinde üretilir; bu yol ilk çağıran olabilir → görünür bas (sessiz davranış değişikliği yok).
  const scaffold = await ensurePlaywrightScaffold(state.project_root, defaultPort, devCommand);
  if (scaffold.action === "scaffolded" || scaffold.action === "failed") {
    emitChatMessage("system", `${scaffold.ok ? "✅" : "❌"} ${scaffold.message}${scaffold.error ? ` (${scaffold.error.slice(0, 120)})` : ""}`);
  }
  await ensureAuthTemplate(state.project_root);
  const pre = await assessPhase16Verification(state.project_root);
  const authConfigured = pre.authStatus === "configured";
  if (pre.authStatus === "placeholder") {
    emitChatMessage(
      "system",
      "ℹ️ Not: Giriş bilgisi yer tutucu (`.mycl/auth.json`). Özellik girişin arkasındaysa test giriş duvarında durabilir; gerçek giriş için bilgileri doldur.",
    );
  }

  // 4. Kodbase bağlamı
  const snapshot = await buildCodebaseSnapshot(state.project_root);
  const slug = slugifyFeature(featureEn);
  // E2E dosyası ayar dosyasının koştuğu yere yazılır (MyCL: mycl-e2e/*.e2e.ts; imzasız ayar dosyası: onun
  // testDir'i) — Playwright testDir dışındaki dosyayı bulamaz ("No tests found").
  const layout = await resolveE2eLayout(state.project_root);
  const specRel = e2eSpecPath(layout, slug);
  const specAbs = join(state.project_root, specRel);

  const toolCtx: ToolContext = { project_root: state.project_root };
  // Prompt 211: gerçek uygulama doğrulaması kodu DENETLER → inceleme iş türü (güçlü sınıf); kodu yazan dengeli modelden ayrı.
  const modelId = selectModelForTask("review", config.selected_models.model_tiers).modelId;
  const apiKey = config.api_keys.main;

  // 5. Test üretimi (ilk deneme) — fresh history
  await clearHistory(state.project_root, VERIFY_PHASE_ID);
  const codegenOutcome = await runCodegen(
    buildSystemPrompt(featureEn, slug, snapshot, authConfigured, layout),
    `Write the Playwright E2E test for: ${featureEn}. Target file: ${specRel}.`,
    { state, config, modelId, apiKey, toolCtx },
  );

  // Codegen BAŞARISIZ (API/CLI hatası, abort) → bu "özellik yok" DEĞİL; codegen
  // çalışamadı. Sessiz-hata kuralı: yanlış "bulunamadı" teşhisi yerine GÖRÜNÜR
  // codegen-fail mesajı + ayrı audit event (API hata-yüzeyi geniş → bu yol gerçek).
  if (codegenOutcome.kind === "failed" || codegenOutcome.kind === "aborted") {
    const why =
      codegenOutcome.kind === "failed"
        ? `: ${codegenOutcome.reason.slice(0, 150)}`
        : ` (${codegenOutcome.turns} turn sonra durdu)`;
    emitChatMessage(
      "error",
      `⚠️ "${targetFeatureTr}" için test üretimi başarısız (codegen ${codegenOutcome.kind}${why}). Bu "özellik yok" demek DEĞİL — kod üretimi çalışamadı; tekrar dene.`,
    );
    await appendAudit(state.project_root, {
      ts: Date.now(),
      phase: VERIFY_PHASE_ID,
      event: "verify-feature-codegen-failed",
      caller: "mycl-orchestrator",
      detail: `${codegenOutcome.kind}: ${featureEn.slice(0, 100)}`,
    });
    return { statePatch: dev.statePatch };
  }

  // Ajan dosyayı yazmadıysa → özelliği bulamadı (dürüst). (Codegen "done" ama
  // dosya yok = ajan gerçekten ilgili kodu/rotayı bulamadı.)
  if (!(await fileExists(specAbs))) {
    emitChatMessage(
      "system",
      `ℹ️ "${targetFeatureTr}" özelliğini kodda bulamadım, anlamlı bir test yazamadım. (Sayfa/rota mevcut değil ya da farklı adlandırılmış olabilir.) Sahte bir "geçti" üretmek yerine dürüstçe söylüyorum.`,
    );
    await appendAudit(state.project_root, {
      ts: Date.now(),
      phase: VERIFY_PHASE_ID,
      event: "verify-feature-not-found",
      caller: "mycl-orchestrator",
      detail: featureEn.slice(0, 120),
    });
    return { statePatch: dev.statePatch };
  }

  // 5b. MOCK-GUARD — yanlış-yeşil önleme. Ajan backend'i mock'ladıysa test
  // gerçek doğrulama değil; bir kez düzeltici üretim, hâlâ mock'luysa reddet.
  let specContent = await safeRead(specAbs);
  if (containsMocking(specContent)) {
    emitChatMessage(
      "system",
      "⚠ Üretilen test backend'i mock'lamış (sahte cevap) — gerçek doğrulama değil. Mock'suz, kalıcı durumu doğrulayan bir test için yeniden deniyorum…",
    );
    await clearHistory(state.project_root, VERIFY_PHASE_ID);
    await runCodegen(
      buildSystemPrompt(featureEn, slug, snapshot, authConfigured, layout) +
        `\n\nYOUR PREVIOUS ATTEMPT USED MOCKING (page.route/route.fulfill/etc.) — THIS IS FORBIDDEN AND INVALID. Rewrite ${specRel} with NO mocking at all: hit the real backend, and verify the PERSISTED result by navigating to the list/where the item appears and asserting the new item (unique text) is really there.`,
      `Rewrite ${specRel} for: ${featureEn}. NO mocking — real backend + persisted-state assertion.`,
      { state, config, modelId, apiKey, toolCtx },
    );
    specContent = await safeRead(specAbs);
    if (containsMocking(specContent)) {
      emitChatMessage(
        "system",
        `❌ "${targetFeatureTr}" için gerçek (mock'suz) bir test üretemedim — ajan ısrarla backend'i mock'ladı. Sahte bir "geçti" üretmektense dürüstçe söylüyorum: bu özelliği gerçekten doğrulayamadım.`,
      );
      await appendAudit(state.project_root, {
        ts: Date.now(),
        phase: VERIFY_PHASE_ID,
        event: "verify-feature-mock-rejected",
        caller: "mycl-orchestrator",
        detail: featureEn.slice(0, 120),
      });
      return { statePatch: dev.statePatch };
    }
  }

  // 6. Çalıştır
  emitChatMessage("system", `▶ Test çalıştırılıyor: \`${specRel}\`…`);
  let run = await runGeneratedTest(state.project_root, specRel);

  // 7. Fail → en çok VERIFY_REPAIR_MAX_ROUNDS onarım turu (prompt 179; her tur en son koşunun gerçek hata çıktısıyla)
  let repairLoss: string[] = [];
  let repairRounds = 0;
  let appBugDiagnosis: string | undefined;
  if (!run.ok) {
    // Prompt 177: karşılaştırma İLK onarımdan önceki içerikle (ara turlarla değil).
    const beforeRepair = await safeRead(specAbs);
    const loop = await runRepairRounds({
      first: run,
      onRound: (n) =>
        emitChatMessage(
          "system",
          `Test ${n === 1 ? "başarısız oldu" : "hâlâ başarısız"} — düzeltmeyi deniyorum (${n}/${VERIFY_REPAIR_MAX_ROUNDS}) (selector/assertion gerçek uygulamaya göre)…`,
        ),
      repair: async (latest, n) => {
        await clearHistory(state.project_root, VERIFY_PHASE_ID);
        await runCodegen(
          buildSystemPrompt(featureEn, slug, snapshot, authConfigured, layout) +
            repairRoundNote(n) +
            `\n\nPREVIOUS ATTEMPT FAILED. The test at ${specRel} failed:\n${buildRepairContext(latest)}\nRead the existing file and the app, then fix the selectors/assertions so the test correctly exercises the feature.` +
            appBugInstruction(specRel),
          `Fix the failing test at ${specRel} for: ${featureEn}.`,
          { state, config, modelId, apiKey, toolCtx },
        );
      },
      rerun: () => runGeneratedTest(state.project_root, specRel),
      specAbs,
    });
    run = loop.run;
    repairRounds = loop.rounds;
    appBugDiagnosis = loop.diagnosis;
    // Prompt 177: onarım beklenti kaybettirdiyse yeşil "GEÇTİ" denmez (aşağıda dürüst "doğrulayamadım").
    specContent = await safeRead(specAbs);
    if (run.ok) repairLoss = repairExpectationLoss(beforeRepair, specContent, specRel);
    await recordRepairRounds(state.project_root, repairRounds, repairLoss.length > 0 ? "weakened" : run.ok ? "pass" : "fail", specRel, loop.stop);
  }
  if (repairLoss.length > 0) {
    emitChatMessage(
      "system",
      `❌ "${targetFeatureTr}" testi onarımdan sonra geçti ama onarım testin beklentisini azalttı (${repairLoss.join(", ")}) — gevşetilmiş testin geçmesi kanıt değil. Bu özelliği doğrulayamadım.`,
    );
    await appendAudit(state.project_root, {
      ts: Date.now(),
      phase: VERIFY_PHASE_ID,
      event: VERIFY_REPAIR_WEAKENED_EVENT,
      caller: "mycl-orchestrator",
      detail: `${specRel}: ${repairLoss.join(", ")}`.slice(0, 300),
    });
    return { statePatch: dev.statePatch };
  }

  // 8. Dürüst rapor
  await appendAudit(state.project_root, {
    ts: Date.now(),
    phase: VERIFY_PHASE_ID,
    event: run.ok ? "verify-feature-pass" : "verify-feature-fail",
    caller: "mycl-orchestrator",
    detail: `feature="${featureEn.slice(0, 80)}" spec=${specRel}${run.ok ? "" : " → debug_triage"}`,
  });
  if (run.ok) {
    // v15.8: Hardcode abartı YOK. Testin gerçek başlıklarını listele —
    // kullanıcı NE doğrulandığını görsün (mock-guard geçtiği için anlamlı).
    const titles = extractTestTitles(specContent);
    const titlesBlock =
      titles.length > 0
        ? `\n\nDoğrulanan senaryolar:\n${titles.map((t) => `• ${t}`).join("\n")}`
        : "";
    emitChatMessage(
      "system",
      `✅ "${targetFeatureTr}" için mock'suz, gerçek backend'e giden bir test yazıp çalıştırdım — **GEÇTİ**.${titlesBlock}\n\nTesti \`${specRel}\` içinde inceleyebilirsin.`,
    );
  } else {
    // v15.8 (2026-05-30): Dead-end YOK. Gerçek (mock'suz) test fail etti =
    // gerçek hata sinyali → kök nedeni araştırmaya devret (kullanıcı kuralı:
    // "çözümsüz bırakmamalı"). index.ts followUp'ı görüp Faz 0 D1'i başlatır.
    const snippet = extractFailSnippet(run.output);
    emitChatMessage(
      "system",
      `❌ "${targetFeatureTr}" testi **BAŞARISIZ** — test gerçek bir hata yakaladı (mock yok).${snippet ? `\n\nHata özeti:\n${snippet}` : ""}` +
        (appBugDiagnosis ? `\n\nDoğrulama ajanının teşhisi (uygulama hatası): ${appBugDiagnosis.slice(0, 600)}` : "") +
        `\n\n🔎 Kök nedeni araştırıp çözüm öneriyorum…`,
    );
    return {
      statePatch: dev.statePatch,
      followUp: {
        kind: "debug_triage",
        bugReport: buildFailureBugReport(targetFeatureTr, specRel, snippet, appBugDiagnosis),
      },
    };
  }
  return { statePatch: dev.statePatch };
}

// ───────── GERÇEK-APP DOĞRULAMA KAPISI (YZLLM 2026-07-21) ─────────
// verifyFeatureHandler'ın ikizi: "özellik yarat + kalıcı-durum doğrula" yerine "BİLDİRİLEN BUG çözüldü mü?"
// yani orijinal semptomu gerçek çalışan uygulamada yeniden üretmeyi dener; DOĞRU davranış artık geçerliyse
// yeşil, bug hâlâ üretiliyorsa KIRMIZI (sahte-yeşil yasak). Aynı private altyapıyı (dev-server/Playwright/
// codegen/mock-guard/runGeneratedTest) reuse eder. Sonuç ayrımlı: pass | fail | cannot_run (dürüst "kanıtlayamadım").

export interface RealAppVerifyMarker {
  bug_intent_tr: string;
  /** Zaten-İngilizce repro hedefi (tam-develop sentezi) — verilirse TR→EN çeviri ATLANIR. */
  bug_intent_en?: string;
  root_cause_tr?: string;
  fix_label?: string;
}

export type RealAppGateOutcome =
  | { outcome: "pass"; /** Prompt 278: geçen test onarımdan sonra bağımsız yeniden yazılan testtir. */ independentRewrite?: true }
  | {
      outcome: "fail";
      failSnippet: string;
      /** Prompt 172: zaman aşımında beklenen adım (kod çerçevesi `>` satırı ya da "waiting for"); yoksa `WAITING_STEP_UNKNOWN`. */
      waitingStep?: string;
      /** Prompt 172: koşuların ham çıktısı (prompt 179: her onarım turundan sonraki koşu da) + Playwright hata bağlamı (`.mycl/traces/…`, proje köküne göreli). */
      evidencePath?: string;
      /** Prompt 172: kanıt dosyası yazılamadıysa nedeni (görünür not). */
      evidenceError?: string;
      /** Prompt 206: doğrulama ajanının kök neden teşhisi ("test doğru, uygulama bozuk"); yalnız teşhis yazıldıysa. */
      appBugDiagnosis?: string;
    }
  | {
      outcome: "cannot_run";
      // "error" = doğrulama işi beklenmedik istisna verdi (caller try/catch'i sentezler) → done ENGELLENİR, sessiz done değil.
      // MAHKEME (2026-07-24) neden inceltmesi — "uygulanamaz" köşesi yalnız not_found'a daraltılabilsin diye:
      //   codegen_failed = LLM üretim hattı başarısız (ortamsal/kesinti sınıfına yakın) → SERT.
      //   guard_tripped  = ajan mock/vacuous üretmekte ısrar etti YA DA yeşil koşumdan sonra final guard hileyi
      //                    yakaladı — sahte-yeşil SİNYALİ, ASLA nötr sayılmaz → SERT.
      //   aborted        = kullanıcı/kesinti iptali → SERT (llm-outage/deneme-sayılmaz zaten devrede).
      //   not_found      = ajan senaryo DOSYASI hiç üretemedi ("bu niyetten çalışan arayüz senaryosu çıkaramadım"
      //                    deklarasyonu) → sentezlenmiş kapıda uygulanamaz adayı.
      reason: "no_dev_server" | "no_playwright" | "codegen_failed" | "guard_tripped" | "aborted" | "not_found" | "error";
    }
  | {
      outcome: "cannot_run";
      // Prompt 186 (deneme 158): test onarımdan sonra GEÇTİ ama onarım bir beklentiyi değiştirdi (`repairExpectationLoss`;
      // ör. `toContainText 3→2`). Hile değil, ölçü değişti: değiştirilmiş testin yeşili kanıt sayılmaz → SERT (guard_tripped gibi).
      reason: "repair_changed_expectation";
      /** `repairExpectationLoss` çıktısı (boş değil). */
      repairLoss: string[];
    };

// ───────── Prompt 278: doğrulama testinin kapsamı onaylı ölçütlerdir ─────────
// CANLI KANIT (deneme 297, "Temayı değiştir düğmesini kaldır"): ilk doğrulama testi isteğin dışında bir şeyi iddia etti (masaüstü
// görünümde CSS ile gizlenen "Menü" düğmesinin görünür olması; iz kaydı, doğrulama çağrısı 49), onarım görüntü boyutunu değiştirip
// bir `toBeVisible` iddiasını eksiltti, koruma (doğru olarak) bunu kanıt saymadı ve iş KISMÎ kaldı. Kök: ajan yalnız niyet
// cümlesini görüyordu; neyi iddia edeceğinin sınırı yoktu. Onaylı ölçütler ve "yalnız onları iddia et" kuralı girdiye eklenir.

export interface VerifyContext {
  rootCause?: string;
  fixLabel?: string;
  /** Prompt 278: bu isteğin onaylı kabul ölçütleri; verilirse testin iddia kapsamıdır. */
  acceptanceCriteria?: readonly AcRecord[];
}

/** SAF: doğrulama istemindeki ölçüt bölümü (İngilizce); ölçüt yoksa boş. */
export function acceptanceCriteriaSection(acs: readonly AcRecord[]): string {
  if (acs.length === 0) return "";
  return (
    `Approved acceptance criteria of this request (the ONLY behavior your assertions may claim):\n` +
    acs.map((a) => `- ${a.id}: ${a.statement}`).join("\n") +
    "\nAssert what these criteria state, and name each test after the criteria it covers (e.g. `test('AC2 …')`): every `test(…)` " +
    "title, or the title of the `test.describe` around it, carries an approved criterion id; setup checks (e.g. the status of a " +
    "seeding request) may live in helper functions those tests call. Do NOT add " +
    "assertions about elements or layout the criteria do not mention (navigation controls, menus, other pages); if you must " +
    `click such an element to reach the scenario, read its CSS and responsive rules first (an element hidden at the default ` +
    `${E2E_VIEWPORT.width}x${E2E_VIEWPORT.height} viewport is not clickable there). A removal criterion is proven by the removed element being absent.`
  );
}

/** İmpure: onaylı şartnamenin ölçütleri (şartname onaylı değilse ya da okunamazsa boş). */
export async function approvedAcceptanceCriteria(state: State): Promise<AcRecord[]> {
  const spec = await readApprovedSpec(state).catch(() => null);
  return spec ? parseAcRecords(spec) : [];
}

/** Prompt 283: hata analizinin "test yanlış" dediği, MyCL'in bu istekte yazdığı doğrulama testi kaldırıldı (denetim olayı). */
export const WRONG_VERIFY_SPEC_RETIRED_EVENT = "wrong-verify-spec-retired";

/**
 * SAF (prompt 283): dosya MyCL'in BU istekte yazdığı gerçek uygulama doğrulama testi mi? İlk satır MyCL imzası ve ad isteğin
 * damgasıyla başlar (`verifySpecSlug("bug", …, requestTs)`: istek başına ad). Full Test'in `verify-` testleri ve önceki
 * isteklerin testleri değildir (onlar eski testtir: var olan eski test onayı yolu).
 */
export function isRequestVerifySpec(rel: string, content: string, requestTs: number): boolean {
  const name = rel.split(/[\\/]/).pop() ?? "";
  return (name.startsWith(`bug-${requestTs}-`) || name.startsWith(`bug-${requestTs}.`)) && content.replace(/^﻿/, "").trimStart().startsWith(MYCL_GENERATED_E2E_MARK);
}

/**
 * SAF (prompt 288): hata analizinin yanlış bulduğu testin bu istekteki durumu, kullanıcıya giden cümle. Deneme 311'de istekte
 * güncellenip akış sonu emniyetiyle geri yüklenen dosya için "MyCL'in bu istekte yazdığı bir test değil" deniyordu.
 */
export function wrongTestStatusText(s: { written: boolean; restored: boolean; unreadable: boolean }): string {
  if (s.written) return "bu test MyCL'in bu istekte yazdığı ya da değiştirdiği bir test ama gerçek uygulama doğrulama testi değil (kaldırma yolu yalnız onun için)";
  if (s.restored) return "bu, bu istekten önce var olan bir test; MyCL bu istekte onu güncelledi ama eski test emniyeti onu istek öncesi hâline geri yükledi";
  return `bu, bu istekten önce var olan bir test; MyCL bu istekte onu yazmadı ya da değiştirmedi${s.unreadable ? " (dosya okunamadı)" : ""}`;
}

/**
 * Prompt 283 (denemeler 297, 301, 302): hata analizi yapıda "test yanlış" (`fault: "test"`) dedi ve yanlış test MyCL'in bu
 * istekte yazdığı doğrulama testiyse uygulamaya dokunulmaz; test kaldırılır. Gerçek uygulama doğrulaması akış sonunda onu
 * yalnız onaylı ölçütlerden, eski testin beklentileri girdi olmadan yeniden yazar (var olan bağımsız yazım yolu: bağ denetimi,
 * düşüş türü, üç hak). Dönüş: kaldırılan dosyanın yolu; koşul tutmazsa null (bugünkü onarım yolu sürer).
 */
export async function retireWrongVerifySpec(
  state: State,
  finding: { fault?: "app" | "test"; test_file?: string } | undefined,
  phase: PhaseId,
): Promise<string | null> {
  if (finding?.fault !== "test" || !finding.test_file) return null;
  const root = state.project_root;
  const given = finding.test_file.replace(/:\d+(?::\d+)?$/, ""); // ajan yolu satır:sütun ekiyle verebilir
  const rel = (isAbsolute(given) ? relative(root, given) : given).replace(/^\.[\\/]/, "");
  const safe = rel !== "" && !isAbsolute(rel) && !rel.split(/[\\/]/).includes("..");
  const content = safe ? await readFile(join(root, rel), "utf-8").catch(() => null) : null;
  const requestTs = requestIdentityOf(state).ts;
  if (content === null || requestTs === undefined || !isRequestVerifySpec(rel, content, requestTs)) {
    // Sessiz düşüş yok: hüküm kayıtta "test" diyor; neden kaldırılmadığı ve bugünkü yolun sürdüğü görünür. Prompt 287 (deneme 310:
    // ileti MyCL'in bu istekte yazdığı düşman testi için "bu istekte yazdığı test değil" dedi): ileti dosyanın bu istekte yazılıp
    // yazılmadığını istek tabanına göre söyler; kaldırma yolu yalnız gerçek uygulama doğrulama testi içindir.
    const written = safe && content !== null ? ((await requestChangedFiles(state).catch(() => null)) ?? []).includes(rel) : false;
    // Prompt 288 (deneme 311): bu istekte güncellenip eski test emniyetiyle istek öncesi hâline geri yüklenen dosya "yazılmadı" sayılmaz.
    const restored =
      !written && requestTs !== undefined
        ? (await readAuditLog(root).catch(() => [])).some((e) => (e.ts ?? 0) >= requestTs && /(?:^|-)old-test-restored$/.test(e.event) && (e.detail ?? "").includes(rel) && !(e.detail ?? "").includes("geri-alindi"))
        : false;
    emitChatMessage("system", `ℹ️ Hata analizi düşen testi yanlış buldu (${given.slice(0, 160)}); ${wrongTestStatusText({ written, restored, unreadable: content === null })} — bugünkü onarım yolu sürüyor.`);
    return null;
  }
  await rm(join(root, rel), { force: true });
  await appendAudit(root, { ts: Date.now(), phase, event: WRONG_VERIFY_SPEC_RETIRED_EVENT, caller: "mycl-orchestrator", detail: `${rel} fault=test`.slice(0, 300) });
  emitChatMessage(
    "system",
    `ℹ️ ${rel}: hata analizi bu doğrulama testini yanlış buldu (uygulama doğru). Uygulamaya dokunulmadı; test kaldırıldı, ` +
      "gerçek uygulama doğrulaması onu onaylı ölçütlerden bağımsız olarak yeniden yazacak. Faz yeniden koşuyor.",
  );
  return rel;
}

/** Olay adı (prompt 278): onarım beklentiyi değiştirdi → bağımsız yeniden yazılan testin tek koşusu (`pass|fail|<neden> spec=…`). */
export const VERIFY_INDEPENDENT_EVENT = "verify-independent-rewrite";
/** `realapp-verify-pass` ayrıntısında bağımsız yeniden yazımı ayırt eden ek. */
export const INDEPENDENT_REWRITE_MARK = "bağımsız yeniden yazım";

/** SAF: bağımsız yazarın ek kuralı (İngilizce). Onarılmış test ve onarım konuşması bu ajana VERİLMEZ. */
export function independentRewriteNote(specRel: string): string {
  return (
    `\n\nINDEPENDENT REWRITE: an earlier verification test for this request is deliberately NOT shown to you. Write a NEW test ` +
    `at ${specRel} from the approved acceptance criteria above and the running app's code only. It runs ONCE exactly as you ` +
    "write it and is never repaired, so ground every selector in code you read. If the app does not satisfy a criterion, the " +
    "test must fail: do not soften it."
  );
}

/** Prompt 282: bağımsız yazım hakkı (sıralı yaklaşım: tutmayan yazımın olgusu sonrakine girer). */
export const VERIFY_INDEPENDENT_MAX_ATTEMPTS = 3;

/** SAF (prompt 282): önceki bağımsız yazımlardan çıkan olgular (İngilizce); olgu yoksa boş. Eski testin beklentileri VERİLMEZ. */
export function independentFactsNote(facts: readonly string[]): string {
  if (facts.length === 0) return "";
  return (
    "\n\nFACTS MyCL OBSERVED IN THE RUNNING APP (an earlier test for this request failed for these reasons, which were mistakes " +
    "of that test, not of the app; do not repeat them):\n" +
    facts.map((f) => `- ${f}`).join("\n")
  );
}

/**
 * SAF (prompt 282, deneme 301): doğrulama testindeki her `expect` bir onaylı ölçüte bağlı mı — kendisini saran test ya da `describe`
 * başlıklarından biri onaylı bir ölçüt adı (ACn) taşımalı (istem "name each test after the criteria it covers" der; bu onun yapısal
 * denetimi). Bağsız beklentilerin satırları döner (en çok 10); ölçüt yoksa denetim yok (boş).
 *
 * Prompt 284 (deneme 303): AC adlı testten ÇAĞRILAN yardımcı işlevin içindeki beklenti (veri tohumlamanın `expect(res.status())`
 * denetimi) o teste bağlıdır; 303'te bu iki yeniden yazıma ve ~9 dakikaya yol açtı. Ölçü çağrı erişimidir: yardımcı, AC kapsamındaki
 * bir bloğun (ya da erişilen başka bir yardımcının) içinde adıyla anılıyorsa erişilmiştir. Kanca (`beforeEach` …) kendi kapsamında AC
 * adlı bir blok varsa bağlıdır. Reddedilen: AC adı taşımayan testteki beklenti, hiçbir AC testinden erişilmeyen beklenti ve beklentisiz
 * AC adsız test. Kaçırabileceği: erişilen yardımcının İÇERİĞİ denetlenmez (ölçütün söylemediği bir şeyi iddia eden yardımcı geçer).
 */
export function acBindingErrors(spec: string, acIds: ReadonlySet<string>): string[] {
  if (acIds.size === 0) return [];
  const lines = spec.split("\n");
  const scopes = specScopes(lines, acIds);
  const around = (i: number) => scopes.filter((s) => s.start <= i && i <= s.end).sort((a, b) => b.start - a.start);
  const acCovered = (s: SpecScope) => around(s.start).some((x) => x.ac && x.kind !== "helper");
  const hookBound = (h: SpecScope) => {
    const parent = around(h.start).find((x) => x !== h && x.kind !== "helper");
    return scopes.some((x) => x.ac && (!parent || (parent.start <= x.start && x.end <= parent.end)));
  };
  const seeds = scopes.filter((s) => acCovered(s) || (s.kind === "hook" && hookBound(s))); // AC kapsamında tanımlı yardımcı da (eski davranış)
  const reached = new Set<SpecScope>(seeds);
  for (let grew = true; grew; ) {
    grew = false;
    for (const h of scopes) {
      if (h.kind !== "helper" || reached.has(h)) continue;
      const named = new RegExp(`(?<![\\w$])${h.name!.replace(/\$/g, "\\$")}(?![\\w$])`);
      if ([...reached].some((r) => lines.slice(r.start, r.end + 1).some((l, k) => r.start + k !== h.start && named.test(l)))) (reached.add(h), (grew = true));
    }
  }
  const isExpect = (l: string) => !/^\s*\/\//.test(l) && /\bexpect(?:\.[\w$]+)*\s*\(/.test(l);
  const out: Array<[number, string]> = [];
  lines.forEach((l, i) => {
    if (!isExpect(l)) return;
    const inn = around(i)[0];
    if (!inn || !reached.has(inn)) out.push([i, `line ${i + 1}: ${l.trim().slice(0, 160)}`]);
  });
  for (const s of scopes) {
    const leaf = s.kind === "test" && !around(s.start).some((x) => x !== s && x.kind === "test");
    if (leaf && !acCovered(s) && !lines.slice(s.start, s.end + 1).some(isExpect)) {
      out.push([s.start, `line ${s.start + 1}: test without an approved criterion id: ${lines[s.start]!.trim().slice(0, 160)}`]);
    }
  }
  return out.sort((a, b) => a[0] - b[0]).slice(0, 10).map(([, e]) => e);
}

interface SpecScope {
  start: number;
  end: number;
  kind: "container" | "test" | "hook" | "helper";
  ac: boolean;
  name?: string;
}

const SPEC_TITLE = /^\s*(?:describe|context|suite|it|test)(?:\.[\w$]+)*\s*\(\s*([\x27\x22\x60])((?:\\.|(?!\1).)*)\1/;
const SPEC_HOOK = /^\s*(?:(?:test|it|describe)\.)?(?:beforeEach|afterEach|beforeAll|afterAll)\s*\(/;
const SPEC_CONTAINER = /^\s*(?:describe|context|suite|test\.describe)\b/;
const SPEC_HELPER = [
  /^\s*(?:export\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)\s*[<(]/,
  /^\s*(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*(?::[^=]*)?=\s*(?:async\s+)?(?:function\b|\(|[\w$]+\s*=>|<)/,
];

/** SAF (prompt 284): test dosyasının kapsamları — test blokları (AC adlı mı), kancalar ve adlı yardımcı işlevler (gövde aralığıyla). */
function specScopes(lines: readonly string[], acIds: ReadonlySet<string>): SpecScope[] {
  const hasAc = (l: string) => (SPEC_TITLE.exec(l)?.[2]?.match(/\bAC\d+\b/g) ?? []).some((id) => acIds.has(id));
  const scopes: SpecScope[] = testBlocks(lines, false).map((b) => {
    const l = lines[b.start]!;
    const kind = SPEC_HOOK.test(l) ? "hook" : SPEC_CONTAINER.test(l) || !SPEC_TITLE.test(l) ? "container" : "test"; // başlıksız `test.use(…)` test değil
    return { ...b, kind, ac: hasAc(l) };
  });
  lines.forEach((l, i) => {
    if (SPEC_HOOK.test(l) && !scopes.some((s) => s.start === i)) scopes.push({ start: i, end: bracketEnd(lines, i), kind: "hook", ac: false });
    const name = SPEC_HELPER.map((re) => re.exec(l)?.[1]).find(Boolean);
    if (name) scopes.push({ start: i, end: bracketEnd(lines, i, true), kind: "helper", ac: false, name });
  });
  return scopes;
}

/** SAF (prompt 282): bağsız beklentilerin sonraki yazıma giden olgusu (İngilizce). */
export function unboundFact(errors: readonly string[]): string {
  return `An earlier test had assertions outside any test named after an approved criterion (${errors.slice(0, 3).join("; ")}); MyCL rejected it before running.`;
}

/**
 * İmpure (prompt 282): yazılan doğrulama testinin her beklentisi onaylı bir ölçüte bağlı mı (`acBindingErrors`); değilse bir kez
 * yeniden yazdırır (eski koruma döngüleriyle aynı: geçmiş temizlenir). Dönen: hâlâ bağsız satırlar (boş = bağlı ya da ölçüt yok).
 */
export async function ensureAcBound(
  root: string,
  specAbs: string,
  acs: readonly AcRecord[],
  regenerate: (note: string) => Promise<unknown>,
): Promise<string[]> {
  const ids = new Set(acs.map((a) => a.id));
  const errors = acBindingErrors(await safeRead(specAbs), ids);
  if (errors.length === 0) return [];
  // Prompt 284 (deneme 303): ret ve yeniden yazım kayıtsızdı; adım dakikalarca olaysız kalıyordu.
  const audit = (detail: string) => appendAudit(root, { ts: Date.now(), phase: VERIFY_PHASE_ID, event: VERIFY_AC_BINDING_EVENT, caller: "mycl-orchestrator", detail: detail.slice(0, 400) });
  await audit(`reject n=${errors.length} rewrite | ${errors[0]}`);
  await clearHistory(root, VERIFY_PHASE_ID);
  await regenerate(
    `\n\nYOUR PREVIOUS ATTEMPT HAD ASSERTIONS NOT TIED TO AN APPROVED CRITERION:\n${errors.map((e) => `- ${e}`).join("\n")}\n` +
      "Put every expect(...) inside a test (or test.describe) whose title names the approved criterion id it proves " +
      "(e.g. test('AC2 …')); setup checks may stay in helper functions those tests call; delete assertions that no approved criterion states.",
  );
  const after = acBindingErrors(await safeRead(specAbs), ids);
  await audit(after.length === 0 ? "rewrite bound" : `rewrite unbound n=${after.length} | ${after[0]}`);
  return after;
}

/** Olay adı (prompt 284): ölçüte bağ denetiminin reddi ve yeniden yazımın sonucu (`reject n=<k> rewrite | …`, `rewrite bound|unbound …`). */
export const VERIFY_AC_BINDING_EVENT = "verify-ac-binding";

/** Olay adı (prompt 285): doğrulama testinin güvenlik taraması (`<aşama> <dosya> clean|skipped|findings n=<k> | <ilk>`, koşamayanlar `skipped=`). */
export const VERIFY_SECURITY_SCAN_EVENT = "verify-security-scan";

/** Olay adı (prompt 294): aynı tarama kuralı aynı doğrulama adımında ikinci kez düştü (`<aşama> <dosya> rule=<kural> line=<n>`). */
export const VERIFY_SECURITY_RULE_REPEAT_EVENT = "verify-security-rule-repeat";

/** SAF (prompt 294): tarama bulgusu satırından kural adı ve ileti (`line <n>: <kural> — <ileti>`); okunamazsa null. */
export function findingRule(line: string): { rule: string; message: string } | null {
  const m = /line \d+: ([\w.-]+) — (.+?)(?: skipped=.*)?$/.exec(line);
  return m ? { rule: m[1]!, message: m[2]!.trim() } : null;
}

/**
 * SAF (prompt 294, deneme 317): yazara yazmadan ÖNCE verilen tarama kuralları (İngilizce çerçeve). `rules` taramanın kendi kural
 * dosyalarından (`scanRulesForFile`), `fired` kayıt deposu paketlerinin bu projede daha önce bir testi düşürmüş kuralları (kayıttan).
 */
export function scanRulesNote(rules: readonly ScanRule[], registryPacks: readonly string[], fired: ReadonlyMap<string, string>): string {
  if (rules.length === 0 && fired.size === 0) return "";
  const item = (id: string, message: string) => `- ${id}: ${message.slice(0, 400)}`;
  return (
    "\n\nMyCL SCANS THIS FILE THE MOMENT YOU WRITE IT (the same security and code-quality rules as Phase 10 and 13); any finding " +
    "throws the file away and costs a full rewrite. Write it so none of these rules fires:\n" +
    rules.map((r) => item(r.id, r.message)).join("\n") +
    (fired.size > 0
      ? `\nThe scan also runs semgrep registry packs (${registryPacks.join(", ")}); rules from them that already flagged a test in this project:\n` +
        [...fired].map(([id, m]) => item(id, m)).join("\n")
      : "")
  );
}

/** I/O (prompt 294): `scanRulesNote` girdileri — kural dosyaları ve bu projenin kaydındaki kayıt deposu bulguları. */
export async function writerScanNote(root: string, specRel: string): Promise<string> {
  const { rules, registryPacks, localIds } = await scanRulesForFile(specRel, NEW_TEST_SCAN_PHASES);
  const fired = new Map<string, string>();
  for (const e of await readAuditLog(root).catch(() => [])) {
    if (e.event !== VERIFY_SECURITY_SCAN_EVENT) continue;
    const f = findingRule(e.detail ?? "");
    if (f && !localIds.includes(f.rule) && !fired.has(f.rule)) fired.set(f.rule, f.message);
  }
  return scanRulesNote(rules, registryPacks, new Map([...fired].slice(-10)));
}

/** SAF (prompt 285): güvenlik bulgusunun sonraki yazıma giden olgusu (İngilizce). */
export function securityFact(findings: readonly string[]): string {
  return `An earlier test failed MyCL's security scan (${findings.slice(0, 5).join("; ")}); MyCL rejected it. Every rule listed here must not fire again. ${PLAIN_TEXT_MATCH_RULE}`;
}

/**
 * I/O (prompt 285, deneme 305): doğrulama dosyasını Faz 13'ün semgrep kurallarıyla tarar (doğrulama Faz 13'ten SONRA yazılır; eskiden
 * kendi isteğinde hiç taranmıyordu, bulgusu sonraki isteğin Faz 13'ünü kırıyordu) ve sonucu kayda yazar. Bulgusuzsa (temiz ya da
 * taranamadı) içerik `clean`'e girer (adım sonu süpürmesi aynı içeriği yeniden taramaz). Döner: bulgu satırları (boş = temiz ya da taranamadı: kayıtta `skipped`).
 *
 * `hits` (prompt 294): adımda daha önce düşen kural adları; aynı kural ikinci kez düşerse `VERIFY_SECURITY_RULE_REPEAT_EVENT` yazılır.
 * `seen`: adımın bütün bulgu satırları (sonraki yazıma hepsi gider, yalnız sonuncusu değil).
 */
async function securityFindingsOf(
  root: string,
  rel: string,
  stage: string,
  clean?: Map<string, string>,
  track?: { hits: Set<string>; seen: string[] },
): Promise<string[]> {
  const scan = await scanFilesForSecurity(root, [rel], undefined, NEW_TEST_SCAN_PHASES);
  const lines = scan.kind === "findings" ? scan.findings.map((f) => `line ${f.line}: ${f.rule} — ${f.message}`) : [];
  if (scan.kind !== "findings") clean?.set(rel, await safeRead(join(root, rel)));
  const skipped = scan.skipped.length > 0 ? ` skipped=${scan.skipped.join("; ")}` : "";
  const result = lines.length > 0 ? `findings n=${lines.length} | ${lines[0]}` : scan.kind;
  await appendAudit(root, { ts: Date.now(), phase: VERIFY_PHASE_ID, event: VERIFY_SECURITY_SCAN_EVENT, caller: "mycl-orchestrator", detail: `${stage} ${rel} ${result}${skipped}`.slice(0, 600) });
  if (track && scan.kind === "findings") {
    for (const f of scan.findings.filter((x, i, all) => all.findIndex((y) => y.rule === x.rule) === i)) {
      if (track.hits.has(f.rule)) {
        await appendAudit(root, { ts: Date.now(), phase: VERIFY_PHASE_ID, event: VERIFY_SECURITY_RULE_REPEAT_EVENT, caller: "mycl-orchestrator", detail: `${stage} ${rel} rule=${f.rule} line=${f.line}`.slice(0, 300) });
      }
    }
    for (const f of scan.findings) track.hits.add(f.rule);
    for (const l of lines) if (!track.seen.some((s) => findingRule(s)?.rule === findingRule(l)?.rule)) track.seen.push(l);
  }
  return lines;
}

/**
 * İmpure (prompt 285): yazılan doğrulama testi güvenlik taramasından geçiyor mu; bulgu varsa yazan yol bir kez yeniden yazar
 * (`ensureAcBound` ile aynı: geçmiş temizlenir). Dönen: hâlâ kalan bulgular ve yeniden yazım yapıldı mı.
 */
export async function ensureSecureSpec(
  root: string,
  specRel: string,
  regenerate: (note: string) => Promise<unknown>,
  clean?: Map<string, string>,
  track: { hits: Set<string>; seen: string[] } = { hits: new Set(), seen: [] },
): Promise<{ findings: string[]; rewritten: boolean; seen: string[] }> {
  const first = await securityFindingsOf(root, specRel, "written", clean, track);
  if (first.length === 0) return { findings: [], rewritten: false, seen: track.seen };
  await clearHistory(root, VERIFY_PHASE_ID);
  await regenerate(
    `\n\nYOUR PREVIOUS ATTEMPT FAILED MyCL's SECURITY AND CODE-QUALITY SCAN (the same rules as Phase 10 and 13):\n${first.slice(0, 10).map((f) => `- ${f}`).join("\n")}\n` +
      "Each finding names the rule, the line and what the rule asks for: change that line the way the rule asks, and do not trip any other rule MyCL listed for this file. " +
      `Rewrite ${specRel} without the flagged code and keep every assertion. ${PLAIN_TEXT_MATCH_RULE}`,
  );
  return { findings: await securityFindingsOf(root, specRel, "rewrite", clean, track), rewritten: true, seen: track.seen };
}

/**
 * I/O (prompt 285): adım sonu süpürmesi — adımın doğrulama dosyalarından bu adımda DEĞİŞENLER (içerik adım başındakinden farklı;
 * adımın dokunmadığı eski dosya silinmez) ve bulgusuz taranmış içerikten farklı olanlar (onarım turu ya da bağımsız yazım sonrası
 * kalanlar) yeniden taranır; bulgu taşıyan dosya silinir (kanıt sayılan dosya zaten temiz taranmıştır). Sonraki isteğin Faz 13'ü
 * MyCL'in bıraktığı bulguya çarpmaz.
 */
async function sweepInsecureVerifySpecs(root: string, prior: ReadonlyMap<string, string>, clean: ReadonlyMap<string, string>): Promise<void> {
  for (const [rel, before] of prior) {
    const abs = join(root, rel);
    const now = (await fileExists(abs)) ? await safeRead(abs) : null;
    if (now === null || now === before || clean.get(rel) === now) continue;
    if ((await securityFindingsOf(root, rel, "sweep")).length === 0) continue;
    await rm(abs, { force: true });
    await appendAudit(root, { ts: Date.now(), phase: VERIFY_PHASE_ID, event: VERIFY_SECURITY_SCAN_EVENT, caller: "mycl-orchestrator", detail: `sweep removed ${rel}` });
  }
}

/** SAF (prompt 283): `word` metinde tam sözcük olarak geçiyor mu (harf ya da rakamla bitişik değil; Türkçe harfler dahil). */
export function containsWord(text: string, word: string): boolean {
  const esc = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, "u").test(text);
}

/**
 * SAF (prompt 282, deneme 297 ve 301): düşen doğrulama koşusu kimin hatası? Playwright satır raporundaki her düşüş bloğu test
 * hatasıysa `test` (olgularla), biri bile değilse `app` (bugünkü yol: uygulama onarımı). Test hatası: düşen testin başlığı onaylı
 * ölçüt adı taşımıyor, YA DA hata "öğe bulunamadı/gizli" türünde ve bulucunun adlarından hiçbirini (rol adı hariç tırnaklı değerler)
 * hiçbir onaylı ölçüt anmıyor. Düşüş bloğu okunamazsa `app` (kuşkuda bugünkü yol).
 */
export function classifyVerifyFailure(output: string, acs: readonly AcRecord[]): { kind: "app" } | { kind: "test"; facts: string[] } {
  const ids = new Set(acs.map((a) => a.id));
  const statementOf = new Map(acs.map((a) => [a.id, a.statement.toLocaleLowerCase("tr")]));
  const lines = stripAnsi(output).split("\n");
  const heads: Array<{ at: number; title: string }> = [];
  lines.forEach((l, at) => {
    const m = /^\s*\d+\)\s+\[[^\]]+\]\s+›\s+\S+:\d+:\d+\s+›\s+(.+?)\s*─*\s*$/.exec(l);
    if (m) heads.push({ at, title: m[1]! });
  });
  if (heads.length === 0 || ids.size === 0) return { kind: "app" };
  const facts = new Set<string>();
  for (let h = 0; h < heads.length; h++) {
    const { at, title } = heads[h]!;
    const body = lines.slice(at + 1, heads[h + 1]?.at ?? lines.length).join("\n");
    const titleIds = (title.match(/\bAC\d+\b/g) ?? []).filter((id) => ids.has(id));
    if (titleIds.length === 0) {
      facts.add(`The test "${title.slice(0, 120)}" named no approved criterion; every test must be named after the criterion it proves.`);
      continue;
    }
    const hidden = /element\(s\) not found|Received:\s*hidden|element is not visible|Expected:\s*visible/i.test(body);
    const locator = (/Locator:\s*(.+)/.exec(body) ?? /waiting for ((?:getBy\w+|locator)\(.+\))/.exec(body))?.[1]?.trim();
    const names = locator ? [...locator.matchAll(/([\x27\x22])((?:(?!\1).)+)\1/g)].map((m) => m[2]!).slice(/^getByRole\(/.test(locator) ? 1 : 0) : [];
    // Prompt 283: yalnız düşen testin başlığındaki ölçüt ve tam sözcük ("Menü", AC1 metnindeki "Menüdeki" sözcüğüyle eşleşmez).
    const mentioned = names.some((n) => n.length >= 2 && titleIds.some((id) => containsWord(statementOf.get(id) ?? "", n.toLocaleLowerCase("tr"))));
    if (!hidden || !locator || names.length === 0 || mentioned) return { kind: "app" };
    facts.add(
      `At ${E2E_VIEWPORT.width}x${E2E_VIEWPORT.height} the element ${locator.slice(0, 160)} is not present or is hidden by CSS ` +
        "(Playwright: element(s) not found / hidden), and no approved criterion names it: do not assert, click or wait for it.",
    );
  }
  return { kind: "test", facts: [...facts] };
}

/**
 * İmpure (prompt 278, 282): onarımı YAPMAYAN ayrı ajan çağrıları (her yazımda geçmiş temizlenir) yalnız onaylı ölçütlerden, uygulamanın
 * kodundan ve önceki yazımların OLGULARINDAN yeni bir test yazar; test değiştirilmeden bir kez koşar. En çok
 * `VERIFY_INDEPENDENT_MAX_ATTEMPTS` yazım: ölçüte bağsız beklenti (koşmadan) ya da test hatası sayılan düşüş (`classifyVerifyFailure`)
 * olgusuyla sonraki yazıma geçilir. Geçerse `pass`; uygulama hatası sayılan düşüşte ya da hak dolunca son düşüş `fail` (çağıran
 * uygulamayı düzelten bugünkü yola gider: sıralı onarımın sonraki yaklaşımı). Ölçüt yoksa, test yazılamadıysa ya da mock ya da boş
 * iddiaysa null (çağıran bugünkü sonucunu korur).
 */
export async function independentRealAppRewrite(p: {
  state: State;
  intentEn: string;
  slug: string;
  layout: E2eLayout;
  snapshot: string;
  authConfigured: boolean;
  codegen: (system: string, user: string) => Promise<CodegenOutcome>;
  /** Prompt 282: ilk yazıma giden olgular (ör. test hatası sayılan önceki düşüşten). */
  facts?: readonly string[];
  /** Prompt 285: temiz taranan içerikler (adım sonu süpürmesi yeniden taramasın). */
  clean?: Map<string, string>;
  /** Prompt 294: adımın tarama kuralı izi (tekrar olayı). */
  track?: { hits: Set<string>; seen: string[] };
}): Promise<RealAppGateOutcome | null> {
  const root = p.state.project_root;
  const acs = await approvedAcceptanceCriteria(p.state);
  const specRel = e2eSpecPath(p.layout, `${p.slug}-independent`);
  const specAbs = join(root, specRel);
  const audit = (result: string) =>
    appendAudit(root, { ts: Date.now(), phase: VERIFY_PHASE_ID, event: VERIFY_INDEPENDENT_EVENT, caller: "mycl-orchestrator", detail: `${result} spec=${specRel}`.slice(0, 600) });
  if (acs.length === 0) {
    await audit("no_acceptance_criteria");
    return null;
  }
  const facts = [...(p.facts ?? [])];
  const scanNote = await writerScanNote(root, specRel); // prompt 294: kurallar her bağımsız yazımdan önce
  let last: RealAppGateOutcome | null = null;
  for (let attempt = 1; attempt <= VERIFY_INDEPENDENT_MAX_ATTEMPTS; attempt++) {
    const tag = `attempt=${attempt}/${VERIFY_INDEPENDENT_MAX_ATTEMPTS}`;
    await audit(`start ${tag}`); // prompt 284: deneme başlangıcı da kayıtta (sonuç satırı denemenin sonunda)
    await rm(specAbs, { force: true }); await clearHistory(root, VERIFY_PHASE_ID);
    const sys =
      buildBugGateSystemPrompt(p.intentEn, `${p.slug}-independent`, p.snapshot, p.authConfigured, { acceptanceCriteria: acs }, p.layout) +
      independentRewriteNote(specRel) +
      independentFactsNote(facts) +
      scanNote;
    const out = await p.codegen(sys, `Write a new Playwright E2E test at ${specRel} that proves the approved acceptance criteria for: ${p.intentEn}.`);
    const content = out.kind === "done" && (await fileExists(specAbs)) ? await safeRead(specAbs) : null;
    if (content === null || containsMocking(content) || !hasSubstantiveTest(content)) {
      await audit(`${content === null ? "not_written" : "guard_tripped"} ${tag}`);
      return last;
    }
    const unbound = acBindingErrors(content, new Set(acs.map((a) => a.id)));
    if (unbound.length > 0) {
      await audit(`unbound ${tag} ${unbound[0]}`);
      facts.push(unboundFact(unbound));
      continue;
    }
    // Prompt 285: Faz 13 kurallarıyla tarama (koşmadan); bulgulu dosya kalmaz, olgusu sonraki yazıma gider.
    const insecure = await securityFindingsOf(root, specRel, tag, p.clean, p.track);
    if (insecure.length > 0) {
      await audit(`insecure ${tag} ${insecure[0]}`);
      await rm(specAbs, { force: true });
      facts.push(securityFact(insecure));
      continue;
    }
    const run = await runGeneratedTest(root, specRel);
    if (run.ok) {
      await audit(`pass ${tag}`);
      return { outcome: "pass", independentRewrite: true };
    }
    const verdict = classifyVerifyFailure(run.output, acs);
    await audit(`${verdict.kind === "test" ? "fail_test_error" : "fail"} ${tag}`);
    const evidence = await writeRealAppFailEvidence({ projectRoot: root, requestTs: requestIdentityOf(p.state).ts, slug: `${p.slug}-independent`, runs: [{ label: `independent run ${attempt}`, output: run.output }] });
    last = {
      outcome: "fail",
      failSnippet: extractFailSnippet(run.output),
      waitingStep: extractWaitingStep(run.output) ?? WAITING_STEP_UNKNOWN,
      ...("path" in evidence ? { evidencePath: evidence.path } : { evidenceError: evidence.error }),
    };
    if (verdict.kind === "app") return last;
    facts.push(...verdict.facts.filter((f) => !facts.includes(f)));
  }
  await audit(`exhausted attempts=${VERIFY_INDEPENDENT_MAX_ATTEMPTS}`);
  return last;
}

/** SAF: bug-repro doğrulama sistem prompt'u — buildSystemPrompt'un MOCK-YASAK + kalıcı-durum ilkelerini
 *  korur ama "özellik yarat" yerine "bildirilen bug çözüldü mü" hedefler. Test edilebilir (string). */
export function buildBugGateSystemPrompt(
  bugEn: string,
  slug: string,
  snapshot: string,
  authConfigured: boolean,
  context: VerifyContext,
  layout: E2eLayout = MYCL_E2E_LAYOUT,
): string {
  const specRel = e2eSpecPath(layout, slug);
  const smokeRel = e2eSpecPath(layout, "smoke");
  const ctx = [
    context.rootCause ? `Diagnosed root cause: ${context.rootCause}` : "",
    context.fixLabel ? `Applied fix: ${context.fixLabel}` : "",
    acceptanceCriteriaSection(context.acceptanceCriteria ?? []),
  ]
    .filter(Boolean)
    .join("\n");
  return `You are MyCL Studio's REAL-APP bug-verification agent. A bug was reported and a fix was just applied. Write ONE Playwright E2E test that reproduces the reported scenario against the RUNNING app and proves the bug is GONE (correct behavior now holds), then stop.

REPORTED BUG (English): ${bugEn}
${ctx ? `\n${ctx}\n` : ""}
HARD RULES:
- Write the test to EXACTLY this path: ${specRel}
- The file's FIRST line must be exactly: ${MYCL_GENERATED_E2E_MARK}
- Use Read / Grep / Glob to LOCATE the real page, route, and component involved in this bug. Ground every selector/URL in code you actually read — do NOT guess.
${SELECTOR_RULES}
${E2E_UNIQUE_DATA_RULES}
- **NO MOCKING — ABSOLUTELY FORBIDDEN.** No \`page.route\`, \`route.fulfill\`, \`route.abort\`, \`routeFromHAR\`, MSW/\`setupServer\`, \`vi.mock\`/\`jest.mock\`. Hit the REAL running backend. Mocking proves nothing about whether the bug is fixed.
- **REPRODUCE THE EXACT REPORTED SCENARIO**, then assert the CORRECT behavior. E.g. if the report is "the /profile search returns empty for a valid same-day date range + name", the test must: navigate to /profile, create your OWN data that should match, submit that exact filter combination, and ASSERT your matching rows appear (the result is NOT empty). Observe the real DOM/result, not a toast.
- **If the bug is STILL present, leave the test RED — do NOT weaken assertions to make it pass. A green test that doesn't actually reproduce the reported scenario is a LIE.**
- baseURL is set in playwright.config.ts — use relative navigation (page.goto('/...')).
- ${e2eViewportRule()}
${
  authConfigured
    ? `- This app requires login. Read .mycl/auth.json and replicate the login flow from ${smokeRel} BEFORE reproducing the bug.`
    : `- No login credentials configured (.mycl/auth.json placeholder/missing). If the bug is behind login, the test may stop at the login wall — still write the most meaningful reproduction you can.`
}

IF YOU CANNOT REPRODUCE OR CANNOT REALLY TEST:
- If you genuinely cannot locate the involved page/route/data seeding, OR cannot verify against the REAL backend without mocking, DO NOT fabricate a test and DO NOT write the file. End your turn with a short plain-text explanation. The absence of the file signals "could not verify" — far better than a fake pass.

RATIONALIZATIONS → REBUTTALS:
- "I'll mock the API for reliability." → A mocked API tests your mock, not the fix. FORBIDDEN.
- "The page loaded, so it's probably fine." → Reproduce the EXACT scenario and assert the correct data/behavior.
- "No seed data for this input, I'll assert empty is fine." → Empty may BE the bug. Seed your OWN data that SHOULD match, then assert that your records appear (non-empty). If you cannot get matching data, explain instead of asserting the buggy state as correct.
- "I can't find the selector, I'll guess." → Ground it in code or explain.

APP STRUCTURE (auto-generated snapshot):
${snapshot}

Work: explore with Read/Grep, then Write ${specRel} (or explain why you can't). Use Bash only to inspect; do NOT run the test yourself — MyCL runs it after you finish.`;
}

/**
 * IMPURE: fix iterasyonu sonunda ORİJİNAL buga karşı gerçek-app doğrulaması. verifyFeatureHandler
 * altyapısını reuse eder. pass → bug gerçekten gitti; fail → bug sürüyor (caller re-attempt); cannot_run →
 * dürüst "kanıtlayamadım" (dev server ya da Playwright yok, test üretilemedi, hile koruması, onarım beklentiyi değiştirdi;
 * prompt 186) → caller done DAMGALAMAZ (KATI #4).
 */
export async function runRealAppBugGate(
  marker: RealAppVerifyMarker,
  deps: { state: State; config: MyclConfig; /** Tam geliştirmede niyetten sentezlendi mi (ileti metni; prompt 48). */ synthesized?: boolean },
): Promise<{ result: RealAppGateOutcome; statePatch?: Partial<State>; toolCounts?: Record<string, number> }> {
  const { state, config } = deps;
  emitChatMessage(
    "system",
    deps.synthesized
      ? "🔬 Gerçek uygulama doğrulaması (E2E) — isteğin temel senaryosunu çalışan uygulamada, gerçek arka uçla uçtan uca deniyorum…"
      : "🔬 Gerçek uygulama doğrulaması (E2E) — bildirilen bug gerçekten çözüldü mü, çalışan app'te kontrol ediyorum…",
  );
  // Prompt 284 (deneme 303): sabit süre sözü ("~1-3 dk") ölçülen süreyle (tek yazım ~4,5 dk + koşu) uyuşmuyordu, kalktı; adımın
  // başlangıcı kayıtta. Ad `realapp-verify-` ile başlamaz: o önek açılışta kapının SONUCU olarak okunur (`bootRealAppGateStep`).
  await appendAudit(state.project_root, { ts: Date.now(), phase: VERIFY_PHASE_ID, event: REALAPP_GATE_START_EVENT, caller: "mycl-orchestrator", detail: `synthesized=${deps.synthesized === true} max_calls=${VERIFY_STEP_MAX_CALLS}` });

  // TR bug → EN (main ajan İngilizce çalışır). bug_intent_en verilmişse (tam-develop sentezi, intent_summary zaten
  // İngilizce) çeviriyi ATLA — İngilizceyi TR→EN çevirmeni bozar/no-op yapar.
  let bugEn: string;
  if (marker.bug_intent_en?.trim()) {
    bugEn = marker.bug_intent_en.trim();
  } else {
    try {
      const tr = await translate(config, marker.bug_intent_tr, "tr-to-en");
      bugEn = tr.text.trim() || marker.bug_intent_tr;
    } catch (err) {
      log.warn("verify-feature", "bug-gate translate failed; using TR", err);
      bugEn = marker.bug_intent_tr;
    }
  }

  // Dev server
  const dev = await ensureDevServerAlive(state);
  if (!dev.alive) {
    return { result: { outcome: "cannot_run", reason: "no_dev_server" } };
  }
  if (dev.statePatch?.dev_server_pid && state.dev_server_pid !== dev.statePatch.dev_server_pid) {
    await saveState({ ...state, ...dev.statePatch, updated_at: Date.now() });
  }

  // Playwright + scaffold + auth
  if (state.stack?.startsWith("node-")) {
    const pw = await ensurePlaywrightInstalled(state.project_root, state.stack);
    if (!pw.ok) {
      return { result: { outcome: "cannot_run", reason: "no_playwright" }, statePatch: dev.statePatch };
    }
  }
  let defaultPort = 5173;
  let devCommand: string | null = null;
  try {
    const profile = state.stack ? await loadProfile(state.stack) : null;
    if (profile?.default_port) defaultPort = profile.default_port;
    devCommand = profile?.commands?.dev ?? null;
  } catch {
    /* default */
  }
  // Yükseltme/taşıma notu (hangi dosyalar taşındı, hangi testler artık Faz 16'da koşmuyor) yalnız dosyalar
  // değiştiğinde üretilir; bu yol ilk çağıran olabilir → görünür bas (sessiz davranış değişikliği yok).
  const scaffold = await ensurePlaywrightScaffold(state.project_root, defaultPort, devCommand);
  if (scaffold.action === "scaffolded" || scaffold.action === "failed") {
    emitChatMessage("system", `${scaffold.ok ? "✅" : "❌"} ${scaffold.message}${scaffold.error ? ` (${scaffold.error.slice(0, 120)})` : ""}`);
  }
  await ensureAuthTemplate(state.project_root);
  const pre = await assessPhase16Verification(state.project_root);
  const authConfigured = pre.authStatus === "configured";
  // Prompt 249: doğrulama ve onarım ajanlarının araç çağrısı sayıları (akış sonu satırına; süre çağıranda ölçülür).
  const toolCounts: Record<string, number> = {};

  // ÇEKİRDEK: kurulum-sonrası codegen + guard + koşum ORTAK — verifyIntentAgainstApp'e taşındı (Full Test işlevsel
  // doğrulama da AYNI çekirdeği kullanır). authConfigured yukarıda hesaplandı → tekrar hesaplanmasın diye geç.
  const core = await verifyIntentAgainstApp(bugEn, {
    state,
    config,
    authConfigured,
    context: { rootCause: marker.root_cause_tr, fixLabel: marker.fix_label, acceptanceCriteria: await approvedAcceptanceCriteria(state) },
    slugPrefix: "bug",
    // Prompt 230: test adı istek başına benzersiz. Prompt 232: kuyruğa dönüp yeniden başlayan işte ilk denemenin damgası (aynı
    // işin denemeleri aynı dosyaya yazar).
    requestTs: requestIdentityOf(state).ts,
    toolCounts,
  });
  return { result: core.result, statePatch: dev.statePatch, toolCounts };
}

/**
 * IMPURE ÇEKİRDEK (YZLLM 2026-07-22): bir NİYETİ (bug repro VEYA özellik davranışı) çalışan uygulamada gerçek
 * (mock'suz) Playwright E2E ile doğrular — dev-server + Playwright'ın ZATEN kurulu olduğunu varsayar (caller
 * kurar). runRealAppBugGate (bug) ve Full Test işlevsel doğrulama (her özellik) AYNI çekirdeği kullanır → tek
 * kaynak. `emitChatMessage` ÇAĞIRMAZ (Full Test emitter-bağımsız; ilerleme onProgress'ten gider). snapshot/
 * authConfigured verilmezse hesaplar (Full Test bir kez üretip N kez paylaşır → maliyet). signal ile özellikler-
 * arası iptal (codegen/test öncesi kontrol). Dönüş cannot_run nedenleri: codegen_failed | not_found | error(abort).
 */
export async function verifyIntentAgainstApp(intentEn: string, deps: VerifyIntentDeps): Promise<{ result: RealAppGateOutcome }> {
  const budget: VerifyCallBudget = { left: VERIFY_STEP_MAX_CALLS, prior: new Map(), clean: new Map(), track: { hits: new Set(), seen: [] } };
  const out = await verifyIntentCore(intentEn, deps, budget);
  await sweepInsecureVerifySpecs(deps.state.project_root, budget.prior, budget.clean);
  return out;
}

/**
 * Prompt 284 (deneme 303): gerçek uygulama doğrulaması adımının (ilk yazım, koruma ve bağ yeniden yazımları, onarım turları, bağımsız
 * yazımlar) toplam model çağrısı sınırı. Bugüne kadar adımın toplam sınırı yoktu (en kötü 7 çağrı, çağrı başına 30 dk); tek yazım ~4,5 dk.
 * Sınır dolunca çağrı yapılmaz, `{ kind: "failed" }` döner: her çağrı yeri bunu bugünkü "yazım tutmadı" yolu gibi işler, adım hakları
 * tükenmiş gibi biter. Düşen bir koşu varsa sonuç o koşunun kanıtlı düşüşüdür (sıralı onarım: Faz 16 dönüşü, hata analizi); koşu yoksa
 * ya da son koşu yeşilse bugünkü "kanıtlanamadı" sonucu. Kanıtsız düşüş (sahte kırmızı) üretilmez.
 */
export const VERIFY_STEP_MAX_CALLS = 5;
/** Olay adı (prompt 284): adım model çağrısı sınırına ulaştı, bir çağrı yapılmadı (`calls=<n> refused`). */
export const VERIFY_CALL_CAP_EVENT = "verify-call-cap";
/** Olay adı (prompt 284): gerçek uygulama doğrulaması başladı. `realapp-verify-` öneki kapı SONUCU için ayrılmıştır. */
export const REALAPP_GATE_START_EVENT = "realapp-gate-start";

interface VerifyCallBudget {
  left: number;
  /** Prompt 285: adımın doğrulama dosyalarının adım başındaki içeriği ("" = yoktu) ve bulgusuz taranan (temiz ya da taranamayan) içerikleri; adım sonu süpürmesi. */
  prior: Map<string, string>;
  clean: Map<string, string>;
  /** Prompt 294: adımda düşen tarama kuralları ve bütün bulgu satırları (tekrar olayı, sonraki yazımın olgusu). */
  track: { hits: Set<string>; seen: string[] };
}

type VerifyIntentDeps = {
  state: State;
  config: MyclConfig;
  snapshot?: string;
  authConfigured?: boolean;
  context?: VerifyContext;
  slugPrefix?: string;
  /** Prompt 230: istek damgası; verilirse test adına girer (`verifySpecSlug`), verilmezse ad bugünkü gibi. */
  requestTs?: number;
  signal?: AbortSignal;
  /** Prompt 249: verilirse doğrulama ve onarım ajanlarının araç çağrıları ada göre sayılır (denetim satırı). */
  toolCounts?: Record<string, number>;
};

async function verifyIntentCore(intentEn: string, deps: VerifyIntentDeps, budget: VerifyCallBudget): Promise<{ result: RealAppGateOutcome }> {
  const { state, config, signal } = deps;
  const aborted = (): boolean => signal?.aborted === true;
  if (aborted()) return { result: { outcome: "cannot_run", reason: "aborted" } };

  const snapshot = deps.snapshot ?? (await buildCodebaseSnapshot(state.project_root));
  const authConfigured =
    deps.authConfigured ??
    (await assessPhase16Verification(state.project_root)).authStatus === "configured";
  const layout = await resolveE2eLayout(state.project_root);
  const slug = await resolveVerifySpecSlug(state.project_root, layout, deps.slugPrefix ?? "verify", intentEn, deps.requestTs);
  const specRel = e2eSpecPath(layout, slug);
  const specAbs = join(state.project_root, specRel);
  for (const f of [specRel, e2eSpecPath(layout, `${slug}-independent`)]) budget.prior.set(f, await safeRead(join(state.project_root, f)));
  const toolCtx: ToolContext = { project_root: state.project_root };
  // Prompt 211: gerçek uygulama doğrulaması kodu DENETLER → inceleme iş türü (güçlü sınıf); kodu yazan dengeli modelden ayrı.
  const modelId = selectModelForTask("review", config.selected_models.model_tiers).modelId;
  const apiKey = config.api_keys.main;
  // Prompt 294: yazar tarama kurallarını yazmadan önce bilir (ilk yazım ve bu istemi kullanan bütün yeniden yazımlar).
  const sysPrompt = buildBugGateSystemPrompt(intentEn, slug, snapshot, authConfigured, deps.context ?? {}, layout) + (await writerScanNote(state.project_root, specRel));

  // Test üretimi
  await clearHistory(state.project_root, VERIFY_PHASE_ID);
  const codegenOutcome = await runCodegen(
    sysPrompt,
    `Write the Playwright E2E test that reproduces this scenario and proves the behavior is correct: ${intentEn}. Target file: ${specRel}.`,
    { state, config, modelId, apiKey, toolCtx, toolCounts: deps.toolCounts, budget },
  );
  if (codegenOutcome.kind === "failed" || codegenOutcome.kind === "aborted") {
    // aborted ≠ üretim hatası (MAHKEME 2026-07-24): iptal/kesinti "uygulanamaz" ile ASLA karışmasın.
    return { result: { outcome: "cannot_run", reason: codegenOutcome.kind === "aborted" ? "aborted" : "codegen_failed" } };
  }
  if (!(await fileExists(specAbs))) {
    // Ajan senaryoyu bulamadı/üretemedi → dürüst "kanıtlayamadım" (sahte-yeşil DEĞİL).
    return { result: { outcome: "cannot_run", reason: "not_found" } };
  }

  // Mock-guard (2 deneme) — mock'lu test gerçek doğrulama değil.
  let specContent = await safeRead(specAbs);
  if (containsMocking(specContent)) {
    if (aborted()) return { result: { outcome: "cannot_run", reason: "aborted" } };
    await clearHistory(state.project_root, VERIFY_PHASE_ID);
    await runCodegen(
      sysPrompt +
        `\n\nYOUR PREVIOUS ATTEMPT USED MOCKING — FORBIDDEN. Rewrite ${specRel} with NO mocking: reproduce the scenario against the real backend and assert the correct behavior.`,
      `Rewrite ${specRel} — NO mocking, real backend reproduction of: ${intentEn}.`,
      { state, config, modelId, apiKey, toolCtx, toolCounts: deps.toolCounts, budget },
    );
    specContent = await safeRead(specAbs);
    if (containsMocking(specContent)) {
      // Ajan mock'ta ISRAR etti — sahte-yeşil sinyali (MAHKEME 2026-07-24): "uygulanamaz" sayılamaz.
      return { result: { outcome: "cannot_run", reason: "guard_tripped" } };
    }
  }

  // Substance-guard (MAHKEME BULGU 2, tek deneme): boş/atlanmış test yeşil geçse de HİÇBİR ŞEY doğrulamaz →
  // sahte-pass. Assertion içeren gerçek bir test iste; hâlâ vacuous ise → cannot_run (doğrulayamadım).
  if (!containsMocking(specContent) && !hasSubstantiveTest(specContent)) {
    if (aborted()) return { result: { outcome: "cannot_run", reason: "aborted" } };
    await clearHistory(state.project_root, VERIFY_PHASE_ID);
    await runCodegen(
      sysPrompt +
        `\n\nYOUR PREVIOUS ATTEMPT WAS VACUOUS — it had no real assertion (missing expect(...) or used test.skip/test.fixme). A test that asserts nothing proves nothing. Rewrite ${specRel} so it reproduces the scenario and asserts the CORRECT behavior with at least one concrete expect(...). No skipped tests.`,
      `Rewrite ${specRel} with a real assertion (expect) reproducing: ${intentEn}.`,
      { state, config, modelId, apiKey, toolCtx, toolCounts: deps.toolCounts, budget },
    );
    specContent = await safeRead(specAbs);
    if (containsMocking(specContent) || !hasSubstantiveTest(specContent)) {
      // Vacuous/mock ısrarı — sahte-yeşil sinyali (MAHKEME 2026-07-24) → guard_tripped (SERT).
      return { result: { outcome: "cannot_run", reason: "guard_tripped" } };
    }
  }

  // Prompt 282: her beklenti onaylı bir ölçüte bağlı olmalı (yapıyla); bağsız test koşmadan reddedilir, bir kez yeniden yazdırılır,
  // yine bağsızsa olgusuyla bağımsız yazıma gider. Düşüş test hatası sayılırsa (`classifyVerifyFailure`) da aynı yol.
  const acs = deps.context?.acceptanceCriteria ?? [];
  const gen = { state, config, modelId, apiKey, toolCtx, toolCounts: deps.toolCounts, budget };
  // Prompt 294: her bağımsız yazım yolu adımın bütün tarama bulgularını da alır (yalnız sonuncusu değil).
  const withSeen = (facts: string[]) => (budget.track.seen.length > 0 ? [...new Set([...facts, securityFact(budget.track.seen)])] : facts);
  const rewrite = (facts: string[]) => independentRealAppRewrite({ state, intentEn, slug, layout, snapshot, authConfigured, facts: withSeen(facts), clean: budget.clean, track: budget.track, codegen: (s, u) => runCodegen(s, u, gen) });
  const bound = await ensureAcBound(state.project_root, specAbs, acs, (note) => runCodegen(sysPrompt + note, `Rewrite ${specRel}: every assertion in a test named after the approved criterion it proves, for: ${intentEn}.`, gen));
  if (bound.length > 0) return { result: (aborted() ? null : await rewrite([unboundFact(bound)])) ?? { outcome: "cannot_run", reason: "guard_tripped" } };
  // Prompt 285: Faz 13 kurallarıyla tarama; bulguyu yazan yol bir kez düzeltir. Kalırsa (ya da düzeltme bağı bozduysa) dosya silinir ve
  // olgusuyla bağımsız yazıma gidilir.
  const sec = await ensureSecureSpec(state.project_root, specRel, (note) => runCodegen(sysPrompt + note, `Rewrite ${specRel} without the code the security scan flagged, for: ${intentEn}.`, gen), budget.clean, budget.track);
  const rebound = sec.rewritten && sec.findings.length === 0 ? acBindingErrors(await safeRead(specAbs), new Set(acs.map((a) => a.id))) : [];
  if (sec.findings.length > 0 || rebound.length > 0) {
    await rm(specAbs, { force: true });
    return { result: (aborted() ? null : await rewrite([sec.findings.length > 0 ? securityFact(sec.seen) : unboundFact(rebound)])) ?? { outcome: "cannot_run", reason: "guard_tripped" } };
  }

  // Çalıştır (+ en çok VERIFY_REPAIR_MAX_ROUNDS onarım turu, prompt 179: selector/assertion gerçek uygulamaya göre, her tur en son
  // koşunun çıktısıyla)
  if (aborted()) return { result: { outcome: "cannot_run", reason: "aborted" } };
  const firstRun = await runGeneratedTest(state.project_root, specRel);
  // Prompt 177: İLK onarım turundan önceki içerik — onarım beklenti kaybettirdiyse yeşil "pass" sayılmaz (ara turlarla değil, son
  // içerikle karşılaştırılır).
  let beforeRepair: string | null = null;
  if (!firstRun.ok && !aborted()) beforeRepair = await safeRead(specAbs);
  const loop = await runRepairRounds({
    first: firstRun,
    aborted,
    repair: async (latest, n) => {
      await clearHistory(state.project_root, VERIFY_PHASE_ID);
      await runCodegen(
        sysPrompt +
          repairRoundNote(n) +
          // Prompt 131: test iki kez koşar; ikinci koşudaki çakışma test VERİSİNİN düzeltilmesini ister (seçici değil).
          `\n\nPREVIOUS RUN FAILED:\n${buildRepairContext(latest)}\nFix ONLY selectors/assertions/navigation that are wrong about the app, or test data that breaks the data rules (a re-run or parallel run collides) — do NOT weaken the correctness assertion.` +
          appBugInstruction(specRel),
        `Fix the test at ${specRel} (selectors or test data only, keep the correctness assertion intact) for: ${intentEn}.`,
        { state, config, modelId, apiKey, toolCtx, toolCounts: deps.toolCounts, budget },
      );
    },
    rerun: () => runGeneratedTest(state.project_root, specRel),
    specAbs,
  });
  const run = loop.run;
  const rounds = (result: RepairRoundsResult) => recordRepairRounds(state.project_root, loop.rounds, result, specRel, loop.stop);

  // MAHKEME (2026-07-22, sahte-yeşil merceği): iptal ORTADA geldiyse (kullanıcı Full Test'i durdurdu) ve koşum
  // başarısız bittiyse, onarım turları `aborted()` yüzünden başlamadı ya da sürmedi → bu bir GERÇEK bug değil.
  // `fail` dönersek kullanıcının KENDİ iptali özelliği "bozuk" damgalar + sahte fix işi üretir (sahte-kırmızı,
  // Ümit'in nefret ettiği yanlış-pozitif). Dürüst "kanıtlayamadım" → cannot_run (verdict'i düşürmez).
  if (!run.ok && aborted()) {
    await rounds("aborted");
    return { result: { outcome: "cannot_run", reason: "aborted" } };
  }

  if (run.ok) {
    // MAHKEME BULGU 2: selector-fix tamiri assertion'ı zayıflatmış / testi atlamış olabilir → yeşil "pass" YALAN.
    // Final spec'i tazeleyip mock/substance'ı SON KEZ doğrula; kırıksa pass DEĞİL cannot_run (dürüst kanıtlayamadım).
    const finalSpec = await safeRead(specAbs);
    if (containsMocking(finalSpec) || !hasSubstantiveTest(finalSpec)) {
      // YEŞİL koşumdan SONRA hile yakalandı (MAHKEME BULGU 2) — en kritik sahte-yeşil sinyali → guard_tripped.
      await rounds("guard_tripped");
      return { result: { outcome: "cannot_run", reason: "guard_tripped" } };
    }
    // Prompt 177: "seçiciyi düzelt, beklentiyi koru" yalnız talimattı. Onarım beklenti kaybettirdiyse (expect sayısı ya da
    // eşleştirici azaldı) yeşil, gevşetilmiş testin yeşilidir → dürüst "kanıtlayamadım".
    const lost = beforeRepair !== null ? repairExpectationLoss(beforeRepair, finalSpec, specRel) : [];
    if (lost.length > 0) {
      await appendAudit(state.project_root, {
        ts: Date.now(),
        phase: VERIFY_PHASE_ID,
        event: VERIFY_REPAIR_WEAKENED_EVENT,
        caller: "mycl-orchestrator",
        detail: `${specRel}: ${lost.join(", ")}`.slice(0, 300),
      });
      await rounds("weakened");
      // Prompt 186: neden ayrı (hile koruması değil) — kullanıcıya "test koştu, geçti ama onarım beklentiyi değiştirdi" yazılır.
      // Prompt 278: "kanıt sayılmadı" son durum değil — onarımı yapmayan ayrı bir ajan çağrısı ölçütlerden yeni test yazar, bir kez koşar.
      const independent = aborted() ? null : await independentRealAppRewrite({ state, intentEn, slug, layout, snapshot, authConfigured, facts: withSeen([]), clean: budget.clean, track: budget.track, codegen: (s, u) => runCodegen(s, u, { state, config, modelId, apiKey, toolCtx, toolCounts: deps.toolCounts, budget }) });
      return { result: independent ?? { outcome: "cannot_run", reason: "repair_changed_expectation", repairLoss: lost } };
    }
    // Prompt 285: onarım turu dosyayı değiştirdiyse geçen içerik de taranır; bulguda dosya silinir, olgusuyla bağımsız yazım.
    const late = beforeRepair !== null ? await securityFindingsOf(state.project_root, specRel, "repaired", budget.clean, budget.track) : [];
    if (late.length > 0) {
      await rounds("pass");
      await rm(specAbs, { force: true });
      return { result: (aborted() ? null : await rewrite([securityFact(budget.track.seen)])) ?? { outcome: "cannot_run", reason: "guard_tripped" } };
    }
    await rounds("pass");
    return { result: { outcome: "pass" } };
  }
  await rounds("fail");
  const verdict = classifyVerifyFailure(run.output, acs);
  if (verdict.kind === "test" && !aborted()) {
    const independent = await rewrite(verdict.facts);
    if (independent) return { result: independent };
  }
  // Prompt 172 (koşu 151): zaman aşımında hangi adımda beklendiği kayıtta yoktu; koşuların ham çıktısı ve Playwright'ın hata
  // bağlamı kanıt dosyasına yazılır, bekleyen adım ayrı alanda taşınır. Özet (`failSnippet`) aynen.
  const ev = await writeRealAppFailEvidence({
    projectRoot: state.project_root,
    requestTs: deps.requestTs ?? state.iteration_started_at, // prompt 232: gerçek uygulama doğrulamasında isteğin damgası
    slug,
    // Prompt 179: bütün koşular (`first run`, `run after repair 1..N`).
    runs: loop.runs,
    appBugDiagnosis: loop.diagnosis,
  });
  return {
    result: {
      outcome: "fail",
      failSnippet: extractFailSnippet(run.output),
      waitingStep: extractWaitingStep(run.output) ?? WAITING_STEP_UNKNOWN,
      ...("path" in ev ? { evidencePath: ev.path } : { evidenceError: ev.error }),
      ...(loop.diagnosis ? { appBugDiagnosis: loop.diagnosis } : {}),
    },
  };
}

/** Prompt 172: bekleyen adım bulunamadığında yazılan metin (tahmin yok). */
export const WAITING_STEP_UNKNOWN = "bekleyen adım çıktıdan okunamadı";
/** Prompt 172: kanıt dosyasında koşu başına tutulan son karakter sayısı ve hata bağlamının baştan alınan bölümü. */
export const EVIDENCE_RUN_MAX_CHARS = 20_000;
export const EVIDENCE_CONTEXT_MAX_CHARS = 3_000;

/**
 * SAF (prompt 172): Playwright çıktısında beklenen adım — kod çerçevesinin `>` işaretli kaynak satırı, yoksa çağrı günlüğünün
 * "waiting for …" satırı; ikisi de yoksa null (çağıran `WAITING_STEP_UNKNOWN` yazar). Uydurma yok.
 */
export function extractWaitingStep(output: string): string | null {
  const lines = stripAnsi(output).split("\n").map((l) => l.trim());
  const frame = lines.find((l) => /^>\s*\d+\s*\|/.test(l));
  if (frame) return frame.slice(0, 300);
  const waiting = lines.find((l) => /^-\s*waiting for\b/.test(l));
  return waiting ? waiting.slice(0, 300) : null;
}

/**
 * SAF (prompt 172): çıktıdaki "Error Context: <yol>" — proje köküne göre çözülür; kök dışındaysa reddedilir. Yoksa null.
 */
export function errorContextPath(
  output: string,
  projectRoot: string,
): { ok: true; abs: string; rel: string } | { ok: false; raw: string; reason: string } | null {
  const m = /Error Context:\s*(.+?)\s*$/m.exec(stripAnsi(output));
  if (!m) return null;
  const raw = m[1]!.trim();
  const abs = resolve(projectRoot, raw);
  const rel = relative(projectRoot, abs);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return { ok: false, raw, reason: "proje kökü dışında" };
  return { ok: true, abs, rel };
}

/** SAF (prompt 172): kanıt dosyasının metni — koşu başına son `EVIDENCE_RUN_MAX_CHARS`, hata bağlamının başı. */
export function buildFailEvidence(p: {
  runs: ReadonlyArray<{ label: string; output: string }>;
  waitingStep: string;
  context: { rel: string; text: string } | { note: string } | null;
  /** Prompt 206: doğrulama ajanının kök neden teşhisi; yalnız varken ayrı bölüm. */
  appBugDiagnosis?: string;
}): string {
  const parts = [`# Real-app verification failure\n\nWaiting step: ${p.waitingStep}\n`];
  if (p.appBugDiagnosis) parts.push(`## Verification agent diagnosis (app bug, test is correct)\n\n${p.appBugDiagnosis}\n`);
  for (const r of p.runs) {
    const out = stripAnsi(r.output);
    const cut = out.length > EVIDENCE_RUN_MAX_CHARS ? `[first ${out.length - EVIDENCE_RUN_MAX_CHARS} chars cut]\n` : "";
    parts.push(`## Output — ${r.label}\n\n\`\`\`\n${cut}${out.slice(-EVIDENCE_RUN_MAX_CHARS)}\n\`\`\`\n`);
  }
  if (p.context === null) parts.push("## Error context\n\nNo \"Error Context\" path in the output.\n");
  else if ("note" in p.context) parts.push(`## Error context\n\n${p.context.note}\n`);
  else parts.push(`## Error context — ${p.context.rel} (first ${EVIDENCE_CONTEXT_MAX_CHARS} chars)\n\n${p.context.text.slice(0, EVIDENCE_CONTEXT_MAX_CHARS)}\n`);
  return parts.join("\n");
}

/**
 * Prompt 172: düşen doğrulamanın kanıt dosyası `.mycl/traces/realapp-fail-<istek>-<zaman>-<senaryo>.md`. Son koşunun "Error
 * Context" dosyası proje içindeyse başı eklenir; okunamazsa ya da proje dışındaysa bu dosyaya yazılır. Dönen yol proje köküne
 * göreli; yazılamazsa nedeni (çağıran görünür not yazar).
 */
export async function writeRealAppFailEvidence(p: {
  projectRoot: string;
  requestTs: number | undefined;
  slug: string;
  runs: ReadonlyArray<{ label: string; output: string }>;
  now?: number;
  appBugDiagnosis?: string;
}): Promise<{ path: string } | { error: string }> {
  const last = p.runs[p.runs.length - 1]?.output ?? "";
  const cp = errorContextPath(last, p.projectRoot);
  let context: { rel: string; text: string } | { note: string } | null = null;
  if (cp && cp.ok) {
    context = await readFile(cp.abs, "utf-8")
      .then((text) => ({ rel: cp.rel, text }))
      .catch((e: unknown) => ({ note: `Error context ${cp.rel} could not be read: ${String(e).slice(0, 200)}` }));
  } else if (cp) {
    context = { note: `Error context path ${cp.raw} rejected: outside the project root.` };
  }
  const text = buildFailEvidence({
    runs: p.runs,
    waitingStep: extractWaitingStep(last) ?? WAITING_STEP_UNKNOWN,
    context,
    ...(p.appBugDiagnosis ? { appBugDiagnosis: p.appBugDiagnosis } : {}),
  });
  const name = `realapp-fail-${p.requestTs ?? 0}-${p.now ?? Date.now()}-${p.slug.slice(0, 60)}.md`;
  const rel = join(".mycl", "traces", name);
  try {
    await mkdir(join(p.projectRoot, ".mycl", "traces"), { recursive: true });
    await writeFile(join(p.projectRoot, rel), text, "utf-8");
    return { path: rel };
  } catch (e) {
    log.warn("verify-feature", "doğrulama kanıt dosyası yazılamadı", e);
    return { error: String(e).slice(0, 200) };
  }
}

/**
 * SAF (prompt 172): düşüşün işe ve sonraki denemeye giden notu — özet + bekleyen adım + kanıt dosyası (ya da yazılamadığı).
 */
export function realAppFailNote(r: {
  failSnippet: string;
  waitingStep?: string;
  evidencePath?: string;
  evidenceError?: string;
  appBugDiagnosis?: string;
}): string {
  const evidence = r.evidencePath
    ? ` | kanıt dosyası (Read ile okunabilir): ${r.evidencePath}`
    : r.evidenceError
      ? ` | kanıt dosyası yazılamadı: ${r.evidenceError.slice(0, 120)}`
      : "";
  // Prompt 206: teşhis varken hata özetinin payı 600 → 300; teşhisin ilk 600 karakteri özetten hemen sonra gelir, böylece 1500
  // sınırında (çağıranın `lastFailMax`) kesilmez (önek + 300 + teşhis ≈ 1000 karakter).
  const diagnosis = r.appBugDiagnosis
    ? ` | doğrulama ajanının teşhisi (uygulama hatası): ${r.appBugDiagnosis.replace(/\s+/g, " ").slice(0, 600)}`
    : "";
  const snippet = r.failSnippet.slice(0, diagnosis ? 300 : 600);
  return `${snippet}${diagnosis} | bekleyen adım: ${r.waitingStep ?? WAITING_STEP_UNKNOWN}${evidence}`;
}

interface CodegenDeps {
  state: State;
  config: MyclConfig;
  modelId: string;
  apiKey: string;
  toolCtx: ToolContext;
  /** Prompt 249: verilirse ajanın araç çağrıları ada göre buraya sayılır (yazma, MyCL'in kanıt süzgecinden geçenler). */
  toolCounts?: Record<string, number>;
  /** Prompt 284: gerçek uygulama doğrulaması adımının kalan model çağrısı hakkı; dolunca çağrı yapılmaz (`VerifyCallCapError`). */
  budget?: VerifyCallBudget;
}

/**
 * SAF (prompt 72; koşu 59): doğrulama ajanının sistem yönergesi + yönetilen uygulama yönergesi (gate-autofix ile aynı metin:
 * çalışan uygulamaya istek atabilir; sunucu başlatma, durdurma, süreç öldürme yok). Koşu 59'da arka uç ölüyken ajan kendi
 * geliştirme sunucusunu açtı (`nohup npm run dev &`): port çakışması, ikinci arka uç, yetim süreç. Yanıt vermeyen uygulama
 * bulgudur, ajanın onaracağı şey değil.
 */
export function verifyAgentSystemPrompt(systemPrompt: string, appUrl: string | null): string {
  return (
    `${systemPrompt}\n\n${managedAppInstruction(appUrl)}\n` +
    "- If the app does not respond, report that as a finding in your result text; do NOT start a server yourself."
  );
}

async function runCodegen(
  systemPrompt: string,
  initialUserMessage: string,
  deps: CodegenDeps,
): Promise<CodegenOutcome> {
  if (deps.budget) {
    if (deps.budget.left <= 0) {
      await appendAudit(deps.state.project_root, { ts: Date.now(), phase: VERIFY_PHASE_ID, event: VERIFY_CALL_CAP_EVENT, caller: "mycl-orchestrator", detail: `calls=${VERIFY_STEP_MAX_CALLS} refused` });
      return { kind: "failed", reason: "verify step model call cap" };
    }
    deps.budget.left--;
  }
  const controller = createCodegenBackend({
    tag: "verify-feature",
    phaseId: VERIFY_PHASE_ID,
    state: deps.state,
    config: deps.config,
    systemPrompt: verifyAgentSystemPrompt(systemPrompt, managedAppUrl()),
    modelId: deps.modelId,
    apiKey: deps.apiKey,
    initialUserMessage,
    tools: TOOLS_CODEGEN as unknown as ToolDef[],
    allowed_tool_names: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
    toolContext: deps.toolCtx,
    betas: deps.config.claude_code_flags.betas,
    // ZAMAN-KAYBI PLANI (YZLLM 2026-07-07): SDK tur-bütçesi (CLI backend zaten wall-clock ile sınırlar).
    softTurnBudget: 25,
    maxTurns: 50,
    budgetNudge:
      "⚠ TURN BUDGET: Conclude the verification now with your current findings; do not open new directions or refactors.",
    ...(deps.toolCounts ? { observer: toolCountObserver(deps.toolCounts) } : {}),
  });
  const outcome = await controller.run();
  log.info("verify-feature", "codegen outcome", { kind: outcome.kind });
  return outcome;
}

/** SAF (prompt 249): araç çağrısını ada göre sayan gözlemci (kayıt dışında yan etkisi yok). */
export function toolCountObserver(counts: Record<string, number>): (ctx: { tool_use: { name: string } }) => Promise<void> {
  return async (ctx) => {
    counts[ctx.tool_use.name] = (counts[ctx.tool_use.name] ?? 0) + 1;
  };
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Hata özetinin üst sınırları (prompt 87: 6 satır / 500 karakterden yükseltildi). */
const FAIL_SNIPPET_MAX_LINES = 8;
const FAIL_SNIPPET_MAX_CHARS = 800;
/** En çok bu kadar seçici satırı (çağrı günlüğü + kod çerçevesi) tutulur; gerisi hata satırlarına kalır. */
const FAIL_SNIPPET_MAX_SELECTOR_LINES = 4;

/**
 * Prompt 87 (koşu 70): Playwright'ın düşen seçiciyi söyleyen satırları — çağrı günlüğünün `- waiting for …` satırı ve kod
 * çerçevesinin `> 19 |   await …` kaynak satırı. Eski süzgeç yalnız hata sözcüklerini aldığı için bunlar atılıyordu;
 * zaman aşımında düşen alan ne denetimde ne sohbette ne de onarma girdisinde görünüyordu.
 */
const isSelectorLine = (l: string): boolean => /^-\s*waiting for\b/.test(l) || /^>\s*\d+\s*\|/.test(l);

/**
 * SAF: Playwright çıktısından kısa hata özeti (denetim, sohbetteki hata özeti, işin `last_fail`'i ve onarma girdisi).
 * Hata satırları (error/expect/✘/×/fail/timeout/not found) ve seçici satırları; çıktı sırası korunur, ilk hata satırı
 * (ör. sıkı kip ihlali) başta kalır. Sınır aşılırsa önce sondaki hata satırları atılır — seçici satırları sınır yüzünden düşmez.
 */
export function extractFailSnippet(output: string): string {
  const lines = output.split("\n").map((l) => l.trim()).filter(Boolean);
  const indexed = lines.map((l, i) => ({ l, i }));
  const sel = indexed.filter((x) => isSelectorLine(x.l)).slice(0, FAIL_SNIPPET_MAX_SELECTOR_LINES);
  const err = indexed.filter((x) => !isSelectorLine(x.l) && /error|expect|✘|×|fail|timeout|not found/i.test(x.l));
  if (sel.length === 0 && err.length === 0) return lines.slice(-6).join("\n").slice(0, FAIL_SNIPPET_MAX_CHARS);
  const pick = [...err.slice(0, Math.max(1, FAIL_SNIPPET_MAX_LINES - sel.length)), ...sel].sort((a, b) => a.i - b.i);
  const text = (): string => pick.map((x) => x.l).join("\n");
  // Karakter sınırı: ilk hata satırı ve seçici satırları korunur, sondaki öteki hata satırları atılır.
  const firstErr = err[0];
  while (text().length > FAIL_SNIPPET_MAX_CHARS) {
    let drop = -1;
    for (let k = pick.length - 1; k >= 0; k--) {
      const x = pick[k]!;
      if (!isSelectorLine(x.l) && x !== firstErr) {
        drop = k;
        break;
      }
    }
    if (drop < 0) break;
    pick.splice(drop, 1);
  }
  return text().slice(0, FAIL_SNIPPET_MAX_CHARS);
}
