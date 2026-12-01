// Prompt 130: kör nokta merceğinin `high` görüşleri artık ayrı iş açmaz. Her mercek işi Faz 1'den tam bir akıştı ve ana akış
// PASS dedikten SONRA koşuyordu (deneme 97: 17 + 15 dk; 100: 11 dk; 103: 23 dk; 104: kırılan belge testleri yüzünden 11 dk
// hata analizi). Faz 4 görüşleri denetim kaydına yazar; aynı yinelemenin Faz 9'u kod kurulduktan sonra çürütücüyle doğrular.
// (Bu dosya eskiden 118'in zincir durdurma dalını sınıyordu; o dal silindi.)

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decideTaskCompletion } from "../src/task-completion.js";
import { WRITE_EVENTS } from "../src/fix/scope.js";
import { allBlindspotLensTasks, decideSystemTask, systemTaskKey } from "../src/task-queue/system-task.js";

const lensKey = systemTaskKey({ source: "maintenance", kind: "blindspot", subject: "Kimlik doğrulama varsayımı" });
const src = (p: string) => readFileSync(new URL(p, import.meta.url), "utf-8");

describe("(a) Faz 4: 'high' görüş olay olarak yazılır, kuyruğa iş eklenmez", () => {
  it("Faz 4 her 'high' görüş için blindspot-lens-high yazar; sayım olayı ve sohbet aynen", () => {
    const p4 = src("../src/phase-4.ts");
    expect(p4).toContain('event: "blindspot-lens-high",');
    expect(p4).toContain("detail: lensHighAuditDetail(b),");
    expect(p4).toContain('event: "blindspot-lens",');
    expect(p4).toContain("if (!lens.clean && acts.chat) emitChatMessage(\"system\", acts.chat);");
    expect(p4).not.toContain("lensQueue");
  });
  it("hiçbir yol mercek işi açmaz: iş açma döngüsü, lensTaskText ve zincir durdurma dalı yok", () => {
    for (const f of ["../src/index.ts", "../src/phase-4.ts", "../src/pre-commit-lens.ts", "../src/task-queue/system-task.ts"]) {
      const s = src(f);
      expect(s).not.toContain("lensTaskText");
      expect(s).not.toContain('event: "blindspot-lens-chain-stop"');
    }
    expect(src("../src/index.ts")).not.toMatch(/kind:\s*"blindspot"/);
  });
});

describe("eski mercek işleri kuyruktan koşup bitebilir (R3b aynen)", () => {
  it("allBlindspotLensTasks yalnız hepsi mercek işiyse doğru (bugünkü tanıma)", () => {
    expect(lensKey.startsWith("maintenance:blindspot:")).toBe(true);
    expect(allBlindspotLensTasks([{ dedup_key: lensKey }])).toBe(true);
    expect(allBlindspotLensTasks([{}])).toBe(false);
    expect(allBlindspotLensTasks([{ dedup_key: systemTaskKey({ source: "security", kind: "security-finding", subject: "x" }) }])).toBe(false);
    expect(allBlindspotLensTasks([{ dedup_key: systemTaskKey({ source: "maintenance", kind: "maintenance-audit", subject: "x" }) }])).toBe(false);
    expect(allBlindspotLensTasks([{ dedup_key: lensKey }, {}])).toBe(false);
    expect(allBlindspotLensTasks([])).toBe(false);
  });
  it("eski bir mercek işi akışı kapıları geçerek bitirip dosya değiştirmediyse tamamlanır", () => {
    const d = decideTaskCompletion({
      auditReadable: true,
      iterationWindowKnown: true,
      deliverableExists: true,
      writeEvents: WRITE_EVENTS,
      dedupKey: lensKey,
      events: [{ phase: 17, event: "phase-17-complete", ts: 10 }],
    });
    expect(d.verdict === "done" && d.evidence.kind).toBe("verification-no-change");
    expect(src("../src/task-completion.ts")).toContain("allBlindspotLensTasks([{ dedup_key: inp.dedupKey }]) &&");
  });
  it("tekrar anahtarı ve canlandırma dokunulmadı", () => {
    const d = decideSystemTask({
      key: lensKey,
      text: "x",
      existing: [{ id: "t1", text: "x", status: "pending", dedup_key: lensKey }] as Parameters<typeof decideSystemTask>[0]["existing"],
      maxRetries: 3,
    });
    expect(d).toEqual({ action: "refresh", key: lensKey, taskId: "t1", revive: false });
  });
});
