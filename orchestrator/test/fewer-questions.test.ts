// Prompt 269 (Ümit, 2026-12-16: "tamam kaldır. çok sorudan kastım proje ile ilgili sorduğu sorular. sen ona elma yap diyosun. ağaç
// yapıyım mı diyor mesela."): Faz 1, 2 ve 3 sonunda onay sorusu ve "Faz kapsamı nasıl olsun?" sorusu kalktı; ilk onay Faz 4
// şartnamesidir. Var olan `auto_conclude` yolu kullanılır (Faz 9'da zaten vardı); CLI arka ucu da artık bayrağı tanır.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getSpec } from "../src/phase-registry.js";
import { approvalCaller, autoConcludeLine } from "../src/revise-notes.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const src = (f: string) => readFileSync(new URL(f, import.meta.url), "utf-8");

describe("hangi fazın onayı sorulur", () => {
  it("Faz 1, 2 ve 3: auto_conclude açık (onay sorusu açılmaz)", () => {
    expect(getSpec(1)?.askq_config?.auto_conclude).toBe(true);
    expect(getSpec(2)?.askq_config?.auto_conclude).toBe(true);
    expect(getSpec(3)?.production_config?.auto_conclude).toBe(true);
  });
  it("Faz 4 şartname ve Faz 7 şema onayı değişmez (bayrak yok); Faz 9 bugünkü gibi", () => {
    expect(getSpec(4)?.production_config?.auto_conclude).toBeUndefined();
    expect(getSpec(7)?.production_config?.auto_conclude).toBeUndefined();
    expect(getSpec(9)?.askq_config?.auto_conclude).toBe(true);
  });
});

describe("sohbete düşen satır", () => {
  it("Faz 1–3: özet kullanıcının dilinde, düzeltme yeri Faz 4", () => {
    const line = autoConcludeLine("phase-1", "Q", "Not uygulaması yap");
    expect(line.startsWith("📋 Faz 1 özeti: Not uygulaması yap")).toBe(true);
    expect(line).toContain("Faz 4'teki spec onayında");
  });
  it("Faz 9: bugünkü cümle aynen", () => {
    expect(autoConcludeLine("phase-9", "Risk özeti", undefined)).toBe(
      "✅ Risk özeti → kararlar zaten verildi, otomatik sonuçlandırdım (ayrı onay gerekmiyor).",
    );
  });
});

describe("kablolama (kaynak metni)", () => {
  it("SDK ve CLI qa-askq aynı bayrağı okur; CLI'da düşük güvenli blok yine sorulur", () => {
    const sdk = oneLine(codeText(src("../src/base/qa-askq-controller.ts")));
    expect(sdk).toContain('if (isApproval && askq.auto_conclude) { this.pendingAskq = null; this.currentAskqId = null; emitChatMessage("system", autoConcludeLine(tag, question_tr, approvalDoc?.text));');
    const cliRaw = src("../src/base/qa-askq-cli-backend.ts");
    const cli = oneLine(codeText(cliRaw.slice(cliRaw.indexOf("private async askApproval("), cliRaw.indexOf("private emitAndAwait("))));
    expect(cli).toContain('if (this.opts.askq.auto_conclude && !forceUserPrompt) { emitChatMessage("system", autoConcludeLine(this.opts.tag, question_tr, r.text)); this.approvedWithoutAsking = true; return "approve"; }');
  });
  it("şema üretimi çekirdeği: bayrak varsa soru (ve kavrama kapısı) açılmadan onay", () => {
    const raw = src("../src/base/production-schema-controller.ts");
    const ask = oneLine(codeText(raw.slice(raw.indexOf("protected async askApproval("), raw.indexOf("const trIdx = options_tr.indexOf(selected_tr);"))));
    const branch = ask.indexOf("if (this.opts.production.auto_conclude) {");
    expect(branch).toBeGreaterThan(0);
    expect(branch).toBeLessThan(ask.indexOf("await runComprehensionGate("));
    expect(ask).toContain("emitAskq({");
  });
  it("kapsam sorusu yok: önerilen set sormadan uygulanır, satırla söylenir", () => {
    const idx = oneLine(codeText(src("../src/index.ts")));
    expect(idx).not.toContain("Faz kapsamı nasıl olsun?");
    expect(idx).not.toContain("pendingPhaseScope");
    expect(idx).toContain(
      'if (proposed && proposed.length > 0) { emitChatMessage("system", `🗺️ Bu istekte koşacak fazlar: ${proposed.map((p) => `Faz ${p}`).join(", ")}.`); state = { ...state, needed_phases: proposed, needed_phases_proposed: undefined, updated_at: Date.now() };',
    );
  });
});

describe("şablonlar: istenmeyen ne sorulur ne eklenir", () => {
  const tmpl = (f: string) => oneLine(readFileSync(new URL(`../../assets/templates/${f}`, import.meta.url), "utf-8"));
  it.each(["phase-01-intent.md", "phase-02-precision.md"])("%s", (f) => {
    const t = tmpl(f);
    expect(t).toContain("is NEVER asked about and NEVER added");
    expect(t).toContain('if they said "make an apple", do not ask "shall I make a tree too?"');
    expect(t).toContain("A real ambiguity INSIDE the requested thing is still asked");
    expect(t).toContain("the user corrects things at the Phase 4 spec approval");
  });
  it("Faz 1: kritik belirsizlik listesi soru listesi değil", () => {
    const t = tmpl("phase-01-intent.md");
    expect(t).toContain("This is NOT a list of questions to ask.");
    expect(t).toContain("no sign-in mentioned → build without sign-in, do not ask");
  });
});

// Prompt 270: onay sorulmadan geçilen Faz 1, 2, 3'ün kaydı olmayan bir kullanıcı onayını göstermesin (proje kuralı 3 ve 4).
describe("prompt 270: onay kaydını kim verdi", () => {
  it("approvalCaller: soru sorulmadıysa MyCL, sorulup onaylandıysa kullanıcı", () => {
    expect(approvalCaller({ autoConcluded: true })).toBe("mycl-orchestrator");
    expect(approvalCaller({})).toBe("user");
  });
  it("SDK qa-askq: auto_conclude dalı sonucu işaretler; sorulan onay işaretsiz", () => {
    const sdk = oneLine(codeText(src("../src/base/qa-askq-controller.ts")));
    expect(sdk).toContain("return { kind: \"approved\", approvalInput: input, autoConcluded: true };");
    expect(sdk).toContain('if (/^approve$/i.test(selected_en.trim())) { return { kind: "approved", approvalInput: input }; }');
  });
  it("Faz 1, 2, 3 kayıtları caller'ı sonuçtan alır (olay adları aynı)", () => {
    for (const [f, ev] of [
      ["../src/phase-1.ts", "phase-1-intent-approve"],
      ["../src/phase-2.ts", "phase-2-precision-complete"],
      ["../src/phase-3.ts", "phase-3-brief-approve"],
    ] as const) {
      const code = oneLine(codeText(src(f)));
      expect(code).toContain(`event: "${ev}", caller: approvalCaller(outcome),`);
      expect(code).not.toContain(`event: "${ev}", caller: "user"`);
    }
  });
  it("ayar kapalıyken çok iş çıkınca sohbet satırı işlerin adlarını öncelik sırasıyla yazar", () => {
    const idx = oneLine(codeText(src("../src/index.ts")));
    expect(idx).toContain(
      "her biri Faz 1'den işlenecek:\\n` + [...enqueued] .sort((a, b) => (a.priority ?? Number.POSITIVE_INFINITY) - (b.priority ?? Number.POSITIVE_INFINITY) || a.ts - b.ts) .map((t, i) => `${i + 1}. ${t.text.slice(0, 120)}`) .join(\"\\n\"),",
    );
  });
  it("paralel küme: birleşik niyet, kapı kısıtları ve çalışma ağacı brifi üyenin kendi metnini kullanır", () => {
    const idx = oneLine(codeText(src("../src/index.ts")));
    expect(idx).toContain('compileIterationOverlay(candidates.map((c) => taskOwnIntentText(c.task)), "parallel-batch")');
    expect(idx).toContain("intent_summary: members.map((t, i) => `${i + 1}. ${taskOwnIntentText(t)}`).join(\"\\n\"),");
    expect(oneLine(codeText(src("../src/task-batch.ts")))).toContain("brief: taskOwnIntentText(c.task),");
  });
});
