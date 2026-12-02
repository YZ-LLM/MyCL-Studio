// Prompt 140 (koşu 129): Faz 6 parkında ilk "tamam" orkestratör modelince `cancel_pipeline` sayıldı (Faz 1'deki "iptal olarak
// işaretle" cevabına bağlandı), ikincisi `ask_clarify`; onay üç denemeye kaldı. 139A'nın bağlam satırı yetmedi. MyCL'in kendi
// yazdırdığı üç komut birebir yazılınca onay modele sorulmadan, `approve_ui` ile AYNI yoldan işlenir.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isPhase6ApproveCommand, PHASE6_APPROVE_COMMANDS, runtimeErrorGate } from "../src/phase-6.js";

const src = readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8");
const p6 = readFileSync(new URL("../src/phase-6.ts", import.meta.url), "utf-8");

describe("(a) isPhase6ApproveCommand — yalnız MyCL'in yazdırdığı üç komut, birebir", () => {
  it("üç komut ve büyük-küçük harf / noktalama / boşluk türevleri eşleşir", () => {
    for (const t of ["tamam", "Tamam", "TAMAM", " tamam. ", "tamam!", "tamam!!", "Devam et", "DEVAM ET", "devam  et", "onayla", "Onayla.", "onayla…", "`tamam`", "\"onayla\"", "“devam et”"]) {
      expect(isPhase6ApproveCommand(t), t).toBe(true);
    }
  });
  it("ek sözcüklü onay, başka sözcükler ve yıkıcı komutlar eşleşmez", () => {
    for (const t of ["tamam ama butonu büyüt", "tamam, rengi değiştir", "iptal", "vazgeç", "devam", "ok", "okay", "evet", "onaylıyorum", "", "   ", "tamamdır"]) {
      expect(isPhase6ApproveCommand(t), t).toBe(false);
    }
  });
  it("komut listesi Faz 6 iletisinin kullanıcıya yazdırdığı listeyle aynı", () => {
    expect([...PHASE6_APPROVE_COMMANDS]).toEqual(["tamam", "devam et", "onayla"]);
    // Prompt 167: hedef faz yeniden açılan incelemede Faz 10 (metin şablon dizesi; komut listesi aynı)
    expect(p6).toContain("• Beğendiysen → \\`tamam\\` / \\`devam et\\` / \\`onayla\\` → ${");
  });
});

describe("(b)(c) handleUserMessageInner — dar dal", () => {
  const start = src.indexOf("async function handleUserMessageInner(");
  const body = src.slice(start, src.indexOf("const respondAndExecute = async", start));
  it("(b) park + açık soru yok + birebir komut → ajan çağrılmadan approve_ui yolu (executeDispatchedIntent)", () => {
    expect(body).toContain("runtime.state.pending_ui_review === true &&");
    expect(body).toContain("runtime.state.current_phase === 6 &&");
    expect(body).toContain("getActiveAskq() === null &&");
    expect(body).toContain("isPhase6ApproveCommand(text)");
    expect(body).toContain("!flowRunningElsewhere() &&"); // inceleme: ajan yolunun tek akış denetimiyle eşit
    expect(body).toContain('event: "phase-6-approve-command",');
    expect(body).toContain('action: "approve_ui",');
    expect(body).toContain("await executeDispatchedIntent(text, approveOutcome);");
    // dal, orkestratör ajanına gitmeden ÖNCE (respondAsOrchestrator bu dilimde yok)
    expect(body).not.toContain("respondAsOrchestrator(");
  });
  it("(c) dal plan modu kapısından SONRA; başka her ileti eskisi gibi ajana gider", () => {
    const plan = src.indexOf("if (isPlanMode()) {", start);
    const branch = src.indexOf("isPhase6ApproveCommand(text)", start);
    const agent = src.indexOf("const decision = await respondAsOrchestrator(", start);
    expect(plan).toBeGreaterThan(0);
    expect(branch).toBeGreaterThan(plan);
    expect(agent).toBeGreaterThan(branch);
  });
});

describe("(d) onay kapıları bu yolda da aynen (approve_ui yolu tek)", () => {
  it("approve_ui yolunda çalışma zamanı hatası ve boş ekran kapıları phase-6-complete'ten ÖNCE", () => {
    const a = src.indexOf('if (outcome.action === "approve_ui") {');
    const rt = src.indexOf("const rtGate = runtimeErrorGate(runtime.state);", a);
    const blank = src.indexOf('if (blankScreenGate(runtime.state).kind === "confirm-needed") {', a);
    const done = src.indexOf('event: "phase-6-complete",', a);
    expect(a).toBeGreaterThan(0);
    expect(rt).toBeGreaterThan(a);
    expect(blank).toBeGreaterThan(rt);
    expect(done).toBeGreaterThan(blank);
  });
  it("çalışma zamanı hatası kapısı ilk onayı bir kez geri çevirir: bayrak sıfırlanınca ikinci onay geçer", () => {
    expect(runtimeErrorGate({ ui_review_runtime_errors: 2 })).toEqual({ kind: "confirm-needed", count: 2 });
    expect(src).toContain("runtime.state = { ...runtime.state, ui_review_runtime_errors: 0, updated_at: Date.now() };");
    expect(runtimeErrorGate({ ui_review_runtime_errors: 0 })).toEqual({ kind: "accept" });
  });
});
