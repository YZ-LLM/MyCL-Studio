import { managedAppUrl } from "./process-utils.js";

// tool-policy — claude CLI araç-izin politikası (tek doğruluk kaynağı).
//
// KÖK NEDEN (YZLLM 2026-06-13, gerçek trace): cli-session/cli-run/persistent-cli-session
// claude'u izin sormayan bir kiple başlatır (o gün `acceptEdits`, v15.14'ten beri
// `bypassPermissions`) → `--allowedTools` bir KISITLAMA DEĞİL (yalnız oto-onay listesi).
// Tek gerçek engel `--disallowedTools`. Yani deny-list'te
// OLMAYAN her tehlikeli araç koşabilir — `allowedTools: ["Read","Grep","Glob"]` olsa bile.
//
// İki kanıtlı kaçış aynı sınıftandı:
//   1) `Bash` → salt-okunur Faz 9 `cat > admin.js << EOF` ile production kodunu EZDİ (Write yasağını baypas).
//   2) `Agent`/`Task` (alt-ajan doğuran araç) → Faz 9 bunu çağırdı; alt-ajan üst-fazın kısıtına TABİ DEĞİL
//      (kendi geniş varsayılan araç-setiyle: Write/Edit/Bash), hem kod-yazma kaçışı HEM de iç tool-çağrıları
//      üst-stream'e yansımadığı için 200+ sn "yeni komut yok" = donma.
//
// Bu yüzden her salt-okunur/saf faz, gerektirmediği tehlikeli araçları AÇIKÇA deny-list'e koymalı.
// İSTİSNA (2026-11-27): sıfır araç politikasında ret listesi eksik kalıyordu (listede olmayan yerleşik araçlar
// ve MCP araçları açıktı); orada asıl engel izin listesidir: `--tools ""` + `--strict-mcp-config`.
// Prompt 222: aynı izin listesi her politikaya genişledi (`--tools <taban eksi ret listesi>` + `--strict-mcp-config`,
// bkz. toolLaunchArgs). Ret listesi ikinci kat olarak kalır.
// Kullanım: yalnız spread (`[...SABIT]`) — bu paylaşılan dizilere in-place `.push()` YAPMA.

/** Alt-ajan doğuran araçlar — salt-okunur/saf fazlarda ASLA gerekmez; kaçış + donma vektörü. */
export const SUBAGENT_SPAWN_TOOLS = ["Agent", "Task"] as const;

/** Doğrudan dosya-yazma araçları. YZLLM 2026-06-15: "MultiEdit" KALDIRILDI — güncel
 * Claude Code CLI bu aracı tanımıyor; deny-list'te geçince "no known tool" hatası verip
 * TÜM salt-okunur çağrıları (intake-split, çevirmen, living-docs) çökertiyordu. Edit/Write
 * zaten yasaklı (MultiEdit onların varyantıydı). */
export const WRITE_TOOLS = ["Write", "Edit", "NotebookEdit"] as const;

/**
 * Süreç öldürme komutları (2026-11-29, prompt 52). Koşu 51: odaklı düzeltme `pkill -f "node server/index.ts"; pkill -f
 * "vite"` koşturdu — MyCL'in yönettiği arayüz sürecini ve makinedeki başka Vite süreçlerini de öldürebilirdi. Uygulamayı
 * MyCL yönetir; ajanın kendi bıraktığı süreçleri çağrı bitince MyCL kapatır (prompt 51). Salt okunur rollerin ve odaklı
 * düzeltmenin (`codegen/cli-backend.ts` `gate-autofix` etiketi) ret listesine girer; yazan öteki rollerde liste aynen.
 */
export const PROCESS_KILL_DENY: readonly string[] = ["Bash(pkill *)", "Bash(killall *)", "Bash(kill *)"];

/**
 * Salt-okunur ANALİZ fazları için deny-list: yazma + alt-ajan yasak, ama Bash AÇIK kalır
 * (faz kodu Read/Grep/Glob/Bash ile inceler). Örn: phase-0 D1, error-analysis, living-docs,
 * hypothesis-investigation.
 */
export const READ_ONLY_DISALLOWED_TOOLS: string[] = [...WRITE_TOOLS, ...SUBAGENT_SPAWN_TOOLS, ...PROCESS_KILL_DENY];

/**
 * Saf akıl-yürütme / kabuk-gerektirmeyen fazlar için deny-list: yazma + alt-ajan + Bash yasak.
 * Örn: translator (saf çeviri), llm-reasoning, qa-askq (Faz 1/2/9 salt-okunur inceleme),
 * model-discovery ping/web-keşif. (WebSearch/WebFetch listede DEĞİL → gerektiğinde açık kalır.)
 */
export const PURE_REASONING_DISALLOWED_TOOLS: string[] = [...READ_ONLY_DISALLOWED_TOOLS, "Bash"];

/**
 * SIFIR-ARAÇ deny-list: saf metin dönüşümü (ör. ders damıtma) — OKUMA dahil hiçbir araç açılmaz.
 * MAHKEME CRITICAL (2026-07-17): PURE_REASONING listesi Read/Grep/Glob'u kapatmıyordu → damıtıcı
 * proje dosyalarını okuyup içeriği sözdizim izi bırakmadan parafraz edebilirdi (leakGate sözdizimseldir).
 * Girdisi zaten prompt'ta olan çağrılar için tek doğru duruş: araçsız.
 */
export const ZERO_TOOLS_DISALLOWED: string[] = [
  ...PURE_REASONING_DISALLOWED_TOOLS,
  "Read",
  "Grep",
  "Glob",
  "LS",
  "WebFetch",
  "WebSearch",
];

/**
 * Tehlikeli Bash desenleri — Bash AÇIK olan HER CLI çağrısında deny-list'e dahil edilmeli.
 *
 * YZLLM canlı-test 0620: codegen + analiz fazları non-interaktif `claude -p`'yi
 * `--permission-mode bypassPermissions` ile koşar (acceptEdits Bash izin-prompt'unu
 * önlemiyordu → borulu/bileşik Bash headless'ta SONSUZA DEK ASILIYORDU). bypassPermissions
 * prompt'u kaldırır AMA deny kuralları mode'dan ÖNCE değerlendirildiği için bu baseline'ı
 * her Bash-açık çağrıya katarsak rm/sudo/git-push/chmod/publish yine BLOKLU kalır (güvenli).
 * Salt-okunur READ_ONLY_DISALLOWED bunları içermiyordu (yalnız Write/Edit/alt-ajan) → boşluk.
 */
export const DANGEROUS_BASH_DENY: string[] = [
  "Bash(rm *)",
  "Bash(sudo *)",
  "Bash(git push *)",
  "Bash(chmod *)",
  "Bash(npm publish *)",
  "Bash(yarn publish *)",
  "Bash(pnpm publish *)",
];

/**
 * Verilen deny-list'e tehlikeli-Bash baseline'ını ekler (dedup). Bash zaten tümden yasaksa
 * (saf-akıl fazları) baseline zararsız-fazlalık. bypassPermissions ile birlikte kullanılır.
 */
export function withDangerousBashDeny(disallowed: string[] | undefined): string[] {
  return Array.from(new Set([...(disallowed ?? []), ...DANGEROUS_BASH_DENY]));
}

/**
 * `runClaudeCli` / `runClaudeCliSession` çağrısının GERÇEKTE uygulanan deny-list'i.
 *
 * CANLI KANIT (ekransız deneme koşusu 6, 2026-11-27): ilgililik sınıflandırıcısı `disallowedTools`
 * VERMEDEN çağrılıyordu → `bypassPermissions` altında Write/Edit/Bash açıktı; tek engel prompt'taki
 * "Do NOT call any tool." cümlesiydi. Model parça metinlerini görev sandı ve MyCL'in başlatıldığı
 * klasöre 10 dosya yazdı. Aynı açık iki çağrıda daha vardı (konuşma özeti, proje tipi).
 *
 * Kaynağında çözüm: politika VERİLMEYEN çağrı tam yetkili DEĞİL, ARAÇSIZ sayılır.
 * `disallowedTools` iki başlatıcıda da zorunlu alandır (unutan çağrı derlenmez); bu işlev, tipin
 * göremediği yolları (cast, düz JS) da kapalı tarafa düşürür. Açıkça verilen liste — boş dizi dahil —
 * çağıranın bilinçli kararıdır ve aynen uygulanır (yalnız tehlikeli Bash tabanı eklenir).
 *
 * Kod üretim yolu (`codegen/cli-backend.ts`) bunu KULLANMAZ: orada tam yazma yetkisi işin kendisidir
 * ve `withDangerousBashDeny(undefined)` bilinçli sabittir.
 */
export function effectiveDisallowedTools(disallowed: string[] | undefined): string[] {
  return withDangerousBashDeny(disallowed ?? ZERO_TOOLS_DISALLOWED);
}

/**
 * Prompt 136: bu politikayla ajanın Bash'i var mı (süreç başlatabilir mi)? Sıfır araç ya da ret listesinde tam "Bash" → yok.
 * Ajan bitince artık dinleyici süpürmesi yalnız Bash'li çağrılarda yapılır (araçsız çağrılar tarafsız klasörde de koşar).
 */
export function policyAllowsBash(disallowed: string[] | undefined): boolean {
  return !isZeroToolPolicy(disallowed) && !effectiveDisallowedTools(disallowed).includes("Bash");
}

/**
 * SAF: bu çağrının politikası "sıfır araç" mı? Ölçüt tek yerde: uygulanan ret listesi
 * `ZERO_TOOLS_DISALLOWED`'ın tamamını içeriyor (politika verilmeyen çağrı da buraya düşer).
 */
export function isZeroToolPolicy(disallowed: string[] | undefined): boolean {
  const deny = effectiveDisallowedTools(disallowed);
  return ZERO_TOOLS_DISALLOWED.every((t) => deny.includes(t));
}

/**
 * Prompt 222: MyCL'in başlattığı ajanlara sunulan yerleşik araçların TEK tabanı. İzin listesidir: ajan yalnız bu
 * listeden, politikasının ret listesinde adı geçmeyenleri görür (`launchToolNames`). CLI'a yarın eklenen bir araç
 * burada olmadığı için kendiliğinden açılmaz.
 *   • Read, Write, Edit, Bash, Grep, Glob: ajanların kullandığı altı araç (112 projenin izindeki çağrıların hepsi
 *     bunlar ve aşağıdaki başıboş çağrılar).
 *   • WebFetch, WebSearch: MyCL'in kendi talimatı adıyla kullandırır (model keşfi, `model-discovery.ts`).
 *   • Agent, Workflow, Skill: alt ajan ailesi (`SUBAGENT_FAMILY_TOOLS`). Ultracode işi Workflow ve Agent ile kurar,
 *     iş akışı yazım rehberini Skill ile yükler; kod yazan ajana `--plugin-dir` ile bağlanan beceriler de Skill ile koşar.
 * Ad biçimi kurulu CLI'ın (2.1.332) yardım çıktısı, kendi kodu ve belgesiyle doğrulandı. Eski ad `Task` bilerek YOK:
 * belgedeki değişiklik günlüğüne göre 2.1.333–2.1.336 sürümleri `--tools` içinde eski adı görünce başlatmayı durduruyordu.
 * Kapanan ve bir MyCL talimatının dayanmadığı araçlar (oturumlar arası araçlar, araç arama, görev listesi, bulgu raporu,
 * zamanlayıcı, defter düzenleme…) bu listeye EKLENMEZ.
 */
export const LAUNCH_BASE_TOOLS: readonly string[] = [
  "Read",
  "Write",
  "Edit",
  "Bash",
  "Grep",
  "Glob",
  "WebFetch",
  "WebSearch",
  "Agent",
  "Workflow",
  "Skill",
];

/**
 * Prompt 222: alt ajan doğurabilen yerleşik araçlar. Ret listesinde `SUBAGENT_SPAWN_TOOLS` (Agent ya da Task) geçen
 * politika üçünü birden kaybeder: iş akışı alt ajan yönetir, çatallanan beceri alt ajanda koşar. Ret listesine yeni ad
 * YAZILMAZ: CLI'ın tanımadığı bir ret adı bir zamanlar bütün salt okunur çağrıları çökertmişti (bkz. `WRITE_TOOLS`).
 */
export const SUBAGENT_FAMILY_TOOLS: readonly string[] = ["Agent", "Workflow", "Skill"];

/**
 * SAF (prompt 222): politikanın sunulan yerleşik araçları = taban eksi uygulanan ret listesinde ADIYLA geçenler; alt ajanı
 * yasaklayan politikada alt ajan ailesi de düşer. Kapsamlı ret kuralı (`Bash(rm *)`) aracı kapatmaz, yalnız o deseni
 * reddeder; bu yüzden yalnız tam adlar çıkarılır. Sıfır araç politikası boş liste alır.
 */
export function launchToolNames(disallowed: string[] | undefined): string[] {
  const deny = effectiveDisallowedTools(disallowed);
  const forbidsSubagents = SUBAGENT_SPAWN_TOOLS.some((t) => deny.includes(t));
  return LAUNCH_BASE_TOOLS.filter((t) => !deny.includes(t) && !(forbidsSubagents && SUBAGENT_FAMILY_TOOLS.includes(t)));
}

/**
 * SAF: her politikanın `claude` sürecine EK araç bayrakları. Üç başlatıcı da (cli-run, cli-session, codegen/cli-backend)
 * bayrağı yalnız buradan alır.
 *
 * CANLI KANIT (ekransız deneme koşuları 9, 10, 11; 2026-11-27): ilgililik sınıflandırıcısı sıfır araç ret
 * listesiyle koştuğu hâlde `ListAgents`, `ToolSearch`, `SendMessage` araçlarını çağırdı. Ret listesi yalnız
 * adını bildiği yerleşik araçları kapatır; CLI'ın sunduğu öteki yerleşik araçlar ve kullanıcının kendi MCP
 * sunucularının araçları (`mcp__…`) açık kalıyordu (`bypassPermissions`). Prompt 222 (deneme 230 ve 112 projenin izi):
 * aynı açık öteki politikalarda da vardı (Faz 1 ajanı `ListAgents` çağırdı; `ToolSearch` 56, `ReportFindings` 52 kez).
 *   • `--tools`: sıfır araç politikasında `""` (hiçbir yerleşik araç; eskisiyle birebir aynı), öteki politikalarda
 *     `launchToolNames` TEK değerde virgülle (belgedeki biçim; 2.1.333'ten beri birden çok değere bölünmüş liste
 *     başlatmayı durdurabiliyor).
 *   • `--strict-mcp-config`: yalnız `--mcp-config` ile verilen sunucular yüklenir. Kullanıcının `.mcp.json`,
 *     `~/.claude.json`, eklenti sunucuları ve claude.ai bağlayıcıları yüklenmez (kurulu CLI'ın kodu: "MCP servers are
 *     restricted to explicitly passed config"). MyCL'in kendi sunucuları (codebase memory, cognee) `--mcp-config` ile
 *     gelir ve görünür kalır; araç arama listede olmadığı için belgeye göre araçları baştan yüklenir.
 * Danışman aracı (`--advisor`) API'nin koştuğu sunucu aracıdır, `--tools` ona dokunmaz (belge). Ret listesi ikinci kat
 * olarak kalır. Çağıranlar bu bayrakları YAZMAZ; başlatıcılar politikadan türetir.
 */
export function toolLaunchArgs(disallowed: string[] | undefined): string[] {
  if (isZeroToolPolicy(disallowed)) return ["--tools", "", "--strict-mcp-config"];
  return ["--tools", launchToolNames(disallowed).join(","), "--strict-mcp-config"];
}

/**
 * SAF (prompt 223): oto onay listesinin (`--allowedTools`) `claude` sürecine bayrak argümanları. Üç başlatıcı da (cli-run,
 * cli-session, codegen/cli-backend) bayrağı yalnız buradan alır.
 *   • Boş ya da tanımsız liste → `[]`: bayrak eklenmez (eskisi gibi).
 *   • Dolu liste → `["--allowedTools", "Read,Grep,Glob,Bash"]`: adlar aynı sırayla, TEK değerde virgülle. Belgedeki
 *     değişiklik günlüğü (2.1.333): birden çok değerle verilen bazı listelerde başlatma durur, liste tek değere konmalı
 *     (örnek `--allowedTools "Read,Edit,Write"`; hangi listeler, yazmıyor). Kurulu 2.1.332 de tek değeri kabul eder: yardım
 *     çıktısı "Comma or space-separated list", ayrıştırıcısı değeri parantez dışındaki virgül ve boşluklardan böler.
 * Yalın ad olmayan girdi (boş, virgül, boşluk ya da parantez içeren) görünür hatayla durur: tek değerde virgül ve boşluk
 * listeyi böler, sessizce bozuk liste çıkmasın. Bugün hiçbir çağrı desen (`Bash(git log *)`) vermiyor; eklenirse tek değerli
 * yazımın onu taşıyıp taşımadığı o gün belgeden doğrulanır. `--disallowedTools` yazımı BİLEREK değişmedi: asıl engel odur,
 * içinde boşluklu desenler var (`Bash(rm *)`) ve sürüm notu onun için aynı şeyi söylemiyor.
 */
export function allowedToolsArgs(allowed: readonly string[] | undefined): string[] {
  if (!allowed || allowed.length === 0) return [];
  const bad = allowed.filter((t) => t.trim() === "" || /[\s,()]/.test(t));
  if (bad.length > 0) {
    throw new Error(
      `--allowedTools yalnız yalın araç adı alır (virgül, boşluk ya da parantez yok); geçersiz girdi: ${bad
        .map((t) => JSON.stringify(t))
        .join(", ")}`,
    );
  }
  return ["--allowedTools", allowed.join(",")];
}

/**
 * SAF: çağrının istemini veren bayrak. Sıfır araç politikasında `--system-prompt` (Claude Code'un ajan
 * istemi YERİNE), öteki politikalarda `--append-system-prompt` (ajan isteminin sonuna; eskisiyle aynı).
 *
 * CANLI KANIT (ekransız deneme koşuları 6, 7, 13; 2026-11-27): ilgililik sınıflandırıcısı puan yerine
 * "Proje durumunu kontrol edeyim…", "Phase 5'e geçmeli ve todo app'i implementation yapmalıyım" gibi
 * işe girişme metni üretti (yaklaşık on denemenin dördü). İstem ajan isteminin sonuna eklendiği için
 * model kendini kodlama ajanı sanıyordu; yalnız metin işleyen çağrının ajan istemine ihtiyacı yok.
 */
export function systemPromptFlag(disallowed: string[] | undefined): "--system-prompt" | "--append-system-prompt" {
  return isZeroToolPolicy(disallowed) ? "--system-prompt" : "--append-system-prompt";
}

/**
 * SAF: sıfır araç politikalı çağrının `claude` sürecine EK ortam değişkenleri; öteki politikalarda boş.
 * Kullanıcının kişisel ve proje talimat dosyaları (CLAUDE.md, CLAUDE.local.md) ve otomatik hafızası
 * bu çağrılara girmez: puanlayıcı ve özetleyici her makinede aynı davranır. Koşu 6, 7 ve 13'teki
 * yanlış cevapların Türkçe ve "faz" diliyle yazılması kişisel talimat dosyasının girdiğini düşündürüyordu
 * (hipotez; çağrı koşturulmadı).
 *   • `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1`: belgeye göre kullanıcı, proje ve otomatik hafıza dosyalarının
 *     hiçbiri yüklenmez.
 *   • `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`: otomatik hafıza ne yüklenir ne yazılır.
 * `--bare` BİLEREK kullanılmaz: abonelik girişini (OAuth, anahtar zinciri) hiç okumaz. `--setting-sources`
 * kullanılmaz: boş değeri ve talimat dosyalarına etkisi belgede yok.
 */
export function zeroToolLaunchEnv(disallowed: string[] | undefined): Record<string, string> {
  return isZeroToolPolicy(disallowed)
    ? { CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" }
    : {};
}

/**
 * Salt okunur rollerin (Bash açık, yazma araçları yasak) sistem yönergesine eklenen not (2026-11-28, prompt 40).
 * Kum havuzu bu rollerde proje kökünü kabuk yazmasına da kapatır (agent-sandbox `readOnlyProject`); yönerge
 * bunu doğru söyler ki model yazamadığı için düşen bir komutu bulgunun kanıtı sanmasın.
 */
export const READ_ONLY_PROJECT_INSTRUCTION = [
  "## PROJECT IS READ-ONLY FOR YOU",
  "- You may NOT change the project: no file, manifest, lock file or installed package may be modified.",
  "- Do NOT run install / add / update / upgrade commands (npm/pnpm/yarn/bun install, pip install, cargo add, …)",
  "  and do NOT run commands that write into the project (build output, caches, generated files).",
  "- To try a hypothesis that needs writing, work in the OS temp directory ($TMPDIR or /tmp), e.g. copy the",
  "  minimal files there, or point a tool's output/cache directory there.",
  "- A command that fails ONLY because it cannot write inside the project is NOT evidence about the finding —",
  "  the project is write-protected on purpose. Judge from reads, searches and the gate output you were given.",
].join("\n");

/**
 * Aynı kural, çekirdek korumanın OLMADIĞI yol için (API yolunda MyCL'in kendi kabuk aracı kum havuzunda koşmaz;
 * prompt 40 inceleme bulgusu). Yönerge yanlış "yazmaya kapalı" demesin: kural aynı, ama uyum modele kalır.
 */
export const READ_ONLY_PROJECT_INSTRUCTION_UNENFORCED = [
  "## PROJECT IS READ-ONLY FOR YOU (rule — NOT technically enforced on this path, so it is on you)",
  "- You may NOT change the project: no file, manifest, lock file or installed package may be modified.",
  "- Do NOT run install / add / update / upgrade commands (npm/pnpm/yarn/bun install, pip install, cargo add, …)",
  "  and do NOT run commands that write into the project (build output, caches, generated files).",
  "- To try a hypothesis that needs writing, work in the OS temp directory ($TMPDIR or /tmp), e.g. copy the",
  "  minimal files there, or point a tool's output/cache directory there.",
  "- A fix you apply yourself is NOT evidence; judge from reads, searches and the gate output you were given.",
].join("\n");

/**
 * SAF (prompt 52): "uygulamayı MyCL yönetir" yönergesi. Koşu 51'de üç ajan (odaklı düzeltme, hata analizi) nedeni bulmak
 * için sunucuyu kendisi başlattı ve biri süreç öldürdü. Adres biliniyorsa yazılır, bilinmiyorsa cümle adresi atlar.
 */
export function managedAppInstruction(appUrl: string | null, opts: { ownServerAllowed?: boolean } = {}): string {
  return [
    "## THE APP IS MANAGED BY MYCL",
    appUrl ? `- MyCL manages the app and it is running at ${appUrl}.` : "- MyCL manages the app (it starts, stops and restarts it).",
    opts.ownServerAllowed
      ? // Yeniden üretmek için kendi sunucusunu açma yetkisi bilerek verilmiş roller (Faz 0 araştırması, mahkeme:
        // `localBinding`) bu yeteneği korur — yalnız yönetilen uygulamaya dokunmadan (prompt 52 inceleme bulgusu, kural 14).
        "- Do NOT start, stop or restart the MyCL-managed app, and do NOT kill processes (not in the background either). " +
        "If reproducing needs a server, start your own temporary instance on a DIFFERENT port than the app and its " +
        "backend, in the foreground with a time limit (e.g. `timeout 20 <command>`); MyCL closes what is left when your call ends."
      : "- Do NOT start, stop or restart any server, and do NOT kill processes (not in the background either).",
    "- You MAY send HTTP requests to the running app.",
    "- After a change, MyCL restarts the app and measures it.",
  ].join("\n");
}

/**
 * Salt okunur rolün sistem yönergesine kuralı ekle (`enforced:false` → çekirdek korumasız yolun dürüst metni). Ardından
 * yönetilen uygulama yönergesi gelir (adres o anki kayıttan: `process-utils.ts managedAppUrl`).
 */
export function withReadOnlyProject(
  systemPrompt: string,
  opts: { enforced?: boolean; ownServerAllowed?: boolean } = {},
): string {
  const text = opts.enforced === false ? READ_ONLY_PROJECT_INSTRUCTION_UNENFORCED : READ_ONLY_PROJECT_INSTRUCTION;
  return `${systemPrompt}\n\n${text}\n\n${managedAppInstruction(managedAppUrl(), { ownServerAllowed: opts.ownServerAllowed })}`;
}

/**
 * Prompt 219: CLI çağrısının ultracode ayarı ve efor bayrağı — üç çalıştırıcının (tek atış `cli-run.ts`, oturum `cli-session.ts`,
 * kod yazan arka uç `codegen/cli-backend.ts`) TEK kaynağı. Genel efor `ultracode` (eski yol, aynen): ultracode `--settings`
 * içinde, `--effort` YOK. Öteki eforlarda `--effort <düzey>` bugünkü gibi verilir; sınıf ultracode'u bu çağrıya verildiyse
 * (`tierUltracode`) yanına `--settings` içinde ultracode eklenir ve efor bayrağı korunur (Claude Code belgesi: ultracode ayarı
 * eforu değiştirmez; yalnız `--effort ultracode` bayrağı eforu xhigh yapar).
 */
export function cliUltracodeAndEffort(
  effort: string | undefined,
  tierUltracode: boolean,
): { ultracode: boolean; effortArgs: string[] } {
  if (effort === "ultracode") return { ultracode: true, effortArgs: [] };
  return { ultracode: tierUltracode, effortArgs: effort ? ["--effort", effort] : [] };
}

/** Prompt 219 (D): CLI çağrısını kuran çalıştırıcı. */
export type CliRunnerKind = "single-shot" | "session" | "codegen";

/**
 * Prompt 219 (D, "kapılar kör olmasın"): sınıf ultracode'u bu çağrıya verilebilir mi. Ultracode açıkken ajan işi arka planda
 * koşan bir iş akışına (Workflow aracı ve onun alt ajanları) devredebilir; kapı o işi göremiyorsa ultracode VERİLMEZ:
 *  - kod yazan arka uç: yazma kanıtı (`code-edit`, `tdd-*-write`, `ui-file-write`) ve ret kayıtları ajanın akıştaki KENDİ araç
 *    olaylarından okunur. Claude Code belgesine göre akışa yalnız Agent aracıyla ve çatallanan beceriyle başlayan alt ajanların
 *    olayları düşer; iş akışı ajanları o listede yok → kapı yazılanı göremezdi.
 *  - tek atışlık çağrı: çağrı ilk sonuç olayında biter ve süreç grubu `RESULT_GRACE_MS` sonra kapanır (prompt 51). Belgeye
 *    göre `-p` koşusu arka plandaki iş akışını ilk sonuçtan SONRA bekler ve ek bir tur atar → iş akışı yarıda kesilir, kapı
 *    iş akışı bitmeden yazılmış cevabı ölçerdi.
 *  - araç politikası alt ajanı yasaklayan çağrı (Agent ya da Task ret listesinde: salt okunur, saf akıl yürütme ve araçsız
 *    politikalar, politika verilmeyen çağrı dahil): o çağrı türü alt ajansız tanımlıdır (bu dosyanın başı); ultracode'un işi
 *    alt ajan yönetmektir.
 * Kalan: süreç kapanana kadar bekleyen oturum çalıştırıcısı + alt ajana izin veren politika — bugün yalnız Faz 3 (brief),
 * Faz 4 (spec) ve Faz 7 (veritabanı tasarımı) ajanı (`base/production-schema-cli-backend.ts`); çıktısı metnin son bloğundan okunur.
 */
export function tierUltracodeAllowed(runner: CliRunnerKind, disallowed: string[] | undefined): boolean {
  if (runner !== "session") return false;
  const deny = effectiveDisallowedTools(disallowed);
  return !SUBAGENT_SPAWN_TOOLS.some((t) => deny.includes(t));
}
