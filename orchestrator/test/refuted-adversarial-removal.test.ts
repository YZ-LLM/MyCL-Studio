// Prompt 252 (deneme 273): Faz 9 çürütücüsü düşman testi bulgusunu yanlış alarm saydı, bulgu düştü ama kırmızı test diskte kalıp
// takımı Faz 14'e kadar kırmızı taşıdı. Artık MyCL o testi prompt 218 C'nin geçersiz test deseniyle kaldırır; yalnız düşman testi
// ajanının bu istekte yarattığı dosyalar. Geçici klasör ve sahte test komutu; gerçek model yok.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ chat: [] as string[], cmd: null as string | null }));
vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: vi.fn((_r: string, t: string) => void h.chat.push(t)),
}));
vi.mock("../src/base/mechanical-runner.js", async (orig) => ({
  ...(await orig<typeof import("../src/base/mechanical-runner.js")>()),
  resolveMechanicalCmd: vi.fn(async () => h.cmd),
}));

import {
  adversarialRedTestsDetail,
  adversarialRedTestsSince,
  parseAdversarialRedTests,
  refutedAdversarialPlan,
  type AdversarialRedTests,
} from "../src/phase-8.js";
import {
  ADVERSARIAL_REFUTED_KEPT_EVENT,
  ADVERSARIAL_REFUTED_REMOVED_EVENT,
  FIX_SUITE_EVENT,
  removeRefutedAdversarialTests,
} from "../src/regression-guard.js";
import { codeText } from "./helpers/source-text.js";

const ADV = "tests/integration/note-update-adversarial.test.js";
const OLD = "tests/integration/notes.test.js";
const T_ADV = `${ADV} > AC4 byte-for-byte unchanged`;
const T_OLD = `${OLD} > list notes`;
const REASON = "TEST2 fails only because the test itself is wrong. The store is fine.";

beforeEach(() => {
  h.chat = [];
  h.cmd = null;
});

const rec = (over: Partial<AdversarialRedTests> = {}): AdversarialRedTests => ({
  cmd: "npm test",
  failures: [T_ADV],
  files: [ADV],
  created: [ADV],
  ...over,
});

describe("kaldırma kararı (saf)", () => {
  it("çürütülen düşman testi bulgusu yoksa hiçbir şey; doğrulanan ya da okunamayan bulgu varsa kaldırılmaz", () => {
    expect(refutedAdversarialPlan(rec(), { refuted: 0, other: 1 })).toEqual({ kind: "none" });
    expect(refutedAdversarialPlan(rec(), { refuted: 1, other: 1 }).kind).toBe("keep");
  });
  it("yalnız ajanın yarattığı dosyadaki kırık test; bu istekten önce var olan dosyadaki test bu yolla kalkamaz", () => {
    expect(refutedAdversarialPlan(rec({ failures: [T_ADV, T_OLD], files: [ADV, OLD] }), { refuted: 1, other: 0 })).toEqual({
      kind: "remove",
      files: [{ file: ADV, tests: [T_ADV] }],
      unmatched: 1,
    });
    const onlyOld = refutedAdversarialPlan(rec({ failures: [T_OLD], files: [OLD], created: [] }), { refuted: 1, other: 0 });
    expect(onlyOld.kind).toBe("keep");
    expect(refutedAdversarialPlan(rec({ created: undefined }), { refuted: 1, other: 0 })).toEqual({
      kind: "keep",
      reason: "düşman testi ajanının yarattığı dosyalar bilinmiyor",
    });
    expect(refutedAdversarialPlan(rec({ failures: null }), { refuted: 1, other: 0 }).kind).toBe("keep");
    expect(refutedAdversarialPlan(null, { refuted: 1, other: 0 }).kind).toBe("keep");
    expect(refutedAdversarialPlan(rec({ failures: [] }), { refuted: 1, other: 0 })).toEqual({ kind: "none" });
  });
  it("Faz 8 kaydı yaratılan dosyaları taşır; eski kayıtta alan yoksa bilinmiyor", () => {
    expect(parseAdversarialRedTests(adversarialRedTestsDetail(rec()))).toEqual(rec());
    expect(parseAdversarialRedTests(JSON.stringify({ cmd: "c", failures: [], files: [] }))).toEqual({ cmd: "c", failures: [], files: [] });
    const ev = (r: AdversarialRedTests, ts: number) => ({ phase: 8, event: "adversarial-red-tests", ts, detail: adversarialRedTestsDetail(r) });
    expect(adversarialRedTestsSince([ev(rec(), 1), ev(rec({ created: ["b"] , files: ["b"] }), 2)], 0)?.created).toEqual([ADV, "b"]);
    expect(adversarialRedTestsSince([ev(rec(), 1), ev(rec({ created: undefined }), 2)], 0)?.created).toBeUndefined();
  });
});

describe("kaldırma (geçici klasör)", () => {
  const setup = () => {
    const root = mkdtempSync(join(tmpdir(), "mycl-adv-refuted-"));
    mkdirSync(join(root, "tests/integration"), { recursive: true });
    writeFileSync(join(root, ADV), "test('AC4', () => { throw 1 })\n");
    writeFileSync(join(root, OLD), "test('list', () => {})\n");
    const events = [
      { phase: 8, event: "adversarial-red-tests", ts: 10, detail: adversarialRedTestsDetail(rec({ failures: [T_ADV, T_OLD], files: [ADV, OLD] })) },
    ];
    const audit = () =>
      existsSync(join(root, ".mycl/audit.log"))
        ? readFileSync(join(root, ".mycl/audit.log"), "utf-8").trim().split("\n").map((l) => JSON.parse(l) as { event: string; detail: string })
        : [];
    return { root, events, audit };
  };

  it("çürütülen kırmızı test kalkar ve görünür: denetim satırı (dosya, test, çürütücünün ilk cümlesi) ve sohbet; eski dosya kalır", async () => {
    const { root, events, audit } = setup();
    await removeRefutedAdversarialTests({ project_root: root } as never, events, 0, { refutedReasons: [REASON], other: 0 });
    expect(existsSync(join(root, ADV))).toBe(false);
    expect(existsSync(join(root, OLD))).toBe(true);
    const removed = audit().filter((e) => e.event === ADVERSARIAL_REFUTED_REMOVED_EVENT);
    expect(removed.map((e) => JSON.parse(e.detail))).toEqual([{ file: ADV, test: T_ADV, reason: "TEST2 fails only because the test itself is wrong." }]);
    expect(h.chat.find((t) => t.startsWith("🧹"))).toContain(`Şu düşman testleri geçersiz sayılıp kaldırıldı: ${T_ADV}.`);
    // takım komutu yok: görünür satır, çapa yazılmaz
    expect(h.chat.some((t) => t.includes("Kaldırmadan sonra test takımı koşulamadı"))).toBe(true);
    expect(audit().some((e) => e.event === FIX_SUITE_EVENT)).toBe(false);
  });

  it("kaldırmadan sonra takım koşar ve sonuç isteğin çapası olur (prompt 251); kırmızı kalırsa görünür satır", async () => {
    const { root, events, audit } = setup();
    h.cmd = `node -e "console.log(' × ${T_OLD}'); process.exit(1)"`;
    await removeRefutedAdversarialTests({ project_root: root } as never, events, 0, { refutedReasons: [REASON], other: 0 });
    const anchor = audit().find((e) => e.event === FIX_SUITE_EVENT);
    expect(JSON.parse(anchor!.detail)).toMatchObject({ status: "adversarial-removed", tries: 1 });
    expect(h.chat.some((t) => t.includes("Kaldırmadan sonra takımda hâlâ"))).toBe(true);
  });

  it("doğrulanan ya da okunamayan hüküm: test kalkmaz (okunamayanda görünür neden)", async () => {
    const { root, events, audit } = setup();
    await removeRefutedAdversarialTests({ project_root: root } as never, events, 0, { refutedReasons: [], other: 1 });
    expect(existsSync(join(root, ADV))).toBe(true);
    expect(audit()).toEqual([]);
    await removeRefutedAdversarialTests({ project_root: root } as never, events, 0, { refutedReasons: [REASON], other: 1 });
    expect(existsSync(join(root, ADV))).toBe(true);
    expect(audit().map((e) => e.event)).toEqual([ADVERSARIAL_REFUTED_KEPT_EVENT]);
    expect(h.chat.some((t) => t.startsWith("⚠️ Çürütülen düşman testi bulgusunun kırmızı testi kaldırılmadı"))).toBe(true);
  });
});

describe("kablolama", () => {
  const src = (f: string) => codeText(readFileSync(new URL(`../src/${f}`, import.meta.url), "utf-8"));
  it("Faz 8 yaratılan dosyaları ajandan önceki listeye göre yazar", () => {
    expect(src("phase-8.ts")).toContain("const created = before ? files.filter((f) => !before.has(f)) : undefined;");
  });
  it("çürütücü gerçek çürütmeyi okunamayan hükümden ayırır; Faz 9 yalnız gerçek çürütmede kaldırır", () => {
    const dr = src("phase-9-debate-review.ts");
    expect(dr).toContain('reason: "hüküm okunamadı — kuşkuda düşürüldü", verdict: "unreadable" });');
    expect(dr).toContain('reason: "çürütücü koşamadı — kuşkuda düşürüldü", verdict: "unreadable" });');
    expect(dr).toContain('refutedExternal.push({ axis: f.axis, risk: f.risk, reason: why, verdict: "refuted" });');
    const p9 = src("phase-9.ts");
    expect(p9).toContain('const advRefutedReasons = advRefuted.filter((r) => r.verdict === "refuted").map((r) => r.reason);');
    expect(p9).toContain("other: advRefuted.length - advRefutedReasons.length + review.findings.filter((f) => f.axis === ADVERSARIAL_TEST_AXIS).length,");
  });
});
