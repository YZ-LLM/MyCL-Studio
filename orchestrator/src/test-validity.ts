// test-validity — MUTASYON PROB'u (YZLLM 2026-06-12: "güveni kökten sağlamlaştır"). Faz 8 testleri YEŞİL olduğunda,
// kodu küçük + davranışsal bir mutasyonla boz → testler KIRMIZIYA dönmeli. Dönmüyorsa testler o davranışı GERÇEKTEN
// sınamıyor = sahte-yeşil/zayıf test. Bu, "yeşil"e güvenin asıl panzehiridir: kullanıcı kodu okumadan güvenecekse,
// testlerin gerçekten koruduğunu KANITLAMALIYIZ. Mutasyon GARANTİLİ geri alınır (try/finally) — proje bozulmaz.

import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runReasoning } from "./llm-reasoning.js";
import { modelForTier } from "./model-catalog.js";
import { VERIFY_BEFORE_CLAIM } from "./agent-language.js";
import { log } from "./logger.js";
import type { MyclConfig } from "./config.js";

const MUTATE_SYSTEM = [
  "You are a mutation-testing assistant. Given ONE source file, propose exactly ONE single-line change that ALTERS",
  "OBSERVABLE BEHAVIOR — so a CORRECT test suite would now FAIL. Good mutations: flip a boolean/condition, change a",
  "comparison operator, change a returned value/constant, off-by-one a bound. BAD mutations: editing comments, log",
  "strings, formatting, or dead code (those don't change behavior). Pick a line that clearly affects logic.",
  'Output EXACTLY ONE JSON object: {"old_line":"<exact line copied verbatim from the file, incl. indentation>","new_line":"<the mutated line>"}.',
  "old_line MUST appear in the file EXACTLY ONCE, verbatim. Keep syntax valid. No other text.",
  "",
  VERIFY_BEFORE_CLAIM,
].join("\n");

export function parseMutation(text: string): { old_line: string; new_line: string } | null {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const o = JSON.parse(m[0]) as { old_line?: unknown; new_line?: unknown };
    if (typeof o.old_line === "string" && typeof o.new_line === "string" && o.old_line.trim() && o.old_line !== o.new_line) {
      return { old_line: o.old_line, new_line: o.new_line };
    }
  } catch {
    /* bozuk JSON */
  }
  return null;
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let n = 0;
  let i = haystack.indexOf(needle);
  while (i !== -1) {
    n++;
    i = haystack.indexOf(needle, i + needle.length);
  }
  return n;
}

/**
 * SAF (2026-11-28, prompt 44; koşu 47): araç AYAR dosyası mı? Stack'e bağlı olmayan genel ad kuralı: dosya adı
 * `*.config.*` kalıbına uyar (eslint.config.js, vite.config.ts, playwright.config.ts…) ya da nokta ile başlar
 * (.eslintrc.cjs, .prettierrc.js…). Test takımı bunları yüklemez → bozulmaları testleri düşürmez; yoklamanın hedefi
 * olurlarsa "sahte yeşil riski" yanlış alarmı çıkar. `src/config.ts` gibi adı yalnız `config` olan kaynak dosyası
 * ayar dosyası SAYILMAZ.
 */
function isToolConfigFile(f: string): boolean {
  const base = f.split("/").pop() ?? f;
  return base.startsWith(".") || /\.config\./i.test(base);
}

/** SAF: mutate edilebilir kaynak dosya mı (test/spec/üretilen/ayar dosyaları DIŞARIDA). */
export function isMutableSourceFile(f: string): boolean {
  return (
    /\.(ts|tsx|js|jsx|mjs|cjs|py|go|rb|java|kt|rs)$/.test(f) &&
    !/\.(test|spec|e2e)\./i.test(f) && // .e2e. = MyCL E2E (mycl-e2e/*.e2e.ts)
    !/(^|\/)(tests?|__tests__|spec)(\/|$)/i.test(f) &&
    !/\.d\.ts$/.test(f) &&
    !isToolConfigFile(f)
  );
}

/** Mutate edilebilir kaynak dosya seç (test/spec/üretilen/ayar dosyalarını DIŞLA). */
export function pickCandidate(files: string[]): string | undefined {
  return files.find(isMutableSourceFile);
}

/**
 * YEDEK (prompt 161): kesin kurallar hiç aday üretmediğinde modelden tek satırlık bozukluk önerisi (bugünkü yol). Öneri
 * satır numaralı bozukluğa çevrilir (satır dosyada tam bir kez geçmeli; çok satırlı öneri kabul edilmez). Uygulama ve geri
 * alma kurallarla aynı yoldan (`runLineMutations`).
 */
export async function modelSuggestedMutation(opts: {
  config: MyclConfig;
  projectRoot: string;
  candidateFiles: string[];
}): Promise<({ file: string } & LineMutation) | { note: string }> {
  const file = pickCandidate(opts.candidateFiles);
  if (!file) return { note: "mutate edilebilir kaynak dosya yok (yalnız test/üretilen dosya)" };
  const abs = join(opts.projectRoot, file);
  let orig: string;
  try {
    orig = await readFile(abs, "utf-8");
  } catch {
    return { note: "aday dosya okunamadı" };
  }
  let mut: { old_line: string; new_line: string } | null = null;
  try {
    const r = await runReasoning(opts.config, {
      systemPrompt: MUTATE_SYSTEM,
      userMessage: `FILE: ${file}\n\n${orig.slice(0, 9000)}`,
      // Tek-satır davranışsal mutasyon üretimi hafif iş — Opus (main) gereksiz. balanced tier yeter; üretilemezse
      // prob zaten atlanır (checked:false), kaliteyi düşürmez.
      modelId: modelForTier("balanced", opts.config.selected_models.model_tiers).id,
      projectRoot: opts.projectRoot,
      effort: "low",
      maxTokens: 500,
    });
    if (r.ok) mut = parseMutation(r.text);
  } catch (e) {
    log.warn("test-validity", "mutasyon önerisi başarısız", e);
  }
  if (!mut || countOccurrences(orig, mut.old_line) !== 1 || mut.old_line.includes("\n") || mut.new_line.includes("\n")) {
    return { note: "geçerli tek-örnek davranışsal mutasyon üretilemedi (prob atlandı)" };
  }
  // Tek satıra oturmalı: önerilen dize bir satırın TAMAMI değilse satırın içinde değiştirilir.
  const lines = orig.split("\n");
  const idx = lines.findIndex((l) => l.includes(mut!.old_line));
  if (idx < 0) return { note: "geçerli tek-örnek davranışsal mutasyon üretilemedi (prob atlandı)" };
  const before = lines[idx]!;
  return { file, line: idx + 1, rule: "model-suggested", before, after: before.replace(mut.old_line, mut.new_line) };
}

/** Prompt 161: yoklama özeti (kural ya da model kaynağı, denemeler). */
export interface MutationProbeRun {
  source: "rules" | "model" | "none";
  attempts: MutationAttempt[];
  slow: boolean;
  note: string;
}

/**
 * Test geçerliliği yoklaması: önce KESİN kurallar (bu işte değişen üretim satırlarından en çok 3 bozukluk, dosyalara yayılarak);
 * kurallar hiç aday üretmezse model önerisi (yedek, tek bozukluk); o da yoksa koşmadı (`source: "none"`, gerekçe `note`'ta).
 * Her deneme uygula → test → geri al.
 */
export async function probeTestValidity(opts: {
  config: MyclConfig;
  projectRoot: string;
  testCmd: string;
  candidateFiles: string[];
  changedLines: ReadonlyMap<string, ReadonlySet<number>> | null;
  runCmd: (cmd: string) => Promise<{ code: number; stdout: string; stderr: string }>;
  max?: number;
}): Promise<MutationProbeRun> {
  const max = opts.max ?? 3;
  // Geçersiz (derleme hatası) ya da değişmiş aday çıkarsa sıradakine geçilebilsin diye fazladan aday seçilir.
  const cands = await ruleMutationCandidates(opts.projectRoot, opts.candidateFiles, opts.changedLines, max * 3);
  if (cands.length > 0) {
    const r = await runLineMutations({ projectRoot: opts.projectRoot, testCmd: opts.testCmd, mutations: cands, runCmd: opts.runCmd, want: max });
    return { source: "rules", ...r, note: "kesin kurallar" };
  }
  // Yedek de bu işte değişen dosyalarla sınırlı (git farkı biliniyorsa; inceleme bulgusu).
  const modelFiles = opts.changedLines === null ? opts.candidateFiles : opts.candidateFiles.filter((f) => opts.changedLines!.has(f));
  const sug = await modelSuggestedMutation({ ...opts, candidateFiles: modelFiles });
  if ("note" in sug) return { source: "none", attempts: [], slow: false, note: sug.note };
  const r = await runLineMutations({ projectRoot: opts.projectRoot, testCmd: opts.testCmd, mutations: [sug], runCmd: opts.runCmd, want: 1 });
  return { source: "model", ...r, note: "model önerisi (kesin kurallar aday üretmedi)" };
}

// ───────── Prompt 161 (Ümit'in isteği): KESİN kurallarla bozukluk ─────────
// Kanıt (MyCL'in kendi kayıtları): `mutation-probe-not-run` 100 kez ("geçerli tek-örnek davranışsal mutasyon üretilemedi"),
// `mutation-probe-caught` 58, `tdd-tests-weak` 0 — modelin önerdiği satır dosyada tam bir kez geçmeyince yoklama hiç koşmuyordu.
// Artık bozukluğu dil bağımsız satır üstü metin kuralları üretir (stack'e özel kural yok, kural 1); model yalnız yedek.

export type MutationRuleName =
  | "strict-eq-flip"
  | "eq-flip"
  | "lt-flip"
  | "gt-flip"
  | "le-flip"
  | "ge-flip"
  | "bool-flip"
  | "logic-and-or"
  | "logic-word"
  | "int-plus-one"
  | "model-suggested";

export interface LineMutation {
  /** 1 tabanlı satır numarası. */
  line: number;
  rule: MutationRuleName;
  before: string;
  after: string;
}

/**
 * Prompt 166 (koşu 148): bu uzunluktan uzun satır aday OLMAZ — üretilmiş ya da küçültülmüş içerik (paket dosyasının tek satırı);
 * testler onu yüklemez, bozulması hiçbir testi düşüremez → yanlış "test zayıf" alarmı.
 */
export const MAX_MUTABLE_LINE_CHARS = 400;
/** Prompt 166: güçlendirme isteğinde "önce → sonra" metinlerinin en çok gösterilen uzunluğu. */
export const FIX_REQUEST_SNIPPET_CHARS = 200;

/** Aday OLMAYAN satırlar: boş, çok uzun (üretilmiş), yorum, içe aktarma, günlük. */
function isExcludedLine(raw: string): boolean {
  const t = raw.trim();
  if (t === "") return true;
  if (raw.length > MAX_MUTABLE_LINE_CHARS) return true;
  if (/^(\/\/|#|\*|\/\*|--|<!--)/.test(t)) return true;
  if (/^(import\b|export\s+(\*|\{[^}]*\})\s+from\b|from\s+\S+\s+import\b|package\b|using\b|require\b|use\s)/.test(t)) return true;
  if (/\brequire\s*\(/.test(t)) return true;
  if (
    /\b(console|logger|logging|log|slog|zap|logrus)\.\w+\s*\(/i.test(t) ||
    /\b(e?print(ln|f)?|panic|format)!?\s*\(/.test(t) ||
    /\b(fmt|log)\.(Print|Fprint|Sprint|Fatal|Panic)\w*/.test(t) ||
    /\b(puts|warn)\b|System\.(out|err)\./.test(t)
  ) {
    return true;
  }
  // TypeScript tip bildirimi (çalışma anında silinir → bozukluk davranışı değiştirmez).
  if (/^(export\s+)?(declare\s+)?(type|interface)\s+\w/.test(t)) return true;
  return false;
}

/**
 * SAF (inceleme bulgusu): dosya düzeyinde kod maskesi (true = kod) — TEK tarayıcı kendi tırnak durumunu izler: tek ve çift
 * tırnaklı dizeler (satır sonunda biter), satırlar arası süren `` ` ``, `"""`, `'''` dizeleri, `/* … *\/` blok yorumlar,
 * satır sonu yorumları (`//`, sözcük başındaki `#`), basit düzenli ifade değişmezleri (`/…/`, işleç ya da ayraçtan sonra) ve
 * TypeScript `interface` / `type X = {` / `type X =` + `|` satırları kod SAYILMAZ (belge yorumundaki "True", SQL dizesindeki
 * "a > 1" ya da arayüz alanındaki `strict: true` bozulsa davranış değişmez → yanlış "kaçtı" olurdu).
 */
export function fileCodeMasks(lines: readonly string[]): boolean[][] {
  const out: boolean[][] = [];
  let mode: null | "'" | '"' | "`" | '"""' | "'''" | "block" = null;
  let typeDepth = 0;
  let typeCont = false;
  for (const line of lines) {
    const mask = new Array<boolean>(line.length).fill(true);
    let i = 0;
    while (i < line.length) {
      const ch = line[i]!;
      if (mode === null) {
        if (line.startsWith('"""', i) || line.startsWith("'''", i)) {
          mode = line.startsWith('"""', i) ? '"""' : "'''";
          mask[i] = mask[i + 1] = mask[i + 2] = false;
          i += 3;
          continue;
        }
        if (ch === "'" || ch === '"' || ch === "`") {
          mode = ch;
          mask[i] = false;
          i++;
          continue;
        }
        if (ch === "/" && line[i + 1] === "*") {
          mode = "block";
          mask[i] = mask[i + 1] = false;
          i += 2;
          continue;
        }
        if ((ch === "/" && line[i + 1] === "/") || (ch === "#" && (i === 0 || /\s/.test(line[i - 1]!)))) {
          for (let k = i; k < line.length; k++) mask[k] = false;
          break;
        }
        if (ch === "/") {
          // Düzenli ifade değişmezi: önceki anlamlı karakter işleç/ayraçsa ya da satır başıysa, aynı satırdaki kaçışsız `/`'a kadar.
          const prev = line.slice(0, i).trimEnd().slice(-1);
          if (prev === "" || "(,=:[!&|?{};+-*%<>~^".includes(prev)) {
            let j = i + 1;
            while (j < line.length && line[j] !== "/") j += line[j] === "\\" ? 2 : 1;
            if (j < line.length) {
              for (let k = i; k <= j; k++) mask[k] = false;
              i = j + 1;
              continue;
            }
          }
        }
        i++;
        continue;
      }
      mask[i] = false;
      if (mode === "block") {
        if (ch === "*" && line[i + 1] === "/") {
          mask[i + 1] = false;
          mode = null;
          i += 2;
          continue;
        }
        i++;
        continue;
      }
      if (ch === "\\") {
        if (i + 1 < line.length) mask[i + 1] = false;
        i += 2;
        continue;
      }
      if (line.startsWith(mode, i)) {
        for (let k = 0; k < mode.length; k++) mask[i + k] = false;
        i += mode.length;
        mode = null;
        continue;
      }
      i++;
    }
    // Tek ve çift tırnaklı dize satır sonunda biter (kapanmamışsa bile sonraki satıra taşmaz).
    if (mode === "'" || mode === '"') mode = null;
    const trimmed = line.trim();
    const startsBlockType = typeDepth === 0 && /^(export\s+)?(declare\s+)?(interface\s+\w|type\s+\w[^=]*=\s*\{)/.test(trimmed);
    const startsContType = typeDepth === 0 && /^(export\s+)?(declare\s+)?type\s+\w[^=]*=\s*$/.test(trimmed);
    const contLine: boolean = typeCont && /^[|&]/.test(trimmed);
    if (typeDepth > 0 || startsBlockType || startsContType || contLine) {
      out.push(mask.map(() => false));
    } else {
      out.push(mask);
    }
    if (typeDepth > 0 || startsBlockType || contLine) {
      for (const c of line) {
        if (c === "{") typeDepth++;
        else if (c === "}") typeDepth = Math.max(0, typeDepth - 1);
      }
      if (startsBlockType && !line.includes("{")) typeDepth = 0;
    }
    typeCont = startsContType || (typeCont && (contLine || typeDepth > 0));
  }
  return out;
}

const RULES: Array<{ rule: MutationRuleName; re: RegExp; to: (m: string) => string }> = [
  { rule: "strict-eq-flip", re: /===|!==/, to: (m) => (m === "===" ? "!==" : "===") },
  { rule: "eq-flip", re: /(?<![=!<>])(==|!=)(?!=)/, to: (m) => (m === "==" ? "!=" : "==") },
  { rule: "le-flip", re: / <= /, to: () => " > " },
  { rule: "ge-flip", re: / >= /, to: () => " < " },
  { rule: "lt-flip", re: / < /, to: () => " >= " },
  { rule: "gt-flip", re: / > /, to: () => " <= " },
  { rule: "logic-and-or", re: /&&|\|\|/, to: (m) => (m === "&&" ? "||" : "&&") },
  { rule: "logic-word", re: / and | or /, to: (m) => (m === " and " ? " or " : " and ") },
  { rule: "bool-flip", re: /\b(true|false|True|False)\b/, to: (m) => ({ true: "false", false: "true", True: "False", False: "True" })[m]! },
  { rule: "int-plus-one", re: /(?<![\w.$])\d+(?![\w.])/, to: (m) => String(Number(m) + 1) },
];

/**
 * SAF: satırlar için kesin bozukluklar — satır başına en çok BİR (kural sırası sabit), yalnız `allowed` satırlarda (verilmezse
 * hepsi). Eşleşme dize ve satır sonu yorumu içinde olamaz; boş, yorum, içe aktarma ve günlük satırları aday değildir.
 * Karşılaştırma işleçleri iki yanı boşluklu olmalı (`Array<T>`, `=>` gibi sözdizimi parçaları bozulmasın).
 */
export function deterministicMutations(lines: readonly string[], allowed?: ReadonlySet<number>): LineMutation[] {
  const out: LineMutation[] = [];
  const masks = fileCodeMasks(lines);
  lines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    if (allowed && !allowed.has(lineNo)) return;
    if (isExcludedLine(raw)) return;
    const mask = masks[idx]!;
    for (const r of RULES) {
      const g = new RegExp(r.re.source, "g");
      let m: RegExpExecArray | null;
      let hit: { at: number; text: string } | null = null;
      while ((m = g.exec(raw)) !== null) {
        const ok = [...m[0]].every((_, k) => mask[m!.index + k]);
        if (ok) {
          hit = { at: m.index, text: m[0] };
          break;
        }
        if (m[0].length === 0) g.lastIndex++;
      }
      if (!hit) continue;
      const after = raw.slice(0, hit.at) + r.to(hit.text) + raw.slice(hit.at + hit.text.length);
      if (after !== raw) {
        out.push({ line: lineNo, rule: r.rule, before: raw, after });
        return;
      }
    }
  });
  return out;
}

/**
 * SAF: en çok `max` bozukluk, dosyalara yayılarak; sıra kesin (dosya adı, sonra satır numarası) — koşular tekrarlanabilir.
 * Turlar hâlinde her dosyadan sıradaki bozukluk alınır.
 */
export function selectMutations(
  byFile: ReadonlyArray<{ file: string; mutations: readonly LineMutation[] }>,
  max: number,
): Array<{ file: string } & LineMutation> {
  const files = [...byFile].filter((f) => f.mutations.length > 0).sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  const out: Array<{ file: string } & LineMutation> = [];
  for (let round = 0; out.length < max; round++) {
    let any = false;
    for (const f of files) {
      const m = [...f.mutations].sort((a, b) => a.line - b.line)[round];
      if (!m) continue;
      any = true;
      out.push({ file: f.file, ...m });
      if (out.length >= max) break;
    }
    if (!any) break;
  }
  return out;
}

/** SAF: satır numarasıyla uygula — o satır hâlâ `before` ise değiştirilmiş içerik, değilse null (dosya değişmiş). */
export function applyLineMutation(content: string, m: LineMutation): string | null {
  const lines = content.split("\n");
  if (lines[m.line - 1] !== m.before) return null;
  lines[m.line - 1] = m.after;
  return lines.join("\n");
}

/**
 * SAF (sezgisel): test çıktısı derleme ya da sözdizimi hatası mı. Kurallar sözdizimini korumak için kuruldu; yine de böyle
 * biterse bozukluk "yakalandı" SAYILMAZ (testin davranışı yakaladığına kanıt değil), sıradaki adaya geçilir.
 */
export function looksLikeCompileError(output: string): boolean {
  return (
    /\b(SyntaxError|IndentationError|TabError|ParseError|error TS\d+|Unexpected token|syntax error|compilation failed|compilation failure|compilation error|could not compile|cannot compile|expected expression|unterminated|cannot find symbol|duplicate case|build failed)\b/i.test(
      output,
    ) || /\berror\[E\d+\]|\[build failed\]|^\S+\.go:\d+:\d+: /m.test(output)
  );
}

export type AttemptOutcome = "caught" | "survived" | "invalid" | "changed" | "error";

export interface MutationAttempt extends LineMutation {
  file: string;
  outcome: AttemptOutcome;
  ms: number;
}

/**
 * Bozuklukları sırayla uygula → test komutunu koş → GERİ AL (try/finally; geri alma düşerse görünür log). Derleme/sözdizimi
 * hatası "invalid"; satır artık `before` değilse "changed". Süre: ilk koşu 60 sn'den uzunsa tek denemede durur
 * (`slow`), toplam ilk koşunun 3 katını aşmaz.
 */
export async function runLineMutations(opts: {
  projectRoot: string;
  testCmd: string;
  mutations: ReadonlyArray<{ file: string } & LineMutation>;
  runCmd: (cmd: string) => Promise<{ code: number; stdout: string; stderr: string }>;
  /** Sonuç veren (yakalandı/kaçtı) deneme sayısı bu sayıya ulaşınca durur; geçersiz ve değişmiş adaylar sayılmaz. */
  want?: number;
  now?: () => number;
  slowMs?: number;
}): Promise<{ attempts: MutationAttempt[]; slow: boolean }> {
  const now = opts.now ?? Date.now;
  const slowMs = opts.slowMs ?? 60_000;
  const attempts: MutationAttempt[] = [];
  // Süre tabanı: sonuç veren (yakalandı/kaçtı) ilk denemenin süresi; henüz yoksa ilk denemeninki (inceleme bulgusu: hızlı
  // biten geçersiz ilk aday tabanı küçültüp gerçek denemeleri kesmesin).
  let firstMs: number | null = null;
  let baseFromMeaningful = false;
  let totalMs = 0;
  let slow = false;
  const want = opts.want ?? opts.mutations.length;
  for (const m of opts.mutations) {
    if (attempts.filter((a) => a.outcome === "caught" || a.outcome === "survived").length >= want) break;
    // Toplam ≈ test komutu süresinin 3 katı; çok hızlı takımda milisaniye oynaması sınırı tetiklemesin diye taban 1 sn.
    if (slow) break;
    if (firstMs !== null && totalMs + firstMs > Math.max(firstMs, 1000) * 3) break;
    const abs = join(opts.projectRoot, m.file);
    let orig: string;
    try {
      orig = await readFile(abs, "utf-8");
    } catch {
      attempts.push({ ...m, outcome: "error", ms: 0 });
      continue;
    }
    const mutated = applyLineMutation(orig, m);
    if (mutated === null) {
      attempts.push({ ...m, outcome: "changed", ms: 0 });
      continue;
    }
    const t0 = now();
    let outcome: AttemptOutcome = "error";
    try {
      await writeFile(abs, mutated, "utf-8");
      const res = await opts.runCmd(opts.testCmd);
      outcome = res.code === 0 ? "survived" : looksLikeCompileError(`${res.stdout}\n${res.stderr}`) ? "invalid" : "caught";
    } catch (e) {
      log.warn("test-validity", "bozukluk koşumu başarısız", e);
      outcome = "error";
    } finally {
      await writeFile(abs, orig, "utf-8").catch((e) =>
        log.error("test-validity", "REVERT başarısız — dosya mutasyonlu kalmış olabilir!", { file: m.file, e }),
      );
    }
    const ms = now() - t0;
    const meaningfulRun = outcome === "caught" || outcome === "survived";
    if (firstMs === null || (meaningfulRun && !baseFromMeaningful)) {
      if (firstMs === null && ms > slowMs) slow = true;
      firstMs = ms;
      baseFromMeaningful = meaningfulRun;
    }
    totalMs += ms;
    attempts.push({ ...m, outcome, ms });
  }
  return { attempts, slow };
}

/**
 * Kesin kurallarla aday bozukluklar: değişen üretim dosyaları (dosya adı sırasıyla), `changedLines` verildiyse yalnız bu işte
 * eklenen/değişen satırlar (dosya `changedLines`'ta yoksa o dosyanın satırı yok sayılır; `null` → bütün satırlar).
 */
export async function ruleMutationCandidates(
  projectRoot: string,
  candidateFiles: readonly string[],
  changedLines: ReadonlyMap<string, ReadonlySet<number>> | null,
  max = 3,
): Promise<Array<{ file: string } & LineMutation>> {
  const byFile: Array<{ file: string; mutations: LineMutation[] }> = [];
  for (const file of [...new Set(candidateFiles)].filter(isMutableSourceFile).sort()) {
    const allowed = changedLines === null ? undefined : changedLines.get(file);
    if (changedLines !== null && !allowed) continue;
    let text: string;
    try {
      text = await readFile(join(projectRoot, file), "utf-8");
    } catch {
      continue;
    }
    byFile.push({ file, mutations: deterministicMutations(text.split("\n"), allowed) });
  }
  return selectMutations(byFile, max);
}

const RULE_TR: Record<MutationRuleName, string> = {
  "strict-eq-flip": "eşitlik çevrildi",
  "eq-flip": "eşitlik çevrildi",
  "lt-flip": "karşılaştırma çevrildi",
  "gt-flip": "karşılaştırma çevrildi",
  "le-flip": "karşılaştırma çevrildi",
  "ge-flip": "karşılaştırma çevrildi",
  "bool-flip": "mantık sabiti çevrildi",
  "logic-and-or": "mantık bağlacı çevrildi",
  "logic-word": "mantık bağlacı çevrildi",
  "int-plus-one": "sayı bir artırıldı",
  "model-suggested": "model önerisi",
};

/** SAF: deneme olayının ayrıntısı — dosya:satır, kural, sonuç. */
export function mutationAttemptDetail(a: MutationAttempt): string {
  return `${a.file}:${a.line} ${a.rule} ${a.outcome}`;
}

/** SAF (prompt 161): yoklama özeti — özet olayı ayrıntısı, tek satırlık sohbet iletisi, kaçan bozukluklar. */
export function summarizeMutationProbe(run: MutationProbeRun): {
  meaningful: number;
  caught: number;
  survived: Array<{ file: string } & LineMutation>;
  summaryDetail: string;
  chatLine: string;
  outcomeText: string;
} {
  const caught = run.attempts.filter((a) => a.outcome === "caught");
  const survivedA = run.attempts.filter((a) => a.outcome === "survived");
  const meaningful = caught.length + survivedA.length;
  const other = run.attempts.length - meaningful;
  const survived = survivedA.map(({ outcome: _o, ms: _m, ...m }) => m);
  const summaryDetail =
    `tried=${meaningful} caught=${caught.length} survived=${survivedA.length} source=${run.source}` +
    (other > 0 ? ` skipped=${other}` : "") +
    (run.slow ? " slow_suite=1try" : "");
  const src = run.source === "rules" ? "kesin kurallar" : "model önerisi";
  const chatLine =
    `🧬 Test geçerliliği: ${meaningful} bozukluk denendi (${src}) — ${caught.length} yakalandı, ${survivedA.length} kaçtı` +
    (survivedA.length > 0 ? `: ${survivedA.map((a) => `${a.file}:${a.line} (${RULE_TR[a.rule]})`).join(", ")}` : "") +
    (run.slow ? " · test takımı yavaş olduğu için tek deneme" : "") +
    ".";
  const counts = new Map<string, number>();
  for (const a of run.attempts) counts.set(a.outcome, (counts.get(a.outcome) ?? 0) + 1);
  const outcomeText = [...counts.entries()].map(([k, v]) => `${k}=${v}`).join(", ");
  return { meaningful, caught: caught.length, survived, summaryDetail, chatLine, outcomeText };
}

/** SAF (prompt 166): istek metnindeki satırı sınırla (kesildiyse "…"). */
function clip(t: string): string {
  return t.length > FIX_REQUEST_SNIPPET_CHARS ? `${t.slice(0, FIX_REQUEST_SNIPPET_CHARS)}…` : t;
}

/** SAF (prompt 161): test güçlendirme turunun isteği — her kaçan bozukluk için dosya, satır, yapılan değişiklik ve talimat. */
export function mutationFixRequest(survived: ReadonlyArray<{ file: string } & LineMutation>): string {
  return [
    "MUTATION TEST RESULT: each small behavior change below was applied TEMPORARILY to production code and NO test failed.",
    "The change has already been reverted — the production code is back to its original, correct form.",
    ...survived.map((m) => `- ${m.file}:${m.line} (${m.rule}): \`${clip(m.before.trim())}\` → \`${clip(m.after.trim())}\``),
    "",
    "Write a NEW test, or strengthen an existing one, so that EACH of these changes would make a test FAIL.",
    "Do NOT change the production code for these lines. Do NOT loosen, skip, retry or delete any test.",
    // Prompt 174 B: güçlendirme turu eski testin beklentisini değiştirmesin (kapı düzeltmesinin ölçü bütünlüğü reddi bunu ölçer).
    "Do NOT change or delete an existing expectation of a test that existed before this request; add a new test or a new expectation instead.",
  ].join("\n");
}
