// Prompt 233: proje kuralları dosyası (`.mycl/project-rules.md`). Dosya yoksa uzak model bir kez yazar (salt okunur çağrı,
// kullanıcı onayı, `wx`); dosya varsa hiçbir çağrı yapılmaz. Planın getirdiği, kurallarda olmayan kütüphane için tek soru.
// Faz 8 yerel yazarı seçili değilse yapı planı adımı bugünkü gibidir (kurallar çağrısı yok, iş tanımı bölümü yok).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codeText, oneLine } from "./helpers/source-text.js";

const h = vi.hoisted(() => ({ ask: vi.fn(), backend: vi.fn(() => "cli"), stack: vi.fn(() => "node-npm") }));
vi.mock("../src/config.js", async (orig) => ({ ...(await orig<typeof import("../src/config.js")>()), backendForRole: h.backend }));
vi.mock("../src/intent-router/handlers/command.js", async (orig) => ({
  ...(await orig<typeof import("../src/intent-router/handlers/command.js")>()),
  detectStack: h.stack,
}));
vi.mock("../src/escalation.js", async (orig) => ({
  ...(await orig<typeof import("../src/escalation.js")>()),
  escalatedModelEffort: () => ({ modelId: "m", modelLabel: "M", effort: "high" }),
}));
vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: vi.fn(),
  emitClaudeStream: vi.fn(),
  emitPhaseRunning: vi.fn(),
  emitPhaseIdle: vi.fn(),
}));
vi.mock("../src/behavior-consent-gate.js", async (orig) => ({
  ...(await orig<typeof import("../src/behavior-consent-gate.js")>()),
  askConsentChoice: h.ask,
}));

import { readAuditLog } from "../src/audit.js";
import { setNeverAsk } from "../src/auto-answer.js";
import { DEFAULT_PHASE8_WRITER, type MyclConfig } from "../src/config.js";
import { emitChatMessage } from "../src/ipc.js";
import {
  ensureProjectRules,
  newLibrariesFor,
  offerNewLibraries,
  PROJECT_RULES_EVENT,
  PROJECT_RULES_REL,
  PROJECT_RULES_SECTIONS,
  renderProjectRules,
  saveProjectRulesOnce,
  validateProjectRulesBlock,
  withLibrariesAdded,
  type ProjectRulesBlock,
} from "../src/project-rules.js";
import { runStructurePlanStep, STRUCTURE_PLAN_EVENT, STRUCTURE_PLAN_REL } from "../src/structure-plan.js";
import type { State } from "../src/types.js";

const ITER = 1_700_000_000_000;
const LOCAL = { phase8_writer: { ...DEFAULT_PHASE8_WRITER, kind: "ollama", ollama_model: "yerel:7b" } } as MyclConfig;
const REMOTE = {} as MyclConfig;
const BLOCK: ProjectRulesBlock = {
  naming: ["Fonksiyon adları camelCase."],
  layout: ["Kaynak src/, testler test/ altında."],
  style: ["ES modülleri."],
  errors: ["Hata fırlatılır, çağıran yakalar."],
  libraries: ["react — arayüz"],
  tests: ["vitest; dosya adı *.test.js."],
};
const fenced = (o: unknown) => "```json\n" + JSON.stringify(o) + "\n```";
const RULES_REPLY = fenced({ kind: "project_rules", ...BLOCK });

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "mycl-project-rules-"));
  h.ask.mockReset();
  vi.mocked(emitChatMessage).mockClear();
});
afterEach(() => {
  setNeverAsk(false);
  rmSync(root, { recursive: true, force: true });
});
const st = (o: Partial<State> = {}) => ({ project_root: root, iteration_started_at: ITER, spec_hash: "h", ...o }) as State;
const rulesPath = () => join(root, PROJECT_RULES_REL);
const details = async () => (await readAuditLog(root)).map((e) => `${e.event} ${e.detail}`);
const chat = () => vi.mocked(emitChatMessage).mock.calls.map((c) => String(c[1]));

describe("kurallar dosyası: saf", () => {
  it("blok: altı başlığın her biri dolu olmalı; metin sabit başlıklarla, sabit sırayla", () => {
    expect(validateProjectRulesBlock(null)).toEqual({ ok: false, error: "project_rules JSON bloğu yok" });
    expect(validateProjectRulesBlock({ ...BLOCK, errors: [" "] })).toEqual({ ok: false, error: '"Hata yönetimi" başlığı boş' });
    expect(validateProjectRulesBlock({ ...BLOCK, tests: undefined })).toEqual({ ok: false, error: '"Test biçimi" başlığı boş' });
    const v = validateProjectRulesBlock({ kind: "project_rules", ...BLOCK });
    expect(v).toEqual({ ok: true, rules: BLOCK });
    expect(PROJECT_RULES_SECTIONS.map((s) => s.title)).toEqual([
      "Adlandırma",
      "Klasör düzeni",
      "Kod üslubu",
      "Hata yönetimi",
      "Kullanılan kütüphaneler",
      "Test biçimi",
    ]);
    const text = renderProjectRules(BLOCK);
    expect(text.startsWith("# Proje kuralları\n")).toBe(true);
    const at = PROJECT_RULES_SECTIONS.map((s) => text.indexOf(`\n## ${s.title}\n`));
    expect(at.every((x, i) => x > 0 && (i === 0 || x > at[i - 1]!))).toBe(true);
    expect(text).toContain("## Kullanılan kütüphaneler\n- react — arayüz\n");
  });

  it("yeni kütüphane: başlıkta adı geçmeyen bağımlılık; satır başlığın sonuna, başlık yoksa dosyanın sonuna eklenir", () => {
    const text = renderProjectRules(BLOCK);
    expect(newLibrariesFor(text, [{ name: "React", purpose: "x" }, { name: "zod", purpose: "doğrulama" }]).map((d) => d.name)).toEqual(["zod"]);
    const out = withLibrariesAdded(text, [{ name: "zod", purpose: "doğrulama" }]);
    expect(out).toContain("- react — arayüz\n- zod — doğrulama\n\n## Test biçimi\n");
    expect(newLibrariesFor(out, [{ name: "zod", purpose: "x" }])).toEqual([]);
    // başka başlıkta geçen ad kütüphane sayılmaz
    const noSec = "# Proje kuralları\n\n## Adlandırma\n- zod adı geçiyor\n";
    expect(newLibrariesFor(noSec, [{ name: "zod", purpose: "p" }])).toHaveLength(1);
    expect(withLibrariesAdded(noSec, [{ name: "zod", purpose: "p" }])).toBe(
      "# Proje kuralları\n\n## Adlandırma\n- zod adı geçiyor\n\n## Kullanılan kütüphaneler\n- zod — p\n",
    );
    // son başlık kütüphanelerse satır dosya sonuna
    expect(withLibrariesAdded("## Kullanılan kütüphaneler\n- a — b\n", [{ name: "c", purpose: "d" }])).toBe("## Kullanılan kütüphaneler\n- a — b\n- c — d\n");
  });
});

describe("kurallar dosyası: yazım", () => {
  const call = (reply: string | Error) => {
    const sys: string[] = [];
    const msgs: string[] = [];
    const fn = vi.fn((s: string) => {
      sys.push(s);
      return async (m: string) => {
        msgs.push(m);
        if (reply instanceof Error) throw reply;
        return { ok: true, text: reply };
      };
    });
    return { fn, sys, msgs };
  };

  it("dosya varsa çağrı yok, soru yok, kayıt yok; metin aynen döner ve dosyaya dokunulmaz", async () => {
    mkdirSync(join(root, ".mycl"), { recursive: true });
    writeFileSync(rulesPath(), "benim kurallarım\n");
    const c = call(RULES_REPLY);
    expect(await ensureProjectRules(st(), REMOTE, { spec: "S", stack: "node-npm", call: c.fn })).toBe("benim kurallarım\n");
    expect(c.fn).not.toHaveBeenCalled();
    expect(h.ask).not.toHaveBeenCalled();
    expect(readFileSync(rulesPath(), "utf-8")).toBe("benim kurallarım\n");
    expect(await details()).toEqual([]);
    // boş dosya da "var" sayılır
    writeFileSync(rulesPath(), "");
    expect(await ensureProjectRules(st(), REMOTE, { spec: "S", stack: "node-npm", call: c.fn })).toBe("");
    expect(c.fn).not.toHaveBeenCalled();
  });

  it("tek kayıt yolu var olan dosyanın üstüne yazmaz", async () => {
    expect(await saveProjectRulesOnce(root, "ilk\n")).toBe(true);
    expect(await saveProjectRulesOnce(root, "ikinci\n")).toBe(false);
    expect(readFileSync(rulesPath(), "utf-8")).toBe("ilk\n");
  });

  it("dosya yoksa: tek salt okunur çağrı (spec ve stack profili), taslak gösterilir, onayla kaydedilir", async () => {
    h.ask.mockResolvedValue("Kaydet");
    const c = call(RULES_REPLY);
    const out = await ensureProjectRules(st(), REMOTE, { spec: "SPEC-METNİ", stack: "node-npm", call: c.fn });
    expect(out).toBe(renderProjectRules(BLOCK));
    expect(readFileSync(rulesPath(), "utf-8")).toBe(out);
    expect(c.fn).toHaveBeenCalledTimes(1);
    expect(c.msgs).toEqual(["Read the project and emit the project_rules JSON block now."]);
    expect(c.sys[0]).toContain("SPEC-METNİ");
    expect(c.sys[0]).toContain("node-npm\nCommands from MyCL's stack profile:\n- install:");
    expect(c.sys[0]).toContain("\n- test: `npm test`");
    expect(c.sys[0]).toContain('{"kind":"project_rules","naming":["..."]');
    expect(h.ask).toHaveBeenCalledTimes(1);
    expect(h.ask.mock.calls[0]![1]).toEqual(["Kaydet", "Kaydetme"]);
    expect(chat().some((m) => m.startsWith(`📏 Proje kuralları taslağı (${PROJECT_RULES_REL}):\n\n# Proje kuralları`))).toBe(true);
    expect(await details()).toEqual([`${PROJECT_RULES_EVENT} saved asked=evet rules=6`]);
  });

  it("kaydetme → dosya yok, null, görünür satır ve kayıt", async () => {
    h.ask.mockResolvedValue("Kaydetme");
    expect(await ensureProjectRules(st(), REMOTE, { spec: "S", stack: "node-npm", call: call(RULES_REPLY).fn })).toBeNull();
    expect(existsSync(rulesPath())).toBe(false);
    expect(chat()).toContain("ℹ️ Proje kuralları kaydedilmedi — bu istekte Faz 8 kodu bugünkü uzak yazarla yazılır.");
    expect(await details()).toEqual([`${PROJECT_RULES_EVENT} declined`]);
  });

  it("hiçbir şey sorma kipi → sorulmadan kaydedilir, taslak ve kayıt görünür", async () => {
    setNeverAsk(true);
    expect(await ensureProjectRules(st(), REMOTE, { spec: "S", stack: "node-npm", call: call(RULES_REPLY).fn })).toBe(renderProjectRules(BLOCK));
    expect(h.ask).not.toHaveBeenCalled();
    expect(chat()).toContain(`📏 Proje kuralları sorulmadan kaydedildi (hiçbir şey sorma kipi): ${PROJECT_RULES_REL}`);
    expect(await details()).toEqual([`${PROJECT_RULES_EVENT} saved asked=hayır rules=6`]);
  });

  it("geçersiz blok, düşen çağrı ya da durdurma → dosya yok, null, görünür satır", async () => {
    expect(await ensureProjectRules(st(), REMOTE, { spec: "S", stack: "node-npm", call: call(fenced({ kind: "project_rules", ...BLOCK, style: [] })).fn })).toBeNull();
    expect(await ensureProjectRules(st(), REMOTE, { spec: "S", stack: "node-npm", call: call(new Error("ağ")).fn })).toBeNull();
    const c = call(RULES_REPLY);
    expect(await ensureProjectRules(st(), REMOTE, { spec: "S", stack: "node-npm", call: c.fn, aborted: () => true })).toBeNull();
    expect(c.msgs).toEqual([]);
    expect(existsSync(rulesPath())).toBe(false);
    expect(h.ask).not.toHaveBeenCalled();
    expect(await details()).toEqual([
      `${PROJECT_RULES_EVENT} none reason="Kod üslubu" başlığı boş`,
      `${PROJECT_RULES_EVENT} none reason=çağrı düştü: Error: ağ`,
      `${PROJECT_RULES_EVENT} none reason=durduruldu`,
    ]);
    expect(chat()).toContain("⚠️ Proje kuralları yazılamadı (durduruldu) — bu istekte Faz 8 kodu bugünkü uzak yazarla yazılır.");
  });
});

describe("yeni kütüphane sorusu", () => {
  const seed = () => {
    mkdirSync(join(root, ".mycl"), { recursive: true });
    writeFileSync(rulesPath(), renderProjectRules(BLOCK));
  };
  const deps = [
    { name: "react", purpose: "arayüz" },
    { name: "zod", purpose: "doğrulama" },
  ];
  it("evet → yalnız yeni olan eklenir; hayır → dosyaya dokunulmaz", async () => {
    seed();
    h.ask.mockResolvedValueOnce("Ekle");
    await offerNewLibraries(root, deps);
    expect(h.ask.mock.calls[0]![0]).toContain("zod (doğrulama)");
    expect(h.ask.mock.calls[0]![0]).not.toContain("react");
    expect(h.ask.mock.calls[0]![1]).toEqual(["Ekle", "Ekleme"]);
    const after = readFileSync(rulesPath(), "utf-8");
    expect(after).toContain("- react — arayüz\n- zod — doğrulama\n");
    // artık yeni yok → soru yok
    await offerNewLibraries(root, deps);
    expect(h.ask).toHaveBeenCalledTimes(1);
    h.ask.mockResolvedValueOnce("Ekleme");
    await offerNewLibraries(root, [{ name: "lodash", purpose: "yardımcılar" }]);
    expect(readFileSync(rulesPath(), "utf-8")).toBe(after);
    expect(await details()).toEqual([`${PROJECT_RULES_EVENT} libraries added=zod`, `${PROJECT_RULES_EVENT} libraries declined=lodash`]);
  });
  it("hiçbir şey sorma kipi → sorulmaz, güncellenmez, görünür yazılır; dosya yoksa hiçbir şey yapılmaz", async () => {
    await offerNewLibraries(root, deps);
    expect(existsSync(rulesPath())).toBe(false);
    seed();
    setNeverAsk(true);
    await offerNewLibraries(root, deps);
    expect(h.ask).not.toHaveBeenCalled();
    expect(readFileSync(rulesPath(), "utf-8")).toBe(renderProjectRules(BLOCK));
    expect(chat()).toContain("ℹ️ Plan kurallarda olmayan kütüphane getiriyor (zod); hiçbir şey sorma kipinde kurallar dosyası güncellenmedi.");
    expect(await details()).toEqual([`${PROJECT_RULES_EVENT} libraries not-asked=zod`]);
  });
});

describe("yapı planı adımı ile birlikte", () => {
  const SPEC = "# Spec\n\n## Acceptance criteria\n- **AC1**: one\n";
  const approved = () => {
    mkdirSync(join(root, ".mycl"), { recursive: true });
    writeFileSync(join(root, ".mycl", "approved-spec.md"), SPEC);
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src", "app.js"), "export function makeApp(port: number) {}\n");
    return st({ spec_approved: true, spec_hash: createHash("sha256").update(SPEC, "utf-8").digest("hex") });
  };
  const jobPlan = fenced({
    kind: "structure_plan",
    files: [
      {
        path: "src/feature.js",
        action: "create",
        acs: ["AC1"],
        purpose: "özellik",
        signatures: ["makeFeature(): string"],
        uses: [{ path: "src/app.js", signatures: ["makeApp(port: number)"] }],
        rules: ["Fonksiyon adları camelCase."],
      },
      { path: "test/feature.test.js", action: "create", acs: ["AC1"], purpose: "tests" },
    ],
    dependencies: [{ name: "left-pad", purpose: "dolgu" }],
  });
  const plainPlan = fenced({
    kind: "structure_plan",
    files: [
      { path: "src/feature.js", action: "create", acs: ["AC1"], purpose: "özellik" },
      { path: "test/feature.test.js", action: "create", acs: ["AC1"], purpose: "tests" },
    ],
  });
  const planCall = (...replies: string[]) => {
    const sys: string[] = [];
    const msgs: string[] = [];
    let i = 0;
    const fn = vi.fn((s: string) => {
      sys.push(s);
      return async (m: string) => {
        msgs.push(m);
        return { ok: true, text: replies[Math.min(i++, replies.length - 1)]! };
      };
    });
    return { fn, sys, msgs };
  };
  const sealed = () => JSON.parse(readFileSync(join(root, STRUCTURE_PLAN_REL), "utf-8"));

  it("yerel yazar seçili değilse kurallar çağrısı yok, plan çağrısında iş tanımı bölümü yok", async () => {
    const state = approved();
    const rulesCall = vi.fn();
    const p = planCall(plainPlan);
    expect((await runStructurePlanStep(state, REMOTE, { call: p.fn, rulesCall }))?.structure_plan).toBeDefined();
    expect(rulesCall).not.toHaveBeenCalled();
    expect(p.sys[0]).not.toContain("Job definition");
    expect(p.sys[0]).toContain("follow what the project actually uses.\n\n## Output");
    expect(existsSync(rulesPath())).toBe(false);
    expect(Object.keys(sealed().files[0]).sort()).toEqual(["acs", "action", "adds", "path", "purpose"]);
  });

  it("kurallar dosyası varsa yazılmaz; plan çağrısı iş tanımı bölümünü ve kuralları taşır; iş tanımlı plan mühürlenir", async () => {
    const state = approved();
    const rules = "# Proje kuralları\n\nKURAL-METNİ\n\n## Kullanılan kütüphaneler\n- left-pad — dolgu\n";
    writeFileSync(rulesPath(), rules);
    const rulesCall = vi.fn();
    const p = planCall(jobPlan);
    expect((await runStructurePlanStep(state, LOCAL, { call: p.fn, rulesCall }))?.structure_plan).toBeDefined();
    expect(rulesCall).not.toHaveBeenCalled();
    expect(p.sys[0]).toContain("## Job definition for the local code writer");
    expect(p.sys[0]).toContain("KURAL-METNİ");
    expect(sealed().files[0]).toMatchObject({ signatures: ["makeFeature(): string"], uses: [{ path: "src/app.js", signatures: ["makeApp(port: number)"] }] });
    expect(h.ask).not.toHaveBeenCalled(); // left-pad kurallarda var
    expect(readFileSync(rulesPath(), "utf-8")).toBe(rules);
    expect((await details()).map((d) => d.split(" ")[0])).toEqual([STRUCTURE_PLAN_EVENT]);
  });

  it("iş tanımı eksik plan bugünkü onarım çağrısına hata olarak gider", async () => {
    const state = approved();
    writeFileSync(rulesPath(), "kurallar\n");
    const p = planCall(plainPlan, jobPlan);
    h.ask.mockResolvedValue("Ekleme");
    expect((await runStructurePlanStep(state, LOCAL, { call: p.fn }))?.structure_plan).toBeDefined();
    expect(p.msgs).toHaveLength(2);
    expect(p.msgs[1]).toContain("files[0] (src/feature.js): signatures must be a non-empty array");
    expect(p.msgs[1]).toContain("files[0] (src/feature.js): rules must be a non-empty array");
  });

  it("kurallar dosyası yoksa önce kurallar yazılır (onay), sonra plan; planın yeni kütüphanesi için soru", async () => {
    const state = approved();
    const order: string[] = [];
    const rulesCall = vi.fn(() => async () => (order.push("kurallar"), { ok: true, text: RULES_REPLY }));
    const p = planCall(jobPlan);
    const planFn = vi.fn((s: string) => {
      const inner = p.fn(s);
      return async (m: string) => (order.push("plan"), inner(m));
    });
    h.ask.mockResolvedValueOnce("Kaydet").mockResolvedValueOnce("Ekle");
    expect((await runStructurePlanStep(state, LOCAL, { call: planFn, rulesCall }))?.structure_plan).toBeDefined();
    expect(order).toEqual(["kurallar", "plan"]);
    expect(p.sys[0]).toContain("- Fonksiyon adları camelCase.");
    expect(readFileSync(rulesPath(), "utf-8")).toContain("- react — arayüz\n- left-pad — dolgu\n");
    expect(await details()).toEqual([
      `${PROJECT_RULES_EVENT} saved asked=evet rules=6`,
      expect.stringMatching(new RegExp(`^${STRUCTURE_PLAN_EVENT} modify=0 create=2 `)),
      `${PROJECT_RULES_EVENT} libraries added=left-pad`,
    ]);
  });

  it("kurallar kaydedilmezse plan bugünkü gibi (iş tanımsız) çıkar", async () => {
    const state = approved();
    h.ask.mockResolvedValue("Kaydetme");
    const p = planCall(plainPlan);
    expect((await runStructurePlanStep(state, LOCAL, { call: p.fn, rulesCall: () => async () => ({ ok: true, text: RULES_REPLY }) }))?.structure_plan).toBeDefined();
    expect(p.sys[0]).not.toContain("Job definition");
    expect(existsSync(rulesPath())).toBe(false);
    expect(h.ask).toHaveBeenCalledTimes(1);
  });
});

describe("prompt 236: boş proje (stack bilinmiyor)", () => {
  const SPEC = "# Spec\n\n## Acceptance criteria\n- **AC1**: one\n";
  const fresh = (o: Partial<State> = {}) => {
    mkdirSync(join(root, ".mycl"), { recursive: true });
    writeFileSync(join(root, ".mycl", "approved-spec.md"), SPEC);
    return st({ spec_approved: true, spec_hash: createHash("sha256").update(SPEC, "utf-8").digest("hex"), ...o });
  };
  // Boş projede dosyalar diskte yok: "kullandığı dosya" imzası planın kendi içinden doğrulanır; bağımlılık bildirimi iş tanımı taşımaz.
  const newPlan = fenced({
    kind: "structure_plan",
    files: [
      { path: "requirements.txt", action: "create", acs: ["AC1"], purpose: "bağımlılıklar" },
      { path: "wallet/store.py", action: "create", acs: ["AC1"], purpose: "depo", signatures: ["def balance(user: str) -> int"], uses: [], rules: ["snake_case"] },
      {
        path: "wallet/app.py",
        action: "create",
        acs: ["AC1"],
        purpose: "API",
        signatures: ["def create_app() -> Flask"],
        uses: [{ path: "wallet/store.py", signatures: ["def balance(user: str) -> int"] }],
        rules: ["snake_case"],
      },
      { path: "tests/test_app.py", action: "create", acs: ["AC1"], purpose: "tests" },
    ],
    dependencies: [{ name: "flask", purpose: "web" }],
  });
  const planFn = (...replies: string[]) => {
    const sys: string[] = [];
    const msgs: string[] = [];
    let i = 0;
    const fn = vi.fn((sp: string) => {
      sys.push(sp);
      return async (m: string) => (msgs.push(m), { ok: true, text: replies[Math.min(i++, replies.length - 1)]! });
    });
    return { fn, sys, msgs };
  };
  beforeEach(() => h.stack.mockReturnValue("unknown"));
  afterEach(() => h.stack.mockReturnValue("node-npm"));

  it("yerel yazar açık, istenen dil belli: kurallar varsayılan stack profiliyle yazılır, iş tanımlı plan mühürlenir", async () => {
    const rulesSys: string[] = [];
    const rulesCall = vi.fn((sp: string) => (rulesSys.push(sp), async () => ({ ok: true, text: RULES_REPLY })));
    h.ask.mockResolvedValueOnce("Kaydet").mockResolvedValueOnce("Ekle");
    const p = planFn(newPlan);
    const patch = await runStructurePlanStep(fresh({ requested_language: "python" }), LOCAL, { call: p.fn, rulesCall });
    expect(patch?.structure_plan).toBeDefined();
    expect(rulesSys[0]).toContain("python-pip");
    expect(existsSync(rulesPath())).toBe(true);
    expect(p.msgs).toHaveLength(1); // tek çağrı: plan kendi içinden doğrulandı, onarım yok
    const files = JSON.parse(readFileSync(join(root, STRUCTURE_PLAN_REL), "utf-8")).files;
    expect(files.map((f: { path: string }) => f.path)).toEqual(["requirements.txt", "wallet/store.py", "wallet/app.py", "tests/test_app.py"]);
    expect(Object.keys(files[0]).sort()).toEqual(["acs", "action", "adds", "path", "purpose"]);
  });

  it("planda olmayan dosyanın ya da planda olmayan imzanın kullanımı reddedilir (sessiz geçme yok)", async () => {
    const state = fresh({ requested_language: "python" });
    writeFileSync(rulesPath(), "kurallar\n");
    const bad = newPlan.replace('"signatures":["def balance(user: str) -> int"]}]', '"signatures":["def missing() -> int"]}]');
    const p = planFn(bad, newPlan);
    expect((await runStructurePlanStep(state, LOCAL, { call: p.fn }))?.structure_plan).toBeDefined();
    expect(p.msgs).toHaveLength(2);
    expect(p.msgs[1]).toContain("wallet/app.py uses wallet/store.py");
  });

  it("istenen dil belirtilmedi: plan yok, neden görünür, çağrı yok", async () => {
    const p = planFn(newPlan);
    const rulesCall = vi.fn();
    const patch = await runStructurePlanStep(fresh({ requested_language: "unspecified" }), LOCAL, { call: p.fn, rulesCall });
    expect(patch?.structure_plan).toBeUndefined();
    expect(p.fn).not.toHaveBeenCalled();
    expect(rulesCall).not.toHaveBeenCalled();
    expect(chat()).toContain(
      "ℹ️ Yapı planı çıkarılmadı (stack bilinmiyor ve istekte dil belirtilmedi (boş projede plan istenen dilin varsayılan stack'iyle çıkar)) — ajan bugünkü gibi iş paketiyle sürüyor.",
    );
  });

  it("yerel yazar kapalı: bugünkü gibi plan yok, aynı ileti (istenen dil belli olsa da)", async () => {
    const p = planFn(newPlan);
    const patch = await runStructurePlanStep(fresh({ requested_language: "python" }), REMOTE, { call: p.fn });
    expect(patch?.structure_plan).toBeUndefined();
    expect(p.fn).not.toHaveBeenCalled();
    expect(chat()).toContain("ℹ️ Yapı planı çıkarılmadı (stack bilinmiyor (ilk kurulum ya da tanınmayan proje)) — ajan bugünkü gibi iş paketiyle sürüyor.");
  });
});

describe("kablolama (kaynak metni)", () => {
  const read = (f: string) => oneLine(codeText(readFileSync(new URL(f, import.meta.url), "utf-8")));
  it("tek yazıcı: dosya varken çağrı yok; salt okunur tek çağrı; kayıt wx ile", () => {
    const pr = read("../src/project-rules.ts");
    expect(pr).toContain("const existing = await readProjectRules(root); if (existing !== null) return existing;");
    expect(pr.split("runClaudeCli(").length - 1).toBe(1);
    expect(pr).toContain('allowedTools: ["Read", "Grep", "Glob"],');
    expect(pr).toContain("disallowedTools: READ_ONLY_DISALLOWED_TOOLS,");
    expect(pr).toContain('flag: "wx"');
  });
  it("plan adımı kuralları yalnız yerel yazar seçiliyken ister", () => {
    const sp = read("../src/structure-plan.ts");
    expect(sp).toContain("const rules = isLocalWriterSelected(config) ? await ensureProjectRules(state, config, { spec, stack, aborted: deps.aborted, call: deps.rulesCall }) : null;");
    expect(sp).toContain("if (rules !== null) await offerNewLibraries(root, outcome.plan.dependencies);");
  });
});
