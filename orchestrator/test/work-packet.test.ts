// Prompt 162: iş paketi — Faz 3 etki analizi dokunulacak var olan dosyaları kesin hesaplar; Faz 8 ve Faz 5 ajanı önce bunları
// okur. Liste yazmayı engellemez: paket dışı yazım istek sonunda yalnız ölçülür. Ayrıca eski birim kayıtlarının onarımı (sayfa
// klasöründeki test dosyası eskiden var olmayan sayfa birimi açıyordu).

import { describe, expect, it } from "vitest";
import { promises as fs, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Phase3Impact, State, WorkPacket } from "../src/types.js";
import { specToMarkdown } from "../src/phase-4.js";
import { computeVerdict } from "../src/harness-verdict.js";
import { codeText, oneLine } from "./helpers/source-text.js";
import {
  buildPhase3Impact,
  readExistingMap,
  repairSpecUnits,
  repairUnitRecords,
  touchedFiles,
  WORK_PACKET_MAX_FILES,
  workPacketCoverage,
  workPacketCoverageEventDetail,
  workPacketDetail,
  workPacketForAgent,
  workPacketOf,
  workPacketOnDisk,
  type ExistingMap,
} from "../src/phase-3.js";

const ITER_TS = new Date("2026-07-03T10:00:00").getTime();
const src = (f: string) => codeText(readFileSync(new URL(`../src/${f}`, import.meta.url), "utf-8"));

async function tmpProject(files: Record<string, string>): Promise<string> {
  const root = await fs.mkdtemp(join(tmpdir(), "work-packet-"));
  for (const [rel, body] of Object.entries(files)) {
    await fs.mkdir(join(root, rel, ".."), { recursive: true });
    await fs.writeFile(join(root, rel), body, "utf-8");
  }
  return root;
}

const meta = (type: string, key: string, files: string[], all: Array<{ type: string; key: string }> = [{ type, key }]) =>
  JSON.stringify({ ts: "x", intent: "i", unit: { type, key }, files, all_units: all });

describe("eski birim kayıtlarının onarımı (saf)", () => {
  it("yalnız eski çözümde olup düzeltilmiş çözümde olmayan kayıt taşınır; öteki dosyalar kaydında kalır", () => {
    const records = new Map<string, Set<string>>([
      ["page:appointments", new Set(["src/pages/A.tsx"])],
      ["page:x.test", new Set(["src/hooks/h.js"])],
      ["page:empty", new Set<string>()],
    ]);
    const legacy = new Map([
      ["src/pages/A.tsx", ["page:a"]],
      ["src/hooks/h.js", ["page:x.test", "page:x"]],
    ]);
    const fixed = new Map([
      ["src/pages/A.tsx", ["page:a"]],
      ["src/hooks/h.js", ["page:x"]],
    ]);
    const r = repairUnitRecords(records, legacy, fixed);
    expect([...r.units.entries()].map(([k, v]) => [k, [...v]])).toEqual([
      ["page:appointments", ["src/pages/A.tsx"]],
      ["page:x", ["src/hooks/h.js"]],
      ["page:empty", []],
    ]);
    expect([...r.moved.entries()].map(([k, v]) => [k, [...v]])).toEqual([["page:x.test", ["page:x"]]]);
    expect(repairSpecUnits(["page:x.test", "page:appointments"], r.moved, new Set(r.units.keys()))).toEqual(["page:x", "page:appointments"]);
    expect(repairSpecUnits(["page:gone"], new Map([["page:gone", new Set(["shared:_shared"])]]), new Set())).toEqual([]);
  });
});

describe("haritaya ortak birim girmez (prompt 179)", () => {
  it("yalnız ortak birime düşen dosya sahte kayıttan çıkar ama `shared:` birimi açılmaz; iter-spec adı da düşer", () => {
    const records = new Map<string, Set<string>>([
      ["page:ghost", new Set(["src/pages/Ghost.test.jsx"])],
      ["page:home", new Set(["src/pages/Home.jsx"])],
    ]);
    const legacy = new Map([
      ["src/pages/Ghost.test.jsx", ["page:ghost"]],
      ["src/pages/Home.jsx", ["page:home"]],
    ]);
    const fixed = new Map([
      ["src/pages/Ghost.test.jsx", ["shared:_shared"]],
      ["src/pages/Home.jsx", ["page:home"]],
    ]);
    const r = repairUnitRecords(records, legacy, fixed);
    expect([...r.units.keys()]).toEqual(["page:home"]);
    expect([...r.units.keys()].some((k) => k.startsWith("shared:"))).toBe(false);
    expect(repairSpecUnits(["page:ghost", "page:home"], r.moved, new Set(r.units.keys()))).toEqual(["page:home"]);
  });
});

describe("harita okuyucu: dört sahte birim kaydı (geçici dizin)", () => {
  it("var olmayan sayfa birimleri gerçek sayfaya taşınır; uç nokta değişmez; ölçüt etiketi düzelir", async () => {
    const root = await tmpProject({
      "src/App.jsx": "import HomePage from './pages/HomePage';\nexport default function App(){ return <Routes><Route path=\"/\" element={<HomePage />} /></Routes>; }",
      "src/pages/HomePage.jsx": "import usePayment from '../hooks/usePayment';\nexport default function HomePage(){ usePayment(); return null; }",
      "src/pages/HomePage.paymentToggle.test.jsx": "import HomePage from './HomePage';\nimport usePayment from '../hooks/usePayment';\ntest('t', () => {});",
      "src/hooks/usePayment.js": "export default function usePayment(){ return 1; }",
      "backend/routes/pay.js": "module.exports = {};",
      "devs/pages/root/2026-01-01-00-00-00/meta.json": meta("page", "root", ["src/pages/HomePage.jsx"]),
      "devs/pages/home-page.payment-toggle/2026-02-01-00-00-00/meta.json": meta(
        "page",
        "home-page.payment-toggle",
        ["src/pages/HomePage.paymentToggle.test.jsx"],
        [
          { type: "page", key: "home-page.payment-toggle" },
          { type: "page", key: "home-page.payment-toggle.test" },
        ],
      ),
      "devs/pages/home-page.payment-toggle/2026-02-01-00-00-00/iter-spec.md": specToMarkdown({
        title: "T",
        scope: "s",
        acceptance_criteria: [{ id: "AC1", statement: "Payment toggle switches the method", then: "card is selected" }],
        out_of_scope: ["x"],
        risks: [{ title: "r", detail: "d" }],
      }),
      "devs/pages/home-page.payment-toggle.test/2026-02-01-00-00-00/meta.json": meta("page", "home-page.payment-toggle.test", ["src/hooks/usePayment.js"]),
      "devs/endpoints/pay/2026-01-01-00-00-00/meta.json": meta("endpoint", "pay", ["backend/routes/pay.js"]),
    });
    let graphCalls = 0;
    const { buildReverseImportGraph } = await import("../src/fix/dep-graph/index.js");
    let once: ReturnType<typeof buildReverseImportGraph> | undefined;
    const map = await readExistingMap({ project_root: root, iteration_started_at: ITER_TS, intent_summary: "payment" } as State, () => {
      graphCalls++;
      return (once ??= buildReverseImportGraph(root));
    });
    expect(map.kind).toBe("ok");
    if (map.kind !== "ok") return;
    expect(map.units).toEqual([
      { name: "page:root", files: ["src/hooks/usePayment.js", "src/pages/HomePage.jsx", "src/pages/HomePage.paymentToggle.test.jsx"] },
      { name: "endpoint:pay", files: ["backend/routes/pay.js"] },
    ]);
    expect(map.criteria.map((c) => c.unit)).toEqual(["page:root"]);
    expect(graphCalls).toBeGreaterThan(0);
    await fs.rm(root, { recursive: true, force: true });
  });
});

const MAP: ExistingMap = {
  kind: "ok",
  units: [
    { name: "page:root", files: ["src/pages/HomePage.jsx", "src/hooks/usePayment.js"] },
    { name: "endpoint:pay", files: ["backend/routes/pay.js"] },
  ],
  criteria: [{ id: "E1", statement: "toggle works", sig: "toggle works", unit: "page:root" }],
  total: 1,
};

function impact(extra: Partial<Phase3Impact> = {}): Phase3Impact {
  return {
    iteration_started_at: ITER_TS,
    map: "ok",
    touched_units: ["page:root", "new:refunds"],
    affected: [],
    indirect_units: ["endpoint:pay"],
    old_tests: ["src/pages/HomePage.paymentToggle.test.jsx"],
    escalate: false,
    touched_files: ["src/hooks/usePayment.js", "src/pages/HomePage.jsx"],
    ...extra,
  };
}

describe("iş paketi (saf)", () => {
  it("dokunulan birimlerin dosyaları haritadan gelir; yeni birimin dosyası yok", () => {
    expect(touchedFiles(MAP, ["page:root", "new:refunds"])).toEqual(["src/hooks/usePayment.js", "src/pages/HomePage.jsx"]);
    const imp = buildPhase3Impact(MAP, { touched_units: ["page:root"], affected: [] }, { indirect_units: [], old_tests: [] }, ITER_TS);
    expect(imp.touched_files).toEqual(["src/hooks/usePayment.js", "src/pages/HomePage.jsx"]);
    expect(buildPhase3Impact({ kind: "none", reason: "r" }, null, { indirect_units: [], old_tests: [] }, ITER_TS).touched_files).toBeUndefined();
  });
  it("tam paket: diskte olmayan dosya düşer; eski testler ve dolaylı birim adları gelir", () => {
    const st = { phase3_impact: impact(), iteration_started_at: ITER_TS };
    expect(workPacketOf(st, (f) => f !== "src/hooks/usePayment.js")).toEqual({
      kind: "ok",
      packet: { files: ["src/pages/HomePage.jsx"], old_tests: ["src/pages/HomePage.paymentToggle.test.jsx"], indirect_units: ["endpoint:pay"] },
    });
  });
  it("boş nedenleri: etki yok, bu yinelemenin değil, harita yok, dokunulan birim yok, dosyaların hiçbiri diskte yok", () => {
    const all = () => true;
    const reason = (st: Pick<State, "phase3_impact" | "iteration_started_at">, onDisk = all) => {
      const r = workPacketOf(st, onDisk);
      return r.kind === "none" ? r.reason : "ok";
    };
    expect(reason({ iteration_started_at: ITER_TS })).toBe("etki analizi yok");
    expect(reason({ phase3_impact: impact(), iteration_started_at: ITER_TS + 1 })).toBe("etki analizi bu yinelemenin değil");
    expect(reason({ phase3_impact: impact({ map: "none" }), iteration_started_at: ITER_TS })).toBe("var olan proje haritası yok");
    expect(reason({ phase3_impact: impact({ touched_files: [] }), iteration_started_at: ITER_TS })).toBe("dokunulan var olan birim yok");
    expect(reason({ phase3_impact: impact({ touched_files: undefined }), iteration_started_at: ITER_TS })).toBe("dokunulan var olan birim yok");
    expect(reason({ phase3_impact: impact(), iteration_started_at: ITER_TS }, () => false)).toBe("dokunulan birimlerin dosyalarının hiçbiri diskte yok");
  });
  it("disk denetimi (geçici dizin): yalnız diskte olan dosyalar", async () => {
    const root = await tmpProject({ "src/pages/HomePage.jsx": "x" });
    const r = await workPacketOnDisk({ project_root: root, phase3_impact: impact(), iteration_started_at: ITER_TS });
    expect(r.kind === "ok" && r.packet.files).toEqual(["src/pages/HomePage.jsx"]);
    await fs.rm(root, { recursive: true, force: true });
  });
});

describe("iş paketi metni ve ileti kablolaması", () => {
  const packet: WorkPacket = { files: ["src/pages/HomePage.jsx"], old_tests: [], indirect_units: ["endpoint:pay"] };
  it("paket yoksa ya da bu yinelemenin değilse boş (ileti bugünküyle birebir)", () => {
    expect(workPacketForAgent({ iteration_started_at: ITER_TS })).toBe("");
    expect(workPacketForAgent({ phase3_impact: impact(), iteration_started_at: ITER_TS })).toBe("");
    expect(workPacketForAgent({ phase3_impact: impact({ work_packet: packet }), iteration_started_at: ITER_TS + 1 })).toBe("");
  });
  it("grafik kurulamadıysa eski testler ve dolaylı birimler 'hesaplanamadı' (yok değil)", () => {
    const r = workPacketOf({ phase3_impact: impact({ old_tests: null, indirect_units: null }), iteration_started_at: ITER_TS }, () => true);
    expect(r.kind === "ok" && r.packet.old_tests).toBeNull();
    if (r.kind !== "ok") return;
    expect(workPacketDetail(r.packet)).toBe("files=2 old_tests=? indirect_units=? | src/hooks/usePayment.js, src/pages/HomePage.jsx");
    const t = workPacketForAgent({ phase3_impact: impact({ work_packet: r.packet }), iteration_started_at: ITER_TS });
    expect(t).toContain("Old tests covering them (importers and E2E tests): could not be computed (dependency graph unavailable)");
    expect(t).toContain("Indirectly affected units (names only): could not be computed (dependency graph unavailable)");
    expect(workPacketCoverage(r.packet, [{ path: "src/pages/HomePage.jsx", status: "M" }]).in_packet).toBe(1);
  });
  it("paket varsa bölüm bir kez: dosyalar, eski testler, dolaylı birim adları, talimat", () => {
    const t = workPacketForAgent({ phase3_impact: impact({ work_packet: packet }), iteration_started_at: ITER_TS });
    expect(t.split("## Work packet").length - 1).toBe(1);
    expect(t).toContain("Read these existing files first");
    expect(t).toContain("\n- src/pages/HomePage.jsx\n");
    expect(t).toContain("Old tests covering them (importers and E2E tests): none");
    expect(t).toContain("Indirectly affected units (names only): endpoint:pay");
    expect(t).toContain("Open other project files only to understand what one of these files imports.");
    expect(t).toContain("This list may be incomplete");
    expect(t).toContain("say in your final report which file and why. New files are free.");
    const many = Array.from({ length: WORK_PACKET_MAX_FILES + 3 }, (_, i) => `src/f${i}.js`);
    const big = workPacketForAgent({ phase3_impact: impact({ work_packet: { ...packet, files: many } }), iteration_started_at: ITER_TS });
    expect(big).toContain("(+3 more files of the same units, not listed)");
    expect(big).not.toContain(`src/f${WORK_PACKET_MAX_FILES}.js`);
  });
  // Prompt 180: Faz 5 ve Faz 8 iş paketini tek işlevden alır (`agentFileListSection`: mühürlü yapı planı yoksa iş paketi birebir).
  it("Faz 8: düzeltme kipi dışında, davranış onayı notundan sonra, kod haritasından önce; Faz 5: rötuş kipinde yok", () => {
    const p8 = src("phase-8.ts");
    const add = p8.indexOf("initialMessage += (this.isFixMode ? \"\" : await agentFileListSection(this.state)) + (await supersededVerifyContext(this.state));"); // prompt 291
    expect(add).toBeGreaterThan(p8.indexOf('(this.state.pending_behavior_consent_note ?? "");'));
    expect(add).toBeLessThan(p8.indexOf("systemPrompt += CODE_MAP_REPORT_INSTRUCTION;"));
    expect(p8.split("agentFileListSection(").length - 1).toBe(1);
    expect(p8).not.toContain("workPacketForAgent(");
    const p5 = oneLine(src("phase-5.ts"));
    const tweak = p5.indexOf("? `UI tweak requested:");
    const fresh = p5.indexOf(": `Begin Phase 5: build the UI.");
    expect(tweak).toBeGreaterThan(0);
    // Prompt 182: Faz 5 kendi yazma denetimini verir (planın yalnız kendi payı); Faz 8 planın tamamını alır.
    expect(p5).toContain('const fileListSection = isTweakMode ? "" : await agentFileListSection(this.state, { phase5Writable: (rel) => isWriteAllowedRel(rel, toolCtx) });');
    expect(p5.indexOf("${fileListSection}`;")).toBeGreaterThan(fresh);
    expect(p5.split("agentFileListSection(").length - 1).toBe(1);
    expect(p5).not.toContain("workPacketForAgent(");
    expect(fresh).toBeGreaterThan(tweak);
  });
});

describe("ölçüm olayları (kapı değil)", () => {
  const packet: WorkPacket = { files: ["src/pages/HomePage.jsx"], old_tests: ["src/pages/HomePage.test.jsx"], indirect_units: [] };
  it("kapsama: pakette, yeni, dışarıda; MyCL ve kaynak olmayan dizinler sayılmaz", () => {
    const c = workPacketCoverage(packet, [
      { path: "src/pages/HomePage.jsx", status: "M" },
      { path: "src/pages/HomePage.test.jsx", status: "M" },
      { path: "src/lib/new.js", status: "A" },
      { path: "src/lib/old.js", status: "M" },
      { path: "src/lib/gone.js", status: "D" },
      { path: ".mycl/state.json", status: "M" },
      { path: "node_modules/x/index.js", status: "M" },
    ]);
    expect(c).toEqual({ changed: 5, in_packet: 2, new: 1, outside: ["src/lib/gone.js", "src/lib/old.js"] });
    expect(workPacketDetail(packet)).toBe("files=1 old_tests=1 indirect_units=0 | src/pages/HomePage.jsx");
  });
  it("paket yoksa olay yok; ölçülemediyse neden; ayrıntı biçimi", () => {
    const changes = [{ path: "src/lib/old.js", status: "M" as const }];
    expect(workPacketCoverageEventDetail({ phase3_impact: impact(), iteration_started_at: ITER_TS }, { changes })).toBeNull();
    expect(workPacketCoverageEventDetail({ phase3_impact: impact({ work_packet: packet }), iteration_started_at: ITER_TS + 1 }, { changes })).toBeNull();
    const st = { phase3_impact: impact({ work_packet: packet }), iteration_started_at: ITER_TS };
    expect(workPacketCoverageEventDetail(st, { changes })).toBe("changed=1 in_packet=0 new=0 outside=1 | outside: src/lib/old.js");
    expect(workPacketCoverageEventDetail(st, { reason: "istek tabanı yok" })).toBe("unmeasured | istek tabanı yok");
    expect(workPacketCoverageEventDetail(st, null)).toBe("unmeasured | fark ölçülemedi");
  });
  it("olaylar hükmü değiştirmez", () => {
    const complete = { ts: 1, phase: 17 as const, event: "phase-17-complete", caller: "mycl-orchestrator" as const };
    const extra = ["work-packet", "work-packet-none", "work-packet-coverage"].map((event, i) => ({
      ts: 2 + i,
      phase: (event === "work-packet-coverage" ? 17 : 3) as 3 | 17,
      event,
      caller: "mycl-orchestrator" as const,
      detail: "x",
    }));
    expect(computeVerdict([complete, ...extra]).verdict).toBe(computeVerdict([complete]).verdict);
  });
  it("kablolama: paket olayı etki kaydından sonra yalnız Devam ile; kapsama emniyetten sonra, hükümden önce", () => {
    const idx = src("index.ts");
    const impactEv = idx.indexOf('event: "phase-3-impact",');
    const wp = idx.indexOf('event: packet.kind === "ok" ? "work-packet" : "work-packet-none",');
    expect(wp).toBeGreaterThan(impactEv);
    expect(idx).toContain('decision === "continue" ? await workPacketOnDisk(cur)');
    const guard = idx.indexOf("const integrity = await runRequestIntegrityGuard(state).catch((err) => {");
    const cov = idx.indexOf("await recordWorkPacketCoverage(state, integrity);");
    expect(cov).toBeGreaterThan(guard);
    expect(cov).toBeLessThan(idx.indexOf("const allEvents = await readAuditLog(state.project_root);"));
  });
});
