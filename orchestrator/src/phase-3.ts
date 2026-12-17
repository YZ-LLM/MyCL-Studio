// phase-3 — Engineering Brief (production-schema).
//
// Faz 2'nin enriched intent_summary'sini alır, tag/stakeholder/constraint
// yapısına dökerek `.mycl/brief.md` üretir ve onaylatır.

import { escalatedModelEffort } from "./escalation.js";
import { phaseOutOfScope, requestIdentityOf } from "./resume-decision.js";
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { type AcRecord, findAllIterSpecs, normalizeBehaviorSig, parseAcRecords, priorPhrase, readBehaviorConsent, specRemovalKeys, valueChangedKeys, valueChanges } from "./behavior-consent.js";
import { formatIterationTs } from "./devs-paths.js";
import { readEddProgress, type EddUnitRecord } from "./edd/progress.js";
import { isTestPath } from "./file-classify.js";
import { listOldE2eTests, verifySpecLabel } from "./playwright-setup.js";
import { isExcludedScopePath } from "./git.js";
import { buildReverseImportGraph, getAffected, type DependencyGraph } from "./fix/dep-graph/index.js";
import { resolveUnits, type ResolvedUnit } from "./fix/route-resolver.js";
import { keywordPreFilter } from "./relevance/relevance-engine.js";
import { singleUnitTag, trText } from "./behavior-consent-gate.js";
import { appendAudit, appendDecision } from "./audit.js";
import type { ProductionBackend } from "./base/production-schema-controller.js";
import { createProductionSchemaBackend } from "./base/production-schema-cli-backend.js";
import type { ToolDef } from "./claude-api.js";
import type { MyclConfig } from "./config.js";
import { emitError, emitChatMessage } from "./ipc.js";
import { log } from "./logger.js";
import { approvalCaller } from "./revise-notes.js";
import { substitute } from "./template-engine.js";
import {
  buildConversationContext,
  renderConversationSection,
} from "./conversation-context.js";
import type { PhaseDeps } from "./phase-deps.js";
import { readCurrentFeatures, renderCurrentFeatures } from "./relevance/injectors.js";
import type { Phase3Impact, Phase3ImpactItem, PhaseSpec, State, WorkPacket } from "./types.js";

const TOOL_WRITE_BRIEF: ToolDef = {
  name: "write_brief",
  description:
    "Persist the structured engineering brief — tags, stakeholders, constraints, and the optional pipeline phases this iteration requires.",
  input_schema: {
    type: "object",
    required: [
      "title",
      "summary",
      "tags",
      "stakeholders",
      "constraints",
      "needed_optional_phases",
      "needed_optional_phases_reason",
    ],
    properties: {
      title: { type: "string" },
      summary: { type: "string", description: "1-2 paragraph engineering summary." },
      tags: {
        type: "array",
        items: { type: "string" },
        description: "Canonical lowercase kebab-case tags.",
      },
      stakeholders: { type: "array", items: { type: "string" } },
      constraints: { type: "array", items: { type: "string" } },
      needed_optional_phases: {
        type: "array",
        items: { type: "integer", enum: [5, 6, 7, 8] },
        description:
          "Which OPTIONAL phases this iteration requires. Phases 4 (spec), 6 (UI review, in a project with a UI), 8 (TDD codegen) and 9-17 (risk + quality gates) ALWAYS run; only 5 (UI codegen) and 7 (DB design) can be left out. Pick the minimum set that fulfills the user intent. If the request brings anything new or different that the user will SEE or TYPE in the UI (a new field, column, button, label/text, total, validation message), Phase 5 IS required even when the main work is database or logic; 'DB schema change only' means nothing visible changes. Examples: a tiny UI tweak needs [5]; a DB change the user never sees needs [7]; a DB change shown in a form or list needs [5,7]; a backend logic change with nothing visible needs []; a full feature needs [5,7].",
      },
      needed_optional_phases_reason: {
        type: "string",
        description:
          "1-2 sentences explaining WHY the chosen optional phases are sufficient (and why others are not needed).",
      },
    },
  },
};

const TOOL_APPROVAL: ToolDef = {
  name: "request_brief_approval",
  description: "After brief is saved, summarize in 2-3 sentences and ask for approval.",
  input_schema: {
    type: "object",
    required: ["pitch"],
    properties: { pitch: { type: "string" } },
  },
};

interface BriefData {
  title: string;
  summary: string;
  tags: string[];
  stakeholders: string[];
  constraints: string[];
  needed_optional_phases: number[];
  needed_optional_phases_reason: string;
}

// Prompt 167: gösterilen = uygulanan. Akış yalnız Faz 5 ve 7'yi kapsam dışı bırakabilir (`phaseOutOfScope`); Faz 6 (arayüzlü
// projede) ve Faz 8 her zaman koşar → zorunlu listede (eskiden brif onları "atlanacak" gösterebiliyordu).
const MANDATORY_PHASES = [4, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
const OPTIONAL_PHASE_LABELS: Record<number, string> = {
  5: "Faz 5 — UI Yapımı",
  7: "Faz 7 — Veritabanı Tasarımı",
};
const MANDATORY_PHASE_LABELS: Record<number, string> = {
  4: "Faz 4 — Spec Yazımı",
  6: "Faz 6 — UI İnceleme",
  8: "Faz 8 — TDD Uygulama",
  9: "Faz 9 — Risk İncelemesi",
  10: "Faz 10 — Lint",
  11: "Faz 11 — Sadeleştirme",
  12: "Faz 12 — Performans",
  13: "Faz 13 — Güvenlik",
  14: "Faz 14 — Birim Testler",
  15: "Faz 15 — Entegrasyon Testleri",
  16: "Faz 16 — E2E Testler",
  17: "Faz 17 — Sızma Testi",
};

/**
 * LLM needed_optional_phases'i invalid (duplicate, out-of-range) dönerse
 * dedupe + filter; tüm zorunlu fazları ekle; sıralı dön.
 */
/**
 * SAF (prompt 167): brifte "çalışacak" ve "atlanacak" fazlar — akışın kapsam kuralıyla (`phaseOutOfScope`) aynı kaynak: yalnız
 * Faz 5 ve 7 kapsam dışı kalabilir; arayüzsüz projede Faz 6 sınıflandırıcıyla atlanır (nedeniyle gösterilir).
 */
export function briefPhaseLists(
  optional: number[],
  skipUi: boolean,
): { running: number[]; skipped: Array<{ phase: number; why: string }> } {
  const needed = computeNeededPhases(optional);
  const running = needed.filter((p) => !(skipUi && p === 6));
  const skipped: Array<{ phase: number; why: string }> = [];
  for (const p of [5, 6, 7]) {
    if (p === 6) {
      if (skipUi) skipped.push({ phase: 6, why: "atlanacak — arayüzsüz proje" });
      continue;
    }
    if (phaseOutOfScope(p, needed)) skipped.push({ phase: p, why: "atlanacak" });
  }
  return { running, skipped };
}

export function computeNeededPhases(optional: number[]): number[] {
  // Prompt 167: yalnız 5 ve 7 seçimliktir; 6 ve 8 zorunlu listede (model yine de yazarsa zararsız, tekrar edilmez).
  const validOptional = Array.from(new Set(optional.filter((p) => p === 5 || p === 7)));
  const all = [...MANDATORY_PHASES, ...validOptional];
  return Array.from(new Set(all)).sort((a, b) => a - b);
}

export function briefToMarkdown(b: BriefData, state?: State, impact?: Phase3Impact): string {
  const { running, skipped } = briefPhaseLists(b.needed_optional_phases, state?.skip_ui_phases === true);
  const neededLines = running.map((p) => {
    const label = MANDATORY_PHASE_LABELS[p] ?? OPTIONAL_PHASE_LABELS[p] ?? `Faz ${p}`;
    const mandatory = MANDATORY_PHASES.includes(p) ? " *(zorunlu)*" : "";
    return `- ${label}${mandatory}`;
  });
  const skippedLines = skipped.map((s) => `- ~~${MANDATORY_PHASE_LABELS[s.phase] ?? OPTIONAL_PHASE_LABELS[s.phase]}~~ (${s.why})`);

  return `# ${b.title}

## Summary

${b.summary}

## Tags

${b.tags.map((t) => `- \`${t}\``).join("\n")}

## Stakeholders

${b.stakeholders.map((s) => `- ${s}`).join("\n")}

## Constraints

${b.constraints.map((c) => `- ${c}`).join("\n")}

${impact ? `${impactMarkdown(impact)}\n` : ""}## Bu iterasyonda çalışacak fazlar

${neededLines.join("\n")}

${skippedLines.length > 0 ? `### Atlanacak opsiyonel fazlar\n\n${skippedLines.join("\n")}\n` : ""}
### Gerekçe

${b.needed_optional_phases_reason}
`;
}

// ───────────── Prompt 178 (Ümit'in isteği): Faz 3 etki analizi ─────────────
// İstek, projede var olan neleri bozar ya da değiştirir — kod yazılmadan. Girdi (var olan birimler ve kabul ölçütleri) ve
// genişletme (bağımlılık grafiği) KESİN hesaplanır; yalnız "bu istek şu ölçütü bozar mı, değiştirir mi, riske atar mı" hükmü
// ajanındır ve yalnız verilen kimliklerden seçilebilir. Yükseltme kuralı (`impactEscalation`) kesin; soru Faz 3 ile Faz 4
// arasındaki denetim noktasında (`index.ts`, davranış onayı kapısının soru yolu).

/** En çok bu kadar var olan ölçüt ajana verilir; fazlası istek metnine göre kesin ön süzmeyle seçilir (model puanlaması yok). */
export const IMPACT_MAP_MAX = 60;
const IMPACT_EFFECTS = ["breaks", "changes", "at_risk"] as const;
type ImpactEffect = (typeof IMPACT_EFFECTS)[number];

export interface ExistingUnit {
  /** `page:<ad>`, `endpoint:<ad>`, `table:<ad>` (birim kaydındaki tür ve ad). */
  name: string;
  files: string[];
}
export interface ExistingCriterion {
  /** E1…En — yalnız bu Faz 3 çağrısına özel, girdi aynıysa aynı. */
  id: string;
  statement: string;
  /** Önceki ölçütün imzası (`normalizeBehaviorSig`); yabancı projede davranış zemini satırının imzası. */
  sig: string;
  unit?: string;
  /** Prompt 287: ölçütün geçtiği önceki istekler (etiket ve AC kimliği), eskiden yeniye. */
  sources?: Array<{ label: string; ac: string }>;
}
export type ExistingMap =
  | { kind: "none"; reason: string }
  | { kind: "ok"; units: ExistingUnit[]; criteria: ExistingCriterion[]; total: number };

/** Kesin harita girdisi (I/O'dan bağımsız, sınanabilir). */
export interface ExistingMapInput {
  units: ExistingUnit[];
  /** Bu istekten önceki iter-spec'ler: etiket (YYYY-MM-DD-HH-MM-SS), içerik, ait olduğu birimler. */
  specs: Array<{ label: string; md: string; units: string[] }>;
  /** Prompt 289: sonraki bir isteğin kaldırdığı ya da değiştirdiği ölçütler ("<etiket>\u0000<AC>"); haritaya girmez. */
  superseded?: ReadonlySet<string>;
  /** Yabancı projenin davranış zemini (EDD): dosya başına değişmezler. */
  edd: Array<{ file: string; invariants: string[] }>;
  intent: string;
  foreign: boolean;
}

/** SAF (prompt 289): bir isteğin `meta.json`'undaki `supersedes` kaydı → "<etiket>\u0000<AC>" anahtarları (bozuk giriş atlanır). */
export function supersededOf(meta: Record<string, unknown> | null): string[] {
  const raw = meta?.supersedes;
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const x of raw as unknown[]) {
    const o = x as { label?: unknown; ac?: unknown } | null;
    if (o && typeof o.label === "string" && typeof o.ac === "string") out.push(`${o.label}\u0000${o.ac}`);
  }
  return out;
}

/**
 * SAF: var olan proje haritası. Önceki iter-spec'lerin ölçütleri eski → yeni sırayla okunur; aynı imzalı ölçütün (aynı davranış)
 * en yenisi kalır. Yabancı projede davranış zemininin değişmezleri de ölçüttür. `IMPACT_MAP_MAX`'tan fazlası istek metnine göre
 * `keywordPreFilter` ile seçilir (sıra korunur). Kimlikler süzmeden sonra verilir.
 */
export function buildExistingMap(i: ExistingMapInput): ExistingMap {
  const bySig = new Map<string, Omit<ExistingCriterion, "id">>();
  // Prompt 290: sonraki şartnamede yalnız değeri değişmiş ölçüt (10 gün → 7 gün) eskir; değişiklik de kaldırma gibi düşer.
  const changed = valueChangedKeys(i.specs.map((s) => ({ label: s.label, acs: parseAcRecords(s.md) })));
  for (const s of [...i.specs].sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0))) {
    for (const ac of parseAcRecords(s.md)) {
      const key = `${s.label}\u0000${ac.id}`;
      if (i.superseded?.has(key) || changed.has(key)) continue; // prompt 289 ve 290: kaldırılan ya da değeri değişen var sayılmaz
      const sig = normalizeBehaviorSig(ac);
      if (!sig) continue;
      const sources = [...(bySig.get(sig)?.sources ?? []), { label: s.label, ac: ac.id }]; // prompt 287: bütün kaynaklar
      bySig.delete(sig); // en yenisi kalır (ve en yeni konumuna geçer)
      bySig.set(sig, { statement: priorPhrase(ac), sig, ...(s.units.length > 0 ? { unit: s.units.join(", ") } : {}), sources });
    }
  }
  for (const e of i.edd) {
    for (const inv of e.invariants) {
      const sig = normalizeBehaviorSig({ id: "", statement: inv });
      if (!sig || bySig.has(sig)) continue;
      bySig.set(sig, { statement: inv, sig, unit: `file:${e.file}` });
    }
  }
  let all = [...bySig.values()];
  const total = all.length;
  if (all.length > IMPACT_MAP_MAX) {
    const chunks = all.map((c, k) => ({ id: String(k), source: "spec" as const, text: `${c.statement} ${c.unit ?? ""}`, metadata: {} }));
    const keep = new Set(keywordPreFilter(i.intent, chunks, IMPACT_MAP_MAX).map((c) => Number(c.id)));
    all = all.filter((_, k) => keep.has(k));
  }
  const criteria = all.map((c, k) => ({ id: `E${k + 1}`, ...c }));
  if (i.units.length === 0 && criteria.length === 0) {
    return {
      kind: "none",
      reason: i.foreign
        ? "var olan davranış haritası yok (hesaplanamadı: bu yabancı projede davranış zemini ve önceki istek kaydı yok)"
        : "var olan davranış yok (projede önceki istek kaydı yok)",
    };
  }
  return { kind: "ok", units: i.units, criteria, total };
}

const UNIT_DIRS: ReadonlyArray<[string, string]> = [
  ["pages", "page"],
  ["endpoints", "endpoint"],
  ["tables", "table"],
];

async function readJsonSafe(path: string): Promise<Record<string, unknown> | null> {
  try {
    return JSON.parse(await readFile(path, "utf-8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** SAF: çözücü çıktısı → dosya başına birim adları (`<tür>:<anahtar>`). */
function unitsByFile(units: readonly ResolvedUnit[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const u of units) for (const f of u.files) out.set(f, [...(out.get(f) ?? []), `${u.type}:${u.key}`]);
  return out;
}

/**
 * SAF (prompt 162): eski birim kayıtlarının onarımı. Prompt 162'den önce çözücü sayfa klasöründeki test dosyasını sayfa saydı →
 * kayıtlarda var olmayan sayfa birimleri. Bir dosya bir kayıttan YALNIZ o kaydın adı eski çözümde (`legacy`) olup düzeltilmiş
 * çözümde (`fixed`) yoksa çıkar ve düzeltilmiş çözümün birimlerine taşınır (ortak birime düşen dosya haritaya girmez); öteki her dosya kaydında kalır (rota ayarı değişmiş
 * ya da dosyası silinmiş doğru kayıt yeniden adlandırılmaz). Dosyasının hepsi taşınan kayıt haritadan düşer. `moved`: eski ad →
 * dosyalarının taşındığı birimler (iter-spec birimlerinin onarımı için). Diskteki kayıtlara dokunulmaz.
 */
export function repairUnitRecords(
  records: ReadonlyMap<string, ReadonlySet<string>>,
  legacy: ReadonlyMap<string, readonly string[]>,
  fixed: ReadonlyMap<string, readonly string[]>,
): { units: Map<string, Set<string>>; moved: Map<string, Set<string>> } {
  const units = new Map<string, Set<string>>();
  const moved = new Map<string, Set<string>>();
  const put = (name: string, f: string) => units.set(name, (units.get(name) ?? new Set<string>()).add(f));
  for (const [name, files] of records) {
    if (files.size === 0) units.set(name, units.get(name) ?? new Set<string>());
    for (const f of files) {
      const to = fixed.get(f) ?? [];
      if ((legacy.get(f) ?? []).includes(name) && !to.includes(name) && to.length > 0) {
        // Prompt 179: haritada yalnız sayfa, uç nokta ve tablo birimleri olur (162 öncesi gibi) — ortak birime düşen dosya
        // sahte kayıttan çıkar ama haritaya `shared:` birimi olarak girmez.
        const kept = to.filter((t) => !t.startsWith("shared:"));
        for (const t of kept) put(t, f);
        moved.set(name, new Set([...(moved.get(name) ?? []), ...kept]));
      } else {
        put(name, f);
      }
    }
  }
  return { units, moved };
}

/** SAF (prompt 162): iter-spec birimlerinin onarımı — taşınıp haritadan düşen ad, dosyalarının taşındığı birimlerle değişir. */
export function repairSpecUnits(names: readonly string[], moved: ReadonlyMap<string, ReadonlySet<string>>, kept: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const n of names) {
    const to = moved.get(n);
    if (!to || kept.has(n)) out.push(n);
    if (to) out.push(...to);
  }
  return [...new Set(out)].filter((n) => !n.startsWith("shared:"));
}

/**
 * SAF (prompt 287): haritaya giren bitmemiş (`_pending`) spec etiketleri. Doğrulama dosyasının adı isteğin İLK denemesinin damgasını
 * taşır, spec etiketi ise denemenin damgasını; ikisi yalnız tek denemeli istekte eşittir. Bu yüzden bitmemiş spec yalnız şu üçü
 * birlikte tutarsa sayılır: (1) etiketi bir doğrulama dosyasının etiketidir (istek bitti, davranış projede); (2) bu isteğin kendi
 * denemesi değildir (etiket `requestLabel`'dan eski); (3) etiketlenmiş sıradaki spec yoktur ya da o da bir doğrulama dosyasının
 * etiketidir — arada etiketsiz bir spec varsa o aynı isteğin sonraki denemesi olabilir, hangisinin geçerli olduğu belirsizdir ve
 * spec sayılmaz (kuşkuda bugünkü hâl: bitmemiş spec haritada yok). Bitmiş (taşınmış) spec'ler bu kurala girmez, hep sayılır.
 */
export function countedPendingLabels(
  specs: ReadonlyArray<{ label: string; pending: boolean }>,
  verifyLabels: ReadonlySet<string>,
  requestLabel: string | null,
): Set<string> {
  const sorted = [...specs].sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
  const out = new Set<string>();
  sorted.forEach((s, i) => {
    if (!s.pending || !verifyLabels.has(s.label) || (requestLabel !== null && !(s.label < requestLabel))) return;
    const next = sorted.slice(i + 1).find((n) => n.label !== s.label);
    if (next === undefined || verifyLabels.has(next.label)) out.add(s.label);
  });
  return out;
}

/**
 * I/O: bu istekten önceki şartnameler ve sayılanlar. Prompt 287 (deneme 309: ilk dört isteğin spec'i `_pending`'de kaldı,
 * "Kitaplar araması ekle" ölçütleri haritada yoktu): bitmemiş (`_pending`) spec yalnız `countedPendingLabels` kuralıyla sayılır
 * (o isteğin doğrulama testi var ve deneme belirsiz değil). Prompt 291: var olan davranış haritası ve onaylı değişiklik listesi
 * (`approvedSpecChanges`) aynı kümeyi okur.
 */
async function countedIterSpecs(state: State): Promise<{
  current: string | null;
  all: Array<{ label: string; path: string; pending: boolean }>;
  counted: Set<string>;
}> {
  const root = state.project_root;
  const current = state.iteration_started_at !== undefined ? formatIterationTs(state.iteration_started_at) : null;
  const all = (await findAllIterSpecs(root))
    .filter((s) => current === null || s.label < current)
    .map((s) => ({ ...s, pending: s.path.split(/[\\/]/).includes("_pending") }));
  const verifyLabels = new Set<string>();
  if (all.some((s) => s.pending)) {
    for (const rel of await listOldE2eTests(root).catch(() => [] as string[])) {
      const l = verifySpecLabel(rel, await readFile(join(root, rel), "utf-8").catch(() => ""));
      if (l !== null) verifyLabels.add(l);
    }
  }
  const reqTs = requestIdentityOf(state).ts;
  return { current, all, counted: countedPendingLabels(all, verifyLabels, reqTs !== undefined ? formatIterationTs(reqTs) : current) };
}

/**
 * I/O (prompt 291, deneme 314): onaylı şartnamelerin değiştirdiği değerler, "eski cümle → yeni cümle" (en yeni önce, en çok
 * `max`). Kaynak 290'ın değer kuralı (`valueChanges`), sayılan şartnameler ve bu isteğin şartnamesi. Yaşayan belge adımı bunu alır: belgelerde eski
 * değeri ("10 gün") söyleyen her metin eskimiştir. Okunamazsa boş (belge bugünkü gibi).
 */
export async function approvedSpecChanges(state: State, max = 15): Promise<string[]> {
  const { current, all, counted } = await countedIterSpecs(state);
  // İnceleme bulgusu: bu isteğin onaylı şartnamesi de girer (belge adımı bu isteğin Faz 9 → 10 geçişinde koşar; 7 → 5 aynı istekte).
  const mine = current !== null ? (await findAllIterSpecs(state.project_root)).filter((s) => s.label === current).map((s) => ({ ...s, pending: false })) : [];
  const specs: Array<{ label: string; acs: AcRecord[] }> = [];
  for (const s of [...all, ...mine]) {
    if (s.pending && !counted.has(s.label)) continue;
    const md = await readFile(s.path, "utf-8").catch(() => "");
    if (md) specs.push({ label: s.label, acs: parseAcRecords(md) });
  }
  return valueChanges(specs)
    .slice(0, max)
    .map((c) => `"${c.oldStatement}" → "${c.newStatement}" (${c.newLabel} ${c.ac})`);
}

/**
 * I/O: harita girdisini okur — birim kayıtları (`devs/<pages|endpoints|tables>/<ad>/<zaman>/meta.json`, dosyalar birleşir),
 * bu istekten önceki iter-spec'ler (`_pending` hariç: bitmemiş isteğin ölçütü var olan davranış değildir) ve yabancı projede
 * davranış zemini. Okunamayan tekil dosya atlanır; `devs/` yoksa boş. Prompt 162: kayıtlar düzeltilmiş çözücüyle onarılır
 * (`repairUnitRecords`); `graph` verilirse çözücü bağımlılık grafiğini oradan alır (Faz 3 grafı bir kez kurar).
 */
export async function readExistingMap(state: State, graph?: () => Promise<DependencyGraph | null>): Promise<ExistingMap> {
  const root = state.project_root;
  const units = new Map<string, Set<string>>();
  for (const [dir, type] of UNIT_DIRS) {
    let keys: string[] = [];
    try {
      keys = await readdir(join(root, "devs", dir));
    } catch {
      continue;
    }
    for (const key of keys.sort()) {
      let stamps: string[] = [];
      try {
        stamps = await readdir(join(root, "devs", dir, key));
      } catch {
        continue;
      }
      for (const ts of stamps.sort()) {
        const meta = await readJsonSafe(join(root, "devs", dir, key, ts, "meta.json"));
        if (!meta) continue;
        const u = meta.unit as { type?: string; key?: string } | undefined;
        const name = `${u?.type ?? type}:${u?.key ?? key}`;
        const set = units.get(name) ?? new Set<string>();
        for (const f of Array.isArray(meta.files) ? meta.files : []) if (typeof f === "string") set.add(f);
        units.set(name, set);
      }
    }
  }
  // Prompt 162: eski kayıtların onarımı (yalnız düzeltmenin değiştirdiği dosyalar taşınır). Çözülemezse kayıtlar olduğu gibi.
  let moved = new Map<string, Set<string>>();
  const allFiles = [...new Set([...units.values()].flatMap((f) => [...f]))].sort();
  if (allFiles.length > 0) {
    try {
      let built: Promise<DependencyGraph | null> | undefined;
      const opts = {
        graph:
          graph ??
          (() =>
            (built ??= buildReverseImportGraph(root).catch((e) => {
              log.warn("phase-3", "bağımlılık grafiği kurulamadı (kayıt onarımı grafsız)", e);
              return null;
            }))),
      };
      const legacy = unitsByFile(await resolveUnits(root, allFiles, { ...opts, legacyTestPages: true }));
      const fixed = unitsByFile(await resolveUnits(root, allFiles, opts));
      const r = repairUnitRecords(units, legacy, fixed);
      units.clear();
      for (const [k, v] of r.units) units.set(k, v);
      moved = r.moved;
    } catch (err) {
      log.warn("phase-3", "birim kayıtları onarılamadı (kayıtlar olduğu gibi)", err);
    }
  }
  const { current, all, counted } = await countedIterSpecs(state);
  const specs: ExistingMapInput["specs"] = [];
  const superseded = new Set<string>();
  for (const s of all) {
    if (s.pending && !counted.has(s.label)) continue;
    let md: string;
    try {
      md = await readFile(s.path, "utf-8");
    } catch {
      continue;
    }
    const meta = await readJsonSafe(join(dirname(s.path), "meta.json"));
    for (const x of supersededOf(meta)) superseded.add(x);
    const all = Array.isArray(meta?.all_units) ? (meta!.all_units as Array<{ type?: string; key?: string }>) : [];
    const own = meta?.unit as { type?: string; key?: string } | undefined;
    const unitNames = (all.length > 0 ? all : own ? [own] : [])
      .filter((u) => u.type && u.key && u.type !== "shared")
      .map((u) => `${u.type}:${u.key}`);
    specs.push({ label: s.label, md, units: moved.size > 0 ? repairSpecUnits(unitNames, moved, new Set(units.keys())) : unitNames });
  }
  // Prompt 290 (deneme 313): 289'dan önceki isteklerin kaldırması `meta.json`'da yok; onaylı şartname kaldırma kayıtları o
  // isteklerin kalıcı izidir. İnceleme bulgusu: kaydı yazan istek (kayıttan önce yazılmış en yeni şartname) sayılmıyorsa (kuyrukta
  // bırakılmış ya da belirsiz) kayıt kullanılmaz; `meta.json` yolu da öyle. Okunamazsa harita bugünkü gibi.
  const sortedLabels = all.map((s) => ({ label: s.label, live: !s.pending || counted.has(s.label) })).sort((a, b) => (a.label < b.label ? -1 : 1));
  for (const rec of await readBehaviorConsent(root).catch(() => [])) {
    const at = formatIterationTs(rec.ts);
    if (current !== null && at >= current) continue; // bu isteğin (ya da sonrakinin) kaydı
    const writer = sortedLabels.filter((s) => s.label <= at).pop();
    if (writer?.live) for (const k of specRemovalKeys(rec)) superseded.add(k);
  }
  const edd: ExistingMapInput["edd"] = [];
  if (state.origin === "foreign") {
    const progress = await readEddProgress(root).catch(() => new Map<string, EddUnitRecord>());
    for (const r of progress.values()) {
      if (r.status === "done" && r.behavior && r.behavior.invariants.length > 0) edd.push({ file: r.unit, invariants: r.behavior.invariants });
    }
    edd.sort((a, b) => (a.file < b.file ? -1 : 1));
  }
  return buildExistingMap({
    units: [...units.entries()].map(([name, files]) => ({ name, files: [...files].sort() })),
    specs,
    superseded,
    edd,
    intent: state.intent_summary ?? "",
    foreign: state.origin === "foreign",
  });
}

/** SAF: haritanın ajana giden metni (İngilizce; şablondaki `{{EXISTING_PROJECT_MAP}}`). */
export function renderExistingMapForAgent(map: ExistingMap): string {
  if (map.kind === "none") {
    return `## Existing project map\n\n(none — ${map.reason.startsWith("var olan davranış haritası yok") ? "the existing behavior map could not be computed" : "this project has no earlier request"}). Leave \`impact\` out of write_brief.\n`;
  }
  const units = map.units.map((u) => {
    const shown = u.files.slice(0, 8).join(", ");
    return `- ${u.name}: ${shown}${u.files.length > 8 ? ` (+${u.files.length - 8} more)` : ""}`;
  });
  const crit = map.criteria.map((c) => `- ${c.id}${c.unit ? ` [${c.unit}]` : ""}: ${c.statement}`);
  const note =
    map.total > map.criteria.length
      ? `\nNote: ${map.total} existing criteria exist; the ${map.criteria.length} most related to this request are shown.\n`
      : "";
  return (
    "## Existing project map (computed by MyCL from earlier requests)\n\n" +
    `Units (name: files):\n${units.join("\n") || "- (no unit records)"}\n\n` +
    `Existing acceptance criteria:\n${crit.join("\n") || "- (none recorded)"}\n${note}`
  );
}

/**
 * SAF (prompt 293): haritanın yanına güncel özellik listesi. Prompt 287'den önceki kaldırmaların kesin kaydı yok (deneme 316:
 * üye araması, kitap araması haritada "var" kaldı); güncel durumun tek kaynağı features.md olduğu için ajan onu görür ve
 * listenin açıkça kaldırıldı dediği özelliği anlatan eski ölçütü eskimiş sayar (listede geçmeyen ölçüt eskimiş sayılmaz). Kesin süzgeç değil (modelin okumasına
 * dayanır); prompt 289'dan sonraki kaldırmalar `supersedes` ile zaten kesin düşer.
 */
export function renderMapWithCurrentFeatures(map: ExistingMap, features: string | null): string {
  const base = renderExistingMapForAgent(map);
  if (map.kind === "none" || !features) return base;
  return (
    `${base}\n${renderCurrentFeatures(features)}\n\n` +
    "An existing criterion above that describes a feature this list EXPLICITLY says was removed or no longer exists is OBSOLETE: " +
    "leave it out of `affected_existing` and never carry it into the brief or treat it as behavior to keep. A criterion this list simply does not mention is NOT obsolete (the list is a feature summary; technical criteria are often absent from it).\n"
  );
}

/** SAF: harita boş değilken `write_brief` şemasına zorunlu `impact` alanı eklenir (kimlikler yalnız haritadakiler). */
export function writeBriefTool(map: ExistingMap): ToolDef {
  if (map.kind === "none") return TOOL_WRITE_BRIEF;
  const schema = TOOL_WRITE_BRIEF.input_schema as { required: string[]; properties: Record<string, unknown> };
  const ids = map.criteria.map((c) => c.id);
  return {
    ...TOOL_WRITE_BRIEF,
    input_schema: {
      ...TOOL_WRITE_BRIEF.input_schema,
      required: [...schema.required, "impact"],
      properties: {
        ...schema.properties,
        impact: {
          type: "object",
          required: ["touched_units", "affected_existing"],
          description:
            "Impact of THIS request on the existing project (see the existing project map). For EACH existing criterion: does " +
            "this request break it, change it, or put it at risk? Choose only from the list. An empty affected_existing list is " +
            "valid (no existing behavior is affected), but the field is required.",
          properties: {
            touched_units: {
              type: "array",
              items: { type: "string" },
              description: "Unit names from the map this request will touch (exact names), or new:<name> for a unit that does not exist yet.",
            },
            affected_existing: {
              type: "array",
              items: {
                type: "object",
                required: ["id", "effect", "requested", "why"],
                properties: {
                  id: { type: "string", ...(ids.length > 0 ? { enum: ids } : {}) },
                  effect: {
                    type: "string",
                    enum: [...IMPACT_EFFECTS],
                    description:
                      "breaks = after this request the criterion no longer holds; changes = the behavior becomes different on purpose; at_risk = code it depends on is touched but it should still hold.",
                  },
                  requested: { type: "boolean", description: "true only if the user EXPLICITLY asked for this change in the request. Also true for an existing criterion that pins the old state of something the request explicitly changes or removes (e.g. it states the old value the request replaces), including a criterion that only says existing tests or MyCL verification files follow an earlier state of that feature: updating them is part of the requested change." },
                  why: { type: "string", description: "One sentence." },
                },
              },
            },
          },
        },
      },
    },
  };
}

export interface ParsedImpact {
  touched_units: string[];
  affected: Array<{ id: string; effect: ImpactEffect; requested: boolean; why: string }>;
}

/**
 * SAF: `impact` alanını doğrular. Harita yokken alan yok sayılır (null). Hata metni kısa ve düzeltilebilir: ajan aynı yazma
 * çağrısını düzeltip yeniden yapar (yazım işleyicisi hatayı ajana döndürür; uydurma kimlik böyle reddedilir).
 */
export function readImpact(raw: unknown, map: ExistingMap): { ok: true; impact: ParsedImpact | null } | { ok: false; error: string } {
  if (map.kind === "none") return { ok: true, impact: null };
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "impact is required: {touched_units: [...], affected_existing: [...]} (affected_existing may be [])" };
  }
  const r = raw as Record<string, unknown>;
  const errs: string[] = [];
  const unitNames = new Set(map.units.map((u) => u.name));
  const touched: string[] = [];
  if (!Array.isArray(r.touched_units)) errs.push("impact.touched_units must be an array");
  else {
    const bad: string[] = [];
    for (const t of r.touched_units) {
      if (typeof t === "string" && (unitNames.has(t) || /^new:\S/.test(t))) touched.push(t);
      else bad.push(String(t));
    }
    if (bad.length > 0) errs.push(`unknown unit(s) ${bad.slice(0, 3).join(", ")}: use map names or new:<name>`);
  }
  const ids = new Set(map.criteria.map((c) => c.id));
  const affected: ParsedImpact["affected"] = [];
  if (!Array.isArray(r.affected_existing)) errs.push("impact.affected_existing must be an array ([] if none)");
  else {
    const unknown: string[] = [];
    const seen = new Set<string>();
    for (const it of r.affected_existing) {
      const o = (it ?? {}) as Record<string, unknown>;
      const id = typeof o.id === "string" ? o.id.trim() : "";
      if (!ids.has(id)) {
        unknown.push(id || "?");
        continue;
      }
      if (seen.has(id)) {
        errs.push(`duplicate id ${id}`);
        continue;
      }
      seen.add(id);
      if (!(IMPACT_EFFECTS as readonly string[]).includes(String(o.effect))) errs.push(`${id}: effect must be breaks|changes|at_risk`);
      else if (typeof o.requested !== "boolean") errs.push(`${id}: requested must be true or false`);
      else if (typeof o.why !== "string" || !o.why.trim()) errs.push(`${id}: why is required`);
      else affected.push({ id, effect: o.effect as ImpactEffect, requested: o.requested, why: o.why.trim() });
    }
    if (unknown.length > 0) {
      const range = map.criteria.length > 0 ? `E1-E${map.criteria.length}` : "none";
      errs.unshift(`unknown id(s) ${unknown.slice(0, 4).join(", ")}; use only listed ids (${range})`);
    }
  }
  if (errs.length > 0) return { ok: false, error: errs.join("; ") };
  return { ok: true, impact: { touched_units: touched, affected } };
}

/**
 * SAF: yükseltme kuralı — isteğin İSTEMEDİĞİ bir var olan davranış bozuluyor ya da değişiyorsa Faz 4'ten önce durulur ve sorulur.
 * Prompt 287 (deneme 309: "aramayı kaldır" isteğinde kaldırılan aramanın kendisi soruldu): isteğin açıkça istediği bozma ya da
 * kaldırma sorulmaz; `breaks` yalnız sayım içindir.
 */
export function impactEscalation(affected: ReadonlyArray<{ effect: string; requested: boolean }>): {
  breaks: number;
  unrequested: number;
  escalate: boolean;
} {
  const breaks = affected.filter((a) => a.effect === "breaks").length;
  const unrequested = affected.filter((a) => (a.effect === "breaks" || a.effect === "changes") && !a.requested).length;
  return { breaks, unrequested, escalate: unrequested > 0 };
}

/** SAF: soruya giren maddeler (yükseltme kuralının saydıkları). */
export function escalatedItems<T extends { effect: string; requested: boolean }>(affected: readonly T[]): T[] {
  return affected.filter((a) => (a.effect === "breaks" || a.effect === "changes") && !a.requested);
}

/**
 * SAF: kesin genişletme — dokunulan birimlerin dosyalarından bağımlılık grafiğinde (derinlik 2) içe aktaranlara gidilir:
 * (a) ajanın saymadığı ama dosyası etkilenen birimler, (b) bu dosyaları içe aktaran eski test dosyaları. Grafik yoksa ya da
 * kurulamadıysa ikisi de null ("bağımlılar hesaplanamadı"; boş liste değil). Prompt 275: `e2e` (istek başında duran E2E testleri)
 * ürün kodunu içe aktarmaz, grafik onları bulmaz; dokunulan dosya varken hepsi eski test listesine girer (kuşkuda hepsi).
 */
export function expandImpact(
  map: ExistingMap,
  touched: readonly string[],
  graph: DependencyGraph | null,
  projectRoot: string,
  e2e: readonly string[] = [],
): { indirect_units: string[] | null; old_tests: string[] | null } {
  if (map.kind === "none") return { indirect_units: [], old_tests: [] };
  const touchedSet = new Set(touched);
  const seeds = map.units.filter((u) => touchedSet.has(u.name)).flatMap((u) => u.files);
  // Genişletilecek dosya yoksa (yalnız yeni birim, ya da projede birim kaydı yok) sonuç boştur — "hesaplanamadı" değil.
  if (seeds.length === 0) return { indirect_units: [], old_tests: [] };
  if (!graph || !graph.available) return { indirect_units: null, old_tests: null };
  const affected = getAffected(graph, seeds.map((f) => (isAbsolute(f) ? f : join(projectRoot, f))), 2, projectRoot).map((a) =>
    a.module.split("\\").join("/"),
  );
  const hit = new Set(affected);
  const indirect = map.units.filter((u) => !touchedSet.has(u.name) && u.files.some((f) => hit.has(f))).map((u) => u.name);
  const oldTests = [...new Set([...affected.filter((m) => isTestPath(m)), ...e2e])].sort();
  return { indirect_units: indirect, old_tests: oldTests };
}

/** SAF: ajanın hükmü + harita + genişletme → kayıtlı etki analizi. */
export function buildPhase3Impact(
  map: ExistingMap,
  parsed: ParsedImpact | null,
  expansion: { indirect_units: string[] | null; old_tests: string[] | null },
  iterationStartedAt: number | undefined,
): Phase3Impact {
  const base = iterationStartedAt !== undefined ? { iteration_started_at: iterationStartedAt } : {};
  if (map.kind === "none" || parsed === null) {
    return {
      ...base,
      map: "none",
      map_note: map.kind === "none" ? map.reason : undefined,
      touched_units: [],
      affected: [],
      indirect_units: [],
      old_tests: [],
      escalate: false,
    };
  }
  const byId = new Map(map.criteria.map((c) => [c.id, c]));
  const affected: Phase3ImpactItem[] = parsed.affected.map((a) => {
    const c = byId.get(a.id)!;
    return { ...a, statement: c.statement, sig: c.sig, ...(c.unit ? { unit: c.unit } : {}), ...(c.sources?.length ? { sources: c.sources } : {}) };
  });
  return {
    ...base,
    map: "ok",
    ...(map.total > map.criteria.length ? { map_note: `${map.total} ölçütten ${map.criteria.length}'i gösterildi (istek metnine göre seçildi)` } : {}),
    touched_units: parsed.touched_units,
    affected,
    indirect_units: expansion.indirect_units,
    old_tests: expansion.old_tests,
    escalate: impactEscalation(affected).escalate,
    touched_files: touchedFiles(map, parsed.touched_units),
  };
}

/** SAF (prompt 162): dokunulan var olan birimlerin dosyaları (sıralı, tekil; `new:` birim haritada yoktur). */
export function touchedFiles(map: ExistingMap, touched: readonly string[]): string[] {
  if (map.kind === "none") return [];
  const set = new Set(touched);
  return [...new Set(map.units.filter((u) => set.has(u.name)).flatMap((u) => u.files))].sort();
}

const EFFECT_TR: Record<string, string> = { breaks: "bozar", changes: "değiştirir", at_risk: "riske atar" };

/** SAF: brifteki "Etki analizi" bölümü (kullanıcının gördüğü brif; ölçüt metinleri spec dilinde). */
export function impactMarkdown(imp: Phase3Impact): string {
  if (imp.map === "none") return `## Etki analizi\n\n- ${imp.map_note ?? "var olan davranış yok"}\n`;
  const list = (xs: string[] | null, empty: string) => (xs === null ? "bağımlılar hesaplanamadı" : xs.length > 0 ? xs.join(", ") : empty);
  const items = imp.affected.map(
    (a) =>
      `- ${a.id} — **${EFFECT_TR[a.effect]}**${a.effect !== "at_risk" ? (a.requested ? " (istendi)" : " (istenmedi)") : ""}` +
      `${singleUnitTag(a.unit)}: ${a.statement} — ${a.why}`,
  );
  return (
    "## Etki analizi\n\n" +
    `- Dokunulacak birimler: ${imp.touched_units.join(", ") || "—"}\n` +
    `- Etkilenen var olan davranışlar:${items.length > 0 ? `\n${items.map((l) => `  ${l}`).join("\n")}` : " etkilenen var olan davranış yok"}\n` +
    `- Dolaylı etkilenen birimler: ${list(imp.indirect_units, "yok")}\n` +
    `- İlgili eski testler: ${list(imp.old_tests, "yok")}\n` +
    (imp.map_note ? `- Not: ${imp.map_note}\n` : "") +
    (imp.escalate ? "\n⚠️ Bozulacak ya da istemeden değişecek davranış var: brif onayından sonra Faz 4'e geçmeden sana sorulacak.\n" : "")
  );
}

/**
 * Faz 4 (riskler) ve Faz 9 (gerileme merceği) bağlamına giden metin (İngilizce). Bu yinelemenin etki analizi yoksa, harita
 * yoksa ya da etkilenen davranış ve dolaylı birim yoksa boş.
 */
export function impactContextForAgent(state: Pick<State, "phase3_impact" | "iteration_started_at">): string {
  const imp = state.phase3_impact;
  if (!imp || imp.map !== "ok" || imp.iteration_started_at !== state.iteration_started_at) return "";
  const lines = imp.affected.map(
    (a) => `- ${a.effect}${a.effect !== "at_risk" ? (a.requested ? " (requested by the user)" : " (NOT requested)") : ""}: ${a.statement} — ${a.why}`,
  );
  const list = (xs: string[] | null) => (xs === null ? "could not be computed" : xs.join(", ") || "none");
  return (
    "\n\n## Phase 3 predicted impact on existing behavior\n" +
    `Units this request touches: ${imp.touched_units.join(", ") || "none"}\n` +
    `Existing behavior affected:\n${lines.join("\n") || "- none"}\n` +
    `Indirectly affected units (dependency graph): ${list(imp.indirect_units)}\n` +
    `Old tests covering the touched files (importers and E2E tests): ${list(imp.old_tests)}\n` +
    (imp.decision === "continue" && imp.escalate ? "The user accepted the breaking/unrequested changes above and asked to continue.\n" : "")
  );
}

/** Prompt 210: istenen değişiklik bölümünün üst sınırı ve kesim işareti. */
export const REQUESTED_CHANGES_MAX_CHARS = 2500;
export const REQUESTED_CHANGES_TRUNCATED = "… [truncated by MyCL]";
const REQUESTED_CHANGES_RULE =
  "DIRECTION RULE: a test failing because it verifies the OLD form of a listed behavior is obsolete; do not revert app code to " +
  "the old behavior; fix that test's expectation.";

/**
 * SAF (prompt 210): Faz 3'ün "bu istek şu var olan davranışı bilerek değiştiriyor" kaydı — kapı mahkemesi, kapı düzelticisi
 * ve hata analizine giden İngilizce bölüm. Bu yinelemenin haritalı etki kaydında `changes` ya da (prompt 287) `breaks` etkili,
 * kullanıcının istediği ya da istenmediği hâlde "devam" ile kabul ettiği madde yoksa boş (`at_risk` ve kabul edilmemiş maddeler
 * girmez). Satır biçimi `impactContextForAgent` ile aynı; sınır aşılırsa liste görünür işaretle kesilir, yön kuralı korunur.
 */
export function requestedChangesContextForAgent(
  state: Pick<State, "phase3_impact" | "iteration_started_at" | "intent_summary" | "intent_summary_raw">,
): string {
  const imp = state.phase3_impact;
  if (!imp || imp.map !== "ok" || imp.iteration_started_at !== state.iteration_started_at) return "";
  const accepted = imp.escalate && imp.decision === "continue";
  const items = imp.affected.filter((a) => (a.effect === "changes" || a.effect === "breaks") && (a.requested || accepted));
  if (items.length === 0) return "";
  const intent = (state.intent_summary ?? state.intent_summary_raw ?? "").trim();
  const lines = items.map((a) => `- ${a.effect}${a.requested ? " (requested by the user)" : " (NOT requested)"}: ${a.statement} — ${a.why}`);
  let body =
    "\n\n## This request deliberately changes existing behavior (Phase 3 impact record)\n" +
    (intent ? `Request intent: ${intent}\n` : "") +
    `Listed behavior changes:\n${lines.join("\n")}\n` +
    (items.some((a) => !a.requested) ? "The user accepted the NOT requested changes above and asked to continue.\n" : "");
  const room = REQUESTED_CHANGES_MAX_CHARS - REQUESTED_CHANGES_RULE.length;
  if (body.length > room) body = `${body.slice(0, room - REQUESTED_CHANGES_TRUNCATED.length - 1)}${REQUESTED_CHANGES_TRUNCATED}\n`;
  return body + REQUESTED_CHANGES_RULE;
}

// ───────────── Prompt 162: iş paketi ─────────────
// Faz 3'ün etki analizi dokunulacak var olan dosyaları kesin hesaplar; kod yazan ajan (Faz 8, Faz 5) önce bunları okur. Liste
// yazmayı ENGELLEMEZ: paket dışı yazım istek sonunda yalnız ölçülür (`work-packet-coverage` olayı; hükme etkisi yok).

export type WorkPacketResult = { kind: "ok"; packet: WorkPacket } | { kind: "none"; reason: string };

/**
 * SAF: bu yinelemenin etki analizinden iş paketi. `onDisk` dosyanın diskte olup olmadığını söyler. Boş nedenleri: etki analizi
 * yok, bu yinelemenin değil, var olan proje haritası yok, dokunulan var olan birim yok, dosyaların hiçbiri diskte yok.
 */
export function workPacketOf(
  state: Pick<State, "phase3_impact" | "iteration_started_at">,
  onDisk: (rel: string) => boolean,
): WorkPacketResult {
  const imp = state.phase3_impact;
  if (!imp) return { kind: "none", reason: "etki analizi yok" };
  if (imp.iteration_started_at !== state.iteration_started_at) return { kind: "none", reason: "etki analizi bu yinelemenin değil" };
  if (imp.map !== "ok") return { kind: "none", reason: "var olan proje haritası yok" };
  const touched = imp.touched_files ?? [];
  if (touched.length === 0) return { kind: "none", reason: "dokunulan var olan birim yok" };
  const files = touched.filter((f) => onDisk(f));
  if (files.length === 0) return { kind: "none", reason: "dokunulan birimlerin dosyalarının hiçbiri diskte yok" };
  // null (grafik kurulamadı) korunur: "yok" değil "hesaplanamadı" (inceleme bulgusu).
  const copy = (xs: string[] | null) => (xs === null ? null : [...xs]);
  return { kind: "ok", packet: { files, old_tests: copy(imp.old_tests), indirect_units: copy(imp.indirect_units) } };
}

/** I/O: `workPacketOf`, dosyaların diskte olup olmadığına bakarak. */
export async function workPacketOnDisk(state: Pick<State, "phase3_impact" | "iteration_started_at" | "project_root">): Promise<WorkPacketResult> {
  const files = state.phase3_impact?.touched_files ?? [];
  const present = new Set<string>();
  await Promise.all(
    files.map(async (f) => {
      if (await stat(isAbsolute(f) ? f : join(state.project_root, f)).then((st) => st.isFile(), () => false)) present.add(f);
    }),
  );
  return workPacketOf(state, (f) => present.has(f));
}

const agentList = (xs: string[] | null) => (xs === null ? "could not be computed (dependency graph unavailable)" : xs.join(", ") || "none");

/** En çok bu kadar dosya ajana yazılır; fazlası sayıyla söylenir. */
export const WORK_PACKET_MAX_FILES = 80;

/**
 * SAF: Faz 8 ve Faz 5 ilk iletisine eklenen iş paketi bölümü (İngilizce). Bu yinelemenin kayıtlı paketi yoksa boş → ileti
 * bugünküyle birebir aynı.
 */
export function workPacketForAgent(state: Pick<State, "phase3_impact" | "iteration_started_at">): string {
  const imp = state.phase3_impact;
  const p = imp?.work_packet;
  if (!imp || !p || imp.iteration_started_at !== state.iteration_started_at || p.files.length === 0) return "";
  const shown = p.files.slice(0, WORK_PACKET_MAX_FILES);
  const more = p.files.length - shown.length;
  return (
    "\n\n## Work packet (Phase 3 impact analysis)\n" +
    "Read these existing files first — they belong to the existing units this request touches:\n" +
    shown.map((f) => `- ${f}`).join("\n") +
    (more > 0 ? `\n- (+${more} more files of the same units, not listed)` : "") +
    `\nOld tests covering them (importers and E2E tests): ${agentList(p.old_tests)}\n` +
    `Indirectly affected units (names only): ${agentList(p.indirect_units)}\n` +
    "Open other project files only to understand what one of these files imports. This list may be incomplete: if you must " +
    "change an existing file that is not listed, change it and say in your final report which file and why. New files are free.\n"
  );
}

/** SAF: iş paketi olayının ayrıntısı (`work-packet`). */
export function workPacketDetail(p: WorkPacket): string {
  const n = (xs: string[] | null) => (xs === null ? "?" : String(xs.length));
  return `files=${p.files.length} old_tests=${n(p.old_tests)} indirect_units=${n(p.indirect_units)} | ${p.files.join(", ")}`.slice(0, 2000);
}

/**
 * SAF: istek sonunda paket kapsaması — bu istekte değişen dosyalar (istek tabanına göre; MyCL/ortam ve kaynak olmayan dizinler
 * sayılmaz): pakette olan (dosya ya da eski test), yeni (tabanda yoktu), dışarıda (tabanda vardı, pakette yok).
 */
export function workPacketCoverage(
  p: WorkPacket,
  changes: ReadonlyArray<{ path: string; status: "A" | "M" | "D" }>,
): { changed: number; in_packet: number; new: number; outside: string[] } {
  const inPacket = new Set([...p.files, ...(p.old_tests ?? [])]);
  const counted = changes.filter((c) => !isExcludedScopePath(c.path));
  const outside = counted.filter((c) => c.status !== "A" && !inPacket.has(c.path)).map((c) => c.path).sort();
  return {
    changed: counted.length,
    in_packet: counted.filter((c) => inPacket.has(c.path)).length,
    new: counted.filter((c) => c.status === "A" && !inPacket.has(c.path)).length,
    outside,
  };
}

/** SAF: kapsama olayının ayrıntısı (`work-packet-coverage`). */
export function workPacketCoverageDetail(c: ReturnType<typeof workPacketCoverage>): string {
  return `changed=${c.changed} in_packet=${c.in_packet} new=${c.new} outside=${c.outside.length} | outside: ${c.outside.join(", ").slice(0, 1000)}`;
}

/**
 * SAF: istek sonundaki kapsama olayının ayrıntısı ya da null (bu yinelemenin paketi yok → olay yazılmaz). Fark ölçülemediyse
 * (`changes` yok) ayrıntı nedeni söyler.
 */
export function workPacketCoverageEventDetail(
  state: Pick<State, "phase3_impact" | "iteration_started_at">,
  measured: { changes?: ReadonlyArray<{ path: string; status: "A" | "M" | "D" }>; reason?: string } | null,
): string | null {
  const imp = state.phase3_impact;
  const p = imp?.work_packet;
  if (!imp || !p || imp.iteration_started_at !== state.iteration_started_at) return null;
  return measured?.changes
    ? workPacketCoverageDetail(workPacketCoverage(p, measured.changes))
    : `unmeasured | ${measured?.reason ?? "fark ölçülemedi"}`.slice(0, 300);
}

export class Phase3Controller {
  private base: ProductionBackend | null = null;
  /** Fail durumunda kullanıcıya gösterilecek mesaj için error context. */
  public lastFailReason?: string;
  public statePatch: Partial<State> = {};

  private readonly state: State;
  private readonly config: MyclConfig;
  private readonly spec: PhaseSpec;
  constructor(deps: PhaseDeps) {
    this.state = deps.state;
    this.config = deps.config;
    this.spec = deps.spec;
  }

  submitAskqAnswer(askqId: string, selected_tr: string): void {
    this.base?.submitAskqAnswer(askqId, selected_tr);
  }

  abort(): void {
    this.base?.abort();
  }

  /**
   * Prompt 153: faz planı girdileri — sınıfların bugünkü modelleri (var olan ayar/katalog), kullanıcının tercihi ve ortak süre
   * kaydının aynı yığın + iş türü özeti. Kayıt okunamazsa bunu söyler (sessiz değil).
   */
  /** Prompt 178: bu çağrının var olan proje haritası ve bağımlılık grafiği (run başında bir kez kurulur). */
  private existingMap: ExistingMap = { kind: "none", reason: "var olan davranış yok" };
  private depGraph: DependencyGraph | null = null;
  /** Prompt 275: istek başında duran E2E testleri (eski test listesine girer; grafik onları bulmaz). */
  private oldE2e: string[] = [];

  /** Prompt 178: yazma girdisinden etki analizi; geçersizse hata fırlatır (yazma işleyicisi ajana döndürür). */
  private impactOf(input: Record<string, unknown>): Phase3Impact {
    const r = readImpact(input.impact, this.existingMap);
    if (!r.ok) throw new Error(r.error);
    const expansion = r.impact
      ? expandImpact(this.existingMap, r.impact.touched_units, this.depGraph, this.state.project_root, this.oldE2e)
      : { indirect_units: [], old_tests: [] };
    return buildPhase3Impact(this.existingMap, r.impact, expansion, this.state.iteration_started_at);
  }

  /** Prompt 178: etki analizinin sohbet hâli (ölçüt metni ve neden Türkçeye çevrilir; çeviri düşerse özgün metin görünür). */
  private async showImpact(imp: Phase3Impact): Promise<void> {
    if (imp.map === "none") {
      emitChatMessage("system", `🔎 Etki analizi: ${imp.map_note ?? "var olan davranış yok"}.`);
      return;
    }
    const lines = await Promise.all(
      imp.affected.map(
        async (a) =>
          `• **${EFFECT_TR[a.effect]}**${a.effect !== "at_risk" ? (a.requested ? " (istedin)" : " (istemedin)") : ""}: ` +
          `${await trText(this.config, a.statement)} — ${await trText(this.config, a.why)}`,
      ),
    );
    const list = (xs: string[] | null, empty: string) => (xs === null ? "bağımlılar hesaplanamadı" : xs.length > 0 ? xs.join(", ") : empty);
    emitChatMessage(
      "system",
      "🔎 **Etki analizi** — bu istek var olan neleri etkiler:\n" +
        (lines.length > 0 ? lines.join("\n") : "• etkilenen var olan davranış yok") +
        `\n• Dokunulacak birimler: ${imp.touched_units.join(", ") || "—"}` +
        `\n• Dolaylı etkilenen birimler: ${list(imp.indirect_units, "yok")}` +
        `\n• İlgili eski testler: ${list(imp.old_tests, "yok")}` +
        (imp.map_note ? `\n• Not: ${imp.map_note}` : "") +
        (imp.escalate ? "\n\n⚠️ Bozulacak ya da istemeden değişecek davranış var: Faz 4'e geçmeden ne yapacağımı soracağım." : ""),
    );
  }

  async run(): Promise<"complete" | "fail"> {
    log.info("phase-3", "run start");

    if (!this.state.intent_summary) {
      emitError("Faz 3: niyet özeti eksik", null);
      this.lastFailReason = "intent_summary missing (Phase 1 incomplete)";
      return "fail";
    }
    if (!this.spec.production_config) {
      emitError("Faz 3 üretim yapılandırması eksik", null);
      this.lastFailReason = "production_config missing in spec";
      return "fail";
    }

    let systemPrompt: string;
    try {
      // YZLLM 2026-06-12 (sıfır-risk perf): template-oku + conversation-context bağımsız salt-okunur → paralel.
      const [tmpl, convSection] = await Promise.all([
        readFile(this.spec.prompt_template_path!, "utf-8"),
        buildConversationContext(this.config, this.state, { recentLanguage: "en" })
          .then((c) => renderConversationSection(c, { forMainAgent: true }))
          .catch(() => ""),
      ]);
      // Prompt 178: var olan proje haritası (kesin; okunamazsa görünür neden, soru açılmaz).
      // Prompt 162: bağımlılık grafiği Faz 3'te bir kez kurulur (kayıt onarımı ve genişletme aynı grafı kullanır; bellekli).
      let graphOnce: Promise<DependencyGraph | null> | undefined;
      const getGraph = () =>
        (graphOnce ??= buildReverseImportGraph(this.state.project_root).catch((err) => {
          log.warn("phase-3", "bağımlılık grafiği kurulamadı", err);
          return null;
        }));
      this.existingMap = await readExistingMap(this.state, getGraph).catch((err): ExistingMap => {
        log.warn("phase-3", "var olan proje haritası okunamadı", err);
        return { kind: "none", reason: `var olan davranış haritası yok (hesaplanamadı: ${String(err).slice(0, 120)})` };
      });
      if (this.existingMap.kind === "ok" && this.existingMap.units.length > 0) {
        this.depGraph = await getGraph();
        this.oldE2e = await listOldE2eTests(this.state.project_root).catch((err) => {
          emitChatMessage("system", `⚠️ Faz 3: E2E testleri listelenemedi, eski test listesinde yoklar (${String(err).slice(0, 160)}).`);
          return [];
        });
      }
      systemPrompt = substitute(tmpl, {
        INTENT_SUMMARY: this.state.intent_summary,
        CONVERSATION_CONTEXT: convSection,
        EXISTING_PROJECT_MAP: renderMapWithCurrentFeatures(this.existingMap, await readCurrentFeatures(this.state.project_root)),
      });
    } catch (err) {
      log.error("phase-3", "template load failed", err);
      emitError("Şablon yüklenemedi", String(err));
      this.lastFailReason = `template load failed: ${String(err)}`;
      return "fail";
    }
    const escMe = escalatedModelEffort(this.state, this.config, "briefing");
    this.base = createProductionSchemaBackend({
      tag: "phase-3",
      phaseId: 3,
      state: this.state,
      config: this.config,
      systemPrompt,
      modelId: escMe.modelId,
      effortOverride: escMe.effort,
      apiKey: this.config.api_keys.main,
      initialUserMessage: "Begin Phase 3: write the engineering brief.",
      tools: [writeBriefTool(this.existingMap), TOOL_APPROVAL],
      production: this.spec.production_config,
      betas: this.config.claude_code_flags.betas,
      // Prompt 178: geçersiz `impact` (uydurma kimlik, eksik alan) → hata ajana döner, aynı yazmayı düzeltip yeniden yapar.
      artifactRenderer: (input) => briefToMarkdown(input as unknown as BriefData, this.state, this.impactOf(input)),
      // Prompt 178: etki analizi onay sorusundan önce sohbette (yükseltilecekse bunu da söyler).
      preApprovalHook: async (input) => {
        await this.showImpact(this.impactOf(input));
      },
    });

    const outcome = await this.base.run();
    if (outcome.kind === "approved") {
      // v15.6: LLM needed_optional_phases proposes the iteration's scope.
      // Faz 3 sonrası `index.ts` ek bir scope-confirm askq emit eder; kullanıcı
      // onaylayana kadar state.needed_phases set EDİLMEZ — sadece
      // `needed_phases_proposed` (statePatch'te). Aşağıda compute + sakla.
      const optionalRaw = (outcome.writeInput.needed_optional_phases ?? []) as number[];
      const proposed = computeNeededPhases(optionalRaw);
      this.statePatch.needed_phases_proposed = proposed;
      // Prompt 178: etki analizi (onaylanan yazmanın; denetim noktası Faz 4'ten önce okur).
      this.statePatch.phase3_impact = this.impactOf(outcome.writeInput);
      log.info("phase-3", "needed phases proposed", { phases: proposed });

      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 3,
        event: "phase-3-brief-approve",
        caller: approvalCaller(outcome), // prompt 270: onay sorulmadıysa karar MyCL'in
        detail: `sha256=${outcome.artifact_hash} scope=${proposed.join(",")}`,
      });
      await appendAudit(this.state.project_root, {
        ts: Date.now(),
        phase: 3,
        event: "phase-3-complete",
        caller: "mycl-orchestrator",
      });
      // ADR: bu iterasyonun kapsam kararı + gerekçesi (otomatik, non-blocking).
      try {
        const skipped = [5, 7].filter((p) => !proposed.includes(p)); // prompt 167: yalnız 5 ve 7 seçimlik
        await appendDecision(this.state.project_root, {
          ts: Date.now(),
          phase: 3,
          iteration: this.state.iteration_count ?? 1,
          title: String(outcome.writeInput.title ?? "Engineering brief"),
          context: String(outcome.writeInput.summary ?? "").slice(0, 280),
          alternatives_considered: skipped.map((p) => OPTIONAL_PHASE_LABELS[p]),
          chosen: `phases [${proposed.join(",")}]`,
          reason: String(outcome.writeInput.needed_optional_phases_reason ?? ""),
        });
      } catch (err) {
        // ADR karar-kaydı (sessiz-fallback denetimi): müfettiş/orkestratör trajectory'sini besler → sessiz
        // kayıp bağlam-eksiği doğurur (tekrarlayan = disk/izin). log.warn→log.error + görünür.
        log.error("phase-3", "faz-kapsamı karar kaydı (ADR) yazılamadı — orkestratör belleği/trajectory eksik kalabilir", err);
        emitChatMessage("system", "⚠️ Faz 3: faz kapsamı karar kaydı yazılamadı (disk/izin?) — orkestratör belleği eksik kalabilir.");
      }
      log.info("phase-3", "complete");
      return "complete";
    }
    this.lastFailReason =
      outcome.kind === "failed"
        ? outcome.reason
        : `unexpected outcome kind=${outcome.kind}`;
    return "fail";
  }
}
