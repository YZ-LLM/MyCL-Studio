// Prompt 213 (Ümit'in isteği, 2026-12-09: "Sınıf başına efor ekle"): Ayarlar'da güçlü ve dengeli sınıfın kendi eforu olur. O
// sınıfın modeliyle koşan her çağrı tabanı bu efordan alır (`effortBaseForModel`); iş türü kuralı (`selectEffortForTask`)
// tabanın üstüne aynen uygulanır. Hata analizi ve mahkemede orkestratörün savunması güçlü sınıf eforu seçiliyse onu, değilse
// bugünkü gibi `max` kullanır. Sınıf eforu seçilmemişse (eski ayar dosyaları dahil) her çağrının eforu bugünküyle birebir aynı.
//
// Testler GERÇEK diske değil, MYCL_HOME ile geçici dizine yazar — kullanıcının ~/.mycl dosyasına dokunmaz.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  effortBaseForModel,
  isTierEffort,
  mergeTierEffort,
  persistClaudeCodeFlags,
  readClaudeCodeFlags,
  strongTierEffortOrMax,
  type MyclConfig,
} from "../src/config.js";
import { escalatedModelEffort, resolveRiskReviewer } from "../src/escalation.js";
import { modelForTier, selectEffortForTask } from "../src/model-catalog.js";
import { resolvePlanModel } from "../src/plan-mode.js";
import type { State } from "../src/types.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const STRONG = "claude-opus-4-8";
const BALANCED = "claude-sonnet-4-6";
const CHEAP = "claude-haiku-4-5"; // hiçbir iş sınıfında olmayan model (prompt 214: düşük sınıf ayarı yok)
const TIERS = { strong: STRONG, balanced: BALANCED };
// Not: açık `undefined` varsayılan parametreyi devreye sokar — katmansız durum için `{}` verilir.
const cfg = (
  effort: string | undefined,
  byTier?: Record<string, unknown>,
  tiers: Record<string, string> = TIERS,
): MyclConfig =>
  ({
    selected_models: { model_tiers: tiers },
    claude_code_flags: { effort, ...(byTier ? { effort_by_tier: byTier } : {}) },
  }) as unknown as MyclConfig;
const st = {} as State;
const src = (rel: string) => oneLine(codeText(readFileSync(new URL(rel, import.meta.url), "utf-8")));
const GENERAL = [undefined, "low", "medium", "high", "xhigh", "max", "ultracode"] as const;
const MODELS = [STRONG, BALANCED, CHEAP, "claude-katalog-disi-test", undefined] as const;

describe("(a) çözümleyici: taban çağrının modelinden", () => {
  it("sınıf eforu yoksa taban her model için genel eforun kendisi (alan yok ya da boş nesne)", () => {
    for (const g of GENERAL) {
      for (const m of MODELS) {
        expect(effortBaseForModel(cfg(g), m), `${g}/${m}`).toBe(g);
        expect(effortBaseForModel(cfg(g, {}), m), `${g}/${m} {}`).toBe(g);
      }
    }
  });

  it("güçlü sınıfın modeli + güçlü eforu → güçlü eforu; öteki modeller genel efor", () => {
    const c = cfg("max", { strong: "medium" });
    expect(effortBaseForModel(c, STRONG)).toBe("medium");
    expect(effortBaseForModel(c, BALANCED)).toBe("max");
    expect(effortBaseForModel(c, CHEAP)).toBe("max");
    expect(effortBaseForModel(c, undefined)).toBe("max");
  });

  it("dengeli sınıfın modeli + dengeli eforu → dengeli eforu", () => {
    const c = cfg("high", { balanced: "low" });
    expect(effortBaseForModel(c, BALANCED)).toBe("low");
    expect(effortBaseForModel(c, STRONG)).toBe("high");
  });

  it("ikisi de seçiliyse her sınıfın modeli kendi eforunu alır; düşük sınıfa ve katalog dışı modele dokunulmaz", () => {
    const c = cfg("max", { strong: "medium", balanced: "low" });
    expect(effortBaseForModel(c, STRONG)).toBe("medium");
    expect(effortBaseForModel(c, BALANCED)).toBe("low");
    expect(effortBaseForModel(c, CHEAP)).toBe("max");
    expect(effortBaseForModel(c, "claude-katalog-disi-test")).toBe("max");
  });

  it("iki sınıf aynı modele çözülürse güçlü sınıfın eforu önce gelir; güçlü seçili değilse dengeli", () => {
    const same = { strong: STRONG, balanced: STRONG };
    expect(effortBaseForModel(cfg("max", { strong: "medium", balanced: "low" }, same), STRONG)).toBe("medium");
    expect(effortBaseForModel(cfg("max", { balanced: "low" }, same), STRONG)).toBe("low");
  });

  it("sınıf modeli ayarlanmamışsa katalogdaki varsayılan sınıf modeli eşleşir", () => {
    const c = cfg("max", { strong: "medium", balanced: "low" }, {});
    expect(effortBaseForModel(c, modelForTier("strong").id)).toBe("medium");
    expect(effortBaseForModel(c, modelForTier("balanced").id)).toBe("low");
  });

  it("geçersiz sınıf eforu (ultracode dahil) yok sayılır; genel efor boşsa taban da boş kalır", () => {
    const c = cfg("high", { strong: "ultracode", balanced: "bogus" });
    expect(effortBaseForModel(c, STRONG)).toBe("high");
    expect(effortBaseForModel(c, BALANCED)).toBe("high");
    expect(effortBaseForModel(cfg(undefined, { strong: "low" }), STRONG)).toBe("low");
    expect(effortBaseForModel(cfg(undefined, { strong: "low" }), CHEAP)).toBeUndefined();
    for (const v of ["low", "medium", "high", "xhigh", "max"]) expect(isTierEffort(v), v).toBe(true);
    for (const v of ["ultracode", "", "MAX", undefined, 3, null]) expect(isTierEffort(v), String(v)).toBe(false);
  });
});

describe("(b) iş türü kuralı tabanın üstüne aynen", () => {
  it("dengeli max → kodu yazan ve düzelten fazlar xhigh (genel efor low olsa da)", () => {
    const c = cfg("low", { balanced: "max" });
    for (const d of ["ui-codegen", "db-design", "tdd-codegen", "tdd-fix"]) {
      const me = escalatedModelEffort(st, c, d);
      expect(me.modelId, d).toBe(BALANCED);
      expect(me.effort, d).toBe("xhigh");
    }
    expect(escalatedModelEffort(st, c, "spec").effort).toBe("low"); // güçlü sınıf: genel efor
  });

  it("güçlü max → niyet işi high; güçlü low → hata ayıklama low", () => {
    const cMax = cfg("low", { strong: "max" });
    expect(escalatedModelEffort(st, cMax, "intent")).toMatchObject({ modelId: STRONG, effort: "high" });
    expect(selectEffortForTask("intent", effortBaseForModel(cMax, STRONG))).toBe("high");
    const cLow = cfg("max", { strong: "low" });
    expect(selectEffortForTask("debug", effortBaseForModel(cLow, STRONG))).toBe("low");
    expect(escalatedModelEffort(st, cLow, "spec").effort).toBe("low");
    expect(escalatedModelEffort(st, cLow, "risk-review").effort).toBe("low");
  });

  it("genel ultracode + sınıf eforu: o sınıfın modeli seçilen eforu alır (bilinçli); öteki sınıf ultracode'da kalır", () => {
    const c = cfg("ultracode", { strong: "high" });
    expect(escalatedModelEffort(st, c, "spec").effort).toBe("high");
    expect(escalatedModelEffort(st, c, "tdd-codegen").effort).toBe("ultracode");
  });

  it("Faz 9 inceleyici değişimi eforu değiştirmez (güçlü sınıftan çözülen efor kalır)", () => {
    const c = cfg("max", { strong: "medium", balanced: "low" });
    const r = resolveRiskReviewer(st, c, [], STRONG); // yazar = aday → inceleyici değişir
    expect(r.reason).not.toBe("unchanged");
    expect(r.reviewer.modelId).not.toBe(STRONG);
    expect(r.reviewer.effort).toBe("medium");
    expect(r.reviewer.effort).toBe(escalatedModelEffort(st, c, "risk-review").effort);
  });

  it("plan modu: taban planı yazan modelden", () => {
    const plan = (c: MyclConfig, planModel?: string) =>
      resolvePlanModel({ ...c, selected_models: { ...c.selected_models, ...(planModel ? { plan_model: planModel } : {}) } });
    expect(plan(cfg("max"))).toMatchObject({ modelId: BALANCED, effort: "high", source: "auto" }); // bugünkü gibi
    expect(plan(cfg("max", { balanced: "low" }))).toMatchObject({ modelId: BALANCED, effort: "low", source: "auto" });
    expect(plan(cfg("max", { strong: "medium" }), STRONG)).toMatchObject({ modelId: STRONG, effort: "medium", source: "settings" });
    expect(plan(cfg("max", { strong: "medium" }), "claude-fable-5")).toMatchObject({ effort: "max", source: "settings" });
  });
});

describe("(c) sabit max yazan iki yer", () => {
  it("güçlü sınıf eforu seçiliyse o, seçili değilse max (genel efor ve dengeli efor etkilemez)", () => {
    expect(strongTierEffortOrMax(cfg("low"))).toBe("max");
    expect(strongTierEffortOrMax(cfg("low", { strong: "medium" }))).toBe("medium");
    expect(strongTierEffortOrMax(cfg("low", { balanced: "medium" }))).toBe("max");
    expect(strongTierEffortOrMax(cfg("low", { strong: "ultracode" }))).toBe("max");
    expect(strongTierEffortOrMax({} as MyclConfig)).toBe("max");
  });

  it("hata analizi ve orkestratörün savunması kuralı kullanır; müfettişin kendi sabit max'ı aynen", () => {
    const ea = src("../src/error-analysis.ts");
    expect(ea).toContain("effort: strongTierEffortOrMax(config),");
    expect(ea).not.toContain('effort: "max"');
    const insp = src("../src/inspector.ts");
    expect(insp.split("effort: strongTierEffortOrMax(config),").length - 1).toBe(1);
    expect(insp.split('effort: "max",').length - 1).toBe(2);
  });
});

describe("(d) genel eforu doğrudan okuyan yalnız çözümleyici ve Ayarlar okuma olayı", () => {
  // Gerçek sözdizim ağacıyla taranır (açıklamalar ağaçta yoktur). `codeText` düzenli ifade değişmezlerini tanımaz:
  // `claude-api.ts`'teki `[’']` sınıfı onu dize kipine sokup bir açıklamayı kod saydırıyordu (CI 48342932170).
  it("kaynak taraması", async () => {
    const mod = await import("typescript");
    const ts = ((mod as { default?: typeof mod }).default ?? mod) as typeof import("typescript");
    type TsNode = import("typescript").Node;
    const root = fileURLToPath(new URL("../src/", import.meta.url));
    const files: string[] = [];
    const walk = (d: string): void => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith(".ts")) files.push(p);
      }
    };
    walk(root);
    // Okunan nesne genel ayar bayrakları mı: `…claude_code_flags` ya da `flags` (readClaudeCodeFlags sonucu).
    const isFlags = (e: TsNode, sf: import("typescript").SourceFile): boolean =>
      /(^|\.)(claude_code_flags|flags)$/.test(e.getText(sf).replace(/[?!\s]/g, ""));
    const enclosing = (n: TsNode): string => {
      for (let c: TsNode | undefined = n.parent; c; c = c.parent) {
        if ((ts.isFunctionDeclaration(c) || ts.isMethodDeclaration(c)) && c.name && ts.isIdentifier(c.name)) return c.name.text;
      }
      return "(üst düzey)";
    };
    const hits: Record<string, string[]> = {};
    for (const p of files) {
      const text = readFileSync(p, "utf-8");
      if (!text.includes("effort")) continue;
      const sf = ts.createSourceFile(p, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
      const found: string[] = [];
      const visit = (n: TsNode): void => {
        if (ts.isPropertyAccessExpression(n) && n.name.text === "effort" && isFlags(n.expression, sf)) found.push(enclosing(n));
        if (
          ts.isElementAccessExpression(n) &&
          ts.isStringLiteralLike(n.argumentExpression) &&
          n.argumentExpression.text === "effort" &&
          isFlags(n.expression, sf)
        ) {
          found.push(enclosing(n));
        }
        if (
          ts.isVariableDeclaration(n) &&
          n.initializer &&
          ts.isObjectBindingPattern(n.name) &&
          isFlags(n.initializer, sf) &&
          n.name.elements.some((el) => (el.propertyName ?? el.name).getText(sf) === "effort")
        ) {
          found.push(enclosing(n));
        }
        ts.forEachChild(n, visit);
      };
      visit(sf);
      if (found.length > 0) hits[relative(root, p)] = found;
    }
    expect(hits).toEqual({ "config.ts": ["effortBaseForModel"], "index.ts": ["handleReadSelectedModels"] });
    const idx = src("../src/index.ts");
    const reader = idx.slice(idx.indexOf("async function handleReadSelectedModels("), idx.indexOf("async function handleCommandDirect("));
    expect(reader).toContain('effort: flags.effort ?? "max",');
  }, 30_000);
});

describe("(e) eski ayar dosyası (alan yok) bugünkü sonuçları verir", () => {
  let dir = "";
  let prevHome: string | undefined;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-tier-effort-"));
    prevHome = process.env.MYCL_HOME;
    process.env.MYCL_HOME = dir;
  });
  afterEach(async () => {
    if (prevHome === undefined) delete process.env.MYCL_HOME;
    else process.env.MYCL_HOME = prevHome;
    await rm(dir, { recursive: true, force: true });
  });

  it("dosyadan okunan eski bayraklarla taban genel efor, sabit yerler max", async () => {
    await writeFile(join(dir, "config.json"), JSON.stringify({ claude_code_flags: { effort: "high" } }), "utf-8");
    const flags = await readClaudeCodeFlags();
    expect(flags.effort_by_tier).toBeUndefined();
    const c = { claude_code_flags: flags, selected_models: { model_tiers: TIERS } };
    for (const m of MODELS) expect(effortBaseForModel(c, m), String(m)).toBe("high");
    expect(strongTierEffortOrMax(c)).toBe("max");
  });

  it("faz eforları bugünkü tabloyla birebir (alan yok ya da boş nesne)", () => {
    const today: Record<string, Record<string, string>> = {
      max: { spec: "max", briefing: "max", "tdd-codegen": "xhigh", "risk-review": "xhigh", intent: "high" },
      medium: { spec: "medium", briefing: "medium", "tdd-codegen": "medium", "risk-review": "medium", intent: "medium" },
      ultracode: { spec: "ultracode", briefing: "ultracode", "tdd-codegen": "ultracode", "risk-review": "ultracode", intent: "high" },
    };
    for (const [g, row] of Object.entries(today)) {
      for (const [d, want] of Object.entries(row)) {
        expect(escalatedModelEffort(st, cfg(g), d).effort, `${g}/${d}`).toBe(want);
        expect(escalatedModelEffort(st, cfg(g, {}), d).effort, `${g}/${d} {}`).toBe(want);
      }
    }
    expect(escalatedModelEffort(st, cfg(undefined), "tdd-codegen").effort).toBe("xhigh"); // boş genel efor → max tabanı
  });
});

describe("(f) kaydetme ve okuma", () => {
  it("birleştirme kuralı: geçerli değer yazılır, boş metin temizler, geçersiz değer yazılmaz", () => {
    expect(mergeTierEffort(undefined, { strong: "high" })).toEqual({ strong: "high" });
    expect(mergeTierEffort({ balanced: "medium" }, { strong: "max" })).toEqual({ strong: "max", balanced: "medium" });
    expect(mergeTierEffort({ strong: "high", balanced: "low" }, { strong: "" })).toEqual({ balanced: "low" });
    expect(mergeTierEffort({ strong: "high" }, { strong: "" })).toBeUndefined();
    expect(mergeTierEffort({ strong: "high" }, { strong: "ultracode", balanced: "bogus" })).toEqual({ strong: "high" });
    expect(mergeTierEffort(undefined, { strong: "ultracode" })).toBeUndefined();
    expect(mergeTierEffort({ strong: "high" }, {})).toEqual({ strong: "high" });
    expect(mergeTierEffort(undefined, { cheap: "low" } as Record<string, unknown>)).toBeUndefined(); // düşük sınıf anahtarı yok sayılır
  });

  describe("ayar dosyası", () => {
    let dir = "";
    let prevHome: string | undefined;
    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), "mycl-tier-effort-"));
      prevHome = process.env.MYCL_HOME;
      process.env.MYCL_HOME = dir;
    });
    afterEach(async () => {
      if (prevHome === undefined) delete process.env.MYCL_HOME;
      else process.env.MYCL_HOME = prevHome;
      await rm(dir, { recursive: true, force: true });
    });

    it("yazılır, okunur; boş metinle temizlenince alan dosyadan düşer, genel efor kalır", async () => {
      await persistClaudeCodeFlags({ effort: "max", effort_by_tier: mergeTierEffort(undefined, { strong: "medium", balanced: "bogus" }) });
      expect((await readClaudeCodeFlags()).effort_by_tier).toEqual({ strong: "medium" });
      await persistClaudeCodeFlags({ effort_by_tier: mergeTierEffort((await readClaudeCodeFlags()).effort_by_tier, { strong: "" }) });
      const flags = await readClaudeCodeFlags();
      expect(flags.effort_by_tier).toBeUndefined();
      expect(flags.effort).toBe("max");
      expect(await readFile(join(dir, "config.json"), "utf-8")).not.toContain("effort_by_tier");
    });
  });

  it("kablolama: kaydetme sınıf eforunu modellerden ayırır ve kuralla yazar; okuma olayı taşır; arayüz gönderir", () => {
    const idx = src("../src/index.ts");
    expect(idx).toContain("const { effort, backends, design_workflow, agent_teams_optin, cache_ttl, tier_effort, ...rest } = payload;");
    expect(idx).toContain("flagsPatch.effort_by_tier = mergeTierEffort((await readClaudeCodeFlags()).effort_by_tier, tier_effort);");
    expect(idx).toContain("tier_effort: flags.effort_by_tier ?? {},");
    const app = src("../../src/App.tsx");
    expect(app).toContain("...(opts?.tierEffort ? { tier_effort: opts.tierEffort } : {}),");
    expect(app).toContain("setCurrentTierEffort(ev.data.tier_effort ?? {});");
    const settings = src("../../src/components/Settings.tsx");
    expect(settings).toContain('tierEffort: { strong: tierEffortSel.strong ?? "", balanced: tierEffortSel.balanced ?? "" },');
    expect(settings).toContain('<option value="">(genel efor)</option>');
    expect(settings).toContain("setTierEffortSel(currentTierEffort ?? {});");
  });
});
