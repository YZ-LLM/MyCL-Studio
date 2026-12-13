// auto-answer — SAF karar mantığı testleri (finding-queue.test deseni: yan etki yok, singleton'a dokunmaz).
// ODAK: decideAutoAnswer doğruluk tablosu (eski davranış birebir) ve classifyQaAskq.

import { describe, expect, it } from "vitest";
import {
  decideAutoAnswer,
  classifyQaAskq,
  isProtectedAskqId,
  isAutonomouslyAnswerableAskq,
  type AutoAnswerCategory,
} from "./auto-answer.js";

const CATS: AutoAnswerCategory[] = ["safe-flow", "dangerous-write", "user-preference"];

describe("decideAutoAnswer — PARİTE (eski davranış BİREBİR)", () => {
  it("oto-cevap KAPALI (enabled=false) → her kategori false", () => {
    for (const c of CATS) {
      expect(decideAutoAnswer(c, { enabled: false, suppressed: false })).toBe(false);
      expect(decideAutoAnswer(c, { enabled: false, suppressed: true })).toBe(false);
    }
  });

  it("NON-FOREIGN (suppressed=false) + enabled → kategori'ye BAKMADAN true (parite değişmezi)", () => {
    for (const c of CATS) {
      expect(decideAutoAnswer(c, { enabled: true, suppressed: false })).toBe(true);
      expect(decideAutoAnswer(c, { enabled: true, suppressed: false, isApproval: false, hasSuggestion: false })).toBe(true);
    }
  });

  it("FOREIGN (suppressed=true) + enabled: yalnız safe-flow geçer, dangerous+user-preference → false", () => {
    // safe-flow onay → true; safe-flow clarify → yalnız hasSuggestion
    expect(decideAutoAnswer("safe-flow", { enabled: true, suppressed: true, isApproval: true })).toBe(true);
    expect(decideAutoAnswer("safe-flow", { enabled: true, suppressed: true, hasSuggestion: true })).toBe(true);
    expect(decideAutoAnswer("safe-flow", { enabled: true, suppressed: true, hasSuggestion: false })).toBe(false);
    // dangerous + user-preference foreign'de HER durumda kullanıcıda
    expect(decideAutoAnswer("dangerous-write", { enabled: true, suppressed: true, isApproval: true })).toBe(false);
    expect(decideAutoAnswer("user-preference", { enabled: true, suppressed: true, hasSuggestion: true })).toBe(false);
  });
  it("foreign + dangerous-write → false (parite bozulmaz)", () => {
    expect(decideAutoAnswer("dangerous-write", { enabled: true, suppressed: true })).toBe(false);
  });
});

describe("classifyQaAskq (değişmedi — regresyon guard)", () => {
  it("Faz 1/2 netleştirme (onay değil) → user-preference", () => {
    expect(classifyQaAskq("phase-1", false)).toBe("user-preference");
    expect(classifyQaAskq("phase-2", false)).toBe("user-preference");
  });
  it("Faz 1/2 ONAY → safe-flow (netleştirme değil)", () => {
    expect(classifyQaAskq("phase-1", true)).toBe("safe-flow");
  });
  it("Faz 9 → dangerous-write (kod-değiştiren risk-fix)", () => {
    expect(classifyQaAskq("phase-9", false)).toBe("dangerous-write");
    expect(classifyQaAskq("phase-9", true)).toBe("dangerous-write");
  });
  it("diğer fazlar → safe-flow", () => {
    expect(classifyQaAskq("phase-4", false)).toBe("safe-flow");
  });
});

describe("korumalı soru SAF helper'ları", () => {
  it("isProtectedAskqId: yıkıcı iş-iptali + kullanıcı-tetikli butonlar + plan onayı korunur; diğerleri otonom-cevaplanabilir", () => {
    expect(isProtectedAskqId("agent_decision_abc")).toBe(true); // cancel_pipeline — yıkıcı
    expect(isProtectedAskqId("dast_confirm_x")).toBe(true); // 🛡️ buton
    expect(isProtectedAskqId("full_test_confirm_x")).toBe(true); // 🧪 buton (2026-07-16)
    expect(isProtectedAskqId("maintenance_confirm_x")).toBe(true); // 🔧 buton (2026-07-16)
    expect(isProtectedAskqId("plan_approve_x")).toBe(true); // 🗺️ plan onayı — açık onay
    expect(isProtectedAskqId("phase-run-5")).toBe(false);
    expect(isProtectedAskqId("error_analysis_fallback_1")).toBe(false);
  });

  it("isAutonomouslyAnswerableAskq: korunan (id-öneki VEYA protected bayrağı) → false; kapsanmamış normal → true (TEK KAYNAK)", () => {
    // KULLANICI-ONLY: id-öneki korumalı
    expect(isAutonomouslyAnswerableAskq({ id: "agent_decision_x" })).toBe(false); // cancel_pipeline
    expect(isAutonomouslyAnswerableAskq({ id: "dast_confirm_y" })).toBe(false); // DAST butonu
    // KULLANICI-ONLY: protected bayrağı (forceUserPrompt — düz-uuid id ama korumalı)
    expect(isAutonomouslyAnswerableAskq({ id: "550e8400-uuid", protected: true })).toBe(false);
    // Otonom cevaplanabilir: kapsanmamış, önek yok, protected yok
    expect(isAutonomouslyAnswerableAskq({ id: "phase-run-5" })).toBe(true);
    expect(isAutonomouslyAnswerableAskq({ id: "error_analysis_fallback_1", protected: false })).toBe(true);
  });

});
