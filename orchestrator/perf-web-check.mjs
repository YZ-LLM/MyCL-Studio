#!/usr/bin/env node
// perf-web-check — SAYFA PERFORMANS SKORU (Lighthouse) + bütçe kapısı.
//
// NEDEN (2026-08-03): Faz 12 gerçek ölçüm yapmıyordu (MyCL'in kendi şablonu `perf` komutunu build'e
// eşitliyordu). Kullanıcının ürün amacı açıkça "performanslı" olduğu için kapının GERÇEKTEN ölçmesi gerek.
//
// Prompt 293 (deneme 316: geliştirme sunucusunda 49/100 "bütçe içinde" geçti; Ümit: "Alt sınır konsun"): skor kullanıcının
// göreceği hızı temsil eden ÜRETİM derlemesinden gelir. Faz 12 ölçümlerden önce profilin `build` komutunu koşar; bu araç
// derleme çıktısında `index.html` bulursa onu kendi küçük sunucusuyla (sıkıştırmalı, tek sayfa uygulaması geri dönüşlü)
// açar ve ölçer (`env: "prod"`, alt sınır PROD_SCORE_FLOOR). Derleme çıktısı sayfa olarak sunulamıyorsa (sunucu tarafında
// çizilen uygulama) geliştirme sunucusunu temele göre gerileme için eskisi gibi ölçer ama SESSİZ GEÇMEZ: alt sınır
// uygulanamadığı için atlama (çıkış 3) bildirir.
//
// STACK BAĞIMSIZ: hedef projeye hiçbir şey KURULMAZ. Orkestratörün kendi Chromium'u (playwright) + kendi lighthouse
// bağımlılığı + node:http kullanılır. Next/Vite/Go/Rails fark etmez.
//
// YANLIŞ ALARM SAVUNMASI: ihlalde İKİNCİ ölçüm alınıp medyan kullanılır (tek seferlik dalgalanma düşürmez).
//
// Çıkış: 0 = bütçe içinde / temel kaydedildi · 1 = bütçe aşıldı · 3 = ölçülemedi ya da alt sınır uygulanamadı (atlama)

import { promises as fs } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

const projectRoot = process.argv[2] ?? process.cwd();
const BUDGET_REL = join(".mycl", "perf-budget.json");
const CANDIDATE_PORTS = [5173, 5174, 4173, 3000, 8080, 4321];
const PROBE_TIMEOUT_MS = 2000;
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".ico": "image/x-icon", ".wasm": "application/wasm",
  ".woff": "font/woff", ".woff2": "font/woff2", ".txt": "text/plain", ".webmanifest": "application/manifest+json",
};
const COMPRESSIBLE = /^(text\/|application\/(json|manifest\+json|javascript)|image\/svg)/;

const {
  BUILD_OUTPUT_CANDIDATES,
  DEFAULT_PERF_BUDGET,
  PROD_SCORE_FLOOR,
  decidePerf,
  nextBaseline,
  medianMeasurement,
  prodBuildIsFresh,
} = await import(pathToFileURL(join(import.meta.dirname, "dist", "perf-budget.js")).href);

// 2026-11-28 (prompt 30): MyCL uygulamayı açtığında portunu `.mycl/app-port`'a yazar (Django 8000, Flask 5000…
// sabit listede yok). Önce o denenir; dosya yoksa/bozuksa yalnız sabit liste (eski davranış).
async function recordedPort() {
  try {
    const n = Number.parseInt((await fs.readFile(join(projectRoot, ".mycl", "app-port"), "utf-8")).trim(), 10);
    return Number.isInteger(n) && n > 0 && n < 65536 ? n : null;
  } catch {
    return null;
  }
}

async function findLiveUrl() {
  const first = await recordedPort();
  const ports = first !== null ? [first, ...CANDIDATE_PORTS.filter((p) => p !== first)] : CANDIDATE_PORTS;
  for (const port of ports) {
    const url = `http://localhost:${port}/`;
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(t);
      if (res.status < 500) return url;
    } catch {
      /* bu port kapalı — sıradaki */
    }
  }
  return null;
}

/** Sayfa olarak sunulabilen üretim derlemesi: aday klasörlerden `index.html` içeren, en son değişen. */
async function findProdBuild() {
  const found = [];
  for (const rel of BUILD_OUTPUT_CANDIDATES) {
    try {
      const st = await fs.stat(join(projectRoot, rel, "index.html"));
      if (st.isFile()) found.push({ rel, mtime: st.mtimeMs });
    } catch {
      /* bu adayda sayfa yok */
    }
  }
  found.sort((a, b) => b.mtime - a.mtime);
  return found[0] ?? null;
}

/** MyCL kaydı (.mycl/audit.log): derleme çıktısının bu fazda derlenip derlenmediğini söyler (prodBuildIsFresh). */
async function auditEvents() {
  try {
    return (await fs.readFile(join(projectRoot, ".mycl", "audit.log"), "utf-8"))
      .split("\n")
      .flatMap((l) => {
        try {
          return l.trim() ? [JSON.parse(l)] : [];
        } catch {
          return [];
        }
      });
  } catch {
    return [];
  }
}

/** Dosya olmayan istek (veri çağrısı) çalışan uygulamaya aktarılır: sayfa verisiyle birlikte ölçülür, hata ekranıyla değil. */
function proxyTo(upstream, req, res) {
  const target = new URL(req.url ?? "/", upstream);
  const out = httpRequest(target, { method: req.method, headers: { ...req.headers, host: target.host } }, (up) => {
    res.writeHead(up.statusCode ?? 502, up.headers);
    up.pipe(res);
  });
  out.on("error", () => {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  req.pipe(out);
}

async function readFileIn(root, pathname) {
  const target = resolve(root, `.${decodeURIComponent(pathname)}`);
  if (target !== root && !target.startsWith(root + sep)) return null;
  try {
    const st = await fs.stat(target);
    if (st.isFile()) return { body: await fs.readFile(target), ext: extname(target).toLowerCase() };
    if (st.isDirectory()) return await readFileIn(root, `${pathname.replace(/\/$/, "")}/index.html`);
  } catch {
    /* yok */
  }
  return null;
}

/**
 * Üretim derlemesini sunan küçük sunucu: gerçek barındırma gibi sıkıştırır; sayfa isteğinde bilinmeyen yol index.html'e
 * döner; öteki bilinmeyen istek (ör. /api/…) çalışan uygulama varsa ona aktarılır.
 */
async function serveStatic(dir, upstream) {
  const root = resolve(projectRoot, dir);
  const server = createServer(async (req, res) => {
    try {
      const pathname = new URL(req.url ?? "/", "http://x").pathname;
      let file = req.method === "GET" || req.method === "HEAD" ? await readFileIn(root, pathname) : null;
      if (!file && String(req.headers.accept ?? "").includes("text/html")) file = await readFileIn(root, "/index.html");
      if (!file && upstream) {
        proxyTo(upstream, req, res);
        return;
      }
      if (!file) {
        res.writeHead(404).end();
        return;
      }
      const type = TYPES[file.ext] ?? "application/octet-stream";
      const gzip = COMPRESSIBLE.test(type) && String(req.headers["accept-encoding"] ?? "").includes("gzip");
      const body = gzip ? gzipSync(file.body) : file.body;
      res.writeHead(200, { "content-type": type, ...(gzip ? { "content-encoding": "gzip" } : {}) }).end(body);
    } catch {
      res.writeHead(500).end();
    }
  });
  await new Promise((ok, fail) => server.once("error", fail).listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() };
}

/** Düşük kalan ölçüler ve en büyük kazanç fırsatları: onarımın neyi düzelteceğini görmesi için. */
function lighthouseHints(lhr) {
  const audits = lhr?.audits ?? {};
  const metrics = ["first-contentful-paint", "largest-contentful-paint", "total-blocking-time", "cumulative-layout-shift", "speed-index"]
    .map((id) => audits[id])
    .filter((a) => a?.displayValue)
    .map((a) => `${a.title}: ${a.displayValue}`);
  const chances = Object.values(audits)
    .filter((a) => a?.details?.type === "opportunity" && typeof a.score === "number" && a.score < 0.9)
    .sort((a, b) => (b.details.overallSavingsMs ?? 0) - (a.details.overallSavingsMs ?? 0))
    .slice(0, 5)
    .map((a) => `fırsat: ${a.title}${a.displayValue ? ` — ${a.displayValue}` : ""}`);
  return [...metrics, ...chances];
}

/** Tek ölçüm: Chromium'u uzaktan hata ayıklama portuyla aç, lighthouse ona bağlansın. */
async function measureOnce(chromium, lighthouse, url) {
  const port = 9222 + Math.floor(process.pid % 500);
  const browser = await chromium.launch({ args: [`--remote-debugging-port=${port}`] });
  try {
    const runnerResult = await lighthouse(
      url,
      { port, output: "json", logLevel: "error", onlyCategories: ["performance"] },
      undefined,
    );
    const score = runnerResult?.lhr?.categories?.performance?.score;
    return { score: typeof score === "number" ? Math.round(score * 100) : undefined, hints: lighthouseHints(runnerResult?.lhr) };
  } finally {
    await browser.close().catch(() => {});
  }
}

let server = null;
function done(code, text) {
  process.stdout.write(text);
  server?.close();
  process.exit(code);
}

const built = await findProdBuild();
// Bu fazda derlenmemiş (eski) çıktı ürün sayılmaz: onunla ölçülen skor ürünü göstermez, onarım da onu değiştiremez.
const prod = built && prodBuildIsFresh(await auditEvents(), built.mtime) ? built : null;
const noProdWhy = built
  ? `derleme çıktısı (${built.rel}) bu fazda derlenmedi`
  : "derleme çıktısında sayfa (index.html) yok";
const live = await findLiveUrl();
let url;
let env;
if (prod) {
  try {
    server = await serveStatic(prod.rel, live);
  } catch (e) {
    done(3, `perf-web: üretim derlemesi (${prod.rel}) sunulamadı (${String(e).slice(0, 120)}) — performans ÖLÇÜLEMEDİ, 'temiz' sayılmaz\n`);
  }
  url = server.url;
  env = "prod";
} else {
  url = live;
  env = "dev";
  if (!url)
    done(
      3,
      `perf-web: ${noProdWhy} ve çalışan uygulama bulunamadı (5173/3000/8080… kapalı) — performans ÖLÇÜLEMEDİ, 'temiz' sayılmaz\n`,
    );
}

let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  done(3, "perf-web: playwright yok — ölçüm yapılamadı\n");
}
let lighthouse;
try {
  ({ default: lighthouse } = await import("lighthouse"));
} catch {
  done(3, "perf-web: lighthouse yok — ölçüm yapılamadı\n");
}

let first;
try {
  first = await measureOnce(chromium, lighthouse, url);
} catch (e) {
  done(3, `perf-web: ölçüm başarısız (${String(e).slice(0, 140)}) — 'temiz' sayılmaz\n`);
}
if (first.score === undefined) done(3, "perf-web: skor üretilemedi — ölçüm YAPILAMADI\n");

const budgetPath = join(projectRoot, BUDGET_REL);
async function readBudget() {
  try {
    return { ...DEFAULT_PERF_BUDGET, ...JSON.parse(await fs.readFile(budgetPath, "utf-8")) };
  } catch {
    return { ...DEFAULT_PERF_BUDGET };
  }
}
const budget = await readBudget();

let measurement = { score: first.score, env };
let hints = first.hints;
let outcome = decidePerf(measurement, budget);

// YANLIŞ ALARM SAVUNMASI: ihlal göründüyse ikinci ölçüm + medyan (tek seferlik dalgalanma düşürmesin).
if (outcome.kind === "fail") {
  try {
    const second = await measureOnce(chromium, lighthouse, url);
    if (second.score !== undefined) {
      measurement = medianMeasurement(measurement, { score: second.score, env });
      outcome = decidePerf(measurement, budget);
      hints = second.hints.length > 0 ? second.hints : hints;
      process.stdout.write(`perf-web: ikinci ölçüm alındı (${first.score} ve ${second.score}) → medyan ${measurement.score}\n`);
    }
  } catch {
    /* ikinci ölçüm alınamadı — ilk sonuç geçerli */
  }
}

const where = env === "prod" ? `üretim derlemesi ${prod.rel}` : `geliştirme sunucusu ${url}`;
if (outcome.kind === "fail") {
  done(
    1,
    `perf-web: PERFORMANS BÜTÇESİ AŞILDI (${where})\n` +
      outcome.reasons.map((r) => `  - ${r}`).join("\n") +
      "\n" +
      hints.map((h) => `  · ${h}`).join("\n") +
      "\n  Ürünü hızlandırarak düzelt; ölçüm ya da bütçe dosyası gevşetilmez.\n",
  );
}

// Temeli yazmadan hemen önce dosyayı yeniden oku: paket boyutu ölçümü aynı anda kendi temelini yazmış olabilir.
const latest = await readBudget();
latest.baseline = nextBaseline(measurement, latest);
try {
  await fs.mkdir(join(projectRoot, ".mycl"), { recursive: true });
  await fs.writeFile(budgetPath, JSON.stringify(latest, null, 2) + "\n", "utf-8");
} catch (e) {
  process.stdout.write(`perf-web: uyarı — bütçe dosyası yazılamadı (${String(e).slice(0, 80)})\n`);
}
// `report_only` (kullanıcının bütçe dosyasında açtığı, hiç düşürmez) geliştirme yolunda eskisi gibi geçer.
if (env === "dev" && outcome.kind !== "report_only")
  done(
    3,
    `perf-web: üretim derlemesi ölçülemedi (${noProdWhy}) — üretim alt sınırı ${PROD_SCORE_FLOOR} UYGULANAMADI; ` +
      `geliştirme sunucusu skoru ${measurement.score}/100 ` +
      `${outcome.kind === "baseline_recorded" ? "temel olarak kaydedildi" : "temele göre gerilemedi"} (${url})\n`,
  );
done(
  0,
  `perf-web: ${outcome.kind === "baseline_recorded" ? "temel kaydedildi" : "bütçe içinde"} — ` +
    `sayfa performans skoru ${measurement.score}/100, ${where}${env === "prod" ? ` (alt sınır ${PROD_SCORE_FLOOR})` : ""}\n`,
);
