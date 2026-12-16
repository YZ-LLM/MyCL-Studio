// Kanıt taşıyan faz kapıları (YZLLM 2026-07-28: "engellerin önemini bilmesi lazım… sonucu çok kötü
// olacak bir şey varsa durur ve bana söylerdi") + sohbet model rozeti sözleşmesi.
//
// index.ts'teki PROOF_BEARING_PHASES modül-içi sabit (export edilmiyor). Bu test, sözleşmenin KENDİSİNİ kilitler: hangi
// fazların "çalışırlık kanıtı" ürettiği ve bu fazlarda faz düşüşü mahkemesinin nasıl davrandığı.
//
// Prompt 212 (bilinçli davranış değişikliği; Ümit'in onayıyla): kesin ölçünün kırmızısını bir model hükmü yeşile çevirmez;
// önce düzeltilir, yeniden ölçülür. Kanıt taşıyan fazda faz düşüşünde mahkeme düzeltmeden önce toplanmaz (kapı döngüsünden
// hüküm geldiyse o hüküm bugünkü gibi yeniden kullanılır); akış doğrudan hata analizine gider. Düzeltmeler tükenince döngü
// mahkemesi bugünkü gibi toplanır. Önceden "escalate" bu fazlarda kabul edip geçmiyordu; 103 denemede düzeltmeden önce
// toplanan 28 turun hiçbiri yolu değiştirmedi.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { failPhaseCourtStep } from "../src/inspector.js";
import { PHASE_SPECS } from "../src/phase-registry.js";
import { codeText } from "./helpers/source-text.js";

/** Sözleşme kopyası — index.ts'teki PROOF_BEARING_PHASES ile AYNI küme olmalı (aşağıda kaynak metniyle karşılaştırılır). */
const PROOF_BEARING = [5, 8, 14, 15, 16];

const idx = codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8"));

describe("kanıt taşıyan fazlar — sözleşme", () => {
  it("küme, çalışırlık kanıtı üreten fazlardan oluşur (5 arayüz, 8 uygulama, 14 birim, 15 entegrasyon, 16 E2E)", () => {
    expect(PROOF_BEARING).toEqual([5, 8, 14, 15, 16]);
    // Kopya kaynaktaki kümeden kayarsa test konuşur (prompt 212: kopya Faz 5 eklenince güncellenmemişti).
    expect(idx).toContain("const PROOF_BEARING_PHASES: ReadonlySet<number> = new Set([5, 8, 14, 15, 16]);");
  });

  it("her biri gerçekten var olan bir faz ve mekanik/codegen tipinde (kanıt üretir, sohbet değil)", () => {
    for (const id of PROOF_BEARING) {
      const spec = PHASE_SPECS[id as keyof typeof PHASE_SPECS];
      expect(spec, `Faz ${id} kayıtta yok`).toBeDefined();
      expect(["mechanical", "codegen"], `Faz ${id} tipi kanıt üretmiyor`).toContain(spec!.type);
    }
  });

  it("kalite/stil fazları (10 lint, 11 sadeleştirme, 12 performans) kümede DEĞİL — onlarda kabul-devam meşru", () => {
    for (const id of [10, 11, 12]) expect(PROOF_BEARING).not.toContain(id);
  });

  it("Faz 13 (güvenlik) kümede değil — kendi yolu var: bulgu kabul edilmez, çözülerek geçilir (prompt 271)", () => {
    expect(PROOF_BEARING).not.toContain(13);
  });
});

describe("(a) faz düşüşü mahkemesi — saf karar (prompt 212)", () => {
  const on = { autoResolve: true, inspectorEnabled: true };
  it("Faz 8, kapı döngüsü hükmü yok → toplanma yok (akış doğrudan hata analizine)", () => {
    expect(failPhaseCourtStep({ proofBearing: PROOF_BEARING.includes(8), gateLoopRuling: false, ...on })).toBe("none");
  });
  it("Faz 16, kapı döngüsü hükmü var → yeniden kullanım (bugünkü gibi, ek tur yok)", () => {
    expect(failPhaseCourtStep({ proofBearing: PROOF_BEARING.includes(16), gateLoopRuling: true, ...on })).toBe("reuse");
  });
  it("Faz 10 → yeni tur (kanıt taşımayan fazda bugünkü gibi); hüküm geldiyse yeniden kullanım", () => {
    expect(failPhaseCourtStep({ proofBearing: PROOF_BEARING.includes(10), gateLoopRuling: false, ...on })).toBe("new");
    expect(failPhaseCourtStep({ proofBearing: PROOF_BEARING.includes(10), gateLoopRuling: true, ...on })).toBe("reuse");
  });
  it("kümedeki her faz hükümsüz düşüşte toplanmaz; kalite fazları ve Faz 13 yeni tur açar", () => {
    for (const id of PROOF_BEARING) {
      expect(failPhaseCourtStep({ proofBearing: PROOF_BEARING.includes(id), gateLoopRuling: false, ...on }), `Faz ${id}`).toBe("none");
    }
    for (const id of [10, 11, 12, 13]) {
      expect(failPhaseCourtStep({ proofBearing: PROOF_BEARING.includes(id), gateLoopRuling: false, ...on }), `Faz ${id}`).toBe("new");
    }
  });
  it("müfettiş kapalı ya da otomatik çözüm denenmeyecek → toplanma yok (hüküm gelse de, faz ne olursa olsun)", () => {
    for (const proofBearing of [true, false]) {
      for (const gateLoopRuling of [true, false]) {
        expect(failPhaseCourtStep({ proofBearing, gateLoopRuling, autoResolve: true, inspectorEnabled: false })).toBe("none");
        expect(failPhaseCourtStep({ proofBearing, gateLoopRuling, autoResolve: false, inspectorEnabled: true })).toBe("none");
      }
    }
  });
});

describe("(b) failPhase kablolaması (kaynak metni)", () => {
  const fp = idx.slice(idx.indexOf("async function failPhase("), idx.indexOf("function applyConfigDerivedSettings("));
  it("yeni tur saf karara bağlı açılır; eski koşul kalktı", () => {
    const decide = fp.indexOf(
      "const courtStep = failPhaseCourtStep({ proofBearing: PROOF_BEARING_PHASES.has(n), gateLoopRuling: ctrl?.priorGateRuling !== undefined, " +
        "autoResolve: autoResolve && otoCevap, inspectorEnabled: runtime.config.features.inspector_enabled === true, });",
    );
    const gate = fp.indexOf('if (courtStep !== "none") { try {', decide);
    const reuse = fp.indexOf(
      'if (courtStep === "reuse" && ctrl?.priorGateRuling) { ruling = { convened: true, ...ctrl.priorGateRuling };',
      gate,
    );
    const fresh = fp.indexOf("} else { const insp = await inspectGateFinding(runtime.config, {", reuse);
    expect(decide).toBeGreaterThan(0);
    expect(gate).toBeGreaterThan(decide);
    expect(reuse).toBeGreaterThan(gate);
    expect(fresh).toBeGreaterThan(reuse);
    expect(fp).not.toContain("if (autoResolve && runtime.config.features.inspector_enabled) {");
  });
  it("döngü mahkemesi yerinde: düzeltmeler tükenince kanıt taşıyan fazda da toplanır, suppress bugünkü gibi geçirir", () => {
    const exhausted = fp.indexOf("if (exhausted) {");
    const loopCourt = fp.indexOf(
      "if (runtime.config.features.inspector_enabled) { try { const insp = await inspectGateFinding(runtime.config, { " +
        "projectRoot: runtime.state.project_root, gateLabel: `Faz ${n}`, errors: ctrl?.lastFailReason ?? message, " +
        "loop: { attempts: priorCount },",
      exhausted,
    );
    const suppress = fp.indexOf('if (ruling.action === "suppress" && !timeoutDivertActive) {', loopCourt);
    const analysis = fp.indexOf("const analysis = await analyzeAndAskError(runtime.state, runtime.config, errCtx, {");
    expect(exhausted).toBeGreaterThan(fp.indexOf('if (courtStep !== "none") {'));
    expect(loopCourt).toBeGreaterThan(exhausted);
    expect(suppress).toBeGreaterThan(loopCourt);
    expect(fp.indexOf("await advanceToNextPhase(n); return;", suppress)).toBeGreaterThan(suppress);
    expect(analysis).toBeGreaterThan(suppress);
    // failPhase'te iki çağrı kalır: kanıt taşımayan fazın yeni turu ve döngü mahkemesi.
    expect(fp.split("inspectGateFinding(").length - 1).toBe(2);
  });
});
