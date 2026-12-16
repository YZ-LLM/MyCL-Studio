// Prompt 271 (Ümit: "mycl in kendisi ile ilgili soru sormaması gerekiyor"): MyCL'in kendi projesinde kapı düşüşünün onarımını
// MyCL seçer ("Oto-cevap" kapalı olsa bile); seçim ve sonucu sohbete değil denetim kaydına yazılır. Ek: güvenlik bulgusu kabul
// edilerek geçilmez, onarım bırakılmaz; her kapı düşüşünde yaklaşımlar sırayla denenir, tutmayan o sorun için tekrar denenmez.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { codeText } from "./helpers/source-text.js";

const idx = codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8"));
const p0 = codeText(readFileSync(new URL("../src/phase-0.ts", import.meta.url), "utf-8"));
const failPhase = idx.slice(idx.indexOf("async function failPhase("), idx.indexOf("const analysis = await analyzeAndAskError(runtime.state, runtime.config, errCtx, {"));

describe("failPhase: kendi projesinde onarımı MyCL seçer (prompt 271)", () => {
  it("karar `selfRepairAllowed` ile; tutmayan deneme kayda yazılır, sıradaki yaklaşım soru sormadan denenir", () => {
    expect(failPhase.length).toBeGreaterThan(1000);
    expect(failPhase).toContain("const selfRepair = selfRepairAllowed(otoCevap, runtime.state?.origin);");
    expect(failPhase).toContain("await closeAutoRepair(n, false, ctrl?.lastFailReason ?? message);");
    expect(failPhase).toContain("if (selfRepair && !opts?.forceFresh && (await tryNextRepairApproach(n, sig))) return;");
    expect(failPhase.indexOf("await closeAutoRepair(n, false")).toBeLessThan(failPhase.indexOf("await tryNextRepairApproach(n, sig)"));
  });
  it("sıra bitince: güvenlik dışında bugünkü tükenme sorusu, güvenlikte gerekçelerle yeniden analiz", () => {
    expect(failPhase).toContain("if (tried.length || priorSolutions.length) errCtx.priorAttempts = tried.length ? tried : priorSolutions;");
    expect(failPhase).toContain("let autoResolve = selfRepair && (security || (priorCount < AUTO_SOLVE_MAX && !looped && tried.length === 0));");
    expect(failPhase).toContain(
      "!security && ((selfRepair && (priorCount >= AUTO_SOLVE_MAX || tried.length > 0)) || (!selfRepair && priorCount >= MANUAL_LOOP_MAX));",
    );
  });
  it("güvenlik düşüşü: döngü kırıcı ve mahkemenin kabul ederek geçirmesi yok", () => {
    expect(failPhase).toContain("const security = isSecurityFailure(n, runtime.state?.project_root);");
    expect(failPhase).toContain("if (security) errCtx.securityGate = true;");
    expect(failPhase).toContain("if (streak >= PHASE_LOOP_MAX && !security) {");
    expect(failPhase).toMatch(/!providerEscalate &&\s*!security\s*\)/);
  });
  it("faz gerçekten tamamlanınca bekleyen onarım 'tuttu' olarak kaydedilir", () => {
    const rpc = idx.slice(idx.indexOf("async function recordPhaseComplete("));
    expect(rpc.slice(0, 3000)).toContain("await closeAutoRepair(n, true);");
  });
});

describe("güvenlik bulgu kuyruğu kabul etmez (prompt 271 eki)", () => {
  const afq = idx.slice(idx.indexOf("async function advanceFindingQueue("), idx.indexOf("type AnyPhaseController ="));
  it("kendi projesinde kuyruk soru sormaz; çözülemeyen bulgu için otomatik kabul dalı yok", () => {
    expect(idx).toContain("autoAnswerSuggested: selfRepairAllowed(autoAnswerSuggested(), runtime.state?.origin),");
    expect(afq).not.toContain("OPT_ACCEPT_CONTINUE");
    expect(afq).toContain("const rec = openAutoRepair(queue.phase, pending, queue.findings[queue.index]?.summary_tr);");
  });
  it("güvenlik kategorisi yeni kalıcı kabul olarak yazılmaz", () => {
    expect(idx).toContain(
      "const findings = getLastTechDebtFindings(runtime.state.project_root).filter((f) => !SECURITY_TECH_DEBT_CATEGORIES.has(f.category));",
    );
  });
});

describe("Faz 0: MyCL'in seçtiği onarım kendi projesinde sorulmaz, sohbete yazılmaz (prompt 271)", () => {
  it("seçimi MyCL yaptıysa ve proje yabancı değilse Oto-cevap açık sayılır", () => {
    expect(p0).toContain("const myclRepair = this.priorAnalysis?.selected_by_mycl === true;");
    expect(p0).toContain('const otoCevap = autoAnswerSuggested() || (myclRepair && this.state.origin !== "foreign");');
  });
  it("teşhis ve otomatik seçim metni sohbete değil kayda gider; soru açılırsa teşhis görünür", () => {
    expect(p0).toContain('if (!myclRepair) emitChatMessage("system", `🔍 **Tespit**\\n\\n${rootCauseTR}`);');
    expect(p0).toContain('emitChatMessage("system", (myclRepair ? `🔍 **Tespit**\\n\\n${rootCauseTR}\\n\\n` : "") + reasonMsg');
    expect(p0).toContain("await this.reportAutoChoice(myclRepair, autoChoiceText,");
    expect(p0).toContain('if (!myclRepair) return void emitChatMessage("system", chatText);');
    expect(p0).toContain('event: "debug-d2-auto-selected"');
  });
});
