// Prompt 289 (deneme 312, kitaplik-303): kaldırma isteğinin bağlı metinleri ve testleri kapsamda; kaldırılan özellik proje
// haritasından düşer; kök sayfanın ("/") yardımı atılmaz; yeni test ve doğrulama dosyaları Faz 10 kalite kuralından da geçer.
// Saf parçalar doğrudan, I/O bağları ve ajan şablonları kaynak metninden sınanır.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codeText, oneLine } from "./helpers/source-text.js";
import { specToMarkdown } from "../src/phase-4.js";
import { buildExistingMap, supersededOf } from "../src/phase-3.js";
import { recordPendingSupersedes, supersedesOf } from "../src/devs-finalize.js";
import { deriveDevsPaths } from "../src/devs-paths.js";
import type { State } from "../src/types.js";
import {
  applyLivingDocsDelta,
  buildDeltaInstruction,
  helpDroppedMessage,
  parseHelpPages,
  parseLivingDocsBlock,
  rootHelpMissing,
  type ExistingLivingDocs,
} from "../src/living-docs.js";
import { NEW_TEST_SCAN_PHASES, scanFilesForSecurity } from "../src/base/mechanical-runner.js";

const src = (f: string) => codeText(readFileSync(new URL(`../src/${f}`, import.meta.url), "utf-8"));
const tpl = (f: string) => oneLine(readFileSync(new URL(`../../assets/templates/${f}`, import.meta.url), "utf-8"));

describe("A — kaldırılan ya da değişen özelliğin metinleri ve testleri sorusuz kapsamda; seçenekler sorunun dilinde", () => {
  it("Faz 2 uyum boyutu: bağlı yardım, kılavuz, yaşayan belge, eski test ve doğrulama dosyası engel sayılmaz", () => {
    const p2 = tpl("phase-02-precision.md");
    expect(p2).toContain("NOT a handicap (never ask about it, never mark it \"out of scope\" or \"left with a known contradiction\")");
    expect(p2).toContain("is part of THIS request's scope and is updated or removed together with the feature, without asking (living docs and help pages are refreshed by MyCL itself");
    expect(p2).toContain("Only a break of ANOTHER behavior the request does not mention is a concern.");
  });
  it("Faz 2 sorusunun iki seçeneği sorunun dilinde (Türkçe: Devam et, Vazgeç); sabit İngilizce seçenek kalmadı", () => {
    const p2 = tpl("phase-02-precision.md");
    expect(p2).toContain('in the SAME language as the question');
    expect(p2).toContain('`["Devam et", "Vazgeç"]`');
    expect(p2).not.toContain('exactly two — `["Continue", "Abandon"]`.');
    expect(oneLine(src("phase-2.ts"))).toContain("Answer labels in the SAME language as the question (Turkish question → Turkish labels).");
    expect(oneLine(src("phase-1.ts"))).toContain("2-4 short option labels, in the SAME language as the question (Turkish question → Turkish labels; prompt 289).");
  });
  it("Faz 4 şartnamesi: bağlı metin ve testler kapsam içi, bilinen çelişkiyle bırakmak yasak", () => {
    const p4 = tpl("phase-04-spec.md");
    expect(p4).toContain("is IN scope, never out of scope.");
    expect(p4).toContain('Never write "left with a known contradiction".');
  });
  it("yaşayan belge fark kipi: kaldırılan özelliğe değinen bölüm, kılavuz görevi ve yardım sayfası etkilenmiş sayılır", () => {
    const existing: ExistingLivingDocs = { features: "# F\n\n## A\n\n- Where: /a\n", guideTr: "", guideEn: "", techDoc: "", helpPages: [] };
    expect(buildDeltaInstruction(existing, ["src/a.js"], true)).toContain("so no document describes a feature that no longer exists.");
  });
});

describe("B — kaldırılan ölçüt sonraki isteklerin var olan davranış haritasında yok", () => {
  const md = (acs: Array<{ id: string; statement: string }>) =>
    specToMarkdown({
      title: "T",
      scope: "s",
      acceptance_criteria: acs.map((a) => ({ ...a, given: "g", when: "w", then: "t" })),
      out_of_scope: ["x"],
      risks: [{ title: "r", detail: "d" }],
    });
  const L1 = "2026-12-16-10-00-00";
  const specs = [{ label: L1, md: md([{ id: "AC1", statement: "Overdue loans are shown in red" }, { id: "AC2", statement: "Loans list shows the due date" }]), units: [] }];
  const statements = (m: ReturnType<typeof buildExistingMap>) => (m.kind === "ok" ? m.criteria.map((c) => c.statement) : []);

  it("supersedes kaydındaki (etiket, AC) haritaya girmez; ötekiler kalır", () => {
    const base = { units: [], specs, edd: [], intent: "", foreign: false };
    expect(statements(buildExistingMap(base)).some((s) => s.includes("Overdue"))).toBe(true);
    const after = statements(buildExistingMap({ ...base, superseded: new Set([`${L1}\u0000AC1`]) }));
    expect(after.some((s) => s.includes("Overdue"))).toBe(false);
    expect(after.some((s) => s.includes("due date"))).toBe(true);
  });
  it("supersededOf: meta.json kaydını anahtarlara çevirir; bozuk giriş atlanır", () => {
    expect(supersededOf({ supersedes: [{ label: L1, ac: "AC1" }, { label: 3, ac: "AC2" }, null, "x"] })).toEqual([`${L1}\u0000AC1`]);
    expect(supersededOf({})).toEqual([]);
    expect(supersededOf(null)).toEqual([]);
  });
  it("istek _pending'de kalsa da kaldırma kayıtlı: etki kararı 'devam' olunca _pending/<ts>/meta.json yazılır", async () => {
    const root = await mkdtemp(join(tmpdir(), "mycl-289-sup-"));
    try {
      const ts = 1797442113433;
      const impact = {
        iteration_started_at: ts,
        map: "ok" as const,
        touched_units: [],
        affected: [
          { id: "E1", effect: "breaks" as const, requested: true, why: "w", statement: "s", sig: "x", sources: [{ label: L1, ac: "AC1" }] },
          { id: "E2", effect: "at_risk" as const, requested: false, why: "w", statement: "s", sig: "y", sources: [{ label: L1, ac: "AC2" }] },
        ],
        indirect_units: [],
        old_tests: [],
        escalate: false,
        decision: "continue" as const,
      };
      const state = { project_root: root, iteration_started_at: ts, phase3_impact: impact } as unknown as State;
      expect(supersedesOf(state)).toEqual([{ label: L1, ac: "AC1" }]);
      await recordPendingSupersedes(state);
      const meta = JSON.parse(await readFile(join(deriveDevsPaths(root, ts).pendingDir, "meta.json"), "utf-8")) as Record<string, unknown>;
      expect(supersededOf(meta)).toEqual([`${L1}\u0000AC1`]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it("etki denetim noktası 'devam' kararında kaydı yazar", () => {
    expect(oneLine(src("index.ts"))).toContain('if (decision === "continue") await recordPendingSupersedes(runtime.state); await saveState(runtime.state);');
    expect(oneLine(src("devs-finalize.ts"))).toContain("const supersedes = supersedesOf(state);");
  });
  it("istek sonu meta.json kaldırılanları yazar; harita her sayılan isteğin meta kaydını okur", () => {
    const fin = oneLine(src("devs-finalize.ts"));
    expect(fin).toContain("return [...specRemovedAcsByLabel(state)].flatMap(([label, acs]) => [...acs].map((ac) => ({ label, ac })));");
    expect(fin.match(/\.\.\.sup,/g)?.length).toBe(2);
    const p3 = oneLine(src("phase-3.ts"));
    expect(p3).toContain("for (const x of supersededOf(meta)) superseded.add(x);");
    expect(p3).toContain("specs, superseded, edd,");
  });
});

describe("C — kök sayfanın yardımı atılmaz; atılan rota görünür; eksik kök yardımı sonraki işte tamamlanır", () => {
  const page = (route: string) => ({ route, title_tr: "a", title_en: "A", body_tr: "b", body_en: "B" });

  it("özellik listesi '/' yazmasa da kök sayfa kabul edilir; listede olmayan öteki rota atılır", () => {
    const r = parseHelpPages([page("/"), page("/books"), page("/yok")], ["/books"]);
    expect(r.map((p) => p.route)).toEqual(["/", "/books"]);
  });
  it("tam kip: atılan rotalar help_dropped içinde", () => {
    const block = JSON.stringify({
      kind: "docs",
      features_md: "# Features\n\n## Books\n\n- Where: /books\n",
      user_guide_tr_md: "# K\n",
      user_guide_en_md: "# G\n",
      tech_doc_md: "## Mimari\n\nx\n",
      help_pages: [page("/"), page("/books"), page("/yok")],
    });
    const parsed = parseLivingDocsBlock(block);
    expect(parsed?.help_pages.map((p) => p.route)).toEqual(["/", "/books"]);
    expect(parsed?.help_dropped).toEqual(["/yok"]);
  });
  it("fark kipi: var olan kök sayfa korunur, özellik listesinden çıkan rota görünür atılır", () => {
    const existing: ExistingLivingDocs = {
      features: "# Features\n\n## Books\n\n- Where: /books\n",
      guideTr: "",
      guideEn: "",
      techDoc: "## Mimari\n\nx\n",
      helpPages: [{ ...page("/"), updated_at: "2026-01-01" }, { ...page("/books"), updated_at: "2026-01-01" }, { ...page("/eski"), updated_at: "2026-01-01" }],
    };
    const r = applyLivingDocsDelta(existing, { features: [], guideTr: [], guideEn: [], techDoc: [], helpPagesRaw: [], helpRemoved: [], adr: [] }, true);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.parsed.help_pages.map((p) => p.route)).toEqual(["/", "/books"]);
    expect(r.parsed.help_dropped).toEqual(["/eski"]);
  });
  it("sohbet satırı atılan rotaları ve sonucunu söyler", () => {
    const m = helpDroppedMessage(["/a", "/b"]);
    expect(m).toContain("2 yardım sayfası");
    expect(m).toContain("/a, /b");
    expect(m).toContain("Yardım düğmesi görünmez");
  });
  it("yardım sayfası olan arayüzlü projede kök sayfa yoksa fark talimatı onu tamamlatır; varsa ya da arayüz yoksa susar", () => {
    const base: ExistingLivingDocs = { features: "# F\n", guideTr: "", guideEn: "", techDoc: "", helpPages: [{ ...page("/books"), updated_at: "x" }] };
    expect(rootHelpMissing(base, true)).toBe(true);
    expect(rootHelpMissing(base, false)).toBe(false);
    expect(rootHelpMissing({ helpPages: [] }, true)).toBe(false);
    expect(rootHelpMissing({ helpPages: [{ ...page("/"), updated_at: "x" }] }, true)).toBe(false);
    expect(buildDeltaInstruction(base, ["src/a.js"], true)).toContain('ALSO add its help page to `help_pages` with route "/"');
    expect(buildDeltaInstruction(base, ["src/a.js"], false)).not.toContain('route "/"');
  });
  it("yaşayan belge yazımı atılan rotaları sessiz bırakmaz", () => {
    const ld = oneLine(src("living-docs.ts"));
    expect(ld).toContain("reportHelpPageGaps(parsed);");
    expect(ld).toContain('emitChatMessage("system", helpDroppedMessage(parsed.help_dropped));');
  });
});

describe("D — MyCL'in yazdığı yeni test ve doğrulama dosyaları Faz 10 kalite kuralından da yazıldığı adımda geçer", () => {
  it("yeni test taraması Faz 10 ve 13'ün dosyaya daraltılabilen semgrep taramalarını koşar (kalite kuralı dahil)", async () => {
    expect(NEW_TEST_SCAN_PHASES).toEqual([10, 13]);
    const dir = await mkdtemp(join(tmpdir(), "mycl-289-"));
    try {
      const cmds: string[] = [];
      await scanFilesForSecurity(
        dir,
        ["tests/e2e/bug-1.spec.ts"],
        async (cmd) => {
          cmds.push(cmd);
          return { code: 0, stdout: '{"results":[],"errors":[]}', stderr: "" };
        },
        NEW_TEST_SCAN_PHASES,
      );
      expect(cmds.some((c) => c.includes("code-quality.yml"))).toBe(true);
      expect(cmds.some((c) => c.startsWith("semgrep --config auto "))).toBe(true);
      // Varsayılan (Faz 13 kapısı ve ötekiler) bugünkü gibi kalite kuralını koşmaz.
      const only13: string[] = [];
      await scanFilesForSecurity(dir, ["a.ts"], async (cmd) => {
        only13.push(cmd);
        return { code: 0, stdout: '{"results":[],"errors":[]}', stderr: "" };
      });
      expect(only13.some((c) => c.includes("code-quality.yml"))).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it("Faz 8 yeni test taraması ve doğrulama dosyası taraması iki fazın kurallarıyla", () => {
    expect(oneLine(src("phase-8.ts"))).toContain("const r = await scanFilesForSecurity(root, files, undefined, NEW_TEST_SCAN_PHASES);");
    expect(oneLine(src("verify-feature.ts"))).toContain("const scan = await scanFilesForSecurity(root, [rel], undefined, NEW_TEST_SCAN_PHASES);");
  });
});
