// Prompt 293 (deneme 316, kitaplik-303), iki bulgu:
// (a) Kaldırılmış özellik (üye araması, gecikme gösterimi) sonraki isteğin netleştirme sorusuna ve şartnamesine "var olan
//     davranış" olarak girdi: Faz 1'e güncel özellik listesi seçilmeden ve 500 karakterde kesilerek, geçmiş istek metinleri
//     ise ham gidiyordu.
// (b) 5 → 3 gün isteğinde etki sorusu çıktı: önceki isteğin "eski testler 5 güne göre güncellenir" ölçütünü Faz 3 modeli
//     istenmemiş saydı; `requested` tanımı eski değeri sabitleyen ölçütü kapsamıyordu.
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildRelevantFeatureDigest,
  isPastRequestChunk,
  readCurrentFeatures,
  renderCurrentFeatures,
} from "../src/relevance/injectors.js";
import { renderExistingMapForAgent, renderMapWithCurrentFeatures, type ExistingMap } from "../src/phase-3.js";
import type { MyclConfig } from "../src/config.js";
import type { State } from "../src/types.js";
import { codeText, oneLine } from "./helpers/source-text.js";

let root: string;
const state = (): State => ({ project_root: root }) as State;
const LONG = `## Loans page\n${"Borrow and return books. ".repeat(200)}\nNo overdue marker (removed).\n`;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "p293-"));
});
afterEach(async () => rm(root, { recursive: true, force: true }));

describe("güncel özellik listesi seçimsiz ve kesmeden", () => {
  it("dosya yoksa null; varsa tamamı (500 karakterden sonraki 'removed' satırı dahil)", async () => {
    expect(await readCurrentFeatures(root)).toBeNull();
    await mkdir(join(root, ".mycl"), { recursive: true });
    await writeFile(join(root, ".mycl", "features.md"), LONG, "utf-8");
    const f = await readCurrentFeatures(root);
    expect(f).toContain("No overdue marker (removed).");
    expect(renderCurrentFeatures(f!)).toContain("AUTHORITATIVE current state");
  });
  it("Faz 2 özeti tam listeyi verir; dosya yoksa eski nöbetçi metin", async () => {
    const cfg = {} as MyclConfig;
    expect(await buildRelevantFeatureDigest(cfg, state(), "x")).toBe("(no documented features yet)");
    await mkdir(join(root, ".mycl"), { recursive: true });
    await writeFile(join(root, ".mycl", "features.md"), LONG, "utf-8");
    expect(await buildRelevantFeatureDigest(cfg, state(), "x")).toContain("No overdue marker (removed).");
  });
  it("geçmiş istek metni taşıyan kayıt olayları ayıklanır, ötekiler kalır", () => {
    const a = (event: string, source: "audit" | "spec" = "audit") => ({ source, metadata: { event } });
    for (const e of ["iteration-5-start", "phase-1-intent-approve", "phase-2-precision-complete", "phase-4-spec-approve", "work-piece-start", "spec-block", "chat-converted-to-new-work", "ui-tweak-request"])
      expect(isPastRequestChunk(a(e))).toBe(true);
    expect(isPastRequestChunk(a("tdd-green"))).toBe(false);
    expect(isPastRequestChunk(a("iteration-5-start", "spec"))).toBe(false);
  });
  it("Faz 1 çağrısı güncel listeyi ister; Faz 0 istemez (davranış aynı)", () => {
    const p1 = oneLine(codeText(readFileSync(new URL("../src/phase-1.ts", import.meta.url), "utf-8")));
    expect(p1).toContain("{ currentState: true }");
    const p0 = oneLine(codeText(readFileSync(new URL("../src/phase-0.ts", import.meta.url), "utf-8")));
    expect(p0).not.toContain("currentState");
  });
  it("Faz 1 ve 2 şablonu güncel listeyi tek kaynak sayar", () => {
    const t1 = oneLine(readFileSync(new URL("../../assets/templates/phase-01-intent.md", import.meta.url), "utf-8"));
    expect(t1).toContain("The current feature list wins over older traces.");
    const t2 = oneLine(readFileSync(new URL("../../assets/templates/phase-02-precision.md", import.meta.url), "utf-8"));
    expect(t2).toContain("The list is the AUTHORITATIVE current state");
  });
});

describe("Faz 3 haritası güncel listeyle", () => {
  const MAP: ExistingMap = {
    kind: "ok",
    units: [],
    criteria: [{ id: "E9", statement: "Üyeler sayfasında arama kutusu bulunur", sig: "x" }],
    total: 1,
  };
  it("liste varsa haritaya eklenir ve eskimiş ölçüt kuralı yazılır; harita metni aynen içinde", () => {
    const out = renderMapWithCurrentFeatures(MAP, "## Members page\nThere is no search.");
    expect(out).toContain(renderExistingMapForAgent(MAP));
    expect(out).toContain("There is no search.");
    expect(out).toContain("EXPLICITLY says was removed or no longer exists is OBSOLETE");
    expect(out).toContain("A criterion this list simply does not mention is NOT obsolete");
  });
  it("davranış regresyonu: liste yoksa ya da harita boşsa metin eskisiyle aynı", () => {
    expect(renderMapWithCurrentFeatures(MAP, null)).toBe(renderExistingMapForAgent(MAP));
    const none: ExistingMap = { kind: "none", reason: "r" };
    expect(renderMapWithCurrentFeatures(none, "x")).toBe(renderExistingMapForAgent(none));
  });
});

describe("etki sorusu: eski değeri sabitleyen ölçüt istenmiş sayılır", () => {
  it("şema tanımı ve şablon aynı kuralı taşır", () => {
    const p3 = oneLine(codeText(readFileSync(new URL("../src/phase-3.ts", import.meta.url), "utf-8")));
    expect(p3).toContain("Also true for an existing criterion that pins the old state of something the request explicitly changes or removes");
    const t3 = oneLine(readFileSync(new URL("../../assets/templates/phase-03-brief.md", import.meta.url), "utf-8"));
    expect(t3).toContain("Also `true` for an existing criterion that pins the old state of something the request explicitly changes or removes");
    expect(t3).toContain("If anything `breaks` or `changes` without being requested, the user is asked before Phase 4");
  });
});
