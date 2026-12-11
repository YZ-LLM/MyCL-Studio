// Prompt 233: Faz 8 yerel kod yazarının Ollama istemcisi ve ayarı. Gerçek Ollama'ya bağlanılmaz: sahte bir HTTP sunucusu
// (127.0.0.1, rastgele kapı) Ollama'nın /api/tags ve /api/chat cevaplarını taklit eder; istek gövdeleri kaydedilir.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codeText, oneLine } from "./helpers/source-text.js";
import {
  DEFAULT_PHASE8_WRITER,
  isLocalWriterSelected,
  loadConfig,
  persistPhase8Writer,
  phase8WriterOf,
  readPhase8Writer,
  resolvePhase8Writer,
} from "../src/config.js";
import {
  estimateTokens,
  listOllamaModels,
  localModelUnavailableReason,
  ollamaAnswerTruncated,
  ollamaModelThinks,
  ollamaChat,
  ollamaChatBody,
  type OllamaChatRequest,
} from "../src/ollama.js";

type Handler = (req: IncomingMessage, body: string, res: ServerResponse) => void;
let handler: Handler = (_q, _b, res) => res.end();
const seen: Array<{ url: string; body: string }> = [];
let server: Server;
let base = "";

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ url: req.url ?? "", body });
      handler(req, body, res);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});
beforeEach(() => {
  seen.length = 0;
});

/** Kapalı bir kapının adresi (sunucu açılıp kapatılır). */
async function deadUrl(): Promise<string> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  const port = (s.address() as AddressInfo).port;
  await new Promise((r) => s.close(r));
  return `http://127.0.0.1:${port}`;
}

const TAGS = {
  models: [
    { name: "zeta-coder:12b", size: 7_000_000_000, details: { parameter_size: "12B", quantization_level: "Q4_K_M" } },
    { name: "alpha:1b", details: {} },
    { name: "" },
  ],
};
const tags: Handler = (req, _b, res) => {
  if (req.url !== "/api/tags") return void res.writeHead(404).end();
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(TAGS));
};

describe("model listesi (GET /api/tags)", () => {
  it("adlar Ollama'dan gelir, ada göre sıralı; boyut ve niceleme bilgisi taşınır; adsız kayıt atlanır", async () => {
    handler = tags;
    expect(await listOllamaModels(base)).toEqual({
      ok: true,
      models: [
        { name: "alpha:1b" },
        { name: "zeta-coder:12b", parameter_size: "12B", quantization_level: "Q4_K_M", size: 7_000_000_000 },
      ],
    });
    expect(seen.map((s) => s.url)).toEqual(["/api/tags"]);
  });
  it("sunucu kapalı → görünür hata; HTTP hatası ve bozuk cevap da görünür", async () => {
    const down = await listOllamaModels(await deadUrl());
    expect(down.ok).toBe(false);
    expect(!down.ok && down.error).toContain("bağlantı reddedildi");
    handler = (_q, _b, res) => res.writeHead(500).end("x");
    expect(await listOllamaModels(base)).toEqual({ ok: false, error: "HTTP 500" });
    handler = (_q, _b, res) => res.writeHead(200).end(JSON.stringify({ hello: 1 }));
    expect(await listOllamaModels(base)).toEqual({ ok: false, error: "beklenmeyen cevap (models listesi yok)" });
  });
  it("yerel model hazır mı: seçilmedi, sunucu kapalı, listede yok, hazır", async () => {
    handler = tags;
    expect(await localModelUnavailableReason({ ollama_url: base, ollama_model: "" })).toBe("Ayarlar'da yerel model seçilmedi");
    const dead = await deadUrl();
    expect(await localModelUnavailableReason({ ollama_url: dead, ollama_model: "alpha:1b" })).toMatch(
      new RegExp(`^Ollama sunucusuna ulaşılamadı \\(${dead.replace(/[.:/]/g, "\\$&")}\\): bağlantı reddedildi`),
    );
    expect(await localModelUnavailableReason({ ollama_url: base, ollama_model: "beta:3b" })).toBe("seçilen model Ollama'nın listesinde yok: beta:3b");
    expect(await localModelUnavailableReason({ ollama_url: base, ollama_model: "zeta-coder:12b" })).toBeNull();
  });
});

describe("düşünme desteği (POST /api/show, capabilities) — model adından değil, modelin bildirdiğinden (prompt 233 C)", () => {
  it("thinking listede: true; liste var ama yok: false; okunamadı: null", async () => {
    const show = (body: unknown, status = 200): Handler => (req, _b, res) => {
      if (req.url !== "/api/show") return void res.writeHead(404).end();
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    };
    handler = show({ capabilities: ["completion", "thinking"] });
    expect(await ollamaModelThinks(base, "m")).toBe(true);
    expect(JSON.parse(seen[0]!.body)).toEqual({ model: "m" });
    handler = show({ capabilities: ["completion"] });
    expect(await ollamaModelThinks(base, "m")).toBe(false);
    handler = show({ modelfile: "x" });
    expect(await ollamaModelThinks(base, "m")).toBeNull();
    handler = show({ error: "model not found" }, 404);
    expect(await ollamaModelThinks(base, "m")).toBeNull();
    expect(await ollamaModelThinks(await deadUrl(), "m")).toBeNull();
  });
});

describe("sohbet çağrısı (POST /api/chat, akışlı)", () => {
  const req = (o: Partial<OllamaChatRequest> = {}): OllamaChatRequest => ({
    baseUrl: base,
    model: "zeta-coder:12b",
    system: "SİSTEM",
    user: "KULLANICI",
    num_ctx: 24576,
    num_predict: 20000,
    temperature: 0,
    seed: 1,
    timeoutMs: 5_000,
    ...o,
  });
  const ndjson = (...lines: unknown[]) => lines.map((l) => JSON.stringify(l)).join("\n") + "\n";

  it("istek gövdesi: model, iki ileti, akış, seçenekler; think yalnız verilince", async () => {
    expect(ollamaChatBody(req())).toEqual({
      model: "zeta-coder:12b",
      messages: [
        { role: "system", content: "SİSTEM" },
        { role: "user", content: "KULLANICI" },
      ],
      stream: true,
      options: { num_ctx: 24576, num_predict: 20000, temperature: 0, seed: 1 },
    });
    expect(ollamaChatBody(req({ think: false, temperature: 0.3, seed: 3 }))).toMatchObject({
      think: false,
      options: { temperature: 0.3, seed: 3 },
    });
  });

  it("akış satırları birikir (parçalı gelen satır dahil); bitiş satırından neden ve sayılar", async () => {
    handler = (_q, _b, res) => {
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      res.write(ndjson({ message: { role: "assistant", content: "", thinking: "düşün" }, done: false }));
      res.write('{"message":{"content":"```js\\nexport const a'); // satır ortasında bölünür
      setTimeout(() => {
        res.end(' = 1;\\n```"},"done":false}\n' + ndjson({ message: { content: "" }, done: true, done_reason: "stop", prompt_eval_count: 120, eval_count: 40 }));
      }, 20);
    };
    const r = await ollamaChat(req());
    expect(r).toMatchObject({
      ok: true,
      content: "```js\nexport const a = 1;\n```",
      thinking: "düşün",
      done_reason: "stop",
      prompt_eval_count: 120,
      eval_count: 40,
    });
    expect(JSON.parse(seen[0]!.body)).toEqual(ollamaChatBody(req()));
    expect(seen[0]!.url).toBe("/api/chat");
  });

  it("hatalar görünür: HTTP hatası (Ollama'nın error alanı), akıştaki error, bitişsiz akış, sunucu kapalı, zaman aşımı, durmuş akış", async () => {
    handler = (_q, _b, res) => res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: "model 'x' not found" }));
    expect(await ollamaChat(req())).toMatchObject({ ok: false, error: "HTTP 404: model 'x' not found" });
    handler = (_q, _b, res) => res.writeHead(200).end(ndjson({ message: { content: "ab" }, done: false }, { error: "out of memory" }));
    expect(await ollamaChat(req())).toMatchObject({ ok: false, error: "out of memory", content: "ab" });
    handler = (_q, _b, res) => res.writeHead(200).end(ndjson({ message: { content: "yarım" }, done: false }));
    expect(await ollamaChat(req())).toMatchObject({ ok: false, error: "akış bitiş satırı gelmeden kapandı", content: "yarım" });
    expect(await ollamaChat(req({ baseUrl: await deadUrl() }))).toMatchObject({ ok: false, error: expect.stringContaining("bağlantı reddedildi") });
    handler = () => undefined; // cevap hiç gelmez
    expect(await ollamaChat(req({ timeoutMs: 300 }))).toMatchObject({ ok: false, error: expect.stringMatching(/^zaman aşımı \(\d+ sn\)$/) });
    handler = (_q, _b, res) => {
      res.writeHead(200);
      res.write(ndjson({ message: { content: "a" }, done: false })); // sonra durur
    };
    expect(await ollamaChat(req({ timeoutMs: 10_000, idleTimeoutMs: 300 }))).toMatchObject({
      ok: false,
      error: expect.stringMatching(/^akış \d+ sn boyunca durdu$/),
      content: "a",
    });
  });

  it("kesik cevap: length, cevap sınırına ulaşan sayı ya da pencereyi dolduran toplam", () => {
    const w = { num_ctx: 24576, num_predict: 20000 };
    expect(ollamaAnswerTruncated({ done_reason: "stop", prompt_eval_count: 5000, eval_count: 3000 }, w)).toBe(false);
    expect(ollamaAnswerTruncated({ done_reason: "length", prompt_eval_count: 5000, eval_count: 3000 }, w)).toBe(true);
    expect(ollamaAnswerTruncated({ done_reason: "stop", prompt_eval_count: 100, eval_count: 20000 }, w)).toBe(true);
    expect(ollamaAnswerTruncated({ done_reason: "stop", prompt_eval_count: 12000, eval_count: 12576 }, w)).toBe(true);
    expect(ollamaAnswerTruncated({ done_reason: "", prompt_eval_count: null, eval_count: null }, w)).toBe(false);
  });

  it("token tahmini: UTF-8 baytın üçte biri, yukarı yuvarlanmış", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("abc")).toBe(1);
    expect(estimateTokens("abcd")).toBe(2);
    expect(estimateTokens("ğ")).toBe(1);
    expect(estimateTokens("x".repeat(36_000))).toBe(12_000);
  });
});

describe("ayar: Faz 8 kod yazarı", () => {
  let dir = "";
  let prevHome: string | undefined;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-phase8-writer-"));
    prevHome = process.env.MYCL_HOME;
    process.env.MYCL_HOME = dir;
  });
  afterEach(async () => {
    if (prevHome === undefined) delete process.env.MYCL_HOME;
    else process.env.MYCL_HOME = prevHome;
    await rm(dir, { recursive: true, force: true });
  });

  it("varsayılan bugünkü uzak yazar; model adı sabit yazılmaz; Ümit'in ölçtüğü değerler", () => {
    expect(DEFAULT_PHASE8_WRITER).toEqual({
      kind: "remote",
      ollama_url: "http://127.0.0.1:11434",
      ollama_model: "",
      num_ctx: 24576,
      num_predict: 20000,
      temperature: 0,
      input_limit: 12000,
    });
    expect(phase8WriterOf({})).toEqual(DEFAULT_PHASE8_WRITER);
    expect(isLocalWriterSelected({})).toBe(false);
    expect(isLocalWriterSelected(null)).toBe(false);
  });

  it("kayıt düzeltilir: bilinmeyen tür uzak, bozuk adres ve sayı varsayılana döner, adresin sonundaki / atılır", () => {
    expect(resolvePhase8Writer({ kind: "x", ollama_url: "ftp://a", num_ctx: -1, num_predict: 1.5, temperature: 9, input_limit: "12" })).toEqual(DEFAULT_PHASE8_WRITER);
    expect(resolvePhase8Writer({ kind: "ollama", ollama_url: " http://10.0.0.2:11434/ ", ollama_model: " m:7b ", temperature: 0.3 })).toEqual({
      ...DEFAULT_PHASE8_WRITER,
      kind: "ollama",
      ollama_url: "http://10.0.0.2:11434",
      ollama_model: "m:7b",
      temperature: 0.3,
    });
  });

  it("kaydet ve oku: config.json'daki öteki alanlar korunur; loadConfig aynı değeri taşır; dosya yoksa varsayılan", async () => {
    expect(await readPhase8Writer()).toEqual(DEFAULT_PHASE8_WRITER);
    await writeFile(join(dir, "config.json"), JSON.stringify({ selected_models: { main: "claude-opus-5" } }));
    const saved = await persistPhase8Writer({ kind: "ollama", ollama_model: "zeta-coder:12b" });
    expect(saved).toEqual({ ...DEFAULT_PHASE8_WRITER, kind: "ollama", ollama_model: "zeta-coder:12b" });
    const file = JSON.parse(await readFile(join(dir, "config.json"), "utf-8"));
    expect(file.selected_models).toEqual({ main: "claude-opus-5" });
    expect(await readPhase8Writer()).toEqual(saved);
    expect((await loadConfig()).phase8_writer).toEqual(saved);
    // kısmi kayıt öteki alanları korur
    expect(await persistPhase8Writer({ num_ctx: 32768 })).toEqual({ ...saved, num_ctx: 32768 });
  });
});

describe("kablolama (kaynak metni)", () => {
  const read = (f: string) => oneLine(codeText(readFileSync(new URL(f, import.meta.url), "utf-8")));
  it("arayüz ayarı okur, kaydeder ve modelleri Ollama'dan ister", () => {
    const idx = read("../src/index.ts");
    expect(idx).toContain('ipcRouter.register("read_phase8_writer", async () => { await handleReadPhase8Writer(); });');
    expect(idx).toContain('ipcRouter.register("save_phase8_writer", async (data: unknown) => {');
    expect(idx).toContain('ipcRouter.register("list_ollama_models", async (data: unknown) => {');
    // TSX dosyaları yorum ayıklayıcıdan geçirilmez (JSX metnindeki kesme işareti dize sanılır); yalnız boşluk tek satıra iner.
    const raw = (f: string) => oneLine(readFileSync(new URL(f, import.meta.url), "utf-8"));
    const app = raw("../../src/App.tsx");
    expect(app).toContain('void orch.send({ kind: "read_phase8_writer" });');
    const settings = raw("../../src/components/Settings.tsx");
    expect(settings).toContain("<Phase8WriterSettings value={phase8Writer ?? null}");
  });
});
