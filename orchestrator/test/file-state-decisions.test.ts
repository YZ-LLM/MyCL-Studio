// Prompt 221 (deneme 227-229): dört karar "bu ajan hangi dosyayı değiştirdi" sorusunu yalnız araç çağrılarından cevaplamaz; var olan
// dosya durumu ölçüsü de girer. Her madde için en küçük "yazma olayı yok, dosya durumu değişti" testi (geçici git deposu ya da saf işlev).
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  attempts: [] as Array<(root: string) => Promise<void>>,
  chat: [] as string[],
}));
vi.mock("../src/codegen/backend.js", async (orig) => ({
  ...(await orig<typeof import("../src/codegen/backend.js")>()),
  createCodegenBackend: (opts: { state: { project_root: string } }) => {
    const step = h.attempts.shift();
    return {
      abort() {},
      async run() {
        if (step) await step(opts.state.project_root);
        return { kind: "done" as const, turns: 1 };
      },
    };
  },
}));
vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: vi.fn((_role: string, text: string) => {
    h.chat.push(text);
  }),
  emitAskq: vi.fn(),
}));

import { readAuditLog } from "../src/audit.js";
import type { MyclConfig } from "../src/config.js";
import { copySourceTree, disarmRollback } from "../src/fix-snapshot.js";
import { requestChangedFiles } from "../src/fix/scope.js";
import { fixChangedFiles, fixFileStateExtras, GATE_AUTOFIX_FILE_STATE_EVENT, runGateAutofix } from "../src/gate-autofix.js";
import { recordIterationBase } from "../src/git.js";
import { Phase5Controller, PHASE5_FILE_STATE_EVENT, phase5FileStateChanges } from "../src/phase-5.js";
import {
  ADVERSARIAL_FILE_STATE_EVENT,
  adversarialFileStateTests,
  decideTddGate,
  gateDebtFileStateExtras,
  Phase8Controller,
  TECH_DEBT_FILE_STATE_EVENT,
} from "../src/phase-8.js";
import { scanGateTechDebt } from "../src/phase-9-tech-debt.js";
import type { State } from "../src/types.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const git = (dir: string, ...args: string[]) =>
  spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf-8" });
const src = (rel: string) => oneLine(codeText(readFileSync(new URL(`../src/${rel}`, import.meta.url), "utf-8")));

describe("geçici git deposu: istek tabanı", () => {
  let dir = "";
  let home = "";
  let state: State;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-p221-"));
    home = await mkdtemp(join(tmpdir(), "mycl-p221-home-"));
    process.env.MYCL_HOME = home; // ağaç kirliyse kapı düzeltmesinin kopya yedeği gerçek ana dizine gitmesin
    git(dir, "init", "-q");
    await writeFile(join(dir, ".gitignore"), ".mycl/\n");
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "src", "old.ts"), "export const old = 1;\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "base");
    const base = await recordIterationBase(dir, 1000);
    if (!base.ok) throw new Error(base.reason);
    state = { project_root: dir, iteration_started_at: 1000, iteration_base_ref: base.ref, iteration_base_ts: 1000, iteration_count: 1 } as unknown as State;
    h.chat = [];
    h.attempts = [];
  });
  afterEach(async () => {
    disarmRollback();
    delete process.env.MYCL_HOME;
    await rm(dir, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  });

  it("madde 1: kabukla yazılan borçlu üretim dosyası (yazma olayı yok) taramaya girer ve Faz 8 kapısını düşürür; kayıtta görünür", async () => {
    await mkdir(join(dir, "app"), { recursive: true });
    await writeFile(join(dir, "app", "service.py"), "def total(x):\n    # TODO: indirim kuralı eklenecek\n    return x\n");
    const ctrl = new Phase8Controller({ state, config: {} as MyclConfig, spec: {} as never }) as unknown as {
      debtScopeFromFileState(touched: readonly string[]): Promise<string[]>;
    };
    const extra = await ctrl.debtScopeFromFileState([]);
    expect(extra).toEqual(["app/service.py"]);
    const scan = await scanGateTechDebt(dir, extra, new Set());
    expect(scan.debtPaths.map((p) => p.replace(`${dir}/`, ""))).toEqual(["app/service.py"]);
    const gate = decideTddGate({
      isFixMode: false,
      acIds: [],
      acCov: { tagged: false, covered: [], uncovered: [] },
      greens: 3,
      minGreens: 3,
      reds: 1,
      lastEvent: "tdd-green",
      finalSuiteRun: true,
      techDebtCount: scan.debtPaths.length,
      techDebtPaths: scan.debtPaths,
      techDebtFindings: scan.findings,
      reproOk: true,
    });
    expect(gate.pass).toBe(false);
    expect(gate.reasons.join(" | ")).toContain("1 dosyada tech debt: app/service.py:2 [todo_comment]");
    const ev = (await readAuditLog(dir)).find((e) => e.event === TECH_DEBT_FILE_STATE_EVENT);
    expect(ev?.detail).toBe("files=1 faz8_yazma_kaydi=0 | app/service.py");
  }, 20_000);

  it("madde 1, kural 14: olay listesindeki dosya ikinci kez eklenmez ve kayıt yazılmaz (yazma olayları tam olan iş)", async () => {
    await writeFile(join(dir, "src", "fee.ts"), "export const fee = 2;\n");
    const ctrl = new Phase8Controller({ state, config: {} as MyclConfig, spec: {} as never }) as unknown as {
      debtScopeFromFileState(touched: readonly string[]): Promise<string[]>;
    };
    expect(await ctrl.debtScopeFromFileState([join(dir, "src", "fee.ts")])).toEqual([]);
    expect((await readAuditLog(dir)).some((e) => e.event === TECH_DEBT_FILE_STATE_EVENT)).toBe(false);
  }, 20_000);

  it("istek tabanı yoksa liste null; tarama bugünkü olay listesiyle koşar, neden görünür yazılır", async () => {
    const noBase = { ...state, iteration_base_ref: undefined } as unknown as State;
    expect(await requestChangedFiles(noBase)).toBeNull();
    expect(h.chat.some((t) => t.includes("istek tabanı kaydedilmemiş"))).toBe(true);
    const ctrl = new Phase8Controller({ state: noBase, config: {} as MyclConfig, spec: {} as never }) as unknown as {
      debtScopeFromFileState(touched: readonly string[]): Promise<string[]>;
    };
    expect(await ctrl.debtScopeFromFileState([])).toEqual([]);
  }, 20_000);

  it("madde 3: düzeltici Edit kullanmadan kaynak dosyası yazdı → birleşik listede; test ürünleri (veritabanı, önbellek) girmez", async () => {
    h.attempts = [
      async (root) => {
        await writeFile(join(root, "src", "b.ts"), "export const b = 2;\n");
        await writeFile(join(root, "app.db"), "sqlite");
        await mkdir(join(root, ".pytest_cache", "v"), { recursive: true });
        await writeFile(join(root, ".pytest_cache", "v", "lastfailed"), "{}");
      },
    ];
    const config = { selected_models: { main: "m" }, api_keys: { main: "" }, claude_code_flags: { betas: [] } } as unknown as MyclConfig;
    const r = await runGateAutofix(state, config, 10, "Faz 10", "x");
    expect(r.ran).toBe(true);
    expect(r.editedFiles).toEqual([]);
    expect(r.fileStateFiles).toEqual(["src/b.ts"]);
    expect(fixChangedFiles(r)).toEqual(["src/b.ts"]);
    const ev = (await readAuditLog(dir)).find((e) => e.event === GATE_AUTOFIX_FILE_STATE_EVENT);
    expect(ev?.phase).toBe(10);
    expect(ev?.detail).toBe("files=1 edit_kaydi=0 | src/b.ts");
  }, 20_000);

  it("madde 3, kural 14: düzeltici hiçbir kaynak dosyası değiştirmediyse sonuç ve kararlar bugünküyle aynı", async () => {
    h.attempts = [async (root) => writeFile(join(root, "app.db"), "sqlite")];
    const config = { selected_models: { main: "m" }, api_keys: { main: "" }, claude_code_flags: { betas: [] } } as unknown as MyclConfig;
    const r = await runGateAutofix(state, config, 10, "Faz 10", "x");
    expect(r.fileStateFiles).toBeUndefined();
    expect(fixChangedFiles(r)).toBe(r.editedFiles);
    expect((await readAuditLog(dir)).some((e) => e.event === GATE_AUTOFIX_FILE_STATE_EVENT)).toBe(false);
  }, 20_000);
});

describe("madde 2: Faz 5 'değişiklik gerekmedi' kararı faz başı yedeğine göre", () => {
  let dir = "";
  let backup = "";
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-p221-p5-"));
    backup = await mkdtemp(join(tmpdir(), "mycl-p221-p5-yedek-"));
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "package.json"), "{}\n");
    await writeFile(join(dir, "src", "App.tsx"), "export const App = () => null;\n");
    await rm(backup, { recursive: true, force: true });
    await copySourceTree(dir, backup);
    h.chat = [];
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(backup, { recursive: true, force: true });
  });
  const ctrlOf = (snap: unknown) => {
    const c = new Phase5Controller({ state: { project_root: dir } as unknown as State, config: {} as MyclConfig, spec: {} as never });
    (c as unknown as { phaseStartSnap: unknown }).phaseStartSnap = snap;
    return c as unknown as { filesChangedSincePhaseStart(): Promise<string[] | null> };
  };

  it("kabukla yazılan arayüz dosyası (yazma olayı yok) görülür; MyCL çıktıları ve test çıktısı klasörü sayılmaz", async () => {
    await writeFile(join(dir, "src", "Card.tsx"), "export const Card = () => null;\n");
    await mkdir(join(dir, "devs"), { recursive: true });
    await writeFile(join(dir, "devs", "notes.md"), "# not\n");
    await mkdir(join(dir, "test-results"), { recursive: true });
    await writeFile(join(dir, "test-results", "run.js"), "x\n");
    expect(await ctrlOf({ method: "copy", dir: backup }).filesChangedSincePhaseStart()).toEqual(["src/Card.tsx"]);
  }, 20_000);

  it("kural 14: hiçbir şey değişmediyse boş liste (bugünkü 'değişiklik gerekmedi'); yedek yoksa null ve görünür not", async () => {
    expect(await ctrlOf({ method: "copy", dir: backup }).filesChangedSincePhaseStart()).toEqual([]);
    expect(await ctrlOf(undefined).filesChangedSincePhaseStart()).toBeNull();
    expect(h.chat.some((t) => t.includes("bu fazda değişen dosyalar ölçülemedi"))).toBe(true);
  }, 20_000);

  it("saf süzgeç: MyCL'in kendi çıktıları ve bağımlılık klasörleri elenir", () => {
    expect(
      phase5FileStateChanges(["src/A.tsx", ".mycl/audit.log", "devs/x.md", "docs/guide-shots/a.png", "node_modules/a/b.js", "playwright-report/i.html", "index.html"]),
    ).toEqual(["src/A.tsx", "index.html"]);
  });

  it("kablolama: karar dalı dosya durumunu 'ZATEN karşılıyor' iletisinden ve olayından ÖNCE ölçer", () => {
    const p5 = src("phase-5.ts");
    const branch = p5.indexOf('if (after.kind === "no_change_needed") {');
    const measured = p5.indexOf("const shellWritten = await this.filesChangedSincePhaseStart();", branch);
    expect(measured).toBeGreaterThan(branch);
    expect(p5.indexOf("event: PHASE5_FILE_STATE_EVENT,", measured)).toBeGreaterThan(measured);
    expect(p5.indexOf('event: "phase-5-no-change-needed"', measured)).toBeGreaterThan(measured);
    expect(p5).toContain("if (!isTweakMode) this.phaseStartSnap = await snapshotAttemptStart(this.state.project_root, Date.now());");
    expect(PHASE5_FILE_STATE_EVENT).toBe("phase-5-file-state-writes");
  });
});

describe("saf: süzgeçler", () => {
  it("madde 1: borç taramasına yalnız çalışan üretim kodu girer (test, kök ayarı, test çıktısı klasörü girmez)", () => {
    expect(
      gateDebtFileStateExtras([
        "app/service.py",
        "src/a.test.ts",
        "vite.config.ts",
        "playwright.config.ts",
        "mycl-e2e/smoke.e2e.ts",
        "playwright-report/trace/app.js",
        "src/styles.css",
        "app/service.py",
      ]),
    ).toEqual(["app/service.py"]);
  });

  it("madde 3: Edit kaydındakiler tekrar girmez; kaynak, kök ayarı ve bildirim dosyası girer; ürünler girmez", () => {
    const root = "/p";
    expect(
      fixFileStateExtras(
        root,
        ["/p/src/a.ts"],
        ["src/a.ts", "src/b.py", "package.json", "tsconfig.json", "app.db", ".coverage", "coverage/x.js", "src/__pycache__/b.cpython-312.pyc", "test-results/r.js", "README.md"],
        ["package.json"],
      ),
    ).toEqual(["package.json", "src/b.py", "tsconfig.json"]);
    expect(fixChangedFiles({ editedFiles: ["/p/src/a.ts"], fileStateFiles: ["src/b.py"] })).toEqual(["/p/src/a.ts", "src/b.py"]);
  });

  it("madde 4: çağrıda beliren test dosyaları; önceden olan, Write ile yazılan ve test olmayan dosya girmez", () => {
    const before = ["tests/test_old.py", "app/main.py"];
    const after = ["tests/test_old.py", "app/main.py", "tests/test_attack.py", "tests/test_written.py", "app/app.db", "probe.mjs"];
    expect(adversarialFileStateTests(before, after, ["/p/tests/test_written.py"], "/p")).toEqual(["tests/test_attack.py"]);
    expect(ADVERSARIAL_FILE_STATE_EVENT).toBe("adversarial-file-state-tests");
  });
});

describe("kablolama", () => {
  it("madde 1: kapı taraması olay listesi ∪ dosya durumu ile; kapı sayısı taramanın borçlu dosyalarından", () => {
    const p8 = src("phase-8.ts");
    expect(p8).toContain("const fromFileState = await this.debtScopeFromFileState(touched);");
    expect(p8).toContain(
      'const debtScan = await scanGateTechDebt( this.state.project_root, [...touched, ...fromFileState], await readAcceptedTechDebtKeys(this.state.project_root, "phase-8"), );',
    );
    expect(p8).toContain("const techDebtCount = techDebtPaths.length;");
  });

  it("madde 3: kurulum, yeniden başlatma ve geç düzeltme kararları birleşik listeyle; bütünlük denetimi Edit listesi ve yedekle aynen", () => {
    const idx = src("index.ts");
    expect(idx).toContain("for (const f of fixChangedFiles(fix13)) sec13Edited.add(f);");
    expect(idx).toContain("const inst13 = fix13.ran ? await installAfterFixIfNeeded(state, fixChangedFiles(fix13)) : null;");
    expect(idx).toContain("const inst = fix.ran ? await installAfterFixIfNeeded(state, fixChangedFiles(fix)) : null;");
    expect(idx).toContain("const reinst = await installAfterFixIfNeeded(state, fixChangedFiles(courtFix));");
    expect(idx.split("await restartAppAfterInPhaseFix(state, next, courtFix ? fixChangedFiles(courtFix) : [], gateFixInstallFailed);").length - 1).toBe(2);
    expect(idx).toContain("const late = await lateFixRecheck(state, next, courtFix ? fixChangedFiles(courtFix) : []);");
    const p8 = src("phase-8.ts");
    expect(p8).toContain("const inst = fix.ran ? await d.install(fixChangedFiles(fix)) : null;");
    expect(p8).toContain("const inst = fix.ran ? await installAfterFixIfNeeded(this.state, fixChangedFiles(fix)) : null;");
    const ga = src("gate-autofix.ts");
    expect(ga.split("check = await integrityOf(state, [...editedFiles], snapshot);").length - 1).toBe(3);
    expect(ga).toContain("const fileStateFiles = await fixFileStateFiles(state, phaseId, [...editedFiles], snapshot);");
  });

  it("madde 4: dosya durumundan bulunan testler `.mycl` ayıklamasına ve kırmızı test kaydına aynı sonuçla gider", () => {
    const p8 = src("phase-8.ts");
    expect(p8).toContain(".then((r) => this.withFileStateTests(r, filesBefore));");
    expect(p8.indexOf(".then((r) => this.withFileStateTests(r, filesBefore));")).toBeLessThan(
      p8.indexOf("await adversarialMyclReaders(this.state.project_root, adv.writtenFiles ?? []),"),
    );
    expect(p8).toContain("return { ...adv, writtenFiles: [...(adv.writtenFiles ?? []), ...extra] };");
  });
});
