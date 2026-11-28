// osv-scan — önem eşiği ve satır biçimi (prompt 37). Sarmalayıcının saf işlevi örnek osv-scanner 2.7.1 JSON'uyla sınanır.

import { beforeAll, describe, expect, it } from "vitest";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
type Evaluate = (parsed: unknown, stderr: string) => { exitCode: number; output: string };
let evaluateOsv: Evaluate;
type FixedFor = (vuln: unknown, pkg: string, installed: string) => { covering: string | null; all: string[]; known: boolean };
let fixedVersionsFor: FixedFor;

beforeAll(async () => {
  process.env.MYCL_OSV_SCAN_IMPORT = "1"; // içe aktarınca main() koşmasın
  try {
    ({ evaluateOsv, fixedVersionsFor } = (await import(pathToFileURL(join(HERE, "..", "osv-scan.mjs")).href)) as {
      evaluateOsv: Evaluate;
      fixedVersionsFor: FixedFor;
    });
  } finally {
    delete process.env.MYCL_OSV_SCAN_IMPORT; // aynı işçide başka bir test sarmalayıcıyı gerçekten koşturabilir
  }
});

const STDERR = "Scanned /p/package-lock.json file and found 120 packages\n";
const pkg = (o: { name: string; score: string; level?: string; dev?: boolean; id?: string }) => ({
  package: { name: o.name, version: "1.0.0", ecosystem: "npm" },
  ...(o.dev ? { dependency_groups: ["dev"] } : {}),
  groups: [{ ids: [o.id ?? `GHSA-${o.name}`], aliases: [], max_severity: o.score }],
  vulnerabilities: [
    {
      id: o.id ?? `GHSA-${o.name}`,
      summary: `${o.name} açığı`,
      ...(o.level ? { database_specific: { severity: o.level } } : {}),
    },
  ],
});
const out = (...packages: unknown[]) => ({ results: [{ packages }] });

describe("osv-scan · önem eşiği", () => {
  it("yalnız 5.3 → çıkış 0, bilgi satırı (sessiz temiz yok)", () => {
    const r = evaluateOsv(out(pkg({ name: "lodash", score: "5.3", level: "MODERATE" })), STDERR);
    expect(r.exitCode).toBe(0);
    expect(r.output).toMatch(/kapıyı düşüren bulgu yok — 1 bulgu bilgi olarak kaldı/);
    expect(r.output).toMatch(/Bilgi — 7\.0 altı/);
    expect(r.output).toMatch(/lodash@1\.0\.0: GHSA-lodash — önem 5\.3 \(MODERATE\) — üretim bağımlılığı/);
  });

  it("geliştirme bağımlılığında 9.8 → düşer; satırda 'geliştirme' yazar", () => {
    const r = evaluateOsv(out(pkg({ name: "vite", score: "9.8", level: "CRITICAL", dev: true })), STDERR);
    expect(r.exitCode).toBe(1);
    expect(r.output).toMatch(/Kapıyı düşürenler/);
    expect(r.output).toMatch(/vite@1\.0\.0: GHSA-vite — önem 9\.8 \(CRITICAL\) — geliştirme bağımlılığı/);
  });

  it("önemi boş → düşer (okunamayan önem kapıyı düşürür)", () => {
    const r = evaluateOsv(out(pkg({ name: "x", score: "" })), STDERR);
    expect(r.exitCode).toBe(1);
    expect(r.output).toMatch(/önem okunamadı/);
  });

  it("düşürenler önce, bilgi sonra; iki ayrı başlık", () => {
    const r = evaluateOsv(out(pkg({ name: "a", score: "4.0" }), pkg({ name: "b", score: "7.5" })), STDERR);
    expect(r.exitCode).toBe(1);
    expect(r.output.indexOf("Kapıyı düşürenler")).toBeLessThan(r.output.indexOf("Bilgi —"));
    expect(r.output.indexOf("b@1.0.0")).toBeLessThan(r.output.indexOf("a@1.0.0"));
  });

  it("hiç kaynak taranmadı → 3 (sahte temiz koruması)", () => {
    expect(evaluateOsv({ results: [] }, "").exitCode).toBe(3);
  });

  it("kaynak tarandı, bulgu yok → 0 temiz", () => {
    const r = evaluateOsv({ results: [] }, STDERR);
    expect(r.exitCode).toBe(0);
    expect(r.output).toMatch(/osv-scanner: temiz/);
  });
});

// PROMPT 47 (koşu 48): ajan düzeltilmiş sürümü bulmak için dört kez kayıt defterini sorguladı; değer tarayıcı çıktısındaydı.
describe("osv-scan · düzeltildiği sürüm", () => {
  const vuln = {
    id: "GHSA-5xrq-8626-4rwp",
    affected: [
      {
        package: { name: "vitest", ecosystem: "npm" },
        ranges: [
          { type: "SEMVER", events: [{ introduced: "0" }, { fixed: "3.2.6" }] },
          { type: "SEMVER", events: [{ introduced: "4.0.0" }, { fixed: "4.1.0" }] },
        ],
      },
    ],
  };
  it("kurulu sürümü kapsayan aralığın fixed değeri seçilir", () => {
    expect(fixedVersionsFor(vuln, "vitest", "2.1.9").covering).toBe("3.2.6");
    expect(fixedVersionsFor(vuln, "vitest", "4.0.3").covering).toBe("4.1.0");
  });
  it("aralık seçilemezse bütün fixed değerleri", () => {
    const r = fixedVersionsFor(vuln, "vitest", "?");
    expect(r.covering).toBeNull();
    expect(r.all).toEqual(["3.2.6", "4.1.0"]);
  });
  it("hiç fixed yoksa boş; satırda 'yayımlanmamış' yazar", () => {
    expect(fixedVersionsFor({ id: "X", affected: [{ package: { name: "a" }, ranges: [{ type: "SEMVER", events: [{ introduced: "0" }] }] }] }, "a", "1.0.0").all).toEqual([]);
    const noFix = { id: "X", affected: [{ package: { name: "a" }, ranges: [{ type: "SEMVER", events: [{ introduced: "0" }] }] }] };
    const out = evaluateOsv(
      { results: [{ packages: [{ package: { name: "a", version: "1.0.0" }, groups: [{ ids: ["X"], max_severity: "9.1" }], vulnerabilities: [noFix] }] }] },
      "Scanned /p/package-lock.json file and found 3 packages\n",
    ).output;
    expect(out).toContain("düzeltilmiş sürüm yayımlanmamış");
  });
  it("aralık bilgisi hiç okunamazsa 'yayımlanmamış' DEMEZ, 'okunamadı' der", () => {
    const out = evaluateOsv(
      { results: [{ packages: [{ package: { name: "a", version: "1.0.0" }, groups: [{ ids: ["X"], max_severity: "9.1" }], vulnerabilities: [{ id: "X", affected: [] }] }] }] },
      "Scanned /p/package-lock.json file and found 3 packages\n",
    ).output;
    expect(out).toContain("düzeltilmiş sürüm okunamadı");
  });
  it("harfli (PEP 440) sürümde aralık seçilmez, bütün düzeltilmiş sürümler listelenir; ad büyük küçük harf duyarsız", () => {
    const v = {
      id: "PYSEC-1",
      affected: [{ package: { name: "Django" }, ranges: [{ type: "ECOSYSTEM", events: [{ introduced: "0" }, { fixed: "1.9.5" }, { introduced: "1.10a1" }, { fixed: "1.10.4" }] }] }],
    };
    const r = fixedVersionsFor(v, "django", "1.9.post1");
    expect(r.covering).toBeNull();
    expect(r.all).toEqual(["1.9.5", "1.10.4"]);
  });
  it("satırda düzeltildiği sürüm yazar", () => {
    const out = evaluateOsv(
      { results: [{ packages: [{ package: { name: "vitest", version: "2.1.9" }, dependency_groups: ["dev"], groups: [{ ids: [vuln.id], max_severity: "9.8" }], vulnerabilities: [vuln] }] }] },
      "Scanned /p/package-lock.json file and found 3 packages\n",
    ).output;
    expect(out).toMatch(/vitest@2\.1\.9: GHSA-5xrq-8626-4rwp — önem 9\.8 — geliştirme bağımlılığı — düzeltildiği sürüm: 3\.2\.6/);
  });
});
