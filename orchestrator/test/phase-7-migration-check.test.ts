// Prompt 205: Faz 7 göç dosyalarını Faz 12/13 şema kurallarından YAZMADAN ÖNCE geçirir.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrationFileName, migrationRejection, migrationRelPath } from "../src/phase-7.js";
import { readDbAllow, withoutAllowed, type DbFinding } from "../src/db-schema-rules.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const REBUILD = [
  "CREATE TABLE appointments_new (id INTEGER PRIMARY KEY, pet_id INTEGER);",
  "INSERT INTO appointments_new SELECT * FROM appointments;",
  "DROP TABLE appointments;",
  "ALTER TABLE appointments_new RENAME TO appointments;",
].join("\n");
const mig = (order: number, description: string, sql: string) => ({ order, description, sql });

describe("migrationFileName — ölçülen ad ile yazılan ad tek işlevden", () => {
  it("sıra üç haneli, açıklama kebab-case, boş açıklama 'migration'", () => {
    expect(migrationFileName({ order: 1, description: "Rebuild appointments table!" })).toBe("001-rebuild-appointments-table.sql");
    expect(migrationFileName({ order: 12, description: "" })).toBe("012-migration.sql");
    expect(migrationRelPath({ order: 1, description: "create users" })).toBe(".mycl/migrations/001-create-users.sql");
  });
  it("yazma döngüsü adı ve yolu aynı işlevlerden alır (elle kurulan ad yok)", async () => {
    const src = oneLine(await readFile(new URL("../src/phase-7.ts", import.meta.url), "utf-8"));
    expect(src).toContain("migrationFileName(m)}`, content");
    expect(src).toContain("writtenPaths.push(migrationRelPath(m))");
    expect(src.match(/padStart\(3, "0"\)/g)?.length).toBe(1);
  });
});

describe("migrationRejection (saf)", () => {
  it("bulgusu olmayan göç → null (bugünkü gibi yazılır)", () => {
    const ok = mig(1, "create users", "CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT);");
    expect(migrationRejection([ok], [], [])).toBeNull();
  });

  it("yıkıcı adım var, geri alma yok → reddedilir; ileti bulguyu ve -- down yolunu söyler, kesilmez", () => {
    const r = migrationRejection([mig(1, "rebuild appointments", REBUILD)], [], []);
    expect(r).not.toBeNull();
    expect(r!.findings.map((f) => f.kind)).toEqual(["irreversible_migration"]);
    expect(r!.findings[0]!.file).toBe(".mycl/migrations/001-rebuild-appointments.sql");
    expect(r!.message).toContain("[irreversible_migration] migration 1");
    expect(r!.message).toContain("`-- down`");
    expect(r!.message).toContain("not executable SQL");
    expect(`Error: ${r!.message}`.length).toBeLessThanOrEqual(300);
  });

  it("yıkıcı adım var, aynı sql içinde -- down ve yorum satırı ters adımlar → kabul", () => {
    const sql = `${REBUILD}\n-- down\n-- ALTER TABLE appointments RENAME TO appointments_new;\n-- DROP TABLE appointments_new;`;
    expect(migrationRejection([mig(1, "rebuild appointments", sql)], [], [])).toBeNull();
  });

  it("dizinsiz yabancı anahtar → reddedilir; dizin aynı yazımın başka göçünde ya da diskte → kabul", () => {
    const t = mig(1, "create pets", "CREATE TABLE pets (id INTEGER PRIMARY KEY, owner_id INTEGER REFERENCES owners(id));");
    const r = migrationRejection([t], [], []);
    expect(r?.findings.map((f) => f.kind)).toEqual(["fk_without_index"]);
    expect(r!.message).toContain("pets.owner_id");
    const idx = mig(2, "index pets owner", "CREATE INDEX idx_pets_owner ON pets(owner_id);");
    expect(migrationRejection([t, idx], [], [])).toBeNull();
    expect(migrationRejection([t], [{ path: "migrations/0002_idx.sql", content: idx.sql }], [])).toBeNull();
  });

  it("birincil anahtarsız tablo ve kesin adlı düz metin gizli alan → reddedilir", () => {
    const r = migrationRejection([mig(1, "create users", "CREATE TABLE users (email TEXT,\npassword TEXT\n);")], [], []);
    expect(new Set(r?.findings.map((f) => f.kind))).toEqual(new Set(["table_without_pk", "plaintext_password"]));
  });

  it("yalnız yazılacak dosyalardaki bulgular reddettirir; aynı yoldaki disk dosyası yerine yazılacak içerik ölçülür", () => {
    const ok = mig(1, "rebuild appointments", `${REBUILD}\n-- down\n-- DROP TABLE appointments_new;`);
    const otherBad = { path: "migrations/legacy.sql", content: "DROP TABLE old_stuff;" };
    const sameOld = { path: ".mycl/migrations/001-rebuild-appointments.sql", content: REBUILD };
    expect(migrationRejection([ok], [otherBad, sameOld], [])).toBeNull();
  });

  it("istisna dosyasında kabul edilmiş (dosya + tür) bulgu reddettirmez", () => {
    const allow = [{ file: ".mycl/migrations/001-rebuild-appointments.sql", kind: "irreversible_migration" }];
    expect(migrationRejection([mig(1, "rebuild appointments", REBUILD)], [], allow)).toBeNull();
    const wrongKind = [{ file: ".mycl/migrations/001-rebuild-appointments.sql", kind: "fk_without_index" }];
    expect(migrationRejection([mig(1, "rebuild appointments", REBUILD)], [], wrongKind)).not.toBeNull();
  });

  it("SQL'i boş göç ölçülmez (görünür hata yazma anında kalır); dizi değilse null", () => {
    expect(migrationRejection([mig(1, "empty", "  ")], [], [])).toBeNull();
    expect(migrationRejection(undefined, [], [])).toBeNull();
  });

  it("dört tür birden → ileti 300 karakteri aşmaz, sığmayan türleri sayıyla söyler", () => {
    const r = migrationRejection(
      [
        mig(1, "rebuild appointments", REBUILD),
        mig(2, "create users", "CREATE TABLE users (email TEXT,\npassword TEXT,\nclinic_id INTEGER REFERENCES clinics(id)\n);"),
      ],
      [],
      [],
    );
    expect(new Set(r!.findings.map((f) => f.kind)).size).toBe(4);
    expect(`Error: ${r!.message}`.length).toBeLessThanOrEqual(300);
    expect(r!.message).toMatch(/\(\+\d more kinds\)$/);
  });
});

describe("istisna dosyası — betik ile Faz 7 aynı işlevi kullanır", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "mycl-db-allow-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("readDbAllow: dosya yoksa boş; geçerli dizi okunur; dizi değilse boş", async () => {
    expect(await readDbAllow(root)).toEqual([]);
    await mkdir(join(root, ".mycl"));
    await writeFile(join(root, ".mycl", "db-check-allow.json"), JSON.stringify([{ file: "a.sql", kind: "fk_without_index" }]));
    expect(await readDbAllow(root)).toEqual([{ file: "a.sql", kind: "fk_without_index" }]);
    await writeFile(join(root, ".mycl", "db-check-allow.json"), JSON.stringify({ file: "a.sql" }));
    expect(await readDbAllow(root)).toEqual([]);
  });

  it("withoutAllowed: yalnız dosya ve tür birlikte eşleşince süzer", () => {
    const f: DbFinding = { kind: "fk_without_index", dimension: "performance", blocking: true, file: "a.sql", detail: "x" };
    expect(withoutAllowed([f], [{ file: "a.sql", kind: "fk_without_index" }])).toEqual([]);
    expect(withoutAllowed([f], [{ file: "b.sql", kind: "fk_without_index" }])).toEqual([f]);
  });

  it("db-schema-check.mjs süzmeyi ortak işlevden alır", async () => {
    const mjs = codeText(await readFile(new URL("../db-schema-check.mjs", import.meta.url), "utf-8"));
    expect(mjs).toContain("withoutAllowed(findings, await readDbAllow(projectRoot))");
    expect(mjs).not.toContain("db-check-allow.json");
  });
});

describe("CLI arka ucu ret nedenini SDK ile aynı 300 karakterde keser", () => {
  it("120 kesimi kalmadı", async () => {
    const src = codeText(await readFile(new URL("../src/base/production-schema-cli-backend.ts", import.meta.url), "utf-8"));
    expect(src).toContain("Output could not be rendered (${String(err).slice(0, 300)})");
    expect(src).not.toContain("String(err).slice(0, 120)");
  });
});
