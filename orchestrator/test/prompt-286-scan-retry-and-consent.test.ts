// Prompt 286 (deneme 308): dışarıdan kesilen güvenlik taraması yeniden denenir; istekte açıkça istenen değer değişikliği için eski
// test sorusu çıkmaz; bir kez onaylanan değişiklik sonraki düzeltme turlarında da onaylıdır; aynı karar için tek soru.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codeText, oneLine } from "./helpers/source-text.js";

vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: vi.fn(),
  emitAskq: vi.fn(),
}));
vi.mock("../src/translator.js", async (orig) => ({
  ...(await orig<typeof import("../src/translator.js")>()),
  translate: vi.fn(async (_c: unknown, en: string) => ({ text: en })),
}));

import { emitAskq } from "../src/ipc.js";
import { readAuditLog } from "../src/audit.js";
import { readBehaviorConsent } from "../src/behavior-consent.js";
import { askOldTestChangesConsent, resolveConsentAnswer } from "../src/behavior-consent-gate.js";
import {
  buildNucleiArgs,
  DAST_LOW_LOAD_CONCURRENCY,
  DAST_PROFILES,
  PENTEST_RETRY_EVENT,
  runFastPentestWithRetries,
  type DastResult,
} from "../src/dast-runner.js";
import {
  approveValueChangeLosses,
  learnedValueChanges,
  lostExpectations,
  OLD_TEST_SPEC_CHANGE_APPROVED_EVENT,
  specValueChanges,
  valueChangeUnits,
} from "../src/gate-autofix.js";
import { oldTestChanges } from "../src/pipeline-end-summary.js";
import type { MyclConfig, State } from "../src/types.js";

const src = (f: string) => oneLine(codeText(readFileSync(join(__dirname, "..", "src", f), "utf-8")));

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mycl-286-"));
  vi.mocked(emitAskq).mockReset();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const KILLED: DastResult = {
  ok: false,
  error: "killed_by_signal",
  summary_tr: "⏹ kesildi",
  progress: { percent: 55, requests: 2415, total: 4364 },
};
const CLEAN: DastResult = { ok: true, findings_count: 0, summary_tr: "temiz" };

describe("dışarıdan kesilen güvenlik taraması yeniden denenir", () => {
  const events = async () => (await readAuditLog(dir)).filter((e) => e.event === PENTEST_RETRY_EVENT).map((e) => String(e.detail));
  it("ilk deneme geçerse yeniden deneme yok", async () => {
    const run = vi.fn(async () => CLEAN);
    expect(await runFastPentestWithRetries({ project_root: dir } as State, { run, sleep: async () => {} })).toBe(CLEAN);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![1]).toEqual({ profile: "fast" });
    expect(await events()).toEqual([]);
  });
  it("kesilen tarama önce aynı ayarla yeniden koşar; geçerse sonuç o", async () => {
    const run = vi.fn<typeof import("../src/dast-runner.js").runDast>().mockResolvedValueOnce(KILLED).mockResolvedValueOnce(CLEAN);
    const say = vi.fn();
    expect(await runFastPentestWithRetries({ project_root: dir } as State, { run, sleep: async () => {}, say })).toBe(CLEAN);
    expect(run.mock.calls.map((c) => c[1])).toEqual([{ profile: "fast" }, { profile: "fast" }]);
    expect(await events()).toEqual(["attempt=2/3 load=same after=scan_failed killed_by_signal 55% (2415/4364 requests)"]);
    expect(say).toHaveBeenCalledWith(expect.stringContaining("yeniden deneniyor (2/3, aynı ayarla)"));
  });
  it("üç kez kesilirse üçüncü deneme düşük yükle; sonuç geçti sayılmaz, ileti düz Türkçe", async () => {
    const run = vi.fn(async () => KILLED);
    const res = await runFastPentestWithRetries({ project_root: dir } as State, { run, sleep: async () => {} });
    expect(run.mock.calls.map((c) => (c as unknown[])[1])).toEqual([{ profile: "fast" }, { profile: "fast" }, { profile: "fast", lowLoad: true }]);
    expect(res.ok).toBe(false);
    expect(res.error).toBe("killed_by_signal");
    expect(res.summary_tr).toContain("3 kez denendi");
    expect(res.summary_tr).toContain("MyCL'in ya da projenin hatası değil");
    expect(res.summary_tr).toContain("sonuç temiz DEĞİL");
    expect(res.summary_tr).toContain("🛡️ Güvenlik Taraması");
    expect(await events()).toHaveLength(2);
    expect((await events())[1]).toMatch(/^attempt=3\/3 load=low /);
  });
  it("başlar başlamaz engellenen ve zaman aşımına uğrayan tarama yeniden denenmez (başka sınıflar)", async () => {
    for (const error of ["killed_at_start", "timeout", "tool_error"]) {
      const r: DastResult = { ok: false, error, summary_tr: error };
      const run = vi.fn(async () => r);
      expect(await runFastPentestWithRetries({ project_root: dir } as State, { run, sleep: async () => {} })).toBe(r);
      expect(run).toHaveBeenCalledTimes(1);
    }
  });
  it("düşük yük yalnız nuclei eşzamanlılığını düşürür; hızlı profilin öteki ayarları aynı", () => {
    const fast = DAST_PROFILES.fast;
    expect(buildNucleiArgs({ kind: "url", url: "http://localhost:1" }, fast)).not.toContain("-c");
    const low = { ...fast, nuclei: { ...fast.nuclei, concurrency: DAST_LOW_LOAD_CONCURRENCY } };
    const args = buildNucleiArgs({ kind: "url", url: "http://localhost:1" }, low);
    expect(args.join(" ")).toContain(`-c ${DAST_LOW_LOAD_CONCURRENCY} -bs ${DAST_LOW_LOAD_CONCURRENCY}`);
    expect(args.join(" ")).toContain("-exclude-tags intrusive,dos,fuzz");
    expect(src("dast-runner.ts")).toContain(
      "const profile = opts?.lowLoad ? { ...picked, nuclei: { ...picked.nuclei, concurrency: DAST_LOW_LOAD_CONCURRENCY } } : picked;",
    );
  });
  it("Faz 17 yeniden deneyen yolu kullanır", () => {
    expect(src("index.ts")).toContain('res = await runFastPentestWithRetries(state, { say: (t) => emitChatMessage("system", t) });');
  });
});

const SPEC = [
  "# Ödünç iade süresini 14 günden 21 güne çıkarma",
  "Bu iterasyon ödünç verme akışındaki iade süresini 14 günden 21 güne çıkarır.",
  "- **AC1**: Oluşan kaydın dueDate değeri, loanDate değerinin tam 21 takvim günü sonrasıdır (14 değil).",
].join("\n");

describe("şartnamenin açık değer değişikliği", () => {
  it("Türkçe ve İngilizce kalıplar; değişiklik yoksa boş", () => {
    expect([...specValueChanges(SPEC)]).toEqual([["14", "21"]]);
    expect([...specValueChanges("iade tarihi 14 gün yerine 21 gün sonra olsun")]).toEqual([["14", "21"]]);
    expect([...specValueChanges("süre 14'ten 21'e çıksın")]).toEqual([["14", "21"]]);
    expect([...specValueChanges("raise the period from 14 days to 21 days")]).toEqual([["14", "21"]]);
    expect([...specValueChanges("due in 21 days instead of 14")]).toEqual([["14", "21"]]);
    expect([...specValueChanges("limit 3 → 5")]).toEqual([["3", "5"]]);
    expect([...specValueChanges("Telefon alanı zorunlu olsun; tarih 2027-01-08 biçiminde")]).toEqual([]);
    expect([...specValueChanges("14 TL'den 21 TL'ye çıksın")]).toEqual([["14", "21"]]);
    expect([...specValueChanges("10 kişiden 5 kişiye indirildi")]).toEqual([["10", "5"]]);
  });
  it("aralık ve sayım değişiklik sayılmaz; aynı eski değerin iki yeni değeri belirsizdir", () => {
    for (const t of [
      "Puan 1'den 5'e kadar",
      "Rating from 1 to 5 stars",
      "Kullanıcılar 18 yaşından 65 yaşına kadar",
      "10 üründen 5 tanesi indirimli",
      "2024'ten 3 ürün",
      "sayfa 1-> 2 arası",
      "yaş 18'den 65'e arasında",
    ])
      expect([...specValueChanges(t)]).toEqual([]);
    expect([...specValueChanges("14 günden 21 güne; ayrıca 14 gün yerine 28 gün")]).toEqual([]);
    // Türkçe kalıpta iki yanın birimi aynı olmalı; İngilizcede değişiklik fiili gerekir.
    for (const t of ["10 elmadan 3 tane alındı", "50 öğrenciden 30 kişiye burs", "Users can set a rating from 1 to 5", "Settings: page sizes from 10 to 50"])
      expect([...specValueChanges(t)]).toEqual([]);
  });
  it("cümle sonu ve virgülden sonra da okunur", () => {
    expect([...specValueChanges("Süre 14 günden 21 güne.")]).toEqual([["14", "21"]]);
    expect([...specValueChanges("limit 5'ten 10'a, ayrıca")]).toEqual([["5", "10"]]);
    expect([...specValueChanges("Change the period from 14 to 21.")]).toEqual([["14", "21"]]);
    expect([...specValueChanges("Due in 21 days instead of 14.")]).toEqual([["14", "21"]]);
    expect([...specValueChanges("30 dakikadan 45 dakikaya")]).toEqual([["30", "45"]]);
    expect([...specValueChanges("İADE 14 GÜNDEN 21 GÜNE")]).toEqual([["14", "21"]]);
  });
});

const REL = "tests/e2e/loan.spec.ts";
const BASE = [
  "import { test, expect } from '@playwright/test';",
  'test("AC4 ödünç verildiğinde iade tarihi otomatik 14 gün sonrası olur", async ({ page }) => {',
  "  const due = new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate() + 14));",
  '  expect(loan.dueDate).toBe("2027-01-08");',
  "  expect(count).toBe(3);",
  "});",
].join("\n");
const AFTER = BASE.replace("14 gün", "21 gün").replace("+ 14", "+ 21").replace("2027-01-08", "2027-01-15").replace("toBe(3)", "toBe(4)");

describe("eski test kaybından değer değişikliğiyle birebir dönüşen satırlar", () => {
  it("şartnamenin değeriyle: başlık ve hesap satırı onaylı; hesaplanmış tarih ve başka değer kalır", () => {
    const lost = lostExpectations(BASE, AFTER, REL);
    expect(lost).toHaveLength(4);
    const units = valueChangeUnits(BASE, AFTER, REL, lost, specValueChanges(SPEC));
    expect(units).toHaveLength(2);
    expect(units.some((u) => u.includes("14 gün sonrası olur"))).toBe(true);
    expect(units.some((u) => u.includes("getDate ( ) + 14"))).toBe(true);
    expect(lost.filter((u) => !units.includes(u)).join("\n")).toMatch(/2027-01-08[\s\S]*toBe \( 3 \)/);
  });
  it("satırda başka bir şey de değiştiyse onaylı değil", () => {
    const after = AFTER.replace("n.getDate() + 21", "n.getDay() + 21");
    const units = valueChangeUnits(BASE, after, REL, lostExpectations(BASE, after, REL), specValueChanges(SPEC));
    expect(units.some((u) => u.includes("getDate ( ) + 14"))).toBe(false);
  });
  it("yalnız eklenen satırla ve bir kez eşleşir; tam satır karşılaştırılır; ondalık ve dize içi sayı parçası değişmez", () => {
    const m = new Map([["14", "21"]]);
    const u = (b: string, a: string) => valueChangeUnits(b, a, REL, lostExpectations(b, a, REL), m);
    // İki kopyadan biri değişti, öteki silindi → yalnız biri onaylı.
    expect(u("expect(f()).toBe(14);\nexpect(f()).toBe(14);", "expect(f()).toBe(21);")).toHaveLength(1);
    // Silinen satırın değiştirilmiş hâli tabanda zaten var → onaylı değil.
    expect(u("expect(isValid(14)).toBe(true);\nexpect(isValid(21)).toBe(true);", "expect(isValid(21)).toBe(true);")).toEqual([]);
    // 200 karakterden sonra değişen kuyruk onaylanmaz.
    const pad = "x".repeat(190);
    expect(u(`expect(f(14, "${pad}")).toBe(1);`, `expect(f(21, "${pad}")).toBe(999);`)).toEqual([]);
    expect(u("expect(v).toBe(14.5);", "expect(v).toBe(21.5);")).toEqual([]);
    expect(u('expect(name).toBe("user14");', 'expect(name).toBe("user21");')).toEqual([]);
    expect(u('expect(p).toBe("3,14");', 'expect(p).toBe("3,21");')).toEqual([]);
    // Aynı 200 karakterlik kimliği taşıyan iki farklı taban satırı: hangisinin kaybolduğu bilinmez, onay yok.
    const A = `expect(f(14, "${"x".repeat(200)}")).toBe(1);`;
    const B = A.replace("toBe(1)", "toBe(2)");
    expect(u(`${A}\n${B}`, `${A}\n${A.replace("14", "21")}`)).toEqual([]);
  });
  it("tabanda zaten olan ilgisiz satırdan öğrenilmez", () => {
    const b = "expect(calc(14)).toBe(28);\nexpect(calc(5)).toBe(10);\nexpect(limit()).toBe(14);";
    const a = "expect(calc(5)).toBe(10);\nexpect(limit()).toBe(5);";
    const approved = lostExpectations(b, a, REL).filter((x) => x.includes("calc ( 14 )"));
    expect(learnedValueChanges(b, a, REL, approved).size).toBe(0);
  });
  it("aynı dosyada onaylanmış satırdan öğrenilen değişiklik sonraki turda yeni satırı da kapsar (deneme 308 C)", () => {
    const lost = lostExpectations(BASE, AFTER, REL);
    const approvedLine = lost.find((u) => u.includes("getDate ( ) + 14"))!;
    const learned = learnedValueChanges(BASE, AFTER, REL, [approvedLine]);
    expect([...learned]).toEqual([["14", "21"]]);
    const units = valueChangeUnits(BASE, AFTER, REL, lost.filter((u) => u !== approvedLine), learned);
    expect(units).toHaveLength(1);
    expect(units[0]).toContain("14 gün sonrası olur");
  });
  it("öğrenme belirsizse (aynı biçimli iki farklı satır) eşleme alınmaz", () => {
    const after = AFTER + "\n" + "  const due = new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate() + 28));";
    const approvedLine = lostExpectations(BASE, AFTER, REL).find((u) => u.includes("getDate ( ) + 14"))!;
    expect(learnedValueChanges(BASE, after, REL, [approvedLine]).size).toBe(0);
  });
  it("ölçüde: onaylı satırlar ihlalden düşer, kalan için ihlal kalır; olay içerik başına bir kez", async () => {
    mkdirSync(join(dir, ".mycl"), { recursive: true });
    writeFileSync(join(dir, ".mycl", "approved-spec.md"), SPEC);
    const state = { project_root: dir, current_phase: 8, spec_hash: createHash("sha256").update(SPEC).digest("hex") } as unknown as State;
    const lost = lostExpectations(BASE, AFTER, REL);
    const v = { kind: "old-test-expectation" as const, file: REL, reason: "r", lost };
    const changes = [{ rel: REL, before: BASE, after: AFTER }];
    const out = await approveValueChangeLosses(state, [v], changes, new Map());
    expect(out).toHaveLength(1);
    expect(out[0]!.lost).toHaveLength(2);
    expect(out[0]!.reason).toContain("2 yeri değişti");
    await approveValueChangeLosses(state, [v], changes, new Map());
    const ev = (await readAuditLog(dir)).filter((e) => e.event === OLD_TEST_SPEC_CHANGE_APPROVED_EVENT).map((e) => String(e.detail));
    expect(ev).toEqual([`${REL} units=2 şartname=2 onay=0`]);
    // Şartname okunamazsa (özet uyuşmuyor) ve onay yoksa ihlal aynen kalır.
    expect(await approveValueChangeLosses({ ...state, spec_hash: "x" } as State, [v], changes, new Map())).toEqual([v]);
    // Silinen test aday değil.
    const del = { ...v, lost: [...lost, "<deleted>"] };
    expect(await approveValueChangeLosses(state, [del], [{ rel: REL, before: BASE, after: null }], new Map())).toEqual([del]);
  });
  it("akış özeti yeni onayı gösterir", () => {
    expect(oldTestChanges([{ event: OLD_TEST_SPEC_CHANGE_APPROVED_EVENT, detail: `${REL} units=2 şartname=2 onay=0` }])).toEqual([
      { file: REL, by: "şartname onayıyla" },
    ]);
    expect(oldTestChanges([{ event: OLD_TEST_SPEC_CHANGE_APPROVED_EVENT, detail: `${REL} units=1 şartname=0 onay=1` }])).toEqual([
      { file: REL, by: "bu işteki onayla" },
    ]);
  });
  it("kablolama: Faz 8 ve kapı düzeltmesinin ölçüsü ile dilim ve akış sonu ölçüsü aynı onaydan geçer", () => {
    const ga = src("gate-autofix.ts");
    expect(ga).toContain("...(await approveSpecRemovalLosses( state, await approveValueChangeLosses(state, await approveSecurityFixLosses(state, detectIntegrityViolations(withBase, oldTests, approved), withBase), withBase, approved), withBase, )),"); // prompt 287: şartname kaldırma onayı en dışta
    expect(ga).toContain("const kept = await approveSpecRemovalLosses( state, await approveValueChangeLosses(state, await approveSecurityFixLosses(state, violations, changes), changes, ctx.approved), changes, );");
  });
});

describe("aynı karar için tek soru", () => {
  it("iki dosya tek soruda; karar dosya başına kayda yazılır", async () => {
    const state = { project_root: dir, iteration_count: 1 } as unknown as State;
    const p = askOldTestChangesConsent(state, {} as MyclConfig, [
      { file: "tests/a.test.js", oldExpectation: "due is today+14", newBehavior: "due is today+21", approvedLoss: ["a"] },
      { file: "tests/b.test.js", oldExpectation: "14 days", newBehavior: "21 days", approvedLoss: ["b"] },
    ]);
    await vi.waitFor(() => expect(vi.mocked(emitAskq)).toHaveBeenCalledTimes(1));
    const q = vi.mocked(emitAskq).mock.calls[0]![0] as { id: string; question: string };
    expect(q.question).toContain("2 testin beklentisi");
    expect(q.question).toContain("`tests/a.test.js`");
    expect(q.question).toContain("`tests/b.test.js`");
    expect(q.question).toContain("bu testlerin hepsinde");
    expect(resolveConsentAnswer(q.id, "Evet, davranış değişsin")).toBe(true);
    const d = await p;
    expect([...d]).toEqual([
      ["tests/a.test.js", "yes"],
      ["tests/b.test.js", "yes"],
    ]);
    const recs = await readBehaviorConsent(dir);
    expect(recs.map((r) => [r.sig, r.decision, r.approvedLoss])).toEqual([
      ["old-test:tests/a.test.js", "yes", ["a"]],
      ["old-test:tests/b.test.js", "yes", ["b"]],
    ]);
  });
  it("tek dosyada soru metni eskisiyle aynı", async () => {
    const state = { project_root: dir, iteration_count: 1 } as unknown as State;
    const p = askOldTestChangesConsent(state, {} as MyclConfig, [{ file: "tests/a.test.js", oldExpectation: "x", newBehavior: "y", approvedLoss: [] }]);
    await vi.waitFor(() => expect(vi.mocked(emitAskq)).toHaveBeenCalledTimes(1));
    const q = vi.mocked(emitAskq).mock.calls[0]![0] as { id: string; question: string };
    expect(q.question).toBe("Bu istekten önce var olan bir testin beklentisi değişmek üzere (`tests/a.test.js`):\n\n• Eski beklenti: x\n• Yeni davranış: y\n\nVar olan davranış değişsin mi?");
    resolveConsentAnswer(q.id, "Hayır, eski davranış kalsın");
    expect([...(await p)]).toEqual([["tests/a.test.js", "no"]]);
  });
  it("üç çağıran toplu biçimi kullanır", () => {
    const p8 = src("phase-8.ts");
    expect(p8).toContain("const decisions = await askOldTestChangesConsent( this.state, this.config, files.map((f) => {");
    expect(p8).toContain('const allYes = files.every((f) => ds.get(f) === "yes");');
    expect(src("gate-autofix.ts")).toContain('const decisions = oldFiles.length === 0 ? new Map<string, "yes" | "no">() : await askOldTestChangesConsent(state, config, oldFiles.map(');
  });
});
