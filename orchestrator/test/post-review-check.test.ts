// Prompt 200: Faz 9'dan sonra yapılan düzeltmelerin farkı akış sonunda, hükümden önce odaklı risk incelemesinden geçer.
// Kanıt: Faz 0 / Faz 8 düzeltme kipi / Faz 16'nın yerinde düzeltmesinden sonra Faz 9 aynı saniyede atlanıyordu (deneme 176, 183).

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, mkdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { changedSinceIterationBase, recordRiskReviewBase, RISK_REVIEW_BASE_REF, snapshotWorkTree } from "../src/git.js";
import { computeVerdict, POST_REVIEW_CHECK_EVENT, postReviewStatus, RISK_REVIEW_BASE_EVENT } from "../src/harness-verdict.js";
import { buildPipelineEndLines } from "../src/pipeline-end-summary.js";
import {
  collectIterationTechDebt,
  collectRegressionInputs,
  compactPostReviewDiff,
  lineRanges,
  POST_REVIEW_FOCUS_HEADING,
  postReviewFiles,
  renderPostReviewFocus,
} from "../src/phase-9-tech-debt.js";
import type { AuditEvent, State } from "../src/types.js";
import { codeText } from "./helpers/source-text.js";

const ev = (phase: number, event: string, detail?: string): AuditEvent =>
  ({ ts: 1, phase, event, caller: "mycl-orchestrator", ...(detail !== undefined ? { detail } : {}) }) as AuditEvent;
const base = (): AuditEvent => ev(9, RISK_REVIEW_BASE_EVENT, "ref=abcdef012345 files=3 rounds=0");
const check = (detail: string): AuditEvent => ev(9, POST_REVIEW_CHECK_EVENT, detail);
const done = ev(17, "phase-17-complete");

describe("postReviewStatus — Faz 9'dan sonraki düzeltmelerin odaklı incelemesi", () => {
  it("risk incelemesinin ağacı kaydedilmediyse uygulanmaz (Faz 9 koşmadı ya da bu özellikten önceki kayıt)", () => {
    expect(postReviewStatus([done])).toEqual({ kind: "not-applicable" });
    expect(postReviewStatus([check("unreviewed reason=x"), done])).toEqual({ kind: "not-applicable" });
  });
  it("fark boş ya da incelendi → temiz; düzeltmeye dönen tur kapılardan sonra yeniden ölçülünce temiz", () => {
    expect(postReviewStatus([base(), check("none")]).kind).toBe("clean");
    expect(postReviewStatus([base(), check("reviewed round=1 fixes=0 | diff=src/a.ts:3-4")]).kind).toBe("clean");
    expect(postReviewStatus([base(), check("fixing round=1 fixes=2 | diff=src/a.ts:3"), check("none")]).kind).toBe("clean");
  });
  it("kontrol yok, son kontrol düzeltmeye döndü ya da kontrol yeni ağaç kaydından önce → bekliyor", () => {
    expect(postReviewStatus([base()])).toEqual({ kind: "pending", reason: "akış sonu kontrolü koşmadı" });
    expect(postReviewStatus([base(), check("fixing round=1 fixes=1 | diff=src/a.ts:3")]).kind).toBe("pending");
    expect(postReviewStatus([base(), check("none"), base()]).kind).toBe("pending");
  });
  it("koşamayan inceleme → nedeniyle; fark kısmı nedene girmez", () => {
    expect(postReviewStatus([base(), check("unreviewed reason=2 odaklı inceleme turu doldu | diff=src/a.ts:1-9")])).toEqual({
      kind: "unreviewed",
      reason: "2 odaklı inceleme turu doldu",
    });
    expect(postReviewStatus([base(), check("unreviewed")])).toEqual({ kind: "unreviewed", reason: "inceleme koşamadı" });
  });
});

describe("computeVerdict — odaklı inceleme koşmadan Tamamlandı yok", () => {
  it("ağaç kaydı yoksa hüküm bugünkü gibi", () => {
    const v = computeVerdict([done]);
    expect(v.verdict).toBe("PASS");
    expect(v.postReviewGap).toBeUndefined();
  });
  it("fark boş ya da incelendi → PASS", () => {
    expect(computeVerdict([base(), done, check("none")]).verdict).toBe("PASS");
    expect(computeVerdict([base(), done, base(), check("reviewed round=1 fixes=0 | diff=src/a.ts:2")]).verdict).toBe("PASS");
  });
  it("inceleme koşamadı ya da sonuçlanmadı → PARTIAL, neden özette", () => {
    const v = computeVerdict([base(), done, check("unreviewed reason=fark ölçülemedi: git diff exit 128")]);
    expect(v.verdict).toBe("PARTIAL");
    expect(v.exitCode).toBe(2);
    expect(v.postReviewGap).toBe("fark ölçülemedi: git diff exit 128");
    expect(v.summary).toContain("Faz 9'dan sonra yapılan düzeltmeler risk incelemesinden geçmedi (fark ölçülemedi: git diff exit 128)");
    const p = computeVerdict([base(), done]);
    expect(p.verdict).toBe("PARTIAL");
    expect(p.postReviewGap).toBe("akış sonu kontrolü koşmadı");
  });
  it("akış özeti nedeni ayrı bir uyarı satırında yazar (başka bir uyarı varken de)", () => {
    const events = [base(), ev(10, "lint-fail"), done, check("unreviewed reason=odaklı inceleme koşamadı: zaman aşımı")];
    const text = buildPipelineEndLines({
      intent: "x",
      v16: { smokeKind: "real", authStatus: "configured" },
      verdict: computeVerdict(events),
      costs: [],
    }).join("\n");
    expect(text).toContain("Faz 9'dan sonra yapılan düzeltmeler risk incelemesinden geçmedi (odaklı inceleme koşamadı: zaman aşımı).");
  });
});

describe("odaklı incelemenin girdisi (saf)", () => {
  it("lineRanges ardışık satırları aralığa sıkıştırır; tekrar ve geçersiz numara atılır", () => {
    expect(lineRanges([31, 10, 11, 12, 12, 0, 20])).toEqual([
      [10, 12],
      [20, 20],
      [31, 31],
    ]);
    expect(lineRanges([])).toEqual([]);
  });
  it("postReviewFiles yalnız Faz 9'un taradığı ürün dosyalarını alır; yalnız satır silinen dosya boş aralıkla", () => {
    const lines = new Map<string, Set<number>>([
      ["src/b.ts", new Set([5, 6, 9])],
      ["src/a.test.ts", new Set([1])],
      ["README.md", new Set([1])],
    ]);
    expect(postReviewFiles(["src/b.ts", "src/a.test.ts", "README.md", "src/c.py", "src/b.ts"], lines)).toEqual([
      { path: "src/b.ts", ranges: [[5, 6], [9, 9]] },
      { path: "src/c.py", ranges: [] },
    ]);
  });
  it("bulucuların dosya listesi aralıklarla ve kapsam kuralıyla; denetim kaydı için kısa fark", () => {
    const ref = "f".repeat(40);
    const files = [
      { path: "src/b.ts", ranges: [[5, 6], [9, 9]] as Array<[number, number]> },
      { path: "src/c.py", ranges: [] as Array<[number, number]> },
    ];
    const text = renderPostReviewFocus({ baseRef: ref, sinceTs: 5, files });
    expect(text.startsWith(POST_REVIEW_FOCUS_HEADING)).toBe(true);
    expect(text).toContain("Review ONLY these changed line ranges");
    expect(text).toContain("- src/b.ts — changed lines 5-6, 9");
    expect(text).toContain("- src/c.py — only removed lines");
    expect(text).toContain(`git show ${ref}:./<path>`);
    expect(compactPostReviewDiff(files)).toBe("src/b.ts:5-6,9; src/c.py:-");
    expect(compactPostReviewDiff(files, 10)).toHaveLength(10);
  });
});

describe("geçici git deposu: risk incelemesinin ağacından sonraki fark", () => {
  let dir: string;
  const git = (...a: string[]) =>
    spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { cwd: dir });
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-post-review-"));
    git("init", "-q");
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "src", "a.ts"), "export const a = 1;\nexport const b = 2;\nexport const c = 3;\n");
    git("add", "-A");
    git("commit", "-q", "-m", "base");
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  it("yalnız ağaç kaydından sonra değişen ürün satırları; incelemenin gördüğü değişiklik ve test dosyası girmez", async () => {
    await writeFile(join(dir, "src", "old.ts"), "export const old = 1;\n"); // Faz 9'un gördüğü (kayıttan önce)
    const r = await recordRiskReviewBase(dir, 7);
    if (!r.ok) throw new Error(r.reason);
    expect(spawnSync("git", ["rev-parse", RISK_REVIEW_BASE_REF], { cwd: dir }).stdout.toString().trim()).toBe(r.ref);
    await writeFile(join(dir, "src", "a.ts"), "export const a = 1;\nexport const b = 20;\nexport const c = 3;\n");
    await writeFile(join(dir, "src", "a.test.ts"), "it('x', () => {});\n");
    const d = await changedSinceIterationBase(dir, r.ref);
    if (!d.ok) throw new Error(d.reason);
    expect(postReviewFiles(d.files, d.lines)).toEqual([{ path: "src/a.ts", ranges: [[2, 2]] }]);
  });
  it("kayıttan sonra değişiklik yoksa fark boş (inceleme koşmaz)", async () => {
    const r = await recordRiskReviewBase(dir, 7);
    if (!r.ok) throw new Error(r.reason);
    const d = await changedSinceIterationBase(dir, r.ref);
    if (!d.ok) throw new Error(d.reason);
    expect(postReviewFiles(d.files, d.lines)).toEqual([]);
  });
  it("odaklı kipte teknik borç taraması yalnız farkın dosyalarında; eski davranış girdisinde eski test ve silinen dosya yok", async () => {
    await writeFile(join(dir, "src", "z.ts"), "export const z = 1;\n");
    const state = { project_root: dir } as State;
    const td = await collectIterationTechDebt(state, ["src/a.ts"]);
    expect(td.scannedFiles).toEqual(["src/a.ts"]);
    expect(td.base).toBe("post-review");
    const focused = await collectRegressionInputs(state, ["src/a.ts"]);
    expect(focused.oldTests).toEqual([]);
    expect(focused.deletedProd).toEqual([]);
    // odaksız çağrı bugünkü gibi: istek tabanı yokken eski test girdisi hesaplanamadı
    const full = await collectRegressionInputs(state);
    expect(full.oldTests).toBeNull();
  });
  it("anlık görüntü, indeksin yazıldığı saniyede aynı boyutta değişen dosyayı kaçırmaz (kopyanın zamanı korunur)", async () => {
    // Aynı saniye elle kurulur: dosyanın ve gerçek indeksin zamanı aynı ana çekilir, ctime karşılaştırması kapatılır (yazma
    // ctime'ı değiştirir). Geçici indeksin zamanı tazelenseydi git dosyayı değişmemiş sayar, ağaca eski hâl girerdi.
    git("config", "core.trustctime", "false");
    const t = new Date(1_700_000_000_000);
    const file = join(dir, "src", "a.ts");
    await utimes(file, t, t);
    expect(git("update-index", "--refresh").status).toBe(0); // indeks girdisinin zamanı t (içerik aynı)
    await writeFile(file, "export const a = 9;\nexport const b = 2;\nexport const c = 3;\n"); // aynı boyut
    await utimes(file, t, t);
    await utimes(join(dir, ".git", "index"), t, t);
    const snap = await snapshotWorkTree(dir);
    if ("error" in snap) throw new Error(snap.error);
    const shown = spawnSync("git", ["show", `${snap.tree}:src/a.ts`], { cwd: dir }).stdout.toString();
    expect(shown).toContain("export const a = 9;");
  });
});

describe("bağlantılar", () => {
  const index = codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8"));
  const phase9 = codeText(readFileSync(new URL("../src/phase-9.ts", import.meta.url), "utf-8"));

  it("Faz 9 incelemesi ve dağıtımı bitince ağaç kaydedilir, sonra faz tamamlanır", () => {
    const p9 = index.indexOf("const p9 = new Phase9Controller({ state, config: cfg, spec });");
    const dispatch = index.indexOf("const dispatched = await dispatchRiskFixes(state, cfg, p9.riskDecisions);", p9);
    const rec = index.indexOf("state = await recordRiskReviewBaseFor(state);", p9);
    const complete = index.indexOf("await recordPhaseComplete(9);", p9);
    expect(p9).toBeGreaterThan(0);
    expect(rec).toBeGreaterThan(dispatch);
    expect(complete).toBeGreaterThan(rec);
  });

  it("akış sonunda kontrol hükümden ve gerçek uygulama kapısından önce; düzeltme çıkarsa kapılar Faz 10'dan", () => {
    const end = index.indexOf("if (next === null || next === undefined) {");
    const chk = index.indexOf("const postReview = await runPostReviewCheck(state, cfg);", end);
    const gate = index.indexOf("await runRealAppGateFailClosed(state, { allowPhase16Return: true });", end);
    const summary = index.indexOf("const endVerdict = await emitPipelineEndSummary(state);", end);
    expect(chk).toBeGreaterThan(end);
    expect(gate).toBeGreaterThan(chk);
    expect(summary).toBeGreaterThan(gate);
    const between = index.slice(chk, gate);
    expect(between).toContain('if (postReview === "stopped") return;');
    expect(between).toContain('if (postReview === "fixed") { cur = 9 as PhaseId; continue; }');
  });

  it("odaklı inceleme var olan Faz 9 denetleyicisiyle; tur sınırı, dağıtım ve kayıt sırası", () => {
    const fn = index.slice(index.indexOf("async function runPostReviewCheck("), index.indexOf("function droppedIterationReset("));
    expect(index).toContain("const POST_REVIEW_MAX_ROUNDS = 2;");
    expect(fn).toContain("const p9 = new Phase9Controller({ state, config: cfg, spec: spec9 });");
    expect(fn).toContain("p9.setPostReviewFocus({ baseRef: base.ref, sinceTs: base.at, files });");
    expect(fn).toContain("if (base.rounds >= POST_REVIEW_MAX_ROUNDS) {");
    expect(fn).toContain('await note("none");');
    expect(fn).toContain('if (isUserInitiatedAbort()) { await failPhase(9, p9); return "stopped"; }');
    const dispatch = fn.indexOf("const dispatched = await dispatchRiskFixes(state, cfg, p9.riskDecisions);");
    const rebase = fn.indexOf("state = await recordRiskReviewBaseFor(state, round);", dispatch);
    const fixing = fn.indexOf("await note(`fixing round=${round} fixes=${fixes.length} | diff=${diff}`);", rebase);
    expect(dispatch).toBeGreaterThan(0);
    expect(rebase).toBeGreaterThan(dispatch);
    expect(fixing).toBeGreaterThan(rebase);
    expect(fn.indexOf('return "fixed";')).toBeGreaterThan(fixing);
    expect(fn).toContain("await note(`reviewed round=${round} fixes=0 | diff=${diff}`);");
  });

  it("açılışta odaklı inceleme sonuçlanmamışsa iş sessizce bitirilmez (kilitten önce, bugünkü drain)", () => {
    const fn = index.slice(index.indexOf("async function finishCompletedTaskAtBoot("), index.indexOf("async function emitInitialTaskQueue("));
    expect(fn).toContain('postReviewPending = postReviewStatus(iterEvents).kind === "pending";');
    const guard = fn.indexOf("if (postReviewPending) {");
    expect(guard).toBeGreaterThan(fn.indexOf('if (gateStep === "rerun-task") {'));
    expect(fn.indexOf("_handlingUserMessage = true;")).toBeGreaterThan(guard);
  });

  it("Faz 9 odaklı kipte kapsamı farkla daraltır (ikinci inceleme uygulaması yok)", () => {
    expect(phase9).toContain("collectIterationTechDebt(this.state, focusFiles)");
    expect(phase9).toContain("collectRegressionInputs(this.state, focusFiles)");
    expect(phase9).toContain(
      "const changedFilesText = this.focus ? renderPostReviewFocus(this.focus) : renderChangedFilesList(techDebt);",
    );
    expect(phase9).toContain("changedFiles: changedFilesText,");
    expect(phase9).toContain("TECH_DEBT_FILES: changedFilesText,");
    expect(phase9).toContain("const iterSince = this.focus?.sinceTs ?? this.state.iteration_started_at ?? 0;");
  });
});
