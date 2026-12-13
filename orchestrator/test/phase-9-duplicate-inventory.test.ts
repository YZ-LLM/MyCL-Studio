// Prompt 240 (Ümit, 2026-12-12: "evet versin tabi. mycl projenin herşeyine hakim olmalı"): aynı isteğin iki kez gelmesi dört
// denemede dört ayrı gerekçeyle yazılmadı (deneme 260: "Two withdrawals from the same request each deduct legitimately, so I'm not
// treating replay as a double-apply bug"). Hata ve uç yollar bulucusu artık zorunlu bir döküm verir (giriş noktası, koruma ya da
// "none"); korumasız satırı kesin kod bulguya çevirir. CLI sahtelenir; gerçek ajan koşmaz.

import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { runCliMock } = vi.hoisted(() => ({ runCliMock: vi.fn() }));
vi.mock("../src/cli-run.js", async (orig) => ({
  ...(await orig<typeof import("../src/cli-run.js")>()),
  runClaudeCli: runCliMock,
}));
vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: vi.fn(),
  emitAgentEvent: vi.fn(),
}));

import {
  DEBATE_AXES,
  DUPLICATE_REQUEST_INVENTORY_OUTPUT,
  DUPLICATE_REQUEST_INVENTORY_RULE,
  ERROR_PATHS_AXIS,
  duplicateInventoryCounts,
  duplicateInventoryFindings,
  duplicateInventoryStep,
  duplicateInventorySummaryLine,
  finderSystemPrompt,
  guardLocationExists,
  parseDuplicateInventory,
  reviewCheckCounts,
  runDebateReview,
  type DebateFinding,
  type DebateReviewContext,
  type DuplicateInventoryRow,
} from "../src/phase-9-debate-review.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const block = (findings: unknown[], inventory?: unknown) =>
  JSON.stringify({ kind: "findings", findings, ...(inventory === undefined ? {} : { duplicate_request_inventory: inventory }) });

const NONE_ROW: DuplicateInventoryRow = {
  entry: "app/api/wallet.py:42",
  name: "POST /withdraw",
  guard: null,
  guardRaw: "none",
};
const always = () => true;
const never = () => false;

describe("parseDuplicateInventory — alan zorunlu, sessiz geçme yok", () => {
  it("satırlar okunur; koruma 'none' ya da konum değilse null", () => {
    const r = parseDuplicateInventory(
      block([], [
        { entry: "app/api/wallet.py:42", name: "POST /withdraw", guard: "none" },
        { entry: "app/api/wallet.py:80", name: "POST /transfer", guard: "app/db.py:17" },
        { entry: "app/api/shop.py:9", name: "POST /order", guard: "the unique index" },
        { name: "giriş noktası yok", guard: "none" },
      ]),
    );
    expect(r).toEqual({
      ok: true,
      rows: [
        NONE_ROW,
        { entry: "app/api/wallet.py:80", name: "POST /transfer", guard: { file: "app/db.py", line: 17 }, guardRaw: "app/db.py:17" },
        { entry: "app/api/shop.py:9", name: "POST /order", guard: null, guardRaw: "the unique index" },
      ],
    });
  });
  it("boş döküm geçerli; alan yok, dizi değil ya da blok yoksa okunamadı (neden ile)", () => {
    expect(parseDuplicateInventory(block([], []))).toEqual({ ok: true, rows: [] });
    expect(parseDuplicateInventory(block([]))).toEqual({ ok: false, why: "duplicate_request_inventory alanı yok" });
    expect(parseDuplicateInventory(block([], "none"))).toEqual({ ok: false, why: "duplicate_request_inventory bir dizi değil" });
    expect(parseDuplicateInventory("I looked and found nothing.")).toMatchObject({ ok: false });
  });
});

describe("duplicateInventoryFindings — korumasız satır bulguya", () => {
  it("'none' ve eş bulgu yok → MyCL bulguyu üretir (aynı mercek, kanıtı döküm satırı, fix/code/high)", () => {
    const r = duplicateInventoryFindings([NONE_ROW], [], always);
    expect(r.unguarded).toBe(1);
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]).toMatchObject({ decision: "fix", fix_phase: "code", severity: "high", axis: ERROR_PATHS_AXIS });
    expect(r.findings[0].risk).toContain("POST /withdraw (app/api/wallet.py:42)");
    expect(r.findings[0].detail).toContain("Duplicate request inventory row");
    expect(r.findings[0].detail).toContain("guard: none");
  });
  it("bulucu aynı yeri ve yinelemeyi zaten yazdıysa çift bulgu üretilmez (korumasız sayılır)", () => {
    const peer: DebateFinding = {
      risk: "Withdraw can be replayed and deducts twice",
      detail: "app/api/wallet.py:42 has no idempotency key",
      decision: "fix",
      fix_phase: "code",
      severity: "high",
      axis: ERROR_PATHS_AXIS,
    };
    const r = duplicateInventoryFindings([NONE_ROW], [peer], always);
    expect(r).toEqual({ findings: [], unguarded: 1, missingGuard: 0 });
  });
  it("aynı dosyada başka bir konu (yineleme sözü yok) eş bulgu sayılmaz", () => {
    const other: DebateFinding = {
      risk: "Unicode amount crashes the handler",
      detail: "app/api/wallet.py:42 parses amount without validation",
      decision: "fix",
      fix_phase: "code",
      severity: "medium",
      axis: ERROR_PATHS_AXIS,
    };
    expect(duplicateInventoryFindings([NONE_ROW], [other], always).findings).toHaveLength(1);
  });
  it("gösterilen koruma yeri yoksa satır 'none' sayılır ve bulgu üretilir", () => {
    const row: DuplicateInventoryRow = { ...NONE_ROW, guard: { file: "app/db.py", line: 999 }, guardRaw: "app/db.py:999" };
    const r = duplicateInventoryFindings([row], [], never);
    expect(r.unguarded).toBe(1);
    expect(r.missingGuard).toBe(1);
    expect(r.findings[0].detail).toContain("the guard the finder named (app/db.py:999) does not exist in the project");
  });
  it("gösterilen koruma varsa bulgu yok (korumanın işe yarayıp yaramadığını MyCL yargılamaz); boş döküm bulgu vermez", () => {
    const row: DuplicateInventoryRow = { ...NONE_ROW, guard: { file: "app/db.py", line: 17 }, guardRaw: "app/db.py:17" };
    expect(duplicateInventoryFindings([row], [], always)).toEqual({ findings: [], unguarded: 0, missingGuard: 0 });
    expect(duplicateInventoryFindings([], [], always)).toEqual({ findings: [], unguarded: 0, missingGuard: 0 });
  });
});

describe("guardLocationExists — kesin denetim (dosya var, satır aralıkta)", () => {
  const root = mkdtempSync(join(tmpdir(), "mycl-p240-"));
  mkdirSync(join(root, "app"));
  writeFileSync(join(root, "app", "db.py"), "a\nb\nc\n");
  it("var olan dosya ve aralıktaki satır doğru; aralık dışı, olmayan dosya ve kökün dışı yanlış", () => {
    expect(guardLocationExists(root, { file: "app/db.py", line: 3 })).toBe(true);
    expect(guardLocationExists(root, { file: "app/db.py", line: 4 })).toBe(false);
    expect(guardLocationExists(root, { file: "app/yok.py", line: 1 })).toBe(false);
    expect(guardLocationExists(root, { file: "../db.py", line: 1 })).toBe(false);
  });
  it("adım: gösterilen ama olmayan koruma bulguya döner; alan eksikse okunamadı; mercek koşmadıysa koşmadı", () => {
    const text = block([], [{ entry: "app/api/wallet.py:42", name: "POST /withdraw", guard: "app/db.py:40" }]);
    const step = duplicateInventoryStep(text, [], root);
    expect(step.findings).toHaveLength(1);
    expect(step.summary).toEqual({ status: "ok", rows: 1, unguarded: 1, missingGuard: 1, generated: 1 });
    expect(duplicateInventoryStep(block([]), [], root)).toEqual({
      findings: [],
      summary: { status: "unreadable", why: "duplicate_request_inventory alanı yok" },
    });
    expect(duplicateInventoryStep(undefined, [], root)).toEqual({ findings: [], summary: { status: "not-run" } });
  });
});

describe("görünürlük — phase-9-complete ayrıntısı ve Faz 9 özeti", () => {
  it("sayılar ayrıntının sonuna; alan yoksa eski metin aynen", () => {
    const ok = { status: "ok", rows: 3, unguarded: 1, missingGuard: 0, generated: 1 } as const;
    expect(duplicateInventoryCounts(ok)).toBe("yinelenen istek dökümü: 3 giriş noktası, 1 korumasız, 1 bulgu MyCL üretti");
    expect(reviewCheckCounts({ duplicateInventory: ok })).toBe(
      "kapsam etiketi: 0 düzeltmeye döndü, 0 not kaldı; okunamayan hüküm: 0; yinelenen istek dökümü: 3 giriş noktası, 1 korumasız, 1 bulgu MyCL üretti",
    );
    expect(reviewCheckCounts({ duplicateInventory: { status: "unreadable", why: "duplicate_request_inventory alanı yok" } })).toContain(
      "; yinelenen istek dökümü okunamadı (duplicate_request_inventory alanı yok)",
    );
    expect(reviewCheckCounts({})).toBe("kapsam etiketi: 0 düzeltmeye döndü, 0 not kaldı; okunamayan hüküm: 0");
  });
  it("özette tek satır: kaç giriş noktası, kaçında koruma yok; okunamadıysa uyarı", () => {
    expect(duplicateInventorySummaryLine({ status: "ok", rows: 2, unguarded: 1, missingGuard: 0, generated: 1 })).toBe(
      "🔁 Aynı isteğin iki kez gelmesi: 2 giriş noktası incelendi, 1 tanesinde koruma yok.",
    );
    expect(duplicateInventorySummaryLine({ status: "unreadable", why: "x" })).toContain("⚠️ Yinelenen istek dökümü okunamadı (x)");
    expect(duplicateInventorySummaryLine(undefined)).toBeNull();
  });
  it("Faz 9 özet satırını yazar; phase-9-complete ayrıntısı aynı sayım işlevinden", () => {
    const p9 = codeText(readFileSync(new URL("../src/phase-9.ts", import.meta.url), "utf-8"));
    expect(p9).toContain("const inventoryLine = duplicateInventorySummaryLine(review.duplicateInventory);");
    expect(p9).toContain('if (inventoryLine) emitChatMessage("system", inventoryLine);');
    expect(p9).toContain("${review.axisOk}/${review.axisCount} eksen; ${reviewCheckCounts(review)}`,");
  });
});

describe("talimat — yalnız hata ve uç yollar merceğinde, yargı gerekçeleri satırı atlatmaz", () => {
  it("hata ve uç yollar isteminde kural ve çıktı biçimi var; öteki yedi mercekte yok", () => {
    for (const axis of DEBATE_AXES) {
      const p = finderSystemPrompt(axis);
      if (axis.key === ERROR_PATHS_AXIS) {
        expect(p).toContain(`## ${DUPLICATE_REQUEST_INVENTORY_RULE}\n${DUPLICATE_REQUEST_INVENTORY_OUTPUT}`);
      } else {
        expect(p).not.toContain("duplicate_request_inventory");
        expect(p).not.toContain("DUPLICATE REQUEST INVENTORY");
      }
      expect(p).toContain('Empty if nothing real: {"kind":"findings","findings":[]}');
    }
  });
  it("kural yargıyı bulucudan alır ve gerekçeleri adlandırır; alan her zaman zorunlu", () => {
    const r = oneLine(DUPLICATE_REQUEST_INVENTORY_RULE);
    expect(r).toContain("You do NOT decide whether a duplicate counts as harm, whether it is in scope, or whether it is worth reporting");
    expect(r).toContain('"both requests are valid", "each one deducts legitimately", "it is beyond this request\'s scope", "the client should not resend" or "a cap limits the loss" never remove an entry point from the list');
    expect(r).toContain("An entry point whose second application changes nothing harmful (e.g. writing the same value again) stays out.");
    expect(r).toContain("When there is no such entry point the list is empty, but the field itself is always required.");
    expect(DUPLICATE_REQUEST_INVENTORY_OUTPUT).toContain('"duplicate_request_inventory":[{"entry":"<file>:<line>","name":"<route or function>","guard":"<file>:<line> or none"}]');
  });
});

// ───────── uçtan uca (sahte CLI) ─────────
const ctx: DebateReviewContext = { specRisks: "-", phase9Audit: "-", techDebtFindings: "-", changedFiles: "-" };

function wire(errorPathsText: string) {
  const validated: string[] = [];
  runCliMock.mockImplementation(async (p: { systemPrompt: string }) => {
    const sp = p.systemPrompt;
    if (sp.includes("adversarial VERIFIER")) {
      validated.push(/\nRisk: (.*)\n/.exec(sp)?.[1] ?? "");
      return { ok: true, text: JSON.stringify({ kind: "verdict", is_real: true }) };
    }
    if (sp.includes("## YOUR SINGLE LENS: Error & edge paths\n")) return { ok: true, text: errorPathsText };
    return { ok: true, text: block([]) };
  });
  return validated;
}

beforeEach(() => {
  runCliMock.mockReset();
});

describe("runDebateReview — döküm satırı doğrulayıcıya gider", () => {
  it("korumasız satır, eş bulgu yok → üretilen bulgu doğrulayıcıya gider ve doğrulanırsa karar olur", async () => {
    const validated = wire(block([], [{ entry: "app/api/wallet.py:42", name: "POST /withdraw", guard: "none" }]));
    const r = await runDebateReview("/p", "m", undefined, ctx);
    expect(validated).toHaveLength(1);
    expect(validated[0]).toContain("POST /withdraw (app/api/wallet.py:42)");
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]).toMatchObject({ axis: ERROR_PATHS_AXIS, decision: "fix", fix_phase: "code" });
    expect(r.duplicateInventory).toEqual({ status: "ok", rows: 1, unguarded: 1, missingGuard: 0, generated: 1 });
  });
  it("alan eksik → bulgu üretilmez ama sonuç 'okunamadı' taşır (sessiz geçmez); öteki bulgular aynen", async () => {
    const validated = wire(block([{ risk: "Swallowed error in withdraw", decision: "fix", fix_phase: "code", severity: "medium", detail: "x" }]));
    const r = await runDebateReview("/p", "m", undefined, ctx);
    expect(validated).toEqual(["Swallowed error in withdraw"]);
    expect(r.duplicateInventory).toEqual({ status: "unreadable", why: "duplicate_request_inventory alanı yok" });
  });
  it("boş döküm ve bulgu yok → boş sonuç, sayım sıfır", async () => {
    const validated = wire(block([], []));
    const r = await runDebateReview("/p", "m", undefined, ctx);
    expect(validated).toEqual([]);
    expect(r.findings).toEqual([]);
    expect(r.duplicateInventory).toEqual({ status: "ok", rows: 0, unguarded: 0, missingGuard: 0, generated: 0 });
  });
});
