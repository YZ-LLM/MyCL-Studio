// Prompt 118 (koşu 88): her kör nokta merceği işinin kendi Faz 4'ü yeni bir mercek işi açıyordu (5 işte 5); zincirin sınırı
// yoktu. Mercek işinden başlayan yinelemede `high` görüşler yeni iş açmaz; ileti ve denetim olayı yazılır.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decideSystemTask, lensChainStops, systemTaskKey } from "../src/task-queue/system-task.js";

const lensKey = systemTaskKey({ source: "maintenance", kind: "blindspot", subject: "Kimlik doğrulama varsayımı" });
const src = readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8");

describe("lensChainStops — mercek zinciri bir adımda biter", () => {
  it("(a) mercek işinden başlayan yineleme → iş açılmaz", () => {
    expect(lensKey.startsWith("maintenance:blindspot:")).toBe(true);
    expect(lensChainStops([{ dedup_key: lensKey }])).toBe(true);
  });
  it("(b) kullanıcı işi (anahtarsız) ya da öteki sistem işleri → bugünkü gibi iş açılır", () => {
    expect(lensChainStops([{}])).toBe(false);
    expect(lensChainStops([{ dedup_key: systemTaskKey({ source: "security", kind: "security-finding", subject: "x" }) }])).toBe(false);
    expect(lensChainStops([{ dedup_key: systemTaskKey({ source: "full-test", kind: "full-test-section", subject: "x" }) }])).toBe(false);
    // Bakım turunun öteki işleri (aynı kaynak, başka tür) mercek işi değildir.
    expect(lensChainStops([{ dedup_key: systemTaskKey({ source: "maintenance", kind: "maintenance-audit", subject: "x" }) }])).toBe(false);
    // Paralel kümede yalnız HEPSİ mercek işiyse durur.
    expect(lensChainStops([{ dedup_key: lensKey }, {}])).toBe(false);
  });
  it("(c) kuyruk işi yok (doğrudan mesaj) → iş açılır", () => {
    expect(lensChainStops([])).toBe(false);
  });
});

describe("kablolama", () => {
  it("durunca bir kez ileti ve olay; aksi hâlde bugünkü kuyruğa yazma döngüsü aynen", () => {
    const i = src.indexOf("// Prompt 118 (koşu 88)");
    const j = src.indexOf("cur = 4;", i);
    expect(i).toBeGreaterThan(0);
    const block = src.slice(i, j);
    expect(block).toContain("lensChainStops(iterTasks)");
    expect(block).toContain("yeni mercek işi açmadım (zincir bir adımda biter)");
    expect(block).toContain('event: "blindspot-lens-chain-stop"');
    expect(block).toContain('await enqueueSystemFixTask(state.project_root, lensTaskText(b), "maintenance", {');
    expect(block).toContain('kind: "blindspot",');
  });
});

describe("davranış regresyonu: tekrar anahtarı ve canlandırma dokunulmadı", () => {
  it("aynı mercek görüşü ikinci kez iş açmaz (refresh) — bugünkü karar", () => {
    const d = decideSystemTask({
      key: lensKey,
      text: "x",
      existing: [{ id: "t1", text: "x", status: "pending", dedup_key: lensKey }] as Parameters<typeof decideSystemTask>[0]["existing"],
      maxRetries: 3,
    });
    expect(d).toEqual({ action: "refresh", key: lensKey, taskId: "t1", revive: false });
  });
});
