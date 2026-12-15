// Prompt 262 (deneme 233 ve 284): hata kataloğu ARIZA kaydıdır. Uygulamanın bilerek döndürdüğü 4xx yanıtı (doğrulama,
// bulunamadı, çakışma, yetki) olağan sonuçtur: ne şablon kataloğa yazdırır ne MyCL'in iki izleyicisi yazar ya da "🔴" gösterir.
// 5xx, yakalanmamış istisna, ağ hatası ve Vite vekil hatası bugünkü gibi.

import { readFileSync } from "node:fs";
import { PassThrough } from "node:stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emit: vi.fn(),
  emitChatMessage: vi.fn(),
}));
vi.mock("../src/errors-db.js", async (orig) => ({
  ...(await orig<typeof import("../src/errors-db.js")>()),
  insertErrors: vi.fn(async () => [1]),
}));
// `orig` deseni burada KULLANILMAZ: asıl translator.js → codegen/cli-backend → dev-server-launcher → runtime-error-watcher
// → translator.js döngüsü, izleyiciyi sahte daha hazır değilken yükler ve izleyici asıl `translate`'i alır (CI'da 500 testi
// çeviriyi 0 kez gördü; 409 testindeki "çeviri yok" boşa geçiyordu). Kaynakta translator.js'ten yalnız `translate` alınıyor.
vi.mock("../src/translator.js", () => ({
  translate: vi.fn(async (_c: unknown, text: string) => ({ text: `TR: ${text}` })),
}));
vi.mock("../src/audit.js", async (orig) => ({
  ...(await orig<typeof import("../src/audit.js")>()),
  appendAudit: vi.fn(async () => {}),
}));

import { emit, emitChatMessage } from "../src/ipc.js";
import { expectedResponseLine, insertErrors, isFaultStatus } from "../src/errors-db.js";
import { translate } from "../src/translator.js";
import { appendAudit } from "../src/audit.js";
import {
  browserRequestLabel,
  getRuntimeHttpPort,
  setRuntimeHttpTarget,
  startRuntimeHttpServer,
  stopRuntimeHttpServer,
} from "../src/runtime-http-server.js";
import { attachRuntimeErrorWatcher } from "../src/runtime-error-watcher.js";
import { templatePath } from "../src/phase-registry.js";
import type { MyclConfig } from "../src/config.js";
import { oneLine } from "./helpers/source-text.js";

const chatLines = (): string[] => vi.mocked(emitChatMessage).mock.calls.map((c) => String(c[1]));
const runtimeEvents = () => vi.mocked(emit).mock.calls.filter((c) => c[0] === "runtime_error");

beforeEach(() => {
  vi.mocked(emit).mockClear();
  vi.mocked(emitChatMessage).mockClear();
  vi.mocked(insertErrors).mockClear();
  vi.mocked(translate).mockClear();
  vi.mocked(appendAudit).mockClear();
});

describe("tek karar: durum kodu arıza mı", () => {
  it.each([400, 404, 409, 422, 499])("%i → olağan yanıt (arıza değil)", (s) => {
    expect(isFaultStatus(s)).toBe(false);
  });
  it.each([500, 502, 503, 599])("%i → arıza", (s) => {
    expect(isFaultStatus(s)).toBe(true);
  });
  it("kod yoksa ya da tanınmıyorsa kuşkuda görünür taraf: arıza", () => {
    expect(isFaultStatus(null)).toBe(true);
    expect(isFaultStatus(undefined)).toBe(true);
    expect(isFaultStatus(Number.NaN)).toBe(true);
    expect(isFaultStatus(409.5)).toBe(true);
  });
  it("yansız satır: yer ve kod, arıza sayılmadığı ve beklenmiyorsa söylenmesi", () => {
    expect(expectedResponseLine("POST /api/reservations", 409)).toBe(
      "ℹ️ İstek 4xx ile yanıtlandı: `POST /api/reservations` → 409 (arıza sayılmadı; beklenmiyorsa söyle)",
    );
    expect(expectedResponseLine("POST /api/reservations", 409)).not.toContain("🔴");
  });
  it("tarayıcı isteğinin adı: yöntem ve yol; mutlak adresin yalnız yolu", () => {
    expect(browserRequestLabel("POST /api/reservations → HTTP 409 Conflict", "/api/reservations")).toBe("POST /api/reservations");
    expect(browserRequestLabel("GET http://localhost:5173/api/x?y=1 → HTTP 404", "http://localhost:5173/api/x?y=1")).toBe("GET /api/x?y=1");
    expect(browserRequestLabel("(no method)", "/api/z")).toBe("/api/z");
  });
});

describe("tarayıcı eklentisinin ucu (runtime-http-server)", () => {
  beforeAll(async () => {
    await startRuntimeHttpServer();
    setRuntimeHttpTarget({ projectRoot: "/tmp/mycl-p262", dbPath: "/tmp/mycl-p262/error_folder/mycl_errors.db" });
  });
  afterAll(() => {
    setRuntimeHttpTarget(null);
    stopRuntimeHttpServer();
  });
  const post = async (payload: Record<string, unknown>): Promise<number> => {
    const port = getRuntimeHttpPort();
    expect(port).not.toBeNull();
    const res = await fetch(`http://127.0.0.1:${port}/__mycl/runtime-error`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return res.status;
  };

  it("409: katalog satırı yok, runtime_error olayı yok, tek yansız satır; 5 sn içinde aynısı → satır yok", async () => {
    const p = {
      kind: "fetch_error",
      message: "POST /api/reservations → HTTP 409 Conflict",
      source: "/api/reservations",
      url: "/api/reservations",
      status: 409,
    };
    expect(await post(p)).toBe(204);
    expect(insertErrors).not.toHaveBeenCalled();
    expect(runtimeEvents()).toEqual([]);
    expect(chatLines()).toEqual([
      "ℹ️ İstek 4xx ile yanıtlandı: `POST /api/reservations` → 409 (arıza sayılmadı; beklenmiyorsa söyle)",
    ]);
    expect(await post(p)).toBe(204);
    expect(chatLines().length).toBe(1);
    expect(insertErrors).not.toHaveBeenCalled();
  });
  it("500: bugünkü üçlü — katalog satırı, runtime_error olayı, 🔴 satırı", async () => {
    expect(
      await post({ kind: "fetch_error", message: "GET /api/rooms → HTTP 500 Internal Server Error", source: "/api/rooms", url: "/api/rooms", status: 500 }),
    ).toBe(204);
    expect(insertErrors).toHaveBeenCalledTimes(1);
    expect(vi.mocked(insertErrors).mock.calls[0]![1][0]!.error_code).toMatch(/^RUNTIME_BROWSER_HTTP_500_/);
    expect(runtimeEvents().length).toBe(1);
    expect(chatLines().some((l) => l.startsWith("🔴 **UI runtime hata**: `/api/rooms`"))).toBe(true);
  });
  it("durum alanı olmayan window_error: bugünkü üçlü", async () => {
    expect(await post({ kind: "window_error", message: "TypeError: x is undefined", source: "app.js:10:3", stack: "at f" })).toBe(204);
    expect(insertErrors).toHaveBeenCalledTimes(1);
    expect(vi.mocked(insertErrors).mock.calls[0]![1][0]!.error_code).toMatch(/^RUNTIME_BROWSER_EXC_/);
    expect(runtimeEvents().length).toBe(1);
    expect(chatLines().some((l) => l.startsWith("🔴 **UI runtime hata**"))).toBe(true);
  });
  it("ağ hatası (durum yok): bugünkü üçlü", async () => {
    expect(await post({ kind: "fetch_error", message: "POST /api/a → network error: Failed to fetch", source: "/api/a", url: "/api/a" })).toBe(204);
    expect(insertErrors).toHaveBeenCalledTimes(1);
    expect(vi.mocked(insertErrors).mock.calls[0]![1][0]!.error_code).toMatch(/^RUNTIME_BROWSER_FETCH_/);
    expect(runtimeEvents().length).toBe(1);
  });
});

describe("geliştirme sunucusu izleyicisi (runtime-error-watcher)", () => {
  const cfg = {} as MyclConfig;
  /** Satırları yazar, akışı kapatır (son bekleyen girdi kapanışta yazılır). */
  const feed = (lines: string[]) => {
    const stdout = new PassThrough();
    const w = attachRuntimeErrorWatcher({ pid: 1, stdout, stderr: null, projectRoot: "/tmp/mycl-p262", dbPath: "/tmp/x.db", config: cfg });
    for (const l of lines) stdout.write(`${l}\n`);
    stdout.end();
    return w;
  };

  it("'POST /api/x 409': katalog satırı yok, çeviri yok, olay ve denetim kaydı yok, tek yansız satır", async () => {
    const w = feed(["POST /api/x 409"]);
    await vi.waitFor(() => expect(chatLines().length).toBe(1));
    expect(chatLines()[0]).toBe("ℹ️ İstek 4xx ile yanıtlandı: `POST /api/x` → 409 (arıza sayılmadı; beklenmiyorsa söyle)");
    expect(insertErrors).not.toHaveBeenCalled();
    expect(translate).not.toHaveBeenCalled();
    expect(runtimeEvents()).toEqual([]);
    expect(appendAudit).not.toHaveBeenCalled();
    w.detach();
  });
  it("aynı 4xx satırı 5 sn içinde ikinci kez: ikinci yansız satır yok", async () => {
    const w = feed(["GET /api/y 404", "GET /api/y 404", "done"]);
    await vi.waitFor(() => expect(chatLines().length).toBe(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(chatLines().length).toBe(1);
    expect(insertErrors).not.toHaveBeenCalled();
    w.detach();
  });
  it("'GET /api/x 500': bugünkü gibi — çeviri, katalog satırı, olay, denetim kaydı, 🔴", async () => {
    const w = feed(["GET /api/x 500"]);
    await vi.waitFor(() => expect(chatLines().some((l) => l.startsWith("🔴 **Runtime hata yakalandı**"))).toBe(true));
    expect(translate).toHaveBeenCalledTimes(1);
    expect(insertErrors).toHaveBeenCalledTimes(1);
    expect(vi.mocked(insertErrors).mock.calls[0]![1][0]!.error_code).toMatch(/^RUNTIME_HTTP_/);
    expect(runtimeEvents().length).toBe(1);
    expect(vi.mocked(appendAudit).mock.calls.some((c) => (c[1] as { event: string }).event === "runtime-error-recorded")).toBe(true);
    w.detach();
  });
  it("Vite vekil hatası: bugünkü gibi katalog satırı ve 🔴", async () => {
    const w = feed(["[vite] http proxy error: /api/rooms", "Error: connect ECONNREFUSED 127.0.0.1:3001"]);
    await vi.waitFor(() =>
      expect(vi.mocked(insertErrors).mock.calls.some((c) => /^RUNTIME_VITE_/.test(c[1][0]!.error_code))).toBe(true),
    );
    await vi.waitFor(() => expect(chatLines().some((l) => l.startsWith("🔴 **Runtime hata yakalandı**"))).toBe(true));
    expect(chatLines().some((l) => l.startsWith("ℹ️ İstek 4xx"))).toBe(false);
    w.detach();
  });
});

describe("şablonlar: 4xx kataloğa yazdırılmaz; 5xx ve yakalanmamış istisna yazdırılır", () => {
  const spec = oneLine(readFileSync(templatePath("phase-04-spec.md"), "utf-8"));
  const tdd = oneLine(readFileSync(templatePath("phase-08-tdd.md"), "utf-8"));
  const ui = oneLine(readFileSync(templatePath("phase-05-ui.md"), "utf-8"));

  it("eski kural hiçbir şablonda kalmadı", () => {
    for (const t of [spec, tdd, ui]) {
      expect(t).not.toContain("4xx/5xx response");
      expect(t).not.toContain("on non-2xx responses");
      expect(t).not.toContain("POSTs on 4xx");
      expect(t).not.toContain("failed fetch responses to `mycl_errors.db`");
    }
  });
  it("Faz 4: ara katman istisna ve 5xx yazar, 4xx yazmaz; gerekçe; ön yüz yalnız 5xx ve ağ hatası", () => {
    expect(spec).toContain("**AC: backend error middleware** logs every uncaught exception and every 5xx response to `mycl_errors.db`");
    expect(spec).toContain("A 4xx response (validation, not found, conflict, auth) is an expected answer, not a fault: it is NOT written to `mycl_errors.db`");
    expect(spec).toContain("expected answers would fill its row cap and evict the genuine fault records.");
    expect(spec).toContain("fetch requests that got a 5xx response or no response at all (network error)");
    expect(spec).toContain("A 4xx fetch response is NOT sent.");
  });
  it("Faz 8: ara katman, sarmalayıcı, gerekçe ve test listesi", () => {
    expect(tdd).toContain("`recordError(...)` for every uncaught exception and every 5xx response.");
    expect(tdd).toContain("do NOT call `recordError` for it");
    expect(tdd).toContain("expected answers would fill its row cap and evict the genuine fault records.");
    expect(tdd).toContain("POSTs to `/api/log-error` ONLY on a 5xx response or a network error (the request got no response); it does NOT POST on a 4xx response.");
    expect(tdd).toContain("(d) the frontend fetch wrapper POSTs on a 5xx response and does NOT POST on a 4xx response (mock backend);");
    expect(tdd).toContain("(j) a route that answers 4xx writes NO catalog row, while a route that answers 500 writes one.");
    expect(tdd).toContain("an intentional 4xx keeps its own status and writes no catalog row");
    // dokunulmayanlar: uçlar, yeniden deneme kuralı
    expect(tdd).toContain("`POST /api/log-error`");
    expect(tdd).toContain("`GET /api/errors`");
    expect(tdd).toContain("NEVER retry 4xx;");
  });
  it("Faz 5: hata durumu metni 4xx'i kayda bağlamıyor", () => {
    expect(ui).toContain("fetch wrapper records a 5xx or a network error to `/api/log-error` — never a 4xx, which is an expected answer, not a fault;");
  });
});
