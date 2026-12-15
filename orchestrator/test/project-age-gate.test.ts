// Prompt 152 (Ümit'in kararı: "11 ve 17 koşullu olsun. proje yaşı 6 ay olduğunda devreye girsinler."): Faz 11 (Sadeleştirme) ve
// Faz 17 (Sızma Testi) proje MyCL'deki ilk kaydından 6 takvim ayı geçince koşar. Yaş kaynağı denetim kaydının ilk olayı.
// Prompt 265: Faz 11 yaş kuralından çıktı (ilk istekten koşar); Faz 17 kuralda kalır.

import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFirstAuditTimestamp } from "../src/audit.js";
import { estimatePhaseDurations, renderEstimateMessage } from "../src/cost-forecast.js";
import {
  AGE_GATED_PHASES,
  PROJECT_AGE_SKIP_PREFIX,
  TRIAL_RUN_AGE_GATED_ENV,
  ageGateDecision,
  mechanicalSkipText,
  projectAgeDecision,
  projectAgeSkipText,
  trialAgeBypassText,
  trialRunsAgeGated,
} from "../src/mechanical-skip-signal.js";
import { decideSimplify, nextSimplifyBaseline } from "../src/simplify-rules.js";

const DAY = 86_400_000;
const first = Date.UTC(2026, 0, 15, 10, 0, 0); // 15 Ocak 2026

describe("projectAgeDecision — 6 takvim ayı sınırı", () => {
  it("prompt 265: yalnız Faz 17 yaşa bağlı; Faz 11 her projede ilk istekten koşar", () => {
    expect([...AGE_GATED_PHASES].sort((a, b) => a - b)).toEqual([17]);
    expect(AGE_GATED_PHASES.has(11)).toBe(false);
  });
  it("prompt 265: genç projede Faz 11'in ilk koşusu temel kaydeder ve düşmez; sonraki koşu yalnız belirgin büyümede düşer", () => {
    const m = (dup: number) => ({ filesScanned: 5, totalLines: 1000, duplicateLines: dup, duplicates: [], orphanCandidates: [] });
    // temel kaydı yok (genç ya da var olan proje) → ilk koşu "baseline" (düşmez)
    expect(decideSimplify(m(400), undefined).kind).toBe("baseline");
    const base = nextSimplifyBaseline(m(400), undefined);
    expect(base.duplicateLines).toBe(400);
    // küçük büyüme geçer, belirgin büyüme düşer
    expect(decideSimplify(m(405), base).kind).toBe("pass");
    expect(decideSimplify(m(1000), base).kind).toBe("fail");
  });
  it("sınırın iki yanı: 6 aydan bir an önce genç, tam 6 ayda ve sonra olgun", () => {
    const mature = Date.UTC(2026, 6, 15, 10, 0, 0); // 15 Temmuz 2026
    expect(projectAgeDecision(first, mature - 1)).toEqual({ run: false, ageDays: Math.floor((mature - 1 - first) / DAY) });
    expect(projectAgeDecision(first, mature).run).toBe(true);
    expect(projectAgeDecision(first, mature + 30 * DAY).run).toBe(true);
    expect(projectAgeDecision(first, first + 12 * DAY)).toEqual({ run: false, ageDays: 12 });
  });
  it("ay sonu sıkıştırılır: 31 Ağustos + 6 ay = 28 Şubat (Mart'a taşmaz)", () => {
    const aug31 = Date.UTC(2026, 7, 31, 9, 0, 0);
    const feb28 = Date.UTC(2027, 1, 28, 9, 0, 0);
    expect(projectAgeDecision(aug31, feb28 - 1).run).toBe(false);
    expect(projectAgeDecision(aug31, feb28).run).toBe(true);
  });
  it("kaynak yok ya da geçersiz → yaş bilinmiyor, genç sayılır (fazlar atlanır)", () => {
    for (const ts of [undefined, 0, -5, Number.NaN]) {
      expect(projectAgeDecision(ts, first)).toEqual({ run: false, ageDays: undefined });
    }
  });
  it("atlama ayrıntısı ve tek satırlık ileti; yaş bilinmiyorsa bunu söyler", () => {
    expect(projectAgeSkipText(11, 12)).toEqual({
      detail: "project_age<6mo age=12",
      message: "⏭ Faz 11 atlandı — proje 12 günlük; bu faz proje 6 aylık olunca devreye girer.",
    });
    const u = projectAgeSkipText(17, undefined);
    expect(u.detail).toBe("project_age<6mo age=unknown");
    expect(u.message).toContain("proje yaşı bilinmiyor");
    expect(u.detail.startsWith(PROJECT_AGE_SKIP_PREFIX)).toBe(true);
    // var olan koşul atlama metni aynen
    expect(mechanicalSkipText(17, "has_web_target", "web").detail).toBe("skip_unless=has_web_target");
  });
});

describe("readFirstAuditTimestamp — projenin MyCL'deki ilk kaydı", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "mycl-age-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });
  it("kayıt yoksa undefined; bozuk satır atlanır, ilk geçerli olayın zamanı döner", async () => {
    expect(await readFirstAuditTimestamp(root)).toBeUndefined();
    await mkdir(join(root, ".mycl"), { recursive: true });
    await writeFile(
      join(root, ".mycl", "audit.log"),
      `bozuk satır\n${JSON.stringify({ ts: first, phase: 1, event: "a" })}\n${JSON.stringify({ ts: first + DAY, phase: 1, event: "b" })}\n`,
    );
    expect(await readFirstAuditTimestamp(root)).toBe(first);
  });
  it("64 KB'tan uzun ilk satır yaşı \"bilinmiyor\" yapmaz (parça parça okunur)", async () => {
    await mkdir(join(root, ".mycl"), { recursive: true });
    const long = JSON.stringify({ ts: first, phase: 1, event: "a", detail: "ş".repeat(80_000) });
    await writeFile(join(root, ".mycl", "audit.log"), `${long}\n`);
    expect(await readFirstAuditTimestamp(root)).toBe(first);
  });
});

describe("akış kablolaması", () => {
  const src = readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8");
  it("genç projede iki faz bugünkü atlama yoluyla atlanır (atlama + tamamlanma olayı + ileti, döngü sürer)", () => {
    const block = src.slice(src.indexOf("const ageSkip = AGE_GATED_PHASES.has(next)"), src.indexOf("// v15.9 SCOPED MEKANİK GATE"));
    expect(block).toContain("const ok =\n        !ageSkip &&");
    expect(block).toContain("const skipText = ageSkip ?? mechanicalSkipText(next, skipUnless, state.project_type);");
    expect(block).toContain("event: skipEvent,");
    expect(block).toContain("event: `phase-${next}-complete`,");
    expect(block).toContain("cur = next;\n        continue;");
    // Faz 17 taraması bu bloğun SONRASINDA (atlanınca hiç koşmaz); akış sonu işleri döngü dışında
    expect(src.indexOf("const ageSkip = AGE_GATED_PHASES.has(next)")).toBeLessThan(src.indexOf("await runPhase17Pentest(state, cfg);"));
    const end = src.indexOf("const endVerdict = await emitPipelineEndSummary(state);");
    expect(src.lastIndexOf("await runRealAppGateFailClosed(state, { allowPhase16Return: true });", end)).toBeGreaterThan(0);
  });
  it("elle koşturma etkilenmez: kenar çubuğundan bilerek başlatılan yaşa bağlı faz bir kez, aynı yinelemede koşar", () => {
    // Prompt 256: çağrısı olmayan tek seferlik faz koşucusu (`runPhaseOnce`) silindi.
    expect(src).not.toContain("async function runPhaseOnce(");
    // akış döngüsü + süre tahmini + kenar çubuğu isteği (handleRunPhase advance)
    expect(src.match(/AGE_GATED_PHASES\.has\(/g)?.length).toBe(3);
    // Prompt 257: izinli yol ve kapının ileri isteği aynı işlevle (yeni iş açan istekte istisna o işin yinelemesine bağlanır).
    const run = src.slice(src.indexOf("async function handleRunPhase("));
    expect(run).toContain("await markUserRequestedPhase(phaseId, false);");
    const mark = src.slice(src.indexOf("async function markUserRequestedPhase("));
    expect(mark).toContain(
      "_userRequestedAgeGatedPhase = AGE_GATED_PHASES.has(phaseId)\n    ? { phase: phaseId, iterKey: opensNew ? AGE_GATE_NEXT_REQUEST : ageGateIterKey(runtime.state) }",
    );
    expect(src).toContain(
      "_userRequestedAgeGatedPhase = { phase: _userRequestedAgeGatedPhase.phase, iterKey: ageGateIterKey(runtime.state) };",
    );
    expect(src.match(/bindAgeGateToNewRequest\(\); \/\/ prompt 257/g)?.length).toBe(2); // tohumlanan ve taze Faz 1 yolu
    const loop = src.slice(src.indexOf("const userAsked ="), src.indexOf("// v15.9 SCOPED MEKANİK GATE"));
    expect(loop).toContain("_userRequestedAgeGatedPhase.iterKey === ageGateIterKey(state);");
    expect(loop).toContain("if (userAsked) _userRequestedAgeGatedPhase = null;");
    expect(loop).toContain("AGE_GATED_PHASES.has(next) && !userAsked ?");
    // eski koşu yolunun geri alma temizliği yaş atlamasında da
    expect(loop).toContain("if (ageSkip) disarmRollback();");
  });
  it("doğrulama özeti yaş atlamasını \"geçti\" ya da \"araç kurulu değil\" saymaz, ayrı satırda gösterir", () => {
    const sum = src.slice(src.indexOf("async function emitVerificationSummary("));
    const body = sum.slice(0, sum.indexOf("\nasync function ", 10));
    expect(body).toContain("} else if (skip && String(skip.detail ?? \"\").startsWith(PROJECT_AGE_SKIP_PREFIX)) {");
    expect(body).toContain("ageDeferred.push(dim);");
    expect(body).toContain("⏭ Atlandı (proje 6 aylık olunca devreye girer):");
    expect(body.indexOf("startsWith(PROJECT_AGE_SKIP_PREFIX)")).toBeLessThan(body.indexOf("} else if (skip) {"));
  });
  it("süre tahmini atlanan fazı 0 sayar ve \"Atlanacak\" satırında gösterir", () => {
    const skipFn = src.slice(src.indexOf("async function estimateSkipSet("), src.indexOf("async function refreshPhaseEstimateForScope("));
    expect(skipFn).toContain("if (AGE_GATED_PHASES.has(p) && !age.run) {");
    const items = estimatePhaseDurations({ projectCosts: [], currentIteration: 1, shared: [], stack: "node-npm", skip: new Set([11, 17]) });
    expect(items.find((e) => e.phase === 11)).toEqual({ phase: 11, ms: 0, source: "skipped" });
    expect(renderEstimateMessage(items)).toContain("• Atlanacak: Faz 11, 17");
  });
});

// Prompt 245 (Ümit, 2026-12-13: "tüm fazlar koşsun."): yalnız deneme için yaş kuralını kaldıran süreç anahtarı.
describe("deneme anahtarı MYCL_TRIAL_RUN_AGE_GATED — yaş kuralı denemede uygulanmaz", () => {
  const young = first + 1 * DAY;
  it("anahtar açık ve genç proje → koşar (görünür işaretle); anahtar kapalı ve genç proje → atlanır (bugünkü gibi)", () => {
    expect(TRIAL_RUN_AGE_GATED_ENV).toBe("MYCL_TRIAL_RUN_AGE_GATED");
    expect(ageGateDecision(first, young, { MYCL_TRIAL_RUN_AGE_GATED: "1" })).toEqual({ run: true, ageDays: 1, trialBypass: true });
    expect(ageGateDecision(first, young, {})).toEqual({ run: false, ageDays: 1, trialBypass: false });
    // yaş bilinmiyorsa da anahtar koşturur; olgun projede anahtar bir şey değiştirmez (işaret yok)
    expect(ageGateDecision(undefined, young, { MYCL_TRIAL_RUN_AGE_GATED: "1" })).toEqual({ run: true, ageDays: undefined, trialBypass: true });
    expect(ageGateDecision(first, first + 400 * DAY, { MYCL_TRIAL_RUN_AGE_GATED: "1" }).trialBypass).toBe(false);
  });
  it("yalnız tam \"1\" açar", () => {
    expect(trialRunsAgeGated({ MYCL_TRIAL_RUN_AGE_GATED: "1" })).toBe(true);
    for (const v of [undefined, "", "0", "true", "yes", " 1"]) expect(trialRunsAgeGated({ MYCL_TRIAL_RUN_AGE_GATED: v }), String(v)).toBe(false);
  });
  it("görünür satır: denetim ayrıntısı ve sohbet iletisi anahtarın adını taşır", () => {
    const t = trialAgeBypassText(17, 1);
    expect(t.detail).toBe("phase=17 age=1 trial_switch MYCL_TRIAL_RUN_AGE_GATED=1");
    expect(t.message).toContain("Deneme anahtarı: yaş kuralı uygulanmıyor (MYCL_TRIAL_RUN_AGE_GATED=1)");
    // prompt 265: anahtar yalnız Faz 17'yi anar
    expect(t.message).toContain("Faz 17 proje genç olsa da");
    expect(t.message).not.toContain("Faz 11");
  });
  it("akış: yaş kararı tek işlevden (anahtarla), anahtar kaldırınca kayıt ve bir kez ileti; süre tahmini aynı kararı okur", () => {
    const src = readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8");
    expect(src).toContain("return ageGateDecision(firstTs, Date.now(), process.env);");
    const fn = src.slice(src.indexOf("async function projectAgeSkipFor("), src.indexOf("async function estimateSkipSet("));
    expect(fn).toContain('event: "age-gate-trial-bypass",');
    expect(fn).toContain("if (!_trialAgeBypassAnnounced) {");
    expect(fn.indexOf("if (age.trialBypass) {")).toBeLessThan(fn.indexOf("return age.run ? null : projectAgeSkipText(phase, age.ageDays);"));
  });
});
