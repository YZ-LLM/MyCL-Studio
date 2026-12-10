// Prompt 219 (Ümit'in isteği, 2026-12-10: "dengeli sonnet 5.5 yüksek ultracode / güçlü opus 4.8 max ultracode"): Ayarlar'da güçlü
// ve dengeli sınıfın kendi ultracode anahtarı olur (varsayılan kapalı, yalnız abonelik). Açıkken o sınıfın modeliyle koşan çağrı,
// ultracode'a izin verilen türdeyse `--settings` içine `ultracode: true` alır ve `--effort` bugünkü kuralla aynen verilir. Kapının
// göremeyeceği kanıta bağlı çağrı türlerine (kod yazan ajan, tek atışlık çağrı, alt ajanın yasak olduğu politika) verilmez ve
// bu sohbete bir kez yazılır. Anahtar kapalıyken argv bugünküyle birebir aynı; genel efor `ultracode` eski yolla aynen kalır.
//
// Gerçek `claude` süreci başlatılmaz, model çağrılmaz: argv üreten saf işlevler, saf yardımcılar ve kaynak metni. Kum havuzu
// politikası "off" yapılır ki ayar üretimi ev dizinini listelemesin (`--settings` değeri yine üretilir). Ayar dosyası testleri
// MYCL_HOME ile geçici dizine yazar — kullanıcının ~/.mycl dosyasına dokunmaz.

import { mkdtemp, readFile, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setSandboxPolicy } from "../src/agent-sandbox.js";
import { buildCliRunArgs, type CliRunOpts } from "../src/cli-run.js";
import { buildCliSessionArgs, type CliSessionTurnOpts } from "../src/cli-session.js";
import {
  effortBaseForModel,
  mergeTierUltracode,
  persistClaudeCodeFlags,
  readClaudeCodeFlags,
  tierUltracodeForModel,
  tierUltracodeNotice,
  type MyclConfig,
} from "../src/config.js";
import {
  cliUltracodeAndEffort,
  PURE_REASONING_DISALLOWED_TOOLS,
  READ_ONLY_DISALLOWED_TOOLS,
  tierUltracodeAllowed,
  ZERO_TOOLS_DISALLOWED,
} from "../src/tool-policy.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const STRONG = "claude-opus-4-8";
const BALANCED = "claude-sonnet-5-5";
const OTHER = "claude-katalog-disi-test"; // hiçbir sınıfta olmayan model
const TIERS = { strong: STRONG, balanced: BALANCED };
const cfg = (byTier?: Record<string, unknown>, effort?: string, tiers: Record<string, string> = TIERS): MyclConfig =>
  ({
    selected_models: { model_tiers: tiers },
    claude_code_flags: { effort, ...(byTier ? { ultracode_by_tier: byTier } : {}) },
  }) as unknown as MyclConfig;
const src = (rel: string) => oneLine(codeText(readFileSync(new URL(rel, import.meta.url), "utf-8")));

/** Faz 3 (brief), Faz 4 (spec) ve Faz 7 (veritabanı tasarımı) ajanının politikası (`base/production-schema-cli-backend.ts`). */
const APPROVAL_POLICY = ["Write", "Edit", "NotebookEdit"];
const POLICIES: Array<[string, string[]]> = [
  ["onay ajanı (Faz 3/4/7)", APPROVAL_POLICY],
  ["salt okunur", [...READ_ONLY_DISALLOWED_TOOLS]],
  ["saf akıl yürütme (Faz 1/2/9 soruları)", [...PURE_REASONING_DISALLOWED_TOOLS]],
  ["araçsız", [...ZERO_TOOLS_DISALLOWED]],
  ["boş ret listesi", []],
];
const EFFORTS = [undefined, "low", "medium", "high", "xhigh", "max", "ultracode"] as const;
const TIER_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

const runBase = { systemPrompt: "s", userMessage: "u", modelId: "m", cwd: "/tmp/mycl-sinif-ultracode" };
const sessionBase = {
  sessionId: "00000000-0000-4000-8000-000000000000",
  resume: false,
  userMessage: "u",
  systemPrompt: "s",
  modelId: "m",
  cwd: "/tmp/mycl-sinif-ultracode",
};
const runArgs = (o: Record<string, unknown>) => buildCliRunArgs({ ...runBase, ...o } as unknown as CliRunOpts, null);
const sessionArgs = (o: Record<string, unknown>) =>
  buildCliSessionArgs({ ...sessionBase, ...o } as unknown as CliSessionTurnOpts, null);

function settingsOf(args: string[]): Record<string, unknown> {
  const i = args.indexOf("--settings");
  expect(i).toBeGreaterThanOrEqual(0);
  return JSON.parse(args[i + 1]!) as Record<string, unknown>;
}
const ultracodeOf = (args: string[]) => settingsOf(args).ultracode === true;
function effortOf(args: string[]): string | undefined {
  const i = args.indexOf("--effort");
  return i >= 0 ? args[i + 1] : undefined;
}

beforeAll(() => {
  setSandboxPolicy("off");
});

describe("(a) anahtar açıkken: --settings içinde ultracode, --effort korunur; iki sınıf ayrı", () => {
  it("onay ajanının oturumu: her sınıf eforunda ultracode eklenir ve efor bayrağı aynen kalır; argv'nin başka yeri değişmez", () => {
    for (const effort of TIER_EFFORTS) {
      const off = sessionArgs({ effort, disallowedTools: APPROVAL_POLICY, tierUltracode: false });
      const on = sessionArgs({ effort, disallowedTools: APPROVAL_POLICY, tierUltracode: true });
      expect(ultracodeOf(on), effort).toBe(true);
      expect(ultracodeOf(off), effort).toBe(false);
      expect(effortOf(on), effort).toBe(effort);
      expect(effortOf(off), effort).toBe(effort);
      // Tek fark `--settings` değerindeki ultracode alanı.
      expect(on.length).toBe(off.length);
      const si = on.indexOf("--settings");
      expect(on.filter((_, i) => i !== si + 1)).toEqual(off.filter((_, i) => i !== si + 1));
      const { ultracode, ...rest } = settingsOf(on);
      expect(ultracode).toBe(true);
      expect(rest).toEqual(settingsOf(off));
    }
  });

  it("efor yoksa da ultracode eklenir, efor bayrağı uydurulmaz", () => {
    const on = sessionArgs({ disallowedTools: APPROVAL_POLICY, tierUltracode: true });
    expect(ultracodeOf(on)).toBe(true);
    expect(effortOf(on)).toBeUndefined();
  });

  it("sınıf çözümü çağrının modelinden: güçlü ve dengeli anahtar birbirinden bağımsız", () => {
    const strongOn = cfg({ strong: true });
    expect(tierUltracodeForModel(strongOn, STRONG)).toBe(true);
    expect(tierUltracodeForModel(strongOn, BALANCED)).toBe(false);
    const balancedOn = cfg({ balanced: true });
    expect(tierUltracodeForModel(balancedOn, STRONG)).toBe(false);
    expect(tierUltracodeForModel(balancedOn, BALANCED)).toBe(true);
    const both = cfg({ strong: true, balanced: true });
    expect(tierUltracodeForModel(both, STRONG)).toBe(true);
    expect(tierUltracodeForModel(both, BALANCED)).toBe(true);
    for (const c of [strongOn, balancedOn, both]) {
      expect(tierUltracodeForModel(c, OTHER)).toBe(false);
      expect(tierUltracodeForModel(c, undefined)).toBe(false);
    }
    // Ümit'in ayarı: güçlü max, dengeli high, ikisinde ultracode → Faz 3/4/7 oturumunda iki modelde de ultracode + kendi eforu.
    const umit = {
      selected_models: { model_tiers: TIERS },
      claude_code_flags: {
        effort: "max",
        effort_by_tier: { strong: "max", balanced: "high" },
        ultracode_by_tier: { strong: true, balanced: true },
      },
    } as unknown as MyclConfig;
    for (const [model, want] of [[STRONG, "max"], [BALANCED, "high"]] as const) {
      const a = sessionArgs({
        modelId: model,
        effort: effortBaseForModel(umit, model),
        disallowedTools: APPROVAL_POLICY,
        tierUltracode: tierUltracodeForModel(umit, model),
      });
      expect(ultracodeOf(a), model).toBe(true);
      expect(effortOf(a), model).toBe(want);
    }
  });

  it("iki sınıf aynı model: açık olan sınıfın anahtarı geçerli (güçlü önce, kapalıysa dengeli)", () => {
    const same = { strong: STRONG, balanced: STRONG };
    expect(tierUltracodeForModel(cfg({ balanced: true }, undefined, same), STRONG)).toBe(true);
    expect(tierUltracodeForModel(cfg({ strong: true }, undefined, same), STRONG)).toBe(true);
    expect(tierUltracodeForModel(cfg({}, undefined, same), STRONG)).toBe(false);
  });

  it("yalnız tam true açar: alan yok, boş nesne ya da true dışı değer kapalı sayılır", () => {
    for (const byTier of [undefined, {}, { strong: "true" }, { strong: 1 }, { strong: false }, { cheap: true }]) {
      expect(tierUltracodeForModel(cfg(byTier as Record<string, unknown> | undefined), STRONG), JSON.stringify(byTier)).toBe(false);
    }
  });
});

describe("(b) genel efor ultracode ve anahtar kapalı: bugünkü argv", () => {
  it("tek kaynak kuralı: ultracode ayarda, efor bayrağı yok; anahtar açık olsa da aynı", () => {
    expect(cliUltracodeAndEffort("ultracode", false)).toEqual({ ultracode: true, effortArgs: [] });
    expect(cliUltracodeAndEffort("ultracode", true)).toEqual({ ultracode: true, effortArgs: [] });
    expect(cliUltracodeAndEffort("high", false)).toEqual({ ultracode: false, effortArgs: ["--effort", "high"] });
    expect(cliUltracodeAndEffort("high", true)).toEqual({ ultracode: true, effortArgs: ["--effort", "high"] });
    expect(cliUltracodeAndEffort(undefined, false)).toEqual({ ultracode: false, effortArgs: [] });
  });

  it("sınıf eforu boşken genel ultracode her modelde eski yol: --settings ultracode, --effort yok", () => {
    for (const byTier of [undefined, { strong: true }, { strong: true, balanced: true }]) {
      const c = cfg(byTier, "ultracode");
      for (const model of [STRONG, BALANCED, OTHER]) {
        const effort = effortBaseForModel(c, model);
        expect(effort).toBe("ultracode");
        for (const [name, policy] of POLICIES) {
          const s = sessionArgs({ modelId: model, effort, disallowedTools: policy, tierUltracode: tierUltracodeForModel(c, model) });
          expect(ultracodeOf(s), `${model}/${name}`).toBe(true);
          expect(effortOf(s), `${model}/${name}`).toBeUndefined();
          const r = runArgs({ modelId: model, effort, disallowedTools: policy, tierUltracode: tierUltracodeForModel(c, model) });
          expect(ultracodeOf(r), `${model}/${name}`).toBe(true);
          expect(effortOf(r), `${model}/${name}`).toBeUndefined();
        }
      }
    }
  });
});

describe("(c) kural 14: anahtar kapalıyken argv birebir aynı", () => {
  it("iki çalıştırıcı, her efor ve her politika: false ile alan hiç verilmemiş aynı argv; bugünkü kural", () => {
    for (const effort of EFFORTS) {
      for (const [name, policy] of POLICIES) {
        const label = `${effort}/${name}`;
        const runOmitted = runArgs({ effort, disallowedTools: policy });
        expect(runArgs({ effort, disallowedTools: policy, tierUltracode: false }), label).toEqual(runOmitted);
        const sesOmitted = sessionArgs({ effort, disallowedTools: policy });
        expect(sessionArgs({ effort, disallowedTools: policy, tierUltracode: false }), label).toEqual(sesOmitted);
        for (const a of [runOmitted, sesOmitted]) {
          expect(ultracodeOf(a), label).toBe(effort === "ultracode");
          expect(effortOf(a), label).toBe(effort === "ultracode" ? undefined : effort);
        }
      }
    }
  });

  it("üç çalıştırıcıda eski ikili kontrol kalmadı; ultracode ve efor bayrağı tek kaynaktan", () => {
    for (const file of ["../src/cli-run.ts", "../src/cli-session.ts", "../src/codegen/cli-backend.ts"]) {
      const t = src(file);
      expect(t, file).not.toContain('=== "ultracode"');
      expect(t, file).not.toContain('!== "ultracode"');
      expect(t, file).toContain("cliUltracodeAndEffort(");
      expect(t, file).toContain("args.push(...uc.effortArgs);");
    }
  });
});

describe("(c) ayar: birleştirme, kayıt ve geri bildirim", () => {
  it("mergeTierUltracode: true açar, false kapatır, öteki değer o sınıfı olduğu gibi bırakır", () => {
    expect(mergeTierUltracode(undefined, { strong: true })).toEqual({ strong: true });
    expect(mergeTierUltracode({ strong: true }, { balanced: true })).toEqual({ strong: true, balanced: true });
    expect(mergeTierUltracode({ strong: true, balanced: true }, { strong: false })).toEqual({ balanced: true });
    expect(mergeTierUltracode({ strong: true }, { strong: false })).toBeUndefined();
    expect(mergeTierUltracode({ strong: true }, { strong: "evet", balanced: 1 })).toEqual({ strong: true });
    expect(mergeTierUltracode({ balanced: true }, { cheap: true } as Record<string, unknown>)).toEqual({ balanced: true });
    expect(mergeTierUltracode(undefined, undefined)).toBeUndefined();
    expect(mergeTierUltracode({ strong: "true" } as unknown as Record<string, boolean>, {})).toBeUndefined();
  });

  describe("ayar dosyası", () => {
    let dir = "";
    let prevHome: string | undefined;
    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), "mycl-tier-ultracode-"));
      prevHome = process.env.MYCL_HOME;
      process.env.MYCL_HOME = dir;
    });
    afterEach(async () => {
      if (prevHome === undefined) delete process.env.MYCL_HOME;
      else process.env.MYCL_HOME = prevHome;
      await rm(dir, { recursive: true, force: true });
    });

    it("açılan anahtar kaydedilip okunur; kapatılınca alan dosyadan düşer; eski dosyada alan yok", async () => {
      expect((await readClaudeCodeFlags()).ultracode_by_tier).toBeUndefined();
      await persistClaudeCodeFlags({ ultracode_by_tier: mergeTierUltracode(undefined, { strong: true, balanced: true }) });
      expect((await readClaudeCodeFlags()).ultracode_by_tier).toEqual({ strong: true, balanced: true });
      const flags = await readClaudeCodeFlags();
      await persistClaudeCodeFlags({
        ultracode_by_tier: mergeTierUltracode(flags.ultracode_by_tier, { strong: false, balanced: false }),
      });
      expect((await readClaudeCodeFlags()).ultracode_by_tier).toBeUndefined();
      expect(await readFile(join(dir, "config.json"), "utf-8")).not.toContain("ultracode_by_tier");
    });
  });

  it("kablolama: kaydetme anahtarı modellerden ayırır ve kuralla yazar; ✅ iletisi yazar; okuma olayı taşır; arayüz gönderir", () => {
    const idx = src("../src/index.ts");
    expect(idx).toContain("const { multi_agent_selection: _droppedMultiAgent, tier_ultracode, ...sel } = rest");
    expect(idx).toContain(
      "flagsPatch.ultracode_by_tier = mergeTierUltracode((await readClaudeCodeFlags()).ultracode_by_tier, tier_ultracode);",
    );
    expect(idx).toContain("• Ultracode (abonelik) → ${tierUltracodeSummary(fresh)}");
    expect(idx).toContain('return `güçlü: ${on("strong")} · dengeli: ${on("balanced")}`;');
    expect(idx).toContain("tier_ultracode: flags.ultracode_by_tier ?? {},");
    const app = src("../../src/App.tsx");
    expect(app).toContain("...(opts?.tierUltracode ? { tier_ultracode: opts.tierUltracode } : {}),");
    expect(app).toContain("setCurrentTierUltracode(ev.data.tier_ultracode ?? {});");
    expect(app).toContain("currentTierUltracode={currentTierUltracode}");
    const settings = src("../../src/components/Settings.tsx");
    expect(settings).toContain("data-testid={`settings-tier-ultracode-${tier}`}");
    expect(settings).toContain("checked={tierUltracodeSel[tier] === true}");
    expect(settings).toContain(
      "tierUltracode: { strong: tierUltracodeSel.strong === true, balanced: tierUltracodeSel.balanced === true, },",
    );
    expect(settings).toContain("setTierUltracodeSel(currentTierUltracode ?? {});");
    // G: bayat model notu kalktı (koşul model adı değil, xhigh desteği). Not açıklama satırında olduğu için ham metne bakılır.
    expect(settings).not.toContain("Opus 4.7/4.8");
    const rawConfig = readFileSync(new URL("../src/config.ts", import.meta.url), "utf-8");
    expect(rawConfig).not.toContain("SADECE Opus 4.7/4.8");
    expect(rawConfig).toContain("model xhigh eforu desteklemiyorsa kullanılamaz");
  });
});

describe("(d) kapı kör olmasın: ultracode verilmeyen çağrı türleri", () => {
  it("karar işlevi: yalnız oturum çalıştırıcısı + alt ajana izin veren politika", () => {
    for (const [name, policy] of POLICIES) {
      const allows = name === "onay ajanı (Faz 3/4/7)" || name === "boş ret listesi";
      expect(tierUltracodeAllowed("session", policy), name).toBe(allows);
      expect(tierUltracodeAllowed("single-shot", policy), name).toBe(false);
      expect(tierUltracodeAllowed("codegen", policy), name).toBe(false);
    }
    // Politika verilmeyen çağrı araçsız sayılır (tool-policy.effectiveDisallowedTools) → alt ajan yok → ultracode yok.
    expect(tierUltracodeAllowed("session", undefined)).toBe(false);
    // Kod yazan arka ucun gerçek politikası alt ajanı yasaklamasa da verilmez (yazma kanıtı akıştaki olaylardan okunur).
    expect(tierUltracodeAllowed("codegen", [])).toBe(false);
  });

  it("tek atışlık çağrı: anahtar açık verilse de ultracode eklenmez, efor bayrağı aynen", () => {
    for (const effort of TIER_EFFORTS) {
      for (const [name, policy] of POLICIES) {
        const on = runArgs({ effort, disallowedTools: policy, tierUltracode: true });
        expect(ultracodeOf(on), `${effort}/${name}`).toBe(false);
        expect(effortOf(on), `${effort}/${name}`).toBe(effort);
        expect(on, `${effort}/${name}`).toEqual(runArgs({ effort, disallowedTools: policy }));
      }
    }
  });

  it("oturumda alt ajanın yasak olduğu politika (Faz 1/2/9 soruları, salt okunur, araçsız): ultracode eklenmez", () => {
    for (const [name, policy] of POLICIES.filter(([n]) => n !== "onay ajanı (Faz 3/4/7)" && n !== "boş ret listesi")) {
      const on = sessionArgs({ effort: "high", disallowedTools: policy, tierUltracode: true });
      expect(ultracodeOf(on), name).toBe(false);
      expect(on, name).toEqual(sessionArgs({ effort: "high", disallowedTools: policy }));
    }
  });

  it("kablolama: kod yazan arka uç karar işlevinden geçer; iki oturum çağıranı ve orkestratör modelin anahtarını verir", () => {
    const backend = src("../src/codegen/cli-backend.ts");
    expect(backend).toContain(
      'tierUltracodeForModel(opts.config, opts.modelId) && tierUltracodeAllowed("codegen", codegenDisallowedTools(opts.tag)),',
    );
    expect(src("../src/cli-run.ts")).toContain('opts.tierUltracode === true && tierUltracodeAllowed("single-shot", opts.disallowedTools),');
    expect(src("../src/cli-session.ts")).toContain('opts.tierUltracode === true && tierUltracodeAllowed("session", opts.disallowedTools),');
    for (const file of [
      "../src/base/production-schema-cli-backend.ts",
      "../src/base/qa-askq-cli-backend.ts",
      "../src/orchestrator-agent/cli-orchestrator.ts",
    ]) {
      expect(src(file), file).toContain("tierUltracode: tierUltracodeForModel(");
    }
  });

  it("görünür bildirim: hiçbir sınıf açık değilse yok; açıksa sınıfı, modeli, verilen ve verilmeyen çağrı türlerini söyler", () => {
    expect(tierUltracodeNotice(cfg())).toBeNull();
    expect(tierUltracodeNotice(cfg({}))).toBeNull();
    expect(tierUltracodeNotice(cfg({ strong: false }))).toBeNull();
    const line = tierUltracodeNotice(cfg({ strong: true, balanced: true }))!;
    expect(line).toContain(`güçlü sınıf (${STRONG})`);
    expect(line).toContain(`dengeli sınıf (${BALANCED})`);
    expect(line).toContain("Faz 3 (brief), Faz 4 (spec) ve Faz 7 (veritabanı tasarımı)");
    expect(line).toContain("Kod yazan ajanlara verilmiyor");
    expect(line).toContain("Tek atışlık çağrılara da verilmiyor");
    expect(line).toContain("Alt ajanın yasak olduğu çağrılara");
    expect(tierUltracodeNotice(cfg({ balanced: true }))).not.toContain("güçlü sınıf");
  });

  it("bildirim çağrı başına değil: proje açılışı başına bir kez, ayar değişince yeniden (tekilleştirici anahtar)", () => {
    const idx = src("../src/index.ts");
    expect(idx).toContain('const once = modelChoiceLineIfChanged("tier-ultracode", line);');
    // Yükleme yolu (açılış ve kaydetme) ile ayar zaten yüklüyken proje açılışı — iki yer, çalıştırıcılarda hiç yok.
    expect(idx.match(/emitTierUltracodeNotice\(runtime\.config\)/g)?.length).toBe(2);
    for (const file of ["../src/cli-run.ts", "../src/cli-session.ts", "../src/codegen/cli-backend.ts"]) {
      expect(src(file), file).not.toContain("tierUltracodeNotice");
    }
  });
});
