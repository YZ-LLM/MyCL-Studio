// Prompt 176 A: onaylanmış spec onaydan sonra değiştirilemez. Kanıt: kargo-iter-98'de Faz 8 ajanı onaylı spec'in "Risks" bölümünü
// Edit ile yeniden yazdı; `spec_hash` onayda yazılıyordu ama hiçbir yerde karşılaştırılmıyordu, Faz 8 kapısı kabul ölçütlerini
// kapı anında dosyadan okuyordu. Geçici proje klasörleri; MyCL'in sohbet kanalı sahtelenir.

import { readFileSync } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ chat: [] as string[] }));
vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: vi.fn((_role: string, text: string) => {
    h.chat.push(text);
  }),
}));

import { buildAgentSandboxSettings } from "../src/agent-sandbox.js";
import { readAuditLog } from "../src/audit.js";
import { inspectBashCommand } from "../src/bash-guard.js";
import { currentSpecPath, existingPendingDevsDir, isPendingDevsRel } from "../src/devs-paths.js";
import { APPROVED_SPEC_REL, readSpecForGate, saveApprovedSpec, verifyApprovedSpec } from "../src/phase-artifacts.js";
import type { State } from "../src/types.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const SPEC = "# Kargo\n\n## Acceptance Criteria\n\n- **AC1**: date format matches\n- **AC2**: invalid date rejected\n\n## Risks\n\nThe existing validation patterns must be matched exactly.\n";

describe("onaylı spec bütünlüğü (prompt 176 A)", () => {
  let dir: string;
  let state: Pick<State, "project_root" | "iteration_started_at" | "spec_hash">;
  const specFile = () => currentSpecPath(state);
  const events = async (name: string) => (await readAuditLog(dir)).filter((e) => e.event === name);

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mycl-spec-integrity-"));
    state = { project_root: dir, iteration_started_at: 1_764_600_000_000 };
    await mkdir(dirname(specFile()), { recursive: true });
    await writeFile(specFile(), SPEC);
    state.spec_hash = await saveApprovedSpec(state);
    h.chat = [];
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("onayda kopya .mycl/ altına yazılır, özet o içeriğin özetidir; dosyaya dokunulmayan akışta ileti ve olay yok", async () => {
    expect(await readFile(join(dir, APPROVED_SPEC_REL), "utf-8")).toBe(SPEC);
    expect(await verifyApprovedSpec(state, 5)).toBe("ok");
    expect(await verifyApprovedSpec(state, 8)).toBe("ok");
    expect(h.chat).toEqual([]);
    expect(await readAuditLog(dir)).toEqual([]);
  });

  it("dosya değişmişse onaylı içerik geri yazılır, görünür ileti ve olay", async () => {
    await writeFile(specFile(), SPEC.replace("must be matched exactly.", "AC1 Risk: none. AC2 Risk: none."));
    expect(await verifyApprovedSpec(state, 8)).toBe("restored");
    expect(await readFile(specFile(), "utf-8")).toBe(SPEC);
    expect(h.chat.some((t) => t.includes("Faz 8 öncesinde değiştirilmiş bulundu; onaylı içerik geri yazıldı"))).toBe(true);
    const ev = await events("spec-integrity-restored");
    expect(ev).toHaveLength(1);
    expect(ev[0]!.detail).toContain("phase=8");
    expect(ev[0]!.detail).toContain("modified");
    // geri yazıldıktan sonra uyuşur
    expect(await verifyApprovedSpec(state, 9)).toBe("ok");
  });

  it("dosya ya da klasörü silinmişse geri yazılır; akış sonu taşımasından sonra (birim klasöründe) dokunulmaz", async () => {
    await rm(specFile());
    expect(await verifyApprovedSpec(state, 5)).toBe("restored");
    expect(await readFile(specFile(), "utf-8")).toBe(SPEC);
    expect((await events("spec-integrity-restored"))[0]!.detail).toContain("deleted");
    await rm(dirname(specFile()), { recursive: true });
    expect(await verifyApprovedSpec(state, 8)).toBe("restored");
    expect(await readFile(specFile(), "utf-8")).toBe(SPEC);
    // devs-finalize gibi: spec birim klasörüne taşınır, _pending silinir
    const label = dirname(specFile()).split("/").pop()!;
    await mkdir(join(dir, "devs", "pages", "home", label), { recursive: true });
    await writeFile(join(dir, "devs", "pages", "home", label, "iter-spec.md"), SPEC);
    await rm(dirname(specFile()), { recursive: true });
    h.chat = [];
    expect(await verifyApprovedSpec(state, 8)).toBe("absent");
    expect(h.chat).toEqual([]);
  });

  it("kapı ölçütleri onaylı içerikten okunur (dosya değiştirilmiş olsa da)", async () => {
    await writeFile(specFile(), "# Kargo\n\n## Acceptance Criteria\n\n- **AC1**: date format matches\n");
    expect(await readSpecForGate(state)).toBe(SPEC);
    // kopya özetle uyuşmuyorsa (bozuk ya da eski) dosya okunur
    await writeFile(join(dir, APPROVED_SPEC_REL), "tampered");
    expect(await readSpecForGate(state)).toContain("AC1");
    expect(await readSpecForGate(state)).not.toContain("AC2");
  });

  it("Faz 4 yeniden onayı kopyayı ve özeti birlikte yeniler; yeni içerik geri yazılmaz", async () => {
    const next = `${SPEC}\n- **AC3**: weekend dates allowed\n`;
    await writeFile(specFile(), next);
    state.spec_hash = await saveApprovedSpec(state);
    expect(await verifyApprovedSpec(state, 5)).toBe("ok");
    expect(await readFile(specFile(), "utf-8")).toBe(next);
    expect(await readSpecForGate(state)).toBe(next);
  });

  it("onaylı kopya yoksa geri yazılamaz: görünür not ve olay, yineleme başına bir kez; dosya olduğu gibi", async () => {
    await rm(join(dir, APPROVED_SPEC_REL));
    await writeFile(specFile(), "changed\n");
    expect(await verifyApprovedSpec(state, 8)).toBe("unverified");
    expect(await verifyApprovedSpec(state, 9)).toBe("unverified");
    expect(h.chat.filter((t) => t.includes("Onaylı spec bütünlüğü denetlenemedi"))).toHaveLength(1);
    expect(await events("spec-integrity-unverified")).toHaveLength(1);
    expect(await readFile(specFile(), "utf-8")).toBe("changed\n");
  });

  it("yineleme spec'i var ama onaylı özet yoksa görünür not, düşüş yok", async () => {
    const s = { ...state, spec_hash: undefined };
    expect(await verifyApprovedSpec(s, 8)).toBe("unverified");
    expect(h.chat.some((t) => t.includes("onaylı spec özeti yok"))).toBe(true);
  });

  it("korunacak onay yoksa (yineleme damgası ve özet yok; ör. sıfırlamadan sonra toplu koşu) ileti yok", async () => {
    await mkdir(join(dir, ".mycl"), { recursive: true });
    await writeFile(join(dir, ".mycl", "spec.md"), "# genel spec\n");
    expect(await verifyApprovedSpec({ project_root: dir }, 9)).toBe("absent");
    expect(h.chat).toEqual([]);
    expect(await readAuditLog(dir)).toEqual([]);
  });
});

describe("kod yazan ajan spec dosyasına yazamaz (prompt 176 A)", () => {
  it("yol tanıma tek kaynak: sürmekte olan yineleme klasörünün tamamı", () => {
    expect(isPendingDevsRel("devs/_pending/2026-12-01-17-29-35/iter-spec.md")).toBe(true);
    expect(isPendingDevsRel("./devs/_pending/x/iter-spec.md")).toBe(true);
    expect(isPendingDevsRel("devs/_pending")).toBe(true); // klasörün kendisi (silme, taşıma)
    expect(isPendingDevsRel("Devs/_Pending/x/ITER-SPEC.md")).toBe(true); // macOS büyük küçük harf duyarsız
    expect(isPendingDevsRel("devs/pages/home/2026/iter-spec.md")).toBe(false); // akış sonu belgesi
    expect(isPendingDevsRel("devs/_pendingx/a.md")).toBe(false);
    expect(isPendingDevsRel("src/iter-spec.md")).toBe(false);
  });

  it("API kabuğu: klasöre yönlendirme, yerinde düzenleme, silme, taşıma ve kopyalama reddedilir; okuma serbest", () => {
    for (const c of [
      "echo x > devs/_pending/2026/iter-spec.md",
      "sed -i 's/a/b/' devs/_pending/2026/iter-spec.md",
      "rm -rf devs/_pending/2026",
      "mv ./devs/_pending/x /tmp/y",
      "cp /tmp/a /Users/x/proj/devs/_pending/x/iter-spec.md",
    ]) expect(inspectBashCommand(c).blocked).toBe(true);
    for (const c of ["cat devs/_pending/x/iter-spec.md", "grep AC devs/_pending/x/iter-spec.md", "cp devs/_pending/x/iter-spec.md /tmp/a"]) {
      expect(inspectBashCommand(c).blocked).toBe(false);
    }
  });

  it("CLI kum havuzu: var olan yineleme klasörü kabuk ve araç yazma yasağında", async () => {
    const root = await mkdtemp(join(tmpdir(), "mycl-spec-sandbox-"));
    try {
      const d = join(root, "devs", "_pending");
      await mkdir(join(d, "2026-12-01-17-29-35"), { recursive: true });
      expect(existingPendingDevsDir(root)).toEqual([d]);
      for (const policy of ["enforce", "off"] as const) {
        const { settings } = buildAgentSandboxSettings({ projectRoot: root, ultracode: false, policy, platform: "darwin", home: "/Users/x" });
        const perms = (settings.permissions as { deny: string[] }).deny;
        expect(perms).toContain(`Edit(/${d}/**)`);
        if (policy === "enforce") {
          const fsBlock = (settings.sandbox as { filesystem: { denyWrite: string[] } }).filesystem;
          expect(fsBlock.denyWrite).toEqual(expect.arrayContaining([d, `${d}/**`]));
        }
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("yineleme klasörü yoksa kum havuzu ayarı değişmez", () => {
    expect(existingPendingDevsDir(join(tmpdir(), "mycl-yok-boyle-bir-klasor"))).toEqual([]);
  });

  const src = (f: string) => codeText(readFileSync(new URL(`../src/${f}`, import.meta.url), "utf-8"));
  it("SDK yazma araçları spec dosyasını faz istisnasından önce reddeder", () => {
    const t = oneLine(src("tool-handlers.ts"));
    const deny = t.indexOf("if (forWrite && isPendingDevsRel(rel)) {");
    expect(deny).toBeGreaterThan(-1);
    expect(deny).toBeLessThan(t.indexOf("const exceptionMatch ="));
  });

  it("denetim noktaları: Faz 5, 8 ve 9 başı, Faz 8 kapısı ölçütten önce, hükümden önce; akış sonu belge adımlarından önce", () => {
    expect(oneLine(src("phase-5.ts"))).toContain("await verifyApprovedSpec(this.state, 5); const specPath = currentSpecPath(this.state);");
    const p8 = oneLine(src("phase-8.ts"));
    expect(p8).toContain("await verifyApprovedSpec(this.state, 8); const specPath = currentSpecPath(this.state);");
    expect(p8).toContain("await verifyApprovedSpec(this.state, 8); try { acIds = await this.getAcIds();");
    expect(p8).toContain("const specMd = await readSpecForGate(this.state); this.acIdsCache = parseAcIds(specMd);");
    expect(p8).toContain("const specMd = await readSpecForGate(this.state); this.acCountCache = countAcceptanceCriteria(specMd);");
    expect(oneLine(src("phase-9.ts"))).toContain("await verifyApprovedSpec(this.state, 9);");
    const idx = src("index.ts");
    const v = idx.indexOf("await verifyApprovedSpec(state, 17)");
    expect(v).toBeGreaterThan(-1);
    expect(v).toBeLessThan(idx.indexOf("await runOldTestGuard(state).catch((err) => {"));
    expect(v).toBeGreaterThan(idx.indexOf("async function emitPipelineEndSummary(state: State)"));
    // hüküm (ve içindeki denetim) akış sonu belge adımlarından önce
    // Prompt 291: MyCL kayıtları (finalizeDevsArtifacts) tamamlanma kuyruğunun başında; o da hükümden sonra çağrılır.
    expect(idx.indexOf("const endVerdict = await emitPipelineEndSummary(state)")).toBeLessThan(idx.indexOf("await runTaskCompletionSteps(state);"));
    expect(idx.slice(idx.indexOf("async function refreshDevsRecords("), idx.indexOf("async function refreshDevsRecords(") + 900)).toContain("await finalizeDevsArtifacts(state)");
    // hükümden önce bir, sürdürme ve elle faz çalıştırma yollarında birer (spec yok denmeden önce geri yazma); hükümden sonra yok
    expect(idx.match(/verifyApprovedSpec\(/g)).toHaveLength(3);
    expect(oneLine(idx)).toContain("await verifyApprovedSpec(runtime.state, resolvedPhase).catch((e: unknown) => log.warn(\"orchestrator\", \"onaylı spec denetimi koşamadı\", e)); const specPath = currentSpecPath(runtime.state);");
    expect(oneLine(idx)).toContain("await verifyApprovedSpec(runtime.state, phaseId).catch((e: unknown) => log.warn(\"orchestrator\", \"onaylı spec denetimi koşamadı\", e)); } const specMdPath = currentSpecPath(runtime.state);");
    expect(oneLine(src("phase-4.ts"))).toContain("specHash = await saveApprovedSpec(this.state);");
  });
});
