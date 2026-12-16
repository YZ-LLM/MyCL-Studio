// finding-queue — saf mantık testleri (YZLLM 2026-07-03 teker teker sor): findingKey kararlılığı,
// perFindingSig tekilliği, advanceDecision geçişleri. Yan etki yok (answer-memory.test deseni).

import { describe, expect, it } from "vitest";
import {
  findingKey,
  perFindingSig,
  advanceDecision,
  findingQueueAutoApply,
  startRepair,
  nextRepair,
  closeRepair,
  triedRepairs,
  type FindingQueue,
  type RepairApproaches,
} from "./finding-queue.js";
import type { ErrorFinding } from "./error-analysis.js";

function finding(over: Partial<ErrorFinding> = {}): ErrorFinding {
  return { summary_tr: "sorun", solutions_tr: ["a"], best_index: 0, ...over };
}

function queue(findings: ErrorFinding[], index = 0): FindingQueue {
  return { phase: 13, project_root: "/tmp/p", findings, index, sig_base: "phase-13", awaitingRerun: false, anyFixed: false, converging: true };
}

describe("findingQueueAutoApply (mahkeme blocker+parite fix — döngü koruması TÜM bulgulara, non-foreign birebir)", () => {
  // FOREIGN: autoAnswerSuggested=false (entegre bastırma), autoAnswerEnabled=ham toggle.
  const foreign = (enabled: boolean) => ({ autoAnswerEnabled: enabled, autoAnswerSuggested: false });
  // NON-FOREIGN: bastırma yok → autoAnswerSuggested = autoAnswerEnabled.
  const nonForeign = (enabled: boolean) => ({ autoAnswerEnabled: enabled, autoAnswerSuggested: enabled });

  it("FOREIGN Faz 13 + toggle açık + YAKINSIYOR → otomatik (true)", () => {
    expect(findingQueueAutoApply({ phase: 13, converging: true }, foreign(true))).toBe(true);
  });
  it("FOREIGN Faz 13 + toggle açık + YAKINSAMIYOR → OTOMATİK DEĞİL (kullanıcı) — kritik: finding[1+] de korunur (blocker)", () => {
    expect(findingQueueAutoApply({ phase: 13, converging: false }, foreign(true))).toBe(false);
  });
  it("FOREIGN Faz 13 + toggle KAPALI → otomatik değil", () => {
    expect(findingQueueAutoApply({ phase: 13, converging: true }, foreign(false))).toBe(false);
  });
  it("NON-FOREIGN Faz 13 parite: toggle açık → converging'DEN BAĞIMSIZ otomatik (eski davranış birebir)", () => {
    expect(findingQueueAutoApply({ phase: 13, converging: false }, nonForeign(true))).toBe(true); // yakınsamasa bile
    expect(findingQueueAutoApply({ phase: 13, converging: true }, nonForeign(true))).toBe(true);
    expect(findingQueueAutoApply({ phase: 13, converging: false }, nonForeign(false))).toBe(false);
  });
  it("Faz 13 dışı → autoAnswerSuggested (kategori-bastırmalı), converging'e bakmaz", () => {
    expect(findingQueueAutoApply({ phase: 10, converging: false }, { autoAnswerEnabled: false, autoAnswerSuggested: true })).toBe(true);
    expect(findingQueueAutoApply({ phase: 8, converging: true }, { autoAnswerEnabled: true, autoAnswerSuggested: false })).toBe(false);
  });
});

describe("findingKey", () => {
  it("code_ref varsa file:startLine tercih edilir (kararlı)", () => {
    expect(findingKey(finding({ code_ref: { file: "src/a.ts", startLine: 42, endLine: 45, snippet: "" } }), 0)).toBe("src/a.ts:42");
  });

  it("code_ref yoksa summary_tr normalize (rakam→#, küçük harf, kısaltılmış)", () => {
    const k = findingKey(finding({ summary_tr: "SQL injection satır 42'de" }), 3);
    expect(k).toBe("sql injection satır #'de");
  });

  it("summary_tr boşsa → #index (son çare)", () => {
    expect(findingKey(finding({ summary_tr: "" }), 2)).toBe("#2");
  });

  it("aynı code_ref → aynı key (re-triage kararlılığı)", () => {
    const f1 = finding({ summary_tr: "farklı ifade A", code_ref: { file: "x.ts", startLine: 7, endLine: 7, snippet: "" } });
    const f2 = finding({ summary_tr: "farklı ifade B", code_ref: { file: "x.ts", startLine: 7, endLine: 7, snippet: "" } });
    expect(findingKey(f1, 0)).toBe(findingKey(f2, 1));
  });
});

describe("perFindingSig", () => {
  it("sig_base + key → benzersiz per-finding imza", () => {
    expect(perFindingSig("phase-13", "src/a.ts:42")).toBe("phase-13#src/a.ts:42");
  });

  it("farklı finding'ler farklı sig (izolasyon)", () => {
    const a = perFindingSig("phase-13", "src/a.ts:1");
    const b = perFindingSig("phase-13", "src/b.ts:2");
    expect(a).not.toBe(b);
  });
});

describe("advanceDecision", () => {
  it("sonraki finding varsa 'asked'", () => {
    expect(advanceDecision(queue([finding(), finding(), finding()], 0))).toBe("asked");
    expect(advanceDecision(queue([finding(), finding(), finding()], 1))).toBe("asked");
  });

  it("son finding'deyken 'exhausted'", () => {
    expect(advanceDecision(queue([finding(), finding(), finding()], 2))).toBe("exhausted");
  });

  it("tek finding → 'exhausted' (kuyruk zaten kurulmaz ama savunmacı)", () => {
    expect(advanceDecision(queue([finding()], 0))).toBe("exhausted");
  });
});

// Prompt 271 eki (Ümit: "bütün legal yaklaşımları düşünecek. en yüksek olasılığa göre sıralayacak. sıra sıra dener"; "o sorun
// için evet"): üç yaklaşım; ilk ikisi tutmaz, üçüncüsü tutar → üç sıralı deneme, soru yok, tutmayan bir daha denenmez.
describe("sıralı onarım denemesi (prompt 271)", () => {
  type P = { id: string; sig?: string; auto_selected_solution?: string; solutions_tr: string[]; findings?: unknown[] };
  const analysis: P = { id: "a1", sig: "phase-13:x", auto_selected_solution: "A", solutions_tr: ["A", "B", "C"] };

  it("üç yaklaşım: A ve B tutmaz, C tutar → sırayla A, B, C; tutmayanlar tekrar denenmez, gerekçeleri kalır", () => {
    const applied: string[] = [];
    const s1 = startRepair<P>(undefined, analysis, "parola koda düz yazılmış")!;
    let ra: RepairApproaches<P> | null = s1.ra;
    applied.push(s1.rec.chosen);
    expect(s1.rec).toEqual({ summary: "parola koda düz yazılmış", chosen: "A", others: ["B", "C"], attempt: 1 });

    // Kapı yeniden ölçüldü: A tutmadı.
    let c = closeRepair(ra, false, "tarama yine buldu: A");
    ra = c.ra;
    expect(c.done.map((r) => r.chosen)).toEqual(["A"]);
    const n2 = nextRepair(ra!, "phase-13:x")!;
    applied.push(n2.rec.chosen);
    expect(n2.rec.attempt).toBe(2);
    expect(n2.base).toBe(analysis); // yeniden analiz yok — aynı analizin sıradaki yaklaşımı

    // B tutmadı.
    c = closeRepair(ra!, false, "tarama yine buldu: B");
    ra = c.ra;
    const n3 = nextRepair(ra!, "phase-13:x")!;
    applied.push(n3.rec.chosen);
    expect(n3.rec.attempt).toBe(3);

    // C tuttu: kapı temiz → sıra biter.
    c = closeRepair(ra!, true, undefined);
    expect(c.ra).toBeNull();
    expect(c.done.map((r) => r.chosen)).toEqual(["C"]);
    expect(applied).toEqual(["A", "B", "C"]);
    expect(new Set(applied).size).toBe(applied.length); // hiçbiri iki kez denenmedi
  });

  it("liste bitince sıradaki yok; tutmayanlar gerekçeleriyle yeniden analize gider", () => {
    const s = startRepair<P>(undefined, { ...analysis, solutions_tr: ["A", "B"] }, "özet")!;
    let ra = closeRepair(s.ra, false, "A sonrası yine düştü").ra!;
    nextRepair(ra, "phase-13:x");
    ra = closeRepair(ra, false, "B sonrası yine düştü").ra!;
    expect(nextRepair(ra, "phase-13:x")).toBeNull();
    expect(triedRepairs(ra, "phase-13:x")).toEqual(["A — did not hold: A sonrası yine düştü", "B — did not hold: B sonrası yine düştü"]);
    // Yeniden analiz yeni sıra kurar; tutmayanların kaydı aynı sorun için korunur.
    const again = startRepair<P>(ra, { id: "a2", sig: "phase-13:x", auto_selected_solution: "D", solutions_tr: ["D", "E"] }, "özet")!;
    expect(again.rec.attempt).toBe(3);
    expect(again.ra.queue).toEqual(["E"]);
    expect(again.ra.tried).toHaveLength(2);
  });

  it("kayıt o sorun içindir: başka imza → sıra ve tutmayanlar taşınmaz", () => {
    const s = startRepair<P>(undefined, analysis, "özet")!;
    const ra = closeRepair(s.ra, false, "yine düştü").ra!;
    expect(nextRepair(ra, "phase-10:baska")).toBeNull();
    expect(triedRepairs(ra, "phase-10:baska")).toEqual([]);
    const other = startRepair<P>(ra, { id: "b1", sig: "phase-10:baska", auto_selected_solution: "X", solutions_tr: ["X"] }, "başka")!;
    expect(other.ra.tried).toEqual([]);
    expect(other.rec.attempt).toBe(1);
  });

  it("çok bulgulu analizde yaklaşım sırası kurulmaz (her bulgu kendi en iyisiyle ilerler)", () => {
    const s = startRepair<P>(undefined, { ...analysis, findings: [{}, {}] }, "özet")!;
    expect(s.ra.queue).toEqual([]);
    expect(s.ra.base).toBeUndefined();
  });

  it("otomatik seçim yoksa deneme açılmaz", () => {
    expect(startRepair<P>(undefined, { ...analysis, auto_selected_solution: undefined }, "özet")).toBeNull();
  });
});
