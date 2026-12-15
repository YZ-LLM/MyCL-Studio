#!/usr/bin/env node
// scripts/function-size.mjs — MyCL'in kendi kaynağında fonksiyon boyu denetimi (prompt 258).
//
// Kural (Ümit, 2026-12-15): yorum ve boş satırlar çıkınca hiçbir fonksiyon 200 kod satırını geçemez; eskiler de yeniler de.
// Yalnız MyCL'in kendi kodunu ölçer: git'in izlediği .ts .tsx .mts .cts .js .jsx .mjs .cjs dosyaları, `prototypes/` altı
// ve `.d.ts` hariç. MyCL'in hedef projelerde koşturduğu hiçbir kapıya, şablona ya da profile bu sınır eklenmez.
// `scripts/check.sh` 10. adımı bunu çağırır. Rust kabuğu (`src-tauri/src`) bu betikle ölçülmez.
//
// Boy: işlevin ilk simgesinin satırından (JSDoc ve baştaki yorum hariç) son satırına kadar, üzerinde en az bir simge
// bulunan satır sayısı. Yalnız yorum ya da boşluk olan satır sayılmaz; çok satırlı metin sabitinin her satırı sayılır.
// İç içe işlevin satırları dıştakine de sayılır. Tek muafiyet: test dosyasında doğrudan `describe` ya da `suite`
// çağrısına verilen geri çağrı ölçülmez (`it`, `test` ve kanca geri çağrıları ölçülür).
//
// İkinci kural (Ümit, 2026-12-15, prompt 259): 80 kod satırını geçen fonksiyon kendi dosyasında durur. Birim, dosyanın
// en üst düzeyindeki her deyimdir (fonksiyon, sınıf, değişken bildirimi, dışa aktarım ifadesi; sınıf tek birimdir).
// İçinde (iç içe olanlar dahil) boyu 80'i geçen en az bir işlev bulunan birim büyüktür. Bir dosyada en çok BİR büyük birim
// bulunur; aynı dosyadaki küçük yardımcılar serbesttir. Boy ve `describe` muafiyeti birinci kuralınkiyle aynıdır.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const LIMIT = 200;
const BIG = 80;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);

// ── Dondurulmuş liste: 200 kod satırını bugün geçen işlevler, bugünkü boylarında ──
// Kurallar:
// - Listeye giriş eklenmez. Tavan yükseltilmez. İstisna yolu yok: bir fonksiyon gerçekten bölünemiyorsa dur, danışmana
//   bildir; istisnaya Ümit karar verir.
// - Boy küçülünce tavan aynı değişiklikte yeni boya indirilir; 200'e inen giriş silinir.
// - Fonksiyon başka dosyaya taşınır ya da adı değişirse girişin yolu ve adı güncellenir; tavan yükselmez.
// Her giriş: [tavan, dosya, ad]. Eşleşme dosya yolu ve adla yapılır, satır numarasıyla değil.
// İlk tavanlar bu betiğin `0ad9813` sürümündeki ölçümüdür.
const FROZEN = [
  [1440, "orchestrator/src/index.ts", "advanceToNextPhaseInner"],
  [1054, "orchestrator/src/index.ts", "handleAskqAnswer"],
  [520, "orchestrator/src/index.ts", "failPhase"],
  [402, "orchestrator/src/index.ts", "executeAgentDecision"],
  [345, "orchestrator/src/index.ts", "handleOpenProjectInner"],
  [270, "orchestrator/src/index.ts", "dispatchRiskFixes"],
  [260, "orchestrator/src/index.ts", "runRealAppGateAtPipelineEnd"],
  [205, "orchestrator/src/index.ts", "executeDispatchedIntent"],
  [841, "orchestrator/src/phase-5.ts", "Phase5Controller.runInner"],
  [484, "orchestrator/src/phase-0.ts", "Phase0Controller.runD1"],
  [441, "orchestrator/src/phase-8.ts", "Phase8Controller.runAttempt"],
  [401, "orchestrator/src/gate-autofix.ts", "runGateAutofix"],
  [301, "orchestrator/src/phase-9.ts", "Phase9Controller.run"],
  [287, "orchestrator/src/base/qa-askq-controller.ts", "QaAskqBaseController.run"],
  [264, "orchestrator/src/living-docs.ts", "updateLivingDocs"],
  [262, "orchestrator/src/error-analysis.ts", "analyzeAndAskError"],
  [242, "orchestrator/src/base/mechanical-runner.ts", "MechanicalRunnerBase.runMainScan"],
  [221, "orchestrator/src/verify-feature.ts", "verifyFeatureHandler"],
  [220, "orchestrator/src/phase-4.ts", "Phase4Controller.run"],
  [213, "orchestrator/src/cli-run.ts", "runClaudeCli"],
  [210, "orchestrator/src/codegen/cli-backend.ts", "CliCodegenBackend.run"],
  [202, "orchestrator/src/base/qa-askq-cli-backend.ts", "CliQaAskqBackend.run"],
  [844, "src/App.tsx", "App"],
  [797, "src/components/Settings.tsx", "Settings"],
  [531, "src/components/ChatPanel.tsx", "ChatPanel"],
  [413, "src/App.tsx", "reduce"],
  [236, "src/components/LogsPanel.tsx", "LogsPanel"],
  [213, "src/components/RightActionBar.tsx", "RightActionBar"],
  [246, "browser-bridge/server.mjs", "startBridge"],
  [215, "e2e/ui-tour.mjs", "main"],
];

// ── Dondurulmuş ikinci liste: birden çok büyük birim taşıyan dosyalar, bugünkü sayılarında ──
// Kurallar birinci listeninkiyle aynı: listeye giriş eklenmez, tavan yükseltilmez; istisna yolu yok (bir birim gerçekten
// taşınamıyorsa dur, danışmana bildir; karar Ümit'in). Sayı düşünce tavan aynı değişiklikte indirilir; 1'e ya da 0'a
// inen giriş silinir. Dosya taşınır ya da adı değişirse yolu güncellenir; tavan yükselmez.
// Her giriş: [tavan, dosya]; tavan o dosyadaki büyük birim sayısıdır. İlk tavanlar bu betiğin `d6fb676` ölçümüdür.
const FROZEN_UNITS = [
  [22, "orchestrator/src/index.ts"],
  [4, "orchestrator/src/gate-autofix.ts"],
  [3, "orchestrator/src/code-map.ts"],
  [2, "orchestrator/osv-scan.mjs"],
  [2, "orchestrator/src/error-analysis.ts"],
  [2, "orchestrator/src/full-test.ts"],
  [2, "orchestrator/src/harness-verdict.ts"],
  [2, "orchestrator/src/orchestrator-agent/context-builder.ts"],
  [2, "orchestrator/src/phase-3.ts"],
  [2, "orchestrator/src/phase-8.ts"],
  [2, "orchestrator/src/playwright-setup.ts"],
  [2, "orchestrator/src/verify-feature.ts"],
  [2, "src/App.tsx"],
];

const FUNCTION_KINDS = new Set([
  ts.SyntaxKind.FunctionDeclaration,
  ts.SyntaxKind.FunctionExpression,
  ts.SyntaxKind.ArrowFunction,
  ts.SyntaxKind.MethodDeclaration,
  ts.SyntaxKind.Constructor,
  ts.SyntaxKind.GetAccessor,
  ts.SyntaxKind.SetAccessor,
]);

function scriptKindOf(file) {
  const ext = path.extname(file);
  if (ext === ".tsx") return ts.ScriptKind.TSX;
  if (ext === ".jsx") return ts.ScriptKind.JSX;
  if (ext === ".js" || ext === ".mjs" || ext === ".cjs") return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function isTestFile(file) {
  return /\.test\.[^/]+$/.test(file) || /(^|\/)(test|tests|__tests__)\//.test(file);
}

const isJsDocNode = (n) => n.kind >= ts.SyntaxKind.FirstJSDocNode && n.kind <= ts.SyntaxKind.LastJSDocNode;
const lineOf = (sf, pos) => ts.getLineAndCharacterOfPosition(sf, pos).line;

/** Her satır için 1/0: üzerinde en az bir simge var mı. Yorum ve boşluk simge değildir; metin sabitinin her satırı sayılır. */
function tokenLineMarks(sf) {
  const marks = new Uint8Array(sf.getLineStarts().length);
  const stack = [sf];
  while (stack.length) {
    const node = stack.pop();
    if (isJsDocNode(node)) continue;
    const kids = node.getChildren(sf);
    if (kids.length) {
      for (const k of kids) stack.push(k);
      continue;
    }
    const start = node.getStart(sf);
    const end = node.getEnd();
    if (end <= start) continue;
    if (node.kind === ts.SyntaxKind.JsxText) {
      // JSX metni boşluk da taşır: yalnız boşluk olmayan karakterin bulunduğu satır sayılır.
      for (let i = start; i < end; i++) if (!/\s/.test(sf.text[i])) marks[lineOf(sf, i)] = 1;
      continue;
    }
    for (let l = lineOf(sf, start), last = lineOf(sf, end - 1); l <= last; l++) marks[l] = 1;
  }
  const cum = new Uint32Array(marks.length + 1);
  for (let i = 0; i < marks.length; i++) cum[i + 1] = cum[i] + marks[i];
  return cum;
}

function unwrap(node) {
  let cur = node;
  let p = node.parent;
  while (p && (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p)
    || ts.isTypeAssertionExpression(p) || ts.isNonNullExpression(p))) {
    cur = p;
    p = p.parent;
  }
  return { cur, parent: p };
}

/** Test dosyasında doğrudan `describe` ya da `suite` çağrısına (`describe.skip`, `describe.each(...)` dahil) verilen geri çağrı mı. */
function isSuiteCallback(node) {
  if (!ts.isArrowFunction(node) && !ts.isFunctionExpression(node)) return false;
  const { cur, parent } = unwrap(node);
  if (!parent || !ts.isCallExpression(parent) || !parent.arguments.includes(cur)) return false;
  let callee = parent.expression;
  while (ts.isPropertyAccessExpression(callee) || ts.isCallExpression(callee)) callee = callee.expression;
  return ts.isIdentifier(callee) && (callee.text === "describe" || callee.text === "suite");
}

function propName(name, sf) {
  if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  return name.getText(sf).replace(/\s+/g, " ");
}

function className(cls, sf) {
  if (cls.name) return cls.name.text;
  const { parent } = unwrap(cls);
  if (parent && ts.isVariableDeclaration(parent)) return propName(parent.name, sf);
  return "<adsız sınıf>";
}

function callLabel(call, sf) {
  const callee = call.expression.getText(sf).replace(/\s+/g, " ").slice(0, 40);
  const first = call.arguments[0];
  if (first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))) return `${callee}("${first.text.slice(0, 50)}")`;
  return `${callee}(…)`;
}

/** İşlevin adı: kendi adı; yöntemde `Sınıf.yöntem`; değişkene ya da özelliğe atanan adsız işlevde o değişkenin adı. */
function functionName(node, sf) {
  if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node)) {
    if (node.name) return node.name.text;
    if (ts.isFunctionDeclaration(node)) return "default";
  }
  if (ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node) || ts.isGetAccessor(node) || ts.isSetAccessor(node)) {
    const member = ts.isConstructorDeclaration(node) ? "constructor"
      : `${ts.isGetAccessor(node) ? "get " : ts.isSetAccessor(node) ? "set " : ""}${propName(node.name, sf)}`;
    return ts.isClassLike(node.parent) ? `${className(node.parent, sf)}.${member}` : member;
  }
  const { cur, parent } = unwrap(node);
  if (!parent) return "<adsız>";
  if (ts.isVariableDeclaration(parent) && parent.initializer === cur) return propName(parent.name, sf);
  if (ts.isPropertyAssignment(parent) && parent.initializer === cur) return propName(parent.name, sf);
  if (ts.isPropertyDeclaration(parent) && parent.initializer === cur) {
    return ts.isClassLike(parent.parent) ? `${className(parent.parent, sf)}.${propName(parent.name, sf)}` : propName(parent.name, sf);
  }
  if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && parent.right === cur) {
    return parent.left.getText(sf).replace(/\s+/g, " ");
  }
  if (ts.isExportAssignment(parent)) return "default";
  if (ts.isCallExpression(parent) || ts.isNewExpression(parent)) return callLabel(parent, sf);
  return "<adsız>";
}

/** En üst düzey deyimin görünen adı (ikinci kuralın hata satırı için; eşleşme dosya yoluyla yapılır). */
function unitLabel(stmt, sf) {
  if (ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt)) return stmt.name ? stmt.name.text : "default";
  if (ts.isVariableStatement(stmt)) return stmt.declarationList.declarations.map((d) => propName(d.name, sf)).join(", ");
  if (ts.isExportAssignment(stmt)) return "default";
  return `${stmt.getText(sf).replace(/\s+/g, " ").slice(0, 40)}…`;
}

/** İşlevin içinde durduğu en üst düzey deyim: ikinci kuralın birimi. */
function unitOf(node, sf, cache) {
  let stmt = node;
  while (stmt.parent && stmt.parent !== sf) stmt = stmt.parent;
  if (!cache.has(stmt)) cache.set(stmt, { id: stmt.pos, line: lineOf(sf, stmt.getStart(sf)) + 1, label: unitLabel(stmt, sf) });
  return cache.get(stmt);
}

/** Bir kaynağın gövdeli işlevlerini ölçer. Çözümlenemeyen kaynak hata fırlatır (sessiz geçme yok). */
function measureSource(file, text) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKindOf(file));
  const diags = sf.parseDiagnostics;
  if (!Array.isArray(diags)) throw new Error("çözümleme hataları okunamadı (typescript sürümü değişmiş olabilir)");
  if (diags.length) {
    const d = diags[0];
    throw new Error(`çözümlenemedi (satır ${lineOf(sf, d.start) + 1}): ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`);
  }
  const cum = tokenLineMarks(sf);
  const testFile = isTestFile(file);
  const out = [];
  const units = new Map();
  const visit = (node) => {
    if (FUNCTION_KINDS.has(node.kind) && node.body && !(testFile && isSuiteCallback(node))) {
      const first = lineOf(sf, node.getStart(sf));
      const last = lineOf(sf, node.getEnd() - 1);
      const size = cum[last + 1] - cum[first];
      out.push({ file, name: functionName(node, sf), line: first + 1, size, unit: unitOf(node, sf, units) });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** Kural: liste her zaman gerçeği söyler. Dönen her satır bir hatadır. */
function checkRules(functions, frozen) {
  const errors = [];
  const key = (file, name) => `${file}\u0000${name}`;
  const listed = new Set();
  for (const [, file, name] of frozen) {
    if (listed.has(key(file, name))) errors.push(`${file} :: ${name} — listede iki kez var; birini sil`);
    listed.add(key(file, name));
  }
  const byKey = new Map();
  for (const fn of functions) {
    const k = key(fn.file, fn.name);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(fn);
    if (fn.size > LIMIT && !listed.has(k)) errors.push(`${fn.file} :: ${fn.name} — ${fn.size} (sınır ${LIMIT}); böl [satır ${fn.line}]`);
  }
  for (const [ceiling, file, name] of frozen) {
    const found = byKey.get(key(file, name)) ?? [];
    const head = `${file} :: ${name}`;
    if (found.length === 0) errors.push(`${head} — yok (tavan ${ceiling}); girişi sil ya da yolunu ve adını güncelle`);
    else if (found.length > 1) errors.push(`${head} — ad ${found.length} işleve uyuyor (satır ${found.map((f) => f.line).join(", ")}); eşleşme tek olmalı`);
    else if (found[0].size <= LIMIT) errors.push(`${head} — ${found[0].size} (tavan ${ceiling}); ${LIMIT}'e indi, girişi sil`);
    else if (found[0].size > ceiling) errors.push(`${head} — ${found[0].size} (tavan ${ceiling}); büyüdü, böl`);
    else if (found[0].size < ceiling) errors.push(`${head} — ${found[0].size} (tavan ${ceiling}); tavanı ${found[0].size} değerine indir`);
  }
  return errors;
}

/** Dosya başına büyük birimler: içinde 80 kod satırını geçen en az bir işlev bulunan en üst düzey deyimler. */
function bigUnitsByFile(functions) {
  const byFile = new Map();
  for (const fn of functions) {
    if (fn.size <= BIG) continue;
    if (!byFile.has(fn.file)) byFile.set(fn.file, new Map());
    byFile.get(fn.file).set(fn.unit.id, fn.unit);
  }
  return new Map([...byFile].map(([file, units]) => [file, [...units.values()]]));
}

/** İkinci kural: bir dosyada en çok bir büyük birim; liste her zaman gerçeği söyler. Dönen her satır bir hatadır. */
function checkUnitRules(functions, frozen) {
  const errors = [];
  const big = bigUnitsByFile(functions);
  const names = (units) => units.map((u) => `${u.label} [satır ${u.line}]`).join(", ");
  const listed = new Set();
  for (const [, file] of frozen) {
    if (listed.has(file)) errors.push(`${file} — listede iki kez var; birini sil`);
    listed.add(file);
  }
  for (const [file, units] of big) {
    if (units.length > 1 && !listed.has(file)) {
      errors.push(`${file} — ${units.length} büyük birim (sınır 1); ${BIG} satırı geçen işlev taşıyan her birim kendi dosyasına: ${names(units)}`);
    }
  }
  for (const [ceiling, file] of frozen) {
    const units = big.get(file) ?? [];
    const head = `${file} — ${units.length} büyük birim (tavan ${ceiling})`;
    if (units.length <= 1) errors.push(`${head}; girişi sil`);
    else if (units.length > ceiling) errors.push(`${head}; arttı, yeni büyük birimi kendi dosyasına taşı: ${names(units)}`);
    else if (units.length < ceiling) errors.push(`${head}; tavanı ${units.length} değerine indir`);
  }
  return errors;
}

/** Örnek işlev: `codeLines` kod satırı (başlık + deyimler + kapanış); `extra` dolgu satırları deyimlerin arasına serpilir. */
function sampleFunction(name, codeLines, extra = []) {
  const lines = [`function ${name}() {`];
  for (let i = 0; i < codeLines - 2; i++) {
    lines.push(`  call(${i});`);
    if (i < extra.length) lines.push(extra[i]);
  }
  lines.push("}");
  return lines.join("\n");
}

/** Birinci kuralın kendi sınaması (200 kod satırı ve dondurulmuş işlev listesi). */
function selfTestSize(check) {
  const one = (file, text) => measureSource(file, text);
  const sizeOf = (fns, name) => fns.find((f) => f.name === name)?.size;

  const f201 = one("src/ornek.ts", sampleFunction("f201", 201));
  check(sizeOf(f201, "f201") === 201 && checkRules(f201, []).length === 1, "201 kod satırlık işlev yakalanmadı");
  const f200 = one("src/ornek.ts", sampleFunction("f200", 200));
  check(sizeOf(f200, "f200") === 200 && checkRules(f200, []).length === 0, "200 kod satırlık işlev yanlış ölçüldü");
  const pad = ["  // yorum", "", "  /*\n   * blok yorum\n   */"];
  const padded = `/**\n * belge yorumu\n */\n${sampleFunction("dolgulu", 200, Array.from({ length: 60 }, (_, i) => pad[i % pad.length]))}`;
  check(padded.split("\n").length === 303, "dolgulu örnek 300 satıra uzamadı");
  const pf = one("src/ornek.ts", padded);
  check(sizeOf(pf, "dolgulu") === 200 && checkRules(pf, []).length === 0, "yorum ve boş satırla uzatılmış 200 kod satırlık işlev yakalandı");
  const tpl = ["function tpl() {", "  const s = `a", ...Array.from({ length: 58 }, (_, i) => (i % 2 ? "b" : "")), "c`;", "  return s;", "}"].join("\n");
  check(sizeOf(one("src/ornek.ts", tpl), "tpl") === 63, "çok satırlı metin sabitinin her satırı sayılmadı");

  const suite = `describe("küme", () => {\n  it("uzun", () => {\n${Array.from({ length: 199 }, (_, i) => `    call(${i});`).join("\n")}\n  });\n});`;
  const inTest = checkRules(one("orchestrator/test/ornek.test.ts", suite), []);
  check(inTest.length === 1 && inTest[0].includes(`it("uzun") — 201`), "test dosyasında describe muafiyeti ya da it ölçümü tutmadı");
  check(checkRules(one("orchestrator/src/ornek.ts", suite), []).length === 2, "describe muafiyeti test dışı dosyaya da uygulandı");

  const sizes = { buyuyen: 250, kuculen: 230, inen: 150, ayni: 240 };
  const listFns = one("src/liste.ts", Object.entries(sizes).map(([n, s]) => sampleFunction(n, s)).join("\n"));
  const frozen = ["buyuyen", "kuculen", "inen", "ayni", "silinen"].map((n) => [240, "src/liste.ts", n]);
  const errs = checkRules(listFns, frozen);
  const has = (name, word) => errs.some((e) => e.includes(`:: ${name} `) && e.includes(word));
  check(has("buyuyen", "büyüdü"), "tavanını aşan liste girişi yakalanmadı");
  check(has("kuculen", "tavanı 230 değerine indir"), "tavanının altına inen liste girişi yakalanmadı");
  check(has("inen", "girişi sil"), "200'e inen liste girişi yakalanmadı");
  check(has("silinen", "yok"), "artık olmayan liste girişi yakalanmadı");
  check(errs.length === 4, `liste örneğinde beklenmeyen hata sayısı: ${errs.length}`);
}

/** İkinci kuralın kendi sınaması (80 satırı geçen işlev taşıyan birim kendi dosyasında; dondurulmuş dosya listesi). */
function selfTestUnits(check) {
  const one = (file, text) => measureSource(file, text);
  const big = (name) => sampleFunction(name, BIG + 1);
  const rules = (file, parts, frozen = []) => checkUnitRules(one(file, parts.join("\n")), frozen);

  check(rules("src/sinir.ts", [sampleFunction("a", BIG), sampleFunction("b", BIG)]).length === 0, "80 kod satırlık işlev büyük sayıldı");
  check(rules("src/iki.ts", [big("a"), big("b")]).length === 1, "iki büyük birimli dosya yakalanmadı");
  check(rules("src/tek.ts", [big("a"), sampleFunction("y1", 5), "const y2 = () => 1;"]).length === 0,
    "bir büyük birim ve küçük yardımcılar yakalandı");
  const method = (name) => big(name).replace(/^function /, "  ");
  check(rules("src/sinif.ts", [`class K {\n${method("m1")}\n${method("m2")}\n}`]).length === 0, "iki büyük yöntemli tek sınıf yakalandı");
  const nested = `function dis() {\n${big("ic")}\n  return ic;\n}`;
  check(rules("src/ic.ts", [nested]).length === 0, "iç içe büyük işlev dıştaki birimden ayrı sayıldı");

  const counts = { "src/a.ts": 3, "src/b.ts": 2, "src/c.ts": 1, "src/d.ts": 2 };
  const fns = Object.entries(counts).flatMap(([f, n]) => one(f, Array.from({ length: n }, (_, i) => big(`u${i}`)).join("\n")));
  const errs = checkUnitRules(fns, [[2, "src/a.ts"], [3, "src/b.ts"], [2, "src/c.ts"], [2, "src/d.ts"]]);
  const has = (file, word) => errs.some((e) => e.startsWith(`${file} — `) && e.includes(word));
  check(has("src/a.ts", "arttı"), "tavanını aşan dosya girişi yakalanmadı");
  check(has("src/b.ts", "tavanı 2 değerine indir"), "tavanının altına inen dosya girişi yakalanmadı");
  check(has("src/c.ts", "girişi sil"), "1'e inen dosya girişi yakalanmadı");
  check(errs.length === 3, `dosya listesi örneğinde beklenmeyen hata sayısı: ${errs.length}`);
}

/** Kendi sınaması: asıl ölçümden önce, betiğin ürettiği örnek kaynakla. Tutmazsa hata fırlatır. */
function selfTest() {
  const fails = [];
  let count = 0;
  const check = (ok, what) => {
    count++;
    if (!ok) fails.push(what);
  };
  selfTestSize(check);
  selfTestUnits(check);
  if (fails.length) throw new Error(`kendi sınaması tutmadı: ${fails.join("; ")}`);
  return count;
}

function trackedFiles() {
  const out = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return out.split("\0").filter((f) => f && EXTENSIONS.has(path.extname(f)) && !f.startsWith("prototypes/") && !f.endsWith(".d.ts"));
}

function main() {
  console.log("Not: Rust kabuğu (src-tauri/src) bu betikle ölçülmüyor; yalnız TypeScript ve JavaScript dosyaları ölçülür.");
  const selfCount = selfTest();
  const files = trackedFiles();
  if (files.length === 0) throw new Error("ölçülecek dosya bulunamadı (git ls-files boş döndü)");
  const functions = [];
  const errors = [];
  for (const file of files) {
    try {
      for (const fn of measureSource(file, readFileSync(path.join(ROOT, file), "utf8"))) functions.push(fn);
    } catch (e) {
      errors.push(`${file} — ${e.message}`);
    }
  }
  errors.push(...checkRules(functions, FROZEN), ...checkUnitRules(functions, FROZEN_UNITS));
  const excess = functions.reduce((s, f) => s + Math.max(0, f.size - LIMIT), 0);
  const big = bigUnitsByFile(functions);
  const multi = [...big.values()].filter((units) => units.length > 1);
  console.log(`Fonksiyon boyu: ${files.length} dosya, ${functions.length} işlev, ${FROZEN.length} liste girişi, `
    + `toplam fazlalık ${excess} satır (sınır ${LIMIT} kod satırı); ${BIG} satır kuralı: `
    + `${functions.filter((f) => f.size > BIG).length} işlev ${BIG} satırı geçiyor (${big.size} dosyada), birden çok büyük birimli `
    + `${multi.length} dosya, fazla birim ${multi.reduce((s, u) => s + u.length - 1, 0)}, ${FROZEN_UNITS.length} liste girişi `
    + `(kendi sınaması ${selfCount} durum tuttu).`);
  if (errors.length === 0) {
    console.log("✓ temiz");
    return 0;
  }
  console.error(`✗ ${errors.length} hata:`);
  for (const e of errors) console.error(`  ${e}`);
  return 1;
}

try {
  process.exit(main());
} catch (e) {
  console.error(`✗ fonksiyon boyu denetimi koşamadı: ${e.message}`);
  process.exit(1);
}
