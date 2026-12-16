// pipeline-e2e — uçtan uca orkestrasyon entegrasyon testi (v15.8, 2026-05-31).
//
// GERÇEK `advanceToNextPhase` motorunu Faz 2→17 boyunca sürer: LLM (runTurn) +
// classifyProjectType + mekanik exec MOCK'lu; kullanıcıya sorulan askq'lar
// (scope-confirm + faz onayları) test tarafından OTOMATİK cevaplanır.
//
// KAPSAM (dürüst): orkestrasyon glue'sunu kanıtlar — faz geçişleri, scope-confirm,
// scope-skip (5/7); Faz 6+8 ZORUNLU, mekanik 10-17, artefakt yazımı
// (spec/brief/decisions/cost). LLM çıktı KALİTESİNİ değil. Faz 1 (intent bootstrap)
// handleUserMessage yolundan girer (advanceToNextPhase inline işlemez) → testte
// intent ön-set edilir. Phase 5 bug'ı düzeltildi, testte doğrulanır
// (ui-file-write + dev-server spawn yolu koşar).

import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";

// --- mock'lar (vitest hoist eder) ---
const runTurnMock = vi.fn();
// Prompt 253: bu düzenek Faz 1'i tamamlanmış varsayıp kuyruk başlatıcısını atlar (istek başlangıcı yok); gerçek akışta başlangıç
// ve taban kuyruk başlatıcısında kurulur. Faz 5 öncesi taban kararı burada "geç" (kararın kendisi resume-new-request testinde).
vi.mock("../../src/resume-decision.js", async (orig) => ({
  ...(await orig<typeof import("../../src/resume-decision.js")>()),
  requestBaseGate: () => ({ kind: "go" as const }),
}));
vi.mock("../../src/claude-api.js", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  runTurn: (...a: unknown[]) => runTurnMock(...a),
}));

vi.mock("../../src/translator.js", () => ({
  translate: vi.fn(async (_cfg: unknown, text: string) => ({ text })),
}));

// Phase 2 classifyProjectType ayrı SDK çağrısı yapar → sabit sonuç döndür.
// Prompt 125: özgün modül geçirilir (saf mergeProjectFacts vb. yeni dışa aktarımlar eksik kalmasın); yalnız sınıflandırıcı sahte.
vi.mock("../../src/project-type-classifier.js", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  classifyProjectType: vi.fn(async () => ({
    project_type: "web",
    confidence: "high",
    reason: "test",
  })),
  shouldSkipUiPhases: vi.fn(() => false),
}));

// Mekanik fazlar (10-17) exec ile çalışır → her zaman başarı (code 0).
vi.mock("node:child_process", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  exec: (_cmd: string, opts: unknown, cb?: unknown) => {
    const done = (typeof opts === "function" ? opts : cb) as (
      e: null,
      r: { stdout: string; stderr: string },
    ) => void;
    done(null, { stdout: "", stderr: "" });
  },
}));

// Faz 17 (Sızma Testi) gerçek I/O'su — bir AKIŞ-testi gerçek dev-server-bekleme (~20s waitForDevServer),
// araç-kurulumu, canlı tarama YAPMAMALI: CI-kırılganlığın + yavaşlığın KÖKÜ buydu (yerelde stray-server
// maskeler, CI'da 60s'e uzayıp test deadline'ını doldurur). DAST'ın kendi birim-testi var; bu test akışı
// kanıtlar → Faz 17 I/O'sunu deterministik mock'la.
vi.mock("../../src/dast-runner.js", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  runDast: vi.fn(async () => ({ ok: true, findings_count: 0, summary_tr: "🔪 (test) temiz", summary: "" })),
}));
vi.mock("../../src/smoke-test.js", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  ensureDevServerForReview: vi.fn(async () => ({ ok: true, alreadyAlive: true })),
}));
vi.mock("../../src/tool-ensure.js", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  ensureSecurityTools: vi.fn(async () => true),
  // 2026-11-28 (prompt 42): boru hattı (ek taramalar + Faz 17) artık eksik aracı kurmayı dener → akış testi GERÇEK
  // brew/go kurulumu başlatmasın (250 sn'lik kurulum testin süresini doldururdu). Kurulum "olmadı" sayılır: eski atlama.
  ensureSecurityToolOnce: vi.fn(async () => false),
}));

// Phase 5 dev-server zinciri (codegen-dahil test için) — gerçek server/watcher/browser yerine sahte.
vi.mock("../../src/dev-server-launcher.js", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  tryDevServerChain: vi.fn(async () => ({
    ok: true,
    cmd: "npm run dev",
    handle: { pid: 99999, port: 5173, stdout: null, stderr: null },
    attempts: [],
  })),
  // waitForDevServer'ı da sahtele (gerçeği bırakırsak yeni `serving` build-breaker probe'u gerçek 5173'ü
  // yoklar → canlı dev-server'la çakışır/flaky). serving=true (sağlıklı app servis ediyor simüle); okOnly2xx
  // vb. → false (temiz-env'deki gerçek davranışla aynı: existing-probe boş port bulur → tryDevServerChain koşar).
  waitForDevServer: vi.fn(
    async (_port: number, _ms?: number, opts?: { okOnly2xx?: boolean; serving?: boolean }) =>
      opts?.serving === true,
  ),
  openBrowser: vi.fn(),
}));
// Görsel tasarım ajanı (Faz 5 sonu): gerçek screenshot+vision yapar; test'te no-op (yoksa canlı 5173
// üzerinde gerçek screenshot deneyip asılır → Faz 5 timeout). Asıl Faz 5 mantığı bundan bağımsız.
vi.mock("../../src/visual-design-agent.js", () => ({
  runVisualDesignAgent: vi.fn(async () => {}),
}));
vi.mock("../../src/runtime-error-watcher.js", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  replaceActiveWatcher: vi.fn(),
}));
vi.mock("../../src/vite-runtime-injector.js", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  ensureViteRuntimeInjection: vi.fn(async () => {}),
}));

// ipc: emitAskq dışında GERÇEK (beginPhaseCost/takePhaseCost/recordTokenUsage gerçek kalmalı).
const askqQueue: Array<{ id: string; options: string[] }> = [];
// Prompt 257: `emit` ve `emitChatMessage` gerçeğe geçer; çağrılar yalnız gözlenir (`pipeline_end` ve görünür ret iletileri).
const { emitSpy, chatSpy } = vi.hoisted(() => ({ emitSpy: vi.fn(), chatSpy: vi.fn() }));
vi.mock("../../src/ipc.js", async (orig) => {
  const actual = await orig<Record<string, unknown>>();
  return {
    ...actual,
    emit: (...a: unknown[]) => {
      emitSpy(...a);
      return (actual.emit as (...x: unknown[]) => unknown)(...a);
    },
    emitChatMessage: (...a: unknown[]) => {
      chatSpy(...a);
      return (actual.emitChatMessage as (...x: unknown[]) => unknown)(...a);
    },
    emitAskq: vi.fn((o: { id: string; options: string[] }) => {
      askqQueue.push({ id: o.id, options: o.options.map(String) });
    }),
  };
});

import {
  advanceToNextPhase,
  handleAskqAnswer,
  __initRuntimeForTest,
  __setPendingErrorAnalysisForTest,
  __getPendingErrorAnalysisForTest,
  __setCurrentTaskForTest,
  __reconcileForTest,
  __settleBackgroundForTest,
  __onTaskMaybeCompleteForTest,
} from "../../src/index.js";
import { recordIterationBase } from "../../src/git.js";
import { loadOrInit, save as saveState } from "../../src/state.js";
import { appendAudit, readAuditLog, readDecisions, readCosts } from "../../src/audit.js";
import { recordTokenUsage } from "../../src/ipc.js";
import { computeVerdict, POST_REVIEW_CHECK_EVENT, RISK_REVIEW_BASE_EVENT } from "../../src/harness-verdict.js";
import { OPT_ACCEPT_CONTINUE, OPT_QUEUE, OPT_REANALYZE } from "../../src/error-analysis.js";
import { appendTask, readTasks } from "../../src/task-queue/store.js";
import {
  FIX_ROUTE_REFUSED_EVENT,
  FLOW_END_REFUSED_EVENT,
  PHASE_ADVANCE_REFUSED_EVENT,
  TRIAL_SKIP_PHASE_9_ENV,
  TRIAL_SKIP_PHASE_9_REASON,
} from "../../src/resume-decision.js";
import { translate } from "../../src/translator.js";
import type { MyclConfig } from "../../src/config.js";
import type { AuditEvent } from "../../src/types.js";

const usage = { input_tokens: 120, output_tokens: 60 };
let turnSeq = 0;
const written = new Set<string>();
let neededForTest: number[] = []; // write_brief'in önereceği opsiyonel fazlar
let p5Step = 0; // Phase 5 codegen turn sayacı
let p8Step = 0; // Phase 8 codegen turn sayacı

function toolTurn(name: string, input: Record<string, unknown>) {
  const id = `tu_${name}_${turnSeq++}`;
  return {
    assistantContent: [{ type: "tool_use", id, name, input }],
    stop_reason: "tool_use",
    usage,
    toolUses: [{ id, name, input }],
  };
}
function endTurn() {
  return {
    assistantContent: [{ type: "text", text: "done" }],
    stop_reason: "end_turn",
    usage,
    toolUses: [],
  };
}

function dispatch(turnOpts: { tools?: Array<{ name: string }>; system?: string }) {
  const names = (turnOpts.tools ?? []).map((t) => t.name);
  const sys = String(turnOpts.system ?? "");
  let res: ReturnType<typeof toolTurn> | ReturnType<typeof endTurn>;
  if (names.includes("request_intent_approval")) {
    res = toolTurn("request_intent_approval", { summary: "Build a small backend utility." });
  } else if (names.includes("complete_precision_audit")) {
    res = toolTurn("complete_precision_audit", { enriched_summary: "Refined intent.", dimensions: [] });
  } else if (names.includes("write_brief") && !written.has("brief")) {
    written.add("brief");
    res = toolTurn("write_brief", {
      title: "Backend utility", summary: "A small backend logic change.",
      tags: [], stakeholders: [], constraints: [],
      needed_optional_phases: neededForTest, // [] → 5-8 skip; [5,8] → codegen koşar
      needed_optional_phases_reason: "Test scope.",
    });
  } else if (names.includes("request_brief_approval")) {
    res = toolTurn("request_brief_approval", { pitch: "Brief ready." });
  } else if (names.includes("write_spec") && !written.has("spec")) {
    written.add("spec");
    res = toolTurn("write_spec", {
      title: "Backend utility spec", scope: "Backend logic with a small UI.",
      acceptance_criteria: [{ id: "AC1", statement: "Function returns the computed value." }],
      out_of_scope: ["analytics"], risks: [{ title: "edge cases", detail: "empty input" }],
    });
  } else if (names.includes("request_spec_approval")) {
    res = toolTurn("request_spec_approval", { pitch: "Spec ready." });
  } else if (names.includes("complete_risk_review")) {
    res = toolTurn("complete_risk_review", { summary: "No blocking risks.", decisions: [] });
  } else if (names.includes("Write")) {
    // Faz 5 (UI Build) ile Faz 8 (TDD) ayrımı: "UI Build" yalnızca phase-05'te var
    // ("TDD" her iki prompt'ta da geçiyor — güvenilmez).
    if (sys.includes("UI Build")) {
      // Phase 5 (UI codegen): bir UI dosyası yaz → bitir.
      if (p5Step < 1) { p5Step++; res = toolTurn("Write", { file_path: "src/App.tsx", content: "export default function App(){return null}" }); }
      else res = endTurn();
    } else {
      // Phase 8 (TDD codegen): test yaz → prod yaz (temiz) → 3× bash test (green) → bitir.
      if (p8Step < 1) { p8Step++; res = toolTurn("Write", { file_path: "src/foo.test.ts", content: "// test stub" }); }
      else if (p8Step < 2) { p8Step++; res = toolTurn("Write", { file_path: "src/foo.ts", content: "export const foo = () => 1;\n" }); }
      else if (p8Step < 5) { p8Step++; res = toolTurn("Bash", { command: "npm test" }); }
      else res = endTurn();
    }
  } else {
    res = endTurn();
  }
  recordTokenUsage(res.usage); // gerçek per-faz kovasını doldur (cost.jsonl)
  return res;
}

describe("pipeline e2e (Faz 2→17, mock LLM + oto-askq)", () => {
  let projectRoot: string;
  // Fire-and-forget advanceToNextPhase promise'i — teardown'dan ÖNCE settle
  // edilir ki trailing yazımlar (cost flush / pipeline-end summary) `rm` ile
  // yarışıp ENOTEMPTY vermesin.
  let advancePromise: Promise<unknown> | null = null;
  // Prototip-cache (item 4): pipeline-end snapshotPrototype global ~/.mycl/prototypes'a
  // yazar → testte MYCL_HOME'u temp'e izole et ki GERÇEK ~/.mycl KİRLENMESİN.
  let myclHome: string;
  const origMyclHome = process.env.MYCL_HOME;

  beforeEach(async () => {
    advancePromise = null;
    myclHome = await mkdtemp(join(tmpdir(), "mycl-home-"));
    process.env.MYCL_HOME = myclHome;
    projectRoot = await mkdtemp(join(tmpdir(), "mycl-e2e-"));
    await writeFile(
      join(projectRoot, "package.json"),
      JSON.stringify({ name: "tmp", scripts: { dev: "vite", test: "exit 0", lint: "exit 0" } }),
    );
    runTurnMock.mockReset();
    runTurnMock.mockImplementation(async (_c, _k, turnOpts) => dispatch(turnOpts));
    askqQueue.length = 0;
    turnSeq = 0;
    neededForTest = [];
    p5Step = 0;
    p8Step = 0;
    written.clear();
  });

  afterEach(async () => {
    // Arka plan pipeline TAM bitsin (trailing cost/audit/decisions yazımları) →
    // `rm` ile yarışmasın. Tüm-gate yükünde (45 test paraleli, event loop doygun)
    // settle GEÇ olabilir → cömert cap (15s; pipeline phase-17'de zaten biter).
    if (advancePromise) {
      await Promise.race([advancePromise, new Promise((r) => setTimeout(r, 15_000))]);
    }
    // Prompt 70 (kök): akış sonu ayrıca kuyruğa iş açıp arka planda sürmeye başlayabilir (ör. "nuclei kur"); bu iş
    // advancePromise'e bağlı değil. Bitmeden sonraki senaryo başlarsa süreç genelindeki iş kimliğini devralıp yeni
    // projenin niyetini sildiriyordu. Koşul beklenir (sabit süre değil); bitmezse görünür hata.
    await __settleBackgroundForTest();
    // Fire-and-forget kalan yazımlar için AGRESİF retry: node ENOTEMPTY/EBUSY'de
    // retryDelay backoff'uyla 10 kez dener. Yine de tüm-gate yükünde nadir ENOTEMPTY
    // olabilir — teardown cleanup'ı best-effort: assertion'lar zaten geçti, /tmp
    // artığı (OS temizler) yüzünden testi KIRMA. Hatayı yut + logla (sessiz değil).
    try {
      await rm(projectRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
    } catch (err) {
      console.warn(`[e2e teardown] rm best-effort başarısız (yok sayıldı): ${String(err)}`);
    }
    // MYCL_HOME'u eski haline döndür + izole cache'i temizle (gerçek ~/.mycl korunur).
    if (origMyclHome === undefined) delete process.env.MYCL_HOME;
    else process.env.MYCL_HOME = origMyclHome;
    await rm(myclHome, { recursive: true, force: true }).catch(() => {});
    // Kanca bütçesi içindeki beklemelerle tutarlı (varsayılan 10 sn, yukarıdaki üst sınırlardan kısaydı).
  }, 40_000);

  // Faz 1'i (intent) tamamlanmış varsayıp Faz 2'den gerçek motoru sürer; askq'ları
  // (scope-confirm + onaylar) options[0] ile oto-cevaplar. phase-17-complete'e kadar pompala.
  async function driveFromPhase1(): Promise<AuditEvent[]> {
    const state = await loadOrInit(projectRoot);
    state.current_phase = 1;
    state.intent_summary = "Build a small backend utility function.";
    await saveState(state);
    await appendAudit(projectRoot, { ts: Date.now(), phase: 1, event: "phase-1-complete", caller: "mycl-orchestrator" });

    const config = {
      selected_models: { translator: "m", main: "m", orchestrator: "m", relevance: "m" },
      api_keys: { translator: "k", main: "k", orchestrator: "k", relevance: "k" },
      claude_code_flags: { betas: [], effort: "high" },
      agent_backends: { orchestrator: "api", translator: "api", main: "api" },
      features: { claude_code_cli_enabled: false },
    } as unknown as MyclConfig;

    __initRuntimeForTest(state, config);
    // Gerçek-zaman pump (fsync'li yazımlar setImmediate'tan yavaş; setTimeout + deadline).
    // Promise yakalanır → afterEach trailing yazımları settle eder (teardown yarışı yok).
    advancePromise = advanceToNextPhase(1).catch((e) => console.error("ADVANCE(1) REJECT:", e));
    let reached17 = false;
    // YZLLM 2026-06-15: Faz 6 (UI incelemesi) ARTIK ZORUNLU → her iterasyonda deferred park eder
    // (kullanıcı UI'yi inceleyip "direksiyonu" seçer). Headless test bu parkı approve_ui'yi simüle
    // ederek sürer: pending_ui_review görülünce phase-6-complete yaz + advanceToNextPhase(6).
    let faz6Driven = false;
    // Tüm-gate yükünde (50 test paraleli, event loop doygun) fsync'li pipeline
    // 35s'i aşıp flake olabiliyordu → 50s cap (normal koşum ~2-5s; bu sadece tavan).
    // Tüm-gate yükünde (50 test paraleli, event loop doygun) fsync'li pipeline 35s'i aşıp flake
    // olabiliyordu → 50s cap (normal koşum ~2-5s; bu sadece tavan). Faz 17 I/O mock'lu (deterministik).
    const deadline = Date.now() + 50_000;
    while (!reached17 && Date.now() < deadline) {
      while (askqQueue.length) {
        const a = askqQueue.shift()!;
        handleAskqAnswer(a.id, a.options[0] ?? "Onayla").catch((e) =>
          console.error("ASKQ REJECT:", a.id, e),
        );
      }
      if (!faz6Driven) {
        const cur = await loadOrInit(projectRoot);
        if (cur.pending_ui_review) {
          faz6Driven = true;
          // Prompt 269 (CI kökü): park işareti diske akış dönmeden birkaç ms önce yazılır (işaret kaydedilir, sonra akış
          // "bekliyor" der ve döner). O aralıkta gelen onay tek akış kuralına takılıp reddediliyordu ("Faz 6 zaten
          // sürüyor") ve sürücü yeniden denemediği için senaryo süre sınırına kadar bekliyordu. Kullanıcının onayı
          // gibi: akış gerçekten durduktan sonra ver.
          await __settleBackgroundForTest();
          await appendAudit(projectRoot, {
            ts: Date.now(),
            phase: 6,
            event: "phase-6-complete",
            caller: "user",
          });
          advancePromise = advanceToNextPhase(6).catch((e) =>
            console.error("ADVANCE(6) REJECT:", e),
          );
        }
      }
      await new Promise((r) => setTimeout(r, 5));
      reached17 = (await readAuditLog(projectRoot)).some((e) => e.event === "phase-17-complete");
    }
    // Trailing yazımlar (cost flush / pipeline-end summary) tamamlansın ki
    // decisions/cost assertion'ları tam veri görsün (bounded — hang yok).
    await Promise.race([advancePromise, new Promise((r) => setTimeout(r, 3000))]);
    return readAuditLog(projectRoot);
  }

  const hasIn = (events: AuditEvent[], ev: string) => events.some((e) => e.event === ev);
  const hasComplete = (events: AuditEvent[], n: number) =>
    hasIn(events, `phase-${n}-complete`) || hasIn(events, `phase-0${n}-complete`);

  // Prompt 70 (CI'da kararsız "codegen-dahil" senaryosunun kökü): ilk senaryonun akış sonu "nuclei kur" işini kuyruğa
  // açıp sürmeye başlıyordu; iş kimliği süreç genelinde kaldığı için ikinci senaryo (yeni proje) başlayınca uzlaştırma
  // onu terminal hata sayıp YENİ projenin niyetini sildi → Faz 4 "intent_summary missing". Burada aynı durum kararlı
  // kurulur. İlk sırada: önceki senaryonun arka plan akışı uzlaştırmayı meşgul gösteremesin.
  it("prompt 70: önceki projenin yarım işi açık projenin niyetini silmez, kendi kuyruğuna geri konur", async () => {
    const oldRoot = await mkdtemp(join(tmpdir(), "mycl-e2e-old-"));
    try {
      await appendTask(oldRoot, { id: "old-task", ts: Date.now(), text: "eski projenin işi", status: "running" });
      const state = await loadOrInit(projectRoot);
      state.current_phase = 3;
      state.intent_summary = "Build a small backend utility function.";
      await saveState(state);
      __initRuntimeForTest(state, {
        selected_models: { translator: "m", main: "m", orchestrator: "m", relevance: "m" },
        api_keys: { translator: "k", main: "k", orchestrator: "k", relevance: "k" },
        claude_code_flags: { betas: [], effort: "high" },
        agent_backends: { orchestrator: "api", translator: "api", main: "api" },
        features: { claude_code_cli_enabled: false },
      } as unknown as MyclConfig);
      __setCurrentTaskForTest("old-task", oldRoot);
      await __reconcileForTest();
      const after = await loadOrInit(projectRoot);
      expect(after.intent_summary).toBe("Build a small backend utility function.");
      expect(after.current_phase).toBe(3);
      expect((await readAuditLog(projectRoot)).some((e) => e.event === "iteration-state-reset")).toBe(false);
      const old = (await readTasks(oldRoot)).find((t) => t.id === "old-task");
      expect(old?.status).toBe("pending");
      expect(old?.attempts ?? 0).toBe(0); // proje değişimi işin suçu değil → deneme sayılmaz
    } finally {
      __setCurrentTaskForTest(null, null);
      await rm(oldRoot, { recursive: true, force: true }).catch(() => {});
    }
  });

  // Prompt 220 (deneme 228): kod yazan ajan dosyaları kabukla yazınca yazma olayı düşmüyor, biten iş "hiçbir dosya değişmedi"
  // diye kuyruğa dönüp Faz 1'den yeniden koşuyordu. Çağıran yer artık istek tabanından beri değişen proje dosyalarını var olan
  // ölçümle alır (MyCL'in kendi çıktıları elenir). Geçici git deposu; dosyalar araçsız (fs) yazılır, hiçbir yazma olayı yok.
  describe("prompt 220: iş damgası dosya durumundan", () => {
    const cfg220 = {
      selected_models: { translator: "m", main: "m", orchestrator: "m", relevance: "m" },
      api_keys: { translator: "k", main: "k", orchestrator: "k", relevance: "k" },
      claude_code_flags: { betas: [], effort: "high" },
      agent_backends: { orchestrator: "api", translator: "api", main: "api" },
      features: { claude_code_cli_enabled: false },
    } as unknown as MyclConfig;
    const endOfFlow = async () => {
      // MyCL'in kendi akış sonu olayları (kanıt sayılmaz) ve akışın bittiği
      await appendAudit(projectRoot, { ts: Date.now(), phase: 17, event: "living-docs-update", caller: "mycl-orchestrator" });
      await appendAudit(projectRoot, { ts: Date.now(), phase: 17, event: "phase-17-complete", caller: "mycl-orchestrator" });
    };
    async function setup220(): Promise<void> {
      const g = (...a: string[]) =>
        spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { cwd: projectRoot, encoding: "utf-8" });
      expect(g("init", "-q").status).toBe(0);
      g("add", "-A");
      expect(g("commit", "-q", "-m", "baseline").status).toBe(0);
      const startedAt = Date.now() - 60_000;
      // Pencere tam: isteğin başından önceki bir kayıt (gerçek akışta önceki olaylar vardır).
      await appendAudit(projectRoot, { ts: startedAt - 10, phase: 0, event: "work-piece-start", caller: "mycl-orchestrator", detail: "t220" });
      const base = await recordIterationBase(projectRoot, startedAt);
      expect(base.ok).toBe(true);
      if (!base.ok) return;
      const state = await loadOrInit(projectRoot);
      state.current_phase = 17;
      state.iteration_started_at = startedAt;
      state.iteration_base_ref = base.ref;
      state.iteration_base_ts = startedAt;
      await saveState(state);
      await appendTask(projectRoot, { id: "t220", ts: startedAt, text: "kargo takibi", status: "running" });
      __initRuntimeForTest(state, cfg220);
      __setCurrentTaskForTest("t220", projectRoot);
    }

    it("tabandan sonra dosya aracı kullanılmadan eklenen kaynak dosyası → iş tamamlanır; kör nokta denetim kaydında görünür", async () => {
      await setup220();
      try {
        await mkdir(join(projectRoot, "app"), { recursive: true });
        await writeFile(join(projectRoot, "app", "db.py"), "def connect():\n    return None\n");
        await writeFile(join(projectRoot, "README.md"), "# belge tazeleme\n"); // belge: kanıt sayılmaz
        await endOfFlow();
        await __onTaskMaybeCompleteForTest(projectRoot);
        expect((await readTasks(projectRoot)).find((t) => t.id === "t220")?.status).toBe("done");
        const audit = await readAuditLog(projectRoot);
        expect(audit.some((e) => e.event === "task-completion-refused")).toBe(false);
        expect(audit.find((e) => e.event === "task-completion-file-evidence")?.detail).toBe("files=1 yazma_kaydi=0 | app/db.py");
      } finally {
        __setCurrentTaskForTest(null, null);
      }
    }, 20_000); // birkaç git çağrısı; yüklü CI'da varsayılan 5 sn dar kalabilir

    it("kural 14: yalnız MyCL'in kendi çıktıları değişmişse iş bugünkü gibi kuyruğa döner (R4)", async () => {
      await setup220();
      try {
        await mkdir(join(projectRoot, "devs", "2026-12-10"), { recursive: true });
        await writeFile(join(projectRoot, "devs", "2026-12-10", "spec.md"), "# spec\n");
        await mkdir(join(projectRoot, "docs", "guide-shots"), { recursive: true });
        await writeFile(join(projectRoot, "docs", "guide-shots", "home.png"), "png");
        await writeFile(join(projectRoot, "docs", "help-pages.json"), "{}\n");
        await writeFile(join(projectRoot, "README.md"), "# belge tazeleme\n");
        await endOfFlow();
        await __onTaskMaybeCompleteForTest(projectRoot);
        expect((await readTasks(projectRoot)).find((t) => t.id === "t220")?.status).toBe("pending");
        const audit = await readAuditLog(projectRoot);
        expect(audit.find((e) => e.event === "task-completion-refused")?.detail).toBe(
          "bu iterasyonda hiçbir dosya değişmedi ve 'değişiklik gerekmedi' kanıtı da yok",
        );
        expect(audit.some((e) => e.event === "task-completion-file-evidence")).toBe(false);
      } finally {
        __setCurrentTaskForTest(null, null);
      }
    }, 20_000); // birkaç git çağrısı; yüklü CI'da varsayılan 5 sn dar kalabilir

    // Prompt 221: MyCL'in projeye tek seferlik yazdıkları (Playwright ayarı ve E2E klasörü, imzalı duman testi başka bir test
    // klasöründe, E2E bağımlılığı ve kilit dosyası, kapı ayarı, vite eki, .gitignore satırı, CSP meta etiketi) ajanın işi sayılmaz.
    it("prompt 221: yalnız MyCL'in kurulum yazımları değişmişse iş kuyruğa döner (var olan projede R4 delinmez)", async () => {
      await setup220();
      try {
        await writeFile(join(projectRoot, "playwright.config.ts"), "// MyCL scaffold v16.1\nexport default {};\n");
        await mkdir(join(projectRoot, "mycl-e2e"), { recursive: true });
        await writeFile(join(projectRoot, "mycl-e2e", "smoke.e2e.ts"), "// MyCL scaffold v16.1\nexport {};\n");
        await mkdir(join(projectRoot, "tests"), { recursive: true });
        await writeFile(join(projectRoot, "tests", "smoke.spec.ts"), "// MyCL scaffold v16.1\nexport {};\n");
        await writeFile(join(projectRoot, "package.json"), '{ "devDependencies": { "@playwright/test": "1" } }\n');
        await writeFile(join(projectRoot, "package-lock.json"), "{}\n");
        await writeFile(join(projectRoot, ".ts-prunerc.json"), "{}\n");
        await writeFile(join(projectRoot, "vite.config.ts"), "export default {};\n");
        await writeFile(join(projectRoot, ".gitignore"), "test-results/\n");
        await writeFile(join(projectRoot, "index.html"), '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'">\n');
        await endOfFlow();
        await __onTaskMaybeCompleteForTest(projectRoot);
        expect((await readTasks(projectRoot)).find((t) => t.id === "t220")?.status).toBe("pending");
        const audit = await readAuditLog(projectRoot);
        expect(audit.find((e) => e.event === "task-completion-refused")?.detail).toBe(
          "bu iterasyonda hiçbir dosya değişmedi ve 'değişiklik gerekmedi' kanıtı da yok",
        );
        expect(audit.some((e) => e.event === "task-completion-file-evidence")).toBe(false);
      } finally {
        __setCurrentTaskForTest(null, null);
      }
    }, 20_000); // birkaç git çağrısı; yüklü CI'da varsayılan 5 sn dar kalabilir
  });

  it("spine: 2→17 tam geçiş, 5/6/7 scope-skip (Faz 8 ZORUNLU), decisions + cost yazıldı", async () => {
    neededForTest = []; // opsiyonel fazlar (5/6/7) atlanır; Faz 8 zorunlu → koşar
    const events = await driveFromPhase1();

    for (let n = 2; n <= 17; n++) {
      expect(hasComplete(events, n), `phase-${n}-complete bekleniyor`).toBe(true);
    }
    // Prompt 184 (döngü kilidi): sahte kurulum her gelişte "installed" döner. Faz 16 hazırlığı ilk gelişte kesin kapıları
    // Faz 10'dan bir kez yeniden koşturur, ikinci gelişte yalnız not yazar ve Faz 16 sürer (183'te sonsuz döngüydü).
    const setupRechecks = events.filter((e) => e.event === "e2e-setup-recheck").map((e) => String(e.detail ?? "").split(" ")[0]);
    expect(setupRechecks).toEqual(["decision=recheck", "decision=note"]);
    expect(hasIn(events, "phase-16-complete"), "Faz 16 yeniden koşudan sonra tamamlanmalı").toBe(true);
    // YZLLM 2026-06-11 (#2 deliği): Faz 8 ZORUNLU. YZLLM 2026-06-15: Faz 6 (UI inceleme) DE ZORUNLU →
    // scope-skip EDİLMEZ (koşar + park → driveFromPhase1 onayı simüle eder). Yalnız 5/7 opsiyonel.
    for (const n of [5, 7]) {
      expect(hasIn(events, `phase-${n}-skipped-by-scope`), `phase-${n}-skipped-by-scope`).toBe(true);
    }
    expect(hasIn(events, `phase-6-skipped-by-scope`), "Faz 6 scope-skip EDİLMEMELİ (zorunlu)").toBe(false);
    expect(hasComplete(events, 6), "Faz 6 koşmalı (zorunlu, onay simüle edildi)").toBe(true);
    expect(hasIn(events, `phase-8-skipped-by-scope`), "Faz 8 scope-skip EDİLMEMELİ (zorunlu)").toBe(false);
    // Prompt 217 (b): deneme anahtarı kapalıyken Faz 9 bugünkü gibi koşar (denetleyici kuruldu, atlama kaydı yok, hüküm alanı yok).
    expect(process.env[TRIAL_SKIP_PHASE_9_ENV], "bu senaryoda deneme anahtarı kapalı olmalı").toBeUndefined();
    expect(hasIn(events, "phase-9-tech-debt-scan"), "Faz 9 koştu").toBe(true);
    expect(hasIn(events, "phase-9-skipped"), "Faz 9 atlanmadı").toBe(false);
    expect(computeVerdict(events).riskReviewSkipped).toBeUndefined();
    const decisions = await readDecisions(projectRoot);
    expect(decisions.length).toBeGreaterThanOrEqual(2);
    expect(decisions.some((d) => d.phase === 4)).toBe(true);
    const costs = await readCosts(projectRoot);
    expect(costs.length).toBeGreaterThanOrEqual(1);
    // YZLLM 2026-06-20: LLM fazları (≤9) token-taşır; mekanik fazlar (≥10) süreleriyle yazılır (0-token
    // olabilir) → token çizelgesinde Faz 10-17 de görünür ("Faz 9 sonrası yok" bug'ı fix).
    expect(costs.filter((c) => c.phase < 10).every((c) => c.input_tokens > 0)).toBe(true);
    expect(costs.some((c) => c.phase >= 10), "mekanik fazlar (10-17) da cost'ta yazılmalı").toBe(true);
    // Headless harness verdict'i: hiçbir gate DÜŞMEMELİ (mock exec code 0) ve pipeline TAMAMLANMALI.
    // Bu, harness-verdict'in GERÇEK pipeline audit'i üzerinde doğru çalıştığının kanıtı.
    // Prompt 200: bu test projeyi açma adımını (yerel git deposu kurma) atlar; proje git deposu değil → Faz 9'dan sonraki
    // düzeltmelerin farkı ölçülemez ve hüküm görünür nedenle KISMİ olur. Omurganın geri kalanının hükmü bu iki olay çıkarılarak
    // ölçülür (öteki KISMİ nedenleri bu nedenin arkasında gizlenmesin).
    const v = computeVerdict(events.filter((e) => e.event !== RISK_REVIEW_BASE_EVENT && e.event !== POST_REVIEW_CHECK_EVENT));
    expect(v.gateFailures, JSON.stringify(v.gateFailures)).toHaveLength(0);
    expect(v.completed).toBe(true);
    // Akış sonu kontrolü yazıldıysa neden "git deposu değil"; olaylar ondan önce okunduysa (sınırlı bekleme) "koşmadı". İkisi de KISMİ.
    const whole = computeVerdict(events);
    expect(whole.verdict).toBe("PARTIAL");
    expect(whole.postReviewGap ?? "").toMatch(/git deposu değil|akış sonu kontrolü koşmadı/);
    // 2026-08-03: hüküm ORTAMA bağlı olabilir — Faz 17 sızma testi artık gerçekten koşuyor; `nuclei`
    // kurulu DEĞİLSE (CI makinesi) o boyut dürüstçe "DOĞRULANMADI" olur ve hüküm KISMİ'ye düşer.
    // Bu doğru davranış; testin amacı "omurga 2→17 çalışıyor mu", "bu makinede güvenlik aracı var mı" DEĞİL.
    // Bu yüzden KISMİ yalnız güvenlik aracı eksikliğinden geliyorsa kabul edilir.
    const securityToolMissing = events.some(
      (e) => e.phase === 17 && e.event === "phase-17-skipped" && String(e.detail ?? "").includes("missing_command"),
    );
    if (securityToolMissing) {
      expect(v.verdict, "araç eksik → dürüstçe KISMİ").toBe("PARTIAL");
    } else {
      expect(v.verdict, JSON.stringify(v.gateFailures)).toBe("PASS");
      expect(v.exitCode).toBe(0);
    }
  }, 65_000);

  it("codegen-dahil: Faz 5 (UI) + Faz 8 (TDD) gerçekten koşar (Phase 5 fix doğrulanır)", async () => {
    neededForTest = [5, 8]; // UI build + TDD koşar; 6/7 scope-skip
    const events = await driveFromPhase1();

    for (let n = 2; n <= 17; n++) {
      expect(hasComplete(events, n), `phase-${n}-complete bekleniyor`).toBe(true);
    }
    // Phase 5 KOŞTU (skip değil) + ui-file-write doğrulaması geçti (bug fix kanıtı).
    expect(hasIn(events, "ui-file-write"), "ui-file-write (Phase 5 yazdı)").toBe(true);
    expect(hasComplete(events, 5), "phase-5-complete (fix sonrası geçer)").toBe(true);
    // Phase 8 (TDD codegen) KOŞTU: ≥3 tdd-green. API kipi: yeşil olaylar ölçüt adı taşımıyor (gözlemci komutu yazar)
    // → yeşil ölçüsü sayım eşiğidir (decideTddGate; ölçüt adı taşıyan akışta ölçü ölçüt kapsaması olurdu).
    const greens = events.filter((e) => e.event === "tdd-green").length;
    expect(greens, "≥3 tdd-green").toBeGreaterThanOrEqual(3);
    expect(hasComplete(events, 8), "phase-8-complete").toBe(true);
    // 7 scope ile atlandı. Faz 6 ZORUNLU (YZLLM 2026-06-15) → atlanmaz, koşar.
    expect(hasIn(events, `phase-7-skipped-by-scope`), `phase-7-skipped-by-scope`).toBe(true);
    expect(hasIn(events, `phase-6-skipped-by-scope`), "Faz 6 zorunlu — atlanmamalı").toBe(false);
  }, 65_000);

  // Prompt 217: süreç deneme anahtarıyla başlatıldıysa Faz 9 bu süreçte koşmaz — denetleyici kurulmaz, görünür kayıt ve ileti,
  // akış Faz 10'dan sürer, hüküm KISMİ (incelemesiz geçiş tam geçişle karışmaz). Anahtar kapalıyken omurga senaryosu ölçer.
  it("prompt 217: MYCL_TRIAL_SKIP_PHASE_9=1 → Faz 9 kurulmaz, atlama kaydı ve ileti, akış Faz 10'dan sürer", async () => {
    const before = process.env[TRIAL_SKIP_PHASE_9_ENV];
    process.env[TRIAL_SKIP_PHASE_9_ENV] = "1";
    try {
      neededForTest = [];
      const events = await driveFromPhase1();
      for (let n = 2; n <= 17; n++) {
        expect(hasComplete(events, n), `phase-${n}-complete bekleniyor`).toBe(true);
      }
      // Atlama tek kapıdan: phase-9-skipped (neden) + phase-9-complete (via=skipped → "atlandı" sınıfı, "temiz" değil).
      const skipped = events.filter((e) => e.event === "phase-9-skipped");
      expect(skipped.length).toBeGreaterThanOrEqual(1);
      expect(skipped.every((e) => e.detail === TRIAL_SKIP_PHASE_9_REASON)).toBe(true);
      const completes = events.filter((e) => e.event === "phase-9-complete");
      expect(completes.length).toBeGreaterThanOrEqual(1);
      expect(completes.every((e) => e.detail === `via=skipped reason=${TRIAL_SKIP_PHASE_9_REASON}`)).toBe(true);
      // Faz 9 denetleyicisi kurulmadı: ilk kaydı (teknik borç taraması), kararlar, inceleme tabanı ve risk turu yok.
      expect(hasIn(events, "phase-9-tech-debt-scan")).toBe(false);
      expect(hasIn(events, "risk-decision")).toBe(false);
      expect(hasIn(events, RISK_REVIEW_BASE_EVENT)).toBe(false);
      expect(hasIn(events, POST_REVIEW_CHECK_EVENT)).toBe(false);
      const riskTurns = runTurnMock.mock.calls.filter((c) =>
        ((c[2] as { tools?: Array<{ name: string }> } | undefined)?.tools ?? []).some((t) => t.name === "complete_risk_review"),
      );
      expect(riskTurns).toHaveLength(0);
      // Akış atlamadan sonra Faz 10'dan sürdü.
      expect(events.some((e) => e.phase === 10 && e.ts >= skipped[0]!.ts), "atlamadan sonra Faz 10").toBe(true);
      // Görünür ileti (sohbet geçmişine de yazılır).
      const history = await readFile(join(projectRoot, ".mycl", "history.log"), "utf-8");
      expect(history).toContain(`${TRIAL_SKIP_PHASE_9_ENV}=1 deneme anahtarı açık`);
      // Hüküm: incelemesiz geçiş tam geçiş değil.
      const v = computeVerdict(events);
      expect(v.riskReviewSkipped).toBe(TRIAL_SKIP_PHASE_9_REASON);
      expect(v.verdict).toBe("PARTIAL");
    } finally {
      if (before === undefined) delete process.env[TRIAL_SKIP_PHASE_9_ENV];
      else process.env[TRIAL_SKIP_PHASE_9_ENV] = before;
    }
  }, 65_000);

  // F1 (2026-06-04): faz-fail → analiz → karar askq'ı wiring'i. Saf option/parse
  // mantığı error-analysis.test.ts'te; burada handleAskqAnswer branch ROUTING'i
  // (pending eşleme + side-effect) sürülür. API backend → analyzeAndAskError
  // CLI-guard'dan null döner (gerçek claude spawn YOK, flake yok).
  const apiConfig = () =>
    ({
      selected_models: { translator: "m", main: "m", orchestrator: "m", relevance: "m" },
      api_keys: { translator: "k", main: "k", orchestrator: "k", relevance: "k" },
      claude_code_flags: { betas: [], effort: "high" },
      agent_backends: { orchestrator: "api", translator: "api", main: "api" },
      features: { claude_code_cli_enabled: false },
    }) as unknown as MyclConfig;

  it("F1: 'İş listesine kaydet' → task kuyruğa yazılır + pending temizlenir", async () => {
    const state = await loadOrInit(projectRoot);
    __initRuntimeForTest(state, apiConfig());
    __setPendingErrorAnalysisForTest({
      id: "error_analysis_q",
      phase: 13,
      blocking: false,
      options: [OPT_QUEUE, "Bağımlılığı kur", OPT_REANALYZE],
      solutions_tr: ["Bağımlılığı kur", "Sürümü sabitle"],
    });
    await handleAskqAnswer("error_analysis_q", OPT_QUEUE);
    expect(__getPendingErrorAnalysisForTest()).toBeNull();
    const tasks = await readTasks(projectRoot);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.text).toContain("Faz 13");
  });

  it("F1: 'Tekrar analiz et' başarısız → SESSİZ DROP değil; pending set, spawn yok, task yazmaz (ortamdan bağımsız)", async () => {
    const state = await loadOrInit(projectRoot);
    __initRuntimeForTest(state, apiConfig());
    __setPendingErrorAnalysisForTest({
      id: "error_analysis_r",
      phase: 9,
      blocking: true,
      options: ["Çözüm A", OPT_REANALYZE],
      solutions_tr: ["Çözüm A"],
    });
    await handleAskqAnswer("error_analysis_r", OPT_REANALYZE);
    // FROZEN-GOAL FIX #2 + YZLLM kredi-bitti döngüsü: reanalyze başarısız → SESSİZ DROP YOK. İki yol da bu değişmezi
    // korur — (a) account/auth/kredi hatası (sahte-key) → failPermanent (REANALYZE YOK → döngü kırılır), (b) başka
    // null → escalate fallback askq. Ortama göre (ağ var/yok) hangisi olursa olsun: pending SET + "kaydet+devam" var +
    // claude spawn YOK + task yazılMAZ. ("Kalıcı hatada reanalyze sunulmaz" spesifik guard'ı error-analysis.test.ts'te.)
    const pending = __getPendingErrorAnalysisForTest();
    expect(pending).not.toBeNull();
    expect(pending!.phase).toBe(9);
    expect(pending!.options).toContain(OPT_QUEUE);
    expect(await readTasks(projectRoot)).toHaveLength(0);
  });

  it("F1: id eşleşmezse error-analysis branch'i pending'i DEĞİŞTİRMEZ (id-gate)", async () => {
    const state = await loadOrInit(projectRoot);
    __initRuntimeForTest(state, apiConfig());
    const pending = {
      id: "error_analysis_keep",
      phase: 4 as const,
      blocking: false,
      options: [OPT_QUEUE, OPT_REANALYZE],
      solutions_tr: ["X"],
    };
    __setPendingErrorAnalysisForTest(pending);
    // Alakasız bir askq id'si → branch atlanır (id !== pending.id), pending korunur.
    await handleAskqAnswer("agent_clarify_unrelated", "Vazgeç");
    expect(__getPendingErrorAnalysisForTest()).toEqual(pending);
    expect(await readTasks(projectRoot)).toHaveLength(0);
  });

  it("güvenlik Unit 2: 'Kabul et, devam et' → phase-13-complete(security_accepted_by_user) + akış ilerler", async () => {
    const state = await loadOrInit(projectRoot);
    state.current_phase = 13;
    state.closed_through = 12; // prompt 256: Faz 13'e gelen akışta Faz 1–12 kapanmıştır (sıra kapısı)
    state.stack = "node-npm"; // mekanik faz 14 komutu çözülsün (mocked exec → pass)
    await saveState(state);
    __initRuntimeForTest(state, apiConfig());
    __setPendingErrorAnalysisForTest({
      id: "error_analysis_acc",
      phase: 13,
      blocking: true,
      options: [OPT_ACCEPT_CONTINUE, OPT_REANALYZE],
      solutions_tr: [],
      acceptContinuePhase: 13,
    });
    // handleAskqAnswer "Kabul et, devam et" → advanceToNextPhase(13)'ü await eder
    // (mekanik 14+ mocked exec ile koşar). Promise içi hataları yut (teardown yarışı yok).
    await handleAskqAnswer("error_analysis_acc", OPT_ACCEPT_CONTINUE).catch((e) =>
      console.error("ACCEPT-CONTINUE REJECT:", e),
    );
    expect(__getPendingErrorAnalysisForTest()).toBeNull();
    const events = await readAuditLog(projectRoot);
    // (a) güvenlik kabulü soft-complete DEĞİL, security_accepted_by_user olarak yazıldı.
    const accepted = events.find(
      (e) => e.event === "phase-13-complete" && e.detail === "security_accepted_by_user",
    );
    expect(accepted, "phase-13-complete(security_accepted_by_user) yazılmalı").toBeTruthy();
    // (b) advanceToNextPhase(13) tetiklendi → akış Faz 14'e ilerledi (takılma yok).
    expect(events.some((e) => e.phase === 14), "Faz 14'e ilerlemeli").toBe(true);
  });

  // Prompt 257: Faz 1 tek yerden başlar, akış sonu yalnız Faz 17 kapanınca koşar. Faz 1 testte ilk adımında (çeviri) abonelik
  // limiti hatasıyla durur: `failPhase` görünür limit yolunda bekleme kurar ve döner (bekleme `afterEach` içinde iptal edilir).
  const USAGE_LIMIT = "You've hit your session limit · resets 6:20am";
  const passThroughTranslate = async (_cfg: unknown, text: string) => ({ text });
  const chatTexts = (from: number) => chatSpy.mock.calls.slice(from).map((c) => String(c[1] ?? ""));
  const pipelineEnded = (from: number) => emitSpy.mock.calls.slice(from).some((c) => c[0] === "pipeline_end");
  async function waitForAudit(ev: string): Promise<AuditEvent | undefined> {
    const until = Date.now() + 3000;
    for (;;) {
      const hit = (await readAuditLog(projectRoot)).find((e) => e.event === ev);
      if (hit || Date.now() > until) return hit;
      await new Promise((r) => setTimeout(r, 20));
    }
  }
  const d2Pending = (askqId: string) => ({
    phase: "D2_WAITING" as const,
    askq_id: askqId,
    rootCauseTR: "Faz 1 düştü (test)",
    options: [{ label: "Arka ucu düzelt", description: "test", planSummary: "Fix the backend handler.", planKind: "backend-only" as const }],
    from_error_analysis: true,
    from_failed_phase: 1,
    ts: Date.now(),
  });

  it("prompt 257: advanceToNextPhase(0) döngüye girmez — pipeline_end yok, iş kapanmaz, görünür ret ve kayıt", async () => {
    await appendTask(projectRoot, { id: "t257a", ts: Date.now(), text: "kargo takibi", status: "running" });
    const state = await loadOrInit(projectRoot);
    state.current_phase = 1;
    await saveState(state);
    __initRuntimeForTest(state, apiConfig());
    __setCurrentTaskForTest("t257a", projectRoot);
    try {
      const emitMark = emitSpy.mock.calls.length;
      const chatMark = chatSpy.mock.calls.length;
      await advanceToNextPhase(0, "test-257");
      expect(pipelineEnded(emitMark)).toBe(false);
      expect(chatTexts(chatMark).some((t) => t.includes('"Faz 0 kapandı, sıradakine geç" isteği reddedildi (test-257)'))).toBe(true);
      expect((await readTasks(projectRoot)).find((t) => t.id === "t257a")?.status).toBe("running");
      expect((await waitForAudit(PHASE_ADVANCE_REFUSED_EVENT))?.detail).toBe("from=0 via=test-257");
      const audit = await readAuditLog(projectRoot);
      expect(audit.some((e) => e.event === "phase-17-complete" || e.event === FLOW_END_REFUSED_EVENT)).toBe(false);
    } finally {
      __setCurrentTaskForTest(null, null);
    }
  });

  it("prompt 257: sayı 0 iken reddedilen düzeltme — açık istek varken Faz 1 isteğin kendi metniyle başlar, pipeline_end yok", async () => {
    await appendTask(projectRoot, { id: "t257b", ts: Date.now(), text: "kargo takibi ekle", status: "running" });
    const state = await loadOrInit(projectRoot);
    state.current_phase = 1;
    state.closed_through = 0;
    state.iteration_started_at = Date.now();
    state.pending_diagnostic = d2Pending("d2_257b");
    await saveState(state);
    __initRuntimeForTest(state, apiConfig());
    __setCurrentTaskForTest("t257b", projectRoot);
    const tr = vi.mocked(translate);
    tr.mockImplementation(async () => {
      throw new Error(USAGE_LIMIT);
    });
    try {
      const emitMark = emitSpy.mock.calls.length;
      const trMark = tr.mock.calls.length;
      await handleAskqAnswer("d2_257b", "Arka ucu düzelt");
      expect(tr.mock.calls.slice(trMark)[0]?.[1]).toBe("kargo takibi ekle");
      expect(pipelineEnded(emitMark)).toBe(false);
      const refused = (await readAuditLog(projectRoot)).find((e) => e.event === FIX_ROUTE_REFUSED_EVENT);
      expect(refused?.detail).toContain("rerun=1");
      const tasks = await readTasks(projectRoot);
      expect(tasks).toHaveLength(1); // yeni istek açılmadı
      const after = await loadOrInit(projectRoot);
      expect(after.closed_through).toBe(0);
      expect(after.current_phase).toBe(1);
    } finally {
      tr.mockImplementation(passThroughTranslate);
      __setCurrentTaskForTest(null, null);
    }
  }, 30_000);

  it("prompt 257: sayı 0 iken reddedilen düzeltme — açık istek yokken düzeltme metnini taşıyan yeni istek açılır", async () => {
    const state = await loadOrInit(projectRoot);
    state.current_phase = 1;
    state.closed_through = 0;
    state.pending_diagnostic = d2Pending("d2_257c");
    await saveState(state);
    __initRuntimeForTest(state, apiConfig());
    const tr = vi.mocked(translate);
    tr.mockImplementation(async () => {
      throw new Error(USAGE_LIMIT);
    });
    try {
      const emitMark = emitSpy.mock.calls.length;
      const chatMark = chatSpy.mock.calls.length;
      await handleAskqAnswer("d2_257c", "Arka ucu düzelt");
      expect(pipelineEnded(emitMark)).toBe(false);
      expect(
        chatTexts(chatMark).some((t) => t.includes("Faz 1 henüz kapanmadı ve açık bir istek yok; düzeltme (**Arka ucu düzelt**) yeni bir istek olarak açılıyor.")),
      ).toBe(true);
      expect((await readAuditLog(projectRoot)).some((e) => e.event === FIX_ROUTE_REFUSED_EVENT)).toBe(true);
      const tasks = await readTasks(projectRoot);
      expect(tasks.some((t) => t.text.includes("Fix request: Arka ucu düzelt") && t.text.includes("MyCL AUTOMATED FIX"))).toBe(true);
      expect(tasks.some((t) => t.text.includes("niyet tekrar açıklanacak"))).toBe(false);
    } finally {
      tr.mockImplementation(passThroughTranslate);
    }
  }, 60_000);
});
