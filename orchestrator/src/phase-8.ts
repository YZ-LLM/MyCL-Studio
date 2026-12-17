// phase-8 — TDD Implementation (codegen).
//
// Faz-spesifik: spec.md zorunlu, audit observer test/prod path + bash test cmd
// pattern'lerini izler. Gate (decideTddGate): son sonuç "tdd-green" + MyCL'in son tam koşusu yeşil + sıfır teknik
// borç + (düzeltme kipinde) kırmızı önce; yeşil ölçüsü düzeltme kipi dışında ölçüt adı taşıyan akışta ölçüt
// kapsaması, öteki durumlarda yeşil sonuç olayı sayısı (`greens >= minGreens`).
// tdd_compliance_score state'e patch olarak verilir.
//
// v15.7 (2026-05-27): Dosya header rot düzeltildi (eski "phase-9" yazıyordu).
// Phase8Controller → Phase 8 = TDD.

import { RULE_SUPPRESSION_BAN } from "./agent-language.js";
import { agentFileListSection, frozenFilesOfIteration, phase8Slices, planHasJobFields, sealedStructurePlan, type Phase8Slice, type SealedStructurePlan } from "./structure-plan.js";
import { applyPlannedDeletions, fixDeleteNote, parseDeleteMarkers, type PlannedDeletion } from "./planned-deletion.js";
import { PROJECT_RULES_REL, readProjectRules } from "./project-rules.js";
import { localModelUnavailableReason } from "./ollama.js";
import {
  LOCAL_FALLBACK_EVENT,
  LOCAL_WRITER_RULE,
  localWriterAgentSection,
  productionFiles,
  remoteTakeoverSection,
  runLocalWriter,
  type LocalWriterResult,
} from "./phase-8-local-writer.js";
import { modelCallLog } from "./agent-trace.js";
import { heatGuardNotice, readThermalLevel } from "./heat-guard.js";
import { E2E_UNIQUE_DATA_RULES, PLAIN_TEXT_MATCH_RULE } from "./playwright-setup.js";
import { VERIFY_SECURITY_SCAN_EVENT } from "./verify-feature.js";
import { exec } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative } from "node:path";
import { existsSync } from "node:fs";
import { promisify } from "node:util";
import { appendAudit, appendHandoff, readAuditLog, readAuditLogTail } from "./audit.js";
import { currentSpecPath, currentSpecRelPath } from "./devs-paths.js";
import { readSpecForGate, verifyApprovedSpec } from "./phase-artifacts.js";
import { NEW_TEST_SCAN_PHASES, isMissingCommand, isSpawnEnvFailure, resolveMechanicalCmd, scanFilesForSecurity } from "./base/mechanical-runner.js";
import {
  mutationAttemptDetail,
  mutationFixRequest,
  mutationKey,
  nextCaughtList,
  parseStoredSurvivors,
  probeStrengthenVerdict,
  probeTestValidity,
  probeUnverifiedLine,
  reconcileStoredSurvivors,
  runLineMutations,
  summarizeMutationProbe,
  uniqueMutations,
  unmeasuredLines,
  type LineMutation,
} from "./test-validity.js";
import { adversarialTimingDetail, attemptedRemovals, runAdversarialTester, type AdversarialResult } from "./adversarial-test.js";
import { gateFixReproExemptPhase, trialSkipsPhase9 } from "./resume-decision.js";
import { createCodegenBackend, type CodegenBackend } from "./codegen/backend.js";
import { isClaudeAvailable } from "./codegen/cli-backend.js";
import { backendForRole, type MyclConfig, cliMissingRemedy, isLocalWriterSelected, phase8WriterOf, type Phase8WriterConfig } from "./config.js";
import {
  isTestPath,
  isProdPath,
  isCosmeticFile,
  isFeatureFile,
  isRuntimeProdFile,
} from "./file-classify.js";
import { DENY_SEGMENTS, listProjectFilesStrict } from "./prototype-cache.js";
import { addedLinesSinceRefWithCopies, fileExistsAtRef, getChangedFiles, getChangedLineNumbers, getDiffSinceRef, lineDeltaBetweenTrees, readFileAtRef, snapshotWorkTree, statusChangesSinceIterationBase } from "./git.js";
import { safeEnv } from "./safe-env.js";

const execAsync = promisify(exec);
import { emitChatMessage, emitError, recordTokenUsage } from "./ipc.js";
import {
  snapshotAttemptStart,
  snapshotForFixAttempt,
  restoreSnapshotWithReport,
  restoreSnapshot,
  describeSnapshot,
  peekRollback,
  disarmRollback,
  changedFilesVsSnapshot,
  type FixSnapshot,
} from "./fix-snapshot.js";
import {
  CODE_MAP_REPORT_INSTRUCTION,
  countCodeMapUse,
  looksLikeSecret,
  prepareFromCodeMap,
  recordCodeMapAfterGate,
  removeUnusedPlaced,
  scenarioIdAfterRemoval,
  type PlacedFile,
} from "./code-map.js";
import { decideRevertOrKeep } from "./revert-decision.js";
import { parseFailures, computeRegression, baselineFromRun, regressionVerdict, testNamesLine, type RegressionBaseline } from "./regression-diff.js";
// Prompt 267: istek çapası kuralı tek kaynakta (gerileme koruması). Döngüsel içe aktarma: iki modül de birbirinin işlevini yalnız
// çağrı anında kullanır (modül yüklenirken değil).
import { anchorFor, withRequestAnchor } from "./regression-guard.js";
import {
  readBehaviorBaseline,
  verifyNoUnconsentedRegression,
  acceptRegressionsIntoBaseline,
} from "./behavior-baseline.js";
import { escalatedModelEffort, PHASE8_WRITER_EVENT } from "./escalation.js";
import { modelChoiceLineIfChanged } from "./model-catalog.js";
import { log } from "./logger.js";
import { substitute } from "./template-engine.js";
import type { ToolDef } from "./claude-api.js";
import { commentStartsBefore, resetLastTechDebtFindings, updateLastTechDebtFindings } from "./tech-debt-scanner.js";
import {
  formatGateDebtFinding,
  readAcceptedTechDebtKeys,
  scanGateTechDebt,
  type GateDebtFinding,
  type GateTechDebtScan,
} from "./phase-9-tech-debt.js";
import { isWriteAllowedRel, TOOLS_CODEGEN, type ToolContext } from "./tool-handlers.js";
import { computeChangedScope, requestChangedFiles, resolveWorkBase, workChangedFiles } from "./fix/scope.js";
import type { PhaseDeps } from "./phase-deps.js";
import { defaultStackForLanguage, type PhaseSpec, type RequestedLanguage, type StackId, type State } from "./types.js";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import {
  fixChangedFiles,
  fixHeld,
  installAfterFixIfNeeded,
  integrityFailReason,
  integrityHeadline,
  integrityLines,
  changedFilesSinceFixSnapshot,
  integrityOf,
  measureOldTestLosses,
  measureRequestIntegrity,
  OLD_TEST_FIX_NOTE,
  OLD_TEST_OBSOLETE_MARKER,
  oldTestGuardContext,
  OLD_TEST_DELETED_MARK,
  type IntegrityViolation,
  parseOldTestObsoleteMarkers,
  reportIntegrityGaps,
  reportIntegrityMeasureGaps,
  runGateAutofix,
  supersededVerifyContext,
  testTokenLines,
  type GateAutofixResult,
  type PostFixInstall,
} from "./gate-autofix.js";
import { fmtMin, phaseBudgetExceededNow } from "./phase-budget.js";
import { approvedOldTestLosses, askConsentChoice, askOldTestChangesConsent } from "./behavior-consent-gate.js";
import { normalizeBehaviorSig, parseAcRecords, readBehaviorConsent } from "./behavior-consent.js";
import { restartDevServerSimple, uiBuiltByPipeline } from "./smoke-test.js";
import { realAppStepEligible } from "./mechanical-skip-signal.js";
import { stopActiveDevServer } from "./dev-server-launcher.js";
import { isProcessAliveSync } from "./process-utils.js";
import { probeEntryPage, type ProbedRequest } from "./visual-regression.js";
import { runtimeLinesSince } from "./runtime-error-watcher.js";
import { stripAnsi } from "./strip-ansi.js";
import { devServerCandidates } from "./dev-server-command.js";
import { detectStack, NODE_STACKS, readNodeScripts, redetectStackIfUnknown } from "./intent-router/handlers/command.js";
import { isCompoundShellCommand, loadProfile, profileCoreCommand, resolveCommand, type ProfileCommandKey, type StackProfile } from "./profile-loader.js";

/**
 * Spec.md'nin Acceptance Criteria bölümünden AC sayısını çıkarır. Phase 4
 * spec'i `- **AC1**: ...` formatında yazıyor; satır başı bu kalıba uyan
 * her satır bir AC.
 */
export function countAcceptanceCriteria(acSection: string): number {
  const re = /^\s*-\s+\*\*AC\d+\*\*:/gm;
  const matches = acSection.match(re);
  return matches ? matches.length : 0;
}

/**
 * Keystone ① (kod-analiz 2026-06-07, Cichra+Missions birleşimi): spec.md'den AC ID listesi.
 * SAF — `- **AC3**: ...` satırlarından AC-id'leri çıkarır (countAcceptanceCriteria ile aynı desen, id yakalar).
 */
export function parseAcIds(acSection: string): string[] {
  const re = /^\s*-\s+\*\*(AC\d+)\*\*:/gm;
  const ids: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(acSection)) !== null) ids.push(m[1]);
  return ids;
}

/**
 * Keystone ① — AC→test izlenebilirliği (çalıştırılabilir doğrulama-sözleşmesi). SAF.
 * green-event detail'lerinden AC-id'leri (regex \bAC\d+\b) çıkar; hangi AC kapsandı/kapsanmadı?
 * `tagged=false` → hiçbir green AC-id taşımıyor (worker etiketlemiyor / SDK modu) → caller SESSİZ kalmalı
 * (regresyon/gürültü yok). Etiketleme aktifse kapsanmayan AC'ler görünür kılınır (enforcement DEĞİL, rapor).
 */
export function acCoverage(
  acIds: string[],
  greenDetails: string[],
): { tagged: boolean; covered: string[]; uncovered: string[] } {
  const found = new Set<string>();
  for (const d of greenDetails) {
    const matches = (d ?? "").match(/\bAC\d+\b/g);
    if (matches) for (const id of matches) found.add(id);
  }
  return {
    tagged: found.size > 0,
    covered: acIds.filter((id) => found.has(id)),
    uncovered: acIds.filter((id) => !found.has(id)),
  };
}

// ───────── Kabul ölçütü kapsamasının kesin kanıtı (prompt 177) ─────────
// Koşu kayıtları (veteriner-uzun-140): her istekte `tdd-green | green: AC1,…,AC5` + `phase-8-complete … ölçü=ac-kapsama 5/5`.
// Ölçüt adları ajanın kendi `MYCL_TEST_RESULT` satırıydı; MyCL her ölçütün bir testi olup olmadığına bakmıyordu. Kanıt artık
// test dosyalarıdır: ölçüt adı bu istekte eklenen ya da değişen bir test dosyasında, bir dizede (test ya da grup adı) ya da test
// işlevinin adında yeni geçmeli. Yorumdaki ad sayılmaz (`testTokenLines` yorumu atar, dizeyi tek sözcük tutar).

/** Aralık yazımında açılacak en geniş aralık (daha genişi yazım hatası sayılır, yalnız uçlar alınır). */
const AC_RANGE_MAX = 50;

/**
 * SAF: bir metin parçasındaki kabul ölçütü adları (büyük-küçük harf duyarsız, `AC<n>` biçiminde döner). Aralık açılır:
 * `AC1-AC5`, `AC1–AC5`, `AC1..AC5`, `AC1-5` → AC1…AC5; `AC2, AC4` ayrı ayrı. Tekrarlar korunur (sayım için).
 */
export function acNamesInText(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\bAC(\d+)\b/gi)) out.push(`AC${Number(m[1])}`);
  // Aralık yalnız iki biçimde: ikinci uç da `AC` önekli (`AC1-AC5`, `AC1 – AC5`) ya da boşluksuz yalın sayı (`AC1-5`). "AC3 - 5
  // karakterden kısa ad" gibi açıklaması sayıyla başlayan ad aralık DEĞİLDİR (inceleme bulgusu: AC4, AC5 testsiz kapsanıyordu).
  for (const m of text.matchAll(/\bAC(\d+)(?:\s*(?:-|–|—|\.\.)\s*AC(\d+)|(?:-|–|\.\.)(\d+))\b/gi)) {
    const a = Number(m[1]);
    const b = Number(m[2] ?? m[3]);
    if (b > a && b - a <= AC_RANGE_MAX) {
      // Uçlar yukarıda sayıldı (`AC1-5`te 5 sayılmadı); iç değerler ve önek almamış uç eklenir.
      for (let k = a + 1; k < b; k++) out.push(`AC${k}`);
      if (m[3] !== undefined) out.push(`AC${b}`);
    }
  }
  return out;
}

/**
 * SAF: test kaynağında ölçüt adlarının geçtiği yerler — dizeler (test, grup ve senaryo adları; Python belge dizesi dahil) ve
 * işlev ya da değişken adları (`test_ac1_fee`, `TestAC1Fee`; stack bağımsız: pytest ve Go testleri adı işlev adında taşır).
 * Yorum satırındaki ad sayılmaz.
 */
export function acNamesInTestSource(text: string, rel: string): string[] {
  return acNamesByLine(text, rel).flat();
}

/**
 * SAF: `acNamesInTestSource`in satır satır hâli (dizin 0 = 1. satır). Ad, metinde GEÇTİĞİ satıra yazılır: çok satırlı dizede
 * (şablon dizesi, Python belge dizesi) adın bulunduğu satır. `testTokenLines` çok satırlı dizenin satırını dizenin bittiği satıra
 * yazar (174'ün ölçüsü için yeterli, değiştirilmedi); başlangıç satırı burada satırdaki dizelerin satır sonu sayısından çıkarılır.
 */
export function acNamesByLine(text: string, rel: string): string[][] {
  const rows = testTokenLines(text, rel);
  const out: string[][] = rows.map(() => []);
  const nl = (t: string) => (t.match(/\n/g) ?? []).length;
  rows.forEach((row, i) => {
    let line = i - row.reduce((a, t) => a + nl(t), 0);
    for (const tok of row) {
      const c = tok[0];
      if (c === '"' || c === "'" || c === "`") {
        tok.split("\n").forEach((seg, k) => {
          const at = line + k;
          if (at >= 0 && at < out.length) out[at]!.push(...acNamesInText(seg));
        });
      } else if (/^[A-Za-z_$][\w$]*$/.test(tok) && line >= 0 && line < out.length) {
        for (const m of tok.matchAll(/(?:^|_|(?<=[a-z]))AC(\d+)(?=$|_|[A-Z])/g)) out[line]!.push(`AC${Number(m[1])}`);
        for (const m of tok.matchAll(/(?:^|_)ac(\d+)(?=$|_)/g)) out[line]!.push(`AC${Number(m[1])}`);
      }
      line += nl(tok);
    }
  });
  return out;
}

/**
 * SAF: testini kaynak dosyanın içinde tutan dillerin işareti (Rust `#[test]` / `#[cfg(test)]`, Deno `Deno.test(`). Test yolu
 * deseni (`isTestPath`) bu dosyaları tanımaz; işaret taşıyan değişen kaynak dosyası da kanıt için aranır (stack bağımsız).
 */
export function hasInlineTestMarker(text: string): boolean {
  return /#\[(?:cfg\()?test\)?\]|\bDeno\.test\s*\(/.test(text);
}

export interface AcTestFile {
  rel: string;
  /** Şimdiki içerik (null: silindi). */
  after: string | null;
  /** Bu istekte eklenen ya da değişen satırlar (1'den başlar; istek tabanına göre fark). Yeni dosyada bütün satırlar. */
  added: ReadonlySet<number>;
}

/**
 * SAF (prompt 177): her ölçüt için kesin kanıt — ölçüt adı bir test dosyasının BU İSTEKTE eklenen ya da değişen bir satırında geçiyor
 * (yeni test, ya da var olan testin adı yerinde değiştirildi). Dokunulmamış eski satırdaki ad sayılmaz: ölçüt adları her istekte
 * yeniden başlar, eski bir `AC1` bu isteğin ölçütünü kapsamaz. `searched`: bakılan test dosyaları (iletide gösterilir).
 */
export function acTestEvidence(
  acIds: readonly string[],
  files: readonly AcTestFile[],
): { covered: string[]; uncovered: string[]; searched: string[] } {
  const found = new Set<string>();
  const searched: string[] = [];
  for (const f of files) {
    if (f.after === null) continue;
    searched.push(f.rel);
    acNamesByLine(f.after, f.rel).forEach((names, i) => {
      if (f.added.has(i + 1)) for (const id of names) found.add(id);
    });
  }
  return {
    covered: acIds.filter((id) => found.has(id)),
    uncovered: acIds.filter((id) => !found.has(id)),
    searched,
  };
}

/**
 * Prompt 177 (prompt 195'te ayrıldı): ölçüt kanıtı için bakılacak dosyalar — test yolu desenindeki dosyalar ve içinde test işareti
 * taşıyan kaynak dosyaları; şimdiki içerikleri ve eklenen satırlarıyla. `added` null ise dosyanın bütün satırları eklenmiş sayılır
 * (paralel kümede değişen satırlar okunamadığında birleştirilen dosyaların tamamına bakılır; görünür not çağıranda).
 */
export async function acTestFilesOf(
  root: string,
  rels: readonly string[],
  added: ReadonlyMap<string, ReadonlySet<number>> | null,
): Promise<AcTestFile[]> {
  const files: AcTestFile[] = [];
  for (const rel of rels) {
    // `isTestPath` `.test.mjs`/`.spec.cts` gibi modül uzantılarını tanımaz (node --test projeleri); burada eklenir.
    const test = isTestPath(rel) || /\.(?:test|spec)\.[cm][tj]sx?$/.test(rel);
    if (!test && !isProdPath(rel)) continue;
    const after = await readFile(join(root, rel), "utf-8").catch(() => null);
    // Test yolu deseninde olmayan kaynak dosyası yalnız içinde test işareti varsa aranır (Rust, Deno).
    if (!test && (after === null || !hasInlineTestMarker(after))) continue;
    const lines =
      added === null
        ? new Set<number>(after === null ? [] : after.split("\n").map((_l, i) => i + 1))
        : (added.get(rel) ?? new Set<number>());
    files.push({ rel, after, added: lines });
  }
  return files;
}

/** Kesin kanıtın sonucu: ölçüldü ya da ölçülemedi (neden görünür yazılır, ajanın beyanı kullanılır). */
export type AcFileEvidence =
  | { kind: "ok"; expected: string[]; notExpected: string[]; covered: string[]; uncovered: string[]; searched: string[] }
  | { kind: "unmeasured"; reason: string };

/** Olay adları (prompt 177). */
export const AC_CLAIM_UNBACKED_EVENT = "ac-claim-unbacked";
export const AC_EVIDENCE_UNMEASURED_EVENT = "ac-evidence-unmeasured";
export const AC_NOT_EXPECTED_EVENT = "ac-not-expected";

const acNotesWritten = new Set<string>();

/**
 * Prompt 177: kapsama kanıtının ölçülemediği ya da ölçütün bu istekte beklenmediği notu — istek başına bir kez sohbete ve
 * denetim kaydına (Faz 8 yeniden koşsa da tekrar yazılmaz; ölçünün kendisi her kapıda yeniden yapılır).
 */
async function noteAcEvidenceOnce(root: string, iterTs: number | undefined, event: string, detail: string, chat: string): Promise<void> {
  const key = `${root}|${iterTs ?? 0}|${event}|${detail}`;
  if (acNotesWritten.has(key)) return;
  acNotesWritten.add(key);
  emitChatMessage("system", chat);
  await appendAudit(root, { ts: Date.now(), phase: 8, event, caller: "mycl-orchestrator", detail: detail.slice(0, 300) });
}

/**
 * Prompt 177: davranış onayında kullanıcının "Hayır, dokunma" dediği ölçütler — bu istekte test BEKLENMEZ (ajan o davranışa
 * dokunmamalı). Kayıt ölçütün imzasıyla tutulur (`normalizeBehaviorSig`); spec'teki ölçütlerle imza eşleştirilerek ad bulunur.
 */
export function refusedAcIds(
  specMd: string,
  records: readonly { iteration: number; scope?: string; decision: string; sig: string }[],
  iteration: number,
): string[] {
  const sigs = new Set(
    records
      .filter((r) => r.iteration === iteration && (r.scope ?? "behavior-consent") === "behavior-consent" && r.decision === "no")
      .map((r) => r.sig),
  );
  if (sigs.size === 0) return [];
  return parseAcRecords(specMd)
    .filter((ac) => sigs.has(normalizeBehaviorSig(ac)))
    .map((ac) => ac.id);
}

/** Kapının yeşil ölçüsü: bildirilen kabul ölçütü kapsaması mı, yeşil sonuç olayı sayısı mı. */
export type TddGreenMeasure = "ac-kapsama" | "yeşil-sayısı";

export interface TddGateInput {
  isFixMode: boolean;
  /** Spec'teki kabul ölçütü adları (boş olabilir). */
  acIds: string[];
  acCov: { tagged: boolean; covered: string[]; uncovered: string[] };
  /**
   * Prompt 177: kapsamanın kaynağı. "test-dosyası": bu istekte eklenen ya da değişen test dosyalarındaki ölçüt adları (kesin kanıt;
   * `acTestEvidence`). "beyan" (varsayılan): ajanın `MYCL_TEST_RESULT` satırındaki adlar (SDK kipi ya da istek tabanı yokken).
   */
  acSource?: "test-dosyası" | "beyan";
  /** "test-dosyası" kaynağında bakılan test dosyaları (düşüş iletisinde gösterilir). */
  acSearched?: string[];
  greens: number;
  minGreens: number;
  reds: number;
  lastEvent: string | null;
  finalSuiteRun: boolean;
  techDebtCount: number;
  techDebtPaths: string[];
  /** Kapı anındaki taramanın bulguları (iletide ilk üçü, gerisi sayıyla). */
  techDebtFindings: GateDebtFinding[];
  reproOk: boolean;
  /**
   * Prompt 231: MyCL'in kendi tam koşusu düz kırmızı bittiğinde (regresyon dalı yok) var olan ayrıştırıcının (`parseFailures`)
   * bulduğu düşen test kimlikleri. Doluysa "KIRMIZI" nedeni bunları kendi satırında taşır; boş ya da yoksa metin aynen.
   */
  finalSuiteFailures?: readonly string[];
}

export interface TddGateDecision {
  pass: boolean;
  measure: TddGreenMeasure;
  /** Yeşil ölçüsü tuttu mu (sayım eşiği ya da ölçüt kapsaması — `measure`e göre). */
  greensOk: boolean;
  tddOk: boolean;
  acCoverageOk: boolean;
  /** Kullanıcıya ve `lastFailReason`a giden nedenler (geçerse boş). */
  reasons: string[];
  /** Model gücüyle düzelebilecek kod hatası mı (eskalasyon kararının girdisi; tekrar eden regresyon çağıranda). */
  codeQualityFail: boolean;
  /** Testler gerçekten yeşil ve "kırmızı önce" tatmin mi (oto-kabul güvenliği). */
  suiteGreen: boolean;
  /** 0-100 (yalnız geçişte anlamlı). */
  score: number;
  /** `phase-8-complete` ayrıntısı ve devir özeti için ölçü metni. */
  measureText: string;
}

/**
 * SAF (2026-11-27, ekransız deneme koşusu 18): Faz 8 kapısının son kararı.
 *
 * KANIT: altı kabul ölçütünün altısı tek bir `MYCL_TEST_RESULT: green: AC1,…,AC6` satırıyla bildirildi, MyCL'in
 * kendi son koşusu yeşildi; kapı `greens=2 < minGreens=3` diye "AC coverage yetersiz: 2/3 green" ile düştü.
 * `greens` test sayısı değil, yeşil SONUÇ OLAYI sayısıdır (CLI kipinde: ajanın sonuç satırları + MyCL'in son koşusu);
 * talimat tek koşuda bütün ölçütleri tek satırda bildirmeye izin veriyordu.
 *
 * KURAL: düzeltme kipi DIŞINDA, ölçüt listesi boş değilken ve yeşil olaylar ölçüt adı taşıyorken (`acCov.tagged`),
 * yeşil ölçüsü sayım değil ÖLÇÜT KAPSAMASIDIR: sayım eşiği kapıyı düşürmez; kapsanmayan ölçüt varsa kapıyı
 * `acCoverageOk` düşürür ("testsiz kabul kriterleri" iletisi). Ölçüt adı yoksa, ölçüt listesi boşsa ya da düzeltme
 * kipindeyse sayım eşiği AYNEN (`greens >= minGreens`).
 * Prompt 177: CLI kipinde (düzeltme kipi dışında, ölçüt listesi boş değilken) kapsamanın kaynağı test dosyalarıdır
 * (`acSource: "test-dosyası"`, `acTestEvidence`): ölçüt adı bu istekte yazılan bir testin adında geçmeli; ajanın satırındaki
 * adlar kanıt değildir. Kapsama + MyCL'in kendi son koşusunun yeşil olması (`finalSuiteRun`, son olay yeşil) birlikte kapıyı
 * geçirir. SDK kipinde ve istek tabanı yokken ölçüt adları ajanın bildirimidir (`acSource: "beyan"`, görünür not).
 */
// ───────── Uygulama bütün hâlinde yanıt veriyor mu (2026-11-29, prompt 50) ─────────
// Koşu 50: uygulama Faz 5'te (sunucu dosyası henüz yokken) bir kez başlatıldı, Faz 8 arka ucu yazıp testlerini geçti,
// ama süreç hiç yeniden başlatılmadı ve hiçbir kapı arayüzün API çağrılarını ölçmedi → teslim edilen uygulama tarayıcıda
// çalışmadı (vekil hatası 11 kez kaydedildi, kimse okumadı). Faz 8 geçince MyCL'in başlattığı süreç yeniden başlatılır ve
// giriş sayfasının veri istekleri ölçülür.

/** Ölçümün hazır olmayı bekleme sınırı ve yoklama aralığı (prompt 52; sabit, iletilerde görünür). */
export const APP_READY_WAIT_MS = 30_000;
export const APP_PROBE_INTERVAL_MS = 2_500;

/**
 * SAF (prompt 52): yoklama denemeleri + geçen süre → geç, bekle ya da düş. Son deneme temizse geçer (önceki denemelerin
 * düşüşü — erken ölçümün vekil hatası dahil — sayılmaz); değilse bir sonraki deneme sınırı aşmayacaksa bekle, aşacaksa düş.
 */
export function appProbeStep(p: {
  attempts: readonly { pass: boolean }[];
  elapsedMs: number;
  limitMs: number;
  intervalMs: number;
}): "pass" | "retry" | "fail" {
  const last = p.attempts[p.attempts.length - 1];
  if (last?.pass) return "pass";
  return p.elapsedMs + p.intervalMs <= p.limitMs ? "retry" : "fail";
}

/** Düşüş nedenine giren geliştirme süreci çıktısı: en çok bu kadar son satır, satır başına bu kadar karakter (prompt 52). */
export const DEV_OUTPUT_MAX_LINES = 40;
export const DEV_OUTPUT_MAX_CHARS = 240;

/**
 * SAF (prompt 52): geliştirme sürecinin ham çıktısından düşüş nedenine girecek kuyruk — boş satırlar atılır, son
 * DEV_OUTPUT_MAX_LINES satır, her biri DEV_OUTPUT_MAX_CHARS'ta kırpılır. Sır kalıbı taşıyan satır (var olan
 * `code-map.ts looksLikeSecret`) yazılmaz, yerine işaret konur. ANSI kaçışları çağıran temizler (`strip-ansi.ts`).
 */
export function devOutputTail(lines: readonly string[]): string[] {
  return lines
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0)
    .slice(-DEV_OUTPUT_MAX_LINES)
    .map((l) => (looksLikeSecret(l) ? "[line hidden: looks like a secret]" : l.length > DEV_OUTPUT_MAX_CHARS ? `${l.slice(0, DEV_OUTPUT_MAX_CHARS)}…` : l));
}

/**
 * SAF (prompt 133, deneme 106): gerçek uygulama doğrulaması düşünce düşüş ayrıntısına girecek ARKA UÇ çıktısının son satırları.
 * Birleşik geliştirme komutu satırları `[ad]` önekiyle ayırır (ör. `[dev:frontend]`, `[dev:backend]`); ön yüz önekli satırlar
 * (front/client/web/ui/vite) atılır — 106'da ayrıntı yalnız ön yüzün "http proxy error … ECONNREFUSED" satırlarını taşıyordu,
 * arka ucun neden ayakta olmadığı yoktu. Önek yoksa (tek süreç) bütün çıktının kuyruğu. Satır kırpma ve sır gizleme
 * `devOutputTail` ile aynı. Stack bağımsız (yalnız önek biçimine bakar).
 */
export function backendOutputTail(output: string, maxLines = 12): string[] {
  const lines = output.split("\n");
  const tagOf = (l: string): string | null => /^\s*\[([^\]]+)\]/.exec(l)?.[1] ?? null;
  // Önek sözcüklere bölünür (`dev:frontend` → dev, frontend); tam sözcük eşleşmesi ("build" içindeki "ui" ön yüz sayılmaz).
  const FRONTEND_WORDS = new Set(["frontend", "front", "client", "web", "ui", "vite", "fe"]);
  const isFrontend = (t: string): boolean => t.toLowerCase().split(/[^a-z0-9]+/).some((w) => FRONTEND_WORDS.has(w));
  const tagged = lines.some((l) => tagOf(l) !== null);
  const kept = tagged ? lines.filter((l) => { const t = tagOf(l); return t === null || !isFrontend(t); }) : lines;
  return devOutputTail(kept).slice(-maxLines);
}

/** SAF (prompt 52): sohbet iletisindeki süreç çıktısı bloğu (yoksa boş). */
export function devOutputChatBlock(devOutput: readonly string[]): string {
  return devOutput.length > 0 ? `\nGeliştirme sürecinin son ${devOutput.length} satırı:\n\`\`\`\n${devOutput.join("\n")}\n\`\`\`` : "";
}

/** SAF (prompt 52): `phase-8-app-check-fail` ayrıntısı — yakalanan satırlar, ardından süreç çıktısı. */
export function appCheckFailDetail(lines: readonly string[], devOutput: readonly string[]): string {
  return lines.join(" | ") + (devOutput.length > 0 ? ` || dev output: ${devOutput.join(" ⏎ ")}` : "");
}

/**
 * Prompt 231 (denemeler 248 ve 250): Faz 9 bulgusunun düzeltme turunda yazılan test "200 bin satırda yükleme 60 ms altında" diye
 * duvar saatine iddia yazdı; tek başına geçti, sonraki istekte tam koşu paralel çalışırken düştü ve Faz 8 üç kez düştü. Tek kaynak:
 * şablonun `{{NO_WALL_CLOCK_TEST_RULE}}` yer tutucusu (her Faz 8 koşusunun sistem istemi) ve hata düzeltme kipinin yeniden üretim
 * testi adımı.
 */
export const NO_WALL_CLOCK_TEST_RULE =
  "Tests do NOT assert on elapsed wall-clock time or a time threshold (e.g. \"finishes in under N ms\", " +
  "`expect(elapsed).toBeLessThan(...)`): such a test passes on its own and fails when the full suite runs in parallel or the " +
  "machine is busy. Prove a performance property with a measure that does not depend on machine load: the number of rows " +
  "read, the number of queries or calls made, the shape of the query (e.g. one aggregate instead of loading the whole " +
  "history), or how that number grows as the input grows. A test runner's timeout is not an assertion and is not covered by " +
  "this rule.";

/**
 * SAF (prompt 50 + 93): şablonun `{{DEV_COMMAND}}` değeri. Node: profilin (betiğin) geliştirme komutu. Node dışı bilinen
 * stack: kökteki `Procfile`'ın `web:` satırı (MyCL onu bağımlılık klasörünün `bin`'i PATH'teyken ve portu `PORT`'ta vererek
 * koşar; yedek profil komutu). Stack bilinmiyor (yeni proje): iki sözleşme birlikte. Koşu 73'te ajan MyCL'in hangi komutla
 * başlatacağını bilmiyordu; profilin `uvicorn main:app` tahmini standart kütüphaneyle yazılmış sunucuda çalışmazdı.
 */
export function templateDevCommand(stackId: string | null | undefined, profileCommand: string | null | undefined): string {
  if (!stackId || stackId === "unknown") {
    return (
      "Node: the package.json `dev` script; any other ecosystem: the `web:` line of a `Procfile` at the project root, run " +
      "from the project root with the dependency folder's `bin` on PATH; the server MUST listen on the port in the `PORT` " +
      "environment variable"
    );
  }
  if (NODE_STACKS.has(stackId as StackId)) {
    return profileCommand ? `\`${profileCommand}\`` : "the stack's dev command (none is defined in the stack profile)";
  }
  return (
    "the `web:` line of a `Procfile` at the project root — MyCL runs it from the project root with the dependency folder's " +
    "`bin` on PATH and the port in the `PORT` environment variable, so the server MUST listen on `$PORT` " +
    (profileCommand ? `(fallback when there is no Procfile: \`${profileCommand}\`)` : "(no fallback: the stack profile defines no dev command)")
  );
}

/** SAF (prompt 100): şablonun `DEV_COMMAND`'ı için stack — bilinmiyorsa istenen dilin varsayılan stack'i, o da yoksa aynen. */
export function devCommandStack(stack: string, requested: RequestedLanguage | undefined): string {
  return stack === "unknown" ? (defaultStackForLanguage(requested) ?? stack) : stack;
}

/** SAF (prompt 50): Faz 8 kapısı geçince uygulama için ne yapılır. */
export type AppRestartStep = "no-ui" | "leave" | "restart-and-measure";
export function appRestartStep(p: {
  uiBuiltByPipeline: boolean;
  /**
   * Prompt 99: gerçek uygulama adımına uygun mu (`realAppStepEligible`: arayüz kurulduysa ya da boru hattının HTTP sunan
   * projesiyse). Verilmezse `uiBuiltByPipeline` (eski davranış).
   */
  appEligible?: boolean;
  appProcessAlive: boolean;
  /** Bu yinelemede son uygulama bütünlüğü ölçümü düştü mü (süreç bu ölçümün başarısız yeniden başlatmasıyla ölmüş olabilir). */
  lastAppCheckFailed?: boolean;
}): AppRestartStep {
  // Arayüzsüz proje: HTTP sunan boru hattı projesinde (API) süreç Faz 8'e kadar hiç başlatılmaz → her zaman "başlat ve
  // ölç" (prompt 99, koşu 76: açılmayan sunucu ancak Faz 12'de görüldü). Komut satırı, kitaplık, yabancı proje: ölçüm yok.
  if (!p.uiBuiltByPipeline) return (p.appEligible ?? false) ? "restart-and-measure" : "no-ui";
  // Süreç yoksa dokunma (sonraki başlatma güncel dosyayla koşar) — ANCAK önceki ölçüm düştüyse süreç o ölçümün kendi
  // başarısız yeniden başlatmasıyla ölmüş olabilir: yeniden denemede ölçüm atlanırsa Faz 8 yalnız yeşil testle geçerdi.
  return p.appProcessAlive || p.lastAppCheckFailed ? "restart-and-measure" : "leave";
}

/** SAF (prompt 50): denetim kaydından "bu yinelemede son uygulama bütünlüğü ölçümü düştü mü". */
export function lastAppCheckFailed(
  events: readonly { phase: number; event: string; ts: number; detail?: string }[],
  sinceTs: number,
): boolean {
  const last = [...events]
    .reverse()
    .find(
      (e) =>
        e.phase === 8 &&
        e.ts >= sinceTs &&
        (e.event === "phase-8-app-check-fail" ||
          e.event === "phase-8-app-check-pass" ||
          e.event === "phase-8-app-check-autofix-result"),
    );
  if (!last) return false;
  if (last.event === "phase-8-app-check-fail") return true;
  return last.event === "phase-8-app-check-autofix-result" && String(last.detail ?? "").startsWith("unresolved");
}

/** Vekil ya da bağlantı hatası satırı (izleyicinin ham satırı; stack-bağımsız işaretler). */
const CONNECTION_FAILURE_LINE_RE =
  /\bproxy error\b|\bfailed to proxy\b|\bECONNREFUSED\b|\bECONNRESET\b|\bENOTFOUND\b|\bsocket hang up\b/i;
const APP_CHECK_MAX_LINES = 10;

/**
 * SAF (prompt 50): giriş sayfası yoklaması + izleyicinin yoklama penceresindeki satırları → geç / düş + yakalanan satırlar.
 * Düşüş: sayfanın AYNI KAYNAĞA yaptığı bir veri isteği (fetch/xhr) bağlantı kuramadı, 5xx ya da 404 döndü; ya da izleyici
 * vekil/bağlantı hatası kaydetti. Başka kaynağa giden istek sayılmaz; sayfa hiç veri isteği yapmadıysa geçer.
 */
export function decideAppWholeResponse(p: {
  pageUrl: string;
  requests: readonly ProbedRequest[];
  runtimeLines: readonly { category: string; line: string }[];
}): { pass: boolean; lines: string[] } {
  let origin: string | null = null;
  try {
    origin = new URL(p.pageUrl).origin;
  } catch {
    origin = null;
  }
  const lines: string[] = [];
  const seen = new Set<string>();
  const add = (l: string): void => {
    if (seen.has(l)) return;
    seen.add(l);
    lines.push(l);
  };
  for (const r of p.requests) {
    if (r.resourceType !== "fetch" && r.resourceType !== "xhr") continue;
    let reqOrigin: string | null = null;
    try {
      reqOrigin = new URL(r.url).origin;
    } catch {
      continue;
    }
    if (origin === null || reqOrigin !== origin) continue;
    const path = r.url.slice(reqOrigin.length) || "/";
    // Sayfanın kendi iptal ettiği istek (AbortController; ör. geliştirme kipindeki çift bağlama) bağlantı hatası değildir.
    if (r.failure && /ERR_ABORTED/i.test(r.failure)) continue;
    if (r.failure) add(`data request ${path} could not connect (${r.failure})`);
    else if (r.status !== undefined && (r.status >= 500 || r.status === 404)) add(`data request ${path} returned ${r.status}`);
  }
  for (const l of p.runtimeLines) {
    if (CONNECTION_FAILURE_LINE_RE.test(l.line)) add(`dev server output: ${l.line.slice(0, 240)}`);
  }
  return { pass: lines.length === 0, lines: lines.slice(0, APP_CHECK_MAX_LINES) };
}

/**
 * SAF (prompt 50): arayüzün API hedefi (vekil ya da taban adres) — düşüş nedeninde gösterilir. Kaynaklar: izleyici
 * satırlarındaki bağlantı adresi (`ECONNREFUSED 127.0.0.1:4000`) ve kök ayar dosyalarında "proxy"/"target"/"baseURL"
 * geçen satırlardaki yerel adresler. Stack-bağımsız; bulunamazsa boş.
 */
export function apiTargetsFromText(
  files: readonly { name: string; text: string }[],
  runtimeLines: readonly { line: string }[],
): string[] {
  const out = new Set<string>();
  for (const l of runtimeLines) {
    const m = l.line.match(/\b(?:ECONNREFUSED|ECONNRESET)\s+(\S+:\d+)/);
    if (m) out.add(m[1]);
  }
  for (const f of files) {
    for (const line of f.text.split("\n")) {
      if (!/proxy|target|base_?url|api_?url/i.test(line)) continue;
      for (const u of line.match(/https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?[^\s'"`,)}]*/g) ?? []) {
        out.add(`${u} (${f.name})`);
      }
    }
  }
  return [...out].slice(0, 5);
}

/**
 * SAF (prompt 99; koşu 76): arayüzsüz HTTP projesinde (API) sunucu açılmadıysa kapı içi düzeltmeye giden metin —
 * başlatma sözleşmesi (`templateDevCommand`: Node'da profilin geliştirme komutu, öteki stack'lerde `Procfile` `web:` satırı
 * ve yedek profil komutu) ve profilin kurulum komutu. Komutlar profilden gelir (kural 1).
 */
export function apiStartFailureText(p: { lines: readonly string[]; startContract: string; installCommand: string | null }): string {
  return [
    "the server of this HTTP project (no UI) does not start after the backend was written",
    ...p.lines.map((l) => `- ${l}`),
    `MyCL could not start the server. Make it start with: ${p.startContract}, listening on \`$PORT\`.`,
    p.installCommand
      ? `MyCL installs dependencies with \`${p.installCommand}\` — declare every runtime dependency where that command reads it.`
      : "The stack profile defines no install command — declare every runtime dependency in the project's standard manifest.",
  ].join("\n");
}

/** SAF (prompt 50): düşüş nedeni (kapı çıktısı) — yakalanan satırlar + geliştirme komutu + API hedefi. */
export function appWholeFailureText(p: { lines: readonly string[]; devCommand: string | null; apiTargets: readonly string[] }): string {
  return [
    "the app does not respond as a whole after the backend was written: the UI's data requests to its own server fail",
    ...p.lines.map((l) => `- ${l}`),
    `dev command MyCL runs to open the app: ${p.devCommand ?? "(not derivable)"}`,
    `UI's API target (proxy / base address): ${p.apiTargets.length > 0 ? p.apiTargets.join("; ") : "(not found in root config files)"}`,
    "Make the dev command start BOTH the UI and the server, and point the UI's API target at the port the server listens on.",
  ].join("\n");
}

/**
 * SAF (prompt 170): yakalanmayan bozukluk varken test güçlendirme turu bu geçişte açılır mı? Güçlendirme kod kesinleşince bir
 * kez: ana geçiş (düzeltme kipi değil) yalnız ölçer; Faz 9 dağıtımı kod geçişine kip verir ("final" → açılır, bu istekte zaten
 * açıldıysa ölçer; "defer" → ölçer). Kip yoksa düzeltme geçişi (Faz 0 hata ya da kapı düzeltmesi) bugünkü gibi açar.
 */
export function probeStrengthenStep(p: {
  isFixMode: boolean;
  mode: "defer" | "final" | undefined;
  doneThisRequest: boolean;
}): { strengthen: true } | { strengthen: false; reason: string } {
  if (p.mode === "final") {
    return p.doneThisRequest ? { strengthen: false, reason: "bu istekte guclendirme zaten yapildi" } : { strengthen: true };
  }
  if (p.mode === "defer") return { strengthen: false, reason: "Faz 9 son kod gecisine ertelendi" };
  return p.isFixMode ? { strengthen: true } : { strengthen: false, reason: "ana gecis: kod kesinlesince Faz 9 dagitiminda" };
}

/** SAF (prompt 170): bu isteğin güçlendirme durumu (`ts` başka isteğe aitse boş başlar). */
export function probeStrengthenFor(
  s: Pick<State, "probe_strengthen" | "iteration_started_at">,
): NonNullable<State["probe_strengthen"]> {
  const ts = s.iteration_started_at ?? 0;
  return s.probe_strengthen && s.probe_strengthen.ts === ts ? { ...s.probe_strengthen } : { ts, pending: false, done: false };
}

/** SAF (prompt 170): ertelenen güçlendirmenin sohbet notu. */
export function probeDeferNote(reason: string): string {
  if (reason.startsWith("bu istekte")) return "bu istekte güçlendirme zaten yapıldı";
  if (reason.startsWith("ana gecis")) return "kod kesinleşince Faz 9 düzeltmelerinin sonunda bir kez yapılacak";
  return "Faz 9'un son kod düzeltmesinde yapılacak";
}

export function decideTddGate(i: TddGateInput): TddGateDecision {
  // Prompt 177: test dosyası kaynağında ölçüt listesi boş olabilir (hepsi davranış onayında "dokunma" dendiği için beklenmiyor) —
  // o durumda da ölçü kapsamadır (beklenen ölçüt yok → tam); sayım eşiğine düşmez (koşu 18'in sahte düşüşü geri gelmesin).
  const byCoverage = !i.isFixMode && (i.acIds.length > 0 || i.acSource === "test-dosyası") && i.acCov.tagged;
  const measure: TddGreenMeasure = byCoverage ? "ac-kapsama" : "yeşil-sayısı";
  const greensOk = byCoverage ? true : i.greens >= i.minGreens;
  const tddOk = greensOk && i.lastEvent === "tdd-green";
  const debtOk = i.techDebtCount === 0;
  // YZLLM 2026-06-12: FIX modunda tüm-spec AC kapsama ZORUNLU DEĞİL (bkz. çağıran).
  const acCoverageOk = i.isFixMode || !i.acCov.tagged || i.acCov.uncovered.length === 0;
  const pass = tddOk && debtOk && i.finalSuiteRun && i.reproOk && acCoverageOk;
  const fromFiles = i.acSource === "test-dosyası";
  const measureText = byCoverage
    ? `ölçü=ac-kapsama ${i.acCov.covered.length}/${i.acIds.length} kaynak=${fromFiles ? "test-dosyası" : "beyan"}`
    : `ölçü=yeşil-sayısı ${i.greens}/${i.minGreens}`;

  const reasons: string[] = [];
  if (!pass) {
    // Sayım eşiği yalnız ölçü sayımken düşürür; ileti NEYİN sayıldığını söyler (eskiden "AC coverage" diyordu).
    if (!greensOk) reasons.push(`yeşil sonuç bildirimi yetersiz: ${i.greens}/${i.minGreens}`);
    if (i.lastEvent !== "tdd-green" || !i.finalSuiteRun) {
      reasons.push(
        // Prompt 56: yalnız SON sonuç kırmızıysa "KIRMIZI" — ana geçişte artık gözlenen kırmızılar da olur (`reds > 0`
        // tek başına seçmez); MyCL'in kendi koşusu yapılamadıysa doğru metin "doğrulaması yapılamadı".
        i.lastEvent === "tdd-red"
          ? "final tam-suite KIRMIZI — MyCL'in kendi son test koşusu geçmedi" +
              // Prompt 231: düşen testler kendi satırında; satır `testNamesLine` önekiyle başlar ki ortam/hesap taraması onu atlasın.
              (i.finalSuiteFailures && i.finalSuiteFailures.length > 0 ? `\n${testNamesLine(i.finalSuiteFailures)}` : "")
          : "final tam-suite doğrulaması yapılamadı (yeşil sonuç yok)",
      );
    }
    if (!debtOk) {
      // 2026-11-28 (koşu 31): ileti yalnız yolu veriyordu; ilk düşüşten düzeltmeye 8 dakika geçti. Artık her bulgu
      // için yol, satır, kural ve satır metni (en çok üç bulgu, gerisi sayıyla).
      const shown = i.techDebtFindings.slice(0, 3).map(formatGateDebtFinding);
      const rest = i.techDebtFindings.length - shown.length;
      reasons.push(
        `${i.techDebtCount} dosyada tech debt: ${shown.length > 0 ? shown.join("; ") : i.techDebtPaths.slice(0, 3).join(", ")}${
          rest > 0 ? ` (+${rest} bulgu daha)` : ""
        }`,
      );
    }
    if (!i.reproOk) reasons.push("repro-first ihlali: bug'ı yeniden üreten failing test (kırmızı→yeşil) yok");
    if (!acCoverageOk) {
      if (fromFiles) {
        const searched = i.acSearched ?? [];
        const where =
          searched.length === 0
            ? "bu istekte eklenen ya da değişen test dosyası yok"
            : `aranan test dosyaları: ${searched.slice(0, 5).join(", ")}${searched.length > 5 ? ` (+${searched.length - 5})` : ""}`;
        reasons.push(
          `testsiz kabul kriterleri (AC→test): ${i.acCov.uncovered.join(", ")} — ${where}; her ölçüt adı bu istekte yazdığın bir testin adında geçmeli (örn. it('AC4 …'), describe('… (AC1-AC5)'), def test_ac4_…)`,
        );
      } else
        reasons.push(
          `testsiz kabul kriterleri (AC→test): ${i.acCov.uncovered.join(", ")} — ilgili testi yaz veya bütünsel testi AC ile etiketle (MYCL_TEST_RESULT: green: ACx)`,
        );
    }
  }
  const codeQualityFail = !greensOk || i.lastEvent !== "tdd-green" || !i.finalSuiteRun || !debtOk || !i.reproOk;
  const suiteGreen = i.finalSuiteRun && i.lastEvent === "tdd-green" && greensOk && i.reproOk;
  // Puan: ölçü × 100 − teknik borç cezası (5 puan/bulgu). Min 0.
  const ratio = byCoverage ? (i.acIds.length === 0 ? 1 : i.acCov.covered.length / i.acIds.length) : i.greens / Math.max(1, i.minGreens);
  const score = Math.max(0, Math.min(100, Math.round(ratio * 100)) - i.techDebtCount * 5);
  return { pass, measure, greensOk, tddOk, acCoverageOk, reasons, codeQualityFail, suiteGreen, score, measureText };
}

/**
 * SAF (2026-11-27): ajanın `MYCL_TEST_RESULT` satırının denetime yazılacak ayrıntısı. Eskiden `detail.slice(0, 100)`
 * idi: yirmiden fazla ölçüt tek satırda bildirilince sondaki adlar kesiliyor ve kapsanmamış sayılıyordu. Artık ölçüt
 * adları (`ACn`) KESİLMEDEN başta tutulur; serbest metin 100 karakterde kesilir, kesme sözcük ortasına düşerse
 * yarım sözcük atılır.
 */
export function testResultAuditDetail(detail: string): string {
  const full = detail ?? "";
  const ids = [...new Set(full.match(/\bAC\d+\b/g) ?? [])];
  let text = full.slice(0, 100);
  // Kesme bir sözcüğün ortasına düştüyse yarım sözcük atılır: `… AC12` → `… AC1` başka bir ölçütü YANLIŞLIKLA
  // kapsanmış gösterirdi (inceleme bulgusu; eski `slice(0, 100)`te de vardı).
  if (full.length > 100 && /\w$/.test(text) && /\w/.test(full[100] ?? "")) text = text.replace(/\w+$/, "");
  // Kesilen metin bütün adları taşıyorsa eskisiyle birebir aynı ayrıntı (≤100 karakterlik bildirimde değişiklik yok).
  if (ids.every((id) => new RegExp(`\\b${id}\\b`).test(text))) return text;
  return `${ids.join(",")} | ${text}`;
}

/** `evaluateReproFirst` girdisi — denetim olayları bu iterasyonun Faz 8 olaylarıdır. */
export interface ReproFirstInput {
  projectRoot: string;
  isFixMode: boolean;
  pendingBackendFix: boolean;
  checkpointRef: string | null;
  fixSnapshot: FixSnapshot | null;
  events: Array<{ event: string }>;
  /**
   * Prompt 60: düzeltme öncesi temelde kırık olup MyCL'in düzeltme sonrası kendi tam takım koşusunda artık kırık olmayan
   * testler (`baselineFixedTests`; çağıran çapadan verir). Boş/verilmezse bu kanıt yok.
   */
  baselineFixed?: readonly string[];
  /**
   * Prompt 75: düzeltme Faz 10+ kesin kapısının düşüşünden geldiyse düşen faz (`gateFixReproExemptPhase`); "önce kırmızı"
   * zorunlu değildir, kanıt o kapının yeniden koşup geçmesidir. Verilmezse/null → bugünkü kural.
   */
  gateFixFailedPhase?: number | null;
}

/** Değişen dosya listesinin durumu (`gate repro` izinde ayrı ayrı). */
export type ReproListState =
  | "kipte-değil"
  | "yedek-yok"
  | "git-okunamadı"
  | "kopya-okunamadı"
  | "liste-boş"
  | "liste-güvenilir";

export interface ReproFirstResult {
  reproRequired: boolean;
  reproOk: boolean;
  exemptCategory: string | null;
  changed: string[] | null;
  listState: ReproListState;
  /** Git yolunda statik kanıt denemesi: "denenmedi" | "tuttu" | "kanıt tutmadı ya da yeni dosya var" | "okunamadı". */
  staticProof: string;
  /** Prompt 60: kararı veren kanıt. */
  reproSource: ReproSource;
  /** Prompt 60: düzeltmeyle yeşile dönen (temelde kırık) test sayısı. */
  baselineFixedCount: number;
}

/** "Önce kırmızı" kararını veren kanıt (prompt 60; iz satırı ve kapı iletisi). */
export type ReproSource = "not-required" | "observed-red" | "baseline-fixed" | "none";

/** Prompt 267: istek çapası okunamadı — temel bugünkü gibi düzeltme öncesi koşudan (görünür; sessiz düşüş yok). */
export const ANCHOR_UNREADABLE_LINE =
  "⚠️ Bu isteğin son kabul edilen test koşusu (çapa) okunamadı — test temeli düzeltme öncesi koşuya göre alındı; bu istekte daha önce bozulan test \"önceden kırık\" sayılabilir.";

/**
 * SAF (prompt 267): Faz 8 düzeltme kipinin temel satırı. Sayı çapadan sonraki "önceden kırık" sayısıdır; bu istekte daha önce
 * bozulan test varsa sayısı ayrıca söylenir (gerileme korumasının satırıyla tutarlı).
 */
export function fixBaselineLine(base: RegressionBaseline): string {
  if (base.green) return "📋 Test temeli YEŞİL — fix sonrası HERHANGİ bir kırmızı regresyon sayılır.";
  const earlier = base.brokenInRequest?.length ?? 0;
  return (
    `📋 Test temeli: ${base.failures.size} test düzeltmeden ÖNCE de KIRIK (düzeltme dışı). Düzeltme sonrası yalnız YENİ kırılma gate'i düşürür.` +
    (earlier > 0
      ? ` ${earlier} kırık test bu istekte daha önce kırıldı (isteğin son kabul edilen test koşusunda geçiyordu) — önceden var olan sayılmadı; düzeltmeden sonra da kırıksa kapı düşer.`
      : "")
  );
}

/**
 * SAF (prompt 267): Faz 8 düzeltme kapısının düşüş satırı. Bu istekte daha önce bozulan (çapada geçen, düzeltmeden önce de kırık)
 * testler "önce geçen" denmeden ayrıca adlarıyla söylenir; kalan yeni kırılmalar bugünkü cümleyle. Çapa yoksa metin aynen.
 */
export function fixRegressionLine(regressed: readonly string[], preExistingCount: number, brokenInRequest: readonly string[]): string {
  const names = (l: readonly string[]) => `${l.slice(0, 5).join(" | ").slice(0, 200)}${l.length > 5 ? ` (+${l.length - 5} daha)` : ""}`;
  const earlier = regressed.filter((t) => brokenInRequest.includes(t));
  const fresh = regressed.filter((t) => !brokenInRequest.includes(t));
  const parts: string[] = [];
  if (fresh.length > 0) parts.push(`🔴 Faz 8: fix REGRESYON yaptı — önce GEÇEN şu test(ler) şimdi DÜŞÜYOR: ${names(fresh)}.`);
  if (earlier.length > 0) {
    parts.push(
      `🔴 Faz 8: bu istekte daha önce bozulan ${earlier.length} test düzeltmeden sonra da DÜŞÜYOR (isteğin son kabul edilen test ` +
        `koşusunda geçiyordu; önceden var olan sayılmaz): ${names(earlier)}.`,
    );
  }
  return `${parts.join(" ")} (Önceden var olan ${preExistingCount} fail ayrı — onlar düzeltme dışı.)`;
}

/**
 * SAF (prompt 267): temelin geçiş başında kırık olan bütün testleri — çapalı küme ve bu istekte daha önce kırılanlar. "Bu geçişte
 * önce kırmızı görüldü mü / temelde kırık olup yeşile döndü mü" soruları bu kümeye bakar (çapa yalnız "önceden var olan mı"
 * sorusunu değiştirir).
 */
export function baselineRedSet(base: { failures: ReadonlySet<string>; brokenInRequest?: readonly string[] }): Set<string> {
  return new Set([...base.failures, ...(base.brokenInRequest ?? [])]);
}

/**
 * SAF (2026-11-29, prompt 60): düzeltme sonrası MyCL'in kendi tam takım koşusunda yeşile dönen, temelde kırık testler.
 * Koşu geçtiyse temeldekilerin hepsi; kırmızı ve ayrıştırılabilir çıktıda `temel ∖ şimdi`; ayrıştırılamayan kırmızıda boş.
 */
export function baselineFixedTests(baselineFailures: ReadonlySet<string> | null, code: number, output: string): string[] {
  if (!baselineFailures || baselineFailures.size === 0) return [];
  if (code === 0) return [...baselineFailures];
  const now = parseFailures(output);
  if (now.size === 0) return [];
  return [...baselineFailures].filter((id) => !now.has(id));
}

/**
 * SAF (prompt 60): "temelde kırık test yeşile döndü" kanıtı geçerli mi. Koşu 55: düşman testi AC5 ihlalini kırık testlerle
 * gösterdi, düzeltme yalnız üretim kodunu değiştirdi, MyCL'in koşusu geçti — kırmızıyı da yeşili de MyCL ölçtü ama kapı
 * reddetti. Koşullar: düzeltme kipi; değişen dosya listesi güvenilir; listede bu geçişten önce VAR OLAN bir test dosyası
 * yok (değişen ya da silinen; yeni eklenen test dosyası engel değil — `newTestFiles` yalnız yeni olduğu KANITLANANları
 * taşır, belirsiz olan değişmiş sayılır); yeşile dönen en az bir test.
 */
export function baselineFixedProof(p: {
  isFixMode: boolean;
  listState: ReproListState;
  changed: readonly string[] | null;
  newTestFiles: ReadonlySet<string>;
  baselineFixed: readonly string[];
}): boolean {
  if (!p.isFixMode || p.listState !== "liste-güvenilir" || !p.changed) return false;
  if (p.baselineFixed.length === 0) return false;
  // İnceleme bulgusu: kanıt yalnız ÜRETİM kodu düzeltilerek gelmeli. Test ayarı (`vitest.config.*`), manifest (test
  // betiği), tanınmayan uzantılı test (`*.test.mjs`) değişikliği testi "yeşile döndürebilir" ama hiçbir şey düzeltmez →
  // değişen her dosya ya çalışan üretim dosyası (test benzeri değil), ya kozmetik, ya yeni olduğu kanıtlanmış test olmalı.
  return p.changed.every(
    (f) =>
      p.newTestFiles.has(f) ||
      (!looksLikeTestFile(f) && (isRuntimeProdFile(f) || isCosmeticFile(f))),
  );
}

/** SAF: test dosyası gibi mi (`isTestPath` + `__tests__/`, `test(s)/`, `spec/` klasörü, `.test|.spec` + js/ts/mjs/cjs). */
export function looksLikeTestFile(f: string): boolean {
  const n = f.split("\\").join("/");
  return isTestPath(n) || /(^|\/)(__tests__|tests?|spec)\//.test(n) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(n);
}

/** Karalama temizliğinin tek geçişte kaldıracağı en çok dosya; fazlası olağandışıdır → kaldırılmaz, görünür yazılır. */
export const ADVERSARIAL_SCRATCH_MAX = 20;

/**
 * SAF (prompt 74; koşu 61): düşman testi ajanından önce ve sonra alınan proje dosya listeleri ve ajanın silmeye çalıştığı
 * yollar (`attemptedRemovals`) → MyCL'in kaldıracağı karalama dosyaları. Koşu 61'de ajan `/tmp`'deki deney betiğini proje
 * köküne kopyaladı (`mock-http-test.mjs`), `rm` yasak olduğu için silemedi; Faz 10 lint ve kod kalitesi o dosyada düştü.
 * Kaldırılan: ajandan önce OLMAYAN ve ajanın KENDİSİNİN silmeye çalıştığı dosya. Ad deseniyle "test değil" tahmini
 * yapılmaz: test klasörü düzeni stack'e göre değişir (`Tests/`, `X.Tests/`, `_test.ts`, `conftest.py`) ve desen ajanın
 * gerçek testlerini silerdi (inceleme bulgusu). Var olan ve değişen dosyalar, dışlama kümesi hiç sayılmaz.
 */
export function selectAdversarialScratch(
  before: readonly string[],
  after: readonly string[],
  attempted: readonly string[],
): string[] {
  const had = new Set(before);
  const wanted = new Set(attempted);
  return after.filter((f) => !had.has(f) && wanted.has(f) && !f.split("/").some((s) => DENY_SEGMENTS.has(s)));
}

/**
 * Prompt 218 C: MyCL'in kayıt klasörü (`.mycl/`) bir yol dizesinin parçası olarak — satır başında, tırnaktan ya da yol ayracından
 * hemen sonra; ardından yol ayracı ya da tırnak. Boşluktan sonra gelen `.mycl` (açıklama metni, test adı) sayılmaz. Tırnaklar
 * karakter koduyla yazıldı (\x22 \x27 \x60): kaynak metni yardımcısı (`codeText`) düzenli ifade içindeki tırnağı dize başlangıcı
 * sanıp dosyanın gerisini yanlış okuyordu.
 */
const MYCL_RECORD_REF_RE = /(?:^|[\x22\x27\x60/\\])\.mycl(?=[\\/\x22\x27\x60])/g;

/**
 * SAF (prompt 218 C; deneme 218): metin MyCL'in kendi kayıtlarına (`.mycl/` altı: karar notları, spec, denetim kaydı) giden bir
 * yol içeriyor mu. Ajanlar oraya yazamaz ve MyCL o dosyaları kendisi yeniden yazar; onları okuyan test hiç düzeltilemez (deneme
 * 218'de düşman testi karar notunu okudu, akış Faz 14'te kilitlendi). Projenin öteki yolları (`docs/`, `devs/`) sayılmaz.
 */
export function readsMyclRecords(text: string): boolean {
  for (const line of text.split("\n")) {
    if (/^\s*[*;%]/.test(line)) continue; // satır başı yorum (blok yorum gövdesi; `;` ve `%` yorumlu diller)
    // Yorumda geçen yol okuma değildir (ajan "AC6 `.mycl/` kaydıyla ilgili, test edilmedi" diye not düşebilir); yorum kuralı
    // teknik borç taramasıyla aynı (`commentStartsBefore`).
    for (const m of line.matchAll(MYCL_RECORD_REF_RE)) {
      if (!commentStartsBefore(line.slice(0, m.index))) return true;
    }
  }
  return false;
}

/**
 * Prompt 218 C: düşman testi ajanının yazdığı (`Write`/`Edit`), diskte duran ve MyCL'in kayıtlarını okuyan proje dosyaları (köke
 * göreli). Dışlama kümesindeki yollar (`.mycl` dahil) hiç sayılmaz: reddedilen bir `.mycl` yazma denemesi aday olmaz.
 */
export async function adversarialMyclReaders(projectRoot: string, written: readonly string[]): Promise<string[]> {
  const out: string[] = [];
  for (const rel of adversarialProjectFiles(written, projectRoot)) {
    if (rel.split("/").some((s) => DENY_SEGMENTS.has(s))) continue;
    const text = await readFile(join(projectRoot, rel), "utf-8").catch(() => null);
    if (text !== null && readsMyclRecords(text)) out.push(rel);
  }
  return out;
}

/**
 * SAF: karalama temizliği güvenli mi. Liste alınamadıysa, ajandan önceki bir dosya sonra yoksa (ajan `mv` ile taşımış
 * olabilir; "yeni" görünen dosya taşınmış gerçek dosya olurdu) ya da aday sayısı olağandışıysa kaldırma yapılmaz.
 */
export function adversarialScratchStep(
  before: readonly string[] | null,
  after: readonly string[] | null,
  attempted: readonly string[],
): { kind: "remove"; files: string[] } | { kind: "none" } | { kind: "skip"; reason: string } {
  if (attempted.length === 0) return { kind: "none" };
  if (before === null || after === null) return { kind: "skip", reason: "proje dosya listesi alınamadı" };
  const files = selectAdversarialScratch(before, after, attempted);
  if (files.length === 0) return { kind: "none" };
  const now = new Set(after);
  const gone = before.filter((f) => !now.has(f));
  if (gone.length > 0) {
    return { kind: "skip", reason: `ajandan önce var olan ${gone.length} dosya sonra yok (taşınmış olabilir): ${gone.slice(0, 3).join(", ")}` };
  }
  if (files.length > ADVERSARIAL_SCRATCH_MAX) {
    return { kind: "skip", reason: `${files.length} aday dosya (olağandışı, sınır ${ADVERSARIAL_SCRATCH_MAX})` };
  }
  return { kind: "remove", files };
}

/** Prompt 85: bildirim dosyası olmayan projede Faz 8 ajanına giden bölüm (dil ya da dosya adı saymaz — kural 1). */
export const PROJECT_MANIFEST_SECTION =
  "\n\n## PROJECT MANIFEST — FIRST STEP: This project has no dependency manifest yet. BEFORE any source file, create your " +
  "language's standard manifest at the project root (the file your ecosystem uses to declare the project and its " +
  "dependencies), even if there are no third-party dependencies. MyCL detects the stack from it; without it MyCL cannot " +
  "run the lint, test and security gates.";

/**
 * SAF (prompt 85; koşu 69): Faz 8 mesajına bildirim dosyası bölümü eklensin mi. Taze `detectStack` sonucu `unknown` ve
 * düzeltme kipi değilse bölüm; bildirim dosyası varsa ya da düzeltme kipindeyse "" (bugünkü akış).
 */
export function projectManifestSection(freshStack: string, isFixMode: boolean): string {
  return freshStack === "unknown" && !isFixMode ? PROJECT_MANIFEST_SECTION : "";
}

/**
 * SAF (prompt 100): Faz 8 mesajının ilk adım bölümü — prompt 85'in koşulu (stack bilinmiyor, düzeltme kipi değil) aynen;
 * koşul tutarsa dil sözleşmesi varsa o, yoksa genel bölüm. Koşul tutmazsa "" (bugünkü akış).
 */
export function firstStepSection(freshStack: string, isFixMode: boolean, languageContract: string): string {
  const general = projectManifestSection(freshStack, isFixMode);
  return general ? languageContract || general : "";
}

/**
 * SAF (prompt 110, prompt 112): Faz 15'in entegrasyon testlerini aradığı komut — profilin `integration` çekirdeği (hazırlık
 * ön eki ve ilk `;` sonrası çıkış kodu işleyişi atılır). Koşu 79 ve 82'de testler ajanın bilmediği yerdeydi; koşu 85'te
 * kod haritası `requirements.txt` yerleştirince stack bilinir oldu, sözleşme bölümü (yalnız stack `unknown`) eklenmedi ve
 * içindeki bu cümle ajana hiç gitmedi. Artık sözleşmeden ayrı. Profil yoksa ya da komut yoksa "".
 */
export function integrationTestsLine(profile: Pick<StackProfile, "commands"> | null): string {
  const raw = profile ? resolveCommand(profile as StackProfile, "integration") : null;
  const integ = raw ? profileCoreCommand(raw).split(";")[0].trim() : "";
  return integ
    ? `\n\nMyCL runs the integration tests with \`${integ}\` in Phase 15 — put the end-to-end tests (for an HTTP project: ` +
        "request → response → database state) where that command finds them; without them Phase 15 is skipped."
    : "";
}

/**
 * SAF (prompt 112): Faz 8 mesajının proje bölümleri — ilk adım (prompt 85/100 koşulu aynen) ve düzeltme kipi dışında
 * entegrasyon testi satırı (bir kez; sözleşme bölümü artık taşımaz).
 */
export function phase8ProjectSections(p: {
  freshStack: string;
  isFixMode: boolean;
  languageContract: string;
  integrationLine: string;
}): string {
  return firstStepSection(p.freshStack, p.isFixMode, p.languageContract) + (p.isFixMode ? "" : p.integrationLine);
}

/**
 * SAF (prompt 100; koşu 76): bildirim dosyası yokken (stack bilinmiyor) ama istenen dil biliniyorsa genel bölümün YERİNE
 * o dilin varsayılan profilinden kurulan sözleşme — bağımlılıkların yazılacağı dosya, MyCL'in kurulum, test, lint ve (HTTP
 * projesiyse) başlatma komutları. Koşu 76'da ajan bağımlılığı bildirmedi, elle kurdu; MyCL'in neyi nereden okuyacağını
 * bilmiyordu. Komutlar profilden (kural 1); profilde olmayan komut yazılmaz. Hazırlık ön eki (`profileCoreCommand`) ve
 * bileşik kurulum komutu ajana gösterilmez, profilin `deps_dir` + bildirim dosyasıyla özetlenir. Profil yoksa ya da
 * bildirim dosyası tanımsızsa "" (çağıran genel bölümle sürer).
 */
export function projectContractSection(p: {
  language: string;
  stackId: string;
  profile: Pick<StackProfile, "commands" | "manifest_files" | "deps_dir"> | null;
  httpProject: boolean;
}): string {
  const profile = p.profile as StackProfile | null;
  const manifest = profile?.manifest_files?.[0];
  if (!profile || !manifest) return "";
  const cmd = (k: ProfileCommandKey): string | null => {
    const c = resolveCommand(profile, k);
    return c ? profileCoreCommand(c) : null;
  };
  const manifestRef = manifest.includes("*") ? `a \`${manifest}\` file` : `\`${manifest}\``;
  const rawInstall = resolveCommand(profile, "install");
  // Bileşik kurulum komutu (python-pip hazırlığı) ajana aynen gösterilmez: profilin `deps_dir`'i ve bildirim dosyasıyla özet.
  const installSummary = !rawInstall
    ? null
    : !isCompoundShellCommand(rawInstall)
      ? `\`${rawInstall}\``
      : profile.deps_dir
        ? `it prepares \`${profile.deps_dir}\` and installs ${manifestRef} into it`
        : `it installs ${manifestRef}`;
  const clauses: string[] = [];
  if (installSummary) clauses.push(`installs dependencies with its install command (${installSummary})`);
  const test = cmd("test");
  const lint = cmd("lint");
  if (test) clauses.push(`runs the tests with \`${test}\``);
  if (lint) clauses.push(`lints with \`${lint}\``);
  if (p.httpProject) clauses.push(`starts the server with ${templateDevCommand(p.stackId, cmd("dev") ?? cmd("run"))}`);
  const commands =
    clauses.length === 0
      ? ""
      : ` MyCL ${clauses.length === 1 ? clauses[0] : `${clauses.slice(0, -1).join(", ")}, and ${clauses[clauses.length - 1]}`}.`;
  return (
    `\n\n## PROJECT CONTRACT — FIRST STEP (this project is ${p.language}; MyCL uses the ${p.stackId} profile): create ` +
    `${manifestRef} at the project root BEFORE any source file and declare EVERY runtime dependency there.${commands} ` +
    "Declare every runtime dependency there BEFORE you install it" +
    (installSummary
      ? `; to run your tests you may install the declared dependencies with MyCL's install command (${installSummary}). `
      : ". ") +
    "Never install a package that is not declared — MyCL rebuilds the environment from that file only, so an undeclared " +
    "package does not exist for MyCL."
  );
}

/**
 * SAF (prompt 98; koşu 75): kullanıcı bir dil istediyse Faz 8 ajanına ŞART olarak söylenir — koşu 75'te haritanın
 * yerleştirdiği Node dosyaları görülüp proje Node ile yazıldı. `unspecified`/yok ya da düzeltme kipinde "" (bugünkü
 * mesaj). Satır "this phase" der: Faz 5'in yazdığı arayüz dosyaları (her dilde Node) kapsamı dışında.
 */
export function languageRequirementLine(requested: RequestedLanguage | undefined, isFixMode: boolean): string {
  if (isFixMode || requested === undefined || requested === "unspecified") return "";
  return (
    `\n\nLANGUAGE REQUIREMENT: the user explicitly requires ${requested}. Write the code of this phase in ${requested}; ` +
    "do not switch languages because of files that already exist or were placed for you."
  );
}

/**
 * SAF (prompt 183; deneme 156): test güçlendirme turu üretim kodunu değiştirdi mi? İstek metni "üretim koduna dokunma" diyordu
 * ama bunu ölçen kesin bir denetim yoktu; 156'da tur `function` → `export function` yaptı ve satırı elle değiştirip geri aldı,
 * değişen liste `gate repro`nun muafiyetinden çıktı. Ölçüt `gate repro`nun `runtime_prod` ölçütüyle AYNI işlev
 * (`isRuntimeProdFile`). `changed`: turun yedeğine göre değişen dosyalar (hesaplanamadıysa null); `edited`: ajanın Edit ile
 * düzenledikleri (kanıt olarak her zaman bakılır).
 * - Bir üretim dosyası değişti → `reject` + dosyalar (yedek yoksa bile Edit'te görüldüyse).
 * - Üretim dosyası görülmedi ama yedeğe göre liste hesaplanamadı → `unverified` (tur bugünkü gibi sürer; görünür not).
 * - Yalnız test dosyaları, test bağımlılığı ya da bildirim → `accept`.
 */
export function strengthenProdGuard(
  changed: readonly string[] | null,
  edited: readonly string[],
): { kind: "accept" } | { kind: "reject"; files: string[] } | { kind: "unverified" } {
  const files = [...new Set([...(changed ?? []), ...edited])].filter((f) => isRuntimeProdFile(f));
  if (files.length > 0) return { kind: "reject", files };
  return changed === null ? { kind: "unverified" } : { kind: "accept" };
}

// ───────── Kapı içi test turu: ortak gövde (prompt 208) ─────────
// Test geçerliliği güçlendirme turu (prompt 161/183) ile kabul ölçütü turu (prompt 208) aynı gövdeyi kullanır: var olan kapı içi
// düzeltme yolu (`runGateAutofix`) → tutmadıysa yedekten geri al → üretim kodu değiştiyse reddet ve geri al → MyCL test takımını
// kendisi koşar → kırmızıysa geri al, yeşilse `tdd-green`. Tura özgü olan yalnız istek, iz satırı ve iletilerdir.

/** Turun kendine özgü kısmı. */
export interface TestOnlyTurnSpec {
  gateLabel: string;
  request: string;
  testCmd: string;
  /** İngilizce denetim ayrıntılarında turun adı (ör. "mutation test-strengthening turn"). */
  auditName: string;
  /** Takımı kıran tur geri alındığında iz ayrıntısı. */
  brokeSuiteTrace: string;
  /** İz satırı: "not-held" (tutmadı ya da üretim kodu reddi), "reverted" (takımı kırdı), "prod-unverified" (denetlenemedi). */
  trace: (kind: "not-held" | "reverted" | "prod-unverified", detail: string) => Promise<void>;
  chat: {
    notHeldNotRestored: string;
    brokeSuite: (restored: boolean) => string;
    prodChanged: (names: string, restored: boolean) => string;
    prodUnverified: string;
  };
}

/** Turun dış dünyası (sınıf verir; testler sahte verir). */
export interface TestOnlyTurnDeps {
  root: string;
  autofix: (gateLabel: string, request: string) => Promise<GateAutofixResult>;
  install: (editedFiles: readonly string[]) => Promise<PostFixInstall>;
  aborted: () => boolean;
  /** Yedekten geri alma (hata → false). */
  restore: (snap: FixSnapshot) => Promise<boolean>;
  /** Turun yedeğine göre değişen dosyalar (hesaplanamazsa null). */
  changedSince: (snap: FixSnapshot | undefined) => Promise<string[] | null>;
  runSuite: (cmd: string) => Promise<{ code: number }>;
  /** Faz 8 denetim kaydı. */
  audit: (event: string, detail: string) => Promise<void>;
  chat: (text: string) => void;
  /** Tur geri alınamadı: takım durumu doğrulanmamış. */
  markUnverified: () => void;
}

export type TestOnlyTurnOutcome = { held: true; snapshot?: FixSnapshot } | { held: false };

/**
 * Prompt 161 + 183 + 208: kapı içi tek test turu. Dönen `held: true` ise tur tuttu, üretim koduna dokunmadı ve MyCL'in takım koşusu
 * yeşil (`tdd-green` yazıldı); `snapshot` turun yedeğidir (çağıran sonraki ölçü düşerse onunla geri alır).
 */
export async function runTestOnlyTurn(t: TestOnlyTurnSpec, d: TestOnlyTurnDeps): Promise<TestOnlyTurnOutcome> {
  const fix = await d.autofix(t.gateLabel, t.request);
  const inst = fix.ran ? await d.install(fixChangedFiles(fix)) : null; // prompt 221: Edit kaydı ∪ dosya durumu
  if (!fixHeld(fix, inst) || d.aborted()) {
    // İnceleme bulgusu: tutmayan turun (yarıda kalan, kurulumu düşen ya da durdurulan) düzenlemeleri MyCL'in koşmadığı kodla
    // kapıya ulaşmasın → yedekten geri alınır (takım tur öncesi yeşil hâline döner). Gevşetme reddi zaten kendini geri aldı.
    // İnceleme bulgusu: `editedFiles` yalnız Edit/MultiEdit'i sayar (Write ya da Bash ile yazılan test görünmez) → yedek varsa
    // her zaman geri al. Gevşetme reddinde geri almayı düzeltme yolu yaptı; onun sonucu kullanılır.
    // Prompt 174 B: eski test reddi de kendini geri aldı (gevşetme reddiyle aynı yol); prompt 175'in susturma reddi de.
    const refusedSelf = !!fix.loosened?.length || !!fix.oldTestRefused?.length || !!fix.suppressionRefused?.length || !!fix.configRefused?.length;
    const needRestore = fix.snapshot !== undefined && !refusedSelf;
    const restored = fix.loosened?.length
      ? fix.loosenedRestored !== false
      : fix.oldTestRefused?.length
        ? fix.oldTestRestored !== false
        : fix.suppressionRefused?.length
        ? fix.suppressionRestored !== false
        : fix.configRefused?.length
        ? fix.configRestored !== false
        : needRestore
        ? await d.restore(fix.snapshot!)
        : true;
    await t.trace(
      "not-held",
      (fix.loosened?.length
        ? "test duzenegi gevsetildi (reddedildi)"
        : fix.oldTestRefused?.length
          ? "eski test degistirildi (reddedildi)"
          : fix.suppressionRefused?.length
          ? "kural susturuldu (reddedildi)"
          : fix.configRefused?.length
          ? "olcu ayari gevsetildi (reddedildi)"
          : fix.budgetExceeded
          ? "sure butcesi asildi (baslamadi)"
          : "duzeltme tutmadi") +
        (needRestore ? (restored ? ", geri alindi" : ", GERI ALINAMADI") : ""),
    );
    if (!restored) {
      d.markUnverified();
      d.chat(t.chat.notHeldNotRestored);
      await d.audit("tdd-unverified", `${t.auditName} did not hold and could not be reverted — suite state unverified`);
    }
    return { held: false };
  }
  // Prompt 183: tur üretim kodunu değiştirdiyse REDDEDİLİR (takım koşusundan önce): yedekten geri alınır.
  if (!(await turnKeptProdCode(t, d, fix.snapshot, fix.editedFiles))) return { held: false };
  const res = await d.runSuite(t.testCmd);
  if (res.code !== 0) {
    // Tur takımı kırdı → turun değişikliği geri alınır; takım tur öncesi yeşil hâlinde (son test sonucu tdd-green kalır).
    const restored = fix.snapshot ? await d.restore(fix.snapshot) : false;
    await t.trace("reverted", restored ? t.brokeSuiteTrace : "geri alinamadi");
    d.chat(t.chat.brokeSuite(restored));
    if (!restored) {
      d.markUnverified();
      await d.audit("tdd-red", `final suite after ${t.auditName}: red, revert failed`);
    }
    return { held: false };
  }
  await d.audit("tdd-green", `final suite (MyCL anchor) after ${t.auditName}: green`);
  return { held: true, ...(fix.snapshot ? { snapshot: fix.snapshot } : {}) };
}

/**
 * Prompt 183: turun değişen dosyaları (yedeğe göre + Edit ile görülenler) üretim kodu içeriyor mu? Karar saf `strengthenProdGuard`'da.
 * Ret → yedekten geri alınır, iz "not-held" "uretim kodu degistirildi (reddedildi)" + dosyalar, görünür ileti; false döner. Liste
 * hesaplanamazsa görünür not ve iz ("prod-unverified"), tur sürer (true).
 */
async function turnKeptProdCode(
  t: TestOnlyTurnSpec,
  d: TestOnlyTurnDeps,
  snap: FixSnapshot | undefined,
  editedFiles: readonly string[],
): Promise<boolean> {
  const root = d.root;
  const edited = editedFiles.map((f) => (isAbsolute(f) ? relative(root, f) : f).replace(/^\.\//, "")).filter((f) => f && !f.startsWith(".."));
  const guard = strengthenProdGuard(await d.changedSince(snap), edited);
  if (guard.kind === "accept") return true;
  if (guard.kind === "unverified") {
    await t.trace("prod-unverified", "uretim dosyasi denetimi yapilamadi (yedege gore degisen dosyalar hesaplanamadi)");
    d.chat(t.chat.prodUnverified);
    return true;
  }
  const names = guard.files.slice(0, 5).join(", ") + (guard.files.length > 5 ? ` (+${guard.files.length - 5})` : "");
  const restored = snap ? await d.restore(snap) : false;
  await t.trace("not-held", `uretim kodu degistirildi (reddedildi): ${names}` + (restored ? ", geri alindi" : ", GERI ALINAMADI"));
  d.chat(t.chat.prodChanged(names, restored));
  if (!restored) {
    d.markUnverified();
    await d.audit("tdd-unverified", `${t.auditName} changed production code and could not be reverted — suite state unverified`);
  }
  return false;
}

// ───────── Kabul ölçütü turu (prompt 208) ─────────
// Deneme 198/200/201: Faz 8 yalnız "testsiz kabul kriterleri" ile düştü (ölçüt adı test adında yok); 32 saniyelik bir test adı
// düzeltmesi için mahkeme, hata analizi ve Faz 0 koştu (5 dk 34 sn). Düşüş ilan edilmeden önce var olan kapı içi düzeltme yolu bir
// kez denenir; olay adları hüküm soneki taşımaz (tutmayan tur ayrı düşüş değildir, düşüş kapının kendisidir).
export const AC_COVERAGE_TURN_EVENT = "ac-coverage-turn";
export const AC_COVERAGE_TURN_RESULT_EVENT = "ac-coverage-turn-result";

/**
 * SAF (prompt 208): kabul ölçütü turu bu geçişte açılır mı? Yalnız CLI kipinin ana geçişinde, kanıtın kaynağı test dosyalarıyken ve
 * kapıyı düşüren TEK ölçü kanıtsız kabul ölçütüyken (son takım koşusu yeşil, teknik borç yok, "kırmızı önce" tutuyor). Geçiş başına
 * bir tur. Süre bütçesi aşılmışsa tur başlamaz ve bu görünür yazılır (`note`); öteki durumlarda bugünkü yol, not yok.
 */
export function acCoverageTurnStep(p: {
  cliMode: boolean;
  isFixMode: boolean;
  acSource: "test-dosyası" | "beyan";
  acIds: readonly string[];
  uncovered: readonly string[];
  gate: Pick<TddGateDecision, "pass" | "acCoverageOk" | "tddOk">;
  finalSuiteRun: boolean;
  techDebtCount: number;
  reproOk: boolean;
  testCmd: string | null;
  alreadyUsed: boolean;
  userAborted: boolean;
  budgetExceeded: { elapsedMs: number; budgetMs: number } | null;
}): { run: true } | { run: false; reason: string; note?: string } {
  if (!p.cliMode || p.isFixMode || p.acSource !== "test-dosyası" || p.acIds.length === 0) return { run: false, reason: "kip ya da kaynak uygun degil" };
  const onlyAc = !p.gate.pass && !p.gate.acCoverageOk && p.uncovered.length > 0 && p.gate.tddOk && p.finalSuiteRun && p.techDebtCount === 0 && p.reproOk;
  if (!onlyAc) return { run: false, reason: "dusus nedeni yalniz kanitsiz olcut degil" };
  if (p.alreadyUsed) return { run: false, reason: "bu geciste tur zaten acildi" };
  if (p.userAborted) return { run: false, reason: "kullanici durdurdu" };
  if (!p.testCmd) return { run: false, reason: "test komutu yok" };
  if (p.budgetExceeded) {
    return {
      run: false,
      reason: "sure butcesi asildi",
      note:
        `⏱️ Faz 8 süre bütçesini aştı (${fmtMin(p.budgetExceeded.elapsedMs)} dk / bütçe ${fmtMin(p.budgetExceeded.budgetMs)} dk) — ` +
        "testsiz kabul ölçütü için kapı içi düzeltme turu başlatmıyorum; kapı düşüşü bugünkü yoldan ilerliyor.",
    };
  }
  return { run: true };
}

/** SAF (prompt 208): kabul ölçütü turunun isteği. `reason`: kapının bugünkü düşüş metni (aranan dosyalar ve adlandırma kuralı). */
export function acCoverageFixRequest(p: { uncovered: ReadonlyArray<{ id: string; text: string }>; reason: string }): string {
  return [
    "The Phase 8 gate failed ONLY because these acceptance criteria have no test written in this request whose name carries the criterion name:",
    ...p.uncovered.map((u) => `- ${u.id}: ${u.text}`),
    `Gate message: ${p.reason}`,
    "Do this:",
    "1. First check whether a test written in this request already exercises this criterion's behavior. If it does, add the criterion name to that test's name.",
    "2. If none does, write a short test that exercises that behavior, with the criterion name in its name.",
    "3. Do NOT rename a test that carries another criterion's name — that would leave the other criterion without a test.",
    "4. Do NOT touch production code, and do NOT touch tests that existed before this request.",
  ].join("\n");
}

/**
 * Prompt 208: kabul ölçütü turunun akışı. Tur tutmazsa "not-held" (tur kendi geri almasını yaptı). Tutarsa kapı BAŞTAN ölçülür
 * (`remeasure`; takım koşturulamadıysa null): geçerse yeni ölçü döner; geçmezse turun değişikliği yedeğinden geri alınır.
 */
export async function acCoverageTurnFlow<M extends { gate: { pass: boolean } }>(f: {
  turn: () => Promise<TestOnlyTurnOutcome>;
  remeasure: () => Promise<M | null>;
  restore: (snap: FixSnapshot) => Promise<boolean>;
}): Promise<{ kind: "passed"; measured: M } | { kind: "not-held" } | { kind: "still-failing"; restored: boolean }> {
  const t = await f.turn();
  if (!t.held) return { kind: "not-held" };
  const m = await f.remeasure();
  if (m && m.gate.pass) return { kind: "passed", measured: m };
  const restored = t.snapshot ? await f.restore(t.snapshot) : false;
  return { kind: "still-failing", restored };
}

/** Faz 8 kapısının bir ölçümü (prompt 208: ölçüm ayrı işlevde, tur sonrası baştan yapılabilsin). */
export interface TddGateMeasure {
  suiteExecutionFailed: false;
  gate: TddGateDecision;
  greens: number;
  reds: number;
  minGreens: number;
  techDebtCount: number;
  finalSuiteRun: boolean;
  repro: ReproFirstResult;
  acCov: { tagged: boolean; covered: string[]; uncovered: string[] };
  acIds: string[];
  acSource: "test-dosyası" | "beyan";
  acSearched: string[];
}

/** SAF: `gate repro` iz satırının alanları (en çok 20 yol; fazlası sayıyla). */
export function reproTraceFields(isFixMode: boolean, r: ReproFirstResult): Record<string, unknown> {
  const changed = r.changed ?? [];
  const runtime = changed.filter((f) => isRuntimeProdFile(f));
  const cap = (list: string[]) =>
    list.length > 20 ? [...list.slice(0, 20), `… +${list.length - 20} dosya daha`] : list;
  return {
    fix_mode: isFixMode,
    repro_required: r.reproRequired,
    repro_ok: r.reproOk,
    exempt_category: r.exemptCategory,
    list_state: r.listState,
    static_proof: r.staticProof,
    repro_source: r.reproSource,
    baseline_fixed_count: r.baselineFixedCount,
    changed_count: r.changed === null ? null : changed.length,
    changed: cap(changed),
    runtime_prod_count: runtime.length,
    runtime_prod: cap(runtime),
  };
}

/**
 * Fix modu "kırmızı önce" (repro-first) kararı. 2026-11-27'de `evaluateGate` içinden DAVRANIŞ DEĞİŞMEDEN çıkarıldı
 * (testlenebilsin ve kararın girdileri kayda geçsin — koşu 18'de muafiyetin neden uygulanmadığı hiçbir kayıtta yoktu).
 * Muafiyet varsa `repro-exempt` denetim satırını yazar; sonunda `gate repro` iz satırını yazar. Kapının kararını
 * DEĞİŞTİRMEZ.
 */
export async function evaluateReproFirst(i: ReproFirstInput): Promise<ReproFirstResult> {
  // Fix modu: repro-first ZORUNLU — kırmızı (repro) önce, sonra yeşil sırası
  // (YZLLM prensip 1: repro yazmadan dokundurma). v15.10: yalnız MANTIK
  // değişikliklerinde zorunlu — backend fix her zaman; UI fix'te değişen
  // dosyalarda stil/markup dışı kod varsa. Salt-kozmetik tweak → muaf (repro
  // testi anlamsız). Fix dışı: muaf.
  let reproRequired = i.isFixMode && i.pendingBackendFix;
  let changedForRepro: string[] | null = null;
  let listState: ReproListState = i.isFixMode ? "yedek-yok" : "kipte-değil";
  let staticProof = "denenmedi";
  if (i.isFixMode && i.checkpointRef) {
    try {
      changedForRepro = await getChangedFiles(i.projectRoot, i.checkpointRef);
      listState = changedForRepro.length > 0 ? "liste-güvenilir" : "liste-boş";
      if (!reproRequired) reproRequired = changedForRepro.some((f) => !isCosmeticFile(f));
    } catch {
      listState = "git-okunamadı";
      reproRequired = true; // belirsizse güvenli taraf: repro iste
    }
  } else if (i.isFixMode && i.fixSnapshot?.method === "copy") {
    // KÖK FIX (YZLLM 2026-07-15, cave döngüsü): git-checkpoint YOK (foreign/copy/non-git → checkpointRef=null) ama
    // copy-yedek VAR → değişen dosyaları İÇERİK-farkıyla türet → repro-first muafiyetleri (test-only/config-only)
    // git ile AYNI çalışsın (parity; imkansız-repro döngüsü kırılır). changedFilesVsSnapshot null (okuma güvenilmez)
    // → changedForRepro null kalır + reproRequired DOKUNULMAZ (fail-safe = repro zorunlu; muafiyet yalnız GÜVENİLİR
    // değişiklik-listesinde düşer, eksik listeyle yanlış "test-only" YOK).
    try {
      changedForRepro = await changedFilesVsSnapshot(i.fixSnapshot, i.projectRoot);
      listState =
        changedForRepro === null ? "kopya-okunamadı" : changedForRepro.length > 0 ? "liste-güvenilir" : "liste-boş";
      if (changedForRepro && !reproRequired) reproRequired = changedForRepro.some((f) => !isCosmeticFile(f));
    } catch {
      listState = "kopya-okunamadı";
      reproRequired = true; // belirsizse güvenli taraf: repro iste
    }
  }
  // TEK GENERIC MUAFİYET (YZLLM 2026-07-16, "çözümler her zaman generic"): eski üç reaktif
  // görev-sınıfı bloğu (static-only 06-19, test-only samsung 06-20, config-only Vestel 06-21)
  // tek kurala indi — repro zorunlu ⇔ değişenler içinde static olduğu KANITLANAMAYAN en az bir
  // RUNTIME PROD dosyası var (isRuntimeProdFile = kaynak uzantı + !test + !kök-build-config).
  //  - runtime prod YOK (test/config/kozmetik/manifest/feature karışımı dahil) → repro imkansız/anlamsız → muaf.
  //  - runtime prod VAR + git checkpoint → static-only kanıtı denenir. MAHKEME FIX (A2): kanıt diff'i
  //    yalnız runtime-prod'a DEĞİL, test+kozmetik DIŞINDAKİ TÜM değişen dosyalara bakar (staticProofPaths) —
  //    kaynak-uzantısız ama davranış taşıyan dosya (data.json/.sql/.sh…) kanıtı bozar, muafiyet düşmez.
  //    (Kasıtlı delta korunur: test dosyasına eklenen runtime satır prod kanıtını bozmaz; kozmetik tanımı
  //    gereği mantık taşımaz.) Untracked yeni dosya diff'te görünmez → static sayılmaz (güvenli taraf;
  //    MAHKEME FIX A3: kontrol substring değil, diff dosya-başlıklarının parse'ı — filesInUnifiedDiff).
  //  - copy yolunda satır-diff kanıtı yok → runtime prod değiştiyse repro AYNEN zorunlu (fail-safe).
  // changedForRepro null (tespit güvenilmez) → HİÇ muafiyet yok (fail-safe). Suite-green (tddOk) +
  // tech-debt + AC-coverage kontrolleri AYNEN kalır → gate ZAYIFLAMAZ.
  let exemptCategory: string | null = null;
  let exemptNote = "";
  if (reproRequired && i.isFixMode && typeof i.gateFixFailedPhase === "number") {
    // Prompt 75: kapı düzeltmesi — değişen dosya listesinden bağımsız (kanıt kapının yeniden koşusudur, test değil).
    exemptCategory = "kapı-düzeltmesi";
    exemptNote = ` düşen_faz=${i.gateFixFailedPhase} — kanıt: düzeltmeden sonra Faz ${i.gateFixFailedPhase} kapısının MyCL tarafından yeniden koşup geçmesi`;
  } else if (reproRequired && changedForRepro && changedForRepro.length > 0) {
    if (nonRuntimeProdExempt(changedForRepro)) {
      exemptCategory = "runtime-prod-değişikliği-yok";
    } else if (i.checkpointRef) {
      try {
        const evidencePaths = staticProofPaths(changedForRepro);
        const diff = await getDiffSinceRef(i.projectRoot, i.checkpointRef, evidencePaths);
        const diffFiles = filesInUnifiedDiff(diff);
        // Kanıt kümesindeki dosya diff'te YOKSA yeni (untracked) dosyadır → olası runtime kod, static sayma.
        const hasNewFile = evidencePaths.some((f) => !diffFiles.has(f));
        if (diff && !hasNewFile && isStaticOnlyChange(diff)) {
          exemptCategory = "static-only";
          staticProof = "tuttu";
        } else {
          staticProof = "kanıt tutmadı ya da yeni dosya var";
        }
      } catch {
        staticProof = "okunamadı";
        /* belirsizse reproRequired aynı kalır (güvenli taraf) */
      }
    }
  }
  if (exemptCategory) {
    reproRequired = false;
    await appendAudit(i.projectRoot, {
      ts: Date.now(),
      phase: 8,
      event: "repro-exempt",
      caller: "mycl-orchestrator",
      detail: exemptNote
        ? `kategori=${exemptCategory}${exemptNote}; suite-green+AC-coverage+tech-debt guard'ları AYNEN kalır`
        : `kategori=${exemptCategory} dosya=${changedForRepro?.length ?? 0} — runtime kırmızı→yeşil imkansız/anlamsız; suite-green+AC-coverage+tech-debt guard'ları AYNEN kalır`,
    }).catch((e) => log.error("phase-8", "repro-exempt audit yazılamadı (denetim izi eksik)", { error: String(e) }));
  }
  const observedOk = hasReproRedThenGreen(i.events);
  const baselineFixed = i.baselineFixed ?? [];
  // Prompt 60: gözlenen kırmızı→yeşil yoksa "temelde kırık test yeşile döndü" kanıtına bakılır. Değişen test dosyalarının
  // yeni olup olmadığı yalnız gerekince (kanıt adayı varken) sorulur.
  let baselineFixedOk = false;
  if (reproRequired && !observedOk && i.isFixMode && listState === "liste-güvenilir" && changedForRepro && baselineFixed.length > 0) {
    const newTestFiles = await provenNewTestFiles(i, changedForRepro.filter((f) => looksLikeTestFile(f)));
    baselineFixedOk = baselineFixedProof({
      isFixMode: i.isFixMode,
      listState,
      changed: changedForRepro,
      newTestFiles,
      baselineFixed,
    });
  }
  const reproOk = !reproRequired || observedOk || baselineFixedOk;
  const reproSource: ReproSource = !reproRequired
    ? "not-required"
    : observedOk
      ? "observed-red"
      : baselineFixedOk
        ? "baseline-fixed"
        : "none";
  const result: ReproFirstResult = {
    reproRequired,
    reproOk,
    exemptCategory,
    changed: changedForRepro,
    listState,
    staticProof,
    reproSource,
    baselineFixedCount: baselineFixed.length,
  };
  // İz satırı (kapının kararını değiştirmez): `gate evaluate` satırına dokunulmadı, bu ikinci satırdır.
  log.info("phase-8", "gate repro", reproTraceFields(i.isFixMode, result));
  return result;
}

/**
 * Prompt 60: değişen test dosyalarından bu geçişten ÖNCE olmadığı kanıtlananlar (yeni eklenenler). Git yedeğinde dosya
 * yedek commit'inde yoksa yeni; kopya yedeğinde yedek klasöründe yoksa yeni. Belirsiz olan kümeye girmez (değişmiş sayılır).
 */
async function provenNewTestFiles(i: ReproFirstInput, changedTests: readonly string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const rel of changedTests) {
    let existed: boolean | null = null;
    if (i.checkpointRef) existed = await fileExistsAtRef(i.projectRoot, i.checkpointRef, rel);
    else if (
      i.fixSnapshot?.method === "copy" &&
      i.fixSnapshot.dir &&
      existsSync(i.fixSnapshot.dir) && // yedek klasörü yoksa "dosya yoktu" denemez (belirsiz → değişmiş sayılır)
      !rel.split(/[\\/]/).includes("..")
    ) {
      existed = existsSync(join(i.fixSnapshot.dir, rel));
    }
    if (existed === false) out.add(rel);
  }
  return out;
}

/**
 * SAF (2026-11-29, prompt 68): düşman testi ajanının beyanı ile MyCL'in ondan sonraki tam takım koşusu. Koşu 58: ajan
 * "AC ihlali bulunamadı" dedi (`broke:false`) ama yazdığı testlerin dördü kırmızıydı; Faz 9 onları "önceden kırık" saydı,
 * ikisi Faz 14'te düştü ve gerçek bir AC ihlali çıktı. Takım yeşilse bugünkü gibi; ajan ihlali zaten bildirdiyse (kendi
 * `adversarial-test-fail` olayı yazıldı) tekrar yok; beyan "ihlal yok" ve takım kırmızıysa çelişki (bulgu).
 */
export function adversarialSuiteVerdict(p: {
  claimedBroke: boolean;
  suiteCode: number;
  failures: readonly string[];
}): { kind: "green" | "already-reported" } | { kind: "contradiction"; parsed: boolean; detail: string; message: string } {
  if (p.suiteCode === 0) return { kind: "green" };
  if (p.claimedBroke) return { kind: "already-reported" };
  const parsed = p.failures.length > 0;
  const shown = p.failures.slice(0, 5).map((f) => (f.length > 120 ? `${f.slice(0, 120)}…` : f));
  const more = p.failures.length > shown.length ? ` (+${p.failures.length - shown.length} daha)` : "";
  return {
    kind: "contradiction",
    parsed,
    detail: parsed
      ? `MyCL observed after adversarial tester: suite red, ${p.failures.length} failing (${shown.join(" | ")}${more}); agent claimed broke=false`
      : `MyCL observed after adversarial tester: suite red (exit ${p.suiteCode}), failing tests could not be parsed; agent claimed broke=false`,
    message: parsed
      ? `⚠️ Düşman testi "ihlal yok" dedi ama yazdığı testlerden ${p.failures.length} tanesi kırmızı: ${shown.join("; ")}${more}. Faz 9 ele alacak.`
      : `⚠️ Düşman testi "ihlal yok" dedi ama test takımı kırmızı (çıkış ${p.suiteCode}; kırık testler ayrıştırılamadı). Faz 9 ele alacak.`,
  };
}

/**
 * SAF (prompt 115, koşu 87): uygulama bütünlüğü düzeltmesinden sonraki takım koşusunun kararı. `base` = düzeltmeden önce
 * zaten kırık testler (düzeltme kipinde çapanın temeli; ana geçişte düşman testinden sonra koşan takımın kırıkları); null =
 * temel yok. Yeşil → ok. Temel varken ve kırıklar ayrıştırılabiliyorsa yalnız temelde OLMAYAN kırık "bozdu" sayılır;
 * temel yoksa ya da kırık ayrıştırılamadıysa mutlak kırmızı bozdu sayılır (bugünkü gibi).
 */
export function appFixSuiteVerdict(
  res: { code: number; stdout: string; stderr: string },
  base: ReadonlySet<string> | null,
): { ok: true } | { ok: false; reason: string } {
  if (res.code === 0) return { ok: true };
  if (base) {
    const after = parseFailures(`${res.stdout}\n${res.stderr}`);
    if (after.size > 0) {
      const reg = computeRegression(new Set(base), after);
      if (reg.regressed.length === 0) return { ok: true };
      return { ok: false, reason: `new failing tests: ${reg.regressed.slice(0, 5).join(" | ")}` };
    }
  }
  // Prompt 283: temel yoksa ya da kırıklar temelle ayrıştırılamadıysa da okunabilen düşen testler adlandırılır (hata analizi).
  const names = [...parseFailures(`${res.stdout}\n${res.stderr}`)];
  const tail = (res.stderr || res.stdout).slice(-300);
  return { ok: false, reason: names.length > 0 ? `${testNamesLine(names)}\n${tail}` : tail };
}

/**
 * SAF (prompt 115): düşman testinden sonra koşan takımın kırıkları — uygulama düzeltmesinden sonraki denetimin temeli.
 * Yalnız takım kırmızı VE kırıklar ayrıştırılabildiyse küme; yeşil ya da ayrıştırılamayan kırmızı → null (bugünkü mutlak
 * davranış).
 */
export function postAdversarialFailures(code: number, output: string): Set<string> | null {
  if (code === 0) return null;
  const f = parseFailures(output);
  return f.size > 0 ? f : null;
}

/** Prompt 221: düşman testi çağrısında dosya durumundan bulunan test dosyalarının denetim olayı (ayrıntı: sayı ve ilk yollar). */
export const ADVERSARIAL_FILE_STATE_EVENT = "adversarial-file-state-tests";

/**
 * SAF (prompt 221): düşman testi çağrısında projede beliren test dosyaları — çağrıdan sonraki listede olup önceki listede olmayan,
 * `isTestPath` ile test sayılan ve ajanın `Write`/`Edit` listesinde olmayanlar (köke göreli, sıralı). Kabukla yazılan test (heredoc,
 * `cat >`) araç listesine düşmez; listeler karalama temizliğinin ölçüsüdür (`listProjectFilesStrict`, bağımlılık ve çıktı klasörleri
 * dışarıda). Çağrıda içeriği değişen eski dosya bu ölçüde görünmez.
 */
export function adversarialFileStateTests(
  before: readonly string[],
  after: readonly string[],
  written: readonly string[],
  projectRoot: string,
): string[] {
  const had = new Set(before);
  const seen = new Set(adversarialProjectFiles(written, projectRoot));
  return [...new Set(after)].filter((f) => !had.has(f) && !seen.has(f) && isTestPath(f)).sort();
}

/** Prompt 221: Faz 8 borç taramasına dosya durumundan eklenen üretim dosyalarının denetim olayı (ayrıntı: sayı ve ilk yollar). */
export const TECH_DEBT_FILE_STATE_EVENT = "tdd-tech-debt-file-state";

/**
 * SAF (prompt 221): bu istekte değişen dosyalardan Faz 8 borç taramasına girecek olanlar — çalışan üretim kodu (`isRuntimeProdFile`:
 * kaynak uzantılı, test değil, kök derleme ya da test ayarı değil) ve test çıktısı ya da bağımlılık klasöründe olmayan.
 */
export function gateDebtFileStateExtras(files: readonly string[]): string[] {
  return [...new Set(files)].filter((f) => isRuntimeProdFile(f) && !f.split("/").some((s) => DENY_SEGMENTS.has(s)));
}

/** Prompt 189 A2: düşman testinden hemen sonraki takım koşusunun kaydı (yinelemenin denetim kaydında; Faz 9 dağıtımı okur). */
export const ADVERSARIAL_RED_TESTS_EVENT = "adversarial-red-tests";

/** Prompt 189 A2: `ADVERSARIAL_RED_TESTS_EVENT` ayrıntısı (JSON). */
export interface AdversarialRedTests {
  /** Takımı koşan komut; temel başka bir komutla alındıysa karşılaştırma yapılmaz. */
  cmd: string;
  /** Kırık kalan testler. Boş: takım yeşildi. null: bilinmiyor (takım koşamadı ya da kırıklar ayrıştırılamadı). */
  failures: string[] | null;
  /** Düşman testi ajanının `Write`/`Edit` çağrılarındaki, o an proje içinde diskte duran dosyalar (köke göreli). */
  files: string[];
  /**
   * Prompt 252: `files` içinden ajanın bu çağrıda YARATTIKLARI (çağrıdan önce projede yoktu; bu istekten önce var olan ya da Faz 8'in
   * kendi testi olamaz). Çağrı öncesi dosya listesi alınamadıysa alan yok (çürütülen bulgunun testi kaldırılmaz).
   */
  created?: string[];
}

/** Kaydın en uzun ayrıntısı: aşılırsa kırık kümesi bilinmiyor yazılır (kesilmiş liste kanıt sayılmaz; satır tek parça kalır). */
const ADVERSARIAL_RED_TESTS_MAX_CHARS = 3_500;

/** SAF (prompt 189 A2): kaydın ayrıntısı. Sınır aşılırsa liste kesilmez, küme bilinmiyor yazılır (kapanış olmaz). */
export function adversarialRedTestsDetail(r: AdversarialRedTests): string {
  const full = JSON.stringify(r);
  return full.length <= ADVERSARIAL_RED_TESTS_MAX_CHARS ? full : JSON.stringify({ cmd: r.cmd, failures: null, files: [] });
}

/** SAF (prompt 189 A2): kayıt ayrıntısını oku; biçim tutmazsa null. */
export function parseAdversarialRedTests(detail: unknown): AdversarialRedTests | null {
  try {
    const o = JSON.parse(String(detail ?? "")) as Record<string, unknown>;
    const { cmd, failures, files } = o;
    const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
    if (typeof cmd !== "string" || !strings(files) || !(failures === null || strings(failures))) return null;
    return { cmd, failures, files, ...(strings(o.created) ? { created: o.created } : {}) };
  } catch {
    return null;
  }
}

/**
 * SAF (prompt 189 A2): yinelemenin (`sinceTs`'ten beri) düşman testi koşularının birleşik kaydı; hiç kayıt yoksa null. Birden çok
 * koşu varsa kırıklar ve dosyalar birleşir. Bir kayıt okunamıyorsa, bir koşunun kümesi bilinmiyorsa ya da komutlar farklıysa küme
 * bilinmiyor sayılır (kapanış olmaz).
 */
export function adversarialRedTestsSince(
  events: ReadonlyArray<{ phase: number; event: string; ts?: number; detail?: unknown }>,
  sinceTs: number,
): AdversarialRedTests | null {
  const recs: AdversarialRedTests[] = [];
  let unreadable = false;
  for (const e of events) {
    if (e.phase !== 8 || e.event !== ADVERSARIAL_RED_TESTS_EVENT || (e.ts ?? 0) < sinceTs) continue;
    const r = parseAdversarialRedTests(e.detail);
    if (r) recs.push(r);
    else unreadable = true;
  }
  if (recs.length === 0) return unreadable ? { cmd: "", failures: null, files: [] } : null;
  const cmd = recs[0].cmd;
  const known = !unreadable && recs.every((r) => r.failures !== null && r.cmd === cmd);
  return {
    cmd,
    failures: known ? [...new Set(recs.flatMap((r) => r.failures ?? []))] : null,
    files: [...new Set(recs.flatMap((r) => r.files))],
    // Prompt 252: yaratılan dosyalar yalnız her koşu bildiriyorsa bilinir.
    ...(recs.every((r) => r.created) ? { created: [...new Set(recs.flatMap((r) => r.created ?? []))] } : {}),
  };
}

/** Prompt 252: çürütülen düşman testi bulgusunun kırmızı testleri için kaldırma kararı. */
export type RefutedAdversarialPlan =
  | { kind: "none" }
  | { kind: "keep"; reason: string }
  | { kind: "remove"; files: Array<{ file: string; tests: string[] }>; unmatched: number };

/**
 * SAF (prompt 252, deneme 273): Faz 9 çürütücüsü düşman testi bulgusunu yanlış alarm saydıysa kırmızı testi diskte kalmasın. Prompt
 * 218 C'nin geçersiz test deseni: dosya bütünüyle kaldırılır (test dosyasının içinden tek test çıkarmak dile bağlı olurdu, kural 1).
 * Yalnız düşman testi ajanının bu çağrıda YARATTIĞI ve kırık test adında yolu geçen dosyalar; doğrulanan ya da hükmü okunamayan
 * başka bir düşman testi bulgusu varsa hiçbir şey kaldırılmaz (hangi testin hangi bulguya ait olduğu ayrılamaz).
 */
export function refutedAdversarialPlan(
  rec: AdversarialRedTests | null,
  verdicts: { refuted: number; other: number },
): RefutedAdversarialPlan {
  if (verdicts.refuted === 0) return { kind: "none" };
  if (verdicts.other > 0) {
    return { kind: "keep", reason: "aynı incelemede doğrulanan ya da hükmü okunamayan bir düşman testi bulgusu da var; kırmızı testlerin hangi bulguya ait olduğu ayrılamıyor" };
  }
  if (!rec || rec.failures === null) return { kind: "keep", reason: "düşman testinden sonraki kırık test listesi bilinmiyor" };
  if (rec.failures.length === 0) return { kind: "none" };
  if (!rec.created) return { kind: "keep", reason: "düşman testi ajanının yarattığı dosyalar bilinmiyor" };
  const failures = rec.failures;
  const files = rec.created
    .map((file) => ({ file, tests: failures.filter((t) => t.includes(file)) }))
    .filter((f) => f.tests.length > 0);
  if (files.length === 0) {
    return {
      kind: "keep",
      reason: "kırık testler düşman testi ajanının yarattığı dosyalarda bulunamadı (başka dosyadaki ya da bu istekten önce var olan test bu yolla kaldırılmaz)",
    };
  }
  const matched = new Set(files.flatMap((f) => f.tests));
  return { kind: "remove", files, unmatched: failures.filter((t) => !matched.has(t)).length };
}

/**
 * SAF (prompt 189 A2): düşman testi ajanının `Write`/`Edit` yollarından proje içindekiler (köke göreli, `/` ayraçlı, tekil,
 * sıralı). Ad deseniyle süzülmez (kural 1: test klasörü düzeni stack'e göre değişir; ajan projeye yalnız test dosyası yazar).
 */
export function adversarialProjectFiles(written: readonly string[], projectRoot: string): string[] {
  const out = new Set<string>();
  for (const w of written) {
    if (!w.trim()) continue;
    const rel = relative(projectRoot, isAbsolute(w) ? w : join(projectRoot, w)).split("\\").join("/");
    if (!rel || rel === ".." || rel.startsWith("../") || isAbsolute(rel)) continue;
    out.add(rel);
  }
  return [...out].sort();
}

/** Prompt 189 A2: kanıtla kapanışın kararı; kapanmıyorsa iz satırına giden neden. */
export type EvidenceClosure = { close: true } | { close: false; reason: string };

/**
 * SAF (prompt 189 A2, deneme 162): kaynağı düşman testi olan bulgunun geçişi ajan koşmadan kapanır mı. Dört koşulun dördü de
 * MyCL'in kendi ölçümü (ajan beyanı sayılmaz):
 * 1. Düşman testinden hemen sonraki takım koşusunda kırık kalan testlerin kümesi biliniyor ve boş değil.
 * 2. Geçiş öncesi alınan test temelinde (aynı komutla) bu testlerin hiçbiri kırık değil.
 * 3. Bu dağıtımın daha önceki bir geçişi kapılarını geçerek tamamlandı ve temelde kırık olup yeşile dönen test sayısı sıfırdan büyük.
 * 4. Düşman testi ajanının yazdığı dosyalar biliniyor ve hepsi diskte duruyor.
 * Biri tutmuyorsa ya da bilgi yoksa geçiş bugünkü gibi koşar.
 */
export function evidenceClosureDecision(i: {
  red: AdversarialRedTests | null;
  baseline: { failures: ReadonlySet<string> } | null;
  baselineCmd: string | null;
  earlierPassFixedCount: number;
  present: ReadonlySet<string>;
}): EvidenceClosure {
  const r = i.red;
  if (!r || r.failures === null) return { close: false, reason: "red_set_unknown" };
  if (r.failures.length === 0) return { close: false, reason: "red_set_empty" };
  if (!i.baseline || i.baselineCmd === null) return { close: false, reason: "no_baseline" };
  if (i.baselineCmd !== r.cmd) return { close: false, reason: "baseline_cmd_differs" };
  const base = i.baseline.failures;
  if (r.failures.some((t) => base.has(t))) return { close: false, reason: "still_red_in_baseline" };
  if (!(i.earlierPassFixedCount > 0)) return { close: false, reason: "no_earlier_fix" };
  if (r.files.length === 0) return { close: false, reason: "files_unknown" };
  if (!r.files.every((f) => i.present.has(f))) return { close: false, reason: "files_missing" };
  return { close: true };
}

/**
 * SAF (prompt 56): "önce kırmızı" kararına giden olaylar. Düzeltme kipinde yalnız bu düzeltme geçişinin (ajanın başladığı
 * andan sonraki) olayları; ana geçişte olduğu gibi bütün yineleme olayları.
 */
export function reproEventsForPass<T extends { ts: number }>(events: readonly T[], isFixMode: boolean, passStartTs: number): T[] {
  return isFixMode ? events.filter((e) => e.ts >= passStartTs) : [...events];
}

/**
 * Fix modu repro-first kontrolü: olay akışında bir `tdd-red` (repro testi
 * başarısız = bug üretildi) ardından DAHA SONRA bir `tdd-green` var mı? Bu sıra
 * "önce bug'ı kırmızıyla üret, sonra yeşil yap" disiplinini objektifleştirir.
 * Sadece yeşil (repro yok) → false → gate fix modunda reddeder. Export — testlenebilir.
 */
export function hasReproRedThenGreen(events: Array<{ event: string }>): boolean {
  let sawRed = false;
  for (const e of events) {
    if (e.event === "tdd-red") sawRed = true;
    else if (e.event === "tdd-green" && sawRed) return true;
  }
  return false;
}

// Dosya sınıflandırma (kaynak/test/kozmetik/config) 2026-07-16'da file-classify.ts'e
// taşındı — TEK kaynak (eski üç tutarsız kopyanın birleşimi). Buradan re-export:
// mevcut import yolları (testler) kırılmadan çalışır.
export {
  isTestPath,
  isProdPath,
  isCosmeticFile,
  isFeatureFile,
  isBuildConfigFile,
} from "./file-classify.js";

// YZLLM gate-fix #1 (2026-06-19): Faz 8 repro-gate GÖREV-SINIFI-DUYARLI. Tip-only refactor / ölü-kod
// removal / re-export düzenlemesi gibi STATIC-ONLY değişikliklerde runtime kırmızı→yeşil repro İMKANSIZ
// (silinen/tip-seviyesi kodun çalıştırılabilir davranışı yok) → repro gate reddedince fix hiç uygulanmaz
// (canlı döngü: Faz 11 simplify-fail → Faz 8 → reddet → affected=0 → Faz 11 → …; orkestratör doğruladı).
// Çözüm: değişiklik static-only ise repro ZORUNLU DEĞİL — final tam-suite yeşili (gate'in AYRI kontrolü)
// regresyonu yine yakalar (gate ZAYIFLAMAZ; yalnız "kırmızı-önce" disiplini imkansız olunca düşer).
/** SAF: --unified=0 diff'inde eklenen satır tip/yorum/boş/import-type/re-export/kapanış mı (runtime DEĞİL). */
export function isStaticSafeAddedLine(content: string): boolean {
  const c = content.trim();
  if (c === "") return true;                                   // boş satır
  if (/^(\/\/|\/\*|\*\/?|#|<!--|-->)/.test(c)) return true;    // yorum
  if (/^[)\]};,]+;?$/.test(c)) return true;                    // yalnız kapanış/ayraç (reformat)
  if (/^(export\s+)?(type|interface)\b/.test(c)) return true;  // type/interface bildirimi
  if (/^import\s+type\b/.test(c)) return true;                 // import type
  if (/^export\s+type\b/.test(c)) return true;                 // export type
  if (/^export\s*\{[^}]*\}\s*(from\s+['"][^'"]+['"])?;?$/.test(c)) return true; // re-export
  return false;                                                // diğer her şey = runtime kod (güvenli taraf)
}
/**
 * SAF: değişiklik STATIC-ONLY mi (tip-only/ölü-kod/re-export). EKLENEN her satır static-safe VE en az bir
 * +/- değişiklik var → true. Tek bir runtime statement eklenmişse → false (repro gerekir). Sadece silme
 * (ölü-kod) → eklenen yok → static-only. Boş diff → false (sınıflandırılamaz, güvenli taraf).
 */
export function isStaticOnlyChange(unifiedDiff: string): boolean {
  let sawChange = false;
  for (const raw of unifiedDiff.split("\n")) {
    if (raw.startsWith("+++") || raw.startsWith("---")) continue; // dosya başlığı (+++/---)
    const added = raw.startsWith("+");
    const removed = raw.startsWith("-");
    if (!added && !removed) continue;        // context / @@ hunk / diff/index metadata
    sawChange = true;
    if (removed) continue;                   // silme her zaman static-safe (ölü-kod/refactor)
    if (!isStaticSafeAddedLine(raw.slice(1))) return false; // eklenen runtime kod → repro şart
  }
  return sawChange;
}
// Yaygın test runner pattern'leri. Faz 8 audit observer Bash command'ı bu
// listeye karşı test eder; match olursa exit code 0→tdd-green, nonzero→tdd-red
// yazar. Yeni runner gerekirse buraya ekle.
/**
 * SAF: repro-first'ün "runtime prod değişikliği yok" muafiyeti — değişen dosya listesi
 * GÜVENİLİR (non-null, non-boş) ve İÇİNDE runtime prod dosyası YOK ise true.
 * (test/config/kozmetik/manifest/feature karışımı → düzeltilecek prod kod-yolu bug'ı yok →
 * kırmızı→yeşil repro imkansız/anlamsız.) null/boş liste → false (fail-safe: repro kalır).
 * Export — birim testlenebilir (evaluateGate'teki tek generic muafiyetin çekirdeği).
 */
export function nonRuntimeProdExempt(changed: string[] | null): boolean {
  if (!changed || changed.length === 0) return false;
  return changed.every((f) => !isRuntimeProdFile(f));
}

/**
 * SAF (MAHKEME FIX A2, 2026-07-16): static-only KANIT diff'ine girecek dosyalar — test ve
 * kozmetik HARİÇ her değişen dosya. Kaynak-uzantısız ama davranış taşıyan dosyalar
 * (data.json, .sql, .sh, Dockerfile…) kanıtta KALIR: içlerindeki değişiklik static-safe
 * çıkmayacağı için muafiyeti bozar (kuşkuda repro iste). Test dosyası dışlanır (kasıtlı
 * delta: test'e eklenen runtime satır prod kanıtını bozmasın); kozmetik tanımı gereği
 * mantık taşımaz (COSMETIC_EXTS).
 */
export function staticProofPaths(changed: readonly string[]): string[] {
  return changed.filter((f) => !isTestPath(f) && !isCosmeticFile(f));
}

/**
 * SAF (MAHKEME FIX A3, 2026-07-16): unified diff'te GERÇEKTEN görünen dosya yolları —
 * `--- a/<p>` / `+++ b/<p>` başlıklarından parse edilir. Eski `diff.includes(path)`
 * substring kontrolü, dosya adı bir yorum SATIRININ İÇİNDE metin olarak geçtiğinde
 * yanılıyordu (yeni untracked prod dosyası "diff'te var" sanılıp static muafiyeti
 * sızdırabilirdi). /dev/null (eklenen/silinen taraf) yok sayılır.
 */
export function filesInUnifiedDiff(unifiedDiff: string): Set<string> {
  const files = new Set<string>();
  for (const line of unifiedDiff.split("\n")) {
    let p: string | null = null;
    if (line.startsWith("--- a/")) p = line.slice(6);
    else if (line.startsWith("+++ b/")) p = line.slice(6);
    else if (line.startsWith("--- ") || line.startsWith("+++ ")) continue; // /dev/null vb.
    if (p && p !== "/dev/null") files.add(p.trim());
  }
  return files;
}


/**
 * Mutasyon probu koşsun mu — ve koşmayacaksa NEDEN? (SAF)
 *
 * NEDEN AYRI BİR TİP: bu kararın "koşmuyorum" dalı 2026-06-22'den 2026-09-10'a kadar kodda çıplak
 * bir `return;` idi. `changed_scope` başka bir kararla (SCOPED_GATES_DISABLED) doldurulmaz olunca
 * prob HER koşuda sessizce atlandı; sahte yeşil panzehiri aylarca ölü kaldı ve hiçbir yerde iz
 * bırakmadı. Adli denetim bunu ancak "olması gereken mesaj 13 MB geçmişte sıfır kez geçiyor"
 * diyerek yakalayabildi.
 *
 * Çözüm kaynağında: "koşmama" artık ZORUNLU bir gerekçe taşıyor. Çağıran gerekçeyi görmezden
 * gelemez — sessiz atlama yazmak için tipi bilerek delmek gerekir (KATI #4).
 */
export type ProbeGate =
  | { run: true; candidates: string[] }
  | { run: false; reason: string };

/**
 * SAF: durumdaki kapsam boşsa hesaplanan kapsama düşer; ikisi de boşsa GEREKÇELİ olarak koşmaz.
 * `computed === null` = kapsam hesaplanamadı (hata/git yok); boş dizi = hesaplandı ama değişiklik yok.
 * İki durum kullanıcıya FARKLI şey anlatır, o yüzden gerekçeleri de farklı.
 */
export function decideMutationProbe(
  fromState: readonly string[],
  computed: readonly string[] | null,
): ProbeGate {
  if (fromState.length > 0) return { run: true, candidates: [...fromState] };
  if (computed === null) {
    return { run: false, reason: "değişen dosya kapsamı hesaplanamadı" };
  }
  if (computed.length === 0) {
    return { run: false, reason: "bu iterasyonda değişen kaynak dosya belirlenemedi" };
  }
  return { run: true, candidates: [...computed] };
}

// ───────── Test komutu tanıma (prompt 84) ─────────
// Koşu 18-69: çapanın yedek yolu (ajanın son test komutu) 7 kez kullanıldı, 7'si de yanlıştı. 6'sı `… 2>&1 | tail -N` ile
// bitiyordu (çıkış kodu tail'in → kırık takım "GEÇTİ"), 1'i `pip install … pytest && echo OK` idi (yalnız "pytest" sözcüğü
// yüzünden test sayıldı). Eski desenler komutun HERHANGİ bir yerinde arıyordu. Artık karar komut PARÇASINA göre: parçanın
// başında bir test koşucusu var mı. Çapa da komutu ilk test parçasının sonunda keser (ardından gelen boru atılır).

const TEST_RUNNER_BINS = new Set(["vitest", "jest", "mocha", "pytest", "rspec", "phpunit"]);
const PKG_TEST_BINS = new Set(["npm", "pnpm", "yarn", "bun", "deno", "cargo", "go"]);

/**
 * SAF (prompt 85 eki): kabuk yorumlarını (sözcük başındaki `#`'ten satır sonuna) boşlukla değiştir — uzunluk ve konumlar
 * korunur. Gerçek iki komutta `# Let's try …` satırındaki kesme işareti tırnak sanılıyordu; arkasındaki test parçası
 * görülmüyordu. Tırnak içindeki `#` (ör. `echo "a#b"`) ve sözcük içindeki `#` (`a#b`) yorum değildir.
 */
function blankShellComments(cmd: string): string {
  const out = cmd.split("");
  let quote: string | null = null;
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i] as string;
    if (quote) {
      if (c === "\\" && quote === '"') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === "\\") {
      i++;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      continue;
    }
    if (c === "#" && (i === 0 || /[\s;&|(]/.test(cmd[i - 1] as string))) {
      for (; i < cmd.length && cmd[i] !== "\n"; i++) out[i] = " ";
      i--; // satır sonu ayırıcı olarak işlensin
    }
  }
  return out.join("");
}

/** SAF: komutu `&&`, `||`, `;`, `|`, `&` (arka plan) ve satır sonunda parçalara böl; her parçanın kaynak aralığı. Tırnak içi bölünmez. */
export function commandSegments(rawCmd: string): Array<{ start: number; end: number; text: string }> {
  const cmd = blankShellComments(rawCmd);
  const out: Array<{ start: number; end: number; text: string }> = [];
  let quote: string | null = null;
  let segStart = 0;
  const push = (end: number) => out.push({ start: segStart, end, text: cmd.slice(segStart, end) });
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i] as string;
    if (quote) {
      if (c === "\\" && quote === '"') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      continue;
    }
    if (c === "\\") {
      i++;
      continue;
    }
    const two = cmd.slice(i, i + 2);
    if (two === "&&" || two === "||") {
      push(i);
      segStart = i + 2;
      i++;
      continue;
    }
    if (c === ";" || c === "\n" || c === "|") {
      push(i);
      segStart = i + 1;
      continue;
    }
    // Tek `&` arka plan ayırıcısıdır; `2>&1`, `&>dosya`, `>&2` yönlendirmedir.
    if (c === "&" && cmd[i - 1] !== ">" && cmd[i - 1] !== "<" && cmd[i + 1] !== ">") {
      push(i);
      segStart = i + 1;
    }
  }
  push(cmd.length);
  return out;
}

/** Yolun dosya adı; sürüm eki atılır (`vitest@1.6.0` → `vitest`). */
const base = (t: string): string => {
  const b = t.split("/").pop() ?? t;
  const at = b.indexOf("@", 1);
  return at > 0 ? b.slice(0, at) : b;
};

/** SAF: parçayı kabuk sözcüklerine ayır — tırnak içi bölünmez ve tırnaklar atılır; `\`+satır sonu ve alt kabuk parantezleri atılır. */
function shellWords(segment: string): string[] {
  const out: string[] = [];
  let cur = "";
  let has = false;
  let quote: string | null = null;
  for (let i = 0; i < segment.length; i++) {
    const c = segment[i] as string;
    if (quote) {
      if (c === quote) quote = null;
      else if (c === "\\" && quote === '"' && i + 1 < segment.length) cur += segment[++i];
      else cur += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      has = true;
      continue;
    }
    if (c === "\\") {
      const n = segment[i + 1];
      i++;
      if (n !== undefined && n !== "\n") {
        cur += n;
        has = true;
      }
      continue;
    }
    if (/\s/.test(c) || ((c === "(" || c === ")") && !has)) {
      if (has) out.push(cur);
      cur = "";
      has = false;
      continue;
    }
    if (c === ")") continue; // sözcüğün sonundaki alt kabuk kapanışı
    cur += c;
    has = true;
  }
  if (has) out.push(cur);
  return out;
}

/** SAF: atamaları ve `env`/`time`/`nice`/`timeout N` sarmalayıcılarını atlayıp parçanın asıl komut sözcüklerini ver. */
function headTokens(segment: string): string[] {
  const t = shellWords(segment);
  let i = 0;
  for (;;) {
    while (i < t.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(t[i] as string)) i++;
    const w = t[i];
    if (w === "env") {
      i++;
      while (i < t.length && (t[i] as string).startsWith("-")) i++;
      continue;
    }
    if (w === "time") {
      i++;
      while (i < t.length && (t[i] as string).startsWith("-")) i++;
      continue;
    }
    if (w === "nice") {
      i++;
      if (t[i] === "-n") i += 2;
      else if (/^-\d+$/.test(t[i] ?? "")) i++;
      continue;
    }
    if (w === "timeout") {
      i++;
      while (i < t.length && (t[i] as string).startsWith("-")) {
        const o = t[i] as string;
        i += ["-s", "-k", "--signal", "--kill-after"].includes(o) ? 2 : 1;
      }
      if (/^\d/.test(t[i] ?? "")) i++;
      continue;
    }
    return t.slice(i);
  }
}

/** Seçenekleri (değer alanlar dahil) atlayıp ilk konumsal sözcüğün sırası. */
function firstPositional(t: readonly string[], from: number, valued: readonly string[]): number {
  let i = from;
  while (i < t.length && (t[i] as string).startsWith("-")) i += valued.includes(t[i] as string) ? 2 : 1;
  return i;
}

/** SAF: komut sözcükleri (sarmalayıcılar atlanmış) bir test koşucusuyla mı başlıyor. */
function isTestTokens(t: readonly string[]): boolean {
  if (t.length === 0) return false;
  const head = base(t[0] as string);
  const a1 = t[1];
  if (PKG_TEST_BINS.has(head) && a1 === "test") return true;
  // `yarn|pnpm|bun test:unit` kısaltması ve paket yöneticisiyle doğrudan koşucu (`yarn jest`, `pnpm vitest run`).
  if (["pnpm", "yarn", "bun"].includes(head) && ((a1 ?? "").startsWith("test:") || TEST_RUNNER_BINS.has(base(a1 ?? "")))) {
    return true;
  }
  if (head === "npm" && a1 === "exec") return TEST_RUNNER_BINS.has(base(t[firstPositional(t, 2, ["--package"])] ?? ""));
  if (head === "php") return TEST_RUNNER_BINS.has(base(t[firstPositional(t, 1, [])] ?? ""));
  if (["bash", "sh", "zsh"].includes(head) && a1 === "-c" && typeof t[2] === "string") return isTestCommand(t[2]);
  if ((head === "npm" || head === "pnpm") && a1 === "t") return true;
  if (["npm", "pnpm", "yarn", "bun"].includes(head) && a1 === "run" && (t[2] === "test" || (t[2] ?? "").startsWith("test:"))) {
    return true;
  }
  if (TEST_RUNNER_BINS.has(head)) return true;
  if (head === "npx" || head === "bunx") {
    const i = firstPositional(t, 1, ["--prefix", "-p", "--package"]);
    return TEST_RUNNER_BINS.has(base(t[i] ?? ""));
  }
  if ((head === "pnpm" || head === "yarn") && (a1 === "exec" || a1 === "dlx")) {
    const i = firstPositional(t, 2, []);
    return TEST_RUNNER_BINS.has(base(t[i] ?? ""));
  }
  if (/^python(\d+(\.\d+)*)?$/.test(head)) {
    // `python [seçenekler] -m pytest|unittest`; `-c` kod koşar (test değil), betik dosyası da değil.
    for (let i = 1; i < t.length; ) {
      const o = t[i] as string;
      if (o === "-m") return ["pytest", "unittest"].includes(t[i + 1] ?? "");
      if (!o.startsWith("-") || o === "-c") return false;
      i += o === "-W" || o === "-X" ? 2 : 1;
    }
    return false;
  }
  if ((head === "uv" || head === "poetry") && a1 === "run") return isTestTokens(t.slice(2));
  if (head === "bundle" && a1 === "exec") return isTestTokens(t.slice(2));
  if (head === "node") {
    const valued = ["--import", "--require", "-r", "--loader"];
    for (let i = 1; i < t.length && (t[i] as string).startsWith("-"); i += valued.includes(t[i] as string) ? 2 : 1) {
      if (t[i] === "--test") return true;
    }
    const f = t[firstPositional(t, 1, valued)] ?? "";
    return TEST_RUNNER_BINS.has(base(f).replace(/\.[cm]?[jt]s$/, "")) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(f);
  }
  return false;
}

/** SAF: komut parçalarından biri bir test koşucusuyla başlıyor mu (prompt 84). */
export function isTestCommand(cmd: string): boolean {
  return commandSegments(cmd).some((s) => isTestTokens(headTokens(s.text)));
}

/**
 * SAF (prompt 84): çapanın koşacağı biçim — komut İLK test parçasının sonunda kesilir; ardından gelen boru, `&&`, `||`,
 * `;` ve kalanı atılır (çıkış kodu testin olsun), öndeki parçalar (ör. `cd`, `source`) kalır. Test parçası yoksa null.
 */
export function anchorTestCommand(cmd: string): string | null {
  const seg = commandSegments(cmd).find((s) => isTestTokens(headTokens(s.text)));
  return seg ? cmd.slice(0, seg.end).trimEnd() : null;
}

/**
 * SAF (prompt 84; koşu 69): `python… -m <m>` komutunun çıktısında "No module named <m>" → koşucu kurulu değil. Borulu komutta
 * çıkış 0 olduğu için çapa "GEÇTİ" diyordu; kesilen komutta çıkış 1 olur ve bu sahte kırmızı olurdu. Eksik koşucu sayılır
 * (`isMissingCommand` ile aynı dal: `tdd-unverified`, kırmızı yazılmaz).
 */
export function pythonRunnerMissing(cmd: string, output: string): boolean {
  for (const s of commandSegments(cmd)) {
    const t = headTokens(s.text);
    if (!/^python(\d+(\.\d+)*)?$/.test(base(t[0] ?? ""))) continue;
    const mi = t.indexOf("-m");
    const mod = mi >= 0 ? t[mi + 1] : undefined;
    if (mod && missingModules(output).includes(mod)) return true;
  }
  return false;
}

/** SAF: çıktıdaki "No module named <m>" iletilerinin modül adları (tam ad; `pytest_mock` `pytest` sayılmaz). */
function missingModules(output: string): string[] {
  const out: string[] = [];
  const key = "No module named ";
  for (let i = output.indexOf(key); i >= 0; i = output.indexOf(key, i + key.length)) {
    const name = /^['"]?([\w.]+)/.exec(output.slice(i + key.length))?.[1];
    if (name) out.push(name);
  }
  return out;
}

/** Koşucu eksik mi: komut bulunamadı (`isMissingCommand`) ya da Python koşucu modülü yok (prompt 84). */
function testRunnerMissing(cmd: string, res: { code: number; stdout: string; stderr: string }): boolean {
  return isMissingCommand(res) || pythonRunnerMissing(cmd, `${res.stdout}\n${res.stderr}`);
}

/**
 * SAF (2026-11-29, prompt 56): ajanın test komutunun çıktısından MyCL'in kendi gördüğü kırmızı. Koşu 48-54'te "kırmızı
 * önce" kapısı 14 kez düştü: ajanlar testleri koşturdu ama yalnız `green` işareti yazdı. Karar `is_error`'a değil çıktıya
 * dayanır (ajanlar `… 2>&1 | tail -N` koşar; borunun çıkış kodu tail'in). Test komutu değilse, kırık ayrıştırılamazsa ya
 * da kırıkların hepsi düzeltme öncesi temelde varsa kırmızı DEĞİL (testler koşmamış olabilir; ajanın işareti geçerli kalır).
 */
export function observedTestRed(
  cmd: string,
  output: string,
  baselineFailures: ReadonlySet<string>,
): { red: false } | { red: true; detail: string } {
  if (!isTestCommand(cmd)) return { red: false };
  const fresh = [...parseFailures(output)].filter((id) => !baselineFailures.has(id));
  if (fresh.length === 0) return { red: false };
  return {
    red: true,
    detail: `MyCL observed agent test output: ${fresh.length} failing (first: ${fresh[0]!.slice(0, 80)}) — cmd: ${cmd.slice(0, 60)}`,
  };
}

// YZLLM 2026-06-12 (#2): son regresyon imzası (escalation retry'leri arası — her retry yeni Phase8Controller).
// Anahtar `proje::iterasyon`; aynı imza tekrarlarsa tırmanma kesilir. Yeni iterasyon farklı anahtar (bayat eşleşme
// yok); başarıda temizlenir. clearRegressionSig() index.ts yeni-iterasyon/temizlikte çağırabilir.
const _lastRegressionSig = new Map<string, string>();
export function clearRegressionSig(projectRoot: string, iteration: number): void {
  _lastRegressionSig.delete(`${projectRoot}::${iteration}`);
}

// ───────── Faz 8 dilim döngüsü (prompt 246) ─────────
// Ümit, 2026-12-14: "evet hocanın dediği gibi yap." Hocanın ilkesi: döngüyü, dallanmayı ve durmayı program yürütür; model yalnız
// dar bir dilimi yazar. Mühürlü yapı planı iki ya da daha çok dilim veriyorsa Faz 8 ölçüt başına dilimlere bölünür (bölme
// `phase8Slices`), her dilim taze bir ajan oturumudur, testi MyCL koşar (stack profilinin `test` komutu), düşerse aynı dilime en
// çok üç geri dönüş, sonra kullanıcıya sorulur. Faz 8 sonundaki kapılar dilimlerin toplam sonucuna karşı bugünkü gibi koşar.

export const PHASE8_SLICES_EVENT = "phase-8-slices";
export const PHASE8_SLICE_END_EVENT = "phase-8-slice-end";
export const PHASE8_SLICE_OFF_EVENT = "phase-8-slice-off";
/** İlk denemeden sonra aynı dilime en çok kaç kez geri dönülür. */
export const SLICE_MAX_RETURNS = 3;
/** Bu sayıyı aşan dilim yalnız kayda işaretlenir (bu adımda engel yok). */
export const SLICE_LINES_NOTE = 200;
/** Geri dönüş iletisine giden test çıktısının en çok uzunluğu (sondan). */
export const SLICE_FAILURE_TAIL = 4000;
export const SLICE_ASK_NEXT = "Sonraki dilime geç (Faz 8 sonundaki kapılar karar verir)";
export const SLICE_ASK_STOP = "Faz 8'i durdur";

/** SAF: dilim kaydının plan anahtarı (planın özetinin ilk 12 karakteri; sürdürme bununla eşleşir). */
export function slicePlanKey(plan: { hash: string }): string {
  return plan.hash.slice(0, 12);
}

/** SAF: spec'teki `- **ACn**: metin` satırlarından ölçüt metinleri. */
export function parseAcTexts(spec: string): Map<string, string> {
  const out = new Map<string, string>();
  const re = /^\s*-\s+\*\*(AC\d+)\*\*:\s*(.*)$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(spec)) !== null) if (!out.has(m[1]!)) out.set(m[1]!, m[2]!.trim());
  return out;
}

/**
 * SAF: dilim yolu bu geçişte kapalı mı — kapalıysa neden (denetim satırına yazılır), açıksa null. Düzeltme kipini çağıran ayrıca
 * eler (orada kayıt da yazılmaz: düzeltme geçişleri bugünkü gibi).
 */
export function sliceOffReason(p: { isPiece: boolean; localSelected: boolean; planPresent: boolean; slices: number; pending: number }): string | null {
  if (p.isPiece) return "iş parçası (bugünkü tek oturum yolu)";
  if (p.localSelected) return "yerel yazar seçili (bugünkü yerel yazım yolu)";
  if (!p.planPresent) return "mühürlü yapı planı yok";
  if (p.slices < 2) return `planda ${p.slices} dilim çıktı`;
  if (p.pending === 0) return "bütün dilimler bu yinelemede bitti (yeniden koşu, tek oturum)";
  return null;
}

/** SAF: bu yinelemede bu planın biten dilimleri (sürdürmede yeniden yazılmaz). Kullanıcının durdurduğu dilim bitmiş sayılmaz. */
export function doneSliceIndexes(
  events: ReadonlyArray<{ ts?: number; event?: string; detail?: unknown }>,
  planKey: string,
  since: number,
): Set<number> {
  const done = new Set<number>();
  for (const e of events) {
    if (e.event !== PHASE8_SLICE_END_EVENT || (e.ts ?? 0) < since || typeof e.detail !== "string") continue;
    if (!e.detail.includes(` plan=${planKey} `) || / status=red-stopped\b/.test(e.detail)) continue;
    const m = /^slice=(\d+)\//.exec(e.detail);
    if (m) done.add(Number(m[1]));
  }
  return done;
}

/**
 * SAF: dilim oturumunun ilk iletisi — yalnız dilimin ölçütleri, dosyaları ve önceki dilimlerde değişen dosyaların adları (artı
 * çağıranın verdiği bağlam notları: bekleyen göçler ve proje bölümü ilk dilimde, davranış onayı ve dil şartı her dilimde).
 * Geri dönüşte MyCL'in koştuğu komut ve çıktısının sonu eklenir.
 */
export function sliceMessage(p: {
  slice: { index: number; acs: readonly string[]; files: ReadonlyArray<{ path: string; action: string; purpose: string }> };
  total: number;
  iteration: number;
  acTexts: ReadonlyMap<string, string>;
  earlierChanged: readonly string[];
  notes: string;
  failure?: { cmd: string; output: string; returnNo: number; oldTests?: readonly string[] };
}): string {
  const { slice } = p;
  const acs = slice.acs.map((a) => `- ${a}: ${p.acTexts.get(a) ?? "(text not found in the spec)"}`).join("\n");
  const files = slice.files.map((f) => `- ${f.path} (${f.action}) — ${f.purpose}`).join("\n");
  const earlier = p.earlierChanged.length > 0 ? p.earlierChanged.map((f) => `- ${f}`).join("\n") : "- none";
  const failure = p.failure?.oldTests
    ? `\n\n## Return ${p.failure.returnNo}/${SLICE_MAX_RETURNS}: the previous session of this slice changed a test that existed BEFORE this request\n` +
      p.failure.oldTests.map((r) => `- ${r}`).join("\n") +
      "\nThe old test is the contract: restore its old expectation in that file (adding a NEW test or a NEW expectation is fine) " +
      "and make the production code satisfy it. ONLY if this request's spec genuinely requires the old behavior to change, leave " +
      `it and print one line per such file: ${OLD_TEST_OBSOLETE_MARKER} <file> :: <old expectation> :: <new behavior> — MyCL then ` +
      "asks the user. Do not start work on other acceptance criteria."
    : p.failure
    ? `\n\n## Return ${p.failure.returnNo}/${SLICE_MAX_RETURNS}: the tests failed after the previous session of this slice\n` +
      `MyCL ran \`${p.failure.cmd}\`. End of its output:\n\`\`\`\n${p.failure.output.slice(-SLICE_FAILURE_TAIL)}\n\`\`\`\n` +
      "Fix this failure within this slice. Do not start work on other acceptance criteria."
    : "";
  return (
    `Begin Phase 8, slice ${slice.index} of ${p.total} (iteration ${p.iteration}). MyCL splits Phase 8 into slices; each slice is ` +
    "a separate session. Work ONLY on this slice: the other acceptance criteria are written in their own sessions.\n\n" +
    `## Acceptance criteria of this slice\n${acs}\n\n` +
    `## Files of this slice (sealed structure plan)\n${files}\n\n` +
    `## Files changed by earlier slices (names only; open one only if you need its interface)\n${earlier}\n\n` +
    "Write the tests for these criteria first (put the AC id in each test name), then the code that makes them pass. Run the " +
    "tests and finish when they are green. MyCL runs the test command itself after this session." +
    SLICE_OLD_TEST_NOTE +
    p.notes +
    failure
  );
}

/** Prompt 254: önceden söylenir — eski test sözleşmedir; dilim sonunda MyCL ölçer. */
export const SLICE_OLD_TEST_NOTE =
  "\n\nOLD TEST PROTECTION: tests that existed BEFORE this request are the contract. Do not change or delete their expectations " +
  "(adding a NEW test or a NEW expectation is fine); MyCL compares them with the request start when this session ends and " +
  "sends the slice back otherwise.";
/** Prompt 254: dilim eski testte beklenti kaybettirdi, aynı dilime dönülüyor. */
export const PHASE8_OLD_TEST_RETURN_EVENT = "phase-8-old-test-return";
/** Prompt 254: kullanıcı eski davranışın değişmesini istemedi; eski test istek tabanındaki hâline geri getirildi. */
export const PHASE8_OLD_TEST_RESTORED_EVENT = "phase-8-old-test-restored";

/** SAF (prompt 254): eski test ihlalinin kimliği (dosya ve kayıplar) — dilimden önce de var olan ihlal o dilime yüklenmez. */
export function oldTestLossKey(v: Pick<IntegrityViolation, "file" | "lost">): string {
  return `${v.file}\u0000${(v.lost ?? []).join("\u0001")}`;
}

/**
 * SAF (prompt 254): dilim sonunda yeni eski test kaybı varken ne yapılır. Ajan her dosya için "şartname istiyor" bildirdiyse ya da
 * geri dönüş hakkı bittiyse kullanıcıya sorulur; yoksa aynı dilime dönülür.
 */
export function sliceOldTestStep(p: { files: readonly string[]; reported: ReadonlySet<string>; tries: number }): "return" | "ask" {
  if (p.files.every((f) => p.reported.has(f))) return "ask";
  return p.tries > SLICE_MAX_RETURNS ? "ask" : "return";
}

/** Prompt 287: dilim sonundaki eski test kararının Faz 9'a bırakıldığı iz olayı. */
export const PHASE8_OLD_TEST_DEFERRED_EVENT = "phase-8-old-test-deferred";

/**
 * SAF (prompt 287): dilim sonunda sorulacak eski test kararının sahibi. Ajan HER dosyayı "şartname istiyor" diye bildirdiyse ve
 * Faz 9'un çok ajanlı incelemesi (gerileme merceği) koşacaksa karar oradadır: mercek "şartname istiyor" derse sorusuz onaylar
 * (`recordRegressionOldTestApprovals`), demezse düzeltme riski açar ve onarım turu eski testi korur ya da sorar. Bildirimsiz dosya
 * varsa (geri dönüş hakkı bitmiş) ya da mercek koşmayacaksa bugünkü soru sorulur. Akış sonu emniyeti ikisinde de son ölçüdür.
 */
export function sliceOldTestOwner(p: { files: readonly string[]; reported: ReadonlySet<string>; phase9Reviews: boolean }): "phase-9" | "ask" {
  return p.phase9Reviews && p.files.length > 0 && p.files.every((f) => p.reported.has(f)) ? "phase-9" : "ask";
}

/** SAF: dilim sonu denetim ayrıntısı (sıra, plan, ölçüt, satır, deneme, durum, süre). */
export function sliceEndDetail(p: {
  index: number;
  total: number;
  planKey: string;
  acs: readonly string[];
  lines: { added: number; deleted: number; files: number } | { unmeasured: string };
  tries: number;
  status: "green" | "red-continued" | "red-stopped" | "unverified";
  ms: number;
}): string {
  const lines =
    "unmeasured" in p.lines
      ? `lines=unmeasured why="${p.lines.unmeasured.replace(/\s+/g, " ").slice(0, 120)}"`
      : `files=${p.lines.files} added=${p.lines.added} deleted=${p.lines.deleted} lines=${p.lines.added + p.lines.deleted}` +
        (p.lines.added + p.lines.deleted > SLICE_LINES_NOTE ? ` over${SLICE_LINES_NOTE}=yes` : "");
  return `slice=${p.index}/${p.total} plan=${p.planKey} acs=${p.acs.join(",")} ${lines} tries=${p.tries} status=${p.status} ms=${p.ms}`;
}

export class Phase8Controller {
  public statePatch: Partial<State> = {};
  private base: CodegenBackend | null = null;
  /** v15.8: main='Claude Code Aboneliği' → CLI backend (TDD red/green self-report + anchor). */
  private cliMode = false;
  /** CLI'da ajanın çalıştırdığı son test komutu — MyCL anchor re-run için. */
  private lastTestCmd: string | null = null;
  /** Prompt 208: MyCL'in son tam takım koşusunun komutu (kabul ölçütü turu aynı komutla koşar). */
  private anchorCmd: string | null = null;
  /** Marker self-report audit yazımları — anchor'dan ÖNCE settle edilir (sıra/yarış). */
  private testResultWrites: Promise<void>[] = [];
  /** Ajanın bu geçişte başladığı an (prompt 56): düzeltme kipinde "önce kırmızı" kanıtı yalnız bu andan sonraki olaylardan. */
  private fixPassStartTs = 0;
  /** Fail durumunda kullanıcıya gösterilecek mesaj için error context. */
  public lastFailReason?: string;
  // YZLLM 2026-06-12: gate-fail model+efor tırmanmasıyla düzelebilir mi? Saf AC-kapsama/etiketleme fail'i
  // (kod doğru, testler AC-id'siz) model gücüyle çözülmez → false → failPhase tırmanmaz. Gerçek kod-fail'i → true.
  public lastFailEscalatable?: boolean;
  /** YZLLM 2026-07-15 (faz-seviyesi döngü-kırıcı): gate-fail'de test takımı YEŞİL miydi (yalnız repro-first/AC gibi
   *  method-gate blokladı; testler kırmızı DEĞİL)? Döngü-kırıcı oto-cevap oto-kabul'ü yalnız true iken yapar. */
  public lastFailSuiteGreen?: boolean;
  /** Kod haritası (2026-11-27): ajanın metni (iş sonu code_map bildirimi). */
  private agentText = "";
  private mapScenarioId: string | undefined;
  /** Prompt 63: bu geçişte haritadan yerleşen dosyalar (ajanın kullanmadıklarını MyCL kapıdan önce kaldırır). */
  private mapPlaced: PlacedFile[] = [];
  /** v15.7 (2026-05-27): Faz 7'den gelen pending migration not — initialMessage'a eklenir. */
  private pendingMigrationNote = "";
  /** v15.7 (2026-05-27): Phase 0 D2 backend-only fix routing'ten gelen plan. */
  private pendingFixNote = "";
  /** Fix modu (pending_backend_fix) — repro-first gate + checkpoint/rollback. */
  private isFixMode = false;
  /** Prompt 170: sona eklenen güçlendirme geçişinde kip ("final"); yoksa `state.probe_strengthen_mode`. */
  private probeModeOverride: "defer" | "final" | undefined = undefined;
  /** Prompt 170 inceleme bulgusu: tek faz koşusu (arkasından Faz 9 gelmez) bugünkü gibi kendi geçişinde güçlendirir. */
  private probeStandalone = false;
  /** Prompt 170: güçlendirme turu tutmadı ve değişikliği geri alınamadı (takım doğrulanmamış). */
  private strengthenLeftUnverified = false;

  /** Prompt 170: tek faz koşusu ("yalnız Faz 8") çağırır — güçlendirme ertelenmez (arkasından Faz 9 dağıtımı gelmez). */
  strengthenInThisPass(): void {
    this.probeStandalone = true;
  }

  /** Prompt 189 A2: Faz 9 dağıtımı `run()`'dan önce kanıtla kapanış adayını verir (karar temelden sonra, ajandan önce). */
  setEvidenceClosureCandidate(c: { red: AdversarialRedTests | null; earlierPassFixedCount: number }): void {
    this.evidenceClosure = c;
  }

  /** Prompt 189 A2: bu geçişte temelde kırık olup MyCL'in son koşusunda yeşile dönen test sayısı (izdeki `baseline_fixed_count`). */
  get baselineFixedCount(): number {
    return this.baselineFixedTests.length;
  }

  /** Prompt 170: bu geçişin yoklama kipi (sona eklenen geçişte "final", dağıtımın kod geçişinde durumdan). */
  private probeMode(): "defer" | "final" | undefined {
    return this.probeModeOverride ?? this.state.probe_strengthen_mode;
  }

  /**
   * Prompt 170 inceleme bulgusu: "final" yoklama bütün isteğin değişikliklerine bakar (düzeltme checkpoint'ine göre değil);
   * yoksa ana geçişin kaçanları yalnız düzeltmelerin değiştirdiği satırlar denenerek "temiz" sayılabilirdi.
   */
  private probeScopeState(): State {
    return this.probeMode() === "final" ? { ...this.state, fix_checkpoint_ref: undefined } : this.state;
  }
  /** Prompt 75: düzeltme Faz 10+ kesin kapısının düşüşünden geldiyse düşen faz ("önce kırmızı" yerine kapının yeniden koşusu). */
  private gateFixFailedPhase: number | null = null;
  /** Fix öncesi git checkpoint ref'i (rollback hedefi). null → rollback yok. */
  private checkpointRef: string | null = null;
  // YZLLM 2026-06-12 ("kullanıcı hiç bir şeyi elle yapmayacak"): rollback artık git-only DEĞİL. FixSnapshot
  // git temizse checkpoint, git yoksa ~/.mycl/backups kaynak-kopyası kullanır → her durumda OTOMATİK geri alma.
  private fixSnapshot: FixSnapshot | null = null;
  /** Prompt 279: ana geçişin faz başı yedeği (planlı silmenin geri alma kaynağı; geri alma noktası kurmaz). */
  private phaseStartSnap: FixSnapshot | null = null;
  /** Prompt 279: onarım planının `MYCL_DELETE` bildirimleri (düzeltme kipinde ajandan önce silinir). */
  private fixDeletePaths: string[] = [];
  /** Prompt 174 B: geri alma kararına giden eski test ihlalleri (bir kez tüketilir). */
  private oldTestViolationsForRevert: string[] = [];
  /** Prompt 287: bu geçişte bulgusuz taranan yeni test dosyalarının içeriği (aynı içerik yeniden taranmaz). */
  private securityClean = new Map<string, string>();
  // YZLLM 2026-06-12: regresyon baseline — fix ÖNCESİ tam-suite'in fail seti (+ yeşil miydi). Anchor fix SONRASI
  // yalnız YENİ düşen testte fail eder; önceden-kırık/alakasız fix'in suçu sayılmaz. null = baseline kurulamadı
  // (test komutu yok / runner ayrıştırılamadı) → anchor mutlak davranışa düşer (güvenli).
  // Prompt 267: temel istek çapasından geçer (`withRequestAnchor`): bu istekte daha önce kırılan testler `failures`'tan çıkar,
  // `brokenInRequest`'te durur. Kapı ve uygulama düzeltmesi sonrası takım çapalı kümeye bakar; "geçiş başında kırık mıydı"
  // sorusu (önce kırmızı kanıtı, kanıtla kapanış) `baselineRedBeforePass()` ile bütün kümeye.
  private baseline: RegressionBaseline | null = null;
  // YZLLM 2026-06-12 (#2): bu denemenin regresyonu bir öncekiyle AYNI mı (model gücü çözmüyor) → gate'te
  // escalatable=false yapar (tırmanmayı keser). Anchor set eder, gate okur.
  private regressionRepeated = false;
  // GERİ-AL-MI-TUT-MU kanıtı (YZLLM yol haritası "kararı MyCL versin"): SON anchor koşusunun baseline'a göre
  // temizliği. null = anchor hiç koşmadı (erken fail/spawn faultu) → rollbackFixIfNeeded kanıtsızlıkta geri alır.
  private anchorEvidence: { cleanVsBaseline: boolean; newRegressions: string[] } | null = null;
  /** Prompt 231: son tam koşu düz kırmızıysa (regresyon dalı yok) ayrıştırıcının bulduğu düşen testler; kapı nedenine gider. */
  private anchorFailedTests: string[] = [];
  /** Prompt 60: çapada yeşile dönen, temelde kırık testler (düzeltme kipi; yoksa boş). */
  private baselineFixedTests: string[] = [];
  /**
   * Prompt 115 (koşu 87): ana geçişte düşman testinden sonra koşan takımın kırıkları (yoksa null). Kapı kararı ve uygulama
   * ölçümü bu koşudan hemen sonra gelir, arada kod değişmez; uygulama düzeltmesinden sonra bu testler düzeltmeye yüklenmez.
   */
  private postAdversarialFailures: Set<string> | null = null;
  /** Prompt 189 A2: dağıtıcının verdiği kanıtla kapanış adayı (yalnız bütün bulguları düşman testi kaynaklı kod geçişi). */
  private evidenceClosure: { red: AdversarialRedTests | null; earlierPassFixedCount: number } | null = null;
  /** Prompt 189 A2: düzeltme öncesi temelin alındığı komut (kanıtla kapanış aynı komutun kümesiyle karşılaştırır). */
  private baselineCmd: string | null = null;
  /** Prompt 189 A2: geçiş ajan koşmadan kanıtla kapandı (dağıtıcı iletisini buna göre yazar). */
  closedByEvidence = false;

  private readonly state: State;
  private readonly config: MyclConfig;
  private readonly spec: PhaseSpec;
  constructor(deps: PhaseDeps) {
    this.state = deps.state;
    this.config = deps.config;
    this.spec = deps.spec;
    this.isPiece = deps.isPiece === true;
  }

  /** Prompt 233: bu Faz 8 bir iş parçasının mı (iş parçalarını bugünkü uzak yazar yazar). */
  private readonly isPiece: boolean;

  /**
   * Prompt 233 C: yerel yazım bu geçişte kullanılacak mı. Yerel yazar seçili değilse null (sessiz: bugünkü akış). Seçiliyse
   * ve bir koşul tutmuyorsa (düzeltme kipi, iş parçası, mühürlü plan yok, planda iş tanımı alanları yok, kurallar dosyası yok,
   * üretim dosyası yok, Ollama hazır değil) görünür satır + denetim kaydı, null (bugünkü uzak yazar).
   */
  private async localWriterDecision(): Promise<{ plan: SealedStructurePlan; rules: string; writer: Phase8WriterConfig } | null> {
    if (!isLocalWriterSelected(this.config)) return null;
    const writer = phase8WriterOf(this.config);
    const root = this.state.project_root;
    const plan = this.isFixMode || this.isPiece ? null : await sealedStructurePlan(this.state).catch(() => null);
    const rules = plan ? await readProjectRules(root) : null;
    const reason = this.isFixMode
      ? "düzeltme kipi (düzeltmeleri uzak yazar yapar)"
      : this.isPiece
        ? "iş parçası (iş parçalarının kodunu uzak yazar yazar)"
        : plan === null
          ? "mühürlü dosya planı yok"
          : !planHasJobFields(plan)
            ? "dosya planında iş tanımı alanları yok"
            : rules === null
              ? `proje kuralları dosyası yok (${PROJECT_RULES_REL})`
              : productionFiles(plan).length === 0
                ? "planda üretim dosyası yok"
                : await localModelUnavailableReason(writer);
    if (reason !== null || plan === null || rules === null) {
      const why = reason ?? "plan ya da kurallar okunamadı";
      emitChatMessage("system", `🖥️ Faz 8 yerel yazar kullanılmıyor: ${why} — kodu bugünkü uzak yazar yazıyor.`);
      await appendAudit(root, {
        ts: Date.now(),
        phase: 8,
        event: LOCAL_FALLBACK_EVENT,
        caller: "mycl-orchestrator",
        detail: `path=* reason="${why.replace(/\s+/g, " ").slice(0, 200)}"`,
      });
      return null;
    }
    return { plan, rules, writer };
  }

  /**
   * Prompt 246: dilim yolu bu geçişte kullanılacak mı. Kapalıysa neden denetim satırına (`phase-8-slice-off`) yazılır ve null
   * döner (bugünkü tek oturum yolu; sohbete satır yazılmaz, çıktı bugünküyle aynı). Düzeltme kipinde çağrılmaz.
   */
  private async sliceDecision(
    localSelected: boolean,
  ): Promise<{ plan: SealedStructurePlan; slices: Phase8Slice[]; done: Set<number> } | null> {
    const root = this.state.project_root;
    // İş parçası ve yerel yazarda plan okunmaz (o yollar bugünkü gibi; neden yine kayda yazılır).
    const plan = this.isPiece || localSelected ? null : await sealedStructurePlan(this.state).catch(() => null);
    const slices = plan ? phase8Slices(plan, await this.getAcIds()) : [];
    const done = plan
      ? doneSliceIndexes(await readAuditLog(root).catch(() => []), slicePlanKey(plan), this.state.iteration_started_at ?? 0)
      : new Set<number>();
    const reason = sliceOffReason({
      isPiece: this.isPiece,
      localSelected,
      planPresent: plan !== null,
      slices: slices.length,
      pending: slices.filter((s) => !done.has(s.index)).length,
    });
    if (reason !== null || plan === null) {
      await appendAudit(root, {
        ts: Date.now(),
        phase: 8,
        event: PHASE8_SLICE_OFF_EVENT,
        caller: "mycl-orchestrator",
        detail: `reason="${reason ?? "plan yok"}"`,
      }).catch((e) => log.warn("phase-8", "dilim kapalı kaydı yazılamadı", e));
      return null;
    }
    return { plan, slices, done };
  }

  /** Prompt 246: dilim testinin komutu — stack profilinin `test` komutu (kural 1; stack ajan yazdıktan sonra yeniden tespit edilir). */
  private async sliceTestCmd(): Promise<string | null> {
    const fresh = redetectStackIfUnknown(this.state, "phase-8 slice");
    if (fresh) {
      this.state.stack = fresh;
      this.statePatch = { ...this.statePatch, stack: fresh };
    }
    return resolveMechanicalCmd({ type: "profile_key", key: "test" }, this.state);
  }

  /**
   * Prompt 246: dilim döngüsü. Biten dilimler (bu yineleme, bu plan) atlanır. Her dilim: taze oturum → MyCL testi koşar (temele
   * göre; temelde de kırık olan test dilimi düşürmez) → düşerse çıktının sonuyla aynı dilime yeni oturum, en çok üç kez → sonra
   * kullanıcıya sorulur. Dilim sonunda satır sayısı ve durum denetim kaydına. false: durduruldu, ajan düştü ya da kullanıcı
   * Faz 8'i durdurdu (`lastFailReason` dolu).
   */
  private async runSlices(
    s: { plan: SealedStructurePlan; slices: Phase8Slice[]; done: Set<number> },
    backendOpts: Parameters<typeof createCodegenBackend>[0],
    notes: { first: string; every: string },
  ): Promise<boolean> {
    const root = this.state.project_root;
    const total = s.slices.length;
    const planKey = slicePlanKey(s.plan);
    const acTexts = parseAcTexts(await readSpecForGate(this.state).catch(() => ""));
    await appendAudit(root, {
      ts: Date.now(),
      phase: 8,
      event: PHASE8_SLICES_EVENT,
      caller: "mycl-orchestrator",
      detail: `n=${total} plan=${planKey} done=${s.done.size} acs=${s.slices.map((x) => x.acs.join("+")).join(",")}`.slice(0, 400),
    });
    emitChatMessage(
      "system",
      `🧩 Faz 8 ${total} dilimde yazılıyor: kabul ölçütü başına bir dilim, her dilim ayrı oturum, testi MyCL koşuyor` +
        (s.done.size > 0 ? `; ${s.done.size} dilim bu istekte zaten bitti, yeniden yazılmıyor.` : "."),
    );
    // Temel: dilimlerden önce test takımı (varsa). Temelde kırık olan test dilimi düşürmez; temel yoksa kırmızı mutlak sayılır.
    let baseline: RegressionBaseline | null = null;
    const baseCmd = await this.sliceTestCmd();
    if (baseCmd) {
      const r = await this.runCmdResult(baseCmd);
      if (!isMissingCommand(r)) baseline = baselineFromRun(r.code, `${r.stdout}\n${r.stderr}`);
    }
    const changed: string[] = [];
    const addChanged = (paths: readonly string[]) => {
      for (const p of paths) if (!changed.includes(p)) changed.push(p);
    };
    for (const slice of s.slices) {
      if (s.done.has(slice.index)) {
        addChanged(slice.files.map((f) => f.path));
        continue;
      }
      const t0 = Date.now();
      const before = await snapshotWorkTree(root);
      const label = `Dilim ${slice.index}/${total} (${slice.acs.join(", ")})`;
      // Prompt 281 (deneme 300): ilk dilim boş kümeyle başlar — Faz 5'ten kalan eski test kaybı da bu yolun ölçüsüne ve sorusuna girer
      // (eskiden "dilimden önce de vardı" diye atlanıyor, yalnız akış sonu emniyeti görüyordu). Ölçülemezse null (bugünkü gibi).
      const firstPending = slice.index === s.slices.find((x) => !s.done.has(x.index))?.index;
      const oldBefore = await this.oldTestLossKeys().then((k) => (firstPending && k ? new Set<string>() : k));
      let failure: { cmd: string; output: string; returnNo: number; oldTests?: readonly string[] } | undefined;
      let tries = 0;
      let status = "green" as "green" | "red-continued" | "red-stopped" | "unverified";
      let redNames: string[] = []; // prompt 283: kullanıcı durdurursa düşüş nedeni düşen testleri adlandırır (hata analizi)
      for (;;) {
        tries++;
        this.base = createCodegenBackend({
          ...backendOpts,
          initialUserMessage: sliceMessage({
            slice,
            total,
            iteration: this.state.iteration_count ?? 1,
            acTexts,
            earlierChanged: changed,
            notes: (slice.index === s.slices.find((x) => !s.done.has(x.index))?.index ? notes.first : "") + notes.every,
            ...(failure ? { failure } : {}),
          }),
        });
        if (!(await this.settleCodegen(await this.base.run()))) return false;
        // Prompt 254: dilimin bu istekten önce var olan testte bıraktığı onaysız beklenti kaybı dilim bitince ölçülür (akış sonu
        // emniyetiyle aynı ölçü); varsa aynı dilime kesin iletiyle dönülür, hak bitince ya da ajan bildirince kullanıcıya sorulur.
        const lost = await this.newOldTestLosses(oldBefore);
        if (lost.length > 0) {
          const files = [...new Set(lost.map((v) => v.file))];
          const reports = new Map(parseOldTestObsoleteMarkers(this.agentText).map((r) => [r.file, r] as const));
          if (sliceOldTestStep({ files, reported: new Set(reports.keys()), tries }) === "return") {
            failure = { cmd: "", output: "", returnNo: tries, oldTests: lost.map((v) => v.reason) };
            await appendAudit(root, {
              ts: Date.now(),
              phase: 8,
              event: PHASE8_OLD_TEST_RETURN_EVENT,
              caller: "mycl-orchestrator",
              detail: `slice=${slice.index}/${total} return=${tries}/${SLICE_MAX_RETURNS} | ${lost.map((v) => v.reason).join(" | ")}`.slice(0, 400),
            });
            emitChatMessage(
              "system",
              `↩️ ${label}: daha önce var olan testi değiştirdi (${files.join(", ").slice(0, 200)}); eski beklentiyi geri getirmesi için ` +
                `aynı dilime dönülüyor (${tries}/${SLICE_MAX_RETURNS}).`,
            );
            continue;
          }
          // Prompt 287 (denemeler 309/310: bu sorular Faz 9 gerileme merceğinin sorusuz "şartname istiyor" hükmüyle aynıydı):
          // ajan her dosyayı "şartname istiyor" diye bildirdiyse karar Faz 9'un bağımsız merceğine kalır, şimdi sorulmaz.
          if (sliceOldTestOwner({ files, reported: new Set(reports.keys()), phase9Reviews: this.phase9WillReview() }) === "phase-9") {
            await this.deferSliceOldTests(files, reports, `${slice.index}/${total}`, label);
          } else await this.settleSliceOldTests(lost, files, reports, label);
        }
        const cmd = await this.sliceTestCmd();
        const r = cmd ? await this.runCmdResult(cmd) : null;
        if (!cmd || !r || isMissingCommand(r)) {
          // Test komutu yok ya da koşmadı: dilim doğrulanamadı — görünür satır ve kayıt; Faz 8 sonundaki kapılar yine ölçer.
          status = "unverified";
          emitChatMessage("system", `⚠️ ${label}: test komutu ${cmd ? "koşmadı" : "stack profilinde yok"} — dilim doğrulanamadı, Faz 8 sonundaki kapılar ölçecek.`);
          break;
        }
        const out = `${r.stdout}\n${r.stderr}`;
        const v = regressionVerdict(baseline, r.code, out);
        if (v.kind === "green" || v.kind === "no-new") break;
        if (tries > SLICE_MAX_RETURNS) {
          emitChatMessage("system", `🛑 ${label}: ${SLICE_MAX_RETURNS} geri dönüşten sonra da testler düşüyor.`);
          const pick = await askConsentChoice(
            `Faz 8'in ${slice.index}/${total}. dilimi (${slice.acs.join(", ")}) ${SLICE_MAX_RETURNS} geri dönüşten sonra da testleri ` +
              `geçemedi (\`${cmd}\`). ` +
              `Çıktının sonu:\n\n${out.slice(-800)}\n\nNe yapalım?`,
            [SLICE_ASK_NEXT, SLICE_ASK_STOP],
          );
          status = pick === SLICE_ASK_NEXT ? "red-continued" : "red-stopped";
          redNames = v.kind === "new" ? v.regressed : [...parseFailures(out)];
          break;
        }
        failure = { cmd, output: out, returnNo: tries };
        emitChatMessage("system", `↩️ ${label}: testler düştü, aynı dilime geri dönülüyor (${tries}/${SLICE_MAX_RETURNS}).`);
      }
      const after = await snapshotWorkTree(root);
      const delta =
        "error" in before || "error" in after
          ? { ok: false as const, reason: "error" in before ? before.error : (after as { error: string }).error }
          : await lineDeltaBetweenTrees(root, before.tree, after.tree);
      if (delta.ok) addChanged(delta.paths);
      else addChanged(slice.files.map((f) => f.path));
      await appendAudit(root, {
        ts: Date.now(),
        phase: 8,
        event: PHASE8_SLICE_END_EVENT,
        caller: "mycl-orchestrator",
        detail: sliceEndDetail({
          index: slice.index,
          total,
          planKey,
          acs: slice.acs,
          lines: delta.ok ? delta : { unmeasured: delta.reason },
          tries,
          status,
          ms: Date.now() - t0,
        }),
      });
      if (status === "red-stopped") {
        this.lastFailReason = `phase 8 slice ${slice.index}/${total} still red after ${SLICE_MAX_RETURNS} returns; user stopped${redNames.length > 0 ? `\n${testNamesLine(redNames)}` : ""}`;
        this.lastFailEscalatable = false; // kullanıcı kararı: model gücü tırmandırılmaz
        return false;
      }
      emitChatMessage(
        "system",
        `${status === "green" ? "✅" : "⚠️"} ${label} bitti — ${delta.ok ? `${delta.added + delta.deleted} satır` : "satır ölçülemedi"}, ${tries} oturum` +
          (status === "red-continued" ? ", testler hâlâ düşüyor (kapılar karar verecek)" : "") +
          (status === "unverified" ? ", doğrulanamadı" : "") +
          ".",
      );
    }
    return true;
  }

  /**
   * Prompt 254: şu anki onaysız eski test kayıplarının kimlikleri. Ölçülemezse (istek tabanı yok, git okunamadı) null: dilim
   * ölçüsü koşmaz; akış sonu emniyeti aynı durumu görünür "hesaplanamadı" diye yazar.
   */
  private async oldTestLossKeys(): Promise<Set<string> | null> {
    const m = await measureOldTestLosses(this.state).catch(() => null);
    return m && m.ok ? new Set(m.violations.map(oldTestLossKey)) : null;
  }

  /** Prompt 254: dilimden önce olmayan onaysız eski test kayıpları (ölçülemezse boş). */
  private async newOldTestLosses(before: Set<string> | null): Promise<IntegrityViolation[]> {
    if (before === null) return [];
    const m = await measureOldTestLosses(this.state).catch(() => null);
    return m && m.ok ? m.violations.filter((v) => !before.has(oldTestLossKey(v))) : [];
  }

  /**
   * Prompt 287 (inceleme bulgusu): Faz 9'un gerileme merceği bu istekte koşacak mı — ana model CLI ile koşuyor, deneme anahtarı
   * Faz 9'u atlamıyor. Prompt 288: düzeltme dönüşünün Faz 9 atlaması artık engel değil — Faz 8 kararı bıraktıysa ana döngü Faz 9'u
   * atlamaz (`oldTestsAwaitPhase9`). Faz 9 içindeki risk düzeltmesinde (`current_phase` 9) arkadan mercek gelmez: erteleme yok.
   * Koşmayacaksa soru bugünkü gibi sorulur.
   */
  private phase9WillReview(): boolean {
    return this.cliMode && !trialSkipsPhase9(process.env) && this.state.current_phase === 8;
  }

  /**
   * Prompt 288 (işlev boyu): düzeltme kipinin eski test ölçüsü — düzeltme yedeğine göre ihlaller; ajan her dosyayı "eski beklenti
   * geçersiz" diye bildirdiyse karar Faz 9'a kalır (ana Faz 8 geçişi) ya da tek soruyla sorulur. Dönüş: kalan ihlaller.
   */
  private async fixOldTestViolations(): Promise<IntegrityViolation[]> {
    const snap = this.fixSnapshot!;
    let integ = await integrityOf(this.state, [], snap, { requestAcTests: this.gateFixFailedPhase !== null });
    // Hesaplanamayan karşılaştırmalar görünür yazılır (kapı düzeltmesiyle aynı satır ve denetim olayı; kural 4).
    await reportIntegrityGaps(this.state.project_root, 8, integ);
    let oldViolations = integ.violations.filter((v) => v.kind === "old-test-expectation" || v.kind === "request-ac-test");
    // Ajan her ihlal dosyası için "eski beklenti bu düzeltmeyle geçersiz" bildirdiyse kullanıcıya sorulur. Hepsi "evet" → onay
    // kaydı yazılır, ölçü yeniden yapılır.
    const reports = new Map(parseOldTestObsoleteMarkers(this.agentText).map((r) => [r.file, r] as const));
    if (oldViolations.length > 0 && oldViolations.every((v) => v.kind === "old-test-expectation" && reports.has(v.file))) {
      const files = [...new Set(oldViolations.map((v) => v.file))];
      // Prompt 288 (deneme 311): ana Faz 8 geçişindeki düzeltmede (hata analizinin "eski testleri onaylı değere güncelle" dönüşü)
      // karar dilim sonundaki gibi Faz 9'un bağımsız merceğine kalır; ana döngü bunun için Faz 9'u atlamaz (`oldTestsAwaitPhase9`).
      if (this.phase9WillReview()) {
        await this.deferSliceOldTests(files, reports, "fix", "Faz 8 düzeltmesi");
        oldViolations = [];
      } else {
        // Prompt 286: bütün dosyalar için tek soru.
        const ds = await askOldTestChangesConsent(this.state, this.config, files.map((f) => ({ file: f, oldExpectation: reports.get(f)!.oldExpectation, newBehavior: reports.get(f)!.newBehavior, approvedLoss: oldViolations.filter((v) => v.file === f).flatMap((v) => v.lost ?? []) })));
        const allYes = files.every((f) => ds.get(f) === "yes");
        await appendAudit(this.state.project_root, {
          ts: Date.now(),
          phase: 8,
          event: "phase-8-old-test-consent",
          caller: "mycl-orchestrator",
          detail: `${allYes ? "yes" : "no"} ${files.join(", ")}`.slice(0, 300),
        });
        if (allYes) {
          integ = await integrityOf(this.state, [], snap, { requestAcTests: this.gateFixFailedPhase !== null });
          oldViolations = integ.violations.filter((v) => v.kind === "old-test-expectation" || v.kind === "request-ac-test");
        }
      }
    }
    return oldViolations;
  }

  /** Prompt 287: dilim sonunda Faz 9'a bırakılan dosya ve bildirim (aynı karar için kayıt ve ileti bir kez). */
  private deferredOldTests = new Set<string>();

  /** Prompt 287: karar Faz 9'a bırakıldı — değişiklik kalır, iz kaydı ve görünür satır (soru yok). */
  private async deferSliceOldTests(
    allFiles: readonly string[],
    reports: ReadonlyMap<string, { oldExpectation: string; newBehavior: string }>,
    where: string,
    label: string,
  ): Promise<void> {
    // İnceleme bulgusu: aynı dilimin sonraki dönüşleri aynı kaybı yeniden bulur; aynı dosya ve bildirim için ikinci kayıt ve ileti yok.
    const key = (f: string) => `${f}\u0000${reports.get(f)?.newBehavior ?? ""}`;
    const files = allFiles.filter((f) => !this.deferredOldTests.has(key(f)));
    if (files.length === 0) return;
    for (const f of files) this.deferredOldTests.add(key(f));
    await appendAudit(this.state.project_root, {
      ts: Date.now(),
      phase: 8,
      event: PHASE8_OLD_TEST_DEFERRED_EVENT,
      caller: "mycl-orchestrator",
      detail: `slice=${where} | ${files.map((f) => `${f} :: ${reports.get(f)?.newBehavior ?? ""}`).join(" | ")}`.slice(0, 400),
    });
    emitChatMessage(
      "system",
      `🧪 ${label}: daha önce var olan ${files.length} testi şartnamenin istediği değişiklik olarak güncelledi (${files.join(", ").slice(0, 200)}). ` +
        "Bunu Faz 9'un bağımsız gerileme incelemesi şartnameye karşı denetleyecek; şimdi soru sorulmuyor.",
    );
  }

  /**
   * Prompt 254: geri dönüşle düzelmeyen ya da ajanın "şartname istiyor" dediği eski test kaybı kullanıcıya davranış diliyle sorulur
   * (var olan eski test sorusu; "evet" onay kaydıdır, akış sonu emniyeti onu çıkarır). "Hayır" → test istek tabanındaki hâline
   * geri getirilir (görünür satır ve kayıt); üretim kodu onu karşılamıyorsa dilimin testi ve Faz 8 kapıları düşer.
   */
  private async settleSliceOldTests(
    lost: readonly IntegrityViolation[],
    files: readonly string[],
    reports: ReadonlyMap<string, { oldExpectation: string; newBehavior: string }>,
    label: string,
  ): Promise<void> {
    const root = this.state.project_root;
    const baseRef = (await oldTestGuardContext(this.state)).baseRef;
    // Prompt 286: bütün dosyalar için tek soru (aynı karar); karar dosya başına kayda yazılır.
    const decisions = await askOldTestChangesConsent(
      this.state,
      this.config,
      files.map((f) => {
        const approvedLoss = lost.filter((v) => v.file === f).flatMap((v) => v.lost ?? []);
        const rep = reports.get(f);
        return {
          file: f,
          oldExpectation: rep?.oldExpectation ?? `the old test checked: ${approvedLoss.slice(0, 3).join(" | ").slice(0, 300)}`,
          newBehavior:
            rep?.newBehavior ?? `this request's Phase 8 changed or removed these checks and did not restore them after ${SLICE_MAX_RETURNS} returns`,
          approvedLoss,
        };
      }),
    );
    for (const f of files) {
      const d = decisions.get(f) ?? "no";
      await appendAudit(root, { ts: Date.now(), phase: 8, event: "phase-8-old-test-consent", caller: "mycl-orchestrator", detail: `${d} ${f}`.slice(0, 300) });
      if (d === "yes") continue;
      const base = baseRef !== null ? await readFileAtRef(root, baseRef, f) : undefined;
      if (typeof base !== "string") {
        emitChatMessage("system", `⚠️ ${label}: ${f} istekten önceki hâline geri getirilemedi (tabandaki hâli okunamadı); akış sonu emniyeti bunu yine yazacak.`);
        continue;
      }
      await mkdir(dirname(join(root, f)), { recursive: true });
      await writeFile(join(root, f), base, "utf-8");
      await appendAudit(root, { ts: Date.now(), phase: 8, event: PHASE8_OLD_TEST_RESTORED_EVENT, caller: "mycl-orchestrator", detail: f.slice(0, 300) });
      emitChatMessage("system", `↩️ ${label}: ${f} istekten önceki hâline geri getirildi; eski davranış korunuyor.`);
    }
  }

  /** Kod yazan ajanın sonucu: durdurulduysa ya da düştüyse kayıt, geri alma ve false (prompt 233 C: iki geçiş aynı yolu kullanır). */
  private async settleCodegen(outcome: Awaited<ReturnType<CodegenBackend["run"]>>): Promise<boolean> {
    if (outcome.kind === "aborted") {
      await this.rollbackFixIfNeeded();
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 8,
        event: "phase-8-aborted",
        caller: "user",
      });
      log.info("phase-8", "aborted", { turns: outcome.turns });
      this.lastFailReason = `aborted at turn ${outcome.turns}`;
      return false;
    }
    if (outcome.kind === "failed") {
      log.warn("phase-8", "codegen failed", { reason: outcome.reason });
      this.lastFailReason = outcome.reason;
      await this.rollbackFixIfNeeded();
      return false;
    }
    return true;
  }

  /** Prompt 233 C: yerel yazımın test koşusu — bugünkü koşunun komutu (stack profilinin `test` komutu). */
  private async localTestRun(): Promise<{ ran: boolean; green: boolean; output: string }> {
    const cmd = await resolveMechanicalCmd({ type: "profile_key", key: "test" }, this.state);
    if (!cmd) return { ran: false, green: false, output: "" };
    const r = await this.runCmdResult(cmd);
    if (isMissingCommand(r)) return { ran: false, green: false, output: `${r.stdout}\n${r.stderr}` };
    return { ran: true, green: r.code === 0, output: `${r.stdout}\n${r.stderr}` };
  }

  /** Prompt 233 C: yerel yazım (dosya başına çağrı, test koşusu, en çok iki yeniden yazım); kayıtlar var olan iz, denetim ve maliyet kayıtlarına. */
  private async runLocalWriting(local: { plan: SealedStructurePlan; rules: string; writer: Phase8WriterConfig }): Promise<LocalWriterResult> {
    const root = this.state.project_root;
    const model = local.writer.ollama_model;
    return runLocalWriter({
      root,
      plan: local.plan,
      rules: local.rules,
      writer: local.writer,
      runTests: () => this.localTestRun(),
      say: (line) => emitChatMessage("system", line),
      record: (event, detail) => appendAudit(root, { ts: Date.now(), phase: 8, event, caller: "mycl-orchestrator", detail }),
      onCall: ({ system, user, result }) => {
        recordTokenUsage({ input_tokens: result.prompt_eval_count ?? 0, output_tokens: result.eval_count ?? 0, model });
        const trace = modelCallLog({ source: "ollama", model, system, user });
        if (result.thinking) trace.block({ type: "thinking", thinking: result.thinking });
        trace.end();
      },
      // Prompt 234: ısı düzeyi her çağrının başında ve sonunda (yalnız macOS; Linux'ta okunmaz).
      ...(process.platform === "darwin" ? { heatLevel: () => readThermalLevel() } : {}),
      aborted: () => this.userAborted,
    });
  }

  abort(): void {
    this.userAborted = true;
    this.base?.abort();
    this.appFixBackend?.abort(); // uygulama bütünlüğü düzeltmesi de durur (prompt 50)
  }

  /** Kullanıcı durdurdu mu (uygulama bütünlüğü düzeltmesi sırasında da; prompt 50). */
  private userAborted = false;
  /** Uygulama bütünlüğü ölçümünün fazın içindeki düzeltme ajanı (durdurulabilsin). */
  private appFixBackend: { abort(): void } | null = null;

  /** doubt-driven eskalasyon cevabını codegen backend'e iletir (index.ts routing). */
  submitAskqAnswer(askqId: string, selected_tr: string): void {
    this.base?.submitAskqAnswer?.(askqId, selected_tr);
  }

  /**
   * MyCL'in başlattığı uygulama sürecini durdur, ölmesini bekle (aynı port boşalsın → kullanıcının açık sekmesi aynı
   * adreste kalır), profilin geliştirme komutuyla yeniden başlat (var olan başlatıcı, tarayıcı açmadan), giriş sayfasını
   * arka plan tarayıcısıyla yokla ve izleyicinin o penceredeki satırlarıyla karar ver (prompt 50).
   */
  private async restartAndMeasureApp(mode: "ui" | "api" = "ui"): Promise<
    | { kind: "pass" }
    | { kind: "fail"; text: string; lines: string[]; devOutput: string[] }
    | { kind: "unmeasured"; reason: string }
  > {
    const windowStart = Date.now();
    const oldPid = this.state.dev_server_pid;
    stopActiveDevServer(this.state);
    for (let i = 0; i < 50 && oldPid !== undefined && isProcessAliveSync(oldPid); i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    const restart = await restartDevServerSimple(this.state, this.config, { openBrowser: false, phaseLabel: "Faz 8" });
    this.statePatch = { ...this.statePatch, dev_server_pid: this.state.dev_server_pid };
    const devCommand = await this.appDevCommand();
    // Düşüş nedeni geliştirme sürecinin KENDİ çıktısını taşır (prompt 52): arka ucun başlangıç hatası, kapı çakışması.
    const failWith = async (
      lines: string[],
      runtime: readonly { line: string }[],
      extraText = "",
    ): Promise<{ kind: "fail"; text: string; lines: string[]; devOutput: string[] }> => {
      // Başlatıcının yakaladığı çıktı (baştan beri, baş + son; izleyici ancak sunucu hazır olunca bağlanır, başlangıç
      // çıktısını görmez). Başlatma düştüyse çıktı zaten `failReason`da.
      const devOutput = devOutputTail(stripAnsi(restart.recentOutput?.() ?? "").split("\n"));
      return {
        kind: "fail",
        lines,
        devOutput,
        text:
          (mode === "api"
            ? await this.apiStartFailureTextForProject(lines)
            : appWholeFailureText({ lines, devCommand, apiTargets: await this.appApiTargets(runtime) })) +
          extraText +
          (devOutput.length > 0 ? `\ndev process output (last ${devOutput.length} lines):\n${devOutput.join("\n")}` : ""),
      };
    };
    if (!restart.ok) {
      const lines = [`app did not start: ${(restart.firstError ?? restart.reason ?? "unknown").slice(0, 240)}`];
      return failWith(lines, runtimeLinesSince(windowStart), restart.failReason ? `\n\n${restart.failReason.slice(0, 1500)}` : "");
    }
    // Prompt 99: arayüzsüz HTTP projesinde ölçüm başlatmanın kendisidir — başlatıcı portun yanıt verdiğini bekledi; giriş
    // sayfası tarayıcı yoklaması (arayüzün veri istekleri) API'ye uymaz.
    if (mode === "api") return { kind: "pass" };
    // HAZIR OLMAYI BEKLE (prompt 52): arayüz kapısı hazır olunca arka uç henüz dinlemiyor olabilir (koşu 51: iki ölçüm de
    // başlatmadan ~2 sn sonra). Yoklama düşerse APP_READY_WAIT_MS içinde APP_PROBE_INTERVAL_MS aralıkla yinelenir; karar
    // saf `appProbeStep`'te. İzleyici satırları yalnız o denemenin penceresinden sayılır.
    const url = `http://localhost:${restart.port ?? 5173}`;
    const waitStart = Date.now();
    const attempts: { pass: boolean; lines: string[] }[] = [];
    let last: { lines: string[]; runtime: readonly { line: string }[]; pageErrors: string[] } = {
      lines: [],
      runtime: [],
      pageErrors: [],
    };
    for (;;) {
      // İlk deneme yeniden başlatmadan bu yana yakalananları da sayar (eski tek atışlı ölçümle aynı pencere); sonraki
      // denemeler yalnız kendi penceresini (erken denemenin vekil hatası geçen ölçümü düşürmesin).
      const attemptStart = attempts.length === 0 ? windowStart : Date.now();
      const probe = await probeEntryPage(url);
      const runtime = runtimeLinesSince(attemptStart);
      if (!probe.ran && !probe.pageUnreachable) return { kind: "unmeasured", reason: probe.reason };
      const d = probe.ran
        ? decideAppWholeResponse({ pageUrl: probe.pageUrl, requests: probe.requests, runtimeLines: runtime })
        : { pass: false, lines: [probe.reason.slice(0, 240)] };
      attempts.push(d);
      last = { lines: d.lines, runtime, pageErrors: probe.ran ? probe.pageErrors : [] };
      const step = appProbeStep({
        attempts,
        elapsedMs: Date.now() - waitStart,
        limitMs: APP_READY_WAIT_MS,
        intervalMs: APP_PROBE_INTERVAL_MS,
      });
      if (step === "pass") {
        if (attempts.length > 1) {
          emitChatMessage("system", `✅ Faz 8: uygulama ${attempts.length}. yoklamada hazırdı (${Math.round((Date.now() - waitStart) / 1000)} sn).`);
        }
        return { kind: "pass" };
      }
      if (step === "fail") break;
      if (attempts.length === 1) {
        emitChatMessage(
          "system",
          `⏳ Faz 8: uygulama henüz tam yanıt vermiyor — hazır olmasını en çok ${APP_READY_WAIT_MS / 1000} sn bekleyip ${APP_PROBE_INTERVAL_MS / 1000} sn arayla yeniden yokluyorum.`,
        );
      }
      await new Promise((r) => setTimeout(r, APP_PROBE_INTERVAL_MS));
    }
    return failWith(
      last.lines,
      last.runtime,
      `\nwaited up to ${APP_READY_WAIT_MS / 1000}s for the app to become ready (${attempts.length} probes); this is the last probe` +
        (last.pageErrors.length > 0 ? `\nbrowser console:\n${last.pageErrors.map((e) => `- ${e}`).join("\n")}` : ""),
    );
  }

  /**
   * Uygulama bütünlüğü düzeltmesinden sonra tam test takımını yeniden koş (prompt 50 inceleme bulgusu). Komut çapayla aynı
   * kaynaktan (profil tam-suite, yoksa ajanın son test komutu). Kırmızıysa düzeltme öncesi temele göre YENİ düşen test
   * varsa bozdu sayılır (temel: düzeltme kipinde çapanın temeli, ana geçişte düşman testinden sonraki kırıklar — prompt
   * 115); temel yoksa mutlak kırmızı bozdu sayılır. Komut yoksa / koşucu yoksa ölçülemez → geçer (çapa zaten
   * `tdd-unverified` yazdı).
   */
  private async testsStillGreenAfterAppFix(): Promise<{ ok: true } | { ok: false; reason: string }> {
    const cmd = (await resolveMechanicalCmd({ type: "profile_key", key: "test" }, this.state)) ?? this.lastTestCmd;
    if (!cmd) return { ok: true };
    emitChatMessage("system", `🔬 Faz 8 — düzeltmeden sonra test takımı yeniden koşuyor: \`${cmd.slice(0, 80)}\``);
    const res = await this.runCmdResult(cmd);
    if (res.code === 0 || testRunnerMissing(cmd, res) || isSpawnEnvFailure(res)) return { ok: true };
    // Düzeltme kipinde çapanın temeli önce gelir (aynen); ana geçişte düşman testinden sonraki kırıklar (prompt 115).
    return appFixSuiteVerdict(res, this.baseline?.failures ?? this.postAdversarialFailures);
  }

  /** Prompt 112: entegrasyon testi satırı için profil — tespit edilen stack, bilinmiyorsa istenen dilin varsayılanı. */
  private async integrationTestsLineFor(freshStack: string): Promise<string> {
    const stackId = devCommandStack(freshStack, this.state.requested_language);
    if (stackId === "unknown") return "";
    const profile = await loadProfile(stackId as StackId).catch(() => null);
    return integrationTestsLine(profile);
  }

  /** Prompt 100: istenen dilin varsayılan profilinden sözleşme bölümü; dil yoksa ya da profil okunamazsa "". */
  private async languageContractSection(): Promise<string> {
    const lang = this.state.requested_language;
    const stackId = defaultStackForLanguage(lang);
    if (!stackId || !lang) return "";
    const profile = await loadProfile(stackId).catch(() => null);
    return projectContractSection({
      language: lang,
      stackId,
      profile,
      httpProject: realAppStepEligible({ uiBuiltByPipeline: false, origin: this.state.origin, projectType: this.state.project_type }),
    });
  }

  /** Prompt 99: API başlatma düzeltme metni — başlatma sözleşmesi ve kurulum komutu bu projenin stack profilinden. */
  private async apiStartFailureTextForProject(lines: readonly string[]): Promise<string> {
    const stackId = detectStack(this.state.project_root);
    const profile = await loadProfile(stackId).catch(() => null);
    return apiStartFailureText({
      lines,
      startContract: templateDevCommand(
        String(stackId),
        profile ? (resolveCommand(profile, "dev") ?? resolveCommand(profile, "run")) : null,
      ),
      installCommand: resolveCommand(profile, "install"),
    });
  }

  /** MyCL'in uygulamayı açmak için koşturduğu komut (başlatıcıyla aynı aday zinciri; ilk aday). */
  private async appDevCommand(): Promise<string | null> {
    try {
      const stack = detectStack(this.state.project_root);
      return (await devServerCandidates(stack, readNodeScripts(this.state.project_root), this.state.project_root))[0] ?? null;
    } catch {
      return null;
    }
  }

  /** Kök ayar dosyaları + izleyici satırlarından arayüzün API hedefi (saf `apiTargetsFromText`). */
  private async appApiTargets(runtime: readonly { line: string }[]): Promise<string[]> {
    const names = await readdir(this.state.project_root).catch(() => [] as string[]);
    const files: { name: string; text: string }[] = [];
    for (const name of names) {
      if (!/\.config\.[cm]?[jt]s$/.test(name) && name !== "package.json" && !/^proxy\.conf/.test(name) && name !== ".env") continue;
      const text = await readFile(join(this.state.project_root, name), "utf-8").catch(() => "");
      if (text) files.push({ name, text: text.slice(0, 20_000) });
    }
    return apiTargetsFromText(files, runtime);
  }

  /**
   * Faz 8 kapısı geçince (prompt 50): arayüzü boru hattının kurduğu projede MyCL'in başlattığı süreç ayaktaysa yeniden
   * başlatılır ve "uygulama bütün hâlinde yanıt veriyor" ölçülür. Düşerse kapı çıktısı fazın içindeki odaklı düzeltmeye
   * BİR KEZ verilir (prompt 39 kalıbı; manifest değişirse kurulum), uygulama yeniden başlatılıp ölçüm yinelenir.
   * Ölçülemezse (arka plan tarayıcısı yok) görünür yazılır, faz düşmez. Döner: geçti mi + düşüş nedeni.
   */
  private async checkAppWhole(): Promise<{ ok: true } | { ok: false; reason: string }> {
    const pid = this.state.dev_server_pid;
    const uiBuilt = await uiBuiltByPipeline(this.state);
    // Prompt 99: arayüzsüz ama HTTP sunan boru hattı projesi (API) de ölçülür — başlatmanın kendisi ölçümdür.
    const appEligible = realAppStepEligible({
      uiBuiltByPipeline: uiBuilt,
      origin: this.state.origin,
      projectType: this.state.project_type,
    });
    const mode: "ui" | "api" = uiBuilt ? "ui" : "api";
    // Kaydın TAMAMI (inceleme bulgusu): yeniden deneme yüzlerce TDD olayı yazar, kuyruk penceresi önceki düşüşü kaçırırdı.
    const events = uiBuilt ? await readAuditLog(this.state.project_root).catch(() => []) : [];
    const step = appRestartStep({
      uiBuiltByPipeline: uiBuilt,
      appEligible,
      appProcessAlive: pid !== undefined && isProcessAliveSync(pid),
      lastAppCheckFailed: lastAppCheckFailed(events, this.state.iteration_started_at ?? 0),
    });
    const audit = (event: string, detail: string, max = 400): Promise<void> =>
      appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 8,
        event,
        caller: "mycl-orchestrator",
        detail: detail.slice(0, max),
      }).catch(() => {});
    if (step === "no-ui") {
      log.info("phase-8", "app check not run (no pipeline-built UI, not an HTTP pipeline project)");
      return { ok: true };
    }
    if (step === "leave") {
      // Sessiz atlama yok (kural 4): ölçüm yapılmadığı görünür + kayıtlı. Sonraki faz uygulamayı güncel dosyayla açar.
      emitChatMessage(
        "system",
        "ℹ️ Faz 8: MyCL'in başlattığı uygulama şu an çalışmıyor — yeniden başlatma ve bütünlük ölçümü bu geçişte yapılmadı; sonraki adım uygulamayı güncel dosyalarla açar.",
      );
      await audit("phase-8-app-check-skipped", "no running app process started by MyCL");
      return { ok: true };
    }
    emitChatMessage(
      "system",
      mode === "api"
        ? "🔄 Arka uç yazıldı — sunucuyu başlatıp açıldığını ölçüyorum (arayüzsüz HTTP projesi)."
        : "🔄 Arka uç değişti — uygulamayı yeniden başlatıyorum (betik ve sunucu dosyaları güncel hâliyle koşsun).",
    );
    let m = await this.restartAndMeasureApp(mode);
    if (m.kind === "unmeasured") {
      emitChatMessage("system", `⚠️ Faz 8: uygulamanın bütün hâlinde yanıt verdiği ÖLÇÜLEMEDİ (${m.reason}) — bu ölçüm bu koşuda doğrulanmadı.`);
      await audit("phase-8-app-check-skipped", m.reason);
      return { ok: true };
    }
    if (m.kind === "pass") {
      await audit("phase-8-app-check-pass", mode === "api" ? "server started and its port answered" : "entry page data requests ok");
      return { ok: true };
    }
    emitChatMessage(
      "system",
      (mode === "api"
        ? `❌ Faz 8: sunucu açılmadı (testler yeşil, ama MyCL uygulamayı başlatamadı):\n`
        : `❌ Faz 8: uygulama bütün hâlinde yanıt vermiyor (testler yeşil, ama arayüzün veri istekleri sunucuya ulaşmıyor):\n`) +
        m.lines.map((l) => `• ${l}`).join("\n") +
        devOutputChatBlock(m.devOutput),
    );
    await audit("phase-8-app-check-fail", appCheckFailDetail(m.lines, m.devOutput), 4000);
    if (this.userAborted) return { ok: false, reason: m.text };
    emitChatMessage(
      "system",
      mode === "api"
        ? "🔧 Faz 8 — sunucunun başlatma komutunu ve bağımlılık bildirimini fazın içinde düzeltiyorum (tek deneme)."
        : "🔧 Faz 8 — uygulamanın çalıştırma komutunu ve API hedefini fazın içinde düzeltiyorum (tek deneme).",
    );
    await audit("phase-8-app-check-autofix", m.lines[0] ?? "");
    const fix = await runGateAutofix(this.state, this.config, 8, "Faz 8 uygulama bütünlüğü (app responds as a whole)", m.text, undefined, {
      onBackend: (b) => {
        this.appFixBackend = b;
        if (this.userAborted) b.abort();
      },
    });
    this.appFixBackend = null;
    const inst = fix.ran ? await installAfterFixIfNeeded(this.state, fixChangedFiles(fix)) : null;
    if (!fixHeld(fix, inst) || this.userAborted) {
      const why =
        inst?.kind === "failed"
          ? `post-fix install failed: ${inst.cmd} — ${inst.reason}`
          : fix.loosened?.length
            ? `in-phase fix refused: it loosened the test harness (${fix.loosened.join("; ").slice(0, 200)})`
            : fix.oldTestRefused?.length
              ? `in-phase fix refused: it changed a test that existed before this request (${fix.oldTestRefused.join("; ").slice(0, 200)})`
              : fix.suppressionRefused?.length
              ? `in-phase fix refused: it added a rule-suppression marker (${fix.suppressionRefused.join("; ").slice(0, 200)})`
              : fix.configRefused?.length
              ? `in-phase fix refused: it loosened the check configuration (${fix.configRefused.join("; ").slice(0, 200)})`
              : fix.budgetExceeded
              ? "in-phase fix not started: the phase time budget was exceeded"
              : "in-phase fix did not complete";
      await audit("phase-8-app-check-autofix-result", `unresolved ${why}`);
      emitChatMessage("system", `⚠️ Faz 8 uygulama bütünlüğü düzeltmesi tutmadı (${why}) — normal hata yoluna düşülüyor.`);
      return { ok: false, reason: `${m.text}\n[${why}]` };
    }
    // Düzeltme sunucu/betik/ayar dosyasına dokunduysa testler yeniden koşar (kapının yeşil hükmü düzeltmeden öncesine ait).
    if (fix.editedFiles.length > 0) {
      const t = await this.testsStillGreenAfterAppFix();
      if (!t.ok) {
        await audit("phase-8-app-check-autofix-result", `unresolved tests: ${t.reason}`);
        emitChatMessage("system", `⚠️ Faz 8 uygulama bütünlüğü düzeltmesi testleri bozdu (${t.reason.slice(0, 160)}) — normal hata yoluna düşülüyor.`);
        return { ok: false, reason: `${m.text}\n[in-phase app fix broke tests: ${t.reason}]` };
      }
    }
    m = await this.restartAndMeasureApp(mode);
    const resolved = m.kind !== "fail";
    await audit("phase-8-app-check-autofix-result", resolved ? `resolved${m.kind === "unmeasured" ? " (unmeasured after fix)" : ""}` : "unresolved");
    emitChatMessage(
      "system",
      m.kind === "pass"
        ? mode === "api"
          ? "✅ Faz 8: düzeltmeden sonra sunucu açıldı — faz sürüyor."
          : "✅ Faz 8: düzeltmeden sonra uygulama bütün hâlinde yanıt veriyor — faz sürüyor."
        : m.kind === "unmeasured"
          ? `⚠️ Faz 8: düzeltmeden sonra ölçüm yapılamadı (${m.reason}) — bu ölçüm bu koşuda doğrulanmadı.`
          : `⚠️ Faz 8: düzeltmeden sonra da ${mode === "api" ? "sunucu açılmadı" : "uygulama bütün hâlinde yanıt vermiyor"}:\n${m.lines.map((l) => `• ${l}`).join("\n")}` +
            devOutputChatBlock(m.devOutput) +
            "\nNormal hata yoluna düşülüyor.",
    );
    return m.kind === "fail" ? { ok: false, reason: m.text } : { ok: true };
  }

  async run(): Promise<"complete" | "fail"> {
    log.info("phase-8", "run start");

    // Prompt 176 A: onaylı spec onaydan sonra değişmişse onaylı içerik geri yazılır (görünür); uyuşuyorsa ileti yok.
    await verifyApprovedSpec(this.state, 8);
    const specPath = currentSpecPath(this.state);
    try {
      await stat(specPath);
    } catch {
      emitError("Faz 8 spec.md gerektiriyor (Faz 4 çıktısı)", { specPath });
      this.lastFailReason = "spec.md missing (Phase 4 incomplete)";
      return "fail";
    }

    // v15.7 (2026-05-27): Batch A1 — Phase 7 onaylanmış migration'ları
    // initial message'a inject et ki TDD codegen DB context'ini bilsin.
    // Otomatik apply YAPMA (test ortamı / dev DB henüz hazır olmayabilir);
    // ana ajan stack-spesifik migration komutuyla (örn. npm run db:migrate)
    // kendisi uygulasın.
    let migrationNote = "";
    if (this.state.pending_migrations && this.state.pending_migrations.length > 0) {
      migrationNote =
        `\n\n**Pending migrations** (Faz 7'de üretildi, Phase 8 sen uygulamalısın):\n` +
        this.state.pending_migrations.map((p) => `- ${p}`).join("\n") +
        `\n\nStack profile'ın migration komutunu çağır (örn. \`npm run db:migrate\`, \`alembic upgrade head\`, \`bin/rails db:migrate\`). Eğer komut yoksa migration SQL'i direkt DB'ye uygula (psql/sqlite/mysql client).`;
      log.info("phase-8", "pending migrations injected", {
        count: this.state.pending_migrations.length,
      });
      // v15.7 (2026-05-27): R2-03 — tek seferlik tüketim. Sonraki Phase 8
      // çağrılarında aynı migration mesajı tekrar inject olmasın.
      this.statePatch = {
        ...this.statePatch,
        pending_migrations: undefined,
      };
    }
    this.pendingMigrationNote = migrationNote;

    // v15.7/v15.10: Fix mode (Phase 0 D2 routing'den). Backend fix →
    // pending_backend_fix; UI/frontend fix → fix_checkpoint_ref set (D2'de
    // checkpoint alındı, pending_ui_tweak Faz 5'te tüketildi). İKİSİ de fix-
    // güvenlik katmanını (checkpoint/rollback + scoped-gate + repro-gate) açar.
    const isBackendFix = Boolean(this.state.pending_backend_fix);
    const isUiFix = !isBackendFix && Boolean(this.state.fix_checkpoint_ref);
    let fixModeNote = "";
    if (isBackendFix) {
      this.isFixMode = true;
      this.gateFixFailedPhase = gateFixReproExemptPhase({
        origin: this.state.fix_origin,
        pendingFix: this.state.pending_backend_fix,
        iteration: this.state.iteration_count ?? 1,
      });
      const gf = this.gateFixFailedPhase;
      fixModeNote = gf !== null
        ? // Prompt 75 (koşu 61): kapı bulgusunun düzeltmesinde "önce kırmızı" istemek ajana anlamsız test yazdırıyordu.
          `\n\n**GATE FIX MODE — Phase 0 D2 yönlendirmesi (Faz ${gf} kapısının düşüşü)**:\n${this.state.pending_backend_fix}\n\n` +
          `Bu, Faz ${gf} kesin kapısının bulgusunu gideren targeted bir düzeltme. Kırmızıyı MyCL kapıda zaten ölçtü; ` +
          `düzeltmeden sonra Faz ${gf} kapısını MyCL kendisi yeniden koşar ve kanıt odur.\n` +
          `- Bulguyu yeniden üretmek için test YAZMA (ör. lint/güvenlik/sadeleştirme bulgusu için anlamsız test).\n` +
          `- Minimal düzeltmeyi uygula (plan'daki dosyalara DAR scope); FULL suite yeşil kalmalı, eski testleri kırma.` +
          // Prompt 128 (deneme 102): Faz 16 (uçtan uca) düşüşünü düzelten ajan mycl-e2e/ testi yazdı ve sabit yuvayı kopyaladı.
          (gf === 16 ? `\n- If you write or edit an end-to-end test (mycl-e2e/), follow these data rules:\n${E2E_UNIQUE_DATA_RULES}` : "")
        : `\n\n**BUG FIX MODE — Phase 0 D2 yönlendirmesi**:\n${this.state.pending_backend_fix}\n\n` +
        `Bu bir geniş yeni-özellik talebi DEĞİL; mevcut backend'de targeted fix.\n` +
        `ZORUNLU repro-first sıra:\n` +
        `1. ÖNCE bug'ı yeniden üreten bir test yaz ve koş → testin KIRMIZI (fail) olduğunu ` +
        `DOĞRULA (bug hâlâ üretilebiliyor). Repro yazmadan patch yapma.\n` +
        // Prompt 231: başarım bulgusunun yeniden üretim testi süre eşiğine dayanmaz (şablondaki kuralın aynısı, tek sabitten).
        `   ${NO_WALL_CLOCK_TEST_RULE}\n` +
        `2. SONRA minimal patch uygula (plan'daki dosyalara DAR scope).\n` +
        `3. Aynı testi tekrar koş → YEŞİL; ardından FULL suite yeşil.\n` +
        `Gate kırmızı-önce-yeşil sırası arar — repro testi yoksa fix REDDEDİLİR. Eski testleri kırma.`;
      this.statePatch = {
        ...this.statePatch,
        pending_backend_fix: undefined, // tek seferlik tüketim
      };
      // Prompt 279: onarım planının silme bildirimleri — MyCL ajandan önce siler; ajana silmenin yapılmış olacağı söylenir.
      this.fixDeletePaths = parseDeleteMarkers(this.state.pending_backend_fix ?? "");
      if (this.fixDeletePaths.length > 0) fixModeNote += `\n${fixDeleteNote(this.fixDeletePaths)}`;
      log.info("phase-8", "backend fix mode active (repro-first + checkpoint)");
    } else if (isUiFix) {
      this.isFixMode = true;
      fixModeNote =
        `\n\n**FIX MODE (UI/frontend) — Phase 0 yönlendirmesi**:\n` +
        `Bu targeted bir fix; mevcut davranışı bozma, kapsamı dar tut.\n` +
        `MANTIK değiştiriyorsan (yalnız stil/markup değil) repro-first uygula: ÖNCE bug'ı ` +
        `üreten test (KIRMIZI), SONRA minimal patch → YEŞİL; ardından FULL suite yeşil.\n` +
        `Mantık dosyası değiştiyse gate kırmızı-önce-yeşil sırası arar; eski testleri kırma.`;
      log.info("phase-8", "ui fix mode active (repro-first if logic + checkpoint)");
    }
    // Prompt 174 B: düzeltme kipinde eski test koruması ve "eski beklenti geçersiz" bildirimi (kapı geçmeden önce ölçülür).
    if (this.isFixMode) fixModeNote += OLD_TEST_FIX_NOTE;
    this.pendingFixNote = fixModeNote;

    // v15.7 (2026-05-25): Retry loop KALDIRILDI. Kullanıcı talebi: "3 kere
    // denemesin. maliyet artıyor. önce smoke test yapsın." Tek deneme — agent
    // template'i integration-first + smoke-first kuralıyla zaten net. Fail
    // olursa kullanıcı manual müdahale eder (Faz 8'i sidebar'dan tekrar
    // tıklayabilir veya spec'i revize edebilir).
    return this.runAttempt(1, 1);
  }

  /** v15.7 (2026-05-25): AC sayısı bir Phase 8 run boyunca sabit. Cache et —
   *  3-10 attempt × 2 caller (countAcsForRetry + gate eval) spec.md'yi tekrar
   *  tekrar parse etmesin (~5-10K token/faz tasarruf). */
  private acCountCache: number | null = null;

  private async getAcCount(): Promise<number> {
    if (this.acCountCache !== null) return this.acCountCache;
    try {
      // Prompt 176 A: kabul ölçütleri onaylı içerikten (dosya değiştirilmiş olsa da).
      const specMd = await readSpecForGate(this.state);
      this.acCountCache = countAcceptanceCriteria(specMd);
    } catch (e) {
      // Faz 8'de spec.md OLMALI (Faz 4 yazar). Okunamaması anomali — sessizce AC=0 sayıp yeşil-eşiğini
      // (minGreens) düşürmek FALSE-GREEN doğurur. GÖRÜNÜR kıl (sessiz-fallback denetimi).
      this.acCountCache = 0;
      const code = (e as { code?: string }).code;
      log.error("phase-8", "getAcCount: spec.md okunamadı → AC=0 (yeşil-eşiği güvenilmez)", { code, error: String(e) });
      emitChatMessage(
        "system",
        `⚠️ Faz 8: kabul kriterleri kaynağı (spec.md) okunamadı (${code ?? "hata"}) — AC sayısı doğrulanamadı; yeşil eşiği olduğundan düşük olabilir. spec'i kontrol et.`,
      );
    }
    return this.acCountCache;
  }

  /** Keystone ①: AC ID listesi (AC→test kapsam raporu için; cache'li). */
  private acIdsCache: string[] | null = null;
  private async getAcIds(): Promise<string[]> {
    if (this.acIdsCache !== null) return this.acIdsCache;
    try {
      // Prompt 176 A: kabul ölçütleri onaylı içerikten (dosya değiştirilmiş olsa da).
      const specMd = await readSpecForGate(this.state);
      this.acIdsCache = parseAcIds(specMd);
    } catch (e) {
      this.acIdsCache = [];
      log.error("phase-8", "getAcIds: spec.md okunamadı → AC ID listesi boş (AC→test kapsam raporu güvenilmez)", {
        code: (e as { code?: string }).code,
        error: String(e),
      });
    }
    return this.acIdsCache;
  }

  /**
   * Prompt 177: kabul ölçütü kapsamasının kesin kanıtı — bu istekte eklenen ya da değişen test dosyaları (istek tabanına göre;
   * `workChangedFiles` + `isTestPath`), şimdiki içerik ile tabandaki içerik karşılaştırılarak (`acTestEvidence`). Her kapıda
   * dosyalardan yeniden okunur (önbellek yok). İstek tabanı yoksa ya da bir tabandaki içerik okunamazsa "ölçülemedi".
   */
  private async acFileEvidence(acIds: string[]): Promise<AcFileEvidence> {
    const root = this.state.project_root;
    let notExpected: string[] = [];
    try {
      const specMd = await readSpecForGate(this.state);
      notExpected = refusedAcIds(specMd, await readBehaviorConsent(root), this.state.iteration_count ?? 1).filter((id) =>
        acIds.includes(id),
      );
    } catch (e) {
      // Onay kaydı okunamazsa ölçüt dışlanmaz (yanlış düşüş olabilir ama sessiz geçiş olmaz); görünür iz.
      log.warn("phase-8", "ac evidence: davranış onayı okunamadı", e);
    }
    const expected = acIds.filter((id) => !notExpected.includes(id));
    const wc = await workChangedFiles(this.state);
    if (wc.base.kind !== "iteration") {
      return { kind: "unmeasured", reason: wc.base.kind === "head" ? wc.base.reason : "düzeltme yedeği tabanı (istek tabanı değil)" };
    }
    // Satırlar taşıma ve kopya tespitiyle: bu istekte taşınan ya da eski testten kopyalanan dosyanın eski satırları "yeni" sayılmaz.
    const added = await addedLinesSinceRefWithCopies(root, wc.base.ref);
    if (!added.ok) return { kind: "unmeasured", reason: `değişen satırlar okunamadı: ${added.reason}` };
    const files = await acTestFilesOf(root, wc.files, added.lines);
    return { kind: "ok", expected, notExpected, ...acTestEvidence(expected, files) };
  }

  // v15.7 (2026-05-25): countAcsForRetry + countGreensSoFar retry loop ile
  // birlikte kaldırıldı (kullanıcı: "3 kere denemesin").

  private async runAttempt(
    attempt: number,
    maxAttempts: number,
  ): Promise<"complete" | "fail"> {
    let systemPrompt: string;
    // Prompt 233 C: yerel yazım bu geçişte kullanılacak mı (seçili değilse null ve sessiz; değilse bugünkü akış birebir).
    const local = await this.localWriterDecision();
    try {
      const tmpl = await readFile(this.spec.prompt_template_path!, "utf-8");
      const knownStack = this.state.stack ?? detectStack(this.state.project_root);
      // Prompt 100: stack bilinmiyor ama istenen dil biliniyorsa o dilin varsayılan stack'inin sözleşmesi (yoksa bugünkü
      // iki sözleşmeli metin).
      const stackId = devCommandStack(String(knownStack), this.state.requested_language);
      const profile = await loadProfile(stackId as StackId).catch(() => null);
      const render = (localRule: string): string =>
        substitute(tmpl, {
          PROJECT_ROOT: this.state.project_root,
          SPEC_PATH: currentSpecRelPath(this.state),
          // Prompt 238: susturma yasağı tek kaynaktan (düşman testi ajanı aynı metni alır).
          RULE_SUPPRESSION_BAN,
          // Prompt 233 C: şablonun tek koşullu talimatı — yalnız yerel yazım etkinken dolu; değilse şablon bugünkü metin.
          LOCAL_WRITER_RULE: localRule,
          DEV_COMMAND: templateDevCommand(
            String(stackId),
            profile ? (resolveCommand(profile, "dev") ?? resolveCommand(profile, "run")) : null,
          ),
          NO_WALL_CLOCK_TEST_RULE,
        });
      systemPrompt = render(local ? LOCAL_WRITER_RULE : "");
    } catch (err) {
      log.error("phase-8", "template load failed", err);
      emitError("Şablon yüklenemedi", String(err));
      this.lastFailReason = `template load failed: ${String(err)}`;
      return "fail";
    }

    // v15.8: main='Claude Code Aboneliği' → CLI. TDD yeşili ajanın MYCL_TEST_RESULT işaretinden gelir; kırmızıyı MyCL
    // ayrıca ajanın test komutunun ÇIKTISINDAN kendisi görür (prompt 56: araç sonucu stream-json `user` olayında gelir,
    // ama borulu komutta `is_error` güvenilmez → karar metinden). MyCL son testi kendi koşup deterministik çapayla doğrular.
    this.cliMode = backendForRole(this.config, "main") === "cli";
    if (this.cliMode && !isClaudeAvailable()) {
      const m =
        "Main 'Claude Code Aboneliği' (CLI) seçili ama `claude` bulunamadı — " +
        "Faz 8 (TDD) çalıştırılamadı. API'ye SESSİZCE DÜŞÜLMEDİ. " +
        cliMissingRemedy(this.config, "main'i");
      emitError("Faz 8: claude bulunamadı (CLI)", m);
      emitChatMessage("system", `🔴 ${m}`);
      this.lastFailReason = "claude not found (CLI backend)";
      return "fail";
    }
    if (this.cliMode) {
      systemPrompt +=
        "\n\n---\n\n## CLI MODU — TEST SONUCU RAPORLAMA (ZORUNLU)\n" +
        "Araçların çıktısı MyCL'e test exit-code'unu taşımaz. Bu yüzden HER test " +
        "koşumundan (`npm test` vb.) SONRA, gördüğün gerçek çıktıya göre TEK satır yaz:\n" +
        "- Testler GEÇTİYSE (exit 0, PASS): `MYCL_TEST_RESULT: green: <kapsanan AC-id'ler; örn. AC3 veya AC3,AC4>`\n" +
        "  (hangi kabul kriterini doğruladığını yaz; bütünsel test birden çok AC kapsıyorsa virgülle.)\n" +
        "- KAPSAMA ÖLÇÜSÜ test dosyalarıdır, bu satır DEĞİL: spec'teki HER kabul kriterinin adı, BU İSTEKTE yazdığın ya da " +
        "değiştirdiğin bir test dosyasında testin ya da test grubunun ADINDA geçmeli — örn. `it('AC4 ücret alanı boş kalamaz', …)`, " +
        "bütünsel test için `describe('randevu ücreti (AC1-AC5)', …)` (aralık yazımı kabul: AC1-AC5 = AC1…AC5; `AC2, AC4` da olur), " +
        "Python'da `def test_ac4_ucret_bos_kalamaz` ya da belge dizesi. Yorum satırındaki ad SAYILMAZ; eski bir test dosyasında " +
        "zaten duran ad bu isteğin ölçütünü kapsamaz. MyCL kapıda dosyaları kendisi okur.\n" +
        "- Yine de HER test koşumundan sonra bir satır yaz — düzeltme işinde kapı yeşil sonuç satırlarının SAYISINA bakar.\n" +
        "- Testler BAŞARISIZSA: `MYCL_TEST_RESULT: red: <kısa neden>`\n" +
        "Test çıktısında PASS görmeden ASLA green deme. MyCL son testi KENDİ de koşup " +
        "doğrular — yanlış green gate'i geçirmez, sadece teknik borç gizler.";
    }

    const toolCtx: ToolContext = {
      project_root: this.state.project_root,
      extra_denied_paths: this.spec.denied_paths,
    };

    // v15.7 (2026-05-25): Iteration-aware initial message — agent sadece BU
    // iterasyonda yeni/değişen AC'ler için test yazsın. Önceki iterasyonların
    // testleri zaten dosyalarda var, tekrar yazma. Kullanıcı: "sadece o
    // iterasyondaki iş için yapılacak test".
    const iterCount = this.state.iteration_count ?? 1;
    void maxAttempts; // retry kaldırıldı, attempt sabit 1
    void attempt;
    let initialMessage =
      `Begin Phase 8: TDD implementation (iteration ${iterCount}).\n\n` +
      `1. First read ${currentSpecRelPath(this.state)} to load acceptance criteria.\n` +
      `2. ÖNEMLİ — Iteration scope: Önceki iterasyonların testleri zaten ` +
      `dosyalarda var (tests/ veya __tests__/ veya *.test.* dosyaları). ` +
      `\`npm test\` ile mevcut suite'i koş, hangi AC'lerin zaten green olduğunu gör. ` +
      `Sen sadece BU iterasyonda spec'e yeni eklenen veya değişen AC'ler için ` +
      `test yaz (smoke-first + integration-first methodology). Eski testleri ` +
      `silme veya kırma — full suite son aşamada yeşil olsun.\n` +
      `3. Eğer ilk \`npm test\` çıktısında HER ŞEY zaten yeşilse ve bu iterasyon ` +
      `sadece refactor/dokümantasyon ise: tek bir smoke test ekle + final suite ` +
      `koş + dur. Faz tamamlanır.` +
      this.pendingMigrationNote +
      this.pendingFixNote +
      // EDD (Entegrasyon Driven Define, yalnız foreign): mevcut proje davranış-haritası → codegen var olan kodu bilir
      // (kanıtlı boşluk: eskiden sıfır onboarding bilgisi alıyordu). Consent notundan ÖNCE: bu BAĞLAM; aktif consent
      // "değiştir" kararı daha yetkili → sonra gelir. Çerçeve "spec kazanır" not içinde gömülü. Boşsa "" (no-op).
      (this.state.pending_edd_context_note ?? "") +
      // Davranış-onay kapısı (behavior-consent-gate, Faz 8 KURULMADAN önce koştu): ONAYLANAN değişiklikler
      // "feature+test+kod birlikte güncelle", REDDEDİLEN davranışlar "dokunma" olarak gömülü. Boşsa "" (no-op).
      (this.state.pending_behavior_consent_note ?? "");
    // Prompt 246: mühürlü plan iki ya da daha çok bekleyen dilim veriyorsa Faz 8 dilim dilim yazılır; kapalıysa nedeni denetim
    // satırında ve bugünkü tek oturum yolu birebir. Düzeltme kipinde sorulmaz (düzeltme geçişleri bugünkü gibi).
    const slicing = this.isFixMode ? null : await this.sliceDecision(local !== null);
    // Prompt 162 / 180: mühürlü yapı planı varsa plan bölümü, yoksa Faz 3'ün iş paketi (önce okunacak var olan dosyalar) —
    // düzeltme kipi dışında; ikisi de yoksa "" → ileti birebir.
    initialMessage += (this.isFixMode ? "" : await agentFileListSection(this.state)) + (await supersededVerifyContext(this.state));
    // Prompt 291 (deneme 314): kaldırılan ya da değişen ölçütün önceki doğrulama testleri her kipte açıkça (yoksa "").
    // Kod haritası (2026-11-27): ajan iş sonunda kod haritası bildirimini yapar (her kipte; kayıt kapı değerlendirmesinden sonra, geçse de geçmese de). Düzeltme
    // kipi DIŞINDA kod yazmadan ÖNCE haritaya bakılır: isabet yoksa ek "" → bugünkü akış birebir.
    systemPrompt += CODE_MAP_REPORT_INSTRUCTION;
    // Prompt 246: dilim yolunda kod haritasından yerleştirme yapılmaz (dilim oturumları ona bakmaz; yerleşen dosya boşa kalırdı).
    if (!this.isFixMode && !slicing) {
      const specText = await readFile(currentSpecPath(this.state), "utf-8").catch(() => "");
      const prep = await prepareFromCodeMap(
        this.state,
        this.config,
        8,
        `${this.state.intent_summary ?? ""}\n\n${specText.slice(0, 3000)}`,
      );
      initialMessage += prep.promptAddition;
      this.mapScenarioId = prep.scenarioId;
      this.mapPlaced = prep.placed;
    }
    // Prompt 98: istenen dil şart olarak (düzeltme kipinde eklenmez).
    const languageLine = languageRequirementLine(this.state.requested_language, this.isFixMode);
    initialMessage += languageLine;
    // Prompt 85: bildirim dosyası yoksa (taze tespit `unknown`) ajan İLK iş olarak onu yazar; düzeltme kipinde eklenmez.
    // Prompt 100: istenen dil biliniyorsa genel bölümün yerine o dilin varsayılan profilinin sözleşmesi.
    // Prompt 112: entegrasyon testi satırı düzeltme kipi dışındaki her geçişte; profil haritanın yerleştirdiği dosyalardan
    // SONRA tespit edilen stack'ten, bilinmiyorsa istenen dilin varsayılan stack'inden.
    const freshStack = String(detectStack(this.state.project_root));
    const projectSections = phase8ProjectSections({
      freshStack,
      isFixMode: this.isFixMode,
      languageContract: await this.languageContractSection(),
      integrationLine: this.isFixMode ? "" : await this.integrationTestsLineFor(freshStack),
    });
    initialMessage += projectSections;
    // Prompt 233 C: uzak ajan yalnız testleri yazar; yerel yazarın yazacağı üretim dosyaları ilk iletide (ikinci geçiş almaz).
    const remoteInitialMessage = initialMessage;
    if (local) initialMessage += localWriterAgentSection(local.plan);

    // YZLLM 2026-06-10: "silme kararı → önce yedek." TDD codegen ajanı dosya silebilir/üstüne yazabilir. Fix modu
    // zaten debug-fix yolunda snapshot'landı; normal TDD'de burada snapshot al → silinen geri alınabilir.
    // 2026-11-27 (koşu 22): bu faz başı yedeği geri alma NOKTASI KURMAZ (snapshotAttemptStart) — kodsuz anın yedeği
    // sonraki bir düzeltmenin geri alma hedefi/karşılaştırma tabanı olup bütün kaynağı silmiyordu. Yalnız elle dönüş için.
    if (!this.isFixMode) this.phaseStartSnap = await snapshotAttemptStart(this.state.project_root, Date.now());
    // Escalation (YZLLM 2026-06-11): model+efor PER-DOMAIN merdivenden — bu domain'in (tdd-codegen) öğrenilmiş
    // basamağından başlar, sorun çıktıkça failPhase tırmandırır (monotonik). Config kral: tier→model config'ten.
    // Prompt 211: kodu yazan ve düzelten iş (düzeltme kipi dahil) dengeli sınıfla koşar; efor Ayarlar'dan.
    const me = escalatedModelEffort(this.state, this.config, this.isFixMode ? "tdd-fix" : "tdd-codegen");
    const codegenModelLine = modelChoiceLineIfChanged("phase-8", `🧠 Codegen: **${me.modelLabel}** · efor ${me.effort}`);
    if (codegenModelLine) emitChatMessage("system", codegenModelLine);
    // Prompt 160: kodu yazan model kayda (Faz 9 denetçisi bundan farklı seçilir; düzeltme kipi dahil).
    await appendAudit(this.state.project_root, {
      ts: Date.now(),
      phase: 8,
      event: PHASE8_WRITER_EVENT,
      caller: "mycl-orchestrator",
      detail: `model=${me.modelId}`,
    });
    const backendOpts: Parameters<typeof createCodegenBackend>[0] = {
      tag: "phase-8",
      phaseId: 8,
      state: this.state,
      config: this.config,
      systemPrompt,
      modelId: me.modelId,
      effortOverride: me.effort,
      apiKey: this.config.api_keys.main,
      initialUserMessage: initialMessage,
      tools: TOOLS_CODEGEN as unknown as ToolDef[],
      allowed_tool_names: this.spec.allowed_tools,
      toolContext: toolCtx,
      betas: this.config.claude_code_flags.betas,
      // ZAMAN-KAYBI PLANI (YZLLM 2026-07-07): SDK backend (API modu) tur-bütçesi. CLI backend bunları YOK SAYAR
      // (kendi wall-clock'unu kullanır). softTurnBudget'ta nudge → ajan mevcut işi sonuçlandırsın (context korunur);
      // maxTurns'te LOUD force-conclude → anchor hakem. Eşikler runaway'i keser, normal codegen turlarına dokunmaz.
      softTurnBudget: 50,
      maxTurns: 100,
      budgetNudge:
        "⚠ TURN BUDGET: You've used most of your step budget. Do NOT open new directions, experiments, or refactors — CONCLUDE the current implementation: finish the remaining acceptance criteria, run the tests to GREEN (emit MYCL_TEST_RESULT: green), then stop.",
      observer: (ctx) => this.observeTool(ctx),
      // CLI: ajanın MYCL_TEST_RESULT marker'ı → tdd-green/red audit (per-AC).
      onTestResult: this.cliMode
        ? (green, detail) => {
            // Sırayı koru: yazımı izle, anchor'dan önce settle edilecek.
            this.testResultWrites.push(this.recordTestResult(green, detail));
          }
        : undefined,
      // CLI (prompt 56): ajanın test komutunun çıktısında düzeltme öncesi temelde olmayan kırık görülürse tdd-red. Gözlemden
      // yeşil YAZILMAZ (yeşil sayısı ve ölçüt kapsaması işaretten ve MyCL'in kendi koşusundan gelir).
      onToolResult: this.cliMode
        ? (r) => {
            if (r.name !== "Bash") return;
            const seen = observedTestRed(String(r.input.command ?? ""), r.text, this.baselineRedBeforePass() ?? new Set());
            if (seen.red) this.testResultWrites.push(this.recordObservedRed(seen.detail));
          }
        : undefined,
      // Kod haritası iş sonu bildirimi için ajanın metni biriktirilir (son 400 KB).
      onAssistantText: (t) => {
        this.agentText = (this.agentText + t).slice(-400_000);
      },
    };
    this.base = createCodegenBackend(backendOpts);

    // v15.9 Fix modu: kod değişikliği ÖNCESİ git checkpoint (regresyon/başarısız
    // fix'te otomatik geri alma hedefi). SADECE temiz working-tree'de etkin;
    // kirliyse görünür uyarı + rollback devre dışı (kullanıcı WIP'i riske girmez).
    if (this.isFixMode) {
      if (this.state.fix_checkpoint_ref) {
        // v15.10: D2 routing'de (ilk kod değişiminden ÖNCE) git checkpoint alındı — onu kullan.
        // ui fix'lerde ilk değişim Faz 5'te olduğu için checkpoint orada erken
        // alınmış olmalı; burada yeniden almak fix sonrası state'i yakalardı.
        // Yönlendirme bu checkpoint'i dizinin noktası olarak kurduysa onu al (alınma saati iletiye geçsin).
        const armed = peekRollback();
        this.fixSnapshot =
          armed?.method === "git" && armed.ref === this.state.fix_checkpoint_ref
            ? armed
            : { method: "git", ref: this.state.fix_checkpoint_ref };
        this.checkpointRef = this.state.fix_checkpoint_ref;
      } else {
        // YZLLM 2026-06-12: git-only checkpoint YERİNE snapshot — git temizse checkpoint, git YOKSA
        // ~/.mycl/backups kaynak-kopyası → non-git projede de OTOMATİK geri alma ("elle yap" YOK).
        // index.ts fix-routing (3895) bu turda zaten bir snapshot armed etmiş olabilir (non-git) → GÖZ AT +
        // yeniden kullan (çift yedek + çift mesaj olmasın); yoksa (doğrudan Faz 8 fix) yeni al.
        // 2026-11-27: faz başı yedekleri nokta kurmadığı için kurulu nokta her zaman düzeltme dizisinin yedeğidir.
        const snap = await snapshotForFixAttempt(this.state.project_root, Date.now());
        this.fixSnapshot = snap;
        // checkpointRef yalnız git'te set (getChangedFiles + scoped-scope köprüsü git-ref ister); copy'de null.
        this.checkpointRef = snap.method === "git" ? (snap.ref ?? null) : null;
      }
      // YZLLM 2026-06-12: REGRESYON baseline. Fix ÖNCESİ tam-suite'i koş → hangi testler ZATEN kırık kaydet.
      // (adminpanel kökü: 18 alakasız fail + 2 boş suite → doğru fix yanlışlıkla fail+rollback+eskalasyon oluyordu.)
      // Profil test komutu yoksa / runner ayrıştırılamazsa baseline=null → anchor mutlak davranışa düşer (güvenli).
      const baseCmd = await resolveMechanicalCmd({ type: "profile_key", key: "test" }, this.state);
      if (baseCmd) {
        emitChatMessage("system", "📋 Düzeltme öncesi test temeli alınıyor (gerçek regresyonu, zaten önceden başarısız olan testlerden ayırmak için)…");
        const baseRes = await this.runCmdResult(baseCmd);
        if (!isMissingCommand(baseRes)) {
          // Kırmızı ama 0 fail ayrıştırıldı → parser bu runner'ı anlamadı → baseline GÜVENİLMEZ (mutlak'a düş).
          // Kural tek kaynakta (`baselineFromRun`; regresyon guard da kullanıyor — 2026-11-28).
          // Prompt 267 (deneme 280): temel istek çapasından geçer — gerileme korumasıyla aynı kural ve okuma yolu (`anchorFor`,
          // `withRequestAnchor`); bu istekte daha önce kırılan test "önceden var olan" sayılmaz.
          const raw = baselineFromRun(baseRes.code, `${baseRes.stdout}\n${baseRes.stderr}`);
          const base =
            raw && !raw.green
              ? withRequestAnchor(raw, await anchorFor(this.state, baseCmd, () => emitChatMessage("system", ANCHOR_UNREADABLE_LINE)))
              : raw;
          if (base) {
            this.baseline = base;
            this.baselineCmd = baseCmd; // prompt 189 A2: kanıtla kapanış aynı komutun kümesiyle karşılaştırır
            emitChatMessage("system", fixBaselineLine(base));
          }
        }
      }
    }

    // Prompt 189 A2: dağıtıcı aday verdiyse (bütün bulguları düşman testi kaynaklı kod geçişi) kanıt, temel alındıktan sonra ve
    // ajandan önce tartılır; dört koşul tutarsa ajan koşmaz. Tutmazsa geçiş bugünkü gibi sürer.
    if (this.isFixMode && this.evidenceClosure && !this.userAborted && (await this.closeByEvidenceIfProven())) return "complete";
    // Prompt 56: düzeltme kipinde "önce kırmızı" kanıtı yalnız BU geçişten (ana Faz 8 geçişinin olağan TDD kırmızıları
    // aynı yinelemedeki her düzeltmeyi kendiliğinden geçirmesin). Temel ve yedek alındıktan sonra, ajan başlamadan önce.
    this.fixPassStartTs = Date.now(); if (!(await this.runPlannedDeletions(toolCtx))) return "fail"; // prompt 279: yedekten ve temelden sonra, ajandan önce
    if (slicing) {
      // Prompt 246: dilim döngüsü (model ve efor aynı ayardan; bekleyen göçler ve proje bölümü ilk dilime, davranış onayı ve dil
      // şartı her dilime). Bittiğinde akış aşağıda bugünkü gibi sürer: kapılar dilimlerin toplam sonucunu ölçer.
      const ok = await this.runSlices(slicing, backendOpts, {
        first: this.pendingMigrationNote + projectSections,
        every: (this.state.pending_edd_context_note ?? "") + (this.state.pending_behavior_consent_note ?? "") + languageLine,
      });
      if (!ok) return "fail";
    } else {
      const outcome = await this.base.run();
      if (!(await this.settleCodegen(outcome))) return "fail";
    }

    // Prompt 233 C: uzak ajan testleri yazdı; üretim dosyalarını yerel model yazar. Yazılamayan dosya ya da iki yeniden yazımdan
    // sonra hâlâ düşen test varsa iş görünür iletiyle uzak yazara geçer (ikinci geçiş, koşullu talimatsız şablon) ve bugünkü akış
    // sürer. Yazar olayı gerçekte en son yazan modeli taşır.
    if (local) {
      const freshForLocal = redetectStackIfUnknown(this.state, "phase-8 local writer");
      if (freshForLocal) {
        this.state.stack = freshForLocal;
        this.statePatch = { ...this.statePatch, stack: freshForLocal };
      }
      // Prompt 234: ısı bekçisi çalışmıyorsa görünür uyarı ve komut (iş durmaz); yalnız yerel yazımda.
      await heatGuardNotice((line) => emitChatMessage("system", line));
      const res = await this.runLocalWriting(local);
      if (res.aborted || this.userAborted) {
        this.lastFailReason = "aborted during local writing";
        await appendAudit(this.state.project_root, { ts: Date.now(), phase: 8, event: "phase-8-aborted", caller: "user" });
        return "fail";
      }
      if (res.remote.length > 0 || res.red !== null) {
        emitChatMessage(
          "system",
          `↪️ Faz 8: iş uzak yazara geçiyor (${[
            res.remote.length > 0 ? `${res.remote.length} dosya yerel modelle yazılamadı` : "",
            res.red !== null ? "testler hâlâ düşüyor" : "",
          ]
            .filter(Boolean)
            .join(", ")}).`,
        );
        this.base = createCodegenBackend({
          ...backendOpts,
          // Uzak yazarın ikinci geçişi koşullu talimatsız şablonu alır (talimat metni şablonda yalnız yer tutucuda geçer).
          systemPrompt: systemPrompt.replace(LOCAL_WRITER_RULE, ""),
          initialUserMessage: remoteInitialMessage + remoteTakeoverSection(res),
        });
        await appendAudit(this.state.project_root, {
          ts: Date.now(),
          phase: 8,
          event: PHASE8_WRITER_EVENT,
          caller: "mycl-orchestrator",
          detail: `model=${me.modelId}`,
        });
        if (!(await this.settleCodegen(await this.base.run()))) return "fail";
      } else if (res.written.length > 0) {
        await appendAudit(this.state.project_root, {
          ts: Date.now(),
          phase: 8,
          event: PHASE8_WRITER_EVENT,
          caller: "mycl-orchestrator",
          detail: `model=${local.writer.ollama_model}`,
        });
      }
    }

    // Prompt 63: ajanın kullanmadığını bildirdiği, bu geçişte haritadan yerleşen dosyalar MyCL'in tam takım koşusundan ve
    // kapıdan ÖNCE kaldırılır (yerleştirme yalnız düzeltme kipi dışında yapılır).
    if (!this.isFixMode) {
      const { removed } = await removeUnusedPlaced(this.state, 8, this.agentText, this.mapPlaced);
      // Prompt 98: yerleşen dosyaların hepsi kaldırıldıysa senaryo kullanılmadı — kapı geçse de sayaç artmaz.
      this.mapScenarioId = scenarioIdAfterRemoval(this.mapScenarioId, this.mapPlaced, removed);
    }

    // v15.9 BÜTÜNLÜK ÇAPASI (HER İKİ MOD): ajanın testine körü körüne güvenme —
    // MyCL profilden gelen DETERMİNİSTİK TAM-SUITE'i KENDİ koşar (gerçek exit code).
    // Otoriter SON tdd event'i bu olur → yanlış-green gate'i geçemez + regresyon
    // (yeni iş eskiyi kırdı) yakalanır. Hem Fix hem Development iterasyonunda geçerli.
    // Prompt 85 (koşu 69): ajan bu fazda bildirim dosyasını yazdıysa stack ŞİMDİ tespit edilir — çapa (profil test komutu)
    // ve fazın sonundaki harita kaydı onu görür. Durum nesnesi orkestratörle paylaşılır; statePatch de taşır (kalıcılık).
    {
      const freshStack = redetectStackIfUnknown(this.state, "phase-8 anchor");
      if (freshStack) {
        this.state.stack = freshStack;
        this.statePatch = { ...this.statePatch, stack: freshStack };
      }
    }
    await this.runIntegrityAnchor();

    // Gate evaluation (v15.2.4 "ASLA TEKNİK BORÇ BIRAKMA" enforcement):
    //   1. Yeşil ölçüsü: düzeltme kipi dışında ölçüt adı taşıyan akışta her ölçüt bir yeşil sonuçta adıyla geçmeli
    //      (ölçüt kapsaması); öteki durumlarda yeşil sonuç OLAYI sayısı ≥ minGreens (test sayısı değil — 2026-11-27)
    //   2. Son event tdd-green
    //   3. Tech debt sıfır — her tdd-tech-debt-detected sonrası aynı path
    //      için tdd-tech-debt-clean event'i gelmiş olmalı (temizlendi)
    //   4. Final full-suite run — son N event içinde test komutu
    //
    // v15.7 (2026-05-25): readAuditLogTail(1500) — Phase 8 event'leri ardışık
    // birikiyor (per-AC test-write/green/red + tech-debt scan). 1500 tail
    // tipik 30-50 AC için yeterli marj (her AC ~10-20 audit event).
    let mg = await this.measureTddGate(iterCount);
    // YZLLM 2026-06-16: SUITE-EXECUTION-FAILURE (E2BIG/ortam) ≠ GERÇEK test-failure. runIntegrityAnchor E2BIG/
    // spawn-faultunda `tdd-unverified` yazıp döner (testler KOŞMADI) → greens=0 / finalSuiteRun=false olur, ama bu
    // KOD hatası DEĞİL. Eskiden gate bunu "0/3 KIRMIZI" (gerçek fail) sanıp escalation/derin-çözüm tetikliyordu
    // (CANLI kanıt: 3 tur boşa + fix doğruyken rollback). Çözüm: final anchor tdd-unverified yazdı + final suite
    // yeşil değil → ortam-fail: lastFailReason'ı E2BIG-marker'la set et → failPhase isEnvironmentError YAKALAR
    // (dur, kod-fix/escalation YOK) + rollback ATLA (fix doğru olabilir, ortam suite'i koşturamadı).
    if (mg.suiteExecutionFailed) {
      const msg =
        "Faz 8 final doğrulama ÇALIŞTIRILAMADI — test koşucusu süreç başlatamadı (E2BIG / argument list too long / " +
        "ortam faultu); testler KOŞMADI → kod DOĞRULANAMADI. KOD/TEST hatası DEĞİL; ortam temizlenmeli. Kod düzeltmesi/tırmandırma YAPILMAZ.";
      emitChatMessage("system", `⛔ ${msg}`);
      this.lastFailReason = msg; // "E2BIG" / "argument list too long" içerir → failPhase isEnvironmentError → dur
      this.lastFailEscalatable = false; // model gücü ortam faultunu çözmez
      return "fail"; // rollback YOK (rollbackFixIfNeeded çağrılmaz): fix doğru olabilir, suite ortam yüzünden koşmadı.
    }
    // Prompt 208: kapıyı TEK BAŞINA kanıtsız kabul ölçütü düşürüyorsa düşüş ilan edilmeden önce var olan kapı içi düzeltme yolu
    // bir kez denenir (`tryAcCoverageTurn`); tutar ve kapı baştan ölçülüp geçerse yeni ölçü kullanılır, yoksa ilk ölçü aynen.
    const turned = await this.tryAcCoverageTurn(mg);
    if (turned) mg = turned;
    const { gate, greens, reds, minGreens, techDebtCount, finalSuiteRun, repro, acCov } = mg;
    const reproOk = repro.reproOk;
    const { tddOk, acCoverageOk } = gate;
    // 2026-11-29 (prompt 50): testler yeşil olsa da uygulama bütün hâlinde yanıt vermiyorsa Faz 8 tamamlanmaz.
    const appCheck = gate.pass ? await this.checkAppWhole() : null;
    if (appCheck && !appCheck.ok) {
      // Döngü kırıcı imzası `lastFailReason`ın başından üretilir → sabit önek, ayrıntı arkada.
      this.lastFailReason = `app check fail: ${appCheck.reason}`;
      this.lastFailEscalatable = true; // kod/ayar hatası (çalıştırma komutu, API hedefi) — model gücü düzeltebilir
      // Testler yeşil ama uygulama çalışmıyor → oto-cevap oto-kabulü SAHTE yeşil olurdu (lastFailSuiteGreen false).
      this.lastFailSuiteGreen = false;
      await recordCodeMapAfterGate({ state: this.state, phase: 8, gatePassed: false, gatesPassed: [], agentText: this.agentText });
      await this.rollbackFixIfNeeded();
      return "fail";
    }
    // Prompt 174 B: düzeltme kipinde (Faz 9 risk düzeltmesi, hata düzeltmesi) bu istekten önce var olan testin beklentisi
    // değiştirildiyse ya da test silindiyse kapı geçmez: düzeltme yedeği ile geçiş sonu karşılaştırılır, ihlal görünür yazılır,
    // geri alma yolu çalışır (eski test ihlali "tut" kararını engeller). Onaylı eski testler sayılmaz.
    if (gate.pass && this.isFixMode && (!this.fixSnapshot || this.fixSnapshot.method === "none")) {
      // Düzeltme yedeği yok → bu geçişin eski test karşılaştırması yapılamadı; görünür (kural 4). Akış sonu emniyeti yine ölçer.
      await reportIntegrityGaps(this.state.project_root, 8, { violations: [], unverified: [], oldTestsUnknown: "düzeltme yedeği yok" });
    }
    if (gate.pass && this.isFixMode && this.fixSnapshot && this.fixSnapshot.method !== "none") {
      const oldViolations = await this.fixOldTestViolations();
      if (oldViolations.length > 0) {
        const reasons = oldViolations.map((v) => v.reason);
        this.lastFailReason = `${oldViolations.some((v) => v.kind === "request-ac-test") ? "request acceptance-criterion test changed" : "old test changed"}: ${reasons.join("; ")}`.slice(0, 600);
        this.lastFailEscalatable = true; // üretim kodu eski beklentiye göre düzeltilebilir
        this.lastFailSuiteGreen = false; // eski beklenti değiştirilerek alınan yeşil sayılmaz
        this.oldTestViolationsForRevert = [...new Set(oldViolations.map((v) => v.file))];
        await appendAudit(this.state.project_root, {
          ts: Date.now(),
          phase: 8,
          event: oldViolations.some((v) => v.kind === "request-ac-test") ? "phase-8-ac-test-refused" : "phase-8-old-test-refused",
          caller: "mycl-orchestrator",
          detail: reasons.join(" | ").slice(0, 300),
        });
        emitChatMessage(
          "system",
          `⛔ Faz 8 düzeltmesi geçmedi: ${oldViolations.some((v) => v.kind === "request-ac-test") ? "bu isteğin onaylı şartnamesine karşı test değiştirdi" : "bu istekten önce var olan testi değiştirdi"} (${reasons.join("; ").slice(0, 300)}). ` +
            `${oldViolations.some((v) => v.kind === "request-ac-test") ? "Onaylı şartname testten üstündür" : "Eski testin beklentisi doğru kabul edilir"}; düzeltme geri alınıyor.`,
        );
        await recordCodeMapAfterGate({ state: this.state, phase: 8, gatePassed: false, gatesPassed: [], agentText: this.agentText });
        await this.rollbackFixIfNeeded();
        return "fail";
      }
    }
    // Prompt 175 + 176 B: kural susturma işareti eklenerek ya da ölçü ayarı gevşetilerek kapı geçilemez (ana geçiş ve düzeltme
    // kipi). Ölçü bütün istektir (istek tabanına göre net artış); ihlal varsa kapı düşer, liste düşüş nedenine girer — sonraki
    // deneme ve var olan düzeltme yolu işareti ya da gevşetmeyi kaldırıp nedeni düzeltir. Hesaplanamazsa görünür not (akış sonu
    // emniyeti de ölçer). Ölçü ayarı gevşetmesinin onay yolu yoktur.
    if (gate.pass) {
      const supp = await measureRequestIntegrity(this.state);
      await reportIntegrityMeasureGaps(this.state.project_root, 8, supp, "phase-8-suppression-unverified", this.state.iteration_started_at ?? "");
      if (supp.status === "fail") {
        const lines = integrityLines(supp.violations);
        // Prompt 238: susturmada neden düzeltmenin hedefini (bildirilen dosya ve satır) taşır.
        this.lastFailReason = integrityFailReason(supp.violations);
        this.lastFailEscalatable = true; // kuralın ya da ölçünün düştüğü neden kodda düzeltilebilir
        this.lastFailSuiteGreen = false; // işaretle ya da gevşetilmiş ölçüyle alınan yeşil sayılmaz
        for (const [kind, event] of [
          ["rule-suppression", "phase-8-suppression-refused"],
          ["check-config-weakening", "phase-8-check-config-refused"],
        ] as const) {
          const vs = supp.violations.filter((v) => v.kind === kind);
          if (vs.length === 0) continue;
          await appendAudit(this.state.project_root, {
            ts: Date.now(),
            phase: 8,
            event,
            caller: "mycl-orchestrator",
            detail: integrityLines(vs).join(" | ").slice(0, 300),
          });
        }
        emitChatMessage(
          "system",
          `⛔ Faz 8 geçmedi: bu istekte ${integrityHeadline(supp.violations)} — kural susturularak ya da ölçü gevşetilerek kapı geçilemez, nedeni düzeltilmeli:\n` +
            lines.slice(0, 20).map((l) => `• ${l}`).join("\n"),
        );
        await recordCodeMapAfterGate({ state: this.state, phase: 8, gatePassed: false, gatesPassed: [], agentText: this.agentText });
        await this.rollbackFixIfNeeded();
        return "fail";
      }
    }
    if (gate.pass) {
      if (repro.reproSource === "baseline-fixed") {
        emitChatMessage(
          "system",
          `✅ Faz 8 "önce kırmızı" kanıtı: düzeltmeden önce kırık ${repro.baselineFixedCount} test, var olan test dosyalarına dokunulmadan MyCL'in kendi koşusunda yeşile döndü.`,
        );
      }
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 8,
        // detail ZORUNLU: verify-up kanıtı audit detail'inden okur; boş → "tamamlama
        // açıklaması yok" yanlış-negatifi → faz tekrar-tekrar koşar (döngü).
        event: "phase-8-complete",
        caller: "mycl-orchestrator",
        detail: `green=${greens}/${minGreens} debt=${techDebtCount} tdd=${tddOk} suite=${finalSuiteRun} repro=${reproOk} repro_source=${repro.reproSource} ac=${acCoverageOk} ${gate.measureText}`,
      });
      // Kod haritası: Faz 8'in kapısı geçti → kayıt (kapı geçti) + haritadan kullanılan senaryonun kullanım sayısı.
      await recordCodeMapAfterGate({
        state: this.state,
        phase: 8,
        gatePassed: true,
        gatesPassed: [`phase-8-complete: tdd=${tddOk} suite=${finalSuiteRun} debt=${techDebtCount} repro=${reproOk} ac=${acCoverageOk} ${gate.measureText}`],
        agentText: this.agentText,
      });
      await countCodeMapUse(this.state, 8, this.mapScenarioId, true);
      // Puan: ölçü × 100 − teknik borç cezası (decideTddGate; ölçü kapsamaysa kapsanan/toplam ölçüt).
      const score = gate.score;
      // v15.9: önceki patch'i koru (pending_backend_fix:undefined kaybolmasın) +
      // fix checkpoint ref'ini köprüle (advanceToNextPhase scoped kapsamı bu
      // commit'ten itibaren hesaplar = tam fix diff'i). Checkpoint yoksa undefined.
      this.statePatch = {
        ...this.statePatch,
        tdd_compliance_score: score,
        fix_checkpoint_ref: this.checkpointRef ?? undefined,
      };
      // ③ Structured handoff (Missions): faz devir kaydı (ayrı .mycl/handoffs.jsonl; non-blocking).
      try {
        await appendHandoff(this.state.project_root, {
          ts: Date.now(),
          phase: 8,
          iteration: this.state.iteration_count ?? 1,
          status: "complete",
          summary: `green=${greens} red=${reds} tech_debt=${techDebtCount} score=${score} ${gate.measureText}`,
        });
      } catch (e) {
        log.warn("phase-8", "handoff write failed (non-blocking)", e);
      }
      disarmRollback(); // faz başarıyla bitti → iyi işi kilitle (geri-alınmasın)
      clearRegressionSig(this.state.project_root, this.state.iteration_count ?? 1); // başarı → bayat imza kalmasın
      return "complete";
    }
    // Fail nedenini kullanıcıya görünür yap. YZLLM 2026-06-12: mesajlar DÜRÜST — eski hali yanıltıcıydı
    // ("3/3 green" gösterip "yetersiz" diyordu; "çalıştırılmadı" derken aslında KOŞUP kırmızıya dönmüştü).
    // Nedenler decideTddGate'te (sıra ve metinler eskisiyle aynı; yalnız sayım iletisi NEYİN sayıldığını söylüyor —
    // eskiden "AC coverage yetersiz: 2/3 green" idi, oysa ölçüt kapsaması tamdı).
    const reasons = gate.reasons;
    // "Kırmızı önce" yüzünden düşüldüyse kararın girdileri sohbette kısaca (lastFailReason'a GİRMEZ: döngü kırıcıların
    // imzası `lastFailReason`ın başından üretilir, metin değişirse kayar).
    const reproNote = reproOk
      ? ""
      : ` (kırmızı önce: kanıt yok — gözlenen kırmızı→yeşil yok, düzeltmeyle yeşile dönen temel testi ${repro.baselineFixedCount}; değişen dosya listesi=${repro.listState}` +
        (repro.changed ? `, ${repro.changed.length} dosya, çalışan üretim dosyası ${repro.changed.filter((f) => isRuntimeProdFile(f)).length}` : "") +
        (repro.staticProof !== "denenmedi" ? `, statik kanıt: ${repro.staticProof}` : "") +
        ")";
    emitChatMessage(
      "system",
      `❌ Faz 8 gate fail: ${reasons.join("; ")}${reproNote}. sıfır teknik borç ilkesi: "ASLA TEKNİK BORÇ BIRAKMA".`,
    );
    this.lastFailReason = `gate fail: ${reasons.join("; ")}`;
    // Kod haritası: kapı geçmese de kayıt alınır, kapı durumu kayıtta "geçmedi" (Ümit 2026-11-27). Kullanım sayılmaz.
    await recordCodeMapAfterGate({ state: this.state, phase: 8, gatePassed: false, gatesPassed: [], agentText: this.agentText });
    // Eskalasyon kararı: model+efor tırmanması YALNIZ model-gücüyle düzelebilecek kod-fail'inde anlamlı
    // (kırmızı suite / tech debt / repro yok / yetersiz yeşil). SAF AC-etiketleme/kapsama fail'i (kod doğru,
    // acCoverageOk false ve geri kalan TEMİZ) model gücüyle çözülmez → escalatable=false → failPhase tırmanmaz.
    // (codeQualityFail: decideTddGate; "yetersiz yeşil" yalnız ölçü sayımken.)
    // YZLLM 2026-06-12 (#2): kod-fail olsa bile AYNI regresyon tekrar ettiyse model gücü çözmüyor →
    // escalatable=false → failPhase tırmanmaz (7-basamak boş yakma yerine durup yaklaşımı sorgulatır).
    this.lastFailEscalatable = gate.codeQualityFail && !this.regressionRepeated;
    // YZLLM 2026-07-15 (döngü-kırıcı, MAHKEME CRITICAL fix): oto-kabul GÜVENLİ mi? = testler GERÇEKTEN yeşil
    // (final suite koştu + son olay yeşil + yeşil ölçüsü tuttu) VE repro-first TATMİN (reproOk). reproOk ŞART:
    // repro-testsiz gerçek backend fix'i (worker kırmızı→yeşil yazmadan doğrudan geçen test yazdı) oto-kabul
    // edilirse tam da gate'in önlediği sahte-yeşil olur → o durumda lastFailSuiteGreen=false → oto-cevap PARK eder.
    // true kalınca fail YALNIZ debt/AC-etiketleme gate'idir (kabul-edilebilir, accepted-findings/PARTIAL ile görünür).
    this.lastFailSuiteGreen = gate.suiteGreen;
    await this.rollbackFixIfNeeded();
    // ③ Structured handoff (Missions): başarısız devir — durum + neden + keşfedilen (takip zemini).
    try {
      await appendHandoff(this.state.project_root, {
        ts: Date.now(),
        phase: 8,
        iteration: this.state.iteration_count ?? 1,
        status: "fail",
        summary: reasons.join("; ").slice(0, 300),
        discovered:
          acCov.uncovered.length > 0
            ? [`testsiz kabul kriterleri: ${acCov.uncovered.join(",")}`]
            : undefined,
      });
    } catch (e) {
      log.warn("phase-8", "handoff write failed (non-blocking)", e);
    }
    return "fail";
  }

  /**
   * Faz 8 kapısının bütün ölçüleri (prompt 208'de ana geçişin gövdesinden çıkarıldı; ölçüler ve sıraları aynı). Kapı içi kabul
   * ölçütü turundan sonra BAŞTAN çağrılır — eski ölçü sonucu kullanılmaz (dosyalardan kanıt dahil). Takım koşturulamadıysa
   * (`tdd-unverified`, son koşu yeşil değil) "kırmızı önce" ve karar hesaplanmadan döner (çağıran ortam hatası yolunu izler).
   */
  private async measureTddGate(iterCount: number): Promise<{ suiteExecutionFailed: true } | TddGateMeasure> {
    const audit = await readAuditLogTail(this.state.project_root, 1500);
    // v15.7 (2026-05-25): Iteration-scoped gate. Sadece BU iterasyonun
    // event'lerini say — eski iterasyonlardan kalan tdd-green'ler bu run'a
    // sayılmaz. Kullanıcı: "sadece o iterasyondaki iş için yapılacak test".
    // iteration-N-start event'i sınır olarak kullanılır; iter=1'de event yok
    // → tüm audit (eski davranış).
    // KÖK FİX (kod-analiz 2026-06-07): önce state.iteration_started_at (güvenilir, resume de bunu
    // birincil kullanıyor); sadece o yoksa audit-tail marker'ına düş. Eskiden uzun iterasyonda
    // (30-50 AC) marker 1500-tail penceresinden taşarsa iterStartTs=0 olup ESKİ iterasyonun
    // tdd-green'leri sayılıyor → gate YANLIŞ "geçti" veriyordu (false-pass).
    const iterStart =
      iterCount > 1
        ? audit.find((e) => e.event === `iteration-${iterCount}-start`)
        : undefined;
    const iterStartTs =
      iterCount > 1
        ? (this.state.iteration_started_at ?? iterStart?.ts ?? 0)
        : 0;
    // v15.7 (2026-05-25): BUG FIX — observer phase=8 yazıyor (observeTool L371)
    // ama eski filter phase===9 arıyordu (v15.3 numbering renumber kalıntısı).
    // 75 tdd-green event yazılmasına rağmen gate "0 green" görüyordu.
    const p9All = audit.filter((e) => e.phase === 8);
    const p9 = p9All.filter((e) => e.ts >= iterStartTs);
    const greens = p9.filter((e) => e.event === "tdd-green").length;
    const reds = p9.filter((e) => e.event === "tdd-red").length;
    // ADLİ DENETİM DÜZELTMESİ (2026-09-10): burası "Faz 8'in SON OLAYI" idi. Gerçek niyet ise
    // "SON TEST SONUCU". Fark, güven katmanını sakat bırakıyordu: mutasyon probu ya da düşman testi
    // anchor'dan sonra bir TANI olayı yazsaydı `lastEvent` o olay olur ve kapı yanlışlıkla düşerdi —
    // bu yüzden ikisi de BİLEREK hiç iz bırakmıyordu (layer-cost-report:54-58 bu sınırı belgeliyor).
    // Sonuç: "temiz koştu" ile "hiç koşmadı" ayırt edilemiyordu ve mekanizmanın 3 ay ölü kalması
    // hiçbir yerden görünmedi. Kırılganlık probda değil TÜKETİCİDEYDİ; niyet burada kesinleşiyor.
    //
    // `tdd-unverified` BİLEREK sonuç ailesinde: test paketi KOŞAMADIĞINDA anchor onu yazar ve o an
    // "son sonuç" odur — aksi halde ajanın daha ÖNCE beyan ettiği yeşil son sonuç sayılır ve
    // ölçülemeyen bir koşu yeşil geçerdi (iddia, ölçümün yerine geçemez).
    const RESULT_EVENTS = new Set(["tdd-green", "tdd-red", "tdd-unverified"]);
    const results = p9.filter((e) => RESULT_EVENTS.has(e.event));
    const lastEvent = results.length > 0 ? results[results.length - 1].event : null;

    // Teknik borç (2026-11-28, koşu 31): karar KAPI ANINDA, dosyaların o anki içeriği taranarak verilir. Eskiden
    // her Write/Edit anında taranıp kapı denetim kaydındaki "dosyanın son tarama olayına" bakıyordu; CLI kipinde
    // gözlemci araç henüz koşmadan çağrıldığı için `Edit`te düzenlemeden ÖNCEKİ içerik taranıyor, borcu temizleyen
    // düzenleme "borç var" kaydı üretiyordu (13 sahte düşüş); `Bash`/geri almayla değişen dosya hiç taranmıyor,
    // kalıcı kabul de kapıya yansımıyordu. Kapsam AYNI: bu yinelemede Faz 8'de yazılan/düzenlenen üretim dosyaları.
    // `tdd-tech-debt-*` kayıtlarının ve kalıcı kabul deposunun TEK kaynağı bu taramadır.
    const touched: string[] = [];
    for (const e of p9) {
      if (!e.detail) continue;
      if (e.event === "tdd-prod-write" || (e.event === "code-edit" && !isTestPath(e.detail) && isProdPath(e.detail))) {
        touched.push(e.detail);
      }
    }
    // Prompt 221 (deneme 227-228): kapsam olay listesi ∪ bu istekte değişen üretim dosyaları (dosya durumu). Kabuk komutuyla yazılan
    // dosya yazma olayı bırakmaz; iki denemede olay yoktu, tarama boş listeyi taradı ve borç sıfır göründü.
    const fromFileState = await this.debtScopeFromFileState(touched);
    const debtScan = await scanGateTechDebt(
      this.state.project_root,
      [...touched, ...fromFileState],
      await readAcceptedTechDebtKeys(this.state.project_root, "phase-8"),
    );
    await this.auditGateTechDebt(debtScan);
    const techDebtPaths = debtScan.debtPaths;
    const techDebtFindings = debtScan.findings;
    const techDebtCount = techDebtPaths.length;

    // AC sayısı — spec.md'den çıkar (v15.7: cache'li).
    const acCount = await this.getAcCount();
    // v15.7 (2026-05-25): Integration-first TDD — her AC için ayrı test
    // ZORUNLU değil. Kullanıcı talebi: "TDD sürecinde gereksiz testler yazmasın, bütünsel testler yapsın".
    // `min_greens = max(3, ceil(acCount/5))` yeşil sonuç OLAYI sayısıdır (CLI kipinde ajanın `MYCL_TEST_RESULT`
    // satırları + MyCL'in son koşusu), test sayısı DEĞİL. 2026-11-27 (koşu 18): düzeltme kipi dışında ölçüt adı
    // taşıyan akışta bu eşik kapıyı düşürmez — yeşil ölçüsü ölçüt kapsamasıdır (decideTddGate). AC sayısı
    // bilinmiyorsa 1'e fallback.
    const minGreens =
      acCount > 0 ? Math.max(3, Math.ceil(acCount / 5)) : 1;

    // Keystone ① + enforcement — AC→test izlenebilirliği (Cichra+Missions: çalıştırılabilir doğrulama-
    // sözleşmesi; Michal "ölçemiyorsan zorlayamazsın"). Worker testleri AC-id ile etiketliyorsa
    // (acCov.tagged) VE kapsanmayan AC varsa → gate GEÇMEZ (aşağıda acCoverageOk). Worker hiç etiketlemiyorsa
    // (SDK modu / eski akış) → tagged=false → enforcement GRACEFUL kapalı (eski davranış, regresyon yok).
    let acCov: { tagged: boolean; covered: string[]; uncovered: string[] } = {
      tagged: false,
      covered: [],
      uncovered: [],
    };
    let acIds: string[] = [];
    // Prompt 177: kapsamanın kaynağı (test dosyaları ya da ajanın beyanı) ve bakılan test dosyaları.
    let acSource: "test-dosyası" | "beyan" = "beyan";
    let acSearched: string[] = [];
    // Prompt 176 A: kapı ölçütleri okumadan hemen önce onaylı spec ile dosya karşılaştırılır.
    await verifyApprovedSpec(this.state, 8);
    try {
      acIds = await this.getAcIds();
      const greenDetails = p9.filter((e) => e.event === "tdd-green").map((e) => e.detail ?? "");
      acCov = acCoverage(acIds, greenDetails);
      // Prompt 177: CLI kipinde (ajan testleri ölçüt adıyla adlandırır), düzeltme kipi dışında ve ölçüt listesi boş değilken
      // kapsamanın kanıtı test dosyalarıdır; ajanın satırındaki adlar kanıt değildir. SDK kipi ve düzeltme kipi bugünkü gibi.
      if (this.cliMode && !this.isFixMode && acIds.length > 0) {
        const ev: AcFileEvidence = await this.acFileEvidence(acIds).catch((e: unknown) => ({
          kind: "unmeasured" as const,
          reason: `ölçüm hatası: ${String(e).slice(0, 120)}`,
        }));
        const root = this.state.project_root;
        const iterTs = this.state.iteration_started_at;
        if (ev.kind === "ok") {
          if (ev.notExpected.length > 0)
            await noteAcEvidenceOnce(
              root,
              iterTs,
              AC_NOT_EXPECTED_EVENT,
              ev.notExpected.join(","),
              `ℹ️ Faz 8: ${ev.notExpected.join(", ")} bu istekte test beklemiyor — davranış onayında "dokunma" dendi; kapsamaya sayılmaz.`,
            );
          const claimed = acCoverage(ev.expected, greenDetails).covered;
          const unbacked = claimed.filter((id) => !ev.covered.includes(id));
          if (unbacked.length > 0)
            await appendAudit(root, {
              ts: Date.now(),
              phase: 8,
              event: AC_CLAIM_UNBACKED_EVENT,
              caller: "mycl-orchestrator",
              detail: unbacked.join(","),
            });
          acIds = ev.expected;
          acCov = { tagged: true, covered: ev.covered, uncovered: ev.uncovered };
          acSource = "test-dosyası";
          acSearched = ev.searched;
        } else {
          await noteAcEvidenceOnce(
            root,
            iterTs,
            AC_EVIDENCE_UNMEASURED_EVENT,
            ev.reason,
            `ℹ️ Faz 8: kabul ölçütü kapsaması test dosyalarından ölçülemedi (${ev.reason}) — ajanın test sonucu satırındaki ölçüt adları kullanılıyor.`,
          );
        }
      }
    } catch (e) {
      log.warn("phase-8", "AC coverage hesaplanamadı (non-blocking)", e);
    }
    // YZLLM 2026-06-12 ("merdivenleri çok hızlı tırmanıyor, sorun yoktu"): FIX modunda tüm-spec AC kapsama
    // ZORUNLU DEĞİL. Fix tek bir sorunu çözer (örn. 1 endpoint = AC1), koca 15-AC'lik spec'i yeniden KURMAZ →
    // AC2..AC15'e test istemek küçük fix'i koca spec'le yargılamaktı (yanlış-fail → boş eskalasyon). Fix'in KENDİ
    // davranışını repro-first (reproRequired) test eder; regresyonu final anchor (npm test) yakalar. Greenfield
    // (fix-dışı) codegen'de tam AC izlenebilirliği aynen zorunlu kalır.
    // (acCoverageOk artık decideTddGate içinde hesaplanır — aynı ifade.)

    // Final full-suite: son 10 event içinde en az 1 tdd-green olmalı
    // (Bash test komutu + Claude'un final run'ı). Daha sıkı versiyon
    // pipeline-aware Bash event ekleyebilir; v15.2.4 minimal.
    // Prompt 161 (inceleme bulgusu): pencere SON TEST SONUCUNA kadar olan olaylardır. Ondan sonrakiler MyCL'in güven katmanının
    // izleridir (test geçerliliği yoklaması denemeleri, güçlendirme turunun düzenlemeleri, düşman testi) — yeşil çapayı
    // pencereden itip yeşil takımı "son koşu yok" diye düşürmesinler. Son sonuç olayından önceki olaylar aynen sayılır.
    const lastResultIdx = (() => {
      for (let k = p9.length - 1; k >= 0; k--) if (RESULT_EVENTS.has(p9[k]!.event)) return k;
      return p9.length - 1;
    })();
    const last10 = p9.slice(0, lastResultIdx + 1).slice(-10);
    const finalSuiteRun = last10.some((e) => e.event === "tdd-green");

    log.info("phase-8", "gate evaluate", {
      audit_count: p9.length,
      greens,
      reds,
      last_event: lastEvent,
      tech_debt_count: techDebtCount,
      ac_count: acCount,
      min_greens: minGreens,
      final_suite_run: finalSuiteRun,
    });

    const suiteExecutionFailed = !finalSuiteRun && p9.some((e) => e.event === "tdd-unverified");
    if (suiteExecutionFailed) return { suiteExecutionFailed: true };

    // "Kırmızı önce" (repro-first) kararı — davranış eskisiyle aynı; 2026-11-27'den beri kararın girdileri
    // `gate repro` iz satırına yazılır (koşu 18: muafiyetin neden uygulanmadığı hiçbir kayıtta yoktu).
    const repro = await evaluateReproFirst({
      projectRoot: this.state.project_root,
      isFixMode: this.isFixMode,
      pendingBackendFix: Boolean(this.state.pending_backend_fix),
      checkpointRef: this.checkpointRef,
      fixSnapshot: this.fixSnapshot,
      events: reproEventsForPass(p9, this.isFixMode, this.fixPassStartTs),
      baselineFixed: this.baselineFixedTests,
      gateFixFailedPhase: this.gateFixFailedPhase,
    });
    const reproOk = repro.reproOk;
    // Son karar SAF işlevde (decideTddGate): düzeltme kipi dışında ölçüt adı taşıyan akışta yeşil ölçüsü ölçüt
    // kapsamasıdır, sayım eşiği düşürmez (koşu 18); öteki durumlarda sayım eşiği aynen.
    const gate = decideTddGate({
      isFixMode: this.isFixMode,
      acIds,
      acCov,
      acSource,
      acSearched,
      greens,
      minGreens,
      reds,
      lastEvent,
      finalSuiteRun,
      techDebtCount,
      techDebtPaths,
      techDebtFindings,
      reproOk,
      finalSuiteFailures: this.anchorFailedTests, // prompt 231
    });
    return { suiteExecutionFailed: false, gate, greens, reds, minGreens, techDebtCount, finalSuiteRun, repro, acCov, acIds, acSource, acSearched };
  }

  /**
   * Prompt 279: planın bildirdiği silmeler (ana geçişte yapı planının `delete` dosyaları, düzeltme kipinde onarım planının
   * `MYCL_DELETE` satırları) — yedekten ve düzeltme temelinden SONRA, ajandan ÖNCE (silmenin kırdığı test gerilemedir, temelde
   * "önceden kırık" sayılmaz). Silme fazın yazma sınırı ve kapının dondurduğu dosyalarla denetlenir; reddedilen silme fazı düşürür.
   */
  private async runPlannedDeletions(toolCtx: ToolContext): Promise<boolean> {
    const items: PlannedDeletion[] = this.isFixMode
      ? this.fixDeletePaths.map((path) => ({ path, source: "fix-plan" as const }))
      : ((await sealedStructurePlan(this.state).catch(() => null))?.files ?? [])
          .filter((f) => f.action === "delete")
          .map((f) => ({ path: f.path, source: "structure-plan" as const }));
    if (items.length === 0) return true;
    const r = await applyPlannedDeletions({
      projectRoot: this.state.project_root,
      items,
      check: { writable: (rel) => isWriteAllowedRel(rel, toolCtx), frozen: frozenFilesOfIteration() },
      backup: this.isFixMode ? this.fixSnapshot : this.phaseStartSnap,
      phase: 8,
    });
    if (r.refused.length === 0) return true;
    this.lastFailReason = `planned file deletion refused: ${r.refused.map((x) => `${x.path} (${x.reason})`).join("; ")}`.slice(0, 600);
    return false;
  }

  /**
   * Fix modunda + checkpoint alınmışsa, değişiklikleri checkpoint'e geri al
   * (regresyon/başarısız fix → pre-fix temiz duruma dön). .mycl + error_folder
   * korunur. Tek seferlik (ref temizlenir). Fix dışı / checkpoint yok → no-op.
   */
  private async rollbackFixIfNeeded(): Promise<void> {
    if (!this.isFixMode || !this.fixSnapshot || this.fixSnapshot.method === "none") return;
    // GERİ AL MI, TUT MU? — karar MyCL'de (YZLLM yol haritası). Eski davranış KOŞULSUZ geri almaktı;
    // artık kanıta bakılır: suite yeşil ya da regresyonsuzsa (kapıyı düşüren test değil, yöntem/borç
    // kontrolü) kazanılmış düzeltme TUTULUR; kanıt yoksa/regresyonda güvenli varsayılan GERİ AL.
    // MAHKEME CRITICAL (2026-07-17): TUT ayrıca "silinmiş test yok" kanıtı ister — fail-isim diff'i
    // test silmeyi göremez (kapsam kaybıyla sahte temiz). Yalnız anchor temizken hesaplanır (ucuz yol).
    let deletedTestFiles: string[] | null = null;
    if (this.anchorEvidence?.cleanVsBaseline) {
      const changed =
        this.fixSnapshot.method === "git"
          ? await getChangedFiles(this.state.project_root, this.checkpointRef ?? undefined).catch(() => [])
          : await changedFilesVsSnapshot(this.fixSnapshot, this.state.project_root).catch(() => null);
      // Boş liste = "değişiklik görünmüyor" — fix modunda kuşkulu (getChangedFiles hata halinde de []
      // döner) → null bırak (karar: geri al; no-op fix'te geri alma zararsızdır).
      if (changed && changed.length > 0) {
        deletedTestFiles = changed.filter(
          (p) => isTestPath(p) && !existsSync(join(this.state.project_root, p)),
        );
        // Prompt 287 (deneme 309: onarım planı şartnamenin kaldırdığı özelliğin doğrulama dosyasını sildi, onay zinciri silmeyi
        // onayladı ama bu karar "düzeltme test dosyası silmiş" diye yine geri aldı): bu istekte silinmesi onaylanmış (şartname, plan
        // ya da kullanıcı onayı; kayıt `<deleted>` taşır) dosya geri alma nedeni değildir. Onaysız silme bugünkü gibi geri alınır.
        if (deletedTestFiles.length > 0) {
          const approved = await approvedOldTestLosses(this.state).catch(() => new Map<string, string[]>());
          deletedTestFiles = deletedTestFiles.filter((p) => !(approved.get(p) ?? []).includes(OLD_TEST_DELETED_MARK));
        }
      }
    }
    const decision = decideRevertOrKeep({ anchor: this.anchorEvidence, deletedTestFiles, oldTestViolations: this.oldTestViolationsForRevert });
    this.oldTestViolationsForRevert = [];
    const decisionAudit = (detail: string) =>
      appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 8,
        event: `revert-decision-${decision.action}`,
        caller: "mycl-orchestrator",
        detail,
      }).catch(() => {});
    if (decision.action === "keep") {
      await decisionAudit(decision.reason_tr.slice(0, 300));
      // TUT: restore yok. Snapshot tek seferlik tüketilir + global rollback noktası da düşürülür —
      // yoksa sonraki bir tükenme/rollback bu KANITLA-TEMİZ ilerlemeyi de silerdi (kararla çelişki).
      this.fixSnapshot = null;
      disarmRollback();
      emitChatMessage(
        "system",
        `🧭 Geri alma kararı: düzeltmeyi TUTUYORUM — ${decision.reason_tr}. Kapı yine de geçilmedi; iş dürüstçe başarısız sayılır, sonraki deneme bu ilerlemenin üstüne kurulur.`,
      );
      return;
    }
    const snap = this.fixSnapshot;
    const via = snap.method === "git" ? "checkpoint (git)" : "yedek (`~/.mycl/backups`)";
    // Snapshot ref'ini restore'dan ÖNCE temizleme (sessiz-fallback denetimi): eski kod restore başarısız
    // olsa bile ref'i null'lıyordu → "sonraki koşuda yeniden denenecek" YALANDI + repo regresyonlu kalıyordu.
    // 2026-11-27 (koşu 22): rapor hangi yedeğe dönüldüğünü ve kaç dosyanın silinip geri yazıldığını söyler; toplu
    // silme emniyeti (bütün çalışan üretim dosyaları silinecekse) geri yüklemeyi reddeder.
    let report = { ok: false, refused: false, deleted: 0, rewritten: 0 };
    try {
      report = await restoreSnapshotWithReport(snap, this.state.project_root);
    } catch (err) {
      log.error("phase-8", "rollback failed (exception) — repo regresyonlu durumda kaldı", err);
    }
    const which = `yedek=${describeSnapshot(snap)}`;
    const counts = `silinen=${report.deleted} geri yazılan=${report.rewritten}`;
    if (report.ok) {
      await decisionAudit(`${decision.reason_tr.slice(0, 300)} | ${which} ${counts}`);
      this.fixSnapshot = null; // YALNIZ başarıda tek-seferlik temizle
      this.checkpointRef = null;
      emitChatMessage(
        "system",
        `↩️ Geri alma kararı: GERİ ALIYORUM — ${decision.reason_tr}. Değişiklikler ${via} üzerinden geri alındı: ${describeSnapshot(snap)}; ${report.deleted} dosya silindi, ${report.rewritten} dosya geri yazıldı (MyCL state ve hata kataloğu korundu).`,
      );
    } else if (report.refused) {
      // Toplu silme emniyeti: proje OLDUĞU GİBİ kaldı, görünür ileti fix-snapshot'ta verildi. Bu yedek bir daha
      // denenmesin (aynı sonucu verir; tükenmedeki geri alma da onu kullanmasın).
      await decisionAudit(`${decision.reason_tr.slice(0, 300)} | ${which} REDDEDİLDİ: bütün çalışan üretim dosyaları silinecekti, proje olduğu gibi bırakıldı`);
      this.fixSnapshot = null;
      this.checkpointRef = null;
      disarmRollback();
    } else {
      await decisionAudit(`${decision.reason_tr.slice(0, 300)} | ${which} BAŞARISIZ`);
      // Geri alma BAŞARISIZ → repo bozuk/regresyonlu fix'le KALDI. Sessizce "temiz" sanma: LOUD uyarı +
      // ref'i KORU (sonraki koşu gerçekten yeniden deneyebilsin).
      log.error("phase-8", "rollback FAILED — repo başarısız fix'le kaldı (ref korundu, yeniden denenebilir)", { method: snap.method });
      emitChatMessage(
        "system",
        `🔴 Otomatik geri alma BAŞARISIZ (${via}) — proje başarısız/regresyonlu fix'le KALDI, bu hâliyle "temiz" DEĞİL. Değişiklikleri elle geri alman gerekebilir.`,
      );
    }
  }

  /** Prompt 56: MyCL'in ajanın test çıktısında gördüğü kırmızı (ajanın işareti değil, MyCL gözlemi). */
  private async recordObservedRed(detail: string): Promise<void> {
    await appendAudit(this.state.project_root, {
      ts: Date.now(),
      phase: 8,
      event: "tdd-red",
      caller: "mycl-orchestrator",
      detail: detail.slice(0, 200),
    });
    log.info("phase-8", "cli test red observed", { detail: detail.slice(0, 120) });
  }

  /**
   * CLI: ajanın MYCL_TEST_RESULT marker'ından gelen test sonucunu tdd-green/red
   * audit'ine yaz (gate'in yeşil ölçüsü için: ölçüt kapsaması ya da yeşil sonuç olayı sayısı). caller=mycl-bridge.
   */
  private async recordTestResult(green: boolean, detail: string): Promise<void> {
    await appendAudit(this.state.project_root, {
      ts: Date.now(),
      phase: 8,
      event: green ? "tdd-green" : "tdd-red",
      caller: "mycl-bridge",
      // Ölçüt adları kesilmez (testResultAuditDetail); serbest metin 100 karakterde kesilir.
      detail: testResultAuditDetail(detail),
    });
    log.info("phase-8", "cli test self-report", { green, detail: detail.slice(0, 60) });
  }

  /**
   * Bütünlük çapası (HER İKİ MOD): MyCL, profilden gelen DETERMİNİSTİK TAM-SUITE
   * test komutunu (`profile_key:test` → ör. `npm test`, `pytest`, `cargo test`)
   * kendi koşar (gerçek exit code) → otoriter SON tdd event. Geçerse tdd-green,
   * başarısızsa tdd-red → gate'in `lastEvent === "tdd-green"` koşulu hem yanlış-
   * green'i hem REGRESYONU (yeni iş eskiyi kırdı) eler.
   *
   * Komut kaynağı: önce profil tam-suite; yoksa (CLI'da) ajanın son test komutu;
   * o da yoksa çapa atlanır. "Test script/runner yok" (isMissingCommand) gerçek
   * başarısızlık DEĞİL → çapa atlanır, yanlış-red yazılmaz (Stage 3b fix modunda
   * repro testini ayrıca zorunlu kılar).
   */
  private async runIntegrityAnchor(): Promise<void> {
    // Prompt 231: kapı nedenine giden düşen test adları yalnız BU koşudan gelir (erken dönüşte önceki koşunun adları kalmaz).
    this.anchorFailedTests = [];
    // CLI modunda marker self-report yazımları bitsin (anchor SON event olmalı).
    if (this.cliMode) await Promise.allSettled(this.testResultWrites);

    // Deterministik tam-suite: profilden çöz; yoksa ajanın son komutuna düş.
    let cmd = await resolveMechanicalCmd({ type: "profile_key", key: "test" }, this.state);
    let source = "profil tam-suite";
    if (!cmd) {
      cmd = this.lastTestCmd;
      source = "ajanın son test komutu";
    }
    if (!cmd) {
      // YZLLM 2026-06-11 (tehlike taraması): ne profil ne ajan test komutu → MyCL BAĞIMSIZ doğrulayamıyor.
      // SESSİZCE self-report'a GÜVENME (sahte-yeşil riski) → görünür uyar + `tdd-unverified` audit (Faz 9 düşman-gözü
      // bunu açık risk sayar; harness de görür). Güven modeli: doğrulanamayan "yeşil" yeşil sayılmaz.
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 8,
        event: "tdd-unverified",
        caller: "mycl-orchestrator",
        detail: "no test command (profile+agent) — agent green self-report NOT independently verified",
      });
      emitChatMessage(
        "system",
        "⚠️ Faz 8: çalıştırılabilir test komutu yok (profil + ajan) — ajanın 'yeşil' raporu **bağımsız doğrulanMADI**. " +
          "Risk olarak işaretlendi (Faz 9 risk incelemesi bunu ele alır). Bir test script'i (örn. package.json `test`) gerekir.",
      );
      return;
    }

    emitChatMessage(
      "system",
      `🔬 Faz 8 final doğrulama (${source}) — MyCL kendi koşuyor: \`${cmd.slice(0, 80)}\``,
    );
    const res = await this.runCmdResult(cmd);

    // Test script/runner yok → regresyon değil (yanlış-red yazma) AMA bağımsız doğrulama da YAPILAMADI →
    // sessizce geçirme: self-report doğrulanmadı (YZLLM tehlike-taraması) → `tdd-unverified` + görünür uyarı.
    // Prompt 84: Python koşucu modülü yoksa ("No module named pytest") da aynı dal.
    if (testRunnerMissing(cmd, res)) {
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 8,
        event: "tdd-unverified",
        caller: "mycl-orchestrator",
        detail: `test runner/script missing ('${cmd.slice(0, 40)}') — green NOT independently verified`,
      });
      emitChatMessage(
        "system",
        `⚠️ Faz 8 final doğrulama yapılamadı — '${cmd.slice(0, 40)}' test komutu/script'i bulunamadı; ajanın 'yeşil' ` +
          "raporu **bağımsız doğrulanMADI** (risk olarak işaretlendi, Faz 9 ele alır).",
      );
      return;
    }

    // Ortam/spawn faulti (E2BIG/posix_spawn/ARG_MAX): runner süreci BAŞLATILAMADI →
    // testler KOŞMADI. Bu KOD/TEST hatası DEĞİL → tdd-red YAZMA (kod-fix → rollback →
    // tekrar döngüsünü tetikler; adminpanel 21-iterasyon Faz 8 loop'unun çekirdeği,
    // deep-research 2026-06-13). tdd-unverified + halt (ortam temizlenmeli).
    if (isSpawnEnvFailure(res)) {
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 8,
        event: "tdd-unverified",
        caller: "mycl-orchestrator",
        detail: `spawn/ortam faulti ('${cmd.slice(0, 40)}') — testler KOŞMADI (E2BIG/posix_spawn); kod değil ortam`,
      });
      emitChatMessage(
        "system",
        `⚠️ Faz 8 final doğrulama ÇALIŞTIRILAMADI — test koşucusu süreç başlatamadı (E2BIG/ortam faultu). ` +
          "Bu bir KOD/TEST hatası DEĞİL → codegen TETİKLENMEZ; ortam temizlenmeli (ör. fazla env değişkeni). Risk işaretlendi (Faz 9 ele alır).",
      );
      return;
    }

    // YABANCI proje (Layer B): entegrasyon-baseline'ına göre ONAYSIZ regresyon YÜZEYİ. Bloke ETMEZ (görünür
    // bayrak): onaylı bir değişiklik de eski testi kırmış olabilir + test→davranış eşlemesi kesin değil.
    await this.surfaceForeignBaselineRegression(`${res.stdout}\n${res.stderr}`);

    let pass = res.code === 0;
    let verdictMsg = pass
      ? "✅ Faz 8 final tam-suite (MyCL doğrulaması): GEÇTİ."
      : "🔴 Faz 8 final tam-suite (MyCL doğrulaması): BAŞARISIZ — gate fail (regresyon / sessiz teknik borç önlendi).";
    let detailTail = pass ? "pass" : `FAIL — ${(res.stderr || res.stdout).slice(0, 120)}`;
    // YZLLM 2026-06-12: REGRESYON-farkında verdict. Kırmızı suite + baseline varsa → yalnız YENİ düşen test
    // (fix'in KIRDIĞI) gate'i düşürür; önceden-kırık/alakasız (başka özellik testi, boş placeholder dosya)
    // fix'in suçu DEĞİL. parser kırmızıda 0 fail çıkarırsa (runner anlaşılamadı) baseline'a güvenme → mutlak kal.
    let anchorNewRegressions: string[] = [];
    if (!pass && this.baseline) {
      const after = parseFailures(`${res.stdout}\n${res.stderr}`);
      if (after.size > 0) {
        const reg = computeRegression(this.baseline.failures, after);
        anchorNewRegressions = reg.regressed;
        if (reg.regressed.length === 0) {
          pass = true; // YENİ kırılma yok → fix temiz
          detailTail = `no-regression (pre-existing ${reg.preExistingCount} fail, fix added 0)`;
          verdictMsg =
            `✅ Faz 8: final suite mutlak KIRMIZI ama ${reg.preExistingCount} kırık testin HEPSİ düzeltmeden ÖNCE de ` +
            `kırıktı (alakasız/düzeltme dışı) — düzeltme YENİ bir şey KIRMADI → REGRESYON YOK, gate geçti. ` +
            `(Önceden var olan kırıklar projenin ayrı sorunu; düzeltmenin suçu değil.)`;
        } else {
          detailTail = `REGRESYON: ${reg.regressed.slice(0, 5).join(" | ").slice(0, 200)}`;
          verdictMsg = fixRegressionLine(reg.regressed, reg.preExistingCount, this.baseline.brokenInRequest ?? []);
          // YZLLM 2026-06-12 (#2): AYNI regresyon imzası bir önceki denemede de olduysa → daha güçlü model
          // AYNI testleri kırıyor → model gücü sorunu DEĞİL → tırmanmayı KES (7-basamak Opus·xhigh'a kadar
          // boş yakma). İmza = sıralı regressed test id'leri; anahtar proje+iterasyon (iterasyonlar arası bayat eşleşme yok).
          // Prompt 267: bu istekte daha önce bozulan testler imzaya girmez — düzeltme geçişi tam onları onarmak için koşar;
          // aynı kalmaları "bu yaklaşım onları kırıyor" demek değildir, merdiven güçlü modele çıkabilmeli.
          const earlier = this.baseline.brokenInRequest ?? [];
          const sig = reg.regressed.filter((t) => !earlier.includes(t)).sort().join("\n");
          const key = `${this.state.project_root}::${this.state.iteration_count ?? 1}`;
          if (sig !== "" && _lastRegressionSig.get(key) === sig) {
            this.regressionRepeated = true;
            verdictMsg +=
              ` ⛔ AYNI regresyon bir önceki denemede de oldu — daha güçlü model çözmüyor → merdiven tırmanmayı KESİYORUM. ` +
              `Bu fix yaklaşımı bu testleri kaçınılmaz kırıyor; yaklaşım veya test-sözleşmesi gözden geçirilmeli.`;
          }
          _lastRegressionSig.set(key, sig);
        }
      }
    }
    // Prompt 231 (deneme 250): düz kırmızıda (regresyon dalına girilmedi) kayıt stderr'in başını taşıyordu (geçen bir testin
    // gürültüsü); ne ileti ne düşüş nedeni düşen testi adlandırıyordu, hata analizi onu 5 dakikada yeniden buldu. Var olan
    // ayrıştırıcı kimlik bulursa kayıt, ileti ve (kapı kararında) düşüş nedeni aynı ad satırını taşır; bulamazsa metinler aynen.
    // Prompt 283 (deneme 302): düzeltme kipinde (temel var) kapıyı düşüren testler regresyon listesidir; eskiden boş kalıyordu,
    // hata analizi yalnız "final tam-suite KIRMIZI" metnini alıp yanlış testi onardı. Regresyon dalının kayıt ve iletisi aynen.
    this.anchorFailedTests = pass ? [] : this.baseline ? [...anchorNewRegressions] : [...parseFailures(`${res.stdout}\n${res.stderr}`)];
    if (this.anchorFailedTests.length > 0 && !this.baseline) {
      const namesLine = testNamesLine(this.anchorFailedTests);
      detailTail = `FAIL — ${namesLine}`;
      verdictMsg = `${verdictMsg}\n${namesLine}`;
    }
    // GERİ-AL-MI-TUT-MU kanıtı: bu anchor'ın nihai hükmü (pass = yeşil YA DA regresyonsuz) + yeni kırılanlar.
    // Kırmızı + parser 0 fail (runner anlaşılamadı) → cleanVsBaseline=false, regresyon boş → karar yine geri-al.
    this.anchorEvidence = { cleanVsBaseline: pass, newRegressions: anchorNewRegressions };
    // Prompt 60: düzeltme kipinde temelde kırık olup bu koşuda artık kırık olmayan testler ("önce kırmızı" kanıtı adayı).
    this.baselineFixedTests = this.isFixMode
      ? baselineFixedTests(this.baselineRedBeforePass(), res.code, `${res.stdout}\n${res.stderr}`)
      : [];
    this.anchorCmd = cmd;
    await appendAudit(this.state.project_root, {
      ts: Date.now(),
      phase: 8,
      event: pass ? "tdd-green" : "tdd-red",
      caller: "mycl-orchestrator",
      detail: `final suite (MyCL anchor, ${source}): ${detailTail}`,
    });
    emitChatMessage("system", verdictMsg);
    // YZLLM 2026-06-12 (güveni kökten sağlamlaştır): testler YEŞİL — ama gerçekten koruyor mu? MUTASYON PROB'u:
    // değişen bir dosyayı küçük boz, test KIRMIZIYA dönmeli; dönmüyorsa testler sahte-yeşil. Görünür uyarı + audit.
    // Mutasyon prob'u YALNIZ gerçek-yeşil suite'te anlamlı (mutasyon yeşili kırmızıya döndürmeli). Suite mutlak
    // kırmızıyken (regresyon-yok ile pass=true olsa bile) mutasyon→hâlâ-kırmızı hiçbir şey söylemez → atla.
    // ADLİ DENETİM DÜZELTMESİ (2026-09-10): bu iki mekanizma BİRBİRİNDEN BAĞIMSIZ ama tek bir
    // fonksiyonun içindeydi — mutasyon probunun sessiz erken dönüşü düşman testini de öldürüyordu.
    // Artık ayrı çağrılıyorlar: birinin koşamaması ötekini susturmuyor.
    if (res.code === 0) {
      await this.runMutationProbe(cmd);
      await this.runIndependentAdversarialTest(cmd);
      await this.scanNewTestFiles(cmd);
    }
  }

  /**
   * Prompt 287 (deneme 310: düşman testinin bu istekte yazdığı dosya ilk kez Faz 13'te tarandı, semgrep bulgusu hata analizi ve
   * debug ile 5,5 dk sürdü): bu istekte EKLENEN her test dosyası (dilimler, düşman testi, düzeltme geçişi) yazıldığı Faz 8'de Faz
   * 13'ün dosyaya daraltılabilen semgrep kurallarıyla taranır; bulgu varsa test yalnız turuyla (`testOnlyTurn`: üretim koduna
   * dokunamaz, takım yeşil kalmalı, eski test ve susturma reddi aynen) bir kez onarılır ve yeniden taranır. Bulgu kalırsa görünür
   * satır; Faz 13 her şeyi yine tarar (bu adım onun yerine geçmez, yalnız ilk tespiti öne alır). Taranamayan dosya temiz sayılmaz.
   */
  private async scanNewTestFiles(testCmd: string): Promise<void> {
    const root = this.state.project_root;
    const ctx = await oldTestGuardContext(this.state);
    const st = ctx.baseRef !== null ? await statusChangesSinceIterationBase(root, ctx.baseRef).catch(() => null) : null;
    if (!st?.ok) {
      await this.recordProbeTrace(VERIFY_SECURITY_SCAN_EVENT, `new-test skipped: istek tabanı okunamadı (${ctx.reason ?? "fark yok"}); Faz 13 tarar`);
      return;
    }
    const files: string[] = [];
    for (const c of st.changes) {
      if (c.status !== "A" || !isTestPath(c.path)) continue;
      const now = await readFile(join(root, c.path), "utf-8").catch(() => null);
      if (now !== null && this.securityClean.get(c.path) !== now) files.push(c.path);
    }
    if (files.length === 0) return;
    const scan = async (stage: string): Promise<string[]> => {
      const r = await scanFilesForSecurity(root, files, undefined, NEW_TEST_SCAN_PHASES);
      const lines = r.kind === "findings" ? r.findings.map((f) => `${f.path} line ${f.line}: ${f.rule} — ${f.message}`) : [];
      const skipped = r.skipped.length > 0 ? ` skipped=${r.skipped.join("; ")}` : "";
      await this.recordProbeTrace(VERIFY_SECURITY_SCAN_EVENT, `new-test ${stage} n=${files.length} ${lines.length > 0 ? `findings n=${lines.length} | ${lines[0]}` : r.kind}${skipped}`);
      if (r.kind === "clean") for (const f of files) this.securityClean.set(f, await readFile(join(root, f), "utf-8").catch(() => ""));
      return lines;
    };
    const first = await scan("written");
    if (first.length === 0) return;
    emitChatMessage("system", `🛡️ Bu istekte yazılan ${files.length} test dosyasında güvenlik ve kalite taraması ${first.length} bulgu verdi; test dosyası burada onarılıyor (Faz 10 ve 13'e kalmadan).`);
    const t = await this.testOnlyTurn({
      gateLabel: "Faz 8 security scan of this request's new test files",
      request:
        `MyCL's security and code-quality scan (the same semgrep rules as Phase 10 and 13) flagged test files written in this request:\n${first.slice(0, 10).map((f) => `- ${f}`).join("\n")}\n` +
        `Rewrite ONLY the flagged code in those test files and keep every assertion. ${PLAIN_TEXT_MATCH_RULE} Do not touch production code.`,
      testCmd,
      auditName: "new-test security repair turn",
      brokeSuiteTrace: "guvenlik onarim turu takimi kirdi, geri alindi",
      trace: (kind, detail) => this.recordProbeTrace(`${VERIFY_SECURITY_SCAN_EVENT}-turn-${kind}`, detail),
      chat: {
        notHeldNotRestored: "🔴 Test dosyasının güvenlik onarımı tutmadı ve geri ALINAMADI — test takımı doğrulanmamış değişiklik içeriyor olabilir.",
        brokeSuite: (restored) => (restored ? "⚠️ Güvenlik onarım turu test takımını kırdı — turun değişikliği geri alındı." : "🔴 Güvenlik onarım turu test takımını kırdı ve geri ALINAMADI."),
        prodChanged: (names, restored) =>
          restored ? `⚠️ Güvenlik onarım turu üretim kodunu değiştirdi (${names}) — tur reddedildi ve geri alındı.` : `🔴 Güvenlik onarım turu üretim kodunu değiştirdi (${names}) ve geri ALINAMADI.`,
        prodUnverified: "ℹ️ Güvenlik onarım turunun üretim koduna dokunup dokunmadığı denetlenemedi — tur sürüyor.",
      },
    });
    const left = t.held ? await scan("rewrite") : first;
    if (left.length > 0) {
      emitChatMessage("system", `⚠️ Bu istekte yazılan test dosyasında ${left.length} güvenlik ya da kalite bulgusu Faz 8'de giderilemedi (ilk: ${left[0]!.slice(0, 160)}); Faz 10 ya da 13 bunu yine yakalayacak.`);
    }
  }

  /**
   * Mutasyon probu için aday dosyaları toplar. `changed_scope` ARTIK HİÇ DOLDURULMUYOR (index.ts'teki
   * `SCOPED_GATES_DISABLED` kararı onu koşulsuz temizliyor) — prob bu alana bağımlı olduğu için
   * sessizce ölmüştü. Bağımlılık kaldırıldı: alan doluysa kullanılır, boşsa aday listesi BURADA
   * hesaplanır (git diff; git yoksa denetim kaydındaki yazma olaylarından — `computeChangedScope`
   * ikisini de yapıyor, yalnız çağıranı kalmamıştı).
   */
  private async mutationCandidates(): Promise<ProbeGate> {
    const fromState = this.state.changed_scope?.files ?? [];
    if (fromState.length > 0) return decideMutationProbe(fromState, null);
    const scope = this.probeScopeState();
    const sc = await computeChangedScope(
      scope.project_root,
      scope.fix_checkpoint_ref,
      scope.iteration_started_at,
      scope, // prompt 165: taban sırası düzeltme checkpoint'i → istek tabanı → HEAD
    ).catch((e: unknown) => {
      log.warn("phase-8", "mutasyon adayları hesaplanamadı", e);
      return null;
    });
    return decideMutationProbe(fromState, sc?.files ?? null);
  }

  /**
   * Mutasyon prob'u (sahte-yeşil panzehiri): değişen kaynağa davranışsal mutasyon → test KIRMIZI bekle → geri al.
   * Yakalayamazsa testler zayıf → `tdd-tests-weak` audit + görünür uyarı (Faz 9 düşman-gözü de ele alır). Hata-güvenli.
   */
  private async runMutationProbe(testCmd: string): Promise<void> {
    const gate = await this.mutationCandidates();
    if (!gate.run) {
      // ESKİDEN BURASI SESSİZCE DÖNÜYORDU (return;) — ve `changed_scope` hiç dolmadığı için HER
      // koşuda buraya düşülüyordu: sahte yeşil panzehiri aylarca hiç çalışmadı, kullanıcı da
      // bunu hiçbir yerden göremedi. Fonksiyonun geri kalanı her atlama yolunda görünür mesaj
      // basıyor; eksik olan tek yer burasıydı (KATI #4). Artık "koşmama" kararı TİPTE gerekçe
      // taşıyor → sessizce yutulamaz.
      await this.recordProbeTrace("mutation-probe-not-run", gate.reason);
      emitChatMessage(
        "system",
        `ℹ️ Test geçerliliği probu KOŞMADI (${gate.reason}) — testlerin bozulan davranışı GERÇEKTEN yakaladığı bu koşuda doğrulanmadı.`,
      );
      return;
    }
    const changed = gate.candidates;
    emitChatMessage("system", "🧬 Test geçerliliği probu — kodu küçük bozup testlerin gerçekten yakaladığını doğruluyorum…");
    // Prompt 161: bozukluklar KESİN kurallarla, bu işte eklenen/değişen satırlardan (git farkı; git yoksa dosyanın bütün satırları).
    // Prompt 165: istek tabanı varsa satırlar istek başından bu yana (uzun ömürlü projede bütün satırlar "değişmiş" sayılmasın);
    // yoksa bugünkü yol (düzeltme checkpoint'i ya da HEAD'e göre git farkı).
    const scope = this.probeScopeState();
    const work = resolveWorkBase(scope).kind === "iteration" ? await workChangedFiles(scope).catch(() => null) : null;
    const changedLines =
      work && work.base.kind === "iteration" && work.lines
        ? work.lines
        : await getChangedLineNumbers(scope.project_root, scope.fix_checkpoint_ref, changed).catch((e: unknown) => {
            log.warn("phase-8", "değişen satırlar okunamadı — dosyaların bütün satırları aday", e);
            return null;
          });
    // Prompt 170: güçlendirme kod kesinleşince bir kez (koşu 149-150: kod geçişlerinin her birinde tur açıldı, ara geçişler aynı
    // satırları yeniden değiştirdi). Ertelenen geçiş yalnız ölçer: kayıt ve uyarı bugünkü gibi, kaçan var işareti durumda kalır.
    const step = probeStrengthenStep({
      isFixMode: this.isFixMode || this.probeStandalone,
      mode: this.probeMode(),
      doneThisRequest: probeStrengthenFor(this.state).done,
    });
    // Prompt 261 C: önceki geçişlerde kaçan (saklanan) bozukluklar son geçişte ya da güçlendirmenin açıldığı geçişte taze
    // adaylardan ÖNCE denenir; ara geçişte olduğu gibi kalır.
    const stored = parseStoredSurvivors(probeStrengthenFor(this.state).survivors);
    const storedTried = step.strengthen || this.probeMode() === "final";
    // Prompt 266 (deneme 285): bu istekte yakalandığı ölçülen ve satırı değişmeyen bozukluk yeniden denenmez (yeni istekte sıfır).
    const caughtBefore = parseStoredSurvivors(probeStrengthenFor(this.state).caught);
    const run = await probeTestValidity({
      config: this.config,
      projectRoot: this.state.project_root,
      testCmd,
      candidateFiles: changed,
      changedLines,
      runCmd: (c) => this.runCmdResult(c),
      first: storedTried ? stored : [],
      caught: caughtBefore,
    });
    this.keepCaught(nextCaughtList(caughtBefore, run.attempts));
    for (const a of run.attempts) await this.recordProbeTrace("mutation-probe-attempt", mutationAttemptDetail(a));
    const sum = summarizeMutationProbe(run);
    const rec = reconcileStoredSurvivors({ attempts: run.attempts, stored, storedTried });
    if (rec.unmeasured.length > 0) {
      const u = unmeasuredLines(rec.unmeasured);
      for (const d of u.details) await this.recordProbeTrace("mutation-probe-stored-unmeasured", d);
      emitChatMessage("system", u.chatLine);
    }
    this.keepSurvivors(rec.keep);
    if (sum.meaningful === 0) {
      // Prob KOŞAMADI ya da hiçbir deneme sonuç vermedi (aday yok, öneri yok, derleme hatası, dosya değişti, koşu hatası).
      // "🧬 başlıyor" ilan edildi → GÖRÜNÜR (KATI#4). Tanı olayı `mutation-probe-not-run` (kapı son TEST SONUCUNA bakar).
      const note = run.attempts.length === 0 ? run.note : `denemelerin hiçbiri sonuç vermedi (${sum.outcomeText})`;
      await this.recordProbeTrace("mutation-probe-not-run", note);
      emitChatMessage(
        "system",
        `ℹ️ Test geçerliliği probu KOŞMADI (${note}) — testlerin bozulan davranışı GERÇEKTEN yakaladığı bu koşuda doğrulanmadı.`,
      );
      return;
    }
    await this.recordProbeTrace("mutation-probe-summary", sum.summaryDetail);
    emitChatMessage("system", sum.chatLine);
    if (sum.survived.length === 0 && (rec.keep.length === 0 || !storedTried)) {
      // POZİTİF İZ (2026-09-10): "koştu ve temiz" ile "hiç koşmadı" ayırt edilsin (katman raporu).
      await this.recordProbeTrace("mutation-probe-caught", `${sum.caught} yakalandi (${run.source})`);
      // Yalnız bütün isteğe bakan ölçüm "kaçan yok" diyebilir; düzeltme geçişinin dar ölçümü ana geçişin kaçanlarını silmez.
      // Prompt 261 D: önceki geçişlerin saklanan kaçanları bu geçişte yakalandığı ölçülmediyse işaret kapanmaz.
      if (rec.keep.length === 0 && (!this.isFixMode || this.probeMode() === "final")) this.setProbeStrengthen({ pending: false });
      return;
    }
    let still: Array<{ file: string } & LineMutation>;
    if (!step.strengthen) {
      if (rec.survived.length > 0) {
        await this.recordProbeTrace("mutation-probe-strengthen-deferred", `${rec.survived.length} kacan; ${step.reason}`);
      }
      // Komut da saklanır: sona eklenen geçiş profilde komut yoksa ajanın koştuğu komutu kullanır (ana geçişteki gibi).
      this.setProbeStrengthen({ pending: true, cmd: testCmd });
      still = [...rec.survived];
    } else {
      // Prompt 161: sonuç doğursun — yakalanmayan bozukluk için TEK test güçlendirme turu, sonra aynı bozukluklar yeniden.
      // Prompt 261 C: yeniden denemede yine kaçan saklananlar bu geçişin kaçanlarıyla birlikte girer.
      still = rec.survived.length > 0 ? await this.strengthenTestsForSurvivors(testCmd, rec.survived) : [];
      // Faz 9 dağıtımının güçlendirmesi bu istekte bir kez (sürdürmede yeniden açılmasın); durdurulan tur işaretlenmez.
      // Dağıtım dışı geçişler (hata/kapı düzeltmesi, tek faz koşusu) işaretlemez — bugünkü gibi.
      if (this.probeMode() === "final" && !this.userAborted) this.setProbeStrengthen({ done: true });
    }
    // Prompt 261 D: "hepsini yakaladı" yalnız bu geçişin kaçanları VE saklananların hepsi yeniden denemede yakalandıysa; yeniden
    // ölçülemeyen ya da hâlâ kaçan varsa işaret açık kalır ve liste saklanır.
    const verdict = probeStrengthenVerdict({ strengthen: step.strengthen, still, unmeasured: rec.unmeasured });
    if (step.strengthen) {
      this.keepSurvivors(verdict.open);
      this.setProbeStrengthen({ pending: verdict.open.length > 0 });
    }
    if (verdict.allCaught) {
      await this.recordProbeTrace("mutation-probe-caught", "guclendirme turundan sonra hepsi yakalandi");
      emitChatMessage("system", "✅ Test geçerliliği: güçlendirme turundan sonra testler bozulan davranışların hepsini yakaladı.");
      return;
    }
    if (still.length === 0) {
      emitChatMessage("system", probeUnverifiedLine(rec.unmeasured, step.strengthen && rec.survived.length > 0));
      return;
    }
    // Hâlâ kaçıyor: bugünkü gibi uyarı + kayıt; faz KİLİTLENMEZ (eşdeğer bozukluk yanlış alarmı olabilir; döngü yok).
    const where = still.map((m) => `${m.file}:${m.line}`).join(", ");
    await appendAudit(this.state.project_root, {
      ts: Date.now(),
      phase: 8,
      event: "tdd-tests-weak",
      caller: "mycl-orchestrator",
      detail: `mutation NOT caught in ${where} — tests may be shallow/false-green`.slice(0, 300),
    });
    emitChatMessage(
      "system",
      `⚠️ Test geçerliliği UYARISI: ${where} satırlarındaki küçük davranış bozumlarında testler HÂLÂ geçti — testler o ` +
        "davranışı gerçekten sınamıyor olabilir (sahte yeşil riski). Faz 9 risk incelemesi bunu ele alır." +
        (step.strengthen ? "" : ` Test güçlendirme bu geçişte açılmadı (${probeDeferNote(step.reason)}).`),
    );
  }

  /** Prompt 170: bu isteğin güçlendirme durumu; paylaşılan durum nesnesine ve statePatch'e (orkestratör kaydeder). */
  private setProbeStrengthen(change: Partial<Omit<NonNullable<State["probe_strengthen"]>, "ts">>): void {
    const next = { ...probeStrengthenFor(this.state), ...change };
    this.state.probe_strengthen = next;
    this.statePatch = { ...this.statePatch, probe_strengthen: next };
  }

  /** Prompt 261 C: saklanan kaçan listesi; yalnız değiştiyse yazılır (bugünkü yollarda gereksiz durum yazımı olmasın). */
  private keepSurvivors(list: ReadonlyArray<{ file: string } & LineMutation>): void {
    const now = parseStoredSurvivors(probeStrengthenFor(this.state).survivors);
    const same = now.length === list.length && now.every((m, i) => mutationKey(m) === mutationKey(list[i]!));
    if (!same) this.setProbeStrengthen({ survivors: uniqueMutations(list) });
  }

  /** Prompt 267: geçiş başında kırık olan bütün testler (çapadan çıkarılanlar dahil); temel yoksa null. */
  private baselineRedBeforePass(): Set<string> | null {
    return this.baseline ? baselineRedSet(this.baseline) : null;
  }

  /** Prompt 266: bu istekte yakalandığı ölçülen bozukluklar; yalnız değiştiyse yazılır. */
  private keepCaught(list: ReadonlyArray<{ file: string } & LineMutation>): void {
    const now = parseStoredSurvivors(probeStrengthenFor(this.state).caught);
    const same = now.length === list.length && now.every((m, i) => mutationKey(m) === mutationKey(list[i]!) && m.before === list[i]!.before);
    if (!same) this.setProbeStrengthen({ caught: [...list] });
  }

  /**
   * Prompt 189 A2 (deneme 162: dördüncü geçiş 88 saniye koştu, oysa önceki geçiş düşman testini zaten yeşile çevirmişti): kaynağı
   * düşman testi olan bulgunun geçişi, giderildiği MyCL'in kendi ölçümüyle kanıtlanıyorsa ajan koşmadan kapanır (karar saf
   * `evidenceClosureDecision`'da). Kapanınca başarı yolunun yedek ve imza temizliği aynen yapılır; kapı koşmadığı için Faz 8
   * tamamlanma olayı yazılmaz (kaydı Faz 9 dağıtımı yazar). Kapanmazsa neden iz satırına düşer ve geçiş bugünkü gibi koşar.
   */
  private async closeByEvidenceIfProven(): Promise<boolean> {
    const c = this.evidenceClosure;
    if (!c) return false;
    const root = this.state.project_root;
    const present = new Set((c.red?.files ?? []).filter((f) => existsSync(join(root, f))));
    const d = evidenceClosureDecision({
      red: c.red,
      baseline: this.baseline ? { failures: this.baselineRedBeforePass() ?? new Set() } : null,
      baselineCmd: this.baselineCmd,
      earlierPassFixedCount: c.earlierPassFixedCount,
      present,
    });
    log.info("phase-8", "kanitla kapanis", {
      close: d.close,
      reason: d.close ? null : d.reason,
      red_count: c.red?.failures?.length ?? null,
      files: c.red?.files.length ?? 0,
      earlier_fixed: c.earlierPassFixedCount,
    });
    if (!d.close) return false;
    this.closedByEvidence = true;
    disarmRollback(); // başarı yoluyla aynı: geçiş hiçbir şey değiştirmedi, alınan yedek geri alma noktası olarak kalmasın
    clearRegressionSig(root, this.state.iteration_count ?? 1);
    return true;
  }

  /**
   * Prompt 170: Faz 9 dağıtımının sona eklediği tek güçlendirme geçişi (hiç kod düzeltmesi yokken son yoklamada kaçan vardı).
   * Ajan turu yok: MyCL test takımını koşar; yeşilse yoklamayı yeniden ölçer (aradaki arayüz geçişleri kodu değiştirmiş
   * olabilir) ve kaçan için var olan tek güçlendirme turunu açar (üretim koduna dokunmama talimatı aynen). Takım kırmızıysa ya
   * da komut yoksa güçlendirme açılmaz ve bu görünür yazılır.
   */
  async runDeferredTestStrengthening(): Promise<"complete" | "fail"> {
    // Ana geçişteki gibi: önce profilin tam takımı, yoksa ölçümün koştuğu (ajanın) komut.
    const cmd =
      (await resolveMechanicalCmd({ type: "profile_key", key: "test" }, this.state)) ?? probeStrengthenFor(this.state).cmd ?? null;
    if (!cmd) {
      await this.recordProbeTrace("mutation-probe-not-run", "guclendirme gecisi: test komutu yok");
      emitChatMessage("system", "ℹ️ Test güçlendirme geçişi koşmadı: çalıştırılabilir test komutu yok — kaçan bozukluklar açık kaldı.");
      return "complete";
    }
    const res = await this.runCmdResult(cmd);
    if (res.code !== 0) {
      await this.recordProbeTrace("mutation-probe-not-run", "guclendirme gecisi: test takimi kirmizi");
      emitChatMessage(
        "system",
        "⚠️ Test güçlendirme geçişi koşmadı: test takımı şu an kırmızı (bozukluk denemesi yalnız yeşil takımda anlamlı) — kaçan bozukluklar açık kaldı.",
      );
      return "complete";
    }
    this.probeModeOverride = "final";
    this.strengthenLeftUnverified = false;
    try {
      await this.runMutationProbe(cmd);
    } finally {
      this.probeModeOverride = undefined;
    }
    // İnceleme bulgusu: bu geçişin arkasında Faz 8 kapısı yok. Tur takımı kırıp geri alınamadıysa sonuç "fail" (görünür;
    // Faz 14 tam takımı yeniden koşar).
    return this.strengthenLeftUnverified ? "fail" : "complete";
  }

  /**
   * Prompt 161: yakalanmayan bozukluklar için TEK test güçlendirme turu (var olan kapı içi düzeltme yolu `runGateAutofix`;
   * test düzeneğini gevşeten düzeltme orada reddedilir). Tur tutarsa MyCL test takımını koşar: yeşilse `tdd-green` yeniden
   * yazılır (kapının son test sonucu doğru kalır) ve AYNI bozukluklar yeniden denenir; kırmızıysa turun değişikliği yedekten
   * geri alınır (takım tur öncesi yeşil hâline döner). Dönen: hâlâ yakalanmayan bozukluklar.
   */
  private async strengthenTestsForSurvivors(
    testCmd: string,
    survived: ReadonlyArray<{ file: string } & LineMutation>,
  ): Promise<Array<{ file: string } & LineMutation>> {
    if (this.userAborted) return [...survived];
    emitChatMessage(
      "system",
      `🔧 Test geçerliliği: ${survived.length} bozukluk hiçbir testi düşürmedi — testleri güçlendirmek için tek düzeltme turu başlıyor.`,
    );
    return await this.strengthenTurn(testCmd, survived);
  }

  private async strengthenTurn(
    testCmd: string,
    survived: ReadonlyArray<{ file: string } & LineMutation>,
  ): Promise<Array<{ file: string } & LineMutation>> {
    // Prompt 208: tur gövdesi kabul ölçütü turuyla ortak (`runTestOnlyTurn`); iz satırları ve iletiler bugünküyle aynı.
    const t = await this.testOnlyTurn({
      gateLabel: "Faz 8 test validity (mutation probe)",
      request: mutationFixRequest(survived),
      testCmd,
      auditName: "mutation test-strengthening turn",
      brokeSuiteTrace: "guclendirme takimi kirdi, geri alindi",
      trace: (kind, detail) =>
        this.recordProbeTrace(
          kind === "not-held" ? "mutation-probe-fix-not-held" : kind === "reverted" ? "mutation-probe-fix-reverted" : "mutation-probe-prod-check-unverified",
          detail,
        ),
      chat: {
        notHeldNotRestored: "🔴 Tutmayan test güçlendirme turunun değişikliği geri ALINAMADI — test takımı doğrulanmamış değişiklik içeriyor olabilir.",
        brokeSuite: (restored) =>
          restored
            ? "⚠️ Test güçlendirme turu test takımını kırdı — turun değişikliği geri alındı."
            : "🔴 Test güçlendirme turu test takımını kırdı ve değişiklik geri ALINAMADI — test takımı şu an kırmızı olabilir.",
        prodChanged: (names, restored) =>
          restored
            ? `⚠️ Test güçlendirme turu üretim kodunu değiştirdi (${names}) — tur reddedildi ve geri alındı; kaçan bozukluklar açık kaldı.`
            : `🔴 Test güçlendirme turu üretim kodunu değiştirdi (${names}) ve değişiklik geri ALINAMADI — test takımı doğrulanmamış değişiklik içeriyor olabilir.`,
        prodUnverified:
          "ℹ️ Test güçlendirme turunun üretim koduna dokunup dokunmadığı denetlenemedi (yedeğe göre değişen dosyalar hesaplanamadı) — tur bugünkü gibi sürüyor.",
      },
    });
    if (!t.held) return [...survived];
    const retry = await runLineMutations({
      projectRoot: this.state.project_root,
      testCmd,
      mutations: survived,
      runCmd: (c) => this.runCmdResult(c),
    });
    for (const a of retry.attempts) await this.recordProbeTrace("mutation-probe-attempt", `retry ${mutationAttemptDetail(a)}`);
    // Yeniden denemede sonuç vermeyen (değişmiş/geçersiz/hata) bozukluk "yakalandı" sayılmaz → kaçan sayılır (güvenli taraf).
    // Prompt 261: eşleşme bozukluğun kimliğiyle (aynı satırda iki ayrı kural olabilir: saklanan ve taze kaçan birlikte girer).
    return survived.filter((m) => {
      const a = retry.attempts.find((x) => mutationKey(x) === mutationKey(m));
      return !a || a.outcome !== "caught";
    });
  }

  /**
   * Prompt 161 + 208: kapı içi tek test turu (güçlendirme turu ve kabul ölçütü turu ortak). Gövde `runTestOnlyTurn`'de.
   * İnceleme bulgusu: kapı içi düzeltme kendi yedeğini geri alma noktası olarak KURAR (ilk kurulan kazanır). Bu tur yeni bir nokta
   * kurduysa tur bitince kaldırılır — ana geçişin sonraki bir düşüşü bu ara yedeğe dönmesin. Önceden kurulmuş bir nokta (düzeltme
   * dizisinin) varsa dokunulmaz.
   */
  private async testOnlyTurn(spec: TestOnlyTurnSpec): Promise<TestOnlyTurnOutcome> {
    const root = this.state.project_root;
    const rollbackBefore = peekRollback();
    try {
      return await runTestOnlyTurn(spec, {
        root,
        autofix: async (label, request) => {
          try {
            return await runGateAutofix(this.state, this.config, 8, label, request, undefined, {
              onBackend: (b) => {
                this.appFixBackend = b;
                if (this.userAborted) b.abort();
              },
            });
          } finally {
            this.appFixBackend = null;
          }
        },
        install: (edited) => installAfterFixIfNeeded(this.state, edited),
        aborted: () => this.userAborted,
        restore: (snap) => restoreSnapshot(snap, root).catch(() => false),
        changedSince: (snap) => changedFilesSinceFixSnapshot(root, snap),
        runSuite: (cmd) => this.runCmdResult(cmd),
        audit: (event, detail) => appendAudit(root, { ts: Date.now(), phase: 8, event, caller: "mycl-orchestrator", detail }),
        chat: (text) => emitChatMessage("system", text),
        markUnverified: () => {
          this.strengthenLeftUnverified = true;
        },
      });
    } finally {
      if (rollbackBefore === null && peekRollback() !== null) disarmRollback();
    }
  }

  /** Prompt 208: bu geçişte kabul ölçütü turu açıldı mı (geçiş başına bir tur). */
  private acTurnUsed = false;

  /**
   * Prompt 208: kapıyı TEK BAŞINA kanıtsız kabul ölçütü düşürüyorsa (karar saf `acCoverageTurnStep`'te) var olan kapı içi düzeltme
   * yolu bir kez denenir. Tur tutarsa kapı BAŞTAN ölçülür; geçerse yeni ölçü döner (Faz 8 aynı geçişte olağan geçiş gibi sürer).
   * Tutmazsa ya da kapı yine geçmezse turun değişikliği geri alınmıştır ve null döner — çağıran ilk ölçüyle bugünkü düşüş yolunu
   * izler (ileti, `lastFailReason`, devir kaydı turun olmadığı durumla aynı).
   */
  private async tryAcCoverageTurn(mg: TddGateMeasure): Promise<TddGateMeasure | null> {
    const budget = phaseBudgetExceededNow();
    const step = acCoverageTurnStep({
      cliMode: this.cliMode,
      isFixMode: this.isFixMode,
      acSource: mg.acSource,
      acIds: mg.acIds,
      uncovered: mg.acCov.uncovered,
      gate: mg.gate,
      finalSuiteRun: mg.finalSuiteRun,
      techDebtCount: mg.techDebtCount,
      reproOk: mg.repro.reproOk,
      testCmd: this.anchorCmd,
      alreadyUsed: this.acTurnUsed,
      userAborted: this.userAborted,
      budgetExceeded: budget ? { elapsedMs: budget.elapsedMs, budgetMs: budget.budgetMs } : null,
    });
    if (!step.run) {
      if (step.note) emitChatMessage("system", step.note);
      if (step.reason !== "kip ya da kaynak uygun degil" && step.reason !== "dusus nedeni yalniz kanitsiz olcut degil") {
        log.info("phase-8", "kabul olcutu turu acilmadi", { reason: step.reason });
      }
      return null;
    }
    this.acTurnUsed = true;
    const root = this.state.project_root;
    const audit = (event: string, detail: string) =>
      appendAudit(root, { ts: Date.now(), phase: 8, event, caller: "mycl-orchestrator", detail: detail.slice(0, 300) });
    const records = await readSpecForGate(this.state)
      .then((md) => parseAcRecords(md))
      .catch(() => [] as ReturnType<typeof parseAcRecords>);
    const uncovered = mg.acCov.uncovered.map((id) => ({ id, text: records.find((r) => r.id === id)?.statement || "(criterion text not found in spec)" }));
    const ids = uncovered.map((u) => u.id).join(", ");
    await audit(AC_COVERAGE_TURN_EVENT, ids);
    emitChatMessage(
      "system",
      `🔧 Faz 8: kapıyı yalnız testsiz kabul ölçütü düşürüyor (${ids}) — düşüş yerine fazın içinde tek düzeltme turu deniyorum (test adı ya da kısa test; üretim koduna dokunulmaz).`,
    );
    const r = await acCoverageTurnFlow({
      turn: () =>
        this.testOnlyTurn({
          gateLabel: "Faz 8 acceptance-criteria coverage (AC→test)",
          request: acCoverageFixRequest({ uncovered, reason: mg.gate.reasons.join("; ") }),
          testCmd: this.anchorCmd!,
          auditName: "acceptance-criteria test turn",
          brokeSuiteTrace: "takimi kirdi, geri alindi",
          trace: (kind, detail) => audit(AC_COVERAGE_TURN_RESULT_EVENT, `${kind}: ${detail}`),
          chat: {
            notHeldNotRestored: "🔴 Tutmayan kabul ölçütü turunun değişikliği geri ALINAMADI — test takımı doğrulanmamış değişiklik içeriyor olabilir.",
            brokeSuite: (restored) =>
              restored
                ? "⚠️ Kabul ölçütü turu test takımını kırdı — turun değişikliği geri alındı."
                : "🔴 Kabul ölçütü turu test takımını kırdı ve değişiklik geri ALINAMADI — test takımı şu an kırmızı olabilir.",
            prodChanged: (names, restored) =>
              restored
                ? `⚠️ Kabul ölçütü turu üretim kodunu değiştirdi (${names}) — tur reddedildi ve geri alındı.`
                : `🔴 Kabul ölçütü turu üretim kodunu değiştirdi (${names}) ve değişiklik geri ALINAMADI — test takımı doğrulanmamış değişiklik içeriyor olabilir.`,
            prodUnverified:
              "ℹ️ Kabul ölçütü turunun üretim koduna dokunup dokunmadığı denetlenemedi (yedeğe göre değişen dosyalar hesaplanamadı) — tur sürüyor.",
          },
        }),
      remeasure: async () => {
        const m = await this.measureTddGate(this.state.iteration_count ?? 1);
        return m.suiteExecutionFailed ? null : m;
      },
      restore: (snap) => restoreSnapshot(snap, root).catch(() => false),
    });
    if (r.kind === "passed") {
      await audit(AC_COVERAGE_TURN_RESULT_EVENT, `held: gate passes (${r.measured.gate.measureText})`);
      emitChatMessage("system", "✅ Faz 8: kabul ölçütü turundan sonra kapı baştan ölçüldü ve geçti — faz sürüyor.");
      return r.measured;
    }
    if (r.kind === "still-failing") {
      await audit(AC_COVERAGE_TURN_RESULT_EVENT, `not-held: gate still fails after the turn${r.restored ? ", geri alindi" : ", GERI ALINAMADI"}`);
      if (!r.restored) {
        await audit("tdd-unverified", "acceptance-criteria test turn: gate still failed and the turn could not be reverted — suite state unverified");
        emitChatMessage("system", "🔴 Kabul ölçütü turundan sonra kapı yine geçmedi ve turun değişikliği geri ALINAMADI — test takımı doğrulanmamış değişiklik içeriyor olabilir.");
        return null;
      }
    }
    emitChatMessage("system", "↩️ Faz 8: kabul ölçütü turu kapıyı geçirmedi (değişikliği geri alındı) — kapı düşüşü bugünkü yoldan ilerliyor.");
    return null;
  }

  /**
   * Bağımsız düşman-test yazarı (Özellik #2): kodu yazandan AYRI ajan kodu kırmaya çalışır (taraflı-test riski).
   * ZAMAN-KAYBI PLANI (YZLLM 2026-07-07): bayrakla kapatılabilir (default AÇIK). Kapalı = "hızlı mod" — 2. tam
   * ajan koşmaz (kuyruğu kısaltır; güven-sağlamlaştırma güvencesi düşer). Anchor + mutation-probe yine korunur.
   *
   * 2026-11-28: düzeltme kipinde (risk/hata düzeltmesi) KOŞMAZ — yalnız ana geçiş; gerekçe fonksiyonun başında.
   *
   * 2026-09-10: mutasyon probunun İÇİNDEN çıkarıldı. Orada olduğu için, probun aday dosya bulamayıp
   * sessizce dönmesi bu mekanizmayı da öldürüyordu — oysa düşman testinin değişen dosya listesiyle
   * hiçbir ilgisi yok. Adli denetim, ikisinin de aylardır hiç koşmadığını kanıtladı.
   */
  /**
   * Güven katmanının denetim izi. AD: `-fail`/`-skipped` sonekiyle BİTMEZ — o sonekler hüküm
   * makinesinde anlam taşıyor (gate başarısızlığı / güvenlik atlaması) ve buradaki tanı olayları
   * hükmü etkilememeli. Kapı artık "son TEST SONUCU"na baktığı için bu olaylar onu düşürmez.
   */
  private async recordProbeTrace(event: string, detail: string): Promise<void> {
    await appendAudit(this.state.project_root, {
      ts: Date.now(),
      phase: 8,
      event,
      caller: "mycl-orchestrator",
      detail: detail.slice(0, 200),
    }).catch((e: unknown) => log.warn("phase-8", "guven katmani izi yazilamadi", e));
  }

  private async runIndependentAdversarialTest(suiteCmd: string): Promise<void> {
    // 2026-11-28 (danışman kararı, koşu 37): YALNIZ ana geçişte. Risk ve hata düzeltme geçişleri de Faz 8 yeşili
    // üretir; orada koşan yazar projeye kırmızı test bırakıyordu, sonraki geçişler onu "önceden kırık" sayıyor,
    // Faz 14 mutlak koşunca düşüyordu. Ana geçişte bulunan ihlal Faz 9 risk incelemesinden ÖNCE görünür.
    if (this.isFixMode) {
      await this.recordProbeTrace("adversarial-test-not-run", "duzeltme gecisi (yalniz ana Faz 8 gecisinde kosar)");
      emitChatMessage("system", "ℹ️ Bağımsız düşman testi düzeltme geçişinde koşmaz; yalnız ana Faz 8 geçişinde koşar.");
      return;
    }
    if (this.config.features.adversarial_tester !== false) {
      // Sonuç TÜKETİLİR (sessiz-fallback denetimi): eskiden dönüş atılıyor, yalnız fırlatılan hata log'a düşüyordu →
      // ajan koşup verdict üretemezse (ran:false) "başlıyor" mesajından sonra SESSİZLİK → güven katmanı sessizce çöker,
      // "yeşil" hüküm ayakta kalır. ran:false → GÖRÜNÜR + audit (KATI#4). ran:true kendi görünür çıktısını verir.
      // Prompt 74: ajandan ÖNCE proje dosya listesi (karalama temizliği "önce yoktu" kararını buna göre verir).
      const filesBefore = await listProjectFilesStrict(this.state.project_root);
      // Prompt 221: çağrı sırasında projede beliren test dosyaları (karalama temizliğinin ölçüsü) yazma araçlarının listesine eklenir
      // (`withFileStateTests`); `.mycl` okuyan dosya ayıklaması ve kırmızı test kaydı kabukla yazılan testi de görür.
      const adv = await runAdversarialTester(this.state, this.config, suiteCmd).catch((e: unknown): AdversarialResult => {
        log.warn("phase-8", "adversarial tester failed", e);
        return { ran: false, note: `hata: ${String(e).slice(0, 120)}` };
      }).then((r) => this.withFileStateTests(r, filesBefore));
      // Takım koşusundan (prompt 68) ÖNCE: ajanın bıraktığı test dışı karalama dosyaları kaldırılır, takım temiz projeyi ölçer.
      // Ajan koşup yarıda kalsa da (ran:false) bıraktığı dosyalar temizlenir.
      // Prompt 218 C: MyCL'in kayıtlarını (`.mycl/`) okuyan yeni test dosyası da geçersiz test sayılıp aynı adımda kaldırılır.
      await this.removeAdversarialScratch(
        filesBefore,
        attemptedRemovals(adv.bashCommands ?? [], this.state.project_root),
        await adversarialMyclReaders(this.state.project_root, adv.writtenFiles ?? []),
      );
      await this.recordProbeTrace(
        adv.ran ? "adversarial-test-ran" : "adversarial-test-not-run",
        // Prompt 248: süre ve araç sayısı (ajan çağrısı koştuysa).
        `${adv.ran ? "bagimsiz dusman testi kostu" : adv.note}${adversarialTimingDetail(adv)}`,
      );
      if (adv.ran) await this.checkSuiteAfterAdversarial(suiteCmd, adv, filesBefore);
      if (!adv.ran) {
        // audit event YAZILMAZ (yukarıdaki !checked ile aynı gerekçe: tdd-green sonrası phase-8 tanı-event'i gate'i kırar).
        // Görünürlük chat mesajıyla (KATI#4). API-modda adversarial CLI gerektirir → ran:false yaygın; sessiz kalmasın.
        emitChatMessage(
          "system",
          `ℹ️ Bağımsız düşman testi KOŞMADI (${adv.note}) — kod bağımsız bir kırma denemesiyle bu koşuda doğrulanmadı.`,
        );
      }
    } else {
      await this.recordProbeTrace("adversarial-test-not-run", "kullanici bayragi kapali (hizli mod)");
      emitChatMessage("system", "⏭️ Düşman testi kapalı (hızlı mod) — atlandı (anchor + mutasyon-probu yine koşuyor).");
    }
  }

  /**
   * Prompt 221: düşman testi çağrısından önceki ve sonraki proje dosya listesi (karalama temizliğinin ölçüsü) → çağrı sırasında
   * eklenen ve `Write`/`Edit` listesinde olmayan test dosyaları (`adversarialFileStateTests`) sonuca eklenir; bulunursa denetim
   * kaydına tek satır. Liste alınamazsa görünür not, sonuç bugünkü gibi (yalnız yazma araçlarının listesi).
   */
  private async withFileStateTests(adv: AdversarialResult, filesBefore: string[] | null): Promise<AdversarialResult> {
    const root = this.state.project_root;
    const after = await listProjectFilesStrict(root);
    if (filesBefore === null || after === null) {
      emitChatMessage(
        "system",
        "ℹ️ Düşman testi sırasında eklenen test dosyaları dosya durumundan ölçülemedi (proje dosya listesi alınamadı) — yalnız yazma araçlarının listesi kullanılıyor.",
      );
      return adv;
    }
    const extra = adversarialFileStateTests(filesBefore, after, adv.writtenFiles ?? [], root);
    if (extra.length === 0) return adv;
    await appendAudit(root, {
      ts: Date.now(),
      phase: 8,
      event: ADVERSARIAL_FILE_STATE_EVENT,
      caller: "mycl-orchestrator",
      detail: `files=${extra.length} yazma_araci=${(adv.writtenFiles ?? []).length} | ${extra.slice(0, 8).join(", ")}${extra.length > 8 ? ` (+${extra.length - 8})` : ""}`.slice(0, 300),
    }).catch((e: unknown) => log.warn("phase-8", "düşman testi dosya durumu izi yazılamadı", e));
    return { ...adv, writtenFiles: [...(adv.writtenFiles ?? []), ...extra] };
  }

  /**
   * Prompt 74: düşman testi ajanının projeye bıraktığı ve kendisinin silmeye çalıştığı YENİ dosyaları kaldır (karar saf
   * `adversarialScratchStep`'te). Yalnız normal dosya ve proje içi gerçek yol; her kaldırma denetim kaydına ve sohbete düşer.
   * Kaldırılamayan ya da güvenli bulunmayan durum görünür yazılır (sessiz atlama yok); Faz 8 kapısını düşürmez.
   *
   * Prompt 218 C: ajanın yazdığı ve MyCL'in kayıtlarını (`.mycl/`) okuyan dosyalar geçersiz testtir (ajanlar oraya yazamaz, test
   * hiç düzeltilemez). Aynı güvenlik kuralıyla (yalnız ajandan önce OLMAYAN dosya) kaldırılır; önceden var olan ya da temizliği
   * güvensiz olan görünür uyarıyla kalır. Okuyucu yoksa adım bugünküyle aynı.
   */
  private async removeAdversarialScratch(
    filesBefore: string[] | null,
    attempted: string[],
    myclReaders: readonly string[] = [],
  ): Promise<void> {
    const root = this.state.project_root;
    // ajan proje dosyası silmeye çalışmadı ve `.mycl/` okuyan dosya yazmadı → temizlenecek bir şey yok
    if (attempted.length === 0 && myclReaders.length === 0) return;
    const readers = new Set(myclReaders);
    const step = adversarialScratchStep(filesBefore, await listProjectFilesStrict(root), [...attempted, ...myclReaders]);
    const audit = (event: string, detail: string) =>
      appendAudit(root, { ts: Date.now(), phase: 8, event, caller: "mycl-orchestrator", detail: detail.slice(0, 300) }).catch(
        (e: unknown) => log.warn("phase-8", "karalama temizliği izi yazılamadı", e),
      );
    const kept = myclReaders.filter((f) => step.kind !== "remove" || !step.files.includes(f));
    if (kept.length > 0) {
      await audit("adversarial-invalid-test-kept", kept.join(", "));
      emitChatMessage(
        "system",
        `⚠️ Düşman testinin yazdığı şu dosyalar MyCL'in kendi kayıtlarını (.mycl/) okuyor ama kaldırılmadı (ajandan önce vardı ya da temizlik güvenli değil): ${kept.join(", ")}. ` +
          "Ajanlar .mycl/ klasörüne yazamadığı için bu testler düzeltilemez; Faz 9 ya da sen ele alın.",
      );
    }
    if (step.kind === "none") return;
    if (step.kind === "skip") {
      if (attempted.length === 0) return; // karalama beyanı yok; kalan okuyucular yukarıda görünür yazıldı
      await audit("adversarial-scratch-skipped", step.reason);
      emitChatMessage("system", `⚠️ Düşman testi karalama temizliği yapılmadı (${step.reason}) — ajanın silmeye çalıştığı dosyalar projede kalmış olabilir.`);
      return;
    }
    const { lstat, realpath, rm } = await import("node:fs/promises");
    const realRoot = await realpath(root).catch(() => null);
    const removed: string[] = [];
    const failed: string[] = [];
    for (const rel of step.files) {
      const abs = join(root, rel);
      try {
        const st = await lstat(abs);
        const real = await realpath(abs);
        if (!st.isFile() || realRoot === null || !real.startsWith(realRoot + "/")) {
          failed.push(`${rel} (normal proje dosyası değil)`);
          continue;
        }
        await rm(abs);
        removed.push(rel);
        await audit(readers.has(rel) ? "adversarial-invalid-test-removed" : "adversarial-scratch-removed", rel);
      } catch (e) {
        failed.push(`${rel} (${(e as { code?: string }).code ?? "hata"})`);
      }
    }
    const removedScratch = removed.filter((f) => !readers.has(f));
    const removedReaders = removed.filter((f) => readers.has(f));
    if (removedScratch.length > 0) {
      emitChatMessage(
        "system",
        `🧹 Düşman testi ajanı projeye ${removedScratch.length} karalama dosyası bırakmıştı (kendisi silmeye çalıştı, rm yasak); ajandan önce yoktular, kaldırdım: ${removedScratch.join(", ")}.`,
      );
    }
    if (removedReaders.length > 0) {
      emitChatMessage(
        "system",
        `🧹 Düşman testi ajanının yazdığı ${removedReaders.length} test dosyası MyCL'in kendi kayıtlarını (.mycl/) okuyordu: ${removedReaders.join(", ")}. ` +
          "Ajanlar .mycl/ klasörüne yazamadığı için bu test hiç düzeltilemez; geçersiz test sayıp dosyayı kaldırdım (içindeki öteki düşman testleri de gitti).",
      );
    }
    if (failed.length > 0) {
      await audit("adversarial-scratch-skipped", `not removed: ${failed.join("; ")}`);
      emitChatMessage("system", `⚠️ Düşman testinin bıraktığı şu dosyalar kaldırılamadı: ${failed.join("; ")}.`);
    }
  }

  /**
   * Prompt 68 (koşu 58): düşman testi ajanından sonra MyCL tam takımı (çapayla aynı komut) KENDİSİ koşar. Ajan "ihlal yok"
   * dese bile yazdığı testler kırmızıysa bu bir bulgudur: `adversarial-test-fail` (MyCL gözlemi) + görünür ileti; Faz 9 ele
   * alır. Faz 8 kapısının son test sonucuna (`tdd-*`) DOKUNMAZ (çapa yeşildi; bulgunun yeri Faz 9).
   */
  private async checkSuiteAfterAdversarial(suiteCmd: string, adv: AdversarialResult, filesBefore: readonly string[] | null): Promise<void> {
    const res = await this.runCmdResult(suiteCmd);
    if (testRunnerMissing(suiteCmd, res) || isSpawnEnvFailure(res)) {
      log.warn("phase-8", "düşman testi sonrası takım koşulamadı", { cmd: suiteCmd.slice(0, 60), code: res.code });
      emitChatMessage("system", `ℹ️ Düşman testinden sonra test takımı koşulamadı (\`${suiteCmd.slice(0, 60)}\`) — ajanın beyanı ölçülemedi.`);
      await this.recordAdversarialRedTests(suiteCmd, null, adv, filesBefore); // prompt 189 A2: küme bilinmiyor → kanıtla kapanış olmaz
      return;
    }
    // Prompt 115: düşman testinin bıraktığı kırıklar (hüküm türünden bağımsız) uygulama düzeltmesinin temelidir.
    this.postAdversarialFailures = postAdversarialFailures(res.code, `${res.stdout}\n${res.stderr}`);
    // Prompt 189 A2: kırıklar Faz 9 dağıtımının okuyacağı yere (yeşil → boş küme; ayrıştırılamayan kırmızı → bilinmiyor).
    await this.recordAdversarialRedTests(
      suiteCmd,
      res.code === 0 ? [] : this.postAdversarialFailures ? [...this.postAdversarialFailures] : null,
      adv,
      filesBefore,
    );
    const v = adversarialSuiteVerdict({
      claimedBroke: adv.broke === true,
      suiteCode: res.code,
      failures: [...parseFailures(`${res.stdout}\n${res.stderr}`)],
    });
    log.info("phase-8", "düşman testi sonrası takım", { kind: v.kind, code: res.code });
    if (v.kind !== "contradiction") return;
    await appendAudit(this.state.project_root, {
      ts: Date.now(),
      phase: 8,
      event: "adversarial-test-fail",
      caller: "mycl-orchestrator",
      detail: v.detail.slice(0, 300),
    }).catch((e: unknown) => log.warn("phase-8", "adversarial-test-fail yazılamadı", e));
    emitChatMessage("system", v.message);
  }

  /**
   * Prompt 189 A2: düşman testinden hemen sonraki takım koşusunun kırıkları ve ajanın (karalama temizliğinden sonra) diskte duran
   * dosyaları yinelemenin denetim kaydına. Bugün bu küme yalnız bu nesnede duruyordu; Faz 9 dağıtımı kanıtla kapanışta okur.
   */
  private async recordAdversarialRedTests(
    cmd: string,
    failures: string[] | null,
    adv: AdversarialResult,
    filesBefore: readonly string[] | null,
  ): Promise<void> {
    const root = this.state.project_root;
    const files = adversarialProjectFiles(adv.writtenFiles ?? [], root).filter((f) => existsSync(join(root, f)));
    // Prompt 252: ajandan önce olmayan dosyalar (çürütülen bulgunun testi yalnız bunlardan kaldırılabilir).
    const before = filesBefore ? new Set(filesBefore) : null;
    const created = before ? files.filter((f) => !before.has(f)) : undefined;
    await appendAudit(root, {
      ts: Date.now(),
      phase: 8,
      event: ADVERSARIAL_RED_TESTS_EVENT,
      caller: "mycl-orchestrator",
      detail: adversarialRedTestsDetail({ cmd, failures, files, ...(created ? { created } : {}) }),
    }).catch((e: unknown) => log.warn("phase-8", "adversarial-red-tests yazılamadı", e));
  }

  /**
   * Komutu çalıştır, {code, stdout, stderr} döndür (mechanical-runner.execCmd
   * deseni). Güvenlik: env safeEnv() allowlist + LC_ALL=C (mekanik fazlarla aynı
   * disiplin). Hata → exit code (sayı değilse 1).
   */
  private async runCmdResult(
    cmd: string,
  ): Promise<{ code: number; stdout: string; stderr: string }> {
    try {
      const { stdout, stderr } = await execAsync(cmd, {
        cwd: this.state.project_root,
        timeout: 300_000,
        maxBuffer: 8 * 1024 * 1024,
        env: { ...safeEnv(), LC_ALL: "C" },
      });
      return { code: 0, stdout: String(stdout), stderr: String(stderr) };
    } catch (err) {
      const e = err as NodeJS.ErrnoException & {
        code?: number;
        stdout?: string;
        stderr?: string;
      };
      return {
        code: typeof e.code === "number" ? e.code : 1,
        stdout: String(e.stdout ?? ""),
        stderr: String(e.stderr ?? e.message ?? ""),
      };
    }
  }

  // Davranış-onay kapısı gözlemci ağı: kullanıcının REDDETTİĞİ ("dokunma") davranışların dosyalarına yazma
  // girişimini GÖRÜNÜR `behavior-consent-violation` audit'i olarak işaretle. BİRİNCİL savunma initialMessage
  // talimatıdır (dosya-yasağı davranış-onayını zorlayamaz — bir dosya hem onaylı hem reddedilmiş davranış
  // taşıyabilir, mahkeme bulgusu #1); bu yalnız kemer-üstü-kayış tespit. Yol listesi boşsa (çözülemediyse) no-op.
  private checkConsentViolation(
    path: string,
    audits: Array<{ event: string; detail?: string }>,
  ): void {
    const noPaths = this.state.behavior_consent_no_paths;
    if (!noPaths || noPaths.length === 0 || !path) return;
    if (noPaths.some((p) => path === p || path.endsWith("/" + p) || path.endsWith(p))) {
      audits.push({ event: "behavior-consent-violation", detail: path });
      emitChatMessage(
        "system",
        `⚠️ Kullanıcının onaylamadığı bir davranışın dosyasına yazma girişimi: ${path} — bu davranış değiştirilmemeliydi.`,
      );
    }
  }

  // YABANCI proje (Layer B): entegrasyon-baseline'ına göre onaysız regresyon YÜZEYİ. Bloke DEĞİL — yalnız
  // görünür kıl (kullanıcı istediyse sorun yok, istemediyse geri alır). Deterministik; baseline güvenilmezse
  // (testCmd null) sessizce atlar (verifyNoUnconsentedRegression reliable:false döner). MyCL projelerinde no-op.
  private async surfaceForeignBaselineRegression(afterOutput: string): Promise<void> {
    if (this.state.origin !== "foreign") return;
    const baseline = await readBehaviorBaseline(this.state.project_root).catch(() => null);
    const { reliable, regressed } = verifyNoUnconsentedRegression(baseline, afterOutput);
    if (!reliable || regressed.length === 0 || !baseline) return;
    await appendAudit(this.state.project_root, {
      ts: Date.now(),
      phase: 8,
      event: "behavior-baseline-regression",
      caller: "mycl-orchestrator",
      detail: `${regressed.length} test bu iterasyonda düştü: ${regressed.slice(0, 5).join(" | ").slice(0, 200)}`,
    });
    // İfade (mahkeme #3): "önceden GEÇEN" YANLIŞ olabilir — onboarding sonrası eklenmiş bir test de olabilir.
    // Doğru ve güvenli: "bu iterasyondan önce başarısız OLMAYAN" (hem geçiyordu hem henüz yoktu durumunu kapsar).
    emitChatMessage(
      "system",
      `⚠️ **Var olan davranış değişti** — bu iterasyondan önce başarısız OLMAYAN ${regressed.length} test şimdi düşüyor:\n` +
        regressed.slice(0, 8).map((t) => `• ${t}`).join("\n") +
        "\n\nBunu istediysen sorun yok. İstemediysen bu iterasyonun değişikliğini gözden geçir/geri al. " +
        "(Bloke etmedim — yalnız görünür kıldım; yabancı projede sessiz davranış değişimini önlemek için.)",
    );
    // Yüzeye çıkan regresyonu baseline'a KABUL ET (mahkeme #2) → aynı kırık sonraki gap görevlerinde
    // tekrar tekrar bayrak çekmesin; yalnız YENİ kırılmalar bir daha bildirilir.
    await acceptRegressionsIntoBaseline(this.state.project_root, baseline, regressed).catch((e) =>
      log.warn("phase-8", "baseline'a regresyon kabulü yazılamadı", e),
    );
  }

  private async observeTool(ctx: {
    tool_use: { name: string; input: Record<string, unknown> };
    result: { is_error: boolean };
  }): Promise<void> {
    const { name, input } = ctx.tool_use;
    const is_error = ctx.result.is_error;
    const audits: Array<{ event: string; detail?: string }> = [];
    if (name === "Write") {
      const path = String(input.file_path ?? input.path ?? "");
      if (!is_error) {
        this.checkConsentViolation(path, audits);
        if (isTestPath(path)) audits.push({ event: "tdd-test-write", detail: path });
        else if (isProdPath(path)) {
          // Teknik borç taraması burada DEĞİL, kapı anında (2026-11-28); bu kayıt kapının tarama kapsamıdır.
          audits.push({ event: "tdd-prod-write", detail: path });
        }
        // BDD dış döngü görünür artefaktı — GATE DEĞİL, yalnız görünürlük (Faz 9 yumuşak
        // inceleme + audit izi). required_audits/gate'e eklenmez (yalnızca refactor/doküman
        // iterasyonunda .feature yokluğu yanlış başarısızlık üretmesin — belgelenmiş #1 stall-loop tehlikesi).
        else if (isFeatureFile(path)) audits.push({ event: "bdd-scenario-write", detail: path });
      }
    } else if (name === "Edit" || name === "MultiEdit") {
      if (!is_error) {
        const path = String(input.file_path ?? input.path ?? "");
        this.checkConsentViolation(path, audits);
        audits.push({ event: "code-edit", detail: path });
        // Teknik borç taraması burada DEĞİL, kapı anında (2026-11-28): CLI kipinde bu gözlemci eskiden araç koşmadan
        // çağrılıyordu (prompt 218 D'den beri yazma araçlarında aracın sonucuyla); kapı anındaki tarama dosyanın son hâlini
        // okur. `code-edit` kaydı kapının tarama kapsamıdır.
        // Mevcut bir `.feature`'ı Edit ile güncelleme de BDD görünürlük izi bırakır
        // (Write dalıyla simetri — sinyal sessizce kaybolmasın). GATE DEĞİL.
        if (isFeatureFile(path)) audits.push({ event: "bdd-scenario-write", detail: path });
      }
    } else if (name === "Bash") {
      const cmd = String(input.command ?? "");
      if (isTestCommand(cmd)) {
        if (this.cliMode) {
          // CLI: gözlemci araç sonucu gelmeden çağrılır (is_error burada hep false). Yeşil MYCL_TEST_RESULT işaretinden
          // (recordTestResult), kırmızı ayrıca çıktı gözleminden (createCodegenBackend'e verilen onToolResult, prompt 56) gelir; burada yalnız
          // komutu sakla — MyCL anchor'da bu komutu KENDİ koşar (otoriter final).
          // Prompt 84: ilk test parçasının sonunda kesilmiş biçim (ardından gelen boru atılır → çıkış kodu testin).
          this.lastTestCmd = anchorTestCommand(cmd) ?? cmd;
        } else {
          audits.push({
            event: is_error ? "tdd-red" : "tdd-green",
            detail: cmd.slice(0, 100),
          });
        }
      }
    }
    for (const a of audits) {
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 8,
        event: a.event,
        caller: "mycl-orchestrator",
        detail: a.detail,
      });
      log.info("audit-observer", "phase-8 audit", a);
    }
  }

  /**
   * Kapı anındaki teknik borç taramasını denetime ve kalıcı kabul deposuna yazar (2026-11-28; tek kaynak).
   * Olay adları değişmedi (`layer-cost-report.ts` okuyor): temiz dosya → `tdd-tech-debt-clean` (detay: yol),
   * her bulgu → `tdd-tech-debt-detected` (detay: `yol:satır [kural] `metin``). Depo bu taramayla BAŞTAN dolar —
   * kalıcı kabul yalnız bu kapının gördüğü bulguları yazar.
   */
  /**
   * Prompt 221: borç taramasına dosya durumundan eklenecek üretim dosyaları — bu istekte (istek tabanından beri) eklenen ya da
   * değişen, çalışan üretim kodu (`isRuntimeProdFile`: kök derleme ve test ayarı hariç; MyCL'in yazdığı ayarlar iş sayılmaz) ve
   * Faz 8 yazma olaylarında olmayanlar. Bulunursa denetim kaydına tek satır (sessiz düzeltme yok). Taban yoksa ya da okunamazsa boş
   * liste: tarama bugünkü olay listesiyle koşar, neden görünür yazılır (`requestChangedFiles`, istek başına bir kez).
   */
  private async debtScopeFromFileState(touched: readonly string[]): Promise<string[]> {
    const root = this.state.project_root;
    const files = await requestChangedFiles(this.state);
    if (files === null) return [];
    const seen = new Set(touched.map((p) => (isAbsolute(p) ? p : join(root, p))));
    const extra = gateDebtFileStateExtras(files).filter((f) => !seen.has(join(root, f)));
    if (extra.length > 0) {
      await appendAudit(root, {
        ts: Date.now(),
        phase: 8,
        event: TECH_DEBT_FILE_STATE_EVENT,
        caller: "mycl-orchestrator",
        detail: `files=${extra.length} faz8_yazma_kaydi=${touched.length} | ${extra.slice(0, 8).join(", ")}${extra.length > 8 ? ` (+${extra.length - 8})` : ""}`.slice(0, 300),
      }).catch((e: unknown) => log.warn("phase-8", "borç taraması dosya durumu izi yazılamadı", e));
    }
    return extra;
  }

  private async auditGateTechDebt(scan: GateTechDebtScan): Promise<void> {
    const root = this.state.project_root;
    resetLastTechDebtFindings(root);
    for (const f of scan.store) updateLastTechDebtFindings(root, f.rel, f.findings);
    for (const p of scan.cleanPaths) {
      await appendAudit(root, { ts: Date.now(), phase: 8, event: "tdd-tech-debt-clean", caller: "mycl-orchestrator", detail: p });
    }
    for (const f of scan.findings) {
      await appendAudit(root, {
        ts: Date.now(),
        phase: 8,
        event: "tdd-tech-debt-detected",
        caller: "mycl-orchestrator",
        detail: formatGateDebtFinding(f).slice(0, 300),
      });
    }
    if (scan.findings.length > 0) {
      emitChatMessage(
        "system",
        `⚠️ Faz 8 teknik borç: ${scan.debtPaths.length} dosyada ${scan.findings.length} bulgu — ` +
          scan.findings.slice(0, 3).map(formatGateDebtFinding).join("; ") +
          (scan.findings.length > 3 ? ` (+${scan.findings.length - 3} bulgu daha)` : "") +
          `. Sıfır teknik borç ilkesi: temizle.`,
      );
      log.warn("phase-8", "tech debt detected", { files: scan.debtPaths.length, count: scan.findings.length });
    }
  }
}
