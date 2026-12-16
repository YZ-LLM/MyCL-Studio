// Prompt 233 C: Faz 8'de üretim dosyalarını Ayarlar'da seçilen yerel Ollama modeli yazar. Uzak ajan önce planın test dosyalarını
// yazar; sonra MyCL planın her üretim dosyası için yerel modeli bir kez çağırır (girdi: proje kuralları dosyası, dosyanın iş
// tanımı, `modify` ise dosyanın bugünkü içeriği), cevaptaki tam dosyayı yazar, bugünkü test koşusunu yapar; düşerse ilgili
// dosyalar en çok iki kez yeniden yazılır. Yazılamayan dosya ve hâlâ düşen test görünür iletiyle uzak yazara kalır (çağıran
// uzak ajanı ikinci kez koşar). Hiçbir yer model adına göre dallanmaz: bütün sayılar ayardan, düşünme desteği modelin
// Ollama'ya bildirdiği yetenekten gelir. Stack'e özel hiçbir şey yok: test komutu çağıranın (stack profili) işidir.

import { promises as fs } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import type { Phase8WriterConfig } from "./config.js";
import {
  estimateTokens,
  ollamaAnswerTruncated,
  ollamaChat,
  ollamaModelThinks,
  type OllamaChatRequest,
  type OllamaChatResult,
} from "./ollama.js";
import { isDependencyManifest, jobDefinitionText, needsJobFields, type StructurePlan, type StructurePlanFile } from "./structure-plan.js";
import { RULE_SUPPRESSION_BAN } from "./agent-language.js";
import { looksLikeTestFile } from "./phase-8.js";
import { PROJECT_RULES_REL } from "./project-rules.js";

export const LOCAL_WRITE_EVENT = "phase-8-local-write";
export const LOCAL_FALLBACK_EVENT = "phase-8-local-fallback";

/** Yerel modelin sistem iletisi: tek dosyanın tam içeriği, tek kod bloğunda. */
export const LOCAL_WRITER_SYSTEM =
  "You write exactly ONE complete source file of a software project. You cannot open the project or run commands: everything " +
  "you need is in the message — the project rules, the file's job definition (purpose, the signatures to write, the signatures " +
  "of the other project files it uses, the rules it follows, the tests it must pass) and, when the file already exists, its " +
  "current content. Answer with the COMPLETE content of the file in ONE fenced code block and nothing else: no explanation, no " +
  "second block, no placeholder, no TODO, no omitted part. Keep every existing behaviour of a file that already exists unless " +
  "the job definition changes it. No rule-suppression markers: " +
  // Prompt 238: susturma yasağı tek kaynaktan (Faz 8 şablonu ve düşman testi ajanıyla aynı metin).
  RULE_SUPPRESSION_BAN;

/**
 * SAF: planın yerel modelin yazacağı üretim dosyaları, planın sırasıyla: test dosyası olmayanlar. Prompt 236: bağımlılık
 * bildirim dosyaları (`DEPENDENCY_MANIFEST_FILES`) iskeledir, testlerle birlikte uzak ajan yazar.
 */
export function productionFiles(plan: StructurePlan): StructurePlanFile[] {
  return plan.files.filter((f) => f.action !== "delete" && needsJobFields(f.path)); // prompt 279: silinecek dosya yazılmaz
}

/** SAF: metni çevreleyecek, içinde geçmeyen uzunlukta çit. */
function fence(body: string): string {
  let n = 3;
  while (body.includes("`".repeat(n))) n++;
  return "`".repeat(n);
}
const fenced = (body: string) => `${fence(body)}\n${body.replace(/\n$/, "")}\n${fence(body)}`;

/** SAF: yerel modele giden kullanıcı iletisi. `previous` + `failure` yeniden yazımdır (önceki kod ve düşen testin çıktısı). */
export function localWriterUserMessage(p: {
  path: string;
  rules: string;
  job: string;
  current?: string | null;
  previous?: string;
  failure?: string;
}): string {
  let s = `# Proje kuralları (${PROJECT_RULES_REL})\n\n${p.rules.trim()}\n\n${p.job.trim()}\n`;
  if (p.previous !== undefined) {
    s += `\n## Önceki yazdığın kod (${p.path})\n${fenced(p.previous)}\n`;
    s += `\n## Testler düştü — düşen testin çıktısı\n${fenced(p.failure ?? "")}\n`;
    s += `\nFix the file so these tests pass. Do not change the tests.\n`;
  } else if (p.current != null) {
    s += `\n## Dosyanın bugünkü içeriği (${p.path})\n${fenced(p.current)}\n`;
  }
  return `${s}\nWrite the complete file \`${p.path}\` now, in one fenced code block.\n`;
}

export type ExtractedCode = { ok: true; code: string } | { ok: false; why: string };

/**
 * SAF: cevaptan dosya içeriği. Düşünme etiketi (`<think>…</think>`) atılır; tam olarak BİR kapanmış kod bloğu aranır (açılış
 * çiti ``` ya da ~~~, en az üç; kapanış aynı karakterle en az aynı uzunlukta, satırda başka bir şey yok). Kapanmamış blok kesik
 * cevaptır; blok yoksa, birden çoksa ya da boşsa "kod yok" sayılır (yarım ya da seçimi belirsiz dosya yazılmaz).
 */
export function extractFileCode(content: string): ExtractedCode {
  const text = content.replace(/<think>[\s\S]*?<\/think>/g, "").replace(/<think>[\s\S]*$/, "");
  const blocks: string[] = [];
  let open: { ch: string; len: number; lines: string[] } | null = null;
  for (const line of text.split("\n")) {
    if (open === null) {
      const m = /^ {0,3}(`{3,}|~{3,})[^`]*$/.exec(line);
      if (m) open = { ch: m[1]![0]!, len: m[1]!.length, lines: [] };
      continue;
    }
    const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
    if (close && close[1]![0] === open.ch && close[1]!.length >= open.len) {
      blocks.push(open.lines.join("\n"));
      open = null;
    } else open.lines.push(line);
  }
  if (blocks.length === 0) return { ok: false, why: open ? "kod bloğu kapanmamış (cevap kesik)" : "cevapta kod bloğu yok" };
  if (blocks.length > 1) return { ok: false, why: `cevapta ${blocks.length} kod bloğu var (tek dosya bekleniyordu)` };
  if (blocks[0]!.trim() === "") return { ok: false, why: "kod bloğu boş" };
  return { ok: true, code: `${blocks[0]!.replace(/\n+$/, "")}\n` };
}

export interface LocalAttempt {
  n: 1 | 2 | 3;
  temperature: number;
  seed: number;
  think?: boolean;
}

/**
 * SAF: kod üretme güvencesinin sırası (Ümit'in sözleri): 1. ayardaki sıcaklık; 2. sıcaklık 0.3 ve farklı seed; 3. düşünme
 * kapalı. Üçüncü deneme yalnız model düşünmeyi desteklediğini bildirdiyse vardır (`thinks === true`); desteklemeyen ya da
 * bilgisi okunamayan modelde atlanır (çağıran görünür yazar).
 */
export function localAttempts(w: Pick<Phase8WriterConfig, "temperature">, thinks: boolean | null): LocalAttempt[] {
  const out: LocalAttempt[] = [
    { n: 1, temperature: w.temperature, seed: 1 },
    { n: 2, temperature: 0.3, seed: 2 },
  ];
  if (thinks === true) out.push({ n: 3, temperature: 0.3, seed: 3, think: false });
  return out;
}

/** SAF: üçüncü denemenin atlanma nedeni (yoksa null). */
export function thirdAttemptSkipReason(thinks: boolean | null): string | null {
  if (thinks === true) return null;
  return thinks === false ? "model Ollama'ya düşünme yeteneği bildirmiyor" : "modelin yetenek bilgisi okunamadı";
}

/**
 * SAF: tek çağrının süre sınırı — 60 sn yükleme payı + cevap sınırının saniyede 20 token hızla üretimi. 20 token/sn, ölçülen
 * en düşük hızın (ısınmış makinede 23 token/sn) altında kalır; sayı yalnız ayardaki cevap sınırından gelir.
 */
export function localCallTimeoutMs(w: Pick<Phase8WriterConfig, "num_predict">): number {
  return 60_000 + Math.ceil(w.num_predict / 20) * 1000;
}

/** Akış bu kadar süre hiç parça getirmezse çağrı kesilir (girdinin işlenmesi dahil). */
export const LOCAL_IDLE_TIMEOUT_MS = 300_000;

/** Yeniden yazıma giden test çıktısının en çok uzunluğu (sondan; girdi sınırı yine ölçülür). */
export const FAILURE_TAIL_CHARS = 8_000;

/** SAF: test çıktısının sonu. */
export function failureTail(output: string, max = FAILURE_TAIL_CHARS): string {
  const t = output.replace(/\s+$/, "");
  return t.length <= max ? t : `…\n${t.slice(-max)}`;
}

/**
 * SAF: düşen testin çıktısında adı geçen dosyalar (yol, dosya adı ya da uzantısız ad — en az üç karakter). Hiçbiri geçmiyorsa
 * hepsi ilgili sayılır (kuşkuda hepsi).
 */
export function relatedFiles(output: string, paths: readonly string[]): string[] {
  const hit = paths.filter((p) => {
    const base = basename(p);
    const stem = base.slice(0, base.length - extname(base).length);
    return output.includes(p) || output.includes(base) || (stem.length >= 3 && output.includes(stem));
  });
  return hit.length > 0 ? hit : [...paths];
}

/** SAF: tek satırlık kayıt değeri. */
const one = (s: string, max = 200) => s.replace(/\s+/g, " ").trim().slice(0, max);
const secs = (ms: number) => Math.max(1, Math.round(ms / 1000));

export interface LocalTestRun {
  /** Test komutu koşabildi mi (profilde komut yoksa ya da araç eksikse false). */
  ran: boolean;
  green: boolean;
  output: string;
}

export interface LocalWriterDeps {
  root: string;
  plan: StructurePlan;
  rules: string;
  writer: Phase8WriterConfig;
  /** Bugünkü test koşusu (çağıran stack profilinden koşar). */
  runTests: () => Promise<LocalTestRun>;
  /** Sohbete görünür satır. */
  say: (line: string) => void;
  /** Denetim kaydı. */
  record: (event: string, detail: string) => Promise<void>;
  /** Maliyet kovasına ve ize yazım (çağıran var olan kayıtlara yönlendirir). */
  onCall?: (c: { system: string; user: string; result: OllamaChatResult }) => void;
  chat?: (req: OllamaChatRequest) => Promise<OllamaChatResult>;
  thinks?: () => Promise<boolean | null>;
  /** Prompt 234: ısı düzeyi (macOS'ta şifresiz okunur); verilirse her çağrının başında ve sonunda okunup kayda `heat=önce>sonra` yazılır. */
  heatLevel?: () => Promise<number | null>;
  aborted?: () => boolean;
}

export interface LocalWriterResult {
  /** Yerel modelin yazdığı dosyalar (diskte). */
  written: string[];
  /** Uzak yazara kalan dosyalar ve nedeni. */
  remote: Array<{ path: string; reason: string }>;
  /** İki yeniden yazımdan sonra hâlâ düşen testin çıktısının sonu; testler geçtiyse ya da koşmadıysa null. */
  red: string | null;
  aborted: boolean;
}

type CallOutcome = { kind: "code"; code: string; attempt: number } | { kind: "fallback"; reason: string } | { kind: "aborted" };

/**
 * I/O: Faz 8'in yerel yazımı. Her üretim dosyası için yerel model; bütün dosyalar yazılınca test koşusu; düşerse ilgili
 * dosyaların en çok iki yeniden yazımı. Girdi sınırı her çağrıdan önce ölçülür (yeniden denemeler ve yeniden yazımlar dahil).
 */
export async function runLocalWriter(d: LocalWriterDeps): Promise<LocalWriterResult> {
  const w = d.writer;
  const chat = d.chat ?? ((req: OllamaChatRequest) => ollamaChat(req));
  const thinks = await (d.thinks ?? (() => ollamaModelThinks(w.ollama_url, w.ollama_model)))();
  const attempts = localAttempts(w, thinks);
  const skip3 = thirdAttemptSkipReason(thinks);
  const files = productionFiles(d.plan);
  const result: LocalWriterResult = { written: [], remote: [], red: null, aborted: false };
  const timeoutMs = localCallTimeoutMs(w);
  d.say(
    `🖥️ Faz 8: ${files.length} üretim dosyasını yerel model **${w.ollama_model}** yazıyor (çağrı başına en çok ${Math.round(timeoutMs / 60_000)} dakika; ` +
      `girdi sınırı ${w.input_limit} token, bağlam ${w.num_ctx}, cevap sınırı ${w.num_predict}).` +
      (skip3 ? ` Kod çıkmazsa ikinci denemeden sonra uzak yazara geçilir; düşünme kapalı üçüncü deneme yok: ${skip3}.` : ""),
  );
  const readText = async (rel: string) => fs.readFile(join(d.root, rel), "utf-8").catch(() => null);

  /** Bir dosya için çağrı dizisi: kod çıkana kadar deneme sırası; sınır aşımı ya da çağrı hatası dosyayı uzak yazara bırakır. */
  const callUntilCode = async (path: string, user: string, label: string): Promise<CallOutcome> => {
    const tries: string[] = [];
    for (const a of attempts) {
      if (d.aborted?.()) return { kind: "aborted" };
      const est = estimateTokens(LOCAL_WRITER_SYSTEM + user);
      if (est > w.input_limit) {
        const reason = `girdi sınırı aşıldı: ~${est} token > ${w.input_limit} (${label}, ${a.n}. deneme)`;
        await d.record(LOCAL_FALLBACK_EVENT, `path=${path} reason="${one(reason)}" tries=${tries.join(";") || "-"}`);
        return { kind: "fallback", reason };
      }
      const heatBefore = d.heatLevel ? await d.heatLevel().catch(() => null) : undefined;
      const r = await chat({
        baseUrl: w.ollama_url,
        model: w.ollama_model,
        system: LOCAL_WRITER_SYSTEM,
        user,
        num_ctx: w.num_ctx,
        num_predict: w.num_predict,
        temperature: a.temperature,
        seed: a.seed,
        ...(a.think === undefined ? {} : { think: a.think }),
        timeoutMs,
        idleTimeoutMs: LOCAL_IDLE_TIMEOUT_MS,
      });
      const heatAfter = d.heatLevel ? await d.heatLevel().catch(() => null) : undefined;
      d.onCall?.({ system: LOCAL_WRITER_SYSTEM, user, result: r });
      const heat = heatBefore === undefined ? "" : ` heat=${heatBefore ?? "?"}>${heatAfter ?? "?"}`;
      const counts = `ms=${r.ms} est_in=${est} in=${r.prompt_eval_count ?? "?"} out=${r.eval_count ?? "?"} done=${r.done_reason || "?"}${heat}`;
      if (!r.ok) {
        const reason = `Ollama çağrısı hata verdi: ${one(r.error, 160)} (${label}, ${a.n}. deneme)`;
        tries.push(`${a.n}:hata ${counts}`);
        await d.record(LOCAL_FALLBACK_EVENT, `path=${path} reason="${one(reason)}" tries=${tries.join(";")}`);
        return { kind: "fallback", reason };
      }
      const ex: ExtractedCode = ollamaAnswerTruncated(r, w)
        ? { ok: false, why: "cevap kesik (bağlam penceresi ya da cevap sınırı doldu)" }
        : extractFileCode(r.content);
      if (ex.ok) {
        tries.push(`${a.n}:kod ${counts}`);
        await d.record(LOCAL_WRITE_EVENT, `path=${path} kind=${label} attempt=${a.n} ${counts} tries=${tries.join(";")}`);
        d.say(`🖥️ ${path}: yerel model yazdı (${label}, ${a.n}. deneme, ${secs(r.ms)} sn).`);
        return { kind: "code", code: ex.code, attempt: a.n };
      }
      tries.push(`${a.n}:kod-yok(${one(ex.why, 60)}) ${counts}`);
      const next = attempts.find((x) => x.n === a.n + 1);
      d.say(
        `⚠️ ${path}: ${a.n}. denemede kod çıkmadı (${ex.why}).` +
          (next ? ` ${next.n}. deneme: ${next.think === false ? "düşünme kapalı" : "sıcaklık 0.3, farklı seed"}.` : ""),
      );
    }
    const reason = `${attempts.length} denemede kod çıkmadı (${label})${skip3 ? `; düşünme kapalı deneme yok: ${skip3}` : ""}`;
    await d.record(LOCAL_FALLBACK_EVENT, `path=${path} reason="${one(reason)}" tries=${tries.join(";")}`);
    return { kind: "fallback", reason };
  };

  const write = async (path: string, code: string) => {
    await fs.mkdir(dirname(join(d.root, path)), { recursive: true });
    await fs.writeFile(join(d.root, path), code, "utf-8");
  };
  const toRemote = (path: string, reason: string) => {
    result.remote.push({ path, reason });
    d.say(`⚠️ ${path}: ${reason} — bu dosyayı uzak yazar yazacak.`);
  };

  // 1) Her üretim dosyası bir kez (iş tanımına planın test dosyalarının uzak ajanın yazdığı metni girer).
  const testTextCache = new Map<string, string>();
  for (const t of d.plan.files.filter((x) => x.action !== "delete" && looksLikeTestFile(x.path))) {
    const body = await readText(t.path);
    if (body !== null) testTextCache.set(t.path, body);
  }
  for (const f of files) {
    const job = jobDefinitionText(d.plan, f, (p) => testTextCache.get(p) ?? null);
    const current = f.action === "modify" ? await readText(f.path) : null;
    const out = await callUntilCode(f.path, localWriterUserMessage({ path: f.path, rules: d.rules, job, current }), "yazım");
    if (out.kind === "aborted") return { ...result, aborted: true };
    if (out.kind === "fallback") toRemote(f.path, out.reason);
    else {
      await write(f.path, out.code);
      result.written.push(f.path);
    }
  }
  if (result.written.length === 0) return result;

  // 2) Bugünkü test koşusu; düşerse ilgili dosyalar en çok iki kez yeniden yazılır.
  let run = await d.runTests();
  if (!run.ran) {
    d.say("⚠️ Yerel yazımdan sonra test koşusu yapılamadı (profilde test komutu yok ya da koşamadı) — yeniden yazım yok; kararı MyCL'in son tam koşusu verir.");
    await d.record(LOCAL_FALLBACK_EVENT, `path=* reason="test koşusu yapılamadı; yerel yeniden yazım yok"`);
    return result;
  }
  for (let round = 1; round <= 2 && !run.green; round++) {
    const local = result.written.filter((p) => !result.remote.some((r) => r.path === p));
    if (local.length === 0) break;
    const targets = relatedFiles(run.output, local);
    d.say(`🖥️ Testler düştü — yerel model ${targets.length} dosyayı yeniden yazıyor (${round}/2).`);
    const failure = failureTail(run.output);
    for (const path of targets) {
      const f = files.find((x) => x.path === path)!;
      const job = jobDefinitionText(d.plan, f, (p) => testTextCache.get(p) ?? null);
      const previous = (await readText(path)) ?? "";
      const out = await callUntilCode(
        path,
        localWriterUserMessage({ path, rules: d.rules, job, previous, failure }),
        `yeniden yazım ${round}`,
      );
      if (out.kind === "aborted") return { ...result, aborted: true };
      if (out.kind === "fallback") toRemote(path, out.reason);
      else await write(path, out.code);
    }
    run = await d.runTests();
  }
  if (!run.green) {
    result.red = failureTail(run.output);
    d.say("⚠️ Yerel modelin kodu iki yeniden yazımdan sonra da testleri geçemedi — iş bugünkü uzak yazara geçiyor.");
    await d.record(LOCAL_FALLBACK_EVENT, `path=* reason="iki yeniden yazımdan sonra testler düşüyor" files=${result.written.join(",")}`);
  } else d.say("🖥️ Yerel modelin yazdığı kodla testler geçti.");
  return result;
}

/** SAF: uzak ajanın yalnız testleri yazdığı geçişte ilk iletiye eklenen bölüm (yerel yazarın yazacağı dosyalar). */
export function localWriterAgentSection(plan: StructurePlan): string {
  const prod = productionFiles(plan);
  const tests = plan.files.filter((f) => f.action !== "delete" && looksLikeTestFile(f.path));
  const scaffold = plan.files.filter((f) => isDependencyManifest(f.path));
  return (
    "\n\n## Local writer (this request)\n" +
    "MyCL's local code writer writes these production files AFTER you finish — do NOT create or change them:\n" +
    prod.map((f) => `- ${f.path}`).join("\n") +
    "\nYou write ONLY the test files (and the behaviour files of step -1):\n" +
    (tests.map((f) => `- ${f.path} [${f.acs.join(", ")}]`).join("\n") || "- none in the plan: write the tests the spec needs") +
    "\nand the project scaffold the tests need to run: dependency manifests, configuration files and folders" +
    (scaffold.length > 0 ? ` (in the plan: ${scaffold.map((f) => f.path).join(", ")})` : "") +
    ".\n"
  );
}

/** SAF: yerel yazımdan sonra işin uzak yazara geçtiği ikinci geçişin bölümü. */
export function remoteTakeoverSection(r: Pick<LocalWriterResult, "written" | "remote" | "red">): string {
  let s = "\n\n## Takeover from MyCL's local code writer\n";
  s += "The test files of this request are already written. Do NOT weaken, delete or skip tests.\n";
  if (r.remote.length > 0) {
    s += "Write these production files of the structure plan (the local writer could not write them):\n";
    s += r.remote.map((x) => `- ${x.path} — ${x.reason}`).join("\n") + "\n";
  }
  const kept = r.written.filter((p) => !r.remote.some((x) => x.path === p));
  if (kept.length > 0) s += `The local writer wrote: ${kept.join(", ")}. You may rewrite them.\n`;
  if (r.red !== null) s += `The test suite still fails after the local writer's rewrites. Fix the production code. Failing output (tail):\n${fenced(r.red)}\n`;
  return s + "Then run the full test suite and report as usual.\n";
}

/** SAF: şablonun koşullu talimatı (yalnız yerel yazım etkinken dolu; değilse şablon bugünkü metindir). */
export const LOCAL_WRITER_RULE =
  "\n- **Local writer active in this request:** write ONLY test files (and behaviour files) and the project scaffold the tests need (dependency manifests, configuration, folders). The production files listed in " +
  "the first message's \"Local writer\" section are written by MyCL's local code writer after you; do not create or change " +
  "them. Run the tests once to see them RED, report the result, and stop.";
