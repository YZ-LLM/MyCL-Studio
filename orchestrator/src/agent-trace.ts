// agent-trace — ajanların TAM aktivite izi (kör nokta kalmasın). Orkestratör + paralel worker'lar + (gerçek)
// Agent Teams müzakeresi. `emitAgentEvent` UI'ya EPHEMERAL gösterir; burası KALICI ize yazar (.mycl/traces/
// agents.jsonl) → oturum sonrası tam inceleme. Non-blocking (iz yazımı asla akışı durdurmaz). O_APPEND atomik →
// eşzamanlı worker yazımları satır-seviyesinde karışmaz.
// Prompt 196: model çağrılarının girdisi ve düşünceleri ise genel iz kaydına (`.mycl/trace.log`) yazılır (modelCallLog).

import { appendFile, mkdir, readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { currentAgentRun } from "./agent-cost-context.js";
import { log } from "./logger.js";

const TRACE_REL = ".mycl/traces/agents.jsonl";

// Aktif proje kökü (open_project'te set edilir). Worker'lar/ipc projeRoot taşımadan iz yazabilsin diye modül-state.
let traceRoot: string | null = null;

/** open_project'te çağrılır — izin yazılacağı proje. null → iz kapalı. */
export function setAgentTraceRoot(root: string | null): void {
  traceRoot = root;
}

export interface AgentTraceRecord {
  ts: number;
  /** Hangi ajan (örn. "Mimari"/modül id). Orkestratörün kendi olaylarında boş olabilir. */
  agent_label?: string;
  /** YZLLM 2026-06-27: takım/grup + faz (Ajan Takımı görünürlüğü; started olayında verilir). */
  agent_group?: string;
  phase?: number;
  sub: "started" | "completed" | "tool_use" | "decision" | "output" | "error";
  turn?: number;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  decision?: Record<string, unknown>;
  text?: string;
  error?: string;
}

/** Bir ajan-olayını kalıcı ize ekler. Kök set değilse / hata → sessiz no-op (gözlemlenebilirlik akışı durmaz). */
export async function traceAgentEvent(rec: AgentTraceRecord): Promise<void> {
  if (!traceRoot) return;
  try {
    const p = join(traceRoot, TRACE_REL);
    await mkdir(dirname(p), { recursive: true });
    await appendFile(p, JSON.stringify(rec) + "\n");
  } catch {
    // iz yazımı asla blocking değil
  }
}

/** İzi okur (inceleme/test). Dosya yoksa / bozuk satır → atlanır. */
export async function readAgentTrace(projectRoot: string): Promise<AgentTraceRecord[]> {
  let raw: string;
  try {
    raw = await readFile(join(projectRoot, TRACE_REL), "utf-8");
  } catch {
    return [];
  }
  const out: AgentTraceRecord[] = [];
  for (const line of raw.split("\n").filter((l) => l.trim())) {
    try {
      out.push(JSON.parse(line) as AgentTraceRecord);
    } catch {
      // bozuk satır atla
    }
  }
  return out;
}

/** Bir model çağrısının iz yazıcısı (prompt 196). */
export interface ModelCallLog {
  /** Yanıttaki her içerik bloğu; düşünce olmayanlar yok sayılır. */
  block(raw: unknown): void;
  /** Çağrı bitti: hiç düşünce metni gelmediyse nedeniyle yazar. İkinci çağrı etkisiz. */
  end(): void;
}

let modelCallSeq = 0;

/**
 * Prompt 197: CLI ajanları düşünce özetini bu bayrakla ister; üç çalıştırıcı (cli-run, cli-session, kod yazan arka uç)
 * bayrağı buradan alır. `-p` kipinde Claude Code düşüncenin görünürlüğünü yalnız bu bayraktan alır: ayar dosyasındaki
 * `showThinkingSummaries` yalnız etkileşimli oturumda geçer (Claude Code ayar belgesi). Bayrak yoksa API varsayılanı
 * geçer; Opus 4.7 ve sonrasında bu "omitted"dır, düşünce bloğu boş metinle gelir (Agent SDK belgesi; SDK'nın
 * `thinking.display` seçeneği de bu bayrağa çevrilir, Claude Code 2.1.332). Yalnız görünürlük: düşünme ve ücret aynı.
 * API yolu aynı özeti `display: "summarized"` ile ister (claude-api.ts). Bayrak `claude --help` çıktısında görünmez;
 * onu tanımayan eski bir Claude Code "unknown option" hatasıyla çıkar.
 */
export const CLI_THINKING_DISPLAY_ARGS: readonly string[] = ["--thinking-display", "summarized"];

/**
 * Prompt 196 (Ümit: "mycl yaptığı herşeyi ve kullandığı LLM lerin düşüncelerini bile loglasın"): model çağrısının
 * girdisi (sistem istemi, kullanıcı iletisi, model, efor) ve modelin düşünceleri genel iz kaydına (`.mycl/trace.log`,
 * modül `model-call`) yazılır; yeni kayıt dosyası yok. CLI'ın üç çalıştırıcısı ve SDK turu bu TEK işlevi çağırır →
 * iki arka ucun kaydı aynı biçimde. Aynı çağrının satırları aynı `call` numarasını, paralel ajanda `agent` etiketini
 * taşır. Sağlayıcı düşünce metnini vermediyse çağrı sonunda bu da nedeniyle yazılır (sessiz eksik yok). Gizli bilgi
 * kayıt modülünün var olan maskelemesinden geçer. Yalnız iz: çağrının sonucunu ve akışını değiştirmez.
 */
export function modelCallLog(input: {
  source: "cli-run" | "cli-session" | "cli-codegen" | "sdk" | "ollama";
  model: string;
  effort?: string;
  system?: string;
  user?: string;
}): ModelCallLog {
  const agent = currentAgentRun()?.label;
  const base = { call: ++modelCallSeq, source: input.source, model: input.model, ...(agent ? { agent } : {}) };
  log.info("model-call", "girdi", { ...base, effort: input.effort, system: input.system, user: input.user });
  let given = 0;
  let empty = 0;
  let hidden = 0;
  let ended = false;
  return {
    block(raw) {
      const b = raw as { type?: unknown; thinking?: unknown } | null | undefined;
      if (b?.type === "redacted_thinking") {
        hidden++;
      } else if (b?.type === "thinking") {
        const text = typeof b.thinking === "string" ? b.thinking.trim() : "";
        if (!text) {
          empty++;
          return;
        }
        given++;
        log.info("model-call", "düşünce", { ...base, text });
      }
    },
    end() {
      if (ended) return;
      ended = true;
      if (given > 0) return;
      log.info("model-call", "düşünce yok", {
        ...base,
        neden:
          hidden > 0
            ? "sağlayıcı düşünceyi şifreli verdi"
            : empty > 0
              ? "sağlayıcı düşünce metnini boş verdi"
              : "yanıtta düşünce bloğu yok",
      });
    },
  };
}
