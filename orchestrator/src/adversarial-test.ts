// adversarial-test — BAĞIMSIZ düşman-test yazarı (YZLLM 2026-06-12: "güveni kökten sağlamlaştır"). Faz 8'de testi
// YAZAN ile kodu yazan AYNI ajan → taraflı testler (yazdığını test eder, kırmaya çalışmaz). Bu modül AYRI bir ajan
// çağırır: amacı kodu spec'in AC'lerine karşı KIRMAK — edge/sınır/hata-yolu/eşzamanlılık testleri yazıp koşar,
// gerçek bir AC ihlali bulursa bildirir. Bulgular GÖRÜNÜR + audit'lenir (sahte-yeşili bağımsız gözle yakalar).
// Yazdığı testler projede KALIR (kalıcı düşman-kapsam). Sandbox'lı (cli-run --settings); proje-dışına çıkamaz.

import { existsSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { resolveWorkBase, workChangedFiles } from "./fix/scope.js";
import { isTestPath } from "./file-classify.js";
import { bashCommandTrace, runClaudeCli } from "./cli-run.js";
import { readSpecForGate } from "./phase-artifacts.js";
import { SUBAGENT_SPAWN_TOOLS } from "./tool-policy.js";
import { backendForRole } from "./config.js";
import { FILE_TOOLS_RULE, RULE_SUPPRESSION_BAN, SUPPRESSION_FIX_GUIDANCE, VERIFY_BEFORE_CLAIM } from "./agent-language.js";
import { appendAudit } from "./audit.js";
import { emitChatMessage, emitClaudeStream } from "./ipc.js";
import { log } from "./logger.js";
import { PLAIN_TEXT_MATCH_RULE } from "./playwright-setup.js";
import type { MyclConfig } from "./config.js";
import { selectModelForTask } from "./model-catalog.js";
import type { State } from "./types.js";

export interface AdversarialResult {
  ran: boolean;
  broke?: boolean; // gerçek bir AC ihlali bulundu mu
  failures?: string[];
  note: string;
  /** Prompt 74: ajanın koşturduğu (ya da denediği) Bash komutları, sırayla — karalama temizliği `rm` denemelerini buradan okur. */
  bashCommands?: string[];
  /**
   * Prompt 189 A2: ajanın `Write`/`Edit` araç çağrılarındaki dosya yolları, sırayla (araç girdisi; ajanın çıktısı ayrıştırılmaz).
   * Faz 8 bunlardan proje içinde diskte duranları yinelemenin kaydına yazar (kanıtla kapanışın dördüncü koşulu).
   */
  writtenFiles?: string[];
  /** Prompt 248: çağrının duvar saati süresi (ajan çağrısı koştuysa). */
  ms?: number;
  /** Prompt 248: araç adına göre çağrı sayısı (gözlemciden). */
  toolCounts?: Record<string, number>;
}

/**
 * SAF (prompt 248): `adversarial-test-ran` ve `-not-run` satırının ek ayrıntısı: ` ms=<süre> tools=<ad>:<sayı>,…` (ad sırasıyla).
 * Süre yoksa (ajan çağrısına gelinmedi) boş.
 */
export function adversarialTimingDetail(r: Pick<AdversarialResult, "ms" | "toolCounts">): string {
  if (r.ms === undefined) return "";
  const tools = Object.entries(r.toolCounts ?? {})
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, n]) => `${k}:${n}`)
    .join(",");
  return ` ms=${Math.round(r.ms)} tools=${tools || "none"}`;
}

/**
 * SAF (prompt 74; koşu 61): ajanın Bash komutlarından SİLMEYE ÇALIŞTIĞI proje dosyaları (proje köküne göreli). `rm` ret
 * listesinde olduğu için deneme reddedilir ama gözlemciye düşer; koşu 61'de ajan proje köküne kopyaladığı deney betiğini
 * iki kez `rm -f` ile silmeye çalıştı. Bu, dosyanın karalama olduğuna dair ajanın KENDİ beyanıdır (test klasörü düzeni
 * stack'e göre değiştiği için ad deseninden tahmin edilmez). Komut zinciri (`;`, `&&`, `||`, `|`) parçalanır; `cd` ile
 * değişen klasör izlenir (komutlar arasında da); bayraklar, joker ve değişken içeren argümanlar ve proje dışı yollar atlanır.
 */
export function attemptedRemovals(commands: readonly string[], projectRoot: string): string[] {
  const root = resolve(projectRoot);
  const out = new Set<string>();
  let cwd = root;
  for (const cmd of commands) {
    for (const seg of cmd.split(/&&|\|\||;|\||\n/)) {
      // Alt kabuk parantezleri ve tırnaklar sıyrılır: `(cd x && rm y)`.
      const toks = seg.trim().split(/\s+/).map((t) => t.replace(/^[('"]+|[)'"]+$/g, "")).filter(Boolean);
      if (toks.length === 0) continue;
      let i = 0;
      while (i < toks.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(toks[i] as string)) i++; // VAR=değer önekleri
      const head = toks[i]?.split("/").pop(); // `/bin/rm` da `rm`
      if (head === "cd") {
        const dir = toks[i + 1];
        if (dir && !/[$*?~`]/.test(dir)) cwd = isAbsolute(dir) ? resolve(dir) : resolve(cwd, dir);
        continue;
      }
      if (head !== "rm") continue;
      for (const arg of toks.slice(i + 1)) {
        if (arg.startsWith("-") || /[$*?~`{}]/.test(arg)) continue;
        const rel = relative(root, isAbsolute(arg) ? resolve(arg) : resolve(cwd, arg));
        if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) continue;
        out.add(rel.split("\\").join("/"));
      }
    }
  }
  return [...out];
}

export const ADVERSARIAL_SYSTEM = [
  "You are an INDEPENDENT adversarial test engineer — you did NOT write the code under test, and your ONLY goal is",
  "to BREAK it against the acceptance criteria (AC) in the spec. The original tests may be biased (written by the",
  "same agent that wrote the code), so write DIFFERENT tests: edge cases, boundary values, empty/null/huge/unicode",
  "inputs, error/failure paths, authorization bypass attempts, off-by-one, concurrency where relevant.",
  "",
  "Steps: (1) read the spec ACs and the relevant source under test; (2) write a SMALL focused set of adversarial",
  "tests (in the project's existing test framework/dir) targeting the riskiest ACs; (3) RUN only the test files you",
  "wrote, via Bash; (4) report ONLY genuine AC violations (a test that fails because the CODE is wrong, NOT",
  "because your test is wrong or tests out-of-spec behavior).",
  "",
  // 2026-11-29 (prompt 57, koşu 54): ajan `package.json`'da olmayan bir paketle test yazdı; sonraki bir kurulum paketi
  // budayınca test düştü ve regresyon koruması ilgisiz bir lint düzeltmesini suçladı.
  "## DEPENDENCIES — use ONLY what the project already declares",
  "- Use ONLY packages already listed in the project's dependency manifest (dev dependencies included).",
  "- Do NOT install, add, update or remove any package (no npm/pnpm/yarn/bun install or add, pip install, poetry add,",
  "  cargo add, go get, bundle add, composer require, …) and do NOT edit the manifest or the lock file.",
  "- If the helper you want is not declared, write the test with what IS declared (e.g. the project's existing HTTP",
  "  test helper or the test framework's own utilities).",
  "",
  // Prompt 74 (koşu 61): ajan deney betiğini proje köküne kopyaladı, `rm` yasak olduğu için silemedi; Faz 10 o dosyada düştü.
  "## FILES — scratch stays out of the project",
  "- Keep scratch and experiment files ONLY under $TMPDIR. Write into the project ONLY test files in the project's test",
  "  folder. You cannot delete project files, so do NOT copy temporary files into the project. If you still leave one,",
  "  MyCL removes the new files you tried to delete (`rm`) after you finish.",
  "",
  // 2026-11-29 (prompt 68, koşu 58): ajan "ihlal yok" dedi ama yazdığı dört test kırmızı kaldı; MyCL artık takımı kendisi koşar.
  // Prompt 126 (deneme 93, 98, 100): ajan test aracını bulmak için `find /` ve `find ~` koşturdu (kullanıcının ev klasörü
  // tarandı). Komut kullanıcı iletisinde verilir; proje dışında arama yok.
  "## STAY INSIDE THE PROJECT",
  "- Do not search or list anything outside the project directory (no `find /`, no `find ~`, no listing home",
  "  directories); the test command you are given is how to run tests.",
  "",
  // Prompt 218 (deneme 218): ajan `.mycl/decisions/` altındaki karar notunu okuyan bir test yazdı; ajanlar oraya yazamadığı
  // için test hiç yeşile dönemedi, akış Faz 14'te kilitlendi.
  "## TEST THE PRODUCT, NOT MyCL's RECORDS",
  "- Never read, assert on or depend on anything under `.mycl/` (MyCL's own records: decision notes, spec, audit). No",
  "  agent can write there and MyCL rewrites those files itself, so such a test can never be fixed; MyCL removes a new",
  "  test file that reads `.mycl/`. If an AC mentions a MyCL record, skip that part. The project's own files outside",
  "  `.mycl/` (its docs included) are fine to test.",
  "",
  // Prompt 238 (deneme 258): ajan kendi test dosyasına `# noqa: BLE001` yazdı; susturma kapısı Faz 8'i üç kez düşürdü. Yasak ve
  // işaretsiz yazım yolları Faz 8 yazarıyla ve kapı düzeltmesiyle aynı kaynaktan.
  "## NO RULE-SUPPRESSION MARKERS — in your test files too",
  `- ${RULE_SUPPRESSION_BAN}`,
  ...SUPPRESSION_FIX_GUIDANCE,
  "",
  // Prompt 287 (deneme 310): ajan değişkenden `new RegExp(…)` yazdı; Faz 13 semgrep onu buldu, onarım 5,5 dk sürdü.
  "## NO RegExp BUILT FROM A VARIABLE — MyCL security-scans every test file you write",
  `- When a test must find a value inside longer text: ${PLAIN_TEXT_MATCH_RULE}`,
  "",
  // Prompt 248 (deneme 271): ajan tam takımı iki kez koştu; korumalı alanında port açılamadığı için 33 test ortam yüzünden
  // düştü ve 443 saniyenin 330'u bu iki koşuyla geçti. MyCL aynı takımı ajandan sonra dışarıda zaten koşuyor (3 sn, yeşil).
  "## BEFORE YOU FINISH — your tests must match your verdict",
  "- Run ONLY the test files you wrote, not the full suite: MyCL runs the full suite itself right after you, outside",
  "  your sandbox. Your sandbox may block what the real run allows (e.g. binding a network port), so a full run here is",
  "  slow and its environment failures say nothing about the code; prefer tests that do not need such access.",
  "- Every test you wrote must either PASS or demonstrate a real AC violation that you list in `failures`. If you judge",
  "  one of your own tests invalid, fix that test case or remove it (Edit) — never leave it red. A red test with",
  "  broke=false in MyCL's full run is reported as a finding.",
  "",
  'After running, emit EXACTLY ONE JSON object as the LAST thing: {"broke":true|false,"failures":["<AC ref + what concretely broke>"]}.',
  "If everything holds under adversarial testing, broke=false, failures=[]. Keep tests valid and runnable.",
  // Prompt 220: test dosyaları da dosya araçlarıyla yazılır (yazılan dosya listesi ve `.mycl` okuyan test temizliği Write/Edit
  // çağrılarından okunur; kabukla yazılan test bunlara görünmez).
  FILE_TOOLS_RULE,
  VERIFY_BEFORE_CLAIM,
].join("\n");

/**
 * SAF: metindeki dengeli `{...}` adaylarını SONDAN BAŞA verir. Dize içindeki ayraçlar ve kaçışlar sayılmaz —
 * eski `/\{[\s\S]*?\}/` ilk `}` karakterinde kesiyordu; bulgu metninde `{ error: "x" }` geçince hüküm
 * ayrışmıyor, ihlal bildirilmiyordu (koşu 37). Kod bloğu (```json) çevresi de böylece sorun olmaz.
 */
function balancedObjectsFromEnd(text: string): string[] {
  const out: string[] = [];
  // Aday tavanı: hüküm sonda olduğu için ilk birkaç aday yeter; kod dolu uzun çıktıda karesel taramayı önler.
  for (
    let start = text.lastIndexOf("{"), tried = 0;
    start >= 0 && tried < 500;
    start = start > 0 ? text.lastIndexOf("{", start - 1) : -1, tried++
  ) {
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (inStr) {
        if (esc) esc = false;
        else if (c === "\\") esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') inStr = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) {
        out.push(text.slice(start, i + 1));
        break;
      }
    }
  }
  return out;
}

/** Prompt 169: listede gösterilen en çok yol sayısı (fazlası "+N more"). */
export const ADVERSARIAL_FILE_LIST_MAX = 40;

/** Prompt 169: bu istekte değişen üretim ve test dosyaları (çağıran `workChangedFiles` ile doldurur; sıra kesin). */
export interface AdversarialChangedFiles {
  prod: string[];
  tests: string[];
}

const STEP1_DEFAULT = "(1) read the spec ACs and the relevant source under test;";
const STEP1_WITH_LIST =
  '(1) read the spec ACs and the files listed under "Files changed in THIS request" — do NOT start by searching;';

/**
 * SAF (prompt 169): sistem istemi. Değişen dosya listesi verildiyse adım 1 aramayla başlamaz; verilmediyse bugünkü istem
 * bayt düzeyinde aynen.
 */
export function adversarialSystemPrompt(hasChangedList: boolean): string {
  return hasChangedList ? ADVERSARIAL_SYSTEM.replace(STEP1_DEFAULT, STEP1_WITH_LIST) : ADVERSARIAL_SYSTEM;
}

/** SAF: ad sırası, en çok `ADVERSARIAL_FILE_LIST_MAX` yol, fazlası "+N more"; boşsa "none". */
function fileListLines(files: readonly string[]): string {
  if (files.length === 0) return "- none";
  const sorted = [...files].sort();
  const shown = sorted.slice(0, ADVERSARIAL_FILE_LIST_MAX).map((f) => `- ${f}`);
  if (sorted.length > ADVERSARIAL_FILE_LIST_MAX) shown.push(`- +${sorted.length - ADVERSARIAL_FILE_LIST_MAX} more`);
  return shown.join("\n");
}

export function parseAdversarialVerdict(text: string): { broke: boolean; failures: string[] } | null {
  // SON geçerli hüküm nesnesini al (ajan önce düşünüp sonra verdict basar). Uzun çıktıda yalnız son kısım taranır.
  for (const cand of balancedObjectsFromEnd(text.slice(-100_000))) {
    try {
      const o = JSON.parse(cand) as { broke?: unknown; failures?: unknown };
      if (o && typeof o.broke === "boolean") {
        return {
          broke: o.broke,
          failures: Array.isArray(o.failures) ? o.failures.filter((x): x is string => typeof x === "string").slice(0, 8) : [],
        };
      }
    } catch {
      /* sonraki adaya geç */
    }
  }
  return null;
}

/**
 * SAF (prompt 126): düşman testi ajanının kullanıcı iletisi. `suiteCmd` MyCL'in düşman testinden sonra takımı koştuğu
 * komuttur (`checkSuiteAfterAdversarial`); verilirse ajan testleri birebir onunla koşar ve test aracını diskte aramaz.
 * null → bugünkü genel ileti (proje dışı arama kuralı sistem isteminde yine geçerli).
 */
export function adversarialUserMessage(
  spec: string,
  suiteCmd: string | null,
  /** Prompt 169: bu istekte değişen dosyalar; verilmezse ileti bugünküyle aynı. */
  changed?: AdversarialChangedFiles,
): string {
  const cmd = suiteCmd?.trim()
    ? `\n\nThe project's test command — run tests exactly with this; do not search the filesystem for test tools: \`${suiteCmd.trim()}\`` +
      // İnceleme bulgusu: "yolu komutun sonuna ekle" go/cargo/mvn/gradle'da yanlıştı (cargo'da 0 test koşup geçer) → stack bağımsız
      // ifade. python-pip komutu ortamını kendisi kurar (venv + bildirilmiş gereksinimler): bu kurulum ajanın paket eklemesi değildir.
      "\nRun ONLY the test files you wrote, with this runner's own file or test selection syntax; do not run the full command —" +
      " MyCL runs it unchanged right after you." +
      "\nThe command may set up its own environment (e.g. create a virtualenv or install the project's DECLARED requirements);" +
      " running it as given is allowed — the no-install rule is about YOU adding or installing packages."
    : "";
  // Prompt 169 (koşu 148-149): ajan sürenin çoğunu "hangi dosyalar değişti" aramasına harcıyordu (ilk yazmaya kadar 109-160 sn).
  const files = changed
    ? "\n\nFiles changed in THIS request (production):\n" +
      fileListLines(changed.prod) +
      "\n\nTests added or changed in THIS request:\n" +
      fileListLines(changed.tests) +
      "\n\nRead ONLY these files first. Search elsewhere only when you need to understand something a listed file imports."
    : "";
  return `SPEC (acceptance criteria to attack):\n${spec.slice(0, 12000)}${cmd}${files}\n\nWrite + run adversarial tests now; then emit the JSON verdict.`;
}

/**
 * Bağımsız düşman-test yazarı koş. backend=cli → claude (Read/Write/Edit/Bash, sandbox'lı). Spec yoksa/üretemezse
 * ran:false (sessiz). Gerçek AC ihlali bulursa görünür uyarı + `adversarial-test-fail` audit (Faz 9 + kullanıcı ele alır).
 */
export async function runAdversarialTester(
  state: State,
  config: MyclConfig,
  suiteCmd: string | null = null,
): Promise<AdversarialResult> {
  let spec: string;
  try {
    // Prompt 176 A: saldırının dayanağı onaylı spec (kopyası özetle uyuşuyorsa), yoksa dosya.
    spec = await readSpecForGate(state);
  } catch {
    return { ran: false, note: "spec yok — düşman testi atlandı" };
  }
  if (backendForRole(config, "main") !== "cli") {
    // API yolu da desteklenir ama düşman-test Write/Bash gerektirir; şimdilik CLI/abonelik yolunda koşar.
    return { ran: false, note: "düşman testi yalnız CLI/abonelik yolunda (Write/Bash gerekir)" };
  }
  emitChatMessage("system", "🧪 Bağımsız düşman testi yazarı — kodu yazan DEĞİL ayrı bir ajan, kodu KIRMAYA çalışan testler yazıp koşuyor…");
  // Prompt 169: bu istekte değişen dosyalar hazır verilir (ajan aramayla başlamasın). Kapsam yalnız istek tabanı ya da
  // düzeltme noktasıyla kesindir; yoksa (HEAD yolu, git yok, hata) bölüm hiç eklenmez → ileti bugünküyle aynı.
  const changed = await adversarialChangedFiles(state);
  const bashCommands: string[] = []; // prompt 74: karalama temizliği için (her dönüşte taşınır)
  const toolCounts: Record<string, number> = {}; // prompt 248: süre ve araç sayısı kayda
  const started = Date.now();
  const timing = () => ({ ms: Date.now() - started, toolCounts: { ...toolCounts } });
  const writtenFiles: string[] = []; // prompt 189 A2: kanıtla kapanış için (her dönüşte taşınır)
  let r: Awaited<ReturnType<typeof runClaudeCli>>;
  try {
    r = await runClaudeCli({
      systemPrompt: adversarialSystemPrompt(changed !== undefined),
      userMessage: adversarialUserMessage(spec, suiteCmd, changed),
      // Prompt 211: düşman testi kodu DENETLER → inceleme iş türü (güçlü sınıf); kodu yazan dengeli modelden ayrı.
      modelId: selectModelForTask("review", config.selected_models.model_tiers).modelId,
      cwd: state.project_root,
      allowedTools: ["Read", "Write", "Edit", "Bash", "Glob", "Grep"],
      disallowedTools: [...SUBAGENT_SPAWN_TOOLS], // test'i KENDİ yazar/koşar; alt-ajan doğurmasın (kaçış + 200+sn donma)
      timeoutMs: 600_000, // YZLLM 2026-06-12: 10 dk idle (çıktı yoksa) — hung'u kurtar; aktif test yazımı/koşumu çıktı akıtır, ölmez
      // ZAMAN-KAYBI PLANI (YZLLM 2026-07-07): 15dk wall-clock (default 30dk yerine). Düşman-test ana Faz 8 yeşilinde
      // koşan 2. TAM ajan (2026-11-28'den beri düzeltme geçişlerinde değil) → tavanı yarıya indir (güven-sağlamlaştırma korunur, kuyruğu kısaltır). Bayrakla kapatılabilir.
      wallClockMs: 900_000,
      // İTERASYON GATE'LERİ (Faz C): düşman-test ajanı projeye test DOSYASI yazar ve iterasyon
      // içinde koşar → dondurulmuş dosya / yeni dosya / bağımlılık yasakları burada da geçerli.
      gateOverlayPhase: 8,
      // Görünürlük (prompt 57; müfettişle aynı): araç çağrıları akışa + iz kaydına düşer (koşu 54'te paketin nasıl
      // getirildiği kayıtta yoktu).
      observer: (tu) => {
        toolCounts[tu.name] = (toolCounts[tu.name] ?? 0) + 1;
        if (tu.name === "Bash") {
          const c = (tu.input as { command?: unknown } | undefined)?.command;
          if (typeof c === "string") bashCommands.push(c);
        }
        if (tu.name === "Write" || tu.name === "Edit") {
          const f = (tu.input as { file_path?: unknown } | undefined)?.file_path;
          if (typeof f === "string") writtenFiles.push(f);
        }
        emitClaudeStream({ sub: "tool_use", tool_name: tu.name, tool_input: tu.input });
      },
    });
  } catch (e) {
    log.warn("adversarial-test", "çağrı başarısız", e);
    return { ran: false, note: "düşman testi ajanı çalışamadı", bashCommands, writtenFiles, ...timing() };
  } finally {
    // Prompt 190: yazarın koşturduğu (ya da denediği) Bash komutları iz kaydına; çağrı hata verse de (yalnız gözlem; dönüş aynı).
    log.info("adversarial-test", "bash komutları", { role: "düşman testi yazarı", ...bashCommandTrace(bashCommands) });
  }
  const t = timing();
  if (!r.ok) return { ran: false, note: `düşman testi ajanı hata: ${r.error ?? "?"}`, bashCommands, writtenFiles, ...t };
  const v = parseAdversarialVerdict(r.text);
  if (!v) return { ran: false, note: "düşman testi verdict'i üretilemedi", bashCommands, writtenFiles, ...t };
  if (!v.broke) {
    emitChatMessage("system", "✅ Bağımsız düşman testi: kod saldırı testlerine dayandı — AC ihlali bulunamadı.");
    return { ran: true, broke: false, note: "dayandı", bashCommands, writtenFiles, ...t };
  }
  await appendAudit(state.project_root, {
    ts: Date.now(),
    phase: 8,
    event: "adversarial-test-fail",
    caller: "mycl-orchestrator",
    detail: `independent adversarial tester broke ACs: ${v.failures.join(" | ").slice(0, 200)}`,
  });
  emitChatMessage(
    "system",
    "⚠️ Bağımsız düşman testi bir AC ihlali BULDU (kodu yazan ajanın gözden kaçırdığı):\n" +
      v.failures.map((f) => `• ${f}`).join("\n") +
      "\nFaz 9 risk incelemesi + sen bunu ele alın — testler 'geçti' dese de bu durum kapsanmıyor.",
  );
  return { ran: true, broke: true, failures: v.failures, note: "AC ihlali bulundu", bashCommands, writtenFiles, ...t };
}

/**
 * Prompt 169: bu istekte değişen dosyalar — `workChangedFiles` (kaynak kapsamı), `isTestPath` ile iki listeye, yalnız var olan
 * dosyalar. Taban kesin değilse (HEAD yolu) ya da hesap düşerse `undefined` (bölüm eklenmez; tabanın görünür notu 165'te).
 */
async function adversarialChangedFiles(state: State): Promise<AdversarialChangedFiles | undefined> {
  try {
    // HEAD yolunda liste kesin değil; erken dönülür ki bu çağrı ayrıca "taban yok" notu yazmasın.
    if (resolveWorkBase(state).kind === "head") return undefined;
    const w = await workChangedFiles(state);
    if (w.base.kind === "head") return undefined;
    const existing = w.files.filter((f) => existsSync(join(state.project_root, f)));
    return {
      prod: existing.filter((f) => !isTestPath(f)).sort(),
      tests: existing.filter((f) => isTestPath(f)).sort(),
    };
  } catch (e) {
    log.warn("adversarial-test", "değişen dosyalar hesaplanamadı — liste verilmedi", e);
    return undefined;
  }
}
