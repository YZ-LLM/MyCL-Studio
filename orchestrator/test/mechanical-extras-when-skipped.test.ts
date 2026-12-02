// Ana tarama atlanınca ek taramalar koşsun mu (Faz 13 güvenlik boşluğu).
//
// KÖK NEDEN (2026-08-03, kodda doğrulandı): `run()` "ana tarama skipped → hemen dön" diyordu. Faz 13'te ana
// komut stack profilinden geliyor ve dart/deno/flutter/swift profillerinde BOŞ → o projelerde semgrep,
// gizli anahtar taraması, güvenlik başlıkları, içerik güvenlik politikası dahil HİÇBİR güvenlik taraması
// koşmuyordu. Kullanıcının "hiçbir katmanda güvenlik açığı olmasın" hedefinin tam tersi: sıfır doğrulama.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MechanicalRunnerBase,
  toolErrorSkipMessage,
  toolReasonLine,
} from "../src/base/mechanical-runner.js";
import { PHASE_SPECS } from "../src/phase-registry.js";
import type { State } from "../src/types.js";

let projectRoot: string;
const fakeState = (): State => ({
  current_phase: 13,
  session_id: "t",
  spec_approved: false,
  project_root: projectRoot,
  created_at: 0,
  updated_at: 0,
  // stack YOK → profile_resolve_null → ana tarama atlanır (dart/deno/flutter/swift durumunun aynısı)
});

beforeEach(async () => {
  projectRoot = await mkdtemp(join(tmpdir(), "mycl-extras-"));
});
afterEach(async () => {
  await rm(projectRoot, { recursive: true, force: true });
});

describe("ana tarama atlanınca ek taramalar", () => {
  it("VARSAYILAN (bayrak yok): eski davranış — ek taramalar KOŞMAZ", async () => {
    const runner = new MechanicalRunnerBase({
      tag: "t-old",
      phaseId: 13,
      state: fakeState(),
      mechanical: {
        scan_cmd: { type: "profile_key", key: "security" }, // stack yok → resolve null → skipped
        max_rescans: 0,
        skip_unless: "always",
        extra_scans: [{ name: "semgrep", cmd: "true" }],
      },
      pass_event: "security-pass",
    });
    const out = await runner.run();
    expect(out.kind).toBe("skipped");
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit).not.toContain("semgrep-pass"); // ek tarama hiç koşmadı (eski sözleşme korunuyor)
  });

  it("BAYRAK AÇIK: ana tarama atlansa da ek taramalar KOŞAR, atlama GÖRÜNÜR kalır", async () => {
    const runner = new MechanicalRunnerBase({
      tag: "t-new",
      phaseId: 13,
      state: fakeState(),
      mechanical: {
        scan_cmd: { type: "profile_key", key: "security" },
        max_rescans: 0,
        skip_unless: "always",
        run_extras_when_main_skipped: true,
        extra_scans: [{ name: "semgrep", cmd: "true" }],
      },
      pass_event: "security-pass",
    });
    const out = await runner.run();
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit).toContain("semgrep-pass"); // güvenlik taraması GERÇEKTEN koştu
    expect(audit).toContain("phase-13-skipped"); // ana boyutun atlandığı yine görünür (sahte "tarandı" yok)
    expect(out.kind).toBe("skipped"); // dürüst: ana boyut doğrulanmadı → özet sarı kalır
  });

  it("BAYRAK AÇIK + ek tarama bulgu buldu → faz FAIL (bulgu yutulmaz)", async () => {
    const runner = new MechanicalRunnerBase({
      tag: "t-fail",
      phaseId: 13,
      state: fakeState(),
      mechanical: {
        scan_cmd: { type: "profile_key", key: "security" },
        max_rescans: 0,
        skip_unless: "always",
        run_extras_when_main_skipped: true,
        extra_scans: [{ name: "semgrep", cmd: "false" }],
      },
      pass_event: "security-pass",
      fail_event: "security-fail",
    });
    const out = await runner.run();
    expect(out.kind).toBe("fail");
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit).toContain("semgrep-fail");
  });
});

describe("faz kaydı sözleşmesi", () => {
  it("Faz 13 bayrağı AÇIK (dört stack'teki sıfır tarama boşluğu kapalı)", () => {
    expect(PHASE_SPECS[13]?.mechanical_config?.run_extras_when_main_skipped).toBe(true);
  });

  it("Faz 12 bayrağı AÇIK (19 stack'in 13'ünde perf komutu yok — ölçüm yine de koşmalı)", () => {
    // Stack bağımsız iki ölçüm (paket boyutu + sayfa skoru) profil komutundan BAĞIMSIZ çalışır.
    expect(PHASE_SPECS[12]?.mechanical_config?.run_extras_when_main_skipped).toBe(true);
    const names = (PHASE_SPECS[12]?.mechanical_config?.extra_scans ?? []).map((e) => e.name);
    expect(names).toContain("bundle-budget");
    expect(names).toContain("perf-web");
  });

  // BİLEREK DEĞİŞTİ (YZLLM 2026-09-12: "aracın tek dile bağlı olma ihtimalini ortadan kaldır").
  // Faz 11 bu kilidin İÇİNDEYDİ, yani "ana tarama atlanırsa hiçbir şey koşmaz" davranışı korunuyordu.
  // Adli denetim o davranışın kendisinin bug olduğunu gösterdi: `simplify` komutu 19 profilin yalnız
  // 4'ünde tanımlı ve orada da ts-prune (TypeScript'e bağlı) → cave'in 94 iterasyonunda Faz 11 BİR KEZ
  // bile koşmadı. Eski davranış boşluğu koruyordu; yerine stack bağımsız taban kondu.
  it("Faz 11 bayrağı AÇIK (simplify 19 stack'in yalnız 4'ünde var, orada da tek dile bağlı)", () => {
    expect(PHASE_SPECS[11]?.mechanical_config?.run_extras_when_main_skipped).toBe(true);
    const names = (PHASE_SPECS[11]?.mechanical_config?.extra_scans ?? []).map((e) => e.name);
    expect(names).toContain("simplify-agnostic");
  });

  it("Faz 11 atlama mesajı GERÇEK nedeni söyler (uydurma araç sorunu değil)", () => {
    const extra = (PHASE_SPECS[11]?.mechanical_config?.extra_scans ?? [])
      .find((e) => e.name === "simplify-agnostic");
    expect(extra?.tool_error_codes).toContain(3);
    expect(toolErrorSkipMessage("simplify-agnostic", 3, extra?.tool_error_note)).toContain(
      "taranacak ürün kaynak dosyası bulunamadı",
    );
  });

  it("REGRESYON KİLİDİ: neden yoksa ESKİ mesaj aynen kalır", () => {
    expect(toolErrorSkipMessage("semgrep", 2)).toBe(
      "⏭ semgrep atlandı — araç düzgün çalışmadı (çıkış kodu 2; bulgu değil, araç/sürüm sorunu).",
    );
    expect(toolErrorSkipMessage("semgrep", 2, undefined, "   ")).toContain("araç düzgün çalışmadı");
  });

  // CANLI KANIT (2026-09-12, tarayıcı koşusu): tek ekranda bundle-budget, db-schema-perf ve perf-web
  // birlikte "araç/sürüm sorunu" dedi; üç araç da sağlamdı, fixture'da ölçülecek şey yoktu.
  it("aracın KENDİ açıkladığı neden kullanılır (sebep uydurulmaz)", () => {
    const says = toolReasonLine("bundle-budget", "bundle-budget: dist içinde ölçülebilir varlık yok\n", "");
    expect(says).toBe("dist içinde ölçülebilir varlık yok"); // araç adı tekrarlanmaz
    expect(toolErrorSkipMessage("bundle-budget", 3, undefined, says)).toBe(
      "⏭ bundle-budget atlandı — dist içinde ölçülebilir varlık yok (çıkış kodu 3; bulgu değil).",
    );
  });

  it("aracın açıklaması sabit nottan ÖNCE gelir (kaynağından gelen bilgi daha doğru)", () => {
    expect(toolErrorSkipMessage("x", 3, "sabit not", "araç ne dediyse")).toContain("araç ne dediyse");
  });

  it("çıktı yoksa neden üretilmez; uzun çıktı kesilir", () => {
    expect(toolReasonLine("x", "", "")).toBeUndefined();
    expect(toolReasonLine("x", "\n\n", "  \n")).toBeUndefined();
    expect((toolReasonLine("x", "y".repeat(500), "") ?? "").length).toBe(160);
  });

  // BİLEREK DEĞİŞTİ (prompt 117, deneme 91): Faz 10 bu kilidin içindeydi. İşletim sistemi ruff'ı engelleyince MyCL'in
  // stack'ten bağımsız kod kalitesi, mimari ve giriş zinciri denetimleri hiç koşmuyordu → bayrak açıldı (ayrıntı:
  // test/phase-10-extras-when-skipped.test.ts).
  it("Faz 10 bayrağı AÇIK (ana lint yoksa ya da engellenirse ek kontroller yine koşar)", () => {
    expect(PHASE_SPECS[10]?.mechanical_config?.run_extras_when_main_skipped).toBe(true);
  });

  it("REGRESYON KİLİDİ: geri kalan mekanik fazlar bayrağı AÇMAZ (davranışları değişmedi)", () => {
    for (const id of [14, 15, 16, 17]) {
      expect(PHASE_SPECS[id as 10]?.mechanical_config?.run_extras_when_main_skipped ?? false).toBe(false);
    }
  });
});

// MAHKEME BULGUSU (2026-08-03): ana komut yoksa ama stack bağımsız alt taramalar GERÇEKTEN koştuysa
// bu boyut ölçülmüştür. Eskiden özet her turda "DOĞRULANMADI" deyip gereksiz "aracı kur" işi açıyordu
// (node projelerinde `npm run perf` script'i yok — ölçümü alt taramalar yapıyor).
describe("kapsama kanıtı", () => {
  it("ana tarama atlandı + ek tarama koştu → 'covered-by-extras' olayı yazılır", async () => {
    const runner = new MechanicalRunnerBase({
      tag: "t-cov",
      phaseId: 12,
      state: fakeState(),
      mechanical: {
        scan_cmd: { type: "profile_key", key: "perf" },
        max_rescans: 0,
        skip_unless: "always",
        run_extras_when_main_skipped: true,
        extra_scans: [{ name: "bundle-budget", cmd: "true" }],
      },
      pass_event: "perf-pass",
    });
    await runner.run();
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit).toContain("phase-12-covered-by-extras");
    expect(audit).toContain("bundle-budget");
  });

  it("ek taramaların HEPSİ atlandıysa kapsama olayı YAZILMAZ (sahte kapsama yok)", async () => {
    const runner = new MechanicalRunnerBase({
      tag: "t-nocov",
      phaseId: 12,
      state: fakeState(),
      mechanical: {
        scan_cmd: { type: "profile_key", key: "perf" },
        max_rescans: 0,
        skip_unless: "always",
        run_extras_when_main_skipped: true,
        extra_scans: [{ name: "bundle-budget", cmd: "definitely-not-a-real-binary-xyz" }],
      },
      pass_event: "perf-pass",
    });
    await runner.run();
    const audit = await readFile(join(projectRoot, ".mycl/audit.log"), "utf-8");
    expect(audit).not.toContain("phase-12-covered-by-extras");
  });
});

// Prompt 82 (koşu 69): gitleaks sabit `src/` taradığı için `src/` olmayan projede "FTL stat src/" ile düştü (çıkış 1 = sızıntı
// kodu sanıldı); `src/` olan projede sunucu ve kök dosyalar taranmıyordu.
describe("Faz 13 gitleaks — projenin tamamı, araç hatası sızıntıdan ayrı", () => {
  const gl = PHASE_SPECS[13]?.mechanical_config?.extra_scans?.find((e) => e.name === "gitleaks");
  it("komut projenin tamamını tarar; sızıntı 5 ile çıkar; ayar dosyası var", () => {
    expect(gl).toBeDefined();
    expect(gl!.cmd).not.toContain("src/");
    expect(gl!.cmd).toContain("--source .");
    expect(gl!.cmd).toContain("--exit-code 5");
    const cfg = /--config "([^"]+)"/.exec(gl!.cmd)?.[1];
    expect(cfg).toBeDefined();
    expect(existsSync(cfg!)).toBe(true);
  });
  it("gitleaks çalışamadı (1) ve bayrak tanınmadı (126) bulgu değil, görünür atlama", () => {
    expect(gl!.tool_error_codes).toEqual(expect.arrayContaining([1, 126]));
  });
});
