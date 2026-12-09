// Prompt 160 (Ümit'in isteği): Faz 9 risk incelemesi kodu yazan Faz 8 modelinden FARKLI bir modelle koşar. "farklı aileden
// seçeriz ya da farklı model seçeriz. hiç bişey yapamazsa bi alt ya da üst versiyon numarasını seçer mycl."

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { MyclConfig } from "../src/config.js";
import {
  distinctReviewerModel,
  escalatedModelEffort,
  lastPhase8Writer,
  PHASE8_WRITER_EVENT,
  modelFamily,
  resolveRiskReviewer,
  reviewerChoiceLine,
  reviewerPool,
  type PoolModel,
} from "../src/escalation.js";
import type { State } from "../src/types.js";

const P = (id: string, tier: PoolModel["tier"]): PoolModel => ({ id, tier });
const src = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf-8");

describe("distinctReviewerModel — tablo", () => {
  it("aile adı kimlikten", () => {
    expect(modelFamily("claude-opus-4-8")).toBe("opus");
    expect(modelFamily("claude-fable-5")).toBe("fable");
    expect(modelFamily("claude-sonnet-5")).toBe("sonnet");
    expect(modelFamily("claude-haiku-4-5")).toBe("haiku");
  });
  it("aday zaten farklıysa dokunulmaz", () => {
    expect(distinctReviewerModel("claude-opus-5", "claude-sonnet-5", [P("claude-fable-5", "strong")])).toEqual({ id: "claude-sonnet-5", reason: "unchanged" });
  });
  it("aynı model → aynı sınıftan başka aile", () => {
    const pool = [P("claude-opus-5", "strong"), P("claude-opus-4-8", "strong"), P("claude-fable-5", "strong"), P("claude-sonnet-5", "balanced")];
    expect(distinctReviewerModel("claude-opus-5", "claude-opus-5", pool)).toEqual({ id: "claude-fable-5", reason: "other-family" });
  });
  it("aynı sınıfta başka aile yok → alt sınırı çiğnemeyen başka ailenin en güçlüsü", () => {
    const pool = [P("claude-opus-5", "strong"), P("claude-opus-4-8", "strong"), P("claude-haiku-4-5", "cheap"), P("claude-sonnet-5", "balanced")];
    expect(distinctReviewerModel("claude-opus-5", "claude-opus-5", pool)).toEqual({ id: "claude-sonnet-5", reason: "other-model" });
  });
  it("yalnız aynı aile var → komşu sürüm", () => {
    const pool = [P("claude-opus-5", "strong"), P("claude-opus-4-8", "strong"), P("claude-haiku-4-5", "cheap")];
    expect(distinctReviewerModel("claude-opus-5", "claude-opus-5", pool)).toEqual({ id: "claude-opus-4-8", reason: "adjacent-version" });
  });
  it("alt sınır çiğnenmez (ucuz sınıf denetçi olamaz); hiç aday yoksa aynı model + uyarı işareti", () => {
    expect(distinctReviewerModel("claude-opus-5", "claude-opus-5", [P("claude-opus-5", "strong"), P("claude-haiku-4-5", "cheap")])).toEqual({
      id: "claude-opus-5",
      reason: "none-available",
    });
    expect(distinctReviewerModel("claude-opus-5", "claude-opus-5", [])).toEqual({ id: "claude-opus-5", reason: "none-available" });
  });
});

describe("havuz ve çözüm", () => {
  const cfg = (tiers: Record<string, string> = {}) =>
    ({ selected_models: { model_tiers: tiers }, claude_code_flags: { effort: "max" } }) as unknown as MyclConfig;
  it("havuz sırası: kullanıcının iş seviyesi modelleri → katalog → keşif; tekrar yok", () => {
    const pool = reviewerPool(cfg({ strong: "claude-opus-4-8" }), [{ id: "claude-mythos-1", tier: "strong" }, { id: "claude-opus-5" }]);
    expect(pool[0]).toEqual({ id: "claude-opus-4-8", tier: "strong" });
    expect(pool.filter((p) => p.id === "claude-opus-4-8").length).toBe(1);
    expect(pool[pool.length - 1]).toEqual({ id: "claude-mythos-1", tier: "strong" });
  });
  // Prompt 211 (bilinçli davranış değişikliği): eski test "varsayılanda yazar ve aday aynı güçlü model → Fable" davranışını
  // kilitliyordu. Kodu yazan iş artık dengeli sınıfta; varsayılanda denetçi zaten farklı (Faz 9 Fable'a geçmez).
  it("varsayılanda yazar dengeli, aday güçlü → denetçi zaten farklı, değişmez; efor değişmez", () => {
    const st = {} as State;
    const c = cfg();
    const r = resolveRiskReviewer(st, c);
    expect(r.writerId).toBe(escalatedModelEffort(st, c, "tdd-codegen").modelId);
    expect(r.reviewer.modelId).not.toBe(r.writerId);
    expect(r.reason).toBe("unchanged");
    expect(r.reviewer.modelId).not.toBe("claude-fable-5");
    expect(r.reviewer.effort).toBe(escalatedModelEffort(st, c, "risk-review").effort);
  });
  it("iki sınıfa aynı model seçilirse kural bugünkü gibi başka aileye geçer; efor değişmez", () => {
    const st = {} as State;
    const c = cfg({ strong: "claude-opus-5", balanced: "claude-opus-5" });
    const r = resolveRiskReviewer(st, c);
    expect(r.writerId).toBe("claude-opus-5");
    expect(r.reviewer.modelId).not.toBe("claude-opus-5");
    expect(r.reason).toBe("other-family");
    expect(r.reviewer.effort).toBe(escalatedModelEffort(st, c, "risk-review").effort);
  });
  it("görünür satırlar", () => {
    const base = { writerId: "claude-opus-5", reviewer: { modelLabel: "Fable 5" } };
    expect(reviewerChoiceLine({ ...base, reason: "unchanged" })).toBeNull();
    expect(reviewerChoiceLine({ ...base, reason: "other-family" })).toBe(
      "🔎 Faz 9 denetçisi: Fable 5 — kodu yazan modelden (Opus 5) farklı olsun diye seçildi (başka aile).",
    );
    expect(reviewerChoiceLine({ ...base, reason: "none-available" })).toContain("farklı bir model bulunamadı, aynı modelle denetleniyor");
  });
});

describe("yazar Faz 8'in gerçekten kullandığı model (düzeltme kipi dahil)", () => {
  it("son phase-8-writer-model olayı; biçimi bozuk olay ve başka faz atlanır", () => {
    expect(
      lastPhase8Writer([
        { event: PHASE8_WRITER_EVENT, phase: 8, detail: "model=claude-sonnet-5" },
        { event: PHASE8_WRITER_EVENT, phase: 8, detail: "model=claude-opus-5" },
        { event: PHASE8_WRITER_EVENT, phase: 9, detail: "model=claude-haiku-4-5" },
        { event: PHASE8_WRITER_EVENT, phase: 8, detail: "bozuk" },
      ]),
    ).toBe("claude-opus-5");
    expect(lastPhase8Writer([])).toBeUndefined();
  });
  // Prompt 211: Faz 3 planı kalktı; durumdaki eski plan yok sayılır, yazar yine olaydan ya da tablodan gelir.
  it("yazar verilirse (Faz 8'in olayı) tablo çözümü yerine o kullanılır; eski plan yok sayılır", () => {
    const c = { selected_models: { model_tiers: {} }, claude_code_flags: { effort: "max" } } as unknown as MyclConfig;
    const st = {
      iteration_count: 1,
      iteration_started_at: 5,
      phase_model_plan: { iteration: 1, iteration_started_at: 5, items: [{ phase: 8, tier: "strong", effort: "medium", reason: "" }] },
    } as unknown as State;
    // Faz 8 (ayar sonradan değişmiş olsa da) Opus 5 ile yazdı → aday Opus 5 değiştirilir
    expect(resolveRiskReviewer(st, c, [], "claude-opus-5").reason).toBe("other-family");
    expect(resolveRiskReviewer(st, c).reason).toBe("unchanged"); // olay yoksa tablo çözümü (dengeli) ≠ aday (güçlü); plan yok sayıldı
    const p8 = src("../src/phase-8.ts");
    expect(p8.indexOf("event: PHASE8_WRITER_EVENT,")).toBeGreaterThan(0);
    expect(p8).toContain("detail: `model=${me.modelId}`,");
  });
});

describe("kablolama", () => {
  it("Faz 9 yalnız Faz 8 kod yazdıysa uygular; seçim sohbette ve denetim kaydında", () => {
    const p9 = src("../src/phase-9.ts");
    expect(p9).toContain("const p8 = await phase8WroteCodeThisIteration(this.state);\n    if (p8.wrote) {");
    expect(p9).toContain("const r = resolveRiskReviewer(this.state, this.config, lastDiscoveredModels(), p8.writerId);");
    expect(p9).toContain('event: "phase-9-reviewer-model",');
    expect(p9).toContain("detail: `writer=${r.writerId} reviewer=${r.reviewer.modelId} reason=${r.reason}`,");
    // Prompt 211: plan olayı kalktı; denetçi modeli risk incelemesinin kullandığı değişkene yazılır.
    expect(p9.indexOf("escMe = r.reviewer;")).toBeGreaterThan(p9.indexOf('let escMe = escalatedModelEffort(this.state, this.config, "risk-review");'));
    expect(p9).not.toContain("planAppliedDetail");
  });
  it("plan iletisi ve brif kalktı (prompt 211): Faz 9 denetçisi yalnız Faz 9 başlarken gösterilir", () => {
    expect(src("../src/index.ts")).not.toContain("reviewerPlanNoteFor");
    expect(src("../src/phase-3.ts")).not.toContain("reviewerPlanNoteFor");
  });
});
