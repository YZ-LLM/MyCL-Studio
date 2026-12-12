// Prompt 233 C: Faz 8'de yerel yazım. Gerçek Ollama yok: 127.0.0.1'de rastgele kapıda sahte sunucu /api/show ve /api/chat
// cevaplarını sırayla verir, istek gövdeleri kaydedilir. Proje geçici klasörde; test koşusu sahte işlevdir.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codeText, oneLine } from "./helpers/source-text.js";

const h = vi.hoisted(() => ({ chat: [] as string[] }));
vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: vi.fn((_role: string, text: string) => {
    h.chat.push(text);
  }),
}));

import { DEFAULT_PHASE8_WRITER, type Phase8WriterConfig } from "../src/config.js";
import { estimateTokens } from "../src/ollama.js";
import type { StructurePlan } from "../src/structure-plan.js";
import {
  LOCAL_WRITER_RULE,
  LOCAL_WRITER_SYSTEM,
  extractFileCode,
  failureTail,
  localAttempts,
  localCallTimeoutMs,
  localWriterAgentSection,
  localWriterUserMessage,
  productionFiles,
  relatedFiles,
  remoteTakeoverSection,
  runLocalWriter,
  thirdAttemptSkipReason,
  type LocalTestRun,
} from "../src/phase-8-local-writer.js";
import { Phase8Controller } from "../src/phase-8.js";
import { substitute } from "../src/template-engine.js";

// ───────────── sahte Ollama ─────────────
type Reply = { content?: string; done_reason?: string; prompt_eval_count?: number; eval_count?: number; status?: number; error?: string };
let replies: Reply[] = [];
let capabilities: string[] | null = ["completion", "thinking"];
const bodies: Array<Record<string, unknown>> = [];
let server: Server;
let base = "";

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.url === "/api/show") {
        if (capabilities === null) return void res.writeHead(500).end("{}");
        return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ capabilities }));
      }
      bodies.push(JSON.parse(body) as Record<string, unknown>);
      const r = replies.shift() ?? { content: "" };
      if (r.status) return void res.writeHead(r.status, { "content-type": "application/json" }).end(JSON.stringify({ error: r.error ?? "x" }));
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      res.end(
        JSON.stringify({ message: { role: "assistant", content: r.content ?? "" }, done: false }) +
          "\n" +
          JSON.stringify({
            message: { role: "assistant", content: "" },
            done: true,
            done_reason: r.done_reason ?? "stop",
            prompt_eval_count: r.prompt_eval_count ?? 100,
            eval_count: r.eval_count ?? 50,
          }) +
          "\n",
      );
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

const code = (body: string) => "```js\n" + body + "\n```";
const PLAN: StructurePlan = {
  files: [
    {
      path: "src/sum.js",
      action: "create",
      acs: ["AC1"],
      purpose: "toplama",
      adds: ["sum"],
      signatures: ["export function sum(a, b)"],
      uses: [],
      rules: ["Adlar camelCase"],
    },
    {
      path: "src/app.js",
      action: "modify",
      acs: ["AC1"],
      purpose: "toplamı kullan",
      adds: [],
      signatures: ["export function run()"],
      uses: [{ path: "src/sum.js", signatures: ["export function sum(a, b)"] }],
      rules: ["Adlar camelCase"],
    },
    { path: "test/sum.test.js", action: "create", acs: ["AC1"], purpose: "AC1 testi", adds: [] },
  ],
  dependencies: [],
} as StructurePlan;

let root = "";
let tests: LocalTestRun[] = [];
let testRuns = 0;
const records: Array<{ event: string; detail: string }> = [];
const said: string[] = [];
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "mycl-local-writer-"));
  await mkdir(join(root, "src"), { recursive: true });
  await mkdir(join(root, "test"), { recursive: true });
  await writeFile(join(root, "src/app.js"), "export function run() { return 0; }\n");
  await writeFile(join(root, "test/sum.test.js"), "test('AC1 toplar', () => expect(sum(1, 2)).toBe(3));\n");
  replies = [];
  capabilities = ["completion", "thinking"];
  bodies.length = 0;
  tests = [];
  testRuns = 0;
  records.length = 0;
  said.length = 0;
  h.chat.length = 0;
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const writer = (o: Partial<Phase8WriterConfig> = {}): Phase8WriterConfig => ({
  ...DEFAULT_PHASE8_WRITER,
  kind: "ollama",
  ollama_url: base,
  ollama_model: "herhangi-bir-model:7b",
  ...o,
});
const run = (w = writer(), plan = PLAN) =>
  runLocalWriter({
    root,
    plan,
    rules: "# Proje kuralları\n\n## Adlandırma\n- camelCase\n",
    writer: w,
    runTests: async () => {
      testRuns++;
      return tests.shift() ?? { ran: true, green: true, output: "" };
    },
    say: (l) => said.push(l),
    record: async (event, detail) => {
      records.push({ event, detail });
    },
  });
const userOf = (b: Record<string, unknown>) => ((b.messages as Array<{ content: string }>)[1] ?? { content: "" }).content;

describe("saf yardımcılar", () => {
  it("kod çıkarımı: tek kapanmış blok; düşünme etiketi atılır; yok, kapanmamış, birden çok ve boş blok kod sayılmaz", () => {
    expect(extractFileCode("açıklama\n" + code("export const a = 1;"))).toEqual({ ok: true, code: "export const a = 1;\n" });
    expect(extractFileCode("<think>```js\nx\n```</think>\n" + code("y()"))).toEqual({ ok: true, code: "y()\n" });
    expect(extractFileCode("düz metin")).toEqual({ ok: false, why: "cevapta kod bloğu yok" });
    expect(extractFileCode("```js\nexport const a")).toEqual({ ok: false, why: "kod bloğu kapanmamış (cevap kesik)" });
    expect(extractFileCode(code("a") + "\n" + code("b"))).toEqual({ ok: false, why: "cevapta 2 kod bloğu var (tek dosya bekleniyordu)" });
    expect(extractFileCode("```js\n\n```")).toEqual({ ok: false, why: "kod bloğu boş" });
    // daha uzun çit içindeki kısa çit bloğu bölmez (ör. belge dosyası)
    expect(extractFileCode("````md\n# B\n```sh\nnpm test\n```\n````")).toEqual({ ok: true, code: "# B\n```sh\nnpm test\n```\n" });
  });

  it("deneme sırası: ayardaki sıcaklık; 0.3 ve farklı seed; düşünme kapalı yalnız model düşünmeyi bildirdiyse", () => {
    expect(localAttempts({ temperature: 0 }, true)).toEqual([
      { n: 1, temperature: 0, seed: 1 },
      { n: 2, temperature: 0.3, seed: 2 },
      { n: 3, temperature: 0.3, seed: 3, think: false },
    ]);
    expect(localAttempts({ temperature: 0.1 }, false).map((a) => a.n)).toEqual([1, 2]);
    expect(localAttempts({ temperature: 0 }, null).map((a) => a.n)).toEqual([1, 2]);
    expect(thirdAttemptSkipReason(true)).toBeNull();
    expect(thirdAttemptSkipReason(false)).toBe("model Ollama'ya düşünme yeteneği bildirmiyor");
    expect(thirdAttemptSkipReason(null)).toBe("modelin yetenek bilgisi okunamadı");
  });

  it("süre sınırı yalnız ayardaki cevap sınırından; ilgili dosya çıktıda geçen ya da hepsi; çıktının sonu", () => {
    expect(localCallTimeoutMs({ num_predict: 20000 })).toBe(60_000 + 1_000_000);
    expect(relatedFiles("FAIL test/sum.test.js › sum is not a function (src/sum.js:3)", ["src/sum.js", "src/app.js"])).toEqual(["src/sum.js"]);
    expect(relatedFiles("bir şey düştü", ["src/sum.js", "src/app.js"])).toEqual(["src/sum.js", "src/app.js"]);
    expect(failureTail("x".repeat(10), 4)).toBe("…\nxxxx");
  });

  it("girdi: kurallar ve iş tanımı; modify ise bugünkü içerik; yeniden yazımda önceki kod ve düşen çıktı", () => {
    const m = localWriterUserMessage({ path: "src/app.js", rules: "KURAL", job: "# İş tanımı: src/app.js", current: "ESKİ İÇERİK" });
    expect(m).toContain("KURAL");
    expect(m).toContain("# İş tanımı: src/app.js");
    expect(m).toContain("## Dosyanın bugünkü içeriği (src/app.js)\n```\nESKİ İÇERİK\n```");
    const r = localWriterUserMessage({ path: "src/app.js", rules: "KURAL", job: "İŞ", previous: "ÖNCEKİ", failure: "DÜŞTÜ" });
    expect(r).toContain("## Önceki yazdığın kod (src/app.js)\n```\nÖNCEKİ\n```");
    expect(r).toContain("DÜŞTÜ");
    expect(r).not.toContain("bugünkü içeriği");
  });

  it("ajan bölümleri: test dosyalarını uzak ajan yazar, üretim dosyalarını yerel yazar; devralma bölümü nedenleri taşır", () => {
    expect(productionFiles(PLAN).map((f) => f.path)).toEqual(["src/sum.js", "src/app.js"]);
    const a = localWriterAgentSection(PLAN);
    expect(a).toContain("do NOT create or change them:\n- src/sum.js\n- src/app.js\n");
    expect(a).toContain("- test/sum.test.js [AC1]");
    const t = remoteTakeoverSection({ written: ["src/sum.js"], remote: [{ path: "src/app.js", reason: "girdi sınırı aşıldı" }], red: "FAIL" });
    expect(t).toContain("- src/app.js — girdi sınırı aşıldı");
    expect(t).toContain("The local writer wrote: src/sum.js.");
    expect(t).toContain("FAIL");
    expect(LOCAL_WRITER_RULE.startsWith("\n- **Local writer active in this request:**")).toBe(true);
  });
});

describe("prompt 236: iskele uzak ajanda", () => {
  const NEW_PLAN = {
    files: [
      { path: "requirements.txt", action: "create", acs: ["AC1"], purpose: "bağımlılıklar", adds: [] },
      { path: "web/package.json", action: "create", acs: ["AC1"], purpose: "ön yüz bağımlılıkları", adds: [] },
      { path: "wallet/app.py", action: "create", acs: ["AC1"], purpose: "API", adds: [], signatures: ["def create_app()"], uses: [], rules: ["r"] },
      { path: "tests/test_app.py", action: "create", acs: ["AC1"], purpose: "tests", adds: [] },
    ],
    dependencies: [],
  } as unknown as StructurePlan;

  it("bağımlılık bildirim dosyaları yerel modele gitmez; ajan bölümü onları iskele olarak uzak ajana verir", async () => {
    expect(productionFiles(NEW_PLAN).map((f) => f.path)).toEqual(["wallet/app.py"]);
    const a = localWriterAgentSection(NEW_PLAN);
    expect(a).toContain("do NOT create or change them:\n- wallet/app.py\n");
    expect(a).toContain("dependency manifests, configuration files and folders (in the plan: requirements.txt, web/package.json).");
    expect(LOCAL_WRITER_RULE).toContain("and the project scaffold the tests need (dependency manifests, configuration, folders)");
    replies = [{ content: code("def create_app():\n    pass") }];
    const r = await run(writer(), NEW_PLAN);
    expect(bodies).toHaveLength(1);
    expect(r.written).toEqual(["wallet/app.py"]);
  });
});

describe("yerel yazım (sahte Ollama)", () => {
  it("üç deneme sırası istek gövdelerinde: sıcaklık, seed ve think; üçüncüde kod çıkınca dosya yazılır", async () => {
    replies = [{ content: "kod yok" }, { content: "yine yok" }, { content: code("export function sum(a, b) { return a + b; }") }, { content: code("export function run() { return 3; }") }];
    const r = await run();
    expect(bodies.slice(0, 3).map((b) => [(b.options as Record<string, unknown>).temperature, (b.options as Record<string, unknown>).seed, b.think])).toEqual([
      [0, 1, undefined],
      [0.3, 2, undefined],
      [0.3, 3, false],
    ]);
    expect(bodies[0]).toMatchObject({ model: "herhangi-bir-model:7b", options: { num_ctx: 24576, num_predict: 20000 } });
    expect(await readFile(join(root, "src/sum.js"), "utf-8")).toBe("export function sum(a, b) { return a + b; }\n");
    expect(r).toMatchObject({ written: ["src/sum.js", "src/app.js"], remote: [], red: null, aborted: false });
    expect(records.find((x) => x.event === "phase-8-local-write")!.detail).toMatch(
      /^path=src\/sum\.js kind=yazım attempt=3 ms=\d+ est_in=\d+ in=100 out=50 done=stop tries=1:kod-yok/,
    );
    expect(said).toContain("⚠️ src/sum.js: 1. denemede kod çıkmadı (cevapta kod bloğu yok). 2. deneme: sıcaklık 0.3, farklı seed.");
    expect(said).toContain("⚠️ src/sum.js: 2. denemede kod çıkmadı (cevapta kod bloğu yok). 3. deneme: düşünme kapalı.");
  });

  it("düşünmeyi bildirmeyen model: üçüncü deneme yok, görünür yazılır; iki denemeden sonra dosya uzak yazara", async () => {
    capabilities = ["completion"];
    replies = [{ content: "yok" }, { content: "yok" }, { content: code("export function run() { return 3; }") }];
    const r = await run();
    expect(bodies.slice(0, 2).every((b) => !("think" in b))).toBe(true);
    expect(r.remote).toEqual([{ path: "src/sum.js", reason: "2 denemede kod çıkmadı (yazım); düşünme kapalı deneme yok: model Ollama'ya düşünme yeteneği bildirmiyor" }]);
    expect(said[0]).toContain("düşünme kapalı üçüncü deneme yok: model Ollama'ya düşünme yeteneği bildirmiyor");
    expect(said).toContain(
      "⚠️ src/sum.js: 2 denemede kod çıkmadı (yazım); düşünme kapalı deneme yok: model Ollama'ya düşünme yeteneği bildirmiyor — bu dosyayı uzak yazar yazacak.",
    );
    expect(r.written).toEqual(["src/app.js"]);
  });

  it("kesik cevap (length) kod sayılmaz; çağrı hatası dosyayı görünür nedenle uzak yazara bırakır", async () => {
    replies = [{ content: code("a"), done_reason: "length" }, { status: 500, error: "out of memory" }, { content: code("export function run() {}") }];
    const r = await run();
    expect(said).toContain("⚠️ src/sum.js: 1. denemede kod çıkmadı (cevap kesik (bağlam penceresi ya da cevap sınırı doldu)). 2. deneme: sıcaklık 0.3, farklı seed.");
    expect(r.remote[0]).toEqual({ path: "src/sum.js", reason: "Ollama çağrısı hata verdi: HTTP 500: out of memory (yazım, 2. deneme)" });
  });

  it("girdi sınırı ilk çağrıdan önce ölçülür: aşınca çağrı yapılmaz, dosya ve token sayısı görünür", async () => {
    const r = await run(writer({ input_limit: 50 }));
    expect(bodies).toHaveLength(0);
    expect(r.remote).toHaveLength(2);
    expect(r.remote[0]!.reason).toMatch(/^girdi sınırı aşıldı: ~\d+ token > 50 \(yazım, 1\. deneme\)$/);
    expect(said.some((l) => l.startsWith("⚠️ src/sum.js: girdi sınırı aşıldı: ~"))).toBe(true);
    expect(testRuns).toBe(0);
  });

  it("modify: dosyanın bugünkü içeriği girdide", async () => {
    replies = [{ content: code("export function sum() {}") }, { content: code("export function run() {}") }];
    await run();
    expect(userOf(bodies[1]!)).toContain("## Dosyanın bugünkü içeriği (src/app.js)\n```\nexport function run() { return 0; }\n```");
    expect(userOf(bodies[0]!)).not.toContain("bugünkü içeriği");
    // iş tanımına uzak ajanın yazdığı test metni girer
    expect(userOf(bodies[0]!)).toContain("test('AC1 toplar'");
  });

  it("test düşünce ilgili dosya en çok iki kez yeniden yazılır; yine düşerse iş uzak yazara geçer", async () => {
    replies = [
      { content: code("export function sum() { return 0; }") },
      { content: code("export function run() {}") },
      { content: code("export function sum(a, b) { return a - b; }") },
      { content: code("export function sum(a, b) { return a * b; }") },
    ];
    tests = [
      { ran: true, green: false, output: "FAIL src/sum.js expected 3" },
      { ran: true, green: false, output: "FAIL src/sum.js expected 3" },
      { ran: true, green: false, output: "FAIL src/sum.js expected 3" },
    ];
    const r = await run();
    expect(bodies).toHaveLength(4); // iki yazım + yalnız ilgili dosyanın iki yeniden yazımı
    expect(userOf(bodies[2]!)).toContain("## Önceki yazdığın kod (src/sum.js)\n```\nexport function sum() { return 0; }\n```");
    expect(userOf(bodies[2]!)).toContain("FAIL src/sum.js expected 3");
    expect(testRuns).toBe(3);
    expect(r.red).toContain("FAIL src/sum.js expected 3");
    expect(said).toContain("⚠️ Yerel modelin kodu iki yeniden yazımdan sonra da testleri geçemedi — iş bugünkü uzak yazara geçiyor.");
    expect(records.some((x) => x.event === "phase-8-local-fallback" && x.detail.startsWith('path=* reason="iki yeniden yazımdan sonra testler düşüyor"'))).toBe(true);
  });

  it("girdi sınırı yeniden yazımda da ölçülür: aşınca o dosya uzak yazara, çağrı yapılmaz", async () => {
    replies = [{ content: code("export function sum() { return 0; }") }, { content: code("export function run() {}") }];
    const first = estimateTokens(LOCAL_WRITER_SYSTEM + "x".repeat(3000));
    tests = [{ ran: true, green: false, output: `FAIL src/sum.js\n${"y".repeat(20_000)}` }];
    const r = await run(writer({ input_limit: first + 400 }));
    expect(bodies).toHaveLength(2);
    expect(r.remote).toHaveLength(1);
    expect(r.remote[0]!.path).toBe("src/sum.js");
    expect(r.remote[0]!.reason).toMatch(/^girdi sınırı aşıldı: ~\d+ token > \d+ \(yeniden yazım 1, 1\. deneme\)$/);
  });

  it("prompt 234: ısı düzeyi verilirse her çağrının başında ve sonunda okunur, kayda heat=önce>sonra", async () => {
    replies = [{ content: code("a()") }, { content: code("b()") }];
    const levels = [0, 2, 2, 1];
    const r = await runLocalWriter({
      root,
      plan: PLAN,
      rules: "K",
      writer: writer(),
      runTests: async () => ({ ran: true, green: true, output: "" }),
      say: (l) => said.push(l),
      record: async (event, detail) => {
        records.push({ event, detail });
      },
      heatLevel: async () => levels.shift() ?? null,
    });
    expect(r.written).toHaveLength(2);
    const w = records.filter((x) => x.event === "phase-8-local-write").map((x) => x.detail);
    expect(w[0]).toMatch(/ done=stop heat=0>2 tries=/);
    expect(w[1]).toMatch(/ done=stop heat=2>1 tries=/);
  });

  it("testler geçerse yeniden yazım yok; test komutu koşamazsa görünür satır", async () => {
    replies = [{ content: code("a()") }, { content: code("b()") }];
    tests = [{ ran: false, green: false, output: "" }];
    const r = await run();
    expect(r.red).toBeNull();
    expect(said.some((l) => l.includes("test koşusu yapılamadı"))).toBe(true);
    expect(bodies).toHaveLength(2);
  });
});

describe("Faz 8 bağlantısı", () => {
  const ctrl = (config: Record<string, unknown>, state: Record<string, unknown> = {}) =>
    new Phase8Controller({ state: { project_root: root, ...state } as never, config: config as never, spec: {} as never });

  it("yerel yazar seçili değilken karar sessizce null (bugünkü akış; ileti ve kayıt yok)", async () => {
    expect(await (ctrl({}) as unknown as { localWriterDecision(): Promise<unknown> }).localWriterDecision()).toBeNull();
    expect(h.chat).toEqual([]);
  });

  it("seçiliyken koşul tutmazsa görünür neden: mühürlü plan yok, düzeltme kipi, iş parçası", async () => {
    const cfg = { phase8_writer: writer() };
    expect(await (ctrl(cfg) as unknown as { localWriterDecision(): Promise<unknown> }).localWriterDecision()).toBeNull();
    const fix = ctrl(cfg) as unknown as { isFixMode: boolean; localWriterDecision(): Promise<unknown> };
    fix.isFixMode = true;
    await fix.localWriterDecision();
    const piece = new Phase8Controller({ state: { project_root: root } as never, config: cfg as never, spec: {} as never, isPiece: true });
    await (piece as unknown as { localWriterDecision(): Promise<unknown> }).localWriterDecision();
    expect(h.chat).toEqual([
      "🖥️ Faz 8 yerel yazar kullanılmıyor: mühürlü dosya planı yok — kodu bugünkü uzak yazar yazıyor.",
      "🖥️ Faz 8 yerel yazar kullanılmıyor: düzeltme kipi (düzeltmeleri uzak yazar yapar) — kodu bugünkü uzak yazar yazıyor.",
      "🖥️ Faz 8 yerel yazar kullanılmıyor: iş parçası (iş parçalarının kodunu uzak yazar yazar) — kodu bugünkü uzak yazar yazıyor.",
    ]);
    const audit = await readFile(join(root, ".mycl/audit.log"), "utf-8");
    expect(audit.split("\n").filter((l) => l.includes('"phase-8-local-fallback"'))).toHaveLength(3);
  });

  it("şablon: yerel yazım kapalıyken bugünkü metin (yer tutucu boş), açıkken tek koşullu talimat", () => {
    const raw = readFileSync(new URL("../../assets/templates/phase-08-tdd.md", import.meta.url), "utf-8");
    expect(raw.split("{{LOCAL_WRITER_RULE}}").length - 1).toBe(1);
    const vars = { PROJECT_ROOT: "/p", SPEC_PATH: "s.md", DEV_COMMAND: "npm run dev", NO_WALL_CLOCK_TEST_RULE: "R", RULE_SUPPRESSION_BAN: "B" };
    const off = substitute(raw, { ...vars, LOCAL_WRITER_RULE: "" });
    expect(off).toBe(substitute(raw.replace("{{LOCAL_WRITER_RULE}}", ""), vars));
    expect(off).not.toContain("Local writer active");
    expect(substitute(raw, { ...vars, LOCAL_WRITER_RULE }).split("Local writer active").length - 1).toBe(1);
  });

  it("kaynak: uzak ajan önce, yerel yazım sonra; devralma koşullu talimatsız şablonla; yazar olayı gerçekte yazan model", () => {
    const p8 = oneLine(codeText(readFileSync(new URL("../src/phase-8.ts", import.meta.url), "utf-8")));
    expect(p8).toContain('systemPrompt = render(local ? LOCAL_WRITER_RULE : "");');
    expect(p8).toContain("if (local) initialMessage += localWriterAgentSection(local.plan);");
    expect(p8).toContain('const outcome = await this.base.run(); if (!(await this.settleCodegen(outcome))) return "fail";');
    expect(p8).toContain('systemPrompt: systemPrompt.replace(LOCAL_WRITER_RULE, ""), initialUserMessage: remoteInitialMessage + remoteTakeoverSection(res),');
    expect(p8).toContain("detail: `model=${local.writer.ollama_model}`,");
    expect(p8.indexOf("const res = await this.runLocalWriting(local);")).toBeLessThan(p8.indexOf("await this.runIntegrityAnchor();"));
  });
});
