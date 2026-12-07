// Prompt 196 (ikinci kısım): 📜 Kayıtlar görünümü. Ümit: "ayrıca tüm logları bi yerde göstersin. ben adım adım okuyabiliyim.
// arama yapabiliyim." ve "metni seçip sağ tıklayıp fikir yazabiliyim. enter a basınca mycl e gönderiyim o fikri".
import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readLogView } from "../src/log-view.js";
import { emit } from "../src/ipc.js";
import { log } from "../src/logger.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const root = mkdtempSync(join(tmpdir(), "mycl-log-view-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const at = (s: number): number => Date.parse("2026-12-07T10:00:00.000Z") + s * 1000;
const put = (rel: string, lines: string[]): void => {
  mkdirSync(join(root, ".mycl", rel, ".."), { recursive: true });
  writeFileSync(join(root, ".mycl", rel), lines.join("\n") + "\n");
};
put("trace.log", [
  JSON.stringify({ ts: new Date(at(0)).toISOString(), level: "info", module: "model-call", msg: "girdi", data: { call: 1 } }),
  JSON.stringify({ ts: new Date(at(2)).toISOString(), level: "info", module: "model-call", msg: "düşünce", data: { text: "İzin formunu okuyorum" } }),
  "json olmayan satır",
]);
put("audit.log", [JSON.stringify({ ts: at(1), phase: 3, event: "gate-pass" })]);
put("history.log", [
  JSON.stringify({ ts: at(3), kind: "chat_message", data: { role: "user", text: "neden böyle?" } }),
  JSON.stringify({ ts: at(4), kind: "chat_message", data: { role: "assistant", text: "trace.log'da da var" } }),
]);
put("traces/agents.jsonl", [JSON.stringify({ sub: "started", ts: at(5) }), JSON.stringify({ sub: "decision", turn: 0 })]);
put("task-queue.jsonl", [JSON.stringify({ _record_ts: at(6), ts: at(-3600), id: "t1", text: "iş" })]);
mkdirSync(join(root, ".mycl", "decisions.jsonl")); // okunamayan kayıt → görünür hata

const src = (rel: string): string => codeText(readFileSync(new URL(rel, import.meta.url), "utf-8"));
// Arayüz dosyalarında yalnız boşluk tekleştirilir: JSX metnindeki kesme işareti açıklama ayıklayıcıyı şaşırtabilir.
const ui = (rel: string): string => oneLine(readFileSync(new URL(rel, import.meta.url), "utf-8"));

describe("prompt 196 — Kayıtlar görünümü", () => {
  it("kayıtlar zaman sırasıyla birleşir; arama bütün dosyalarda; sınır, kısaltma ve okuma hatası görünür", async () => {
    const all = await readLogView(root, "");
    expect(all.rows.map((r) => r.id)).toEqual([
      "trace.log:1",
      "audit.log:1",
      "trace.log:2",
      "trace.log:3", // JSON olmayan satır bir önceki satırın zamanıyla yerinde kalır
      "history.log:1", // history.log'dan yalnız kullanıcı iletisi (geri kalanı trace.log'da)
      "traces/agents.jsonl:1",
      "traces/agents.jsonl:2", // zamanı olmayan satır
      "task-queue.jsonl:1", // yazılış zamanı (_record_ts)
    ]);
    expect(all.matched).toBe(8);
    expect(all.errors).toEqual([".mycl/decisions.jsonl okunamadı: dosya değil"]); // olmayan dosyalar hata değil

    const found = await readLogView(root, "İZİN"); // Türkçe büyük küçük harf
    expect(found.rows.map((r) => r.id)).toEqual(["trace.log:2"]);

    const capped = await readLogView(root, "", { limit: 3, textMax: 12 });
    expect(capped.matched).toBe(8);
    expect(capped.rows.map((r) => r.id)).toEqual(["traces/agents.jsonl:1", "traces/agents.jsonl:2", "task-queue.jsonl:1"]);
    expect(capped.rows[2]!.text).toMatch(/^\{"_record_ts …\s\[\+\d+ karakter; tamamı \.mycl\/task-queue\.jsonl satır 1\]$/);
  });

  it("görünümün yanıtı iz kaydına yeniden yazılmaz; arayüze tam gider; öteki olaylar aynen yazılır", () => {
    const debug = vi.spyOn(log, "debug").mockImplementation(() => {});
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    try {
      emit("logs_loaded", { query: "", rows: [{ id: "trace.log:1", file: "trace.log", line: 1, ts: 1, text: "satırın kendisi" }], matched: 1, errors: [] });
      emit("phase_idle", { a: 1 });
      expect(debug).toHaveBeenCalledWith("ipc-out", "logs_loaded", "(kayıt satırları iz kaydına yeniden yazılmaz)");
      expect(debug).toHaveBeenCalledWith("ipc-out", "phase_idle", { a: 1 });
      expect(String(out.mock.calls[0]?.[0])).toContain("satırın kendisi");
    } finally {
      debug.mockRestore();
      out.mockRestore();
    }
  });

  it("seçili metne sağ tık → fikir → Enter sohbete kullanıcı iletisi olarak gider ve koşan işi durdurmaz", () => {
    const index = src("../src/index.ts");
    expect(index).toContain('ipcRouter.register("load_logs"');
    expect(index).toContain('emit("logs_loaded", await readLogView(runtime.state.project_root, query));');
    expect(index).toContain('await handleUserMessage(String(d?.text ?? ""), { keepRunning: d?.keep_running === true });');
    const fn = index.slice(index.indexOf("async function handleUserMessage("), index.indexOf("async function handlePlanModeMessage("));
    const keep = fn.indexOf("if (opts?.keepRunning === true && runtime.controller !== null) {");
    const abort = fn.indexOf("runtime.controller.abort();");
    expect(keep).toBeGreaterThan(0);
    expect(abort).toBeGreaterThan(keep); // fikir dalı durdurma dalından önce
    const keepBranch = fn.slice(keep, fn.indexOf("} else if (", keep));
    expect(keepBranch).toContain("Çalışan işi durdurmadım");
    expect(keepBranch).not.toContain("abort");

    // Arayüz (ayrı test altyapısı yok; kaynak metni): sağ tık, Enter, ileti biçimi, bayrak yalnız fikirde.
    const panel = ui("../../src/components/LogsPanel.tsx");
    expect(panel).toContain("onContextMenu={onContextMenu}");
    expect(panel).toContain("💡 Fikir yaz");
    expect(panel).toContain('e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); sendIdea(); }');
    expect(panel).toContain("onIdea(formatIdeaMessage(idea.selected, idea.ids, t));");
    for (const part of ["`Kayıt: ${where.join", "`Seçilen metin: «${selected}»`", "`Fikrim: ${idea}`"]) expect(panel).toContain(part);
    const app = ui("../../src/App.tsx");
    expect(app).toContain("onIdea={(text) => sendUserMessage(text, true)}");
    expect(app).toContain("data: keepRunning ? { text, keep_running: true } : { text }");
    expect(app).toContain('onLoad={(query) => void orch.send({ kind: "load_logs", data: { query } })}');
    expect(ui("../../src/components/RightActionBar.tsx")).toContain("📜 Kayıtlar");
  });
});
