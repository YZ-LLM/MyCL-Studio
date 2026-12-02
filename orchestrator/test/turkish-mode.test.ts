// Prompt 157 (Ümit'in isteği: "turkish: on olsun default. bu ayar on ise translator katmanı atlanır. bütün modellerle türkçe
// konuşur mycl"). Açıkken çevirmen çağrılmaz, ajanlar kullanıcıya Türkçe yazar; ayrıştırılan yapılar İngilizce kalır.
// Kapalıyken bugünkü hat aynen.

import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import {
  MAIN_AGENT_LANGUAGE_REMINDER,
  MAIN_AGENT_LANGUAGE_RULE,
  MAIN_AGENT_TURKISH_REMINDER,
  MAIN_AGENT_TURKISH_RULE,
  mainAgentLanguageReminder,
  mainAgentLanguageRule,
} from "../src/agent-language.js";
import { setSandboxPolicy } from "../src/agent-sandbox.js";
import { acLanguage, diffBehaviors, parseAcRecords } from "../src/behavior-consent.js";
import { buildCliSessionArgs, type CliSessionTurnOpts } from "../src/cli-session.js";
import { isTurkishMode, type MyclConfig } from "../src/config.js";
import { countAcceptanceCriteria } from "../src/phase-8.js";
import { translate } from "../src/translator.js";

const src = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf-8");
// Prompt 159/168: kural metninde satır kaydırması iddiayı bozmasın — ortak yardımcı (boşluklar tekleştirilip aranır).
import { oneLine } from "./helpers/source-text.js";

describe("ayar", () => {
  it("varsayılan AÇIK (gerçek ayar DEFAULT_FEATURES üzerine birleşir); yalnız açık true Türkçe kip sayılır", () => {
    expect(src("../src/config.ts")).toContain("turkish: true, // prompt 157");
    expect(isTurkishMode({ features: { turkish: true } })).toBe(true);
    expect(isTurkishMode({ features: { turkish: false } })).toBe(false);
    expect(isTurkishMode({ features: {} })).toBe(false);
    expect(isTurkishMode(undefined)).toBe(false);
  });
});

describe("çevirmen tek geçit noktasında atlanır", () => {
  it("açıkken translate model çağırmadan girdiyi aynen döner (her iki yön)", async () => {
    const cfg = { features: { turkish: true } } as unknown as MyclConfig; // istemci kurulsa patlardı → çağrı yok kanıtı
    for (const dir of ["tr-to-en", "en-to-tr"] as const) {
      expect(await translate(cfg, "Gönderi ekle", dir)).toEqual({ text: "Gönderi ekle", model: "", attempts: 0, elapsed_ms: 0 });
    }
  });
  it("bütün çağrı yerleri translate() üzerinden geçer (atlama kapısı translate'in başında)", () => {
    const t = src("../src/translator.ts");
    const fn = t.slice(t.indexOf("export async function translate("));
    expect(fn.indexOf("if (isTurkishMode(config)) {")).toBeGreaterThan(0);
    expect(fn.indexOf("if (isTurkishMode(config)) {")).toBeLessThan(fn.indexOf("resolveLlmClient("));
    expect(fn.indexOf("if (isTurkishMode(config)) {")).toBeLessThan(fn.indexOf("emitTranslation("));
  });
});

describe("ajan dil kuralı", () => {
  it("Türkçe kural: kullanıcıya görünen her metin Türkçe; ayrıştırılan yapılar İngilizce; İngilizce talimatları geçersiz kılar", () => {
    expect(oneLine(MAIN_AGENT_TURKISH_RULE)).toContain("MUST be written in Turkish");
    expect(oneLine(MAIN_AGENT_TURKISH_RULE)).toContain("OVERRIDES any other instruction");
    expect(oneLine(MAIN_AGENT_TURKISH_RULE)).toContain('fields whose names end in "_en"');
    expect(oneLine(MAIN_AGENT_TURKISH_RULE)).toContain("JSON keys and tool-input field names");
    expect(oneLine(MAIN_AGENT_TURKISH_RULE)).toContain("IDs such as AC1, markers such as _Given:_/_When:_/_Then:_");
    expect(oneLine(MAIN_AGENT_TURKISH_RULE)).toContain("NEVER glue two Turkish words with a hyphen");
  });
  it("kapalıyken bugünkü İngilizce kural ve hatırlatma aynen", () => {
    expect(mainAgentLanguageRule(false)).toBe(MAIN_AGENT_LANGUAGE_RULE);
    expect(mainAgentLanguageRule(true)).toBe(MAIN_AGENT_TURKISH_RULE);
    expect(mainAgentLanguageReminder(false)).toBe(MAIN_AGENT_LANGUAGE_REMINDER);
    expect(mainAgentLanguageReminder(true)).toBe(MAIN_AGENT_TURKISH_REMINDER);
  });
  it("bütün ana ajan giriş noktaları kipe göre seçer; doğrudan İngilizce kural kalmadı", () => {
    for (const f of [
      "../src/codegen/backend.ts",
      "../src/base/qa-askq-cli-backend.ts",
      "../src/base/production-schema-cli-backend.ts",
      "../src/phase-0.ts",
    ]) {
      const s = src(f);
      expect(s, f).toContain("mainAgentLanguageRule(isTurkishMode(");
      expect(s, f).not.toMatch(/\+ MAIN_AGENT_LANGUAGE_RULE\b/);
    }
    expect(src("../src/codegen/cli-backend.ts")).toContain("mainAgentLanguageReminder(isTurkishMode(opts.config))");
    for (const f of ["../src/base/qa-askq-cli-backend.ts", "../src/base/production-schema-cli-backend.ts"]) {
      expect(src(f), f).toContain("turkish: isTurkishMode(opts.config),");
    }
    // kendi istemi "İngilizce yaz" diyen, kullanıcıya metin üreten ajanlar
    expect(src("../src/error-analysis.ts").match(/isTurkishMode\(config\) \? MAIN_AGENT_TURKISH_RULE : ""/g)?.length).toBe(2);
    expect(src("../src/quality-audit.ts")).toContain('AUDIT_SYSTEM + (isTurkishMode(config) ? MAIN_AGENT_TURKISH_RULE : "")');
    expect(src("../src/spec-comprehension.ts")).toContain("in the SAME language as the real criteria (Turkish)");
    // inceleme bulguları: Faz 0'ın SDK zorla yeniden denemesi, EDD davranış özeti (yabancı yazma onayında gösterilir)
    expect(src("../src/phase-0.ts")).toContain("system: systemPrompt + mainAgentLanguageRule(isTurkishMode(this.config)),");
    expect(src("../src/edd/analyzer.ts")).toContain('const systemPrompt = SYSTEM_PROMPT + (isTurkishMode(config) ? MAIN_AGENT_TURKISH_RULE : "");');
    // MyCL'in kendi yedek soru/seçenekleri Türkçe kipte Türkçe gösterilir; ajana dönen yedek seçenek İngilizce kalır
    const cg = src("../src/base/codegen-controller.ts");
    expect(cg).toContain('turkish ? "Devam etmek için bir karar gerekiyor." : "A decision is needed to proceed."');
    expect(cg).toContain('turkish && defaultOpts\n        ? ["Devam et", "Dur"]');
    expect(cg).toContain('const options_en = rawOpts.length > 0 ? rawOpts : ["Proceed", "Stop"];');
    expect(oneLine(MAIN_AGENT_TURKISH_RULE)).toContain('fixed prefixes an instruction tells you to start a field with (e.g. "Out of scope:")');
  });
  describe("CLI oturum hatırlatması", () => {
    beforeAll(() => setSandboxPolicy("off"));
    const base = { sessionId: "00000000-0000-4000-8000-000000000000", resume: false, userMessage: "u", systemPrompt: "s", modelId: "m", cwd: "/tmp/x", disallowedTools: [] };
    it("açıkken Türkçe hatırlatma; ayar verilmezse bugünkü İngilizce hatırlatma aynen", () => {
      expect(buildCliSessionArgs({ ...base, turkish: true } as CliSessionTurnOpts, null)[1]).toBe(`u\n\n${MAIN_AGENT_TURKISH_REMINDER}`);
      expect(buildCliSessionArgs(base as CliSessionTurnOpts, null)[1]).toBe(`u\n\n${MAIN_AGENT_LANGUAGE_REMINDER}`);
    });
  });
});

describe("ayrıştırıcılar İngilizce yapı işaretleriyle Türkçe içerikte çalışır", () => {
  const spec = [
    "## Acceptance Criteria",
    "- **AC1**: Kullanıcı yeni bir gönderi ekleyebilir",
    "  - _Given:_ kullanıcı giriş yapmış",
    "  - _When:_ gönderi formunu doldurup kaydeder",
    "  - _Then:_ gönderi listede görünür",
    "- **AC2**: Boş başlıkla gönderi kaydedilemez",
  ].join("\n");
  it("AC sayımı ve Given/When/Then ayrıştırma", () => {
    expect(countAcceptanceCriteria(spec)).toBe(2);
    expect(parseAcRecords(spec)[0]).toEqual({
      id: "AC1",
      statement: "Kullanıcı yeni bir gönderi ekleyebilir",
      given: "kullanıcı giriş yapmış",
      when: "gönderi formunu doldurup kaydeder",
      then: "gönderi listede görünür",
    });
  });
  it("Türkçe kipe geçiş (önceki İngilizce, yeni Türkçe ölçütler) tanınır ve görünür yazılır", () => {
    const en = parseAcRecords("- **AC1**: User can add a post\n- **AC2**: Empty title is rejected");
    expect(acLanguage(en)).toBe("en");
    expect(acLanguage(parseAcRecords(spec))).toBe("tr");
    expect(acLanguage([])).toBeUndefined();
    const bc = src("../src/behavior-consent.ts");
    expect(bc).toContain("...(pl && cl && pl !== cl ? { languageShift: true } : {})");
    const gate = src("../src/behavior-consent-gate.ts");
    expect(gate.indexOf("if (set.languageShift) {")).toBeLessThan(gate.indexOf("if (set.changes.length === 0) return true;"));
    expect(gate).toContain("Önceki spec ile bu spec farklı dilde (Türkçe kipe geçiş)");
  });
  it("davranış karşılaştırması Türkçe ölçütlerde değişikliği yakalar, aynı ölçütü değişmemiş sayar", () => {
    const prior = parseAcRecords(spec);
    expect(diffBehaviors(prior, parseAcRecords(spec))).toEqual([]);
    const changed = parseAcRecords(spec.replace("gönderi listede görünür", "gönderi onay bekleyenler listesine düşer"));
    expect(diffBehaviors(prior, changed).length).toBeGreaterThan(0);
  });
});
