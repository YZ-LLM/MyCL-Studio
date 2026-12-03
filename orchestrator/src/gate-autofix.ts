// gate-autofix — auto-düzeltilebilir mekanik gate'lerin (lint vb.) KENDİ İÇİNDE düzeltmesi.
//
// YZLLM (2026-06-10): "lint ayrı bir faz; o faza gelince ÇALIŞMASI (düzeltip geçmesi) gerekiyordu." Sorun: lint
// fazının tek otomatik silahı `eslint --fix` ve o `no-unused-vars` gibi şeyleri SİLMEZ → faz fail olup 1 satırlık
// işi debug→Faz 8 codegen döngüsüne atıyordu (orantısız). Çözüm: deterministik fix_cmd yetmezse, fazın İÇİNDE,
// TAM o hatalara odaklı MİNİMAL bir düzeltme yap (Edit) + caller gate'i yeniden koşar. Backend-aware
// (createCodegenBackend → cli/api). Yalnız bildirilen hataları düzeltir; refactor/davranış değişikliği YOK.

import { createCodegenBackend } from "./codegen/backend.js";
import { TOOLS_CODEGEN, type ToolContext } from "./tool-handlers.js";
import type { ToolDef } from "./claude-api.js";
import { emitChatMessage } from "./ipc.js";
import { log } from "./logger.js";
import { buildProjectFacts } from "./project-facts.js";
import { changedFilesVsSnapshot, readSnapshotFile, restoreSnapshotWithReport, snapshotBeforeAutofix, type FixSnapshot } from "./fix-snapshot.js";
import { getChangedFiles, readFileAtRef, statusChangesSinceIterationBase } from "./git.js";
import { resolveWorkBase } from "./fix/scope.js";
import { isNeverAsk } from "./auto-answer.js";
import { approvedOldTestLosses, askOldTestChangeConsent } from "./behavior-consent-gate.js";
import { appendBehaviorConsent } from "./behavior-consent.js";
import { fmtMin, phaseBudgetExceededNow } from "./phase-budget.js";
import { isTestPath } from "./file-classify.js";
import { appendAudit } from "./audit.js";
import type { MyclConfig } from "./config.js";
import type { PhaseId, State } from "./types.js";
import { basename, isAbsolute, join, relative } from "node:path";
import { readFile } from "node:fs/promises";
import { managedAppInstruction } from "./tool-policy.js";
import { E2E_UNIQUE_DATA_RULES, isMyclScaffoldContent } from "./playwright-setup.js";
import { managedAppUrl } from "./process-utils.js";
import { loadProfile, resolveCommand } from "./profile-loader.js";
import { salientInstallError, tryInstallDeps } from "./service-provision.js";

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
  /** Prompt 146: fazın süre bütçesi aşıldığı için düzeltme BAŞLATILMADI (`ran` false; kapı düşmüş kalır, failPhase dürüst düşürür). */
  budgetExceeded?: boolean;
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

export type IntegrityViolationKind = "harness-loosening" | "old-test-expectation";

export interface IntegrityViolation {
  kind: IntegrityViolationKind;
  /** Proje köküne göreli dosya. */
  file: string;
  /** Kullanıcıya ve denetime giden gerekçe (Türkçe). */
  reason: string;
  /** Eski test: bu geçişte yeni kaybolan içerik (`lostExpectations` biçimi); silinen dosyada `OLD_TEST_DELETED_MARK` da. */
  lost?: string[];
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

/** Bir kayıp kaydı: silinen parça + tabandaki satırı (iletide ve onayda kimlik). */
const lostItem = (run: string, baseLine: string) => `${run.slice(0, 200)} ⟵ ${baseLine.slice(0, 200)}`;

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
      else out.push(lostItem(bKeys[i]!, bKeys[i]!));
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
    if (bt.length === 0) continue;
    // Silinen ardışık sözcükler, satır başına bir kayıt.
    let run: string[] = [];
    let runLine = -1;
    const flush = () => {
      if (run.length === 0) return;
      const whole = run.length === bl[runLine]!.length;
      const key = bKeys[runLine]!;
      const moved = whole && (insertedLines.get(key) ?? 0) > 0;
      if (moved) insertedLines.set(key, insertedLines.get(key)! - 1);
      else out.push(lostItem(run.join(" "), key));
      run = [];
    };
    bt.forEach((x, k) => {
      if (kept.has(k) || x.line !== runLine) flush();
      if (kept.has(k)) return;
      runLine = x.line;
      run.push(x.t);
    });
    flush();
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
    "  or add `eslint-disable`/`ts-ignore` (GATE INTEGRITY below still applies in full).",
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
  const editedFiles = new Set<string>();
  let snapshot: FixSnapshot | undefined;
  const facts = await buildProjectFacts(state.project_root).catch(() => null);
  const systemPrompt = [
    `You are fixing ONLY the errors reported by the "${gateLabel}" static-check gate. This is the dedicated`,
    "gate phase doing its job: resolve the reported errors IN PLACE — do not defer, do not escalate.",
    "",
    ...(facts?.summary ? [facts.summary, ""] : []),
    "Reported errors:",
    errors.slice(0, 3000),
    "",
    ...(inspectorGuidance && opts.courtEscalated ? courtEscalatedGuidanceLines(inspectorGuidance) : []),
    ...(inspectorGuidance && !opts.courtEscalated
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
    "  ignore the failure. Do NOT lower thresholds or exclude files from the check.",
    "- The goal is a GENUINELY correct codebase, not a green checkmark. A suppressed/weakened gate is a failure.",
    "- An intermittent failure (one that depends on parallel runs or shared data) is fixed by removing its CAUSE — test",
    "  isolation, serial execution for the affected tests (e.g. workers: 1), unique test data — NEVER by adding or raising",
    "  retries. MyCL compares your edit with the previous file: added/raised retries or skip/only/fixme/xfail is REJECTED",
    "  and rolled back.",
    "- Tests that existed BEFORE this request are the contract: do NOT change or delete their expectations (adding a NEW",
    "  expectation is fine). MyCL compares your edit with the old test: a changed or deleted old expectation is REJECTED.",
    "- After fixing, STOP (no further tool calls). Do not run the linter yourself — the gate re-runs automatically.",
    "",
    // Prompt 128 (inceleme bulgusu): Faz 16 (uçtan uca) kapısının oto düzeltmesi mycl-e2e/ testlerine dokunabilir.
    ...(phaseId === 16 ? ["END-TO-END TEST DATA (if you write or edit a test under mycl-e2e/):", E2E_UNIQUE_DATA_RULES, ""] : []),
    // 2026-11-29 (prompt 52): koşu 51'de odaklı düzeltme sunucuyu kendisi başlattı ve `pkill` koşturdu.
    managedAppInstruction(managedAppUrl()),
  ].join("\n");
  // Prompt 174 B: düzelticinin yapılandırılmış "eski beklenti geçersiz" bildirimleri (ajan metnindeki işaret satırları). Metin
  // deneme boyunca biriktirilir ve deneme bitince bir kez ayrıştırılır (SDK yolunda metin parça parça akar; satır bölünebilir).
  const obsoleteReports = new Map<string, OldTestObsoleteReport>();
  const runFixer = async (extraRules: readonly string[]) => {
    let assistantText = "";
    const backend = createCodegenBackend({
      tag: "gate-autofix",
      phaseId,
      state,
      config,
      systemPrompt: extraRules.length > 0 ? `${systemPrompt}\n\n${extraRules.join("\n")}` : systemPrompt,
      // Odaklı düzeltme — kullanıcının ana modeli yeter (kaliteli hız; trivial iş için strong-opus gereksiz).
      modelId: config.selected_models.main,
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
    return outcome;
  };
  const restore = async () => (snapshot ? await restoreSnapshotWithReport(snapshot, state.project_root).catch(() => null) : null);
  try {
    // Otomatik kod düzenlemesinden ÖNCE snapshot (git checkpoint veya .mycl/backups) → yanlışsa geri alınır.
    snapshot = await snapshotBeforeAutofix(state.project_root, Date.now());
    let outcome = await runFixer([]);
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
    const refuseOldTest = async (violations: IntegrityViolation[], final: boolean, note = ""): Promise<{ restoredOk: boolean }> => {
      const restored = await restore();
      const reasons = violations.map((v) => v.reason);
      await appendAudit(state.project_root, {
        ts: Date.now(),
        phase: phaseId,
        event: OLD_TEST_REFUSED_EVENT,
        caller: "mycl-orchestrator",
        detail: `${final ? "final" : "retry"} | ${reasons.join(" | ").slice(0, 300)}${restored?.ok ? "" : " | GERI ALINAMADI"}`,
      }).catch((e) => log.warn("gate-autofix", "eski test reddi iz kaydı yazılamadı", e));
      emitChatMessage(
        "system",
        `⛔ Faz ${phaseId} düzeltmesi reddedildi: bu istekten önce var olan testi değiştirdi (${reasons.join("; ").slice(0, 300)}). ` +
          "Eski testin beklentisi doğru kabul edilir; kapı, beklentisi değiştirilerek geçilemez" +
          (restored?.ok ? " — değişiklik geri alındı" : " — ⚠️ değişiklik GERİ ALINAMADI, elle bak") +
          (final ? `; kapı düşmüş kalıyor.${note}` : "; üretim kodunu eski beklentiye göre düzeltmek için bir kez daha deneniyor."),
      );
      return { restoredOk: restored?.ok === true };
    };
    const refusedResult = (violations: IntegrityViolation[], restoredOk: boolean): GateAutofixResult => ({
      ran: false,
      editedFiles: [],
      oldTestRefused: violations.map((v) => v.reason),
      oldTestRestored: restoredOk,
      ...(snapshot ? { snapshot } : {}),
    });
    const loosenedOf = (c: IntegrityCheck) => c.violations.filter((v) => v.kind === "harness-loosening").map((v) => v.reason);
    const oldOf = (c: IntegrityCheck) => c.violations.filter((v) => v.kind === "old-test-expectation");
    if (loosenedOf(check).length > 0) return await refuseLoosening(loosenedOf(check));
    let old = oldOf(check);
    if (old.length === 0) return { ran: outcome.kind === "done", editedFiles: [...editedFiles], ...(snapshot ? { snapshot } : {}) };

    // Eski test ihlali: geri al + TEK ek deneme (döngü yok). Kullanıcı durdurduysa ya da faz bütçesi aştıysa ek deneme yok.
    const budgetNow = phaseBudgetExceededNow();
    if (outcome.kind === "aborted" || budgetNow) {
      const r = await refuseOldTest(old, true, budgetNow ? " (faz süre bütçesi aşıldı, ek deneme yok)" : "");
      return refusedResult(old, r.restoredOk);
    }
    await refuseOldTest(old, false);
    editedFiles.clear();
    obsoleteReports.clear();
    outcome = await runFixer(oldTestRetryRules(old));
    check = await integrityOf(state, [...editedFiles], snapshot);
    await reportIntegrityGaps(state.project_root, phaseId, check);
    if (loosenedOf(check).length > 0) return await refuseLoosening(loosenedOf(check));
    old = oldOf(check);
    if (old.length === 0) return { ran: outcome.kind === "done", editedFiles: [...editedFiles], ...(snapshot ? { snapshot } : {}) };

    // İkinci deneme de eski testi değiştirdi. Düzeltici her ihlal için "eski beklenti bu isteğin değişikliğiyle geçersiz" diye
    // yapılandırılmış bildirim verdiyse kullanıcıya sorulur; "hiçbir şey sorma" kipinde kendiliğinden onaylanmaz.
    const reported = old.every((v) => obsoleteReports.has(v.file));
    if (!reported || outcome.kind !== "done" || isNeverAsk()) {
      const note =
        reported && isNeverAsk()
          ? " Düzeltici eski beklentinin bu istekle geçersiz olduğunu bildirdi; \"hiçbir şey sorma\" kipinde var olan davranış sorulmadan değiştirilmez."
          : "";
      const r = await refuseOldTest(old, true, note);
      return refusedResult(old, r.restoredOk);
    }
    const files = [...new Set(old.map((v) => v.file))];
    const decisions = new Map<string, "yes" | "no">();
    for (const f of files) {
      const rep = obsoleteReports.get(f)!;
      const approvedLoss = old.filter((v) => v.file === f).flatMap((v) => v.lost ?? []);
      decisions.set(f, await askOldTestChangeConsent(state, config, { file: f, oldExpectation: rep.oldExpectation, newBehavior: rep.newBehavior, approvedLoss }));
    }
    await appendAudit(state.project_root, {
      ts: Date.now(),
      phase: phaseId,
      event: "gate-autofix-old-test-consent",
      caller: "mycl-orchestrator",
      detail: files.map((f) => `${f}=${decisions.get(f)}`).join(" ").slice(0, 300),
    }).catch((e) => log.warn("gate-autofix", "eski test onayı iz kaydı yazılamadı", e));
    if (files.every((f) => decisions.get(f) === "yes")) {
      emitChatMessage("system", `✅ Var olan davranışın değişmesini onayladın — ${files.join(", ")} beklentisi bu istekte değişti.`);
      return { ran: true, editedFiles: [...editedFiles], ...(snapshot ? { snapshot } : {}) };
    }
    // En az bir "hayır": geri al, üretim kodu eski beklentiye göre düzeltilir (son deneme; ihlal ederse kapı düşmüş kalır).
    // Soru beklerken faz bütçesi dolmuş olabilir: o durumda son deneme yok (prompt 146 karar noktası).
    const budgetAfterAsk = phaseBudgetExceededNow();
    if (budgetAfterAsk) {
      const r = await refuseOldTest(old, true, " (faz süre bütçesi aşıldı, son deneme yok)");
      return refusedResult(old, r.restoredOk);
    }
    await refuseOldTest(old, false);
    editedFiles.clear();
    obsoleteReports.clear();
    const kept = files.filter((f) => decisions.get(f) === "no");
    outcome = await runFixer([...oldTestRetryRules(old), `The user REFUSED changing the old behavior of: ${kept.join(", ")}. Keep the old expectation and fix the production code.`]);
    check = await integrityOf(state, [...editedFiles], snapshot);
    await reportIntegrityGaps(state.project_root, phaseId, check);
    if (loosenedOf(check).length > 0) return await refuseLoosening(loosenedOf(check));
    old = oldOf(check);
    if (old.length > 0) {
      const r = await refuseOldTest(old, true);
      return refusedResult(old, r.restoredOk);
    }
    return { ran: outcome.kind === "done", editedFiles: [...editedFiles], ...(snapshot ? { snapshot } : {}) };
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

export interface OldTestObsoleteReport {
  file: string;
  oldExpectation: string;
  newBehavior: string;
}

/** SAF: `MYCL_OLD_TEST_OBSOLETE: <dosya> :: <eski beklenti> :: <yeni davranış>` satırları. Eksik alanlı satır atlanır. */
export function parseOldTestObsoleteMarkers(text: string): OldTestObsoleteReport[] {
  const out: OldTestObsoleteReport[] = [];
  for (const line of text.split("\n")) {
    const i = line.indexOf(OLD_TEST_OBSOLETE_MARKER);
    if (i < 0) continue;
    const parts = line.slice(i + OLD_TEST_OBSOLETE_MARKER.length).split("::").map((x) => x.trim().replace(/^`|`$/g, ""));
    if (parts.length < 3 || !parts[0] || !parts[1] || !parts[2]) continue;
    out.push({ file: parts[0], oldExpectation: parts[1], newBehavior: parts.slice(2).join(" :: ") });
  }
  return out;
}

/**
 * Prompt 174 B: Faz 8 düzeltme kipinin talimatı — eski test sözleşmedir; hata eski beklentiyi gerçekten geçersiz kılıyorsa
 * (eski test hatalı davranışı doğruluyordu) yapılandırılmış bildirim satırı, MyCL kullanıcıya sorar.
 */
export const OLD_TEST_FIX_NOTE =
  "\n\nOLD TEST PROTECTION: tests that existed BEFORE this request are the contract. Do NOT change or delete their expectations " +
  "(adding a NEW test or a NEW expectation is fine); MyCL compares them with the request start and fails the pass otherwise. " +
  "ONLY if this fix genuinely invalidates an old expectation (the old test asserted the buggy behavior), you may update it, and " +
  `you MUST then print one line per such file: ${OLD_TEST_OBSOLETE_MARKER} <file> :: <old expectation> :: <new behavior> — MyCL then asks the user.`;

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
  ];
}

export interface IntegrityCheck {
  violations: IntegrityViolation[];
  /** Önceki içerik okunamadı (yedek yok) — karşılaştırılamadı. */
  unverified: string[];
  /** Eski test koruması hesaplanamadı (istek tabanı yok) — neden. */
  oldTestsUnknown?: string;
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
}

/**
 * Prompt 174 B: istek tabanı (düzeltme checkpoint'i değil: "bu istekten önce var olan test") ve bu yinelemede onaylı eski test
 * beklenti kayıpları (dosya başına). Taban yoksa `baseRef` null + neden.
 */
export async function oldTestGuardContext(
  state: Pick<State, "project_root" | "iteration_count" | "iteration_base_ref" | "iteration_base_ts" | "iteration_started_at">,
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
 * Prompt 145 + 174 B: düzenlenen dosyaların önceki (yedek) ve şimdiki içeriğinden ölçü bütünlüğü ihlalleri. Önceki içerik
 * okunamazsa (yedek yok) o dosya karşılaştırılamaz ve `unverified`'a girer (çağıran görünür yazar) — ret yalnız KANITLA yapılır.
 */
export async function integrityOf(
  state: State,
  editedFiles: readonly string[],
  snapshot: FixSnapshot | undefined,
): Promise<IntegrityCheck> {
  const projectRoot = state.project_root;
  const changes: { rel: string; before: string | null; after: string | null }[] = [];
  const unverified: string[] = [];
  // İnceleme bulgusu: CLI yolunda ajan Write ve Bash de kullanabilir; gözlemci yalnız Edit'i görür. Değişen dosyalar YEDEĞE
  // göre de bulunur (git: referanstan beri değişen + izlenmeyen; kopya: yedekle içerik karşılaştırması) ve birleştirilir.
  const candidates = new Set<string>(editedFiles.map((f) => (isAbsolute(f) ? relative(projectRoot, f) : f)));
  if (snapshot?.method === "git" && snapshot.ref) {
    let gitFailed = false;
    const changedGit = await getChangedFiles(projectRoot, snapshot.ref, { onFailure: () => (gitFailed = true) }).catch(() => {
      gitFailed = true;
      return [] as string[];
    });
    // Sessiz geçiş yok (kural 4): git düştüyse boş liste "değişiklik yok" değildir.
    if (gitFailed) unverified.push("(yedeğe göre değişen dosyalar hesaplanamadı)");
    for (const f of changedGit) candidates.add(f);
  } else if (snapshot?.method === "copy") {
    const changed = await changedFilesVsSnapshot(snapshot, projectRoot).catch(() => null);
    // Sessiz geçiş yok (kural 4): yedeğe göre değişen dosyalar okunamadıysa yalnız Edit ile görülenler karşılaştırılır.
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
  return { violations: detectIntegrityViolations(withBase, oldTests, approved), unverified, ...(oldTestsUnknown ? { oldTestsUnknown } : {}) };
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
  const ctx = await oldTestGuardContext(state);
  if (ctx.baseRef === null) return unverified(ctx.reason ?? "istek tabanı yok");
  const r = await statusChangesSinceIterationBase(root, ctx.baseRef);
  if (!r.ok) return unverified(r.reason);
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
  const violations = detectIntegrityViolations(changes, old, ctx.approved).filter((v) => v.kind === "old-test-expectation");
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
