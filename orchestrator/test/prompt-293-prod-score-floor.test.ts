// Prompt 293 (deneme 316, kitaplik-303): Faz 12 sayfa performans skoru geliştirme sunucusunda 49/100 "bütçe içinde" geçiyordu.
// Ümit'in kararı (2026-12-17): "Alt sınır konsun" — üretim derlemesinin skoru Lighthouse "iyi" bandının (90) altındaysa düşer.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BUILD_OUTPUT_CANDIDATES,
  DEFAULT_PERF_BUDGET,
  decidePerf,
  PROD_SCORE_FLOOR,
  prodBuildIsFresh,
  type PerfBudget,
} from "../src/perf-budget.js";

const budget = (over: Partial<PerfBudget> = {}): PerfBudget => ({ ...DEFAULT_PERF_BUDGET, ...over });
const tool = readFileSync(join(import.meta.dirname, "..", "perf-web-check.mjs"), "utf-8");
const bundleTool = readFileSync(join(import.meta.dirname, "..", "bundle-budget-check.mjs"), "utf-8");

describe("üretim alt sınırı", () => {
  it("sınır 90 (Lighthouse iyi bandı)", () => {
    expect(PROD_SCORE_FLOOR).toBe(90);
  });
  it("üretim ölçümünde 89 ilk koşuda da düşer, 90 geçer (temel kaydedilir)", () => {
    const r = decidePerf({ score: 89, env: "prod" }, budget());
    expect(r.kind).toBe("fail");
    expect(r.kind === "fail" && r.reasons.join(" ")).toContain("üretim derlemesi için alt sınır 90");
    expect(decidePerf({ score: 90, env: "prod" }, budget()).kind).toBe("baseline_recorded");
  });
  it("bütçe dosyasındaki düşük sınır üretim sınırını gevşetemez; yüksek sınır geçerli", () => {
    expect(decidePerf({ score: 80, env: "prod" }, budget({ hard_floor_score: 25 })).kind).toBe("fail");
    expect(decidePerf({ score: 93, env: "prod" }, budget({ hard_floor_score: 95 })).kind).toBe("fail");
  });
  it("temele göre gerileme sınırla birlikte sürer", () => {
    const r = decidePerf({ score: 70, env: "prod" }, budget({ baseline: { prod: { score: 98 } } }));
    expect(r.kind === "fail" && r.reasons.length).toBe(2);
  });
  it("davranış regresyonu: geliştirme ölçümüne üretim sınırı uygulanmaz (49 eskisi gibi temel kaydeder)", () => {
    expect(decidePerf({ score: 49, env: "dev" }, budget()).kind).toBe("baseline_recorded");
    expect(decidePerf({ score: 20, env: "dev" }, budget()).kind).toBe("fail");
  });
  it("yalnız paket boyutu ölçümü (sayfa skoru yok) sınırdan etkilenmez", () => {
    expect(decidePerf({ bundleBytes: 300_000, env: "prod" }, budget()).kind).toBe("baseline_recorded");
  });
});

describe("sayfa skoru aracı üretim derlemesini ölçer", () => {
  it("derleme çıktısı ortak listeden; paket boyutu aracı da aynı listeyi kullanır", () => {
    expect(BUILD_OUTPUT_CANDIDATES).toContain("dist");
    expect(tool).toContain("BUILD_OUTPUT_CANDIDATES");
    expect(bundleTool).toContain("BUILD_OUTPUT_CANDIDATES: CANDIDATES");
    expect(bundleTool).not.toMatch(/const CANDIDATES = \[/);
  });
  it("index.html varsa kendi sunucusuyla açar, ölçüm ortamı prod; sıkıştırır", () => {
    expect(tool).toContain('join(projectRoot, rel, "index.html")');
    expect(tool).toContain('env = "prod"');
    expect(tool).toContain("gzipSync");
  });
  it("bu fazda derlenmemiş eski çıktı ölçülmez; veri istekleri çalışan uygulamaya aktarılır", () => {
    const ev = (event: string, ts: number) => ({ phase: 12, event, ts });
    expect(prodBuildIsFresh([ev("build-pass", 1_000_000)], 999_000)).toBe(true);
    expect(prodBuildIsFresh([ev("build-pass", 1_000_000), ev("build-skipped", 2_000_000)], 2_000_000)).toBe(false);
    expect(prodBuildIsFresh([ev("build-pass", 10_000_000)], 1_000)).toBe(false);
    expect(prodBuildIsFresh([{ phase: 11, event: "build-pass", ts: 5 }], 5)).toBe(false);
    expect(prodBuildIsFresh([], 5)).toBe(false);
    expect(tool).toContain("prodBuildIsFresh(await auditEvents(), built.mtime)");
    expect(tool).toContain("proxyTo(upstream, req, res)");
    expect(tool).toContain("server = await serveStatic(prod.rel, live)");
  });
  it("üretim ölçülemezse sessiz geçmez: geliştirme ölçümü çıkış 3 (atlama) ile biter", () => {
    expect(tool).toMatch(/if \(env === "dev" && outcome.kind !== "report_only"\)\s*done\(\s*3,/);
    expect(tool).toContain("UYGULANAMADI");
  });
  it("düşüşte onarım için ölçüler ve fırsatlar yazılır, ölçüm gevşetilmez denir", () => {
    expect(tool).toContain("lighthouseHints");
    expect(tool).toContain("ölçüm ya da bütçe dosyası gevşetilmez");
  });
});
