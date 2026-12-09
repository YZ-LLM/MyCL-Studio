// Prompt 216 (deneme 207, 208): orkestratörün karar çıktısındaki `thinking` alanı yalnız kısa bir özet ister — kararın
// hangi yönde verildiği ve neden. Ümit: "bunun için sadece bir özet istesek yeter. önemli olan ne yönde düşündüğünü
// anlamak." Sürecin adım adım dökümü isteği ne CLI talimatında ne API araç şemasında kaldı; alanın adı, zorunluluğu ve
// yeri aynı. Danışmanın ölçümünde CLI talimatının bu bölümü tek başına güvenlik süzgecine takılıyordu.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DECIDE_ACTION_TOOL_SCHEMA, parseAgentDecision } from "../../src/orchestrator-agent/decision.js";

/** Eski döküm isteğinin ayırt edici sözcükleri (büyük ve küçük yazılışlarıyla; yerel ayara bağlı küçültme kullanılmaz). */
const OLD_DUMP_MARKERS = [
  "adım adım",
  "Adım adım",
  "ADIM ADIM",
  "muhakeme",
  "süreci",
  "SÜRECİ",
  "tarttın",
  "sinyalleri gördün",
  "ÖNCE düşün",
];

const loadTs = async (): Promise<typeof import("typescript")> => {
  const mod = await import("typescript");
  return ((mod as { default?: typeof mod }).default ?? mod) as typeof import("typescript");
};

/** cli-orchestrator.ts'teki adı verilen sabitin şablon metni, gerçek sözdizim ağacından (kaçışlar çözülmüş). */
async function cliConstText(name: string): Promise<string> {
  const ts = await loadTs();
  const src = readFileSync(new URL("../../src/orchestrator-agent/cli-orchestrator.ts", import.meta.url), "utf-8");
  const sf = ts.createSourceFile("cli-orchestrator.ts", src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const hits: string[] = [];
  const visit = (n: import("typescript").Node): void => {
    if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.name.text === name &&
      n.initializer !== undefined &&
      ts.isNoSubstitutionTemplateLiteral(n.initializer)
    ) {
      hits.push(n.initializer.text);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  expect(hits, `${name} tek bir şablon metni olarak bulunmalı`).toHaveLength(1);
  return hits[0]!;
}

/** Talimattaki "- `alan` …" maddesi: madde satırı ve ona bağlı girintili devam satırları. */
function fieldBullet(text: string, field: string): string {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.startsWith(`- \`${field}\``));
  if (start < 0) return "";
  const out = [lines[start]!];
  for (const l of lines.slice(start + 1)) {
    if (l.startsWith("- ") || l.trim() === "") break;
    out.push(l);
  }
  return out.join("\n");
}

describe("(a) düşünme alanı kısa özet ister, sürecin dökümünü istemez", () => {
  it("CLI talimatı: alan hâlâ zorunlu ve eylemden önce; kısa özet istiyor; eski döküm isteğinin sözcükleri yok", async () => {
    const instr = await cliConstText("DECISION_OUTPUT_INSTRUCTION");
    const bullet = fieldBullet(instr, "thinking");
    expect(bullet).toContain("(ZORUNLU)");
    expect(bullet).toContain("kısa özet");
    expect(bullet).toContain("hangi yönde");
    expect(bullet).toContain("her zaman DOLDUR");
    expect(instr.indexOf("- `thinking`")).toBeGreaterThan(-1);
    expect(instr.indexOf("- `thinking`")).toBeLessThan(instr.indexOf("- `action`"));
    for (const m of OLD_DUMP_MARKERS) expect(instr, m).not.toContain(m);
  }, 30_000);

  it("ikinci denemenin sıkı uyarısı düşünme alanından söz etmiyor, döküm de istemiyor (değişmedi)", async () => {
    const nudge = await cliConstText("STRICT_NUDGE");
    expect(nudge).toContain("ÖNCEKİ ÇIKTIDA GEÇERLİ JSON KARAR BULUNAMADI");
    expect(nudge).not.toContain("thinking");
    for (const m of OLD_DUMP_MARKERS) expect(nudge, m).not.toContain(m);
  }, 30_000);

  it("API araç şeması: thinking ilk özellik, zorunlu listesi aynı, açıklama kısa özet istiyor ve doldurulmasını söylüyor", () => {
    const props = DECIDE_ACTION_TOOL_SCHEMA.properties;
    expect(Object.keys(props)[0]).toBe("thinking");
    expect(props.thinking.type).toBe("string");
    expect(DECIDE_ACTION_TOOL_SCHEMA.required).toEqual(["action", "reason"]);
    const d = props.thinking.description;
    expect(d).toContain("kısa özet");
    expect(d).toContain("hangi yönde");
    expect(d).toContain("her zaman DOLDUR");
    for (const m of OLD_DUMP_MARKERS) expect(d, m).not.toContain(m);
  });
});

describe("(b) parseAgentDecision kısa özetle gelen kararı bugünkü gibi kabul eder", () => {
  it("kısa özet aynen alınır, öteki alanlar değişmez", () => {
    const summary = "Kullanıcı yeni bir özellik istiyor; tam akışı Faz 1'den başlatma yönünde karar verdim.";
    const r = parseAgentDecision({
      thinking: summary,
      action: "develop_new_or_iter",
      reason: "Yeni özellik isteği.",
    });
    expect(r.thinking).toBe(summary);
    expect(r.action).toBe("develop_new_or_iter");
    expect(r.reason).toBe("Yeni özellik isteği.");
  });

  it.each([
    ["boş metin", ""],
    ["alan yok", undefined],
    ["metin değil", 42],
  ])("thinking %s → alan konmaz, karar yine kabul edilir (bugünkü davranış)", (_ad, thinking) => {
    const input: Record<string, unknown> = { action: "chat", reason: "Selam verildi." };
    if (thinking !== undefined) input.thinking = thinking;
    const r = parseAgentDecision(input);
    expect(r.action).toBe("chat");
    expect(r.reason).toBe("Selam verildi.");
    expect("thinking" in r).toBe(false);
  });
});
