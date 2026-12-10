// cli-session — resume-yetenekli `claude` CLI çalıştırıcı (interaktif fazlar için).
//
// runClaudeCli tek-atıştır (--no-session-persistence). Faz-ortası askq gereken
// fazlar (qa-askq, production-schema approval, Faz 0 D2) için: ilk tur --session-id
// <uuid> ile başlatılır, ajan soru yazıp bitince MyCL kullanıcıya sorar, cevabı
// --resume <uuid> ile aynı oturuma geri besler. Her tur ayrı process (hata
// izolasyonu); oturum bağlamı claude'un kendi disk oturumunda taşınır.
//
// Abonelik: API key ENJEKTE EDİLMEZ (claudeSpawnEnv). cli-run.ts ile aynı parse;
// ek olarak onText (UI stream köprüsü) + observer (Faz 8 tool_use) callback'leri.

import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { mainAgentLanguageReminder } from "./agent-language.js";
import { guardSandboxOrWarn, readOnlyCapsFor, sandboxSettingsArgs } from "./agent-sandbox.js";
import {
  overlaySettingsFor,
  sandboxOverlayArg,
  verifyOverlayCanary,
  type OverlayInjection,
} from "./gate-overlay/enforce.js";
import type { PhaseId } from "./types.js";
import {
  noteRateLimitEvent,
  noteCliRateLimitError,
  finalizeCliRateLimit,
  detectCliRateLimit,
  type RateLimitInfo,
} from "./cli-rate-limit.js";
import { claudeSpawnEnv, resolveClaudePath } from "./codegen/cli-backend.js";
import { shouldFolderGuard, wrapReadOnlyClaude } from "./claude-folder-guard.js";
import { extractTokenUsage, type TokenUsage } from "./cli-json.js";
import { recordTokenUsage } from "./ipc.js";
import { log } from "./logger.js";
import { CLI_THINKING_DISPLAY_ARGS, modelCallLog } from "./agent-trace.js";
import {
  allowedToolsArgs,
  cliUltracodeAndEffort,
  effectiveDisallowedTools,
  policyAllowsBash,
  systemPromptFlag,
  tierUltracodeAllowed,
  toolLaunchArgs,
  zeroToolLaunchEnv,
} from "./tool-policy.js";
import { beginAgentProcessRun } from "./dev-server-launcher.js";

export interface CliSessionTurnOpts {
  /** Sabit oturum kimliği (faz-instance başına bir uuid, tüm turlar aynı). */
  sessionId: string;
  /** İlk tur false (--session-id); sonraki turlar true (--resume). */
  resume: boolean;
  /** İlk tur: görev metni; sonraki turlar: askq cevabı (EN). */
  userMessage: string;
  /** Sadece ilk turda geçer: `--append-system-prompt` ile; sıfır araç politikasında `--system-prompt` ile (bkz. tool-policy systemPromptFlag). */
  systemPrompt?: string;
  modelId: string;
  cwd: string;
  /** Prompt 157: Türkçe kip — ilk ve sonraki turların dil hatırlatması Türkçe kurala döner (yoksa bugünkü İngilizce). */
  turkish?: boolean;
  allowedTools?: string[];
  /** ZORUNLU (cli-run.ts ile aynı gerekçe): `bypassPermissions` altında tek gerçek engel budur.
   *  `undefined` gelirse tur tam yetkiyle DEĞİL araçsız koşar (tool-policy.effectiveDisallowedTools). */
  disallowedTools: string[];
  effort?: string;
  /**
   * Prompt 219: çağrının modelinin sınıf ultracode anahtarı (`config.tierUltracodeForModel`). Açıksa ve çağrının araç politikası
   * alt ajana izin veriyorsa (`tool-policy.tierUltracodeAllowed`) `--settings` içine ultracode eklenir, `--effort` korunur. Oturum
   * çalıştırıcısı süreç kapanana kadar bekler → arka plandaki iş akışı biter ve son turun cevabı metne girer. Verilmezse ya da
   * kapalıysa argv bugünküyle birebir aynı.
   */
  tierUltracode?: boolean;
  maxBudgetUsd?: number;
  /** IDLE-timeout: bu süre boyunca HİÇ çıktı gelmezse öldür (her olayda sıfırlanır). */
  timeoutMs?: number;
  /** WALL-CLOCK cap: tek çağrı için sabit toplam-süre tavanı (olaylarla SIFIRLANMAZ);
   *  runaway/sonsuz-düşünme'yi keser. Verilmezse WALL_CLOCK_MAX_MS. <=0 → kapalı. */
  wallClockMs?: number;
  /** Assistant metin parçaları geldikçe (UI stream köprüsü). */
  onText?: (text: string) => void;
  /** Her tool_use için (Faz 8 observer köprüsü). */
  observer?: (toolUse: { name: string; input: Record<string, unknown> }) => void;
  /** claudeSpawnEnv ÜSTÜNE eklenecek ekstra env (cli-run.ts ile aynı) — genel altyapı;
   *  fallback'inde ANTHROPIC_BASE_URL/AUTH_TOKEN enjekte etmek için. claudeSpawnEnv ANTHROPIC_* döndürmez → temiz override. */
  extraEnv?: Record<string, string>;
  /**
   * İTERASYON GATE ZORLAMASI (Faz C) — oturum fazları (2/3/4/7, qa-askq) için. Değeri denetim
   * kaydının fazıdır. Kanca HER turda enjekte edilir (gerçek engel PreToolUse'ta), KANARYA ise
   * yalnız İLK turda denetlenir: `--resume` turunda SessionStart kancasının yeniden çalışıp
   * çalışmadığı doğrulanmış bir davranış DEĞİL; doğrulanmamış bir varsayım üzerine faz
   * başarısızlığı üretmek yanlış alarm olurdu (engelin kendisi her turda geçerli kalır).
   */
  gateOverlayPhase?: PhaseId;
}

// TokenUsage tanımı cli-json.ts'e taşındı (extractTokenUsage ile tek kaynak); mevcut importçular için re-export.
export type { TokenUsage } from "./cli-json.js";

export interface CliSessionResult {
  ok: boolean;
  text: string;
  toolUses: Array<{ name: string; input: Record<string, unknown> }>;
  turns: number;
  error?: string;
  /** result olayından alınan token kullanımı (faz-başına maliyet raporu için). */
  usage?: TokenUsage;
}

// IDLE timeout: YZLLM 2026-06-11 "sınırsız yap" → 0 idi; AMA 2026-06-12 Faz 9 18+ dk SONSUZ takıldı (resume-claude
// hung, hiç çıktı yok, 0 olduğu için asla ölmedi). İdle = ÇIKTI YOKLUĞU; `--include-partial-messages` her token
// delta'sında sıfırlar → AKTİF iş (yavaş thinking dahil) ASLA tetiklemez, yalnız 10 dk TAM SESSİZ (gerçek hang/
// deadlock) tetikler. Yani "yavaş işi öldürme" korunur, sonsuz takılma biter. Kill → fail → escalation/retry kurtarır.
const DEFAULT_TIMEOUT_MS = 600_000; // 10 dk hiç çıktı yok → hung → öldür (cömert; aktif iş token akıtır)
// WALL-CLOCK tavanı (YZLLM 2026-06-13): tek claude çağrısı en fazla bu kadar SÜREBİLİR — olaylarla
// sıfırlanmaz. idle-timer "sürekli düşünen" modeli kaçırıyordu (Faz 9 79 dk asılı); bu mutlak tavan keser.
// 30 dk: meşru uzun codegen'e (Faz 8) cömert, ama 79/133-dk pataolojiyi bounded yapar.
const WALL_CLOCK_MAX_MS = 1_800_000; // 30 dk

/** Dışa açık: argv'nin araç politikası testle korunur (test/cli-tool-policy.test.ts). */
export function buildCliSessionArgs(opts: CliSessionTurnOpts, overlay: OverlayInjection | null): string[] {
  // v15.12: her main-ajan user mesajına İngilizce-çıktı hatırlatması (ilk + resume
  // + nudge). Recency: resume turlarında sistem prompt'u yeniden gönderilmez → tek
  // garanti bu. Çevirmen runClaudeCli kullanır (bunu DEĞİL) → yalnız main-ajan etkilenir.
  const args: string[] = ["-p", `${opts.userMessage}\n\n${mainAgentLanguageReminder(opts.turkish === true)}`];
  if (opts.resume) {
    args.push("--resume", opts.sessionId);
  } else {
    args.push("--session-id", opts.sessionId);
    // Sıfır araç politikası → `--system-prompt` (ajan istemi yerine); öteki politikalarda eskisi gibi ek.
    if (opts.systemPrompt) args.push(systemPromptFlag(opts.disallowedTools), opts.systemPrompt);
  }
  args.push(
    "--model",
    opts.modelId,
    "--output-format",
    "stream-json",
    "--verbose",
    // v15.10: partial mesajlar — uzun thinking/sentez sırasında token delta'ları
    // stream'lenir → idle timer gerçek ilerlemede sıfırlanır, yalnız GERÇEK hang'de
    // (delta yok) tetiklenir. Çok-turlu qa-askq resume'unun sessiz asılmasını çözer.
    "--include-partial-messages",
    "--permission-mode",
    // v15.14 (YZLLM canlı-test 0620): `acceptEdits` Bash izin-prompt'unu önlemiyordu
    // (yalnız Write/Edit oto-onay) → borulu/bileşik Bash non-interaktif modda asılıyordu.
    // `bypassPermissions` prompt'u kaldırır; deny-list (opts.disallowedTools) deny kuralı
    // mode'dan ÖNCE değerlendirildiği için KORUNUR (salt-okunur fazların Write/Bash yasağı
    // dahil). Bkz cli-backend.ts aynı düzeltme + claude-code-guide protokol doğrulaması.
    "bypassPermissions",
    "--add-dir",
    opts.cwd,
  );
  // NOT: --no-session-persistence KOYMA — --resume oturumun diskte olmasını gerektirir.
  // Prompt 223: oto onay listesi TEK değerde virgülle; boş ya da tanımsız listede bayrak yok (cli-run.ts ile aynı kaynak).
  args.push(...allowedToolsArgs(opts.allowedTools));
  // bypassPermissions ile birlikte: tehlikeli-Bash baseline'ı HER ZAMAN ekle (deny kuralı
  // mode'dan önce → rm/sudo/git-push/chmod/publish bloklu kalır; salt-okunur fazlarda zaten
  // Bash tümden yasaksa zararsız-fazlalık). Bkz tool-policy.DANGEROUS_BASH_DENY.
  // Politika verilmediyse (undefined) tur ARAÇSIZ sayılır — tam yetkiyle koşamaz (cli-run.ts ile aynı).
  args.push("--disallowedTools", ...effectiveDisallowedTools(opts.disallowedTools));
  // Prompt 222: izin listesi (`--tools`) ve yalnız açıkça verilen MCP sunucuları (cli-run.ts ile aynı kaynak).
  args.push(...toolLaunchArgs(opts.disallowedTools));
  if (opts.maxBudgetUsd !== undefined) {
    args.push("--max-budget-usd", String(opts.maxBudgetUsd));
  }
  // Prompt 219: ultracode ve efor bayrağı üç çalıştırıcıyla aynı kaynaktan; sınıf ultracode'u yalnız alt ajana izin veren politikada.
  const uc = cliUltracodeAndEffort(
    opts.effort,
    opts.tierUltracode === true && tierUltracodeAllowed("session", opts.disallowedTools),
  );
  // v15.11 GÜVENLİK: --settings ile sandbox (+ ultracode) — ajanı opts.cwd'ye hapset.
  // overlay null → `hooks` anahtarı yazılmaz, argv birebir eski (SandboxCaps deseni).
  args.push(
    ...sandboxSettingsArgs(
      opts.cwd,
      uc.ultracode,
      // Salt okunur araç politikası → proje kabuk yazmasına da kapalı (prompt 40; ör. Faz 3/4/7 şema arka ucu).
      readOnlyCapsFor(opts.disallowedTools),
      sandboxOverlayArg(overlay),
    ),
  );
  // Prompt 197: düşünce özeti iz kaydı için istenir (yalnız görünürlük; üç çalıştırıcı aynı kaynaktan).
  args.push(...CLI_THINKING_DISPLAY_ARGS);
  args.push(...uc.effortArgs);
  return args;
}

/**
 * Tek oturum-turu çalıştır (ilk veya resume). Tüm assistant metnini + tool_use'ları
 * toplar. Hata/timeout → { ok:false, error }.
 */
export async function runClaudeCliSession(
  opts: CliSessionTurnOpts,
): Promise<CliSessionResult> {
  // v15.11 GÜVENLİK: spawn-öncesi sandbox kapısı (enforce + sandbox yok → çalıştırma).
  if (!guardSandboxOrWarn()) {
    return {
      ok: false,
      text: "",
      toolUses: [],
      turns: 0,
      error: "sandbox kurulamadı (policy=enforce) — ajan çalıştırılmadı",
    };
  }
  const overlay =
    opts.gateOverlayPhase !== undefined
      ? await overlaySettingsFor({ projectRoot: opts.cwd, phase: opts.gateOverlayPhase })
      : null;
  if (opts.disallowedTools === undefined) {
    log.warn("cli-session", "araç politikası verilmedi — tur araçsız koşuyor (ZERO_TOOLS_DISALLOWED)", {
      model: opts.modelId,
    });
  }
  const args = buildCliSessionArgs(opts, overlay);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const claudeBin = resolveClaudePath() ?? "claude";
  // YZLLM 2026-06-12 (TCC penceresi kökü): cli-session ATLANMIŞTI — folder-guard yalnız cli-run +
  // persistent-cli-session'a eklenmişti. Oysa cli-session translator + production-schema (Faz 2/3/4/7
  // ONAY fazları) + qa-askq + quality-audit + llm-reasoning'in backbone'u → onay fazlarında her claude
  // başlatıldığında klasör/medya TCC penceresi çıkıyordu. Bash YOK ise sandbox-exec ile sar (aynı karar).
  const spawnCmd = shouldFolderGuard({ allowedTools: opts.allowedTools })
    ? wrapReadOnlyClaude(claudeBin, args)
    : { cmd: claudeBin, args };
  // Prompt 196: girdi ve düşünceler iz kaydına (cli-run.ts ile aynı kayıt). Sistem istemi yalnız ilk turda gönderilir.
  const callLog = modelCallLog({
    source: "cli-session",
    model: opts.modelId,
    effort: opts.effort,
    system: opts.resume ? undefined : opts.systemPrompt,
    user: opts.userMessage,
  });

  const result = await new Promise<CliSessionResult>((resolve) => {
    let settled = false;
    const texts: string[] = [];
    const toolUses: CliSessionResult["toolUses"] = [];
    let turns = 0;
    let resultIsError = false;
    let resultSeen = false;
    let resultErrorText = "";
    let stderrTail = "";
    let usage: TokenUsage | undefined;
    // YZLLM 2026-06-12 (#5 kör-nokta log): hang teşhisi için SON olayın türü + zamanı. Idle-timeout/close'ta
    // loglanır → "ne yaparken/hangi olaydan sonra sustu" görünür (Faz 9 18dk hang'inde bu bilgi YOKTU).
    let lastEventType = "none";
    let lastEventTs = Date.now();

    const child = spawn(spawnCmd.cmd, spawnCmd.args, {
      cwd: opts.cwd,
      // API key YOK → abonelik; PATH zenginleştirilir. extraEnv (varsa) ÜSTE eklenir.
      // Sıfır araç politikası → talimat dosyaları ve otomatik hafıza kapalı (en sonda: üstüne yazılamaz).
      // Öteki politikalarda boş: ortam eskisiyle aynı içerikte.
      env: { ...claudeSpawnEnv(), ...(opts.extraEnv ?? {}), ...zeroToolLaunchEnv(opts.disallowedTools) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    // Prompt 136: Bash'li oturum da süreç başlatabilir → koşarken aynı projedeki süpürmeyi erteler, bitince artık
    // dinleyicileri süpürür (cli-run.ts ve codegen/cli-backend.ts ile ortak işlev).
    const endAgentRun = policyAllowsBash(opts.disallowedTools) ? beginAgentProcessRun(opts.cwd) : () => {};

    let timer: ReturnType<typeof setTimeout>;
    let wallTimer: ReturnType<typeof setTimeout> | undefined;
    const done = (r: CliSessionResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (wallTimer) clearTimeout(wallTimer);
      try { child.kill("SIGTERM"); } catch { /* zaten bitti */ }
      endAgentRun();
      callLog.end(); // prompt 196: düşünce gelmediyse nedeni
      resolve(r);
    };

    // IDLE-bazlı kill: her stdout/stderr satırında sıfırlanır → uzun ama aktif
    // tur (tool-yoğun review) öldürülmez; yalnızca timeoutMs boyunca HİÇ çıktı
    // gelmezse (gerçekten asılı) öldürür.
    const resetTimer = (): void => {
      clearTimeout(timer);
      if (timeoutMs <= 0) return; // sınırsız (YZLLM): idle-kill kapalı
      timer = setTimeout(() => {
        log.warn("cli-session", "idle timeout — killing claude (HANG teşhisi)", {
          timeoutMs,
          resume: opts.resume,
          model: opts.modelId,
          lastEventType, // son alınan stream olayı (assistant/result/rate_limit/none)
          msSinceLastEvent: Date.now() - lastEventTs, // son olaydan beri geçen süre (≈ sessizlik)
          turnsSoFar: turns,
          textChunks: texts.length,
          toolUsesSoFar: toolUses.length,
          stderrTail: stderrTail.slice(-300),
        });
        done({ ok: false, text: texts.join(""), toolUses, turns, usage, error: `cli idle timeout ${timeoutMs}ms` });
      }, timeoutMs);
    };
    resetTimer();

    // WALL-CLOCK cap (YZLLM 2026-06-13, Faz 9 79dk asılı kökü): idle-timer her stream
    // olayında (thinking-token dahil) SIFIRLANIR → sürekli "düşünen"/döngüye giren model
    // ASLA idle-out olmaz, saatlerce koşar. Bu timer spawn'da BİR kez kurulur, olaylarla
    // SIFIRLANMAZ → tek bir claude çağrısı wallClockMs'i aşamaz (runaway/sonsuz-düşünme tavanı).
    const wallClockMs = opts.wallClockMs ?? WALL_CLOCK_MAX_MS;
    if (wallClockMs > 0) {
      wallTimer = setTimeout(() => {
        log.warn("cli-session", "WALL-CLOCK cap — killing claude (runaway/sonsuz-düşünme)", {
          wallClockMs,
          model: opts.modelId,
          lastEventType,
          turnsSoFar: turns,
          toolUsesSoFar: toolUses.length,
        });
        done({
          ok: false,
          text: texts.join(""),
          toolUses,
          turns,
          usage,
          error: `cli wall-clock cap ${wallClockMs}ms aşıldı (olası sonsuz-düşünme/döngü)`,
        });
      }, wallClockMs);
    }

    const rl = createInterface({ input: child.stdout! });
    rl.on("line", (line) => {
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
      lastEventType = typeof type === "string" ? type : "unknown"; // #5: hang teşhisi
      lastEventTs = Date.now();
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
          // F1: faz-maliyet kovasını CLI modunda da doldur + gerçek $ + model (kova yoksa no-op).
          const costUsd = typeof ev.total_cost_usd === "number" ? ev.total_cost_usd : undefined;
          recordTokenUsage({ ...u, total_cost_usd: costUsd, model: opts.modelId });
        }
      }
    });

    child.stderr!.on("data", (chunk: Buffer) => {
      // NOT: idle timer'ı SIFIRLAMA — stderr gürültüsü (rate-limit retry vb.)
      // gerçek bir stdout-hang'i maskelemesin. Canlılık sinyali yalnız stdout
      // (partial mesajlar dahil). Sadece tail'i tut (hata teşhisi).
      stderrTail = (stderrTail + chunk.toString()).slice(-2000);
    });

    child.on("error", (err) => {
      done({ ok: false, text: texts.join(""), toolUses, turns, error: `spawn failed: ${String(err)}` });
    });

    child.on("close", (code) => {
      const ok = code === 0 && (!resultSeen || !resultIsError);
      // Auto Mode: hata usage/rate-limit imzası taşıyorsa CLI'yi limitli işaretle (hata-yolu).
      if (!ok) {
        const rl = detectCliRateLimit(`${resultErrorText} ${stderrTail}`);
        if (rl) noteCliRateLimitError(rl);
      }
      // YZLLM 2026-06-11 "denesin zaten çalışacak": kararı çağrı SONUCUNA göre ver — başardıysa (overage karşıladı)
      // limitleme + eski limiti temizle; gerçekten başarısız + blocked-event görülmüşse ŞİMDİ API'ye geç.
      finalizeCliRateLimit(ok);
      // PARİTE (mahkeme denetimi 2026-07-11): 529 "Overloaded" transient imzası cli-run.ts'e eklenmiş ama bu "özdeş"
      // kardeşe yayılmamıştı → session yolundaki 529'lar failPhase'in transient dalını kaçırıp debug'ı boşa koşturuyordu.
      // cli-run.ts ile birebir: imzayı text/result'tan `error`'a taşı.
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
        // Hata metni: resultErrorText (result event — account/kredi hatası BURADA gelir) + stderrTail.
        // İkisini de kat ki isApiAccountError sınıflandırması "credit balance"i görsün.
        error: ok
          ? undefined
          : `claude exit=${code}` +
            (resultErrorText ? ` :: ${resultErrorText.slice(0, 300)}` : "") +
            (stderrTail ? ` :: ${stderrTail.slice(0, 300)}` : "") +
            transientHint,
      });
    });
  });

  // KANARYA: yalnız İLK turda (SessionStart oturum kurulurken kesin çalışır). Resume turunda
  // işaret aramak, doğrulanmamış bir varsayıma dayalı yanlış alarm üretirdi.
  if (overlay && !opts.resume) {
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
