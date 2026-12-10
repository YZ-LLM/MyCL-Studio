// Prompt 217 (Ümit, 2026-12-10: "bu şekilde çok uzun sürüyor. faz 9 u atla sen koşarken"): MyCL süreci
// MYCL_TRIAL_SKIP_PHASE_9=1 ile başlatıldıysa Faz 9 (risk incelemesi) o süreçte koşmaz — yalnız deneme içindir, inceleme
// yapılmaz. Görünür kayıt ve ileti, akış Faz 10'dan sürer, hüküm KISMİ. Anahtar kapalıyken her şey bugünkü gibi.
// Akışın kendisi (Faz 9 kurulmaz, kayıt, ileti, Faz 10) integration/pipeline-e2e.test.ts'te gerçek motorla ölçülür; burada
// saf kurallar, hüküm, akış sonu özeti, katman raporu ve Faz 9'u başlatan bütün yolların bağlantısı (sözdizim ağacı).

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { classifyCompletionDetail, computeVerdict } from "../src/harness-verdict.js";
import { aggregateLayerCosts } from "../src/layer-cost-report.js";
import { completionDetail } from "../src/phase-complete.js";
import { PHASE_TRANSITIONS } from "../src/phase-registry.js";
import { buildPipelineEndLines } from "../src/pipeline-end-summary.js";
import { TRIAL_SKIP_PHASE_9_ENV, TRIAL_SKIP_PHASE_9_REASON, trialSkipsPhase9 } from "../src/resume-decision.js";
import type { AuditEvent } from "../src/types.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const ev = (phase: number, event: string, detail?: string): AuditEvent =>
  ({ ts: 1, phase, event, caller: "mycl-orchestrator", ...(detail !== undefined ? { detail } : {}) }) as AuditEvent;
const done = ev(17, "phase-17-complete");
// Akışın deneme atlamasında yazdığı iki damga (tek kapı: stampPhaseCompletion, kind "skipped").
const trialSkip = (): AuditEvent[] => [
  ev(9, "phase-9-skipped", TRIAL_SKIP_PHASE_9_REASON),
  ev(9, "phase-9-complete", completionDetail({ kind: "skipped", reason: TRIAL_SKIP_PHASE_9_REASON })),
];
// Faz 9'un gerçekten koştuğu yineleme (bugünkü davranış).
const reviewed = (): AuditEvent[] => [
  ev(9, "phase-9-tech-debt-scan", "scanned=2 findings=0 base=head"),
  ev(9, "risk-decision", "risk=girdi doğrulama decision=accept"),
  ev(9, "phase-9-complete", "debate findings=1"),
];
const endLines = (events: AuditEvent[]): string =>
  buildPipelineEndLines({
    intent: "x",
    v16: { smokeKind: "real", authStatus: "configured" },
    verdict: computeVerdict(events),
    costs: [],
  }).join("\n");

describe("anahtar: yalnız tam \"1\" açar", () => {
  it("(a) MYCL_TRIAL_SKIP_PHASE_9=1 → açık; atlama nedeni değişkenin adını taşır", () => {
    expect(TRIAL_SKIP_PHASE_9_ENV).toBe("MYCL_TRIAL_SKIP_PHASE_9");
    expect(trialSkipsPhase9({ MYCL_TRIAL_SKIP_PHASE_9: "1" })).toBe(true);
    expect(TRIAL_SKIP_PHASE_9_REASON).toBe("trial_switch MYCL_TRIAL_SKIP_PHASE_9=1");
  });
  it("(b) yok, boş, 0, true, yes → kapalı (bugünkü davranış: Faz 9 koşar)", () => {
    expect(trialSkipsPhase9({})).toBe(false);
    for (const v of ["", "0", "true", "yes", " 1"]) expect(trialSkipsPhase9({ MYCL_TRIAL_SKIP_PHASE_9: v }), v).toBe(false);
  });
});

describe("hüküm ve akış sonu özeti: incelemesiz geçiş tam geçişle karışmaz", () => {
  it("(a) deneme atlaması → KISMİ, neden hükmün ayrıntısında; özette uyarı satırı", () => {
    const v = computeVerdict([...trialSkip(), done]);
    expect(v.verdict).toBe("PARTIAL");
    expect(v.exitCode).toBe(2);
    expect(v.riskReviewSkipped).toBe(TRIAL_SKIP_PHASE_9_REASON);
    expect(v.summary).toContain("Faz 9 risk incelemesi deneme anahtarıyla atlandı (trial_switch MYCL_TRIAL_SKIP_PHASE_9=1)");
    expect(v.postReviewGap).toBeUndefined(); // "Faz 9'dan sonraki düzeltmeler" anlamı burada yanlış olurdu
    const text = endLines([...trialSkip(), done]);
    expect(text).toContain(
      "Faz 9 risk incelemesi deneme anahtarıyla atlandı (trial_switch MYCL_TRIAL_SKIP_PHASE_9=1) — inceleme ve düzeltme dağıtımı yapılmadı",
    );
    expect(text).toContain("KISMÎ");
  });
  it("(a) başka bir neden hükmün özetini kazansa da uyarı satırı özette görünür", () => {
    const v = computeVerdict([...trialSkip(), ev(13, "semgrep-skipped", "missing_command"), done]);
    expect(v.verdict).toBe("PARTIAL");
    expect(v.securitySkipped).toEqual(["semgrep-skipped"]);
    expect(v.riskReviewSkipped).toBe(TRIAL_SKIP_PHASE_9_REASON);
    expect(endLines([...trialSkip(), ev(13, "semgrep-skipped", "missing_command"), done])).toContain(
      "Faz 9 risk incelemesi deneme anahtarıyla atlandı",
    );
    // Deneme nedeni son KISMİ dalı: istek sınanmadıysa özet onu söyler (gerçek neden gizlenmez), alan yine dolu.
    const g = computeVerdict([...trialSkip(), done], { verificationGaps: ["İstek sınanmadı."] });
    expect(g.verdict).toBe("PARTIAL");
    expect(g.summary).toContain("isteğin kendisi çalışan uygulamada sınanmadı");
    expect(g.riskReviewSkipped).toBe(TRIAL_SKIP_PHASE_9_REASON);
  });
  it("(b) Faz 9 koştuysa hüküm bugünkü gibi PASS; alan yok", () => {
    const v = computeVerdict([...reviewed(), done]);
    expect(v.verdict).toBe("PASS");
    expect("riskReviewSkipped" in v).toBe(false);
    expect(endLines([...reviewed(), done])).not.toContain("deneme anahtarı");
  });
  it("(b) başka nedenli Faz 9 atlaması (denetleyici yok) alanı açmaz — bugünkü davranış", () => {
    const v = computeVerdict([
      ev(9, "phase-9-skipped", "no_controller"),
      ev(9, "phase-9-complete", completionDetail({ kind: "skipped", reason: "no_controller" })),
      done,
    ]);
    expect(v.verdict).toBe("PASS");
    expect(v.riskReviewSkipped).toBeUndefined();
  });
  it("deneme damgası 'atlandı' sınıfında, 'temiz' değil → düzeltme dönüşü Faz 9'u 'ana geçişte yapıldı' diye atlamaz", () => {
    const d = completionDetail({ kind: "skipped", reason: TRIAL_SKIP_PHASE_9_REASON });
    expect(d).toBe("via=skipped reason=trial_switch MYCL_TRIAL_SKIP_PHASE_9=1");
    expect(classifyCompletionDetail(9, d)).toBe("skipped");
    expect(classifyCompletionDetail(9, "debate findings=1")).toBe("clean");
  });
});

describe("katman maliyeti raporu: atlanan Faz 9 'koştu, temiz geçti' görünmez", () => {
  const row = (events: AuditEvent[]) => aggregateLayerCosts(events, []).find((r) => r.id === "risk-review");
  it("(a) deneme atlaması → koşmadı / uygulanmadı", () => {
    const r = row([...trialSkip(), done]);
    expect(r?.ran).toBe(false);
    expect(r?.caught).toBe("koşmadı / uygulanmadı");
  });
  it("(b) Faz 9 koştuysa bugünkü gibi koştu", () => {
    expect(row([...reviewed(), done])?.ran).toBe(true);
  });
});

const loadTs = async (): Promise<typeof import("typescript")> => {
  const mod = await import("typescript");
  return ((mod as { default?: typeof mod }).default ?? mod) as typeof import("typescript");
};

describe("bağlantı: Faz 9'u başlatan bütün yollar anahtara bakar (sözdizim ağacı)", () => {
  it("(a)(c) üç kurulum yeri anahtarla korunur; akış döngüsü atlayıp Faz 10'a geçer; sürdürme aynı döngüden girer", async () => {
    const ts = await loadTs();
    type TsNode = import("typescript").Node;
    const src = readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8");
    const sf = ts.createSourceFile("index.ts", src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const flat = (n: TsNode): string => n.getText(sf).replace(/\s+/g, " ");
    const news: TsNode[] = [];
    const checks: TsNode[] = [];
    const fns = new Map<string, import("typescript").FunctionDeclaration>();
    const visit = (n: TsNode): void => {
      if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "Phase9Controller") news.push(n);
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "trialSkipsPhase9") checks.push(n);
      if (ts.isFunctionDeclaration(n) && n.name) fns.set(n.name.text, n);
      ts.forEachChild(n, visit);
    };
    visit(sf);
    const enclosingFn = (n: TsNode): string | undefined => {
      for (let p: TsNode | undefined = n.parent; p; p = p.parent) if (ts.isFunctionDeclaration(p) && p.name) return p.name.text;
      return undefined;
    };
    const enclosingIf = (n: TsNode): import("typescript").IfStatement | undefined => {
      for (let p: TsNode | undefined = n.parent; p; p = p.parent) if (ts.isIfStatement(p)) return p;
      return undefined;
    };
    const enclosingCase = (n: TsNode): TsNode | undefined => {
      for (let p: TsNode | undefined = n.parent; p; p = p.parent) if (ts.isCaseClause(p)) return p;
      return undefined;
    };

    // Faz 9 denetleyicisi yalnız bu üç yerde kurulur; dördüncü bir yol eklenirse bu test onu anahtara bağlamayı hatırlatır.
    expect(news.map(enclosingFn).sort()).toEqual(["advanceToNextPhaseInner", "runPhaseOnce", "runPostReviewCheck"]);
    expect(checks.every((c) => flat(c) === "trialSkipsPhase9(process.env)")).toBe(true);
    expect(checks.map(enclosingFn).sort()).toEqual([
      "advanceToNextPhaseInner",
      "estimateSkipSet",
      "runPhaseOnce",
      "runPostReviewCheck",
    ]);

    // Her kurulumdan ÖNCE aynı işlevde anahtara bakan bir koşul var ve o koşul yolu keser (kurulum koşmaz).
    const exitKind: Record<string, import("typescript").SyntaxKind> = {
      advanceToNextPhaseInner: ts.SyntaxKind.ContinueStatement,
      runPostReviewCheck: ts.SyntaxKind.ReturnStatement,
      runPhaseOnce: ts.SyntaxKind.BreakStatement,
    };
    for (const n of news) {
      const fn = enclosingFn(n)!;
      const guard = checks.find((c) => enclosingFn(c) === fn && c.getStart(sf) < n.getStart(sf));
      expect(guard, `${fn}: Faz 9 kurulmadan önce anahtara bakılmalı`).toBeDefined();
      const ifs = enclosingIf(guard!);
      expect(ifs, `${fn}: anahtar bir koşulda`).toBeDefined();
      const then = ifs!.thenStatement;
      expect(ts.isBlock(then)).toBe(true);
      const stmts = (then as import("typescript").Block).statements;
      expect(stmts[stmts.length - 1]?.kind, `${fn}: koşul yolu kesmeli`).toBe(exitKind[fn]);
      if (fn === "runPhaseOnce") expect(enclosingCase(guard!)).toBe(enclosingCase(n)); // aynı `case 9`
    }

    // Akış döngüsü: Faz 9 dalı ve spec okuması anahtardan SONRA; atlama tek kapıdan, cur = next (9) → PHASE_TRANSITIONS → Faz 10.
    // `cur = 9 as PhaseId` yazımı bilerek yok: o yazım düzeltmeden sonra Faz 10'a dönüş noktalarını sayar (late-fix-recheck testi).
    const loopGuard = checks.find((c) => enclosingFn(c) === "advanceToNextPhaseInner")!;
    const loopIf = enclosingIf(loopGuard)!;
    expect(flat(loopIf.expression)).toBe("next === 9 && trialSkipsPhase9(process.env)");
    expect(oneLine(codeText(loopIf.thenStatement.getText(sf)))).toBe("{ await skipPhase9ForTrial(state); cur = next; continue; }");
    const inner = fns.get("advanceToNextPhaseInner")!;
    const innerText = inner.getText(sf);
    const specRead = innerText.indexOf("const spec = getSpec(next);");
    expect(specRead).toBeGreaterThan(0);
    expect(loopIf.getStart(sf) - inner.getStart(sf)).toBeLessThan(specRead);
    expect(PHASE_TRANSITIONS[9]).toBe(10);

    // Atlama işlevi: damga tek kapıdan (phase-9-skipped + phase-9-complete via=skipped), görünür ileti; inceleme tabanı ve
    // düzeltme dağıtımı yok.
    const skipFn = flat(fns.get("skipPhase9ForTrial")!);
    expect(skipFn).toContain(
      'await stampPhaseCompletion(state, 9 as PhaseId, { kind: "skipped", reason: TRIAL_SKIP_PHASE_9_REASON });',
    );
    expect(skipFn).toContain('emitChatMessage( "system",');
    expect(skipFn).toContain("Faz 9 (risk incelemesi) atlandı — ${TRIAL_SKIP_PHASE_9_ENV}=1 deneme anahtarı açık");
    expect(skipFn).toContain("Faz 10'dan devam ediyorum.");
    expect(skipFn).not.toContain("recordRiskReviewBaseFor");
    expect(skipFn).not.toContain("dispatchRiskFixes");

    // (c) Sürdürme: yarıda kalan Faz 9 → resumeInterruptedPhase → advanceToNextPhase(8) → aynı döngü → next = 9 → atlama.
    const resume = fns.get("resumeInterruptedPhase")!;
    const resumeStmts = resume.body!.statements;
    expect(flat(resumeStmts[resumeStmts.length - 1]!)).toBe("await advanceToNextPhase((resolvedPhase - 1) as PhaseId);");
    expect(flat(fns.get("advanceToNextPhase")!)).toContain("advanceToNextPhaseInner(from)");
    expect(PHASE_TRANSITIONS[8]).toBe(9);
  }, 30_000);
});
