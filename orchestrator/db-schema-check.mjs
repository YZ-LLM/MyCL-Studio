#!/usr/bin/env node
// db-schema-check — veritabanı şemasının güvenlik/performans kapısı (Faz 13 ve Faz 12 alt taraması).
//
// NEDEN (2026-08-03): kullanıcının ürün amacı "veritabanı performanslı ve güvenli tasarlanmış" diyor;
// ama üretilen şemayı doğrulayan tek bir mekanik kontrol yoktu. Bu script `.mycl/migrations/*.sql`,
// proje içi `*.sql` migration'ları ve Prisma şemasını okuyup tartışmasız kuralları uygular.
//
// Kullanım: node db-schema-check.mjs <projectRoot> <security|performance>
// Çıkış: 0 = temiz · 1 = bulgu var · 3 = şema bulunamadı (ölçüm YAPILAMADI, "temiz" sayılmaz)

import { promises as fs } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const projectRoot = process.argv[2] ?? process.cwd();
const dimension = process.argv[3] === "performance" ? "performance" : "security";

// Prompt 94: şema kaynağı listesi ve yürüyüş TEK KAYNAKTA (`src/db-schema-rules.ts` `collectSchemaFiles`) — Faz 7 kapsam
// kararı da aynı yerlere bakar.
const { analyzeDbSchemas, collectSchemaFiles } = await import(
  pathToFileURL(join(import.meta.dirname, "dist", "db-schema-rules.js")).href
);
const files = await collectSchemaFiles(projectRoot);

if (files.length === 0) {
  process.stdout.write(
    "db-schema: veritabanı şeması/migration bulunamadı — bu boyut ÖLÇÜLEMEDİ ('temiz' sayılmaz)\n",
  );
  process.exit(3);
}

const result = analyzeDbSchemas(files);
const findings = result[dimension] ?? [];

// Görünür istisna dosyası: kullanıcı bilerek kabul ettiği bulguyu susturabilir (sessiz değil, dosyada).
let allow = [];
try {
  allow = JSON.parse(await fs.readFile(join(projectRoot, ".mycl", "db-check-allow.json"), "utf-8"));
} catch {
  allow = [];
}
const active = findings.filter((f) => !allow.some((a) => a.file === f.file && a.kind === f.kind));
// YANLIŞ ALARM YASAĞI: yalnız TARTIŞMASIZ (blocking) bulgular kapıyı düşürür. Yorumlanabilir olanlar
// (ör. adı sır ima eden ama kesin olmayan sütun) yalnız RAPOR edilir — kullanıcı görür, akış durmaz.
const blocking = active.filter((f) => f.blocking);
const advisory = active.filter((f) => !f.blocking);
const advisoryLines = advisory.length
  ? "\n  bilgi (kapıyı düşürmez):\n" +
    advisory.slice(0, 10).map((f) => `    · ${f.file}: ${f.detail}`).join("\n")
  : "";

if (blocking.length === 0) {
  process.stdout.write(
    `db-schema (${dimension}): temiz — ${files.length} şema/migration dosyası tarandı` +
      (findings.length > active.length ? ` (${findings.length - active.length} bulgu kullanıcı istisnasında)` : "") +
      advisoryLines +
      "\n",
  );
  process.exit(0);
}

process.stdout.write(
  `db-schema (${dimension}): ${blocking.length} bulgu (${files.length} dosya tarandı)\n` +
    blocking.slice(0, 30).map((f) => `  - [${f.kind}] ${f.file}: ${f.detail}`).join("\n") +
    advisoryLines +
    "\n",
);
process.exit(1);
