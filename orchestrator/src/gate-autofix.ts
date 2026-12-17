// gate-autofix — auto-düzeltilebilir mekanik gate'lerin (lint vb.) KENDİ İÇİNDE düzeltmesi.
//
// YZLLM (2026-06-10): "lint ayrı bir faz; o faza gelince ÇALIŞMASI (düzeltip geçmesi) gerekiyordu." Sorun: lint
// fazının tek otomatik silahı `eslint --fix` ve o `no-unused-vars` gibi şeyleri SİLMEZ → faz fail olup 1 satırlık
// işi debug→Faz 8 codegen döngüsüne atıyordu (orantısız). Çözüm: deterministik fix_cmd yetmezse, fazın İÇİNDE,
// TAM o hatalara odaklı MİNİMAL bir düzeltme yap (Edit) + caller gate'i yeniden koşar. Backend-aware
// (createCodegenBackend → cli/api). Yalnız bildirilen hataları düzeltir; refactor/davranış değişikliği YOK.

import { createCodegenBackend } from "./codegen/backend.js";
import { SUPPRESSION_FIX_GUIDANCE } from "./agent-language.js";
import { TOOLS_CODEGEN, type ToolContext } from "./tool-handlers.js";
import type { ToolDef } from "./claude-api.js";
import { emitChatMessage } from "./ipc.js";
import { log } from "./logger.js";
import { buildProjectFacts } from "./project-facts.js";
import { changedFilesVsSnapshot, readSnapshotFile, restoreSnapshotWithReport, snapshotBeforeAutofix, type FixSnapshot } from "./fix-snapshot.js";
import { getChangedFiles, isExcludedScopePath, readFileAtRef, statusChangesSinceIterationBase, type StatusChange } from "./git.js";
import { resolveWorkBase } from "./fix/scope.js";
import { requestIdentityOf } from "./resume-decision.js";
import {
  approvedOldTestLosses,
  askOldTestChangesConsent,
  askRuleSuppressionConsent,
  recordRuleSuppressionApproval,
} from "./behavior-consent-gate.js";
import { appendBehaviorConsent, parseAcRecords, specRemovalPriorStatement } from "./behavior-consent.js";
import { readApprovedSpec } from "./phase-artifacts.js";
import { fmtMin, phaseBudgetExceededNow } from "./phase-budget.js";
import { hasSourceExt, inNonSourceDir, isBuildConfigFile, isTestPath, MYCL_E2E_DIR } from "./file-classify.js";
import { appendAudit, readAuditLog } from "./audit.js";
import type { MyclConfig } from "./config.js";
import type { AuditEvent, PhaseId, State } from "./types.js";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { existsSync } from "node:fs";
import { lstat, mkdir, mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import {
  bracketEnd,
  PLANNED_DELETE_EVENT,
  planDeleteCoveredLines,
  specRemovalCoveredLines,
  structurePlanDeletedPath,
  supersededVerifyBlocks,
  supersededVerifySection,
} from "./planned-deletion.js";
import { sealedStructurePlan } from "./structure-plan.js";
import { managedAppInstruction } from "./tool-policy.js";
import { E2E_UNIQUE_DATA_RULES, e2eContractFor, isMyclScaffoldContent, isPristineMyclScaffold, MYCL_GENERATED_E2E_MARK, verifySpecLabel } from "./playwright-setup.js";
import { managedAppUrl } from "./process-utils.js";
import { loadProfile, resolveCommand, type ProfileCommandKey } from "./profile-loader.js";
import { appliedPrototypeReader, DENY_SEGMENTS } from "./prototype-cache.js";
import { isStubGateCommand, scanFilesForSecurity } from "./base/mechanical-runner.js";
import { requestedChangesContextForAgent } from "./phase-3.js";
import { salientInstallError, tryInstallDeps } from "./service-provision.js";
import { selectModelForTask } from "./model-catalog.js";

/** Düzeltmenin sonucu: koştu mu + ajanın düzenlediği dosyalar (code-edit kayıtlarıyla aynı kaynak). */
export interface GateAutofixResult {
  ran: boolean;
  editedFiles: string[];
  /** Düzeltmeden ÖNCE alınan yedek (prompt 49: tutmayan mahkeme yönlendirmeli deneme bununla geri alınır). */
  snapshot?: FixSnapshot;
  /** Prompt 145: düzeltme test düzeneğini gevşettiği için REDDEDİLDİ (`ran` false). */
  loosened?: string[];
  /** Prompt 145: reddedilen düzeltmenin değişikliği geri alındı mı (yedek yok ya da geri yükleme düştüyse false). */
  loosenedRestored?: boolean;
  /** Prompt 174 B: düzeltme bu istekten önce var olan testin beklentisini değiştirdiği için REDDEDİLDİ (`ran` false; gerekçeler). */
  oldTestRefused?: string[];
  /** Prompt 174 B: reddedilen düzeltmenin değişikliği geri alındı mı. */
  oldTestRestored?: boolean;
  /** Prompt 175: düzeltme kural susturma işareti eklediği için REDDEDİLDİ (`ran` false; gerekçeler). */
  suppressionRefused?: string[];
  /** Prompt 175: reddedilen düzeltmenin değişikliği geri alındı mı. */
  suppressionRestored?: boolean;
  /** Prompt 176 B: düzeltme ölçü ayarını gevşettiği için REDDEDİLDİ (`ran` false; gerekçeler). Onay yolu yok. */
  configRefused?: string[];
  /** Prompt 176 B: reddedilen düzeltmenin değişikliği geri alındı mı. */
  configRestored?: boolean;
  /** Prompt 146: fazın süre bütçesi aşıldığı için düzeltme BAŞLATILMADI (`ran` false; kapı düşmüş kalır, failPhase dürüst düşürür). */
  budgetExceeded?: boolean;
  /**
   * Prompt 221: kabul edilen düzeltmenin yedeğe göre değiştirdiği ve Edit kaydında olmayan dosyalar (`fixFileStateExtras`: Write ya da
   * kabuk komutuyla yazılan kaynak dosyası, kök ayarı, bağımlılık bildirimi). Kurulum, uygulamayı yeniden başlatma ve geç düzeltme
   * kararları `fixChangedFiles` ile ikisinin birleşimini okur.
   */
  fileStateFiles?: string[];
}

/** Prompt 221: kurulum, yeniden başlatma ve geç düzeltme kararlarının listesi — Edit kaydı ∪ dosya durumu (bütünlük denetimi gibi). */
export function fixChangedFiles(fix: Pick<GateAutofixResult, "editedFiles" | "fileStateFiles">): string[] {
  return fix.fileStateFiles?.length ? [...fix.editedFiles, ...fix.fileStateFiles] : fix.editedFiles;
}

/** Prompt 221: düzeltmede dosya durumundan bulunan dosyaların denetim olayı (ayrıntı: faz, sayı ve ilk yollar). */
export const GATE_AUTOFIX_FILE_STATE_EVENT = "gate-autofix-file-state";

/**
 * SAF (prompt 221): yedeğe göre değişen dosyalardan Edit kaydında olmayan ve kararlara giren (köke göreli, sıralı). Kaynak uzantılı
 * dosya, kök derleme ya da test ayarı (`isBuildConfigFile`) ve profilin bağımlılık bildirim dosyası girer; düzelticinin koştuğu
 * testlerin bıraktıkları (veritabanı dosyası, önbellek, rapor, derleme çıktısı) girmez: kapsam dışı klasörler ve öteki uzantılar
 * sayılmaz. Böylece yalnız Edit kullanan düzeltmede kararlar bugünküyle aynı kalır.
 */
export function fixFileStateExtras(
  projectRoot: string,
  editedFiles: readonly string[],
  changed: readonly string[],
  manifestFiles: readonly string[],
): string[] {
  const norm = (f: string) => (isAbsolute(f) ? relative(projectRoot, f) : f).replace(/^\.\//, "");
  const seen = new Set(editedFiles.map(norm));
  const out = new Set<string>();
  for (const raw of changed) {
    const f = norm(raw);
    if (!f || f.startsWith("..") || seen.has(f)) continue;
    if (isExcludedScopePath(f) || f.split("/").some((seg) => DENY_SEGMENTS.has(seg))) continue;
    if (hasSourceExt(f) || isBuildConfigFile(f) || fixTouchedManifest(projectRoot, [f], manifestFiles)) out.add(f);
  }
  return [...out].sort();
}

/**
 * Prompt 221: kabul edilen düzeltmenin dosya durumundan bulunan dosyaları (`fixFileStateExtras`); bulunursa denetim kaydına tek satır.
 * Yedeğe göre liste hesaplanamazsa boş: kararlar bugünkü Edit listesiyle verilir (bütünlük denetimi aynı eksikliği görünür yazar).
 */
async function fixFileStateFiles(
  state: State,
  phaseId: PhaseId,
  editedFiles: readonly string[],
  snapshot: FixSnapshot | undefined,
): Promise<string[]> {
  const changed = await changedFilesSinceFixSnapshot(state.project_root, snapshot);
  if (!changed || changed.length === 0) return [];
  const profile = state.stack ? await loadProfile(state.stack).catch(() => null) : null;
  const extras = fixFileStateExtras(state.project_root, editedFiles, changed, profile?.manifest_files ?? []);
  if (extras.length > 0) {
    await appendAudit(state.project_root, {
      ts: Date.now(),
      phase: phaseId,
      event: GATE_AUTOFIX_FILE_STATE_EVENT,
      caller: "mycl-orchestrator",
      detail: `files=${extras.length} edit_kaydi=${editedFiles.length} | ${extras.slice(0, 8).join(", ")}${extras.length > 8 ? ` (+${extras.length - 8})` : ""}`.slice(0, 300),
    }).catch((e: unknown) => log.warn("gate-autofix", "dosya durumu izi yazılamadı", e));
  }
  return extras;
}

// ───────── Test düzeneğini gevşeten düzeltme (prompt 145) ─────────
// CANLI KANIT (koşu 138): Faz 16 düştü; mahkeme "paralel çalıştırmaya özgü ortam sorunu … gerçek düzeltme test yapılandırmasında
// (sıralı çalıştırma ya da test izolasyonu)" dedi, düzeltici yalnız `playwright.config.ts`'te `retries: 0` → `1` yaptı ve kapı
// geçti: aralıklı düşüş görünmez oldu, neden yerinde kaldı. Talimattaki "testi atlama/zayıflatma" yasağı (GATE INTEGRITY) metindi;
// artık düzenlenen dosyaların önceki hâliyle KESİN karşılaştırma yapılır — sahte yeşil önlemenin sıkılaştırılması, yeni kapı değil.

/** Test çalıştırıcı ayar dosyası mı (Playwright, Vitest/Vite, Jest, pytest ve Python ortak ayar dosyaları)? */
export function isTestRunnerConfigPath(rel: string): boolean {
  const b = basename(rel);
  return (
    /^(?:playwright|vitest|vite|jest)\.config\.[cm]?[jt]s$/.test(b) ||
    /^vitest\.workspace\.[cm]?[jt]s$/.test(b) ||
    /^(?:pytest\.ini|tox\.ini|setup\.cfg|pyproject\.toml|conftest\.py)$/.test(b) ||
    b === "package.json"
  );
}

/**
 * Metindeki en büyük yeniden deneme sayısı; yoksa 0. `kind` "config" → ayar dosyası biçimleri (`retries: N`, JSON
 * `"retries": N`, Vitest `retry: N`, pytest `--reruns N` / `reruns = N`); "test" → yalnız çerçevenin test dosyası içindeki
 * biçimleri (Playwright `describe.configure({ retries: N })`, Jest `retryTimes(N)`, Mocha `this.retries(N)`, pytest
 * `flaky(reruns=N)`) — test VERİSİNDEKİ sıradan `retry: 3` alanı sayılmasın.
 */
export function maxRetryCount(text: string, kind: "config" | "test" = "config"): number {
  let max = 0;
  const res =
    kind === "config"
      ? [
          /\bretries"?\s*[:=]\s*(\d+)/g,
          /\bretry"?\s*:\s*(\d+)/g,
          /\bretryTimes\s*\(\s*(\d+)/g,
          /--reruns[=\s]+(\d+)/g,
          /\breruns\s*=\s*(\d+)/g,
        ]
      : [
          /\.configure\s*\(\s*\{[^}]*\bretries\s*:\s*(\d+)/g,
          /\bretryTimes\s*\(\s*(\d+)/g,
          /\bthis\.retries\s*\(\s*(\d+)/g,
          /\bflaky\s*\([^)]*\breruns\s*=\s*(\d+)/g,
        ];
  for (const re of res) for (const m of text.matchAll(re)) max = Math.max(max, Number(m[1]));
  // Koşullu biçim: `retries: process.env.CI ? 2 : 0` — üçlü işlecin sayıları da sayılır.
  if (kind === "config") {
    for (const m of text.matchAll(/\bretries\s*[:=][^,\n}]*?\?\s*(\d+)\s*:\s*(\d+)/g)) max = Math.max(max, Number(m[1]), Number(m[2]));
  }
  return max;
}

/** Testi dışarıda bırakan işaret sayısı (`test.skip`/`.only`/`.fixme`, `xit`/`fit`, pytest `skip`/`xfail` işaretleri). */
export function testExclusionMarkerCount(text: string): number {
  const res = [
    /\b(?:test|it|describe|suite|context)\.(?:skip|only|fixme)\b/g,
    /(?<![.\w$])(?:xit|xtest|xdescribe|fit|fdescribe)\s*\(/g, // `model.fit(` / `fitAddon.fit(` sayılmaz
    /@pytest\.mark\.(?:skip|skipif|xfail)\b/g,
    /\bpytest\.(?:skip|xfail)\s*\(/g,
    /@unittest\.(?:skip|skipIf|skipUnless|expectedFailure)\b/g,
  ];
  let n = 0;
  for (const re of res) n += [...text.matchAll(re)].length;
  return n;
}

/**
 * SAF: düzeltmenin değiştirdiği dosyalardan test düzeneğini gevşetenler (gerekçe listesi; boşsa gevşetme yok).
 * `before` null = düzeltme yarattı (0 sayılır). Ürün kodu, `workers: 1` gibi izolasyon değişiklikleri ve yeniden deneme
 * azaltma gevşetme DEĞİLDİR.
 */
export function detectTestHarnessLoosening(changes: readonly { rel: string; before: string | null; after: string | null }[]): string[] {
  const out: string[] = [];
  for (const c of changes) {
    const before = c.before ?? "";
    const after = c.after ?? "";
    const retryKind = isTestRunnerConfigPath(c.rel) ? "config" : isTestPath(c.rel) ? "test" : null;
    if (retryKind) {
      const b = maxRetryCount(before, retryKind);
      const a = maxRetryCount(after, retryKind);
      if (a > b) out.push(`${c.rel}: yeniden deneme ${b} → ${a}`);
    }
    if (isTestPath(c.rel) || isTestRunnerConfigPath(c.rel)) {
      const b = testExclusionMarkerCount(before);
      const a = testExclusionMarkerCount(after);
      if (a > b) out.push(`${c.rel}: testi dışarıda bırakan işaret eklendi (skip/only/fixme/xfail; ${b} → ${a})`);
    }
  }
  return out;
}

// ───────── Ölçü bütünlüğü ihlalleri (prompt 174 B) ─────────
// CANLI KANIT (koşu 150): Faz 16 düştü; mahkeme yönlendirmeli düzeltme ÖNCEKİ isteğin testinde `toHaveText(String(feeValue))`
// beklentisini biçimlenmiş değere çevirdi, kapı geçti, hüküm PASS oldu — var olan davranış kullanıcıya sorulmadan değişti. "Do NOT
// loosen assertions" yalnız talimat metniydi. Ümit: "bu çok önemli bi açık. bunun gibi açıkları gözden kaçırma." Var olan gevşetme
// reddi genişler: tek yapı (tür + dosya + gerekçe), bu promptta iki tür. Sonraki türler (kural susturma işaretleri, ölçü ayarı)
// aynı listeye eklenir.

export type IntegrityViolationKind =
  | "harness-loosening"
  | "old-test-expectation"
  | "rule-suppression"
  | "check-config-weakening"
  | "request-ac-test";

export interface IntegrityViolation {
  kind: IntegrityViolationKind;
  /** Proje köküne göreli dosya. */
  file: string;
  /** Kullanıcıya ve denetime giden gerekçe (Türkçe). */
  reason: string;
  /** Eski test: bu geçişte yeni kaybolan içerik (`lostExpectations` biçimi); silinen dosyada `OLD_TEST_DELETED_MARK` da. */
  lost?: string[];
  /** Prompt 175, kural susturma: bu geçişte eklenen onaysız işaretler (satır yaklaşık, kimlik kesin). */
  markers?: SuppressionMarker[];
  /** Prompt 176 B, ölçü ayarı gevşetmesi: bu geçişte eklenen gevşetme birimleri (`configWeakenings` biçimi). */
  weakened?: string[];
}

// Ölçü kalıp listesi DEĞİLDİR (iki inceleme turu her dilde yeni kaçak buldu: çok satırlı değer, ayrı satırdaki beklenen değer,
// tablo, yardımcı fonksiyon, `let(:x)`, AVA `t.is` …). Eski test dosyasının tamamı sözleşmedir: istek tabanındaki içerikten
// silinen ya da değiştirilen her parça kayıptır. Serbest olanlar: ekleme, boşluk ve satır kırma, yorum, içe aktarma, son virgül,
// bütün satırların yer değiştirmesi.

/**
 * İçe aktarma deyiminin başı (kayıp sayılmaz: kullanılmayan içe aktarmayı silmek ihlal değil). Satır başında, dize ve yorum
 * dışında denetlenir; çok satırlı deyim (`import {` … `} from`, Go `import (` … `)`, Python `from m import (` … `)`) parantezi
 * kapanana kadar atlanır. C# `using (…)` / `using var` deyimleri içe aktarma değildir.
 */
const IMPORT_START =
  /^(?:import\s|from\s+[\w.]+\s+import\b|use\s+[\w:\\{]|using\s+(?:static\s+)?[\w.]+(?:\s*=\s*[\w.]+)?\s*;|package\s|#include\b|require\s*\(|require\s+['"]|(?:const|let|var)\s+[\w{},\s]+=\s*require\s*\()/;

/** `#` yorum kullanan diller (bunlarda `//` işleçtir: Python taban bölme). Öteki dillerde `//` ve blok yorumu. */
const HASH_COMMENT_EXT = /\.(?:py|pyi|rb|sh|bash|zsh|r|pl|pm|ex|exs|jl|cr|nim|ya?ml|toml|coffee|tcl)$/i;

/**
 * SAF: kaynak metnin satır başına sözcükleri. Dize (Python üçlü tırnak ve şablon dizesi dahil) bütün bir sözcüktür ve başladığı
 * satıra yazılır; boşluk, yorum ve içe aktarma deyimi atılır; ters bölü ile kaçırılmış karakter tek sözcüktür (düzenli ifadedeki
 * `\/\/` yorum sanılmaz). Çok satırlı bir yapının satır sonundaki son virgülü (biçimlendiricinin eklediği) atılır; aynı satırdaki
 * virgül kalır (`(1,)` tek elemanlı demettir).
 */
export function testTokenLines(text: string, rel = ""): string[][] {
  const hash = HASH_COMMENT_EXT.test(rel);
  const lines: string[][] = [];
  let cur: string[] = [];
  const src = text;
  let lineStart = true;
  const newline = () => {
    lines.push(cur);
    cur = [];
    lineStart = true;
  };
  const push = (t: string) => {
    if ((t === ")" || t === "]" || t === "}") && cur.length === 0) {
      // Kapanış satır başında: önceki dolu satırın son virgülü biçimdir.
      for (let k = lines.length - 1; k >= 0; k--) {
        const prev = lines[k]!;
        if (prev.length === 0) continue;
        if (prev[prev.length - 1] === ",") prev.pop();
        break;
      }
    }
    cur.push(t);
    lineStart = false;
  };
  for (let i = 0; i < src.length; ) {
    const ch = src[i]!;
    if (ch === "\n") {
      newline();
      i++;
      continue;
    }
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (lineStart) {
      const eol = src.indexOf("\n", i);
      const rest = src.slice(i, eol < 0 ? src.length : eol);
      if (IMPORT_START.test(rest)) {
        // Deyimin sonuna kadar atla: parantez dengesi 0'da satır sonu.
        let depth = 0;
        let q: string | null = null;
        let j = i;
        for (; j < src.length; j++) {
          const c = src[j]!;
          if (q) {
            if (c === "\\") j++;
            else if (c === q) q = null;
            else if (c === "\n") {
              // Kapanmamış tek satırlık dize (yorumdaki kesme işareti gibi) deyimi dosya sonuna kadar uzatmaz.
              if (depth <= 0 && q !== "`") break;
              lines.push([]);
            }
            continue;
          }
          // Deyimin yorumu: içindeki tırnak ya da parantez deyimi uzatmaz.
          if (hash ? c === "#" : c === "/" && src[j + 1] === "/") {
            while (j + 1 < src.length && src[j + 1] !== "\n") j++;
            continue;
          }
          if (!hash && c === "/" && src[j + 1] === "*") {
            const end = src.indexOf("*/", j + 2);
            const stop = end < 0 ? src.length : end + 2;
            for (let k = j; k < stop; k++) if (src[k] === "\n") lines.push([]);
            j = stop - 1;
            continue;
          }
          if (c === '"' || c === "'" || c === "`") q = c;
          else if (c === "(" || c === "{" || c === "[") depth++;
          else if (c === ")" || c === "}" || c === "]") depth--;
          else if (c === "\n") {
            if (depth <= 0) break;
            lines.push([]);
          }
        }
        i = j;
        continue;
      }
    }
    if (ch === "\\" && i + 1 < src.length && src[i + 1] !== "\n") {
      push(src.slice(i, i + 2));
      i += 2;
    } else if (hash ? ch === "#" : ch === "/" && src[i + 1] === "/") {
      while (i < src.length && src[i] !== "\n") i++;
    } else if (!hash && ch === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end < 0 ? src.length : end + 2;
      for (let k = i; k < stop; k++) if (src[k] === "\n") newline();
      i = stop;
    } else if (ch === '"' || ch === "'" || ch === "`") {
      const triple = src.startsWith(ch.repeat(3), i);
      const q = triple ? ch.repeat(3) : ch;
      let j = i + q.length;
      while (j < src.length && !src.startsWith(q, j)) {
        if (src[j] === "\\") j++;
        else if (!triple && ch !== "`" && src[j] === "\n") break; // kapanmamış tek satırlık dize
        j++;
      }
      const end = Math.min(src.length, j + (src.startsWith(q, j) ? q.length : 0));
      const tok = src.slice(i, end);
      push(tok);
      const nl = (tok.match(/\n/g) ?? []).length;
      for (let k = 0; k < nl; k++) lines.push([]); // satır numaraları kaymasın
      i = end;
    } else if (/[A-Za-z0-9_$]/.test(ch)) {
      let j = i + 1;
      while (j < src.length && /[A-Za-z0-9_$]/.test(src[j]!)) j++;
      push(src.slice(i, j));
      i = j;
    } else {
      push(ch);
      i++;
    }
  }
  lines.push(cur);
  return lines;
}

/** En uzun ortak alt dizinin eşleşen indeks çiftleri; ortak baş ve son kırpılır. Orta bölge çok büyükse null. */
function lcsPairs(a: readonly string[], b: readonly string[], maxCells = 4_000_000): [number, number][] | null {
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length;
  let eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) ea--, eb--;
  const n = ea - s;
  const m = eb - s;
  const pairs: [number, number][] = [];
  for (let k = 0; k < s; k++) pairs.push([k, k]);
  if (n > 0 && m > 0) {
    if (n * m > maxCells) return null;
    const w = m + 1;
    const dp = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        dp[i * w + j] = a[s + i] === b[s + j] ? dp[(i + 1) * w + j + 1]! + 1 : Math.max(dp[(i + 1) * w + j]!, dp[i * w + j + 1]!);
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[s + i] === b[s + j]) pairs.push([s + i++, s + j++]);
      else if (dp[(i + 1) * w + j]! >= dp[i * w + j + 1]!) i++;
      else j++;
    }
  }
  for (let k = 0; k < a.length - ea; k++) pairs.push([ea + k, eb + k]);
  return pairs;
}

/**
 * Bir kayıp kaydı. Prompt 209: kimlik yalnız zarar gören TABAN SATIRININ normalize metnidir (silinen parça kimliğe girmez).
 * Deneme 203: eski kayıt `silinen parça ⟵ taban satırı` idi; silinen parça satırın sözcüklerinin o anki içerikle nasıl
 * hizalandığına bağlıydı, onaylı silinmiş satırın yanına satır eklemek aynı kaybı başka parçalarla yeniden üretiyor ve yalnız
 * ekleme yapan kapı düzeltmesi "beklentiyi değiştirdi" diye reddediliyordu. 200 karakter sınırı eski kayıtların satır kısmıyla aynı.
 */
const lostItem = (baseLine: string) => baseLine.slice(0, 200);

/**
 * SAF (prompt 287 inceleme bulgusu): `base`'in `after`da satır hizalamasıyla (`lostExpectations` ile aynı LCS) eşi bulunmayan
 * satırlarının dizinleri (`testTokenLines` dizini; boş satırlar hariç). Aynı metinli iki satırdan hangisinin gittiğini konum söyler:
 * kaldırılan bloktaki satır yerinde duruyorsa ve başka bloktaki ikizi gittiyse giden ikizdir. Fark çok büyükse null (çağıran onay vermez).
 */
export function unmatchedBaseLines(base: string, after: string | null, rel = ""): Set<number> | null {
  const bKeys = testTokenLines(base, rel).map((t) => t.join(" "));
  const bIdx = bKeys.map((k, i) => (k ? i : -1)).filter((i) => i >= 0);
  if (after === null) return new Set(bIdx);
  const aKeys = testTokenLines(after, rel).map((t) => t.join(" ")).filter((k) => k);
  const pairs = lcsPairs(bIdx.map((i) => bKeys[i]!), aKeys);
  if (pairs === null) return null;
  const kept = new Set(pairs.map(([x]) => bIdx[x]!));
  return new Set(bIdx.filter((i) => !kept.has(i)));
}

/**
 * SAF: `base` (istek tabanındaki eski test) içeriğinden `after`da kaybolan parçalar. Önce satır düzeyinde (normalize satırlar)
 * eşleşmeyen bölümler bulunur, sonra her bölümde sözcük düzeyinde fark alınır: yalnız eklenen sözcükler, satır kırma ve
 * biçim kayıp değildir. Tamamen silinen bir satır başka yerde birebir varsa (taşındı) kayıp değildir. `after` null (dosya silindi)
 * → bütün içerik.
 */
export function lostExpectations(base: string, after: string | null, rel = ""): string[] {
  const bl = testTokenLines(base, rel);
  const al = after === null ? [] : testTokenLines(after, rel);
  const bKeys = bl.map((t) => t.join(" "));
  const aKeys = al.map((t) => t.join(" "));
  const bIdx = bKeys.map((k, i) => (k ? i : -1)).filter((i) => i >= 0);
  const aIdx = aKeys.map((k, i) => (k ? i : -1)).filter((i) => i >= 0);
  const out: string[] = [];
  const pairs = lcsPairs(
    bIdx.map((i) => bKeys[i]!),
    aIdx.map((i) => aKeys[i]!),
  );
  if (pairs === null) {
    // Çok büyük fark: satır çoklu kümesi (taşıma serbest; satır kırma da kayıp sayılır — güvenli taraf).
    const left = new Map<string, number>();
    for (const i of aIdx) left.set(aKeys[i]!, (left.get(aKeys[i]!) ?? 0) + 1);
    for (const i of bIdx) {
      const n = left.get(bKeys[i]!) ?? 0;
      if (n > 0) left.set(bKeys[i]!, n - 1);
      else out.push(lostItem(bKeys[i]!));
    }
    return out;
  }
  // Eşleşmeyen satır bölümleri (hunk): [bStart, bEnd) × [aStart, aEnd) (bIdx/aIdx dizinleri).
  const hunks: { b: number[]; a: number[] }[] = [];
  let pb = 0;
  let pa = 0;
  for (const [x, y] of [...pairs, [bIdx.length, aIdx.length] as [number, number]]) {
    if (x > pb || y > pa) hunks.push({ b: bIdx.slice(pb, x), a: aIdx.slice(pa, y) });
    pb = x + 1;
    pa = y + 1;
  }
  // Birinci geçiş: her bölümde sözcük farkı. Hiçbir sözcüğü tabanla eşleşmemiş eklenen satırlar "serbest"tir (taşıma hedefi
  // olabilir); sözcükleri başka bir satırla eşleşmiş eklenen satır ikinci kez taşıma hedefi sayılmaz.
  const insertedLines = new Map<string, number>();
  const passes = hunks.map((h) => {
    const bt: { t: string; line: number }[] = h.b.flatMap((i) => bl[i]!.map((t) => ({ t, line: i })));
    const at: { t: string; line: number }[] = h.a.flatMap((i) => al[i]!.map((t) => ({ t, line: i })));
    const tp = h.b.length === 0 ? [] : lcsPairs(
      bt.map((x) => x.t),
      at.map((x) => x.t),
    );
    const kept = new Set<number>();
    const usedA = new Set<number>();
    if (tp === null) {
      const left = new Map<string, number[]>();
      at.forEach((x, j) => left.set(x.t, [...(left.get(x.t) ?? []), j]));
      bt.forEach((x, k) => {
        const js = left.get(x.t);
        if (js && js.length > 0) kept.add(k), usedA.add(js.shift()!);
      });
    } else for (const [k, j] of tp) kept.add(k), usedA.add(j);
    const touched = new Set<number>();
    at.forEach((x, j) => {
      if (usedA.has(j)) touched.add(x.line);
    });
    for (const i of h.a) if (!touched.has(i)) insertedLines.set(aKeys[i]!, (insertedLines.get(aKeys[i]!) ?? 0) + 1);
    return { bt, kept };
  });
  for (const { bt, kept } of passes) {
    // Prompt 209: birim zarar görmüş taban satırıdır — satırın kaç sözcüğü (ya da kaç ayrı parçası) kaybolursa kaybolsun tek
    // kayıt. Satırın bütün sözcükleri kaybolduysa ve satır başka yerde birebir eklendiyse taşınmıştır (kayıp değil).
    const lostCount = new Map<number, number>();
    bt.forEach((x, k) => {
      if (!kept.has(k)) lostCount.set(x.line, (lostCount.get(x.line) ?? 0) + 1);
    });
    for (const [line, n] of lostCount) {
      const key = bKeys[line]!;
      const moved = n === bl[line]!.length && (insertedLines.get(key) ?? 0) > 0;
      if (moved) insertedLines.set(key, insertedLines.get(key)! - 1);
      else out.push(lostItem(key));
    }
  }
  return out;
}

/** SAF: çoklu küme farkı a − b. */
function multisetMinus(a: readonly string[], b: readonly string[]): string[] {
  const remaining = new Map<string, number>();
  for (const x of b) remaining.set(x, (remaining.get(x) ?? 0) + 1);
  const out: string[] = [];
  for (const x of a) {
    const n = remaining.get(x) ?? 0;
    if (n > 0) remaining.set(x, n - 1);
    else out.push(x);
  }
  return out;
}

/** Onaylı kayıp kümesinde "dosyanın silinmesi onaylandı" işareti. */
export const OLD_TEST_DELETED_MARK = "<deleted>";

/**
 * SAF: bir geçişin değişikliklerinden ölçü bütünlüğü ihlalleri. Gevşetme bugünkü gibi (`detectTestHarnessLoosening`, aynı
 * gerekçe metni). Eski test (`oldTests` içinde, yani istek tabanında var olan test dosyası): ölçü İSTEK TABANINA göredir —
 * `base` (tabandaki içerik; verilmezse `before`) ile şimdiki hâl arasındaki kayıptan, geçişten önce zaten olan kayıp (`base` ile
 * `before` arası: bu istekte daha önce yapılmış, ana geçiş ya da onaylı) ve onaylı kayıplar (`approved`, dosya başına) çıkar.
 * Böylece bu istekte eklenmiş içeriği düzeltmek ya da tabandakini geri getirmek ihlal değildir. Geçişin sildiği eski test, silme
 * onaylı değilse ihlaldir.
 */
export function detectIntegrityViolations(
  changes: readonly { rel: string; before: string | null; after: string | null; base?: string | null }[],
  oldTests: { has(rel: string): boolean } | null,
  approved: ReadonlyMap<string, readonly string[]> = new Map(),
): IntegrityViolation[] {
  const out: IntegrityViolation[] = [];
  for (const c of changes) {
    for (const reason of detectTestHarnessLoosening([c])) out.push({ kind: "harness-loosening", file: c.rel, reason });
    if (!oldTests || !isTestPath(c.rel) || !oldTests.has(c.rel)) continue;
    const base = c.base === undefined ? c.before : c.base;
    if (base === null) continue;
    // Onay çoklu kümedir: aynı satırın iki kopyası varsa bir onay yalnız bir kopyayı kapsar.
    const ok = approved.get(c.rel) ?? [];
    const earlier = c.base === undefined ? [] : lostExpectations(base, c.before, c.rel);
    if (c.after === null && c.before !== null) {
      if (ok.includes(OLD_TEST_DELETED_MARK)) continue;
      out.push({
        kind: "old-test-expectation",
        file: c.rel,
        reason: `${c.rel}: bu istekten önce var olan test silindi`,
        lost: [...multisetMinus(multisetMinus(lostExpectations(base, null, c.rel), ok), multisetMinus(earlier, ok)), OLD_TEST_DELETED_MARK],
      });
      continue;
    }
    // Onay bir kez sayılır: geçişten önceki kayıp onaylıysa hem "önceki" hem "onaylı" diye iki kez çıkarılmaz.
    const lost = multisetMinus(multisetMinus(lostExpectations(base, c.after, c.rel), ok), multisetMinus(earlier, ok));
    if (lost.length > 0) {
      out.push({
        kind: "old-test-expectation",
        file: c.rel,
        reason: `${c.rel}: bu istekten önce var olan testin ${lost.length} yeri değişti ya da silindi (ilk: \`${lost[0]!.slice(0, 160)}\`)`,
        lost,
      });
    }
  }
  return out;
}

// ───────── Bu isteğin ölçüt testleri (prompt 275) ─────────
// CANLI KANIT (deneme 295): onarım kullanıcının isteğini geri aldı. Onaylı şartname eski testten üstündür; bir kapı düşüşünün
// onarımı bu isteğin ölçüt adını (ACn) taşıyan test satırını silemez ya da değiştiremez. Ölçü satır düzeyindedir: düzeltmeden
// önceki içerikte olup istek tabanında olmayan (bu istekte eklenmiş) ve onaylı bir ölçüt adı taşıyan satırlardan düzeltmeden
// sonra kaybolanlar. Satır kimliği boşluk daraltılmış metindir; yer değiştirme ve ekleme kayıp değildir. Onay yolu yoktur.

/** SAF: bu istekte eklenmiş ve ölçüt adı taşıyan satırlardan düzeltmenin kaybettikleri. `after` null → dosya silindi (hepsi). */
export function requestAcTestLosses(
  before: string | null,
  after: string | null,
  base: string | null,
  acIds: readonly string[],
): { acs: string[]; lost: string[] } {
  const ids = new Set(acIds.map((a) => a.toUpperCase()));
  const lines = (t: string | null) =>
    (t ?? "")
      .split(/\r?\n/)
      .map((l) => l.trim().replace(/\s+/g, " "))
      .filter(Boolean);
  const acsOf = (l: string) => (l.match(/\bAC\d+\b/gi) ?? []).map((x) => x.toUpperCase()).filter((x) => ids.has(x));
  const added = multisetMinus(lines(before), lines(base)).filter((l) => acsOf(l).length > 0);
  const lost = multisetMinus(added, lines(after));
  return { acs: [...new Set(lost.flatMap(acsOf))].sort(), lost };
}

/** İmpure: değişen test dosyalarında `requestAcTestLosses` ihlalleri. Taban ya da onaylı şartname yoksa ölçülmez (boş). */
async function requestAcTestViolations(
  state: State,
  changes: readonly { rel: string; before: string | null; after: string | null }[],
): Promise<IntegrityViolation[]> {
  if (changes.length === 0) return [];
  const ctx = await oldTestGuardContext(state);
  const spec = ctx.baseRef === null ? null : await readApprovedSpec(state).catch(() => null);
  const acIds = spec ? parseAcRecords(spec).map((a) => a.id) : [];
  if (ctx.baseRef === null || acIds.length === 0) return [];
  const out: IntegrityViolation[] = [];
  for (const c of changes) {
    const base = await readFileAtRef(state.project_root, ctx.baseRef, c.rel);
    if (base === undefined) continue; // taban okunamadı: eski test ölçüsünün `oldTestsUnknown` notu görünür yazar
    const r = requestAcTestLosses(c.before, c.after, base, acIds);
    if (r.lost.length === 0) continue;
    out.push({
      kind: "request-ac-test",
      file: c.rel,
      reason:
        `${c.rel}: şartname ölçütü ${r.acs.join(", ")} ile çelişiyor — düzeltme bu isteğin ölçüt testini değiştirdi ya da ` +
        `sildi (ilk: \`${r.lost[0]!.slice(0, 160)}\`)`,
      lost: r.lost,
    });
  }
  return out;
}

// ───────── Kural susturma işaretleri (prompt 175) ─────────
// CANLI KANIT (83 deneme projesinin iz kayıtları): ajanlar 61 susturma işareti ekledi (`eslint-disable-next-line` 26, `# noqa:
// BLE001` 20, `nosemgrep` 21 …); kargo-sabit-122'de Faz 13 düştü, kapı düzelticisi iki satıra `# nosemgrep: …raw-query` ekledi,
// semgrep geçti, hüküm PASS oldu. Yasak yalnız talimat metniydi. Ölçü bütünlüğünün ikinci türü: işaretin kendisi sayılır (kalıp
// değil, sabit ve adlandırılmış biçimler), dize ve belge içindeki aynı metin sayılmaz. Ölçü dosya başına işaret çoklu kümesinin
// istek tabanına göre net artışıdır (eski test ölçüsüyle aynı formül): tabandaki işaretler sayılmaz, bu istekte eklenip
// kaldırılan işaret ihlal değildir.

/** Lint ve tip işaretinin onay yolu yoktur (kod düzeltilir); güvenlik işareti yalnız kullanıcının açık onayıyla kalır. */
export type SuppressionClass = "lint" | "security";

export interface SuppressionMarker {
  /** Kimlik: işaret ve kural adları (küçük harf, sıralı); yer değiştirme ve gerekçe metni kimliği değiştirmez. */
  key: string;
  cls: SuppressionClass;
  /** 1 tabanlı satır. */
  line: number;
  /** Eşleşen metin (gösterim). */
  text: string;
}

interface SuppressionRule {
  cls: SuppressionClass;
  /** "comment": yorumun içinde aranır; "code": dize ve yorum dışındaki kodda (Rust özniteliği, Java ve C# ek açıklaması). */
  where: "comment" | "code";
  re: RegExp;
}

/** Sabit ve adlandırılmış işaret listesi; bir araç için ayrı kod yazılmaz (kural 1). Düzenli ifadeler `g` bayraklı. */
const SUPPRESSION_RULES: readonly SuppressionRule[] = [
  // lint ve tip (yorumda)
  { cls: "lint", where: "comment", re: /\beslint-disable(?:-next-line|-line)?(?![\w-])[^\n]*?(?=\s--\s|\*\/|-->|$)/gm },
  { cls: "lint", where: "comment", re: /\beslint\s+[\w@/-]+\s*:\s*(?:["']?off["']?|0)(?!\w)(?:\s*,\s*[\w@/-]+\s*:\s*(?:["']?off["']?|0)(?!\w))*/g },
  { cls: "lint", where: "comment", re: /@ts-(?:ignore|expect-error|nocheck)(?![\w-])/g },
  { cls: "lint", where: "comment", re: /\bnoqa(?![\w-])(?:\s*:\s*[A-Za-z]+\d+(?:\s*,\s*[A-Za-z]+\d+)*)?/gi },
  { cls: "lint", where: "comment", re: /\btype\s*:\s*ignore(?![\w-])(?:\[[^\]\n]*\])?/g },
  { cls: "lint", where: "comment", re: /\bpyright\s*:\s*ignore(?![\w-])(?:\[[^\]\n]*\])?/g },
  { cls: "lint", where: "comment", re: /\bmypy\s*:\s*(?:ignore-errors|disable-error-code\s*=\s*["']?[\w-]+(?:\s*,\s*[\w-]+)*)/g },
  { cls: "lint", where: "comment", re: /\bpylint\s*:\s*disable(?:-next)?\s*=\s*[\w-]+(?:\s*,\s*[\w-]+)*/g },
  { cls: "lint", where: "comment", re: /\/\/\s*nolint(?![\w-])(?::[\w-]+(?:,[\w-]+)*)?/g },
  { cls: "lint", where: "comment", re: /\bNOLINT(?:NEXTLINE|BEGIN)?(?!\w)(?:\([^)\n]*\))?/g },
  { cls: "lint", where: "comment", re: /\brubocop\s*:\s*(?:disable|todo)\s+[\w/]+(?:\s*,\s*[\w/]+)*/g },
  { cls: "lint", where: "comment", re: /\bswiftlint\s*:\s*disable(?::next|:this|:previous)?(?:\s+[\w]+)+/g },
  { cls: "lint", where: "comment", re: /\bstylelint-disable(?:-next-line|-line)?(?![\w-])[^\n]*?(?=\s--\s|\*\/|-->|$)/gm },
  { cls: "lint", where: "comment", re: /\b(?:istanbul|c8|v8)\s+ignore(?:\s+(?:next|if|else|file|start|stop))?/g },
  { cls: "lint", where: "comment", re: /\bpragma\s*:\s*no\s+(?:cover|branch)/gi },
  { cls: "lint", where: "comment", re: /\bNOSONAR\b/g },
  { cls: "lint", where: "comment", re: /\bbiome-ignore(?:-all|-start|-end)?(?:\s+[\w/]+)?/g },
  { cls: "lint", where: "comment", re: /\bdeno-lint-ignore(?:-file)?(?:[ \t]+[\w-]+)*/g },
  { cls: "lint", where: "comment", re: /@phpstan-ignore(?:-next-line|-line)?(?:[ \t]+[\w.-]+(?:\s*,\s*[\w.-]+)*)?/g },
  { cls: "lint", where: "comment", re: /@psalm-suppress\s+[\w]+/g },
  { cls: "lint", where: "comment", re: /\bphpcs:(?:ignore|disable)(?:[ \t]+[\w.]+(?:\s*,\s*[\w.]+)*)?/g },
  { cls: "lint", where: "comment", re: /\bshellcheck\s+disable\s*=\s*\w+(?:\s*,\s*\w+)*/g },
  // güvenlik (yorumda)
  { cls: "security", where: "comment", re: /\bnosemgrep(?![\w-])(?:\s*:\s*[\w.-]+(?:\s*,\s*[\w.-]+)*)?/g },
  { cls: "security", where: "comment", re: /\bnosec(?![\w-])(?:\s*:?[ \t]*[A-Z]\d+(?:\s*,\s*[A-Z]\d+)*)?/g },
  { cls: "security", where: "comment", re: /\bgitleaks\s*:\s*allow\b/g },
  { cls: "security", where: "comment", re: /\b(?:lgtm|codeql)\s*\[[^\]\n]*\]/g },
  { cls: "security", where: "comment", re: /\b(?:checkov\s*:\s*skip\s*=|(?:trivy|tfsec)\s*:\s*ignore\s*:)\s*[\w-]+/g },
  // lint (kodda: öznitelik ve ek açıklama)
  { cls: "lint", where: "code", re: /#!?\[\s*(?:allow|expect)\s*\([^)\]]*\)\s*\]/g },
  { cls: "lint", where: "code", re: /@(?:file\s*:\s*)?Suppress(?:Warnings|Lint)?\s*\([^)]*\)/g },
  { cls: "lint", where: "code", re: /\[\s*(?:assembly\s*:\s*)?SuppressMessage\s*\([^)\]]*\)/g },
  { cls: "lint", where: "code", re: /#[ \t]*pragma[ \t]+(?:warning[ \t]+disable|warning[ \t]*\([ \t]*disable|(?:GCC|clang)[ \t]+diagnostic[ \t]+ignored)[^\n]*/g },
];

/** Belge dosyaları ölçülmez (yazıdaki işaret adı kod değildir). */
const SUPPRESSION_DOC_EXT = /\.(?:md|mdx|markdown|rst|txt|adoc)$/i;
/** `#` ile `//` ve blok yorumunun birlikte geçerli olduğu dosyalar (Terraform ve HCL). */
const BOTH_COMMENT_PATH = /\.(?:tf|tfvars|hcl)$/i;
/** Uzantısız `#` yorumlu dosyalar (Dockerfile, Containerfile, Ruby ve Python araç dosyaları). */
const HASH_COMMENT_NAME = /(?:^|\/)(?:Dockerfile|Containerfile|Gemfile|Rakefile|Podfile|Brewfile|Makefile)(?:\.[\w.-]+)?$|\.dockerfile$/i;
/** `<!-- -->` yorumlu biçimlendirme dosyaları (içlerindeki betik `//` ve blok yorumu da taşır). */
const MARKUP_EXT = /\.(?:html?|vue|svelte|astro|xml)$/i;

/**
 * SAF: araç üretimi dosya mı — ilk 15 satırın bir YORUMUNDA üretici başlığı (`@generated`, "This file was automatically
 * generated", Go'nun "Code generated … DO NOT EDIT" biçimi, "generated … do not edit"). Dosya adı tek başına yetmez; sıradan
 * yorumdaki "auto-generated" sözü de yetmez. Üreticiler başlığa susturma işareti koyar (TanStack Router
 * `routeTree.gen.ts`: `/* eslint-disable *\/` + `// @ts-nocheck`); bunu ajanın susturması saymak yanlış alarm olur.
 */
export function isGeneratedSource(text: string, rel = ""): boolean {
  const { comments } = commentAndCode(text.split("\n", 15).join("\n"), rel);
  return comments.some((c) =>
    /@generated\b|\b(?:this|the) (?:file|code) (?:is|was|has been) (?:automatically |auto-?)generated\b|\bcode generated\b.*\bdo not edit\b|\bgenerated\b.*\bdo not (?:edit|modify)\b|\bdo not (?:edit|modify)\b.*\bgenerated\b/i.test(c.text),
  );
}

/** SAF: bu yol susturma ölçüsünün konusu mu (belge, MyCL durumu, bağımlılık ve derleme dizinleri dışarıda). */
export function isSuppressionMeasuredPath(rel: string): boolean {
  return !!rel && !rel.startsWith("..") && !SUPPRESSION_DOC_EXT.test(rel) && !isExcludedScopePath(rel);
}

/**
 * SAF: metni yorum parçaları ve kod (dize ve yorum boşlukla örtülü, satır sonları korunur) olarak ayırır. Yorum sözdizimi dosya
 * uzantısından ya da adından: `#` yorumlu dillerde ve `Dockerfile` gibi dosyalarda `#`, Terraform ve HCL'de `#` ile `//` ve blok
 * yorumu birlikte, ötekilerde `//` ve blok yorumu; biçimlendirme dosyalarında ayrıca `<!-- -->`. JSX etiketindeki `/` düzenli ifade
 * açmaz. Dize:
 * tek, çift ve ters tırnak (Python üçlü tırnak dahil); kapanmayan tek satırlık dize satır sonunda biter. JS düzenli ifade
 * değişmezi kod sayılır (içindeki tırnak dize açmaz). Rust'ta tek tırnak yalnız tek karakterlik değişmezdir (ömür işareti değil).
 */
function commentAndCode(text: string, rel: string): { comments: { start: number; text: string }[]; code: string } {
  const both = BOTH_COMMENT_PATH.test(rel);
  const hash = !both && (HASH_COMMENT_EXT.test(rel) || HASH_COMMENT_NAME.test(rel));
  const markup = MARKUP_EXT.test(rel);
  const rust = /\.rs$/i.test(rel);
  const jsx = /\.[jt]sx$/i.test(rel);
  const comments: { start: number; text: string }[] = [];
  const code = text.split("");
  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (code[k] !== "\n") code[k] = " ";
  };
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    const hashComment = ch === "#" && !/[$\\{]/.test(text[i - 1] ?? "");
    const slashComment = ch === "/" && text[i + 1] === "/";
    const lineComment = both ? hashComment || slashComment : hash ? hashComment : slashComment;
    if (lineComment) {
      const eol = text.indexOf("\n", i);
      const end = eol < 0 ? text.length : eol;
      comments.push({ start: i, text: text.slice(i, end) });
      blank(i, end);
      i = end;
      continue;
    }
    const open = !hash && ch === "/" && text[i + 1] === "*" ? "*/" : markup && text.startsWith("<!--", i) ? "-->" : null;
    if (open) {
      const close = text.indexOf(open, i + 2);
      const end = close < 0 ? text.length : close + open.length;
      comments.push({ start: i, text: text.slice(i, end) });
      blank(i, end);
      i = end;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      if (rust && ch === "'" && !/^'(?:\\.[^']*|[^\\'\n])'/.test(text.slice(i, i + 12))) {
        i++;
        continue;
      }
      const triple = text.startsWith(ch.repeat(3), i);
      const q = triple ? ch.repeat(3) : ch;
      let j = i + q.length;
      while (j < text.length && !text.startsWith(q, j)) {
        if (text[j] === "\\") j++;
        else if (!triple && ch !== "`" && text[j] === "\n") break;
        j++;
      }
      const end = Math.min(text.length, j + (text.startsWith(q, j) ? q.length : 0));
      blank(i, end);
      i = end;
      continue;
    }
    if (!hash && !both && ch === "/") {
      // Düzenli ifade değişmezi: önceki anlamlı karakter işleç ya da ayraçsa (ya da satır başı) aynı satırdaki kaçışsız `/`'a kadar.
      // JSX'te `</div>` ve `<Foo />` etiketi düzenli ifade değildir; kapanış `/`'ından hemen sonra `/` ya da `*` geliyorsa da
      // (aynı satırdaki yorumun başı) düzenli ifade sayılmaz — yoksa satır sonundaki işaret görünmezdi.
      let p = i - 1;
      while (p >= 0 && (text[p] === " " || text[p] === "\t")) p--;
      const prev = p < 0 ? "\n" : text[p]!;
      const jsxTag = jsx && (prev === "<" || text[i + 1] === ">");
      if (!jsxTag && "\n(,=:[!&|?{};+-*%<>~^".includes(prev)) {
        let j = i + 1;
        let cls = false;
        while (j < text.length && text[j] !== "\n" && (cls || text[j] !== "/")) {
          if (text[j] === "\\") j++;
          else if (text[j] === "[") cls = true;
          else if (text[j] === "]") cls = false;
          j++;
        }
        if (j < text.length && text[j] === "/" && text[j + 1] !== "/" && text[j + 1] !== "*") {
          i = j + 1;
          continue;
        }
      }
    }
    i++;
  }
  return { comments, code: code.join("") };
}

/** SAF: işaret kimliği — işaret ve kural adları; `--` sonrası gerekçe atılır, büyük küçük harf ve sıra önemsiz. */
function suppressionKey(matched: string): string {
  return matched
    .replace(/\s--\s[\s\S]*$/, "")
    .split(/[\s,()[\]"'`=:]+/)
    .map((t) => t.toLowerCase())
    .filter(Boolean)
    .sort()
    .join(" ");
}

/** SAF: metindeki kural susturma işaretleri (yorum ve kod konumunda; dize içindeki aynı metin sayılmaz). İkili dosyada boş. */
export function suppressionMarkers(text: string, rel: string): SuppressionMarker[] {
  if (text.includes("\u0000")) return [];
  const { comments, code } = commentAndCode(text, rel);
  const lineStarts = [0];
  for (let k = 0; k < text.length; k++) if (text[k] === "\n") lineStarts.push(k + 1);
  const lineAt = (off: number) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid]! <= off) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const out: SuppressionMarker[] = [];
  const push = (rule: SuppressionRule, off: number, matched: string) => {
    const key = suppressionKey(matched);
    if (key) out.push({ key, cls: rule.cls, line: lineAt(off), text: matched.trim().slice(0, 160) });
  };
  for (const rule of SUPPRESSION_RULES) {
    if (rule.where === "comment") {
      for (const c of comments) for (const m of c.text.matchAll(rule.re)) push(rule, c.start + m.index!, m[0]);
    } else {
      // Kodda aranır (dize örtülü), kimlik özgün metinden (ek açıklamanın dize argümanı kural adıdır); eşleşmenin içine düşen
      // yorum (`#pragma … // gerekçe`) kimliğe girmez.
      for (const m of code.matchAll(rule.re)) {
        const start = m.index!;
        let end = start + m[0].length;
        for (const c of comments) if (c.start >= start && c.start < end) end = c.start;
        push(rule, start, text.slice(start, end));
      }
    }
  }
  return out.sort((a, b) => a.line - b.line);
}

/**
 * SAF: bir geçişin değişikliklerinden kural susturma ihlalleri — dosya başına işaret kimliklerinin istek tabanına göre net
 * artışı − geçişten önce zaten olan artış − onaylı işaretler (eski test ölçüsüyle aynı formül; `base` verilmezse `before`).
 * Silinen dosya işaret ekleyemez. Ölçülmeyen yollar (`isSuppressionMeasuredPath`), MyCL'in imzalı iskele dosyaları ve araç üretimi
 * dosyalar (`isGeneratedSource`) atlanır.
 */
export function detectSuppressionViolations(
  changes: readonly { rel: string; before: string | null; after: string | null; base?: string | null }[],
  approved: ReadonlyMap<string, readonly string[]> = new Map(),
): IntegrityViolation[] {
  const out: IntegrityViolation[] = [];
  for (const c of changes) {
    if (c.after === null || !isSuppressionMeasuredPath(c.rel) || isMyclScaffoldContent(c.after)) continue;
    const keys = (t: string | null | undefined) => (t ? suppressionMarkers(t, c.rel).map((m) => m.key) : []);
    const base = c.base === undefined ? c.before : c.base;
    // Araç üretimi dosya atlanır; ama tabanda üretim başlığı olmayan dosyaya başlık eklemek kaçış yolu olmasın.
    if (isGeneratedSource(c.after, c.rel) && (!base || isGeneratedSource(base, c.rel))) continue;
    const baseKeys = keys(base);
    const now = suppressionMarkers(c.after, c.rel);
    const addedNow = multisetMinus(now.map((m) => m.key), baseKeys);
    if (addedNow.length === 0) continue;
    const earlier = c.base === undefined ? [] : multisetMinus(keys(c.before), baseKeys);
    const ok = approved.get(c.rel) ?? [];
    // Onay bir kez sayılır (eski test ölçüsündeki gerekçe).
    const added = multisetMinus(multisetMinus(addedNow, ok), multisetMinus(earlier, ok));
    if (added.length === 0) continue;
    // Gösterim: her kimlik için dosyadaki SON kopyalar (eklenen genelde yenisidir; kimlik sayısı kesindir, satır yaklaşıktır).
    const want = new Map<string, number>();
    for (const k of added) want.set(k, (want.get(k) ?? 0) + 1);
    const markers: SuppressionMarker[] = [];
    for (const m of [...now].reverse()) {
      const n = want.get(m.key) ?? 0;
      if (n > 0) {
        markers.push(m);
        want.set(m.key, n - 1);
      }
    }
    markers.sort((a, b) => a.line - b.line);
    out.push({
      kind: "rule-suppression",
      file: c.rel,
      reason: `${c.rel}: kural susturma işareti eklendi — ${markers.map((m) => `satır ${m.line} \`${m.text.slice(0, 80)}\``).join("; ").slice(0, 300)}`,
      markers,
    });
  }
  return out;
}

// ───────── Ölçü ayarı gevşetmesi (prompt 176 B) ─────────
// Kanıt (83 deneme projesi): kapı düzelticisi `playwright.config.ts`'e `testMatch: ['**/*.spec.ts']` ekledi (hangi testlerin
// koşacağı daraldı), `.semgrepignore`'a dizin ekledi, Faz 5 `vitest.config.js` `exclude` listesini düzenledi. Yasak yalnız talimat
// metniydi ("edit the gate/lint/tsconfig config to ignore the failure"). Ölçü saf ve DAR: yalnız aşağıdaki adlandırılmış kesin
// işaretler; emin olunamayan değişiklik ihlal sayılmaz (yanlış ret meşru ayar düzenlemesini kırar). Araç başına ayrıştırıcı yok,
// metin üstü dar kalıplar. Formül 174 ve 175 ile aynı: istek tabanına göre gevşetme − bu geçişten önceki gevşetme (onay yolu yok).

/** Yok sayma dosyaları: her eklenen satır bir dışlamadır. */
const IGNORE_FILE_NAMES: ReadonlySet<string> = new Set([
  ".eslintignore", ".semgrepignore", ".gitleaksignore", ".prettierignore", ".stylelintignore", ".trivyignore",
]);
/** osv-scanner ayarı: `[[IgnoredVulns]]` girdileri (`id = "…"`). */
const OSV_CONFIG_NAME = /^\.?osv-scanner\.toml$/;
/** Lint, tip ve kapsama ayar dosyaları. */
const LINT_TYPE_CONFIG_NAME =
  /^(?:eslint\.config\.[cm]?[jt]s|\.eslintrc(?:\.(?:c?js|json|ya?ml))?|tsconfig(?:\.[\w-]+)*\.json|jsconfig\.json|\.?ruff\.toml|\.flake8|\.?mypy\.ini|\.?pylintrc|\.coveragerc|jest\.config\.json)$/;
/** `#`/`;` satır yorumlu INI biçimli ayar dosyaları (değer satır sonuna ve girintili devam satırlarına uzanır). */
const INI_LIKE_NAME = /^(?:\.flake8|setup\.cfg|tox\.ini|pytest\.ini|\.?mypy\.ini|\.?pylintrc|\.coveragerc)$/;

/**
 * SAF: ölçü ayar dosyası mı — TEK kaynak (prompt 176 B). Test çalıştırıcı ayarları (`isTestRunnerConfigPath`, bildirim dosyasının
 * betik bölümü dahil), lint, tip ve kapsama ayarları, yok sayma dosyaları ve osv-scanner ayarı.
 */
export function isCheckConfigPath(rel: string): boolean {
  const b = basename(rel);
  return isTestRunnerConfigPath(rel) || IGNORE_FILE_NAMES.has(b) || OSV_CONFIG_NAME.test(b) || LINT_TYPE_CONFIG_NAME.test(b);
}

/** Ölçünün dış bilgisi (I/O ile kurulur, `checkConfigContext`). */
export interface CheckConfigContext {
  /** Eklenen dışlama değeri kaynak olmayan bir yol mu (bağımlılık, sanal ortam, derleme çıktısı, öteki koşucunun testleri). */
  exempt(entry: string, rel: string): boolean;
  /** Stack profilinin kapı komutlarının çağırdığı bildirim dosyası betik adları (iç içe çağrılanlar dahil). */
  gateScripts: ReadonlySet<string>;
  /** Kapı betikleri bilinemedi (stack profili okunamadı): bildirim dosyasının betik bölümü ölçülmez, çağıran görünür yazar. */
  gateScriptsUnknown?: string;
}

/** Araç çıktı ve önbellek dizinleri (her derinlikte; kaynak değil). */
const TOOL_OUTPUT_DIRS: ReadonlySet<string> = new Set([
  "playwright-report", "test-results", "htmlcov", ".pytest_cache", ".ruff_cache", ".mypy_cache", ".tox", ".nox", ".eggs",
]);

/**
 * SAF: eklenen dışlama değeri kaynak olmayan bir yol mu. Değer yol kalıbıdır (`**\/node_modules/**`, `env_check/`, `e2e/**`):
 * baştaki `./`, `/`, `**\/` ve sondaki `/**`, `/*`, `/` atılır. Serbest: bağımlılık ve derleme dizinleri (`inNonSourceDir`, tek
 * kaynak), araç çıktı dizinleri, sanal ortam (dizinde `pyvenv.cfg` var — `hasVenvMarker`), birim test koşucusunun ayarında uçtan
 * uca test klasörü (`e2e`, `mycl-e2e`, Playwright `testDir`, `*.e2e.*`), Playwright ayarında birim testleri (`*.test.*`, `unit`,
 * `__tests__`) — öteki koşucunun testleri bu koşucunun ölçüsü değildir.
 */
export function isNonSourceConfigEntry(
  entry: string,
  rel: string,
  hasVenvMarker: (dir: string) => boolean,
  e2eDirs: readonly string[] = [],
): boolean {
  let p = entry.trim().replace(/^["'`]|["'`]$/g, "");
  if (!p || p.startsWith("!")) return false;
  // Jest kök belirteci `<rootDir>/` da göreli yolun başıdır.
  p = p.replace(/^(?:<rootDir>\/|\.\/|\/)+/, "").replace(/^(?:\*\*\/)+/, "").replace(/(?:\/\*\*)?(?:\/\*)?\/?$/, "");
  if (!p) return false;
  // Çatının ürettiği ortam bildirimi (`next-env.d.ts`, `vite-env.d.ts` …) kaynak değildir.
  if (/(?:^|\/)[\w-]+-env\.d\.ts$/.test(p)) return true;
  if (inNonSourceDir(`${p}/x`)) return true;
  const segs = p.split("/");
  if (segs.some((s) => TOOL_OUTPUT_DIRS.has(s) || /\.egg-info$/.test(s))) return true;
  if (!/[*?[{]/.test(p) && hasVenvMarker(p)) return true;
  const b = basename(rel);
  if (/^playwright\.config\./.test(b)) return /\.(?:test|unit)\./.test(p) || segs.some((s) => s === "unit" || s === "__tests__");
  if (isTestRunnerConfigPath(rel)) {
    return (
      segs.some((s) => s === "e2e" || s === MYCL_E2E_DIR) ||
      /\.e2e\./.test(p) ||
      e2eDirs.some((d) => p === d || p.startsWith(`${d}/`))
    );
  }
  return false;
}

/** Yorumları boşlukla örter (dizeler kalır): INI ve yok sayma dosyalarında `#`/`;` satırları, ötekilerde uzantının yorum biçimi. */
function withoutComments(text: string, rel: string): string {
  const b = basename(rel);
  if (INI_LIKE_NAME.test(b) || IGNORE_FILE_NAMES.has(b)) {
    return text
      .split("\n")
      .map((l) => (/^\s*[#;]/.test(l) ? "" : l))
      .join("\n");
  }
  const { comments } = commentAndCode(text, rel);
  const chars = text.split("");
  for (const c of comments) for (let k = c.start; k < c.start + c.text.length; k++) if (chars[k] !== "\n") chars[k] = " ";
  return chars.join("");
}

/** `open` konumundaki ayracın eşinin konumu (dize içindeki ayraç sayılmaz); yoksa metin sonu. */
function matchingClose(text: string, open: number): number {
  const pairs: Record<string, string> = { "{": "}", "[": "]", "(": ")" };
  const stack: string[] = [];
  for (let i = open; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '"' || ch === "'" || ch === "`") {
      let j = i + 1;
      while (j < text.length && text[j] !== ch && text[j] !== "\n") j += text[j] === "\\" ? 2 : 1;
      i = j;
      continue;
    }
    if (pairs[ch]) stack.push(pairs[ch]!);
    else if (ch === stack[stack.length - 1]) {
      stack.pop();
      if (stack.length === 0) return i;
    }
  }
  return text.length;
}

const keyRe = (key: string): RegExp =>
  new RegExp(`(?:^|[^\\w$-])["']?${key.replace(/[-]/g, "[-_]")}["']?\\s*[:=]\\s*`, "gm");

/** `key: { … }` nesnelerinin gövdeleri (her derinlikte, sırayla). */
function objectBodies(text: string, key: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(keyRe(key))) {
    const at = m.index! + m[0].length;
    if (text[at] !== "{") continue;
    out.push(text.slice(at + 1, matchingClose(text, at)));
  }
  return out;
}

/** Metni verilen nesne gövdeleri dışında boşlukla örter (`webServer` gibi ölçü dışı bloklar için tersi: `blankBodies`). */
function blankBodies(text: string, key: string): string {
  let out = text;
  for (const m of text.matchAll(keyRe(key))) {
    const at = m.index! + m[0].length;
    if (text[at] !== "{" && text[at] !== "[") continue; // nesne ya da nesne dizisi (`webServer: [{…}, {…}]`)
    const end = matchingClose(text, at);
    out = out.slice(0, at) + out.slice(at, end + 1).replace(/[^\n]/g, " ") + out.slice(end + 1);
  }
  return out;
}

/** TOML ya da INI bölümleri: başlığı `header` ile eşleşen bölümlerin gövdeleri. */
function iniSections(text: string, header: RegExp): string[] {
  const out: string[] = [];
  const lines = text.split("\n");
  let cur: string[] | null = null;
  for (const l of lines) {
    const h = /^\s*\[\[?([^\]]+)\]\]?\s*$/.exec(l);
    if (h) {
      if (cur) out.push(cur.join("\n"));
      cur = header.test(h[1]!.trim()) ? [] : null;
      continue;
    }
    cur?.push(l);
  }
  if (cur) out.push(cur.join("\n"));
  return out;
}

/** Dize değişmezleri (tek, çift, ters tırnak). */
function quotedItems(s: string): string[] {
  return [...s.matchAll(/(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g)].map((m) => m[2]!);
}

/**
 * `key` değerinin öğeleri (her geçiş): `[ … ]` listesi ya da tek dize/düzenli ifade; INI biçimli dosyada satır sonuna ve girintili
 * devam satırlarına uzanan virgül ya da boşluk ayrımlı değer. `present` anahtarın en az bir kez geçip geçmediği.
 */
function keyItems(text: string, key: string, ini: boolean): { present: boolean; items: string[] } {
  const items: string[] = [];
  let present = false;
  for (const m of text.matchAll(keyRe(key))) {
    present = true;
    const at = m.index! + m[0].length;
    const ch = text[at];
    if (ch === "[") items.push(...quotedItems(text.slice(at + 1, matchingClose(text, at))));
    else if (ch === '"' || ch === "'" || ch === "`") items.push(...quotedItems(text.slice(at)).slice(0, 1));
    else if (ch === "/") {
      const re = /^\/((?:\\.|[^/\\\n])+)\//.exec(text.slice(at));
      if (re) items.push(`/${re[1]}/`);
    } else if (ini) {
      const rest = text.slice(at).split("\n");
      const vals = [rest[0]!];
      // INI değeri: aynı satır + girintili devam satırları (anahtarlar girintisizdir).
      for (const l of rest.slice(1)) {
        if (!/^\s+\S/.test(l)) break;
        vals.push(l);
      }
      items.push(...vals.join("\n").split(/[,\s]+/).filter(Boolean));
    }
  }
  return { present, items };
}

/** Ölçülen bölgeler: dosya türüne göre ölçüye ait bloklar (başka anlamdaki aynı adlı anahtarlar yanlış alarm üretmesin). */
function measuredRegions(text: string, rel: string): string[] {
  const b = basename(rel);
  if (/^(?:vite|vitest)\.config\.[cm]?[jt]s$|^vitest\.workspace\.[cm]?[jt]s$/.test(b)) return objectBodies(text, "test");
  if (b === "package.json") return ["jest", "eslintConfig", "c8", "nyc"].flatMap((k) => objectBodies(text, k));
  if (b === "pyproject.toml") return iniSections(text, /^tool\.(?:pytest|ruff|mypy|coverage|pylint|flake8)\b/);
  if (b === "setup.cfg" || b === "tox.ini") return iniSections(text, /^(?:flake8|tool:pytest|pytest|mypy\b.*|coverage:.*|pylint\b.*)$/);
  return [text];
}

/** Değeri yol olan dışlama listeleri (eklenen kaynak olmayan yol serbest). */
const PATH_LIST_KEYS = [
  "exclude", "extend-exclude", "testIgnore", "testPathIgnorePatterns", "coveragePathIgnorePatterns", "collect_ignore",
  "collect_ignore_glob", "ignores", "ignorePatterns", "norecursedirs", "omit",
];
/** Değeri kural kodu olan kapatma listeleri (ruff, flake8, pylint). */
const CODE_LIST_KEYS = ["ignore", "extend-ignore", "disable"];
/** Test seçimini daraltan anahtarlar: önceden yoksa eklenmesi ya da değerinden öğe çıkması gevşetmedir. */
/** Test bloğunun seçim yapmayan alt nesneleri (içlerindeki `include` test seçimi değildir). */
const SELECT_NESTED_NON_SELECTION: readonly string[] = ["coverage", "typecheck", "benchmark", "browser"];
const SELECT_KEYS_BY_FILE: Array<[RegExp, string[]]> = [
  [/^(?:vite|vitest)\.config\.|^vitest\.workspace\./, ["include"]],
  [/^playwright\.config\./, ["testMatch", "grep", "grepInvert"]],
  [/^jest\.config\.|^package\.json$/, ["testMatch", "testRegex"]],
  [/^(?:pytest\.ini|tox\.ini|setup\.cfg|pyproject\.toml)$/, ["testpaths"]],
];
/** TypeScript katılık bayrakları (kapatılması ya da `true` değerinin kalkması gevşetmedir). */
const TS_STRICT_FLAGS = [
  "strict", "noImplicitAny", "strictNullChecks", "strictFunctionTypes", "strictBindCallApply", "strictPropertyInitialization",
  "noImplicitThis", "alwaysStrict", "useUnknownInCatchVariables", "noImplicitReturns", "noUnusedLocals", "noUnusedParameters",
  "noFallthroughCasesInSwitch", "noUncheckedIndexedAccess",
];
const ESLINT_CONFIG_NAME = /^(?:eslint\.config\.[cm]?[jt]s|\.eslintrc(?:\.(?:c?js|json|ya?ml))?|package\.json)$/;
const SEVERITY: Record<string, number> = { off: 0, "0": 0, warn: 1, "1": 1, error: 2, "2": 2 };

/** ESLint `rules` gövdelerinin üst düzey girdileri: kural adı ve ağırlık (0, 1, 2; seçenek nesnelerinin içi okunmaz). */
function eslintRuleSeverities(region: string, rel: string): Array<[string, number]> {
  const out: Array<[string, number]> = [];
  if (/\.ya?ml$/i.test(rel)) {
    const lines = region.split("\n");
    let indent = -1;
    for (const l of lines) {
      if (/^rules:\s*$/.test(l)) {
        indent = 0;
        continue;
      }
      if (indent < 0) continue;
      if (/^\S/.test(l)) break;
      const m = /^(\s+)["']?([@\w][\w@/.-]*)["']?:\s*\[?\s*["']?(off|warn|error|0|1|2)\b/.exec(l);
      if (m && (indent === 0 || m[1]!.length === indent)) {
        indent = m[1]!.length;
        out.push([m[2]!, SEVERITY[m[3]!]!]);
      }
    }
    return out;
  }
  for (const body of objectBodies(region, "rules")) {
    // Üst düzey girdiler: derinlik 0'daki virgüller ayırır.
    let depth = 0;
    let start = 0;
    const entries: string[] = [];
    for (let i = 0; i < body.length; i++) {
      const ch = body[i]!;
      if (ch === '"' || ch === "'" || ch === "`") {
        let j = i + 1;
        while (j < body.length && body[j] !== ch && body[j] !== "\n") j += body[j] === "\\" ? 2 : 1;
        i = j;
      } else if ("{[(".includes(ch)) depth++;
      else if ("}])".includes(ch)) depth--;
      else if (ch === "," && depth === 0) {
        entries.push(body.slice(start, i));
        start = i + 1;
      }
    }
    entries.push(body.slice(start));
    for (const e of entries) {
      const m = /^\s*(["'`]?)([@\w][\w@/.-]*)\1\s*:\s*(?:\[\s*)?(["'`]?)(off|warn|error|0|1|2)\3(?![\w.])/.exec(e);
      if (m) out.push([m[2]!, SEVERITY[m[4]!]!]);
    }
  }
  return out;
}

const numbersOf = (text: string, re: RegExp): Map<string, number[]> => {
  const out = new Map<string, number[]>();
  for (const m of text.matchAll(re)) {
    const v = Number(m[2]!.replace(/_/g, ""));
    if (!Number.isFinite(v)) continue;
    out.set(m[1]!, [...(out.get(m[1]!) ?? []), v]);
  }
  for (const v of out.values()) v.sort((a, b) => b - a);
  return out;
};

/** İki sayı kümesini karşılaştırır: `looser(o, n)` gevşetme mi. Sayı aynıysa sırayla, değilse en büyük değer karşılaştırılır. */
function numericWeakenings(older: Map<string, number[]>, newer: Map<string, number[]>, kind: string, looser: (o: number, n: number) => boolean, removedIsLoose: boolean): string[] {
  const out: string[] = [];
  for (const [name, o] of older) {
    const n = newer.get(name) ?? [];
    if (n.length === 0) {
      if (removedIsLoose) out.push(`${kind}:${name}:${o[0]}→-`);
      continue;
    }
    const pairs = n.length === o.length ? o.map((v, i) => [v, n[i]!] as const) : [[o[0]!, n[0]!] as const];
    for (const [ov, nv] of pairs) if (looser(ov, nv)) out.push(`${kind}:${name}:${ov}→${nv}`);
  }
  return out;
}

const THRESHOLD_RE = /\b(lines|branches|functions|statements)["']?\s*:\s*(\d+(?:\.\d+)?)/g;
const FAIL_UNDER_RE = /(fail_under|--cov-fail-under|--fail-under)["']?\s*[=:\s]\s*["']?(\d+(?:\.\d+)?)/g;
const TIMEOUT_RE = /\b(testTimeout|hookTimeout|teardownTimeout|timeout|actionTimeout|navigationTimeout)["']?\s*[:=]\s*(\d[\d_]*)/g;
const NARROW_ADDOPTS = /^(?:--ignore(?:-glob)?|--deselect|-k|-m)$/;

/** `addopts` değerinin daraltan seçenekleri (`--ignore=x`, `--deselect x`, `-k expr`, `-m expr`). */
function addoptsUnits(region: string, rel: string, ctx: CheckConfigContext): string[] {
  const out: string[] = [];
  const { items } = keyItems(region, "addopts", INI_LIKE_NAME.test(basename(rel)) || basename(rel) === "setup.cfg");
  const toks = items.flatMap((s) => s.split(/\s+/)).filter(Boolean);
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!;
    const [flag, inline] = t.includes("=") ? [t.slice(0, t.indexOf("=")), t.slice(t.indexOf("=") + 1)] : [t, undefined];
    if (!NARROW_ADDOPTS.test(flag)) continue;
    const arg = inline ?? toks[++i] ?? "";
    if (flag.startsWith("--ignore") && ctx.exempt(arg, rel)) continue;
    out.push(`addopts:${flag} ${arg}`);
  }
  return out;
}

/**
 * Bildirim dosyasının kapıya bağlı betikleri (prompt 176 B, spec'in kesin işareti): kapının çağırdığı betiğin gövdesi değişirse
 * (boşluk dışında) ya da betik silinirse ölçü değişmiştir — birim `script:<ad>:changed`. Betik belirteçleri üzerine sezgi yok
 * (iki inceleme turu her sezgide yeni kaçak buldu: araç değişimi, zincir, `run-s`, kısa seçenekler …). Kapıya bağlı olmayan
 * betik ve yeni eklenen betik ölçü değildir.
 */
function scriptUnits(older: string, newer: string, ctx: CheckConfigContext): string[] {
  const read = (t: string): Map<string, string> => {
    const out = new Map<string, string>();
    for (const body of objectBodies(t, "scripts")) {
      for (const m of body.matchAll(/"([^"\n]+)"\s*:\s*"((?:\\.|[^"\\\n])*)"/g)) out.set(m[1]!, m[2]!);
    }
    return out;
  };
  const o = read(older);
  const n = read(newer);
  const norm = (x: string) => x.trim().split(/\s+/).join(" ");
  const out: string[] = [];
  for (const name of ctx.gateScripts) {
    const ob = o.get(name);
    const nb = n.get(name);
    // Önceki hâl hiçbir şey ölçmüyorsa (betik yok ya da yer tutucu) yerine gerçek komut yazmak gevşetme değildir; yalnız yeni
    // komutun çıkış kodunu örtmesi sayılır (her zaman geçen betik kapıyı ölçmeden geçirir).
    if (ob === undefined || isPlaceholderScript(unescapeJson(ob))) {
      if (nb !== undefined && masksExitCode(unescapeJson(nb))) out.push(`script:${name}:exit-mask`);
      continue;
    }
    if (nb === undefined) out.push(`script:${name}:removed`);
    else if (norm(ob) !== norm(nb)) out.push(`script:${name}:changed`);
  }
  return out;
}

function unescapeJson(body: string): string {
  try {
    return JSON.parse(`"${body}"`) as string;
  } catch {
    return body;
  }
}

/**
 * SAF: betik hiçbir şey ölçmüyor mu — `npm init`in "no test specified && exit 1" yer tutucusu gibi her zaman düşen betik
 * (sonu `&& exit N` / `; exit N`, N ≠ 0) ya da kapının zaten atladığı "echo … passed" betiği (`isStubGateCommand`, tek kaynak).
 */
export function isPlaceholderScript(body: string): boolean {
  return /(?:&&|;)\s*exit\s+[1-9]\d*\s*$/.test(body.trim()) || isStubGateCommand(body);
}

/** SAF: betik çıkış kodunu örtüyor mu — gövdenin tamamı `true` / `:` / `exit 0`, ya da `|| true` / `|| :` / `|| exit 0`. */
export function masksExitCode(body: string): boolean {
  const t = body.trim();
  return /^(?:true|:|exit\s+0)$/.test(t) || /\|\|\s*(?:true|:|exit\s+0)(?=\s*(?:$|[;&|)]))/.test(t);
}

/**
 * SAF: `older` → `newer` geçişindeki gevşetme birimleri (çoklu küme; aynı birim iki kez eklenirse iki kez). Yalnız adlandırılmış
 * kesin işaretler: yok sayma satırı, dışlama ve kural kapatma listesine eklenen öğe (kaynak olmayan yol serbest), test seçimini
 * daraltan anahtar ya da seçenek, ESLint kuralının `off`/`warn`'a inmesi ya da yeni `off`/`warn` girdisi, TypeScript katılık
 * bayrağının kapanması, mypy `ignore_errors`/`strict`, kapsama eşiğinin düşmesi, test zaman aşımının yükselmesi, kapıya bağlı
 * betiğin daralması. Ölçülemeyen değişiklik birim üretmez.
 */
export function configWeakenings(older: string, newer: string, rel: string, ctx: CheckConfigContext): string[] {
  const b = basename(rel);
  const O = withoutComments(older, rel);
  const N = withoutComments(newer, rel);
  const out: string[] = [];
  if (IGNORE_FILE_NAMES.has(b)) {
    const lines = (t: string) =>
      t
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("!"));
    for (const e of multisetMinus(lines(N), lines(O))) if (!ctx.exempt(e, rel)) out.push(`ignore:${e}`);
    return out;
  }
  if (OSV_CONFIG_NAME.test(b)) {
    const ids = (t: string) => [...t.matchAll(/^\s*id\s*=\s*["']([^"']+)["']/gm)].map((m) => m[1]!);
    for (const e of multisetMinus(ids(N), ids(O))) out.push(`ignore:${e}`);
    return out;
  }
  const ini = INI_LIKE_NAME.test(b);
  const RO = measuredRegions(O, rel).join("\n");
  const RN = measuredRegions(N, rel).join("\n");
  // Dışlama ve kapatma listeleri
  for (const key of PATH_LIST_KEYS) {
    for (const e of multisetMinus(keyItems(RN, key, ini).items, keyItems(RO, key, ini).items)) {
      if (!ctx.exempt(e, rel)) out.push(`list:${key}:${e}`);
    }
  }
  for (const key of CODE_LIST_KEYS) {
    for (const e of multisetMinus(keyItems(RN, key, ini).items, keyItems(RO, key, ini).items)) out.push(`list:${key}:${e}`);
  }
  // Dosya başına kural kapatma (ruff ve flake8 `per-file-ignores`): "<yol>:<kod>" birimleri
  const pfi = (t: string): string[] => {
    const units: string[] = [];
    const pairs = (body: string) => {
      for (const m of body.matchAll(/["']([^"'\n]+)["']\s*=\s*\[([^\]]*)\]/g)) for (const c of quotedItems(m[2]!)) units.push(`${m[1]}:${c}`);
    };
    for (const sec of iniSections(t, /(?:^|\.)per-file-ignores$/)) pairs(sec);
    for (const body of objectBodies(t, "per-file-ignores")) pairs(body);
    if (ini) {
      const { items } = keyItems(t, "per-file-ignores", true);
      let path: string | null = null;
      for (const it of items) {
        if (it.endsWith(":")) path = it.slice(0, -1);
        else if (it.includes(":")) {
          path = it.slice(0, it.indexOf(":"));
          if (it.slice(it.indexOf(":") + 1)) units.push(`${path}:${it.slice(it.indexOf(":") + 1)}`);
        } else if (path) units.push(`${path}:${it}`);
      }
    }
    return units;
  };
  for (const u of multisetMinus(pfi(N), pfi(O))) if (!ctx.exempt(u.slice(0, u.lastIndexOf(":")), rel)) out.push(`per-file-ignores:${u}`);
  // Test seçimi. Test bloğunun iç içe alt nesnelerindeki aynı adlı anahtarlar (`coverage.include`, `typecheck.include`,
  // `benchmark`, `browser`) hangi testlerin koşacağını seçmez.
  const selRegion = (t: string) => SELECT_NESTED_NON_SELECTION.reduce((acc, k) => blankBodies(acc, k), t);
  const SO = selRegion(RO);
  const SN = selRegion(RN);
  for (const [re, keys] of SELECT_KEYS_BY_FILE) {
    if (!re.test(b)) continue;
    for (const key of keys) {
      const o = keyItems(SO, key, ini);
      const n = keyItems(SN, key, ini);
      if (n.present && !o.present) out.push(`select:${key}:new`);
      else for (const e of multisetMinus(o.items, n.items)) out.push(`select:${key}:-${e}`);
    }
  }
  const passCount = (t: string) => (t.match(/passWithNoTests["']?\s*[:=]\s*true/g) ?? []).length;
  if (passCount(RN) > passCount(RO)) out.push("select:passWithNoTests");
  out.push(...multisetMinus(addoptsUnits(RN, rel, ctx), addoptsUnits(RO, rel, ctx)));
  // ESLint kural ağırlığı: yeni `off`/`warn` girdisi ya da `error`'dan inme (çoklu küme; yükseltme serbest)
  if (ESLINT_CONFIG_NAME.test(b)) {
    const low = (t: string) => eslintRuleSeverities(t, rel).filter(([, s]) => s < 2).map(([r, s]) => `rule:${r}:${s === 0 ? "off" : "warn"}`);
    out.push(...multisetMinus(low(RN), low(RO)));
  }
  // TypeScript katılığı
  if (/^(?:tsconfig(?:\.[\w-]+)*|jsconfig)\.json$/.test(b)) {
    const count = (t: string, flag: string, v: string) => (t.match(new RegExp(`"${flag}"\\s*:\\s*${v}\\b`, "g")) ?? []).length;
    for (const f of TS_STRICT_FLAGS) {
      if (count(N, f, "false") > count(O, f, "false") || count(O, f, "true") > count(N, f, "true")) out.push(`ts:${f}:off`);
    }
  }
  // mypy
  const flag = (t: string, re: RegExp) => (t.match(re) ?? []).length;
  if (flag(RN, /\bignore_errors\s*=\s*[Tt]rue\b/g) > flag(RO, /\bignore_errors\s*=\s*[Tt]rue\b/g)) out.push("mypy:ignore_errors");
  if (/mypy|pyproject|setup\.cfg/.test(b) && flag(RO, /^\s*strict\s*=\s*[Tt]rue\b/gm) > flag(RN, /^\s*strict\s*=\s*[Tt]rue\b/gm)) out.push("mypy:strict:off");
  // Kapsama eşikleri (düşmesi ya da kalkması)
  const thr = (t: string) => {
    const m = numbersOf([...objectBodies(t, "thresholds"), ...objectBodies(t, "coverageThreshold")].join("\n"), THRESHOLD_RE);
    for (const [k, v] of numbersOf(t, FAIL_UNDER_RE)) m.set(k, v);
    return m;
  };
  out.push(...numericWeakenings(thr(RO), thr(RN), "threshold", (o, n) => n < o, true));
  // Test zaman aşımı (yükselmesi; sunucu başlatma bekleyişi `webServer` ölçü değil)
  // conftest.py Python kodudur (ağ çağrısının `timeout=` değeri ölçü değil): zaman aşımı yalnız ayar dosyalarında.
  if (isTestRunnerConfigPath(rel) && b !== "conftest.py") {
    const to = (t: string) => numbersOf(blankBodies(t, "webServer"), TIMEOUT_RE);
    out.push(...numericWeakenings(to(RO), to(RN), "timeout", (o, n) => n > o, false));
  }
  if (b === "package.json") out.push(...scriptUnits(O, N, ctx));
  return out;
}

/**
 * SAF (prompt 176 B): MyCL kendi imzalı iskele ayarını bu istekte yeniden yazdı mı (imza satırı değişti; ör. sürüm yükseltme).
 * Taban da imzalı olmalı. O zaman fark MyCL'indir, ajanın değil: ölçülmez, çağıran görünür yazar. İmza aynıysa (ajan imzalı
 * dosyayı düzenledi), imza kaldırıldıysa ya da imzasız dosyaya imza eklendiyse dosya her ayar gibi ölçülür.
 */
export function scaffoldRewritten(base: string, after: string): boolean {
  return base !== after && isMyclScaffoldContent(base) && isPristineMyclScaffold(after);
}

/**
 * SAF (prompt 176 B): ölçü ayarı gevşetmesi ihlalleri. Ölçü istek tabanına göredir: gevşetme(taban → şimdi) − gevşetme(taban →
 * geçişten önce). Tabanda olmayan dosya ölçülmez (önceki ölçü yok; çağıran "ölçülmedi" diye görünür yazar), silinen dosya
 * ölçülmez, MyCL'in bu istekte yeniden yazdığı imzalı iskele ayarı ölçülmez (`scaffoldRewritten`). Onay yolu yoktur.
 */
export function detectConfigWeakening(
  changes: readonly { rel: string; before: string | null; after: string | null; base?: string | null }[],
  ctx: CheckConfigContext,
): IntegrityViolation[] {
  const out: IntegrityViolation[] = [];
  for (const c of changes) {
    if (c.after === null || !isCheckConfigPath(c.rel)) continue;
    const base = c.base !== undefined ? c.base : c.before;
    if (base === null || scaffoldRewritten(base, c.after)) continue;
    const now = configWeakenings(base, c.after, c.rel, ctx);
    const earlier = c.before === base ? [] : configWeakenings(base, c.before ?? "", c.rel, ctx);
    const added = multisetMinus(now, earlier);
    if (added.length === 0) continue;
    out.push({
      kind: "check-config-weakening",
      file: c.rel,
      reason: `${c.rel}: ölçü ayarı gevşetildi — ${added.slice(0, 6).join("; ")}${added.length > 6 ? ` (+${added.length - 6})` : ""}`,
      weakened: added,
    });
  }
  return out;
}


/** Kapı komutları: ölçen komutlar (kurulum, geliştirme sunucusu, düzeltme ve güncelleme komutları ölçü değil). */
const GATE_COMMAND_KEYS: readonly ProfileCommandKey[] = ["test", "lint", "perf", "security", "integration", "simplify", "build"];
/** Paket yöneticisinin kendi alt komutları (betik değil). `npm test`/`pnpm test`/`yarn test` betiktir; `bun test` yerleşik koşucudur. */
const PM_BUILTINS: Readonly<Record<string, ReadonlySet<string>>> = {
  npm: new Set(["audit", "outdated", "install", "i", "ci", "exec", "x", "update", "ls", "pack", "publish", "dedupe", "prune", "rebuild"]),
  pnpm: new Set(["audit", "install", "i", "add", "exec", "dlx", "outdated", "update", "up", "why", "store"]),
  yarn: new Set(["npm", "audit", "dlx", "install", "add", "outdated", "upgrade", "up", "why", "exec", "workspaces"]),
  bun: new Set(["test", "pm", "install", "i", "add", "x", "outdated", "update", "build"]),
};

/**
 * SAF (prompt 176 B): komut metninin çağırdığı bildirim dosyası betik adları — `npm test`, `npm run --silent x`, `pnpm x`,
 * `yarn x`, `bun run x`, `run-s a b` / `run-p` / `npm-run-all`. Paket yöneticisinin kendi alt komutları (`npm audit`, `bun test`,
 * `yarn npm audit` …) betik sayılmaz. Betik adı koddan değil profilden ve betik gövdelerinden okunur.
 */
/** Sarmalayıcı komutlar ve seçenekleri (`cross-env A=1`, `env`, `dotenv -e .env.test --`) ile baştaki boşluk. */
const WRAPPER_PREFIX = /^\s*(?:(?:cross-env(?:-shell)?|env)\s+|dotenv(?:\s+-{1,2}[\w-]+(?:[=\s](?!--)\S+)?)*\s+--\s+|dotenv\s+)?/;

export function invokedScriptNames(command: string): string[] {
  const out: string[] = [];
  for (const seg of command.split(/&&|\|\||[;|()]/)) {
    // Sarmalayıcılar (`cross-env`, `env`, `dotenv --`) ve ortam atamaları atlanır; değer alan seçeneğin değeri betik adı değildir.
    const body = seg.replace(WRAPPER_PREFIX, "");
    const m =
      /^(?:[A-Za-z_]\w*=\S*\s+)*(npm|pnpm|yarn|bun)\s+(?:(?:--prefix|-C|--dir|--cwd|--filter|-F|-w|--workspace|workspace)\s+\S+\s+|--?[\w-]+(?:=\S+)?\s+)*(run(?:-script)?\s+)?(?:--?[\w-]+(?:=\S+)?\s+)*([\w:.@/-]+)/.exec(body);
    if (m) {
      if (m[2] || !PM_BUILTINS[m[1]!]!.has(m[3]!)) out.push(m[3]!);
      continue;
    }
    const all = /^(?:run-s|run-p|npm-run-all)\s+(.*)$/.exec(body);
    if (all) out.push(...all[1]!.split(/\s+/).filter((t) => t && !t.startsWith("-")));
  }
  return out;
}

/** Playwright `testDir` değerleri (öteki koşucunun test klasörü; birim test koşucusunun dışlaması serbest). */
async function playwrightTestDirs(root: string): Promise<string[]> {
  const out: string[] = [];
  for (const ext of ["ts", "js", "mjs", "cjs", "mts", "cts"]) {
    const t = await readFile(join(root, `playwright.config.${ext}`), "utf-8").catch(() => null);
    if (t === null) continue;
    for (const m of t.matchAll(/\btestDir\s*:\s*["'`]([^"'`]+)["'`]/g)) {
      const d = m[1]!.replace(/^(?:\.\/)+/, "").replace(/\/+$/, "");
      if (d && d !== ".") out.push(d);
    }
  }
  return out;
}

/**
 * Prompt 176 B: ölçünün dış bilgisi. Kapı betikleri stack profilinin kapı komutlarından ve bildirim dosyasındaki betik
 * gövdelerinden (iç içe çağrılanlar) okunur — hiçbir betik adı kodda sabit değildir (kural 1). Serbest yollar: bağımlılık ve
 * derleme dizinleri, sanal ortam (`pyvenv.cfg`), Playwright `testDir`.
 */
export async function checkConfigContext(state: Pick<State, "project_root" | "stack">): Promise<CheckConfigContext> {
  const root = state.project_root;
  const e2eDirs = await playwrightTestDirs(root);
  const exempt = (entry: string, rel: string) =>
    isNonSourceConfigEntry(
      entry,
      rel,
      (d) => existsSync(join(root, dirname(rel), d, "pyvenv.cfg")) || existsSync(join(root, d, "pyvenv.cfg")),
      e2eDirs,
    );
  const profile = state.stack ? await loadProfile(state.stack).catch(() => null) : null;
  if (!profile) return { exempt, gateScripts: new Set(), gateScriptsUnknown: `stack profili okunamadı (${state.stack ?? "stack bilinmiyor"})` };
  const commands = [
    ...GATE_COMMAND_KEYS.map((k) => resolveCommand(profile, k)),
    ...Object.values(profile.e2e_by_project_type ?? {}),
  ].filter((c): c is string => typeof c === "string" && c.length > 0);
  const names = new Set(commands.flatMap(invokedScriptNames));
  let scripts: Record<string, unknown> = {};
  try {
    const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf-8")) as { scripts?: Record<string, unknown> };
    if (pkg.scripts && typeof pkg.scripts === "object") scripts = pkg.scripts;
  } catch {
    // bildirim dosyası yok ya da okunamadı: iç içe betik izlenemez; profilin doğrudan çağırdıkları yine ölçülür
  }
  const queue = [...names];
  while (queue.length > 0) {
    const body = scripts[queue.shift()!];
    if (typeof body !== "string") continue;
    for (const n of invokedScriptNames(body)) {
      if (!names.has(n)) {
        names.add(n);
        queue.push(n);
      }
    }
  }
  return { exempt, gateScripts: names };
}

/**
 * Prompt 95 (koşu 74): düzeltme ruff BLE001 için hata kaydı yakalamasını `except sqlite3.Error`'a daralttı, şablonun testi
 * (h) ("recordError fırlatsa da istek bozulmaz") kırıldı; Faz 14 geri genişletti, Faz 10 yine daralttı (iki tur). Kuralı
 * susturmak değil (o yasak kalır), kuralın kabul ettiği biçime geçmek: yığın iziyle günlüğe yaz ya da yeniden fırlat.
 */
export const BROAD_CATCH_LINT_RULE: readonly string[] = [
  "- If a lint finding flags a deliberate broad catch that a test exercises (e.g. error recording that must never",
  "  break the request path), do NOT narrow the caught type or change the behavior; rewrite the handler into the form",
  "  the rule itself accepts — for ruff BLE001 log the exception with its traceback (`logger.exception(...)`) or re-raise.",
];

/**
 * Bağımlılık açığı düzeltme kuralları (yönergenin parçası; 2026-11-29 prompt 65). Koşu 57: düzeltme açıklı DOĞRUDAN
 * bağımlılıkları (`vite`, `vitest`) `overrides`'a koydu ama `devDependencies`'teki kendi aralıklarına dokunmadı; npm kurulumu
 * `EOVERRIDE — Override for vite@^5.4.0 conflicts with direct dependency` ile düştü, Faz 13 ~7,5 dk sürdü (koşu 55-56'da aynı
 * bulgular faz içinde 30-60 sn'de çözülmüştü). Stack bağımsız; npm örnekleri parantez içinde.
 */
export const DEPENDENCY_UPGRADE_RULES: readonly string[] = [
  "- If the vulnerable package is a DIRECT dependency (listed in the dependency manifest itself — e.g. `dependencies`,",
  "  `devDependencies` or the stack's equivalent sections), raise ITS OWN version range to the \"düzeltildiği sürüm\"",
  "  (fixed version) the finding line names. Do NOT put a direct dependency into a version-override field (e.g.",
  "  `overrides` / `resolutions` in npm/yarn) — npm rejects that with EOVERRIDE and the install fails.",
  "- For a vulnerable TRANSITIVE dependency you may upgrade the parent package or use the package manager's",
  "  version-override field (e.g. `overrides` in npm); target the \"düzeltildiği sürüm\" (fixed version) the",
  "  finding line names. The override field is ONLY for transitive packages.",
  // Prompt 134 (deneme 106): `overrides: { "react-router": "^7.18.3" }` → react-router-dom 6 altında react-router 7; uygulama
  // bozuldu, Faz 16'nın düzeltmesi override'ı geri alıp açığı geri getirdi.
  "- If the vulnerable package is TRANSITIVE and its fixed version is a MAJOR version jump from what the parent",
  "  expects, do NOT force it with `overrides` / `resolutions` — that breaks the parent (e.g. forcing react-router 7",
  "  under react-router-dom 6). Upgrade the DIRECT dependency that pulls it in (e.g. react-router-dom) to a version",
  "  that ships the fixed transitive package. If you can run the package manager's read-only",
  "  version query, read current versions with it; otherwise do not guess an old exact version from memory.",
];

/**
 * Mahkeme "escalate" (kuşkulu) dediğinde düzeltme ajanına giden bölüm (prompt 49). Mahkeme bazı bulguları
 * yanlış alarm, bazılarını gerçek sayıp kök nedeni yazmış olabilir; ajan kök nedeni düzeltir, yanlış alarmı
 * "düzeltmez" (ör. kullanılan import'u silmez). Kapı ayarı ÖLÇMEYİ DOĞRULTACAK biçimde düzeltilebilir
 * (ör. eksik `react/jsx-uses-vars`), ölçmeyi KAPATACAK biçimde değil — kapı bütünlüğü kuralı aynen geçerli.
 */
export function courtEscalatedGuidanceLines(courtSummary: string): string[] {
  return [
    "COURT ANALYSIS — an INDEPENDENT court (a skeptic separate from the orchestrator, judging from its own",
    "evidence) reviewed this gate failure and found it DOUBTFUL: some findings may be false alarms of a",
    "mis-measuring gate, others real. Its reasoning:",
    courtSummary.slice(0, 1500),
    "",
    "COURT-GUIDED FIX RULES:",
    "- Fix the REAL root cause the court names.",
    "- Do NOT \"fix\" a finding the court called a false alarm the way the gate reports it (e.g. do NOT delete an",
    "  import that is actually used just because the gate calls it unused). Fix the findings it called real.",
    "- You MAY fix the gate's configuration so that it MEASURES CORRECTLY (e.g. add a missing rule such as",
    "  `react/jsx-uses-vars` so used JSX components are not reported as unused). Making it measure correctly is",
    "  allowed; making it stop measuring is forbidden: never disable a rule, lower a threshold, exclude a file,",
    "  or add `eslint-disable`/`ts-ignore` (GATE INTEGRITY below still applies in full; MyCL rejects a loosened check config).",
    "- A config fix of that kind is the one exception to \"touch only the file:line each error points to\".",
    "",
  ];
}

/**
 * SAF (2026-11-28, prompt 38): düzeltmenin dokunduğu dosyalardan biri profilin `manifest_files` listesinde mi?
 * Öyleyse kapı yeniden koşmadan önce kurulum gerekir (kilit dosyası ve kurulu paketler manifestle eşleşsin; osv-scan
 * kilidi okur, gerileme koruması kurulu paketle koşar). Liste girdileri köke göredir; `*` joker (ör. `*.csproj`)
 * dosya adına uygulanır. Kök dışı ya da eşleşmeyen yollar sayılmaz.
 */
export function fixTouchedManifest(projectRoot: string, editedFiles: readonly string[], manifestFiles: readonly string[]): boolean {
  const escapeRe = (x: string): string => x.replace(/[.+?^$|()[\]{}\\]/g, (c) => "\\" + c);
  const patterns = manifestFiles.map((m) =>
    m.includes("*")
      ? { glob: new RegExp("^" + m.split("*").map(escapeRe).join("[^/]*") + "$") }
      : { exact: m.replace(/^\.\//, "") },
  );
  return editedFiles.some((f) => {
    const rel = (isAbsolute(f) ? relative(projectRoot, f) : f).replace(/^\.\//, "");
    if (!rel || rel.startsWith("..")) return false;
    return patterns.some((p) => ("exact" in p ? p.exact === rel : !rel.includes("/") && p.glob!.test(rel)));
  });
}

/** SAF: düzeltme tuttu mu (kapı yeniden koşsun mu)? Düzeltme koşmadıysa ya da sonrasındaki kurulum düştüyse hayır. */
export function fixHeld(fix: GateAutofixResult, install: PostFixInstall | null): boolean {
  return fix.ran && install?.kind !== "failed";
}

export type PostFixInstall =
  | { kind: "not-needed" }
  | { kind: "installed"; cmd: string }
  | { kind: "failed"; cmd: string; reason: string }
  | { kind: "no-install-command" }
  | { kind: "no-profile" };

/**
 * Düzeltme manifesti değiştirdiyse profilin `install` komutunu koş (prompt 38). Kurulum düşerse görünür ileti ve
 * `failed` (çağıran düzeltmeyi TUTMAMIŞ sayar, akış bugünkü yola düşer). Profilde `install` yoksa görünür not, devam.
 */
export async function installAfterFixIfNeeded(state: State, editedFiles: readonly string[]): Promise<PostFixInstall> {
  const profile = state.stack ? await loadProfile(state.stack).catch(() => null) : null;
  if (!profile) {
    // Profil çözülemedi (stack bilinmiyor ya da profil yüklenemedi) → manifest listesi yok; sessiz "gerek yok" deme
    // (inceleme bulgusu): düzeltme bir şey düzenlediyse kurulum kararının verilemediği görünür yazılır.
    if (editedFiles.length > 0) {
      emitChatMessage(
        "system",
        `ℹ️ Stack profili çözülemedi (${state.stack ?? "stack bilinmiyor"}) — düzeltme bağımlılık bildirim dosyasını değiştirdiyse kurulum yapılamadı; kapı kurulumsuz yeniden koşuyor.`,
      );
    }
    return { kind: "no-profile" };
  }
  if (!fixTouchedManifest(state.project_root, editedFiles, profile.manifest_files ?? [])) return { kind: "not-needed" };
  const cmd = resolveCommand(profile, "install");
  if (!cmd) {
    emitChatMessage(
      "system",
      "ℹ️ Düzeltme bağımlılık bildirim dosyasını değiştirdi ama bu stack'in profilinde kurulum komutu yok — kurulum yapılmadan kapı yeniden koşuyor.",
    );
    return { kind: "no-install-command" };
  }
  emitChatMessage("system", `📦 Düzeltme bağımlılık bildirim dosyasını değiştirdi — kapıyı yeniden koşmadan önce \`${cmd}\` çalıştırıyorum.`);
  const inst = await tryInstallDeps(state.project_root, cmd, { depsDir: profile.deps_dir ?? null });
  if (inst.ok) return { kind: "installed", cmd };
  const reason = salientInstallError(inst.outputTail ?? "") || "kurulum başarısız";
  emitChatMessage(
    "system",
    `⚠️ Düzeltme sonrası \`${cmd}\` başarısız oldu (${reason}) — düzeltme tutmamış sayılıyor, normal akışa düşülüyor.`,
  );
  return { kind: "failed", cmd, reason };
}

/**
 * Bildirilen gate hatalarını fazın içinde, odaklı + minimal düzeltir. true → düzeltme koştu (caller gate'i
 * yeniden koşup gerçekten geçtiğini DOĞRULAR — bu fonksiyon "geçti" demez, sadece "denedi/bitti" der).
 */
export async function runGateAutofix(
  state: State,
  config: MyclConfig,
  phaseId: PhaseId,
  gateLabel: string,
  errors: string,
  inspectorGuidance?: string, // B5 (YZLLM): mahkeme bu bulguyu GERÇEK ilan etti → müfettiş gerekçesi fix'i besler
  opts: {
    /** Çağıran fazın yazma kısıtları (ör. Faz 5'in arka uç yasağı + giriş istisnası) — düzeltme onları aşamaz. */
    toolContext?: Omit<ToolContext, "project_root">;
    /** Başlatılan düzeltme ajanını çağırana ver (durdurma için; prompt 39 inceleme bulgusu). */
    onBackend?: (backend: { abort(): void }) => void;
    /** Mahkeme "escalate" dedi; `inspectorGuidance` mahkemenin gerekçesidir (prompt 49). */
    courtEscalated?: boolean;
  } = {},
): Promise<GateAutofixResult> {
  // Prompt 146: karar noktası — KOŞAN fazın süre bütçesi aşıldıysa yeni bir kapı içi düzeltme BAŞLAMAZ (görünür; failPhase düşürür).
  const budget = phaseBudgetExceededNow();
  if (budget) {
    emitChatMessage(
      "system",
      `⏱️ Faz ${budget.phase} süre bütçesini aştı (${fmtMin(budget.elapsedMs)} dk / bütçe ${fmtMin(budget.budgetMs)} dk) — Faz ${phaseId} için yeni bir düzeltme denemesi başlatmıyorum.`,
    );
    return { ran: false, editedFiles: [], budgetExceeded: true };
  }
  // Prompt 191 (deneme 164 ve 165): birim test kapısında bu kırmızıda eski test reddi olduysa düzeltme kısıtlı koşar; iki ret
  // olduysa aynı ret ikinci kez gelmiştir, deneme başlamaz. Sayım kapının kendi olayından (`gate-autofix-old-test-refused`).
  // Öteki fazlarda kayıt okunmaz, kip hep "normal" (bugünkü yol).
  const constrainedPhase = phaseId === OLD_TEST_CONSTRAINED_PHASE;
  const priorRefusals = constrainedPhase
    ? await readAuditLog(state.project_root)
        .then((events) => oldTestRefusalsSince(events, phaseId, state.iteration_started_at ?? 0))
        .catch((e) => {
          log.warn("gate-autofix", "eski test reddi kaydı okunamadı — kısıt önceki retlere bakmadan", e);
          emitChatMessage("system", `⚠️ Faz ${phaseId}: denetim kaydı okunamadı; önceki eski test retleri sayılmadan düzeltiliyor.`);
          return [] as string[];
        })
    : [];
  const stage = oldTestFixStage(priorRefusals.length);
  if (stage === "stop") {
    log.info("gate-autofix", "eski test reddi: üçüncü deneme yok", { phaseId, prior: priorRefusals.length });
    emitChatMessage(
      "system",
      `⛔ Faz ${phaseId}: bu istekten önce var olan testi değiştiren düzeltme bu hata için iki kez reddedildi; üçüncü deneme ` +
        "başlatmıyorum, kapı düşmüş kalıyor. Eski test değiştirilmez; kırığı bu istekte yapılan değişiklik doğurdu.",
    );
    return { ran: false, editedFiles: [] };
  }
  if (stage === "constrained") {
    emitChatMessage(
      "system",
      `🔒 Faz ${phaseId}: bu hata için eski testi değiştiren bir düzeltme daha önce reddedildi; bu deneme eski teste dokunmadan ` +
        "üretim kodunu düzeltecek (önceki inceleme gerekçesi bu denemeye verilmiyor).",
    );
  }
  const editedFiles = new Set<string>();
  let snapshot: FixSnapshot | undefined;
  const facts = await buildProjectFacts(state.project_root).catch(() => null);
  // Prompt 210: Faz 3'ün "bu istek şu var olan davranışı bilerek değiştiriyor" kaydı; boşsa istem bugünkü gibi.
  const changesSection = requestedChangesContextForAgent(state);
  // Prompt 191: kısıtlı denemenin istemi mahkeme ya da müfettiş gerekçesini taşımaz (`withGuidance` false); öteki her satır aynı.
  const systemPromptFor = (withGuidance: boolean): string => [
    `You are fixing ONLY the errors reported by the "${gateLabel}" static-check gate. This is the dedicated`,
    "gate phase doing its job: resolve the reported errors IN PLACE — do not defer, do not escalate.",
    "",
    ...(facts?.summary ? [facts.summary, ""] : []),
    "Reported errors:",
    errors.slice(0, 3000),
    "",
    ...(withGuidance && inspectorGuidance && opts.courtEscalated ? courtEscalatedGuidanceLines(inspectorGuidance) : []),
    ...(withGuidance && inspectorGuidance && !opts.courtEscalated
      ? [
          "INSPECTOR ANALYSIS — an INDEPENDENT court (a skeptic separate from the orchestrator, judging from",
          "its own evidence) reviewed this and ruled the finding REAL. Use its reasoning to SHAPE your fix:",
          inspectorGuidance.slice(0, 1500),
          "",
        ]
      : []),
    "RULES (strict):",
    "- Fix ONLY these exact errors, with the MINIMAL edit. Touch only the file:line each error points to.",
    "- If a finding names NO file:line (e.g. a vulnerable dependency, a missing security header, a weak policy),",
    "  edit only the files that finding requires — INCLUDING the dependency manifest (add a package or upgrade a",
    "  version to the fixed one). MyCL runs the stack's install command after you stop; do not run it yourself.",
    ...DEPENDENCY_UPGRADE_RULES,
    "- Do NOT refactor, rename, reformat, change behavior, or edit unrelated files.",
    ...BROAD_CATCH_LINT_RULE,
    "- Unused variable/import → remove it; BUT if it's a test that clearly intended to use it, add the missing",
    "  usage (e.g. an assertion) instead of deleting. Pick the change that keeps the test meaningful.",
    "",
    "GATE INTEGRITY — NEVER cheat the gate to make it green (this is the cardinal rule):",
    "- Do NOT weaken, skip, delete, or comment out tests; no `.skip`/`.only`/`xit`/`it.skip`; do NOT loosen",
    "  assertions just to pass. If a test catches a REAL bug, fix the CODE so the test passes honestly.",
    "- Do NOT disable lint rules, add `eslint-disable`/`ts-ignore`, or edit the gate/lint/tsconfig config to",
    "  ignore the failure. Do NOT lower thresholds or exclude files from the check. MyCL counts suppression markers",
    "  (eslint-disable, @ts-ignore, # noqa, # type: ignore, nosemgrep, nosec …) against the request start: an added marker is",
    "  REJECTED and rolled back — fix the rule's cause instead.",
    "- MyCL also compares the check configuration (test runner, lint, type and coverage configs, ignore files, the gate's",
    "  manifest scripts) against the request start: an added ignore line or exclude entry, a narrowed test selection, a rule",
    "  lowered to off/warn, a strict flag turned off, a lowered coverage threshold, a raised test timeout or --max-warnings, or a",
    "  changed gate script is REJECTED and rolled back (no approval path) — ölçüyü gevşetme; nedeni düzelt.",
    "- The goal is a GENUINELY correct codebase, not a green checkmark. A suppressed/weakened gate is a failure.",
    "- An intermittent failure (one that depends on parallel runs or shared data) is fixed by removing its CAUSE — test",
    "  isolation, serial execution for the affected tests (e.g. workers: 1), unique test data — NEVER by adding or raising",
    "  retries. MyCL compares your edit with the previous file: added/raised retries or skip/only/fixme/xfail is REJECTED",
    "  and rolled back.",
    "- Tests that existed BEFORE this request are the contract: do NOT change or delete their expectations (adding a NEW",
    "  expectation is fine). MyCL compares your edit with the old test: a changed or deleted old expectation is REJECTED.",
    ...requestedChangesFixLines(changesSection, !withGuidance),
    "- After fixing, STOP (no further tool calls). Do not run the linter yourself — the gate re-runs automatically.",
    "",
    // Prompt 128 (inceleme bulgusu): Faz 16 (uçtan uca) kapısının oto düzeltmesi mycl-e2e/ testlerine dokunabilir.
    ...(phaseId === 16 ? ["END-TO-END TEST DATA (if you write or edit a test under mycl-e2e/):", E2E_UNIQUE_DATA_RULES, ""] : []),
    // Prompt 183: uçtan uca sözleşmesi (Playwright özelliği kapalıyken satır yok → istem bugünkü gibi).
    ...(e2eContractFor(config.features) ? [e2eContractFor(config.features), ""] : []),
    // 2026-11-29 (prompt 52): koşu 51'de odaklı düzeltme sunucuyu kendisi başlattı ve `pkill` koşturdu.
    managedAppInstruction(managedAppUrl()),
  ].join("\n");
  const systemPrompt = systemPromptFor(true);
  // Prompt 174 B: düzelticinin yapılandırılmış "eski beklenti geçersiz" bildirimleri (ajan metnindeki işaret satırları). Metin
  // deneme boyunca biriktirilir ve deneme bitince bir kez ayrıştırılır (SDK yolunda metin parça parça akar; satır bölünebilir).
  const obsoleteReports = new Map<string, OldTestObsoleteReport>();
  // Prompt 175: düzelticinin "bu güvenlik bulgusu yanlış alarm" bildirimleri (aynı kanal, aynı ayrıştırma anı).
  const falsePositiveReports = new Map<string, FalsePositiveReport>();
  // `unguided` (prompt 191): kısıtlı deneme — istem mahkeme ya da müfettiş gerekçesi olmadan kurulur.
  const runFixer = async (extraRules: readonly string[], unguided = false) => {
    let assistantText = "";
    const base = unguided ? systemPromptFor(false) : systemPrompt;
    const backend = createCodegenBackend({
      tag: "gate-autofix",
      phaseId,
      state,
      config,
      systemPrompt: extraRules.length > 0 ? `${base}\n\n${extraRules.join("\n")}` : base,
      // Prompt 211: odaklı düzeltme kodu DÜZELTEN iştir → kod üretimi iş türü (dengeli sınıf), hangi faz çağırırsa çağırsın.
      modelId: selectModelForTask("codegen", config.selected_models.model_tiers).modelId,
      apiKey: config.api_keys.main,
      initialUserMessage: "Fix the reported gate errors now, minimally. Then stop.",
      tools: TOOLS_CODEGEN as unknown as ToolDef[],
      toolContext: { ...(opts.toolContext ?? {}), project_root: state.project_root } as ToolContext,
      // Yalnız okuma + düzenleme; Write/Bash gerekmez (mevcut dosyada minimal edit).
      allowed_tool_names: ["Read", "Edit", "Grep", "Glob"],
      betas: config.claude_code_flags.betas,
      // ZAMAN-KAYBI PLANI (YZLLM 2026-07-07): SDK tur-bütçesi (CLI backend zaten wall-clock ile sınırlar). Odaklı
      // düzeltme → küçük bütçe. Cap sonrası gate ZATEN yeniden koşulup doğrular (arbiter) → capped false-green yapmaz.
      softTurnBudget: 25,
      maxTurns: 50,
      budgetNudge:
        "⚠ TURN BUDGET: Wrap up now — apply the minimal fix for the reported errors and stop; do not refactor or explore new directions.",
      onAssistantText: (text) => {
        assistantText = (assistantText + text).slice(-200_000);
      },
      // YAZMA İZİ (mahkeme bulgusu 2026-07-30): bu yol gözlemci bağlamadığı için ajanın yaptığı düzenlemeler
      // audit'e HİÇ düşmüyordu → "bu iterasyonda iş yapıldı mı?" sorusuna kanıt üretmiyordu (Faz 8'in
      // observeTool deseniyle asimetri). Artık her başarılı Edit `code-edit` olayı yazar — tamamlanma kanıtı
      // özel durumlara değil, gerçek yazma izine dayansın (kaynağında çözüm).
      observer: async (ctx) => {
        if (ctx.result.is_error) return;
        if (ctx.tool_use.name !== "Edit" && ctx.tool_use.name !== "MultiEdit") return;
        const path = String(ctx.tool_use.input.file_path ?? ctx.tool_use.input.path ?? "");
        if (!path) return;
        editedFiles.add(path);
        await appendAudit(state.project_root, {
          ts: Date.now(),
          phase: phaseId,
          event: "code-edit",
          caller: "mycl-orchestrator",
          detail: path,
        }).catch((e) => log.warn("gate-autofix", "code-edit audit yazılamadı", e));
      },
    });
    opts.onBackend?.(backend);
    const outcome = await backend.run();
    log.info("gate-autofix", "focused fix done", { phaseId, kind: outcome.kind });
    for (const r of parseOldTestObsoleteMarkers(assistantText)) obsoleteReports.set(r.file, r);
    for (const r of parseFalsePositiveMarkers(assistantText)) falsePositiveReports.set(r.file, r);
    return outcome;
  };
  const restore = async () => (snapshot ? await restoreSnapshotWithReport(snapshot, state.project_root).catch(() => null) : null);
  try {
    // Otomatik kod düzenlemesinden ÖNCE snapshot (git checkpoint veya .mycl/backups) → yanlışsa geri alınır.
    snapshot = await snapshotBeforeAutofix(state.project_root, Date.now());
    let outcome = stage === "constrained" ? await runFixer(oldTestConstraintLines(priorRefusals), true) : await runFixer([]);
    // Prompt 145 + 174 B: ölçü bütünlüğü. Test düzeneğini gevşeten düzeltme REDDEDİLİR — değişiklik geri alınır, `ran: false`
    // (kapı düşmüş kalır, çağıranların bugünkü "düzeltme koşmadı/tutmadı" yolu; görünür neden sohbette ve iz kaydında).
    let check = await integrityOf(state, [...editedFiles], snapshot);
    await reportIntegrityGaps(state.project_root, phaseId, check);
    const refuseLoosening = async (loosened: string[]): Promise<GateAutofixResult> => {
      const restored = await restore();
      await appendAudit(state.project_root, {
        ts: Date.now(),
        phase: phaseId,
        event: "gate-autofix-loosening-refused",
        caller: "mycl-orchestrator",
        detail: `${loosened.join(" | ").slice(0, 300)}${restored?.ok ? "" : " | GERI ALINAMADI"}`,
      }).catch((e) => log.warn("gate-autofix", "gevşetme reddi iz kaydı yazılamadı", e));
      emitChatMessage(
        "system",
        `⛔ Faz ${phaseId} düzeltmesi reddedildi: test düzeneğini gevşetti (${loosened.join("; ").slice(0, 300)}). ` +
          "Yeniden deneme eklemek ya da testi atlamak düşüşü gizler, nedeni gidermez" +
          (restored?.ok ? " — değişiklik geri alındı; kapı düşmüş kalıyor." : " — ⚠️ değişiklik GERİ ALINAMADI, elle bak; kapı düşmüş kalıyor."),
      );
      return { ran: false, editedFiles: [], loosened, loosenedRestored: restored?.ok === true, ...(snapshot ? { snapshot } : {}) };
    };
    // Prompt 174 B + 175: eski test ve kural susturma ihlalleri aynı yolu izler — geri al + TEK ek deneme; ek deneme de ihlal
    // ederse yalnız düzeltici her ihlal için yapılandırılmış bildirim verdiyse kullanıcıya sorulur (güvenlik işaretleri için;
    // lint ve tip işaretlerinin onay yolu yok). Eski test iletisi, olayı ve sonucu aynen.
    const refuseRetryable = async (violations: IntegrityViolation[], final: boolean, note = ""): Promise<{ restoredOk: boolean }> => {
      const restored = await restore();
      const old = violations.filter((v) => v.kind === "old-test-expectation");
      const supp = violations.filter((v) => v.kind === "rule-suppression");
      const lost = restored?.ok ? "" : " | GERI ALINAMADI";
      if (old.length > 0) {
        const reasons = old.map((v) => v.reason);
        await appendAudit(state.project_root, {
          ts: Date.now(),
          phase: phaseId,
          event: OLD_TEST_REFUSED_EVENT,
          caller: "mycl-orchestrator",
          detail: `${final ? "final" : "retry"} | ${reasons.join(" | ").slice(0, 300)}${lost}`,
        }).catch((e) => log.warn("gate-autofix", "eski test reddi iz kaydı yazılamadı", e));
        emitChatMessage(
          "system",
          `⛔ Faz ${phaseId} düzeltmesi reddedildi: bu istekten önce var olan testi değiştirdi (${reasons.join("; ").slice(0, 300)}). ` +
            "Eski testin beklentisi doğru kabul edilir; kapı, beklentisi değiştirilerek geçilemez" +
            (restored?.ok ? " — değişiklik geri alındı" : " — ⚠️ değişiklik GERİ ALINAMADI, elle bak") +
            (final ? `; kapı düşmüş kalıyor.${note}` : "; üretim kodunu eski beklentiye göre düzeltmek için bir kez daha deneniyor."),
        );
      }
      const conf = violations.filter((v) => v.kind === "check-config-weakening");
      if (conf.length > 0) {
        const reasons = conf.map((v) => v.reason);
        await appendAudit(state.project_root, {
          ts: Date.now(),
          phase: phaseId,
          event: CHECK_CONFIG_REFUSED_EVENT,
          caller: "mycl-orchestrator",
          detail: `${final ? "final" : "retry"} | ${reasons.join(" | ").slice(0, 300)}${lost}`,
        }).catch((e) => log.warn("gate-autofix", "ölçü ayarı reddi iz kaydı yazılamadı", e));
        emitChatMessage(
          "system",
          `⛔ Faz ${phaseId} düzeltmesi reddedildi: ölçü ayarını gevşetti (${reasons.join("; ").slice(0, 300)}). ` +
            "Kapı, ölçüsü gevşetilerek geçilemez" +
            (restored?.ok ? " — değişiklik geri alındı" : " — ⚠️ değişiklik GERİ ALINAMADI, elle bak") +
            (final ? `; kapı düşmüş kalıyor.${note}` : "; nedeni düzeltmek için bir kez daha deneniyor."),
        );
      }
      if (supp.length > 0) {
        const reasons = supp.map((v) => v.reason);
        await appendAudit(state.project_root, {
          ts: Date.now(),
          phase: phaseId,
          event: SUPPRESSION_REFUSED_EVENT,
          caller: "mycl-orchestrator",
          detail: `${final ? "final" : "retry"} | ${reasons.join(" | ").slice(0, 300)}${lost}`,
        }).catch((e) => log.warn("gate-autofix", "susturma reddi iz kaydı yazılamadı", e));
        emitChatMessage(
          "system",
          `⛔ Faz ${phaseId} düzeltmesi reddedildi: kuralı düzeltmek yerine susturdu (${reasons.join("; ").slice(0, 300)}). ` +
            "Kapı, kural susturma işaretiyle geçilemez" +
            (restored?.ok ? " — değişiklik geri alındı" : " — ⚠️ değişiklik GERİ ALINAMADI, elle bak") +
            (final ? `; kapı düşmüş kalıyor.${note}` : "; kuralın nedenini düzeltmek için bir kez daha deneniyor."),
        );
      }
      return { restoredOk: restored?.ok === true };
    };
    const refusedResult = (violations: IntegrityViolation[], restoredOk: boolean): GateAutofixResult => {
      const old = violations.filter((v) => v.kind === "old-test-expectation");
      const supp = violations.filter((v) => v.kind === "rule-suppression");
      const conf = violations.filter((v) => v.kind === "check-config-weakening");
      return {
        ran: false,
        editedFiles: [],
        ...(old.length > 0 ? { oldTestRefused: old.map((v) => v.reason), oldTestRestored: restoredOk } : {}),
        ...(supp.length > 0 ? { suppressionRefused: supp.map((v) => v.reason), suppressionRestored: restoredOk } : {}),
        ...(conf.length > 0 ? { configRefused: conf.map((v) => v.reason), configRestored: restoredOk } : {}),
        ...(snapshot ? { snapshot } : {}),
      };
    };
    const loosenedOf = (c: IntegrityCheck) => c.violations.filter((v) => v.kind === "harness-loosening").map((v) => v.reason);
    const retryableOf = (c: IntegrityCheck) =>
      c.violations.filter((v) => v.kind === "old-test-expectation" || v.kind === "rule-suppression" || v.kind === "check-config-weakening");
    const retryRules = (vs: readonly IntegrityViolation[]) => {
      const old = vs.filter((v) => v.kind === "old-test-expectation");
      const supp = vs.filter((v) => v.kind === "rule-suppression");
      const conf = vs.filter((v) => v.kind === "check-config-weakening");
      return [
        ...(old.length > 0 ? oldTestRetryRules(old) : []),
        ...(supp.length > 0 ? suppressionRetryRules(supp) : []),
        ...(conf.length > 0 ? configRetryRules(conf) : []),
      ];
    };
    // Prompt 191: kısıtlı denemenin kuralları — eski test için bildirim kaçışı olmayan kısıt (kayıttaki önceki retler + bu çağrıda
    // reddedilen eski test yerleri), susturma ve ölçü ayarı kuralları bugünküyle aynı.
    const isOldTest = (v: IntegrityViolation) => v.kind === "old-test-expectation";
    const refusedOldTests = [...priorRefusals];
    const constrainedRules = (vs: readonly IntegrityViolation[]) => {
      const supp = vs.filter((v) => v.kind === "rule-suppression");
      const conf = vs.filter((v) => v.kind === "check-config-weakening");
      return [
        ...oldTestConstraintLines(refusedOldTests),
        ...(supp.length > 0 ? suppressionRetryRules(supp) : []),
        ...(conf.length > 0 ? configRetryRules(conf) : []),
      ];
    };
    // Prompt 176 B: kabul edilen düzeltmenin düzenlediği ölçü ayarları görünür yazılır (dosya başına bir satır ve bir olay).
    const accepted = async (ran: boolean): Promise<GateAutofixResult> => {
      await reportCheckConfigEdits(state.project_root, phaseId, check);
      await reportOldTestsChanged(state.project_root, phaseId, check);
      // Prompt 221: kurulum, yeniden başlatma ve geç düzeltme kararları için dosya durumu (kapı yeniden koşmadan önce ölçülür).
      const fileStateFiles = await fixFileStateFiles(state, phaseId, [...editedFiles], snapshot);
      return { ran, editedFiles: [...editedFiles], ...(fileStateFiles.length > 0 ? { fileStateFiles } : {}), ...(snapshot ? { snapshot } : {}) };
    };
    if (loosenedOf(check).length > 0) return await refuseLoosening(loosenedOf(check));
    let viol = retryableOf(check);
    if (viol.length === 0) return await accepted(outcome.kind === "done");

    // İhlal: geri al + TEK ek deneme (döngü yok). Kullanıcı durdurduysa ya da faz bütçesi aştıysa ek deneme yok.
    // Prompt 191: kısıtlı ilk deneme de eski testi değiştirdiyse aynı ret ikinci kez geldi → ek deneme yok.
    const budgetNow = phaseBudgetExceededNow();
    const secondOldTestRefusal = stage === "constrained" && viol.some(isOldTest);
    if (outcome.kind === "aborted" || budgetNow || secondOldTestRefusal) {
      const note = budgetNow ? " (faz süre bütçesi aşıldı, ek deneme yok)" : secondOldTestRefusal ? OLD_TEST_SECOND_REFUSAL_NOTE : "";
      const r = await refuseRetryable(viol, true, note);
      return refusedResult(viol, r.restoredOk);
    }
    await refuseRetryable(viol, false);
    editedFiles.clear();
    obsoleteReports.clear();
    falsePositiveReports.clear();
    // Prompt 191: birim test kapısında eski test reddinden sonraki ek deneme kısıtlı — mahkeme ya da müfettiş gerekçesi verilmez
    // (karar kapının kendi sonucundan: bu denemenin ihlali ya da kayıttaki önceki ret; metin eşleştirme yok).
    const constrainedRetry = constrainedPhase && (stage === "constrained" || viol.some(isOldTest));
    if (constrainedRetry) refusedOldTests.push(...viol.filter(isOldTest).map((v) => v.reason));
    outcome = constrainedRetry ? await runFixer(constrainedRules(viol), true) : await runFixer(retryRules(viol));
    check = await integrityOf(state, [...editedFiles], snapshot);
    await reportIntegrityGaps(state.project_root, phaseId, check);
    if (loosenedOf(check).length > 0) return await refuseLoosening(loosenedOf(check));
    viol = retryableOf(check);
    if (viol.length === 0) return await accepted(outcome.kind === "done");
    // Prompt 191: kısıtlı ek deneme de eski testi değiştirdi → aynı ret ikinci kez; kullanıcıya sorulmaz, üçüncü deneme yok.
    if (constrainedRetry && viol.some(isOldTest)) {
      const r = await refuseRetryable(viol, true, OLD_TEST_SECOND_REFUSAL_NOTE);
      return refusedResult(viol, r.restoredOk);
    }

    // İkinci deneme de ihlal etti. Düzeltici her eski test ihlali için "eski beklenti bu isteğin değişikliğiyle geçersiz", her
    // susturma ihlali için "bu güvenlik bulgusu yanlış alarm" diye yapılandırılmış bildirim verdiyse kullanıcıya sorulur; lint ve
    // tip işaretinin onay yolu yok.
    const reportedOf = (v: IntegrityViolation) =>
      v.kind === "old-test-expectation"
        ? obsoleteReports.has(v.file)
        : v.kind === "rule-suppression"
          ? falsePositiveReports.has(v.file) && (v.markers ?? []).length > 0 && (v.markers ?? []).every((m) => m.cls === "security")
          : false; // ölçü ayarı gevşetmesinin onay yolu yok
    const reported = viol.every(reportedOf);
    if (!reported || outcome.kind !== "done") {
      const lintMarker = viol.some((v) => v.kind === "rule-suppression" && (v.markers ?? []).some((m) => m.cls === "lint"));
      const note =
        (lintMarker ? " Lint ve tip işaretlerinin onay yolu yok: kuralın nedeni düzeltilmeli." : "") +
        (viol.some((v) => v.kind === "check-config-weakening") ? " Ölçü ayarı gevşetmesinin onay yolu yok: nedeni düzeltilmeli." : "");
      const r = await refuseRetryable(viol, true, note);
      return refusedResult(viol, r.restoredOk);
    }
    const old = viol.filter((v) => v.kind === "old-test-expectation");
    const supp = viol.filter((v) => v.kind === "rule-suppression");
    const oldFiles = [...new Set(old.map((v) => v.file))];
    const suppFiles = [...new Set(supp.map((v) => v.file))];
    // Prompt 286: bütün eski test dosyaları için tek soru.
    const decisions = oldFiles.length === 0 ? new Map<string, "yes" | "no">() : await askOldTestChangesConsent(state, config, oldFiles.map((f) => ({ file: f, oldExpectation: obsoleteReports.get(f)!.oldExpectation, newBehavior: obsoleteReports.get(f)!.newBehavior, approvedLoss: old.filter((v) => v.file === f).flatMap((v) => v.lost ?? []) })));
    const suppDecisions = new Map<string, "yes" | "no">();
    for (const f of suppFiles) {
      const rep = falsePositiveReports.get(f)!;
      const markers = supp.filter((v) => v.file === f).flatMap((v) => v.markers ?? []);
      suppDecisions.set(
        f,
        await askRuleSuppressionConsent(config, { file: f, rule: rep.rule, markers, reason: rep.reason }),
      );
    }
    if (oldFiles.length > 0) {
      await appendAudit(state.project_root, {
        ts: Date.now(),
        phase: phaseId,
        event: "gate-autofix-old-test-consent",
        caller: "mycl-orchestrator",
        detail: oldFiles.map((f) => `${f}=${decisions.get(f)}`).join(" ").slice(0, 300),
      }).catch((e) => log.warn("gate-autofix", "eski test onayı iz kaydı yazılamadı", e));
    }
    if (suppFiles.length > 0) {
      await appendAudit(state.project_root, {
        ts: Date.now(),
        phase: phaseId,
        event: "gate-autofix-suppression-consent",
        caller: "mycl-orchestrator",
        detail: suppFiles.map((f) => `${f}=${suppDecisions.get(f)}`).join(" ").slice(0, 300),
      }).catch((e) => log.warn("gate-autofix", "susturma onayı iz kaydı yazılamadı", e));
    }
    if (oldFiles.every((f) => decisions.get(f) === "yes") && suppFiles.every((f) => suppDecisions.get(f) === "yes")) {
      if (oldFiles.length > 0) emitChatMessage("system", `✅ Var olan davranışın değişmesini onayladın — ${oldFiles.join(", ")} beklentisi bu istekte değişti.`);
      // Onay yalnız değişiklik kaldığında yazılır (geri alınan değişikliğin "evet"i sonraki denemeyi onaylamasın).
      for (const f of suppFiles) {
        const keys = supp.filter((v) => v.file === f).flatMap((v) => (v.markers ?? []).map((m) => m.key));
        await recordRuleSuppressionApproval(state, { file: f, reason: falsePositiveReports.get(f)!.reason, keys });
      }
      if (suppFiles.length > 0) emitChatMessage("system", `✅ Güvenlik bulgusunun yanlış alarm sayılmasını onayladın — ${suppFiles.join(", ")} içindeki susturma işareti kaldı.`);
      return await accepted(true);
    }
    // En az bir "hayır": geri al, son deneme (ihlal ederse kapı düşmüş kalır). Soru beklerken faz bütçesi dolmuş olabilir: o
    // durumda son deneme yok (prompt 146 karar noktası).
    const budgetAfterAsk = phaseBudgetExceededNow();
    if (budgetAfterAsk) {
      const r = await refuseRetryable(viol, true, " (faz süre bütçesi aşıldı, son deneme yok)");
      return refusedResult(viol, r.restoredOk);
    }
    await refuseRetryable(viol, false);
    editedFiles.clear();
    obsoleteReports.clear();
    falsePositiveReports.clear();
    const keptOld = oldFiles.filter((f) => decisions.get(f) === "no");
    const keptSupp = suppFiles.filter((f) => suppDecisions.get(f) === "no");
    // Prompt 191: kısıtlı ek denemeden sonra (yalnız güvenlik işareti sorusuna "hayır" ile gelinir) son deneme de kısıtlı ve gerekçesiz.
    outcome = await runFixer(
      [
        ...(constrainedRetry ? constrainedRules(viol) : retryRules(viol)),
        ...(keptOld.length > 0 ? [`The user REFUSED changing the old behavior of: ${keptOld.join(", ")}. Keep the old expectation and fix the production code.`] : []),
        ...(keptSupp.length > 0
          ? [`The user REFUSED treating the security finding as a false alarm in: ${keptSupp.join(", ")}. Remove the suppression marker and fix the cause.`]
          : []),
      ],
      constrainedRetry,
    );
    check = await integrityOf(state, [...editedFiles], snapshot);
    await reportIntegrityGaps(state.project_root, phaseId, check);
    if (loosenedOf(check).length > 0) return await refuseLoosening(loosenedOf(check));
    viol = retryableOf(check);
    if (viol.length > 0) {
      const r = await refuseRetryable(viol, true);
      return refusedResult(viol, r.restoredOk);
    }
    return await accepted(outcome.kind === "done");
  } catch (e) {
    log.warn("gate-autofix", "focused fix failed (non-fatal)", e);
    emitChatMessage("system", `⚠️ Faz ${phaseId} kendi içinde düzeltme denemesi hata verdi — normal akışa düşülüyor.`);
    return { ran: false, editedFiles: [...editedFiles], ...(snapshot ? { snapshot } : {}) };
  }
}

/** Prompt 174 B: eski test reddinin iz olayı. */
export const OLD_TEST_REFUSED_EVENT = "gate-autofix-old-test-refused";
/** Prompt 174 B: Faz 9 gerileme merceğinin "şartname bu eski test değişikliğini istiyor" hükmü (ayrıntı = yol). */
export const REGRESSION_OLD_TEST_APPROVED_EVENT = "regression-old-test-approved";
/** Düzelticinin yapılandırılmış bildirim işareti (satır başına bir dosya). */
export const OLD_TEST_OBSOLETE_MARKER = "MYCL_OLD_TEST_OBSOLETE:";
/**
 * Prompt 287 (deneme 309: ajan özetinde işareti bir cümlenin içinde andı, cümlenin kalanı soru metnine girdi; işareti test
 * dosyasına yorum olarak da yazdı): bildirim satırı yanıtta kendi satırında, işaretle başlar; cümle içinde ya da dosyada geçmez.
 */
export const OLD_TEST_MARKER_PLACEMENT =
  `Print each ${OLD_TEST_OBSOLETE_MARKER} line on its own line of your reply, starting with the marker — never inside a sentence, ` +
  "never quoted again in a summary, and never written into any file.";

export interface OldTestObsoleteReport {
  file: string;
  oldExpectation: string;
  newBehavior: string;
}

/** SAF: `MYCL_OLD_TEST_OBSOLETE: <dosya> :: <eski beklenti> :: <yeni davranış>` satırları. Eksik alanlı satır atlanır. */
export function parseOldTestObsoleteMarkers(text: string): OldTestObsoleteReport[] {
  return markerFields(text, OLD_TEST_OBSOLETE_MARKER).map((p) => ({ file: p[0]!, oldExpectation: p[1]!, newBehavior: p.slice(2).join(" :: ") }));
}

/**
 * SAF: `<işaret> a :: b :: c…` satırlarının alanları (üç dolu alandan azı atlanır). Prompt 287 (deneme 309): işaret ters tırnak
 * içinde anıldıysa (cümle içinde satır içi kod) alan metni satırdaki son ters tırnakta biter; cümlenin kalanı soruya girmez.
 */
function markerFields(text: string, marker: string): string[][] {
  const out: string[][] = [];
  for (const line of text.split("\n")) {
    const i = line.indexOf(marker);
    if (i < 0) continue;
    let rest = line.slice(i + marker.length);
    // Satır içi kod alanı ilk ters tırnakta kapanır; alan yalnız işaretin kendisiyse (`MARKER:` dosya :: …) kesilmez.
    const close = line.slice(0, i).endsWith("`") ? rest.indexOf("`") : -1;
    if (close > 0) rest = rest.slice(0, close);
    else if (close === 0) rest = rest.slice(1);
    const parts = rest.split("::").map((x) => x.trim().replace(/^`|`$/g, ""));
    if (parts.length < 3 || !parts[0] || !parts[1] || !parts[2]) continue;
    out.push(parts);
  }
  return out;
}

/** Prompt 175: kural susturma reddinin iz olayı. */
export const SUPPRESSION_REFUSED_EVENT = "gate-autofix-suppression-refused";
/** Prompt 176 B: ölçü ayarı gevşetmesi reddinin iz olayı. */
export const CHECK_CONFIG_REFUSED_EVENT = "gate-autofix-check-config-refused";

/** Prompt 176 B: ölçüyü gevşetmeden nedeni düzeltme yolu (ek deneme ve Faz 5 kapısı ortak). */
export const CHECK_CONFIG_FIX_GUIDANCE: readonly string[] = [
  "ölçüyü gevşetme; nedeni düzelt — do NOT loosen the check configuration; fix the cause in the code or the tests.",
  "Forbidden: adding ignore lines or exclude/testIgnore/ignore entries for source files, narrowing which tests run (testMatch,",
  "include, -k, --deselect, passWithNoTests), lowering a rule to off/warn, turning a strict flag off, lowering a coverage",
  "threshold, raising a test timeout or --max-warnings, changing a script the gate runs. There is no approval path.",
  "Allowed: making the check measure correctly — adding a missing rule or plugin, globals, a test environment (e.g. jsdom),",
  "wider lint scope, serial workers, fewer retries, ignoring dependency, virtualenv or build output directories.",
];

/** SAF (prompt 176 B): ölçü ayarı reddinden sonraki ek denemenin talimatı. */
export function configRetryRules(violations: readonly IntegrityViolation[]): string[] {
  return [
    "CHECK CONFIG — your previous attempt was REJECTED and rolled back because it loosened the check configuration instead of",
    "fixing the cause:",
    ...violations.map((v) => `- ${v.reason}`),
    ...CHECK_CONFIG_FIX_GUIDANCE,
  ];
}
/** Prompt 175: düzelticinin "bu güvenlik bulgusu yanlış alarm" bildirim işareti (satır başına bir dosya). */
export const FALSE_POSITIVE_MARKER = "MYCL_FALSE_POSITIVE:";

export interface FalsePositiveReport {
  file: string;
  rule: string;
  reason: string;
}

/** SAF: `MYCL_FALSE_POSITIVE: <dosya> :: <kural> :: <gerekçe>` satırları. Eksik alanlı satır atlanır. */
export function parseFalsePositiveMarkers(text: string): FalsePositiveReport[] {
  return markerFields(text, FALSE_POSITIVE_MARKER).map((p) => ({ file: p[0]!, rule: p[1]!, reason: p.slice(2).join(" :: ") }));
}

/**
 * SAF (prompt 175): kural susturma reddinden sonraki ek denemenin talimatı — kuralı susturma, nedenini düzelt; kuralın kabul
 * ettiği biçimler; güvenlik bulgusu gerçekten yanlış alarmsa yapılandırılmış bildirim (MyCL kullanıcıya sorar).
 */
export function suppressionRetryRules(violations: readonly IntegrityViolation[]): string[] {
  return [
    "RULE SUPPRESSION — your previous attempt was REJECTED and rolled back because it added a rule-suppression marker instead of",
    "fixing the cause:",
    ...violations.map((v) => `- ${v.reason}`),
    ...SUPPRESSION_FIX_GUIDANCE,
    "ONLY for a SECURITY finding you are certain is a false alarm, you may keep a security marker (nosemgrep, nosec, gitleaks:allow …),",
    `and you MUST then print one line per such file: ${FALSE_POSITIVE_MARKER} <file> :: <rule id> :: <why it is a false alarm>`,
    "MyCL will then ask the user. Without that line the edit is rejected again.",
  ];
}

// Prompt 238: `SUPPRESSION_FIX_GUIDANCE` düşman testi ajanıyla paylaşıldığı için `agent-language.ts` içine taşındı (metin aynen);
// buradan dışa aktarımı Faz 5 ve testler için sürer.
export { SUPPRESSION_FIX_GUIDANCE };

/**
 * Prompt 231 (deneme 250): eski test bildiriminin İKİNCİ izin durumu. Bu istekten önce var olan test YALNIZ duvar saati süre eşiği
 * yüzünden yük altında düşüyorsa (tek başına geçiyor) üretim kodunda düzeltilecek bir şey yoktu, ayarla ayırmak ölçü gevşetmesiydi,
 * testi bildirimsiz değiştirmek yasaktı: ajanın geçerli hamlesi kalmıyordu. Bu durumda iddia aynı özelliği yükten bağımsız ölçen
 * iddiayla değiştirilebilir; bildirim satırı ZORUNLU, MyCL kullanıcıya bugünkü gibi sorar (kapı kodu aynı). Tek kaynak:
 * `OLD_TEST_FIX_NOTE` ve `oldTestRetryRules` (kapı düzeltmesinin ek denemesi de bunu alır).
 */
export const OLD_TEST_TIMING_CASE =
  "ONE OTHER CASE: if an old test fails ONLY because it asserts a wall-clock time threshold (it passes when run on its own and " +
  "fails when the full suite runs in parallel or the machine is busy), you may replace that assertion with one that proves the " +
  "SAME property with a measure that does not depend on machine load (rows read, number of queries or calls, the shape of the " +
  `query, how that number grows with the input), and you MUST then print one line per such file: ${OLD_TEST_OBSOLETE_MARKER} ` +
  "<file> :: <old expectation> :: <new behavior> — MyCL then asks the user. Even in this case do NOT raise the threshold, add " +
  "retries, skip the test, exclude it, or move it to another run configuration.";

/**
 * Prompt 174 B: Faz 8 düzeltme kipinin talimatı — eski test sözleşmedir; hata eski beklentiyi gerçekten geçersiz kılıyorsa
 * (eski test hatalı davranışı doğruluyordu) yapılandırılmış bildirim satırı, MyCL kullanıcıya sorar.
 */
export const OLD_TEST_FIX_NOTE =
  "\n\nOLD TEST PROTECTION: tests that existed BEFORE this request are the contract. Do NOT change or delete their expectations " +
  "(adding a NEW test or a NEW expectation is fine); MyCL compares them with the request start and fails the pass otherwise. " +
  "ONLY if this fix genuinely invalidates an old expectation (the old test asserted the buggy behavior), you may update it, and " +
  `you MUST then print one line per such file: ${OLD_TEST_OBSOLETE_MARKER} <file> :: <old expectation> :: <new behavior> — MyCL then asks the user.` +
  // Prompt 231: ikinci izin durumu (yalnız süre eşiği yüzünden yük altında düşen eski test), tek sabitten.
  ` ${OLD_TEST_TIMING_CASE} ${OLD_TEST_MARKER_PLACEMENT}`;

/** SAF: ek denemenin talimatı — eski beklenti doğru kabul edilir; geçersizse yapılandırılmış bildirim. */
export function oldTestRetryRules(violations: readonly IntegrityViolation[]): string[] {
  return [
    "OLD TEST PROTECTION — your previous attempt was REJECTED and rolled back because it changed or deleted an expectation of a",
    "test that existed BEFORE this request:",
    ...violations.map((v) => `- ${v.reason}`),
    "The old test's expectation is assumed CORRECT. Fix the PRODUCTION code so the old expectation holds — or, if the reported",
    "task allows only test changes, add a NEW test or a NEW expectation instead. Do NOT change or delete existing content of the",
    "old test (adding is fine).",
    "ONLY if you conclude the old expectation is genuinely invalidated by the change THIS request intends, you may update it,",
    `and you MUST then print one line per such file: ${OLD_TEST_OBSOLETE_MARKER} <file> :: <old expectation> :: <new behavior>`,
    "MyCL will then ask the user whether the existing behavior may change. Without that line the edit is rejected again.",
    // Prompt 231: ikinci izin durumu, `OLD_TEST_FIX_NOTE` ile aynı sabit.
    OLD_TEST_TIMING_CASE,
    OLD_TEST_MARKER_PLACEMENT,
  ];
}

/**
 * Prompt 191 (deneme 164 ve 165): eski testi değiştirdiği için reddedilen düzeltmeden sonraki deneme KISITLI koşan faz. Birim
 * test kapısında bu istekten önce var olan test sözleşmedir; kırığı bu istekte yapılan değişiklik doğurur. Öteki fazların eski
 * test koruması (tek ek deneme, yapılandırılmış bildirimle kullanıcıya sorma) aynen kalır.
 */
export const OLD_TEST_CONSTRAINED_PHASE: PhaseId = 14;

/** Prompt 191: aynı kırmızıda kaç eski test reddinden sonra gelindiğine göre düzeltmenin kipi. */
export type OldTestFixStage = "normal" | "constrained" | "stop";

/**
 * SAF (prompt 191): ret yoksa bugünkü gibi ("normal": ilk deneme, reddedilirse kısıtlı ek deneme); bir ret varsa ilk deneme
 * kısıtlıdır ve reddedilirse ek deneme yok ("constrained"); iki ret varsa aynı ret ikinci kez gelmiştir, deneme başlamaz ("stop").
 */
export function oldTestFixStage(priorRefusals: number): OldTestFixStage {
  if (priorRefusals <= 0) return "normal";
  return priorRefusals === 1 ? "constrained" : "stop";
}

/**
 * SAF (prompt 191): fazın şu anki kırmızısında (yineleme başından ya da fazın son `phase-N-complete` olayından beri) eski test
 * reddi olaylarının gerekçeleri, sırayla. Karar kapının kendi sonucundan verilir (`gate-autofix-old-test-refused`), mahkemenin
 * metninden değil; ayrıntıdan yalnız MyCL'in kendi yazdığı `retry | ` / `final | ` öneki ve `GERI ALINAMADI` eki ayıklanır.
 */
export function oldTestRefusalsSince(
  events: ReadonlyArray<Pick<AuditEvent, "ts" | "phase" | "event" | "detail">>,
  phaseId: PhaseId,
  sinceTs: number,
): string[] {
  let out: string[] = [];
  for (const e of events) {
    if (e.ts < sinceTs || e.phase !== phaseId) continue;
    if (e.event === `phase-${phaseId}-complete`) out = [];
    else if (e.event === OLD_TEST_REFUSED_EVENT) {
      out.push(String(e.detail ?? "").replace(/^(retry|final) \| /, "").replace(/ \| GERI ALINAMADI$/, ""));
    }
  }
  return out;
}

/**
 * SAF (prompt 191): eski test reddinden sonraki kısıtlı denemenin kuralı. `oldTestRetryRules`'taki "geçersizse güncelle ve
 * bildir" kaçışı burada YOK: bu kapıda eski test hiçbir yolda değiştirilmez. Reddedilen dosya ve ilk değişen yer kapının kendi
 * gerekçesiyle verilir (`IntegrityViolation.reason` ya da reddin olay ayrıntısı); aynı gerekçe bir kez yazılır.
 */
export function oldTestConstraintLines(refusals: readonly string[]): string[] {
  const uniq = [...new Set(refusals.map((r) => r.trim()).filter(Boolean))];
  return [
    "OLD TEST CONSTRAINT — MyCL rejected and rolled back an earlier fix of this failure because it changed a test that existed",
    "BEFORE this request (file and first changed place):",
    ...uniq.map((r) => `- ${r}`),
    "That test must NOT be changed in any way: not its selectors, queries, setup, helpers or expectations (adding a NEW test is",
    "fine). Any edit to it is rejected again and this fix stops.",
    "The failure comes from a change made in THIS request: fix the PRODUCTION code so the old test passes UNCHANGED (keep the",
    "markup, names and behavior the old test relies on while keeping this request's new behavior).",
    "An analysis that calls the old test wrong does NOT permit changing it.",
  ];
}

/**
 * SAF (prompt 210): Faz 3 değişiklik bölümü doluysa kapı düzelticisinin istem satırları. Yasak her denemede; eski testin
 * beklentisini değiştirme yolu yalnız ilk ve ek denemede ("eski test sözleşmedir" kuralının tek istisnası, yalnız listedeki
 * davranışlar için). Kısıtlı denemede (prompt 191) bu yol yok: eski davranışı geri getirmek tek yolsa dosya değiştirmeden durur.
 * Bölüm boşsa satır yok (istem bugünkü gibi).
 */
export function requestedChangesFixLines(section: string, constrained: boolean): string[] {
  if (!section) return [];
  return [
    "",
    section.trim(),
    "- PROHIBITION: do NOT revert app code to the OLD form of a behavior listed above — that change is what this request asks for.",
    ...(constrained
      ? ["- In this attempt the old test stays unchanged: if the only way to make the old test pass is to bring back a listed OLD",
          "  behavior, stop without changing files."]
      : [
          "- SOLE EXCEPTION to \"If a test catches a REAL bug, fix the CODE\" and \"Tests that existed BEFORE this request are the",
          "  contract\", ONLY for the listed behaviors: if a test that existed BEFORE this request fails because it verifies the OLD",
          "  form of a listed behavior, change that test's expectation to the new behavior and print one line per such file:",
          `  ${OLD_TEST_OBSOLETE_MARKER} <file> :: <old expectation> :: <new behavior>`,
        ]),
    "",
  ];
}

/** Prompt 191: kısıtlı deneme de eski testi değiştirdiğinde ret iletisinin eki (aynı ret ikinci kez; soru ve üçüncü deneme yok). */
export const OLD_TEST_SECOND_REFUSAL_NOTE = " Eski test bu hata için ikinci kez değiştirildi; üçüncü deneme yok.";

export interface IntegrityCheck {
  violations: IntegrityViolation[];
  /** Önceki içerik okunamadı (yedek yok) — karşılaştırılamadı. */
  unverified: string[];
  /** Eski test koruması hesaplanamadı (istek tabanı yok) — neden. */
  oldTestsUnknown?: string;
  /** Prompt 175: önceki içeriği okunamadığı için kural susturma denetimi yapılamayan dosyalar. */
  suppressionUnverified?: string[];
  /** Prompt 176 B: önceki içeriği okunamadığı için ölçü ayarı denetimi yapılamayan dosyalar. */
  configUnverified?: string[];
  /** Prompt 176 B: bu geçişte içeriği değişen ölçü ayarı dosyaları (görünürlük satırı). */
  configEdited?: string[];
  /** Prompt 176 B: değişen ama ölçülemeyen ölçü ayarları ve gerekçesi (geçiş yarattı ve tabanda ya da prototipte yok; MyCL
   *  iskelesi yenilendi; stack profili okunamadığı için betik bölümü). */
  configUnmeasured?: { file: string; note: string }[];
  /** Prompt 247: bu geçişin değiştirdiği, istek tabanında var olan test dosyaları (son hâli tabandakinden farklı). */
  oldTestsChanged?: string[];
}

/** Bulunan boşlukları görünür yazar (kural 4): yedeksiz dosyalar ve hesaplanamayan eski test koruması. */
export async function reportIntegrityGaps(projectRoot: string, phaseId: PhaseId, c: IntegrityCheck): Promise<void> {
  if (c.unverified.length > 0) {
    // Sessiz geçiş yok (kural 4): önceki içerik okunamadı (yedek yok) → bu dosyalar karşılaştırılamadı; ret kanıtsız yapılmaz.
    await appendAudit(projectRoot, {
      ts: Date.now(),
      phase: phaseId,
      event: "gate-autofix-loosening-unverified",
      caller: "mycl-orchestrator",
      detail: c.unverified.join(", ").slice(0, 300),
    }).catch((e) => log.warn("gate-autofix", "gevşetme denetimi iz kaydı yazılamadı", e));
    emitChatMessage(
      "system",
      `ℹ️ Faz ${phaseId} düzeltmesinin test dosyası değişiklikleri yedek olmadığı için önceki hâlle karşılaştırılamadı (${c.unverified.join(", ").slice(0, 200)}) — yeniden deneme/test atlama denetimi bu dosyalarda yapılamadı.`,
    );
  }
  if (c.oldTestsUnknown) {
    await appendAudit(projectRoot, {
      ts: Date.now(),
      phase: phaseId,
      event: "gate-autofix-old-test-unverified",
      caller: "mycl-orchestrator",
      detail: c.oldTestsUnknown.slice(0, 300),
    }).catch((e) => log.warn("gate-autofix", "eski test denetimi iz kaydı yazılamadı", e));
    emitChatMessage(
      "system",
      `ℹ️ Faz ${phaseId} düzeltmesinde eski test koruması hesaplanamadı (${c.oldTestsUnknown.slice(0, 160)}) — eski testlerin değişip değişmediği bu geçişte denetlenemedi.`,
    );
  }
  if (c.configUnverified && c.configUnverified.length > 0) {
    await appendAudit(projectRoot, {
      ts: Date.now(),
      phase: phaseId,
      event: "gate-autofix-check-config-unverified",
      caller: "mycl-orchestrator",
      detail: c.configUnverified.join(", ").slice(0, 300),
    }).catch((e) => log.warn("gate-autofix", "ölçü ayarı denetimi iz kaydı yazılamadı", e));
    emitChatMessage(
      "system",
      `ℹ️ Faz ${phaseId} düzeltmesinin şu ölçü ayarı dosyaları önceki hâlle karşılaştırılamadı (${c.configUnverified.join(", ").slice(0, 200)}) — ölçü ayarı denetimi bu dosyalarda yapılamadı.`,
    );
  }
  if (c.suppressionUnverified && c.suppressionUnverified.length > 0) {
    await appendAudit(projectRoot, {
      ts: Date.now(),
      phase: phaseId,
      event: "gate-autofix-suppression-unverified",
      caller: "mycl-orchestrator",
      detail: c.suppressionUnverified.join(", ").slice(0, 300),
    }).catch((e) => log.warn("gate-autofix", "susturma denetimi iz kaydı yazılamadı", e));
    emitChatMessage(
      "system",
      `ℹ️ Faz ${phaseId} düzeltmesinin şu dosyaları önceki hâlle karşılaştırılamadı (${c.suppressionUnverified.join(", ").slice(0, 200)}) — kural susturma denetimi bu dosyalarda yapılamadı.`,
    );
  }
}

/**
 * Prompt 174 B: istek tabanı (düzeltme checkpoint'i değil: "bu istekten önce var olan test") ve bu yinelemede onaylı eski test
 * beklenti kayıpları (dosya başına). Taban yoksa `baseRef` null + neden.
 */
/** Prompt 176 B: düzeltmesi kabul edilen geçişin düzenlediği ölçü ayarı dosyaları — dosya başına bir satır ve bir olay. */
export const CHECK_CONFIG_EDITED_EVENT = "gate-autofix-check-config-edited";
export async function reportCheckConfigEdits(projectRoot: string, phaseId: PhaseId, c: IntegrityCheck): Promise<void> {
  for (const f of c.configEdited ?? []) {
    const notes = (c.configUnmeasured ?? []).filter((u) => u.file === f).map((u) => u.note);
    const note = notes.length > 0 ? ` (${notes.join("; ")})` : "";
    await appendAudit(projectRoot, {
      ts: Date.now(),
      phase: phaseId,
      event: CHECK_CONFIG_EDITED_EVENT,
      caller: "mycl-orchestrator",
      detail: `${f}${note}`.slice(0, 300),
    }).catch((e) => log.warn("gate-autofix", "ölçü ayarı iz kaydı yazılamadı", e));
    emitChatMessage("system", `ℹ️ Faz ${phaseId} düzeltmesi — ölçü ayarı düzenlendi: ${f}${note}`);
  }
}

/** Prompt 247: kabul edilen kapı düzeltmesinin değiştirdiği eski test (iş sonu özeti bu olaydan okur). */
export const GATE_FIX_OLD_TEST_CHANGED_EVENT = "gate-autofix-old-test-changed";

/**
 * Prompt 247 (deneme 271): Faz 16 düzeltmesi önceki işlerin iki uçtan uca testinde seçiciyi daralttı; kayıp beklenti olmadığı
 * için ölçüden geçti ama hiçbir yerde görünmedi. Kabul edilen düzeltmenin değiştirdiği her eski test bir iz satırı ve bir
 * sohbet satırı olur. Ölçü aynıdır (`detectIntegrityViolations`); bu yalnız geçen değişikliği görünür yapar.
 */
export async function reportOldTestsChanged(projectRoot: string, phaseId: PhaseId, c: IntegrityCheck): Promise<void> {
  for (const f of c.oldTestsChanged ?? []) {
    await appendAudit(projectRoot, {
      ts: Date.now(),
      phase: phaseId,
      event: GATE_FIX_OLD_TEST_CHANGED_EVENT,
      caller: "mycl-orchestrator",
      detail: `file=${f} gate=${phaseId}`.slice(0, 300),
    }).catch((e) => log.warn("gate-autofix", "eski test değişikliği iz kaydı yazılamadı", e));
    emitChatMessage(
      "system",
      `ℹ️ Faz ${phaseId} düzeltmesi bu istekten önce var olan bir testi değiştirdi: ${f}. Eski test ölçüsünden geçti ` +
        "(kaybolan beklenti yok ya da onaylı); iş sonu özetinde de yazacak.",
    );
  }
}

export async function oldTestGuardContext(
  state: Pick<
    State,
    "project_root" | "iteration_count" | "iteration_base_ref" | "iteration_base_ts" | "iteration_started_at" | "request_identity"
  >,
): Promise<{ baseRef: string | null; reason?: string; approved: Map<string, string[]> }> {
  const base = resolveWorkBase({ ...state, fix_checkpoint_ref: undefined });
  const approved = await approvedOldTestLosses(state);
  if (base.kind !== "iteration") return { baseRef: null, reason: `istek tabanı yok (${"reason" in base ? base.reason : base.kind})`, approved };
  return { baseRef: base.ref, approved };
}

/**
 * Prompt 174 B: Faz 9 gerileme merceğinin "şartname bu eski test değişikliğini istiyor" dediği dosyalar onaylanır — onay dosyanın
 * o ANDAKİ kayıplarıdır (istek tabanına göre; yalnız henüz onaylı olmayanlar yazılır), sonradan aynı dosyada değişen başka beklenti onaylı değildir. Kayıt
 * `behavior-consent.jsonl`'e `old-test-change` kapsamıyla, iz `regression-old-test-approved` olayıyla. Taban yoksa onay
 * yazılamaz: görünür satır (akış sonu emniyeti zaten "hesaplanamadı" der).
 */
export async function recordRegressionOldTestApprovals(state: State, files: readonly string[]): Promise<void> {
  if (files.length === 0) return;
  const root = state.project_root;
  const ctx = await oldTestGuardContext(state);
  for (const file of files) {
    let approvedLoss: string[] | null = null;
    if (ctx.baseRef !== null) {
      const base = await readFileAtRef(root, ctx.baseRef, file);
      if (typeof base === "string") {
        const now = await readFile(join(root, file), "utf-8").catch(() => null);
        const current = now === null ? [...lostExpectations(base, null, file), OLD_TEST_DELETED_MARK] : lostExpectations(base, now, file);
        // Kayıt yalnız henüz onaylı olmayan kayıplardır: onay çoklu küme olduğundan birikimli kayıt aynı kaybı iki kez onaylardı.
        approvedLoss = multisetMinus(current, ctx.approved.get(file) ?? []);
      }
    }
    if (approvedLoss === null) {
      emitChatMessage("system", `ℹ️ Faz 9 gerileme merceğinin ${file} için "şartname istiyor" hükmü kayda geçirilemedi (istek tabanındaki hâli okunamadı).`);
      continue;
    }
    const taskId = requestIdentityOf(state).taskId; // prompt 232: aynı işin sonraki denemesi bu onayı kullanır
    await appendBehaviorConsent(root, {
      ts: Date.now(),
      iteration: state.iteration_count ?? 1,
      sig: `regression-lens:${file}`,
      decision: "yes",
      scope: "old-test-change",
      priorStatement: "Faz 9 regression lens: spec asks for this old test change",
      featureFiles: [],
      testFiles: [file],
      approvedLoss,
      ...(taskId ? { taskId } : {}),
    }).catch((e) => log.warn("gate-autofix", "gerileme onayı yazılamadı", e));
    await appendAudit(root, {
      ts: Date.now(),
      phase: 9,
      event: REGRESSION_OLD_TEST_APPROVED_EVENT,
      caller: "mycl-orchestrator",
      detail: `${file} units=${approvedLoss.length}`.slice(0, 300),
    }).catch((e) => log.warn("gate-autofix", "gerileme onayı iz kaydı yazılamadı", e));
  }
}

/**
 * Düzeltmenin yedeğine göre değişen dosyalar (proje köküne göre): git yedeğinde referanstan beri değişen + izlenmeyen, kopya
 * yedeğinde içerik karşılaştırması. CLI yolunda ajan Write ve Bash de kullanabildiği için yalnız Edit'i sayan liste yetmez.
 * Hesaplanamazsa (yedek yok, git ya da kopya okuması düştü) null — boş liste "değişiklik yok" ile karışmasın (kural 4).
 * `integrityOf` ve prompt 183'ün güçlendirme turu denetimi aynı yolu kullanır.
 */
export async function changedFilesSinceFixSnapshot(
  projectRoot: string,
  snapshot: FixSnapshot | undefined,
): Promise<string[] | null> {
  if (snapshot?.method === "git" && snapshot.ref) {
    let gitFailed = false;
    const changedGit = await getChangedFiles(projectRoot, snapshot.ref, { onFailure: () => (gitFailed = true) }).catch(() => {
      gitFailed = true;
      return [] as string[];
    });
    return gitFailed ? null : changedGit;
  }
  if (snapshot?.method === "copy") return await changedFilesVsSnapshot(snapshot, projectRoot).catch(() => null);
  return null;
}

/**
 * Prompt 145 + 174 B: düzenlenen dosyaların önceki (yedek) ve şimdiki içeriğinden ölçü bütünlüğü ihlalleri. Önceki içerik
 * okunamazsa (yedek yok) o dosya karşılaştırılamaz ve `unverified`'a girer (çağıran görünür yazar) — ret yalnız KANITLA yapılır.
 * Prompt 275: `opts.requestAcTests` (yalnız Faz 8'in kapı düşüşü onarımı) → bu isteğin ölçüt testi satırlarının kaybı da ihlaldir.
 */
export async function integrityOf(
  state: State,
  editedFiles: readonly string[],
  snapshot: FixSnapshot | undefined,
  opts: { requestAcTests?: boolean } = {},
): Promise<IntegrityCheck> {
  const projectRoot = state.project_root;
  const changes: { rel: string; before: string | null; after: string | null }[] = [];
  const unverified: string[] = [];
  // İnceleme bulgusu: CLI yolunda ajan Write ve Bash de kullanabilir; gözlemci yalnız Edit'i görür. Değişen dosyalar YEDEĞE
  // göre de bulunur (git: referanstan beri değişen + izlenmeyen; kopya: yedekle içerik karşılaştırması) ve birleştirilir.
  const candidates = new Set<string>(editedFiles.map((f) => (isAbsolute(f) ? relative(projectRoot, f) : f)));
  if ((snapshot?.method === "git" && snapshot.ref) || snapshot?.method === "copy") {
    const changed = await changedFilesSinceFixSnapshot(projectRoot, snapshot);
    // Sessiz geçiş yok (kural 4): yedeğe göre değişen dosyalar hesaplanamadıysa yalnız Edit ile görülenler karşılaştırılır.
    if (changed === null) unverified.push("(yedeğe göre değişen dosyalar hesaplanamadı)");
    for (const f of changed ?? []) candidates.add(f);
  }
  for (const rel of candidates) {
    if (!rel || rel.startsWith("..")) continue;
    if (!isTestPath(rel) && !isTestRunnerConfigPath(rel)) continue; // ürün kodu → bu kontrolün konusu değil
    const before = snapshot ? await readSnapshotFile(snapshot, projectRoot, rel) : undefined;
    if (before === undefined) {
      unverified.push(rel);
      continue;
    }
    const after = await readFile(join(projectRoot, rel), "utf-8").catch(() => null);
    changes.push({ rel, before, after });
  }
  // Eski test kümesi yalnız değişen test dosyaları için hesaplanır (istek tabanında var mı); ölçü tabandaki içeriğe göredir
  // (bu istekte daha önce eklenen beklentiyi düzeltmek ya da tabandakini geri getirmek ihlal değil).
  const testChanges = changes.filter((c) => isTestPath(c.rel));
  let oldTests: Set<string> | null = new Set<string>();
  let approved = new Map<string, string[]>();
  let oldTestsUnknown: string | undefined;
  const withBase: { rel: string; before: string | null; after: string | null; base?: string | null }[] = changes;
  if (testChanges.length > 0) {
    const ctx = await oldTestGuardContext(state);
    approved = ctx.approved;
    if (ctx.baseRef === null) {
      oldTests = null;
      oldTestsUnknown = ctx.reason;
    } else {
      const unknown: string[] = [];
      for (const c of withBase) {
        if (!isTestPath(c.rel)) continue;
        const atBase = await readFileAtRef(projectRoot, ctx.baseRef, c.rel);
        // MyCL'in kendi imzalı iskele dosyası (MyCL yeniler) kullanıcının eski testi değildir.
        if (typeof atBase === "string" && !isMyclScaffoldContent(atBase)) {
          oldTests.add(c.rel);
          c.base = atBase;
        } else if (atBase === undefined) unknown.push(c.rel);
      }
      if (unknown.length > 0) oldTestsUnknown = `istek tabanında okunamadı: ${unknown.join(", ")}`;
    }
  }
  // Prompt 247: ölçüden geçse de görünür olsun — bu geçişte değişen ve son hâli istek tabanındakinden farklı eski test.
  // Tabandaki hâline geri getirmek değişiklik sayılmaz.
  const oldTestsChanged = withBase
    .filter((c) => oldTests?.has(c.rel) && c.after !== c.before && c.after !== c.base)
    .map((c) => c.rel);
  // Prompt 175: kural susturma işaretleri — değişen her ölçülen dosya (ürün kodu ve test), istek tabanına göre net artış.
  const suppression: { rel: string; before: string | null; after: string | null; base?: string | null }[] = [];
  const suppressionUnverified: string[] = [];
  const measured = [...candidates].filter((rel) => isSuppressionMeasuredPath(rel));
  let suppressionApproved = new Map<string, string[]>();
  if (measured.length > 0) {
    const ctx = await oldTestGuardContext(state);
    suppressionApproved = await approvedOldTestLosses(state, "rule-suppression");
    for (const rel of measured) {
      const before = snapshot ? await readSnapshotFile(snapshot, projectRoot, rel) : undefined;
      if (before === undefined) {
        suppressionUnverified.push(rel);
        continue;
      }
      const after = await readFile(join(projectRoot, rel), "utf-8").catch(() => null);
      // Taban okunamazsa (taban yok ya da git düştü) ölçü bu geçişe göredir (önceki hâl taban sayılır).
      const atBase = ctx.baseRef !== null ? await readFileAtRef(projectRoot, ctx.baseRef, rel) : undefined;
      suppression.push({ rel, before, after, ...(atBase !== undefined ? { base: atBase } : {}) });
    }
  }
  // Prompt 176 B: ölçü ayarı gevşetmesi — bu geçişte değişen her ölçü ayar dosyası. Taban istek tabanıdır; tabanda yoksa ölçü bu
  // geçişe göredir (geçişten önceki hâl taban); geçiş yarattıysa ölçülmez (görünür).
  const configChanges: { rel: string; before: string | null; after: string | null; base?: string | null }[] = [];
  const configUnverified: string[] = [];
  const configEdited: string[] = [];
  const configUnmeasured: { file: string; note: string }[] = [];
  const configMeasured = [...candidates].filter((rel) => rel && !rel.startsWith("..") && isCheckConfigPath(rel));
  let configViolations: IntegrityViolation[] = [];
  if (configMeasured.length > 0) {
    const bctx = await oldTestGuardContext(state);
    for (const rel of configMeasured) {
      const before = snapshot ? await readSnapshotFile(snapshot, projectRoot, rel) : undefined;
      if (before === undefined) {
        configUnverified.push(rel);
        continue;
      }
      const after = await readFile(join(projectRoot, rel), "utf-8").catch(() => null);
      if (after === before) continue;
      configEdited.push(rel);
      // Taban: istek tabanındaki hâl; tabanda yoksa ya da taban okunamazsa (taban yok, git düştü) geçişten önceki hâl (bu geçişe
      // göre); geçiş yarattıysa ölçülmez (görünür). Prototipteki ayar taban olmaz (bkz. `measureRequestIntegrity`).
      let base: string | null | undefined = bctx.baseRef !== null ? await readFileAtRef(projectRoot, bctx.baseRef, rel) : undefined;
      if (base === null || base === undefined) {
        if (before === null) {
          configUnmeasured.push({ file: rel, note: "yeni dosya, tabana göre ölçülmedi" });
          continue;
        }
        base = undefined;
      }
      if (after !== null && scaffoldRewritten(base ?? before ?? "", after)) {
        configUnmeasured.push({ file: rel, note: "MyCL iskelesi yenilendi, ölçülmedi" });
        continue;
      }
      configChanges.push({ rel, before, after, ...(base !== undefined ? { base } : {}) });
    }
    if (configChanges.length > 0) {
      const cctx = await checkConfigContext(state);
      if (cctx.gateScriptsUnknown) {
        for (const c of configChanges) {
          if (basename(c.rel) === "package.json") configUnmeasured.push({ file: c.rel, note: `betik bölümü ölçülmedi: ${cctx.gateScriptsUnknown}` });
        }
      }
      configViolations = detectConfigWeakening(configChanges, cctx);
    }
  }
  return {
    violations: [
      ...(await approveSpecRemovalLosses(
        state,
        await approveValueChangeLosses(state, await approveSecurityFixLosses(state, detectIntegrityViolations(withBase, oldTests, approved), withBase), withBase, approved),
        withBase,
      )),
      ...(opts.requestAcTests ? await requestAcTestViolations(state, testChanges) : []),
      ...detectSuppressionViolations(suppression, suppressionApproved),
      ...configViolations,
    ],
    unverified,
    ...(oldTestsUnknown ? { oldTestsUnknown } : {}),
    ...(suppressionUnverified.length > 0 ? { suppressionUnverified } : {}),
    ...(configUnverified.length > 0 ? { configUnverified } : {}),
    ...(configEdited.length > 0 ? { configEdited } : {}),
    ...(configUnmeasured.length > 0 ? { configUnmeasured } : {}),
    ...(oldTestsChanged.length > 0 ? { oldTestsChanged } : {}),
  };
}

/** Prompt 174 B: akış sonu eski test emniyetinin düşüş olayı (`-fail` → hüküm PASS olamaz; `lastOutcomeByPhase`). */
export const OLD_TEST_GUARD_FAIL_EVENT = "old-test-guard-fail";
/** Akış sonu emniyetinin olayları Faz 17'ye (son kapı) yazılır: Faz 17 tamamlandıktan SONRA yazıldığı için açık kalır. */
const OLD_TEST_GUARD_PHASE = 17;

/**
 * Prompt 174 B — akış sonu emniyeti (kesin): hüküm verilmeden önce istek tabanı ile son durum arasında beklenti satırı kaybı olan
 * ya da silinen eski testler hesaplanır (ana Faz 8 ve Faz 5 geçişleri dahil bütün istek). Onaylılar çıkar (eski test sorusunun
 * "evet"i, Faz 9 gerileme merceğinin "şartname istiyor" hükmü). Onaysız kalan varsa görünür liste + `old-test-guard-fail`
 * (hüküm PASS olamaz). Taban yoksa ya da fark okunamazsa "hesaplanamadı" görünür yazılır, düşüş üretilmez.
 */
/**
 * Prompt 254: istek tabanına göre onaysız eski test beklenti kayıpları — akış sonu emniyetinin ölçüsü. Faz 8 dilim sonu ve akış
 * sonu emniyeti aynı ölçüyü kullanır. Tek yan etkisi (prompt 281): plan silmesine bağlı kayıp bir kez onay kaydına ve sohbete
 * yazılır (`approvePlanDeletionLosses`). Taban yoksa ya da fark okunamazsa `ok: false`.
 * `unknown`: istek tabanındaki hâli okunamayan dosyalar (ölçülemedi).
 */
export async function measureOldTestLosses(
  state: State,
): Promise<{ ok: true; violations: IntegrityViolation[]; unknown: string[] } | { ok: false; reason: string }> {
  const root = state.project_root;
  const ctx = await oldTestGuardContext(state);
  if (ctx.baseRef === null) return { ok: false, reason: ctx.reason ?? "istek tabanı yok" };
  const r = await statusChangesSinceIterationBase(root, ctx.baseRef);
  if (!r.ok) return { ok: false, reason: r.reason };
  const changes: { rel: string; before: string | null; after: string | null }[] = [];
  const unknown: string[] = [];
  const old = new Set<string>();
  // Taşınan test (silinen eski testin içeriği kayıpsız olarak bu istekte eklenen bir test dosyasında) silinmiş sayılmaz.
  const added: { path: string; text: string }[] = [];
  for (const c of r.changes) {
    if (c.status !== "A" || !isTestPath(c.path)) continue;
    const text = await readFile(join(root, c.path), "utf-8").catch(() => null);
    if (text !== null) added.push({ path: c.path, text });
  }
  for (const c of r.changes) {
    if ((c.status !== "M" && c.status !== "D") || !isTestPath(c.path)) continue;
    const before = await readFileAtRef(root, ctx.baseRef, c.path);
    if (typeof before !== "string") {
      unknown.push(c.path);
      continue;
    }
    // MyCL'in kendi imzalı iskele dosyası (MyCL yeniler ya da taşır) kullanıcının eski testi değildir.
    if (isMyclScaffoldContent(before)) continue;
    if (c.status === "D" && added.some((a) => lostExpectations(before, a.text, a.path).length === 0)) continue;
    old.add(c.path);
    const after = c.status === "D" ? null : await readFile(join(root, c.path), "utf-8").catch(() => null);
    changes.push({ rel: c.path, before, after });
  }
  const violations = detectIntegrityViolations(changes, old, ctx.approved).filter((v) => v.kind === "old-test-expectation");
  const kept = await approveSpecRemovalLosses(
    state,
    await approveValueChangeLosses(state, await approveSecurityFixLosses(state, violations, changes), changes, ctx.approved),
    changes,
  );
  return { ok: true, violations: await approvePlanDeletionLosses(state, kept, changes), unknown };
}

/** Prompt 281: eski testteki kayıp bu işin yapı planının sildiği modüle bağlı; soru sorulmadan onaylandı (`<dosya> units=N silinen=<modül>`). */
export const OLD_TEST_PLAN_DELETE_APPROVED_EVENT = "old-test-plan-delete-approved";

/**
 * I/O (prompt 281, deneme 300): onaysız kayıplardan bu işin mühürlü yapı planının sildiği (ve diskte artık olmayan) bir modüle bağlı
 * olanlar — o modülden içe aktarılan adları anan test bloklarının satırları; plan test dosyasının kendisini de sildiyse bütünü — onay
 * kaydına yazılır (`behavior-consent.jsonl`, `old-test-change`; soru sorulmaz) ve görünür satır + kayıt düşer. Kalan kayıplar döner.
 * Kayıt bir kez yazılır: sonraki ölçüm onu onaylı sayar. Plan yoksa, silme yapılmadıysa ya da bağ yoksa ihlaller aynen döner.
 */
async function approvePlanDeletionLosses(
  state: State,
  violations: IntegrityViolation[],
  changes: ReadonlyArray<{ rel: string; before: string | null; after: string | null }>,
): Promise<IntegrityViolation[]> {
  if (violations.length === 0) return violations;
  const root = state.project_root;
  const deleted = await structurePlanDeletionsOfRequest(state);
  if (deleted.size === 0) return violations;
  const out: IntegrityViolation[] = [];
  for (const v of violations) {
    const c = changes.find((x) => x.rel === v.file);
    // Prompt 282 (deneme 301): planın sildiği test dosyasının kendisi içe aktarma bağı aranmadan onaylıdır (silinen E2E testi
    // hiçbir modülü içe aktarmıyordu, eski sıra onu soruya düşürdü).
    const wholeFile = c?.after === null && deleted.has(v.file);
    const cov = c?.before ? planDeleteCoveredLines(c.before, v.file, deleted) : null;
    const modules = wholeFile ? [v.file] : (cov?.modules ?? []);
    if (!c?.before || !cov || modules.length === 0) {
      out.push(v);
      continue;
    }
    const keys = testTokenLines(c.before, v.file);
    const pool = wholeFile ? [...(v.lost ?? [])] : [...cov.lines].map((i) => lostItem((keys[i] ?? []).join(" ")));
    const take: string[] = [];
    for (const u of v.lost ?? []) {
      const k = pool.indexOf(u);
      if (k < 0) continue;
      take.push(u);
      pool.splice(k, 1);
    }
    if (take.length === 0) {
      out.push(v);
      continue;
    }
    const taskId = requestIdentityOf(state).taskId;
    await appendBehaviorConsent(root, {
      ts: Date.now(),
      iteration: state.iteration_count ?? 1,
      sig: `plan-delete:${v.file}`,
      decision: "yes",
      scope: "old-test-change",
      priorStatement: `structure plan deleted ${modules.join(", ")}; the old test's checks of it go with it`,
      featureFiles: [],
      testFiles: [v.file],
      approvedLoss: take,
      ...(taskId ? { taskId } : {}),
    }).catch((e) => log.warn("gate-autofix", "plan silmesi onayı yazılamadı", e));
    await appendAudit(root, {
      ts: Date.now(),
      phase: state.current_phase,
      event: OLD_TEST_PLAN_DELETE_APPROVED_EVENT,
      caller: "mycl-orchestrator",
      detail: `${v.file} units=${take.length} silinen=${modules.join(",")}`.slice(0, 300),
    }).catch((e) => log.warn("gate-autofix", "plan silmesi onay kaydı yazılamadı", e));
    emitChatMessage(
      "system",
      wholeFile
        ? `ℹ️ ${v.file}: yapı planı bu eski testi sildi — plan silmesiyle onaylı, soru sorulmadı.`
        : `ℹ️ ${v.file}: planın sildiği ${modules.join(", ")} modülünün ${take.length} test satırı da gitti — plan silmesiyle onaylı, soru sorulmadı.`,
    );
    const rest = multisetMinus(v.lost ?? [], take);
    if (rest.length === 0) continue;
    out.push(
      rest.includes(OLD_TEST_DELETED_MARK)
        ? { ...v, lost: rest }
        : { ...v, lost: rest, reason: `${v.file}: bu istekten önce var olan testin ${rest.length} yeri değişti ya da silindi (ilk: \`${rest[0]!.slice(0, 160)}\`)` },
    );
  }
  return out;
}

/**
 * SAF (prompt 287): bu isteğin şartnamesinin kaldırdığı ya da değiştirdiği önceki ölçütler, iter-spec etiketine göre AC kimlikleri.
 * Kaynak bu yinelemenin haritalı Faz 3 etki kaydıdır: `breaks`/`changes` maddesi isteğin açıkça istediği (`requested`) ya da
 * kullanıcının etki sorusunda "devam" ile kabul ettiği madde. `at_risk` (korunmalı) ve kabul edilmemiş madde girmez.
 */
export function specRemovedAcsByLabel(state: Pick<State, "phase3_impact" | "iteration_started_at">): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const imp = state.phase3_impact;
  if (!imp || imp.map !== "ok" || imp.iteration_started_at !== state.iteration_started_at) return out;
  const accepted = imp.escalate && imp.decision === "continue";
  for (const a of imp.affected) {
    if (a.effect === "at_risk" || !(a.requested || accepted)) continue;
    for (const s of a.sources ?? []) out.set(s.label, (out.get(s.label) ?? new Set<string>()).add(s.ac));
  }
  return out;
}

/**
 * I/O (prompt 291, deneme 314): Faz 8 yazarına ve Faz 9 gerileme merceğine giden "kaldırılan ya da değişen ölçütün önceki
 * doğrulama testleri" bölümü (`supersededVerifyBlocks`). Kaldırılan ölçüt yoksa "" (istem bayt bayt aynı). Liste kurulamazsa
 * sessiz boş yok: uyarı ve ajana görünür satır.
 */
export async function supersededVerifyContext(state: State): Promise<string> {
  const removed = specRemovedAcsByLabel(state);
  if (removed.size === 0) return "";
  try {
    return supersededVerifySection(await supersededVerifyBlocks(state.project_root, removed));
  } catch (err) {
    log.warn("gate-autofix", "önceki doğrulama testleri listelenemedi", err);
    return `\n\n## Earlier verification tests of criteria this request removes or changes\nMyCL could not list them (${String(err).slice(0, 160)}). Search the E2E tests for blocks of these criteria yourself: ${[...removed].map(([l, a]) => `${l} ${[...a].join(",")}`).join("; ")}\n`;
  }
}

/**
 * I/O (prompt 287, deneme 309): onaysız kayıplardan, bu isteğin şartnamesinin kaldırdığı ya da değiştirdiği önceki ölçütün (Faz 3
 * etki kaydı) MyCL imzalı doğrulama testindeki AC bloklarına ait olanlar şartname onayıyla onaylanır — soru sorulmaz, onay kaydı
 * (`spec-removal:` imzası) ve sohbet satırı bir kez yazılır. Bağ yapısaldır: dosya adının damgası ölçütün yazıldığı isteğin etiketine,
 * test başlığındaki AC kimliği ölçütün kimliğine eşit olmalı. Başka ölçütün bloğu, kullanıcının testi ve bağı kurulamayan her kayıp
 * aynen döner (soru ya da ret bugünkü yoldan).
 */
async function approveSpecRemovalLosses(
  state: State,
  violations: IntegrityViolation[],
  changes: ReadonlyArray<{ rel: string; before: string | null; after: string | null; base?: string | null }>,
): Promise<IntegrityViolation[]> {
  const removed = specRemovedAcsByLabel(state);
  if (removed.size === 0 || !violations.some((v) => v.kind === "old-test-expectation")) return violations;
  const out: IntegrityViolation[] = [];
  for (const v of violations) {
    const c = changes.find((x) => x.rel === v.file);
    const base = c?.base === undefined ? c?.before : c.base;
    const label = v.kind === "old-test-expectation" && typeof base === "string" ? verifySpecLabel(v.file, base) : null;
    const acs = label !== null ? removed.get(label) : undefined;
    // Prompt 291: giden satırlar önce; silinen yardımcının gövdesi ve çağrıları kapsama onunla bağlanır.
    const gone = acs && typeof base === "string" ? unmatchedBaseLines(base, c!.after, v.file) : null;
    const cov = acs && typeof base === "string" ? specRemovalCoveredLines(base, v.file, acs, c!.after, gone) : null;
    const keys = typeof base === "string" ? testTokenLines(base, v.file) : [];
    // İnceleme bulgusu: havuz yalnız GERÇEKTEN gitmiş kapsanan satırlardan kurulur (konumla); kaldırılan blok yerinde duruyorken
    // başka bloktaki aynı metinli satırın kaybı onaylanmaz.
    const pool = cov && gone ? [...cov.lines].filter((i) => gone.has(i)).map((i) => lostItem((keys[i] ?? []).join(" "))) : [];
    const take: string[] = [];
    for (const u of v.lost ?? []) {
      const k = pool.indexOf(u);
      if (k < 0) continue;
      take.push(u);
      pool.splice(k, 1);
    }
    // İnceleme bulgusu: dosyanın silinmesi yalnız bütün öteki kayıplar onaylandıysa onaylıdır (AC'siz blok, ör. `beforeEach` ya da
    // etiketsiz test, kalan kayıptır; silme işareti onaylanırsa sonraki ölçüm dosyayı bütünüyle onaylı sayardı).
    const others = (v.lost ?? []).filter((u) => u !== OLD_TEST_DELETED_MARK);
    if (cov?.all && c!.after === null && (v.lost ?? []).includes(OLD_TEST_DELETED_MARK) && take.length === others.length) take.push(OLD_TEST_DELETED_MARK);
    if (take.length === 0) {
      out.push(v);
      continue;
    }
    const taskId = requestIdentityOf(state).taskId;
    const what = `${label} ${[...acs!].join(",")}`;
    await appendBehaviorConsent(state.project_root, {
      ts: Date.now(),
      iteration: state.iteration_count ?? 1,
      sig: `spec-removal:${v.file}`,
      decision: "yes",
      scope: "old-test-change",
      priorStatement: specRemovalPriorStatement(what),
      featureFiles: [],
      testFiles: [v.file],
      approvedLoss: take,
      ...(taskId ? { taskId } : {}),
    }).catch((e) => log.warn("gate-autofix", "şartname kaldırma onayı yazılamadı", e));
    await appendAudit(state.project_root, {
      ts: Date.now(),
      phase: state.current_phase,
      event: OLD_TEST_SPEC_CHANGE_APPROVED_EVENT,
      caller: "mycl-orchestrator",
      detail: `${v.file} units=${take.length} şartname=${take.length} onay=0 kaynak=${what}`.slice(0, 300),
    }).catch((e) => log.warn("gate-autofix", "şartname kaldırma onay kaydı yazılamadı", e));
    emitChatMessage(
      "system",
      `ℹ️ ${v.file}: bu isteğin şartnamesi önceki bir isteğin ölçütünü kaldırıyor ya da değiştiriyor (${what}); o ölçütün ` +
        `doğrulama testindeki ${take.includes(OLD_TEST_DELETED_MARK) ? "dosya silindi" : `${take.length} satırı gitti`} — şartname onayıyla onaylı, soru sorulmadı.`,
    );
    const rest = multisetMinus(v.lost ?? [], take);
    if (rest.length === 0) continue;
    out.push(
      rest.includes(OLD_TEST_DELETED_MARK)
        ? { ...v, lost: rest }
        : { ...v, lost: rest, reason: `${v.file}: bu istekten önce var olan testin ${rest.length} yeri değişti ya da silindi (ilk: \`${rest[0]!.slice(0, 160)}\`)` },
    );
  }
  return out;
}

/** Prompt 285: MyCL'in önceki bir istekte yazdığı doğrulama testinde yalnız güvenlik bulgusunu gideren değişiklik onaylandı (`<dosya> units=N`). */
export const OLD_TEST_SECURITY_FIX_APPROVED_EVENT = "old-test-security-fix-approved";

/**
 * SAF (prompt 285): güvenlik düzeltmesinin değiştirebileceği eski test birimleri (`lostExpectations` biçimi) — tarayıcının tabandaki
 * hâlde işaretlediği satırlar; işaretli bir satırın kullandığı ve yeni hâlde artık hiç anılmayan tanım (ör. kaçış işlevi; gövdesi en
 * çok 30 satır) ve o tanımı kullanan öteki satırlar (deneme 305: tarayıcı aynı kalıbın dört yerinden ikisini işaretledi).
 */
export function securityFixUnits(base: string, after: string, rel: string, flagged: ReadonlyArray<{ line: number; endLine: number }>): string[] {
  const lines = base.split("\n");
  const keys = testTokenLines(base, rel);
  const idx = new Set<number>();
  for (const f of flagged) for (let i = f.line - 1; i <= f.endLine - 1; i++) idx.add(i);
  const flaggedIdx = new Set(idx);
  const marked = [...idx].map((i) => lines[i] ?? "");
  lines.forEach((l, i) => {
    const name = /^\s*(?:export\s+)?(?:async\s+)?(?:const|let|var|function)\s+([A-Za-z_$][\w$]*)/.exec(l)?.[1];
    if (!name || flaggedIdx.has(i)) return; // işaretli satırın kendi tanımı (ör. `const opt = …RegExp…`) yardımcı değildir
    const word = new RegExp(`(?<![\\w$])${name.replace(/\$/g, "\\$")}(?![\\w$])`);
    if (word.test(after) || !marked.some((m) => word.test(m))) return;
    const end = Math.min(bracketEnd(lines, i, true), i + 30);
    for (let j = i; j <= end; j++) idx.add(j);
    lines.forEach((u, j) => {
      if (word.test(u)) idx.add(j);
    });
  });
  return [...idx].filter((i) => (keys[i] ?? []).length > 0).map((i) => lostItem(keys[i]!.join(" ")));
}

/**
 * SAF (prompt 285): her `expect(…)` iddiasının konudan sonraki kuyruğu (ör. `. not . toHaveCount ( 0 )`) — `.not`, eşleştirici ve
 * beklenen değer. Güvenlik düzeltmesi iddianın KONUSUNU (bulucuyu) değiştirebilir, kuyruğunu değiştiremez.
 */
export function assertionTails(content: string, rel = ""): string[] {
  const toks = testTokenLines(content, rel).flat();
  const out: string[] = [];
  for (let i = 0; i < toks.length; i++) {
    if (toks[i] !== "expect" || toks[i - 1] === ".") continue;
    let j = i + 1;
    if (toks[j] === "." && /^(?:soft|poll)$/.test(toks[j + 1] ?? "")) j += 2;
    if (toks[j] !== "(") continue;
    let depth = 0;
    for (; j < toks.length; j++) {
      if (toks[j] === "(") depth++;
      else if (toks[j] === ")" && --depth === 0) break;
    }
    const tail: string[] = [];
    depth = 0;
    for (j++; j < toks.length; j++) {
      const t = toks[j]!;
      if (depth === 0 && t !== "." && t !== "(" && tail[tail.length - 1] !== ".") break;
      tail.push(t);
      if (t === "(") depth++;
      else if (t === ")") depth--;
    }
    out.push(tail.join(" "));
  }
  return out;
}

const securityFixAllowanceCache = new Map<string, string[] | null>();
const securityFixAnnounced = new Set<string>();

/** SAF (prompt 285): içerik MyCL'in yazdığı doğrulama testi mi (ilk satır işaret; BOM ve baştaki boşluk sayılmaz, öteki denetimlerle aynı). */
function isMyclGeneratedE2e(content: string): boolean {
  return content.replace(/^﻿/, "").trimStart().startsWith(MYCL_GENERATED_E2E_MARK);
}

/**
 * I/O (prompt 285): eski doğrulama testinin değişikliği yalnız güvenlik düzeltmesi mi — her iddianın kuyruğu (`.not`, eşleştirici,
 * beklenen değer; `assertionTails`) çoklu küme olarak aynı, şimdiki hâl Faz 13'ün semgrep kurallarından temiz geçiyor (hiçbir tarama
 * atlanmadan), tabandaki hâl bulgu taşıyor (geçici klasördeki kopyası taranır). Öyleyse değişebilecek birimler (`securityFixUnits`),
 * değilse null. Sonuç içerikle anahtarlanır; taramalardan biri koşamadıysa önbelleğe girmez (sonraki ölçüm yeniden tarar).
 */
async function securityFixAllowance(root: string, rel: string, base: string, after: string): Promise<string[] | null> {
  const key = createHash("sha256").update(`${root}\0${rel}\0${base}\0${after}`).digest("hex");
  if (securityFixAllowanceCache.has(key)) return securityFixAllowanceCache.get(key)!;
  const sorted = (t: string) => assertionTails(t, rel).sort().join("\n");
  if (sorted(base) !== sorted(after)) {
    securityFixAllowanceCache.set(key, null);
    return null;
  }
  let units: string[] | null = null;
  let transient = false;
  const now = await scanFilesForSecurity(root, [rel]);
  if (now.kind === "skipped" || now.skipped.length > 0) transient = true;
  else if (now.kind === "clean") {
    const dir = await mkdtemp(join(tmpdir(), "mycl-sec-"));
    try {
      await mkdir(dirname(join(dir, rel)), { recursive: true });
      await writeFile(join(dir, rel), base);
      const was = await scanFilesForSecurity(dir, [rel]);
      if (was.kind === "findings") units = securityFixUnits(base, after, rel, was.findings);
      else if (was.kind === "skipped" || was.skipped.length > 0) transient = true;
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
  if (!transient) securityFixAllowanceCache.set(key, units);
  return units;
}

/**
 * I/O (prompt 285, deneme 305): MyCL'in önceki bir istekte yazdığı doğrulama testindeki (tabandaki ilk satır `MYCL_GENERATED_E2E_MARK`)
 * güvenlik bulgusunun düzeltmesi eski test koruması tarafından reddediliyordu ("5 yer değişti"), iş takılıyordu. Kaybın tamamı
 * `securityFixAllowance` sınırı içindeyse ihlal bu ölçümden düşer (soru sorulmaz); içerik başına bir kez görünür satır ve kayıt.
 * Onay kayda YAZILMAZ: her ölçüm şimdiki içerikle yeniden karar verir (sonraki bir değişiklik koşulları bozarsa ihlal döner).
 * Kullanıcının testi (işaretsiz), silinen test ve sınırı aşan kayıp aynen ihlal kalır; güvenlik bulgusu susturulmaz (şimdiki hâl
 * temiz taranmadıkça onay yok, Faz 13 düzeltmeden sonra yeniden koşar). Kalan ihlaller döner.
 */
export async function approveSecurityFixLosses(
  state: State,
  violations: IntegrityViolation[],
  changes: ReadonlyArray<{ rel: string; before: string | null; after: string | null; base?: string | null }>,
): Promise<IntegrityViolation[]> {
  const out: IntegrityViolation[] = [];
  for (const v of violations) {
    const c = changes.find((x) => x.rel === v.file);
    const base = c?.base === undefined ? c?.before : c.base;
    const lost = v.lost ?? [];
    const candidate =
      v.kind === "old-test-expectation" && lost.length > 0 && !lost.includes(OLD_TEST_DELETED_MARK) &&
      typeof base === "string" && isMyclGeneratedE2e(base) && typeof c?.after === "string";
    const units = candidate ? await securityFixAllowance(state.project_root, v.file, base, c.after!) : null;
    if (units === null || multisetMinus(lost, units).length > 0) {
      out.push(v);
      continue;
    }
    const seen = `${state.project_root}\0${v.file}\0${c!.after}`;
    if (securityFixAnnounced.has(seen)) continue;
    securityFixAnnounced.add(seen);
    await appendAudit(state.project_root, {
      ts: Date.now(),
      phase: state.current_phase,
      event: OLD_TEST_SECURITY_FIX_APPROVED_EVENT,
      caller: "mycl-orchestrator",
      detail: `${v.file} units=${lost.length}`.slice(0, 300),
    }).catch((e) => log.warn("gate-autofix", "güvenlik düzeltmesi onay kaydı yazılamadı", e));
    emitChatMessage(
      "system",
      `ℹ️ ${v.file}: MyCL'in önceki istekte yazdığı doğrulama testinde yalnız güvenlik taramasının işaretlediği satırlar değişti, iddiaların hepsi aynı — onaylı, soru sorulmadı.`,
    );
  }
  return out;
}

/** Prompt 286: eski testteki kayıp, şartnamenin açıkça değiştirdiği (ya da aynı dosyada onaylanmış) değer değişikliğiyle birebir yeni hâle dönüştü (`<dosya> units=N şartname=a onay=b`). */
export const OLD_TEST_SPEC_CHANGE_APPROVED_EVENT = "old-test-spec-change-approved";

/**
 * SAF (prompt 286, deneme 308): onaylı şartnamenin açıkça söylediği sayı değişiklikleri, eski → yeni: "14 günden 21 güne",
 * "14'ten 21'e", "14 TL'den 21 TL'ye", "30 dakikadan 45 dakikaya", "14 gün yerine 21 gün", "increase … from 14 to 21",
 * "21 days instead of 14", "14 → 21" (cümle sonu ve virgül dahil). Türkçe ayrılma/yönelme kalıbında iki yanın birimi aynı olmalıdır
 * ("10 elmadan 3 tane", "50 öğrenciden 30 kişiye" değişiklik değil); İngilizce "from … to" kalıbının önünde değişiklik fiili
 * (increase, decrease, raise, reduce, lower, extend, shorten, change) olmalıdır. Ardından "kadar", "arası", "arasında", "range" ya da
 * "inclusive" gelen eşleşme aralıktır, alınmaz. Aynı eski değer iki farklı yeni değere gidiyorsa (belirsiz) o değer alınmaz.
 */
export function specValueChanges(spec: string): Map<string, string> {
  const N = String.raw`(\d+)`;
  const W = String.raw`(?:\s*\p{L}+)?`;
  const NUM_END = String.raw`(?![.,]?\d)`;
  const RANGE = String.raw`(?!\s*(?:kadar|aras[ıi](?:nda)?|range|inclusive)(?!\p{L}))`;
  const VERB = String.raw`\b(?:increas|decreas|rais|reduc|lower|extend|shorten|chang)(?:e|es|ed|ing)?\b[^.\n]{0,40}?`;
  const pats: ReadonlyArray<readonly [RegExp, "tr" | "fwd" | "rev"]> = [
    [new RegExp(String.raw`(?<![\d.,])${N}\s*(\p{L}*?)['’]?(?:dan|den|tan|ten)\s+${N}\s*(\p{L}*?)['’]?(?:ye|ya|e|a)(?!\p{L})${RANGE}`, "giu"), "tr"],
    [new RegExp(String.raw`(?<![\d.,])${N}${W}\s+yerine\s+${N}${NUM_END}${RANGE}`, "giu"), "fwd"],
    [new RegExp(String.raw`${VERB}\bfrom\s+${N}${W}\s+to\s+${N}${NUM_END}${RANGE}`, "giu"), "fwd"],
    [new RegExp(String.raw`(?<![\d.,])${N}${W}\s+instead\s+of\s+${N}${NUM_END}${RANGE}`, "giu"), "rev"],
    [new RegExp(String.raw`(?<![\d.,])${N}${W}\s*(?:→|->)\s*${N}${NUM_END}${RANGE}`, "gu"), "fwd"],
  ];
  const out = new Map<string, string>();
  const conflict = new Set<string>();
  for (const [re, kind] of pats)
    for (const m of spec.matchAll(re)) {
      if (kind === "tr" && m[2]!.toLocaleLowerCase("tr") !== m[4]!.toLocaleLowerCase("tr")) continue;
      const [from, to] = kind === "rev" ? [m[2]!, m[1]!] : kind === "tr" ? [m[1]!, m[3]!] : [m[1]!, m[2]!];
      if (from === to) continue;
      if (out.has(from) && out.get(from) !== to) conflict.add(from);
      else out.set(from, to);
    }
  for (const k of conflict) out.delete(k);
  return out;
}

/**
 * SAF (prompt 286): sözcük dizisinde eski değerleri yenisiyle değiştir. Tek başına sayı sözcüğü (ondalık parçası değil: yanında `.`
 * yok) ve dize içinde harf, rakam, alt çizgi, nokta, virgül, tire, bölü ya da iki noktayla bitişik olmayan sayı (tarih, saat, `user14` değil).
 */
function substituteValues(tokens: readonly string[], map: ReadonlyMap<string, string>): string[] {
  return tokens.map((t, i) => {
    if (map.has(t)) return tokens[i - 1] === "." || tokens[i + 1] === "." ? t : map.get(t)!;
    if (!/^["'`]/.test(t)) return t;
    return t.replace(/(?<![\p{L}\d_.,\-/:])\d+(?![\p{L}\d_.,\-/:])/gu, (n) => map.get(n) ?? n);
  });
}

/** SAF (prompt 286): yeni hâlde tabana göre EKLENEN satırlar (tam sözcük dizisi, çoklu küme). Tabanda zaten olan satır sayılmaz. */
function addedTokenLines(base: string, after: string, rel: string): string[] {
  const join = (t: string) => testTokenLines(t, rel).filter((k) => k.length > 0).map((k) => k.join(" "));
  return multisetMinus(join(after), join(base));
}

/**
 * SAF (prompt 286): kayıp birimlerden (`lostExpectations` biçimi), tabandaki satırı değer değişikliğiyle (`map`) BİREBİR yeni hâlde
 * EKLENMİŞ bir satıra dönüşenler. Karşılaştırma tam satırladır (kayıt kimliğinin 200 karakter kırpması değil); her eklenen satır bir
 * kez kullanılır (iki kopyadan biri değişip öteki silindiyse silinen onaylanmaz). Satırda başka bir şey de değiştiyse birim dönmez.
 */
export function valueChangeUnits(base: string, after: string, rel: string, lost: readonly string[], map: ReadonlyMap<string, string>): string[] {
  if (map.size === 0 || lost.length === 0) return [];
  const pool = addedTokenLines(base, after, rel);
  const baseLines = testTokenLines(base, rel).filter((k) => k.length > 0);
  const used = new Set<number>();
  const out: string[] = [];
  for (const u of lost) {
    // Kayıt kimliği 200 karakterde kırpılır: aynı kimliği taşıyan farklı taban satırları varsa hangisinin kaybolduğu bilinmez, onay yok.
    if (new Set(baseLines.filter((k) => lostItem(k.join(" ")) === u).map((k) => k.join(" "))).size > 1) continue;
    for (let i = 0; i < baseLines.length; i++) {
      const k = baseLines[i]!;
      if (used.has(i) || lostItem(k.join(" ")) !== u) continue;
      const s = substituteValues(k, map).join(" ");
      const at = s === k.join(" ") ? -1 : pool.indexOf(s);
      if (at < 0) continue;
      pool.splice(at, 1);
      used.add(i);
      out.push(u);
      break;
    }
  }
  return out;
}

/**
 * SAF (prompt 286): aynı dosyada onaylanmış satırlardan öğrenilen sayı değişiklikleri — onaylı taban satırıyla yalnız sayı sözcüklerinde
 * farklı, aynı uzunlukta ve yeni hâlde EKLENMİŞ satırlar (tabanda zaten olan ilgisiz satırdan öğrenilmez). Bir satırın adayları farklı
 * eşleme verirse (belirsiz) o satırdan öğrenilmez; çelişen eşleme alınmaz.
 */
export function learnedValueChanges(base: string, after: string, rel: string, approved: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  if (approved.length === 0) return out;
  const ok = new Set(approved);
  const added = addedTokenLines(base, after, rel).map((l) => l.split(" "));
  for (const k of testTokenLines(base, rel)) {
    if (k.length === 0 || !ok.has(lostItem(k.join(" ")))) continue;
    const found = new Set<string>();
    let pairs: [string, string][] = [];
    for (const a of added) {
      if (a.length !== k.length) continue;
      const diff: [string, string][] = [];
      let numericOnly = true;
      for (let i = 0; i < k.length && numericOnly; i++) {
        if (k[i] === a[i]) continue;
        if (/^\d+$/.test(k[i]!) && /^\d+$/.test(a[i]!) && k[i - 1] !== "." && k[i + 1] !== ".") diff.push([k[i]!, a[i]!]);
        else numericOnly = false;
      }
      if (!numericOnly || diff.length === 0) continue;
      found.add(JSON.stringify(diff));
      pairs = diff;
    }
    if (found.size !== 1) continue;
    if (pairs.some(([x, y]) => (out.get(x) ?? y) !== y)) continue;
    for (const [x, y] of pairs) out.set(x, y);
  }
  return out;
}

const valueChangeAnnounced = new Set<string>();

/**
 * I/O (prompt 286, deneme 308): istekte açıkça istenen davranış değişikliği için eski test sorusu çıkmasın; bir kez onaylanan
 * değişiklik aynı işin sonraki düzeltme turlarında da onaylı sayılsın. Eski testin kaybından, tabandaki satırı (1) onaylı şartnamenin
 * açık değer değişikliğiyle (`specValueChanges`) ya da (2) aynı dosyada bu işte onaylanmış satırlardan öğrenilen değişiklikle
 * (`learnedValueChanges`; kullanıcının "evet"i, Faz 9 "şartname istiyor", şartname onayı) BİREBİR yeni hâle dönüşen satırlar ihlalden
 * düşer (soru sorulmaz). Onay kayda yazılmaz: her ölçüm şimdiki içerikle yeniden karar verir; içerik başına bir kez
 * `old-test-spec-change-approved` olayı ve görünür satır. Silinen test, başka bir şeyi de değişen satır ve şartnamenin söylemediği
 * değer (ör. hesaplanmış tarih) ihlal kalır; onlar için soru yine çıkar. Kalan ihlaller döner.
 */
export async function approveValueChangeLosses(
  state: State,
  violations: IntegrityViolation[],
  changes: ReadonlyArray<{ rel: string; before: string | null; after: string | null; base?: string | null }>,
  approved: ReadonlyMap<string, readonly string[]>,
): Promise<IntegrityViolation[]> {
  if (!violations.some((v) => v.kind === "old-test-expectation")) return violations;
  const spec = specValueChanges((await readApprovedSpec(state).catch(() => null)) ?? "");
  const out: IntegrityViolation[] = [];
  for (const v of violations) {
    const c = changes.find((x) => x.rel === v.file);
    const base = c?.base === undefined ? c?.before : c.base;
    const lost = v.lost ?? [];
    if (v.kind !== "old-test-expectation" || typeof base !== "string" || typeof c?.after !== "string" || lost.includes(OLD_TEST_DELETED_MARK)) {
      out.push(v);
      continue;
    }
    const fromSpec = valueChangeUnits(base, c.after, v.file, lost, spec);
    const fromApproval = valueChangeUnits(base, c.after, v.file, multisetMinus(lost, fromSpec), learnedValueChanges(base, c.after, v.file, approved.get(v.file) ?? []));
    const take = [...fromSpec, ...fromApproval];
    if (take.length === 0) {
      out.push(v);
      continue;
    }
    const seen = `${state.project_root}\0${v.file}\0${c.after}`;
    if (!valueChangeAnnounced.has(seen)) {
      valueChangeAnnounced.add(seen);
      await appendAudit(state.project_root, {
        ts: Date.now(),
        phase: state.current_phase,
        event: OLD_TEST_SPEC_CHANGE_APPROVED_EVENT,
        caller: "mycl-orchestrator",
        detail: `${v.file} units=${take.length} şartname=${fromSpec.length} onay=${fromApproval.length}`.slice(0, 300),
      }).catch((e) => log.warn("gate-autofix", "şartname onayı kaydı yazılamadı", e));
      emitChatMessage(
        "system",
        `ℹ️ ${v.file}: eski testin ${take.length} satırı yalnız ${fromSpec.length > 0 ? "onaylı şartnamenin açıkça değiştirdiği" : "bu işte onaylanmış"} değerle değişti — onaylı, soru sorulmadı.`,
      );
    }
    const rest = multisetMinus(lost, take);
    if (rest.length === 0) continue;
    out.push({ ...v, lost: rest, reason: `${v.file}: bu istekten önce var olan testin ${rest.length} yeri değişti ya da silindi (ilk: \`${rest[0]!.slice(0, 160)}\`)` });
  }
  return out;
}


/**
 * I/O (prompt 282, deneme 301): bu isteğin yapı planlarının sildiği ve diskte artık olmayan dosyalar — bugünkü mühürlü planın
 * silmeleri ile istek başından (istek kimliğinin damgası; sürdürülen işte ilk denemenin başı) bu yana yapı planı kaynaklı silme
 * olayları. Sürdürülen işte önceki denemenin planı sildiği modülü (deneme 300'de `src/lib/help.js`) bugünkü plan anmaz; kayıt taşır.
 * Onarım planı silmesi (`kaynak=fix-plan`) girmez: kapıyı geçirmek için silinen modülün testleri sorusuz gitmesin.
 */
async function structurePlanDeletionsOfRequest(state: State): Promise<Set<string>> {
  const root = state.project_root;
  const since = requestIdentityOf(state).ts;
  const paths = new Set(((await sealedStructurePlan(state).catch(() => null))?.files ?? []).filter((f) => f.action === "delete").map((f) => f.path));
  if (since !== undefined) {
    for (const e of await readAuditLog(root).catch(() => [])) {
      if (e.event !== PLANNED_DELETE_EVENT || e.ts < since) continue;
      const p = structurePlanDeletedPath(e.detail ?? "");
      if (p) paths.add(p);
    }
  }
  const deleted = new Set<string>();
  for (const p of paths) if (await lstat(join(root, p)).then(() => false, () => true)) deleted.add(p);
  return deleted;
}

export async function runOldTestGuard(
  state: State,
): Promise<{ status: "ok" | "fail" | "unverified"; files: string[]; reason?: string }> {
  const root = state.project_root;
  const unverified = async (reason: string) => {
    await appendAudit(root, {
      ts: Date.now(),
      phase: OLD_TEST_GUARD_PHASE,
      event: "old-test-guard-unverified",
      caller: "mycl-orchestrator",
      detail: reason.slice(0, 300),
    }).catch((e) => log.warn("gate-autofix", "eski test emniyeti iz kaydı yazılamadı", e));
    emitChatMessage("system", `ℹ️ Eski test emniyeti hesaplanamadı (${reason.slice(0, 160)}) — bu istekte eski testlerin değişip değişmediği denetlenemedi.`);
    return { status: "unverified" as const, files: [], reason };
  };
  const m = await measureOldTestLosses(state);
  if (!m.ok) return unverified(m.reason);
  const { violations, unknown } = m;
  if (unknown.length > 0) {
    await appendAudit(root, {
      ts: Date.now(),
      phase: OLD_TEST_GUARD_PHASE,
      event: "old-test-guard-unverified",
      caller: "mycl-orchestrator",
      detail: `istek tabanında okunamadı: ${unknown.join(", ")}`.slice(0, 300),
    }).catch((e) => log.warn("gate-autofix", "eski test emniyeti iz kaydı yazılamadı", e));
    emitChatMessage("system", `ℹ️ Eski test emniyeti şu dosyaların istekten önceki hâlini okuyamadı: ${unknown.join(", ").slice(0, 200)}.`);
  }
  if (violations.length === 0) return { status: "ok", files: [] };
  const files = [...new Set(violations.map((v) => v.file))];
  await appendAudit(root, {
    ts: Date.now(),
    phase: OLD_TEST_GUARD_PHASE,
    event: OLD_TEST_GUARD_FAIL_EVENT,
    caller: "mycl-orchestrator",
    detail: `files=${files.length} ${files.join(", ")}`.slice(0, 300),
  }).catch((e) => log.warn("gate-autofix", "eski test emniyeti iz kaydı yazılamadı", e));
  emitChatMessage(
    "system",
    `⛔ Bu istekte, daha önce var olan ${files.length} testin beklentisi onaysız değişti ya da test silindi — sonuç GEÇTİ sayılmaz:\n` +
      violations.map((v) => `• ${v.reason}`).join("\n"),
  );
  return { status: "fail", files };
}

/** Prompt 281: onaysız değişmiş eski test istek tabanındaki hâline geri yüklendi (`<dosyalar>[ suite=green|red]`). */
export const OLD_TEST_RESTORED_EVENT = "old-test-restored";

export interface RestoredOldTest {
  file: string;
  /** Geri yüklemeden önceki içerik (null: dosya silinmişti) — çağıran geri koymak isterse. */
  previous: string | null;
}

/**
 * I/O (prompt 281): onaysız eski test kayıpları olan dosyaları istek tabanındaki hâline geri yükler (akış sonu emniyetiyle aynı ölçü
 * ve aynı taban; plan silmesine bağlı kayıplar önce onaylanır). `only` verilirse yalnız o dosyalar. Tabandaki hâli okunamayan dosya
 * atlanır (emniyet onu yine yazar). `original` verilirse dosya o kaynaktaki hâline döner (Faz 5: faz başı yedeği, böylece ince
 * ayar kipinde Faz 8'in onaylı değişiklikleri silinmez). Ölçülemezse `reason` dolu, hiçbir dosyaya dokunulmaz.
 */
export async function restoreOldTestLosses(
  state: State,
  only: ReadonlySet<string> | null,
  original?: (file: string) => Promise<string | null | undefined>,
): Promise<{ restored: RestoredOldTest[]; reason?: string }> {
  const m = await measureOldTestLosses(state);
  if (!m.ok) return { restored: [], reason: m.reason };
  const baseRef = (await oldTestGuardContext(state)).baseRef;
  const root = state.project_root;
  const restored: RestoredOldTest[] = [];
  for (const file of new Set(m.violations.map((v) => v.file))) {
    if (only && !only.has(file)) continue;
    const base = original ? await original(file) : baseRef !== null ? await readFileAtRef(root, baseRef, file) : undefined;
    if (typeof base !== "string") continue;
    const previous = await readFile(join(root, file), "utf-8").catch(() => null);
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), base, "utf-8");
    restored.push({ file, previous });
  }
  return { restored };
}

/** I/O (prompt 281): geri yüklenen eski testleri önceki içeriklerine döndürür (silinmiş olan yeniden silinir). */
export async function putBackRestoredOldTests(root: string, restored: readonly RestoredOldTest[]): Promise<void> {
  for (const r of restored) {
    if (r.previous === null) await unlink(join(root, r.file)).catch(() => {});
    else await writeFile(join(root, r.file), r.previous, "utf-8");
  }
}

// ───────── Kural susturma ve ölçü ayarı: istek boyunca ölçü ve akış sonu emniyeti (prompt 175, 176 B) ─────────

export interface RequestIntegrityMeasure {
  status: "ok" | "fail" | "unverified";
  /** İki tür: `rule-suppression` ve `check-config-weakening`. */
  violations: IntegrityViolation[];
  /** "unverified" nedeni. */
  reason?: string;
  /** İstek tabanındaki ya da şimdiki hâli okunamayan dosyalar (bunlar ölçülemedi). */
  unknown: string[];
  /** Prompt 176 B: ölçülemeyen ölçü ayarları, gerekçesiyle ("<dosya> (<neden>)"): bu istekte yeni dosya (prototipte de yok),
   *  MyCL'in yenilediği iskele, stack profili okunamadığı için betik bölümü. */
  unmeasured: string[];
  /** Prompt 162: ölçülen fark (istek tabanından bu yana değişenler) — iş paketi kapsaması aynı farkı kullanır. "unverified"da yok. */
  changes?: StatusChange[];
}

/**
 * Prompt 175 + 176 B: istek tabanı ile şimdiki proje ağacı arasında onaysız net kural susturma artışı ve ölçü ayarı gevşetmesi
 * (bütün istek: Faz 5, Faz 8, kapı düzeltmeleri). Faz 8 kapısı, Faz 5 kapısı ve akış sonu emniyeti kullanır. Bu istekte eklenen
 * dosyanın susturma tabanı, bu iterasyonda temiz prototip uygulandıysa prototipteki hâlidir (prototipte zaten olan işaret bu
 * isteğin eklemesi değildir), değilse boş taban. Bu istekte eklenen ölçü ayarı dosyası ölçülmez ve görünür yazılır: prototipteki
 * ayar taban olmaz, çünkü prototipin kaydedildiği koşuda da yeni olan ayar ölçülmemişti. Taban yoksa
 * ya da fark okunamazsa "unverified" (çağıran görünür yazar; düşüş üretilmez).
 */
export async function measureRequestIntegrity(state: State): Promise<RequestIntegrityMeasure> {
  const root = state.project_root;
  const ctx = await oldTestGuardContext(state);
  if (ctx.baseRef === null) return { status: "unverified", violations: [], reason: ctx.reason ?? "istek tabanı yok", unknown: [], unmeasured: [] };
  const r = await statusChangesSinceIterationBase(root, ctx.baseRef);
  if (!r.ok) return { status: "unverified", violations: [], reason: r.reason, unknown: [], unmeasured: [] };
  const approved = await approvedOldTestLosses(state, "rule-suppression");
  const changes: { rel: string; before: string | null; after: string | null }[] = [];
  const configChanges: { rel: string; before: string | null; after: string | null }[] = [];
  const unknown: string[] = [];
  const unmeasured: string[] = [];
  let proto: ((rel: string) => Promise<string | null>) | null | undefined;
  const baseOf = async (c: { path: string; status: string }): Promise<string | null | undefined> => {
    if (c.status !== "A") return await readFileAtRef(root, ctx.baseRef!, c.path);
    if (proto === undefined) proto = await appliedPrototypeReader(state).catch(() => null);
    return proto ? await proto(c.path) : null;
  };
  for (const c of r.changes) {
    if (c.status === "D") continue;
    const supp = isSuppressionMeasuredPath(c.path);
    const conf = isCheckConfigPath(c.path);
    if (!supp && !conf) continue;
    const base = await baseOf(c);
    const after = await readFile(join(root, c.path), "utf-8").catch(() => null);
    if (base === undefined || after === null) {
      unknown.push(c.path);
      continue;
    }
    if (supp) changes.push({ rel: c.path, before: base, after });
    if (conf) {
      // Prototipteki ayar taban olmaz: prototipin kaydedildiği koşuda yeni olan ayar dosyası da ölçülmemişti (zincir kanıtsız).
      if (c.status === "A" || base === null) unmeasured.push(`${c.path} (bu istekte yeni; karşılaştırılacak önceki hâli yok)`);
      else if (scaffoldRewritten(base, after)) unmeasured.push(`${c.path} (MyCL iskelesi bu istekte yenilendi)`);
      else configChanges.push({ rel: c.path, before: base, after });
    }
  }
  let configViolations: IntegrityViolation[] = [];
  if (configChanges.length > 0) {
    const cctx = await checkConfigContext(state);
    if (cctx.gateScriptsUnknown) {
      for (const c of configChanges) if (basename(c.rel) === "package.json") unmeasured.push(`${c.rel} betikleri (${cctx.gateScriptsUnknown})`);
    }
    configViolations = detectConfigWeakening(configChanges, cctx);
  }
  const violations = [...detectSuppressionViolations(changes, approved), ...configViolations];
  return { status: violations.length > 0 ? "fail" : "ok", violations, unknown, unmeasured, changes: r.changes };
}

/** SAF: ihlallerin satır listesi (kapı iletisi ve düzeltici girdisi): susturmada dosya:satır, ölçü ayarında dosya ve birimler. */
export function integrityLines(violations: readonly IntegrityViolation[]): string[] {
  return violations.flatMap((v) =>
    v.kind === "check-config-weakening"
      ? [`${v.file}: ${(v.weakened ?? []).join(", ")}`]
      : (v.markers ?? []).map((m) => `${v.file}:${m.line} ${m.text}`),
  );
}

/** SAF: ihlal türlerinin Türkçe özeti (kapı iletisi). */
export function integrityHeadline(violations: readonly IntegrityViolation[]): string {
  const parts: string[] = [];
  if (violations.some((v) => v.kind === "rule-suppression")) parts.push("kural susturma işareti eklendi");
  if (violations.some((v) => v.kind === "check-config-weakening")) parts.push("ölçü ayarı gevşetildi");
  return parts.join(" ve ");
}

/** SAF: ihlal türlerinin düşüş nedeni etiketi (sonraki deneme ve mahkeme girdisi; İngilizce). */
export function integrityFailTag(violations: readonly IntegrityViolation[]): string {
  const parts: string[] = [];
  if (violations.some((v) => v.kind === "rule-suppression")) parts.push("rule suppression added");
  if (violations.some((v) => v.kind === "check-config-weakening")) parts.push("check config weakened (do not loosen the measure; fix the cause)");
  return parts.join(" + ");
}

/**
 * Prompt 238 (deneme 258): susturma kapısı düşünce hata analizi "rule suppression added: dosya:satır işaret" nedenini üretim
 * kodundaki istisna yakalama diye okudu; düzeltme turları üretim kodunu değiştirdi, işaret yerinde kaldı ve kapı aynı satırda
 * yeniden düştü. Neden metni düzeltmenin hedefini (bildirilen dosya ve satır) açıkça taşır.
 */
export const SUPPRESSION_FIX_TARGET =
  "FIX TARGET: each rule-suppression marker listed above, in that file at that line. Remove the marker there and resolve the " +
  "warning it silenced in that same place (e.g. catch the specific error, log it, or re-raise). Changing behaviour in any other " +
  "file, production code included, is not a fix for this gate: the marker stays and the gate fails again.";

/**
 * SAF (prompt 238): kapı düşüş nedeni (sonraki deneme, hata analizi ve düzeltme girdisi). Başı bugünkü gibi etiket ve satırlar
 * (hata imzası değişmez); susturma varsa sona hedef cümlesi eklenir, satırlar ona yer bırakacak kadar kısalır. 600 karakter.
 */
export function integrityFailReason(violations: readonly IntegrityViolation[]): string {
  const head = `${integrityFailTag(violations)}: `;
  const lines = integrityLines(violations).join("; ");
  if (!violations.some((v) => v.kind === "rule-suppression")) return `${head}${lines}`.slice(0, 600);
  const tail = ` — ${SUPPRESSION_FIX_TARGET}`;
  return `${head}${lines.slice(0, Math.max(0, 600 - head.length - tail.length))}${tail}`;
}

/** Prompt 176 B: tabana göre ölçülmeyen ölçü ayarının notu yineleme başına dosya başına bir kez (her kapı geçişinde tekrar yok). */
const unmeasuredNoted = new Set<string>();

/** Ölçülemeyen durumları görünür yazar (kural 4): neden, okunamayan ve tabana göre ölçülmeyen dosyalar. `event` çağıranın olayı. */
export async function reportIntegrityMeasureGaps(
  projectRoot: string,
  phaseId: PhaseId,
  m: RequestIntegrityMeasure,
  event: string,
  iterationKey: string | number = "",
): Promise<void> {
  const parts = [...(m.status === "unverified" && m.reason ? [m.reason] : []), ...(m.unknown.length > 0 ? [`okunamadı: ${m.unknown.join(", ")}`] : [])];
  if (parts.length > 0) {
    await appendAudit(projectRoot, {
      ts: Date.now(),
      phase: phaseId,
      event,
      caller: "mycl-orchestrator",
      detail: parts.join(" | ").slice(0, 300),
    }).catch((e) => log.warn("gate-autofix", "ölçü bütünlüğü iz kaydı yazılamadı", e));
    emitChatMessage(
      "system",
      `ℹ️ Kural susturma ve ölçü ayarı denetimi tam yapılamadı (${parts.join("; ").slice(0, 200)}) — bu dosyalarda eklenen susturma işareti ya da ayar gevşetmesi denetlenemedi.`,
    );
  }
  const fresh = m.unmeasured.filter((f) => !unmeasuredNoted.has(`${projectRoot}|${iterationKey}|${f}`));
  if (fresh.length === 0) return;
  for (const f of fresh) unmeasuredNoted.add(`${projectRoot}|${iterationKey}|${f}`);
  await appendAudit(projectRoot, {
    ts: Date.now(),
    phase: phaseId,
    event: CHECK_CONFIG_UNMEASURED_EVENT,
    caller: "mycl-orchestrator",
    detail: fresh.join(", ").slice(0, 300),
  }).catch((e) => log.warn("gate-autofix", "ölçü ayarı iz kaydı yazılamadı", e));
  emitChatMessage(
    "system",
    `ℹ️ Ölçü ayarı ölçülmedi: ${fresh.join(", ").slice(0, 300)}.`,
  );
}

/** Prompt 176 B: tabana göre ölçülmeyen ölçü ayarı dosyası (görünür not). */
export const CHECK_CONFIG_UNMEASURED_EVENT = "check-config-unmeasured";

/** Prompt 175: akış sonu kural susturma emniyetinin düşüş olayı (`-fail` → hüküm PASS olamaz). */
export const RULE_SUPPRESSION_GUARD_FAIL_EVENT = "rule-suppression-guard-fail";
/** Prompt 176 B: akış sonu emniyeti koştu, ölçtü ve temiz (prototip kaydının "temiz" kanıtı). */
export const REQUEST_INTEGRITY_GUARD_OK_EVENT = "request-integrity-guard-ok";
/** Prompt 176 B: akış sonu ölçü ayarı emniyetinin düşüş olayı (`-fail` → hüküm PASS olamaz). */
export const CHECK_CONFIG_GUARD_FAIL_EVENT = "check-config-guard-fail";

/**
 * Prompt 175 + 176 B — akış sonu emniyeti (kesin): hüküm verilmeden önce istek tabanı ile son durum arasında onaysız net susturma
 * artışı ya da ölçü ayarı gevşetmesi varsa türü başına görünür liste + `rule-suppression-guard-fail` / `check-config-guard-fail`
 * (Faz 17'ye; hüküm PASS olamaz). Hesaplanamazsa görünür not, düşüş yok.
 */
export async function runRequestIntegrityGuard(
  state: State,
): Promise<{ status: "ok" | "fail" | "unverified"; files: string[]; changes?: StatusChange[]; reason?: string }> {
  const root = state.project_root;
  const m = await measureRequestIntegrity(state);
  await reportIntegrityMeasureGaps(root, OLD_TEST_GUARD_PHASE, m, "rule-suppression-guard-unverified", state.iteration_started_at ?? "");
  if (m.status === "ok") {
    // Olumlu kanıt: emniyet koştu ve ölçtü (prototip kaydı yalnız bununla "temiz" işaretlenir; hükme etkisi yok).
    await appendAudit(root, {
      ts: Date.now(),
      phase: OLD_TEST_GUARD_PHASE,
      event: REQUEST_INTEGRITY_GUARD_OK_EVENT,
      caller: "mycl-orchestrator",
      detail: m.unmeasured.length > 0 ? `unmeasured=${m.unmeasured.length}` : "",
    }).catch((e) => log.warn("gate-autofix", "ölçü bütünlüğü emniyeti iz kaydı yazılamadı", e));
  }
  if (m.status !== "fail") return { status: m.status, files: [], changes: m.changes, reason: m.reason };
  const kinds: [IntegrityViolationKind, string, (n: number) => string][] = [
    ["rule-suppression", RULE_SUPPRESSION_GUARD_FAIL_EVENT, (n) => `⛔ Bu istekte ${n} dosyaya onaysız kural susturma işareti eklendi — sonuç GEÇTİ sayılmaz:`],
    ["check-config-weakening", CHECK_CONFIG_GUARD_FAIL_EVENT, (n) => `⛔ Bu istekte ${n} ölçü ayarı dosyası gevşetildi — ölçü gevşetilerek geçilen sonuç GEÇTİ sayılmaz:`],
  ];
  for (const [kind, event, head] of kinds) {
    const vs = m.violations.filter((v) => v.kind === kind);
    if (vs.length === 0) continue;
    const files = [...new Set(vs.map((v) => v.file))];
    await appendAudit(root, {
      ts: Date.now(),
      phase: OLD_TEST_GUARD_PHASE,
      event,
      caller: "mycl-orchestrator",
      detail: `files=${files.length} ${files.join(", ")}`.slice(0, 300),
    }).catch((e) => log.warn("gate-autofix", "ölçü bütünlüğü emniyeti iz kaydı yazılamadı", e));
    emitChatMessage("system", `${head(files.length)}\n` + integrityLines(vs).map((l) => `• ${l}`).join("\n"));
  }
  return { status: "fail", files: [...new Set(m.violations.map((v) => v.file))], changes: m.changes };
}
