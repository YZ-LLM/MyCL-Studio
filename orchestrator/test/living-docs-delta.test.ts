// Prompt 250 (deneme 272): yaşayan döküman her istekte baştan yazılıyordu (19,7 bin çıktı jetonu, ~86 sn; istek küçük bir arama
// kutusuydu). Önceki döküman varken ajan yalnız etkilenen `## ` bölümlerini döndürür, MyCL yerine yazar; öteki bölümler bayt bayt
// kalır. Bilinmeyen bölümde ya da önceki döküman yokken görünür satırla tam üretim. Sahte ajan, geçici klasör; gerçek model yok.

import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  replies: [] as string[],
  systems: [] as string[],
  chat: [] as string[],
  changed: ["src/search.js"] as string[] | null,
}));
vi.mock("../src/cli-run.js", async (orig) => ({
  ...(await orig<typeof import("../src/cli-run.js")>()),
  runClaudeCli: vi.fn(async (opts: { systemPrompt: string }) => {
    h.systems.push(opts.systemPrompt);
    return { ok: true, text: h.replies.shift() ?? "", toolUses: [], turns: 1 };
  }),
}));
vi.mock("../src/ipc.js", async (orig) => ({
  ...(await orig<typeof import("../src/ipc.js")>()),
  emitChatMessage: vi.fn((_r: string, t: string) => void h.chat.push(t)),
  emitClaudeStream: vi.fn(),
  emitTechDoc: vi.fn(),
  emitPhaseRunning: vi.fn(),
  emitPhaseIdle: vi.fn(),
}));
vi.mock("../src/config.js", async (orig) => ({
  ...(await orig<typeof import("../src/config.js")>()),
  backendForRole: vi.fn(() => "cli"),
  effortBaseForModel: vi.fn(() => "medium"),
}));
vi.mock("../src/model-catalog.js", async (orig) => ({
  ...(await orig<typeof import("../src/model-catalog.js")>()),
  resolveKnownModel: vi.fn(() => ({ model: "m" })),
  selectEffortForTask: vi.fn(() => "low"),
}));
vi.mock("../src/fix/scope.js", async (orig) => ({
  ...(await orig<typeof import("../src/fix/scope.js")>()),
  requestChangedFiles: vi.fn(async () => h.changed),
}));
vi.mock("../src/public-dir.js", async (orig) => ({
  ...(await orig<typeof import("../src/public-dir.js")>()),
  resolvePublicDir: vi.fn(async () => ({ rel: "public" })),
}));

import {
  applyLivingDocsDelta,
  deltaReadiness,
  mergeDocSections,
  splitDocSections,
  updateLivingDocs,
  type ExistingLivingDocs,
} from "../src/living-docs.js";

const FEATURES = "# Features\n\n## Notes\n\n- Where: /notes\n- keep me  exactly\n\n## Search\n\n- Where: /notes\n- old search\n";
const TECH = "> Son güncelleme: 2026-01-01\n\n## Mimari\n\neski mimari\n\n## Arama\n\neski arama\n";
const GUIDE_TR = "# Kılavuz\n\n## Nasıl: not ekle\n\nadımlar\n\n## Nasıl: ara\n\neski\n";
const GUIDE_EN = "# Guide\n\n## How to: add a note\n\nsteps\n\n## How to: search\n\nold\n";
const HELP = [{ route: "/notes", title_tr: "Notlar", title_en: "Notes", body_tr: "eski", body_en: "old", updated_at: "2026-01-01" }];

function project(withDocs: boolean): string {
  const root = mkdtempSync(join(tmpdir(), "mycl-ld-delta-"));
  mkdirSync(join(root, ".mycl"), { recursive: true });
  if (withDocs) {
    writeFileSync(join(root, ".mycl/features.md"), FEATURES);
    writeFileSync(join(root, ".mycl/tech-doc.md"), TECH);
    writeFileSync(join(root, ".mycl/user-guide.md"), GUIDE_TR);
    writeFileSync(join(root, ".mycl/user-guide.en.md"), GUIDE_EN);
    writeFileSync(join(root, ".mycl/help-pages.json"), JSON.stringify(HELP));
  }
  return root;
}
const state = (root: string) => ({ project_root: root, intent_summary: "arama kutusu", skip_ui_phases: false, current_phase: 17 }) as never;
const config = { selected_models: { main: "m" }, api_keys: {} } as never;
const read = (root: string, rel: string) => readFileSync(join(root, rel), "utf-8");
const docsDetail = (root: string): string =>
  read(root, ".mycl/audit.log")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as { event: string; detail?: string })
    .filter((e) => e.event === "living-docs-update")
    .map((e) => e.detail ?? "")
    .join("|");

const DELTA = JSON.stringify({
  kind: "docs",
  mode: "delta",
  features_md: [{ heading: "## Search", body: "- Where: /notes\n- new search box" }],
  tech_doc_md: [{ heading: "## Arama", body: "yeni arama" }],
  user_guide_tr_md: [{ heading: "## Nasıl: ara", body: "yeni adımlar" }],
  user_guide_en_md: [{ heading: "## How to: search", body: "new steps" }],
  help_pages: [{ route: "/notes", title_tr: "Notlar", title_en: "Notes", body_tr: "yeni", body_en: "new" }],
  adr_decisions: [],
});
const FULL = JSON.stringify({
  kind: "docs",
  features_md: "# Features\n\n## Notes\n\n- Where: /notes\n",
  user_guide_tr_md: "## Nasıl: not ekle\n\nx\n",
  user_guide_en_md: "## How to: add a note\n\nx\n",
  tech_doc_md: "## Mimari\n\ntam\n",
  help_pages: [],
  adr_decisions: [],
});

beforeEach(() => {
  h.replies = [];
  h.systems = [];
  h.chat = [];
  h.changed = ["src/search.js"];
});

describe("bölüm birleştirme (saf)", () => {
  it("değişmeyen bölüm ve giriş metni bayt bayt kalır; yeni bölüm sona, silinen çıkar", () => {
    const r = mergeDocSections(FEATURES, [
      { heading: "## Search", body: "new" },
      { heading: "## Export", body: "added", new: true },
    ]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.text.startsWith("# Features\n\n## Notes\n\n- Where: /notes\n- keep me  exactly\n\n## Search\n\nnew\n\n## Export\n\nadded\n")).toBe(true);
    const rm = mergeDocSections(FEATURES, [{ heading: "## Search", remove: true }]);
    expect(rm.ok && rm.text).toBe("# Features\n\n## Notes\n\n- Where: /notes\n- keep me  exactly\n");
  });
  it("bilinmeyen başlık `new` işaretsizse hata; kod çiti içindeki `## ` başlık sayılmaz", () => {
    expect(mergeDocSections(FEATURES, [{ heading: "## Zzz", body: "x" }])).toEqual({ ok: false, error: "bilinmeyen bölüm (## Zzz)" });
    expect(splitDocSections("## A\n```\n## not a heading\n```\n## B\n").sections.map((s) => s.heading)).toEqual(["## A", "## B"]);
  });
  it("iki dil eşit güncellenmezse fark reddedilir", () => {
    const existing: ExistingLivingDocs = { features: FEATURES, guideTr: GUIDE_TR, guideEn: GUIDE_EN, techDoc: "## Mimari\n\nx\n", helpPages: HELP };
    const r = applyLivingDocsDelta(
      existing,
      { features: [], guideTr: [{ heading: "## Nasıl: ara", body: "y" }], guideEn: [], techDoc: [], helpPagesRaw: [], helpRemoved: [], adr: [] },
      true,
    );
    expect(r).toEqual({ ok: false, error: "kılavuzun iki dili eşit güncellenmedi (TR 1, EN 0)" });
  });
  it("hazırlık: önceki döküman, iki dil ve değişen dosyalar yoksa tam üretimin nedeni", () => {
    const ok: ExistingLivingDocs = { features: FEATURES, guideTr: GUIDE_TR, guideEn: GUIDE_EN, techDoc: "## Mimari\n\nx\n", helpPages: HELP };
    expect(deltaReadiness(ok, ["a.js"], true)).toBeNull();
    expect(deltaReadiness({ ...ok, features: "(none yet)" }, ["a.js"], true)).toBe("önceki özellik listesi yok");
    expect(deltaReadiness({ ...ok, guideEn: "(none yet)" }, ["a.js"], true)).toBe("kılavuzun iki dilinden biri yok");
    expect(deltaReadiness(ok, null, true)).toBe("bu istekte değişen dosyalar bilinmiyor");
    expect(deltaReadiness({ ...ok, features: "no headings" }, ["a.js"], true)).toBe("features.md bölümlere ayrılamadı (## başlığı yok)");
  });
});

describe("updateLivingDocs fark kipi (sahte ajan, geçici klasör)", () => {
  it("fark yerine yazılır: dokunulmayan bölümler aynı, iki dil ve yardım sayfası güncel, tek ajan çağrısı, kayıtta mode=delta", async () => {
    const root = project(true);
    h.replies = [DELTA];
    expect(await updateLivingDocs(state(root), config, { delta: true })).toBe("written");
    expect(h.systems).toHaveLength(1);
    expect(h.systems[0]).toContain("DELTA MODE");
    expect(h.systems[0]).toContain("  - src/search.js");
    expect(read(root, ".mycl/features.md")).toBe("# Features\n\n## Notes\n\n- Where: /notes\n- keep me  exactly\n\n## Search\n\n- Where: /notes\n- new search box\n");
    expect(read(root, ".mycl/user-guide.md")).toContain("## Nasıl: not ekle\n\nadımlar\n\n## Nasıl: ara\n\nyeni adımlar\n");
    expect(read(root, ".mycl/user-guide.en.md")).toContain("## How to: add a note\n\nsteps\n\n## How to: search\n\nnew steps\n");
    expect(read(root, "docs/user-guide.md")).toContain("new steps");
    expect(read(root, ".mycl/tech-doc.md")).toMatch(/^> Son güncelleme: \d{4}-\d{2}-\d{2}\n\n## Mimari\n\neski mimari\n\n## Arama\n\nyeni arama\n$/);
    const help = JSON.parse(read(root, ".mycl/help-pages.json"));
    expect(help.map((p: { route: string; body_en: string }) => [p.route, p.body_en])).toEqual([["/notes", "new"]]);
    expect(docsDetail(root)).toMatch(/^mode=delta sections=5 ms=\d+ tools=none$/);
    expect(h.chat.some((t) => t.includes("yalnız değişen 5 bölüm"))).toBe(true);
  });
  it("bilinmeyen bölümde görünür hata ve aynı istekte tam üretim; kayıtta mode=full", async () => {
    const root = project(true);
    h.replies = [DELTA.replace('"## Search"', '"## Arama kutusu"'), FULL];
    expect(await updateLivingDocs(state(root), config, { delta: true })).toBe("written");
    expect(h.systems).toHaveLength(2);
    expect(h.systems[1]).not.toContain("DELTA MODE");
    expect(h.chat.some((t) => t.includes("bilinmeyen bölüm (## Arama kutusu)") && t.includes("baştan üretiliyor"))).toBe(true);
    expect(read(root, ".mycl/features.md")).toBe("# Features\n\n## Notes\n\n- Where: /notes\n");
    expect(docsDetail(root)).toMatch(/^mode=full ms=\d+ tools=none$/);
  });
  it("önceki döküman yokken görünür satırla tam üretim (ilk kurulum bugünkü gibi)", async () => {
    const root = project(false);
    h.replies = [FULL];
    expect(await updateLivingDocs(state(root), config, { delta: true })).toBe("written");
    expect(h.systems).toHaveLength(1);
    expect(h.systems[0]).not.toContain("DELTA MODE");
    expect(h.chat).toContain("ℹ️ Döküman bu istekte baştan üretiliyor: önceki özellik listesi yok.");
    expect(existsSync(join(root, ".mycl/user-guide.en.md"))).toBe(true);
  });
  it("fark istenmeyen çağrı (ilk açılış ve öteki tetikler) bugünkü tam üretim, satır yok", async () => {
    const root = project(true);
    h.replies = [FULL];
    expect(await updateLivingDocs(state(root), config)).toBe("written");
    expect(h.systems[0]).not.toContain("DELTA MODE");
    expect(h.chat.some((t) => t.includes("baştan üretiliyor"))).toBe(false);
  });
});
