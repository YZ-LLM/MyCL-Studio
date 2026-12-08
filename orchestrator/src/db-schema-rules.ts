// db-schema-rules — veritabanı şemasının GÜVENLİK ve PERFORMANS kontrolleri (SAF).
//
// KÖK NEDEN (2026-08-03): kullanıcının ürün amacı açıkça "veritabanı performanslı ve güvenli tasarlanmış"
// diyor. Faz 7 şema + migration ÜRETİYOR ve onay alıyor, ama üretilenin güvenliği (düz metin parola,
// birincil anahtarsız tablo, geri alınamaz yıkıcı migration) veya performansı (yabancı anahtarda index
// yokluğu) için TEK BİR mekanik kontrol yoktu — yalnız prompt tavsiyesi vardı. Yani "güvenli ve
// performanslı tasarlandı" iddiasını doğrulayan hiçbir kapı yoktu.
//
// YANLIŞ ALARM YASAĞI (kullanıcının en sert kuralı): yalnız TARTIŞMASIZ kurallar hata verir. Yorumlanabilir
// konular (satır seviyesi erişim, şifreleme stratejisi) yalnız RAPOR — kapıyı düşürmez.
//
// Veritabanı bağımsız: şema METNİ üzerinden çalışır (Postgres/MySQL/SQLite/Prisma), canlı bağlantı istemez.

import { promises as fsp } from "node:fs";
import { join as joinPath, relative as relativePath, sep as pathSep } from "node:path";

export type DbFindingKind =
  | "plaintext_password" // parola/gizli alan düz metin saklanıyor görünüyor
  | "table_without_pk" // birincil anahtarsız tablo
  | "irreversible_migration" // yıkıcı migration'ın geri alma karşılığı yok
  | "fk_without_index"; // yabancı anahtar var, index yok (sorgu performansı)

export interface DbFinding {
  kind: DbFindingKind;
  /** "security" → Faz 13 boyutu · "performance" → Faz 12 boyutu. */
  dimension: "security" | "performance";
  /** true → kapıyı düşürür (tartışmasız). false → yalnız rapor (yorumlanabilir). */
  blocking: boolean;
  file: string;
  detail: string;
}

/** Bir şema/migration dosyası (içerik + yol). */
export interface DbSchemaFile {
  path: string;
  content: string;
}

/**
 * BLOKLAYAN eşleşme: sütun adı TAM olarak bir sır alanı (mahkeme bulgusu — alt dize eşleşmesi
 * `password_reset_token`, `password_salt`, `password_updated_at`, `api_key_last_four` gibi MEŞRU
 * sütunları yanlışlıkla blokluyordu; kullanıcının en sert kuralı yanlış alarmı yasaklıyor).
 */
const SECRET_COLUMN_EXACT = new Set([
  "password",
  "passwd",
  "parola",
  "secret",
  "api_key",
  "apikey",
  "token",
  "access_token",
  "refresh_token",
  "private_key",
]);
/** Sır İMASI taşıyan ama kesin olmayan adlar → yalnız RAPOR (kapıyı düşürmez). */
const SECRET_COLUMN_HINTS = ["password", "passwd", "parola", "secret", "api_key", "apikey", "token"];
/** Hash'lendiğini/güvenli olduğunu gösteren adlandırmalar — bunlar düz metin DEĞİLDİR. */
const HASHED_HINTS = [
  "hash", "digest", "encrypted", "bcrypt", "argon", "scrypt", "sha256",
  "salt", "last_four", "masked", "updated_at", "created_at", "expires", "reset",
];

/**
 * SAF (prompt 105; koşu 79): `CREATE TABLE` gövdesindeki (küçük harf) yabancı anahtar sütunları — iki yazım:
 *  - tablo düzeyi `[CONSTRAINT ad] FOREIGN KEY (col[, …]) REFERENCES t(…)` → anahtarın İLK sütunu (dizinin öncü sütunu);
 *  - satır içi `col TYPE … REFERENCES t(…)` → `col`.
 * Eskiden tek ifade tablo düzeyi kısıtta ilk sözcüğü (`foreign`) yakalıyordu → her seferinde yanlış "dizin yok".
 * Tablo düzeyi kısıtlar önce okunup gövdeden çıkarılır, satır içi arama kalan metinde bugünkü ifadeyle yapılır.
 */
export function foreignKeyColumns(bodyLower: string): string[] {
  const cols: string[] = [];
  const tableLevel = /(?:constraint\s+["'`]?\w+["'`]?\s+)?foreign\s+key\s*\(\s*["'`]?(\w+)[^)]*\)\s*references\s+["'`]?\w+["'`]?\s*(?:\([^)]*\))?/g;
  for (const m of bodyLower.matchAll(tableLevel)) if (m[1]) cols.push(m[1]);
  const rest = bodyLower.replace(tableLevel, "");
  for (const m of rest.matchAll(/(\w+)\s+[^,]*references\s+/g)) if (m[1]) cols.push(m[1]);
  return [...new Set(cols)];
}

/** Çok dosyalı bağlam: index'ler AYRI migration'da tanımlanmış olabilir (mahkeme bulgusu). */
export interface DbAnalysisContext {
  /** TÜM şema dosyalarının birleşik metni — index araması burada yapılır. */
  allText?: string;
  /** Prisma `datasource.provider` (mysql/postgresql/sqlite…) — MySQL yabancı anahtarı OTOMATİK indexler. */
  prismaProvider?: string;
}

/** SAF: tek dosyayı analiz et. `ctx.allText` verilirse index araması tüm şemada yapılır. */
export function analyzeDbFile(file: DbSchemaFile, ctx: DbAnalysisContext = {}): DbFinding[] {
  const out: DbFinding[] = [];
  const lower = file.content.toLowerCase();
  const isPrisma = file.path.toLowerCase().endsWith(".prisma");
  // Index'ler başka bir migration dosyasında olabilir (Postgres'te CREATE INDEX CONCURRENTLY ayrı
  // migration'da yapılır — resmi öneri). Tek dosyaya bakmak kalıcı yanlış alarm üretiyordu.
  const indexHaystack = ctx.allText ?? file.content;

  // 1) GÜVENLİK — parola/gizli alan düz metin mi? (tartışmasız: "password TEXT" hash imasi yok)
  for (const line of file.content.split("\n")) {
    const l = line.toLowerCase().trim();
    if (l.startsWith("--") || l.startsWith("//") || l.startsWith("#")) continue;
    const hasSecret = SECRET_COLUMN_HINTS.some((h) => l.includes(h));
    if (!hasSecret) continue;
    if (HASHED_HINTS.some((h) => l.includes(h))) continue; // password_hash / password_salt → temiz
    const isTextCol = /\b(text|varchar|char|string)\b/.test(l);
    if (!isTextCol) continue;
    // Sütun adı TAM sır alanı mı? Öyleyse tartışmasız (bloklar); yalnız ima taşıyorsa RAPOR.
    const colName = /^["'`]?(\w+)["'`]?\s/.exec(l)?.[1] ?? "";
    const exact = SECRET_COLUMN_EXACT.has(colName);
    out.push({
      kind: "plaintext_password",
      dimension: "security",
      blocking: exact,
      file: file.path,
      detail: exact
        ? `gizli alan düz metin saklanıyor: ${line.trim().slice(0, 100)}`
        : `gizli alan olabilir, elle bak (bloklamaz): ${line.trim().slice(0, 100)}`,
    });
  }

  // 2) GÜVENLİK/BÜTÜNLÜK — birincil anahtarsız tablo (tartışmasız: satır kimliği yok → güncelleme/silme riskli)
  if (!isPrisma) {
    for (const m of file.content.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?["'`]?(\w+)["'`]?\s*\(([\s\S]*?)\);/gi)) {
      const [, name, body] = m;
      const b = (body ?? "").toLowerCase();
      // UNIQUE(...) kısıtı satır kimliğini garanti eder → birincil anahtar EŞDEĞERİ (mahkeme bulgusu:
      // surrogate id'siz, kompozit UNIQUE ile tasarlanan ilişki tabloları meşrudur, bloklanmamalı).
      const hasPk = b.includes("primary key") || b.includes("serial primary") || /\bunique\s*\(/.test(b);
      if (!hasPk) {
        out.push({
          kind: "table_without_pk",
          dimension: "security",
          blocking: true,
          file: file.path,
          detail: `"${name}" tablosunda birincil anahtar yok`,
        });
      }
      // 3) PERFORMANS — yabancı anahtar var ama index yok
      for (const col of foreignKeyColumns(b)) {
        const hasIndex = new RegExp(`create\\s+(unique\\s+)?index[^;]*\\(\\s*["'\`]?${col}`, "i").test(indexHaystack);
        if (!hasIndex && !b.includes(`primary key (${col})`)) {
          out.push({
            kind: "fk_without_index",
            dimension: "performance",
            blocking: true,
            file: file.path,
            detail: `"${name}.${col}" yabancı anahtarında index yok (birleştirme sorguları yavaşlar)`,
          });
        }
      }
    }
  } else {
    // Prisma: model bloklarında @id yoksa birincil anahtar yok.
    for (const m of file.content.matchAll(/model\s+(\w+)\s*\{([\s\S]*?)\n\}/g)) {
      const [, name, body] = m;
      const b = body ?? "";
      if (!b.includes("@id") && !b.includes("@@id")) {
        out.push({
          kind: "table_without_pk",
          dimension: "security",
          blocking: true,
          file: file.path,
          detail: `"${name}" modelinde birincil anahtar (@id) yok`,
        });
      }
      // Prisma ilişki alanı + index yoksa performans bulgusu.
      // MySQL/CockroachDB yabancı anahtarı OTOMATİK indexler (InnoDB) → orada bu kural YANLIŞ ALARM olur.
      const autoIndexed = ["mysql", "cockroachdb"].includes((ctx.prismaProvider ?? "").toLowerCase());
      for (const rel of autoIndexed ? [] : b.matchAll(/@relation\(fields:\s*\[(\w+)\]/g)) {
        const col = rel[1];
        if (!col) continue;
        if (!b.includes(`@@index([${col}`) && !b.includes(`@unique`) && !b.includes(`@@unique([${col}`)) {
          out.push({
            kind: "fk_without_index",
            dimension: "performance",
            blocking: true,
            file: file.path,
            detail: `"${name}.${col}" ilişki alanında index yok (@@index önerilir)`,
          });
        }
      }
    }
  }

  // 4) GÜVENLİK — geri alınamaz yıkıcı migration (tartışmasız: veri kaybı geri alınamaz)
  const destructive = /\b(drop\s+table|drop\s+column|truncate)\b/i.test(file.content);
  if (destructive && !isPrisma) {
    const hasDown = /--\s*down\b|^\s*-{2,}\s*rollback/im.test(file.content) || file.path.includes(".down.");
    if (!hasDown) {
      out.push({
        kind: "irreversible_migration",
        dimension: "security",
        blocking: true,
        file: file.path,
        detail: "yıkıcı migration (DROP/TRUNCATE) için geri alma (down) bölümü yok",
      });
    }
  }
  // Not: lower yalnız yukarıdaki hızlı kontroller için — bilinçli sadelik.
  void lower;
  return out;
}

/** SAF: tüm dosyaları analiz et + boyuta göre ayır. */
export function analyzeDbSchemas(files: readonly DbSchemaFile[]): {
  security: DbFinding[];
  performance: DbFinding[];
} {
  const allText = files.map((f) => f.content).join("\n");
  const prismaProvider = /provider\s*=\s*["'](\w+)["']/.exec(
    files.find((f) => f.path.toLowerCase().endsWith(".prisma"))?.content ?? "",
  )?.[1];
  const all = files.flatMap((f) => analyzeDbFile(f, { allText, prismaProvider }));
  // Aynı bulgunun tekrarı (aynı dosya + tür + detay) tekilleştirilir.
  const seen = new Set<string>();
  const uniq = all.filter((f) => {
    const k = `${f.file}|${f.kind}|${f.detail}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return {
    security: uniq.filter((f) => f.dimension === "security"),
    performance: uniq.filter((f) => f.dimension === "performance"),
  };
}

// ───────── Kullanıcı istisna dosyası (prompt 205; TEK KAYNAK) ─────────
// `.mycl/db-check-allow.json`: kullanıcının bilerek kabul ettiği (dosya + tür) bulgular. `db-schema-check.mjs` (Faz 12/13)
// ve Faz 7'nin yazmadan önceki ölçümü AYNI okuma ve süzmeyi kullanır.

/** İstisna girdisi: bu dosyadaki bu türden bulgu kapıyı düşürmez. */
export interface DbAllowEntry {
  file: string;
  kind: string;
}

/** İstisna dosyasını oku. Dosya yoksa ya da okunamazsa boş liste (bugünkü betik davranışı); dizi değilse de boş liste. */
export async function readDbAllow(projectRoot: string): Promise<DbAllowEntry[]> {
  try {
    const parsed: unknown = JSON.parse(await fsp.readFile(joinPath(projectRoot, ".mycl", "db-check-allow.json"), "utf-8"));
    return Array.isArray(parsed) ? (parsed as DbAllowEntry[]) : [];
  } catch {
    return [];
  }
}

/** SAF: istisna dosyasında (dosya + tür) kabul edilmiş bulguları çıkar. */
export function withoutAllowed(findings: readonly DbFinding[], allow: readonly DbAllowEntry[]): DbFinding[] {
  return findings.filter((f) => !allow.some((a) => a && a.file === f.file && a.kind === f.kind));
}

// ───────── Şema kaynağı toplama (prompt 94; TEK KAYNAK) ─────────
// `db-schema-check.mjs` (Faz 12/13 alt taraması) ve Faz 7 kapsam kararı (index.ts) AYNI yerlere bakar: liste ve yürüyüş
// burada; betik bunu `dist/db-schema-rules.js`'ten kullanır. Bu bölüm dosya sistemi okur (yukarıdaki kurallar saf kalır).


/** Şema/migration klasörleri (önce bunlara bakılır). */
export const SCHEMA_DIRS: readonly string[] = [".mycl/migrations", "migrations", "db/migrate", "prisma", "supabase/migrations", "sql"];
/** Yürüyüşte girilmeyen klasörler (prompt 86: Python ortamı dahil). */
export const SCHEMA_SKIP_DIRS: ReadonlySet<string> = new Set(["node_modules", ".git", "dist", "build", "out", "vendor", ".venv", "venv", "__pycache__"]);
const SCHEMA_MAX_FILES = 200;
const SCHEMA_MAX_BYTES = 512 * 1024;

async function collectFrom(projectRoot: string, dir: string, depth: number, acc: DbSchemaFile[]): Promise<DbSchemaFile[]> {
  if (depth > 4 || acc.length >= SCHEMA_MAX_FILES) return acc;
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const e of entries) {
    if (acc.length >= SCHEMA_MAX_FILES) break;
    if (e.isDirectory()) {
      if (SCHEMA_SKIP_DIRS.has(e.name)) continue;
      await collectFrom(projectRoot, joinPath(dir, e.name), depth + 1, acc);
    } else if (/\.(sql|prisma)$/i.test(e.name)) {
      const full = joinPath(dir, e.name);
      try {
        const st = await fsp.stat(full);
        if (st.size > SCHEMA_MAX_BYTES) continue;
        // Prompt 105 (koşu 79): `join(".", …)` baştaki `./`yı attığı için `slice(kök + 1)` iki karakter fazla kesiyordu
        // (`ycl/migrations/…`). Göreli yol hesabı `.` ve mutlak kökte aynı sonucu verir; ayırıcı POSIX.
        acc.push({ path: relativePath(projectRoot, full).split(pathSep).join("/"), content: await fsp.readFile(full, "utf-8") });
      } catch {
        /* okunamayan dosya — atla */
      }
    }
  }
  return acc;
}

/**
 * Projedeki şema/migration dosyaları: önce `SCHEMA_DIRS`, hiçbiri yoksa proje kökünde sığ yürüyüş (küçük projeler migration
 * klasörü kullanmayabilir). Boş dizi = şema kaynağı yok (`db-schema-check` çıkış 3: "ölçülemedi").
 */
export async function collectSchemaFiles(projectRoot: string): Promise<DbSchemaFile[]> {
  const files: DbSchemaFile[] = [];
  for (const d of SCHEMA_DIRS) await collectFrom(projectRoot, joinPath(projectRoot, d), 0, files);
  if (files.length === 0) await collectFrom(projectRoot, projectRoot, 3, files);
  return files;
}
