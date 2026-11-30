import { describe, expect, it } from "vitest";
import {
  countAcceptanceCriteria,
  decideMutationProbe,
  hasReproRedThenGreen,
  isBuildConfigFile,
  isCosmeticFile,
  isFeatureFile,
  isProdPath,
  isStaticOnlyChange,
  isStaticSafeAddedLine,
  filesInUnifiedDiff,
  isTestCommand,
  anchorTestCommand,
  commandSegments,
  pythonRunnerMissing,
  isTestPath,
  nonRuntimeProdExempt,
  staticProofPaths,
} from "../src/phase-8.js";

describe("isStaticSafeAddedLine (Faz 8 repro gate-fix #1 — eklenen satır runtime mı)", () => {
  it("tip/yorum/boş/import-type/re-export/kapanış → static-safe", () => {
    for (const l of [
      "",
      "  // açıklama",
      "/* blok */",
      "type Foo = { a: number }",
      "export interface User { id: string }",
      "import type { X } from './x'",
      "export type { Y } from './y'",
      "export { A, B } from './mod'",
      "}",
      "  );",
    ]) {
      expect(isStaticSafeAddedLine(l)).toBe(true);
    }
  });
  it("runtime statement/JSX/atama → static-safe DEĞİL", () => {
    for (const l of [
      "const x = compute()",
      "doThing();",
      "return <div>hi</div>",
      "if (x) y();",
      "import { useState } from 'react'", // değer import (tip değil) → runtime
      "export function handler() {}",
    ]) {
      expect(isStaticSafeAddedLine(l)).toBe(false);
    }
  });
});

describe("isStaticOnlyChange (Faz 8 repro gate-fix #1 — diff static-only mı)", () => {
  it("sadece silme (ölü-kod removal) → static-only (eklenen satır yok)", () => {
    const diff = [
      "diff --git a/src/util.ts b/src/util.ts",
      "--- a/src/util.ts",
      "+++ b/src/util.ts",
      "@@ -3,2 +0,0 @@",
      "-export function unused() { return 1 }",
      "-const dead = 5;",
    ].join("\n");
    expect(isStaticOnlyChange(diff)).toBe(true);
  });
  it("tip-only ekleme/değişim → static-only", () => {
    const diff = [
      "--- a/src/types.ts",
      "+++ b/src/types.ts",
      "@@ -1 +1,2 @@",
      "-type Id = string",
      "+type Id = string | number",
      "+export type Name = string",
    ].join("\n");
    expect(isStaticOnlyChange(diff)).toBe(true);
  });
  it("runtime kod eklenince → static-only DEĞİL (repro şart)", () => {
    const diff = [
      "--- a/src/svc.ts",
      "+++ b/src/svc.ts",
      "@@ -5 +5,2 @@",
      "-  const total = 0;",
      "+  const total = items.reduce((a, b) => a + b.price, 0);",
      "+  return total;",
    ].join("\n");
    expect(isStaticOnlyChange(diff)).toBe(false);
  });
  it("boş diff → false (sınıflandırılamaz, güvenli taraf)", () => {
    expect(isStaticOnlyChange("")).toBe(false);
    expect(isStaticOnlyChange("diff --git a/x b/x\n")).toBe(false);
  });
});

describe("isCosmeticFile (repro-gate kapsamı — v15.10)", () => {
  it("stil/markup/görsel/doküman → kozmetik (repro muaf)", () => {
    for (const f of ["src/styles.css", "a/b.scss", "index.html", "logo.svg", "icon.png", "README.md"]) {
      expect(isCosmeticFile(f)).toBe(true);
    }
  });
  it("kod/config → mantık (repro zorunlu)", () => {
    for (const f of ["src/validation.ts", "main.js", "server.py", "go.mod", "package.json", "x.tsx"]) {
      expect(isCosmeticFile(f)).toBe(false);
    }
  });
  it("uzantısız → kozmetik değil (güvenli taraf: mantık)", () => {
    expect(isCosmeticFile("Makefile")).toBe(false);
    expect(isCosmeticFile("LICENSE")).toBe(false);
  });
});

describe("isFeatureFile (BDD dış döngü görünür artefakt — YZLLM 2026-07-03)", () => {
  it(".feature dosyaları → true", () => {
    for (const f of ["features/auth.feature", "features/giris.feature", "a/b/x.FEATURE"]) {
      expect(isFeatureFile(f)).toBe(true);
    }
  });
  it("kod/test/doküman/node_modules → false", () => {
    for (const f of ["src/app.ts", "tests/auth.test.ts", "README.md", "node_modules/x/y.feature"]) {
      expect(isFeatureFile(f)).toBe(false);
    }
  });
  // REGRESYON-KİLİDİ: `.feature` mevcut sınıflandırıcıların HİÇBİRİNE uymaz →
  // tech-debt taramasına girmez, tdd-*-write saymaz, repro-gate'i tetiklemez
  // (çift sayım YOK). Bu davranış BDD tasarımının temelidir; kırılmasın.
  it("konvansiyonel features/ yolu test/prod/kozmetik DEĞİL (çift sayım + repro muafiyeti kilidi)", () => {
    const f = "features/auth.feature";
    expect(isTestPath(f)).toBe(false);
    expect(isProdPath(f)).toBe(false);
    expect(isCosmeticFile(f)).toBe(false);
  });
  // Nüans (mahkeme M2): bir `.feature` tests/ (veya __tests__/) altına yazılırsa isTestPath
  // ÖNCE kazanır → observeTool else if zincirinde bdd-scenario-write ATLANIR, tdd-test-write
  // yazılır. Bu bilinçli tasarım; gate etkilenmez (ikisi de required değil). Davranışı sabitle.
  it("tests/ altındaki .feature'da isTestPath öncelikli (else if bdd-scenario-write'ı atlar)", () => {
    for (const f of ["src/tests/auth.feature", "a/__tests__/x.feature"]) {
      expect(isFeatureFile(f)).toBe(true);
      expect(isTestPath(f)).toBe(true); // else if zincirinde bu önce eşleşir
    }
  });
});

describe("isBuildConfigFile (Faz 8 repro gate-fix #3 — build/test-tooling config mı)", () => {
  it("repo-kökü build/test config → true (repro muaf sınıfı)", () => {
    for (const f of [
      "playwright.config.ts",
      "vitest.config.ts",
      "jest.config.js",
      "next.config.mjs",
      "vite.config.ts",
      "tailwind.config.cjs",
      "eslint.config.js",
      "tsconfig.json",
      "tsconfig.build.json",
      "jsconfig.json",
      ".eslintrc",
      ".eslintrc.json",
      ".prettierrc",
      ".babelrc",
      "pytest.ini",
      "tox.ini",
      "./playwright.config.ts", // lider "./" normalize edilir
    ]) {
      expect(isBuildConfigFile(f)).toBe(true);
    }
  });
  it("prod kod / paket-manifesti / iç içe app-config → false (güvenli taraf: repro şart)", () => {
    for (const f of [
      "app/page.tsx",
      "src/server.ts",
      "components/Button.tsx",
      "package.json", // manifest: deps prod'u etkiler → config sayma
      "Cargo.toml",
      "go.mod",
      "src/app/app.config.ts", // iç içe → runtime app-config olabilir → kök şartı keser
      "packages/web/vitest.config.ts", // monorepo alt-config → güvenli tarafta (kök değil)
      "README.md", // kozmetik ama config değil
      "tests/foo.test.ts", // test ama config değil
    ]) {
      expect(isBuildConfigFile(f)).toBe(false);
    }
  });
});

describe("hasReproRedThenGreen (fix modu repro-first)", () => {
  const ev = (...es: string[]) => es.map((event) => ({ event }));

  it("tdd-red sonra tdd-green → true (repro yapıldı)", () => {
    expect(hasReproRedThenGreen(ev("tdd-red", "tdd-green"))).toBe(true);
    expect(hasReproRedThenGreen(ev("tdd-test-write", "tdd-red", "tdd-green", "tdd-green"))).toBe(true);
  });

  it("sadece tdd-green (repro yok) → false", () => {
    expect(hasReproRedThenGreen(ev("tdd-green", "tdd-green"))).toBe(false);
  });

  it("yeşil sonra kırmızı (sıra yanlış) → false", () => {
    expect(hasReproRedThenGreen(ev("tdd-green", "tdd-red"))).toBe(false);
  });

  it("boş → false", () => {
    expect(hasReproRedThenGreen([])).toBe(false);
  });
});

describe("countAcceptanceCriteria", () => {
  it("returns 0 for empty section", () => {
    expect(countAcceptanceCriteria("")).toBe(0);
  });

  it("counts AC1..ACn lines", () => {
    const section = `- **AC1**: foo
- **AC2**: bar
- **AC3**: baz`;
    expect(countAcceptanceCriteria(section)).toBe(3);
  });

  it("ignores non-AC bullets", () => {
    const section = `- **AC1**: foo
- something else
- **AC2**: bar
- **NOT_AC**: x`;
    expect(countAcceptanceCriteria(section)).toBe(2);
  });

  it("handles double-digit AC numbers", () => {
    const section = `- **AC1**: a
- **AC10**: b
- **AC25**: c`;
    expect(countAcceptanceCriteria(section)).toBe(3);
  });
});

describe("isTestCommand", () => {
  it("matches npm/pnpm/yarn test", () => {
    expect(isTestCommand("npm test")).toBe(true);
    expect(isTestCommand("npm t")).toBe(true);
    expect(isTestCommand("pnpm test")).toBe(true);
    expect(isTestCommand("yarn test")).toBe(true);
  });

  it("matches go test, mocha, rspec, phpunit", () => {
    expect(isTestCommand("go test ./...")).toBe(true);
    expect(isTestCommand("mocha tests/")).toBe(true);
    expect(isTestCommand("rspec spec/")).toBe(true);
    expect(isTestCommand("phpunit --testdox")).toBe(true);
  });

  it("matches bun test, deno test", () => {
    expect(isTestCommand("bun test")).toBe(true);
    expect(isTestCommand("deno test --allow-net")).toBe(true);
  });

  it("matches pytest, cargo test, vitest, jest", () => {
    expect(isTestCommand("pytest -v")).toBe(true);
    expect(isTestCommand("cargo test")).toBe(true);
    expect(isTestCommand("vitest run")).toBe(true);
    expect(isTestCommand("jest --watch")).toBe(true);
  });

  it("does not match non-test commands", () => {
    expect(isTestCommand("npm install")).toBe(false);
    expect(isTestCommand("echo test")).toBe(false);
    expect(isTestCommand("ls -la")).toBe(false);
  });
});

// Prompt 84 (koşu 18-69): çapanın yedek yolu 7 kez kullanıldı, 7'si de yanlıştı — borulu komut (çıkış kodu tail'in) ve
// yalnız "pytest" sözcüğü geçen kurulum komutu. Karar artık komut parçasının başına göre.
describe("isTestCommand — parça başında test koşucusu (prompt 84)", () => {
  it("tanınan: borulu, sarmalayıcılı, Python ve node koşucuları", () => {
    for (const c of [
      "npx vitest run tests/a.test.ts 2>&1 | tail -40",
      "python3 -m unittest discover -s tests -v 2>&1 | tail -40",
      ".venv/bin/python -m pytest -q 2>&1 | tail -20",
      ".venv/bin/pytest -q",
      "node --test tests/",
      "node tests/a.test.mjs",
      "npm run test",
      "npm run test:integration",
      "CI=1 npx --yes vitest run",
      "env CI=1 npm test",
      "timeout 300 npm test",
      "uv run pytest",
      "poetry run python -m pytest",
      "bundle exec rspec",
      "pnpm exec vitest",
      "cd /p && npx vitest run 2>&1 | tail -30 && echo done",
      // İnceleme bulgusu (kural 14): eski desenlerin tanıdığı biçimler korunur.
      "yarn test:unit",
      "pnpm test:unit",
      "yarn jest",
      "pnpm vitest run 2>&1 | tail -30",
      "npm exec -- vitest",
      "npx vitest@1.6.0 run",
      "npx -p vitest vitest run",
      "php vendor/bin/phpunit",
      "(npm test) | tail",
      'bash -c "npm test"',
      'NODE_OPTIONS="--a --b" npx vitest',
      "npm \\\n  test",
      "npm test -- --run",
    ]) {
      expect(isTestCommand(c), c).toBe(true);
    }
  });
  it("tanınmayan: okuyucu, kurucu ve yalnız koşucu adı geçen komutlar", () => {
    for (const c of [
      "cat vitest.config.js",
      "grep -r vitest .",
      "npm view vitest versions",
      "npm install -D vitest",
      "pip3 install --user pytest",
      "which pytest",
      "node -e 'console.log(1)'",
      "python3 -m venv .venv && .venv/bin/pip install -q pytest && echo OK",
      "python3 script.py",
      "yarn add -D vitest",
      "pnpm install",
    ]) {
      expect(isTestCommand(c), c).toBe(false);
    }
  });
});

// Prompt 85 eki: yorum satırındaki kesme işareti tırnak sanılıyor, arkasındaki test parçası görülmüyordu.
describe("isTestCommand — kabuk yorumları (prompt 85 eki)", () => {
  it("yorum satırındaki kesme işareti tırnak sayılmaz; ardından gelen test parçası tanınır", () => {
    expect(isTestCommand("# Let's try the suite\ncd /p && npx vitest run 2>&1 | tail -20")).toBe(true);
    expect(anchorTestCommand("# Let's try the suite\ncd /p && npx vitest run 2>&1 | tail -20")).toBe(
      "# Let's try the suite\ncd /p && npx vitest run 2>&1",
    );
  });
  it("tırnak ya da sözcük içindeki # yorum değildir, bölünmez", () => {
    expect(commandSegments('echo "a#b"')).toHaveLength(1);
    expect(commandSegments('echo "a#b"')[0]!.text).toBe('echo "a#b"');
    expect(commandSegments("echo a#b; npm test").map((s) => s.text.trim())).toEqual(["echo a#b", "npm test"]);
  });
});

describe("anchorTestCommand — çapa ilk test parçasının sonunda keser (prompt 84)", () => {
  it("ardından gelen boru, ||, && ve kalanı atılır; öndeki parçalar kalır", () => {
    expect(anchorTestCommand("source .venv/bin/activate 2>/dev/null; python3 -m unittest discover -s tests -v 2>&1 | tail -40")).toBe(
      "source .venv/bin/activate 2>/dev/null; python3 -m unittest discover -s tests -v 2>&1",
    );
    expect(anchorTestCommand("npm test || true")).toBe("npm test");
    expect(anchorTestCommand("cd /p && npx vitest run 2>&1 | tail -30 && echo done")).toBe("cd /p && npx vitest run 2>&1");
    expect(anchorTestCommand("npm install")).toBeNull();
  });
});

describe("pythonRunnerMissing — koşucu modülü yoksa doğrulanmadı (prompt 84)", () => {
  it("python -m pytest + 'No module named pytest' → eksik; başka modül eksikse değil", () => {
    expect(pythonRunnerMissing("python3 -m pytest tests/ -q 2>&1", "/usr/bin/python3: No module named pytest\n")).toBe(true);
    expect(pythonRunnerMissing("python3 -m pytest -q", "E   ModuleNotFoundError: No module named 'pytest_mock'\n")).toBe(false);
    expect(pythonRunnerMissing("npm test", "No module named pytest")).toBe(false);
  });
});

describe("nonRuntimeProdExempt — TEK generic repro muafiyeti (eski üç görev-sınıfı bloğunun yerini aldı)", () => {
  // 2026-07-16: repro zorunlu ⇔ değişenlerde static olduğu kanıtlanamayan runtime prod dosyası var.
  // Eski pin'lerin HEPSİ aynı sonucu vermeli (davranış koruma matrisi).

  it("cave: yalnız package.json değişti → MUAF (imkansız-repro döngüsü kırılır)", () => {
    expect(nonRuntimeProdExempt(["package.json"])).toBe(true);
  });
  it("prod runtime (.ts/.js) değişikliği → muaf DEĞİL (repro AYNEN zorunlu — gate çıtası düşmez)", () => {
    expect(nonRuntimeProdExempt(["routes/db.js"])).toBe(false);
    expect(nonRuntimeProdExempt(["src/app.ts"])).toBe(false);
  });
  it("karışık (package.json + prod .ts) → muaf DEĞİL (prod dosyası varsa repro zorunlu)", () => {
    expect(nonRuntimeProdExempt(["package.json", "src/app.ts"])).toBe(false);
  });
  it("eski config-only vakası (Vestel): kök playwright.config.ts (+ test/kozmetik) → MUAF", () => {
    expect(nonRuntimeProdExempt(["playwright.config.ts"])).toBe(true);
    expect(nonRuntimeProdExempt(["vitest.config.ts", "src/app.test.ts", "style.css"])).toBe(true);
  });
  it("iç içe app-config RUNTIME olabilir → muaf DEĞİL (kök şartı korunur)", () => {
    expect(nonRuntimeProdExempt(["src/app/app.config.ts"])).toBe(false);
  });
  it("eski test-only vakası (samsung): yalnız test dosyaları → MUAF", () => {
    expect(nonRuntimeProdExempt(["src/foo.test.ts", "tests/bar.py"])).toBe(true);
  });
  it("feature + config karışımı → MUAF (ikisi de runtime değil; eski üç blok bunu kaçırıyordu)", () => {
    expect(nonRuntimeProdExempt(["features/auth.feature", "vitest.config.ts"])).toBe(true);
  });
  it("null / boş liste → muaf DEĞİL (tespit güvenilmez → fail-safe repro kalır)", () => {
    expect(nonRuntimeProdExempt(null)).toBe(false);
    expect(nonRuntimeProdExempt([])).toBe(false);
  });
  it("DELTA (gate güçlenir): .php/.dart/.cs prod dosyası → muaf DEĞİL (eskiden test-only'den sızıyordu)", () => {
    expect(nonRuntimeProdExempt(["app/Kernel.php"])).toBe(false);
    expect(nonRuntimeProdExempt(["lib/main.dart"])).toBe(false);
    expect(nonRuntimeProdExempt(["Services/Auth.cs"])).toBe(false);
  });
});

describe("staticProofPaths — static kanıt diff'ine girecek dosyalar (MAHKEME FIX A2)", () => {
  it("kaynak-uzantısız ama davranış taşıyan dosyalar (json/sql/sh) kanıtta KALIR", () => {
    expect(staticProofPaths(["src/app.ts", "src/data.json", "db/init.sql", "run.sh"])).toEqual([
      "src/app.ts",
      "src/data.json",
      "db/init.sql",
      "run.sh",
    ]);
  });
  it("test ve kozmetik dosyalar dışlanır (kasıtlı delta)", () => {
    expect(staticProofPaths(["src/app.ts", "src/app.test.ts", "style.css"])).toEqual(["src/app.ts"]);
  });
  it("kök build-config kanıtta KALIR (config satırı static-safe değilse muafiyeti bozar)", () => {
    expect(staticProofPaths(["src/app.ts", "playwright.config.ts"])).toEqual([
      "src/app.ts",
      "playwright.config.ts",
    ]);
  });
});

describe("filesInUnifiedDiff — diff dosya başlıkları parse (MAHKEME FIX A3)", () => {
  it("+++/--- başlıklarından dosyaları toplar; İÇERİKTE geçen dosya adına aldanmaz", () => {
    const diff = [
      "diff --git a/src/index.ts b/src/index.ts",
      "--- a/src/index.ts",
      "+++ b/src/index.ts",
      "@@ -1,0 +2 @@",
      "+// moved duplicate logic into src/newModule.ts",
    ].join("\n");
    const files = filesInUnifiedDiff(diff);
    expect(files.has("src/index.ts")).toBe(true);
    // Eski substring kontrolünün yanıldığı yer: yorum içindeki ad DOSYA değildir.
    expect(files.has("src/newModule.ts")).toBe(false);
  });
  it("/dev/null (yeni/silinen dosya tarafı) yok sayılır; silinen dosya --- a/ ile görünür", () => {
    const diff = ["--- a/old.ts", "+++ /dev/null", "@@ -1 +0,0 @@", "-const x = 1;"].join("\n");
    const files = filesInUnifiedDiff(diff);
    expect(files.has("old.ts")).toBe(true);
    expect(files.has("/dev/null")).toBe(false);
  });
  it("boş diff → boş küme", () => {
    expect(filesInUnifiedDiff("").size).toBe(0);
  });
});

// ADLİ DENETİM BULGUSU (2026-09-10): sahte yeşil panzehiri (mutasyon probu) ve ondan bağımsız
// düşman test yazarı AYLARDIR hiç çalışmıyordu. Kök neden: prob, başka bir kararla (kapsam
// daraltmanın kapatılması) artık hiç doldurulmayan `changed_scope` alanına bağımlıydı ve alan
// boşsa ÇIPLAK bir `return;` ile dönüyordu. Ne kullanıcıya mesaj, ne denetim kaydı — 13 MB'lık
// canlı geçmişte probun kendi mesajı SIFIR kez geçiyor. Düşman testi de aynı fonksiyonun içinde,
// o dönüşün arkasında kaldığı için birlikte ölmüştü.
//
// Kararın "koşmuyorum" dalı artık tipte ZORUNLU gerekçe taşıyor; sessiz atlama yazmak için tipi
// bilerek delmek gerekir.
describe("decideMutationProbe (sahte yeşil panzehirinin sessizce ölmesini engelleyen karar)", () => {
  it("durumdaki kapsam doluysa onunla koşar", () => {
    const g = decideMutationProbe(["src/a.ts", "src/b.ts"], null);
    expect(g.run).toBe(true);
    if (g.run) expect(g.candidates).toEqual(["src/a.ts", "src/b.ts"]);
  });

  it("durum boş ama kapsam hesaplandıysa onunla koşar (asıl düzeltme: bağımlılık kırıldı)", () => {
    const g = decideMutationProbe([], ["src/c.ts"]);
    expect(g.run).toBe(true);
    if (g.run) expect(g.candidates).toEqual(["src/c.ts"]);
  });

  it("KOŞMAMA kararı HER ZAMAN gerekçe taşır — sessiz atlama tipçe imkânsız", () => {
    const hesaplanamadi = decideMutationProbe([], null);
    const degisiklikYok = decideMutationProbe([], []);
    for (const g of [hesaplanamadi, degisiklikYok]) {
      expect(g.run).toBe(false);
      if (!g.run) expect(g.reason.trim().length).toBeGreaterThan(0);
    }
  });

  it("iki farklı 'koşmadı' nedeni AYRI anlatılır (hesaplanamadı ≠ değişiklik yok)", () => {
    const a = decideMutationProbe([], null);
    const b = decideMutationProbe([], []);
    expect(a.run).toBe(false);
    expect(b.run).toBe(false);
    if (!a.run && !b.run) expect(a.reason).not.toBe(b.reason);
  });

  it("CANLI DURUM: cave koşusunda changed_scope hep boştu → eski kod sessizce dönüyordu", () => {
    // Bu, 94 iterasyon boyunca gerçekleşen durumun birebir kendisi. Artık gerekçeli duruyor.
    const g = decideMutationProbe([], []);
    expect(g.run).toBe(false);
  });

  it("girdi dizileri KOPYALANIR (çağıran listeyi sonradan değiştirirse karar bozulmasın)", () => {
    const src = ["src/a.ts"];
    const g = decideMutationProbe(src, null);
    src.push("src/sonradan.ts");
    if (g.run) expect(g.candidates).toEqual(["src/a.ts"]);
  });
});

// ADLİ DENETİM DÜZELTMESİ (2026-09-10) — Faz 8 kapısı "son OLAY" yerine "son TEST SONUCU"na bakıyor.
// Eski hâli güven katmanını sakat bırakıyordu: mutasyon probu ya da düşman testi anchor'dan sonra bir
// tanı olayı yazsaydı kapı yanlışlıkla düşerdi, bu yüzden ikisi de bilerek hiç iz bırakmıyordu — ve
// "temiz koştu" ile "hiç koşmadı" ayırt edilemez hâle geliyordu.
describe("Faz 8 kapısı: son test sonucu (tanı olayları kapıyı düşürmemeli)", () => {
  const RESULT_EVENTS = new Set(["tdd-green", "tdd-red", "tdd-unverified"]);
  /** phase-8.ts'teki hesabın birebir ikizi — sözleşmeyi kilitler. */
  const sonSonuc = (events: string[]): string | null => {
    const r = events.filter((e) => RESULT_EVENTS.has(e));
    return r.length > 0 ? r[r.length - 1]! : null;
  };

  it("anchor yeşilinden SONRA gelen tanı olayı sonucu değiştirmez", () => {
    expect(sonSonuc(["tdd-green", "mutation-probe-caught"])).toBe("tdd-green");
    expect(sonSonuc(["tdd-green", "mutation-probe-not-run", "adversarial-test-ran"])).toBe("tdd-green");
  });

  it("KRİTİK: test paketi KOŞAMADIYSA ajanın önceki yeşil beyanı sonuç sayılmaz", () => {
    // Bu tam da 'iddia, ölçümün yerine geçemez' kuralı. tdd-unverified sonuç ailesinde OLMASAYDI
    // buradaki son sonuç 'tdd-green' çıkardı ve ölçülemeyen bir koşu yeşil geçerdi.
    expect(sonSonuc(["tdd-green", "tdd-unverified"])).toBe("tdd-unverified");
    expect(sonSonuc(["tdd-green", "tdd-unverified", "mutation-probe-not-run"])).toBe("tdd-unverified");
  });

  it("kırmızı sonuç tanı olaylarının arkasında kaybolmaz", () => {
    expect(sonSonuc(["tdd-green", "tdd-red", "adversarial-test-ran"])).toBe("tdd-red");
  });

  it("hiç test sonucu yoksa null (eski davranışla aynı)", () => {
    expect(sonSonuc(["code-edit", "tdd-test-write"])).toBeNull();
  });

  it("GEÇMİŞ DAVRANIŞ KORUNUR: tanı olayı yokken sonuç eskisiyle birebir aynı", () => {
    // Canlı kayıttaki gerçek sıra (cave iterasyon 7): anchor yeşili son olaydı.
    const canli = ["tdd-test-write", "code-edit", "tdd-tech-debt-clean", "tdd-green", "tdd-green", "tdd-green"];
    expect(sonSonuc(canli)).toBe("tdd-green");
    expect(sonSonuc(canli)).toBe(canli[canli.length - 1]);
  });
});
