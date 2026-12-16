// Prompt 271 eki (Ümit: "kullanıcı güvenlik bulgusunu kabul et geç diyemez"; Danışman kararı a): güvenlik kategorisindeki
// eski kalıcı kabuller yok sayılır — bulgu yeniden çıkar ve çözülerek geçilir. `.mycl/accepted-findings.jsonl` değişmez;
// yok sayılan her kabul denetim kaydına yazılır. Güvenlik dışı kabul bugünkü gibi bulguyu atlatır.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendAcceptedFinding, readAuditLog } from "../src/audit.js";
import { readAcceptedTechDebtKeys } from "../src/phase-9-tech-debt.js";
import { scanTechDebt, SECURITY_TECH_DEBT_CATEGORIES } from "../src/tech-debt-scanner.js";

const FILE = "src/db.ts";
const CODE = ['const password = "supersecret123";', "// TODO: bağlantı havuzunu ayarla"].join("\n");

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "mycl-accepted-sec-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function acceptAll(): Promise<void> {
  for (const f of scanTechDebt(CODE, FILE)) {
    await appendAcceptedFinding(root, { ts: 1, scope: "tech-debt", file: FILE, category: f.category, snippet: f.excerpt, reason: "eski kabul" });
  }
}

describe("eski güvenlik kabulleri yok sayılır (prompt 271 eki)", () => {
  it("güvenlik kategorileri: düz yazılmış parola ve eski Faz 13 kabulü", () => {
    expect([...SECURITY_TECH_DEBT_CATEGORIES].sort()).toEqual(["hardcoded_credential", "security"]);
  });

  it("kabul edilmiş parola bulgusu yeniden çıkar; kabul edilmiş TODO atlanmaya devam eder", async () => {
    const before = scanTechDebt(CODE, FILE).map((f) => f.category).sort();
    expect(before).toEqual(["hardcoded_credential", "todo_comment"]);
    await acceptAll();
    const keys = await readAcceptedTechDebtKeys(root, "phase-8");
    expect(scanTechDebt(CODE, FILE, keys).map((f) => f.category)).toEqual(["hardcoded_credential"]);
  });

  it("kabul dosyası değişmez; yok sayılan kabul (kategori, anahtar) denetim kaydına yazılır", async () => {
    await acceptAll();
    const jsonl = join(root, ".mycl", "accepted-findings.jsonl");
    const fileBefore = await readFile(jsonl, "utf-8");
    await readAcceptedTechDebtKeys(root, "phase-8");
    expect(await readFile(jsonl, "utf-8")).toBe(fileBefore);
    const ignored = (await readAuditLog(root)).filter((e) => e.event === "accepted-finding-ignored-security");
    expect(ignored).toHaveLength(1);
    expect(ignored[0]!.phase).toBe(8);
    expect(ignored[0]!.detail).toContain("kategori=hardcoded_credential");
    expect(ignored[0]!.detail).toContain(`anahtar=${FILE}::hardcoded_credential::`);
  });
});
