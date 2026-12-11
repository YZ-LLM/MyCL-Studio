// Prompt 224 (Ümit, 2026-12-11): "ben bulguyu cevaplamak istiyorum. cevabımı koşuma dahil etmelisin." ve "buna mycl karar
// verebilmeli. karar eşiği sabit birşey değil." Kapsam dışı bir koruma için "kullanıcıya şimdi sor" kararı var olan çürütücü
// hükmündedir; kod yalnız iki sonucu uygular (sor ve bekle / yalnız göster). CLI ve ileti katmanı sahtelenir; gerçek ajan koşmaz.

import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { runCliMock, emitAskqMock, emitChatMock, resolvedMock, clearMock, appendAuditMock, neverAskMock } = vi.hoisted(() => ({
  runCliMock: vi.fn(),
  emitAskqMock: vi.fn(),
  emitChatMock: vi.fn(),
  resolvedMock: vi.fn(),
  clearMock: vi.fn(),
  appendAuditMock: vi.fn(async () => {}),
  neverAskMock: vi.fn(() => false),
}));
vi.mock("../src/cli-run.js", async (orig) => ({
  ...(await orig<typeof import("../src/cli-run.js")>()),
  runClaudeCli: runCliMock,
}));
vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: emitChatMock,
  emitAgentEvent: vi.fn(),
  emitAskq: emitAskqMock,
  emitAskqResolved: resolvedMock,
  clearActiveAskq: clearMock,
}));
vi.mock("../src/audit.js", async (orig) => ({
  ...(await orig<typeof import("../src/audit.js")>()),
  appendAudit: appendAuditMock,
}));
vi.mock("../src/auto-answer.js", async (orig) => ({
  ...(await orig<typeof import("../src/auto-answer.js")>()),
  isNeverAsk: neverAskMock,
}));
vi.mock("../src/translator.js", async (orig) => ({
  ...(await orig<typeof import("../src/translator.js")>()),
  translate: vi.fn(async (_c: unknown, text: string) => ({ text, model: "", attempts: 0, elapsed_ms: 0 })),
}));

import {
  approvedScopeAdditionsSpecNote,
  approvedScopeFix,
  attachScopeAsk,
  OUT_OF_SCOPE_PREFIX,
  parseScopeAsk,
  RISK_SCOPE_QUESTION_EVENT,
  runDebateReview,
  SCOPE_ADD,
  SCOPE_APPROVAL_TR,
  SCOPE_ASK_RULE,
  SCOPE_SKIP,
  scopeAnswerOf,
  scopeAnswersSection,
  scopeAskOutcome,
  scopeQuestionCounts,
  scopeQuestionRecords,
  validatorSystemPrompt,
  WAVE1_AXES,
  type DebateFinding,
  type ScopeQuestionRecord,
} from "../src/phase-9-debate-review.js";
import { Phase9Controller, scopeBlockedSummaryLine, scopeQuestionText, SCOPE_ASKQ_ID_PREFIX } from "../src/phase-9.js";
import { buildPipelineEndLines } from "../src/pipeline-end-summary.js";
import { templatePath } from "../src/phase-registry.js";
import type { MyclConfig } from "../src/config.js";
import type { PhaseSpec, State } from "../src/types.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const src = (rel: string) => oneLine(codeText(readFileSync(new URL(rel, import.meta.url), "utf-8")));

const BLOCKED: DebateFinding = {
  risk: "Wallet transfer has no balance check",
  decision: "rule",
  fix_phase: "none",
  severity: "high",
  axis: "security",
  detail: `${OUT_OF_SCOPE_PREFIX} the spec defers validation — transfer() in app/wallet.py:40 never checks the balance`,
};
const FIX: DebateFinding = { risk: "Swallowed error in save()", decision: "fix", fix_phase: "code", severity: "medium", axis: "error-paths", detail: "x" };

beforeEach(() => {
  runCliMock.mockReset();
  emitAskqMock.mockReset();
  emitChatMock.mockReset();
  resolvedMock.mockReset();
  clearMock.mockReset();
  appendAuditMock.mockClear();
  neverAskMock.mockReset();
  neverAskMock.mockReturnValue(false);
});

describe("çürütücü hükmünün yeni alanı (parseScopeAsk)", () => {
  it("var: sor (gerekçe ve faz), sor (fazsız), yalnız göster", () => {
    expect(parseScopeAsk({ ask_user: true, ask_user_reason: " Money can be lost. ", fix_phase_if_added: "DB" })).toEqual({
      kind: "ask",
      reason: "Money can be lost.",
      fixPhase: "db",
    });
    expect(parseScopeAsk({ ask_user: true, ask_user_reason: "Data loss.", fix_phase_if_added: "none" })).toEqual({ kind: "ask", reason: "Data loss." });
    expect(parseScopeAsk({ ask_user: false, ask_user_reason: "Only hardening." })).toEqual({ kind: "show", reason: "Only hardening." });
    expect(parseScopeAsk({ ask_user: false })).toEqual({ kind: "show", reason: "" });
  });
  it("yok: hüküm yok ya da alan yok", () => {
    expect(parseScopeAsk(null)).toEqual({ kind: "missing" });
    expect(parseScopeAsk({ is_real: true, conflicts_with_spec: true })).toEqual({ kind: "missing" });
  });
  it("bozuk: doğru ya da yanlış değil, ya da sor dendi ama gerekçe yok", () => {
    expect(parseScopeAsk({ ask_user: "true", ask_user_reason: "x" }).kind).toBe("malformed");
    expect(parseScopeAsk({ ask_user: null }).kind).toBe("malformed");
    expect(parseScopeAsk({ ask_user: true, ask_user_reason: "  " })).toEqual({ kind: "malformed", why: "ask_user=true ama ask_user_reason boş" });
  });
  it("alan yalnız kapsam dışı bulguya eklenir; öteki bulgu aynı nesne", () => {
    expect(attachScopeAsk(BLOCKED, { ask_user: true, ask_user_reason: "r" }).scope_ask).toEqual({ kind: "ask", reason: "r" });
    expect(attachScopeAsk(FIX, { ask_user: true, ask_user_reason: "r" })).toBe(FIX);
  });
});

describe("sor mu, yalnız göster mi (scopeAskOutcome)", () => {
  const ask = { ...BLOCKED, scope_ask: { kind: "ask" as const, reason: "r" } };
  it("kip kapalı ve çürütücü sor dedi → sor; kip açık → asla sorulmaz", () => {
    expect(scopeAskOutcome(ask, false)).toBe("ask");
    expect(scopeAskOutcome(ask, true)).toBe("never-ask");
  });
  it("kapsam dışı olmayan bulguya uygulanmaz", () => {
    expect(scopeAskOutcome({ ...FIX, scope_ask: { kind: "ask", reason: "r" } }, false)).toBeNull();
  });
  it("alan yoksa ya da bozuksa sorulmaz; yalnız göster dendiyse sorulmaz", () => {
    expect(scopeAskOutcome(BLOCKED, false)).toBe("missing");
    expect(scopeAskOutcome({ ...BLOCKED, scope_ask: { kind: "malformed", why: "w" } }, false)).toBe("malformed");
    expect(scopeAskOutcome({ ...BLOCKED, scope_ask: { kind: "show", reason: "" } }, false)).toBe("show");
  });
});

describe("yanıt ve «Ekle» dönüşümü", () => {
  it("yanıt: seçenekler, serbest metin talimat olur, yanıt yok", () => {
    expect(scopeAnswerOf(SCOPE_ADD)).toEqual({ kind: "add" });
    expect(scopeAnswerOf("ekle")).toEqual({ kind: "add" });
    expect(scopeAnswerOf(SCOPE_SKIP)).toEqual({ kind: "skip" });
    expect(scopeAnswerOf("Bakiye eksiye düşmesin, hata mesajı göster")).toEqual({
      kind: "add",
      instruction: "Bakiye eksiye düşmesin, hata mesajı göster",
    });
    expect(scopeAnswerOf(null)).toEqual({ kind: "none" });
    expect(scopeAnswerOf("  ")).toEqual({ kind: "none" });
  });
  it("«Ekle»: karar fix, çürütücünün fazı, onay cümlesi başta (dağıtımın 2000 kesmesinden sağ çıkar)", () => {
    const d = { ...BLOCKED, scope_ask: { kind: "ask" as const, reason: "r", fixPhase: "db" as const }, detail: `${BLOCKED.detail} ${"y".repeat(3000)}` };
    const f = approvedScopeFix(d, "Bakiye eksiye düşmesin");
    expect(f).toMatchObject({ decision: "fix", fix_phase: "db", risk: BLOCKED.risk, axis: "security" });
    const cut = (f.detail ?? "").slice(0, 2000); // dispatchRiskFixes ile aynı kesme
    expect(cut.startsWith(`USER APPROVAL (${SCOPE_APPROVAL_TR})`)).toBe(true);
    expect(SCOPE_APPROVAL_TR).toBe("kullanıcı bu korumayı şartnamede kapsam dışı olmasına rağmen eklemeyi onayladı");
    expect(cut).toContain("do not forbid adding THIS protection");
    expect(cut).toContain("User instruction (the user's own words): Bakiye eksiye düşmesin");
    expect(cut).toContain(`Protection to add: ${BLOCKED.risk}`);
  });
  it("çürütücü faz vermediyse kod fazı; talimat yoksa talimat satırı yok", () => {
    const f = approvedScopeFix({ ...BLOCKED, scope_ask: { kind: "ask", reason: "r" } });
    expect(f.fix_phase).toBe("code");
    expect(f.detail).not.toContain("User instruction");
  });
  it("«Ekleme» denen bulgu bugünkü gibi 📌 satırında", () => {
    expect(scopeBlockedSummaryLine([BLOCKED])).toBe(
      `📌 Şartnamede kapsam dışı bıraktığın için eklenmedi: ${BLOCKED.risk}. İstersen ayrı iş olarak iste.`,
    );
  });
  it("soru metni sade: ne eksik, eklenmezse ne olur, şartname kapsam dışı bırakmış; tireyle uydurma bileşik yok", () => {
    const q = scopeQuestionText("Transferde bakiye denetimi yok", "Bakiye eksiye düşebilir.");
    expect(q).toContain("Şartname bu korumayı kapsam dışı bırakmış: Transferde bakiye denetimi yok");
    expect(q).toContain("Eklenmezse: Bakiye eksiye düşebilir.");
    expect(q).toContain("talimatın olarak gider");
    expect(q).not.toMatch(/[a-zçğıöşü]-[a-zçğıöşü]/i);
  });
});

describe("istem metinleri: çürütücü ve API şablonu aynı alanı taşır", () => {
  it("çürütücü kuralı ve yeni JSON alanlarını görür; sabit eşik yazılmaz", () => {
    const p = validatorSystemPrompt(BLOCKED, "");
    expect(p).toContain(SCOPE_ASK_RULE);
    expect(p).toContain('"ask_user":false,"ask_user_reason":"","fix_phase_if_added":""');
    expect(SCOPE_ASK_RULE).toContain("There is no fixed threshold");
    expect(SCOPE_ASK_RULE).not.toMatch(/\balways\b|\bnever\b|\d+\s*%|>\s*\d/i);
  });
  it("API şablonu kuralı birebir taşır; tek ajan aynı soruyu ayrıca sormaz", () => {
    const t = oneLine(readFileSync(templatePath("phase-09-risk.md"), "utf-8"));
    expect(t).toContain(oneLine(SCOPE_ASK_RULE));
    expect(t).toContain("do NOT also ask it with ask_risk_decision");
  });
  it("API yolunun karar şeması aynı üç alanı taşır", () => {
    const p9 = src("../src/phase-9.ts");
    expect(p9).toContain("ask_user: { type: \"boolean\",");
    expect(p9).toContain("ask_user_reason: { type: \"string\",");
    expect(p9).toContain("fix_phase_if_added: { type: \"string\",");
  });
});

/** Bulucu: yalnız ilk Dalga 1 merceği `findings` döndürür. Çürütücü: riske göre hüküm. */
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

describe("bağlantı: çürütücü hükmü bulguya taşınır", () => {
  it("çelişki + sor → kapsam dışı bulgu alanı taşır; öteki bulgu taşımaz; sayım aynı", async () => {
    wire(
      [
        { risk: "Transfer has no balance check", decision: "fix", fix_phase: "code", severity: "high", detail: "app/wallet.py:40" },
        { risk: "Swallowed error in save", decision: "fix", fix_phase: "code", severity: "medium", detail: "app/x.py:3" },
      ],
      {
        "Transfer has": {
          is_real: true,
          conflicts_with_spec: true,
          conflict: "the spec defers validation",
          ask_user: true,
          ask_user_reason: "A user can send money they do not have.",
          fix_phase_if_added: "code",
        },
      },
    );
    const r = await runDebateReview("/p", "m", undefined, ctx);
    const blocked = r.findings.find((f) => f.risk.startsWith("Transfer"));
    expect(blocked).toMatchObject({ decision: "rule", fix_phase: "none" });
    expect(blocked?.scope_ask).toEqual({ kind: "ask", reason: "A user can send money they do not have.", fixPhase: "code" });
    expect(r.findings.find((f) => f.risk.startsWith("Swallowed"))).not.toHaveProperty("scope_ask");
    expect(r.scopeBlockedCount).toBe(1);
  });
  it("bulucunun kendi yazdığı kapsam dışı not da çürütücünün kararını taşır; alan yoksa 'missing'", async () => {
    wire([{ risk: "No login", decision: "rule", fix_phase: "none", severity: "high", detail: `${OUT_OF_SCOPE_PREFIX} the spec excludes login` }], {});
    const r = await runDebateReview("/p", "m", undefined, ctx);
    expect(r.findings[0].scope_ask).toEqual({ kind: "missing" });
  });
});

type Resolver = { resolveScopeQuestions: (d: unknown[]) => Promise<unknown> };
function controller(): { ctrl: Phase9Controller; resolve: (d: unknown[]) => Promise<unknown> } {
  const ctrl = new Phase9Controller({
    state: { project_root: "/p", iteration_started_at: 1 } as unknown as State,
    config: {} as MyclConfig,
    spec: {} as PhaseSpec,
  });
  const r = ctrl as unknown as Resolver;
  return { ctrl, resolve: (d) => r.resolveScopeQuestions.call(ctrl, d) };
}
const ASK = { ...BLOCKED, scope_ask: { kind: "ask" as const, reason: "A user can send money they do not have.", fixPhase: "code" as const } };
const records = () =>
  appendAuditMock.mock.calls
    .map((c) => (c as unknown as [string, { event: string; detail: string }])[1])
    .filter((e) => e.event === RISK_SCOPE_QUESTION_EVENT)
    .map((e) => JSON.parse(e.detail) as ScopeQuestionRecord);

describe("Faz 9 denetleyicisi: sor, bekle, yanıtı aynı akışta işle", () => {
  it("«Ekle»: önerisiz, korumalı soru; yanıt gelene kadar bekler; bulgu düzeltmeye döner; kayıt yazılır", async () => {
    const { ctrl, resolve } = controller();
    const p = resolve([FIX, ASK]);
    await vi.waitFor(() => expect(emitAskqMock).toHaveBeenCalledTimes(1));
    const q = emitAskqMock.mock.calls[0][0] as { id: string; options: string[]; suggested_option?: string; protected?: boolean; allow_other?: boolean; question: string };
    expect(q.id.startsWith(SCOPE_ASKQ_ID_PREFIX)).toBe(true);
    expect(q.options).toEqual([SCOPE_ADD, SCOPE_SKIP]);
    expect(q.suggested_option).toBeUndefined();
    expect(q.protected).toBe(true);
    expect(q.allow_other).toBe(true);
    expect(q.question).toContain("Eklenmezse: A user can send money they do not have.");
    // Ham teknik ayrıntı "Detay göster" alanında.
    expect(emitChatMock.mock.calls.some((c) => String((c[2] as { detail?: string } | undefined)?.detail ?? "").includes("app/wallet.py:40"))).toBe(true);
    let settled = false;
    void p.then(() => (settled = true));
    await new Promise((r) => setTimeout(r, 5));
    expect(settled).toBe(false); // yanıt yokken bekler
    ctrl.submitAskqAnswer(q.id, SCOPE_ADD);
    const out = (await p) as DebateFinding[];
    expect(out[0]).toBe(FIX); // kapsam dışı olmayan bulgu aynı nesne, aynı sıra
    expect(out[1]).toMatchObject({ decision: "fix", fix_phase: "code", risk: BLOCKED.risk });
    expect(out[1].detail).toContain(SCOPE_APPROVAL_TR);
    expect(scopeBlockedSummaryLine(out)).toBe("");
    expect(records()).toEqual([
      { outcome: "ask", risk: BLOCKED.risk, reason: ASK.scope_ask.reason, answer: "add", fix_phase: "code" },
    ]);
  });
  it("«Ekleme»: bulgu aynen (📌 satırı bugünkü gibi), yanıt kayda", async () => {
    const { ctrl, resolve } = controller();
    const p = resolve([ASK]);
    await vi.waitFor(() => expect(emitAskqMock).toHaveBeenCalledTimes(1));
    ctrl.submitAskqAnswer((emitAskqMock.mock.calls[0][0] as { id: string }).id, SCOPE_SKIP);
    const out = (await p) as DebateFinding[];
    expect(out[0]).toBe(ASK);
    expect(scopeBlockedSummaryLine(out)).toContain(BLOCKED.risk);
    expect(records()[0]).toMatchObject({ outcome: "ask", answer: "skip" });
  });
  it("serbest metin: «Ekle» ve kullanıcının talimatı düzeltme metnine", async () => {
    const { ctrl, resolve } = controller();
    const p = resolve([ASK]);
    await vi.waitFor(() => expect(emitAskqMock).toHaveBeenCalledTimes(1));
    ctrl.submitAskqAnswer((emitAskqMock.mock.calls[0][0] as { id: string }).id, "Yetersiz bakiyede 400 dön");
    const out = (await p) as DebateFinding[];
    expect(out[0].decision).toBe("fix");
    expect(out[0].detail).toContain("User instruction (the user's own words): Yetersiz bakiyede 400 dön");
    expect(records()[0]).toMatchObject({ answer: "add", instruction: "Yetersiz bakiyede 400 dön" });
  });
  it("hiçbir şey sorma kipi: soru yok, bekleme yok, görünür not, koruma eklenmez", async () => {
    neverAskMock.mockReturnValue(true);
    const { resolve } = controller();
    const out = (await resolve([ASK])) as DebateFinding[];
    expect(emitAskqMock).not.toHaveBeenCalled();
    expect(out[0]).toBe(ASK);
    expect(emitChatMock.mock.calls.map((c) => String(c[1])).join("\n")).toContain("sana sorulmadı ve eklenmedi");
    expect(records()[0]).toMatchObject({ outcome: "never-ask" });
  });
  it("alan yoksa ya da bozuksa: soru yok, görünür not, kayıt", async () => {
    const { resolve } = controller();
    const bad = { ...BLOCKED, risk: "Other", scope_ask: { kind: "malformed" as const, why: "w" } };
    const out = (await resolve([BLOCKED, bad])) as DebateFinding[];
    expect(emitAskqMock).not.toHaveBeenCalled();
    expect(out).toEqual([BLOCKED, bad]);
    expect(emitChatMock.mock.calls.map((c) => String(c[1])).join("\n")).toContain("sorulmadı, korumalar eklenmedi");
    expect(records().map((r) => r.outcome)).toEqual(["missing", "malformed"]);
  });
  it("çürütücü yalnız göster dediyse: bugünkü gibi (soru yok, ek sohbet satırı yok), yalnız kayıt", async () => {
    const { resolve } = controller();
    const show = { ...BLOCKED, scope_ask: { kind: "show" as const, reason: "Only hardening." } };
    const out = (await resolve([show])) as DebateFinding[];
    expect(out[0]).toBe(show);
    expect(emitAskqMock).not.toHaveBeenCalled();
    expect(emitChatMock).not.toHaveBeenCalled();
    expect(records()[0]).toMatchObject({ outcome: "show", reason: "Only hardening." });
  });
  it("kapsam dışı bulgu yoksa hiçbir şey yapılmaz (aynı dizi)", async () => {
    const { resolve } = controller();
    const list = [FIX];
    expect(await resolve(list)).toBe(list);
    expect(appendAuditMock).not.toHaveBeenCalled();
  });
  it("soru beklenirken durdurulursa soru kapanır, koruma eklenmez, 'aborted'", async () => {
    const { ctrl, resolve } = controller();
    const p = resolve([ASK, { ...ASK, risk: "Second" }]);
    await vi.waitFor(() => expect(emitAskqMock).toHaveBeenCalledTimes(1));
    ctrl.abort();
    expect(await p).toBe("aborted");
    expect(resolvedMock).toHaveBeenCalledTimes(1);
    expect(emitAskqMock).toHaveBeenCalledTimes(1); // ikinci soru sorulmaz
    expect(records()[0]).toMatchObject({ outcome: "ask", answer: "none" });
  });
});

describe("bağlantı: dağıtım dönüşmüş bulguyu alır", () => {
  it("iki yolda da karar listesi soru sonrasından gelir; dağıtım bu listeyi okur", () => {
    const p9 = src("../src/phase-9.ts");
    const cli = p9.indexOf("const resolved = await this.resolveScopeQuestions(decisions);");
    expect(cli).toBeGreaterThan(0);
    const final = p9.indexOf("const finalDecisions = resolved;", cli);
    expect(final).toBeGreaterThan(cli);
    expect(p9.indexOf("this.riskDecisions = finalDecisions;", final)).toBeGreaterThan(final);
    const api = p9.indexOf("const resolvedApi = await this.resolveScopeQuestions(");
    expect(api).toBeGreaterThan(cli);
    const apiFinal = p9.indexOf("const decisions = resolvedApi;", api);
    expect(apiFinal).toBeGreaterThan(api);
    expect(p9.indexOf("this.riskDecisions = decisions;", apiFinal)).toBeGreaterThan(apiFinal);
    const index = src("../src/index.ts");
    expect(index).toContain("state = await dispatchRiskFixes(state, cfg, p9.riskDecisions);");
  });
  it("soru yanıtı koşan Faz 9 denetleyicisine düşer (önek index.ts dallarından hiçbirine takılmaz)", () => {
    expect(src("../src/index.ts")).not.toContain(SCOPE_ASKQ_ID_PREFIX);
  });
});

describe("kayıttan okunanlar: sonraki inceleme, şartname tazeleme, akış sonu özeti", () => {
  const ev = (ts: number, r: ScopeQuestionRecord) => ({ event: RISK_SCOPE_QUESTION_EVENT, ts, detail: JSON.stringify(r) });
  const EVENTS = [
    ev(5, { outcome: "ask", risk: "Old request", answer: "add" }),
    ev(20, { outcome: "ask", risk: "Balance check", answer: "add", instruction: "400 dön" }),
    ev(21, { outcome: "ask", risk: "Rate limit", answer: "skip" }),
    ev(22, { outcome: "show", risk: "Hardening" }),
    ev(23, { outcome: "never-ask", risk: "Audit log" }),
    ev(24, { outcome: "missing", risk: "X" }),
    ev(25, { outcome: "ask", risk: "Stopped", answer: "none" }),
    { event: RISK_SCOPE_QUESTION_EVENT, ts: 26, detail: "{bozuk" },
    { event: "risk-decision", ts: 27, detail: "fix=…" },
  ];
  it("yalnız bu istek; bozuk satır atlanır", () => {
    expect(scopeQuestionRecords(EVENTS, 10).map((r) => r.risk)).toEqual(["Balance check", "Rate limit", "Hardening", "Audit log", "X", "Stopped"]);
  });
  it("bölüm: «Ekle» istenmiş (spec_asks=true), «Ekleme» yeniden sorulmaz; yanıt yoksa boş", () => {
    const s = scopeAnswersSection(scopeQuestionRecords(EVENTS, 10));
    expect(s).toContain("- Balance check (user instruction: 400 dön)");
    expect(s).toContain("(spec_asks=true)");
    expect(s).toContain("do not ask again (ask_user=false):\n- Rate limit");
    expect(s).not.toContain("Hardening");
    expect(scopeAnswersSection([{ outcome: "show", risk: "h" }])).toBe("");
  });
  it("şartname tazeleme notu yalnız «Ekle» denenleri anar", () => {
    const n = approvedScopeAdditionsSpecNote(scopeQuestionRecords(EVENTS, 10));
    expect(n).toContain("## User-approved additions (Phase 9)");
    expect(n).toContain("- Balance check (user instruction: 400 dön)");
    expect(n).not.toContain("Rate limit");
    expect(approvedScopeAdditionsSpecNote([])).toBe("");
    expect(src("../src/devs-spec-refresh.ts")).toContain("iterSpec: iterSpec + approvedNote,");
  });
  it("sayılar ve akış sonu özet satırı; kayıt yoksa satır yok (özet bugünkü gibi)", () => {
    const c = scopeQuestionCounts(scopeQuestionRecords(EVENTS, 10));
    expect(c).toEqual({ total: 6, asked: 3, added: 1, declined: 1, unanswered: 1, shown: 1, neverAsk: 1, invalid: 1 });
    const base = { intent: "i", v16: { smokeKind: "real", authStatus: "n/a" } as never, verdict: null, costs: [] };
    const withLine = buildPipelineEndLines({ ...base, scopeQuestions: c }).join("\n");
    expect(withLine).toContain(
      "• 📌 Şartnamenin kapsam dışı bıraktığı korumalar: 6 bulgu — 3 sana soruldu (1 eklendi, 1 eklenmedi, 1 yanıtsız kaldı), 1 yalnız gösterildi, " +
        "1 hiçbir şey sorma kipi açık olduğu için sorulmadı, 1 bulguda sorma kararı eksik ya da bozuktu (sorulmadı).",
    );
    expect(buildPipelineEndLines(base)).toEqual(buildPipelineEndLines({ ...base, scopeQuestions: scopeQuestionCounts([]) }));
  });
});
