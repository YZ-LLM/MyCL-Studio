// code-map — kod haritası (ilk sürüm, sade: yalnız DOSYA ve SENARYO kaydı). Kayıt doğrulaması (bağlamalar kaynak
// değerleriyle birebir geri çıkıyor), faz kapısı koşulu, başka boş projede arama + yerleştirme (üzerine yazmaz, proje
// dışına ve gizli yola yazmaz), harita boşken / isabet yokken bugünkü akış, stack süzgeci.
//
// Gerçek `claude` çağrılmaz: ilgililik puanlaması ve bağlama değeri çağrısı taklit edilir. `MYCL_HOME` geçici klasöre
// yönlendirilir (gerçek ~/.mycl'e dokunulmaz).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { scoreCliMock, runCliMock, chatMock } = vi.hoisted(() => ({
  scoreCliMock: vi.fn(),
  runCliMock: vi.fn(),
  chatMock: vi.fn(),
}));
vi.mock("../src/relevance/classifier.js", async (orig) => ({
  ...(await orig<typeof import("../src/relevance/classifier.js")>()),
  scoreChunksViaCli: scoreCliMock,
}));
vi.mock("../src/subscription-mode.js", () => ({ isSubscriptionMode: () => true, noteSubscriptionSkipOnce: vi.fn() }));
vi.mock("../src/cli-run.js", () => ({ runClaudeCli: runCliMock }));
vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: chatMock,
}));
vi.mock("../src/logger.js", () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import {
  codeMapLanguageFilter,
  countCodeMapUse,
  scenarioIdAfterRemoval,
  isLintConfigPath,
  LINT_CONFIG_SKIP_REASON,
  CODE_MAP_REPORT_INSTRUCTION,
  refreshCodeMapAtPipelineEnd,
  skippedLintConfigLine,
  mandatoryTemplateSections,
  templateReviewLine,
  lockedBindings,
  pinLockedValues,
  parseCodeMapReport,
  removeUnusedPlaced,
  UNPLACE_CHANGED_REASON,
  selectUnplaceable,
  latestScenarios,
  listRecords,
  needsRefresh,
  rankHits,
  usageCount,
  placeScenarioFiles,
  placeableScenarios,
  prepareFromCodeMap,
  recordCodeMapAfterGate,
  renderTemplate,
  type FileRecord,
  type ScenarioRecord,
} from "../src/code-map.js";
import type { MyclConfig } from "../src/config.js";
import { templatePath } from "../src/phase-registry.js";
import type { State } from "../src/types.js";

const config = {
  selected_models: { translator: "claude-haiku-4-5", main: "m", model_tiers: undefined },
  api_keys: { translator: "", main: "" },
  agent_backends: { orchestrator: "cli", translator: "cli", main: "cli" },
} as unknown as MyclConfig;

let home: string;
let proj: string;
const origHome = process.env.MYCL_HOME;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "mycl-codemap-home-"));
  proj = await mkdtemp(join(tmpdir(), "mycl-codemap-proj-"));
  process.env.MYCL_HOME = home;
  scoreCliMock.mockReset();
  runCliMock.mockReset();
  chatMock.mockClear();
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true }).catch(() => {});
  await rm(proj, { recursive: true, force: true }).catch(() => {});
  if (origHome === undefined) delete process.env.MYCL_HOME;
  else process.env.MYCL_HOME = origHome;
});

function state(root = proj, stack = "node-npm"): State {
  return { project_root: root, stack, iteration_count: 1, intent_summary: "todo list" } as unknown as State;
}

const TODO_STORE = [
  "const TODO_KEY = 'todos';",
  "export function loadTodos() {",
  "  return JSON.parse(localStorage.getItem(TODO_KEY) || '[]');",
  "}",
  "",
].join("\n");
const TODO_VIEW = "import { loadTodos } from './todoStore.js';\nexport const title = 'My Todos';\n";

/** Ajanın iş sonu metni: serbest metin + son code_map bloğu. */
function agentText(report: unknown): string {
  return `Done. All tests pass.\n\n${JSON.stringify({ kind: "code_map", ...(report as object) })}`;
}

const BINDINGS = [
  { name: "entity", description: "item noun (lowercase)", value: "todo" },
  { name: "Entity", description: "item noun (capitalised)", value: "Todo" },
  { name: "storageKey", description: "localStorage key", value: "todos" },
];
const SCENARIO = {
  name: "Persist list in browser",
  description: "Loads and shows items stored in localStorage",
  acceptance_criteria: ["AC1"],
  files: ["src/todoStore.js", "src/todoView.js"],
  bindings: BINDINGS,
};

async function seedFiles(root: string): Promise<void> {
  await mkdir(join(root, "src"), { recursive: true });
  await writeFile(join(root, "src", "todoStore.js"), TODO_STORE);
  await writeFile(join(root, "src", "todoView.js"), TODO_VIEW);
}

/** Kaynak projede (A) kayıt al. */
async function seedMapFromProjectA(phase = 5, stack = "node-npm", name = SCENARIO.name): Promise<void> {
  const a = await mkdtemp(join(tmpdir(), "mycl-codemap-A-"));
  try {
    await seedFiles(a);
    await recordCodeMapAfterGate({
      state: state(a, stack),
      phase,
      gatePassed: true,
      gatesPassed: [`phase-${phase}-complete`],
      agentText: agentText({ frameworks: ["react"], scenarios: [{ ...SCENARIO, name }] }),
    });
  } finally {
    await rm(a, { recursive: true, force: true });
  }
}

const hit = async (_m: string, _i: string, chunks: Array<{ id: string }>) => chunks.map((c) => ({ ...c, score: 9, reason: "x" }));
/** Prompt 104: yerleştirilen içeriğin özeti (PlacedFile.sha256). */
const shaOf = (t: string) => createHash("sha256").update(t).digest("hex");
const STUB = "export {};\n";

const miss = async (_m: string, _i: string, chunks: Array<{ id: string }>) => chunks.map((c) => ({ ...c, score: 2, reason: "x" }));
const bindingReply = {
  ok: true,
  text: JSON.stringify({ kind: "binding_values", values: { entity: "task", Entity: "Task", storageKey: "tasks" } }),
  toolUses: [],
  turns: 1,
};

describe("kayıt — senaryo, dosyaları ve bağlamalarıyla", () => {
  it("bildirimdeki senaryo dosyaları + tek bağlama listesiyle kayda dönüşüyor; dosyalar kaynak değerleriyle BİREBİR geri çıkıyor", async () => {
    await seedFiles(proj);
    const out = await recordCodeMapAfterGate({
      state: state(),
      phase: 5,
      gatePassed: true,
      gatesPassed: ["phase-5-complete: dev server ready"],
      agentText: agentText({ frameworks: ["react"], scenarios: [SCENARIO] }),
    });
    expect(out.rejected).toEqual([]);
    expect(out.recorded).toHaveLength(3); // 2 dosya + 1 senaryo
    const all = await listRecords();
    const scen = all.find((r) => r.level === "scenario") as ScenarioRecord;
    expect(scen.files).toHaveLength(2);
    expect(scen.bindings.map((b) => b.name)).toEqual(["entity", "Entity", "storageKey"]);
    expect(scen.acceptance_criteria).toEqual(["AC1"]);
    expect(scen.provenance.gates_passed).toEqual(["phase-5-complete: dev server ready"]);
    const values = Object.fromEntries(scen.bindings.map((b) => [b.name, b.source_value]));
    // Sıra korunur: senaryodaki ilk dosya store.
    const store = all.find((r) => r.id === scen.files[0]) as FileRecord;
    expect(renderTemplate(store.template, values)).toBe(TODO_STORE);
    expect(renderTemplate(store.path_template, values)).toBe("src/todoStore.js");
    expect(store.path_template).toBe("src/{{mycl:entity}}Store.js");
  });

  it("doğal dille yazılan bağlama adı düzeltilir ('tasks endpoint' → tasks_endpoint); senaryo kaydedilir", async () => {
    await seedFiles(proj);
    const out = await recordCodeMapAfterGate({
      state: state(),
      phase: 5,
      gatePassed: true,
      gatesPassed: ["g"],
      agentText: agentText({
        scenarios: [{ ...SCENARIO, bindings: [{ name: "tasks endpoint", description: "list key", value: "todos" }, { name: "entity", description: "noun", value: "todo" }] }],
      }),
    });
    expect(out.rejected).toEqual([]);
    const scen = (await listRecords()).find((r) => r.level === "scenario") as ScenarioRecord;
    expect(scen.bindings.map((b) => b.name)).toEqual(["tasks_endpoint", "entity"]);
  });

  it("değeri dosyada geçmeyen bağlama atılır, senaryo kalan bağlamalarla kaydedilir, atılan ad iletide (koşu 31)", async () => {
    await seedFiles(proj);
    const out = await recordCodeMapAfterGate({
      state: state(),
      phase: 5,
      gatePassed: true,
      gatesPassed: ["g"],
      agentText: agentText({
        scenarios: [{ ...SCENARIO, bindings: [...SCENARIO.bindings, { name: "route", description: "endpoint", value: "PATCH /api/tasks/:id" }] }],
      }),
    });
    expect(out.rejected).toEqual([]);
    expect(out.dropped_bindings).toEqual([{ key: SCENARIO.name, names: ["route"] }]);
    const scen = (await listRecords()).find((r) => r.level === "scenario") as ScenarioRecord;
    expect(scen.bindings.map((b) => b.name)).toEqual(["entity", "Entity", "storageKey"]);
  });

  it("kapı geçmeden de kayıt alınıyor ve kayıt kapının geçmediğini söylüyor", async () => {
    await seedFiles(proj);
    const out = await recordCodeMapAfterGate({ state: state(), phase: 8, gatePassed: false, gatesPassed: [], agentText: agentText({ scenarios: [SCENARIO] }) });
    expect(out.recorded).toHaveLength(3);
    const scen = (await listRecords()).find((r) => r.level === "scenario") as ScenarioRecord;
    expect(scen.provenance.gate_passed).toBe(false);
  });

  it("güvensiz yol ve gizli dosya reddediliyor, nedeni yazılıyor; geçerli dosya yine kaydediliyor", async () => {
    await seedFiles(proj);
    await writeFile(join(proj, ".env"), "SECRET=1\n");
    await writeFile(join(proj, "src", "key.js"), "export const k = 'sk-ant-abcdefghijklmnop';\n");
    const out = await recordCodeMapAfterGate({
      state: state(),
      phase: 5,
      gatePassed: true,
      gatesPassed: ["g"],
      agentText: agentText({ scenarios: [{ ...SCENARIO, files: ["src/todoStore.js", ".env", "../outside.js", "CLAUDE.md", "src/key.js"] }] }),
    });
    const reasons = out.rejected.map((r) => `${r.key} → ${r.reason}`).join("\n");
    expect(reasons).toMatch(/\.env → güvensiz ya da gizli/);
    expect(reasons).toMatch(/\.\.\/outside\.js → güvensiz ya da gizli/);
    expect(reasons).toMatch(/CLAUDE\.md → güvensiz ya da gizli/);
    expect(reasons).toMatch(/key\.js → .*gizli bilgi kayda girmez/);
    expect(out.recorded).toHaveLength(2); // store + senaryo
  });

  it("ajan bildirim yapmadıysa kayıt yok ve bu görünür yazılıyor", async () => {
    const out = await recordCodeMapAfterGate({ state: state(), phase: 5, gatePassed: true, gatesPassed: ["g"], agentText: "Done." });
    expect(out.noReport).toBe(true);
    expect(chatMock.mock.calls.some((c) => String(c[1]).includes("iş sonu bildirimini (code_map) yapmadı"))).toBe(true);
  });

  it("açılışta stack 'unknown', kayıt anında bildirim dosyası var → kayıt gerçek stack ile yazılır", async () => {
    await seedFiles(proj);
    await writeFile(join(proj, "package.json"), JSON.stringify({ name: "x" }));
    const out = await recordCodeMapAfterGate({ state: state(proj, "unknown"), phase: 5, gatePassed: true, gatesPassed: ["g"], agentText: agentText({ scenarios: [SCENARIO] }) });
    expect(out.recorded.length).toBeGreaterThan(0);
    expect((await listRecords()).every((r) => r.stack === "node-npm")).toBe(true);
  });
});

describe("kullanım sayısı ve seçim sırası", () => {
  it("yerleştirilen senaryonun sayısı kapı geçince 1 artıyor (aynı projede ikinci kez değil), geçmezse artmıyor", async () => {
    await seedMapFromProjectA();
    scoreCliMock.mockImplementation(hit);
    runCliMock.mockResolvedValue(bindingReply);
    const res = await prepareFromCodeMap(state(), config, 5, "A task list stored in the browser");
    expect(res.scenarioId).toBeDefined();
    expect(await countCodeMapUse(state(), 5, res.scenarioId, false)).toBe(false);
    expect(await usageCount(res.scenarioId!)).toBe(0);
    expect(await countCodeMapUse(state(), 5, res.scenarioId, true)).toBe(true);
    expect(await usageCount(res.scenarioId!)).toBe(1);
    expect(await countCodeMapUse(state(), 5, res.scenarioId, true)).toBe(false); // aynı proje + faz: bir kez
    expect(await usageCount(res.scenarioId!)).toBe(1);
    // Kayıt dosyası değişmedi (sayı ayrı dosyada).
    const rec = (await listRecords()).find((r) => r.id === res.scenarioId) as ScenarioRecord;
    expect(rec).not.toHaveProperty("uses");
  });

  it("eşit puanda: önce kapısı geçmiş, sonra kullanımı çok olan, sonra tarihi yeni olan", () => {
    const mk = (id: string, gate: boolean | undefined, created: number) =>
      ({ id, level: "scenario", provenance: { gate_passed: gate, created_at: created } }) as unknown as ScenarioRecord;
    const ranked = rankHits([
      { record: mk("fail-new", false, 300), score: 9, uses: 9 },
      { record: mk("pass-old-few", true, 100), score: 9, uses: 1 },
      { record: mk("pass-new-few", true, 200), score: 9, uses: 1 },
      { record: mk("pass-many", true, 50), score: 9, uses: 5 },
      { record: mk("legacy", undefined, 10), score: 9, uses: 0 }, // eski kayıt: kapı geçti sayılır
      { record: mk("higher-score", false, 1), score: 10, uses: 0 },
    ]);
    expect(ranked.map((h) => h.record.id)).toEqual(["higher-score", "pass-many", "pass-new-few", "pass-old-few", "legacy", "fail-new"]);
  });

  it("aynı projenin aynı senaryosunda kapısı geçmemiş yeni kayıt, kapısı geçmiş eskisini gizlemez", () => {
    const mk = (id: string, gate: boolean, created: number) =>
      ({ id, level: "scenario", name: "X", stack: "node-npm", provenance: { project_root_sha: "p", phase: 5, gate_passed: gate, created_at: created } }) as unknown as ScenarioRecord;
    expect(latestScenarios([mk("pass-old", true, 1), mk("fail-new", false, 2)]).map((r) => r.id)).toEqual(["pass-old"]);
    expect(latestScenarios([mk("pass-old", true, 1), mk("pass-new", true, 3), mk("fail-new", false, 4)]).map((r) => r.id)).toEqual(["pass-new"]);
    expect(latestScenarios([mk("fail-old", false, 1), mk("fail-new", false, 2)]).map((r) => r.id)).toEqual(["fail-new"]);
  });

  it("aynı senaryo ikinci kez kaydedilince iki kayıt da duruyor, yenisi seçiliyor", async () => {
    const a = await mkdtemp(join(tmpdir(), "mycl-codemap-A-"));
    try {
      await seedFiles(a);
      const rec = () => recordCodeMapAfterGate({ state: state(a), phase: 5, gatePassed: true, gatesPassed: ["g"], agentText: agentText({ scenarios: [SCENARIO] }) });
      const first = (await rec()).recorded.find((id) => id.startsWith("scenario-"))!;
      await new Promise((r) => setTimeout(r, 5));
      const second = (await rec()).recorded.find((id) => id.startsWith("scenario-"))!;
      expect(second).not.toBe(first);
      const ids = (await listRecords()).map((r) => r.id);
      expect(ids).toContain(first);
      expect(ids).toContain(second);
      scoreCliMock.mockImplementation(hit);
      runCliMock.mockResolvedValue(bindingReply);
      const res = await prepareFromCodeMap(state(), config, 5, "A task list stored in the browser");
      expect(res.scenarioId).toBe(second);
    } finally {
      await rm(a, { recursive: true, force: true });
    }
  });
});

describe("kod yazmadan önce — başka projede arama ve yerleştirme", () => {
  // Prompt 61 eki: fikstürde `entity` ve `Entity` sözcüğe yapışık geçiyor (`src/{{mycl:entity}}Store.js`, `load{{mycl:Entity}}s`)
  // → kaynak değerini korur (bileşik adları ajan uyarlar); `storageKey` tırnak içinde ayrık → yeni değerle yerleşir.
  it("başka bir boş projede aranıp yerleştiriliyor; yapışık bağlamalar kaynak değerini korur; ajana toplu inceleme talimatı", async () => {
    await seedMapFromProjectA();
    scoreCliMock.mockImplementation(hit);
    runCliMock.mockResolvedValue(bindingReply);
    const res = await prepareFromCodeMap(state(), config, 5, "A task list stored in the browser");
    expect(res.placed.map((p) => p.path)).toEqual(["src/todoStore.js", "src/todoView.js"]);
    expect(await readFile(join(proj, "src", "todoStore.js"), "utf8")).toBe(TODO_STORE.replace("'todos'", "'tasks'"));
    expect(await readFile(join(proj, "src", "todoView.js"), "utf8")).toBe(TODO_VIEW);
    expect(res.promptAddition).toMatch(/review ALL of them together/);
    expect(res.promptAddition).toContain('KEPT their source value');
    expect(res.promptAddition).toContain('entity = "todo", Entity = "Todo"');
    // Prompt 78: harita kaydı şablon kurallarından eski olabilir → fazın zorunlu bölümlerine göre de gözden geçir.
    expect(res.promptAddition).toContain("These files may be OLDER than MyCL's current template rules");
    expect(res.promptAddition).toContain("Hata Kodları Sayfası");
    expect(res.promptAddition).toContain("Adding a missing mandatory rule is NOT rewriting from scratch.");
    expect(chatMock.mock.calls.some((c) => String(c[1]).includes("2 dosya yerleştirildi"))).toBe(true);
    expect(
      chatMock.mock.calls.some((c) =>
        String(c[1]).includes("Değeri korundu: entity, Entity (sözcük içinde geçiyor ya da harf içermiyor)."),
      ),
    ).toBe(true);
  });

  it("ayrık kullanımlı bağlama yeni değerle yerleşir (yeniden adlandırma çalışıyor)", async () => {
    const a = await mkdtemp(join(tmpdir(), "mycl-codemap-A-"));
    try {
      await mkdir(join(a, "src", "todo"), { recursive: true });
      await writeFile(join(a, "src", "todo", "store.js"), 'export const name = "todo";\n');
      await recordCodeMapAfterGate({
        state: state(a),
        phase: 5,
        gatePassed: true,
        gatesPassed: ["g"],
        agentText: agentText({
          scenarios: [
            {
              name: "Named store",
              description: "store module named after the item",
              acceptance_criteria: ["AC1"],
              files: ["src/todo/store.js"],
              bindings: [{ name: "entity", description: "item noun", value: "todo" }],
            },
          ],
        }),
      });
    } finally {
      await rm(a, { recursive: true, force: true });
    }
    scoreCliMock.mockImplementation(hit);
    runCliMock.mockResolvedValue({ ok: true, text: JSON.stringify({ kind: "binding_values", values: { entity: "task" } }), toolUses: [], turns: 1 });
    const res = await prepareFromCodeMap(state(), config, 5, "task store");
    expect(res.placed.map((p) => p.path)).toEqual(["src/task/store.js"]);
    expect(await readFile(join(proj, "src", "task", "store.js"), "utf8")).toBe('export const name = "task";\n');
    expect(res.promptAddition).not.toContain("KEPT their source value");
  });

  it("var olan dosyanın üzerine yazmıyor", async () => {
    await seedMapFromProjectA();
    scoreCliMock.mockImplementation(hit);
    runCliMock.mockResolvedValue(bindingReply);
    await mkdir(join(proj, "src"), { recursive: true });
    // Yapışık `entity` kaynak değerini korur (prompt 61) → dosyalar kaynak yollarıyla yerleşir.
    await writeFile(join(proj, "src", "todoStore.js"), "// mine\n");
    const res = await prepareFromCodeMap(state(), config, 5, "task list");
    expect(res.placed.map((p) => p.path)).toEqual(["src/todoView.js"]);
    expect(await readFile(join(proj, "src", "todoStore.js"), "utf8")).toBe("// mine\n");
  });

  it("proje dışına ve gizli/talimat yoluna yazmıyor", async () => {
    const mk = (path_template: string): FileRecord =>
      ({ id: `file-${path_template}`, level: "file", path_template, template: "x" }) as unknown as FileRecord;
    const res = await placeScenarioFiles(proj, [mk("../escape.js"), mk(".env"), mk("CLAUDE.md")], {});
    expect(res.placed).toEqual([]);
    expect(res.skipped.map((s) => s.reason)).toEqual(["güvensiz ya da gizli yol", "güvensiz ya da gizli yol", "güvensiz ya da gizli yol"]);
    expect(existsSync(join(proj, "..", "escape.js"))).toBe(false);
    expect(existsSync(join(proj, ".env"))).toBe(false);
  });

  // Prompt 59 (koşu 55): harita koşu 48'deki bozuk `eslint.config.js`'i yeni projeye yerleştirdi; lint ayarının tek kaynağı
  // Faz 5 şablonudur.
  it("eski kayıttaki ESLint ayarı yerleştirilmez, nedeni iletiye düşer; benzer adlı dosya yerleştirilir", async () => {
    const mk = (path_template: string): FileRecord =>
      ({ id: `file-${path_template}`, level: "file", path_template, template: "x" }) as unknown as FileRecord;
    const res = await placeScenarioFiles(proj, [mk("eslint.config.js"), mk("src/eslint-helpers.js")], {});
    expect(res.placed.map((p) => p.path)).toEqual(["src/eslint-helpers.js"]);
    expect(res.skipped).toEqual([{ path: "eslint.config.js", reason: LINT_CONFIG_SKIP_REASON }]);
    expect(existsSync(join(proj, "eslint.config.js"))).toBe(false);
  });

  // Prompt 61: yer tutucusu sözcüğe yapışık bağlama farklı değerle yerleştirilseydi dosya sessizce bozulurdu.
  it("kilitli bağlama kaynak değeri korur: yerleştirilen dosya kaynak metnin aynısı", async () => {
    const bindings = [{ name: "lang_storage_key", description: "storage key", source_value: "lang" }];
    const file = {
      id: "file-eslint-like",
      level: "file",
      path_template: "src/settings.js",
      template: 'export default { {{mycl:lang_storage_key}}uageOptions: {}, key: "{{mycl:lang_storage_key}}" };\n',
    } as unknown as FileRecord;
    const locked = lockedBindings([file], bindings);
    expect(locked).toEqual([{ name: "lang_storage_key", reason: "glued" }]);
    const values = pinLockedValues({ lang_storage_key: "app-lang" }, bindings, locked);
    const res = await placeScenarioFiles(proj, [file], values);
    expect(res.placed.map((p) => p.path)).toEqual(["src/settings.js"]);
    expect(await readFile(join(proj, "src", "settings.js"), "utf8")).toBe(
      'export default { languageOptions: {}, key: "lang" };\n',
    );
  });

  it("harita boşken akış bugünküyle aynı: puanlama yok, dosya yok, ek talimat yok", async () => {
    const res = await prepareFromCodeMap(state(), config, 5, "task list");
    expect(res).toEqual({ promptAddition: "", placed: [] });
    expect(scoreCliMock).not.toHaveBeenCalled();
    expect(runCliMock).not.toHaveBeenCalled();
  });

  it("isabet yokken akış bugünküyle aynı: dosya yok, ek talimat yok, bağlama çağrısı yok", async () => {
    await seedMapFromProjectA();
    scoreCliMock.mockImplementation(miss);
    const res = await prepareFromCodeMap(state(), config, 5, "A weather dashboard");
    expect(res).toEqual({ promptAddition: "", placed: [] });
    expect(runCliMock).not.toHaveBeenCalled();
    expect(existsSync(join(proj, "src"))).toBe(false);
  });

  it("başka fazın kaydı yerleştirilmez; projenin kendi kaydı aranmaz", async () => {
    await seedMapFromProjectA(8);
    expect(await prepareFromCodeMap(state(), config, 5, "task list")).toEqual({ promptAddition: "", placed: [] });
    await seedFiles(proj);
    await recordCodeMapAfterGate({ state: state(), phase: 5, gatePassed: true, gatesPassed: ["g"], agentText: agentText({ scenarios: [{ ...SCENARIO, name: "Own" }] }) });
    expect(await prepareFromCodeMap(state(), config, 5, "todo")).toEqual({ promptAddition: "", placed: [] });
    expect(scoreCliMock).not.toHaveBeenCalled();
  });

  it("boş proje, stack 'unknown' → bütün stack'lerde aranır, puanlayıcı adayın stack'ini görür", async () => {
    await seedMapFromProjectA(5, "node-npm");
    scoreCliMock.mockImplementation(hit);
    runCliMock.mockResolvedValue(bindingReply);
    const res = await prepareFromCodeMap(state(proj, "unknown"), config, 5, "A task list stored in the browser");
    expect(res.placed).toHaveLength(2);
    const chunks = scoreCliMock.mock.calls[0]![2] as Array<{ text: string }>;
    expect(chunks[0]!.text).toContain("Stack: node-npm");
  });

  it("stack 'unknown' ama projede kod var → aranmaz, görünür ileti", async () => {
    await seedMapFromProjectA(5, "node-npm");
    await seedFiles(proj);
    expect(await prepareFromCodeMap(state(proj, "unknown"), config, 5, "task list")).toEqual({ promptAddition: "", placed: [] });
    expect(scoreCliMock).not.toHaveBeenCalled();
    expect(chatMock.mock.calls.some((c) => String(c[1]).includes("stack'i bilinmiyor ve projede kod var — aranmadı"))).toBe(true);
  });

  it("stack bilinen projede yalnız aynı stack'in kayıtları aranır", async () => {
    await seedMapFromProjectA(5, "python-pip", "Python store");
    await seedMapFromProjectA(5, "node-npm", "Node store");
    scoreCliMock.mockImplementation(miss);
    await prepareFromCodeMap(state(proj, "node-npm"), config, 5, "store");
    const chunks = scoreCliMock.mock.calls[0]![2] as Array<{ text: string }>;
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.text).toContain("Node store");
    expect(chunks[0]!.text).not.toContain("Stack:");
  });

  it("aynı proje aynı adlı senaryoyu yeniden kaydederse en yenisi aranır; başka projenin aynı adlısı ayrı kalır", async () => {
    const a = await mkdtemp(join(tmpdir(), "mycl-codemap-A-"));
    try {
      await seedFiles(a);
      const rec = () =>
        recordCodeMapAfterGate({ state: state(a), phase: 5, gatePassed: true, gatesPassed: ["g"], agentText: agentText({ scenarios: [SCENARIO] }) });
      const first = await rec();
      await new Promise((r) => setTimeout(r, 5)); // created_at farklı olsun
      await writeFile(join(a, "src", "todoView.js"), TODO_VIEW.replace("My Todos", "All Todos")); // içerik değişti
      const second = await rec();
      const ids = (o: { recorded: string[] }) => o.recorded.filter((id) => id.startsWith("scenario-"));
      expect(ids(second)[0]).not.toBe(ids(first)[0]);
      // Başka proje, aynı ad, farklı içerik (aynı içerik aynı kimliği alır, ayrı kayıt olmaz).
      const b = await mkdtemp(join(tmpdir(), "mycl-codemap-B-"));
      try {
        await seedFiles(b);
        await writeFile(join(b, "src", "todoView.js"), TODO_VIEW.replace("My Todos", "Other Todos"));
        await recordCodeMapAfterGate({ state: state(b), phase: 5, gatePassed: true, gatesPassed: ["g"], agentText: agentText({ scenarios: [SCENARIO] }) });
      } finally {
        await rm(b, { recursive: true, force: true });
      }
      scoreCliMock.mockImplementation(miss);
      await prepareFromCodeMap(state(), config, 5, "store");
      const chunkIds = (scoreCliMock.mock.calls[0]![2] as Array<{ id: string }>).map((c) => c.id);
      expect(chunkIds).toContain(ids(second)[0]); // A'nın en yenisi
      expect(chunkIds).not.toContain(ids(first)[0]); // A'nın eskisi değil
      expect(chunkIds).toHaveLength(2); // + öteki projenin aynı adlısı
    } finally {
      await rm(a, { recursive: true, force: true });
    }
  });
});

describe("prompt 31 (2026-11-28): boş proje ölçütü ve önceki senaryoların tazelenmesi", () => {
  it("stack 'unknown', projede yalnız .mycl/spec.md var → proje boş sayılır, aranır (koşu 40)", async () => {
    await seedMapFromProjectA(5, "node-npm");
    await mkdir(join(proj, ".mycl"), { recursive: true });
    await writeFile(join(proj, ".mycl", "spec.md"), "# spec\n");
    scoreCliMock.mockImplementation(miss);
    await prepareFromCodeMap(state(proj, "unknown"), config, 5, "task list");
    expect(scoreCliMock).toHaveBeenCalled();
    expect(chatMock.mock.calls.some((c) => String(c[1]).includes("projede kod var — aranmadı"))).toBe(false);
  });

  const pass = (name: string, files: string[]) =>
    recordCodeMapAfterGate({
      state: state(),
      phase: 8,
      gatePassed: true,
      gatesPassed: ["g"],
      agentText: agentText({ frameworks: ["react"], scenarios: [{ ...SCENARIO, name, files }] }),
    });
  const tick = () => new Promise((r) => setTimeout(r, 5));

  it("düzeltme geçişi başka adla kayıt açınca, dosyası değişen önceki senaryo AYNI adla güncel sürümle yeniden kaydedilir", async () => {
    await seedFiles(proj);
    await pass(SCENARIO.name, SCENARIO.files);
    await tick();
    const fixed = TODO_STORE + "export function clearTodos() { localStorage.removeItem(TODO_KEY); }\n";
    await writeFile(join(proj, "src", "todoStore.js"), fixed);
    const out = await pass("Fix: clear list", ["src/todoView.js"]);
    expect(out.refreshed).toEqual([SCENARIO.name]);
    expect(chatMock.mock.calls.some((c) => String(c[1]).includes("1 senaryo güncel sürümle yeniden kaydedildi"))).toBe(true);
    const all = await listRecords();
    const named = all.filter((r): r is ScenarioRecord => r.level === "scenario" && r.name === SCENARIO.name);
    expect(named).toHaveLength(2); // eski kayıt silinmedi
    const latest = latestScenarios(all).find((r) => r.name === SCENARIO.name)!;
    const files = latest.files.map((id) => all.find((r) => r.id === id) as FileRecord);
    const values = Object.fromEntries(latest.bindings.map((b) => [b.name, b.source_value]));
    const store = files.find((f) => renderTemplate(f.path_template, values) === "src/todoStore.js")!;
    expect(renderTemplate(store.template, values)).toBe(fixed);
    expect(latest.bindings.map((b) => b.name).sort()).toEqual(["Entity", "entity", "storageKey"].sort());
  });

  it("dosyaları değişmeyen önceki senaryo yeniden kaydedilmez", async () => {
    await seedFiles(proj);
    await pass(SCENARIO.name, SCENARIO.files);
    await tick();
    const out = await pass("Other", ["src/todoView.js"]);
    expect(out.refreshed).toEqual([]);
  });

  it("silinmiş dosya yeni kayda girmez; hiç dosyası kalmayan senaryo yeniden kaydedilmez", async () => {
    await seedFiles(proj);
    await pass(SCENARIO.name, SCENARIO.files);
    await tick();
    await rm(join(proj, "src", "todoStore.js"));
    const out = await pass("Other", ["src/todoView.js"]);
    expect(out.refreshed).toEqual([SCENARIO.name]);
    const all = await listRecords();
    const latest = latestScenarios(all).find((r) => r.name === SCENARIO.name)!;
    expect(latest.files).toHaveLength(1);

    await tick();
    await rm(join(proj, "src", "todoView.js"));
    const out2 = await recordCodeMapAfterGate({ state: state(), phase: 8, gatePassed: true, gatesPassed: ["g"], agentText: "no report" });
    expect(out2.refreshed).not.toContain(SCENARIO.name);
  });
  it("kapısı geçmeyen geçişin tazelediği sürüm, sonraki kapısı geçen geçişte 'geçti' olarak yeniden kaydedilir; sonra durur", async () => {
    await seedFiles(proj);
    await pass(SCENARIO.name, SCENARIO.files); // geçti, v1
    await tick();
    await writeFile(join(proj, "src", "todoStore.js"), TODO_STORE + "// v2\n");
    const failed = await recordCodeMapAfterGate({
      state: state(),
      phase: 8,
      gatePassed: false,
      gatesPassed: [],
      agentText: agentText({ scenarios: [{ ...SCENARIO, name: "Fix A", files: ["src/todoView.js"] }] }),
    });
    expect(failed.refreshed).toEqual([SCENARIO.name]);
    await tick();
    const passed = await pass("Fix B", ["src/todoView.js"]); // dosya değişmedi ama sunulan sürüm hâlâ v1
    expect(passed.refreshed).toEqual([SCENARIO.name]);
    const latest = latestScenarios(await listRecords()).find((r) => r.name === SCENARIO.name)!;
    expect(latest.provenance.gate_passed).toBe(true);
    await tick();
    const again = await pass("Fix C", ["src/todoView.js"]);
    expect(again.refreshed).toEqual([]);
  });

  it("needsRefresh: sunulan sürüm güncelse ya da en yeni kayıt aynı kapı durumuyla günceldeyse yazılmaz", () => {
    expect(needsRefresh(true, false, false, true)).toBe(false);
    expect(needsRefresh(false, true, true, true)).toBe(false);
    expect(needsRefresh(false, true, false, false)).toBe(false);
    expect(needsRefresh(false, true, false, true)).toBe(true);
    expect(needsRefresh(false, false, true, true)).toBe(true);
  });
});


describe("isLintConfigPath — lint ayarı haritaya girmez (prompt 59)", () => {
  it("ESLint ayar dosyaları süzülür", () => {
    for (const p of [
      "eslint.config.js",
      "eslint.config.mjs",
      "eslint.config.cjs",
      "eslint.config.ts",
      "eslint.config.mts",
      "eslint.config.cts",
      ".eslintrc",
      ".eslintrc.json",
      ".eslintrc.cjs",
      "web/eslint.config.js",
    ]) {
      expect(isLintConfigPath(p)).toBe(true);
    }
  });
  it("benzer adlı dosyalar süzülmez", () => {
    for (const p of ["src/eslint-helpers.js", "eslint.config.backup.txt", "config/eslint.js", "src/App.jsx"]) {
      expect(isLintConfigPath(p)).toBe(false);
    }
  });
});

describe("lockedBindings — değeri kaynakta kalması gereken bağlamalar (prompt 61)", () => {
  const b = (name: string, source_value = "word") => ({ name, description: "", source_value });
  const f = (template: string, path_template = "src/x.js") => ({ template, path_template });
  it("önüne yapışık, arkasına yapışık, yol şablonunda yapışık → kilitli", () => {
    expect(lockedBindings([f("x{{mycl:a}} = 1")], [b("a")])).toEqual([{ name: "a", reason: "glued" }]);
    expect(lockedBindings([f("{{mycl:a}}y = 1")], [b("a")])).toEqual([{ name: "a", reason: "glued" }]);
    expect(lockedBindings([f("ok", "src{{mycl:r}}App.jsx")], [b("r")])).toEqual([{ name: "r", reason: "glued" }]);
  });
  it("başka yer tutucuya bitişik ya da ASCII dışı harfe yapışık → kilitli", () => {
    expect(lockedBindings([f("const {{mycl:a}}{{mycl:c}} = 1")], [b("a"), b("c")])).toEqual([
      { name: "a", reason: "glued" },
      { name: "c", reason: "glued" },
    ]);
    expect(lockedBindings([f("{{mycl:a}}çık")], [b("a", "Kitap")])).toEqual([{ name: "a", reason: "glued" }]);
  });
  it("harfsiz değer → kilitli", () => {
    expect(lockedBindings([f('"{{mycl:route_home}}"')], [b("route_home", "/")])).toEqual([
      { name: "route_home", reason: "no-alnum" },
    ]);
  });
  it("tırnak, nokta, eğik çizgi ya da tireyle ayrılmış kullanım → kilitli değil", () => {
    const files = [f('const k = "{{mycl:a}}"; item.{{mycl:a}}; fetch("/api/{{mycl:a}}"); <div data-{{mycl:a}}>')];
    expect(lockedBindings(files, [b("a")])).toEqual([]);
  });
  it("pinLockedValues yalnız kilitlileri kaynak değere çeker", () => {
    const binds = [b("a", "lang"), b("c", "tasks")];
    expect(pinLockedValues({ a: "app-lang", c: "notes" }, binds, [{ name: "a" }])).toEqual({ a: "lang", c: "notes" });
  });
});

// Prompt 63 (koşu 56): harita Faz 8'de dört TS dosyası yerleştirdi, ajan JS yazdı; silemediği için dosyalar tek satırlık
// yönlendirmeye döndü ve iki risk düzeltmesi "düzeltilemedi" sayıldı. Ajan bildirir, MyCL yalnız kendi yerleştirdiğini kaldırır.
describe("unused_placed — haritanın yerleştirdiği kullanılmayan dosyalar", () => {
  it("bildirimde unused_placed ayrıştırılıyor; alan yoksa boş", () => {
    expect(parseCodeMapReport(agentText({ scenarios: [], unused_placed: ["server/app.ts", "./tests/x.test.ts"] }))?.unused_placed).toEqual([
      "server/app.ts",
      "./tests/x.test.ts",
    ]);
    expect(parseCodeMapReport(agentText({ scenarios: [] }))?.unused_placed).toEqual([]);
  });

  // Prompt 83 (koşu 69): ajan alanı senaryonun içine yazdı; yalnız üst düzey okunduğu için hiçbir dosya kaldırılmadı.
  it("senaryonun içindeki unused_placed da okunur", () => {
    const sc = { name: "Expense tracker CLI", files: [], bindings: [], unused_placed: ["server/app.ts", "server/db.ts"] };
    expect(parseCodeMapReport(agentText({ scenarios: [sc] }))?.unused_placed).toEqual(["server/app.ts", "server/db.ts"]);
  });

  it("üst düzey ve senaryodaki listeler birleşir, tekrar etmez", () => {
    const sc = { name: "x", files: [], bindings: [], unused_placed: ["server/db.ts", "server/app.ts"] };
    expect(parseCodeMapReport(agentText({ scenarios: [sc], unused_placed: ["server/app.ts"] }))?.unused_placed).toEqual([
      "server/app.ts",
      "server/db.ts",
    ]);
  });

  it("talimat alanı üst düzeyde gösterir", () => {
    expect(CODE_MAP_REPORT_INSTRUCTION).toContain(' "unused_placed":[]}');
    expect(CODE_MAP_REPORT_INSTRUCTION).toContain("(TOP LEVEL, next to \"scenarios\" — not inside a scenario; [] if none)");
  });

  it("selectUnplaceable: yalnız bu geçişte yerleştirilenler; './' normalleşir", () => {
    expect(selectUnplaceable(["./server/app.ts", "src/app.js"], ["server/app.ts"])).toEqual({
      remove: ["server/app.ts"],
      ignored: [{ path: "src/app.js", reason: "bu geçişte haritadan yerleştirilmedi" }],
    });
  });

  it("yalnız bu geçişte yerleştirilmiş yol silinir; kullanıcının dosyası ve proje dışı yol silinmez, iletiye düşer", async () => {
    await mkdir(join(proj, "server"), { recursive: true });
    await mkdir(join(proj, "src"), { recursive: true });
    await writeFile(join(proj, "server", "app.ts"), "export {};\n");
    await writeFile(join(proj, "src", "app.js"), "// kullanıcının\n");
    const res = await removeUnusedPlaced(
      state(),
      8,
      agentText({ scenarios: [], unused_placed: ["server/app.ts", "src/app.js", "../outside.js"] }),
      [{ path: "server/app.ts", recordId: "file-x", sha256: shaOf(STUB) }],
    );
    expect(res.removed).toEqual(["server/app.ts"]);
    expect(existsSync(join(proj, "server", "app.ts"))).toBe(false);
    expect(existsSync(join(proj, "src", "app.js"))).toBe(true);
    expect(res.ignored.map((x) => x.path)).toEqual(["src/app.js", "../outside.js"]);
    expect(chatMock.mock.calls.some((c) => String(c[1]).includes("1 yerleştirilmiş dosya kaldırıldı: server/app.ts"))).toBe(true);
    expect(chatMock.mock.calls.some((c) => String(c[1]).includes("src/app.js (bu geçişte haritadan yerleştirilmedi)"))).toBe(true);
  });

  it("alan yoksa hiçbir şey yapılmaz (davranış aynı)", async () => {
    await mkdir(join(proj, "server"), { recursive: true });
    await writeFile(join(proj, "server", "app.ts"), "export {};\n");
    const res = await removeUnusedPlaced(state(), 8, agentText({ scenarios: [] }), [{ path: "server/app.ts", recordId: "file-x", sha256: shaOf(STUB) }]);
    expect(res).toEqual({ removed: [], ignored: [] });
    expect(existsSync(join(proj, "server", "app.ts"))).toBe(true);
    expect(chatMock).not.toHaveBeenCalled();
  });

  // Prompt 104 (koşu 79): ajan yerleşen app/factory.py'yi yeniden yazıp yine de listeledi; MyCL sildi, Faz 8 düştü.
  it("yerleştirilip yeniden yazılmış ve listelenmiş dosya kalır, nedeni 'değiştirmiş'; dokunulmamış olan silinir", async () => {
    await mkdir(join(proj, "app"), { recursive: true });
    const placedDb = "def get_db():\n    pass\n";
    const placedFactory = "def create_app():\n    pass\n";
    await writeFile(join(proj, "app", "db.py"), placedDb); // dokunulmadı
    await writeFile(join(proj, "app", "factory.py"), "def create_app():\n    return Flask(__name__)\n"); // ajan yeniden yazdı
    const res = await removeUnusedPlaced(
      state(),
      8,
      agentText({ scenarios: [], unused_placed: ["app/db.py", "app/factory.py"] }),
      [
        { path: "app/db.py", recordId: "f1", sha256: shaOf(placedDb) },
        { path: "app/factory.py", recordId: "f2", sha256: shaOf(placedFactory) },
      ],
    );
    expect(res.removed).toEqual(["app/db.py"]);
    expect(existsSync(join(proj, "app", "db.py"))).toBe(false);
    expect(existsSync(join(proj, "app", "factory.py"))).toBe(true);
    expect(res.ignored).toEqual([{ path: "app/factory.py", reason: UNPLACE_CHANGED_REASON }]);
    expect(UNPLACE_CHANGED_REASON).toBe("ajan dosyayı değiştirmiş — kaldırılmadı");
    expect(chatMock.mock.calls.some((c) => String(c[1]).includes("app/factory.py (ajan dosyayı değiştirmiş — kaldırılmadı)"))).toBe(true);
  });

  it("talimat: yeniden yazılan ya da düzenlenen yerleştirilmiş dosya listelenmez", () => {
    expect(CODE_MAP_REPORT_INSTRUCTION).toContain("List a placed path only if your finished project does not need that path at all — MyCL deletes it.");
    expect(CODE_MAP_REPORT_INSTRUCTION).toContain("edited a placed file, it is yours: do NOT list it.");
  });

  it("placeScenarioFiles yazdığı içeriğin özetini taşır", async () => {
    const out = await placeScenarioFiles(
      proj,
      [{ level: "file", id: "file-1", path_template: "src/x.js", template: "export const x = 1;\n" } as unknown as FileRecord],
      {},
    );
    expect(out.placed).toEqual([{ path: "src/x.js", recordId: "file-1", sha256: shaOf("export const x = 1;\n") }]);
  });
});

// Prompt 73 (koşu 61): harita ESLint ayarını atladı, Faz 5 ajanı eksiği fark etmedi, Faz 10 "couldn't find an eslint.config".
describe("skippedLintConfigLine — atlanan lint ayarı ajana söylenir", () => {
  const lint = { path: "eslint.config.js", reason: LINT_CONFIG_SKIP_REASON };
  it("Faz 5'te atlanan lint ayarı varken ajana yazma talimatı gider", () => {
    const t = skippedLintConfigLine(5, [{ path: "src/a.ts", reason: "dosya zaten var (üzerine yazılmadı)" }, lint]);
    expect(t).toContain("NOT placed: eslint.config.js");
    expect(t).toContain("WRITE the one from the template's ESLint section");
    expect(t).not.toContain("src/a.ts");
  });
  it("atlanan lint ayarı yoksa satır yok", () => {
    expect(skippedLintConfigLine(5, [])).toBe("");
    expect(skippedLintConfigLine(5, [{ path: "src/a.ts", reason: "proje dışı" }])).toBe("");
  });
  it("Faz 8'de satır yok (ayar Faz 5 şablonundan gelir)", () => {
    expect(skippedLintConfigLine(8, [lint])).toBe("");
  });
});

// Prompt 78 (koşu 62, 63): şablondan eski harita kaydı Faz 8'de hata kaydı ucunu güvenli varsayılanlar olmadan getirdi.
describe("şablonun zorunlu bölümleri — yerleşen dosyalar bunlara göre de gözden geçirilir", () => {
  const read = (n: string) => readFile(templatePath(n), "utf8");
  it("Faz 8 şablonu: hata kaydı, güvenli varsayılanlar, gözlemlenebilirlik, güvenlik başlıkları, girdi doğrulama", async () => {
    const s = mandatoryTemplateSections(await read("phase-08-tdd.md"));
    for (const n of ["Error catalog", "Safe defaults", "Observability", "Security headers", "Concrete validation rules"]) {
      expect(s).toContain(n);
    }
  });
  it("Faz 5 şablonu: kendi zorunlu bölümleri (sabit liste yok; şablondan okunur)", async () => {
    const s = mandatoryTemplateSections(await read("phase-05-ui.md"));
    expect(s).toContain("Hata Kodları Sayfası");
    expect(s).toContain("pipeline-aware scripts");
    expect(s).not.toContain("Error catalog");
  });
  it("satır bölüm adlarını anar; ad yoksa da kural yazılır", () => {
    expect(templateReviewLine(["Error catalog", "Safe defaults"])).toContain("THIS phase's instructions (your system prompt) — Error catalog; Safe defaults — and add what is missing.");
    expect(templateReviewLine([])).toContain("THIS phase's instructions (your system prompt) — and add what is missing.");
  });
  it("başlık ya da kalın etiket dışındaki MANDATORY geçen satır sayılmaz", () => {
    expect(mandatoryTemplateSections("## A — MANDATORY\nplain MANDATORY text\n**B — MANDATORY (x).** rest")).toEqual(["A", "B"]);
  });
});

// Prompt 90 (koşu 72): Faz 13'ün kapı içi düzeltmesi son Faz 8/5 kaydına ulaşmıyordu; harita düzeltilen hatayı taşıyan
// sürümü yeni projelere yerleştiriyordu (aynı detect-non-literal-regexp 12 koşuda).
describe("refreshCodeMapAtPipelineEnd — akış sonunda bütün kapıları geçen sürümle tazeleme", () => {
  const recordPhase5 = () =>
    recordCodeMapAfterGate({
      state: state(),
      phase: 5,
      gatePassed: true,
      gatesPassed: ["phase-5-complete"],
      agentText: agentText({ frameworks: ["react"], scenarios: [SCENARIO] }),
    });
  const ok = { completed: true, gateFailures: [], verdict: "PASS" };
  const tick = () => new Promise((r) => setTimeout(r, 5));

  it("Faz 13 düzeltmesi dosyayı değiştirdi, kapı düşüşü yok → senaryo düzeltilmiş içerikle tazelenir", async () => {
    await seedFiles(proj);
    await recordPhase5();
    await tick();
    const fixed = TODO_STORE.replace("JSON.parse(localStorage.getItem(TODO_KEY) || '[]')", "safeParse(localStorage.getItem(TODO_KEY))");
    await writeFile(join(proj, "src", "todoStore.js"), fixed); // Faz 13 kapı içi düzeltmesini taklit
    const out = await refreshCodeMapAtPipelineEnd(state(), ok);
    expect(out?.refreshed).toEqual([SCENARIO.name]);
    const all = await listRecords();
    const latest = latestScenarios(all).find((r) => r.name === SCENARIO.name)!;
    expect(latest.provenance.gate_passed).toBe(true);
    expect(latest.provenance.phase).toBe(5);
    const files = latest.files.map((id) => all.find((r) => r.id === id) as FileRecord);
    const values = Object.fromEntries(latest.bindings.map((b) => [b.name, b.source_value]));
    const store = files.find((f) => renderTemplate(f.path_template, values) === "src/todoStore.js")!;
    expect(renderTemplate(store.template, values)).toBe(fixed);
    expect(chatMock.mock.calls.some((c) => String(c[1]).includes("🗺️ Kod haritası (akış sonu): 1 senaryo, bütün kapıları geçen sürümle tazelendi"))).toBe(true);
  });

  it("hükümde kapı düşüşü varsa ya da akış sona ermediyse kayıt yok", async () => {
    await seedFiles(proj);
    await recordPhase5();
    await tick();
    await writeFile(join(proj, "src", "todoStore.js"), TODO_STORE + "// fix\n");
    const before = (await listRecords()).length;
    expect(await refreshCodeMapAtPipelineEnd(state(), { completed: true, gateFailures: [{ phase: 13 }], verdict: "PARTIAL" })).toBeNull();
    expect(await refreshCodeMapAtPipelineEnd(state(), { completed: false, gateFailures: [], verdict: "FAIL" })).toBeNull();
    expect(await refreshCodeMapAtPipelineEnd(state(), null)).toBeNull();
    expect((await listRecords()).length).toBe(before);
  });

  it("dosyalar değişmediyse kayıt ve ileti yok", async () => {
    await seedFiles(proj);
    await recordPhase5();
    await tick();
    chatMock.mockClear();
    const before = (await listRecords()).length;
    const out = await refreshCodeMapAtPipelineEnd(state(), ok);
    expect(out?.refreshed).toEqual([]);
    expect((await listRecords()).length).toBe(before);
    expect(chatMock.mock.calls.some((c) => String(c[1]).includes("akış sonu"))).toBe(false);
  });
});

// Prompt 98 (koşu 69, 73, 74, 75): boş projede Faz 8 araması istenen dilin stack'leriyle sınırlanır; bütün dosyaları
// kaldırılan senaryo kullanılmış sayılmaz.
describe("istenen dil — boş projede Faz 8 harita süzgeci (prompt 98)", () => {
  const withLang = (lang: string | undefined) =>
    ({ ...state(proj, "unknown"), requested_language: lang }) as unknown as State;
  const seedBoth = async (phase: number) => {
    await seedMapFromProjectA(phase, "node-npm", "Node note API");
    await seedMapFromProjectA(phase, "python-pip", "Python note API");
  };
  const scoredTexts = () => (scoreCliMock.mock.calls[0]![2] as Array<{ text: string }>).map((c) => c.text);

  it("SAF: süzgeç yalnız Faz 8 + boş proje + belirtilmiş dilde", () => {
    expect(codeMapLanguageFilter(8, true, "python")).toBe("python");
    expect(codeMapLanguageFilter(8, true, "unspecified")).toBeNull();
    expect(codeMapLanguageFilter(8, true, undefined)).toBeNull();
    expect(codeMapLanguageFilter(8, false, "python")).toBeNull();
    expect(codeMapLanguageFilter(5, true, "python")).toBeNull();
  });

  it("python isteğinde yalnız python-* senaryoları aday; ileti dili söyler", async () => {
    await seedBoth(8);
    scoreCliMock.mockImplementation(miss);
    await prepareFromCodeMap(withLang("python"), config, 8, "note api");
    const texts = scoredTexts();
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain("Python note API");
    expect(chatMock.mock.calls.some((c) => String(c[1]).includes("(stack bilinmiyor, proje boş, istenen dil: python: "))).toBe(true);
  });

  it("istenen dilde senaryo yoksa bugünkü 'kayıt yok — haritasız devam' yolu", async () => {
    await seedBoth(8);
    scoreCliMock.mockImplementation(miss);
    await prepareFromCodeMap(withLang("go"), config, 8, "note api");
    expect(scoreCliMock).not.toHaveBeenCalled();
    expect(chatMock.mock.calls.some((c) => String(c[1]).includes("senaryo kaydı yok — haritasız devam"))).toBe(true);
  });

  it("unspecified ya da alan yok → bütün stack'ler (bugünkü davranış)", async () => {
    await seedBoth(8);
    scoreCliMock.mockImplementation(miss);
    await prepareFromCodeMap(withLang("unspecified"), config, 8, "note api");
    expect(scoredTexts()).toHaveLength(2);
    scoreCliMock.mockClear();
    await prepareFromCodeMap(withLang(undefined), config, 8, "note api");
    expect(scoredTexts()).toHaveLength(2);
  });

  it("Faz 5'te süzgeç yok (arayüz şablonu her dilde Node)", async () => {
    await seedBoth(5);
    scoreCliMock.mockImplementation(miss);
    await prepareFromCodeMap(withLang("python"), config, 5, "note api");
    expect(scoredTexts()).toHaveLength(2);
  });

  it("stack biliniyorsa süzgeç aynen r.stack === stack", async () => {
    await seedBoth(8);
    scoreCliMock.mockImplementation(miss);
    await prepareFromCodeMap({ ...state(proj, "node-npm"), requested_language: "python" } as unknown as State, config, 8, "note api");
    const texts = scoredTexts();
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain("Node note API");
  });
});

describe("kullanım sayacı — bütün dosyaları kaldırılan senaryo sayılmaz (prompt 98)", () => {
  const placed = [
    { path: "server/app.ts", recordId: "f1", sha256: shaOf(STUB) },
    { path: "tests/app.test.ts", recordId: "f2", sha256: shaOf(STUB) },
  ];
  it("SAF: hepsi kaldırıldıysa undefined; biri kaldıysa ya da hiç yerleştirme yoksa senaryo kimliği", () => {
    expect(scenarioIdAfterRemoval("s1", placed, ["./server/app.ts", "tests/app.test.ts"])).toBeUndefined();
    expect(scenarioIdAfterRemoval("s1", placed, ["server/app.ts"])).toBe("s1");
    expect(scenarioIdAfterRemoval("s1", [], [])).toBe("s1");
    expect(scenarioIdAfterRemoval(undefined, placed, [])).toBeUndefined();
  });

  it("bütün dosyalar kaldırılan geçişte kapı geçse de sayaç artmıyor", async () => {
    await mkdir(join(proj, "server"), { recursive: true });
    await mkdir(join(proj, "tests"), { recursive: true });
    await writeFile(join(proj, "server", "app.ts"), "export {};\n");
    await writeFile(join(proj, "tests", "app.test.ts"), "export {};\n");
    const { removed } = await removeUnusedPlaced(
      state(),
      8,
      agentText({ scenarios: [], unused_placed: ["server/app.ts", "tests/app.test.ts"] }),
      placed,
    );
    const id = scenarioIdAfterRemoval("scenario-x", placed, removed);
    expect(await countCodeMapUse(state(), 8, id, true)).toBe(false);
    expect(await usageCount("scenario-x")).toBe(0);
  });

  it("bir dosya kaldıysa senaryo kullanılmış sayılır, sayaç artar (bugünkü davranış)", async () => {
    await mkdir(join(proj, "server"), { recursive: true });
    await mkdir(join(proj, "tests"), { recursive: true });
    await writeFile(join(proj, "server", "app.ts"), "export {};\n");
    await writeFile(join(proj, "tests", "app.test.ts"), "export {};\n");
    const { removed } = await removeUnusedPlaced(state(), 8, agentText({ scenarios: [], unused_placed: ["server/app.ts"] }), placed);
    const id = scenarioIdAfterRemoval("scenario-y", placed, removed);
    expect(await countCodeMapUse(state(), 8, id, true)).toBe(true);
    expect(await usageCount("scenario-y")).toBe(1);
  });
});

// Prompt 106 (koşu 71, 79): kapısı geçmemiş senaryo yeni projeye yerleştirilmez; kayıt kalır.
describe("yerleştirme yalnız kapısı geçmiş senaryolardan (prompt 106)", () => {
  const seedFailed = async (name: string) => {
    const a = await mkdtemp(join(tmpdir(), "mycl-codemap-F-"));
    try {
      await seedFiles(a);
      await recordCodeMapAfterGate({
        state: state(a),
        phase: 5,
        gatePassed: false,
        gatesPassed: [],
        agentText: agentText({ frameworks: ["react"], scenarios: [{ ...SCENARIO, name }] }),
      });
    } finally {
      await rm(a, { recursive: true, force: true });
    }
  };

  it("SAF: geçmemiş dışarıda; geçen ve alanı olmayan eski kayıt içeride", () => {
    const rec = (id: string, gate_passed?: boolean) =>
      ({ id, provenance: gate_passed === undefined ? {} : { gate_passed } }) as unknown as ScenarioRecord;
    expect(placeableScenarios([rec("a", false), rec("b", true), rec("c")]).map((r) => r.id)).toEqual(["b", "c"]);
  });

  it("geçmemiş senaryo puanlanan adaylarda yok; ileti süzüleni sayar", async () => {
    await seedMapFromProjectA(5, "node-npm", "Passed store");
    await seedFailed("Failed store");
    scoreCliMock.mockImplementation(miss);
    await prepareFromCodeMap(state(), config, 5, "store");
    const texts = (scoreCliMock.mock.calls[0]![2] as Array<{ text: string }>).map((c) => c.text);
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain("Passed store");
    expect(chatMock.mock.calls.some((c) => String(c[1]).includes("1 senaryo kaydı arandı (kapısı geçmemiş 1 senaryo yerleştirme dışı), isabet yok"))).toBe(true);
  });

  it("hepsi geçmemişse puanlama ve yerleştirme yok, ileti nedenli", async () => {
    await seedFailed("Failed store");
    scoreCliMock.mockImplementation(miss);
    const out = await prepareFromCodeMap(state(), config, 5, "store");
    expect(scoreCliMock).not.toHaveBeenCalled();
    expect(out.placed).toEqual([]);
    expect(out.promptAddition).toBe("");
    expect(chatMock.mock.calls.some((c) => String(c[1]).includes("0 senaryo kaydı arandı (kapısı geçmemiş 1 senaryo yerleştirme dışı), isabet yok"))).toBe(true);
  });
});

// Prompt 123 (deneme 97): var olan projeye (MyCL dışından açılmış ya da bir akışı tamamlanmış) başka projelerin senaryoları
// yerleştirilmez; 4 yinelemenin 4'ünde ilgisiz senaryolar yerleşmiş, bir kısmı projede kalmıştı. Kayıt tarafı değişmez.
describe("var olan projede yerleştirme yok (prompt 123)", () => {
  const EXISTING_MSG = "🗺️ Kod haritası: var olan projede başka projelerin senaryoları yerleştirilmez — haritasız devam.";
  async function completedFlow(root: string): Promise<void> {
    await mkdir(join(root, ".mycl"), { recursive: true });
    await writeFile(
      join(root, ".mycl", "audit.log"),
      `${JSON.stringify({ ts: 1, phase: 17, event: "phase-17-complete", caller: "mycl-orchestrator" })}\n`,
    );
  }
  const chatSaid = (text: string) => chatMock.mock.calls.some((c) => String(c[1]) === text);

  it("(a) denetim kaydında phase-17-complete var, stack bilinen → arama ve yerleştirme yok, ileti ve olay var", async () => {
    await seedMapFromProjectA();
    await completedFlow(proj);
    scoreCliMock.mockImplementation(hit);
    runCliMock.mockResolvedValue(bindingReply);
    expect(await prepareFromCodeMap(state(), config, 5, "A task list stored in the browser")).toEqual({ promptAddition: "", placed: [] });
    expect(scoreCliMock).not.toHaveBeenCalled();
    expect(existsSync(join(proj, "src"))).toBe(false);
    expect(chatSaid(EXISTING_MSG)).toBe(true);
    expect(await readFile(join(proj, ".mycl", "audit.log"), "utf8")).toContain('"event":"code-map-search"');
  });

  it("(b) tamamlanmış akış yok, projede Faz 5'in kodu var (Faz 8) → yerleştirme bugünkü gibi", async () => {
    await seedMapFromProjectA(8);
    await mkdir(join(proj, "src"), { recursive: true });
    await writeFile(join(proj, "src", "ui.js"), "export const ui = 1;\n");
    scoreCliMock.mockImplementation(hit);
    runCliMock.mockResolvedValue(bindingReply);
    const res = await prepareFromCodeMap(state(), config, 8, "A task list stored in the browser");
    expect(res.placed.map((p) => p.path)).toEqual(["src/todoStore.js", "src/todoView.js"]);
    expect(chatSaid(EXISTING_MSG)).toBe(false);
  });

  it("(c) origin foreign → yerleştirme yok (tamamlanmış akış olmasa da)", async () => {
    await seedMapFromProjectA();
    scoreCliMock.mockImplementation(hit);
    runCliMock.mockResolvedValue(bindingReply);
    const res = await prepareFromCodeMap({ ...state(), origin: "foreign" } as unknown as State, config, 5, "task list");
    expect(res).toEqual({ promptAddition: "", placed: [] });
    expect(scoreCliMock).not.toHaveBeenCalled();
    expect(chatSaid(EXISTING_MSG)).toBe(true);
  });

  it("(d) kayıt yolu (a) durumunda da çalışır: var olan projenin senaryosu haritaya yazılır", async () => {
    await completedFlow(proj);
    await seedFiles(proj);
    const out = await recordCodeMapAfterGate({ state: state(), phase: 5, gatePassed: true, gatesPassed: ["g"], agentText: agentText({ scenarios: [SCENARIO] }) });
    expect(out.recorded.some((id) => id.startsWith("scenario-"))).toBe(true);
  });

  it("stack bilinmeyen, kodu olan YENİ projede bugünkü ileti aynen", async () => {
    await seedFiles(proj);
    await prepareFromCodeMap(state(proj, "unknown"), config, 5, "task list");
    expect(chatSaid("🗺️ Kod haritası: projenin stack'i bilinmiyor ve projede kod var — aranmadı, haritasız devam (bugünkü akış).")).toBe(true);
    expect(chatSaid(EXISTING_MSG)).toBe(false);
  });
});
