#!/usr/bin/env node
// osv-scan — bağımlılık zafiyeti taraması, STACK BAĞIMSIZ (osv-scanner sarmalayıcısı).
//
// NEDEN (2026-08-03): Faz 13'ün ana komutu stack profilinden geliyor (npm audit / pip-audit / cargo audit …)
// ve dört stack'te (dart/deno/flutter/swift) TANIMLI DEĞİL → o projelerde bağımlılık zafiyeti hiç
// taranmıyordu. osv-scanner tek araçla pubspec.lock, Package.resolved, composer.lock, go.mod, Cargo.lock,
// package-lock.json, requirements.txt, mix.lock, pom.xml … okur → boşluğu gerçekten kapatır.
//
// SAHTE TEMİZ KORUMASI (nuclei dersi): "0 bulgu" iki farklı şey olabilir — (a) gerçekten temiz,
// (b) hiçbir kilit dosyası tanınmadı. İkisini karıştırmak sessiz sahte yeşildir. Bu yüzden ham komut
// yerine bu sarmalayıcı: hiçbir kaynak taranmadıysa exit 3 (kapı bunu ATLAMA sayar, "geçti" DEĞİL).
//
// Çıkış kodları: 0 = tarandı; kapıyı düşüren bulgu yok (7.0 altı bulgular "bilgi" olarak yazılır, sessiz temiz yok)
//                1 = kapıyı düşüren bulgu var (CVSS 7.0 ve üstü ya da önemi okunamayan)
//                3 = taranacak kilit dosyası yok (atlama) · 127 = araç kurulu değil ("aracı kur" işi)
//
// ÖNEM EŞİĞİ (2026-11-28, prompt 37): eskiden her bulguda düşüyordu, satırda ne önem ne bağımlılık türü vardı
// (koşu 44: "17 zafiyet", 15'i geliştirme bağımlılığı); dört sunuculu projenin dördünde kabul edilerek geçildi.
// Artık 7.0 ve üstü (ya da önemi okunamayan) bulgu kapıyı düşürür — üretim ya da geliştirme fark etmez
// (geliştirme aracındaki kritik açık geliştiricinin makinesini etkiler; MyCL o araçları kendisi de koşturuyor).
// Alanlar (osv-scanner 2.7.1): packages[].dependency_groups (geliştirmede ["dev"], üretimde alan yok),
// packages[].groups[].max_severity (CVSS sayısı, metin), vulnerabilities[].database_specific.severity.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Kapıyı düşüren CVSS eşiği (dahil). */
export const OSV_BLOCK_SCORE = 7.0;
const MAX_LINES = 40;

/** SAF: bulgunun CVSS puanı (paketin `groups[]` kaydından, kimlik ya da takma adla eşleşen); okunamazsa null. */
function scoreFor(pkg, vuln) {
  const ids = new Set([vuln.id, ...(Array.isArray(vuln.aliases) ? vuln.aliases : [])].filter(Boolean));
  const groups = Array.isArray(pkg.groups) ? pkg.groups : [];
  for (const g of groups) {
    const gIds = [...(Array.isArray(g.ids) ? g.ids : []), ...(Array.isArray(g.aliases) ? g.aliases : [])];
    if (!gIds.some((id) => ids.has(id))) continue;
    const n = Number.parseFloat(String(g.max_severity ?? ""));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * SAF: sürüm karşılaştırma. YALNIZ sayısal noktalı çekirdek (+ isteğe bağlı `-önsürüm`, `+derleme` yok sayılır) kabul
 * edilir; harfli çekirdek (PEP 440 `1.0rc1`, `1.9.post1`) okunamaz sayılır → null → çağıran bütün düzeltilmiş sürümleri
 * listeler (inceleme bulgusu: metin karşılaştırması yanlış aralığı seçip ajanı başka sürüm çizgisine yolluyordu).
 */
export function compareVersions(a, b) {
  const parse = (v) => {
    const s = String(v ?? "").trim().replace(/^v/i, "").split("+", 1)[0];
    const m = /^(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?$/.exec(s);
    if (!m) return null;
    return { core: m[1].split(".").map(Number), pre: m[2] ?? null };
  };
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return null;
  const n = Math.max(pa.core.length, pb.core.length);
  for (let i = 0; i < n; i++) {
    const x = pa.core[i] ?? 0;
    const y = pb.core[i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  // Ön sürüm (1.0.0-beta) ana sürümden (1.0.0) küçüktür.
  if (pa.pre === pb.pre) return 0;
  if (pa.pre === null) return 1;
  if (pb.pre === null) return -1;
  return pa.pre < pb.pre ? -1 : 1;
}

/**
 * SAF (2026-11-28, prompt 47): açığın bu paket için düzeltildiği sürüm(ler). `affected[]` içinde paket adı eşleşen
 * girdinin SEMVER/ECOSYSTEM aralıklarında (`events`: introduced/fixed çiftleri) kurulu sürümü kapsayan aralığın `fixed`
 * değeri seçilir. Kapsayan aralık seçilemezse (sürüm okunamadı) paketin bütün `fixed` değerleri; hiç yoksa boş liste
 * ("düzeltilmiş sürüm yayımlanmamış"). Koşu 48'de ajan bu değeri bulmak için dört kez kayıt defterini sorguladı.
 */
export function fixedVersionsFor(vuln, pkgName, installed) {
  const all = [];
  let covering = null;
  // Okunabilir sürüm aralığı gördük mü? Görmediysek "yayımlanmamış" DEMEYİZ, "okunamadı" deriz (inceleme bulgusu).
  let sawRange = false;
  const want = String(pkgName ?? "").toLowerCase();
  for (const a of Array.isArray(vuln?.affected) ? vuln.affected : []) {
    // Ad karşılaştırması büyük küçük harf duyarsız (kayıtlar ve tarayıcı adı farklı yazabilir).
    if (a?.package?.name && String(a.package.name).toLowerCase() !== want) continue;
    for (const r of Array.isArray(a?.ranges) ? a.ranges : []) {
      if (r?.type && r.type !== "SEMVER" && r.type !== "ECOSYSTEM") continue; // GIT: commit kimliği, sürüm değil
      sawRange = true;
      let introduced = null;
      for (const ev of Array.isArray(r?.events) ? r.events : []) {
        if (ev && typeof ev.introduced === "string") introduced = ev.introduced;
        if (ev && typeof ev.fixed === "string") {
          all.push(ev.fixed);
          if (covering === null && introduced !== null) {
            // [introduced, fixed): "0" = baştan beri.
            const atOrAboveLow = introduced === "0" ? true : (compareVersions(installed, introduced) ?? -1) >= 0;
            const hi = compareVersions(installed, ev.fixed);
            if (atOrAboveLow && hi !== null && hi < 0) covering = ev.fixed;
          }
          introduced = null;
        }
      }
    }
  }
  return { covering, all: [...new Set(all)], known: sawRange };
}

function fixText(f) {
  if (f.fixedCovering) return ` — düzeltildiği sürüm: ${f.fixedCovering}`;
  if (f.fixedAll.length > 0) return ` — düzeltildiği sürümler: ${f.fixedAll.join(", ")}`;
  return f.fixedKnown ? " — düzeltilmiş sürüm yayımlanmamış" : " — düzeltilmiş sürüm okunamadı";
}

function line(f) {
  const score = f.score === null ? "okunamadı" : f.score.toFixed(1);
  const level = f.level ? ` (${f.level})` : "";
  const kind = f.dev ? "geliştirme bağımlılığı" : "üretim bağımlılığı";
  return `  - ${f.pkg}@${f.version}: ${f.id} — önem ${score}${level} — ${kind}${fixText(f)}${f.summary ? ` — ${f.summary}` : ""}`;
}

function block(title, items) {
  const shown = items.slice(0, MAX_LINES).map(line);
  const more = items.length > MAX_LINES ? [`  … ve ${items.length - MAX_LINES} bulgu daha`] : [];
  return [title, ...shown, ...more].join("\n");
}

/**
 * SAF (prompt 88; koşu 71): `pyproject.toml` üçüncü taraf bağımlılık bildiriyor mu? osv-scanner bu dosyadaki bağımlılıkları
 * hiç okumuyor (2.7.1, ölçüldü) → bağımlılıksız Python projesi her koşuda "kaynak tanınmadı" ile güvenlik taramasını
 * atlatıyordu. Satır tabanlı küçük okuyucu (yeni paket yok): tablo başlıkları ve `anahtar = [ … ]` listeleri (tek ya da
 * çok satırlı, tırnak içindeki köşeli parantez sayılmaz). "Bildirmiyor" = `[project]`'te `dependencies` yok ya da boş,
 * `[project.optional-dependencies]` yok ya da bütün listeleri boş, başka bağımlılık tablosu (`[tool.poetry.dependencies]`,
 * `[dependency-groups]`, `*dependencies` adlı her tablo) ya da dolu `*dependencies` anahtarı yok. KUŞKUDA (ayrıştırılamayan
 * değer, `dynamic` bağımlılık) "bildiriyor" (true) — sahte temiz yok.
 * İnceleme bulgusu (izin listesi): "bildirmiyor" yalnız gerçek bir `[project]` tablosu varken ve bütün tablolar bilinen
 * meta veri ya da ayar tabloları iken verilir (`build-system`, `project`, `project.*` meta tabloları, araç ayarı olarak
 * setuptools/pytest/ruff/mypy/black/isort/coverage/pyright/pylint). Başka her tablo (poetry, uv çalışma alanı, flit, pdm,
 * hatch …), en üst düzeyde anahtar (`project = {…}`, `project.optional-dependencies.x = …`) ya da `[project]` içinde
 * noktalı anahtar → bildiriyor.
 */
const CONFIG_ONLY_TOOLS = new Set(["setuptools", "pytest", "ruff", "mypy", "black", "isort", "coverage", "pyright", "pylint"]);
const PROJECT_META_TABLES = new Set(["project.urls", "project.scripts", "project.gui-scripts", "project.optional-dependencies"]);
function knownMetaOrConfigTable(t) {
  if (t === "build-system" || t === "project" || PROJECT_META_TABLES.has(t) || t.startsWith("project.entry-points")) return true;
  return t.startsWith("tool.") && CONFIG_ONLY_TOOLS.has(t.split(".")[1]);
}

export function pyprojectDeclaresDeps(text) {
  const lines = String(text).split("\n");
  let table = "";
  let sawProject = false;
  /** Satırdaki yorumu at (tırnak dışındaki `#`). */
  const stripComment = (l) => {
    let q = null;
    for (let i = 0; i < l.length; i++) {
      const c = l[i];
      if (q) {
        if (c === "\\" && q === '"') i++;
        else if (c === q) q = null;
      } else if (c === '"' || c === "'") q = c;
      else if (c === "#") return l.slice(0, i);
    }
    return l;
  };
  /** `[` ile başlayan değeri (gerekirse sonraki satırlarla) oku: boş mu; ayrıştırılamazsa null. */
  const readList = (first, idx) => {
    let depth = 0;
    let q = null;
    let body = "";
    let i = idx;
    let chunk = first;
    for (;;) {
      for (let k = 0; k < chunk.length; k++) {
        const c = chunk[k];
        if (q) {
          if (c === "\\" && q === '"') k++;
          else if (c === q) q = null;
          body += "x";
          continue;
        }
        if (c === '"' || c === "'") {
          q = c;
          body += "x";
          continue;
        }
        if (c === "[") depth++;
        else if (c === "]") {
          depth--;
          if (depth === 0) return { empty: body.replace(/[\s,\[]/g, "") === "", end: i };
        } else if (depth > 0) body += c;
      }
      i++;
      if (i >= lines.length) return null;
      chunk = stripComment(lines[i]);
    }
  };
  for (let i = 0; i < lines.length; i++) {
    const l = stripComment(lines[i]).trim();
    if (!l) continue;
    const h = /^\[\[?\s*([^\]]+?)\s*\]\]?$/.exec(l);
    if (h) {
      table = h[1].replace(/["'\s]/g, "");
      if (l.startsWith("[[") || !knownMetaOrConfigTable(table)) return true; // bilinmeyen tablo → kuşkuda bildiriyor
      if (table === "project") sawProject = true;
      continue;
    }
    // Anahtar: çıplak ya da tırnaklı parçalar (`"Bug Tracker"` gibi boşluklu tırnaklı anahtar dahil).
    const kv = /^((?:"[^"]*"|'[^']*'|[A-Za-z0-9_.\-])+)\s*=\s*(.*)$/.exec(l);
    // İnceleme bulgusu: tanınmayan satır (ör. `a . b = …`, beklenmeyen biçim) atlanmaz → kuşkuda bildiriyor.
    if (!kv) return true;
    const key = kv[1].replace(/["']/g, "");
    const value = kv[2].trim();
    const isDepKey = table === "project.optional-dependencies" || /dependencies$/.test(key);
    // Bağımlılık anahtarı yalnız liste olabilir; başka her biçim (metin, satır içi tablo) → kuşkuda bildiriyor.
    if (isDepKey && !value.startsWith("[")) return true;
    // Çok satırlı metin (üç tırnak): kapanışa kadar tüketilir; içindeki başlık benzeri satırlar tablo sayılmaz. Kapanış
    // yorum ayıklanmamış HAM satırda aranır (`'''it's # ok'''` yorum ayıklayıcıda kesilir, kapanış kaybolurdu).
    const ml = value.startsWith('"""') ? '"""' : value.startsWith("'''") ? "'''" : null;
    const rawValue = lines[i].slice(lines[i].indexOf("=") + 1).trim();
    if (ml && rawValue.slice(3).indexOf(ml) < 0) {
      let j = i + 1;
      while (j < lines.length && !lines[j].includes(ml)) j++;
      if (j >= lines.length) return true; // kapanmayan metin → ayrıştırılamadı
      if (table === "" || key.includes(".")) return true;
      i = j;
      continue;
    }
    if (table === "") return true; // en üst düzeyde anahtar (`project = {…}`, noktalı `project.…`) → kuşkuda bildiriyor
    if (table.startsWith("project") && key.includes(".")) return true; // `optional-dependencies.dev = …` gibi noktalı anahtar
    if (table === "project" && key === "dynamic") {
      const r = value.startsWith("[") ? readList(value, i) : null;
      if (!r) return true;
      if (/dependencies/.test(lines.slice(i, r.end + 1).join("\n").replace(/^[^=]*=/, ""))) return true;
      i = r.end;
      continue;
    }
    if (value.startsWith("[")) {
      // Her çok satırlı liste bütünüyle tüketilir (ör. `classifiers`, ruff `select`) — devam satırları tanınmayan satır sanılmasın.
      const r = readList(value, i);
      if (!r || (isDepKey && !r.empty)) return true;
      i = r.end;
      continue;
    }
    if (isDepKey) return true; // satır içi tablo ya da başka biçim → kuşkuda bildiriyor
    if (value.startsWith("{") && !value.endsWith("}")) return true; // çok satırlı satır içi tablo → ayrıştırılamadı
  }
  return !sawProject; // gerçek bir [project] tablosu yoksa (yalnız [build-system] …) bağımlılık başka yerde olabilir
}

/**
 * SAF: osv-scanner JSON çıktısı + stderr (+ proje kökündeki `pyproject.toml` içeriği, yoksa null) → { exitCode, output }.
 * Ağ ya da süreç yok (test edilebilir).
 */
export function evaluateOsv(parsed, stderr, pyprojectText = null) {
  const results = Array.isArray(parsed?.results) ? parsed.results : [];
  // Gerçekten kaç kaynak tarandı? (stderr'den — JSON bunu söylemiyor)
  const scannedLines = String(stderr || "").split("\n").filter((l) => /Scanned .* found \d+ package/i.test(l));
  const scannedSources = scannedLines.map((l) => {
    const m = /Scanned (.+?) file and found/i.exec(l);
    return m?.[1]?.split("/").slice(-1)[0] ?? "?";
  });
  if (scannedSources.length === 0) {
    // Prompt 88: osv `pyproject.toml`'u okumaz. Bağımlılık bildirmiyorsa taranacak paket yoktur (temiz); bildiriyorsa
    // atlama kalır ama nedeni yazılır. pyproject yoksa bugünkü davranış.
    if (typeof pyprojectText === "string") {
      if (!pyprojectDeclaresDeps(pyprojectText)) {
        return {
          exitCode: 0,
          output: "osv-scanner: üçüncü taraf bağımlılık yok (pyproject.toml bağımlılık bildirmiyor) — taranacak paket yok\n",
        };
      }
      return {
        exitCode: 3,
        output:
          "osv-scanner: pyproject.toml bağımlılık bildiriyor ama osv-scanner bu dosyayı okumuyor — requirements.txt ya da kilit dosyası olmadan bu bağımlılıklar taranmadı\n",
      };
    }
    // SAHTE TEMİZ KORUMASI: hiçbir kaynak/kilit dosyası tanınmadı → tarama YAPILMADI say ("temiz" DEĞİL).
    return {
      exitCode: 3,
      output: "osv-scanner: taranacak bağımlılık kilidi bulunamadı (bu proje için kaynak tanınmadı)\n",
    };
  }
  const seen = new Set();
  const findings = [];
  for (const r of results) {
    for (const p of Array.isArray(r.packages) ? r.packages : []) {
      const dev = Array.isArray(p.dependency_groups) && p.dependency_groups.includes("dev");
      for (const v of Array.isArray(p.vulnerabilities) ? p.vulnerabilities : []) {
        const f = {
          pkg: p.package?.name ?? "?",
          version: p.package?.version ?? "?",
          id: v.id ?? "?",
          summary: String(v.summary ?? "").slice(0, 120),
          score: scoreFor(p, v),
          level: typeof v.database_specific?.severity === "string" ? v.database_specific.severity : "",
          dev,
        };
        const fx = fixedVersionsFor(v, f.pkg, f.version);
        f.fixedCovering = fx.covering;
        f.fixedAll = fx.all;
        f.fixedKnown = fx.known;
        const key = `${f.pkg}@${f.version}:${f.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        findings.push(f);
      }
    }
  }
  const sources = `${scannedSources.length} bağımlılık kaynağı tarandı (${scannedSources.join(", ")})`;
  if (findings.length === 0) {
    return { exitCode: 0, output: `osv-scanner: temiz — ${sources}\n` };
  }
  const blocking = findings.filter((f) => f.score === null || f.score >= OSV_BLOCK_SCORE);
  const info = findings.filter((f) => !(f.score === null || f.score >= OSV_BLOCK_SCORE));
  const byScore = (a, b) => (b.score ?? 99) - (a.score ?? 99);
  blocking.sort(byScore);
  info.sort(byScore);
  const infoBlock = info.length
    ? "\n" + block(`Bilgi — ${OSV_BLOCK_SCORE.toFixed(1)} altı, kapıyı düşürmez (${info.length}):`, info)
    : "";
  if (blocking.length === 0) {
    return {
      exitCode: 0,
      output:
        `osv-scanner: kapıyı düşüren bulgu yok — ${info.length} bulgu bilgi olarak kaldı (${sources})` +
        infoBlock +
        "\n",
    };
  }
  return {
    exitCode: 1,
    output:
      `osv-scanner: ${blocking.length} bulgu kapıyı düşürüyor, ${info.length} bulgu bilgi (${sources})\n` +
      block(
        `Kapıyı düşürenler — önem ${OSV_BLOCK_SCORE.toFixed(1)} ve üstü ya da okunamayan (${blocking.length}):`,
        blocking,
      ) +
      infoBlock +
      "\n",
  };
}

function main() {
  const projectRoot = process.argv[2] ?? process.cwd();
  const probe = spawnSync("osv-scanner", ["--version"], { encoding: "utf-8" });
  if (probe.error) {
    process.stderr.write("osv-scanner: command not found\n");
    process.exit(127);
  }
  // stderr KRİTİK: osv-scanner "0 bulgu" ile "0 kaynak tarandı"yı JSON'da AYIRT ETMİYOR — ikisinde de
  // `results: []` döner (ampirik olarak doğrulandı: temiz npm projesi de boş results verir). Gerçek sinyal
  // stderr'deki "Scanned <dosya> file and found N packages" satırlarıdır.
  const res = spawnSync(
    "osv-scanner",
    ["scan", "source", "--recursive", "--format", "json", projectRoot],
    { encoding: "utf-8", maxBuffer: 32 * 1024 * 1024 },
  );
  if (res.error) {
    process.stderr.write(`osv-scanner çalıştırılamadı: ${res.error.message}\n`);
    process.exit(127);
  }
  let parsed;
  try {
    parsed = JSON.parse(res.stdout || "{}");
  } catch {
    // Çıktı ayrıştırılamadı → "temiz" DEME (fail-closed): araç sorunu olarak atlama bildir.
    process.stderr.write(`osv-scanner çıktısı ayrıştırılamadı (ilk 300): ${(res.stdout || "").slice(0, 300)}\n`);
    process.exit(3);
  }
  let pyproject = null;
  // setup.cfg / setup.py varsa bağımlılıklar orada olabilir (osv onları da okumaz) → pyproject'e bakılmaz, bugünkü atlama.
  if (!existsSync(join(projectRoot, "setup.cfg")) && !existsSync(join(projectRoot, "setup.py"))) {
    try {
      pyproject = readFileSync(join(projectRoot, "pyproject.toml"), "utf-8");
    } catch {
      pyproject = null; // yok ya da okunamadı → bugünkü davranış (kaynak yoksa atlama)
    }
  }
  const { exitCode, output } = evaluateOsv(parsed, res.stderr, pyproject);
  process.stdout.write(output);
  process.exit(exitCode);
}

// Her zaman çalışır (yol karşılaştırması yok: paket içinde bağlantılı yolda "çalışmadı → çıkış 0 = sahte temiz"
// riski olmasın). Yalnız test, içe aktarmadan ÖNCE bu değişkeni kurarak saf işlevi alır.
if (process.env.MYCL_OSV_SCAN_IMPORT !== "1") main();
