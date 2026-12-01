import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { ensureViteRuntimeInjection, viteSourceEditAllowed } from "../src/vite-runtime-injector.js";

describe("vite-runtime-injector (v15.2 Core port substitution)", () => {
  let projectRoot: string;

  beforeEach(async () => {
    projectRoot = await mkdtemp(join(tmpdir(), "mycl-vite-injector-"));
  });

  afterEach(async () => {
    await rm(projectRoot, { recursive: true, force: true });
  });

  it("skips silently when no vite.config.* present", async () => {
    const result = await ensureViteRuntimeInjection(projectRoot);
    expect(result.injected).toBe(false);
    expect(result.configPath).toBeNull();
  });

  it("substitutes {{MYCL_RUNTIME_PORT}} when copying plugin", async () => {
    // Minimal vite.config.js
    await fs.writeFile(
      join(projectRoot, "vite.config.js"),
      `import { defineConfig } from 'vite';\nexport default defineConfig({ plugins: [] });\n`,
    );

    const result = await ensureViteRuntimeInjection(projectRoot);
    expect(result.injected).toBe(true);

    // Plugin .mycl/runtime-error-plugin.cjs içine kopyalandı; placeholder
    // substitute edildi (runtime port veya 9273 fallback).
    const plugin = await fs.readFile(
      join(projectRoot, ".mycl", "runtime-error-plugin.cjs"),
      "utf-8",
    );
    // Placeholder kalmamalı
    expect(plugin).not.toContain("{{MYCL_RUNTIME_PORT}}");
    // Geçerli port substitute edilmiş olmalı (9273 fallback veya gerçek port)
    // Prompt 129: iletim sunucu tarafında yapılır; MyCL 127.0.0.1'e bağlandığı için adres 127.0.0.1 (port doldurma aynı).
    expect(plugin).toMatch(/127\.0\.0\.1:\d+\/__mycl\/runtime-error/);
  });

  it("idempotent — second call is no-op on config", async () => {
    await fs.writeFile(
      join(projectRoot, "vite.config.js"),
      `import { defineConfig } from 'vite';\nexport default defineConfig({ plugins: [] });\n`,
    );
    const first = await ensureViteRuntimeInjection(projectRoot);
    expect(first.injected).toBe(true);
    const configAfterFirst = await fs.readFile(
      join(projectRoot, "vite.config.js"),
      "utf-8",
    );

    const second = await ensureViteRuntimeInjection(projectRoot);
    expect(second.injected).toBe(true);
    const configAfterSecond = await fs.readFile(
      join(projectRoot, "vite.config.js"),
      "utf-8",
    );
    expect(configAfterSecond).toBe(configAfterFirst);
  });
});

describe("vite-runtime-injector · non-destructive guard (yabancı-köken, mahkeme BLOK-1)", () => {
  let projectRoot: string;
  beforeEach(async () => {
    projectRoot = await mkdtemp(join(tmpdir(), "mycl-vite-guard-"));
  });
  afterEach(async () => {
    await rm(projectRoot, { recursive: true, force: true });
  });

  it("allowSourceEdit=false → yabancı vite.config'e TEK BYTE dokunmaz + skippedSourceEdit", async () => {
    const original = `import { defineConfig } from 'vite';\nexport default defineConfig({ plugins: [] });\n`;
    await fs.writeFile(join(projectRoot, "vite.config.js"), original);
    const result = await ensureViteRuntimeInjection(projectRoot, { allowSourceEdit: false });
    expect(result.injected).toBe(false);
    expect(result.skippedSourceEdit).toBe(true);
    // Yabancı kaynak AYNEN korunmalı.
    const after = await fs.readFile(join(projectRoot, "vite.config.js"), "utf-8");
    expect(after).toBe(original);
    // .mycl/ plugin de kopyalanmamalı (foreign projeye hiç yazma).
    await expect(
      fs.readFile(join(projectRoot, ".mycl", "runtime-error-plugin.cjs"), "utf-8"),
    ).rejects.toThrow();
  });

  it("allowSourceEdit=true (varsayılan) → eski davranış (enjekte eder)", async () => {
    await fs.writeFile(
      join(projectRoot, "vite.config.js"),
      `import { defineConfig } from 'vite';\nexport default defineConfig({ plugins: [] });\n`,
    );
    const result = await ensureViteRuntimeInjection(projectRoot, { allowSourceEdit: true });
    expect(result.injected).toBe(true);
    expect(result.skippedSourceEdit).toBeUndefined();
  });
});

describe("viteSourceEditAllowed (origin tabanlı non-destructive kapı)", () => {
  it("MyCL projesi (origin yok / 'mycl') → true (serbest düzenleme)", () => {
    expect(viteSourceEditAllowed({})).toBe(true);
    expect(viteSourceEditAllowed({ origin: "mycl" })).toBe(true);
  });
  it("yabancı proje, onaysız → false (kaynak-edit yok)", () => {
    expect(viteSourceEditAllowed({ origin: "foreign" })).toBe(false);
    expect(viteSourceEditAllowed({ origin: "foreign", source_edit_approved: false })).toBe(false);
  });
  it("yabancı proje, kullanıcı onaylı → true", () => {
    expect(viteSourceEditAllowed({ origin: "foreign", source_edit_approved: true })).toBe(true);
  });
});

// Prompt 129 (deneme 102-104): eklenti sayfaya SATIR İÇİ betik koyuyordu; MyCL'in Faz 5 şablonunun istediği CSP
// (`script-src 'self'`, `connect-src 'self'`) onu engelliyor, Faz 16 düzelticileri ürünün politikasını gevşetiyordu.
// Artık betik aynı kökenden dosya olarak sunulur, hata gövdesi aynı kökene POST edilir ve sunucu tarafında MyCL'e iletilir.
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

const PLUGIN_ASSET_129 = fileURLToPath(new URL("../../assets/scripts/mycl-runtime-error-plugin.cjs", import.meta.url));
type Mw = (req: unknown, res: unknown, next: () => void) => void;
interface PluginMod {
  (): { name: string; apply: string; transformIndexHtml(h: string): string; configureServer(s: { middlewares: { use(fn: Mw): void } }): void };
  runtimeErrorMiddleware: Mw;
  BROWSER_SCRIPT: string;
}

async function loadPlugin(port: number): Promise<{ mod: PluginMod; dir: string }> {
  const dir = await mkdtemp(join(tmpdir(), "mycl-plugin-129-"));
  const src = (await fs.readFile(PLUGIN_ASSET_129, "utf-8")).replace(/\{\{MYCL_RUNTIME_PORT\}\}/g, String(port));
  const file = join(dir, "runtime-error-plugin.cjs");
  await fs.writeFile(file, src);
  return { mod: createRequire(import.meta.url)(file) as PluginMod, dir };
}

function fakeRes() {
  const r = { statusCode: 0, headers: {} as Record<string, string>, body: "", ended: false };
  return Object.assign(r, {
    setHeader: (k: string, v: string) => { r.headers[k.toLowerCase()] = v; },
    end: (b?: string) => { if (b) r.body += b; r.ended = true; },
  });
}
const post = (body: string) => Object.assign(Readable.from([Buffer.from(body)]), { method: "POST", url: "/__mycl/runtime-error" });
const until = async (cond: () => boolean) => { for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 10)); };

describe("runtime-error eklentisi — satır içi betik yok, aynı köken (prompt 129)", () => {
  it("(a) transformIndexHtml satır içi gövde koymaz; etiket src taşır; yalnız geliştirme sunucusunda (vite build etkilenmez)", async () => {
    const { mod, dir } = await loadPlugin(9273);
    try {
      const p = mod();
      expect(p.apply).toBe("serve");
      const html = p.transformIndexHtml("<html><head><title>x</title></head><body></body></html>");
      expect(html).toContain('<script src="/__mycl/runtime-error-reporter.js"></script>\n</head>');
      expect(html).not.toContain("__myclRuntimeErrorBooted");
      expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/); // gövdeli (src'siz) script etiketi yok
      // Tarayıcı betiği aynı kökendeki göreli yola gönderir; MyCL'in portu tarayıcıya hiç gitmez.
      expect(mod.BROWSER_SCRIPT).toContain('var endpoint = "/__mycl/runtime-error";');
      expect(mod.BROWSER_SCRIPT).not.toContain("127.0.0.1");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("(b) GET yolu betiği JavaScript içerik türüyle döndürür; başka yollar sonraki ara katmana geçer", async () => {
    const { mod, dir } = await loadPlugin(9273);
    try {
      const res = fakeRes();
      mod.runtimeErrorMiddleware({ method: "GET", url: "/__mycl/runtime-error-reporter.js?v=1" }, res, () => { throw new Error("next"); });
      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toBe("application/javascript; charset=utf-8");
      expect(res.body).toBe(mod.BROWSER_SCRIPT);
      let nexted = false;
      mod.runtimeErrorMiddleware({ method: "GET", url: "/index.html" }, fakeRes(), () => { nexted = true; });
      expect(nexted).toBe(true);
      // configureServer ara katmanı kaydeder.
      const used: Mw[] = [];
      mod().configureServer({ middlewares: { use: (fn) => used.push(fn) } });
      expect(used).toEqual([mod.runtimeErrorMiddleware]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("(c) POST yolu gövdeyi MyCL ucuna aynen iletir ve 204 döner; uç kapalıyken de 204", async () => {
    const received: string[] = [];
    const server: Server = createServer((req, res) => {
      let b = "";
      req.on("data", (c) => (b += c));
      req.on("end", () => { received.push(`${req.method} ${req.url} ${b}`); res.writeHead(204); res.end(); });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const port = (server.address() as { port: number }).port;
    const { mod, dir } = await loadPlugin(port);
    try {
      // Gövde biçimi aynen (kind, message, source, stack, url, status).
      const body = JSON.stringify({ kind: "fetch_error", message: "GET /api → HTTP 500", source: "/api", stack: null, url: "/api", status: 500 });
      const res = fakeRes();
      mod.runtimeErrorMiddleware(post(body), res, () => { throw new Error("next"); });
      await until(() => received.length > 0);
      expect(res.statusCode).toBe(204);
      expect(received).toEqual([`POST /__mycl/runtime-error ${body}`]);
      for (const k of ["kind:", "message:", "source:", "stack:", "url:", "status:"]) expect(mod.BROWSER_SCRIPT).toContain(k);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
    // Uç kapalı (sunucu kapatıldı) → yine 204, hata fırlamaz.
    const res2 = fakeRes();
    mod.runtimeErrorMiddleware(post('{"kind":"window_error"}'), res2, () => {});
    await until(() => res2.ended);
    expect(res2.statusCode).toBe(204);
    await new Promise((r) => setTimeout(r, 50));
    await rm(dir, { recursive: true, force: true });
  });
});

describe("var olan projedeki eski kopya yenilenir (prompt 129)", () => {
  let projectRoot: string;
  beforeEach(async () => {
    projectRoot = await mkdtemp(join(tmpdir(), "mycl-vite-129-"));
    await fs.writeFile(join(projectRoot, "vite.config.js"), `import { defineConfig } from 'vite';\nexport default defineConfig({ plugins: [] });\n`);
  });
  afterEach(async () => {
    await rm(projectRoot, { recursive: true, force: true });
  });
  const stdoutChat = async (fn: () => Promise<unknown>): Promise<string> => {
    let out = "";
    const orig = process.stdout.write.bind(process.stdout);
    (process.stdout as unknown as { write: (c: unknown) => boolean }).write = (c: unknown) => { out += String(c); return true; };
    try { await fn(); } finally { (process.stdout as unknown as { write: typeof orig }).write = orig; }
    return out;
  };

  it("(d) eski içerikli kopya yenilenir ve görünür söylenir; güncel kopyaya dokunulmaz, ileti yok", async () => {
    await fs.mkdir(join(projectRoot, ".mycl"), { recursive: true });
    const target = join(projectRoot, ".mycl", "runtime-error-plugin.cjs");
    await fs.writeFile(target, '// eski sürüm\nconst tag = `<script type="text/javascript">inline</script>`;\n');
    const first = await stdoutChat(() => ensureViteRuntimeInjection(projectRoot));
    const refreshed = await fs.readFile(target, "utf-8");
    expect(refreshed).toContain('const REPORTER_PATH = "/__mycl/runtime-error-reporter.js";');
    expect(refreshed).not.toContain('<script type="text/javascript">');
    expect(first).toContain("güncel sürümle yenilendi");
    const stat1 = await fs.stat(target);
    const second = await stdoutChat(() => ensureViteRuntimeInjection(projectRoot));
    expect(await fs.readFile(target, "utf-8")).toBe(refreshed);
    expect((await fs.stat(target)).mtimeMs).toBe(stat1.mtimeMs);
    expect(second).not.toContain("güncel sürümle yenilendi");
  });

  it("ilk kopyalamada (dosya yokken) ileti yok — bugünkü gibi", async () => {
    const out = await stdoutChat(() => ensureViteRuntimeInjection(projectRoot));
    expect(out).not.toContain("güncel sürümle yenilendi");
  });
});
