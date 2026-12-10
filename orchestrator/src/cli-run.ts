// cli-run — genel, tek-atışlık `claude` CLI çalıştırıcı (abonelik auth).
//
// v15.8 (2026-05-31): translator + orchestrator rolleri "cli" backend'inde bunu
// kullanır. codegen'in CliCodegenBackend'i kendi UI-stream'li loop'unu kullanır;
// bu helper UI-panel/observer KÖPRÜSÜ OLMADAN sadece sonucu (metin + tool_use'lar
// + turn/hata) toplar. API key ENJEKTE EDİLMEZ → kurulu abonelik (oauthAccount).

import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { guardSandboxOrWarn, readOnlyCapsFor, sandboxSettingsArgs, type SandboxCaps } from "./agent-sandbox.js";
import {
  overlaySettingsFor,
  sandboxOverlayArg,
  verifyOverlayCanary,
  type OverlayInjection,
} from "./gate-overlay/enforce.js";
import type { PhaseId } from "./types.js";
import { waitIfPaused } from "./pause.js";
import {
  noteRateLimitEvent,
  noteCliRateLimitError,
  finalizeCliRateLimit,
  detectCliRateLimit,
  type RateLimitInfo,
} from "./cli-rate-limit.js";
import { claudeSpawnEnv, RESULT_GRACE_MS, resolveClaudePath, warnGroupCloseResult } from "./codegen/cli-backend.js";
import { shouldFolderGuard, wrapReadOnlyClaude } from "./claude-folder-guard.js";
import { extractTokenUsage, type TokenUsage } from "./cli-json.js";
import { recordTokenUsage } from "./ipc.js";
import { log } from "./logger.js";
import { CLI_THINKING_DISPLAY_ARGS, modelCallLog } from "./agent-trace.js";
import { beginAgentProcessRun, killProcessGroupCounted, killProcessTree } from "./dev-server-launcher.js";
import {
  allowedToolsArgs,
  cliUltracodeAndEffort,
  effectiveDisallowedTools,
  isZeroToolPolicy,
  policyAllowsBash,
  systemPromptFlag,
  tierUltracodeAllowed,
  toolLaunchArgs,
  zeroToolLaunchEnv,
} from "./tool-policy.js";

export interface CliRunOpts {
  systemPrompt: string;
  userMessage: string;
  modelId: string;
  /** claude'un çalışacağı dizin (read-only roller için zararsız). */
  cwd: string;
  /** İzinli built-in tool'lar (örn. ["Read","Grep","Bash","Glob"]). Boş/undefined → araç bayrağı yok. */
  allowedTools?: string[];
  /**
   * Reddedilen tool kalıpları (örn. ["Write","Edit","Bash(rm *)"]) — ZORUNLU: `bypassPermissions`
   * altında tek gerçek engel budur (bkz. tool-policy.ts). Her çağrı politikasını açıkça yazar; girdisi
   * zaten prompt'ta olan çağrı `ZERO_TOOLS_DISALLOWED` verir. Tipin göremediği bir yoldan `undefined`
   * gelirse çağrı tam yetkiyle DEĞİL araçsız koşar (tool-policy.effectiveDisallowedTools).
   * Asıl engel izin listesidir: `--tools <taban eksi ret listesi>` (sıfır araçta `""`) + `--strict-mcp-config`
   * (tool-policy.toolLaunchArgs, prompt 222); ret listesi ikinci kattır.
   */
  disallowedTools: string[];
  /** Genel efor "ultracode" → yalnız --settings (eski yol); diğerleri → --effort. Tek kaynak: tool-policy.cliUltracodeAndEffort. */
  effort?: string;
  /**
   * Prompt 219: çağrının GERÇEKTEN koştuğu modelin sınıf ultracode anahtarı (`config.tierUltracodeForModel`; prompt 215'in dengeli
   * modelle yinelemesi dahil). Tek atışlık çağrıya VERİLMEZ (`tool-policy.tierUltracodeAllowed`): çağrı ilk sonuçta kapanır,
   * arka plandaki iş akışı yarıda kalırdı. Verilmezse ya da kapalıysa argv bugünküyle birebir aynı.
   */
  tierUltracode?: boolean;
  /** Advisor (YZLLM 2026-07-11): verilirse `--advisor <modelId>` — executor karar anlarında bu güçlü modele danışır.
   *  Çağıran `resolveAdvisorModel(config, modelId, role)` ile çözer (gate'ler orada; null → bayrak eklenmez). */
  advisorModel?: string;
  maxBudgetUsd?: number;
  /** IDLE-timeout: bu süre HİÇ çıktı gelmezse öldür (her olayda sıfırlanır). */
  timeoutMs?: number;
  /** WALL-CLOCK cap: tek çağrı toplam-süre tavanı (olaylarla SIFIRLANMAZ); runaway keser.
   *  Verilmezse WALL_CLOCK_MAX_MS. <=0 → kapalı. */
  wallClockMs?: number;
  /** Assistant metin parçaları geldikçe (UI stream köprüsü). */
  onText?: (text: string) => void;
  /** Her tool_use için (review-yoğun fazların aktivitesini yüzeye çıkarır). */
  observer?: (toolUse: { name: string; input: Record<string, unknown> }) => void;
  /**
   * v15.13: claudeSpawnEnv ÜSTÜNE eklenecek ekstra env değişkenleri (örn. Agent Teams /
   * Workflow flag'leri: CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS, CLAUDE_CODE_WORKFLOWS). MyCL
   * tarafından enjekte edilir (process.env'den değil) → safe-env filtresi etkilemez. Yalnız
   * ilgili çağrıda set edilir → diğer çağrıların davranışı değişmez.
   */
  extraEnv?: Record<string, string>;
  /**
   * macOS klasör-guard override. Verilmezse otomatik: Bash tool'u yoksa SAR (read-only), varsa SARMA
   * (nesting riski). Açıkça `false` → asla sarma; `true` → her zaman sar (yalnız darwin + flag açık).
   */
  folderGuard?: boolean;
  /** 🧾 AYRI SÜREÇ (2026-07-19): true → token kullanımı session toplamına yazılır ama aktif faz maliyet
   *  kovasına/ajan atfına EKLENMEZ (özet koşan iterasyonun muhasebesini kirletmesin). */
  sideTask?: boolean;
  /** Kum havuzu EK yetenekleri (2026-07-30): yalnız gerçekten sunucu açması gereken roller (müfettiş
   *  repro'su, Faz 0 hata ayıklama) verir. Verilmezse hiçbir ek yetenek yok — ayar eski haliyle aynı. */
  sandboxCaps?: SandboxCaps;
  /**
   * İTERASYON GATE ZORLAMASI (Faz C). Verilirse bu çağrıya overlay kancaları enjekte edilir ve
   * dönüşte kanarya denetlenir; değeri denetim kaydının fazıdır.
   *
   * YALNIZ iterasyon içinde koşan YAZMA YETENEKLİ çağrılar verir (Faz 5 görsel tasarım ajanı,
   * Faz 8 düşman testi). Salt-okunur roller (çevirmen, müfettiş, plan modu, keşif, sınıflandırıcı)
   * VERMEZ: yazma araçları deny-list'te olduğu için kanca hiç tetiklenmez, ama argv değişir
   * ve gereksiz bir başarısızlık yolu (kanarya) açılırdı — davranış regresyonu (KATI #14).
   * (2026-11-27: sınıflandırıcı için "deny-list'te" iddiası o güne kadar YANLIŞTI — çağrı hiç liste
   * vermiyordu. Artık `disallowedTools` zorunlu ve verilmeyen çağrı araçsız sayılıyor.)
   */
  gateOverlayPhase?: PhaseId;
}

export interface CliRunResult {
  ok: boolean;
  /** Birleştirilmiş assistant metni (tool_use bloklar hariç). */
  text: string;
  toolUses: Array<{ name: string; input: Record<string, unknown> }>;
  turns: number;
  error?: string;
  /** result olayından alınan token kullanımı (faz-başına maliyet raporu için). */
  usage?: TokenUsage;
  /** Prompt 192: çağrı toplam süre tavanında (`wallClockMs`) kesildi. Yalnız bu durumda konur; çağıran nedeni hata metninden ayıklamaz. */
  wallClockExceeded?: true;
}

/** Prompt 190: iz satırındaki Bash komutu sınırları (yalnız gözlem; hiçbir karar ya da kapı okumaz). */
export const BASH_TRACE_MAX_COMMANDS = 30;
export const BASH_TRACE_MAX_CHARS = 200;

/** SAF (prompt 190): araç kullanımlarından Bash komut metinleri, sırayla. Bash dışı araçlar ve komut metni olmayan girdiler süzülür. */
export function bashCommandsOf(uses: ReadonlyArray<{ name: string; input?: unknown }> | undefined): string[] {
  const out: string[] = [];
  for (const u of uses ?? []) {
    if (u?.name !== "Bash") continue;
    const c = (u.input as { command?: unknown } | undefined)?.command;
    if (typeof c === "string") out.push(c);
  }
  return out;
}

/**
 * SAF (prompt 190, deneme 163): bir ajan çağrısının Bash komutlarının iz özeti. Faz 9 bulucularının, çürütücülerin ve bağımsız
 * düşman testi yazarının ne koşturduğu hiçbir kayıtta yoktu (çağrılar `--no-session-persistence` ile koşar; iz yalnız başladı ve
 * bitti satırını tutuyordu). İlk 30 komut, her biri en çok 200 karakter (kesilen `…` ile biter); fazlası yalnız sayı (`more`).
 * Kısaltma yalnız burada; üç çağrı yeri bunu kullanır. Sonuç yalnız iz kaydına (`log.info`) gider, denetim kaydına değil.
 */
export function bashCommandTrace(commands: readonly string[]): { commands: string[]; more: number } {
  return {
    commands: commands
      .slice(0, BASH_TRACE_MAX_COMMANDS)
      .map((c) => (c.length > BASH_TRACE_MAX_CHARS ? `${c.slice(0, BASH_TRACE_MAX_CHARS - 1)}…` : c)),
    more: Math.max(0, commands.length - BASH_TRACE_MAX_COMMANDS),
  };
}

// IDLE timeout: YZLLM 2026-06-12 — 0 (sınırsız) idi ama çıktı-üretmeyen hung claude SONSUZ takılıyordu (Faz 9
// 18+ dk). İdle = ÇIKTI YOKLUĞU; 10 dk TAM SESSİZ = gerçek hang/deadlock → öldür. Aktif iş (thinking/tool çıktısı)
// idle'ı sıfırlar → yavaş-ama-aktif iş ÖLMEZ. Uzun Bash tool'u (npm test/install) 10 dk'yı genelde aşmaz; aşan = stuck.
const DEFAULT_TIMEOUT_MS = 600_000; // 10 dk hiç çıktı yok → hung → öldür
// WALL-CLOCK tavanı (YZLLM 2026-06-13): tek claude çağrısı en fazla bu kadar; olaylarla sıfırlanmaz.
// idle-timer "sürekli akıtan ama bitmeyen" runaway'i kaçırıyordu (Faz 5 rung'ları 133 dk). 30 dk tavan.
const WALL_CLOCK_MAX_MS = 1_800_000; // 30 dk

/** Dışa açık: argv'nin araç politikası testle korunur (test/cli-tool-policy.test.ts). */
export function buildCliRunArgs(opts: CliRunOpts, overlay: OverlayInjection | null): string[] {
  const args: string[] = [
    "-p",
    opts.userMessage,
    // Sıfır araç politikası → `--system-prompt` (ajan istemi yerine); öteki politikalarda eskisi gibi ek.
    systemPromptFlag(opts.disallowedTools),
    opts.systemPrompt,
    "--model",
    opts.modelId,
    "--output-format",
    "stream-json",
    "--verbose",
    // v15.10: partial mesajlar — uzun thinking/sentez idle-kill olmasın (stdout
    // canlılığı). Bkz cli-session.ts aynı gerekçe.
    "--include-partial-messages",
    // v15.14 (YZLLM canlı-test 0620): acceptEdits Bash izin-prompt'unu önlemiyordu →
    // borulu/bileşik Bash non-interaktif modda asılıyordu. bypassPermissions prompt'u
    // kaldırır; tehlikeli-Bash deny baseline'ı (aşağıda) korunur. Bkz cli-backend/cli-session.
    "--permission-mode",
    "bypassPermissions",
    "--add-dir",
    opts.cwd,
    "--no-session-persistence",
  ];
  // Advisor (YZLLM 2026-07-11): karar anlarında güçlü danışmana danış. Çağıran gate'leri geçmişse (resolveAdvisorModel)
  // dolu gelir; yoksa bayrak eklenmez → davranış aynı. (claude ≥ v2.1.98 gerektirir; sürüm gate'i çağırıda.)
  if (opts.advisorModel) {
    args.push("--advisor", opts.advisorModel);
  }
  // Prompt 223: oto onay listesi TEK değerde virgülle (2.1.333'ten beri birden çok değerle verilen bazı listeler başlatmayı
  // durduruyor); boş ya da tanımsız listede bayrak yok; yalın ad olmayan girdi görünür hatayla durur (eskiden `join(" ")`
  // boşluklu desenleri bozuyordu). Üç başlatıcı da tool-policy.allowedToolsArgs'tan alır.
  args.push(...allowedToolsArgs(opts.allowedTools));
  // bypassPermissions ile: tehlikeli-Bash baseline'ı HER ZAMAN ekle (rm/sudo/git-push/chmod/
  // publish deny — mode'dan önce değerlendirilir → bloklu kalır). READ_ONLY fazları Bash'i
  // rm-deny'siz açıyordu; baseline o boşluğu kapatır. Bkz tool-policy.withDangerousBashDeny.
  // Politika verilmediyse (undefined) çağrı ARAÇSIZ sayılır — tam yetkiyle koşamaz.
  args.push("--disallowedTools", ...effectiveDisallowedTools(opts.disallowedTools));
  // Prompt 222: sunulan yerleşik araçlar izin listesinden (`--tools`, sıfır araçta `""`) ve yalnız açıkça verilen MCP
  // sunucuları (`--strict-mcp-config`); ret listesi ikinci kat. Üç başlatıcı da tool-policy.toolLaunchArgs'tan alır.
  args.push(...toolLaunchArgs(opts.disallowedTools));
  if (opts.maxBudgetUsd !== undefined) {
    args.push("--max-budget-usd", String(opts.maxBudgetUsd));
  }
  // Prompt 219: ultracode ve efor bayrağı üç çalıştırıcıyla aynı kaynaktan; sınıf ultracode'u tek atışlık çağrıya verilmez.
  const uc = cliUltracodeAndEffort(
    opts.effort,
    opts.tierUltracode === true && tierUltracodeAllowed("single-shot", opts.disallowedTools),
  );
  // v15.11 GÜVENLİK: --settings ile sandbox (+ ultracode) — ajanı opts.cwd'ye hapset.
  // sandboxCaps verilmezse (rollerin çoğu) üretilen ayar eski davranışla BİREBİR aynı.
  // overlay null (salt-okunur roller) → `hooks` anahtarı da yazılmaz, argv birebir eski.
  args.push(
    ...sandboxSettingsArgs(
      opts.cwd,
      uc.ultracode,
      // Salt okunur araç politikası → proje kabuk yazmasına da kapalı (prompt 40; tek karar noktası readOnlyCapsFor).
      readOnlyCapsFor(opts.disallowedTools, opts.sandboxCaps),
      sandboxOverlayArg(overlay),
    ),
  );
  // Prompt 197: düşünce özeti iz kaydı için istenir (yalnız görünürlük; üç çalıştırıcı aynı kaynaktan).
  args.push(...CLI_THINKING_DISPLAY_ARGS);
  args.push(...uc.effortArgs);
  return args;
}

/** Tamamlanma nedeni (iz kaydı; prompt 51). */
export type CliCompletion = "result" | "close" | "idle" | "wall" | "spawn-error";

/**
 * `claude` CLI'ı tek-atışta çalıştırır, tüm assistant metnini + tool_use'ları toplar.
 * Hata/timeout durumunda `{ ok:false, error }` döner — caller SDK'ya düşebilir.
 */
export async function runClaudeCli(opts: CliRunOpts): Promise<CliRunResult> {
  await waitIfPaused(); // Duraklat denetimi: yeni LLM çağrısı SINIRI (in-flight beklemez).
  // v15.11 GÜVENLİK: spawn-öncesi sandbox kapısı (enforce + sandbox yok → çalıştırma).
  if (!guardSandboxOrWarn()) {
    return Promise.resolve({
      ok: false,
      text: "",
      toolUses: [],
      turns: 0,
      error: "sandbox kurulamadı (policy=enforce) — ajan çalıştırılmadı",
    });
  }
  // İterasyon gate kancaları: yalnız açıkça isteyen (yazma yetenekli) çağrılar için.
  const overlay =
    opts.gateOverlayPhase !== undefined
      ? await overlaySettingsFor({ projectRoot: opts.cwd, phase: opts.gateOverlayPhase })
      : null;
  // Tip bunu zorunlu kılar; yine de `undefined` geldiyse (cast, düz JS) SESSİZ kalma (KATI #4):
  // çağrı araçsız koşacak, araca ihtiyacı olan bir rol bunu izden görebilsin.
  if (opts.disallowedTools === undefined) {
    log.warn("cli-run", "araç politikası verilmedi — çağrı araçsız koşuyor (ZERO_TOOLS_DISALLOWED)", {
      model: opts.modelId,
    });
  }
  const args = buildCliRunArgs(opts, overlay);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  // Prompt 196: girdi ve düşünceler iz kaydına (agent-trace.modelCallLog; dört çağrı yolu aynı kaydı yazar).
  const callLog = modelCallLog({
    source: "cli-run",
    model: opts.modelId,
    effort: opts.effort,
    system: opts.systemPrompt,
    user: opts.userMessage,
  });

  const result = await new Promise<CliRunResult>((resolve) => {
    let settled = false;
    const texts: string[] = [];
    const toolUses: CliRunResult["toolUses"] = [];
    let turns = 0;
    let resultIsError = false;
    let resultSeen = false;
    let resultErrorText = "";
    let stderrTail = "";
    let usage: TokenUsage | undefined;

    // Mutlak yol + zenginleştirilmiş PATH — minimal PATH'te bare "claude" ENOENT.
    const claudeBin = resolveClaudePath() ?? "claude";
    // macOS klasör-guard (TCC izin penceresini kaynağında kes): karar shouldFolderGuard'da (saf+test'li)
    // — Bash tool'u OLMAYAN read-only çağrılar sandbox-exec ile sarılır, Bash'liler sarılmaz (nesting).
    const spawnCmd = shouldFolderGuard(opts)
      ? wrapReadOnlyClaude(claudeBin, args)
      : { cmd: claudeBin, args };
    const child = spawn(spawnCmd.cmd, spawnCmd.args, {
      cwd: opts.cwd,
      // API key YOK → abonelik; PATH zenginleştirilir. extraEnv (varsa) ÜSTE eklenir
      // (Agent Teams/Workflow flag'leri için; yoksa davranış birebir korunur).
      // Sıfır araç politikası → talimat dosyaları ve otomatik hafıza kapalı (en sonda: üstüne yazılamaz).
      // Öteki politikalarda boş: ortam eskisiyle aynı içerikte.
      env: { ...claudeSpawnEnv(), ...(opts.extraEnv ?? {}), ...zeroToolLaunchEnv(opts.disallowedTools) },
      stdio: ["ignore", "pipe", "pipe"],
      // 2026-11-29 (prompt 51): grup lideri → claude ve aynı gruptaki alt süreçleri çağrıyla birlikte kapatılır
      // (`killProcessTree(-pid)`; codegen/cli-backend.ts ile aynı desen). Prompt 136 düzeltmesi: Claude Code'un Bash aracı her
      // komutu KENDİ oturumunda koşturur (ölçüldü), ajanın arka plana attığı sunucu claude'un grubunda KALMAZ → çağrı bitince
      // projede kalan artık dinleyiciler ayrıca süpürülür (`beginAgentProcessRun`, dev-server-launcher.ts).
      detached: true,
    });
    // Prompt 136: yalnız Bash'i olan çağrı süreç başlatabilir → süpürme yalnız onlarda (araçsız/salt akıl yürütme çağrıları
    // tarafsız klasörde de koşar; orada süpürme anlamsız ve tehlikeli olurdu).
    const endAgentRun = policyAllowsBash(opts.disallowedTools) ? beginAgentProcessRun(opts.cwd) : () => {};

    let timer: ReturnType<typeof setTimeout>;
    let wallTimer: ReturnType<typeof setTimeout> | undefined;
    let graceTimer: ReturnType<typeof setTimeout> | undefined;
    // Sonuçtan sonra grubu MyCL kapatıyor: o kapatmanın doğurduğu `close` (sinyal, code=null) çağrıyı hata diye BİTİRMEZ;
    // hüküm sonuç olayındandır (prompt 51 inceleme bulgusu: yarışta başarılı sonuç "exit=null" hatasına dönüyordu).
    let closingAfterResult = false;
    const done = (r: CliRunResult, completion: CliCompletion, extra: Record<string, unknown> = {}): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (wallTimer) clearTimeout(wallTimer);
      if (graceTimer) clearTimeout(graceTimer);
      // Grubu kapat (artık yalnız claude değil, ajanın bıraktığı alt süreçler de); sonuç yolu bunu sayarak zaten yaptı.
      if (child.pid) killProcessTree(child.pid);
      endAgentRun(); // prompt 136: grubun dışında kalan artık dinleyiciler (son ajan bitince süpürülür)
      callLog.end(); // prompt 196: düşünce gelmediyse nedeni
      log.info("cli-run", "call completed", { completion, model: opts.modelId, ok: r.ok, turns: r.turns, ...extra });
      resolve(r);
    };

    // IDLE-bazlı: her çıktı satırında sıfırlanır → uzun ama aktif tur öldürülmez.
    const resetTimer = (): void => {
      clearTimeout(timer);
      if (timeoutMs <= 0) return; // sınırsız (YZLLM): idle-kill kapalı
      timer = setTimeout(() => {
        log.warn("cli-run", "idle timeout — killing claude", { timeoutMs });
        done({ ok: false, text: texts.join(""), toolUses, turns, usage, error: `cli idle timeout ${timeoutMs}ms` }, "idle");
      }, timeoutMs);
    };
    resetTimer();

    // WALL-CLOCK cap (YZLLM 2026-06-13): idle-timer çıktı geldikçe sıfırlanır → sürekli
    // thinking/tool akıtan ama ASLA bitmeyen çağrı (Faz 5 rung'ları 133 dk) idle-out olmaz.
    // Bu sabit tavan spawn'da bir kez kurulur, sıfırlanmaz → runaway'i keser.
    const wallClockMs = opts.wallClockMs ?? WALL_CLOCK_MAX_MS;
    if (wallClockMs > 0) {
      wallTimer = setTimeout(() => {
        log.warn("cli-run", "WALL-CLOCK cap — killing claude (runaway/sonsuz-döngü)", {
          wallClockMs,
          model: opts.modelId,
          toolUsesSoFar: toolUses.length,
        });
        done({ ok: false, text: texts.join(""), toolUses, turns, usage, error: `cli wall-clock cap ${wallClockMs}ms aşıldı (olası sonsuz-döngü)`, wallClockExceeded: true }, "wall");
      }, wallClockMs);
    }

    const rl = createInterface({ input: child.stdout! });
    rl.on("line", (line) => {
      // İlk sonuçtan sonra gelen satırlar (arka plan görevi bitince atılan ek tur, ikinci sonuç) çağrının parçası DEĞİL:
      // ilk sonuç döner, kullanım iki kez sayılmaz (prompt 51).
      if (resultSeen) return;
      resetTimer();
      const trimmed = line.trim();
      if (!trimmed) return;
      let ev: Record<string, unknown>;
      try {
        ev = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        return; // NDJSON olmayan satır (banner) — atla
      }
      const type = ev.type;
      if (type === "rate_limit_event") {
        // v15.12 Auto Mode: abonelik usage-limit + resetsAt sinyali.
        noteRateLimitEvent(ev.rate_limit_info as RateLimitInfo | undefined);
      } else if (type === "assistant") {
        const msg = ev.message as { content?: unknown[] } | undefined;
        for (const block of Array.isArray(msg?.content) ? msg!.content : []) {
          const b = block as Record<string, unknown>;
          if (b.type === "text" && typeof b.text === "string") {
            texts.push(b.text);
            opts.onText?.(b.text);
          } else if (b.type === "tool_use") {
            const tu = {
              name: String(b.name ?? ""),
              input: (b.input as Record<string, unknown>) ?? {},
            };
            toolUses.push(tu);
            opts.observer?.(tu);
          } else {
            callLog.block(b); // prompt 196: düşünce blokları iz kaydına (öteki türler yok sayılır)
          }
        }
      } else if (type === "result") {
        resultSeen = true;
        resultIsError = ev.is_error === true || ev.subtype === "error";
        if (resultIsError) resultErrorText = String(ev.result ?? ev.error ?? "");
        if (typeof ev.num_turns === "number") turns = ev.num_turns;
        const u = extractTokenUsage(ev.usage); // tek kaynak: cli-json.ts (4× kopya kaldırıldı)
        if (u) {
          usage = u;
          // F1: faz-maliyet kovasını CLI modunda da doldur (eskiden yalnız API yolu
          // doldururdu → CLI'da panel boştu) + gerçek $ + model. Aktif kova yoksa no-op.
          const costUsd = typeof ev.total_cost_usd === "number" ? ev.total_cost_usd : undefined;
          recordTokenUsage(
            { ...u, total_cost_usd: costUsd, model: opts.modelId },
            { sideTask: opts.sideTask },
          );
        }
        // Sonuç olayı çağrının sonudur (prompt 51): süreç kısa pay içinde kendiliğinden kapanmazsa grubu kapat ve
        // ilk sonuçla tamamla. Kapanırsa (normal durum) `close` dalı bugünkü gibi sonuçlandırır.
        graceTimer = setTimeout(() => {
          void (async () => {
            if (settled || !child.pid) return;
            closingAfterResult = true;
            const killed = await killProcessGroupCounted(child.pid);
            if (settled) return;
            warnGroupCloseResult(killed, child.pid, "cli-run");
            finalize(null, "result", {
              exitedAfterResult: false,
              processesBefore: killed.before,
              processesRemaining: killed.remaining,
            });
          })();
        }, RESULT_GRACE_MS);
      }
    });

    child.stderr!.on("data", (chunk: Buffer) => {
      // idle timer'ı SIFIRLAMA — stderr gürültüsü stdout-hang'i maskelemesin.
      stderrTail = (stderrTail + chunk.toString()).slice(-2000);
    });

    child.on("error", (err) => {
      done({ ok: false, text: texts.join(""), toolUses, turns, error: `spawn failed: ${String(err)}` }, "spawn-error");
    });

    // Sonuçlandırma: süreç kapandı (`close`, çıkış kodu) ya da sonuç olayından sonra MyCL kapattı (`result`).
    const finalize = (
      code: number | null,
      completion: "close" | "result",
      extra: Record<string, unknown> = {},
    ): void => {
      if (settled) return;
      // Sonuçtan sonra MyCL kapattıysa çıkış kodu yoktur: hüküm sonuç olayından (is_error). Hata metni çıkış kodu
      // çapasını korur ("claude exit=1 …": oran sınırı tanıyıcısı bu çapayı arar; gerçek CLI hata sonucunda 1 ile çıkar).
      const byResult = completion === "result";
      const ok = byResult ? resultSeen && !resultIsError : code === 0 && (!resultSeen || !resultIsError);
      const exitLabel = byResult ? "1 (result is_error; process group closed by MyCL)" : String(code);
      // Auto Mode: hata abonelik usage/rate-limit imzası taşıyorsa CLI'yi limitli işaretle
      // (rate_limit_event GELMEYEN hata-yolu için) → backendForRole "auto" API'ye düşebilsin.
      if (!ok) {
        const rl = detectCliRateLimit(`${resultErrorText} ${stderrTail}`);
        if (rl) noteCliRateLimitError(rl);
      }
      // YZLLM 2026-06-11 "denesin zaten çalışacak": kararı çağrı SONUCUNA göre ver (başardıysa limitleme + temizle;
      // gerçekten başarısız + blocked-event görülmüşse API'ye geç).
      finalizeCliRateLimit(ok);
      // YZLLM 2026-06-17: 529 "Overloaded" claude exit-kodunu 1 yapıyor ama gerçek mesaj STDOUT/text'te
      // ("API Error: 529 Overloaded"), STDERR'de değil → `error` 529 içermiyordu → failPhase'in 529-branch'i
      // eşleşmiyor → debug 3 dk boşa araştırıyordu. Transient imzayı text/result'tan `error`'a TAŞI ki
      // failPhase doğru ele alsın (oto-çözüm/debug yerine "API yoğun, bekle + Çalıştır").
      const fullText = texts.join("");
      const transientHint = /529|Overloaded|overloaded_error/i.test(`${fullText} ${stderrTail} ${resultErrorText}`)
        ? " :: API 529 Overloaded (transient — geçici sunucu yükü)"
        : "";
      done({
        ok,
        text: fullText,
        toolUses,
        turns,
        usage,
        // resultErrorText (result event — account/kredi hatası BURADA) + stderrTail; isApiAccountError görsün.
        error: ok
          ? undefined
          : `claude exit=${exitLabel}` +
            (resultErrorText ? ` :: ${resultErrorText.slice(0, 300)}` : "") +
            (stderrTail ? ` :: ${stderrTail.slice(0, 300)}` : "") +
            transientHint,
      }, completion, extra);
    };

    child.on("close", (code) => {
      if (closingAfterResult) return; // MyCL'in kendi kapatması → sonuç yolu sonuçlandırır
      finalize(code, "close", resultSeen ? { exitedAfterResult: true } : {});
    });
  });

  // GÖRÜNÜRLÜK (2026-11-27, deneme koşusu 6): araçsız koşan bir çağrıda model yine de araç çağırdıysa
  // izde görünsün. Koşular 9-11'de bu satır ret listesinde OLMAYAN araçları gösterdi (`ListAgents`,
  // `ToolSearch`, `SendMessage`): o çağrılar reddedilmemişti. Artık bu çağrılar `--tools ""` ve
  // `--strict-mcp-config` ile başlıyor; satır yine düşerse süreçte hâlâ bir araç sunuluyor demektir.
  // Yalnız iz satırı: sonucu değiştirmez, çağıranın akışı aynı kalır.
  if (result.toolUses.length > 0) {
    if (isZeroToolPolicy(opts.disallowedTools)) {
      log.warn("cli-run", "araçsız çağrıda model araç çağırmayı denedi", {
        model: opts.modelId,
        attempts: result.toolUses.length,
        tools: [...new Set(result.toolUses.map((t) => t.name))].slice(0, 5),
      });
    }
  }

  // KANARYA: kanca enjekte edildiyse SessionStart işareti gelmiş olmalı. Gelmediyse bu koşu
  // gate'siz koşmuştur → sonucu başarısız say (sahte yeşil yasak). Kanca yoksa kontrol de yok.
  if (overlay) {
    const canaryError = await verifyOverlayCanary(overlay);
    if (canaryError) {
      return {
        ...result,
        ok: false,
        error: result.error ? `${result.error} :: ${canaryError}` : canaryError,
      };
    }
  }
  return result;
}
