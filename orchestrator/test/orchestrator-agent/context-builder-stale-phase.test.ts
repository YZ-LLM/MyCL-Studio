// context-builder — pipeline TAMAMLANDIYSA current_phase satırı BAYAT uyarısı taşımalı.
// YZLLM ("söylediği halde 8'e geçmedi"): ajan biten koşudan kalan current_phase=8'i görüp yeni işi
// "Faz 8'de kaldığı yerden sürüyor" diye anlatıyordu. Uyarı current_phase satırına gömülü → ajan kaçıramaz.

import { describe, expect, it } from "vitest";
import {
  renderContextSection,
  type AgentContextSnapshot,
} from "../../src/orchestrator-agent/context-builder.js";

function snap(overrides: Partial<AgentContextSnapshot>): AgentContextSnapshot {
  return {
    current_phase: 8,
    iteration_count: 4,
    was_pipeline_completed: false,
    spec_approved: false,
    intent_summary: null,
    pending_ui_tweak: null,
    pending_diagnostic_phase: null,
    has_database: null,
    skip_ui_phases: false,
    dev_server_pid: null,
    tdd_compliance_score: null,
    feature_headings: [],
    available_modules: [],
    recent_audit: [],
    recent_decisions: [],
    recent_handoffs: [],
    recent_wtf: [],
    project_map: null,
    project_memory: [],
    general_memory: [],
    ...overrides,
  } as unknown as AgentContextSnapshot;
}

describe("renderContextSection — bayat current_phase uyarısı", () => {
  it("pipeline TAMAMLANDIYSA → current_phase satırı STALE + 'Faz 1'den başlar' uyarısı taşır", () => {
    const out = renderContextSection(snap({ current_phase: 8, was_pipeline_completed: true }));
    expect(out).toContain("STALE");
    expect(out).toContain("Faz 1'den başlar");
    // Yeni işi 'Faz 8'de kaldığı yerden' diye anlatma talimatı var.
    expect(out).toMatch(/Faz 8.*kaldığı yerden|kaldığı yerden.*ANLATMA/s);
  });

  it("pipeline tamamlanmadıysa (mid-flight) → uyarı YOK (normal resume davranışı korunur)", () => {
    const out = renderContextSection(snap({ current_phase: 8, was_pipeline_completed: false }));
    expect(out).toContain("- **current_phase**: 8");
    expect(out).not.toContain("STALE");
  });
});

// KOŞU 20 ve 43: yeni projede `current_phase: 1` + `intent_summary: null` → model "Faz 1 dinliyor" sanıp ilk
// isteği `chat` ile "aldım, geçiyorum" diye cevaplıyor, hiçbir iş başlamıyordu.
import { noWorkStarted, type WorkStartSignals } from "../../src/orchestrator-agent/context-builder.js";

describe("noWorkStarted — tek ölçüt (durum satırı + chat emniyet ağı)", () => {
  const fresh: WorkStartSignals = {
    intentSummary: null,
    specApproved: false,
    currentPhase: 1,
    iterationCount: 1,
    auditHasPhaseCompletion: false,
    queueActive: false,
    parked: false,
    flowOpen: false,
  };
  it("yeni proje (hiçbir sinyal yok) → true", () => {
    expect(noWorkStarted(fresh)).toBe(true);
    expect(noWorkStarted({ ...fresh, intentSummary: "   " })).toBe(true);
  });
  it("herhangi bir iş sinyali → false (iş başlamış, parkta, bitmiş ya da akış açık)", () => {
    expect(noWorkStarted({ ...fresh, intentSummary: "kitap listesi" })).toBe(false);
    expect(noWorkStarted({ ...fresh, specApproved: true })).toBe(false);
    expect(noWorkStarted({ ...fresh, currentPhase: 5 })).toBe(false);
    expect(noWorkStarted({ ...fresh, iterationCount: 2 })).toBe(false);
    expect(noWorkStarted({ ...fresh, auditHasPhaseCompletion: true })).toBe(false);
    expect(noWorkStarted({ ...fresh, queueActive: true })).toBe(false);
    expect(noWorkStarted({ ...fresh, parked: true })).toBe(false);
    expect(noWorkStarted({ ...fresh, flowOpen: true })).toBe(false);
  });
});

describe("renderContextSection — hiçbir iş başlamadı satırı", () => {
  it("no_work_started=true → current_phase satırı Faz 1'in çalışmadığını ve develop_new_or_iter gerektiğini söyler", () => {
    const out = renderContextSection(snap({ current_phase: 1, iteration_count: 1, no_work_started: true }));
    const line = out.split("\n").find((l) => l.includes("**current_phase**")) ?? "";
    expect(line).toContain("HENÜZ HİÇBİR İŞ BAŞLAMADI");
    expect(line).toContain("develop_new_or_iter");
    expect(line).toContain("`chat` hiçbir şeyi başlatmaz");
  });
  it("no_work_started=false → düz satır (eski davranış)", () => {
    const out = renderContextSection(snap({ current_phase: 1, iteration_count: 1, no_work_started: false }));
    const line = out.split("\n").find((l) => l.includes("**current_phase**")) ?? "";
    expect(line).toBe("- **current_phase**: 1");
  });
});

// PROMPT 35: koşu 20/43'te açılıştaki korumalı model yükseltme sorusu açıktı → ölçüt "park var" deyip devreye girmiyordu.
import { hasOpenWorkQuestion } from "../../src/orchestrator-agent/context-builder.js";

describe("hasOpenWorkQuestion — işten bağımsız soru park sayılmaz", () => {
  it("yalnız model sorusu açık → park yok → noWorkStarted doğru", () => {
    const parked = hasOpenWorkQuestion(["model-upgrade-1"], ["model-upgrade-1"]);
    expect(parked).toBe(false);
    expect(
      noWorkStarted({
        intentSummary: null,
        specApproved: false,
        currentPhase: 1,
        iterationCount: 1,
        auditHasPhaseCompletion: false,
        queueActive: false,
        parked,
        flowOpen: false,
      }),
    ).toBe(true);
  });
  it("işe ait bir soru da açıksa (yığının altında bile) → park", () => {
    expect(hasOpenWorkQuestion(["phase2_x", "model-upgrade-1"], ["model-upgrade-1"])).toBe(true);
    expect(hasOpenWorkQuestion(["phase2_x"], [])).toBe(true);
    expect(hasOpenWorkQuestion([], [])).toBe(false);
  });
});
