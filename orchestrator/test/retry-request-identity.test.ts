// Prompt 232 (denemeler 250–252, e-cuzdan-236): kuyruğa dönüp yeniden başlayan iş yeni yineleme olarak başlıyordu ve istek tabanı
// ikinci denemenin başına kayıyordu. Faz 9'un bulucularına "bu yinelemede değişen üretim dosyası yok" denildi (özelliğin kodu ilk
// denemede yazılmıştı), ilk denemenin testleri "bu istekten önce var olan test" sayıldı. Yeniden denenen iş aynı istektir: istek
// damgası ve istek tabanı ilk denemeninkidir. Deneme damgası (`iteration_started_at`) bugünkü gibi her denemede yenidir. Git
// testleri geçici depolarda; ajan ve kuyruk sürücüsü koşturulmaz, kablolama kaynak metninde sınanır.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { iterationBaseOfRequest, recordIterationBase } from "../src/git.js";
import { workChangedFiles } from "../src/fix/scope.js";
import { collectRegressionInputs } from "../src/phase-9-tech-debt.js";
import { oldTestGuardContext } from "../src/gate-autofix.js";
import { approvedOldTestLosses, impactAlreadyApproved, sameRequestRecord } from "../src/behavior-consent-gate.js";
import {
  appendBehaviorConsent,
  computeBehaviorChangeSet,
  findPriorSpecPath,
  impactConsentSig,
  type BehaviorConsentRecord,
} from "../src/behavior-consent.js";
import { formatIterationTs } from "../src/devs-paths.js";
import {
  decideIterationStart,
  requestIdentityAtStart,
  requestIdentityOf,
  requestTsToCarry,
  shouldPreserveIterationState,
} from "../src/resume-decision.js";
import { verifySpecSlug } from "../src/verify-feature.js";
import { appendTask, patchTask, readTasks } from "../src/task-queue/store.js";
import type { State } from "../src/types.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const T1 = 1_797_007_100_000; // ilk denemenin başı
const T2 = 1_797_007_188_661; // ikinci denemenin başı
const T3 = 1_797_007_300_000; // sonraki yeni iş
const TASK = "2d25e35e-0000-4000-8000-000000000001";
const OTHER = "65486f28-0000-4000-8000-000000000002";

const git = (dir: string, ...args: string[]) =>
  spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf-8" });

const identity = (task: string, ts: number, attempt: number) => ({ task_id: task, ts, attempt_ts: attempt });

describe("saf kararlar: denemenin istek kimliği", () => {
  it("bu denemenin kaydı isteğin damgasını ve işini verir; bayat kayıt ya da kayıt yoksa denemenin damgası, iş yok", () => {
    expect(requestIdentityOf({ iteration_started_at: T2, request_identity: identity(TASK, T1, T2) })).toEqual({ ts: T1, taskId: TASK });
    // başka denemenin kaydı (sıfırlama ya da yeni yineleme damgayı değiştirdi) → bugünkü davranış
    expect(requestIdentityOf({ iteration_started_at: T3, request_identity: identity(TASK, T1, T2) })).toEqual({ ts: T3, taskId: undefined });
    expect(requestIdentityOf({ iteration_started_at: T2 })).toEqual({ ts: T2, taskId: undefined });
    expect(requestIdentityOf({ request_identity: identity(TASK, T1, T2) })).toEqual({ ts: undefined, taskId: undefined });
  });

  it("deneme başı: kuyruk dışı akışta kimlik yok; ilk denemede kendi damgası; yeniden denemede ilk denemenin damgası ve taban aranır", () => {
    expect(requestIdentityAtStart({ attemptTs: T1, baseIsCurrent: false })).toEqual({ identity: undefined, adoptBase: false });
    expect(requestIdentityAtStart({ task: { id: TASK }, attemptTs: T1, baseIsCurrent: false })).toEqual({
      identity: identity(TASK, T1, T1),
      adoptBase: false,
    });
    expect(requestIdentityAtStart({ task: { id: TASK, requestTs: T1 }, attemptTs: T2, baseIsCurrent: false })).toEqual({
      identity: identity(TASK, T1, T2),
      adoptBase: true,
    });
    // damgayı silmeyen eski yolda taban zaten bu denemenindir; damga aynıysa da aranmaz
    expect(requestIdentityAtStart({ task: { id: TASK, requestTs: T1 }, attemptTs: T2, baseIsCurrent: true }).adoptBase).toBe(false);
    expect(requestIdentityAtStart({ task: { id: TASK, requestTs: T1 }, attemptTs: T1, baseIsCurrent: false }).adoptBase).toBe(false);
  });

  it("kuyruğa dönüşte yalnız bu işin denemesinin damgası taşınır; başka iş, bayat kayıt ve kuyruk dışı akış taşınmaz", () => {
    expect(requestTsToCarry({ iteration_started_at: T1, request_identity: identity(TASK, T1, T1) }, TASK)).toBe(T1);
    expect(requestTsToCarry({ iteration_started_at: T2, request_identity: identity(TASK, T1, T2) }, TASK)).toBe(T1);
    expect(requestTsToCarry({ iteration_started_at: T2, request_identity: identity(TASK, T1, T2) }, OTHER)).toBeUndefined();
    expect(requestTsToCarry({ iteration_started_at: T3, request_identity: identity(TASK, T1, T2) }, TASK)).toBeUndefined();
    expect(requestTsToCarry({ iteration_started_at: T2 }, TASK)).toBeUndefined();
  });

  it("onay kaydı bu isteğin: aynı yineleme ya da aynı işin önceki denemesi; iş kimliği yoksa bugünkü gibi yalnız aynı yineleme", () => {
    expect(sameRequestRecord({ iteration: 7 }, 7, undefined)).toBe(true);
    expect(sameRequestRecord({ iteration: 6, taskId: TASK }, 7, TASK)).toBe(true);
    expect(sameRequestRecord({ iteration: 6, taskId: OTHER }, 7, TASK)).toBe(false);
    expect(sameRequestRecord({ iteration: 6 }, 7, TASK)).toBe(false);
    expect(sameRequestRecord({ iteration: 6, taskId: TASK }, 7, undefined)).toBe(false);
  });
});

describe("(1)(6)(7) kuyruk kaydı, sonraki yeni iş, kesintiden sürdürme", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-retry-queue-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("(1) iş düşer, kuyruğa döner, yeniden başlar: damga kayıtta kalır, iş başlarken tüketilmez, ikinci deneme ilk denemenin damgasıyla başlar", async () => {
    await appendTask(dir, { id: TASK, ts: 1, text: "çekim limiti" });
    const attempt1 = { iteration_started_at: T1, request_identity: identity(TASK, T1, T1) };
    const carried = requestTsToCarry(attempt1, TASK);
    await patchTask(dir, TASK, { status: "pending", attempts: 1, last_fail: "pipeline iş tamamlanmadan durdu", ...(carried !== undefined ? { request_ts: carried } : {}) });
    // iş başlarken bugünkü yama (sürdürme bilgisinin tüketimi dahil) damgayı silmez
    await patchTask(dir, TASK, { status: "running", started_at: 2, resume_phase: 0, resume_iter_ts: 0 });
    const [task] = await readTasks(dir);
    expect(task?.request_ts).toBe(T1);
    expect(task?.attempts).toBe(1);
    const start = requestIdentityAtStart({ task: { id: TASK, requestTs: task?.request_ts }, attemptTs: T2, baseIsCurrent: false });
    const attempt2 = { iteration_started_at: T2, request_identity: start.identity };
    expect(requestIdentityOf(attempt2)).toEqual({ ts: T1, taskId: TASK });
    // ikinci deneme de düşerse kayda yine ilk denemenin damgası yazılır
    expect(requestTsToCarry(attempt2, TASK)).toBe(T1);
  });

  it("(6) sonraki YENİ iş kendi damgasıyla başlar; önceki işin kimliği ona taşınmaz", async () => {
    await appendTask(dir, { id: OTHER, ts: 3, text: "yeni istek" });
    const [task] = await readTasks(dir);
    expect(task?.request_ts).toBeUndefined();
    const start = requestIdentityAtStart({ task: { id: OTHER }, attemptTs: T3, baseIsCurrent: false });
    expect(start).toEqual({ identity: identity(OTHER, T3, T3), adoptBase: false });
    // önceki işin denemesinin durumu yeni işin kaydına yazılmaz
    expect(requestTsToCarry({ iteration_started_at: T2, request_identity: identity(TASK, T1, T2) }, OTHER)).toBeUndefined();
  });

  it("(7) kesintiden sürdürme bugünkü gibi: sürdürme anahtarı denemenin damgası, kayıttaki istek damgası karara girmez", () => {
    expect(shouldPreserveIterationState({ outageWaiting: true, currentPhase: 8, hasIntent: true, iterationStartedAt: T2 })).toMatchObject({
      preserve: true,
      resumePhase: 8,
      resumeIterTs: T2,
    });
    const paused = { resume_phase: 8, resume_iter_ts: T2, request_ts: T1 };
    expect(decideIterationStart({ task: paused, stateIterationStartedAt: T2, stateHasIntent: true })).toEqual({ kind: "resume", startPhase: 8 });
    const retried = { request_ts: T1 };
    expect(decideIterationStart({ task: retried, stateIterationStartedAt: undefined, stateHasIntent: false })).toEqual({ kind: "fresh" });
  });
});

describe("(2)(3)(4) geçici git deposu: ikinci deneme ilk denemenin istek tabanından ölçer", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-retry-base-"));
    git(dir, "init", "-q");
    await mkdir(join(dir, "src"), { recursive: true });
    await mkdir(join(dir, "tests"), { recursive: true });
    await writeFile(join(dir, "src", "wallet.js"), "export const balance = 1;\n");
    await writeFile(join(dir, "tests", "format.test.js"), "expect(format(1)).toBe('1 TL');\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "MyCL baseline");
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("istek tabanı kaydı: ref hâlâ o isteğinse sha; arada başka istek taban kaydettiyse ya da kayıt yoksa neden", async () => {
    expect(await iterationBaseOfRequest(dir, T1)).toEqual({ ok: false, reason: "istek tabanı kaydı yok" });
    const b1 = await recordIterationBase(dir, T1);
    if (!b1.ok) throw new Error(b1.reason);
    expect(await iterationBaseOfRequest(dir, T1)).toEqual({ ok: true, ref: b1.ref });
    const b3 = await recordIterationBase(dir, T3);
    if (!b3.ok) throw new Error(b3.reason);
    expect(await iterationBaseOfRequest(dir, T1)).toEqual({ ok: false, reason: "ilk denemeden sonra başka bir istek taban kaydetti" });
    expect(await iterationBaseOfRequest(dir, T3)).toEqual({ ok: true, ref: b3.ref });
    const plain = await mkdtemp(join(tmpdir(), "mycl-retry-nogit-"));
    try {
      expect((await iterationBaseOfRequest(plain, T1)).ok).toBe(false);
    } finally {
      await rm(plain, { recursive: true, force: true });
    }
  });

  it("ilk denemenin üretim dosyası değişenlerde; ilk denemenin testi önceden var olan değil; değişen gerçek eski test eski test ölçüsünde", async () => {
    // Deneme 1: istek başında taban, sonra özelliğin kodu, yeni testi ve gerçek eski testte bir değişiklik.
    const b1 = await recordIterationBase(dir, T1);
    if (!b1.ok) throw new Error(b1.reason);
    await writeFile(join(dir, "src", "withdraw.js"), "export const dailyLimit = 2000;\n");
    await writeFile(join(dir, "tests", "withdraw-limit.test.js"), "expect(dailyLimit).toBe(2000);\n");
    await writeFile(join(dir, "tests", "format.test.js"), "expect(format(1)).toBe('1,00 TL');\n");
    // Deneme 2: kuyruk kaydındaki damgayla ilk denemenin tabanı bulunur; bu deneme yalnız ilk denemenin testini değiştirir.
    const found = await iterationBaseOfRequest(dir, T1);
    expect(found).toEqual({ ok: true, ref: b1.ref });
    if (!found.ok) return;
    // Bugünkü yol (karşılaştırma için): ikinci denemenin başında yeni taban kaydı.
    const b2 = await recordIterationBase(dir, T2);
    if (!b2.ok) throw new Error(b2.reason);
    await writeFile(join(dir, "tests", "withdraw-limit.test.js"), "expect(dailyLimit).toBe(2500);\n");

    const attempt2 = {
      project_root: dir,
      iteration_count: 7,
      iteration_started_at: T2,
      iteration_base_ref: found.ref,
      iteration_base_ts: T2,
      request_identity: identity(TASK, T1, T2),
    } as unknown as State;
    const work = await workChangedFiles(attempt2);
    expect(work.base).toEqual({ kind: "iteration", ref: b1.ref });
    expect(work.files).toContain("src/withdraw.js"); // (2)
    const reg = await collectRegressionInputs(attempt2);
    expect(reg.oldTests?.map((t) => t.path)).toEqual(["tests/format.test.js"]); // (3) ilk denemenin testi yok, (4) eski test var
    expect((await oldTestGuardContext(attempt2)).baseRef).toBe(b1.ref); // (4) eski test korumasının tabanı

    const today = { ...attempt2, iteration_base_ref: b2.ref } as unknown as State;
    expect((await workChangedFiles(today)).files).not.toContain("src/withdraw.js");
    expect((await collectRegressionInputs(today)).oldTests?.map((t) => t.path)).toEqual(["tests/withdraw-limit.test.js"]);
  });
});

describe("(5) gerçek uygulama doğrulamasının dosya adı", () => {
  it("aynı işin iki denemesinde aynı, sonraki yeni işte farklı; doğrulama damgayı isteğin kimliğinden alır", () => {
    const intent = "Withdrawal is rejected above the daily limit";
    const a1 = { iteration_started_at: T1, request_identity: identity(TASK, T1, T1) };
    const a2 = { iteration_started_at: T2, request_identity: identity(TASK, T1, T2) };
    const next = { iteration_started_at: T3, request_identity: identity(OTHER, T3, T3) };
    expect(verifySpecSlug("bug", intent, requestIdentityOf(a2).ts)).toBe(verifySpecSlug("bug", intent, requestIdentityOf(a1).ts));
    expect(verifySpecSlug("bug", intent, requestIdentityOf(next).ts)).not.toBe(verifySpecSlug("bug", intent, requestIdentityOf(a1).ts));
    const vf = oneLine(codeText(readFileSync(new URL("../src/verify-feature.ts", import.meta.url), "utf-8")));
    expect(vf).toContain('slugPrefix: "bug", requestTs: requestIdentityOf(state).ts, toolCounts, });');
    expect(vf).toContain("requestTs: deps.requestTs ?? state.iteration_started_at,");
  });
});

describe("onaylar: aynı işin önceki denemesinde verilen onay o iş için geçerli", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-retry-consent-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  const rec = (o: Partial<BehaviorConsentRecord>): BehaviorConsentRecord => ({
    ts: 1,
    iteration: 6,
    sig: "old-test:tests/format.test.js",
    decision: "yes",
    scope: "old-test-change",
    priorStatement: "x",
    featureFiles: [],
    testFiles: ["tests/format.test.js"],
    ...o,
  });

  it("eski test ve kural susturma onayları: aynı işin önceki denemesi sayılır; başka iş ve kuyruk dışı akış sayılmaz", async () => {
    await appendBehaviorConsent(dir, rec({ approvedLoss: ["L1"], taskId: TASK }));
    await appendBehaviorConsent(dir, rec({ iteration: 5, approvedLoss: ["L2"], taskId: OTHER }));
    await appendBehaviorConsent(dir, rec({ scope: "rule-suppression", sig: "rule-suppression:src/withdraw.js", testFiles: ["src/withdraw.js"], approvedLoss: ["K1"], taskId: TASK }));
    const attempt2 = { project_root: dir, iteration_count: 7, iteration_started_at: T2, request_identity: identity(TASK, T1, T2) } as unknown as State;
    expect((await approvedOldTestLosses(attempt2)).get("tests/format.test.js")).toEqual(["L1"]);
    expect((await approvedOldTestLosses(attempt2, "rule-suppression")).get("src/withdraw.js")).toEqual(["K1"]);
    const outsideQueue = { project_root: dir, iteration_count: 7, iteration_started_at: T2 } as unknown as State;
    expect((await approvedOldTestLosses(outsideQueue)).get("tests/format.test.js")).toBeUndefined();
    const sameIteration = { project_root: dir, iteration_count: 6, iteration_started_at: T1 } as unknown as State;
    expect((await approvedOldTestLosses(sameIteration)).get("tests/format.test.js")).toEqual(["L1"]); // bugünkü gibi
  });

  it("Faz 3 etki kararı aynı kuralla okunur (prompt 178, davranış aynen)", () => {
    const r = rec({ sig: impactConsentSig("p1"), scope: "impact-analysis", testFiles: [], taskId: TASK });
    expect(impactAlreadyApproved([r], [{ sig: "p1" }], 7, TASK)).toBe(true);
    expect(impactAlreadyApproved([r], [{ sig: "p1" }], 7, OTHER)).toBe(false);
    expect(impactAlreadyApproved([r], [{ sig: "p1" }], 6, undefined)).toBe(true);
  });

  it("kablolama: onay yazanlar iş kimliğini yazar, okuyanlar aynı kuralı kullanır", () => {
    const g = oneLine(codeText(readFileSync(new URL("../src/behavior-consent-gate.ts", import.meta.url), "utf-8")));
    expect(g).toContain("if (recall && sameRequestRecord(recall, iter, requestIdentityOf(state).taskId)) return recall.decision;");
    expect(g).toContain("if (!sameRequestRecord(r, iter, taskId) || r.scope !== scope) continue;");
    expect(g).toContain('sameRequestRecord(r, iterNo, reqTaskId) && r.scope === "impact-analysis" && r.decision === "yes"');
    // Faz 3 etki kararı (prompt 178) ile eski test sorusu, kural susturma onayı ve davranış onayı kayıtları
    expect(g.split("...(taskId ? { taskId } : {})").length - 1).toBe(4);
    const ga = oneLine(codeText(readFileSync(new URL("../src/gate-autofix.ts", import.meta.url), "utf-8")));
    expect(ga).toContain("approvedLoss, ...(taskId ? { taskId } : {}), }).catch(");
  });
});

describe("Faz 8 öncesi davranış onayı: yeniden denemede önceki spec isteğin başındaki spec", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "mycl-retry-spec-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });
  const spec = (then: string): string =>
    [
      "## Acceptance Criteria",
      "- **AC1**: Withdrawal above the daily limit",
      "  - _Given:_ a wallet with 5000 TL",
      "  - _When:_ the user withdraws 2500 TL in one day",
      `  - _Then:_ ${then}`,
      "",
    ].join("\n");
  const put = async (rel: string[], md: string): Promise<string> => {
    const dir = join(root, ...rel);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "iter-spec.md"), md);
    return join(dir, "iter-spec.md");
  };
  const P = T1 - 2 * 24 * 3600 * 1000; // isteğin başındaki (biten, taşınmış) spec
  const TX = T1 + 30_000; // denemeler arasında biten başka istek

  it("ilk denemenin bitmemiş taslağı önceki spec sayılmaz; arada biten başka isteğin spec'i sayılır; damga denemeninkiyse bugünkü gibi", async () => {
    const prior = await put(["devs", "pages", "wallet", formatIterationTs(P)], spec("the withdrawal is accepted"));
    const draft = await put(["devs", "_pending", formatIterationTs(T1)], spec("the withdrawal is rejected with a limit message"));
    await put(["devs", "_pending", formatIterationTs(T2)], spec("the withdrawal is rejected with a limit message"));
    expect(await findPriorSpecPath(root, T2)).toBe(draft); // bugün: ilk denemenin taslağı
    expect(await findPriorSpecPath(root, T2, T2)).toBe(draft); // kuyruk dışı ya da ilk deneme: aynen
    expect(await findPriorSpecPath(root, T2, T1)).toBe(prior);
    const other = await put(["devs", "endpoints", "limits", formatIterationTs(TX)], spec("other request"));
    expect(await findPriorSpecPath(root, T2, T1)).toBe(other);
  });

  it("taslak aynı değişikliği taşıyınca bugün değişiklik görünmez; istek damgasıyla görünür (ilk denemenin onayı ya da reddi ona bağlanır)", async () => {
    await put(["devs", "pages", "wallet", formatIterationTs(P)], spec("the withdrawal is accepted"));
    await put(["devs", "_pending", formatIterationTs(T1)], spec("the withdrawal is rejected with a limit message"));
    const currentSpecMd = spec("the withdrawal is rejected with a limit message");
    const today = await computeBehaviorChangeSet({ projectRoot: root, iteration: 7, iterationTs: T2, currentSpecMd });
    expect(today.changes).toEqual([]);
    const after = await computeBehaviorChangeSet({ projectRoot: root, iteration: 7, iterationTs: T2, requestTs: T1, currentSpecMd });
    expect(after.changes).toHaveLength(1);
    expect(after.changes[0]?.kind).toBe("changed");
    expect(after.changes[0]?.priorStatement).toContain("the withdrawal is accepted");
  });

  it("kablolama: kapı isteğin damgasını verir", () => {
    const g = oneLine(codeText(readFileSync(new URL("../src/behavior-consent-gate.ts", import.meta.url), "utf-8")));
    expect(g).toContain(
      "iterationTs: state.iteration_started_at, requestTs: requestIdentityOf(state).ts, currentSpecMd, });",
    );
  });
});

describe("kablolama: kimlik kuyruk kaydında taşınır, deneme başında kurulur", () => {
  const idx = oneLine(codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8")));
  const fnBody = (name: string): string => {
    const at = idx.indexOf(`async function ${name}(`);
    expect(at).toBeGreaterThan(-1);
    return idx.slice(at, idx.indexOf("async function ", at + 10));
  };

  it("kuyruğa dönen iş: durum bu işin denemesine aitse isteğin damgası üç yolun üçünde de kayda yazılır", () => {
    const back = fnBody("returnTaskToPending");
    expect(back).toContain(
      "const carryFrom = runtime.state; const carried = carryFrom && carryFrom.project_root === projectRoot ? requestTsToCarry(carryFrom, taskId) : undefined; const identity = carried !== undefined ? { request_ts: carried } : {};",
    );
    expect(back.split("...identity").length - 1).toBe(3);
  });

  it("iş başlarken: iş parçası dışındaki işe kimlik verilir (yeni başlangıç ve tohumlu başlangıç); sürdürme dokunulmaz", () => {
    const start = fnBody("startNextPendingTask");
    expect(start).toContain(
      "const requestTask = next.parent_id === undefined ? { id: next.id, ...(next.request_ts !== undefined ? { requestTs: next.request_ts } : {}) } : undefined;",
    );
    expect(start).toContain("...(requestTask ? { task: requestTask } : {}),");
    expect(start).toContain("await runDevelopIteration(taskPrompt, requestTask ? { task: requestTask } : undefined);");
    expect(start).toContain("await runDevelopIteration(taskPrompt, { startPhase: start.startPhase as PhaseId, resumePaused: true, });");
  });

  it("deneme başı: ilk denemenin tabanı yalnız ref hâlâ o isteğinse benimsenir, sonra istek tabanı bugünkü gibi denetlenir", () => {
    const begin = fnBody("beginRequestIdentity");
    expect(begin).toContain("const b = await iterationBaseOfRequest(st.project_root, start.identity.ts);");
    expect(begin).toContain("...(adopted !== null ? { iteration_base_ref: adopted, iteration_base_ts: attemptTs } : {}),");
    expect(begin.indexOf("await ensureIterationBase();")).toBeGreaterThan(begin.indexOf("await saveState(runtime.state);"));
    expect(idx).toContain("await beginRequestIdentity(opts.task);");
    expect(idx).toContain("await beginRequestIdentity(opts?.task);");
  });
});
