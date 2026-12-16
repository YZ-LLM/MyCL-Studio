// error-analysis — saf seam testleri (buildErrorAnalysisAskq option setleri +
// parseErrorAnalysisBlock happy/malformed). LLM turu (analyzeAndAskError) +
// controller wiring (failPhase / handleAskqAnswer branch) saha-doğrulamada test
// edilir; burada yalnız saf, yan-etkisiz mantık (mock yok — cli-json.test deseni).

import { describe, expect, it } from "vitest";
import {
  buildErrorAnalysisAskq,
  OPT_ACCEPT_CONTINUE,
  OPT_ACCEPT_PERMANENT,
  OPT_STOP_MANUAL,
  OPT_QUEUE,
  OPT_REANALYZE,
  OPT_SOLVE,
  parseErrorAnalysisBlock,
  buildErrorAnalysisPrompt,
} from "../src/error-analysis.js";

// Etiket sabitleri modülden import edilir — index.ts handleAskqAnswer eşlemesi de
// aynı kaynaktan import eder; tek kaynak → string drift'i imkânsız.

// AskqOption (string | {label,value}) → düz etiket (test karşılaştırması için).
const labels = (opts: ReturnType<typeof buildErrorAnalysisAskq>["options"]): string[] =>
  opts.map((o) => (typeof o === "string" ? o : o.label));

describe("buildErrorAnalysisAskq — bloklayıcı (blocking=true)", () => {
  it("çözümler + sonda 'Tekrar analiz et'; 'İş listesine kaydet' YOK", () => {
    const { options } = buildErrorAnalysisAskq(["Bağımlılığı kur", "Şemayı düzelt"], true);
    expect(labels(options)).toEqual(["Bağımlılığı kur", "Şemayı düzelt", OPT_REANALYZE]);
    // Çözmeden devam etme seçeneği bloklayıcıda olmamalı.
    expect(labels(options)).not.toContain(OPT_QUEUE);
  });

  it("son seçenek her zaman 'Tekrar analiz et'", () => {
    const { options } = buildErrorAnalysisAskq(["Tek çözüm"], true);
    expect(labels(options).at(-1)).toBe(OPT_REANALYZE);
  });

  it("çözüm yoksa (bloklayıcı) → yalnız 'Tekrar analiz et'", () => {
    const { options } = buildErrorAnalysisAskq([], true);
    // Bloklayıcıda jenerik "Çöz" eklenmez (yalnız non-blocking'de eklenir).
    expect(labels(options)).toEqual([OPT_REANALYZE]);
  });
});

describe("buildErrorAnalysisAskq — bloklayıcı değil (blocking=false)", () => {
  it("'İş listesine kaydet…' İLK + çözümler + sonda 'Tekrar analiz et'", () => {
    const { options } = buildErrorAnalysisAskq(["Çözüm A", "Çözüm B"], false);
    expect(labels(options)).toEqual([OPT_QUEUE, "Çözüm A", "Çözüm B", OPT_REANALYZE]);
    expect(labels(options)[0]).toBe(OPT_QUEUE);
    expect(labels(options).at(-1)).toBe(OPT_REANALYZE);
  });

  it("çözüm yoksa (non-blocking) → kuyruk + jenerik 'Çöz' + 'Tekrar analiz et'", () => {
    const { options } = buildErrorAnalysisAskq([], false);
    expect(labels(options)).toEqual([OPT_QUEUE, OPT_SOLVE, OPT_REANALYZE]);
  });

  it("kullanıcı örneği şekli: A) kaydet B) çöz C) tekrar analiz", () => {
    // "B) Çöz" tek çözüm öğesi olarak gelir.
    const { options } = buildErrorAnalysisAskq([OPT_SOLVE], false);
    expect(labels(options)).toEqual([OPT_QUEUE, OPT_SOLVE, OPT_REANALYZE]);
  });
});

describe("buildErrorAnalysisAskq — sanitizasyon", () => {
  it("boş/whitespace çözümleri eler", () => {
    const { options } = buildErrorAnalysisAskq(["", "   ", "Gerçek çözüm"], true);
    expect(labels(options)).toEqual(["Gerçek çözüm", OPT_REANALYZE]);
  });

  it("çözümleri trim eder", () => {
    const { options } = buildErrorAnalysisAskq(["  Boşluklu çözüm  "], true);
    expect(labels(options)).toEqual(["Boşluklu çözüm", OPT_REANALYZE]);
  });

  it("tekrar eden (trim sonrası eş) çözümleri dedup eder", () => {
    const { options } = buildErrorAnalysisAskq(["Aynı", "Aynı", " Aynı "], true);
    expect(labels(options)).toEqual(["Aynı", OPT_REANALYZE]);
  });

  it("string olmayan öğeleri eler (savunmacı)", () => {
    const dirty = ["İyi çözüm", 42, null, undefined] as unknown as string[];
    const { options } = buildErrorAnalysisAskq(dirty, true);
    expect(labels(options)).toEqual(["İyi çözüm", OPT_REANALYZE]);
  });
});

describe("parseErrorAnalysisBlock — happy", () => {
  it("geçerli {kind:error_analysis} bloğu → parse", () => {
    const text = `Analiz:\n{"kind":"error_analysis","blocking":true,"summary_tr":"Bağımlılık eksik.","solutions_tr":["Kur","Sürümü sabitle"]}`;
    const r = parseErrorAnalysisBlock(text);
    expect(r).not.toBeNull();
    expect(r!.blocking).toBe(true);
    expect(r!.summary_tr).toBe("Bağımlılık eksik.");
    expect(r!.solutions_tr).toEqual(["Kur", "Sürümü sabitle"]);
  });

  it("blocking=false bloğu da parse edilir", () => {
    const r = parseErrorAnalysisBlock(
      `{"kind":"error_analysis","blocking":false,"summary_tr":"Küçük sorun.","solutions_tr":["Düzelt"]}`,
    );
    expect(r).not.toBeNull();
    expect(r!.blocking).toBe(false);
  });

  it("serbest metin + diğer JSON arasından doğru bloğu çıkarır (sonuncu kazanır)", () => {
    const text = `{"kind":"other","x":1}\nşunu buldum:\n{"kind":"error_analysis","blocking":true,"summary_tr":"Özet","solutions_tr":["A"]}`;
    const r = parseErrorAnalysisBlock(text);
    expect(r).not.toBeNull();
    expect(r!.summary_tr).toBe("Özet");
  });

  it("summary_tr baş/son boşlukları trim edilir", () => {
    const r = parseErrorAnalysisBlock(
      `{"kind":"error_analysis","blocking":true,"summary_tr":"  Trim'lenmiş  ","solutions_tr":[]}`,
    );
    expect(r!.summary_tr).toBe("Trim'lenmiş");
  });
});

describe("parseErrorAnalysisBlock — malformed / savunmacı", () => {
  it("blok yok → null", () => {
    expect(parseErrorAnalysisBlock("düz metin, JSON yok")).toBeNull();
  });

  it("yanlış kind → null", () => {
    expect(
      parseErrorAnalysisBlock(`{"kind":"docs","summary_tr":"x","solutions_tr":[]}`),
    ).toBeNull();
  });

  it("summary_tr eksik → null", () => {
    expect(
      parseErrorAnalysisBlock(`{"kind":"error_analysis","blocking":true,"solutions_tr":["A"]}`),
    ).toBeNull();
  });

  it("summary_tr boş/whitespace → null", () => {
    expect(
      parseErrorAnalysisBlock(
        `{"kind":"error_analysis","blocking":true,"summary_tr":"   ","solutions_tr":["A"]}`,
      ),
    ).toBeNull();
  });

  it("bozuk JSON (trailing comma) → null", () => {
    expect(
      parseErrorAnalysisBlock(`{"kind":"error_analysis","blocking":true,"summary_tr":"x",}`),
    ).toBeNull();
  });

  it("solutions_tr eksik → [] (summary geçerliyse blok korunur)", () => {
    const r = parseErrorAnalysisBlock(
      `{"kind":"error_analysis","blocking":false,"summary_tr":"Özet"}`,
    );
    expect(r).not.toBeNull();
    expect(r!.solutions_tr).toEqual([]);
  });

  it("solutions_tr dizi-değil (düzyazı) → [] coerce", () => {
    const r = parseErrorAnalysisBlock(
      `{"kind":"error_analysis","blocking":true,"summary_tr":"Özet","solutions_tr":"1. Kur 2. Düzelt"}`,
    );
    expect(r).not.toBeNull();
    expect(r!.solutions_tr).toEqual([]);
  });

  it("solutions_tr içindeki string-olmayan öğeler elenir", () => {
    const r = parseErrorAnalysisBlock(
      `{"kind":"error_analysis","blocking":true,"summary_tr":"Özet","solutions_tr":["A",1,"B",null]}`,
    );
    expect(r!.solutions_tr).toEqual(["A", "B"]);
  });

  it("blocking eksik/boolean değil → false (strict === true)", () => {
    const r = parseErrorAnalysisBlock(
      `{"kind":"error_analysis","summary_tr":"Özet","solutions_tr":[]}`,
    );
    expect(r).not.toBeNull();
    expect(r!.blocking).toBe(false);
  });
});

describe("buildErrorAnalysisAskq — securityGate (güvenlik gate, Unit 2)", () => {
  it("blocking + securityGate → çözümler + dur + yeniden analiz; kabul ve erteleme YOK (prompt 271)", () => {
    const { options } = buildErrorAnalysisAskq(["CSP ekle", "helmet kur"], true, {
      securityGate: true,
    });
    expect(labels(options)).toEqual(["CSP ekle", "helmet kur", OPT_STOP_MANUAL, OPT_REANALYZE]);
    expect(labels(options)).not.toContain(OPT_ACCEPT_CONTINUE);
    expect(labels(options)).not.toContain(OPT_ACCEPT_PERMANENT);
    expect(labels(options)).not.toContain(OPT_QUEUE);
  });

  it("blocking + securityGate + çözüm YOK → çöz + dur + yeniden analiz (prompt 271: kabul yok)", () => {
    // Solve yolu garanti (debug tetiklenebilsin) + dur + reanaliz; güvenlik bulgusu kabul edilerek geçilmez.
    const { options } = buildErrorAnalysisAskq([], true, { securityGate: true });
    expect(labels(options)).toEqual([OPT_SOLVE, OPT_STOP_MANUAL, OPT_REANALYZE]);
  });

  it("securityGate=false (varsayılan) → 'Kabul et, devam et' EKLENMEZ", () => {
    const { options } = buildErrorAnalysisAskq(["X"], true);
    expect(labels(options)).not.toContain(OPT_ACCEPT_CONTINUE);
  });
});

describe("buildErrorAnalysisAskq ↔ parse entegrasyonu (saf zincir)", () => {
  it("parse çıktısı doğrudan askq builder'a beslenebilir", () => {
    const parsed = parseErrorAnalysisBlock(
      `{"kind":"error_analysis","blocking":false,"summary_tr":"Özet","solutions_tr":["Çözüm 1","Çözüm 2"]}`,
    );
    const { options } = buildErrorAnalysisAskq(parsed!.solutions_tr, parsed!.blocking);
    expect(labels(options)).toEqual([OPT_QUEUE, "Çözüm 1", "Çözüm 2", OPT_REANALYZE]);
  });
});

// 2026-06-10 (YZLLM: "hata çözümünü sorma, kendisi çözsün"): best_index parse + sınır.
describe("parseErrorAnalysisBlock — best_index (oto-çözüm)", () => {
  it("geçerli best_index aynen alınır", () => {
    const a = parseErrorAnalysisBlock(
      '{"kind":"error_analysis","blocking":true,"summary_tr":"özet","solutions_tr":["a","b","c"],"best_index":2}',
    );
    expect(a?.best_index).toBe(2);
  });
  it("eksik/aralık-dışı best_index → 0 (güvenli varsayılan)", () => {
    const missing = parseErrorAnalysisBlock(
      '{"kind":"error_analysis","blocking":false,"summary_tr":"özet","solutions_tr":["a","b"]}',
    );
    expect(missing?.best_index).toBe(0);
    const out = parseErrorAnalysisBlock(
      '{"kind":"error_analysis","blocking":false,"summary_tr":"özet","solutions_tr":["a","b"],"best_index":9}',
    );
    expect(out?.best_index).toBe(0);
  });
});

// 2026-06-10 (YZLLM: "bunu çözmüştük" — API modunda da analiz): prompt no-tools varyantı.
// Prompt 271 ve eki: her kapı düşüşünde bütün meşru yaklaşımlar olasılık sırasıyla istenir; güvenlik bulgusunda kabul önerilmez.
describe("buildErrorAnalysisPrompt — sıralı yaklaşım listesi ve güvenlik kapısı (prompt 271)", () => {
  const prior = ["Ortam değişkenine taşı — did not hold: tarama yine buldu"];
  it("her analiz bütün meşru yaklaşımları olasılık sırasıyla ister", () => {
    const p = buildErrorAnalysisPrompt({ phase: 10, message: "lint failed" } as never, true);
    expect(p).toContain("solutions_en: list EVERY legitimate approach (up to 6), ordered from MOST to LEAST likely");
    expect(p).toContain("never retries an approach that already failed for this problem.");
    expect(p).not.toContain("SECURITY GATE");
  });
  it("güvenlik kapısı: kabul, bastırma ve tarayıcıyı daraltma yasak; önceki denemelerde kabul önerisi YOK", () => {
    const p = buildErrorAnalysisPrompt({ phase: 13, message: "security", securityGate: true, priorAttempts: prior } as never, true);
    expect(p).toContain("SECURITY GATE: this is a security finding. It can NEVER be accepted, waived or deferred");
    expect(p).toContain("- Ortam değişkenine taşı — did not hold: tarama yine buldu");
    expect(p).not.toContain("recommend the user ACCEPT it");
  });
  it("güvenlik dışı kapıda önceki denemeler bloğu bugünkü gibi", () => {
    const p = buildErrorAnalysisPrompt({ phase: 10, message: "lint", priorAttempts: prior } as never, true);
    expect(p).toContain("recommend the user ACCEPT it");
  });
});

describe("buildErrorAnalysisPrompt — backend varyantı", () => {
  const ctx = { phase: 5 as const, message: "dev server chain exhausted", detail: "port_timeout" };
  it("canInvestigate=true → araç (Read/Grep) ima eder", () => {
    expect(buildErrorAnalysisPrompt(ctx, true)).toContain("Read/Grep");
  });
  it("canInvestigate=false → araç YOK, kanıttan akıl yürüt", () => {
    const p = buildErrorAnalysisPrompt(ctx, false);
    expect(p).not.toContain("Read/Grep");
    expect(p).toContain("no tools available");
    expect(p).toContain("dev server chain exhausted"); // mesaj + detail prompt'ta
  });
});

// 2026-06-10 (YZLLM: "kolay bişeyi çözemedi, node_modules silmeyi düşündü"): prompt gerçek-hatayı
// teşhise + yıkıcı-fix-sona yönlendiriyor mu (genel ders).
describe("buildErrorAnalysisPrompt — kör-teşhis + yıkıcı-fix önlemi", () => {
  const ctx = { phase: 5 as const, message: "x", detail: "argument list too long" };
  it("E2BIG/ortam sınıfını projeden ayırmayı öğütler", () => {
    const p = buildErrorAnalysisPrompt(ctx, false);
    expect(p).toContain("argument list too long");
    expect(p.toLowerCase()).toContain("environment");
  });
  it("yıkıcı/yavaş fix (node_modules sil) SONA + en ucuz reversible ÖNCE der", () => {
    const p = buildErrorAnalysisPrompt(ctx, true);
    expect(p).toContain("node_modules");
    expect(p.toLowerCase()).toContain("reversible");
  });
});

describe("buildErrorAnalysisAskq — kalıcı sağlayıcı-yok (permanentNoProvider) → döngü kırma", () => {
  it("permanentNoProvider → YALNIZ OPT_QUEUE; OPT_REANALYZE/OPT_SOLVE YOK (sonsuz döngü önlenir)", () => {
    const { options } = buildErrorAnalysisAskq(["Şunu dene"], false, { permanentNoProvider: true });
    expect(labels(options)).toEqual([OPT_QUEUE]);
    expect(labels(options)).not.toContain(OPT_REANALYZE);
    expect(labels(options)).not.toContain(OPT_SOLVE);
  });

  it("permanentNoProvider + securityGate → yalnız dur; erteleme, kabul, yeniden analiz YOK (prompt 271)", () => {
    const { options } = buildErrorAnalysisAskq([], true, {
      permanentNoProvider: true,
      securityGate: true,
    });
    expect(labels(options)).toEqual([OPT_STOP_MANUAL]);
    expect(labels(options)).not.toContain(OPT_REANALYZE);
  });
});

describe("buildErrorAnalysisPrompt — sağlayıcı hatası rehberi (z.ai kaldırıldı 2026-07-16)", () => {
  const pctx = { phase: 3, message: "Faz 3 hatası", detail: "credit balance too low" };
  it("prompt kredi/limit hatasında kredi-yükle/abonelik-bekle der; z.ai'dan HİÇ bahsetmez", () => {
    const p = buildErrorAnalysisPrompt(pctx, true);
    expect(p).not.toContain("z.ai");
    expect(p).toContain("topping up Claude credit");
  });
});

// YZLLM 2026-06-30: "sorular+cevaplar çok teknik, bu kadarı fazla; sade + istenirse Detay".
describe("buildErrorAnalysisPrompt — sadelik (USER_FACING_CLARITY)", () => {
  const ctx = { phase: 8 as const, message: "gate fail", detail: "SEED_DEV_CREDENTIAL at line 37" };
  const p = buildErrorAnalysisPrompt(ctx, true);
  it("kullanıcı-görünür sadelik kuralını içerir (plain-language, teknik uzman değil)", () => {
    expect(p).toContain("USER-FACING CLARITY");
    expect(p.toLowerCase()).toContain("plain");
  });
  it("summary_tr SADE (dosya/satır/kod YOK) + solutions_tr KISA YÖN talimatı", () => {
    expect(p).toContain("NO file paths, line numbers, or code"); // summary_tr sade
    expect(p).toContain("SHORT plain-language DIRECTION"); // solutions kısa yön, tam yama değil
  });
  it("ayrı detail_tr alanı (teknik açıklama 'Detay'da) şemada var", () => {
    expect(p).toContain("detail_tr");
  });
});

describe("parseErrorAnalysisBlock — detail_tr (YZLLM 2026-06-30, opsiyonel + geriye uyumlu)", () => {
  it("detail_tr varsa parse edilir + trim edilir", () => {
    const r = parseErrorAnalysisBlock(
      `{"kind":"error_analysis","blocking":true,"summary_tr":"Sade özet.","detail_tr":"  routes/ui-api.js:37 gömülü parola  ","solutions_tr":["Parolayı ayarlara taşı"]}`,
    );
    expect(r).not.toBeNull();
    expect(r!.summary_tr).toBe("Sade özet.");
    expect(r!.detail_tr).toBe("routes/ui-api.js:37 gömülü parola");
  });
  it("detail_tr YOKSA → undefined (eski blok geriye uyumlu; toggle çıkmaz)", () => {
    const r = parseErrorAnalysisBlock(
      `{"kind":"error_analysis","blocking":true,"summary_tr":"Özet.","solutions_tr":["A"]}`,
    );
    expect(r!.detail_tr).toBeUndefined();
  });
  it("detail_tr BOŞ string → undefined (gereksiz boş 'Detay' toggle'ı önlenir)", () => {
    const r = parseErrorAnalysisBlock(
      `{"kind":"error_analysis","blocking":false,"summary_tr":"Özet.","detail_tr":"   ","solutions_tr":["A"]}`,
    );
    expect(r!.detail_tr).toBeUndefined();
  });
});

// FIX A/D (YZLLM 2026-07-01: "aynı soruyu 4 kez sordu, döngüye girdi"): loop tükenince AYNI çözümleri körü
// körüne tekrar sunma → kalıcı-kabul + park seçenekleri gelsin (döngü kalıcı kırılır).
describe("buildErrorAnalysisAskq — loopExhausted (döngü kırma)", () => {
  it("loopExhausted + allowPermanentAccept → 'Kalıcı kabul' EN BAŞTA + çözümler + 'Dur' + 'Tekrar analiz'", () => {
    const { options } = buildErrorAnalysisAskq(["Farklı yaklaşım A"], true, {
      loopExhausted: true,
      allowPermanentAccept: true,
    });
    expect(labels(options)).toEqual([
      OPT_ACCEPT_PERMANENT,
      "Farklı yaklaşım A",
      OPT_STOP_MANUAL,
      OPT_REANALYZE,
    ]);
  });
  it("loopExhausted → OPT_QUEUE körü körüne EKLENMEZ (aynı-çözüm re-offer yok)", () => {
    const { options } = buildErrorAnalysisAskq(["X"], false, {
      loopExhausted: true,
      allowPermanentAccept: true,
    });
    expect(labels(options)).not.toContain(OPT_QUEUE);
    expect(labels(options)).toContain(OPT_STOP_MANUAL);
  });
  it("loopExhausted ama allowPermanentAccept=false → 'Kalıcı kabul' YOK (yalnız park+reanaliz+çözüm)", () => {
    const { options } = buildErrorAnalysisAskq([], true, { loopExhausted: true });
    expect(labels(options)).not.toContain(OPT_ACCEPT_PERMANENT);
    expect(labels(options)).toEqual([OPT_STOP_MANUAL, OPT_REANALYZE]);
  });
  it("loopExhausted=false (varsayılan) → eski davranış korunur (regresyon yok)", () => {
    const { options } = buildErrorAnalysisAskq(["Çöz1"], false);
    expect(labels(options)).toEqual([OPT_QUEUE, "Çöz1", OPT_REANALYZE]);
    expect(labels(options)).not.toContain(OPT_ACCEPT_PERMANENT);
  });
});

// FIX B (YZLLM 2026-07-01: "önceki kararımı ve sebebini hatırlamıyor"): önceki denemeler prompt'a enjekte
// edilir → LLM aynı çözümü tekrar önermez, daha derin kök / kasıtlı-olabilir hipotezi kurar.
describe("buildErrorAnalysisPrompt — priorAttempts (karar hafızası)", () => {
  const base = { phase: 8 as const, message: "tech-debt gate fail", detail: "hardcoded_credential" };
  it("priorAttempts doluysa 'PREVIOUS ATTEMPTS' + tekrarlama + kasıtlı-hipotez öğütlenir", () => {
    const p = buildErrorAnalysisPrompt(
      { ...base, priorAttempts: ["Parolayı env'e taşı", "Parolayı sil"] },
      true,
    );
    expect(p).toContain("PREVIOUS ATTEMPTS");
    expect(p).toContain("Parolayı env'e taşı");
    expect(p).toContain("Parolayı sil");
    expect(p.toUpperCase()).toContain("INTENTIONAL");
  });
  it("priorAttempts boş/yok → enjeksiyon YOK (temiz prompt, regresyon yok)", () => {
    expect(buildErrorAnalysisPrompt(base, true)).not.toContain("PREVIOUS ATTEMPTS");
    expect(buildErrorAnalysisPrompt({ ...base, priorAttempts: [] }, true)).not.toContain(
      "PREVIOUS ATTEMPTS",
    );
  });
});

// YZLLM 2026-07-03 (teker teker sor): findings[] parse — geriye uyumlu + çoklu + soft cap.
describe("parseErrorAnalysisBlock — findings[] (teker teker)", () => {
  it("düz (findings YOK) blok → tek elemanlı findings sentezlenir (GERİYE UYUMLU)", () => {
    const txt = '{"kind":"error_analysis","blocking":true,"summary_tr":"Tek sorun","solutions_tr":["A","B"],"best_index":1}';
    const r = parseErrorAnalysisBlock(txt);
    expect(r).not.toBeNull();
    expect(r!.findings).toHaveLength(1);
    expect(r!.findings[0].summary_tr).toBe("Tek sorun");
    expect(r!.summary_tr).toBe("Tek sorun"); // üst-seviye = findings[0]
    expect(r!.solutions_tr).toEqual(["A", "B"]);
    expect(r!.best_index).toBe(1);
  });

  it("findings[] ile 3 distinct sorun → 3 finding; üst-seviye alanlar findings[0]", () => {
    const txt = JSON.stringify({
      kind: "error_analysis",
      blocking: true,
      findings: [
        { summary_tr: "SQL injection", solutions_tr: ["Parametreli sorgu"], best_index: 0, code_ref: { file: "src/search.ts", startLine: 42 } },
        { summary_tr: "Test parolaları", solutions_tr: ["Env'den oku"], best_index: 0 },
        { summary_tr: "Zafiyetli takvim paketi", solutions_tr: ["Kaldır", "Güncelle"], best_index: 1 },
      ],
    });
    const r = parseErrorAnalysisBlock(txt);
    expect(r!.findings).toHaveLength(3);
    expect(r!.findings.map((f) => f.summary_tr)).toEqual(["SQL injection", "Test parolaları", "Zafiyetli takvim paketi"]);
    expect(r!.findings[0].code_ref).toEqual({ file: "src/search.ts", startLine: 42, endLine: 42, snippet: "" });
    expect(r!.findings[1].code_ref).toBeUndefined(); // konumsuz finding → code_ref yok
    expect(r!.summary_tr).toBe("SQL injection");
    expect(r!.solutions_tr).toEqual(["Parametreli sorgu"]);
  });

  it("summary_tr'siz finding elenir; hepsi geçersizse + düz-alan yoksa null", () => {
    const txt = JSON.stringify({ kind: "error_analysis", blocking: true, findings: [{ solutions_tr: ["x"] }, { summary_tr: "" }] });
    expect(parseErrorAnalysisBlock(txt)).toBeNull();
  });

  it("soft cap: >8 finding → ilk 7 + tek 'diğer bulgular' entry (sessizce düşmez)", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ summary_tr: `Sorun ${i}`, solutions_tr: [`Çöz ${i}`], best_index: 0 }));
    const txt = JSON.stringify({ kind: "error_analysis", blocking: true, findings: many });
    const r = parseErrorAnalysisBlock(txt);
    expect(r!.findings).toHaveLength(8); // MAX_FINDINGS
    expect(r!.findings[7].summary_tr).toContain("Diğer 5 güvenlik bulgusu");
    expect(r!.findings[7].detail_tr).toContain("Sorun 7"); // kalanlar detayda görünür
  });

  it("code_ref sadece startLine (endLine yok) → endLine=startLine", () => {
    const txt = JSON.stringify({ kind: "error_analysis", blocking: true, findings: [{ summary_tr: "x", solutions_tr: ["a"], best_index: 0, code_ref: { file: "a.ts", startLine: 10 } }] });
    const r = parseErrorAnalysisBlock(txt);
    expect(r!.findings[0].code_ref).toEqual({ file: "a.ts", startLine: 10, endLine: 10, snippet: "" });
  });
});

