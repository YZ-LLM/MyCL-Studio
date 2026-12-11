// Prompt 226 (deneme 234, e-cüzdan; Ümit 2026-12-11: "bu çok büyük bir sorun. bunu anladı mı mycl ?"): bulucu şartnamenin
// dışlamadığı bir korumayı (dinleme adresi) "kapsam dışı" etiketleyip para kaybı riskini `low` nota çevirdi; çürütücü etiketi
// denetlemedi. A: bulucu listeyi genişletemez, çürütücü etiketi şartnameye karşı denetler, `applyValidatorVerdict` içinde not → fix
// (bugünkü fix → not dönüşümünün aynası). B: çıktı şablonu geçerli JSON; okunabilir hükmü olmayan bulgu düşer ama ayrı sayılır.
// CLI ve ileti katmanı sahtelenir; gerçek ajan koşmaz.

import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { runCliMock, emitChatMock, appendAuditMock } = vi.hoisted(() => ({
  runCliMock: vi.fn(),
  emitChatMock: vi.fn(),
  appendAuditMock: vi.fn(async () => {}),
}));
vi.mock("../src/cli-run.js", async (orig) => ({
  ...(await orig<typeof import("../src/cli-run.js")>()),
  runClaudeCli: runCliMock,
}));
vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: emitChatMock,
  emitAgentEvent: vi.fn(),
}));
vi.mock("../src/audit.js", async (orig) => ({
  ...(await orig<typeof import("../src/audit.js")>()),
  appendAudit: appendAuditMock,
}));

import {
  applyValidatorVerdict,
  DEBATE_AXES,
  finderSystemPrompt,
  HARDENING_SCOPE_RULE,
  IN_SCOPE_FIX_PREFIX,
  isScopeBlockedRisk,
  OUT_OF_SCOPE_PREFIX,
  parseScopeAsk,
  reviewCheckCounts,
  RISK_SCOPE_LABEL_EVENT,
  RISK_VERDICT_UNREADABLE_EVENT,
  runDebateReview,
  SCOPE_ASK_RULE,
  SCOPE_LABEL_CHECK_RULE,
  SCOPE_LABEL_RULE,
  scopeLabelCheck,
  validatorSystemPrompt,
  verdictUnreadable,
  WAVE1_AXES,
  type DebateFinding,
  type ScopeLabelRecord,
  type UnreadableVerdict,
} from "../src/phase-9-debate-review.js";
import { Phase9Controller } from "../src/phase-9.js";
import { templatePath } from "../src/phase-registry.js";
import type { MyclConfig } from "../src/config.js";
import type { PhaseSpec, State } from "../src/types.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const src = (rel: string) => oneLine(codeText(readFileSync(new URL(rel, import.meta.url), "utf-8")));

/** Deneme 234'teki bulucu notu (kısaltılmış): dışlanmayan dinleme adresi "kapsam dışı" etiketli, önem `low`. */
const NOTE: DebateFinding = {
  risk: "Unauthenticated wallet API bound to all network interfaces",
  decision: "rule",
  fix_phase: "none",
  severity: "low",
  axis: "security",
  detail:
    `${OUT_OF_SCOPE_PREFIX} spec deliberately excludes authentication and targets local dev. src/server/server.js:23 calls ` +
    "app.listen(resolvePort(env)) with no host argument, so anyone on the same LAN can move funds. Fixing would add " +
    "auth/host-binding the spec excludes.",
};
const PROTECTION = "Bind the server to 127.0.0.1 in src/server/server.js:23 (pass the host to app.listen).";
const SPEC_WHY = "The OUT OF SCOPE list names login, payments, editing, performance and deployment; the listen address is none of them.";
const WRONG = { is_real: true, scope_label_wrong: true, in_scope_fix: PROTECTION, in_scope_fix_phase: "code", in_scope_why: SPEC_WHY };
const FIX: DebateFinding = {
  risk: "Transfer accepts a negative amount",
  decision: "fix",
  fix_phase: "code",
  severity: "high",
  axis: "correctness",
  detail: "src/server/wallet.js:40",
};
const AXIS = WAVE1_AXES[0].key;

beforeEach(() => {
  runCliMock.mockReset();
  emitChatMock.mockReset();
  appendAuditMock.mockClear();
});

describe("A: kapsam dışı etiketi yanlışsa not düzeltmeye döner (applyValidatorVerdict aynası)", () => {
  it("etiket yanlış ve koruma belli → fix, faz hükümden; ayrıntı yalnız koruma (dışlanan şey yok)", () => {
    const out = applyValidatorVerdict(NOTE, WRONG);
    expect(out).toEqual({ ...NOTE, decision: "fix", fix_phase: "code", detail: `${IN_SCOPE_FIX_PREFIX}${PROTECTION}` });
    expect(out?.detail).not.toContain(OUT_OF_SCOPE_PREFIX);
    expect(out?.detail).not.toContain("auth");
    expect(isScopeBlockedRisk(out!)).toBe(false);
    expect(scopeLabelCheck(NOTE, WRONG)).toEqual({ kind: "converted", protection: PROTECTION, fixPhase: "code", specWhy: SPEC_WHY });
    // metin "true" ve büyük harfli, boşluklu faz da okunur
    expect(applyValidatorVerdict(NOTE, { ...WRONG, scope_label_wrong: "true", in_scope_fix_phase: " DB " })).toMatchObject({
      decision: "fix",
      fix_phase: "db",
    });
  });
  it("koruma adı boşsa, faz geçersizse ya da şartname gerekçesi yoksa dönüşüm yok: not kalır, neden döner", () => {
    expect(applyValidatorVerdict(NOTE, { ...WRONG, in_scope_fix: " " })).toBe(NOTE);
    expect(scopeLabelCheck(NOTE, { ...WRONG, in_scope_fix: " " })).toEqual({
      kind: "kept",
      why: "scope_label_wrong=true ama in_scope_fix (koruma) boş ya da yer tutucu",
    });
    expect(scopeLabelCheck(NOTE, { ...WRONG, in_scope_fix: "<only the protection the spec does not exclude, with file:line>" })?.kind).toBe(
      "kept",
    );
    expect(applyValidatorVerdict(NOTE, { ...WRONG, in_scope_fix_phase: "none" })).toBe(NOTE);
    expect(scopeLabelCheck(NOTE, { ...WRONG, in_scope_fix_phase: "none" })).toEqual({
      kind: "kept",
      why: 'scope_label_wrong=true ama in_scope_fix_phase geçersiz: "none"',
    });
    expect(scopeLabelCheck(NOTE, { ...WRONG, in_scope_fix_phase: "<ui|db|code>" })?.kind).toBe("kept");
    expect(applyValidatorVerdict(NOTE, { ...WRONG, in_scope_why: "" })).toBe(NOTE);
    expect(scopeLabelCheck(NOTE, { ...WRONG, in_scope_why: "" })).toEqual({
      kind: "kept",
      why: "scope_label_wrong=true ama in_scope_why (şartnamede neden dışlanmamış) boş ya da yer tutucu",
    });
  });
  it("etiket doğru, yanlış dendi, yer tutucu kaldı ya da alan yok → not aynen (aynı nesne), sonuç yok", () => {
    for (const v of [false, "false", "<true|false>", undefined]) {
      const verdict = { ...WRONG, scope_label_wrong: v };
      expect(scopeLabelCheck(NOTE, verdict)).toBeNull();
      expect(applyValidatorVerdict(NOTE, verdict)).toBe(NOTE);
    }
  });
  it("kapsam dışı not olmayan bulguya dokunulmaz; fix → not dönüşümü aynen ve geri çevrilmez", () => {
    expect(scopeLabelCheck(FIX, WRONG)).toBeNull();
    expect(applyValidatorVerdict(FIX, WRONG)).toBe(FIX);
    const blocked = applyValidatorVerdict(FIX, { ...WRONG, conflicts_with_spec: true, conflict: "the spec defers validation" });
    expect(blocked).toMatchObject({ decision: "rule", fix_phase: "none" });
    expect(isScopeBlockedRisk(blocked!)).toBe(true);
  });
  it("gerçek değilse düşer; etiket ne derse desin", () => {
    expect(applyValidatorVerdict(NOTE, { ...WRONG, is_real: false })).toBeNull();
  });
});

/** Bulucu: yalnız ilk Dalga 1 merceği `findings` döndürür. Çürütücü: riskin başına göre hüküm (varsayılan gerçek). */
function wire(findings: unknown[], verdicts: Record<string, Record<string, unknown>>) {
  runCliMock.mockImplementation(async (p: { systemPrompt: string }) => {
    const sp = p.systemPrompt;
    if (sp.includes("adversarial VERIFIER")) {
      const risk = /\nRisk: (.*)\n/.exec(sp)?.[1] ?? "";
      const v = Object.entries(verdicts).find(([k]) => risk.startsWith(k))?.[1] ?? { is_real: true };
      return { ok: true, text: JSON.stringify({ kind: "verdict", ...v }) };
    }
    const first = sp.includes(`## YOUR SINGLE LENS: ${WAVE1_AXES[0].label}\n`);
    return { ok: true, text: JSON.stringify({ kind: "findings", findings: first ? findings : [] }) };
  });
}
const ctx = { specRisks: "-", phase9Audit: "-", techDebtFindings: "-", changedFiles: "-" };

describe("A: bağlantı — inceleme dönüşümü uygular ve kaydını döndürür", () => {
  it("dönüşen bulgu fix olur, sorma kararı ona uygulanmaz; etiketi doğru not ve eksik alanlı not aynen; sayım", async () => {
    wire(
      [
        { risk: NOTE.risk, decision: "rule", fix_phase: "none", severity: "low", detail: NOTE.detail },
        { risk: "No login on the wallet API", decision: "rule", fix_phase: "none", severity: "medium", detail: `${OUT_OF_SCOPE_PREFIX} the spec excludes login` },
        { risk: "Rate limit missing on transfers", decision: "rule", fix_phase: "none", severity: "low", detail: `${OUT_OF_SCOPE_PREFIX} rate limiting is not asked` },
      ],
      {
        Unauthenticated: { ...WRONG, ask_user: true, ask_user_reason: "Money can be moved.", ask_user_why: "(1) money.", fix_phase_if_added: "code" },
        "No login": {
          is_real: true,
          scope_label_wrong: "false",
          in_scope_fix: "",
          in_scope_fix_phase: "",
          in_scope_why: "",
          ask_user: "false",
          ask_user_reason: "Anyone at this computer can use every wallet.",
          ask_user_why: "(2) the user asked for no login in their own words.",
        },
        "Rate limit": { is_real: true, scope_label_wrong: true, in_scope_fix: "", in_scope_fix_phase: "code", in_scope_why: "x" },
      },
    );
    const r = await runDebateReview("/p", "m", undefined, ctx);
    const converted = r.findings.find((f) => f.risk === NOTE.risk);
    expect(converted).toMatchObject({ decision: "fix", fix_phase: "code", detail: `${IN_SCOPE_FIX_PREFIX}${PROTECTION}` });
    expect(converted).not.toHaveProperty("scope_ask");
    const login = r.findings.find((f) => f.risk.startsWith("No login"));
    expect(login).toMatchObject({ decision: "rule", fix_phase: "none" });
    expect(login?.scope_ask).toEqual({
      kind: "show",
      reason: "Anyone at this computer can use every wallet.",
      decisionWhy: "(2) the user asked for no login in their own words.",
    });
    expect(r.findings.find((f) => f.risk.startsWith("Rate limit"))).toMatchObject({ decision: "rule", fix_phase: "none" });
    expect(r.scopeBlockedCount).toBe(2);
    expect(r.scopeLabel).toEqual([
      { outcome: "converted", risk: NOTE.risk, axis: AXIS, protection: PROTECTION, fix_phase: "code", spec_why: SPEC_WHY },
      {
        outcome: "kept",
        risk: "Rate limit missing on transfers",
        axis: AXIS,
        why: "scope_label_wrong=true ama in_scope_fix (koruma) boş ya da yer tutucu",
      },
    ]);
    expect(r.unreadableVerdicts).toEqual([]);
  });
});

describe("A: istem metinleri — bulucu, çürütücü ve API şablonu", () => {
  it("bulucu: liste genişletilemez, dışlanmayan koruma ayrı fix bulgusu, önem kaybedilecek şeye bakar; sertleştirme kuralı aynen", () => {
    const fp = finderSystemPrompt(DEBATE_AXES[0]);
    expect(fp).toContain(`- ${SCOPE_LABEL_RULE}\n`);
    expect(fp).toContain(`- ${HARDENING_SCOPE_RULE}\n\n`);
    expect(SCOPE_LABEL_RULE).toContain(
      "OUT OF SCOPE is only what the spec OUT OF SCOPE section or the user's own explicit words NAME, plus the rate limiting and " +
        "list caps of the hardening rule — you can not extend that list.",
    );
    expect(SCOPE_LABEL_RULE).toContain("report that part as a SEPARATE 'fix' finding that describes only that protection");
    expect(SCOPE_LABEL_RULE).toContain(
      "a risk to money, data, security, someone's safety or harm that cannot be undone is never 'low' severity and never 'skip'.",
    );
    expect(src("../src/phase-9-debate-review.ts")).toContain("`- ${SCOPE_LABEL_RULE}\\n` +");
  });
  it("çürütücü: etiket denetimi sorma kararından önce; sertleştirme ve dışlanan şey bu yoldan düzeltmeye dönmez", () => {
    const vp = validatorSystemPrompt(NOTE, "");
    expect(vp).toContain(`- ${SCOPE_LABEL_CHECK_RULE}\n- ${SCOPE_ASK_RULE}\n\n`);
    expect(vp).toContain(`- ${HARDENING_SCOPE_RULE} If the proposed fix adds one of these and the spec does not ask for it`);
    expect(SCOPE_LABEL_CHECK_RULE).toContain("the finder can not extend that list");
    expect(SCOPE_LABEL_CHECK_RULE).toContain("describe ONLY that protection in in_scope_fix");
    expect(SCOPE_LABEL_CHECK_RULE).toContain("never the excluded thing itself");
    expect(SCOPE_LABEL_CHECK_RULE).toContain(
      "Not for rate limiting, list caps (the hardening rule above) or general hardening that does not remove this concrete risk.",
    );
    expect(SCOPE_LABEL_CHECK_RULE).toContain("If the label is right, or the only fix is the excluded thing itself, set scope_label_wrong=false");
    expect(src("../src/phase-9-debate-review.ts")).toContain("`- ${SCOPE_LABEL_CHECK_RULE}\\n` +");
  });
  it("API şablonu bulucu kuralını birebir taşır", () => {
    const t = oneLine(readFileSync(templatePath("phase-09-risk.md"), "utf-8"));
    expect(t).toContain(oneLine(SCOPE_LABEL_RULE));
  });
});

describe("B: çıktı şablonu geçerli JSON; 'true'/'false' metni kabul", () => {
  it("şablondaki JSON satırı ayrıştırılır; yer tutucu aynen kaldıysa etiket denetimi yok, sorma kararı bozuk", () => {
    const vp = validatorSystemPrompt(NOTE, "");
    const line = vp.split("\n").find((l) => l.startsWith('{"kind":"verdict"'));
    const parsed = JSON.parse(line ?? "") as Record<string, unknown>;
    expect(parsed).toMatchObject({ scope_label_wrong: "<true|false>", in_scope_fix_phase: "<ui|db|code>", ask_user: "<true|false>" });
    expect(verdictUnreadable(parsed)).toBeNull();
    expect(scopeLabelCheck(NOTE, parsed)).toBeNull();
    expect(parseScopeAsk(parsed)).toEqual({ kind: "malformed", why: 'ask_user doğru ya da yanlış değil: "<true|false>"' });
  });
  it("ask_user metin 'true' ve 'false' kabul; yer tutucu ve başka metin bozuk", () => {
    const BOTH = { ask_user_reason: "Anyone on the network can move money.", ask_user_why: "(1) money can be lost." };
    expect(parseScopeAsk({ ask_user: "true", ...BOTH, fix_phase_if_added: "code" })).toEqual({
      kind: "ask",
      reason: BOTH.ask_user_reason,
      decisionWhy: BOTH.ask_user_why,
      fixPhase: "code",
    });
    expect(parseScopeAsk({ ask_user: " FALSE ", ...BOTH })).toEqual({ kind: "show", reason: BOTH.ask_user_reason, decisionWhy: BOTH.ask_user_why });
    expect(parseScopeAsk({ ask_user: "<true|false>", ...BOTH })).toEqual({
      kind: "malformed",
      why: 'ask_user doğru ya da yanlış değil: "<true|false>"',
    });
    expect(parseScopeAsk({ ask_user: "yes", ...BOTH }).kind).toBe("malformed");
  });
});

describe("B: okunabilir hükmü olmayan bulgu düşer ama ayrı sayılır", () => {
  it("SAF: hüküm bloğu yok, is_real yok ya da doğru/yanlış değil → neden; okunabiliyorsa null", () => {
    expect(verdictUnreadable(null)).toBe("hüküm bloğu yok ya da JSON okunamadı");
    expect(verdictUnreadable({ kind: "verdict" })).toBe("is_real alanı yok");
    expect(verdictUnreadable({ kind: "verdict", is_real: "<true|false>" })).toBe('is_real doğru ya da yanlış değil: "<true|false>"');
    expect(verdictUnreadable({ kind: "verdict", is_real: false })).toBeNull();
    expect(verdictUnreadable({ kind: "verdict", is_real: true })).toBeNull();
  });
  it("gerçekten çürütülen bugünkü gibi düşer ve sayılmaz; okunamayan ve koşamayan ayrı sayılır, bulgu düşer", async () => {
    const risks = ["Real defect", "Refuted claim", "Prose verdict", "Old template verdict", "Quoted verdict", "Crashed validator"];
    runCliMock.mockImplementation(async (p: { systemPrompt: string }) => {
      const sp = p.systemPrompt;
      if (sp.includes("adversarial VERIFIER")) {
        const risk = /\nRisk: (.*)\n/.exec(sp)?.[1] ?? "";
        if (risk.startsWith("Real")) return { ok: true, text: JSON.stringify({ kind: "verdict", is_real: true }) };
        if (risk.startsWith("Refuted")) return { ok: true, text: JSON.stringify({ kind: "verdict", is_real: false, reason: "guarded at x.js:3" }) };
        if (risk.startsWith("Prose")) return { ok: true, text: "The risk is real: the guard is missing." };
        // prompt 225'in tırnaksız yer tutucusu aynen kopyalanmış: geçerli JSON değil
        if (risk.startsWith("Old template")) return { ok: true, text: '{"kind":"verdict","is_real":true,"ask_user":<true|false>}' };
        if (risk.startsWith("Quoted")) return { ok: true, text: JSON.stringify({ kind: "verdict", is_real: "true" }) };
        return { ok: false, error: "boom", text: "" };
      }
      const first = sp.includes(`## YOUR SINGLE LENS: ${WAVE1_AXES[0].label}\n`);
      const findings = first ? risks.map((risk) => ({ risk, decision: "fix", fix_phase: "code", severity: "high", detail: "src/a.js:1" })) : [];
      return { ok: true, text: JSON.stringify({ kind: "findings", findings }) };
    });
    const r = await runDebateReview("/p", "m", undefined, ctx);
    expect(r.findings.map((f) => f.risk)).toEqual(["Real defect"]);
    expect(r.rawCount).toBe(6);
    expect(r.unreadableVerdicts).toEqual([
      { axis: AXIS, risk: "Prose verdict", why: "hüküm bloğu yok ya da JSON okunamadı" },
      { axis: AXIS, risk: "Old template verdict", why: "hüküm bloğu yok ya da JSON okunamadı" },
      { axis: AXIS, risk: "Quoted verdict", why: 'is_real doğru ya da yanlış değil: "true"' },
      { axis: AXIS, risk: "Crashed validator", why: "çürütücü koşamadı" },
    ]);
    expect(r.scopeLabel).toEqual([]);
  });
});

type Checks = { recordReviewChecks: (r: unknown) => Promise<void> };
function recorder(): (r: unknown) => Promise<void> {
  const ctrl = new Phase9Controller({
    state: { project_root: "/p", iteration_started_at: 1 } as unknown as State,
    config: {} as MyclConfig,
    spec: {} as PhaseSpec,
  });
  return (r) => (ctrl as unknown as Checks).recordReviewChecks.call(ctrl, r);
}
const events = (name: string) =>
  appendAuditMock.mock.calls
    .map((c) => (c as unknown as [string, { event: string; detail: string }])[1])
    .filter((e) => e.event === name)
    .map((e) => JSON.parse(e.detail) as unknown);

describe("kayıt: Faz 9 denetim olayları, uyarı satırı ve phase-9-complete sayıları", () => {
  const CONVERTED: ScopeLabelRecord = { outcome: "converted", risk: NOTE.risk, axis: "security", protection: PROTECTION, fix_phase: "code", spec_why: SPEC_WHY };
  const KEPT: ScopeLabelRecord = { outcome: "kept", risk: "Rate limit missing", axis: "security", why: "scope_label_wrong=true ama in_scope_fix (koruma) boş ya da yer tutucu" };
  const UNREADABLE: UnreadableVerdict[] = [
    { axis: "correctness", risk: "Prose verdict", why: "hüküm bloğu yok ya da JSON okunamadı" },
    { axis: "security", risk: "Crashed validator", why: "çürütücü koşamadı" },
  ];
  it("her etiket sonucu ve her okunamayan hüküm bir olay; okunamayanlar için tek uyarı satırı, liste 'Detay göster' alanında", async () => {
    await recorder()({ scopeLabel: [CONVERTED, KEPT], unreadableVerdicts: UNREADABLE });
    expect(events(RISK_SCOPE_LABEL_EVENT)).toEqual([CONVERTED, KEPT]);
    expect(events(RISK_VERDICT_UNREADABLE_EVENT)).toEqual(UNREADABLE.map((u) => ({ risk: u.risk, axis: u.axis, why: u.why })));
    const warns = emitChatMock.mock.calls.filter((c) => String(c[1]).includes("doğrulama hükmü okunamadı"));
    expect(warns).toHaveLength(1);
    expect(warns[0][1]).toBe("⚠️ 2 bulgunun doğrulama hükmü okunamadı, bulgular düşürüldü.");
    expect((warns[0][2] as { detail?: string }).detail).toBe(
      "Prose verdict (mercek: correctness; hüküm bloğu yok ya da JSON okunamadı)\nCrashed validator (mercek: security; çürütücü koşamadı)",
    );
  });
  it("hiçbiri yoksa olay ve uyarı yok (alanlar hiç gelmese de)", async () => {
    await recorder()({ scopeLabel: [], unreadableVerdicts: [] });
    await recorder()({});
    expect(appendAuditMock).not.toHaveBeenCalled();
    expect(emitChatMock).not.toHaveBeenCalled();
  });
  it("phase-9-complete ayrıntısı yeni sayıları taşır; Faz 9 kaydı inceleme sonucundan yazar", () => {
    expect(reviewCheckCounts({ scopeLabel: [CONVERTED, KEPT, CONVERTED], unreadableVerdicts: UNREADABLE })).toBe(
      "kapsam etiketi: 2 düzeltmeye döndü, 1 not kaldı; okunamayan hüküm: 2",
    );
    expect(reviewCheckCounts({})).toBe("kapsam etiketi: 0 düzeltmeye döndü, 0 not kaldı; okunamayan hüküm: 0");
    const p9 = src("../src/phase-9.ts");
    expect(p9).toContain("${review.axisOk}/${review.axisCount} eksen; ${reviewCheckCounts(review)}`,");
    expect(p9).toContain("await this.recordReviewChecks(review);");
  });
});
