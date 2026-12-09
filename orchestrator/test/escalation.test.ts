import { describe, expect, it } from "vitest";
import { escalatedModelEffort } from "../src/escalation.js";
import type { State } from "../src/types.js";
import type { MyclConfig } from "../src/config.js";

// escalatedModelEffort YALNIZ config.selected_models.model_tiers + claude_code_flags.effort okur → minimal cast yeterli.
function makeConfig(tiers?: Partial<Record<string, string>>, effort?: string): MyclConfig {
  return {
    selected_models: { model_tiers: tiers },
    claude_code_flags: { effort },
  } as unknown as MyclConfig;
}
const state = {} as State;

describe("escalatedModelEffort (YZLLM 2026-06-16: merdiven kaldırıldı → model+efor İŞ-TÜRÜNE göre)", () => {
  // Prompt 211 (bilinçli davranış değişikliği): sınıf işin türünden gelir. Eski iki test "kod yazan fazlar (Faz 5, 7, 8)
  // strong" ve "Faz 1 balanced" davranışını kilitliyordu; Ümit'in kararıyla kodu yazan fazlar dengeli, Faz 1 güçlü oldu.
  it("planlayan ve denetleyen domain (spec/risk-review/intent) → strong; kodu yazan domain (Faz 5, 7, 8) → balanced", () => {
    const cfg = makeConfig({ strong: "claude-opus-4-8", balanced: "claude-sonnet-4-6" }, "high");
    expect(escalatedModelEffort(state, cfg, "spec").modelId).toBe("claude-opus-4-8");
    expect(escalatedModelEffort(state, cfg, "risk-review").modelId).toBe("claude-opus-4-8");
    expect(escalatedModelEffort(state, cfg, "intent").modelId).toBe("claude-opus-4-8");
    expect(escalatedModelEffort(state, cfg, "tdd-codegen").modelId).toBe("claude-sonnet-4-6");
    expect(escalatedModelEffort(state, cfg, "ui-codegen").modelId).toBe("claude-sonnet-4-6");
    expect(escalatedModelEffort(state, cfg, "db-design").modelId).toBe("claude-sonnet-4-6");
  });

  it("bilinmeyen domain → strong (inceleme iş türü; güvenli taraf, kaliteyi riske atmaz)", () => {
    const cfg = makeConfig({ strong: "claude-opus-4-8", balanced: "claude-sonnet-4-6" }, "high");
    expect(escalatedModelEffort(state, cfg, "bilinmeyen-xyz").modelId).toBe("claude-opus-4-8");
  });

  it("efor iş-türüne göre (selectEffortForTask) — strong tier config eforunu olduğu gibi alır", () => {
    const cfg = makeConfig({ strong: "claude-opus-4-8" }, "max");
    expect(escalatedModelEffort(state, cfg, "spec").effort).toBe("max");
  });

  it("merdiven YOK: aynı domain her zaman AYNI model+efor döner (state'e bağlı tırmanma yok)", () => {
    const cfg = makeConfig({ strong: "claude-opus-4-8" }, "high");
    const a = escalatedModelEffort(state, cfg, "spec");
    const b = escalatedModelEffort({ escalation_rungs: { spec: { tier: "cheap", effort: "low" } } } as unknown as State, cfg, "spec");
    expect(a).toEqual(b); // eski escalation_rungs state'i ARTIK etkilemez
  });
});
