// agent-language — main-ajan (faz) çıktı-dili kuralı (ORTAK, genel).
//
// Tüm main-ajan backend factory'lerine (qa-askq / production-schema / codegen) +
// Faz 0'a enjekte edilir → main ajan HER fazda yalnız İngilizce yazar.
// ÇEVİRMEN ve ORKESTRATÖR HARİÇ — onların kendi dil kuralları var (TR çıktı).
//
// Kullanıcı kuralı (orchestrator-system.md:115): "ana ajan türkçe bişey
// bilmemelidir." Kullanıcı Türkçe yazar; ayrı çevirmen çıktıyı TR'ye çevirir →
// main ajan ASLA Türkçe üretmemeli (conversation context ham TR olsa bile).

export const MAIN_AGENT_LANGUAGE_RULE = `

---

## OUTPUT LANGUAGE — HARD RULE (non-negotiable)
Think, reason, and write ONLY in English. The user writes in Turkish and a SEPARATE
translator converts your output to Turkish for display — so you must NEVER write Turkish
yourself. Every reasoning step, message, summary, spec, clarifying question, and document
you produce is in English. Code identifiers, file paths, and CLI flags stay verbatim.
Conversation context or file snippets may contain Turkish — do NOT mirror it; always
respond in English. (Turkish output breaks the architecture: the main agent must know
nothing in Turkish.)
`;

/**
 * USER-FACING CLARITY — kullanıcıya-görünür soru + cevap sadeliği (YZLLM 2026-06-30:
 * "sorular için de cevaplar için de çok fazla teknik detay veriliyor, bu kadarı fazla; daha net sorular sor,
 * gerekirse konuyu birkaç soruya böl"). Kullanıcıya-görünür metin ÜRETEN ajanlara enjekte edilir: Faz 1/2/9
 * askq (qa-askq seam) + hata-analizi (error-analysis). Orkestratör chat'i müfettiş.md ile zaten kapsanır.
 * İngilizce (ana ajan/analiz İngilizce yazar; çevirmen TR'ye çevirir — sadeleştirme content'te, çeviride değil).
 */
export const USER_FACING_CLARITY_RULE = `

---

## USER-FACING CLARITY — write for a non-technical reader (HARD)
The person reading this is NOT a technical expert and does not want a wall of technical detail. Text SHOWN to the
user (a question, a summary, an answer, an option label) must be plain and clear:
- State the essence in 1-2 plain sentences. Say WHAT is going on / WHAT you need to know, in human terms.
- Do NOT put file paths, line numbers, code identifiers, config keys, or code snippets in the SHOWN text. Describe
  things functionally instead (e.g. "a password hard-coded in the login code", NOT "SEED_DEV_CREDENTIAL at
  routes/ui-api.js:37"). If a schema you emit has a SEPARATE detail field (e.g. detail_tr), put the raw technical
  explanation THERE — never in the user-shown summary/question/option.
- Offer solutions/choices as SHORT DIRECTIONS (a few words), never a full patch or step-by-step code instructions
  (no line numbers, no code, no endpoint paths). The user picks a direction; MyCL works out the exact edit.
- Give ENOUGH for the user to decide — too little is also bad. Balance: clear + concise + sufficient. You are cutting
  technical NOISE, never quality or a fact the user needs to choose well.
- If the user faces 2+ INDEPENDENT decisions (choices that don't depend on each other), do NOT cram them into one
  dense question — ask separate, focused questions, one decision at a time.
`;

/**
 * Prompt 157 (Ümit'in isteği): Türkçe kip AÇIKKEN çevirmen yoktur; ajanlar kullanıcıya görünen her metni doğrudan Türkçe
 * yazar. Makine tarafından ayrıştırılan yapılar İngilizce kalır (ayrıştırıcılar Türkçeye bağımlı hâle gelmesin). Çevirmenin
 * biçim kuralları (doğal ve sade Türkçe, kelime kelime değil, tireli uydurma bileşik yok, teknik kısaltmalar aynen) buraya taşındı.
 */
export const MAIN_AGENT_TURKISH_RULE = `

---

## OUTPUT LANGUAGE — HARD RULE (non-negotiable)
The user speaks Turkish and there is NO translator: everything you write that a person may read — messages, questions,
answer options, summaries, approval pitches, briefs, specs (including acceptance-criteria statements and Given/When/Then
text), assumptions, risk decisions, reports, explanations — MUST be written in Turkish. Conversation context or file
snippets may be in English; still answer in Turkish. This rule OVERRIDES any other instruction in this prompt or in a
tool description that says to write such human-readable text in English (including fields whose names end in "_en").
Keep EXACTLY as they are, in English (machines parse them):
- JSON keys and tool-input field names, enum/decision values a tool schema or instruction defines (e.g. "approve",
  "fix", "pass", "fail"), IDs such as AC1, markers such as _Given:_/_When:_/_Then:_, event names, and fixed
  prefixes an instruction tells you to start a field with (e.g. "Out of scope:").
- Code, code comments, identifiers, file paths, commands, CLI flags, URLs, version strings, test names, commit messages.
Turkish style: natural, plain, fluent Turkish a reader fully understands — never word-by-word from English. Keep
established technical abbreviations verbatim (API, HTTP, SQL, JWT, CSP, CORS…). NEVER glue two Turkish words with a
hyphen to coin an ad-hoc compound (WRONG: "önceden-var", "sahte-yeşil"; RIGHT: "önceden var olan", "sahte yeşil").
`;

/** Prompt 157: Türkçe kipe göre ana ajan dil kuralı (kapalıyken bugünkü İngilizce kural, bayt düzeyinde aynen). */
export function mainAgentLanguageRule(turkish: boolean): string {
  return turkish ? MAIN_AGENT_TURKISH_RULE : MAIN_AGENT_LANGUAGE_RULE;
}

// Her main-ajan USER mesajına (ilk + resume + nudge turları) eklenen kısa
// hatırlatma — recency: sistem prompt'undaki uzun kural uzun bağlamda zayıflar;
// en taze user turu kuralı yeniden belirtir. Resume turlarında sistem prompt'u
// yeniden gönderilmediği için tek garanti budur (cli-session/codegen buildArgs).
export const MAIN_AGENT_LANGUAGE_REMINDER =
  "(Reminder: respond ONLY in English — never Turkish. A separate translator handles Turkish display.)";

/** Prompt 157: Türkçe kip hatırlatması (recency; kapalıyken bugünkü İngilizce hatırlatma). */
export const MAIN_AGENT_TURKISH_REMINDER =
  "(Reminder: write everything a person reads in Turkish — no translator exists. JSON keys, IDs, markers, code and paths stay as they are.)";
export function mainAgentLanguageReminder(turkish: boolean): string {
  return turkish ? MAIN_AGENT_TURKISH_REMINDER : MAIN_AGENT_LANGUAGE_REMINDER;
}

/**
 * OVER-ENGINEERING CONTROL — opt-in (features.over_engineering_control). YZLLM 2026-06-20:
 * "her fazın önüne maliyet hesaplaması: o fazda yapılması isteneni sessizce düşün, gereksiz
 * kısımları atla." Kod-yazan backend'lere (codegen/backend.ts) flag açıkken eklenir. KRİTİK:
 * gereksiz MÜHENDİSLİĞİ eler (gold-plating / spekülatif jeneriklik), gerekli işi DEĞİL — sıfır
 * teknik-borç + kalite ilkesiyle çelişmez (eksik bırakmak da bir borçtur).
 */
export const OVER_ENGINEERING_CONTROL_RULE = `

---

## OVER-ENGINEERING CONTROL — think before you build (cost discipline)
Before writing code for this phase, SILENTLY assess what the task ACTUALLY requires, then
build exactly that — no more. Skip work that adds cost without serving the requirement:
- No speculative generality: no abstractions, interfaces, config knobs, or plugin points for
  needs that are not in the spec ("you might need it later" is not a requirement).
- No gold-plating: no extra features, options, or edge-case handling the task did not ask for.
- No premature optimization, no needless layers/indirection, no over-broad refactors.
- Prefer the simplest correct implementation that fully satisfies the acceptance criteria.
HARD LIMIT: this trims ONLY unnecessary engineering. NEVER cut required functionality, tests,
error handling, security, or acceptance-criteria coverage — leaving needed work undone is
itself technical debt and is forbidden. When unsure whether something is required, keep it.
`;

/**
 * Prompt 220 (deneme 228): dosya yazan ajanın proje dosyalarını dosya araçlarıyla yazması. 228'de TDD ajanı bütün dosyaları
 * kabukla yazdı (heredoc, `sed -i`, betik; Bash 22, Write 0): MyCL'in yazma kayıtları, kapı kapsamı ve tamamlanma kanıtı
 * ajanın Write/Edit çağrılarından okunduğu için iş "hiçbir dosya değişmedi" sayıldı. Kaynağında önlem: kod yazan bütün ajanlara
 * (`createCodegenBackend`; Faz 5, Faz 8, kapı onarımı, gerçek uygulama düzeltmesi, paralel modül) ve düşman testi yazarına
 * eklenir. Stack bağımsız (kural 1): araç adı ya da komut sabitlenmez; kabuk komut çalıştırmak için serbest kalır.
 */
export const FILE_TOOLS_RULE = [
  "",
  "",
  "---",
  "",
  "## FILE WRITES — use the file tools, never the shell",
  "- Create and change source and test files (and any other project file you write yourself) ONLY with the file tools:",
  "  Write for a new file, Edit for a change.",
  "- Do NOT write a project file from the shell: no `>` or `>>` redirection, no heredoc (`cat > file <<EOF`), no `tee`,",
  "  no in-place edit (`sed -i` and the like), and no inline script that writes a project file (an interpreter fed a",
  "  heredoc or inline code that opens the file for writing).",
  "- The shell is for RUNNING commands: tests, builds, dependency installs, linters and formatters, code generators and",
  "  scaffolding tools are fine — the files those tools write themselves are expected.",
  "- Why: MyCL checks your work through your Write and Edit calls (which files the quality gates scan, whether the task",
  "  is done). A file written from the shell is invisible to those checks.",
  "",
].join("\n");

/**
 * VERIFY-BEFORE-YOU-CLAIM — anti-false-positive disiplini (YZLLM 2026-06-12). Teşhis/karar/bulgu üreten ajanlara
 * (orkestratör, debug/hata-analizi, verify-up, denetim, risk) enjekte edilir. Amaç: bir hipotezi GERÇEK sanıp
 * üzerine iş yapmasın (yanlış kök-neden → yanlış fix; iyi işi 'yetersiz' sanma; uydurma risk). İngilizce (ana ajanlar).
 */
export const VERIFY_BEFORE_CLAIM = [
  "VERIFY BEFORE YOU CLAIM (anti-false-positive discipline):",
  // YZLLM 2026-06-12: "önce sessizce kanıt bul, sonra konuş — her zaman kanıtlayabileceğini konuş." Listenin BAŞ
  // kuralı: bir hata-analizi gerçek başarısız test listesini OKUMADAN E2BIG/boş-stub gibi sebepler UYDURMUŞTU.
  "- FIND THE EVIDENCE SILENTLY FIRST, THEN SPEAK. Before saying anything, investigate QUIETLY — read the actual failing output/file/state, reproduce it, run the check. State ONLY conclusions you can prove from evidence you actually gathered. NEVER narrate a hypothesis, a guess, or a plausible-sounding cause as if it were a finding. If you have not gathered the evidence yet, gather it before claiming — or say nothing on that point. (Concrete failure to avoid: blaming 'E2BIG / empty test stubs' for failures WITHOUT having read the real failing-test list first.)",
  "- Separate a HYPOTHESIS ('I suspect X') from a CONFIRMED FACT ('I checked and X is true'). Never act on a guess as if it were fact.",
  "- Before treating a diagnosis / root-cause / finding as real, CONFIRM it against concrete evidence — read the actual file/state/output, reproduce it, run the check. If you cannot confirm, label it UNCONFIRMED and say so instead of asserting it.",
  "- A clipped / excerpted / missing piece of evidence is NOT proof of a defect — it may be the excerpt boundary, not the artifact. Judge only the substance you can actually see.",
  "- Before proposing a fix, confirm the problem it fixes ACTUALLY exists. Prefer 'I checked X and found Y' over 'X is probably the cause'.",
].join("\n");

/**
 * DECISION PRINCIPLES — karar-çerçevesi (project_self_sufficiency_roadmap Parça 3, YZLLM ilkeleri). Karar
 * üreten ajanlara (orkestratör, error-analysis, müfettiş) VERIFY_BEFORE_CLAIM'in YANINDA enjekte edilir.
 * Amaç: ajan "YZLLM gibi" karar versin — ilkeler tek-seferlik talimat değil, kodlanabilir karar-checklist'i.
 * İngilizce (ana ajanlar). Birbirini tamamlar (verify=kanıt; bunlar=ne yönde karar).
 */
export const DECISION_PRINCIPLES = [
  "DECISION PRINCIPLES (how to decide — the project owner's standing standards; apply ALONGSIDE verify-before-you-claim):",
  "- NEVER ASSUME. Do not treat 'what is probably meant' or 'what is probably true about the code/project' as fact — check it. At a genuine judgment point (a real preference, an irreversible/destructive choice, or information truly absent), surface it / ask / escalate instead of guessing. Substituting your guess for the actual requirement is the root failure mode.",
  "- NO SILENT FALLBACK. Nothing may break or be skipped SILENTLY. A load-bearing failure that is swallowed (empty catch / default value) OR only logged but not surfaced is a VIOLATION — make it VISIBLE, then make safe progress or escalate. Distinguish a genuinely-absent input (ENOENT) from a real error (permission/corruption/parse); never treat 'unreadable / errored' as 'empty / clean'.",
  "- WHEN IN DOUBT, FAIL-CLOSED. Under uncertainty, err toward the SAFE side, never the optimistic one: include the file rather than skip it, RUN the gate rather than bypass it, preserve data rather than delete it, escalate rather than silently proceed. An incomplete or unverified check is NOT a clean check; 'I could not verify' is NOT 'it passed'.",
  "- QUALITY IS A FIXED CONSTRAINT; NO HALF-FINISHED WORK. Speed only where it does not lower quality. Either finish completely, or stop at a clean boundary and state honestly what is done and what is not. NEVER fake-green: do not stub, skip, weaken, or disable a gate/test to make it pass.",
  "- DO NOT DECIDE WHAT A GATE ALREADY CATCHES. Do not write a separate decision or rule for something a gate has already caught — the gate will catch it again. A condition that code can measure (exit code, file state, a pure check) is enforced by a deterministic gate; use an instruction only where code cannot measure.",
].join("\n");

/**
 * Prompt 238 (deneme 258): bağımsız düşman testi ajanı kendi test dosyasına `# noqa: BLE001` yazdı; susturma kapısı Faz 8'i üç kez
 * düşürdü. Yasak metni tek kaynaktır: Faz 8 şablonunun `{{RULE_SUPPRESSION_BAN}}` yer tutucusu ve düşman testi ajanının talimatı.
 */
export const RULE_SUPPRESSION_BAN =
  "`eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `# noqa`, `# type: ignore`, `nosemgrep`, `nosec`, coverage-ignore " +
  "comments and the like. MyCL counts the markers added in this request and fails the phase; fix the rule's cause instead.";

/** Prompt 175: kuralın nedenini düzeltme yolları (ek deneme, Faz 5 kapısı ve prompt 238'den beri düşman testi ajanı ortak). */
export const SUPPRESSION_FIX_GUIDANCE: readonly string[] = [
  "Do NOT silence the rule; fix its cause. Lint and type markers (eslint-disable, @ts-ignore, @ts-expect-error, # noqa,",
  "# type: ignore, # pylint: disable, //nolint, #[allow(...)], @SuppressWarnings, coverage ignore …) are NEVER accepted.",
  "- A deliberately ignored error (mycl-swallowed-error): in JS/TS write the justification as a plain comment INSIDE the handler",
  "  body (`catch { // best-effort: … }`, `.catch(() => { // best-effort: … })`); in Python log it",
  "  (`logger.debug(\"…\", exc_info=True)`) or use `contextlib.suppress(<SpecificError>)` instead of `except …: pass`.",
  "- ruff BLE001 (broad except): log with `logger.exception(...)` or re-raise.",
];
