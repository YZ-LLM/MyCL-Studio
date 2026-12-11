// Prompt 233: Faz 8 yerel kod yazarının Ollama istemcisi. Bu adrese yalnız proje kodu ve onu yazdıran girdi (proje kuralları,
// iş tanımı, dosyanın içeriği, test çıktısı) gider; şifre, anahtar ya da başka veri gönderilmez, istenmez.
//
// Kaynak: Ollama v0.40.21 belgeleri (github.com/ollama/ollama, v0.40.21 etiketi): docs/api.md ("List Local Models" GET
// /api/tags; "Generate a chat completion" POST /api/chat: `messages`, `think`, `stream`, `options`; cevapta `message.content`,
// `message.thinking`, `done`, `done_reason`, `prompt_eval_count`, `eval_count`, süreler nanosaniye), docs/modelfile.mdx
// (`options`: `seed`, `temperature`, `num_ctx` bağlam penceresi, `num_predict` en çok üretilecek token), docs/capabilities/
// thinking.mdx (`think` true/false/düzey; kapatılamayan modelde false en düşük düzeyi seçer — o durumda da çağrı sürer, cevap
// yine denetlenir; düşünme yeteneği `POST /api/show` cevabındaki `capabilities` listesinden okunur, model adından değil). Belgede çağrıdan önce token sayan
// uç yok: girdi `estimateTokens` ile tahmin edilir, çağrıdan sonra Ollama'nın bildirdiği gerçek sayı (`prompt_eval_count`)
// kaydedilir. Belgede pencere dolunca ne olduğu yazmıyor: çağıran cevabı sayılarla denetler (`ollamaAnswerTruncated`).

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface OllamaModelInfo {
  name: string;
  parameter_size?: string;
  quantization_level?: string;
  size?: number;
}

export type OllamaModelList = { ok: true; models: OllamaModelInfo[] } | { ok: false; error: string };

/** SAF: ağ hatasının okunur metni (bağlantı reddi, zaman aşımı, HTTP). */
export function describeFetchError(e: unknown): string {
  const err = e as { name?: string; message?: string; cause?: { code?: string; message?: string } };
  if (err?.name === "AbortError" || err?.name === "TimeoutError") return "zaman aşımı";
  const code = err?.cause?.code;
  if (code === "ECONNREFUSED") return "bağlantı reddedildi (Ollama sunucusu çalışmıyor olabilir)";
  if (code) return `${code}: ${err?.cause?.message ?? err?.message ?? ""}`.trim();
  return String(err?.message ?? e).slice(0, 300);
}

/** I/O: Ollama'daki modeller (GET /api/tags), ada göre sıralı. Sunucu kapalıysa ya da cevap bozuksa görünür hata metni. */
export async function listOllamaModels(baseUrl: string, opts: { fetchImpl?: FetchLike; timeoutMs?: number } = {}): Promise<OllamaModelList> {
  const f = opts.fetchImpl ?? fetch;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 5_000);
  try {
    const res = await f(`${baseUrl}/api/tags`, { signal: ctl.signal });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const body = (await res.json()) as { models?: unknown };
    if (!Array.isArray(body.models)) return { ok: false, error: "beklenmeyen cevap (models listesi yok)" };
    const models: OllamaModelInfo[] = [];
    for (const m of body.models as Array<Record<string, unknown> | null>) {
      const name = m?.name;
      if (typeof name !== "string" || name === "") continue;
      const d = (m?.details ?? {}) as Record<string, unknown>;
      const params = d.parameter_size;
      const quant = d.quantization_level;
      const size = m?.size;
      models.push({
        name,
        ...(typeof params === "string" ? { parameter_size: params } : {}),
        ...(typeof quant === "string" ? { quantization_level: quant } : {}),
        ...(typeof size === "number" ? { size } : {}),
      });
    }
    return { ok: true, models: models.sort((a, b) => a.name.localeCompare(b.name)) };
  } catch (e) {
    return { ok: false, error: describeFetchError(e) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * I/O: seçilen yerel yazar kullanılabilir mi — null (hazır) ya da görünür neden: model seçilmedi, sunucuya ulaşılamadı, model
 * Ollama'nın listesinde yok.
 */
export async function localModelUnavailableReason(
  w: { ollama_url: string; ollama_model: string },
  opts: { fetchImpl?: FetchLike } = {},
): Promise<string | null> {
  if (!w.ollama_model) return "Ayarlar'da yerel model seçilmedi";
  const list = await listOllamaModels(w.ollama_url, opts);
  if (!list.ok) return `Ollama sunucusuna ulaşılamadı (${w.ollama_url}): ${list.error}`;
  if (!list.models.some((m) => m.name === w.ollama_model)) return `seçilen model Ollama'nın listesinde yok: ${w.ollama_model}`;
  return null;
}

/**
 * I/O: model düşünmeyi destekliyor mu — Ollama'nın model bilgisi (`POST /api/show`, `capabilities` listesi, docs/api.md "Show
 * Model Information"; düşünme yeteneğinin adı `thinking`, docs/capabilities/thinking.mdx). true: listede `thinking` var;
 * false: liste var, `thinking` yok; null: bilgi okunamadı. Karar modelin bildirdiği yetenekten gelir, model adından değil.
 */
export async function ollamaModelThinks(
  baseUrl: string,
  model: string,
  opts: { fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<boolean | null> {
  const f = opts.fetchImpl ?? fetch;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 10_000);
  try {
    const res = await f(`${baseUrl}/api/show`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model }),
      signal: ctl.signal,
    });
    if (!res.ok) return null;
    const caps = ((await res.json()) as { capabilities?: unknown }).capabilities;
    if (!Array.isArray(caps)) return null;
    return caps.includes("thinking");
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * SAF: girdinin token tahmini — UTF-8 bayt sayısının üçte biri, yukarı yuvarlanmış. Kod ve İngilizce metinde gerçek sayının
 * üstünde kalır (sınırın güvenli tarafı); Türkçe harfler iki bayt olduğundan Türkçe metinde de üstte kalır. Gerçek sayı
 * çağrıdan sonra Ollama'dan okunur ve fark kaydedilir.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(Buffer.byteLength(text, "utf8") / 3);
}

export interface OllamaChatRequest {
  baseUrl: string;
  model: string;
  system: string;
  user: string;
  num_ctx: number;
  num_predict: number;
  temperature: number;
  seed: number;
  /** Verilmezse alan gönderilmez (modelin varsayılanı); false düşünmeyi kapatır. */
  think?: boolean;
  /** Toplam süre sınırı. */
  timeoutMs: number;
  /** Akışta bu kadar süre hiç parça gelmezse çağrı kesilir. */
  idleTimeoutMs?: number;
}

export interface OllamaChatAnswer {
  content: string;
  thinking: string;
  /** Ollama'nın bitiş nedeni ("stop", "length", …); gelmediyse "". */
  done_reason: string;
  /** Ollama'nın bildirdiği gerçek girdi token sayısı; gelmediyse null. */
  prompt_eval_count: number | null;
  /** Ollama'nın bildirdiği üretilen token sayısı (düşünme dahil); gelmediyse null. */
  eval_count: number | null;
  ms: number;
}

export type OllamaChatResult = ({ ok: true } & OllamaChatAnswer) | ({ ok: false; error: string } & OllamaChatAnswer);

/** SAF: /api/chat isteğinin gövdesi (testler istek gövdesini buna göre denetler). */
export function ollamaChatBody(req: OllamaChatRequest): Record<string, unknown> {
  return {
    model: req.model,
    messages: [
      { role: "system", content: req.system },
      { role: "user", content: req.user },
    ],
    stream: true,
    options: { num_ctx: req.num_ctx, num_predict: req.num_predict, temperature: req.temperature, seed: req.seed },
    ...(req.think === undefined ? {} : { think: req.think }),
  };
}

/**
 * SAF: cevap kesik mi — Ollama "length" dediyse, üretilen sayı cevap sınırına ulaştıysa ya da girdi ve üretilen birlikte
 * pencereyi doldurduysa. Kesik cevap "kod yok" sayılır (yarım dosya yazılmaz).
 */
export function ollamaAnswerTruncated(a: Pick<OllamaChatAnswer, "done_reason" | "prompt_eval_count" | "eval_count">, w: { num_ctx: number; num_predict: number }): boolean {
  if (a.done_reason === "length") return true;
  if (a.eval_count !== null && a.eval_count >= w.num_predict) return true;
  return a.prompt_eval_count !== null && a.eval_count !== null && a.prompt_eval_count + a.eval_count >= w.num_ctx;
}

/**
 * I/O: tek sohbet çağrısı (POST /api/chat, akışlı). Akış satırları biriktirilir: `message.content`, `message.thinking`; son
 * satırdan bitiş nedeni ve sayılar. Ağ hatası, HTTP hatası, akıştaki `error`, zaman aşımı ya da bitiş satırı gelmeden kapanan
 * akış `ok: false` döner (o ana kadar gelen metinle).
 */
export async function ollamaChat(req: OllamaChatRequest, opts: { fetchImpl?: FetchLike } = {}): Promise<OllamaChatResult> {
  const f = opts.fetchImpl ?? fetch;
  const started = Date.now();
  const ctl = new AbortController();
  // Zamanlayıcıların ve akış okuyucusunun değiştirdiği durum (kapanışlar içinden yazılır).
  const run = { why: "", done: false };
  const total = setTimeout(() => {
    run.why = `zaman aşımı (${Math.round(req.timeoutMs / 1000)} sn)`;
    ctl.abort();
  }, req.timeoutMs);
  const timers: { idle: ReturnType<typeof setTimeout> | null } = { idle: null };
  const touch = () => {
    if (!req.idleTimeoutMs) return;
    if (timers.idle) clearTimeout(timers.idle);
    timers.idle = setTimeout(() => {
      run.why = `akış ${Math.round((req.idleTimeoutMs ?? 0) / 1000)} sn boyunca durdu`;
      ctl.abort();
    }, req.idleTimeoutMs);
  };
  const ans: OllamaChatAnswer = { content: "", thinking: "", done_reason: "", prompt_eval_count: null, eval_count: null, ms: 0 };
  const fail = (error: string): OllamaChatResult => ({ ok: false, error, ...ans, ms: Date.now() - started });
  try {
    touch();
    const res = await f(`${req.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(ollamaChatBody(req)),
      signal: ctl.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      let msg = text;
      try {
        msg = String((JSON.parse(text) as { error?: unknown }).error ?? text);
      } catch {
        // gövde JSON değil: ham metin
      }
      return fail(`HTTP ${res.status}: ${msg.slice(0, 300)}`);
    }
    if (!res.body) return fail("cevap gövdesi yok");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    const take = (line: string): string | null => {
      if (line.trim() === "") return null;
      let o: Record<string, unknown>;
      try {
        o = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return `bozuk akış satırı: ${line.slice(0, 120)}`;
      }
      if (typeof o.error === "string") return o.error;
      const m = (o.message ?? {}) as Record<string, unknown>;
      if (typeof m.content === "string") ans.content += m.content;
      if (typeof m.thinking === "string") ans.thinking += m.thinking;
      if (o.done === true) {
        run.done = true;
        ans.done_reason = typeof o.done_reason === "string" ? o.done_reason : "";
        ans.prompt_eval_count = typeof o.prompt_eval_count === "number" ? o.prompt_eval_count : null;
        ans.eval_count = typeof o.eval_count === "number" ? o.eval_count : null;
      }
      return null;
    };
    for (;;) {
      const { value, done: end } = await reader.read();
      if (value) {
        touch();
        buf += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const err = take(buf.slice(0, nl));
          buf = buf.slice(nl + 1);
          if (err) {
            await reader.cancel().catch(() => undefined);
            return fail(err);
          }
        }
      }
      if (end) break;
    }
    const err = take(buf + decoder.decode());
    if (err) return fail(err);
    if (!run.done) return fail("akış bitiş satırı gelmeden kapandı");
    return { ok: true, ...ans, ms: Date.now() - started };
  } catch (e) {
    return fail(run.why || describeFetchError(e));
  } finally {
    clearTimeout(total);
    if (timers.idle) clearTimeout(timers.idle);
  }
}
