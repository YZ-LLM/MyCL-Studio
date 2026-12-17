// Prompt 210: Faz 3'ün "bu istek şu var olan davranışı bilerek değiştiriyor" kaydı kapı mahkemesine, kapı düzelticisine ve hata
// analizine gider. Bölüm boşken üç istem bugünkü gibi kalır. Düzelticinin deneme istemleri old-test-guard.test.ts içinde.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { codeText, oneLine } from "./helpers/source-text.js";
import {
  REQUESTED_CHANGES_MAX_CHARS,
  REQUESTED_CHANGES_TRUNCATED,
  requestedChangesContextForAgent,
} from "../src/phase-3.js";
import { GATE_FINDING_DEFAULT_INTENT, gateFindingIntent } from "../src/inspector.js";
import { buildErrorAnalysisPrompt, type ErrorContext } from "../src/error-analysis.js";
import { requestedChangesFixLines } from "../src/gate-autofix.js";
import type { Phase3Impact, Phase3ImpactItem, State } from "../src/types.js";

const item = (over: Partial<Phase3ImpactItem>): Phase3ImpactItem => ({
  id: "E1",
  effect: "changes",
  requested: true,
  why: "the user asked for a new price format",
  statement: "price is shown as 10 TL",
  sig: "s",
  ...over,
});
const impact = (affected: Phase3ImpactItem[], over: Partial<Phase3Impact> = {}): Phase3Impact => ({
  iteration_started_at: 1000,
  map: "ok",
  touched_units: ["price"],
  affected,
  indirect_units: [],
  old_tests: [],
  escalate: false,
  ...over,
});
const st = (imp: Phase3Impact | undefined, over: Partial<State> = {}) =>
  ({ phase3_impact: imp, iteration_started_at: 1000, intent_summary: "Show prices as ₺10,00", ...over }) as Pick<
    State,
    "phase3_impact" | "iteration_started_at" | "intent_summary" | "intent_summary_raw"
  >;

describe("saf işlev (prompt 210)", () => {
  it("istenen değişiklik → bölüm: niyet, impactContextForAgent satır biçimi, yön kuralı", () => {
    const s = requestedChangesContextForAgent(st(impact([item({})])));
    expect(s).toContain("## This request deliberately changes existing behavior (Phase 3 impact record)");
    expect(s).toContain("Request intent: Show prices as ₺10,00");
    expect(s).toContain("- changes (requested by the user): price is shown as 10 TL — the user asked for a new price format");
    expect(s).toContain("a test failing because it verifies the OLD form of a listed behavior is obsolete");
    expect(s).toContain("do not revert app code to the old behavior; fix that test's expectation");
  });
  it("istenmemiş ama kullanıcı 'devam' ile kabul etti → bölüm var", () => {
    const s = requestedChangesContextForAgent(st(impact([item({ requested: false })], { escalate: true, decision: "continue" })));
    expect(s).toContain("- changes (NOT requested): price is shown as 10 TL");
    expect(s).toContain("The user accepted the NOT requested changes above and asked to continue.");
  });
  it("prompt 287: isteğin istediği kaldırma (breaks) ve kabul edilen istenmemiş kaldırma bölüme girer; istenmemiş kabulsüz girmez", () => {
    expect(requestedChangesContextForAgent(st(impact([item({ effect: "breaks", statement: "late badge" })])))).toContain("- breaks (requested by the user): late badge");
    expect(requestedChangesContextForAgent(st(impact([item({ effect: "breaks", requested: false })], { escalate: true, decision: "continue" })))).toContain("- breaks (NOT requested)");
    expect(requestedChangesContextForAgent(st(impact([item({ effect: "breaks", requested: false })], { escalate: true })))).toBe("");
  });
  it("istenmemiş ve kabul edilmemiş, at_risk girmez → boş", () => {
    expect(requestedChangesContextForAgent(st(impact([item({ requested: false })], { escalate: true })))).toBe("");
    expect(requestedChangesContextForAgent(st(impact([item({ requested: false })], { escalate: true, decision: "revise" })))).toBe("");
    expect(requestedChangesContextForAgent(st(impact([item({ effect: "at_risk" })])))).toBe("");
    // karışık: yalnız listedeki madde girer
    const s = requestedChangesContextForAgent(st(impact([item({ effect: "at_risk", statement: "RISKY" }), item({ statement: "KEPT" })])));
    expect(s).toContain("KEPT");
    expect(s).not.toContain("RISKY");
  });
  it("başka yineleme, harita yok, kayıt yok → boş", () => {
    expect(requestedChangesContextForAgent(st(impact([item({})], { iteration_started_at: 999 })))).toBe("");
    expect(requestedChangesContextForAgent(st(impact([item({})], { map: "none" })))).toBe("");
    expect(requestedChangesContextForAgent(st(undefined))).toBe("");
  });
  it("niyet yoksa ham özet, o da yoksa niyet satırı yok", () => {
    expect(requestedChangesContextForAgent(st(impact([item({})]), { intent_summary: undefined, intent_summary_raw: "RAW" }))).toContain(
      "Request intent: RAW",
    );
    expect(requestedChangesContextForAgent(st(impact([item({})]), { intent_summary: undefined }))).not.toContain("Request intent:");
  });
  it("uzun girdi → sınırda görünür işaretle kesilir, yön kuralı korunur", () => {
    const many = Array.from({ length: 60 }, (_, i) => item({ id: `E${i}`, statement: `behavior ${i} `.repeat(8) }));
    const s = requestedChangesContextForAgent(st(impact(many)));
    expect(s.length).toBeLessThanOrEqual(REQUESTED_CHANGES_MAX_CHARS);
    expect(s).toContain(REQUESTED_CHANGES_TRUNCATED);
    expect(s.endsWith("fix that test's expectation.")).toBe(true);
    const short = requestedChangesContextForAgent(st(impact([item({})])));
    expect(short).not.toContain(REQUESTED_CHANGES_TRUNCATED);
  });
});

describe("kapı mahkemesi (prompt 210)", () => {
  it("bölüm doluysa genel cümle + bölüm; boşsa niyet bugünkü gibi", () => {
    const sec = requestedChangesContextForAgent(st(impact([item({})])));
    expect(gateFindingIntent(undefined, sec)).toBe(GATE_FINDING_DEFAULT_INTENT + sec);
    expect(gateFindingIntent(undefined, "")).toBe(GATE_FINDING_DEFAULT_INTENT);
    expect(gateFindingIntent(undefined, undefined)).toBe("Kod-kalite/gate incelemesi — amaç çalışan, kaliteli, sıfır-gerçek-borç kod.");
    expect(gateFindingIntent("X", undefined)).toBe("X");
  });
  it("üç çağrı yeri de bölümü verir; mahkeme niyeti tek yerden kurulur", () => {
    const idx = oneLine(codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8")));
    expect(idx.split("inspectGateFinding(").length - 1).toBe(3);
    expect(idx).toContain("errors: ctrl?.lastFailReason ?? message, impactSection: requestedChangesContextForAgent(runtime.state), });");
    expect(idx).toContain(
      "errors: ctrl?.lastFailReason ?? message, loop: { attempts: priorCount }, impactSection: requestedChangesContextForAgent(runtime.state), });",
    );
    expect(idx).toContain("errors: outcome.stderr, impactSection: requestedChangesContextForAgent(state), });");
    const insp = oneLine(codeText(readFileSync(new URL("../src/inspector.ts", import.meta.url), "utf-8")));
    expect(insp).toContain("intent: gateFindingIntent(opts.intent, opts.impactSection),");
  });
});

describe("kapı düzelticisinin satırları (prompt 210)", () => {
  const sec = requestedChangesContextForAgent(st(impact([item({})])));
  it("boş bölüm → satır yok", () => {
    expect(requestedChangesFixLines("", false)).toEqual([]);
    expect(requestedChangesFixLines("", true)).toEqual([]);
  });
  it("ilk ve ek deneme: bölüm + yasak + tek istisna yolu; kısıtlı: bölüm + yasak + dur cümlesi, yol yok", () => {
    const open = requestedChangesFixLines(sec, false).join("\n");
    expect(open).toContain(sec.trim());
    expect(open).toContain("PROHIBITION: do NOT revert app code to the OLD form");
    expect(open).toContain("SOLE EXCEPTION");
    expect(open).toContain("MYCL_OLD_TEST_OBSOLETE: <file> :: <old expectation> :: <new behavior>");
    const tight = requestedChangesFixLines(sec, true).join("\n");
    expect(tight).toContain(sec.trim());
    expect(tight).toContain("PROHIBITION: do NOT revert app code to the OLD form");
    expect(tight).toContain("stop without changing files");
    expect(tight).not.toContain("SOLE EXCEPTION");
    expect(tight).not.toContain("MYCL_OLD_TEST_OBSOLETE");
  });
});

describe("hata analizi (prompt 210)", () => {
  const ctx: ErrorContext = { phase: 9, message: "1 test failed", detail: "expected 10 TL" } as ErrorContext;
  const sec = requestedChangesContextForAgent(st(impact([item({})])));
  it("bölüm doluysa istemde, çözümler değişikliği geri almaz; JSON sözleşmesi aynı", () => {
    for (const inv of [true, false]) {
      const p = buildErrorAnalysisPrompt(ctx, inv, "FACTS", sec);
      expect(p).toContain(sec.trim());
      expect(p).toContain("Your solutions MUST NOT revert the listed change");
      expect(p).toContain('{"kind":"error_analysis","blocking":<true|false>,"findings":[');
    }
  });
  it("bölüm boşsa istem bugünkü gibi (karakter karakter)", () => {
    for (const inv of [true, false]) {
      expect(buildErrorAnalysisPrompt(ctx, inv, "FACTS", "")).toBe(buildErrorAnalysisPrompt(ctx, inv, "FACTS"));
      expect(buildErrorAnalysisPrompt(ctx, inv, "FACTS", undefined)).toBe(buildErrorAnalysisPrompt(ctx, inv, "FACTS"));
      expect(buildErrorAnalysisPrompt(ctx, inv, "FACTS", "")).not.toContain("Phase 3 impact record");
    }
  });
  it("iki çağrı da bölümü verir", () => {
    const ea = oneLine(codeText(readFileSync(new URL("../src/error-analysis.ts", import.meta.url), "utf-8")));
    expect(ea).toContain("changesSection = requestedChangesContextForAgent(state) + contract;"); // prompt 275: isteğin sözleşmesi eklenir
    expect(ea.split("buildErrorAnalysisPrompt(errCtx, true, factsSummary, changesSection, isTurkishMode(config))").length - 1).toBe(1);
    expect(ea.split("buildErrorAnalysisPrompt(errCtx, false, factsSummary, changesSection, isTurkishMode(config))").length - 1).toBe(1);
  });
});
