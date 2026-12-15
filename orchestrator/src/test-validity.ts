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
  /** Prompt 261 B: süre sınırı ya da yavaş takım yüzünden denenmeden kalan aday sayısı (hedefe ulaşmak için gerekenler). */
  untried: number;
  /** Prompt 261 C: taze adaylardan önce denenen, önceki geçişlerde kaçan bozukluk sayısı. */
  stored: number;
  /** Prompt 266: bu istekte daha önce yakalandığı ölçülen ve satırı değişmediği için taze listeden çıkarılan aday sayısı. */
  skippedCaught?: number;
  /** Prompt 266: denenmemiş aday kalmadı → daha önce yakalananlar yeniden denendi (boş geçilmedi). */
  recheckedCaught?: boolean;
}

/** SAF (prompt 266): yakalanan bozukluk aynı satır içeriğiyle mi (kimlik + satırın o andaki hâli `before`). */
function caughtKey(m: { file: string } & LineMutation): string {
  return `${mutationKey(m)}\u0000${m.before}`;
}

/**
 * SAF (prompt 266, deneme 285): taze adaylardan, bu istekte daha önce "yakalandı" ölçülen ve satırı o ölçümden sonra değişmemiş
 * (`before` aynı) olanları çıkar; `max` kadar al. Satır değiştiyse (ya da kaydı) bozukluk yeniden adaydır. Elenince denenmemiş
 * aday kalmazsa eski adaylar aynen döner (`recheck: true`) — sınama boş geçmez.
 */
export function filterCaughtCandidates<T extends { file: string } & LineMutation>(
  cands: ReadonlyArray<T>,
  caught: ReadonlyArray<{ file: string } & LineMutation>,
  max: number,
): { cands: T[]; skipped: number; recheck: boolean } {
  if (caught.length === 0 || cands.length === 0) return { cands: cands.slice(0, max), skipped: 0, recheck: false };
  const done = new Set(caught.map(caughtKey));
  const fresh = cands.filter((m) => !done.has(caughtKey(m)));
  if (fresh.length === 0) return { cands: cands.slice(0, max), skipped: 0, recheck: true };
  return { cands: fresh.slice(0, max), skipped: cands.length - fresh.length, recheck: false };
}

/**
 * SAF (prompt 266): bu istekte yakalandığı ölçülen bozukluklar — önceki liste + bu geçişte yakalananlar; bu geçişte yeniden
 * denenip artık yakalanmayan (kaçan ya da ölçülemeyen) çıkar.
 */
export function nextCaughtList(
  prev: ReadonlyArray<{ file: string } & LineMutation>,
  attempts: ReadonlyArray<MutationAttempt>,
): Array<{ file: string } & LineMutation> {
  const tried = new Set(attempts.map(caughtKey));
  const kept = prev.filter((m) => !tried.has(caughtKey(m)));
  const now = attempts.filter((a) => a.outcome === "caught");
  const seen = new Set<string>();
  const out: Array<{ file: string } & LineMutation> = [];
  for (const m of [...kept, ...now]) {
    const k = caughtKey(m);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ file: m.file, line: m.line, rule: m.rule, before: m.before, after: m.after });
  }
  return out;
}

/**
 * Test geçerliliği yoklaması: önce KESİN kurallar (bu işte değişen üretim satırlarından en çok 3 bozukluk, dosyalara yayılarak);
 * kurallar hiç aday üretmezse model önerisi (yedek, tek bozukluk); o da yoksa koşmadı (`source: "none"`, gerekçe `note`'ta).
 * Her deneme uygula → test → geri al. Prompt 261 C: `first` (önceki geçişlerde kaçan, saklanan bozukluklar) taze adaylardan
 * ÖNCE ve hedef sayı ile süre sınırına takılmadan denenir; yalnız yavaş takım kuralı geçerlidir (o zaman taze aday denenmez).
 */
export async function probeTestValidity(opts: {
  config: MyclConfig;
  projectRoot: string;
  testCmd: string;
  candidateFiles: string[];
  changedLines: ReadonlyMap<string, ReadonlySet<number>> | null;
  runCmd: (cmd: string) => Promise<{ code: number; stdout: string; stderr: string }>;
  max?: number;
  first?: ReadonlyArray<{ file: string } & LineMutation>;
  /** Prompt 266: bu istekte daha önce yakalandığı ölçülenler — satırı değişmediyse taze adaylardan çıkar. */
  caught?: ReadonlyArray<{ file: string } & LineMutation>;
  now?: () => number;
}): Promise<MutationProbeRun> {
  const max = opts.max ?? 3;
  const first = opts.first ?? [];
  const pre =
    first.length > 0
      ? await runLineMutations({ projectRoot: opts.projectRoot, testCmd: opts.testCmd, mutations: first, runCmd: opts.runCmd, now: opts.now, timeLimit: false })
      : { attempts: [], slow: false, untried: 0 };
  const seen = new Set(first.map(mutationKey));
  const merge = (source: MutationProbeRun["source"], r: { attempts: MutationAttempt[]; slow: boolean; untried: number }, note: string): MutationProbeRun => ({
    source,
    attempts: [...pre.attempts, ...r.attempts],
    slow: pre.slow || r.slow,
    untried: pre.untried + r.untried,
    stored: pre.attempts.length,
    note,
  });
  // Geçersiz (derleme hatası) ya da değişmiş aday çıkarsa sıradakine geçilebilsin diye fazladan aday seçilir. Prompt 266: daha
  // önce yakalananların yerine sıradakiler gelsin diye onların sayısı kadar daha istenir; elenme `filterCaughtCandidates`'ta.
  const caught = opts.caught ?? [];
  const all = (await ruleMutationCandidates(opts.projectRoot, opts.candidateFiles, opts.changedLines, max * 3 + caught.length)).filter(
    (m) => !seen.has(mutationKey(m)),
  );
  const pick = filterCaughtCandidates(all, caught, max * 3);
  const cands = pick.cands;
  if (cands.length > 0) {
    const tag = (r: MutationProbeRun): MutationProbeRun => ({ ...r, skippedCaught: pick.skipped, recheckedCaught: pick.recheck });
    // Yavaş takımda bütün yoklama tek deneme: saklananlardan biri koştuysa taze adaylar denenmez, sayısı görünür kalır.
    if (pre.slow) return tag(merge("rules", { attempts: [], slow: true, untried: Math.min(cands.length, max) }, "kesin kurallar"));
    const r = await runLineMutations({ projectRoot: opts.projectRoot, testCmd: opts.testCmd, mutations: cands, runCmd: opts.runCmd, now: opts.now, want: max });
    return tag(merge("rules", r, "kesin kurallar"));
  }
  if (pre.slow) return merge("none", { attempts: [], slow: true, untried: 0 }, "test takımı yavaş: yalnız saklanan kaçan denendi");
  // Yedek de bu işte değişen dosyalarla sınırlı (git farkı biliniyorsa; inceleme bulgusu).
  const modelFiles = opts.changedLines === null ? opts.candidateFiles : opts.candidateFiles.filter((f) => opts.changedLines!.has(f));
  const sug = await modelSuggestedMutation({ ...opts, candidateFiles: modelFiles });
  if ("note" in sug) return merge("none", { attempts: [], slow: false, untried: 0 }, sug.note);
  if (seen.has(mutationKey(sug))) return merge("none", { attempts: [], slow: false, untried: 0 }, "model önerisi saklanan kaçanla aynı");
  const r = await runLineMutations({ projectRoot: opts.projectRoot, testCmd: opts.testCmd, mutations: [sug], runCmd: opts.runCmd, now: opts.now, want: 1 });
  return merge("model", r, "model önerisi (kesin kurallar aday üretmedi)");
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
 * (`slow`); toplam, ilk koşunun `want + 2` katını aşmaz (prompt 261 A). Hedefe varmadan kesilirse denenmeyen aday sayısı
 * `untried`'da döner (prompt 261 B).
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
  /** Prompt 261 C: `false` → toplam süre sınırı yok (saklanan kaçanlar); yavaş takım kuralı yine geçerli. */
  timeLimit?: boolean;
}): Promise<{ attempts: MutationAttempt[]; slow: boolean; untried: number }> {
  const now = opts.now ?? Date.now;
  const slowMs = opts.slowMs ?? 60_000;
  const attempts: MutationAttempt[] = [];
  // Süre tabanı: sonuç veren (yakalandı/kaçtı) ilk denemenin süresi; henüz yoksa ilk denemeninki (inceleme bulgusu: hızlı
  // biten geçersiz ilk aday tabanı küçültüp gerçek denemeleri kesmesin).
  let firstMs: number | null = null;
  let baseFromMeaningful = false;
  let totalMs = 0;
  let slow = false;
  let untried = 0;
  const want = opts.want ?? opts.mutations.length;
  // Prompt 261 A (deneme 284): çarpan hedefe bağlı. Sabit 3 katta iki denemeden sonra toplam ≈ 2 × taban kalıyordu; ikinci deneme
  // biraz yavaşsa üçüncü kesiliyordu. `want + 2` katında hedef sayıda deneme, sonrakiler yüzde 50 yavaş olsa da sığar; geçersiz
  // adaylar yine sınırsız büyütmez. Çok hızlı takımda milisaniye oynaması sınırı tetiklemesin diye taban 1 sn.
  const budgetFactor = want + 2;
  for (const [i, m] of opts.mutations.entries()) {
    const meaningful = attempts.filter((a) => a.outcome === "caught" || a.outcome === "survived").length;
    if (meaningful >= want) break;
    const overBudget = opts.timeLimit !== false && firstMs !== null && totalMs + firstMs > Math.max(firstMs, 1000) * budgetFactor;
    if (slow || overBudget) {
      untried = Math.min(opts.mutations.length - i, want - meaningful);
      break;
    }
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
  return { attempts, slow, untried };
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
    (run.slow ? " slow_suite=1try" : "") +
    (run.stored > 0 ? ` stored=${run.stored}` : "") +
    (run.untried > 0 ? ` untried=${run.untried}` : "") +
    (run.skippedCaught ? ` skipped_caught=${run.skippedCaught}` : "") +
    (run.recheckedCaught ? " rechecked_caught=1" : "");
  // Prompt 261: önceki geçişlerde kaçanlar da denendiyse kaynakta görünür (yalnız onlar denendiyse kaynak yalnız onlardır).
  const src = [
    run.source === "rules" ? "kesin kurallar" : run.source === "model" ? "model önerisi" : "",
    run.stored > 0 ? `önceki geçişte kaçan ${run.stored} bozukluk önce` : "",
  ]
    .filter(Boolean)
    .join("; ");
  const chatLine =
    `🧬 Test geçerliliği: ${meaningful} bozukluk denendi (${src || "model önerisi"}) — ${caught.length} yakalandı, ${survivedA.length} kaçtı` +
    (survivedA.length > 0 ? `: ${survivedA.map((a) => `${a.file}:${a.line} (${RULE_TR[a.rule]})`).join(", ")}` : "") +
    (run.slow ? " · test takımı yavaş olduğu için tek deneme" : "") +
    (run.untried > 0 ? ` · süre sınırı yüzünden ${run.untried} aday denenmedi` : "") +
    (run.skippedCaught ? ` · bu istekte daha önce yakalanan ${run.skippedCaught} bozukluk yeniden denenmedi (satırı değişmedi)` : "") +
    (run.recheckedCaught ? " · denenmemiş aday kalmadı, daha önce yakalananlar yeniden denendi" : "") +
    ".";
  const counts = new Map<string, number>();
  for (const a of run.attempts) counts.set(a.outcome, (counts.get(a.outcome) ?? 0) + 1);
  const outcomeText = [...counts.entries()].map(([k, v]) => `${k}=${v}`).join(", ");
  return { meaningful, caught: caught.length, survived, summaryDetail, chatLine, outcomeText };
}

// ───────── Prompt 261 C ve D: ertelenen kaçanlar saklanır, son geçişte önce onlar denenir ─────────
// Deneme 284: ana geçişte kaçan `server/db.js:45` son geçişte hiç denenmedi; "hepsini yakaladı" yalnız o geçişin denemelerine
// bakıyordu. Artık kaçanlar adlarıyla durumda birikir; yeniden ölçülemeyen ("changed", derleme ya da koşu hatası, kesilme)
// "yakalandı" sayılmaz.

type StoredMutation = { file: string } & LineMutation;

/** SAF: bir bozukluğun kimliği (aynı bozukluk iki kez saklanmaz, iki kez denenmez). */
export function mutationKey(m: StoredMutation): string {
  return `${m.file}\u0000${m.line}\u0000${m.rule}\u0000${m.after}`;
}

/** SAF: kimliğe göre tekrarsız liste (ilk geçen kalır); yalnız bozukluk alanları taşınır. */
export function uniqueMutations(list: ReadonlyArray<StoredMutation>): StoredMutation[] {
  const seen = new Set<string>();
  const out: StoredMutation[] = [];
  for (const m of list) {
    const k = mutationKey(m);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ file: m.file, line: m.line, rule: m.rule, before: m.before, after: m.after });
  }
  return out;
}

/** SAF: durum dosyasındaki saklanan kaçanlar; alan yoksa ya da biçimi bozuksa o giriş yok sayılır (eski durum → boş liste). */
export function parseStoredSurvivors(raw: unknown): StoredMutation[] {
  if (!Array.isArray(raw)) return [];
  const ok = (x: unknown): x is StoredMutation => {
    if (typeof x !== "object" || x === null) return false;
    const o = x as Record<string, unknown>;
    return (
      typeof o.file === "string" &&
      typeof o.line === "number" &&
      Number.isInteger(o.line) &&
      o.line > 0 &&
      typeof o.rule === "string" &&
      Object.hasOwn(RULE_TR, o.rule) &&
      typeof o.before === "string" &&
      typeof o.after === "string"
    );
  };
  return uniqueMutations(raw.filter(ok));
}

export type UnmeasuredReason = "changed" | "invalid" | "error" | "untried";
const UNMEASURED_TR: Record<UnmeasuredReason, string> = {
  changed: "satır değişti",
  invalid: "derleme hatası",
  error: "koşu hatası",
  untried: "süre sınırı yüzünden denenmedi",
};
const UNMEASURED_ASCII: Record<UnmeasuredReason, string> = {
  changed: "satir degisti",
  invalid: "derleme hatasi",
  error: "kosu hatasi",
  untried: "sure siniri",
};

/**
 * SAF: bu geçişin denemeleri ile saklanan kaçanları birleştir. `survived`: güçlendirmeye girecekler (bu geçişin kaçanları ve
 * yeniden denemede yine kaçan saklananlar); `unmeasured`: yeniden ölçülemeyen saklananlar ve nedeni; `keep`: saklanacak liste.
 * Saklananlar bu geçişte denenmediyse (`storedTried: false`) olduğu gibi kalır ve bu geçişin kaçanları onlara eklenir.
 */
export function reconcileStoredSurvivors(p: {
  attempts: ReadonlyArray<MutationAttempt>;
  stored: ReadonlyArray<StoredMutation>;
  storedTried: boolean;
}): { survived: StoredMutation[]; unmeasured: Array<{ m: StoredMutation; reason: UnmeasuredReason }>; keep: StoredMutation[] } {
  const survived = uniqueMutations(p.attempts.filter((a) => a.outcome === "survived"));
  if (!p.storedTried) return { survived, unmeasured: [], keep: uniqueMutations([...p.stored, ...survived]) };
  const unmeasured: Array<{ m: StoredMutation; reason: UnmeasuredReason }> = [];
  for (const m of uniqueMutations(p.stored)) {
    const a = p.attempts.find((x) => mutationKey(x) === mutationKey(m));
    if (!a) unmeasured.push({ m, reason: "untried" });
    else if (a.outcome !== "caught" && a.outcome !== "survived") unmeasured.push({ m, reason: a.outcome });
  }
  return { survived, unmeasured, keep: uniqueMutations([...survived, ...unmeasured.map((u) => u.m)]) };
}

/**
 * SAF (prompt 261 D): geçişin sonu — açık kalanlar (hâlâ kaçan ve yeniden ölçülemeyen) ve "hepsini yakaladı" denebilir mi.
 * Yalnız güçlendirme açılan geçişte ve hiçbir bozukluk açık kalmadıysa evet.
 */
export function probeStrengthenVerdict(p: {
  strengthen: boolean;
  still: ReadonlyArray<StoredMutation>;
  unmeasured: ReadonlyArray<{ m: StoredMutation }>;
}): { open: StoredMutation[]; allCaught: boolean } {
  const open = uniqueMutations([...p.still, ...p.unmeasured.map((u) => u.m)]);
  return { open, allCaught: p.strengthen && open.length === 0 };
}

/** SAF: yeniden ölçülemeyen saklanan kaçanların kayıt ayrıntısı ve sohbet satırı (adlarıyla). */
export function unmeasuredLines(unmeasured: ReadonlyArray<{ m: StoredMutation; reason: UnmeasuredReason }>): {
  details: string[];
  chatLine: string;
} {
  return {
    details: unmeasured.map((u) => `${u.m.file}:${u.m.line} ${u.m.rule} yeniden olculemedi (${UNMEASURED_ASCII[u.reason]})`),
    chatLine:
      "⚠️ Test geçerliliği: önceki geçişte kaçan " +
      unmeasured.map((u) => `${u.m.file}:${u.m.line} yeniden ölçülemedi (${UNMEASURED_TR[u.reason]})`).join(", ") +
      " — yakalandı sayılmadı.",
  };
}

/**
 * SAF (prompt 261 D): kaçan kalmadı ama saklananlardan biri yeniden ölçülemedi → "hepsini yakaladı" yerine sayı ve kalanlar.
 * `turnRan`: bu geçişte güçlendirme turu açıldı ve denenenlerin hepsi yakalandı.
 */
export function probeUnverifiedLine(unmeasured: ReadonlyArray<{ m: StoredMutation }>, turnRan: boolean): string {
  const where = unmeasured.map((u) => `${u.m.file}:${u.m.line}`).join(", ");
  return (
    `ℹ️ Test geçerliliği: ${unmeasured.length} bozukluk yeniden ölçülemedi (${where}) — testlerin bozulan davranışların hepsini ` +
    "yakaladığı doğrulanmadı" +
    (turnRan ? "; güçlendirme turundan sonra yeniden denenenlerin hepsi yakalandı" : "") +
    "."
  );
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
