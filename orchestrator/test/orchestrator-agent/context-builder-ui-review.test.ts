// Prompt 139 (koşu 128; 124, 120, 107 aynı desen): Faz 6 incelemesi park etmişken sürücünün "tamam"ı sohbette en son görünen
// (uygulanmış, kapanmış) düzeltme isteğine bağlanıp `chat` / `run_maintenance` sayıldı; onay dört denemeye kaldı. Bağlam satırı.

import { describe, expect, it } from "vitest";
import { renderContextSection, type AgentContextSnapshot } from "../../src/orchestrator-agent/context-builder.js";

function snap(overrides: Partial<AgentContextSnapshot>): AgentContextSnapshot {
  return {
    current_phase: 6,
    iteration_count: 1,
    was_pipeline_completed: false,
    no_work_started: false,
    spec_approved: true,
    intent_summary: "veteriner randevu",
    pending_ui_tweak: null,
    pending_diagnostic_phase: null,
    has_database: true,
    skip_ui_phases: false,
    dev_server_pid: 123,
    tdd_compliance_score: null,
    feature_headings: [],
    available_modules: [],
    recent_audit: [],
    recent_decisions: [],
    recent_handoffs: [],
    recent_wtf: [],
    project_map: "",
    project_memory: [],
    general_memory: [],
    ...overrides,
  } as unknown as AgentContextSnapshot;
}

describe("renderContextSection — Faz 6 inceleme parkı", () => {
  it("park varken satır ve dört eşleme yazılı", () => {
    const out = renderContextSection(snap({ pending_ui_review: true }));
    expect(out).toContain("- **pending_ui_review**: Faz 6 arayüz incelemesi kullanıcının cevabını bekliyor (park).");
    expect(out).toContain('"tamam/devam et/onayla" (ve eş anlamlıları) = `approve_ui`');
    expect(out).toContain("arayüz değişikliği isteği = `revise_ui` (işlevsel ya da arka uç kusuru ve alakasız iş için sistem promptundaki kurallar geçerli)");
    expect(out).toContain('"iptal/vazgeç" = `cancel_pipeline`');
    expect(out).toContain("Sohbette daha önce görünen düzeltme ve rötuş istekleri UYGULANDI ve KAPANDI");
    expect(out).toContain("`chat`, `run_maintenance` ya da yeni iş BAŞLATMAZ.");
  });
  it("park yokken satır yok (alan yok ya da false)", () => {
    expect(renderContextSection(snap({}))).not.toContain("pending_ui_review");
    expect(renderContextSection(snap({ pending_ui_review: false }))).not.toContain("pending_ui_review");
  });
  it("davranış regresyonu: pending_env_block satırı aynen; iki park birlikte de görünür", () => {
    const env = renderContextSection(snap({ pending_env_block: { program: "node", phase: 5 } }));
    expect(env).toContain(
      '- **pending_env_block**: Faz 5, program `node` — akış kullanıcının iznini bekliyor (park). "devam/sürdür/izin verdim" = `resume_pipeline`; iptal = `cancel_pipeline`.',
    );
    expect(env).not.toContain("pending_ui_review");
    const both = renderContextSection(snap({ pending_env_block: { program: "node", phase: 5 }, pending_ui_review: true }));
    expect(both).toContain("- **pending_env_block**:");
    expect(both).toContain("- **pending_ui_review**:");
  });
});
