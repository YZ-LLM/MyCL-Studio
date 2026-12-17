// Prompt 294 (deneme 317, kitaplik-303, iş 2 "iade süresi 3→4"): gerçek uygulama doğrulamasının yazdığı test yazma anı taramasına
// üç kez takıldı (boş catch, biçim dizgisinde değişken birleştirme, yine boş catch); adım 18 dk sürdü. Yazar kuralları bilmiyordu,
// bağımsız yazıma yalnız son bulgu gitti. Artık: kurallar taramanın kendi kural dosyalarından yazmadan önce verilir, kayıt deposu
// paketlerinin bu projede düşmüş kuralları kayıttan eklenir, adımın bütün bulguları sonraki yazıma gider, aynı kural ikinci kez
// düşerse ayrı olay yazılır.

import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendAudit } from "../src/audit.js";
import { parseSemgrepRules, scanRulesForFile } from "../src/base/mechanical-runner.js";
import {
  findingRule,
  scanRulesNote,
  securityFact,
  VERIFY_SECURITY_RULE_REPEAT_EVENT,
  VERIFY_SECURITY_SCAN_EVENT,
  writerScanNote,
} from "../src/verify-feature.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const vf = oneLine(codeText(readFileSync(new URL("../src/verify-feature.ts", import.meta.url), "utf-8")));

const YML = [
  "rules:",
  "  - id: rule-a",
  "    languages: [javascript, typescript]",
  "    severity: ERROR",
  "    message: >",
  "      Empty catch swallows the error.",
  "      Handle or rethrow it.",
  "    pattern: catch ($E) {}",
  "  - id: rule-b",
  "    languages: [python]",
  '    message: "inline message"',
  "    pattern: x",
].join("\n");

describe("kurallar taramanın kendi kural dosyalarından okunur", () => {
  it("kural dosyası: ad, diller, satır içi ve blok ileti", () => {
    expect(parseSemgrepRules(YML)).toEqual([
      { id: "rule-a", languages: ["javascript", "typescript"], message: "Empty catch swallows the error. Handle or rethrow it." },
      { id: "rule-b", languages: ["python"], message: "inline message" },
    ]);
  });
  it("yazılacak dosyanın diline uyan MyCL kuralları ve kayıt deposu paketleri (Faz 10 ve 13 tanımından)", async () => {
    const ts = await scanRulesForFile("tests/e2e/bug-1.spec.ts");
    const ids = ts.rules.map((r) => r.id);
    expect(ids).toContain("mycl-swallowed-error-js");
    expect(ids).not.toContain("mycl-swallowed-error-python");
    expect(ts.rules.find((r) => r.id === "mycl-swallowed-error-js")!.message).toContain("catch");
    expect(ts.registryPacks).toEqual(expect.arrayContaining(["auto", "p/security-audit"]));
    const py = (await scanRulesForFile("tests/test_x.py")).rules.map((r) => r.id);
    expect(py).toContain("mycl-swallowed-error-python");
    expect(py).not.toContain("mycl-swallowed-error-js");
    const unknown = (await scanRulesForFile("tests/x.unknownext")).rules.map((r) => r.id);
    expect(unknown).toEqual(expect.arrayContaining(["mycl-swallowed-error-js", "mycl-swallowed-error-python"]));
  });
});

describe("yazara yazmadan önce giden not", () => {
  it("kurallar ve bu projede düşmüş kayıt deposu kuralları; ikisi de yoksa boş", () => {
    const note = scanRulesNote([{ id: "rule-a", languages: [], message: "no empty catch" }], ["auto"], new Map([["unsafe-formatstring", "no concat in console.log"]]));
    expect(note).toContain("MyCL SCANS THIS FILE THE MOMENT YOU WRITE IT");
    expect(note).toContain("- rule-a: no empty catch");
    expect(note).toContain("semgrep registry packs (auto)");
    expect(note).toContain("- unsafe-formatstring: no concat in console.log");
    expect(scanRulesNote([], ["auto"], new Map())).toBe("");
  });
  it("bulgu satırından kural adı ve ileti", () => {
    expect(findingRule("written tests/e2e/a.spec.ts findings n=1 | line 66: unsafe-formatstring — Detected string concatenation")).toEqual({
      rule: "unsafe-formatstring",
      message: "Detected string concatenation",
    });
    expect(findingRule("written a.spec.ts findings n=1 | line 6: auto-rule — Do X. skipped=semgrep p/x: çıkış 2")).toEqual({ rule: "auto-rule", message: "Do X." });
    expect(findingRule("written tests/e2e/a.spec.ts clean")).toBeNull();
  });
  it("kayıttaki eski bulgunun kuralı nota girer; MyCL kuralı ikinci kez yazılmaz", async () => {
    const dir = await mkdtemp(join(tmpdir(), "p294-"));
    try {
      const ev = (detail: string) => appendAudit(dir, { ts: Date.now(), phase: 16, event: VERIFY_SECURITY_SCAN_EVENT, caller: "mycl-orchestrator", detail });
      await ev("rewrite tests/e2e/a.spec.ts findings n=1 | line 66: unsafe-formatstring — Detected string concatenation with a non-literal variable");
      await ev("written tests/e2e/a.spec.ts findings n=1 | line 62: mycl-swallowed-error-js — Boş catch");
      await ev("new-test written n=1 findings n=1 | tests/t.py line 3: mycl-swallowed-error-python — bare except");
      const note = await writerScanNote(dir, "tests/e2e/b.spec.ts");
      expect(note).toContain("- unsafe-formatstring: Detected string concatenation with a non-literal variable");
      expect(note.match(/- mycl-swallowed-error-js:/g)).toHaveLength(1);
      expect(note).not.toContain("mycl-swallowed-error-python"); // başka dilin MyCL kuralı kayıt deposu kuralı sayılmaz
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("akışa bağlı", () => {
  it("ilk yazım istemi ve her bağımsız yazım kuralları taşır", () => {
    expect(vf).toContain(
      "const sysPrompt = buildBugGateSystemPrompt(intentEn, slug, snapshot, authConfigured, deps.context ?? {}, layout) + (await writerScanNote(state.project_root, specRel));",
    );
    expect(vf).toContain("const scanNote = await writerScanNote(root, specRel);");
    expect(vf).toContain("independentRewriteNote(specRel) + independentFactsNote(facts) + scanNote;");
  });
  it("bulguda yeniden yazıma kural, satır ve kuralın istediği gider; bağımsız yazıma adımın bütün bulguları", () => {
    expect(vf).toContain("Each finding names the rule, the line and what the rule asks for: change that line the way the rule asks");
    expect(vf).toContain("securityFact(sec.seen)");
    expect(vf).toContain("securityFact(budget.track.seen)");
    expect(vf).toContain("const withSeen = (facts: string[]) => (budget.track.seen.length > 0 ? [...new Set([...facts, securityFact(budget.track.seen)])] : facts);");
    expect(vf).toContain("authConfigured, facts: withSeen(facts), clean: budget.clean, track: budget.track,");
    expect(vf).toContain("authConfigured, facts: withSeen([]), clean: budget.clean, track: budget.track,");
    expect(securityFact(["line 1: a — x", "line 2: b — y"])).toContain("line 2: b — y");
    expect(securityFact(["x"])).toContain("Every rule listed here must not fire again.");
  });
  it("aynı kural adımda ikinci kez düşerse ayrı olay", () => {
    expect(VERIFY_SECURITY_RULE_REPEAT_EVENT).toBe("verify-security-rule-repeat");
    expect(vf).toContain("if (track.hits.has(f.rule)) { await appendAudit(root, { ts: Date.now(), phase: VERIFY_PHASE_ID, event: VERIFY_SECURITY_RULE_REPEAT_EVENT,");
    expect(vf).toContain("track: { hits: new Set(), seen: [] } };");
    expect(vf).toContain("const insecure = await securityFindingsOf(root, specRel, tag, p.clean, p.track);");
  });
});
