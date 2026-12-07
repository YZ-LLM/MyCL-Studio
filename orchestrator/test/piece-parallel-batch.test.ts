// Prompt 195 (Ümit'in isteği, 2026-12-07): "worktree açıksa ve o iş parçası paralel geliştirmeye uygunsa, git worktree kullanarak
// paralel geliştirir ve o işin tüm parçaları bitince merge eder. merge ettikten sonra tekrar test etmesi gerekir." Danışman kararı
// (B): her parça Faz 3–7'yi sırayla koşar, Faz 8 girdisi parçanın kaydında bekler; son üye Faz 8'e gelince bütün üyelerin kodu var
// olan motorla paralel yazılır, birleşik sonuç Faz 9–17'den bir kez geçer. Worktree'ler çalışma ağacının anlık görüntüsünden kurulur.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { WRITE_EVENTS } from "../src/fix/scope.js";
import { classifyCompletionDetail } from "../src/harness-verdict.js";
import { createWorktree, PARALLEL_BASE_REF, recordParallelBase, removeWorktree } from "../src/git.js";
import { runParallelModules, type RunWorker } from "../src/module-parallel/dispatch.js";
import { acTestEvidence, acTestFilesOf, parseAcIds } from "../src/phase-8.js";
import { getSpecSectionMarkdown } from "../src/relevance/injectors.js";
import { PIECE_JUDGE_NOTE, piecePrefix, type BatchCandidate } from "../src/task-batch.js";
import { isStagedPiece, nextPendingTask, patchTask, readTasks } from "../src/task-queue/store.js";
import { MAX_TASK_AUTO_RETRIES, type TaskQueueItem } from "../src/task-queue/types.js";
import {
  attributeBatchFail,
  combinePieceSpecs,
  orphanedStagedPieces,
  pieceCodeBrief,
  renumberAcIds,
} from "../src/task-queue/work-pieces.js";
import { codeText } from "./helpers/source-text.js";

const piece = (id: string, index: number, extra: Partial<TaskQueueItem> = {}): TaskQueueItem => ({
  id,
  ts: 100,
  text: `parça ${index}`,
  status: "pending",
  parent_id: "P",
  piece_index: index,
  piece_count: 3,
  from_phase: 3,
  ...extra,
});

const STAGED_INPUT = { spec: "## Acceptance Criteria\n- **AC1**: x", note: "" };

function git(dir: string, args: string[]): string {
  return spawnSync("git", args, { cwd: dir, encoding: "utf-8" }).stdout.trim();
}
function setupRepo(dir: string): void {
  git(dir, ["init", "--initial-branch=main"]);
  git(dir, ["config", "user.email", "t@e.com"]);
  git(dir, ["config", "user.name", "T"]);
  git(dir, ["config", "commit.gpgsign", "false"]);
  git(dir, ["commit", "--allow-empty", "-m", "init"]);
}

describe("kuyruk kaydı: küme üyeliği ve bekleyen Faz 8 girdisi", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "mycl-p195-"));
    await mkdir(join(root, ".mycl"), { recursive: true });
    const lines = [piece("p1", 1), piece("p2", 2)].map((t) => JSON.stringify(t)).join("\n");
    await writeFile(join(root, ".mycl", "task-queue.jsonl"), `${lines}\n`, "utf-8");
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("yama alanları yazar, null siler; Faz 8 girdisi bekleyen parça sıradaki iş olarak seçilmez", async () => {
    const base = "a".repeat(40);
    await patchTask(root, "p1", { batch_scope: ["src/a/", "tests/a/"] });
    await patchTask(root, "p1", { status: "pending", code_input: { spec: "SPEC", note: "N", base_ref: base, refused_acs: ["AC2"] } });
    let items = await readTasks(root);
    const p1 = items.find((t) => t.id === "p1")!;
    expect(p1.batch_scope).toEqual(["src/a/", "tests/a/"]);
    expect(p1.code_input).toEqual({ spec: "SPEC", note: "N", base_ref: base, refused_acs: ["AC2"] });
    expect(isStagedPiece(p1)).toBe(true);
    expect(nextPendingTask(items)?.id).toBe("p2"); // bekleyen parça atlanır, sıradaki parça seçilir

    await patchTask(root, "p1", { code_input: null, batch_scope: null });
    items = await readTasks(root);
    const cleared = items.find((t) => t.id === "p1")!;
    expect(cleared.code_input).toBeUndefined();
    expect(cleared.batch_scope).toBeUndefined();
    expect(isStagedPiece(cleared)).toBe(false);
    expect(nextPendingTask(items)?.id).toBe("p1"); // bugünkü sıra geri gelir
  });

  it("bozuk girdi okunmaz: spec'siz Faz 8 girdisi bekleme sayılmaz, geçersiz taban kimliği düşer", async () => {
    await patchTask(root, "p1", { code_input: { spec: "  ", note: "" } });
    await patchTask(root, "p2", { code_input: { spec: "S", note: "", base_ref: "HEAD" } });
    const items = await readTasks(root);
    expect(items.find((t) => t.id === "p1")!.code_input).toBeUndefined();
    expect(items.find((t) => t.id === "p2")!.code_input).toEqual({ spec: "S", note: "" });
    // Parça olmayan iş Faz 8 girdisi taşısa da bekleyen parça sayılmaz.
    expect(isStagedPiece({ id: "x", ts: 1, text: "x", code_input: STAGED_INPUT })).toBe(false);
  });
});

describe("piecePrefix — kümeye sıradaki parçadan başlayan ardışık parçalar girer", () => {
  const [a, b, c] = [piece("a", 1), piece("b", 2), piece("c", 3)];
  const cand = (...ts: TaskQueueItem[]): BatchCandidate[] => ts.map((t) => ({ task: t, scope_paths: [`src/${t.id}/`] }));

  it("ardışık adaylar kümeyi kurar; araya giren aday olmayan parça diziyi keser; ilk parça aday değilse küme yok", () => {
    expect(piecePrefix([a, b, c], cand(a, b))!.map((x) => x.task.id)).toEqual(["a", "b"]);
    expect(piecePrefix([a, b, c], cand(a, b, c))!.map((x) => x.task.id)).toEqual(["a", "b", "c"]);
    expect(piecePrefix([a, b, c], cand(a, c))).toBeNull(); // b ayrık değil → c b'den önce koşamaz
    expect(piecePrefix([a, b, c], cand(b, c))).toBeNull(); // sıradaki parça aday değil
    expect(piecePrefix([a, b], null)).toBeNull();
  });

  it("hakeme parça notu: uygulama sırası, öncekilere dayanma ve testlerin kapsama girmesi", () => {
    expect(PIECE_JUDGE_NOTE).toContain("implementation order");
    expect(PIECE_JUDGE_NOTE).toContain("EARLIER pieces only");
    expect(PIECE_JUDGE_NOTE).toContain("MUST include the test files");
  });
});

describe("orphanedStagedPieces — kümesi düşen bekleyen parça sonsuza dek beklemez", () => {
  const staged = piece("s", 1, { batch_scope: ["src/s/"], code_input: STAGED_INPUT });
  const member = piece("m", 2, { batch_scope: ["src/m/"] });

  it("ayar kapalıysa bekleyen parçaların hepsi; açıksa kodunu yazacak canlı üye kalmayanlar", () => {
    expect(orphanedStagedPieces([staged, member], false).map((t) => t.id)).toEqual(["s"]);
    expect(orphanedStagedPieces([staged, member], true)).toEqual([]);
    expect(orphanedStagedPieces([staged, { ...member, status: "running" }], true)).toEqual([]);
    expect(orphanedStagedPieces([staged, { ...member, attempts: MAX_TASK_AUTO_RETRIES }], true).map((t) => t.id)).toEqual(["s"]);
    expect(orphanedStagedPieces([staged, { ...member, status: "dropped" }], true).map((t) => t.id)).toEqual(["s"]);
    expect(orphanedStagedPieces([staged, { ...member, batch_scope: undefined }], true).map((t) => t.id)).toEqual(["s"]);
    // Öteki üye de bekliyorsa ikisinin de kodunu yazacak canlı üye yok.
    const staged2 = { ...member, code_input: STAGED_INPUT };
    expect(orphanedStagedPieces([staged, staged2], true).map((t) => t.id)).toEqual(["s", "m"]);
  });
});

describe("combinePieceSpecs — birleşik spec (Faz 9–17 okur)", () => {
  const SPEC1 = [
    "# Spec: giriş",
    "## Scope",
    "Giriş formu.",
    "## Acceptance Criteria",
    "- **AC1**: doğru şifreyle girer",
    "- **AC2**: yanlış şifreyle hata görür",
    "## Risks",
    "Kaba kuvvet denemesi.",
  ].join("\n");
  const SPEC2 = [
    "# Spec: sipariş",
    "## Acceptance Criteria",
    "- **AC1**: sipariş listelenir (AC1-AC1 aralığı)",
    "## Risks",
    "Boş liste.",
    "## Notes",
    "AC1 testi listeyi doldurur; TRAC1 ve AC1Handler adlarına dokunulmaz.",
  ].join("\n");

  it("ölçüt numaraları parça sırasıyla kaydırılır, her bölüm bir kez geçer, üyelerin içeriği üye başlığıyla durur", async () => {
    const r = combinePieceSpecs([
      { label: "İş parçası 1/2 «giriş»", spec: SPEC1, acIds: parseAcIds(SPEC1) },
      { label: "İş parçası 2/2 «sipariş»", spec: SPEC2, acIds: parseAcIds(SPEC2) },
    ]);
    expect(r.offsets).toEqual([0, 2]);
    expect(parseAcIds(r.text)).toEqual(["AC1", "AC2", "AC3"]);
    expect(r.specs[0]).toBe(SPEC1);
    expect(r.specs[1]).toContain("- **AC3**: sipariş listelenir (AC3-AC3 aralığı)");
    expect(r.specs[1]).toContain("AC3 testi listeyi doldurur; TRAC1 ve AC1Handler adlarına dokunulmaz.");
    expect(r.text.match(/^## Acceptance Criteria$/gm)).toHaveLength(1);
    expect(r.text.match(/^## Risks$/gm)).toHaveLength(1);
    expect(r.text).toContain("### İş parçası 2/2 «sipariş»\nBoş liste.");
    // Var olan bölüm okuyucusu (ilk eşleşen başlık) iki üyenin risklerini de görür.
    const dir = await mkdtemp(join(tmpdir(), "mycl-p195-spec-"));
    try {
      const path = join(dir, "iter-spec.md");
      await writeFile(path, r.text, "utf-8");
      const risks = await getSpecSectionMarkdown(dir, "Risks", path, { full: true });
      expect(risks).toContain("Kaba kuvvet denemesi.");
      expect(risks).toContain("Boş liste.");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("renumberAcIds: kaydırma 0 ise metin aynen; aralığın iki ucu da kayar", () => {
    expect(renumberAcIds("AC1-AC5", 0)).toBe("AC1-AC5");
    expect(renumberAcIds("AC1-AC5", 2)).toBe("AC3-AC7");
  });

  it("kodu yazan ajanın görevi kapsamı, ölçüt adlarını, notu ve onaylı spec'i taşır", () => {
    const brief = pieceCodeBrief({
      label: "İş parçası 2/2 «sipariş»",
      parentText: "mağaza",
      spec: "SPEC-METNİ",
      note: "LANGUAGE REQUIREMENT: Python",
      scope: ["src/orders/", "tests/orders/"],
      acIds: ["AC3"],
    });
    expect(brief).toContain("src/orders/, tests/orders/");
    expect(brief).toContain("(AC3)");
    expect(brief).toContain("LANGUAGE REQUIREMENT: Python");
    expect(brief).toContain("APPROVED SPEC:\nSPEC-METNİ");
    expect(brief).toContain("must not install");
  });
});

describe("worktree çalışma ağacının anlık görüntüsünden kurulur (var olan projede kaydedilmemiş iş görünür)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-p195-git-"));
    setupRepo(dir);
    await mkdir(join(dir, "ui"), { recursive: true });
    await writeFile(join(dir, "ui", "page.html"), "<p>önceki parçanın arayüzü</p>\n", "utf-8"); // commit'lenmedi
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("anlık görüntü özel ref'e yazılır; HEAD'den kurulan worktree dosyayı görmez, tabandan kurulan görür", async () => {
    const head = git(dir, ["rev-parse", "HEAD"]);
    const base = await recordParallelBase(dir, 1);
    expect(base.ok).toBe(true);
    if (!base.ok) return;
    expect(git(dir, ["rev-parse", PARALLEL_BASE_REF])).toBe(base.ref);
    expect(git(dir, ["rev-parse", "HEAD"])).toBe(head); // kullanıcının dalına dokunulmadı
    const fromHead = await createWorktree(dir, "eski");
    const fromBase = await createWorktree(dir, "yeni", base.ref);
    try {
      expect(existsSync(join(fromHead!.path, "ui", "page.html"))).toBe(false);
      expect(readFileSync(join(fromBase!.path, "ui", "page.html"), "utf-8")).toContain("önceki parçanın arayüzü");
    } finally {
      await removeWorktree(dir, fromHead!.path);
      await removeWorktree(dir, fromBase!.path);
    }
    expect(await createWorktree(dir, "bozuk", "HEAD~1; rm -rf /")).toBeNull(); // geçersiz taban → seri yol
  });

  it("motor tabandan kurar: işçi önceki dosyayı görür, yalnız kendi yazdığı dosya ana ağaca birleşir", async () => {
    const base = await recordParallelBase(dir, 2);
    if (!base.ok) throw new Error(base.reason);
    const seen: Record<string, boolean> = {};
    const worker: RunWorker = async (m, wt) => {
      seen[m.id] = existsSync(join(wt, "ui", "page.html"));
      const dest = join(wt, m.scope_paths[0]!, "index.ts");
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, `// ${m.id}\n`, "utf-8");
      return { ok: true };
    };
    const r = await runParallelModules(
      dir,
      [
        { id: "p1", scope_paths: ["src/a/"], brief: "a" },
        { id: "p2", scope_paths: ["src/b/"], brief: "b" },
      ],
      { enabled: true, base: base.ref },
      worker,
    );
    expect(r.ok).toBe(true);
    expect(seen).toEqual({ p1: true, p2: true });
    expect([...(r.integratedFiles ?? [])].sort()).toEqual(["src/a/index.ts", "src/b/index.ts"]);
    expect(r.integratedByModule).toEqual({ p1: ["src/a/index.ts"], p2: ["src/b/index.ts"] });
    expect(readFileSync(join(dir, "src", "b", "index.ts"), "utf-8")).toBe("// p2\n");
  });
});

describe("akışa bağlantı (index.ts)", () => {
  const src = codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8"));
  const fnBody = (name: string): string => {
    const at = src.indexOf(`async function ${name}(`);
    return src.slice(at, src.indexOf("async function ", at + 10));
  };

  it("küme kararı Faz 7 → 8 geçişinde, kod yazılmadan; ayar kapalıyken kuyruk bile okunmaz", () => {
    expect(src).toContain("if (cur === 7 && next === 8) { pieceStep = await planPieceBatch(state, cfg); }");
    const plan = fnBody("planPieceBatch");
    const gate = plan.indexOf('if (cfg.features.parallel_task_batching !== true || runtime.currentBatch) return { kind: "normal" };');
    expect(gate).toBeGreaterThan(-1);
    expect(gate).toBeLessThan(plan.indexOf("await readTasks(root)"));
    expect(plan).toContain("if (state.pending_backend_fix || state.fix_checkpoint_ref) return { kind: \"normal\" };");
    expect(plan).toContain('await leavePieceBatch(root, task, "Faz 7 veritabanı göçü üretti; göçü Faz 8 uygular");');
  });

  it("davranış onayı her parçada bugünkü yerinde sorulur; parça ondan sonra bekletilir ya da kümenin kodu yazılır", () => {
    const block = src.slice(src.indexOf("if (next === 8) {"), src.indexOf("if (next === 9) {"));
    const consent = block.indexOf("if (!(await runBehaviorConsentGate(state, cfg))) return;");
    expect(consent).toBeGreaterThan(-1);
    expect(consent).toBeLessThan(block.indexOf('if (pieceStep.kind === "stage") {'));
    expect(block.indexOf('if (pieceStep.kind === "stage") {')).toBeLessThan(block.indexOf("new Phase8Controller("));
    expect(block).toContain("merged = await runPieceBatchCode(state, cfg, pieceStep);");
    expect(block).toContain("await abandonPieceBatch(state.project_root, pieceStep, merged.reason);");
  });

  it("kümenin kodu anlık görüntü tabanlı worktree'lerde var olan motorla yazılır; birleşik spec onaylı kopya olur", () => {
    const run = fnBody("runPieceBatchCode");
    expect(run).toContain("const base = await recordParallelBase(root, Date.now());");
    expect(run).toContain("await runParallelModules(root, modules, { enabled: true, base: base.ref }, makeScopedCodegenWorker(cfg, state));");
    expect(run).toContain("await fsWriteFile(specPath, combined.text, \"utf-8\");");
    expect(run).toContain("const specHash = await saveApprovedSpec(state);");
    expect(run).toContain('event: "parallel-module-integrated"');
    expect(run.indexOf("runtime.currentBatch = {")).toBeLessThan(run.indexOf("await fsWriteFile(specPath"));
    expect(WRITE_EVENTS.has("parallel-module-integrated")).toBe(true);
  });

  it("başlangıç ve bitiş kayıtları kümede de yazılır; kümesi düşen parça Faz 3'ten sırayla koşar", () => {
    expect(fnBody("onBatchMaybeComplete")).toContain('await notePieceEnd(projectRoot, tid, "done");');
    const start = fnBody("startNextPendingTask");
    expect(start.indexOf("orphanedStagedPieces(queueItems")).toBeGreaterThan(-1);
    expect(start.indexOf("orphanedStagedPieces(queueItems")).toBeLessThan(start.indexOf("nextPendingTask(queueItems)"));
    expect(src).toContain('await notePieceEnd(root, tid, batchNoAutoRetry ? "stopped" : "requeued", "paralel küme tamamlanmadan durdu");');
    // Eski iş kümesi (parça olmayan işler) bugünkü gibi parçaları almaz; parçalar kendi yolundan kümelenir.
    expect(fnBody("tryStartTaskBatch")).toContain("if (hasRunnablePiece(queued)) return false;");
  });
});

// İkinci kısım (Danışman kararı, madde 3 ve 4): Faz 8'in kesin kapılarından tam takım ve ölçüt testi birleşik sonuçta bir kez koşar;
// birleşik sınama düşerse düşüş tek parçaya bağlanabiliyorsa o parça Faz 0 ile ayıklanır, bağlanamıyorsa bugünkü yol görünür koşar.

describe("düşen fazın parçaya bağlanması (madde 4)", () => {
  const files = { A: ["src/orders/create.ts", "tests/orders/create.test.ts"], B: ["src/users/list.ts", "tests/users/list.test.ts"] };
  const acs = { A: ["AC1", "AC2"], B: ["AC3"] };

  it("göreli, mutlak ve satır numaralı yol tek parçaya bağlanır", () => {
    expect(attributeBatchFail("FAIL tests/orders/create.test.ts > adds an order", files, acs)).toEqual({
      kind: "one",
      taskId: "A",
      evidence: ["tests/orders/create.test.ts"],
    });
    expect(attributeBatchFail("Error at /home/u/proj/src/users/list.ts:12:5", files, acs)).toEqual({
      kind: "one",
      taskId: "B",
      evidence: ["src/users/list.ts"],
    });
  });

  it("ölçüt adı parçaya bağlar; yalnız dosya adı ya da başka numaralı ölçüt bağlamaz", () => {
    expect(attributeBatchFail("paralel küme: kabul ölçütlerinin testi yok: AC3", files, acs)).toEqual({
      kind: "one",
      taskId: "B",
      evidence: ["AC3"],
    });
    expect(attributeBatchFail("create.test.ts failed", files, acs)).toEqual({ kind: "none" });
    expect(attributeBatchFail("AC12 failed", files, acs)).toEqual({ kind: "none" });
  });

  it("iki parçaya işaret eden kanıt ve kanıtsız metin bugünkü yola bırakılır", () => {
    expect(attributeBatchFail("tests/orders/create.test.ts broke and AC3 too", files, acs)).toEqual({ kind: "many", taskIds: ["A", "B"] });
    expect(attributeBatchFail("lint failed in src/other.ts", files, acs)).toEqual({ kind: "none" });
  });
});

describe("birleşik sonucun ölçüt testi kanıtı (madde 3)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-ac-files-"));
    await mkdir(join(dir, "tests"), { recursive: true });
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "tests", "a.test.ts"), 'it("AC1 x")\nit("AC2 y")\n');
    await writeFile(join(dir, "src", "a.ts"), "export const a = 1;\n");
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("eklenen satırlar verilirse yalnız onlar sayılır; test olmayan kaynak dosyası bakılmaz", async () => {
    const only = await acTestFilesOf(dir, ["tests/a.test.ts", "src/a.ts"], new Map([["tests/a.test.ts", new Set([2])]]));
    expect(only.map((f) => f.rel)).toEqual(["tests/a.test.ts"]);
    expect(acTestEvidence(["AC1", "AC2"], only)).toMatchObject({ covered: ["AC2"], uncovered: ["AC1"] });
  });

  it("eklenen satırlar okunamadığında birleştirilen test dosyasının bütün satırlarına bakılır", async () => {
    const whole = await acTestFilesOf(dir, ["tests/a.test.ts"], null);
    expect(acTestEvidence(["AC1", "AC2"], whole)).toMatchObject({ covered: ["AC1", "AC2"], uncovered: [] });
  });

  it("kümenin tamamlanma ayrıntısı temiz sayılır, Faz 8'in bugünkü ölçüsü de aynen", () => {
    expect(classifyCompletionDetail(8, "parallel_pieces=2 files=5 suite=green ac=4/4")).toBe("clean");
    expect(classifyCompletionDetail(8, "green=48/3 debt=0 tdd=true suite=true")).toBe("clean");
    expect(classifyCompletionDetail(8, "gates=none")).toBe("unknown");
  });
});

describe("birleşik sınama ve Faz 0 akışa bağlı (index.ts)", () => {
  const src = codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8"));
  const fnBody = (name: string): string => {
    const at = src.indexOf(`async function ${name}(`);
    return src.slice(at, src.indexOf("async function ", at + 10));
  };

  it("test temeli worktree'lerden önce alınır; kapılar birleşik durum kaydedildikten sonra, tamamlanmadan önce koşar", () => {
    const run = fnBody("runPieceBatchCode");
    const baseline = run.indexOf("await captureRegressionBaseline(state, 8)");
    expect(baseline).toBeGreaterThan(-1);
    expect(baseline).toBeLessThan(run.indexOf("await runParallelModules("));
    const block = src.slice(src.indexOf("if (next === 8) {"), src.indexOf("if (next === 9) {"));
    const gate = block.indexOf("gate = await checkMergedPieces(state, cfg, merged.check);");
    expect(gate).toBeGreaterThan(block.indexOf("merged = await runPieceBatchCode(state, cfg, pieceStep);"));
    expect(gate).toBeLessThan(block.indexOf('event: "phase-8-complete"'));
    expect(block).toContain("await failPhase(8, { lastFailReason: gate.reason, lastFailSuiteGreen: gate.suiteGreen });");
    expect(block).not.toContain("gates=none");
  });

  it("tam takım var olan regresyon korumasıyla, ölçüt testi Faz 8'in kesin kanıtıyla sınanır", () => {
    const chk = fnBody("checkMergedPieces");
    expect(chk).toContain("await runRegressionGuard(state, cfg, 8, check.baseline);");
    expect(chk).toContain("await addedLinesSinceRefWithCopies(root, check.baseRef);");
    expect(chk).toContain("acTestEvidence(expected, await acTestFilesOf(root, check.files, added.ok ? added.lines : null))");
    expect(chk.indexOf("if (!guard.ran)")).toBeLessThan(chk.indexOf("acTestEvidence("));
  });

  it("düşüş, döngü kırıcıdan sonra ve hatırlama merdiveninden önce parçaya bağlanır; tek parça Faz 0 ile ayıklanır", () => {
    const fp = fnBody("failPhase");
    const hook = fp.indexOf("if (!looped && !opts?.forceFresh && !timeoutDivertActive && runtime.currentBatch?.acsByTask) {");
    expect(hook).toBeGreaterThan(fp.indexOf("gateFailStreak.set(n, streak);"));
    expect(hook).toBeLessThan(fp.indexOf("await recallAnswer("));
    expect(fp).toContain("if (await debugBatchPieceOnFail(n, ctrl?.lastFailReason ?? message)) return;");
    const dbg = fnBody("debugBatchPieceOnFail");
    expect(dbg).toContain("attributeBatchFail(reason, batch.filesByTask, batch.acsByTask)");
    expect(dbg).toContain('action: "debug_triage"');
    expect(dbg).toContain("{ solutions: [], failed_phase: n }");
    expect(fnBody("runPieceBatchCode")).toContain("acsByTask,");
  });
});
