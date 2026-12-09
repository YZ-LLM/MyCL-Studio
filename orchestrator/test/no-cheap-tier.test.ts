// Prompt 214 (Ümit'in kararı, 2026-12-09: "gerek yok. düşük model kullanmasın mycl. dengeli ve güçlü yeter."):
// düşük sınıf ayarı kalktı; MyCL kendiliğinden hiçbir işi düşük sınıf modelle koşturmaz. Çeviri ve ilgi işleri dengeli
// sınıfın modeline geçti. Model SINIFLANDIRMASI (katalogdaki Haiku 4.5 girdisi, keşif, Faz 9 alt sınırı) aynen kalır;
// kullanıcının kendi seçtiği modele karışılmaz.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadConfig,
  orchestratorModelId,
  persistSelectedModels,
  readSelectedModels,
  relevanceModelId,
  resolveSelectedModels,
  subagentModelId,
  type ConfigFile,
  type MyclConfig,
  type SelectedModels,
  type SubagentRole,
} from "../src/config.js";
import { describeModel, findModel, modelForTier, selectModelForTask, TASK_RELEVANCE, type TaskKind } from "../src/model-catalog.js";
import { resolvePlanModel } from "../src/plan-mode.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const BALANCED_DEFAULT = modelForTier("balanced", undefined).id;

describe("(a) çevirmen modeli dengeli sınıfın modeli", () => {
  it("sınıf seçilmemişse katalogdaki dengeli varsayılan; kayıtlı claude-haiku-4-5 okunmaz", () => {
    const sel = resolveSelectedModels({ selected_models: { translator: "claude-haiku-4-5", main: "claude-opus-5" } } as ConfigFile);
    expect(sel.translator).toBe(BALANCED_DEFAULT);
    expect(findModel(sel.translator)?.tier).toBe("balanced");
  });

  it("dengeli sınıf seçiliyse o model; kayıtlı çevirmen değeri yine okunmaz", () => {
    const sel = resolveSelectedModels({
      selected_models: { translator: "claude-haiku-4-5", main: "claude-opus-5", model_tiers: { balanced: "claude-sonnet-4-6" } },
    } as ConfigFile);
    expect(sel.translator).toBe("claude-sonnet-4-6");
  });

  it("güçlü sınıf seçimi çevirmeni değiştirmez (çeviri dengeli satırda)", () => {
    const sel = resolveSelectedModels({
      selected_models: { main: "claude-opus-5", model_tiers: { strong: "claude-opus-4-8" } },
    } as ConfigFile);
    expect(sel.translator).toBe(BALANCED_DEFAULT);
  });
});

describe("(b) ilgi modeli: ayar doluysa o, boşsa dengeli sınıf; çevirmen alanı sonucu değiştirmez", () => {
  const base: SelectedModels = { translator: "claude-haiku-4-5", main: "claude-opus-5" };

  it("boş → dengeli sınıfın modeli (seçiliyse o, değilse katalog varsayılanı)", () => {
    expect(relevanceModelId(base)).toBe(BALANCED_DEFAULT);
    expect(relevanceModelId({ ...base, model_tiers: { balanced: "claude-sonnet-4-6" } })).toBe("claude-sonnet-4-6");
  });

  it("dolu → o değer, bugünkü gibi (kullanıcının seçtiği düşük model de aynen)", () => {
    expect(relevanceModelId({ ...base, relevance: "claude-haiku-4-5" })).toBe("claude-haiku-4-5");
  });

  it("kayıtlı çevirmen değeri sonucu değiştirmez", () => {
    for (const translator of ["claude-haiku-4-5", "claude-opus-5", ""]) {
      expect(relevanceModelId({ ...base, translator }), translator).toBe(BALANCED_DEFAULT);
    }
  });
});

describe("(c) eski ayar dosyasındaki düşük sınıf alanı", () => {
  let dir = "";
  let prevHome: string | undefined;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-no-cheap-"));
    prevHome = process.env.MYCL_HOME;
    process.env.MYCL_HOME = dir;
  });
  afterEach(async () => {
    if (prevHome === undefined) delete process.env.MYCL_HOME;
    else process.env.MYCL_HOME = prevHome;
    await rm(dir, { recursive: true, force: true });
  });

  const OLD = {
    translator: "claude-haiku-4-5",
    main: "claude-opus-5",
    model_tiers: { strong: "claude-opus-4-8", balanced: "claude-sonnet-4-6", cheap: "claude-haiku-4-5" },
  };
  const TWO = { strong: "claude-opus-4-8", balanced: "claude-sonnet-4-6" };

  it("yükleme hata vermez; çalışma anındaki nesnede düşük sınıf alanı yok", async () => {
    await writeFile(join(dir, "config.json"), JSON.stringify({ selected_models: OLD }));
    const c = await loadConfig();
    expect(c.selected_models.model_tiers).toEqual(TWO);
    expect(c.selected_models.translator).toBe("claude-sonnet-4-6");
    expect(c.selected_models.main).toBe("claude-opus-5");
  });

  it("kaydetme yalnız güçlü ve dengeli sınıfı yazar (yükte gelen de, dosyada kalan da düşer)", async () => {
    await persistSelectedModels(OLD as SelectedModels);
    expect((await readSelectedModels())?.model_tiers).toEqual(TWO);
    await writeFile(join(dir, "config.json"), JSON.stringify({ selected_models: OLD }));
    await persistSelectedModels({ main: "claude-opus-5" } as SelectedModels);
    expect((await readSelectedModels())?.model_tiers).toEqual(TWO);
  });
});

describe("(d) varsayılan ayarla (yalnız ana model) hiçbir yol düşük sınıf modele çözülmez", () => {
  const sel = resolveSelectedModels({ selected_models: { main: "claude-opus-5" } } as ConfigFile);
  const config = { selected_models: sel, claude_code_flags: { effort: "max", betas: [] }, features: {} } as unknown as MyclConfig;
  const ROLES: SubagentRole[] = ["architect", "ux", "security", "data", "synthesizer", "hypothesis", "verifier"];
  const low = (id: string): boolean => describeModel(id).tier === "cheap";

  it("her iş türü", () => {
    for (const k of Object.keys(TASK_RELEVANCE) as TaskKind[]) {
      expect(low(selectModelForTask(k, sel.model_tiers).modelId), k).toBe(false);
    }
  });

  it("her alt ajan rolü", () => {
    for (const r of ROLES) expect(low(subagentModelId(sel, r)), r).toBe(false);
  });

  it("çevirmen, ilgi, orkestratör ajanı, plan kipi", () => {
    expect(low(sel.translator)).toBe(false);
    expect(low(relevanceModelId(sel))).toBe(false);
    expect(low(orchestratorModelId(sel))).toBe(false);
    expect(low(resolvePlanModel(config).modelId)).toBe(false);
  });
});

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const ORCH_SRC = fileURLToPath(new URL("../src/", import.meta.url));
const APP_SRC = fileURLToPath(new URL("../../src/", import.meta.url));
const TEST_DIR = fileURLToPath(new URL("./", import.meta.url));
const listFiles = (d: string, exts: readonly string[]): string[] => {
  const out: string[] = [];
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) out.push(...listFiles(p, exts));
    else if (exts.some((e) => p.endsWith(e))) out.push(p);
  }
  return out;
};
const loadTs = async (): Promise<typeof import("typescript")> => {
  const mod = await import("typescript");
  return ((mod as { default?: typeof mod }).default ?? mod) as typeof import("typescript");
};

describe("(e) koruma: düşük model kimliği yalnız katalog girdisinde; eski çevirmen sabitinin adı hiçbir yerde", () => {
  it("`claude-haiku` dizeleri yalnız MODEL_CATALOG içinde (sözdizim ağacı; açıklamalar sayılmaz)", async () => {
    const ts = await loadTs();
    type TsNode = import("typescript").Node;
    const inCatalog = (n: TsNode): boolean => {
      for (let c: TsNode | undefined = n.parent; c; c = c.parent) {
        if (ts.isVariableDeclaration(c) && ts.isIdentifier(c.name) && c.name.text === "MODEL_CATALOG") return true;
      }
      return false;
    };
    const hits: string[] = [];
    for (const p of [...listFiles(ORCH_SRC, [".ts"]), ...listFiles(APP_SRC, [".ts", ".tsx"])]) {
      if (/\.test\.tsx?$/.test(p)) continue;
      const text = readFileSync(p, "utf-8");
      if (!text.includes("claude-haiku")) continue;
      const kind = p.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
      const sf = ts.createSourceFile(p, text, ts.ScriptTarget.Latest, true, kind);
      const visit = (n: TsNode): void => {
        const isText =
          ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n) || ts.isJsxText(n);
        if (isText && n.text.includes("claude-haiku")) hits.push(`${relative(REPO, p)}${inCatalog(n) ? " (katalog)" : ""}: ${n.text}`);
        ts.forEachChild(n, visit);
      };
      visit(sf);
    }
    expect(hits).toEqual(["orchestrator/src/model-catalog.ts (katalog): claude-haiku-4-5"]);
  }, 30_000);

  it("eski çevirmen sabitinin adı kaynakta, ön yüzde ve testlerde geçmez (açıklamalar dahil)", () => {
    const NAME = ["TRANSLATOR", "MODEL"].join("_"); // bu dosya kendini yakalamasın
    const files = [...listFiles(ORCH_SRC, [".ts"]), ...listFiles(APP_SRC, [".ts", ".tsx"]), ...listFiles(TEST_DIR, [".ts"])];
    expect(files.filter((p) => readFileSync(p, "utf-8").includes(NAME)).map((p) => relative(REPO, p))).toEqual([]);
  });
});

describe("(f) kablolama: Ayarlar iki sınıf satırı ve yeni kilitli çevirmen metni gösterir; olay tipi iki sınıf taşır", () => {
  it("sözdizim ağacı", async () => {
    const ts = await loadTs();
    type TsNode = import("typescript").Node;
    const settingsPath = join(APP_SRC, "components/Settings.tsx");
    const sf = ts.createSourceFile(settingsPath, readFileSync(settingsPath, "utf-8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const tierArrays: string[][] = [];
    const strings: string[] = [];
    const jsxTexts: string[] = [];
    const visit = (n: TsNode): void => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "map") {
        let obj: TsNode = n.expression.expression;
        while (ts.isParenthesizedExpression(obj) || ts.isAsExpression(obj)) obj = obj.expression;
        if (ts.isArrayLiteralExpression(obj) && obj.elements.every((e) => ts.isStringLiteral(e))) {
          const vals = obj.elements.map((e) => (e as import("typescript").StringLiteral).text);
          if (vals.includes("strong")) tierArrays.push(vals);
        }
      }
      if (ts.isStringLiteralLike(n)) strings.push(n.text);
      if (ts.isJsxText(n)) jsxTexts.push(n.text.replace(/\s+/g, " ").trim());
      ts.forEachChild(n, visit);
    };
    visit(sf);
    expect(tierArrays).toEqual([["strong", "balanced"]]);
    expect(strings).not.toContain("cheap");
    expect(jsxTexts).toContain("🔒 Sabit — dengeli sınıfın modeli (otomatik, değiştirilemez)");
    expect(strings).toContain("Çeviri dengeli sınıfın modeliyle yapılır. Değiştirilemez.");
    expect(strings.filter((s) => s.includes("hızlı/ucuz"))).toEqual([]);

    const eventsPath = join(APP_SRC, "types/events.ts");
    const ev = ts.createSourceFile(eventsPath, readFileSync(eventsPath, "utf-8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const members: string[] = [];
    ts.forEachChild(ev, (n) => {
      if (ts.isInterfaceDeclaration(n) && n.name.text === "ModelTiers") {
        for (const m of n.members) if (m.name && ts.isIdentifier(m.name)) members.push(m.name.text);
      }
    });
    expect(members).toEqual(["strong", "balanced"]);
  }, 30_000);

  it("okuma olayı çevirmen alanında kayıtlı değeri değil çalışma anındaki modeli taşır (çevirmen panelinin etiketi)", () => {
    const idx = oneLine(codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8")));
    const reader = idx.slice(idx.indexOf("async function handleReadSelectedModels("), idx.indexOf("async function handleCommandDirect("));
    expect(reader).toContain('selected: sel ? { ...sel, translator: selectModelForTask("translation", sel.model_tiers).modelId } : null,');
  });
});
