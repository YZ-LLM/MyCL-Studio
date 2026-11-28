// osv-scan — önem eşiği ve satır biçimi (prompt 37). Sarmalayıcının saf işlevi örnek osv-scanner 2.7.1 JSON'uyla sınanır.

import { beforeAll, describe, expect, it } from "vitest";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
type Evaluate = (parsed: unknown, stderr: string) => { exitCode: number; output: string };
let evaluateOsv: Evaluate;

beforeAll(async () => {
  process.env.MYCL_OSV_SCAN_IMPORT = "1"; // içe aktarınca main() koşmasın
  try {
    ({ evaluateOsv } = (await import(pathToFileURL(join(HERE, "..", "osv-scan.mjs")).href)) as { evaluateOsv: Evaluate });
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
